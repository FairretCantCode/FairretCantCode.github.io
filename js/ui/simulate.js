// Simulate tab: one fight, seen from this job's side. armyCard, casualtyCard and
// refreshCasualties were moved from app.js.
import { TYPES, COUNTERS, tierLabel } from '../db.js';
import { prepareSide, simulate, monteCarlo, perTroopStats, marchTroops, armyFactors } from '../engine.js';
import { CASUALTY_PRESETS, fightCasualties, calibrate } from '../casualties.js';
import { fightSide } from '../roles.js';
import { fightView, threatSummary } from '../objectives.js';
import { DEFAULT_SEED } from '../solver.js';
import { presetWarning } from '../presets.js';
import { state, save, job, session, heroes, simOpts } from '../state.js';
import { $, fmt, pct, esc, sum, tname, numIn, opts, famTable, help, panel, keepOpen, keepFocus, registerActions, toast } from './dom.js';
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
  const mixOf = side => perTroopStats(side);
  const mixLine = (pt, t) => Object.entries(pt[t].mix).sort((a, b) => b[1] - a[1]).map(([tier, fr]) => `${tierLabel(tier)} ${fmt(fr * 100, 0)}%`).join(' · ');
  const ptA = mixOf(F.attacker), ptD = mixOf(F.target);
  const row = (label, n, f, pt) => `<tr><td>${label}</td>${TYPES.map(t => `<td class="num">${fmt(n[t])}<div class="small muted">AF ${fmt(f[t])}</div>${n[t] ? `<div class="small muted">${mixLine(pt, t)}</div>` : ''}</td>`).join('')}<td class="num"><b>${fmt(sum(n))}</b></td></tr>`;
  return panel('sim.army', 'Armies', `<div class="tablewrap"><table>
      <tr><th></th>${TYPES.map(t => `<th class="num">${tname(t)}</th>`).join('')}<th class="num">Total</th></tr>
      ${F.mineFirst([row(esc(F.names[0]), r.start[0], af.att, ptA), row(esc(F.names[1]), r.start[1], af.def, ptD)]).join('')}
    </table></div>
    <p class="small">Smaller army (armyMin): <b class="mono">${fmt(af.armyMin)}</b> ${help('army factor', 'Army factor (AF) = √(troops of that type × armyMin). It\'s shown here for the first round. armyMin is the size of the smaller army when the fight starts, and it doesn\'t change.\n\nOnce your army is the larger one, doubling it adds about 41% damage, not 100%. The extra troops still help you survive longer.')}</p>`,
  { meta: `${F.mineFirst([fmt(sum(r.start[0])), fmt(sum(r.start[1]))]).join(' vs ')} troops` });
}
// Shown even when the Armies section is closed: these troops don't fight.
function overCap(F) {
  return [[F.attacker, F.names[0]], [F.target, F.names[1]]].map(([side, name]) => {
    const m = marchTroops(side);
    return m.rejected > 0 ? warnBox(`${name}: ${fmt(m.rejected)} troops are over the capacity and don't fight.`) : '';
  }).join('');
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
    keepFocus(() => { el.innerHTML = `${garrison ? threatPicker(F) : ''}<div class="card empty"><p>Add troops to both ${esc(F.names[0])} and ${esc(F.names[1])} first.</p></div>`; });
    return;
  }
  const r = simulate(A, D, { ...simOpts(), log: true });
  session.lastSim = r;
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
      <div class="verdict ${verdict[0]}">${esc(verdict[1])} <span class="small" style="font-weight:400">average fight, ${r.rounds} rounds</span></div>
      ${overCap(F)}
      <div class="kpis">
        ${chances.map(([k, v]) => `<div class="kpi"><div class="k">${k}</div><div class="v">${pct(v, 1)}</div></div>`).join('')}
        ${mc.timeoutRate ? `<div class="kpi"><div class="k">No result</div><div class="v">${pct(mc.timeoutRate, 1)}</div></div>` : ''}
        <div class="kpi"><div class="k">Your troops left</div><div class="v">${fmt(view.ownLeft)}</div></div>
        <div class="kpi"><div class="k">Your casualties</div><div class="v">${fmt(r.lost[me])}</div></div>
        <div class="kpi"><div class="k">Enemy troops left</div><div class="v">${fmt(view.foeLeft)}</div></div>
      </div>
      <div class="row" style="margin-top:10px">
      <details ${keepOpen('sim.more')}><summary>More numbers</summary><div class="kpis minor">
        <div class="kpi"><div class="k">Enemy casualties</div><div class="v">${fmt(r.lost[foe])}</div></div>
        <div class="kpi"><div class="k">Casualties, theirs / yours</div><div class="v">${fmt(r.lost[me] ? r.lost[foe] / r.lost[me] : Infinity, 2)}</div></div>
        <div class="kpi"><div class="k">Dead: you / them</div><div class="v" id="kpi-dead"></div></div>
        <div class="kpi"><div class="k">Your skill strength</div><div class="v">×${r.skillMod[me].toFixed(3)}</div></div>
        <div class="kpi"><div class="k">Their skill strength</div><div class="v">×${r.skillMod[foe].toFixed(3)}</div></div>
      </div></details>
      <span class="spacer"></span><span class="small muted">How to read this</span> ${help('reading the result', `The result at the top and the troop numbers come from one average fight, where skills that trigger by chance count as averages. The percentages come from ${MC_RUNS} fights with random triggers.\n\nNear 50%, go by the percentages, not the result at the top. In a draw, both sides are wiped out. It isn't a win or a hold.`)}
      </div>
    </div>
    ${garrison && state.garrison.threats.length > 1 ? threatTable(H) : ''}
    ${armyCard(r, F)}
    ${panel('sim.types', 'Casualties by troop type', `<div class="tablewrap"><table>
        <tr><th></th>${TYPES.map(t => `<th class="num">${tname(t)}</th>`).join('')}</tr>${rows}
      </table></div>`)}
    ${casualtyCard()}
    ${panel('sim.skills', 'Skill strength', `${F.mineFirst([[F.names[0], A], [F.names[1], D]]).map(([n, P]) => `<h3 style="margin-top:10px">${esc(n)}</h3>${famTable(P.expFam)}`).join('')}
      <p class="small muted">Strength of a hit = (attacker's DamageUp × OppDefenseDown) ÷ (defender's OppDamageDown × DefenseUp)</p>`, { meta: `×${r.skillMod[me].toFixed(2)} vs ×${r.skillMod[foe].toFixed(2)}` })}
    ${panel('sim.rounds', 'Round by round', `<div class="tablewrap"><table class="small">
        <tr><th>Rd</th><th>Hits (from → to: deaths)</th><th class="num">You left</th><th class="num">Enemy left</th></tr>
        ${r.history.slice(0, 40).map(h => `<tr><td>${h.round}</td><td>${h.hits.map(x => `<span class="${x.side === foe ? 'muted' : ''}">${x.side === foe ? 'E' : 'Y'}·<span class="t-${x.from}">${x.from}</span>→<span class="t-${x.to}">${x.to}</span>${COUNTERS[x.from] === x.to ? '⁺' : ''}: ${fmt(x.deaths)}</span>`).join(' · ')}</td><td class="num">${fmt(sum(h.after[me]))}</td><td class="num">${fmt(sum(h.after[foe]))}</td></tr>`).join('')}
      </table></div>
      <p class="small muted">Y = you, E = enemy, ⁺ = +10% for countering that type</p>`, { meta: r.rounds > 40 ? `first 40 of ${r.rounds}` : `${r.rounds} rounds` })}
  </div>`;
  });
  refreshCasualties();
}

const threatPicker = F => `<div class="row toolbar"><label>Incoming rally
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
      <h2>All incoming rallies ${help('all incoming rallies', 'Each rally fights your full garrison. Results come from average fights, and the chances come from random ones.')}</h2>
      ${s ? `<p>Holds <b>${s.heldCount} of ${s.total}</b> included rallies. Hardest: <b>${esc(counted[s.worst].t.name)}</b></p>` : ''}
      <div class="tablewrap"><table class="small">
        <tr><th>Rally</th><th>Included</th><th>Result</th><th class="num">Your troops left</th><th class="num">Attackers left</th><th class="num">Hold chance</th><th class="num">Draw</th><th class="num">Falls</th></tr>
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
  return panel('sim.casualties', 'Dead and injured', `
    <div class="row small" style="margin:8px 0">${help('dead and injured', 'The losing army\'s casualties are always 100%, but not all of them die. Reports split them into dead, severely injured (sent to the infirmary) and lightly injured (these recover on their own).\n\nAttacking a city: 35% of the attacker\'s casualties die.\nDefending: nobody dies until the infirmary is full.\nThe Enlistment Office saves 70% of the attackers who don\'t fit in the infirmary.\n\nThis never affects who wins or how searches are ranked.')}
      <label>Battle type <select data-bind="${C}.casualty.type" data-rerender-sim>${opts(Object.entries(CASUALTY_PRESETS).map(([k, v]) => [k, v.label]), c.type)}</select></label>
      <label>Attacker dead % ${numIn(`${C}.casualty.attDeadPct`, `style="width:60px" ${custom ? '' : 'disabled'}`)}</label>
      <label>Defender dead % ${numIn(`${C}.casualty.defDeadPct`, `style="width:60px" ${custom ? '' : 'disabled'}`)}</label>
      <label title="Not published: calibrate it from one of your reports below">Lightly injured % ${numIn(`${C}.casualty.lightPct`, 'style="width:60px"')}</label>
    </div>
    <div class="row small" style="margin-bottom:8px">
      <label title="Combined free infirmary beds of everyone in the rally">${esc(names[0])} infirmary space ${numIn(`${C}.casualty.attInfirmary`, 'placeholder="unlimited" style="width:100px"')}</label>
      <label>${esc(names[1])} infirmary space ${numIn(`${C}.casualty.defInfirmary`, 'placeholder="unlimited" style="width:100px"')}</label>
      <label class="chk"><input type="checkbox" data-bind="${C}.casualty.enlistment" ${c.enlistment ? 'checked' : ''}> Enlistment Office (attacker)</label>
    </div>
    <div id="cas-out"></div>
    <details style="margin-top:8px" ${keepOpen('sim.calib')}><summary>Work out the percentages from a battle report</summary>
      <div class="row small">
        <label>Dead ${numIn(`${C}.calib.dead`, 'style="width:90px"')}</label>
        <label>Severely injured ${numIn(`${C}.calib.severe`, 'style="width:90px"')}</label>
        <label>Lightly injured ${numIn(`${C}.calib.light`, 'style="width:90px"')}</label>
        <span id="calib-out" class="mono"></span>
        <button class="ghost small" data-act="calib" data-to="att">Use for attacker</button>
        <button class="ghost small" data-act="calib" data-to="def">Use for defender</button>
      </div>
    </details>`);
}

export function refreshCasualties() {
  const out = $('#cas-out');
  const lastSim = session.lastSim;
  if (!out || !lastSim) return;
  const f = fightCasualties(lastSim, job().casualty);
  const names = fightNames(), mine = state.mode === 'garrison' ? 'def' : 'att', foe = mine === 'att' ? 'def' : 'att';
  const surv = i => sum(lastSim.remaining[i]);
  const row = (label, x, i) => `<tr><td>${label}</td><td class="num">${fmt(x.casualties)}</td><td class="num danger">${fmt(x.dead)}${x.overflowDead ? `<div class="small muted">${fmt(x.overflowDead)} from infirmary overflow</div>` : ''}</td><td class="num">${fmt(x.severe)}</td><td class="num">${fmt(x.light)}</td><td class="num">${fmt(x.rescued)}</td><td class="num">${fmt(surv(i))}</td></tr>`;
  out.innerHTML = `<div class="tablewrap"><table>
    <tr><th></th><th class="num">Casualties</th><th class="num">Dead</th><th class="num">Severely injured</th><th class="num">Lightly injured</th><th class="num">Saved by Enlistment</th><th class="num">Survivors</th></tr>
    ${(mine === 'att' ? [0, 1] : [1, 0]).map(i => row(esc(names[i]), i ? f.def : f.att, i)).join('')}
  </table></div>
  ${mine === 'att' && f.deadTrade != null ? `<p class="small">Dead, theirs / yours: ${fmt(f.deadTrade, 2)}</p>` : ''}
  ${!f.def.dead && lastSim.lost[1] ? '<p class="small muted">Enter the garrison\'s infirmary space to see how many of its troops die.</p>' : ''}`;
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
