// Search tab for both jobs: "Find a winning rally" and "Find a winning garrison".
// A search runs on a snapshot of its inputs. Results belong to this page only.
import { TYPES, LEADER_PRESETS } from '../db.js';
import { JOB } from '../job.js';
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
import { state, save, job, session, heroes, simOpts, pathKey, setSide, syncRatio, startJob, endJob, cancelJob } from '../state.js';
import {
  $, fmt, pct, esc, sum, tname, numIn, opts, splitBar, typeTroops, firstEff, genOk, heroTags, trioNames,
  help, section, panel, keepFocus, registerActions, toast,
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
// The joiner pool when it doesn't come from the players, minus heroes above the server generation.
// "All joiners" is every hero whose first skill does something, at level 5, with no player limit.
// Otherwise it's the numbers entered under "Choose heroes".
export function genPool() {
  const H = heroes();
  if (job().search.poolSource === 'all') {
    return Object.keys(H).filter(h => genOk(H[h]) && !isNoop(H[h])).map(hero => ({ hero, count: Infinity, level: 5 }));
  }
  return Object.entries(job().search.pool)
    .filter(([hero]) => !H[hero] || genOk(H[hero]))
    .map(([hero, p]) => ({ hero, count: +p?.count || 0, level: +p?.level || 5 }));
}
// Leader trios this job may try: the user's own, plus the presets that fit its role.
function trioChoices(mode) {
  const J = job(), role = roleOf(mode), o = { maxGen: job().maxGen, heroes: heroes() };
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
    const target = session.target;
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
  if (!list.length) return { error: 'Include at least one incoming rally' };
  const threats = list.map(t => ({ name: t.name || 'Unnamed rally', weight: t.weight, P: prepareSide(fightSide(t.side, 'rally'), H) }));
  const empty = threats.find(t => !sum(t.P.troops));
  if (empty) return { error: `Give "${empty.name}" some troops first, or don't include it` };
  return { scenario: threatScenario(threats, o), label: list.length > 1 ? `${list.length} possible rallies` : threats[0].name, warnings: warn(list.map(t => [t.name, t.side, 'rally'])) };
}
const warn = list => list.map(([name, side, role]) => [name, presetWarning(side, role)]).filter(([, w]) => w).map(([name, w]) => `${name}: ${w}`);

// Everything a result depends on, to tell whether the inputs have changed since a search.
const IGNORED = new Set(['showAvail', 'petGen', 'entryMode', 'name', 'player']);
function inputSignature(mode) {
  const J = job(), kind = mode === 'garrison' ? J.search.objective : 'rally';
  const foes = kind === 'rally' ? [J.enemy, session.target?.troops] : kind === 'waves' ? J.chain.waves
    : J.threats.filter(t => (kind === 'single' ? t.id === J.search.single : t.on));
  return JSON.stringify([J.mine, foes, J.search, state.customHeroes, job().maxGen, simOpts()], (k, v) => (IGNORED.has(k) ? undefined : v));
}

// ---------- page ----------
export function renderSearch() {
  const mode = state.mode, garrison = mode === 'garrison';
  const J = job(), S = J.search, H = heroes();
  const actual = actualArmy(J.mine);
  const n = sideTroops(J.mine);
  const target = session.target;
  const running = !!session.jobs.search;
  const noun = garrison ? 'garrison' : 'rally';
  const currentWarning = presetWarning(J.mine, roleOf(mode));
  keepFocus(() => {
    const poolOn = genPool().filter(x => x.count > 0);
    const done = !!currentResult(); // once there are results, the options fold away unless opened
    const size = S.useActual ? actual.capacity : +S.capacity || sum(n) || 100000;
    const field = (label, control, top = '') => `<dt${top ? ' class="top-align"' : ''}>${label}</dt><dd>${control}</dd>`;
    $('#tab-search').innerHTML = `<div>
    ${section('Search', `
      ${!garrison && target ? `<div class="note warnline">Target: <b>${esc(target.label)}</b> <span class="mono">${typeTroops(target.troops)}</span><span class="spacer"></span><button data-act="cleartarget">Use the full garrison</button></div>` : ''}
      <div class="actionbar"><button class="primary big" data-act="search" ${running ? 'disabled' : ''}>${garrison ? 'Find a winning garrison' : 'Find a winning rally'}</button>
        ${garrison ? goalPicker(J) : ''}
        <button data-act="cancelsearch" ${running ? '' : 'hidden'}>Cancel</button>
        <span class="small muted" id="search-info" role="status"></span></div>
      <div class="progress" id="search-prog" ${running ? '' : 'hidden'}><div></div></div>
      ${currentWarning ? warnBox(`Your trio isn't searched. ${currentWarning}`) : ''}`, garrison ? {
    info: help('what to hold against', 'Any included rally: one of them will come, but you don\'t know which. Each fights your full garrison. Holding against all of them matters most, then holding against as many as possible.\n\nRallies in a row: they come one after another, and your survivors carry over.'),
  } : {})}
    ${panel(`${mode}.search.army`, 'Army and leaders', `<dl class="form">
        ${field('Troops', `<label class="chk"><input type="checkbox" data-bind="${mode}.search.useActual" data-rerender-search ${S.useActual ? 'checked' : ''}> Use my real army</label>${help('using your real army', `Uses what each player on "${mineName(mode)}" can send, up to the capacity. To set their limits, choose Show player details there.\n\nStats, tiers and leaders also come from that tab.`)}`)}
        ${S.useActual ? `${field('Size', `<span class="mono">${fmt(actual.capacity)}</span>`)}${field('Available', `<span class="mono">${typeTroops(actual.limits)}</span>`)}`
    : `${field('Size', numIn(`${mode}.search.capacity`, `placeholder="${sum(n) || 100000}" aria-label="Army size"`))}
          ${TYPES.map(t => field(`Most ${tname(t)}`, numIn(`${mode}.search.limits.${t}`, `placeholder="no limit" aria-label="Most ${t}"`))).join('')}`}
        ${field('Test troop mixes every', `<select data-bind="${mode}.search.step" data-num aria-label="Troop mix step">${opts([[5, '5% (slower)'], [10, '10%'], [20, '20%'], [25, '25%']], S.step)}</select>`)}
        ${field(`Leaders to try ${help('leaders to try', `Only the ${garrison ? 'Defensive' : 'Offensive'} preset works here, because the other includes widget skills for the opposite role. To try other heroes, choose them on "${mineName(mode)}".`)}`,
    `<div>${trioChoices(mode).map(c => `<label class="chk block"${c.ok ? '' : ` title="${esc(c.why)}"`}><input type="checkbox" data-bind="${mode}.search.presets.${c.id}" ${S.presets[c.id] && c.ok ? 'checked' : ''} ${c.ok ? '' : 'disabled'}> <span class="${c.ok ? '' : 'muted'}">${esc(c.label)}${c.ok ? '' : ` (${esc(c.why)})`}</span></label>`).join('')}</div>`, true)}
      </dl>`, { open: !done, meta: `${fmt(size)} troops` })}
    ${panel(`${mode}.search.joiners`, 'Joiners', `
      <div class="actionbar"><div class="segmented" role="radiogroup" aria-label="Where joiners come from">
        <label><input type="radio" name="${mode}-poolsrc" data-bind="${mode}.search.poolSource" value="all" data-rerender-search ${S.poolSource === 'all' ? 'checked' : ''}>All joiners</label>
        <label><input type="radio" name="${mode}-poolsrc" data-bind="${mode}.search.poolSource" value="manual" data-rerender-search ${S.poolSource !== 'roster' && S.poolSource !== 'all' ? 'checked' : ''}>Choose heroes</label>
        <label><input type="radio" name="${mode}-poolsrc" data-bind="${mode}.search.poolSource" value="roster" data-rerender-search ${S.poolSource === 'roster' ? 'checked' : ''}>My ${noun}'s players</label>
      </div>
      ${help('joiners', `All joiners: finds the best joiners possible, whoever your players are. Any hero can be used more than once, with its first skill at level 5.\n\nChoose heroes: enter how many players can bring each hero, and the level of its first skill. Use 0 to leave a hero out.\n\nMy ${noun}'s players: each player on "${mineName(mode)}" gets at most one of their own heroes, at their skill level. Set their heroes under Show player details there.`)}</div>
      ${S.poolSource === 'roster' ? rosterSummary(mode) : S.poolSource === 'all' ? `<p>Any of ${poolOn.length} heroes, at skill level 5. Heroes can repeat.</p>
        ${S.useActual ? `<p class="small muted">Troops still come from "${mineName(mode)}". To test any troop mix, turn off "Use my real army".</p>` : ''}` : `<div class="tablewrap pool" style="margin-top:12px"><table class="fixed">
        <tr><th class="w-type">Hero</th><th>First skill</th><th class="num w-qty">Players</th><th class="w-skill">Level</th></tr>
        ${Object.keys(S.pool).filter(h => H[h] && genOk(H[h])).sort().map(h => `<tr><td>${heroTags([h])}</td><td class="muted small">${esc(firstEff(H[h], S.pool[h]?.level ?? 5))}</td>
          <td class="num">${numIn(`${mode}.search.pool.${pathKey(h)}.count`, `aria-label="${esc(h)} players"`)}</td>
          <td><select data-bind="${esc(`${mode}.search.pool.${pathKey(h)}.level`)}" data-num aria-label="${esc(h)} skill level">${opts([1, 2, 3, 4, 5].map(l => [l, l]), S.pool[h]?.level ?? 5)}</select></td></tr>`).join('')}
      </table></div>`}`,
    { open: !done, meta: `${S.poolSource === 'roster' ? `${J.mine.joiners.length} players` : `${S.poolSource === 'all' ? 'All ' : ''}${poolOn.length} heroes`}${+J.maxGen ? `, up to Gen ${+J.maxGen}` : ''}` })}
    <div id="search-out"></div>
  </div>`;
  });
  paintProgress(session.jobs.search, 'search-prog');
  renderResults();
}

export function paintProgress(token, id) {
  const bar = token ? $(`#${id} > div`) : null;
  if (bar) bar.style.width = `${token.progress * 100}%`;
}

function goalPicker(J) {
  const S = J.search, on = J.threats.filter(t => t.on), n = J.chain.waves.length;
  const radio = (v, text) => `<label><input type="radio" name="garrison-goal" data-bind="garrison.search.objective" value="${v}" data-rerender-search ${S.objective === v ? 'checked' : ''}>${text}</label>`;
  const chosen = {
    list: `<span class="muted">${esc(on.map(t => t.name).join(', ')) || 'No rallies included'}</span>`,
    single: `<select data-bind="garrison.search.single" data-rerender-search aria-label="Rally to hold against">${opts(J.threats.map(t => [t.id, t.name || 'Unnamed rally']), S.single)}</select>`,
    waves: `<span class="muted">${n ? `${n} wave${n === 1 ? '' : 's'} from "Hold successive rallies"` : 'No waves yet'}</span>`,
  }[S.objective];
  return `<span class="muted">against</span>
      <div class="segmented" role="radiogroup" aria-label="Hold against">${radio('list', 'Any included rally')}${radio('single', 'One rally')}${radio('waves', 'Rallies in a row')}</div>
      ${chosen || ''}`;
}

function rosterSummary(mode) {
  const list = job().mine.joiners;
  if (!list.length) return `<p class="empty">No joiners on "${mineName(mode)}" yet.</p>`;
  return `<div class="tablewrap" style="margin-top:12px"><table>${list.map((j, i) => `<tr><td>${esc(j.player || 'Joiner ' + (i + 1))}</td><td>Level ${esc(j.level)}</td><td>${heroTags(ownedHeroes(j))}</td></tr>`).join('')}</table></div>`;
}

// ---------- running ----------
let searchCount = 0; // tells one search's open rows from the next one's
async function runSearch() {
  const mode = state.mode, J = job(), S = J.search;
  if (session.jobs.search) return;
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
  if (!(capacity > 0)) { toast(`Add troops on "${mineName(mode)}", or turn off "Use my real army"`); return; }
  const pool = roster ? rosterPoolByLevel(side.joiners).filter(p => !H[p.hero] || genOk(H[p.hero])) : genPool();
  if (roster && !pool.length) { toast('No joiner has a usable hero: pick heroes, or choose the heroes they can bring under Show player details'); return; }
  const signature = inputSignature(mode);

  const token = startJob('search');
  session.lastSearch = null;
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
    session.lastSearch = {
      id: ++searchCount, mode, role, out, side, rows: army.rows, roster, useActual, capacity, signature,
      scenario: built.scenario, label: built.label, warnings: built.warnings, heroes: H,
      seconds: (performance.now() - t0) / 1000,
    };
    if (view.tab !== 'search') toast(`The search is done. Its results are on "${mode === 'rally' ? 'Find a winning rally' : 'Find a winning garrison'}".`);
  } catch (e) {
    if (!(e instanceof SearchStopped) && token.alive()) toast(`The search failed: ${e.message}`);
  } finally {
    endJob(token);
    if (view.tab === 'search') renderSearch();
  }
}

// ---------- results ----------
const currentResult = () => session.lastSearch;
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
    ['Worst attacker', 'The hardest attacker for this garrison (average fight)', (L, x) => esc(L.scenario.threats[x.summary.worst].name)],
    ['Troops left', 'Against the worst attacker (average fight)', (L, x) => { const v = fightView(x.r, 'garrison'); return `${fmt(v.ownLeft)} <div class="small muted">${pct(v.ownLeft / v.ownStart)}</div>`; }],
    ['Attacker losses', 'In the fight with the worst attacker (average fight)', (L, x) => { const v = fightView(x.r, 'garrison'); return `${fmt(v.foeLost)} <div class="small muted">${fmt(v.foeLeft)} left</div>`; }],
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
  threats: ['Hold chance', 'Share of random fights held, against the rally that\'s hardest to hold. Draws don\'t count as held.', (c, L, x) => (L.scenario.threats.length > 1 ? `${pct(c.worstHold)} <div class="small muted">${c.worst === x.summary.worst ? '' : `against ${esc(L.scenario.threats[c.worst].name)}<br>`}average ${pct(c.avgHold)}</div>` : pct(c.worstHold))],
  waves: ['All waves held', 'Share of random sequences where every wave is a clean hold', c => `${pct(c.mc.holdAll)} <div class="small muted">average ${fmt(c.mc.avgWavesHeld, 2)} waves</div>`],
};

function minText(m) {
  if (m.size == null) return `<span title="Tested ${m.tested} sizes up to ${fmt(m.hi)}">none up to ${fmt(m.hi)}</span>`;
  if (m.monotonic) return `<span title="The smallest size that worked in an average fight. All larger sizes sampled also worked (${m.tested} tested, up to ${fmt(m.hi)}). Sizes in between weren't all tested.">${fmt(m.size)}</span>`;
  return `${fmt(m.size)} <span class="badge warn" title="Larger isn't always better here: ${esc(m.failsAbove.slice(0, 4).map(v => fmt(v)).join(', '))}${m.failsAbove.length > 4 ? ' and others' : ''} failed">not steady</span>
    <div class="small muted">${m.reliableFrom ? `all sampled sizes work from ${fmt(m.reliableFrom)}` : 'the largest sizes fail'}</div>`;
}

function rankingText(L) {
  const kind = L.scenario.kind, out = L.out;
  const avg = {
    rally: 'wins, then fewest losses. If none win, the most garrison destroyed, then fewest losses.',
    threats: 'holding against every rally, then the weighted share held, the worst margin (gaps under 0.5 points are ties) and the average margin.',
    waves: 'most waves held, then most troops left, then fewest attackers left in the wave that ended the streak.',
  }[kind];
  const mc = {
    rally: 'win chance (in 5-point steps), then fewest average losses. If the chance is about 0, the most garrison destroyed.',
    threats: 'worst hold chance, average hold chance (both in 5-point steps), the worst average margin, then the average margin.',
    waves: 'average waves held (in 0.05-wave steps), average troops left, then fewest attackers left.',
  }[kind];
  return panel('search.ranking', 'How results are ranked', `<ul>
      <li>One average fight per opponent picks a shortlist. Its order: ${avg}</li>
      <li>Quick random fights then look for safer troop mixes and joiners near the shortlist.</li>
      <li>The ${out.checked} options checked this way have a chance shown, and are ranked by ${out.mcRuns} random fights per opponent: ${mc}</li>
      <li>The rest keep their average-fight order. A better option can still be missed.</li>
      <li>A draw isn't a win or a hold. The same search always gives the same order.</li>
      <li>Tested ${out.finalists} joiner sets on ${fmt(out.splits)} troop mixes, chosen from ${fmt(out.combos)} different combinations of leaders and joiners. Every set that no other set beats on attack and defense was kept${out.trimmed ? ', except as noted in the warning above' : ''}. A better mix could still fall between two steps.</li>
      <li><b>Check</b> runs ${CHECK_RUNS} random fights if needed, and looks for the smallest army that works. It doesn't change the order.</li></ul>`, { meta: `${fmt(out.total)} fights, ${fmt(L.seconds, 1)} seconds` });
}

// Rows with More open, as `${search id}.${row}`, so they stay open when the results are redrawn.
const openRows = new Set();
// Draws aren't wins or holds, so any real chance of one is shown.
const drawText = c => (c.draw >= 0.005 ? `<div class="small muted">draw ${pct(c.draw)}</div>` : '');

// Shown when nothing succeeds. These never call a partial hold a win.
function noneText(L) {
  const size = `with ${fmt(L.capacity)} troops in average fights.`;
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
    if (info) info.textContent = session.jobs.search ? 'Searching… You can use other tabs while it runs.' : '';
    return;
  }
  const { out } = L, kind = L.scenario.kind, garrison = L.mode === 'garrison';
  info.textContent = `${fmt(L.capacity)} troops against ${L.label}`;
  const notes = L.warnings.map(warnBox).join('')
    + (isStale(L) ? warnBox('These results may be out of date. The setup or settings have changed since this search, so search again.') : '');
  if (!out.results.length) {
    box.innerHTML = section('Results', `${notes}<p class="danger">${out.excluded.length && !out.splits ? 'No leader trio that fits this job was left to search.' : 'No troop split can be sent with these limits. Check each player\'s limits.'}</p>`);
    return;
  }
  const { results, bestByArch } = out;
  const good = results.filter(r => r.success).length;
  const cols = COLUMNS[kind], chance = CHANCE[kind];
  const never = kind === 'threats' && L.scenario.threats.length > 1
    ? L.scenario.threats.filter((_, i) => !results.some(x => x.summary.held[i])).map(t => t.name) : [];
  const keyCols = { rally: ['You lose', 'Garrison left'], threats: L.scenario.threats?.length > 1 ? ['Worst attacker', 'Troops left'] : ['Troops left', 'Attacker losses'], waves: ['Waves held', 'Troops left'] }[kind];
  const main = cols.filter(([h]) => keyCols.includes(h)), extra = cols.filter(([h]) => !keyCols.includes(h));
  // Leaders only need a column's worth of space if the results don't all share the same ones.
  const sameLeaders = new Set(results.map(x => x.preset)).size === 1;
  const width = 6 + main.length;
  const row = (x, i) => {
    const c = chanceOf(x);
    const min = x.min ? minText(x.min) : '', open = openRows.has(`${L.id}.${i}`);
    return `${i === out.checked && i ? `<tr class="divider"><td colspan="${width}">Ranked by average fights only</td></tr>` : ''}<tr class="${open ? 'has-more' : ''}">
    <td class="muted">${i + 1}</td>
    <td>${resultBadge(L, x)}${stopLines(L, x)}</td>
    <td>${heroTags(x.joiners)}${sameLeaders ? '' : `<div class="small muted">${leadersOf(L, x)}</div>`}</td>
    <td>${splitBar(x.split.n)}<span class="small mono">${x.split.pct.inf}/${x.split.pct.cav}/${x.split.pct.arc}</span></td>
    ${main.map(([, , cell]) => `<td class="num">${cell(L, x)}</td>`).join('')}
    <td class="num">${c ? `${chance[2](c, L, x)}${drawText(c)}` : '—'}</td>
    <td><div class="row"><button data-act="applyres" data-i="${i}" title="Load into ${mineName(L.mode)}">Use</button>${garrison ? `<button data-act="checkwaves" data-i="${i}" title="Test against the waves on Hold successive rallies. My garrison doesn't change.">Check waves</button>` : `<button data-act="addwaveres" data-i="${i}" title="Add to the rally chain">+ Wave</button>`}<button data-act="morerow" data-i="${i}" aria-expanded="${open}">${open ? 'Less' : 'More'}</button></div></td>
  </tr><tr class="more" data-more="${i}" ${open ? '' : 'hidden'}><td></td><td colspan="${width - 1}"><dl class="details-list">
        ${extra.map(([h, t, cell]) => `<dt title="${esc(t)}">${h}</dt><dd>${cell(L, x)}</dd>`).join('')}
        ${x.alternatives.length ? `<dt>Equal joiners</dt><dd>${x.alternatives.map(a => esc(a.join(', '))).join('<br>')}${x.alternatives.length === 8 ? '<br>There may be more' : ''}</dd>` : ''}
        ${kind === 'threats' && x.results.length > 1 ? `<dt>Each rally</dt><dd>${x.results.map((_, k) => `<div>${threatLine(L, x, k)}</div>`).join('')}</dd>` : ''}
        <dt>Smallest size</dt><dd>${min || `<button data-act="wr" data-i="${i}" title="Find the smallest army that works, and run random fights if needed" ${x.checking ? 'disabled' : ''}>${x.checking ? 'Checking…' : 'Check'}</button>`}</dd>
      </dl></td></tr>`;
  };
  const archText = x => {
    const c = chanceOf(x);
    const chances = c ? `, ${garrison ? (kind === 'waves' ? 'all held' : 'hold') : 'win'} chance ${pct(c.success)}${c.draw >= 0.005 ? `, draw ${pct(c.draw)}` : ''}` : '';
    if (kind === 'waves') return `${x.hold.allHeld ? `${fmt(x.hold.left)} troops left` : `${fmt(x.hold.fail?.foeLeft)} attackers left when the streak ends`}${chances}`;
    if (kind === 'threats') return `${L.scenario.threats.length > 1 ? `worst attacker ${esc(L.scenario.threats[x.summary.worst].name)}, ` : ''}${fmt(fightView(x.r, 'garrison').ownLeft)} troops left${chances}`;
    return `${x.success ? `lose ${fmt(x.r.lost[0])} to destroy ${fmt(x.r.lost[1])}` : `destroys ${fmt(x.r.lost[1])} of ${fmt(sum(x.r.start[1]))}`}${chances}`;
  };
  const summary = good
    ? `<b>${good}</b> of these ${results.length} ${garrison ? 'garrisons' : 'rallies'} ${garrison ? (kind === 'waves' ? 'hold every wave' : `hold against ${L.scenario.threats.length > 1 ? 'all the attackers searched' : esc(L.label)}`) : 'win'} in average fights.`
    : `<b class="danger">${noneText(L)}</b> The ${garrison ? 'garrisons' : 'rallies'} below are only the closest options${garrison ? `, not winning garrisons. ${closestText(L)}` : ', and none of them wins.'} Try more troops or other joiners.`;
  const shown = ARCHETYPES.filter(a => bestByArch[a]), missing = ARCHETYPES.filter(a => !bestByArch[a]);
  const scope = garrison ? `none holds${kind === 'threats' && L.scenario.threats.length > 1 ? ' against all' : kind === 'waves' ? ' every wave' : ''}` : 'none wins';
  box.innerHTML = `
    ${section(good ? 'Best by army type' : `Closest by army type (${scope})`, `${notes}
      <p class="${good ? 'result-summary' : 'note warnbox'}">${summary}</p>
      ${never.length ? warnBox(`None of these holds against ${never.join(', ')}. To search without ${never.length > 1 ? 'them' : 'it'}, don't include ${never.length > 1 ? 'them' : 'it'} on Incoming rallies.`) : ''}
      ${out.trimmed ? warnBox('Some strong joiner sets were dropped to save time, so a slightly better one may be missing.') : ''}
      ${sameLeaders ? `<p class="small muted">Leaders: ${leadersOf(L, results[0])}</p>` : ''}
      <div class="archetypes">${shown.map(a => {
    const b = bestByArch[a];
    return `<div class="arch ${b.success ? 'win' : 'lose'}"><div class="t">${a} ${resultBadge(L, b)}</div>
        ${stopLines(L, b)}
        <div>${esc(b.joiners.join(', ')) || 'No joiners'}</div>
        <div class="muted">${b.split.pct.inf}/${b.split.pct.cav}/${b.split.pct.arc}${sameLeaders ? '' : `, ${leadersOf(L, b)}`}</div>
        <div class="muted">${archText(b)}</div></div>`;
  }).join('')}</div>
      ${missing.length ? `<p class="small muted">Not possible with these settings: ${missing.join(', ')}</p>` : ''}`)}
    ${section(good ? 'Ranked results' : 'Closest options', `<div class="tablewrap"><table class="results">
      <tr><th>#</th><th>Result</th><th>Joiners</th><th>Inf/Cav/Arc %</th>${main.map(([h, t]) => `<th class="num" title="${esc(t)}">${h}</th>`).join('')}<th class="num" title="${esc(chance[1])}">${chance[0]}</th><th></th></tr>
      ${results.map(row).join('')}
    </table></div>`, { full: true, info: help('results', 'Results and troop numbers come from average fights. The chances come from random fights, so they can disagree when a fight is close. A dash means no random fights were run.\n\nDraws don\'t count as wins or holds. With several possible rallies, the draw chance is the highest for any one of them.\n\nEqual joiners give the same result in average fights. Press More for them and more numbers.') })}
    ${rankingText(L)}`;
}

// Opens or closes one row without redrawing the rest.
function toggleRow(i) {
  const L = currentResult(), more = $(`#search-out [data-more="${i}"]`), button = $(`#search-out [data-act="morerow"][data-i="${i}"]`);
  if (!L || !more || !button) return;
  const open = more.hidden, id = `${L.id}.${i}`;
  if (open) openRows.add(id); else openRows.delete(id);
  more.hidden = !open;
  button.setAttribute('aria-expanded', String(open));
  button.textContent = open ? 'Less' : 'More';
  button.closest('tr').classList.toggle('has-more', open);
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

// Load a result into this page's own side. Heroes go to players who can bring them, and troops
// are split within each player's limits as they were when the search ran.
function applyResult(i) {
  const L = currentResult(), x = L?.out.results[i];
  if (!x) return;
  const key = `${JOB}.mine`;
  const mine = job().mine;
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
  setSide(key, next);
  syncRatio(key);
  save();
  renderResults();
  const now = sideTroops(next);
  const exact = TYPES.every(t => now[t] === x.split.n[t]);
  // The troops can match while the result doesn't: who sends them decides the tier mix. So replay
  // the search's own fights with the side that was just loaded.
  if (exact && !sameResult(L.scenario.evaluate(prepareSide(fightSide(next, L.role), L.heroes)).key, x.key)) {
    toast(`Loaded into ${mineName(L.mode)}, but the result will differ from the search: these players send a different mix of troop tiers. Check it on Simulate, or search with "Use my real army".`);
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
  if (JOB !== 'garrison' || !x) return;
  session.candidate = { label: `search result ${i + 1} (${x.joiners.join(', ') || 'no joiners'})`, side: L.side, entry: x };
  nav.show('chain');
  if (!state.garrison.chain.waves.length) toast('Add the waves this garrison should face');
}

// For the chain tab: result i of this job, with the side it was found for.
export function searchResult(i) {
  const L = currentResult(), x = L?.out.results[i];
  return x ? { x, side: L.side } : null;
}
export function startSearch() { return runSearch(); }

registerActions({
  search: () => { runSearch(); },
  cancelsearch: () => { cancelJob('search'); renderSearch(); },
  wr: ({ i }) => checkResult(+i),
  morerow: ({ i }) => toggleRow(+i),
  applyres: ({ i }) => applyResult(+i),
  checkwaves: ({ i }) => checkWaves(+i),
  cleartarget: () => { session.target = null; session.lastSearch = null; cancelJob('search'); renderSearch(); },
});
