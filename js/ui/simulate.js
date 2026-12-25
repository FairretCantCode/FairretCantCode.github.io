// Simulate tab: one fight, seen from this job's side.
import { TYPES, COUNTERS, tierLabel } from '../db.js';
import { prepareSide, simulate, monteCarlo, perTroopStats, marchTroops, armyFactors } from '../engine.js';
import { CASUALTY_PRESETS, fightCasualties, calibrate } from '../casualties.js';
import { fightSide } from '../roles.js';
import { fightView, threatSummary } from '../objectives.js';
import { DEFAULT_SEED } from '../solver.js';
import { presetWarning } from '../presets.js';
import { state, save, job, session, heroes, simOpts } from '../state.js';
import { $, fmt, pct, esc, sum, tname, numIn, opts, famTable, help, section, panel, keepOpen, keepFocus, registerActions, toast } from './dom.js';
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

// One bar for every way a fight can end, then the numbers. parts: [label, share, class]
export function oddsBar(parts) {
  const shown = parts.filter(([, v, , always = true]) => always || v > 0);
  return `<div class="odds" aria-hidden="true">${shown.filter(([, v]) => v > 0).map(([, v, c]) => `<span class="${c}" style="flex:${v}"></span>`).join('')}</div>
      <dl class="odds-key">${shown.map(([k, v, c]) => `<div class="${c}"><dt>${k}</dt><dd>${pct(v, 1)}</dd></div>`).join('')}</dl>`;
}

// Both armies by troop type: what they started with, lost and have left.
function armyCard(r, F) {
  const af = armyFactors(r.start[0], r.start[1]), pt = [perTroopStats(F.attacker), perTroopStats(F.target)];
  const tiers = (i, t) => Object.entries(pt[i][t].mix).sort((a, b) => b[1] - a[1]).map(([tier, f]) => `${tierLabel(tier)}${f > 0.995 ? '' : ` ${fmt(f * 100, 0)}%`}`).join(', ');
  const side = i => {
    const start = r.start[i], left = r.remaining[i], factor = i ? af.def : af.att;
    const row = (label, cell, all = '') => `<tr><td class="muted">${label}</td>${TYPES.map(t => `<td class="num">${cell(t)}</td>`).join('')}<td class="num">${all}</td></tr>`;
    return `<tr><td colspan="5"><b>${esc(F.names[i])}</b></td></tr>
      ${row('Start', t => fmt(start[t]), fmt(sum(start)))}
      ${row('Casualties', t => fmt(start[t] - left[t]), fmt(r.lost[i]))}
      ${row('Left', t => fmt(left[t]), fmt(sum(left)))}
      ${row('Tier', t => (start[t] ? tiers(i, t) : ''))}
      ${row('Army factor', t => fmt(factor[t]))}`;
  };
  return panel('sim.army', 'By troop type', `<div class="tablewrap"><table class="fixed">
      <tr><th class="w-type"></th>${TYPES.map(t => `<th class="num">${tname(t)}</th>`).join('')}<th class="num">Total</th></tr>
      ${F.mineFirst([side(0), side(1)]).join('')}
    </table></div>
    <p class="small">Smaller army (armyMin): <b class="mono">${fmt(af.armyMin)}</b> ${help('army factor', 'Army factor (AF) = √(troops of that type × armyMin). It\'s shown here for the first round. armyMin is the size of the smaller army when the fight starts, and it doesn\'t change.\n\nOnce your army is the larger one, doubling it adds about 41% damage, not 100%. The extra troops still help you survive longer.')}</p>`,
  { meta: `${F.mineFirst([fmt(sum(r.start[0])), fmt(sum(r.start[1]))]).join(' against ')} troops` });
}
// Shown even when By troop type is closed: these troops don't fight.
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
    keepFocus(() => { el.innerHTML = section('Result', `<p class="empty">Add troops to both ${esc(F.names[0])} and ${esc(F.names[1])} first.</p>`, { tools: garrison ? threatPicker(F) : '' }); });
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
  const none = ['No result', mc.timeoutRate, 'c-none', false];
  const chances = garrison
    ? [['Hold chance', mc.holdRate, 'c-good'], ['Draw chance', mc.drawRate, 'c-draw'], ['Chance it falls', mc.winRate, 'c-bad'], none]
    : [['Win chance', mc.winRate, 'c-good'], ['Draw chance', mc.drawRate, 'c-draw'], ['Chance the garrison holds', mc.holdRate, 'c-bad'], none];
  const line = (i, label) => `<tr><td>${label}</td><td class="num">${fmt(sum(r.start[i]))}</td><td class="num">${fmt(r.lost[i])}</td><td class="num"><b>${fmt(i === me ? view.ownLeft : view.foeLeft)}</b></td><td class="num">×${r.skillMod[i].toFixed(2)}</td></tr>`;
  keepFocus(() => {
    el.innerHTML = `<div>
    ${section('Result', `
      <div class="verdict ${verdict[0]}">${esc(verdict[1])} <small>Average fight, ${r.rounds} rounds</small></div>
      ${[presetWarning(F.attacker, 'rally'), presetWarning(F.target, 'garrison')].map((w, i) => (w ? warnBox(`${F.names[i]}: ${w}`) : '')).join('')}
      ${overCap(F)}
      ${oddsBar(chances)}
      <div class="tablewrap"><table class="fixed fit">
        <tr><th class="w-type"></th><th class="num">Troops</th><th class="num">Casualties</th><th class="num">Left</th><th class="num">Skills</th></tr>
        ${line(me, 'You')}${line(foe, 'Enemy')}
      </table></div>`, {
    info: help('reading the result', `The result at the top and the troop numbers come from one average fight, where skills that trigger by chance count as averages. The percentages come from ${MC_RUNS} fights with random triggers.\n\nNear 50%, go by the percentages, not the result at the top. In a draw, both sides are wiped out. It isn't a win or a hold.`),
    tools: garrison ? threatPicker(F) : '',
  })}
    ${garrison && state.garrison.threats.length > 1 ? threatTable(H) : ''}
    ${armyCard(r, F)}
    ${casualtyCard()}
    ${panel('sim.skills', 'Skill strength', `${F.mineFirst([[F.names[0], A], [F.names[1], D]]).map(([n, P]) => `<h3>${esc(n)}</h3>${famTable(P.expFam)}`).join('')}
      <p class="small muted">Strength of a hit = (attacker's DamageUp × OppDefenseDown) ÷ (defender's OppDamageDown × DefenseUp)</p>`, { meta: `×${r.skillMod[me].toFixed(2)} against ×${r.skillMod[foe].toFixed(2)}` })}
    ${panel('sim.rounds', 'Round by round', `<div class="tablewrap"><table class="small">
        <tr><th>Round</th><th>Hits (from → to: deaths) ${help('the round list', 'Y is you and E is the enemy. ⁺ means +10% damage for countering that troop type.')}</th><th class="num">You left</th><th class="num">Enemy left</th></tr>
        ${r.history.slice(0, 40).map(h => `<tr><td>${h.round}</td><td>${h.hits.map(x => `<span class="${x.side === foe ? 'muted' : ''}">${x.side === foe ? 'E' : 'Y'}·<span class="t-${x.from}">${x.from}</span>→<span class="t-${x.to}">${x.to}</span>${COUNTERS[x.from] === x.to ? '⁺' : ''}: ${fmt(x.deaths)}</span>`).join(' · ')}</td><td class="num">${fmt(sum(h.after[me]))}</td><td class="num">${fmt(sum(h.after[foe]))}</td></tr>`).join('')}
      </table></div>`, { meta: r.rounds > 40 ? `First 40 of ${r.rounds} rounds` : `${r.rounds} rounds` })}
  </div>`;
  });
  refreshCasualties();
}

const threatPicker = F => `<label>Incoming rally
  <select data-bind="garrison.simThreat" data-rerender-sim>${opts(state.garrison.threats.map(t => [t.id, t.name || 'Unnamed rally']), F.threat.id)}</select></label>`;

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
  return section('All incoming rallies', `
      ${s ? `<p>Holds <b>${s.heldCount} of ${s.total}</b> included rallies. Hardest: <b>${esc(counted[s.worst].t.name)}</b></p>` : ''}
      <div class="tablewrap"><table class="small">
        <tr><th>Rally</th><th>Included</th><th>Result</th><th class="num">Your troops left</th><th class="num">Attackers left</th><th class="num">Hold chance</th><th class="num">Draw</th><th class="num">Falls</th></tr>
        ${rows.map(({ t, r, v, mc }) => `<tr><td>${esc(t.name)}</td><td>${t.on ? 'yes' : '<span class="muted">no</span>'}</td>${r
    ? `<td>${outcomeBadge(v, ['holds', 'falls'])}</td><td class="num">${fmt(v.ownLeft)}</td><td class="num">${fmt(v.foeLeft)}</td><td class="num">${pct(mc.holdRate)}</td><td class="num">${pct(mc.drawRate)}</td><td class="num">${pct(mc.winRate)}</td>`
    : '<td colspan="6" class="muted">no troops entered</td>'}</tr>`).join('')}
      </table></div>`, { info: help('all incoming rallies', 'Each rally fights your full garrison. Results come from average fights, and the chances come from random ones.') });
}

// ---------------- casualty breakdown ----------------
function casualtyCard() {
  const c = job().casualty;
  const C = state.mode, names = fightNames();
  const custom = c.type === 'custom';
  const field = (label, control) => `<dt>${label}</dt><dd>${control}</dd>`;
  return panel('sim.casualties', 'Dead and injured', `
    <div id="cas-out"></div>
    <h3>Rules ${help('dead and injured', 'The losing army\'s casualties are always 100%, but not all of them die. Reports split them into dead, severely injured (sent to the infirmary) and lightly injured (these recover on their own).\n\nAttacking a city: 35% of the attacker\'s casualties die.\nDefending: nobody dies until the infirmary is full.\nThe Enlistment Office saves 70% of the attackers who don\'t fit in the infirmary.\n\nThis never affects who wins or how searches are ranked.')}</h3>
    <dl class="form">
      ${field('Battle type', `<select data-bind="${C}.casualty.type" data-rerender-sim aria-label="Battle type">${opts(Object.entries(CASUALTY_PRESETS).map(([k, v]) => [k, v.label]), c.type)}</select>`)}
      ${field('Attacker dead %', numIn(`${C}.casualty.attDeadPct`, `aria-label="Attacker dead %" ${custom ? '' : 'disabled'}`))}
      ${field('Defender dead %', numIn(`${C}.casualty.defDeadPct`, `aria-label="Defender dead %" ${custom ? '' : 'disabled'}`))}
      ${field('Lightly injured %', `${numIn(`${C}.casualty.lightPct`, 'aria-label="Lightly injured %"')}${help('lightly injured', 'Kingshot doesn\'t publish this share. Work it out from one of your battle reports below.')}`)}
      ${field(`${esc(names[0])} beds`, `${numIn(`${C}.casualty.attInfirmary`, `placeholder="no limit" aria-label="${esc(names[0])} infirmary beds"`)}<label class="chk"><input type="checkbox" data-bind="${C}.casualty.enlistment" ${c.enlistment ? 'checked' : ''}> Enlistment Office</label>${help('infirmary beds', 'Free infirmary beds. For a rally, add up the free beds of everyone in it.')}`)}
      ${field(`${esc(names[1])} beds`, numIn(`${C}.casualty.defInfirmary`, `placeholder="no limit" aria-label="${esc(names[1])} infirmary beds"`))}
    </dl>
    <details ${keepOpen('sim.calib')}><summary>Work out the percentages from a battle report</summary>
      <dl class="form">
        ${field('Dead', numIn(`${C}.calib.dead`, 'aria-label="Dead in the report"'))}
        ${field('Severely injured', numIn(`${C}.calib.severe`, 'aria-label="Severely injured in the report"'))}
        ${field('Lightly injured', numIn(`${C}.calib.light`, 'aria-label="Lightly injured in the report"'))}
        ${field('<span id="calib-out" class="mono"></span>', `<button data-act="calib" data-to="att">Use for attacker</button><button data-act="calib" data-to="def">Use for defender</button>`)}
      </dl>
    </details>`, { meta: '<span id="kpi-dead"></span>' });
}

export function refreshCasualties() {
  const out = $('#cas-out');
  const lastSim = session.lastSim;
  if (!out || !lastSim) return;
  const f = fightCasualties(lastSim, job().casualty);
  const names = fightNames(), mine = state.mode === 'garrison' ? 'def' : 'att', foe = mine === 'att' ? 'def' : 'att';
  const surv = i => sum(lastSim.remaining[i]);
  const row = (label, x, i) => `<tr><td>${label}</td><td class="num">${fmt(x.casualties)}</td><td class="num${x.dead ? ' danger' : ''}">${fmt(x.dead)}${x.overflowDead ? `<div class="small muted">${fmt(x.overflowDead)} from infirmary overflow</div>` : ''}</td><td class="num">${fmt(x.severe)}</td><td class="num">${fmt(x.light)}</td><td class="num">${fmt(x.rescued)}</td><td class="num">${fmt(surv(i))}</td></tr>`;
  out.innerHTML = `<div class="tablewrap"><table>
    <tr><th></th><th class="num">Casualties</th><th class="num">Dead</th><th class="num">Severely injured</th><th class="num">Lightly injured</th><th class="num">Saved by Enlistment</th><th class="num">Survivors</th></tr>
    ${(mine === 'att' ? [0, 1] : [1, 0]).map(i => row(esc(names[i]), i ? f.def : f.att, i)).join('')}
  </table></div>
  ${mine === 'att' && f.deadTrade != null ? `<p class="small">${fmt(f.deadTrade, 2)} of theirs die for each of yours.</p>` : ''}
  ${!f.def.dead && lastSim.lost[1] ? '<p class="small muted">Enter the garrison\'s infirmary space to see how many of its troops die.</p>' : ''}`;
  const k = $('#kpi-dead'); if (k) k.textContent = `Dead: ${fmt(f[mine].dead)} yours, ${fmt(f[foe].dead)} theirs`;
  const cal = calibrate(job().calib); const co = $('#calib-out');
  if (co) co.textContent = cal ? `Dead ${cal.deadPct}%, light ${cal.lightPct}%` : '';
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
