// Several rallies in a row.
// Rally job: "Rally chain", double and successive rallies, with their optimizer.
// Garrison job: "Hold successive rallies". Waves are copies of incoming rallies, so changing a
// rally on that tab doesn't change a wave until it's updated.
import { TYPES } from '../db.js';
import { marchTroops, sideTroops, tierMix } from '../engine.js';
import { allocate, mixFromAlloc } from '../army.js';
import { splitCasualties } from '../casualties.js';
import { prepareChain, runChain, chainMonteCarlo, remainingAfter } from '../chain.js';
import { optimizeChain } from '../chainopt.js';
import { chainHold } from '../objectives.js';
import { DEFAULT_SEED, prepareEntry } from '../solver.js';
import { fightSide, clone } from '../roles.js';
import { presetWarning } from '../presets.js';
import { state, save, job, session, heroes, simOpts, setSide, syncRatio, activeThreat, addThreat, startJob, endJob, cancelJob } from '../state.js';
import { $, fmt, pct, esc, sum, numIn, opts, splitBar, bars, typeTroops, heroTags, trioNames, joinerNames, keepFocus, registerActions, toast } from './dom.js';
import { actualArmy, genPool, paintProgress, searchResult, startSearch } from './search.js';
import { warnBox } from './side.js';
import { view, nav } from './view.js';

const blank = v => ({ inf: v, cav: v, arc: v });
// A wave is always an attacking side, whatever it was copied from.
const snapshot = side => { const c = clone(side); delete c.name; return fightSide(c, 'rally'); };
const waves = () => job().chain.waves;
const presetBadge = side => { const w = presetWarning(side, 'rally'); return w ? ` <span class="badge warn" title="${esc(w)}">preset overstated</span>` : ''; };

function addWave(mode, side, { name, troops = marchTroops(side).n, mix = tierMix(side) } = {}) {
  const W = state[mode].chain.waves;
  W.push({ name: name || `Wave ${W.length + 1}`, side: snapshot(side), troops: { ...troops }, reinforceTroops: blank(''), mix: clone(mix) });
  save();
  if (view.tab === 'chain' && state.mode === mode) renderChain();
  toast(`Added wave ${W.length} (${trioNames(side)}, ${fmt(sum(troops))} troops)`);
}
function addWaveFromResult(i) {
  const found = searchResult(i);
  if (found?.mode !== 'rally') return;
  const { x, side } = found;
  addWave('rally', {
    ...side, leaderPreset: x.preset === 'current' ? side.leaderPreset : x.preset,
    joiners: x.set.map(s => ({ player: '', hero: s.hero, level: s.level, troops: blank(0) })),
  }, { troops: x.split.n, mix: x.mix }); // keeps the tier mix the search used
}

// ---------- page ----------
export function renderChain() {
  const garrison = state.mode === 'garrison', mode = state.mode;
  const W = waves();
  const candidate = garrison ? session.garrison.candidate : null;
  const defender = candidate ? candidate.side : garrison ? state.garrison.mine : state.rally.enemy;
  const startD = candidate ? candidate.entry.split.n : marchTroops(defender).n;
  const threat = garrison ? activeThreat() : null;
  const text = garrison ? {
    title: 'Hold successive rallies',
    intro: 'Incoming rallies hit your garrison one after another, in this order. <b>Survivors carry over</b>: each wave meets whatever the one before left, with the same stats, leaders and joiner skills. The garrison can\'t be rebuilt between waves: leaders, joiners and troop types don\'t change, and lost troops aren\'t replaced. Only add reinforcements you know can arrive in time (up to your garrison capacity). They fight with the same average tiers as the rest of the garrison. Each wave is a copy of an incoming rally.',
    start: candidate ? 'Tested garrison at the start' : 'My garrison at the start', where: 'My garrison', sent: 'sent',
    empty: 'No waves yet. Add the incoming rallies in the order you expect them.',
  } : {
    title: 'Rally chain: double &amp; successive rallies',
    intro: 'Wave 1 hits the target garrison. Every later wave hits <b>whatever the previous wave left</b>: same garrison stats, leader trio and joiner skills, fewer troops. Each fight fixes its own armyMin at the start, so a thinned garrison also deals less damage back. A double rally is just 2 waves landing back to back. For timed follow-ups, add the troops the garrison gets back (reinforcements) before a wave.',
    start: 'Garrison at the start', where: 'Target garrison', sent: 'sent',
    empty: 'No waves yet. Add your current rally as wave 1, then add the next one (change "My rally" first, or use "+ Wave" on a search result).',
  };
  keepFocus(() => {
    $('#tab-chain').innerHTML = `
  <div class="grid">
    <div class="card wide">
      <h2>${text.title}</h2>
      <p class="small muted">${text.intro}</p>
      <div class="row small"><b>${text.start}:</b> <span class="mono">${fmt(sum(startD))}</span> ${typeTroops(startD)}
        ${+defender.cap > 0 ? `<span class="muted">· capacity ${fmt(+defender.cap)}</span>` : ''} <span class="muted">${candidate ? '' : `(edit on "${text.where}")`}</span></div>
      ${candidate ? `<div class="row note" style="margin-top:8px"><span>Checking <b>${esc(candidate.label)}</b> as it was when you searched, not My garrison. To keep it, press "Use" on that result.</span><span class="spacer"></span><button class="ghost small" data-act="clearcandidate">Check My garrison instead</button></div>` : ''}
      ${garrison ? '' : warnBox(presetWarning(defender, 'garrison'))}
    </div>
    <div class="card wide">
      <h2>Waves</h2>
      ${W.length ? `<div class="tablewrap"><table class="small">
        <tr><th>#</th><th>Name</th><th>Leaders · counted joiners</th><th class="num t-inf">Inf ${text.sent}</th><th class="num t-cav">Cav ${text.sent}</th><th class="num t-arc">Arc ${text.sent}</th><th class="num">${garrison ? 'Your reinforcements' : 'Garrison reinforcements'} before this wave<br><span class="t-inf">Inf</span> / <span class="t-cav">Cav</span> / <span class="t-arc">Arc</span></th><th></th></tr>
        ${W.map((w, i) => `<tr>
          <td><b>${i + 1}</b></td>
          <td><input type="text" data-bind="${mode}.chain.waves.${i}.name" value="${esc(w.name)}" style="width:110px" aria-label="Wave ${i + 1} name"></td>
          <td>${esc(trioNames(w.side))}${presetBadge(w.side)}<div class="muted">${esc(joinerNames(w.side))}</div></td>
          ${TYPES.map(t => `<td class="num">${numIn(`${mode}.chain.waves.${i}.troops.${t}`)}</td>`).join('')}
          <td class="num nowrap">${i === 0 ? '<span class="muted">n/a</span>' : TYPES.map(t => numIn(`${mode}.chain.waves.${i}.reinforceTroops.${t}`, 'placeholder="0" style="width:64px"')).join(' ')}</td>
          <td class="nowrap">
            <button class="icon" data-act="upwave" data-i="${i}" title="Move up" aria-label="Move wave ${i + 1} up" ${i ? '' : 'disabled'}>↑</button>
            ${garrison
    ? `<button class="ghost small" data-act="wavetothreat" data-i="${i}" title="Copy this wave into a new incoming rally">Open as a rally</button>
            <button class="ghost small" data-act="updwave" data-i="${i}" title="Replace this wave with the selected incoming rally">Update from ${esc(threat.name)}</button>`
    : `<button class="ghost small" data-act="loadwave" data-i="${i}" title="Open this wave's setup in My rally to edit it">Edit</button>
            <button class="ghost small" data-act="updwave" data-i="${i}" title="Replace this wave with the current My rally setup">Update from My rally</button>`}
            <button class="icon" data-act="dupwave" data-i="${i}" title="Duplicate" aria-label="Duplicate wave ${i + 1}">⧉</button>
            <button class="icon danger" data-act="rmwave" data-i="${i}" title="Remove" aria-label="Remove wave ${i + 1}">✕</button></td>
        </tr>`).join('')}
      </table></div>` : `<p class="muted">${text.empty}</p>`}
      <div class="row" style="margin-top:8px">
        ${garrison
    ? `<label class="small">Rally <select data-bind="garrison.active" data-rerender-chain>${opts(state.garrison.threats.map(t => [t.id, t.name || 'Unnamed rally']), threat.id)}</select></label>
        <button class="primary" data-act="addwave">+ Add it as a wave</button>`
    : '<button class="primary" data-act="addwave">+ Add wave from My rally</button>'}
        ${W.length ? `<button class="ghost danger" data-act="clearchain">Clear ${garrison ? 'waves' : 'chain'}</button>` : ''}
      </div>
    </div>
    <div class="card wide" id="chain-out"></div>
    ${garrison ? holdSearchCard() : chainOptCard()}
  </div>`;
  });
  renderChainResults();
  if (!garrison) paintProgress(session.rally.jobs.chainopt, 'co-prog');
}

let chainTimer = null;
export function scheduleChain() { clearTimeout(chainTimer); chainTimer = setTimeout(renderChainResults, 200); }

export function renderChainResults() {
  const out = $('#chain-out');
  if (!out || view.tab !== 'chain') return;
  const garrison = state.mode === 'garrison';
  const candidate = garrison ? session.garrison.candidate : null;
  const defender = candidate ? candidate.side : garrison ? state.garrison.mine : state.rally.enemy;
  const W = waves();
  if (!W.length) { out.innerHTML = '<h2>Result</h2><p class="muted">Add at least one wave.</p>'; return; }
  const prep = prepareChain({ defender, waves: W, heroes: heroes() });
  if (candidate) prep.D0 = prepareEntry(candidate.side, 'garrison', heroes(), candidate.entry);
  if (!sum(prep.D0.troops)) { out.innerHTML = `<h2>Result</h2><p class="muted">Give ${garrison ? 'your garrison' : 'the target garrison'} some troops first.</p>`; return; }
  const c = runChain(prep, simOpts());
  const mc = chainMonteCarlo(prep, 300, { ...simOpts(), seed: DEFAULT_SEED });
  keepFocus(() => { out.innerHTML = garrison ? holdResults(c, mc) : breakResults(c, mc); });
}

const waveRow = (w, k, { result, mine, foe, chances, extra, after }) => `<tr class="${after ? 'after-fall' : ''}">
        <td><b>${k + 1}</b> ${esc(w.name)}</td>
        <td>${bars(w.sent)}</td>
        <td>${bars(w.defStart)}${w.reinforced ? `<div class="t-cav">+${fmt(w.reinforced)} reinforced</div>` : ''}</td>
        <td class="num">${w.skipped ? '—' : fmt(w.armyMin)}</td>
        <td>${result}</td>
        <td class="num">${w.skipped ? '—' : w.r.rounds}</td>
        <td class="num">${w.skipped ? 0 : fmt(w.r.lost[mine])}</td>
        <td class="num">${w.skipped ? 0 : fmt(w.r.lost[foe])}</td>
        ${extra || ''}
        <td class="mono">${typeTroops(w.defLeft)} <span class="muted">= ${fmt(sum(w.defLeft))}</span></td>
        ${chances}
      </tr>`;

// ---------- garrison: hold ----------
function holdResults(c, mc) {
  const h = chainHold(c);
  const last = mc.holdByWave.length - 1;
  const fell = h.fail && `wave ${h.fail.index + 1} (${c.waves[h.fail.index].name})`;
  const verdict = !h.total ? ['draw', 'None of these waves sends any troops']
    : h.allHeld ? ['win', `Holds all ${h.total} wave${h.total > 1 ? 's' : ''}, with ${fmt(h.left)} troops left`]
      : { draw: ['draw', `Holds ${h.held} of ${h.total}, then ${fell} is a draw: both sides are wiped out, so it isn't held`],
        timeout: ['draw', `Holds ${h.held} of ${h.total}, then ${fell} has no result (round limit reached)`] }[h.fail.kind]
      || ['lose', `Holds ${h.held} of ${h.total}, then falls to ${fell} (${fmt(h.fail.foeLeft)} attackers left)`];
  return `
    <div class="verdict ${verdict[0]}">${esc(verdict[1])} <span class="small" style="font-weight:400">(expected-value fights)</span></div>
    <div class="kpis">
      <div class="kpi"><div class="k">Chance to hold every wave</div><div class="v">${pct(mc.holdAll, 1)}</div></div>
      <div class="kpi"><div class="k">Average waves held</div><div class="v">${fmt(mc.avgWavesHeld, 2)} / ${h.total}</div></div>
      <div class="kpi"><div class="k">Chance a draw empties it first</div><div class="v">${pct(mc.drawByWave[last], 1)}</div></div>
      <div class="kpi"><div class="k">Chance it falls to a clean win</div><div class="v">${pct(mc.winByWave[last], 1)}</div></div>
      <div class="kpi"><div class="k">Average troops left (0 if it falls)</div><div class="v">${fmt(mc.avgHoldLeft)}</div></div>
    </div>
    <div class="tablewrap" style="margin-top:12px"><table class="small">
      <tr><th>Wave</th><th>Rally</th><th>Your garrison at the start</th><th class="num">armyMin</th><th>Result</th><th class="num">Rounds</th><th class="num">You lose</th><th class="num">They lose</th><th>Your garrison left (Inf / Cav / Arc)</th><th class="num">Every wave held so far</th><th class="num">A draw emptied it</th></tr>
      ${c.waves.map((w, k) => {
    const after = !!h.fail && k > h.fail.index;
    const result = after ? '<span class="badge">not counted: it already fell</span>' : w.skipped ? `<span class="badge">${esc(w.reason)}</span>`
      : { defender: '<span class="badge ok">holds</span>', attacker: '<span class="badge bad">falls</span>', draw: '<span class="badge warn">draw</span>', timeout: '<span class="badge warn">no result</span>' }[w.r.winner];
    return waveRow(w, k, { result, mine: 1, foe: 0, after, chances: `<td class="num">${pct(mc.holdByWave[k])}</td><td class="num">${pct(mc.drawByWave[k])}</td>` });
  }).join('')}
    </table></div>
    <p class="small muted">The chances come from ${mc.runs} random sequences with a fixed seed. "Held" only counts waves that were clean holds: the garrison survives and the whole rally is wiped out. Counting stops at the first wave that isn't a clean hold. Later waves are still shown (reinforcements may fight on) but don't count. Who keeps the building after a draw isn't modelled.</p>`;
}

function holdSearchCard() {
  return `<div class="card wide">
    <h2>Find the best garrison for this sequence</h2>
    <p class="small muted">Searches leader trios, joiners and troop splits for your garrison against these waves in order, using the settings and joiner pool on "Find a winning garrison". It looks for one garrison to face the whole sequence, and doesn't rebuild it between waves. It ranks by waves held, then troops left at the end. The waves themselves never change.</p>
    <button class="primary" data-act="searchwaves" ${waves().length ? '' : 'disabled'}>Find a garrison for these waves</button>
  </div>`;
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
  const verdict = c.brokenBy === 'draw' ? ['draw', `Draw on wave ${c.brokenAt + 1}: the garrison and that rally are both wiped out. That isn't a win, and who holds the building isn't modelled`]
    : c.brokenAt != null ? ['win', `Garrison broken on wave ${c.brokenAt + 1}`]
      : ['lose', `Garrison holds after ${n} wave${n > 1 ? 's' : ''}: ${fmt(left)} troops left (${fmt(left / (c.defStartTotal || 1) * 100, 1)}%)`];
  return `
    <div class="verdict ${verdict[0]}">${verdict[1]} <span class="small" style="font-weight:400">(expected-value fights)</span></div>
    <div class="kpis">
      <div class="kpi"><div class="k">Chance to break it with a clean win</div><div class="v">${pct(mc.winByWave[last], 1)}</div></div>
      <div class="kpi"><div class="k">Chance a draw empties it first</div><div class="v">${pct(mc.drawByWave[last], 1)}</div></div>
      <div class="kpi"><div class="k">Your total losses</div><div class="v">${fmt(c.lostA)}</div></div>
      <div class="kpi"><div class="k">Garrison total losses</div><div class="v">${fmt(c.lostD)}</div></div>
      <div class="kpi"><div class="k">Trade (theirs / yours)</div><div class="v">${fmt(c.lostA ? c.lostD / c.lostA : Infinity, 2)}</div></div>
      <div class="kpi"><div class="k">Dead: you / them</div><div class="v">${fmt(deadA)} / ${fmt(deadD)}</div></div>
    </div>
    <div class="tablewrap" style="margin-top:12px"><table class="small">
      <tr><th>Wave</th><th>You sent</th><th>Garrison at the start</th><th class="num">armyMin</th><th>Result</th><th class="num">Rounds</th><th class="num">You lose</th><th class="num">They lose</th><th class="num">Dead you / them</th><th>Garrison left (Inf / Cav / Arc)</th><th class="num">Broken by now</th><th class="num">A draw emptied it</th><th></th></tr>
      ${c.waves.map((w, k) => waveRow(w, k, {
    mine: 0, foe: 1,
    result: w.skipped ? `<span class="badge">${esc(w.reason)}</span>` : w.r.winner === 'attacker' ? '<span class="badge ok">breaks it</span>' : w.r.winner === 'defender' ? '<span class="badge bad">rally wiped</span>' : `<span class="badge warn">${w.r.winner === 'draw' ? 'draw' : 'no result'}</span>`,
    extra: `<td class="num">${fmt(dead[k].att)} / ${fmt(dead[k].def)}</td>`,
    chances: `<td class="num">${pct(mc.winByWave[k])}</td><td class="num">${pct(mc.drawByWave[k])}</td>
        <td>${sum(w.defLeft) > 0 ? `<button class="ghost small" data-act="findnext" data-k="${k}" title="Search for the rally that best finishes what this wave left">Find next rally</button>` : ''}</td>`,
  })).join('')}
    </table></div>
    <p class="small muted">The chances come from ${mc.runs} random chains with a fixed seed (skill procs, cavalry bypass and archer volley rolled each round). "Broken by now" counts chains where a rally had troops left when it emptied the garrison. Draws are counted separately. "Find next rally" searches your joiner pool and troops against the garrison left after that wave (expected value).</p>`;
}

function findNext(k) {
  const W = state.rally.chain.waves;
  if (!W[k]) return;
  const prep = prepareChain({ defender: state.rally.enemy, waves: W, heroes: heroes() });
  session.rally.target = { label: `garrison after wave ${k + 1} (${W[k].name})`, troops: remainingAfter(prep, k, simOpts()) };
  session.rally.lastSearch = null;
  cancelJob('rally', 'search');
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
const planSignature = () => JSON.stringify([state.rally.mine, state.rally.enemy, state.rally.chain, state.rally.chainOpt, genPool('rally'), state.customHeroes, simOpts()],
  (k, v) => (k === 'showAvail' || k === 'entryMode' || k === 'player' ? undefined : v));

function chainOptCard() {
  const o = state.rally.chainOpt;
  const T = chainTemplates(+o.waves || 1);
  const pool = genPool('rally').filter(p => p.count > 0);
  const running = !!session.rally.jobs.chainopt;
  const plans = session.rally.chainPlans;
  return `<div class="card wide">
    <h2>Optimize the chain</h2>
    <p class="small muted">Finds the joiners and troop split for <b>every wave</b> that break the garrison with the fewest losses on your side. If no plan can, it finds the one that leaves the least standing. A draw isn't a break, so it ranks below any plan that breaks it. Each wave keeps its leader account (stats, leader trio), size and reinforcements from the waves above. Extra waves use "My rally". Joiners come from the manual pool on "Find a winning rally" (${pool.length} heroes, ${fmt(pool.reduce((a, p) => a + p.count, 0))} players${+state.maxGen ? `, up to Gen ${+state.maxGen}` : ''}).</p>
    <div class="row small" style="margin:8px 0">
      <label>Waves <select data-bind="rally.chainOpt.waves" data-num data-rerender-chain>${opts([1, 2, 3, 4].map(v => [v, v === 1 ? '1 (single rally)' : v]), o.waves)}</select></label>
      <label class="chk"><input type="radio" name="co-shared" data-bind="rally.chainOpt.shared" value="1" data-bool ${o.shared ? 'checked' : ''}> Double rally: each player joins one wave only</label>
      <label class="chk"><input type="radio" name="co-shared" data-bind="rally.chainOpt.shared" value="" data-bool ${o.shared ? '' : 'checked'}> Successive: players can rejoin every wave</label>
      <label>Split step <select data-bind="rally.chainOpt.step" data-num>${opts([[25, '25%'], [20, '20%'], [10, '10% (slower)']], o.step)}</select></label>
    </div>
    <div class="small muted">${T.map((t, i) => `Wave ${i + 1}: ${esc(trioNames(t.side))} · ${fmt(t.capacity)} troops${presetBadge(t.side)}`).join(' &nbsp;·&nbsp; ')}</div>
    <div class="row" style="margin-top:8px"><button class="primary" data-act="optchain" ${running ? 'disabled' : ''}>Optimize ${+o.waves > 1 ? `${+o.waves}-wave chain` : 'single rally'}</button>
      <button class="ghost" data-act="cancelopt" ${running ? '' : 'hidden'}>Cancel</button></div>
    <div class="progress" id="co-prog" ${running ? '' : 'hidden'}><div></div></div>
    <div id="co-out">${plans ? planHtml(plans) : ''}</div>
  </div>`;
}

async function runChainOpt() {
  if (session.rally.jobs.chainopt) return;
  const defender = clone(state.rally.enemy), H = heroes(), o = { ...state.rally.chainOpt };
  if (!sum(marchTroops(defender).n)) { toast('Give the target garrison some troops first'); return; }
  const templates = chainTemplates(+o.waves || 1);
  if (templates.some(t => !t.capacity)) { toast('Every wave needs troops (set them on "My rally" or in the waves table)'); return; }
  const bad = templates.find(t => presetWarning(t.side, 'rally'));
  if (bad) { toast(`${bad.name} can't be optimized. ${presetWarning(bad.side, 'rally')}`); return; }
  const signature = planSignature();
  const token = startJob('rally', 'chainopt');
  session.rally.chainPlans = null;
  renderChain();
  const t0 = performance.now();
  try {
    const plans = await optimizeChain({
      defender, templates, heroes: H, pool: genPool('rally'), shared: !!o.shared, step: +o.step || 20, opts: simOpts(),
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
      session.rally.chainPlans = {
        list: top, signature, start: sum(marchTroops(defender).n),
        info: `${o.waves} wave${o.waves > 1 ? 's' : ''} · ${o.shared ? 'double rally (each player joins one wave)' : 'successive (players rejoin)'} · ${fmt((performance.now() - t0) / 1000, 1)}s`,
      };
      if (state.mode !== 'rally') toast('The rally chain plans are ready in the Rally job.');
    }
  } catch (e) {
    if (token.alive()) toast(`The optimizer failed: ${e.message}`);
  } finally {
    endJob(token);
    if (state.mode === 'rally' && view.tab === 'chain') renderChain();
  }
}

const planWaves = p => p.plan.filter(w => !w.skipped).map(w => ({
  name: w.name,
  side: { ...snapshot(w.side), joiners: w.joiners.map((h, i) => ({ player: '', hero: h, level: w.level[i] || 5, troops: blank(0) })) },
  troops: { ...w.split.n }, reinforceTroops: { ...blank(''), ...(w.reinforceTroops || {}) }, mix: w.mix || null,
}));

function planHtml({ list, info, start, signature }) {
  return `<p class="small muted" style="margin-top:10px">${esc(info)}. Plans are ranked by expected-value fights. The chances next to them come from 200 random chains and don't change the order.</p>
    ${signature !== planSignature() ? warnBox('The setup, waves or settings have changed since these plans were made, so they may be out of date. Optimize again to update them.') : ''}` + list.map((p, i) => `
    <div class="arch ${p.broken ? 'win' : 'lose'}" style="margin-top:10px">
      <div class="row"><span class="t">Plan ${i + 1}: ${p.broken ? `breaks it on wave ${p.brokenAt + 1}` : p.draw ? `draw on wave ${p.brokenAt + 1} (not a break)` : `garrison keeps ${fmt(sum(p.d))} (${fmt(sum(p.d) / (start || 1) * 100, 1)}%)`}</span>
        <span class="badge ${p.winP >= 0.5 ? 'ok' : 'warn'}">${pct(p.winP)} break chance</span>
        <span class="badge">${pct(p.drawP)} draw chance</span>
        <span class="small">your losses ${fmt(p.lostA)}</span><span class="spacer"></span>
        <button class="ghost small" data-act="useplan" data-i="${i}">Use this plan</button></div>
      <div class="tablewrap"><table class="small">
        <tr><th>Wave</th><th>Leaders</th><th>Joiners</th><th>Inf/Cav/Arc</th><th class="num">Garrison before → after</th><th>Result</th></tr>
        ${p.plan.map((w, k) => w.skipped ? `<tr><td>${k + 1}</td><td colspan="5" class="muted">not needed: the garrison is already empty</td></tr>` : `<tr>
          <td>${k + 1}</td><td>${esc(trioNames(w.side))}</td>
          <td>${heroTags(w.joiners)}</td>
          <td>${splitBar(w.split.n)}<span class="mono">${typeTroops(w.split.n)}</span></td>
          <td class="num">${fmt(sum(w.defStart))} → ${fmt(sum(w.r.remaining[1]))}</td>
          <td>${w.r.winner === 'attacker' ? '<span class="badge ok">breaks it</span>' : w.r.winner === 'defender' ? '<span class="badge bad">rally wiped</span>' : `<span class="badge warn">${w.r.winner === 'draw' ? 'draw' : 'no result'}</span>`} <span class="muted">−${fmt(w.r.lost[0])}</span></td></tr>`).join('')}
      </table></div>
    </div>`).join('');
}

function usePlan(i) {
  const p = session.rally.chainPlans?.list[i];
  if (!p || state.mode !== 'rally') return;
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
    if (state.mode === 'rally') addWave('rally', fightSide(state.rally.mine, 'rally'));
    else { const t = activeThreat(); addWave('garrison', fightSide(t.side, 'rally'), { name: t.name }); }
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
    if (state.mode !== 'rally' || !w || !confirm('Replace the setup on "My rally" with this wave? (To keep the current setup, add it as a wave first.)')) return;
    setSide('rally.mine', { ...clone(w.side), name: state.rally.mine.name });
    syncRatio('rally.mine');
    save();
    nav.show('mine');
    toast('Loaded into My rally. Edit it, then use "Update from My rally" on the chain.');
  },
  wavetothreat: ({ i }) => {
    const w = state.garrison.chain.waves[+i];
    if (state.mode !== 'garrison' || !w) return;
    const t = addThreat(clone(w.side), w.name);
    nav.show('enemy');
    toast(`Copied into a new incoming rally, "${t.name}". The wave itself hasn't changed.`);
  },
  clearchain: () => { if (confirm('Remove all waves?')) { job().chain.waves = []; save(); renderChain(); } },
  findnext: ({ k }) => findNext(+k),
  optchain: () => { runChainOpt(); },
  cancelopt: () => { cancelJob('rally', 'chainopt'); renderChain(); },
  useplan: ({ i }) => usePlan(+i),
  clearcandidate: () => { session.garrison.candidate = null; renderChain(); },
  searchwaves: () => {
    if (state.mode !== 'garrison') return;
    if (session.garrison.jobs.search) { toast('A garrison search is already running. Cancel it or wait for it to finish.'); nav.show('search'); return; }
    state.garrison.search.objective = 'waves';
    save();
    nav.show('search');
    startSearch();
  },
});
