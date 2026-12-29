// Player stats tab: what raising a player's stats would do, and their stats without buffs or widgets.
// The same fight as on the Simulate tab is the benchmark, before and after.
import { TYPES, TYPE_NAMES, STAT_KEYS, STAT_NAMES } from '../db.js';
import { perTroopStats } from '../engine.js';
import { PETS } from '../pets.js';
import { fightSide, reportFrom } from '../roles.js';
import { DEFAULT_SEED } from '../solver.js';
import { widgetSelect } from '../ui-troops.js';
import { JOB } from '../job.js';
import { hasReport, OWN_PETS, reportBoosts, baseStats, widgetFlat, hasPlus, plusFor, withPlus } from '../player-stats.js';
import { TARGETS, MAX_POINTS, GOAL, battle, addPoints, statImpact } from '../stat-impact.js';
import { minimumStats, MAX_TOTAL } from '../min-stats.js';
import { state, save, job, heroes, simOpts, sideAt, sideKey, listSides, roleOfKey, sideLabel } from '../state.js';
import { $, fmt, pct, esc, tname, numIn, opts, help, section, registerActions, keepFocus } from './dom.js';
import { warnBox } from './side.js';
import { view } from './view.js';

const RUNS = 200;
const targetName = t => (t === 'all' ? 'All troops' : tname(t));
const step = () => { const n = +job().statStep; return n > 0 ? n : 10; };
// Win chance to aim for, as a fraction
const goalChance = () => { const n = +job().statGoal; return n > 0 ? Math.min(n, 100) / 100 : GOAL; };
const statHead = STAT_KEYS.map(k => `<th class="num">${STAT_NAMES[k]} %</th>`).join('');

// The player on this tab, and who they fight. Falls back to my own side if a rally was removed.
const playerKey = () => sideKey(JOB, job().statSide) || `${JOB}.mine`;
function opponentKey(key) {
  if (key !== `${JOB}.mine`) return `${JOB}.mine`;
  return JOB === 'rally' ? 'rally.enemy' : sideKey(JOB, state.garrison.simThreat) || 'garrison.threats.0.side';
}
const player = key => fightSide(sideAt(key), roleOfKey(key));

export function renderStats() {
  const el = $('#tab-stats'), key = playerKey(), s = player(key), H = heroes();
  const R = `${key}.reportBuffs`;
  const garrisonPicker = JOB === 'garrison' && key === 'garrison.mine' && state.garrison.threats.length > 1
    ? `<label>Fights against <select data-bind="garrison.simThreat" data-rerender-sim>${opts(state.garrison.threats.map(t => [t.id, t.name || 'Unnamed rally']), state.garrison.simThreat)}</select></label>` : '';
  const cells = fn => STAT_KEYS.map(k => `<td class="num">${fn(k)}</td>`).join('');
  const out = name => cells(k => `<span data-ps="${name}.${k}"></span>`);
  const boxes = (path, label) => cells(k => numIn(`${R}.${path}.${k}`, `placeholder="0" aria-label="${label} ${STAT_NAMES[k]} %"`));
  el.innerHTML = `<div>
    ${section('Raise stats', `<div class="tablewrap"><table class="fixed stats">
        <tr><th class="w-type">Type</th>${statHead}</tr>
        ${TARGETS.map(t => `<tr><td>${targetName(t)}</td>${cells(k => `${numIn(`${key}.statPlus.${t}.${k}`, `placeholder="+0" aria-label="Add to ${t === 'all' ? 'all troops' : TYPE_NAMES[t]} ${STAT_NAMES[k]} %"`)}${t === 'all' ? '' : `<span class="alt" data-ps="after.${t}.${k}"></span>`}`)}</tr>`).join('')}
      </table></div>`, {
    info: help('raising stats', 'Type the points to add, the way the game shows them: 20 turns 500% into 520%. A minus sign lowers a stat. All troops adds to all three types, on top of their own. Your saved setup doesn\'t change.\n\nThe numbers underneath are base stats, without buffs or widgets. Buffs in the report multiply the added points too, as they would in the game.'),
    tools: `<label>Player <select data-bind="${JOB}.statSide" data-rerender-sim>${opts(listSides().map(x => [x.sideId, x.label]), listSides().find(x => x.key === key).sideId)}</select></label>
      ${garrisonPicker}
      <button data-act="clearplus">Clear</button>`,
  })}

    ${section('Effect on the battle', '<div data-ps="result"></div>', {
    info: help('the effect on the battle', `The same fight as on the Simulate tab, before and after, averaged over ${RUNS} random fights. Both use the same rolls, so the difference comes from the stats.\n\nBattle score is your troops left % minus the enemy's troops left %. 100 is a win without losses, and −100 is a loss that cost the enemy nothing. It shows progress even while the win chance stays at 0% or 100%.`),
  })}

    ${section('Fewest points to win', '<div data-ps="minimum"></div>', {
    info: help('the fewest points to win', `Finds the smallest total increase that reaches the target ${s.role === 'rally' ? 'win' : 'hold'} chance, split across the stats any way that helps. One point is +1% in one stat of one troop type, so +10 for all troops counts as 30.\n\nPoints you've already added under Raise stats are kept, and the result comes on top of them.\n\nMany splits are nearly as good, so treat it as a close estimate: the real minimum can be a few percent lower. The answer is also checked on 500 other random fights.\n\nEvery point counts the same, whatever it costs in the game.`),
    tools: `<label>Target ${s.role === 'rally' ? 'win' : 'hold'} chance % ${numIn(`${JOB}.statGoal`, 'placeholder="50"')}</label>
      <button data-act="findmin">Find the minimum</button>`,
  })}

    ${section('What helps most', '<div data-ps="impact"></div>', {
    info: help('what helps most', 'Each number is how much the battle score changes if you raise only that stat. Click one to add those points above, and the table updates from there.\n\nIt depends on this fight: another enemy, troop mix or set of leaders can change the order. It also changes as you add points, because each extra point in the same stat is worth a little less.\n\nThe best single stat is marked. All troops isn\'t compared with the others, because it adds the points to three types at once.\n\nIt compares equal points, not what they cost to get in the game.'),
    tools: `<label>Points to try ${numIn(`${JOB}.statStep`, 'placeholder="10"')}</label>`,
  })}

    ${section('Base stats', `<div class="tablewrap"><table class="fixed stats">
        <tr><th class="w-type">Type</th>${statHead}</tr>
        ${TYPES.map(t => `<tr><td>${tname(t)}</td>${cells(k => `<b class="calc" data-ps="base.${t}.${k}"></b><span class="alt" data-ps="shown.${t}.${k}"></span>`)}</tr>`).join('')}
      </table></div>
      <div data-ps="basenote"></div>`, {
    info: help('base stats', `The player's stats without buffs or widgets. ${hasReport(s) ? 'The report\'s own number is under each one.' : 'These are Account only bonuses plus hero stats and gear, so there are no buffs to remove.'}\n\nResearch, governor gear, charms, hero stars and gear, and pet levels are still included.\n\nBuffs multiply, so they're divided back out: base = (1 + report) × (1 + enemy debuffs) ÷ (1 + buffs) − 1.`),
    tools: `<label class="chk"><input type="checkbox" data-bind="${R}.keepWidgetStats" ${s.reportBuffs?.keepWidgetStats ? 'checked' : ''}> Keep widget Lethality and Health</label>`,
  })}

    ${section('Widgets', `${s.leaderPreset === 'none' ? `<div class="tablewrap"><table class="fixed fit">
        <tr><th class="w-type">Type</th><th>Leader</th><th class="w-qty">Widget</th><th class="num">Lethality %</th><th class="num">Health %</th></tr>
        ${TYPES.map(t => `<tr><td>${tname(t)}</td><td>${esc(s.leaders[t].hero) || '<span class="muted">none</span>'}</td><td>${widgetSelect(key, t, s, H[s.leaders[t].hero])}</td>${['let', 'hp'].map(k => `<td class="num" data-ps="flat.${t}.${k}"></td>`).join('')}</tr>`).join('')}
      </table></div>` : warnBox('This setup uses a leader preset, so its widget levels aren\'t known and widgets can\'t be taken out. Choose the heroes one by one in the setup to remove them.')}`, {
    info: help('widgets', 'A widget does two things. Its skill boosts every troop type, but only in the right kind of battle. It also gives Lethality and Health to its hero\'s own troop type. Both are removed.\n\nThe Lethality and Health below level 10 are estimates, because only level 10 is published. Changing a level here changes it in the setup too.'),
  })}

    ${hasReport(s) ? section('Buffs in the report', `<div class="tablewrap"><table class="fixed">
        <tr><th class="w-boost"></th>${statHead}</tr>
        <tr><td>Widget skill</td>${out('widget')}</tr>
        <tr data-ps="territoryrow"><td><label class="chk"><input type="checkbox" data-bind="${R}.territory" ${s.reportBuffs?.territory ? 'checked' : ''}> Alliance territory</label></td>${out('territory')}</tr>
        <tr><td>Pet skill level</td>${cells(k => { const id = OWN_PETS[k], p = PETS[id]; return `<select data-bind="${R}.pets.${id}" data-num aria-label="${p.name} skill level" title="${p.name}">${opts([[0, 'Off'], ...p.values.map((v, i) => [i + 1, `${i + 1} (+${v}%)`])], +s.reportBuffs?.pets?.[id] || 0)}</select>`; })}</tr>
        <tr><td>Other buffs</td>${boxes('buffs', 'Other buffs in the report:')}</tr>
        <tr class="total"><td>Total buffs</td>${out('own')}</tr>
        <tr><td>Enemy debuffs</td>${boxes('debuffs', 'Enemy debuffs in the report:')}</tr>
      </table></div>`, {
    info: help('buffs in the report', 'Set what was active in the battle the report is from. Anything left out stays in the base stats.\n\nOther buffs: gem buffs and minister appointments. Pet skills: Giant Rhino, Regal White Lion, Alpha Black Panther and Ironclad War Elephant. Enemy debuffs: what the other side took off this player, for example with Moose, Grizzly Bear or Ironclad War Bear.\n\nThis only describes the report. It doesn\'t add buffs to a fight.'),
    tools: `<label>Report is from <select data-bind="${R}.from">${opts([['rally', 'Leading a rally'], ['garrison', 'Defending'], ['solo', 'Solo march or beast']], reportFrom(s))}</select></label>`,
  }) : ''}

  </div>`;
  refreshStats(true);
}

let timer = null;
// Everything that's worked out. The boxes aren't redrawn, so typing isn't interrupted.
export function refreshStats(now = false) {
  const el = $('#tab-stats'), key = playerKey(), s = player(key);
  const set = (name, text) => { const c = $(`[data-ps="${name}"]`, el); if (c) c.textContent = text; };
  const b = reportBoosts(s), flat = widgetFlat(s), base = baseStats(s), plus = s.statPlus;
  for (const name of ['widget', 'territory', 'own']) for (const k of STAT_KEYS) set(`${name}.${k}`, b[name][k] || name === 'own' ? `${fmt(b[name][k], 1)}%` : '');
  const row = $('[data-ps="territoryrow"]', el);
  if (row) row.hidden = reportFrom(s) !== 'garrison';
  for (const t of TYPES) {
    for (const k of ['let', 'hp']) set(`flat.${t}.${k}`, flat[t][k] ? fmt(flat[t][k], 1) : '');
    for (const k of STAT_KEYS) {
      const add = plusFor(plus, t, k);
      set(`base.${t}.${k}`, fmt(base[t][k], 1));
      set(`shown.${t}.${k}`, hasReport(s) ? `report ${fmt(+s.stats[t][k] || 0, 1)}` : '');
      set(`after.${t}.${k}`, add ? `${fmt(base[t][k], 1)} → ${fmt(base[t][k] + add, 1)}` : fmt(base[t][k], 1));
    }
  }
  $('[data-ps="basenote"]', el).innerHTML = TYPES.some(t => STAT_KEYS.some(k => base[t][k] < 0))
    ? warnBox('Some base stats are below 0, so more is being removed than the report contains. Check the widget levels and buffs.') : '';
  clearTimeout(timer);
  if (now) renderBenchmark(); else timer = setTimeout(() => { if (view.tab === 'stats') renderBenchmark(); }, 250);
}

function renderBenchmark() {
  const key = playerKey(), foeKey = opponentKey(key);
  const s = player(key), foe = player(foeKey), changed = hasPlus(s.statPlus), next = withPlus(s);
  const names = `<b>${esc(sideLabel(key))}</b> against <b>${esc(sideLabel(foeKey))}</b>`;
  const fight = battle(s, foe, heroes(), { ...simOpts(), runs: RUNS, seed: DEFAULT_SEED });
  const before = fight?.(null), after = before && changed ? fight(s.statPlus) : null;
  const tone = d => (Math.abs(d) < 1e-9 ? '' : d > 0 ? 'ok' : 'bad');
  const signed = (d, text) => `<span class="badge ${tone(d)}">${d > 0 ? '+' : d < 0 ? '−' : ''}${text(Math.abs(d))}</span>`;
  // up: is a higher number better for this player?
  const line = (label, get, show, up = 1, diff = show) => {
    const a = get(before), z = after && get(after), d = after ? z - a : 0;
    const text = after ? `${d > 0 ? '+' : d < 0 ? '−' : ''}${diff(Math.abs(d))}` : '';
    return `<tr><td>${label}</td><td class="num">${show(a)}</td><td class="num">${after ? `<b>${show(z)}</b>` : ''}</td><td class="num"><span class="badge ${tone(d * up)}">${text}</span></td></tr>`;
  };
  const pt = perTroopStats(s), pt2 = perTroopStats(next);
  const per = (t, k) => `<td class="num">${fmt(pt[t][k], 1)}${changed ? ` → <b>${fmt(pt2[t][k], 1)}</b>` : ''}</td><td class="num">${changed ? signed(pt2[t][k] / pt[t][k] - 1, v => pct(v, 1)) : ''}</td>`;
  $('[data-ps="result"]', $('#tab-stats')).innerHTML = `<p>${names}</p>
    ${before ? `<div class="tablewrap"><table class="fixed fit">
      <tr><th></th><th class="num">Now</th><th class="num">After</th><th class="num">Change</th></tr>
      ${line(s.role === 'rally' ? 'Win chance' : 'Hold chance', x => x.chance, v => pct(v, 1), 1, v => `${fmt(v * 100, 1)} pts`)}
      ${line('Battle score', x => x.score, v => `${v < 0 ? '−' : ''}${fmt(Math.abs(v), 1)}`, 1, v => fmt(v, 1))}
      ${line('Own troops left', x => x.ownLeft, v => fmt(v))}
      ${line('Own casualties', x => x.ownLost, v => fmt(v), -1)}
      ${line('Enemy casualties', x => x.foeLost, v => fmt(v))}
    </table></div>` : '<p class="empty">Add troops to both sides to see the fight.</p>'}
    <div class="tablewrap"><table class="fixed">
      <tr><th class="w-type">Per troop</th><th class="num">Attack</th><th class="num w-lost"></th><th class="num">Defense</th><th class="num w-lost"></th></tr>
      ${TYPES.map(t => `<tr><td>${tname(t)}</td>${per(t, 'att')}${per(t, 'def')}</tr>`).join('')}
    </table></div>
    ${changed ? '' : '<p class="muted">Add points under Raise stats to compare.</p>'}`;
  stopMinimum();
  $('[data-ps="minimum"]', $('#tab-stats')).innerHTML = `<p class="${fight ? 'muted' : 'empty'}">${!fight ? 'Add troops to both sides first.' : (after || before).chance >= goalChance() ? `Already at ${pct((after || before).chance, 1)}, so no more points are needed.` : 'Press Find the minimum. It takes up to about 30 seconds.'}</p>`;
  renderImpact(fight, s);
}

// Each stat raised on its own, from the points already added. That's hundreds of fights, so it works
// in short turns and fills in the table as it goes. A newer call stops the older one.
let impactRun = 0;
function renderImpact(fight, s) {
  const id = ++impactRun, el = $('[data-ps="impact"]', $('#tab-stats'));
  if (!fight) { el.innerHTML = '<p class="empty">Add troops to both sides first.</p>'; return; }
  const n = step(), chance = s.role === 'rally' ? 'win chance' : 'hold chance', target = goalChance(), goal = pct(target, 0);
  const signed = g => `${Math.abs(g) < 0.05 ? '' : g > 0 ? '+' : '−'}${fmt(Math.abs(g), 1)}`;
  const name = (t, k) => `${t === 'all' ? 'all troops' : TYPE_NAMES[t]} ${STAT_NAMES[k]}`;
  el.innerHTML = `<p data-ps="best"></p>
    <div class="tablewrap"><table class="fixed stats">
      <tr><th class="w-type">+${fmt(n)} to</th>${STAT_KEYS.map(k => `<th class="num">${STAT_NAMES[k]}</th>`).join('')}</tr>
      ${TARGETS.map(t => `<tr><td>${targetName(t)}</td>${STAT_KEYS.map(k => `<td class="num"><button class="gain" data-act="addplus" data-i="${t}" data-k="${k}">…</button><span class="alt" data-ps="towin.${t}.${k}"></span></td>`).join('')}</tr>`).join('')}
    </table></div>`;
  const text = (sel, v) => { const c = $(sel, el); if (c.textContent !== v) c.textContent = v; };
  const show = ({ now, cells, best }, done) => {
    const losing = now.chance < target, ready = cells.arc.hp;
    for (const t of TARGETS) for (const k of STAT_KEYS) {
      const c = cells[t][k], b = $(`button[data-i="${t}"][data-k="${k}"]`, el);
      if (!c) continue;
      text(`button[data-i="${t}"][data-k="${k}"]`, signed(c.gain));
      b.classList.toggle('best', best?.target === t && best.stat === k);
      b.setAttribute('aria-label', `Add ${n} to ${name(t, k)}: battle score ${signed(c.gain)}`);
      text(`[data-ps="towin.${t}.${k}"]`, !losing ? '' : c.toWin === undefined ? '…' : c.toWin == null ? `over +${fmt(MAX_POINTS)}` : `${goal} at +${c.toWin}`);
    }
    text('[data-ps="best"]', !ready ? 'Working it out…'
      : `${best ? `Best next +${fmt(n)}: ${name(best.target, best.stat)}, battle score ${signed(cells[best.target][best.stat].gain)}.` : done || !losing ? `+${fmt(n)} in one stat changes almost nothing here.` : ''}${losing ? ` Under each number is about how many points that stat alone needs for a ${goal} ${chance}.` : ''}`);
  };
  const work = statImpact(fight, s.statPlus, n, target);
  (function turn() {
    if (id !== impactRun || view.tab !== 'stats') return;
    if (minimum) { setTimeout(turn, 200); return; } // that search goes first
    const end = performance.now() + 30;
    let r;
    do r = work.next(); while (!r.done && performance.now() < end);
    if (r.value) show(r.value, r.done);
    if (!r.done) setTimeout(turn);
  })();
}

// The search for the fewest points, while it runs, and what it found: { plus }
let minimum = null, found = null;
function stopMinimum() { minimum = null; found = null; }
function findMinimum() {
  const key = playerKey(), s = player(key), foe = player(opponentKey(key)), goal = goalChance();
  const el = $('[data-ps="minimum"]', $('#tab-stats')), word = s.role === 'rally' ? 'win' : 'hold';
  const fight = battle(s, foe, heroes(), { ...simOpts(), runs: 100, seed: DEFAULT_SEED });
  if (!fight) return;
  // The answer has to win with other rolls, and in the fight shown above, so adding it never falls short
  const other = battle(s, foe, heroes(), { ...simOpts(), runs: 500, seed: DEFAULT_SEED + 1 });
  const above = battle(s, foe, heroes(), { ...simOpts(), runs: RUNS, seed: DEFAULT_SEED });
  const check = plus => ({ chance: Math.min(above(plus).chance, other(plus).chance) });
  const work = minimumStats(fight, check, s.statPlus, goal);
  found = null; minimum = work;
  let shown = '';
  (function turn() {
    if (minimum !== work) return;
    if (view.tab !== 'stats') { stopMinimum(); return; }
    const end = performance.now() + 30;
    let r;
    do r = work.next(); while (!r.done && performance.now() < end);
    if (!r.done) {
      const text = r.value.total == null ? 'Searching…' : `Searching… +${fmt(r.value.total)} points or fewer so far.`;
      if (text !== shown) { shown = text; el.innerHTML = `<p>${text}</p>`; }
      setTimeout(turn);
      return;
    }
    minimum = null; found = r.value;
    if (!found) el.innerHTML = `<p>Not even +${fmt(MAX_TOTAL)} points reach a ${pct(goal, 0)} ${word} chance. Try more troops or other heroes.</p>`;
    else if (!found.total) el.innerHTML = `<p>Already at ${pct(found.chance, 1)}, so no more points are needed.</p>`;
    else {
      const points = Object.fromEntries(found.split.map(x => [x.type + x.stat, x.points]));
      el.innerHTML = `<p><b>+${fmt(found.total)} points</b> in total, for a ${pct(found.chance, 1)} ${word} chance.</p>
        <div class="tablewrap"><table class="fixed stats">
          <tr><th class="w-type">Add</th>${STAT_KEYS.map(k => `<th class="num">${STAT_NAMES[k]}</th>`).join('')}</tr>
          ${TYPES.map(t => `<tr><td>${tname(t)}</td>${STAT_KEYS.map(k => `<td class="num">${points[t + k] ? `<b>+${fmt(points[t + k])}</b>` : ''}</td>`).join('')}</tr>`).join('')}
        </table></div>
        <p><button data-act="usemin">Add these points</button></p>`;
    }
  })();
}

registerActions({
  findmin: findMinimum,
  usemin: () => {
    if (!found) return;
    sideAt(playerKey()).statPlus = found.plus;
    save(); renderStats();
  },
  addplus: ({ i, k }) => {
    const s = sideAt(playerKey());
    s.statPlus = addPoints(s.statPlus, i, k, step());
    save(); keepFocus(renderStats);
  },
  clearplus: () => { delete sideAt(playerKey()).statPlus; save(); renderStats(); },
});
