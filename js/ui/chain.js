// Several rallies in a row.
// Rally job: "Rally chain", double and successive rallies, with their optimizer.
// Garrison job: "Hold successive rallies". Waves are copies of incoming rallies, so changing a
// rally on that tab doesn't change a wave until it's updated.
import { TYPES, TYPE_NAMES } from '../db.js';
import { JOB } from '../job.js';
import { marchTroops, sideTroops, tierMix } from '../engine.js';
import { allocate, mixFromAlloc } from '../army.js';
import { splitCasualties } from '../casualties.js';
import { prepareChain, runChain, chainMonteCarlo, remainingAfter } from '../chain.js';
import { optimizeChain } from '../chainopt.js';
import { chainHold } from '../objectives.js';
import { DEFAULT_SEED, prepareEntry } from '../solver.js';
import { fightSide, clone } from '../roles.js';
import { oddsBar } from './simulate.js';
import { presetWarning } from '../presets.js';
import { state, save, job, session, heroes, simOpts, setSide, syncRatio, activeThreat, addThreat, startJob, endJob, cancelJob } from '../state.js';
import { $, fmt, pct, esc, sum, numIn, opts, splitBar, bars, typeTroops, heroTags, trioNames, joinerNames, help, section, panel, keepOpen, keepFocus, registerActions, toast } from './dom.js';
import { actualArmy, genPool, paintProgress, searchResult, startSearch } from './search.js';
import { warnBox } from './side.js';
import { view, nav } from './view.js';

const blank = v => ({ inf: v, cav: v, arc: v });
// A wave is always an attacking side, whatever it was copied from.
const snapshot = side => { const c = clone(side); delete c.name; return fightSide(c, 'rally'); };
const waves = () => job().chain.waves;
const presetBadge = side => { const w = presetWarning(side, 'rally'); return w ? ` <span class="badge warn" title="${esc(w)}">preset overstated</span>` : ''; };

function addWave(side, { name, troops = marchTroops(side).n, mix = tierMix(side) } = {}) {
  const W = waves();
  W.push({ name: name || `Wave ${W.length + 1}`, side: snapshot(side), troops: { ...troops }, reinforceTroops: blank(''), mix: clone(mix) });
  save();
  if (view.tab === 'chain') renderChain();
  toast(`Added wave ${W.length} (${trioNames(side)}, ${fmt(sum(troops))} troops)`);
}
function addWaveFromResult(i) {
  const found = searchResult(i);
  if (JOB !== 'rally' || !found) return;
  const { x, side } = found;
  addWave({
    ...side, leaderPreset: x.preset === 'current' ? side.leaderPreset : x.preset,
    joiners: x.set.map(s => ({ player: '', hero: s.hero, level: s.level, troops: blank(0) })),
  }, { troops: x.split.n, mix: x.mix }); // keeps the tier mix the search used
}

// ---------- page ----------
export function renderChain() {
  const garrison = state.mode === 'garrison', mode = state.mode;
  const W = waves();
  const candidate = garrison ? session.candidate : null;
  const defender = candidate ? candidate.side : garrison ? state.garrison.mine : state.rally.enemy;
  const startD = candidate ? candidate.entry.split.n : marchTroops(defender).n;
  const threat = garrison ? activeThreat() : null;
  const text = garrison ? {
    title: 'Rallies in order',
    intro: 'Rallies hit your garrison in this order, and your survivors carry over to the next wave.\n\nBetween waves, leaders, joiners and troop types don\'t change. Your garrison can\'t be rebuilt between waves, and lost troops aren\'t replaced. Reinforcements use your garrison\'s average tiers, up to its capacity.\n\nEach wave is a copy, so editing the original rally doesn\'t change it. To update a wave, choose the rally below, then press Update.',
    start: candidate ? 'Tested garrison' : 'My garrison',
    empty: 'Add the incoming rallies in the order you expect them.',
  } : {
    title: 'Rallies in order',
    intro: 'Wave 1 hits the target garrison. Each later wave hits whatever is left. The garrison\'s stats, leaders and joiner skills stay the same. A double rally is two waves.\n\nIf the garrison gets troops back before a wave, add them as reinforcements.',
    start: 'Target garrison',
    empty: 'Add your rally as wave 1. For the next wave, change My rally and add it again, or use + Wave on a search result.',
  };
  keepFocus(() => {
    $('#tab-chain').innerHTML = `
  <div>${section(text.title, `
      ${candidate ? `<div class="note warnline"><span>Checking <b>${esc(candidate.label)}</b>, not My garrison. To keep it, press Use on that result.</span><span class="spacer"></span><button data-act="clearcandidate">Check My garrison</button></div>` : ''}
      ${garrison ? '' : warnBox(presetWarning(defender, 'garrison'))}
      ${W.length ? `<div class="tablewrap"><table>
        <tr><th>#</th><th>Name</th><th>Leaders and joiners</th><th class="num t-inf">Infantry</th><th class="num t-cav">Cavalry</th><th class="num t-arc">Archer</th><th class="num">Garrison reinforcements first</th><th></th></tr>
        ${W.map((w, i) => `<tr>
          <td><b>${i + 1}</b></td>
          <td><input type="text" data-bind="${mode}.chain.waves.${i}.name" value="${esc(w.name)}" style="width:110px" aria-label="Wave ${i + 1} name"></td>
          <td class="nowrap">${esc(trioNames(w.side))}${presetBadge(w.side)}<div class="small muted">${esc(joinerNames(w.side))}</div></td>
          ${TYPES.map(t => `<td class="num">${numIn(`${mode}.chain.waves.${i}.troops.${t}`)}</td>`).join('')}
          <td class="num nowrap">${i === 0 ? '<span class="muted">n/a</span>' : TYPES.map(t => numIn(`${mode}.chain.waves.${i}.reinforceTroops.${t}`, 'placeholder="0" style="width:64px" aria-label="Reinforcing ' + TYPE_NAMES[t] + '"')).join(' ')}</td>
          <td class="nowrap">
            <button class="icon" data-act="upwave" data-i="${i}" title="Move up" aria-label="Move wave ${i + 1} up" ${i ? '' : 'disabled'}>↑</button>
            ${garrison
    ? `<button data-act="wavetothreat" data-i="${i}" title="Copy this wave into a new incoming rally to edit it. The wave itself doesn't change.">Edit</button>
            <button data-act="updwave" data-i="${i}" title="Replace this wave with ${esc(threat.name)}">Update</button>`
    : `<button data-act="loadwave" data-i="${i}" title="Open this wave's setup in My rally to edit it">Edit</button>
            <button data-act="updwave" data-i="${i}" title="Replace this wave with My rally as it is now">Update</button>`}
            <button class="icon" data-act="dupwave" data-i="${i}" title="Duplicate" aria-label="Duplicate wave ${i + 1}">⧉</button>
            <button class="icon danger" data-act="rmwave" data-i="${i}" title="Remove" aria-label="Remove wave ${i + 1}">✕</button></td>
        </tr>`).join('')}
      </table></div>` : `<p class="empty">${text.empty}</p>`}
      <div class="row">
        ${garrison
    ? `<button class="primary" data-act="addwave">+ Add rally</button>
        <select data-bind="garrison.active" data-rerender-chain aria-label="Rally to add">${opts(state.garrison.threats.map(t => [t.id, t.name || 'Unnamed rally']), threat.id)}</select>`
    : '<button class="primary" data-act="addwave">+ Add My rally</button>'}
        ${W.length ? `<button class="danger" data-act="clearchain">Clear all</button>` : ''}
        ${garrison && W.length > 1 ? '<span class="small muted">Only add reinforcements you know can arrive in time.</span>' : ''}
      </div>`, { full: W.length > 0, info: help('rallies in order', text.intro), tools: `<span>${text.start}: <span class="mono">${fmt(sum(startD))} troops</span></span>` })}
    <div id="chain-out"></div>
    ${garrison ? holdSearchCard() : chainOptCard()}
  </div>`;
  });
  renderChainResults();
  if (!garrison) paintProgress(session.jobs.chainopt, 'co-prog');
}

let chainTimer = null;
export function scheduleChain() { clearTimeout(chainTimer); chainTimer = setTimeout(renderChainResults, 200); }

export function renderChainResults() {
  const out = $('#chain-out');
  if (!out || view.tab !== 'chain') return;
  const garrison = state.mode === 'garrison';
  const candidate = garrison ? session.candidate : null;
  const defender = candidate ? candidate.side : garrison ? state.garrison.mine : state.rally.enemy;
  const W = waves();
  if (!W.length) { out.innerHTML = ''; return; }
  const prep = prepareChain({ defender, waves: W, heroes: heroes() });
  if (candidate) prep.D0 = prepareEntry(candidate.side, 'garrison', heroes(), candidate.entry);
  if (!sum(prep.D0.troops)) { out.innerHTML = section('Result', `<p class="empty">Give ${garrison ? 'your garrison' : 'the target garrison'} some troops first.</p>`); return; }
  const c = runChain(prep, simOpts());
  const mc = chainMonteCarlo(prep, 300, { ...simOpts(), seed: DEFAULT_SEED });
  const info = garrison
    ? help('reading the result', `The chances come from ${mc.runs} random sequences. A wave only counts as held if your garrison survives and the whole rally is wiped out. Draws don't count.\n\nCounting stops at the first wave that isn't held. Later waves are still shown, because reinforcements may keep fighting. The app doesn't guess who keeps the building after a draw.`)
    : help('reading the result', `The chances come from ${mc.runs} random chains. The garrison only counts as broken if your rally still has troops left. Draws are shown separately, and the app doesn't guess who keeps the building.\n\nFind next rally searches for a rally to beat what's left after that wave.`);
  const [summary, table] = garrison ? holdResults(c, mc) : breakResults(c, mc);
  keepFocus(() => { out.innerHTML = section('Result', summary, { info }) + section('Wave by wave', table, { full: true }); });
}

// What's left of 100%, for oddsBar(). Tiny differences are rounding.
const rest = (used, label, cls = 'c-none', always = false) => [label, used > 0.9999 ? 0 : 1 - used, cls, always];
const draws = v => (v >= 0.005 ? `<div class="small muted">draw ${pct(v)}</div>` : '');

const waveRow = (w, k, { result, mine, foe, chances, extra, after }) => `<tr class="${after ? 'after-fall' : ''}">
        <td><b>${k + 1}</b> ${esc(w.name)}</td>
        <td>${bars(w.sent)}</td>
        <td>${bars(w.defStart)}${w.reinforced ? `<div class="t-cav">+${fmt(w.reinforced)} reinforced</div>` : ''}</td>
        <td>${result}${w.skipped ? '' : `<div class="small muted nowrap">${w.r.rounds} rounds</div>`}</td>
        <td class="num">${w.skipped ? 0 : fmt(w.r.lost[mine])}</td>
        <td class="num">${w.skipped ? 0 : fmt(w.r.lost[foe])}</td>
        ${extra || ''}
        <td class="num">${fmt(sum(w.defLeft))}<div class="small">${typeTroops(w.defLeft)}</div></td>
        ${chances}
      </tr>`;

// ---------- garrison: hold ----------
function holdResults(c, mc) {
  const h = chainHold(c);
  const last = mc.holdByWave.length - 1;
  const fell = h.fail && `wave ${h.fail.index + 1} (${c.waves[h.fail.index].name})`;
  const verdict = !h.total ? ['draw', 'None of these waves sends any troops']
    : h.allHeld ? ['win', `Holds all ${h.total} wave${h.total > 1 ? 's' : ''}, with ${fmt(h.left)} troops left`]
      : { draw: ['draw', `Holds ${h.held} of ${h.total}, then ${fell} is a draw, so it isn't held`],
        timeout: ['draw', `Holds ${h.held} of ${h.total}, then ${fell} has no result (round limit reached)`] }[h.fail.kind]
      || ['lose', `Holds ${h.held} of ${h.total}, then falls to ${fell} (${fmt(h.fail.foeLeft)} attackers left)`];
  return [`
    <div class="verdict ${verdict[0]}">${esc(verdict[1])} <small>Average fights</small></div>
    ${oddsBar([['Chance to hold every wave', mc.holdAll, 'c-good'], ['Chance a draw ends it', mc.drawByWave[last], 'c-draw'], ['Chance it falls', mc.winByWave[last], 'c-bad'], rest(mc.holdAll + mc.drawByWave[last] + mc.winByWave[last], 'No result')])}
    <div class="tablewrap"><table class="fixed fit">
      <tr><th class="w-type"></th><th class="num">Casualties</th><th class="num">Average waves held</th><th class="num" title="Counts as 0 if it falls">Average troops left</th></tr>
      <tr><td>You</td><td class="num">${fmt(c.lostD)}</td><td class="num">${fmt(mc.avgWavesHeld, 2)} of ${h.total}</td><td class="num">${fmt(mc.avgHoldLeft)}</td></tr>
    </table></div>`, `<div class="tablewrap"><table class="waves">
      <tr><th class="w-wave">Wave</th><th class="w-army">Rally</th><th class="w-army">Garrison before</th><th class="w-res">Result</th><th class="num w-lost">You lose</th><th class="num w-lost">They lose</th><th class="num w-left">Garrison left</th><th class="num" title="Chance that every wave up to this one is held">Chance held so far</th></tr>
      ${c.waves.map((w, k) => {
    const after = !!h.fail && k > h.fail.index;
    const result = after ? '<span class="badge">not counted: it already fell</span>' : w.skipped ? `<span class="badge">${esc(w.reason)}</span>`
      : { defender: '<span class="badge ok">holds</span>', attacker: '<span class="badge bad">falls</span>', draw: '<span class="badge warn">draw</span>', timeout: '<span class="badge warn">no result</span>' }[w.r.winner];
    return waveRow(w, k, { result, mine: 1, foe: 0, after, chances: `<td class="num">${pct(mc.holdByWave[k])}${draws(mc.drawByWave[k])}</td>` });
  }).join('')}
    </table></div>`];
}

function holdSearchCard() {
  return section('Find a garrison', `<button class="primary" data-act="searchwaves" ${waves().length ? '' : 'disabled'}>Find a garrison for these waves</button>`, {
    info: help('finding a garrison for these waves', 'Looks for one garrison to face every wave in order, using your settings from Find a winning garrison. It ranks them by waves held, then troops left. Your waves don\'t change.'),
  });
}

// ---------- rally: break ----------
function breakResults(c, mc) {
  // Casualty split per wave. The target's infirmary fills up across waves (no time to heal).
  const cs = state.rally.casualty;
  let bedsLeft = cs.defInfirmary === '' ? '' : +cs.defInfirmary;
  const dead = c.waves.map(w => {
    if (!w.r) return { att: 0, def: 0 };
    const a = splitCasualties(w.r.lost[0], { deadPct: cs.attDeadPct, lightPct: cs.lightPct, infirmary: cs.attInfirmary, enlistSavePct: cs.enlistment ? cs.enlistSavePct : 0 });
    const d = splitCasualties(w.r.lost[1], { deadPct: cs.defDeadPct, lightPct: cs.lightPct, infirmary: bedsLeft });
    if (bedsLeft !== '') bedsLeft = Math.max(0, bedsLeft - d.severe);
    return { att: a.dead, def: d.dead };
  });
  const deadA = dead.reduce((x, w) => x + w.att, 0), deadD = dead.reduce((x, w) => x + w.def, 0);
  const last = mc.winByWave.length - 1;
  const left = sum(c.final), n = c.waves.length;
  const verdict = c.brokenBy === 'draw' ? ['draw', `Draw on wave ${c.brokenAt + 1}: both sides are wiped out, so it isn't a win`]
    : c.brokenAt != null ? ['win', `Garrison broken on wave ${c.brokenAt + 1}`]
      : ['lose', `Garrison holds after ${n} wave${n > 1 ? 's' : ''}: ${fmt(left)} troops left (${fmt(left / (c.defStartTotal || 1) * 100, 1)}%)`];
  return [`
    <div class="verdict ${verdict[0]}">${verdict[1]} <small>Average fights</small></div>
    ${oddsBar([['Chance to break it', mc.winByWave[last], 'c-good'], ['Chance a draw ends it', mc.drawByWave[last], 'c-draw'], rest(mc.winByWave[last] + mc.drawByWave[last], 'Chance it isn\'t broken', 'c-bad', true)])}
    <div class="tablewrap"><table class="fixed fit">
      <tr><th class="w-type"></th><th class="num">Casualties</th><th class="num">Dead</th><th class="num">Left</th></tr>
      <tr><td>You</td><td class="num">${fmt(c.lostA)}</td><td class="num">${fmt(deadA)}</td><td class="num">${fmt(c.waves.reduce((x, w) => x + (w.r ? sum(w.r.remaining[0]) : sum(w.sent)), 0))}</td></tr>
      <tr><td>Garrison</td><td class="num">${fmt(c.lostD)}</td><td class="num">${fmt(deadD)}</td><td class="num">${fmt(left)}</td></tr>
    </table></div>`, `<div class="tablewrap"><table class="waves">
      <tr><th class="w-wave">Wave</th><th class="w-army">You sent</th><th class="w-army">Garrison before</th><th class="w-res">Result</th><th class="num w-lost">You lose</th><th class="num w-lost">They lose</th><th class="num w-dead">Dead, you / them</th><th class="num w-left">Garrison left</th><th class="num w-chance" title="Chance the garrison is broken by this wave">Broken by now</th><th class="w-next"></th></tr>
      ${c.waves.map((w, k) => waveRow(w, k, {
    mine: 0, foe: 1,
    result: w.skipped ? `<span class="badge">${esc(w.reason)}</span>` : w.r.winner === 'attacker' ? '<span class="badge ok">breaks it</span>' : w.r.winner === 'defender' ? '<span class="badge bad">rally wiped</span>' : `<span class="badge warn">${w.r.winner === 'draw' ? 'draw' : 'no result'}</span>`,
    extra: `<td class="num">${fmt(dead[k].att)} / ${fmt(dead[k].def)}</td>`,
    chances: `<td class="num">${pct(mc.winByWave[k])}${draws(mc.drawByWave[k])}</td>
        <td>${sum(w.defLeft) > 0 ? `<button data-act="findnext" data-k="${k}" title="Search for the rally that best finishes what this wave left">Find next rally</button>` : ''}</td>`,
  })).join('')}
    </table></div>`];
}

function findNext(k) {
  const W = state.rally.chain.waves;
  if (!W[k]) return;
  const prep = prepareChain({ defender: state.rally.enemy, waves: W, heroes: heroes() });
  session.target = { label: `garrison after wave ${k + 1} (${W[k].name})`, troops: remainingAfter(prep, k, simOpts()) };
  session.lastSearch = null;
  cancelJob('search');
  nav.show('search');
  toast(`Search target set to what's left after wave ${k + 1}. Press "Find a winning rally".`);
}

// ---------- rally: chain optimizer ----------
// Wave templates: existing waves keep their leader account, size, tier mix and reinforcements;
// extra waves use "My rally".
function chainTemplates(n) {
  const W = state.rally.chain.waves, mine = state.rally.mine;
  const own = actualArmy(mine);
  return Array.from({ length: n }, (_, i) => W[i]
    ? { name: W[i].name, side: clone(W[i].side), capacity: TYPES.reduce((a, t) => a + (+W[i].troops?.[t] || 0), 0), limits: null, mix: W[i].mix ? clone(W[i].mix) : null, reinforceTroops: { ...W[i].reinforceTroops } }
    : { name: `Wave ${i + 1}`, side: snapshot(mine), capacity: own.capacity || sum(sideTroops(mine)), limits: own.limits, rows: own.rows });
}
const planSignature = () => JSON.stringify([state.rally.mine, state.rally.enemy, state.rally.chain, state.rally.chainOpt, genPool(), state.customHeroes, simOpts()],
  (k, v) => (k === 'showAvail' || k === 'entryMode' || k === 'player' ? undefined : v));

function chainOptCard() {
  const o = state.rally.chainOpt;
  const T = chainTemplates(+o.waves || 1);
  const pool = genPool().filter(p => p.count > 0);
  const running = !!session.jobs.chainopt;
  const plans = session.chainPlans;
  const field = (label, control, top) => `<dt${top ? ' class="top-align"' : ''}>${label}</dt><dd>${control}</dd>`;
  return section('Plan every wave', `<dl class="form">
      ${field('Waves', `<select data-bind="rally.chainOpt.waves" data-num data-rerender-chain aria-label="Waves">${opts([1, 2, 3, 4].map(v => [v, v]), o.waves)}</select>`)}
      ${field('Players', `<div class="segmented" role="radiogroup" aria-label="How often each player can join">
        <label><input type="radio" name="co-shared" data-bind="rally.chainOpt.shared" value="1" data-bool ${o.shared ? 'checked' : ''}>Players join once</label>
        <label><input type="radio" name="co-shared" data-bind="rally.chainOpt.shared" value="" data-bool ${o.shared ? '' : 'checked'}>Players can rejoin</label></div>
        ${help('how often players can join', 'Players join once: for a double rally, where each player can only be in one wave.\nPlayers can rejoin: for rallies far enough apart that players can come back.')}`)}
      ${field('Test troop mixes every', `<select data-bind="rally.chainOpt.step" data-num aria-label="Troop mix step">${opts([[25, '25%'], [20, '20%'], [10, '10% (slower)']], o.step)}</select>`)}
      ${field('Leaders', `<div>${T.map((t, i) => `<div>Wave ${i + 1}: ${esc(trioNames(t.side))}, ${fmt(t.capacity)} troops${presetBadge(t.side)}</div>`).join('')}</div>`, true)}
      ${field('Joiners', `${state.rally.search.poolSource === 'all' ? `all ${pool.length} heroes, no player limit` : `${pool.length} chosen heroes, ${fmt(pool.reduce((a, p) => a + p.count, 0))} players`}${+job().maxGen ? `, up to Gen ${+job().maxGen}` : ''}`)}
    </dl>
    <div class="row"><button class="primary" data-act="optchain" ${running ? 'disabled' : ''}>Plan ${+o.waves || 1} wave${+o.waves > 1 ? 's' : ''}</button>
      <button data-act="cancelopt" ${running ? '' : 'hidden'}>Cancel</button></div>
    <div class="progress" id="co-prog" ${running ? '' : 'hidden'}><div></div></div>
    <div id="co-out">${plans ? planHtml(plans) : ''}</div>`, { info: help('planning every wave', `Finds joiners and troop mixes for every wave that break the garrison with the fewest losses. If nothing breaks it, a draw ranks next, then the plan that leaves the fewest troops.\n\nEach wave keeps its own leaders, stats, size and reinforcements. Extra waves use My rally.\n\nJoiners come from Find a winning rally. If that search uses your players, this uses its Choose heroes list instead. With All joiners there's no player limit, so it doesn't matter how often players can join.`) });
}

async function runChainOpt() {
  if (session.jobs.chainopt) return;
  const defender = clone(state.rally.enemy), H = heroes(), o = { ...state.rally.chainOpt };
  if (!sum(marchTroops(defender).n)) { toast('Give the target garrison some troops first'); return; }
  const templates = chainTemplates(+o.waves || 1);
  if (templates.some(t => !t.capacity)) { toast('Every wave needs troops (set them on "My rally" or in the waves table)'); return; }
  const bad = templates.find(t => presetWarning(t.side, 'rally'));
  if (bad) { toast(`${bad.name} can't be optimized. ${presetWarning(bad.side, 'rally')}`); return; }
  const signature = planSignature();
  const token = startJob('chainopt');
  session.chainPlans = null;
  renderChain();
  const t0 = performance.now();
  try {
    const plans = await optimizeChain({
      defender, templates, heroes: H, pool: genPool(), shared: !!o.shared, step: +o.step || 20, opts: simOpts(),
      onProgress: p => { token.progress = p; if (token.alive() && view.tab === 'chain') paintProgress(token, 'co-prog'); },
      shouldStop: () => !token.alive(),
    });
    if (!token.alive()) return;
    if (!plans.length) toast('No plan found: no troop split fits the players\' limits');
    else {
      // Random-fight chances for the top plans. They don't change the order.
      const top = plans.slice(0, 3).map(p => {
        const list = planWaves(p);
        const mc = chainMonteCarlo(prepareChain({ defender, waves: list, heroes: H }), 200, { ...simOpts(), seed: DEFAULT_SEED });
        return { ...p, waves: list, winP: mc.winByWave.at(-1) ?? 0, drawP: mc.drawByWave.at(-1) ?? 0 };
      });
      session.chainPlans = {
        list: top, signature, start: sum(marchTroops(defender).n),
        info: `${o.waves} wave${o.waves > 1 ? 's' : ''} · ${o.shared ? 'players join once' : 'players can rejoin'} · ${fmt((performance.now() - t0) / 1000, 1)}s`,
      };
      if (view.tab !== 'chain') toast('The rally chain plans are ready.');
    }
  } catch (e) {
    if (token.alive()) toast(`The optimizer failed: ${e.message}`);
  } finally {
    endJob(token);
    if (view.tab === 'chain') renderChain();
  }
}

const planWaves = p => p.plan.filter(w => !w.skipped).map(w => ({
  name: w.name,
  side: { ...snapshot(w.side), joiners: w.joiners.map((h, i) => ({ player: '', hero: h, level: w.level[i] || 5, troops: blank(0) })) },
  troops: { ...w.split.n }, reinforceTroops: { ...blank(''), ...(w.reinforceTroops || {}) }, mix: w.mix || null,
}));

function planHtml({ list, info, start, signature }) {
  return `<p class="small muted" style="margin-top:10px">${esc(info)} ${help('plans', 'Plans are ranked by average fights. The chances come from 200 random chains and don\'t change the order.')}</p>
    ${signature !== planSignature() ? warnBox('These plans may be out of date. The setup, waves or settings have changed, so plan again.') : ''}` + list.map((p, i) => `
    <div class="arch ${p.broken ? 'win' : 'lose'}" style="margin-top:10px">
      <div class="row"><span class="t">Plan ${i + 1}: ${p.broken ? `breaks it on wave ${p.brokenAt + 1}` : p.draw ? `draw on wave ${p.brokenAt + 1} (not a break)` : `garrison keeps ${fmt(sum(p.d))} (${fmt(sum(p.d) / (start || 1) * 100, 1)}%)`}</span>
        <span class="badge ${p.winP >= 0.5 ? 'ok' : 'warn'}">${pct(p.winP)} break chance</span>
        <span class="badge">${pct(p.drawP)} draw chance</span>
        <span class="small">your losses ${fmt(p.lostA)}</span><span class="spacer"></span>
        <button data-act="useplan" data-i="${i}">Use</button></div>
      <details ${keepOpen(`chain.plan.${i}`, i === 0)}><summary>Waves</summary><div class="tablewrap"><table class="small">
        <tr><th>Wave</th><th>Leaders</th><th>Joiners</th><th>Inf/Cav/Arc</th><th class="num">Garrison before → after</th><th>Result</th></tr>
        ${p.plan.map((w, k) => w.skipped ? `<tr><td>${k + 1}</td><td colspan="5" class="muted">not needed: the garrison is already empty</td></tr>` : `<tr>
          <td>${k + 1}</td><td>${esc(trioNames(w.side))}</td>
          <td>${heroTags(w.joiners)}</td>
          <td>${splitBar(w.split.n)}<span class="mono">${typeTroops(w.split.n)}</span></td>
          <td class="num">${fmt(sum(w.defStart))} → ${fmt(sum(w.r.remaining[1]))}</td>
          <td>${w.r.winner === 'attacker' ? '<span class="badge ok">breaks it</span>' : w.r.winner === 'defender' ? '<span class="badge bad">rally wiped</span>' : `<span class="badge warn">${w.r.winner === 'draw' ? 'draw' : 'no result'}</span>`} <span class="muted">−${fmt(w.r.lost[0])}</span></td></tr>`).join('')}
      </table></div></details>
    </div>`).join('');
}

function usePlan(i) {
  const p = session.chainPlans?.list[i];
  if (!p) return;
  if (state.rally.chain.waves.length && !confirm('Replace the current waves with this plan?')) return;
  state.rally.chain.waves = p.waves.map(w => clone(w));
  save();
  renderChain();
  toast(`Chain set to plan ${i + 1} (${p.waves.length} wave${p.waves.length > 1 ? 's' : ''})`);
}

// ---------- actions ----------
const edit = fn => ({ i }) => { const W = waves(), k = +i; if (W[k] && fn(W, k) !== false) { save(); renderChain(); } };
registerActions({
  addwave: () => {
    if (state.mode === 'rally') addWave(fightSide(state.rally.mine, 'rally'));
    else { const t = activeThreat(); addWave(fightSide(t.side, 'rally'), { name: t.name }); }
  },
  addwaveres: ({ i }) => addWaveFromResult(+i),
  dupwave: edit((W, k) => { W.splice(k + 1, 0, { ...clone(W[k]), name: `${W[k].name} (copy)` }); }),
  rmwave: edit((W, k) => { W.splice(k, 1); }),
  upwave: edit((W, k) => { if (k < 1) return false; [W[k - 1], W[k]] = [W[k], W[k - 1]]; }),
  updwave: edit((W, k) => {
    const src = fightSide(state.mode === 'rally' ? state.rally.mine : activeThreat().side, 'rally');
    Object.assign(W[k], { side: snapshot(src), troops: { ...marchTroops(src).n }, mix: tierMix(src) });
    toast(`Wave ${k + 1} updated from ${state.mode === 'rally' ? 'My rally' : activeThreat().name}`);
  }),
  loadwave: ({ i }) => {
    const w = state.rally.chain.waves[+i];
    if (!w || !confirm('Replace the setup on "My rally" with this wave? (To keep the current setup, add it as a wave first.)')) return;
    setSide('rally.mine', { ...clone(w.side), name: state.rally.mine.name });
    syncRatio('rally.mine');
    save();
    nav.show('mine');
    toast('Loaded into My rally. Edit it, then press Update on that wave.');
  },
  wavetothreat: ({ i }) => {
    const w = state.garrison.chain.waves[+i];
    if (!w) return;
    const t = addThreat(clone(w.side), w.name);
    nav.show('enemy');
    toast(`Copied into a new incoming rally, "${t.name}". The wave itself hasn't changed.`);
  },
  clearchain: () => { if (confirm('Remove all waves?')) { job().chain.waves = []; save(); renderChain(); } },
  findnext: ({ k }) => findNext(+k),
  optchain: () => { runChainOpt(); },
  cancelopt: () => { cancelJob('chainopt'); renderChain(); },
  useplan: ({ i }) => usePlan(+i),
  clearcandidate: () => { session.candidate = null; renderChain(); },
  searchwaves: () => {
    if (session.jobs.search) { toast('A garrison search is already running. Cancel it or wait for it to finish.'); nav.show('search'); return; }
    state.garrison.search.objective = 'waves';
    save();
    nav.show('search');
    startSearch();
  },
});
