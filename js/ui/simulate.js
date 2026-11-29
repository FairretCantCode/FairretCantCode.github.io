// Simulate tab: one fight, seen from this job's side. armyCard, casualtyCard and
// refreshCasualties were moved from app.js.
import { TYPES, COUNTERS } from '../db.js';
import { prepareSide, simulate, monteCarlo, perTroopStats, marchTroops, armyFactors } from '../engine.js';
import { CASUALTY_PRESETS, fightCasualties, calibrate } from '../casualties.js';
import { fightSide } from '../roles.js';
import { fightView, threatSummary } from '../objectives.js';
import { DEFAULT_SEED } from '../solver.js';
import { presetWarning } from '../presets.js';
import { state, save, job, session, heroes, simOpts } from '../state.js';
import { $, fmt, pct, esc, sum, tname, numIn, opts, famTable, keepFocus, registerActions, toast } from './dom.js';
import { warnBox } from './side.js';

const MC_RUNS = 400;

// Both sides of the simulated fight. Index 0 is always the attacker, and `me` is this job's side.
function currentFight() {
  if (state.mode === 'rally') return makeFight(fightSide(state.rally.mine, 'rally'), fightSide(state.rally.enemy, 'garrison'), ['My rally', 'Target garrison'], 0);
  const G = state.garrison;
  const t = G.threats.find(x => x.id === G.simThreat) || G.threats[0];
  return makeFight(fightSide(t.side, 'rally'), fightSide(G.mine, 'garrison'), [t.name || 'Incoming rally', 'My garrison'], 1, t);
}
const makeFight = (attacker, target, names, me, threat) => ({ attacker, target, names, me, threat, mineFirst: list => (me === 0 ? list : [...list].reverse()) });
const fightNames = () => currentFight().names;

function armyCard(r, F) {
  const af = armyFactors(r.start[0], r.start[1]);
  const mA = marchTroops(F.attacker), mD = marchTroops(F.target);
  const mixOf = side => perTroopStats(side);
  const mixLine = (pt, t) => Object.entries(pt[t].mix).sort((a, b) => b[1] - a[1]).map(([tier, fr]) => `${tier} ${fmt(fr * 100, 0)}%`).join(' · ');
  const ptA = mixOf(F.attacker), ptD = mixOf(F.target);
  const row = (label, n, f, pt) => `<tr><td>${label}</td>${TYPES.map(t => `<td class="num">${fmt(n[t])}<div class="small muted">AF ${fmt(f[t])}</div>${n[t] ? `<div class="small muted">${mixLine(pt, t)}</div>` : ''}</td>`).join('')}<td class="num"><b>${fmt(sum(n))}</b></td></tr>`;
  return `<div class="card wide">
    <h2>Army count</h2>
    <div class="tablewrap"><table>
      <tr><th></th>${TYPES.map(t => `<th class="num">${tname(t)}</th>`).join('')}<th class="num">Total</th></tr>
      ${F.mineFirst([row(esc(F.names[0]), r.start[0], af.att, ptA), row(esc(F.names[1]), r.start[1], af.def, ptD)]).join('')}
    </table></div>
    <p class="small">armyMin = min(${fmt(sum(r.start[0]))}, ${fmt(sum(r.start[1]))}) = <b class="mono">${fmt(af.armyMin)}</b>, fixed at fight start. Each squad's round-0 army factor (AF) = √(squad × armyMin).
      ${mA.rejected > 0 ? `<br><span class="danger">${fmt(mA.rejected)} ${esc(F.names[0])} troops are over the rally cap and don't march.</span>` : ''}
      ${mD.rejected > 0 ? `<br><span class="danger">${fmt(mD.rejected)} ${esc(F.names[1])} troops are over the garrison cap and don't fight.</span>` : ''}</p>
    <p class="small muted">Why more troops don't scale 1:1: your damage grows with √(your squad × armyMin). Once your total passes the enemy's, armyMin stops growing, so doubling your army gives about +41% damage, not +100%. Your troops still matter as the HP pool the enemy has to chew through.</p>
  </div>`;
}

// ---------------- simulate ----------------
export const outcomeBadge = (view, words) => ({
  success: `<span class="badge ok">${words[0]}</span>`,
  failure: `<span class="badge bad">${words[1]}</span>`,
  draw: '<span class="badge warn" title="Both sides are wiped out. This isn\'t a win or a hold, and who keeps the building isn\'t modelled.">draw</span>',
  timeout: '<span class="badge warn" title="The simulator stopped before either side was wiped out">no result</span>',
}[view.result]);

export function renderSim() {
  const H = heroes();
  const F = currentFight();
  const el = $('#tab-sim');
  const garrison = state.mode === 'garrison';
  const A = prepareSide(F.attacker, H);
  const D = prepareSide(F.target, H);
  if (!sum(A.troops) || !sum(D.troops)) {
    keepFocus(() => { el.innerHTML = `${garrison ? threatPicker(F) : ''}<div class="card"><p>Add troops to both ${esc(F.names[0])} and ${esc(F.names[1])} first.</p></div>`; });
    return;
  }
  const r = simulate(A, D, { ...simOpts(), log: true });
  session[state.mode].lastSim = r;
  const mc = monteCarlo(A, D, MC_RUNS, { ...simOpts(), seed: DEFAULT_SEED });
  const view = fightView(r, garrison ? 'garrison' : 'rally');
  const me = F.me, foe = 1 - me;
  const verdict = {
    success: ['win', garrison ? 'Your garrison holds' : 'Your rally wins'],
    failure: ['lose', garrison ? `Your garrison falls to ${F.names[0]}` : 'The garrison holds'],
    draw: ['draw', 'Draw: both sides are wiped out'],
    timeout: ['draw', 'No result (round limit reached)'],
  }[view.result];
  const chances = garrison
    ? [['Hold chance', mc.holdRate], ['Draw chance', mc.drawRate], ['Chance it falls', mc.winRate]]
    : [['Win chance', mc.winRate], ['Draw chance', mc.drawRate], ['Chance the garrison holds', mc.holdRate]];
  const who = ['You', 'Enemy'];
  const rows = [[me, who[0]], [foe, who[1]]].map(([i, label]) => `
        <tr><td>${label}: start</td>${TYPES.map(t => `<td class="num">${fmt(r.start[i][t])}</td>`).join('')}</tr>
        <tr><td>${label}: casualties</td>${TYPES.map(t => `<td class="num">${fmt(r.start[i][t] - r.remaining[i][t])}</td>`).join('')}</tr>
        <tr><td>${label}: left</td>${TYPES.map(t => `<td class="num">${fmt(r.remaining[i][t])}</td>`).join('')}</tr>`).join('');
  keepFocus(() => {
    el.innerHTML = `
  ${garrison ? threatPicker(F) : ''}
  <div class="grid">
    ${[presetWarning(F.attacker, 'rally'), presetWarning(F.target, 'garrison')].map((w, i) => (w ? `<div class="wide">${warnBox(`${F.names[i]}: ${w}`)}</div>` : '')).join('')}
    <div class="card wide">
      <div class="verdict ${verdict[0]}">${esc(verdict[1])} <span class="small" style="font-weight:400">(expected-value fight, ${r.rounds} rounds)</span></div>
      <div class="kpis">
        ${chances.map(([k, v]) => `<div class="kpi"><div class="k">${k}</div><div class="v">${pct(v, 1)}</div></div>`).join('')}
        ${mc.timeoutRate ? `<div class="kpi"><div class="k">No result</div><div class="v">${pct(mc.timeoutRate, 1)}</div></div>` : ''}
        <div class="kpi"><div class="k">Your troops left</div><div class="v">${fmt(view.ownLeft)}</div></div>
        <div class="kpi"><div class="k">Your casualties</div><div class="v">${fmt(r.lost[me])}</div></div>
        <div class="kpi"><div class="k">Enemy casualties</div><div class="v">${fmt(r.lost[foe])}</div></div>
        <div class="kpi"><div class="k">Casualty trade (theirs / yours)</div><div class="v">${fmt(r.lost[me] ? r.lost[foe] / r.lost[me] : Infinity, 2)}</div></div>
        <div class="kpi"><div class="k">Dead: you / them</div><div class="v" id="kpi-dead"></div></div>
        <div class="kpi"><div class="k">SkillMod: your hit</div><div class="v">×${r.skillMod[me].toFixed(3)}</div></div>
        <div class="kpi"><div class="k">SkillMod: their hit</div><div class="v">×${r.skillMod[foe].toFixed(3)}</div></div>
      </div>
      <p class="small muted" style="margin-top:8px">The verdict is one expected-value fight, where chance skills, cavalry bypass (20%) and archer volley (10%) count as averages. The chances come from ${MC_RUNS} fights that roll them each round, with a fixed seed so they don't change between visits. Near 50%, trust the chances, not the verdict. A draw means both sides are wiped out, so it counts as neither a win nor a hold.</p>
    </div>
    ${garrison ? threatTable(H) : ''}
    ${armyCard(r, F)}
    ${casualtyCard()}
    <div class="card">
      <h2>Casualties by troop type</h2>
      <div class="tablewrap"><table>
        <tr><th></th>${TYPES.map(t => `<th class="num">${tname(t)}</th>`).join('')}</tr>${rows}
      </table></div>
    </div>
    <div class="card">
      <h2>SkillMod families</h2>
      ${F.mineFirst([[F.names[0], A], [F.names[1], D]]).map(([n, P]) => `<h3 style="margin-top:10px">${esc(n)}</h3>${famTable(P.expFam)}`).join('')}
      <p class="small muted">A hit = (attacker's DamageUp × OppDefenseDown) / (defender's OppDamageDown × DefenseUp).</p>
    </div>
    <div class="card wide">
      <details open><summary>Round-by-round (first 40 rounds)</summary>
      <div class="tablewrap"><table class="small">
        <tr><th>Rd</th><th>Hits (from → to: deaths)</th><th class="num">You left</th><th class="num">Enemy left</th></tr>
        ${r.history.slice(0, 40).map(h => `<tr><td>${h.round}</td><td>${h.hits.map(x => `<span class="${x.side === foe ? 'muted' : ''}">${x.side === foe ? 'E' : 'Y'}·<span class="t-${x.from}">${x.from}</span>→<span class="t-${x.to}">${x.to}</span>${COUNTERS[x.from] === x.to ? '⁺' : ''}: ${fmt(x.deaths)}</span>`).join(' · ')}</td><td class="num">${fmt(sum(h.after[me]))}</td><td class="num">${fmt(sum(h.after[foe]))}</td></tr>`).join('')}
      </table></div>
      <p class="small muted">Y = your squad, E = enemy squad, ⁺ = type counter (+10%).</p></details>
    </div>
  </div>`;
  });
  refreshCasualties();
}

const threatPicker = F => `<div class="row toolbar"><label>Incoming rally to simulate
  <select data-bind="garrison.simThreat" data-rerender-sim>${opts(state.garrison.threats.map(t => [t.id, t.name || 'Unnamed rally']), F.threat.id)}</select></label></div>`;

// Every incoming rally against the full garrison, each as a separate fight.
function threatTable(H) {
  const D = prepareSide(fightSide(state.garrison.mine, 'garrison'), H);
  const rows = state.garrison.threats.map(t => {
    const A = prepareSide(fightSide(t.side, 'rally'), H);
    if (!sum(A.troops)) return { t };
    const r = simulate(A, D, simOpts());
    return { t, r, v: fightView(r, 'garrison'), mc: monteCarlo(A, D, 200, { ...simOpts(), seed: DEFAULT_SEED }) };
  });
  const counted = rows.filter(x => x.t.on && x.r);
  const s = counted.length ? threatSummary(counted.map(x => x.r), counted.map(x => x.t.weight)) : null;
  return `<div class="card wide">
      <h2>Against every incoming rally</h2>
      <p class="small muted">Each rally hits your full garrison. Rallies that arrive one after another are on the "Hold successive rallies" tab.
        ${s ? ` Your garrison holds against <b>${s.heldCount} of ${s.total}</b> ticked rallies (expected value). Hardest: <b>${esc(counted[s.worst].t.name)}</b>.` : ''}</p>
      <div class="tablewrap"><table class="small">
        <tr><th>Rally</th><th>In threat list</th><th>Expected value</th><th class="num">Your troops left</th><th class="num">Attackers left</th><th class="num">Hold chance</th><th class="num">Draw</th><th class="num">Falls</th></tr>
        ${rows.map(({ t, r, v, mc }) => `<tr><td>${esc(t.name)}</td><td>${t.on ? 'yes' : '<span class="muted">no</span>'}</td>${r
    ? `<td>${outcomeBadge(v, ['holds', 'falls'])}</td><td class="num">${fmt(v.ownLeft)}</td><td class="num">${fmt(v.foeLeft)}</td><td class="num">${pct(mc.holdRate)}</td><td class="num">${pct(mc.drawRate)}</td><td class="num">${pct(mc.winRate)}</td>`
    : '<td colspan="6" class="muted">no troops entered</td>'}</tr>`).join('')}
      </table></div>
    </div>`;
}

// ---------------- casualty breakdown ----------------
function casualtyCard() {
  const c = job().casualty;
  const C = state.mode, names = fightNames();
  const custom = c.type === 'custom';
  return `<div class="card wide">
    <h2>Casualties → dead / injured</h2>
    <p class="small muted">The fight runs until one side has no troops left: Kingshot PvP has no round cap or retreat point, so the loser's <b>casualties</b> are 100%. A casualty isn't a death, though. Battle reports split casualties into <b>dead</b>, <b>severely injured</b> (go to the infirmary), and <b>lightly injured</b> (come back on their own). Official rules: when attacking a city, 35% of the attacker's casualties die. Defenders lose nobody until their infirmary is full. The Enlistment Office saves 70% of the attacker's infirmary overflow.</p>
    <div class="row small" style="margin:8px 0">
      <label>Battle type <select data-bind="${C}.casualty.type" data-rerender-sim>${opts(Object.entries(CASUALTY_PRESETS).map(([k, v]) => [k, v.label]), c.type)}</select></label>
      <label>Attacker dead % ${numIn(`${C}.casualty.attDeadPct`, `style="width:60px" ${custom ? '' : 'disabled'}`)}</label>
      <label>Defender dead % ${numIn(`${C}.casualty.defDeadPct`, `style="width:60px" ${custom ? '' : 'disabled'}`)}</label>
      <label title="Not published: calibrate it from one of your reports below">Lightly injured % ${numIn(`${C}.casualty.lightPct`, 'style="width:60px"')}</label>
    </div>
    <div class="row small" style="margin-bottom:8px">
      <label title="Combined free infirmary beds of everyone in the rally">${esc(names[0])} infirmary space ${numIn(`${C}.casualty.attInfirmary`, 'placeholder="unlimited" style="width:100px"')}</label>
      <label>${esc(names[1])} infirmary space ${numIn(`${C}.casualty.defInfirmary`, 'placeholder="unlimited" style="width:100px"')}</label>
      <label class="chk"><input type="checkbox" data-bind="${C}.casualty.enlistment" ${c.enlistment ? 'checked' : ''}> Enlistment Office (saves ${esc(c.enlistSavePct)}% of the attacker's overflow)</label>
    </div>
    <div id="cas-out"></div>
    <details style="margin-top:8px"><summary>Calibrate from one of your battle reports</summary>
      <p class="small muted">Enter one side's numbers from a real report. The dead % and lightly-injured % are computed from them.</p>
      <div class="row small">
        <label>Dead ${numIn(`${C}.calib.dead`, 'style="width:90px"')}</label>
        <label>Severely injured ${numIn(`${C}.calib.severe`, 'style="width:90px"')}</label>
        <label>Lightly injured ${numIn(`${C}.calib.light`, 'style="width:90px"')}</label>
        <span id="calib-out" class="mono"></span>
        <button class="ghost small" data-act="calib" data-to="att">Use for attacker</button>
        <button class="ghost small" data-act="calib" data-to="def">Use for defender</button>
      </div>
    </details>
  </div>`;
}

export function refreshCasualties() {
  const out = $('#cas-out');
  const lastSim = session[state.mode].lastSim;
  if (!out || !lastSim) return;
  const f = fightCasualties(lastSim, job().casualty);
  const names = fightNames(), mine = state.mode === 'garrison' ? 'def' : 'att', foe = mine === 'att' ? 'def' : 'att';
  const surv = i => sum(lastSim.remaining[i]);
  const row = (label, x, i) => `<tr><td>${label}</td><td class="num">${fmt(x.casualties)}</td><td class="num danger">${fmt(x.dead)}${x.overflowDead ? `<div class="small muted">${fmt(x.overflowDead)} from infirmary overflow</div>` : ''}</td><td class="num">${fmt(x.severe)}</td><td class="num">${fmt(x.light)}</td><td class="num">${fmt(x.rescued)}</td><td class="num">${fmt(surv(i))}</td></tr>`;
  out.innerHTML = `<div class="tablewrap"><table>
    <tr><th></th><th class="num">Casualties</th><th class="num">Dead</th><th class="num">Severely injured</th><th class="num">Lightly injured</th><th class="num">Saved by Enlistment</th><th class="num">Survivors</th></tr>
    ${(mine === 'att' ? [0, 1] : [1, 0]).map(i => row(esc(names[i]), i ? f.def : f.att, i)).join('')}
  </table></div>
  <p class="small">Permanent losses: you <b>${fmt(f[mine].dead)}</b>, them <b>${fmt(f[foe].dead)}</b>${mine === 'att' && f.deadTrade != null ? ` · dead trade ${fmt(f.deadTrade, 2)}` : ''}.
    ${!f.def.dead && lastSim.lost[1] ? '<span class="muted">The garrison loses no one for good unless its infirmary overflows, so enter its infirmary space to see real losses.</span>' : ''}</p>`;
  const k = $('#kpi-dead'); if (k) k.textContent = `${fmt(f[mine].dead)} / ${fmt(f[foe].dead)}`;
  const cal = calibrate(job().calib); const co = $('#calib-out');
  if (co) co.textContent = cal ? `→ dead ${cal.deadPct}% · light ${cal.lightPct}%` : '';
}

function useCalibration({ to }) {
  const J = job(), cal = calibrate(J.calib);
  if (!cal) { toast('Enter the dead / injured numbers first'); return; }
  J.casualty.type = 'custom';
  J.casualty[to === 'att' ? 'attDeadPct' : 'defDeadPct'] = cal.deadPct;
  J.casualty.lightPct = cal.lightPct;
  save(); renderSim();
  toast(`Set ${to === 'att' ? 'attacker' : 'defender'} dead ${cal.deadPct}% · lightly injured ${cal.lightPct}%`);
}
registerActions({ calib: useCalibration });
