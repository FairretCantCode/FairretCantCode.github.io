// Search tab for both jobs: "Find a winning rally" and "Find a winning garrison".
// A search runs on a snapshot of its inputs. Its result is kept in session[mode] for the job that
// started it, so switching jobs mid-search can't show or apply it in the other one.
import { TYPES, LEADER_PRESETS } from '../db.js';
import { getHero, isNoop } from '../heroes-data.js';
import { prepareSide, sideTroops } from '../engine.js';
import { armyLimits, feasibleSplit, allocate, mixFromAlloc, ownedHeroes } from '../army.js';
import { fightCasualties } from '../casualties.js';
import { prepareWaves, chainCap } from '../chain.js';
import { fightView, threatVerdict } from '../objectives.js';
import { rallyScenario, threatScenario, wavesScenario } from '../scenarios.js';
import { searchSide, SearchStopped, prepareEntry, minSizeFor, ARCHETYPES, DEFAULT_SEED } from '../solver.js';
import { rosterPoolByLevel, matchRoster } from '../roster.js';
import { fightSide, clone } from '../roles.js';
import { presetAllowed, presetGen, presetWarning, trioAllowed, PRESET_IDS, presetFitsRole } from '../presets.js';
import { state, save, job, session, heroes, simOpts, pathKey, syncRatio, startJob, endJob, cancelJob } from '../state.js';
import {
  $, fmt, pct, esc, sum, tname, numIn, opts, splitBar, typeTroops, firstEff, genOk, heroTags, trioNames,
  keepFocus, registerActions, toast,
} from './dom.js';
import { outcomeBadge } from './simulate.js';
import { warnBox } from './side.js';
import { view, nav } from './view.js';

const MC_RUNS = 200, CHECK_RUNS = 300;
const roleOf = mode => (mode === 'rally' ? 'rally' : 'garrison');
const mineName = mode => (mode === 'rally' ? 'My rally' : 'My garrison');
const presetName = id => (LEADER_PRESETS[id]?.label || id).split(' (')[0];

// ---------- inputs ----------
// What a side can really send: each row's availability (max per type and march size, or what it
// sends now), up to the capacity. `rows` feed the exact feasibility check.
export function actualArmy(side) {
  const L = armyLimits(side);
  return { limits: L.limits, capacity: L.capacity, cap: L.cap, rows: L.rows };
}
// The manual joiner pool, minus heroes above the server generation.
export function genPool(mode) {
  const H = heroes();
  return Object.entries(job(mode).search.pool)
    .filter(([hero]) => !H[hero] || genOk(H[hero]))
    .map(([hero, p]) => ({ hero, count: +p?.count || 0, level: +p?.level || 5 }));
}
// Leader trios this job may try: the user's own, plus the presets that fit its role.
function trioChoices(mode) {
  const J = job(mode), role = roleOf(mode), o = { maxGen: state.maxGen, heroes: heroes() };
  return ['current', ...PRESET_IDS.filter(p => presetFitsRole(p, role))].map(id => ({
    id, ok: trioAllowed(id, J.mine, role, o),
    label: id === 'current' ? `Your trio (${trioNames(J.mine)})` : `${LEADER_PRESETS[id].label}, kingshotsim full-kit preset`,
    why: id === 'current' ? 'this preset doesn\'t fit this job' : presetAllowed(id, role) ? `needs Gen ${presetGen(id, o.heroes)}` : '',
  }));
}

// The fights a search is scored on: { scenario, label, warnings } or { error }.
function buildScenario(mode, H) {
  const o = simOpts();
  if (mode === 'rally') {
    const target = session.rally.target;
    const D = prepareSide(fightSide(state.rally.enemy, 'garrison'), H, target?.troops);
    if (!sum(D.troops)) return { error: target ? 'The garrison is already empty after that wave' : 'Give the target garrison some troops first' };
    return { scenario: rallyScenario(D, o), label: target ? target.label : 'Target garrison', warnings: warn([['Target garrison', state.rally.enemy, 'garrison']]) };
  }
  const G = state.garrison, kind = G.search.objective;
  if (kind === 'waves') {
    const waves = G.chain.waves;
    const W = prepareWaves(waves, H);
    if (!W.some(w => sum(w.A.troops))) return { error: 'Add waves with troops on "Hold successive rallies" first' };
    return { scenario: wavesScenario(W, chainCap(G.mine), o), label: `${waves.length} wave${waves.length > 1 ? 's' : ''} in order`, warnings: warn(waves.map(w => [w.name, w.side, 'rally'])) };
  }
  const list = kind === 'single' ? G.threats.filter(t => t.id === G.search.single) : G.threats.filter(t => t.on);
  if (!list.length) return { error: 'Tick at least one incoming rally' };
  const threats = list.map(t => ({ name: t.name || 'Unnamed rally', weight: t.weight, P: prepareSide(fightSide(t.side, 'rally'), H) }));
  const empty = threats.find(t => !sum(t.P.troops));
  if (empty) return { error: `Give "${empty.name}" some troops first, or untick it` };
  return { scenario: threatScenario(threats, o), label: list.length > 1 ? `${list.length} possible rallies` : threats[0].name, warnings: warn(list.map(t => [t.name, t.side, 'rally'])) };
}
const warn = list => list.map(([name, side, role]) => [name, presetWarning(side, role)]).filter(([, w]) => w).map(([name, w]) => `${name}: ${w}`);

// Everything a result depends on, to tell whether the inputs have changed since a search.
const IGNORED = new Set(['showAvail', 'entryMode', 'name', 'player', 'tab']);
function inputSignature(mode) {
  const J = job(mode), kind = mode === 'garrison' ? J.search.objective : 'rally';
  const foes = kind === 'rally' ? [J.enemy, session.rally.target?.troops] : kind === 'waves' ? J.chain.waves
    : J.threats.filter(t => (kind === 'single' ? t.id === J.search.single : t.on));
  return JSON.stringify([J.mine, foes, J.search, state.customHeroes, state.maxGen, simOpts()], (k, v) => (IGNORED.has(k) ? undefined : v));
}

// ---------- page ----------
export function renderSearch() {
  const mode = state.mode, garrison = mode === 'garrison';
  const J = job(), S = J.search, H = heroes();
  const actual = actualArmy(J.mine);
  const n = sideTroops(J.mine);
  const target = session.rally.target;
  const running = !!session[mode].jobs.search;
  const noun = garrison ? 'garrison' : 'rally';
  const currentWarning = presetWarning(J.mine, roleOf(mode));
  keepFocus(() => {
    $('#tab-search').innerHTML = `
  <div class="grid">
    ${!garrison && target ? `<div class="card wide highlight">
      <div class="row"><b class="t-cav">Target: ${esc(target.label)}</b>
        <span class="mono small">${fmt(sum(target.troops))} troops · ${typeTroops(target.troops)}</span>
        <span class="spacer"></span><button class="ghost small" data-act="cleartarget">Use the full garrison instead</button></div>
      <p class="small muted" style="margin:6px 0 0">Same stats and skills as the target garrison, with only the troops left after the earlier wave(s). "+ Wave" on a result adds it to the chain.</p>
    </div>` : ''}
    ${garrison ? goalCard(J) : ''}
    <div class="card">
      <h2>${garrison ? 'Garrison' : 'Rally'} to build</h2>
      <p class="small muted">Uses the account stats, tiers and leaders from "${mineName(mode)}". A joiner's own stats and gear never count, only their first skill and their troops.</p>
      <label class="chk"><input type="checkbox" data-bind="${mode}.search.useActual" data-rerender-search ${S.useActual ? 'checked' : ''}> Use the real army: each player's availability on "${mineName(mode)}" (max per type and march size, or what they send now), up to its capacity</label>
      <div class="tablewrap"><table>
        ${S.useActual ? `<tr><td>${garrison ? 'Garrison' : 'Rally'} size</td><td class="mono">${fmt(actual.capacity)}${actual.cap !== Infinity ? ` <span class="muted small">(cap ${fmt(actual.cap)})</span>` : ''}</td></tr>
          ${TYPES.map(t => `<tr><td>${tname(t)} available</td><td class="mono">${fmt(actual.limits[t])}</td></tr>`).join('')}`
    : `<tr><td>${garrison ? 'Garrison' : 'Rally'} size (troops)</td><td>${numIn(`${mode}.search.capacity`, `placeholder="${sum(n) || 100000}"`)}</td></tr>
          ${TYPES.map(t => `<tr><td>Max ${tname(t)} available</td><td>${numIn(`${mode}.search.limits.${t}`, 'placeholder="no limit"')}</td></tr>`).join('')}`}
        <tr><td>Troop split step</td><td><select data-bind="${mode}.search.step" data-num>${opts([[5, '5% (slower)'], [10, '10%'], [20, '20%'], [25, '25%']], S.step)}</select></td></tr>
      </table></div>
      <h3 style="margin-top:12px">Leader trios to try</h3>
      ${trioChoices(mode).map(c => `<label class="chk block"${c.ok ? '' : ` title="${esc(c.why)}"`}><input type="checkbox" data-bind="${mode}.search.presets.${c.id}" ${S.presets[c.id] && c.ok ? 'checked' : ''} ${c.ok ? '' : 'disabled'}> <span class="${c.ok ? '' : 'muted'}">${esc(c.label)}${c.ok ? '' : ` (${esc(c.why)})`}</span></label>`).join('')}
      ${currentWarning ? warnBox(`Your trio isn't searched. ${currentWarning}`) : ''}
      <p class="small muted">Only the ${garrison ? 'Defensive' : 'Offensive'} preset is offered here: the other one includes widget skills that don't work for ${garrison ? 'defenders' : 'attackers'}. To try that trio, pick its heroes on "${mineName(mode)}".</p>
    </div>
    <div class="card">
      <h2>Joiners you can call in</h2>
      ${+state.maxGen ? `<p class="small t-cav">Server gen ${+state.maxGen}: later-generation heroes are hidden and not searched.</p>` : ''}
      <div class="row small" style="margin-bottom:6px">
        <label class="chk"><input type="radio" name="${mode}-poolsrc" data-bind="${mode}.search.poolSource" value="manual" data-rerender-search ${S.poolSource !== 'roster' ? 'checked' : ''}> Manual pool</label>
        <label class="chk"><input type="radio" name="${mode}-poolsrc" data-bind="${mode}.search.poolSource" value="roster" data-rerender-search ${S.poolSource === 'roster' ? 'checked' : ''}> My ${noun}'s joiners (heroes each one owns, one hero per player)</label>
      </div>
      ${S.poolSource === 'roster' ? rosterSummary(mode) : `<p class="small muted">How many players can join with each first hero, and their skill level. Set 0 to leave one out.</p>
      <div class="tablewrap pool"><table class="small">
        <tr><th>Hero</th><th>Skill</th><th class="num">Players</th><th class="num">Lvl</th></tr>
        ${Object.keys(S.pool).filter(h => H[h] && genOk(H[h])).sort().map(h => `<tr><td>${heroTags([h])}</td><td class="muted">${esc(firstEff(H[h], S.pool[h]?.level ?? 5))}</td>
          <td class="num">${numIn(`${mode}.search.pool.${pathKey(h)}.count`, `style="width:56px" aria-label="${esc(h)} players"`)}</td>
          <td class="num"><select data-bind="${esc(`${mode}.search.pool.${pathKey(h)}.level`)}" data-num aria-label="${esc(h)} skill level">${opts([1, 2, 3, 4, 5].map(l => [l, l]), S.pool[h]?.level ?? 5)}</select></td></tr>`).join('')}
      </table></div>`}
    </div>
    <div class="card wide">
      <div class="row"><button class="primary" data-act="search" ${running ? 'disabled' : ''}>${garrison ? 'Find a winning garrison' : 'Find a winning rally'}</button>
        <button class="ghost" data-act="cancelsearch" ${running ? '' : 'hidden'}>Cancel</button>
        <span class="small muted" id="search-info" role="status"></span></div>
      <div class="progress" id="search-prog" ${running ? '' : 'hidden'}><div></div></div>
      <div id="search-out"></div>
    </div>
  </div>`;
  });
  paintProgress(session[mode].jobs.search, 'search-prog');
  renderResults();
}

export function paintProgress(token, id) {
  const bar = token && token.mode === state.mode ? $(`#${id} > div`) : null;
  if (bar) bar.style.width = `${token.progress * 100}%`;
}

function goalCard(J) {
  const S = J.search;
  const on = J.threats.filter(t => t.on);
  const radio = (v, text) => `<label class="chk block"><input type="radio" name="garrison-goal" data-bind="garrison.search.objective" value="${v}" data-rerender-search ${S.objective === v ? 'checked' : ''}> <span>${text}</span></label>`;
  return `<div class="card wide">
      <h2>What should it hold against?</h2>
      ${radio('list', `<b>All ticked rallies</b> (${on.length}: ${esc(on.map(t => t.name).join(', ')) || 'none'}). It isn't known which one will come, and each hits the full garrison. The worst case counts first, then the average.`)}
      ${radio('single', '<b>One rally</b>')}
      ${S.objective === 'single' ? `<div class="indent"><select data-bind="garrison.search.single" data-rerender-search aria-label="Rally to hold against">${opts(J.threats.map(t => [t.id, t.name || 'Unnamed rally']), S.single)}</select></div>` : ''}
      ${radio('waves', `<b>Successive rallies</b> (${J.chain.waves.length} wave${J.chain.waves.length === 1 ? '' : 's'} from "Hold successive rallies"). Survivors carry over to the next wave, plus any reinforcements.`)}
    </div>`;
}

function rosterSummary(mode) {
  const list = job(mode).mine.joiners;
  if (!list.length) return `<p class="small muted">No joiners on "${mineName(mode)}" yet.</p>`;
  return `<p class="small muted">Each joiner can be given any hero they own (set under <b>Availability</b> on "${mineName(mode)}", or their picked hero), at their own skill level. Nobody is given two heroes.</p>
    <div class="tablewrap"><table class="small">${list.map((j, i) => `<tr><td>${esc(j.player || 'Joiner ' + (i + 1))}</td><td>lvl ${esc(j.level)}</td><td>${heroTags(ownedHeroes(j))}</td></tr>`).join('')}</table></div>`;
}

// ---------- running ----------
async function runSearch() {
  const mode = state.mode, J = job(), S = J.search;
  if (session[mode].jobs.search) return;
  const H = heroes(), role = roleOf(mode);
  const built = buildScenario(mode, H);
  if (built.error) { toast(built.error); return; }
  const presets = trioChoices(mode).filter(c => c.ok && S.presets[c.id]).map(c => c.id);
  if (!presets.length) { toast('Pick at least one leader trio that fits this job'); return; }

  // Snapshot the inputs: editing during the search doesn't affect it.
  const side = clone(J.mine);
  const army = actualArmy(side);
  const useActual = !!S.useActual, roster = S.poolSource === 'roster';
  const capacity = useActual ? army.capacity : (+S.capacity || sum(sideTroops(side)) || 100000);
  const limits = useActual ? army.limits : clone(S.limits);
  if (!(capacity > 0)) { toast(`Add troops on "${mineName(mode)}", or untick "Use the real army"`); return; }
  const pool = roster ? rosterPoolByLevel(side.joiners).filter(p => !H[p.hero] || genOk(H[p.hero])) : genPool(mode);
  if (roster && !pool.length) { toast('No joiner has a usable hero: pick heroes, or tick "heroes they can bring" under Availability'); return; }
  const signature = inputSignature(mode);

  const token = startJob(mode, 'search');
  session[mode].lastSearch = null;
  renderSearch();
  const t0 = performance.now();
  try {
    const out = await searchSide({
      side, scenario: built.scenario, heroes: H, pool, capacity, step: +S.step || 10, limits, presets,
      rows: useActual ? army.rows : null,
      splitOk: useActual ? n => feasibleSplit(n, army.rows) : null,
      mixForSplit: useActual ? n => { const al = allocate(n, army.rows); return al ? mixFromAlloc(al, side) : null; } : null,
      setOk: roster ? (_, set) => matchRoster(set, side.joiners) != null : null,
      mcRuns: MC_RUNS, seed: DEFAULT_SEED,
      onProgress: p => { token.progress = p; if (token.alive() && view.tab === 'search') paintProgress(token, 'search-prog'); },
      shouldStop: () => !token.alive(),
    });
    if (!token.alive()) return;
    session[token.mode].lastSearch = {
      mode: token.mode, role, out, side, rows: army.rows, roster, useActual, capacity, signature,
      scenario: built.scenario, label: built.label, warnings: built.warnings, heroes: H,
      seconds: (performance.now() - t0) / 1000,
    };
    if (state.mode !== token.mode) toast(`The ${token.mode === 'rally' ? 'Rally' : 'Garrison'} search is done. Its results are in that job.`);
  } catch (e) {
    if (!(e instanceof SearchStopped) && token.alive()) toast(`The search failed: ${e.message}`);
  } finally {
    endJob(token);
    if (state.mode === token.mode && view.tab === 'search') renderSearch();
  }
}

// ---------- results ----------
// Only ever this job's own results.
function currentResult() {
  const L = session[state.mode].lastSearch;
  return L?.mode === state.mode ? L : null;
}
const isStale = L => L.signature !== inputSignature(L.mode);
const chanceOf = x => x.chance || x.extra;
const leadersOf = (L, x) => esc(x.preset === 'current' ? trioNames(L.side) : presetName(x.preset));

const verdictOf = (L, x) => threatVerdict(x.results, L.scenario.threats.map(t => t.name));
const waveName = (L, i) => `wave ${i + 1} (${L.scenario.waves[i]?.name ?? ''})`;

// Who stops this garrison. Draws and unfinished fights aren't losses, so they're listed separately.
function whoStopsIt(L, x) {
  if (L.scenario.kind === 'waves') {
    const f = x.hold.fail;
    return !f ? [] : [`${{ draw: 'Draw in', timeout: 'No result in' }[f.kind] || 'Falls in'} ${waveName(L, f.index)}`];
  }
  if (L.scenario.kind !== 'threats') return [];
  const v = verdictOf(L, x);
  return [['Beaten by', v.beatenBy], ['Draw with', v.draws], ['No result against', v.noResult]]
    .filter(([, list]) => list.length).map(([what, list]) => `${what} ${list.join(', ')}`);
}
const stopLines = (L, x) => whoStopsIt(L, x).map(t => `<div class="small muted">${esc(t)}</div>`).join('');

function resultBadge(L, x) {
  if (L.scenario.kind === 'waves') {
    const h = x.hold;
    if (h.allHeld) return `<span class="badge ok">${h.total > 1 ? `holds all ${h.total} waves` : 'holds'}</span>`;
    return `<span class="badge ${h.held ? 'warn' : 'bad'}">holds ${h.held} of ${h.total} waves</span>`;
  }
  if (L.scenario.kind === 'threats') {
    const v = verdictOf(L, x);
    return `<span class="badge ${v.success ? 'ok' : v.beatenBy.length === v.total ? 'bad' : 'warn'}">${v.label}</span>`;
  }
  return outcomeBadge(fightView(x.r, 'rally'), ['WIN', 'loss']);
}

const threatLine = (L, x, i) => {
  const v = fightView(x.results[i], 'garrison');
  const c = chanceOf(x);
  return `${esc(L.scenario.threats[i].name)}: ${outcomeBadge(v, ['holds', 'falls'])} ${fmt(v.ownLeft)} troops left, attackers lose ${fmt(v.foeLost)}, ${fmt(v.foeLeft)} attackers left${c ? ` · hold chance ${pct(c.mcs[i].holdRate)}, draw ${pct(c.mcs[i].drawRate)}` : ''}`;
};

// Columns for each kind of search: [heading, title, cell(L, x)]
const COLUMNS = {
  rally: [
    ['You lose', '', (L, x) => fmt(x.r.lost[0])],
    ['Garrison loses', '', (L, x) => fmt(x.r.lost[1])],
    ['Garrison left', '', (L, x) => fmt(sum(x.r.remaining[1]))],
    ['Trade', 'Garrison casualties / your casualties', (L, x) => fmt(x.r.trade, 2)],
    ['Dead: you / them', 'Permanent deaths under the casualty rules on the Simulate tab. Not used for ranking.', (L, x) => { const f = fightCasualties(x.r, state.rally.casualty); return `${fmt(f.att.dead)} / ${fmt(f.def.dead)}`; }],
    ['Rounds', '', (L, x) => x.r.rounds],
  ],
  threats: [
    ['Worst attacker', 'The hardest attacker for this garrison (expected value)', (L, x) => esc(L.scenario.threats[x.summary.worst].name)],
    ['Troops left', 'Against the worst attacker (expected value)', (L, x) => { const v = fightView(x.r, 'garrison'); return `${fmt(v.ownLeft)} <div class="small muted">${pct(v.ownLeft / v.ownStart)}</div>`; }],
    ['Attacker losses', 'In the fight with the worst attacker (expected value)', (L, x) => { const v = fightView(x.r, 'garrison'); return `${fmt(v.foeLost)} <div class="small muted">${fmt(v.foeLeft)} left</div>`; }],
    ['Average margin', 'Weighted average of (share of your troops left − share of attackers left). 100% is perfect, −100% the worst.', (L, x) => pct(x.summary.avgMargin, 1)],
  ],
  waves: [
    ['Waves held', 'Clean holds before the first wave that isn\'t one', (L, x) => `${x.hold.held} / ${x.hold.total}`],
    ['Worst attacker', 'The wave that ended the streak. If every wave was held: the one that cost the largest share of your garrison at that point.', (L, x) => (x.hold.hardest < 0 ? '—' : esc(waveName(L, x.hold.hardest)))],
    ['Troops left', 'After the last wave, if every wave was held', (L, x) => (x.hold.allHeld ? fmt(x.hold.left) : '—')],
    ['Attacker losses', 'Over all counted waves, up to and including the one that ended the streak', (L, x) => fmt(x.hold.foeLost)],
    ['Attackers left', 'In the wave that ended the streak', (L, x) => (x.hold.fail ? fmt(x.hold.fail.foeLeft) : '—')],
  ],
};
const CHANCE = {
  rally: ['Win chance', 'Share of random fights the rally wins. Draws don\'t count as wins.', c => pct(c.success)],
  threats: ['Hold chance', 'Share of random fights held, against the rally that\'s hardest to hold. Draws don\'t count as held.', (c, L) => (L.scenario.threats.length > 1 ? `${pct(c.worstHold)} <div class="small muted">worst: ${esc(L.scenario.threats[c.worst].name)}<br>average ${pct(c.avgHold)}</div>` : pct(c.worstHold))],
  waves: ['All waves held', 'Share of random sequences where every wave is a clean hold', c => `${pct(c.mc.holdAll)} <div class="small muted">average ${fmt(c.mc.avgWavesHeld, 2)} waves</div>`],
};

function minText(m) {
  if (m.size == null) return `<span title="Tested ${m.tested} sizes up to ${fmt(m.hi)}">none up to ${fmt(m.hi)}</span>`;
  if (m.monotonic) return `<span title="The smallest size found in expected value. All larger sizes sampled also worked (${m.tested} tested, up to ${fmt(m.hi)}). Sizes in between weren't all tested.">${fmt(m.size)}</span>`;
  return `${fmt(m.size)} <span class="badge warn" title="Larger isn't always better here: ${esc(m.failsAbove.slice(0, 4).map(v => fmt(v)).join(', '))}${m.failsAbove.length > 4 ? ' and others' : ''} failed">not steady</span>
    <div class="small muted">${m.reliableFrom ? `all sampled sizes work from ${fmt(m.reliableFrom)}` : 'the largest sizes fail'}</div>`;
}

function rankingText(L) {
  const kind = L.scenario.kind, n = L.out.checked;
  const avg = {
    rally: 'wins first, then fewest own losses; without a win, most garrison destroyed, then fewest own losses',
    threats: 'holds every rally first, then the weighted share it holds, then the worst margin (gaps under 0.5 points are ties), then the average margin',
    waves: 'most waves held, then most troops left, then fewest attackers left in the wave that ended the streak',
  }[kind];
  const mc = {
    rally: 'win chance in 5-point steps, then fewest average losses (if the chance is about 0, most garrison destroyed)',
    threats: 'worst hold chance, then average hold chance (both in 5-point steps), then the worst average margin, then the average margin',
    waves: 'average waves held (in 0.05-wave steps), then average troops left, then fewest attackers left',
  }[kind];
  return `<p class="small muted"><b>How it's ranked.</b> The ${n} rows marked MC come first, ordered by their chances from ${L.out.mcRuns} random fights per opponent: ${mc}. The rest are ordered by one expected-value fight: ${avg}. The MC rows were chosen with that same expected-value ranking, so a set that only looks good with luck can be missed. The random fights use a fixed seed (${L.out.seed}), so the same search gives the same order. Result, losses and troops left are always expected value. A draw is neither a win nor a hold. "Check" adds the chances for one row (${CHECK_RUNS} random fights) and looks for its smallest working size, without changing the order.</p>`;
}

// Shown when nothing succeeds. These never call a partial hold a win.
function noneText(L) {
  const size = `with ${fmt(L.capacity)} troops (expected value).`;
  if (L.scenario.kind === 'waves') return `No tested garrison holds every wave ${size}`;
  if (L.scenario.kind === 'threats') return `No tested garrison holds against ${L.scenario.threats.length > 1 ? `all ${L.scenario.threats.length} attackers` : esc(L.label)} ${size}`;
  return `No tested rally wins ${size}`;
}
function closestText(L) {
  const waves = L.scenario.kind === 'waves';
  if (!waves && L.scenario.threats.length < 2) return '';
  const most = Math.max(...L.out.results.map(x => (waves ? x.hold.held : x.summary.heldCount)));
  const total = waves ? L.out.results[0].hold.total : L.scenario.threats.length;
  return `The most any of them holds is ${most} of ${total} ${waves ? 'waves' : 'attackers'}.`;
}

export function renderResults() {
  const box = $('#search-out'), info = $('#search-info');
  if (!box) return;
  const L = currentResult();
  if (!L) {
    box.innerHTML = '';
    if (info) info.textContent = session[state.mode].jobs.search ? 'Searching… You can switch tabs or jobs while it runs.' : '';
    return;
  }
  const { out } = L, kind = L.scenario.kind, garrison = L.mode === 'garrison';
  info.textContent = `${fmt(out.total)} fights in ${fmt(L.seconds, 1)}s · ${fmt(L.capacity)} troops · vs ${L.label}`;
  const notes = L.warnings.map(warnBox).join('')
    + (isStale(L) ? warnBox('The setup or settings have changed since this search, so these results may be out of date. Search again to update them.') : '');
  if (!out.results.length) {
    box.innerHTML = `${notes}<p class="danger">${out.excluded.length && !out.splits ? 'No leader trio that fits this job was left to search.' : 'No troop split can be sent with these limits. Check each player\'s availability.'}</p>`;
    return;
  }
  const { results, bestByArch } = out;
  const good = results.filter(r => r.success).length;
  const cols = COLUMNS[kind], chance = CHANCE[kind];
  const never = kind === 'threats' && L.scenario.threats.length > 1
    ? L.scenario.threats.filter((_, i) => !results.some(x => x.summary.held[i])).map(t => t.name) : [];
  const width = 6 + cols.length + 3 + 1;
  const row = (x, i) => {
    const c = chanceOf(x);
    const min = x.min ? minText(x.min) : '';
    return `${i === out.checked && i ? `<tr class="divider"><td colspan="${width}">Not checked with random fights: ranked by expected value only</td></tr>` : ''}<tr>
    <td>${i + 1}${x.chance ? ' <span class="badge gold" title="Ranked by random fights">MC</span>' : ''}</td>
    <td>${resultBadge(L, x)}${stopLines(L, x)}</td>
    <td class="small">${leadersOf(L, x)}</td>
    <td class="small">${heroTags(x.joiners)}${x.alternatives.length ? `<div class="muted" title="${esc(x.alternatives.map(a => a.join(', ')).join('\n'))}">+ ${x.alternatives.length === 8 ? '8 or more' : x.alternatives.length} equal set${x.alternatives.length > 1 ? 's' : ''} (expected value)</div>` : ''}</td>
    <td>${splitBar(x.split.n)}<span class="small mono">${x.split.pct.inf}/${x.split.pct.cav}/${x.split.pct.arc}</span></td>
    ${cols.map(([, , cell]) => `<td class="num">${cell(L, x)}</td>`).join('')}
    <td class="num">${c ? chance[2](c, L) : '—'}</td>
    <td class="num">${c ? pct(c.draw) : '—'}</td>
    <td class="num">${min || `<button class="icon" data-act="wr" data-i="${i}" title="Random-fight chances and the smallest size that works" ${x.checking ? 'disabled' : ''}>${x.checking ? '…' : 'Check'}</button>`}</td>
    <td class="nowrap"><button class="ghost small" data-act="applyres" data-i="${i}" title="Load into ${mineName(L.mode)}">Use</button> ${garrison ? `<button class="ghost small" data-act="checkwaves" data-i="${i}" title="Test this garrison against the waves on Hold successive rallies. My garrison doesn't change.">Check waves</button>` : `<button class="ghost small" data-act="addwaveres" data-i="${i}" title="Add to the rally chain">+ Wave</button>`}</td>
    <td>${kind === 'threats' && x.results.length > 1 ? `<details class="small"><summary>Each rally</summary>${x.results.map((_, k) => `<div class="nowrap">${threatLine(L, x, k)}</div>`).join('')}</details>` : ''}</td>
  </tr>`;
  };
  const archText = x => {
    const c = chanceOf(x);
    const chances = c ? ` · ${garrison ? (kind === 'waves' ? 'all held' : 'hold') : 'win'} chance ${pct(c.success)}, draw ${pct(c.draw)}` : '';
    if (kind === 'waves') return `${x.hold.allHeld ? `${fmt(x.hold.left)} troops left` : `${fmt(x.hold.fail?.foeLeft)} attackers left when the streak ends`}${chances}`;
    if (kind === 'threats') return `worst attacker ${esc(L.scenario.threats[x.summary.worst].name)} · margin ${pct(x.summary.worstMargin, 1)}${chances}`;
    return `${x.success ? `lose ${fmt(x.r.lost[0])} to destroy ${fmt(x.r.lost[1])}` : `destroys ${fmt(x.r.lost[1])} of ${fmt(sum(x.r.start[1]))}`}${chances}`;
  };
  const summary = good
    ? `<b class="t-cav">${good}</b> of the ${results.length} results below ${garrison ? (kind === 'waves' ? 'hold every wave' : `hold against ${L.scenario.threats.length > 1 ? 'all the attackers searched' : esc(L.label)}`) : 'win'} (expected value).`
    : `<b class="danger">${noneText(L)}</b> The ${garrison ? 'garrisons' : 'rallies'} below are only the closest options${garrison ? `, not winning garrisons. ${closestText(L)}` : ', and none of them wins.'} Try more troops, other joiners, or check the stats.`;
  box.innerHTML = `${notes}
    <p class="${good ? '' : 'note warnbox'}">${summary}</p>
    <h2 class="section">${good ? 'Best of each army type' : `Closest of each army type (none ${garrison ? 'holds' : 'wins'}${kind === 'threats' && L.scenario.threats.length > 1 ? ' against all' : kind === 'waves' ? ' every wave' : ''})`}</h2>
    <p class="small muted">Verdicts are expected value: one fight per attacker, with chances counted as averages. The hold${garrison ? '' : ', win'} and draw chances come from random fights, so they can disagree with a close verdict.</p>
    <div class="archetypes">${ARCHETYPES.map(a => {
    const b = bestByArch[a];
    if (!b) return `<div class="arch"><div class="t">${a}</div><div class="small muted">Not possible with these limits or this split step</div></div>`;
    return `<div class="arch ${b.success ? 'win' : 'lose'}"><div class="t">${a} ${resultBadge(L, b)}</div>
        <div class="small">${b.split.pct.inf}/${b.split.pct.cav}/${b.split.pct.arc} · ${leadersOf(L, b)}</div>
        <div class="small muted">${esc(b.joiners.join(', ')) || 'no joiners'}</div>
        ${stopLines(L, b)}
        <div class="small">${archText(b)}</div></div>`;
  }).join('')}</div>
    <h2 class="section">${good ? 'Ranked results' : 'Closest options'}</h2>
    ${never.length ? warnBox(`None of these results holds against ${never.join(', ')}. The other rallies still shape the ranking. To find the best garrison without ${never.length > 1 ? 'them' : 'it'}, untick ${never.length > 1 ? 'them' : 'it'} on Incoming rallies.`) : ''}
    ${out.trimmed ? warnBox('There were too many strong joiner sets to test them all on every split, so some were dropped after quick test fights. A slightly better set may be missing.') : ''}
    <div class="tablewrap"><table class="results">
      <tr><th>#</th><th>Result (expected value)</th><th>Leaders</th><th>Joiners (4 count)</th><th>Inf/Cav/Arc %</th>${cols.map(([h, t]) => `<th class="num" title="${esc(t)}">${h}</th>`).join('')}<th class="num" title="${esc(chance[1])}">${chance[0]}</th><th class="num" title="${kind === 'threats' ? 'The highest draw chance against any one rally' : 'Both sides wiped out: neither a win nor a hold'}">Draw</th><th class="num" title="Expected value, same troop mix and tiers">Smallest size</th><th></th><th></th></tr>
      ${results.map(row).join('')}
    </table></div>
    ${rankingText(L)}
    <p class="small muted">Tested ${out.finalists} joiner sets on ${fmt(out.splits)} troop splits, after comparing ${fmt(out.combos)} distinct trio + joiner combinations. Every set that no other set beats on attack and defense for each troop type was kept${out.trimmed ? ', except those mentioned above' : ''}. Troop splits are tested in steps, so a better split can fall between two steps.</p>`;
}

// Chances and smallest size for one row. The row is taken now, so the result can't land elsewhere.
function checkResult(i) {
  const L = currentResult(), x = L?.out.results[i];
  if (!x || x.checking || x.min) return;
  x.checking = true;
  keepFocus(renderResults);
  setTimeout(async () => {
    try {
      const P = prepareEntry(L.side, L.role, L.heroes, x);
      if (!x.chance) x.extra = await L.scenario.chance(P, { runs: CHECK_RUNS, seed: DEFAULT_SEED });
      x.min = minSizeFor(P, L.scenario);
    } catch (e) { toast(`The check failed: ${e.message}`); }
    x.checking = false;
    if (currentResult() === L && view.tab === 'search') keepFocus(renderResults);
  }, 10);
}

// Load a result into this job's own side. Heroes go to players who can bring them, and troops
// are split within each player's limits as they were when the search ran.
function applyResult(i) {
  const L = currentResult(), x = L?.out.results[i];
  if (!x) return;
  const key = `${L.mode}.mine`;
  const mine = state[L.mode].mine;
  const H = heroes();
  const chosen = x.set.filter(s => !isNoop(getHero(H, s.hero)));
  // After "Use", joiners' picked heroes change. Match against who they were during the search,
  // as long as the list still lines up.
  const sameList = mine.joiners.length === L.side.joiners.length;
  let match = chosen.map((_, k) => k);
  if (L.roster) {
    match = sameList ? matchRoster(chosen, L.side.joiners) : null;
    if (!match) { toast('Your joiners have changed since this search. Search again.'); return; }
  }
  const next = clone(mine);
  if (x.preset !== 'current') next.leaderPreset = x.preset;
  else if (next.leaderPreset !== L.side.leaderPreset || TYPES.some(t => next.leaders[t]?.hero !== L.side.leaders[t]?.hero)) {
    toast(`Your leaders on "${mineName(L.mode)}" have changed since this search. Search again, or change them back.`);
    return;
  }
  while (next.joiners.length < (L.roster ? 0 : chosen.length)) next.joiners.push({ player: '', hero: '', level: 5, troops: { inf: 0, cav: 0, arc: 0 } });
  const assigned = new Map(chosen.map((s, k) => [match[k], s]));
  next.joiners.forEach((j, k) => {
    const s = assigned.get(k);
    j.hero = s ? s.hero : ''; // troops only, so they can't push a chosen skill out of the top 4
    if (s) j.level = s.level;
  });
  const rows = L.useActual && sameList ? L.rows : actualArmy(next).rows;
  const alloc = allocate(x.split.n, rows);
  const blank = () => ({ inf: 0, cav: 0, arc: 0 });
  if (alloc) {
    next.leaderTroops = alloc[0];
    next.joiners.forEach((j, k) => { j.troops = alloc[k + 1] || blank(); });
  } else {
    // The split doesn't fit the per-player limits: keep the joiners' troops and let the leader
    // make up the rest.
    const js = blank();
    for (const j of next.joiners) for (const t of TYPES) js[t] += +j.troops?.[t] || 0;
    next.leaderTroops = Object.fromEntries(TYPES.map(t => [t, Math.max(0, x.split.n[t] - js[t])]));
  }
  state[L.mode].mine = { ...next, role: L.role };
  syncRatio(key);
  save();
  renderResults();
  const now = sideTroops(next);
  const exact = TYPES.every(t => now[t] === x.split.n[t]);
  // The troops can match while the result doesn't: who sends them decides the tier mix. So replay
  // the search's own fights with the side that was just loaded.
  if (exact && !sameResult(L.scenario.evaluate(prepareSide(fightSide(next, L.role), L.heroes)).key, x.key)) {
    toast(`Loaded into ${mineName(L.mode)}, but the result will differ from the search: these players send a different mix of troop tiers. Check it on Simulate, or search with "Use the real army".`);
    return;
  }
  toast(exact ? `Loaded into ${mineName(L.mode)}${alloc ? ', with heroes and troops for each player' : '. The leader makes up the rest of each troop type'}`
    : `Loaded the heroes, but the troops don't match this result (${TYPES.map(t => fmt(now[t])).join(' / ')} instead of ${TYPES.map(t => fmt(x.split.n[t])).join(' / ')}): players' troops or the capacity don't fit it. Adjust them before relying on this result.`);
}

// Rounding can differ by a troop when skills are added in another order, so allow a tiny gap.
const sameResult = (a, b) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= 1e-4 * Math.max(1, Math.abs(v)));

// Test a garrison result against the successive rallies, without loading it into My garrison.
function checkWaves(i) {
  const L = currentResult(), x = L?.out.results[i];
  if (L?.mode !== 'garrison' || !x) return;
  session.garrison.candidate = { label: `search result ${i + 1} (${x.joiners.join(', ') || 'no joiners'})`, side: L.side, entry: x };
  nav.show('chain');
  if (!state.garrison.chain.waves.length) toast('Add the waves this garrison should face');
}

// For the chain tab: result i of this job, with the side it was found for.
export function searchResult(i) {
  const L = currentResult(), x = L?.out.results[i];
  return x ? { x, side: L.side, mode: L.mode } : null;
}
export function startSearch() { return runSearch(); }

registerActions({
  search: () => { runSearch(); },
  cancelsearch: () => { cancelJob(state.mode, 'search'); renderSearch(); },
  wr: ({ i }) => checkResult(+i),
  applyres: ({ i }) => applyResult(+i),
  checkwaves: ({ i }) => checkWaves(+i),
  cleartarget: () => { session.rally.target = null; session.rally.lastSearch = null; cancelJob('rally', 'search'); renderSearch(); },
});
