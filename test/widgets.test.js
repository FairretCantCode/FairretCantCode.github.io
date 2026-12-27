import assert from 'node:assert';
import { HERO_DB, HERO_STATS, WIDGETS, MAX_WIDGET, widgetPct, widgetStats } from '../js/heroes-data.js';
import { LEADER_PRESETS, OPS } from '../js/db.js';
import { buildSkills, expectedOps, effectiveStats, perTroopStats } from '../js/engine.js';
import { boosts, activeWidgets } from '../js/pets.js';
import { prepareChain } from '../js/chain.js';
import { migrateSide, gearDefault, widgetSelect, widgetLine, widgetTable } from '../js/ui-troops.js';

const st = v => ({ atk: v, let: v, def: v, hp: v });
const L = (hero, widget) => ({ hero, lv: [0, 0, 0], ...(widget == null ? {} : { widget }) });
const side = (leaders, extra = {}) => ({
  tiers: { inf: 'T10', cav: 'T10', arc: 'T10' }, stats: { inf: st(250), cav: st(250), arc: st(250) },
  leaderPreset: 'none', leaderOps: {}, leaders, joiners: [], leaderTroops: { inf: 1, cav: 1, arc: 1 }, ...extra,
});
const ops = s => expectedOps(buildSkills(s, HERO_DB));
const STAT = { 101: 'let', 102: 'atk', 112: 'def', 113: 'hp' };
const own = s => Object.fromEntries(Object.entries(boosts(s).own).filter(([, v]) => v));

// Every legendary hero has exactly one widget, with a known op and role
const legendary = Object.keys(HERO_DB).filter(h => HERO_DB[h].rarity === 'legendary').sort();
assert.deepStrictEqual(Object.keys(WIDGETS).sort(), legendary);
assert.ok(Object.values(WIDGETS).every(w => ['rally', 'garrison'].includes(w.role) && OPS[w.ops[0][0]]));

// Levels: unlocked at 2, better at every even level, 10 is the maximum
assert.deepStrictEqual(Array.from({ length: 13 }, (_, l) => widgetPct(l)), [0, 0, 5, 5, 7.5, 7.5, 10, 10, 12.5, 12.5, 15, 15, 15]);
assert.strictEqual(MAX_WIDGET, 10);

// Role gating in both directions, for every hero and level. No role = never on.
for (const h of legendary) for (let lvl = 0; lvl <= 10; lvl++) {
  const w = WIDGETS[h], t = HERO_DB[h].cls;
  const right = widgetPct(lvl) ? { [STAT[w.ops[0][0]]]: widgetPct(lvl) } : {};
  for (const role of ['rally', 'garrison', undefined]) {
    const s = side({ [t]: L(h, lvl) }, { role, statMode: 'build' });
    assert.deepStrictEqual(own(s), role === w.role ? right : {}, `${h} ${lvl} ${role}`);
    assert.deepStrictEqual(ops(s), {}, 'widgets raise stats, they are not a separate skill effect');
  }
}

// Any skill can have a role, joiner skills too
const H = { ...HERO_DB, Custom: { cls: 'inf', rarity: 'epic', skills: [{ name: 'x', role: 'garrison', chance: null, q: 'ok', ops: [['101', [1, 2, 3, 4, 5]]] }] } };
const joined = role => expectedOps(buildSkills(side({}, { role, joiners: [{ hero: 'Custom', level: 5 }] }), H));
assert.deepStrictEqual(joined('garrison'), { 101: 5 }); assert.deepStrictEqual(joined('rally'), {}); assert.deepStrictEqual(joined(undefined), {});

// Presets, epics and joiners never add a widget skill
for (const role of ['rally', 'garrison']) for (const p of ['offense', 'defense']) {
  const s = side({ inf: L('Amadeus', 10), cav: L('Jabel', 10), arc: L('Saul', 10) }, { role, leaderPreset: p });
  assert.deepStrictEqual(ops(s), Object.fromEntries(Object.entries(LEADER_PRESETS[p].ops)));
  assert.deepStrictEqual(own({ ...s, statMode: 'build' }), {});
}
assert.deepStrictEqual(ops(side({ cav: L('Gordon', 10) }, { role: 'rally' })), {});
const j = w => ops(side({}, { role: 'garrison', joiners: [{ hero: 'Jabel', level: 5, widget: w }] }));
assert.deepStrictEqual(j(10), j(0));
assert.deepStrictEqual(own(side({}, { role: 'garrison', statMode: 'build', joiners: [{ hero: 'Jabel', level: 5, widget: 10 }] })), {});
// The kingshotsim presets only add up with the widgets' +15 on these op codes
const full = (names, role) => {
  const s = side(Object.fromEntries(['inf', 'cav', 'arc'].map((t, i) => [t, { hero: names[i], lv: [5, 5, 5], widget: 10 }])), { role, statMode: 'build' });
  return op => ops(s)[op] + (own(s)[STAT[op]] || 0);
};
const offense = full(['Amadeus', 'Petra', 'Marlin'], 'rally'), defense = full(['Eric', 'Hilde', 'Jaeger'], 'garrison');
for (const op of [101, 102]) assert.strictEqual(offense(op), LEADER_PRESETS.offense.ops[op], `offense ${op}`);
for (const op of [112, 113]) assert.strictEqual(defense(op), LEADER_PRESETS.defense.ops[op], `defense ${op}`);

// Stat part: the level drives it in build mode only, level 0 adds nothing, typed numbers win
const eff = (w, extra = {}) => effectiveStats(side({ inf: L('Amadeus', w) }, { role: 'rally', statMode: 'build', ...extra })).inf;
assert.strictEqual(eff(0).let, 250); assert.strictEqual(eff(0).hp, 250);
assert.strictEqual(eff(4).let, 275); assert.strictEqual(eff(10).let, 312.5);
assert.strictEqual(eff(null).let, 312.5);                                     // level never set: old behaviour
assert.strictEqual(eff(4, { heroOver: { Amadeus: { exclLet: 33, exclHp: 0 } } }).let, 283);
assert.strictEqual(eff(4, { heroOver: { Amadeus: { exclLet: 33, exclHp: 0 } } }).hp, 250);
assert.strictEqual(eff(10, { statMode: 'report' }).let, 250);                 // already in the report
assert.strictEqual(eff(0, { leaderPreset: 'offense' }).let, 312.5);           // presets are full kits
assert.deepStrictEqual(widgetStats('Amadeus', 10), HERO_STATS.Amadeus.excl);
assert.strictEqual(gearDefault(side({ inf: L('Amadeus', 4) }), 'inf', 'Amadeus').let, 25);

// Report totals already include the widget skill, unless the user says theirs don't
const inReport = extra => own(side({ inf: L('Amadeus', 10) }, { role: 'rally', ...extra }));
assert.deepStrictEqual(inReport({ statMode: 'report' }), {});
assert.deepStrictEqual(inReport({ statMode: 'report', widgetNotInReport: true }), { atk: 15 });
assert.deepStrictEqual(inReport({ statMode: 'build' }), { atk: 15 });
assert.ok(!('widgetInReport' in migrateSide(side({}, { widgetInReport: false }), 'rally')), 'the old choice is dropped');

// Migration: widget 0, roles set, and old account-only numbers kept as visible overrides
{
  const old = side({ inf: L('Amadeus'), cav: L('Gordon') }, { statMode: 'build', tiers: { inf: 'T10.3', cav: 'T10', arc: 'T9' }, leaderTiers: { inf: 'T10.5' }, joiners: [{ troops: {}, tiers: { arc: 'T10.1' } }] });
  const before = effectiveStats(old);
  const m = migrateSide(structuredClone(old), 'rally');
  assert.deepStrictEqual(effectiveStats(m), before);
  assert.strictEqual(m.role, 'rally'); assert.strictEqual(m.leaders.inf.widget, 0); assert.strictEqual(m.leaders.arc.widget, 0);
  assert.deepStrictEqual(m.heroOver, { Amadeus: { exclLet: 62.5, exclHp: 62.5 } });
  assert.deepStrictEqual([m.tiers.inf, m.leaderTiers.inf, m.joiners[0].tiers.arc], ['T10-TG3', 'T10-TG5', 'T10-TG1']);
  assert.deepStrictEqual(migrateSide(structuredClone(m), 'rally'), m);        // running it twice changes nothing
  assert.deepStrictEqual(migrateSide(side({ inf: L('Amadeus') }), 'rally').heroOver, {});
  // a chain wave keeps its role, so its widget still counts
  const wave = { name: 'w', side: JSON.parse(JSON.stringify({ ...m, leaders: { inf: L('Amadeus', 6) } })), troops: { inf: 10, cav: 0, arc: 0 } };
  assert.strictEqual(prepareChain({ defender: side({}), heroes: HERO_DB, waves: [wave] }).W[0].A.pt.inf.att, perTroopStats({ ...wave.side, role: 'rally' }).inf.att);
  assert.deepStrictEqual(own({ ...wave.side, role: 'rally' }), { atk: 10 });
}

// UI
assert.ok(/<option value="10"/.test(widgetSelect('attacker', 'inf', side({ inf: L('Amadeus', 7) }), HERO_DB.Amadeus)));
assert.ok(!/<select/.test(widgetSelect('attacker', 'cav', side({ cav: L('Gordon', 7) }), HERO_DB.Gordon)));
assert.ok(/inactive here/.test(widgetLine('cav', side({ cav: L('Jabel', 10) }, { role: 'rally' }), HERO_DB.Jabel)));
assert.ok(/\+15% Lethality/.test(widgetLine('cav', side({ cav: L('Jabel', 10) }, { role: 'garrison' }), HERO_DB.Jabel)));
assert.ok(/Divine Strength/.test(widgetTable()));
console.log('ok: widgets (levels, roles, presets, build vs report, migration)');

// ---- the note appears only when an active widget skill meets report totals ----
{
  const { widgetReportToggle } = await import('../js/ui-troops.js');
  const mk = (over = {}, hero = 'Amadeus', widget = 4) => ({
    role: 'rally', statMode: 'report', leaderPreset: 'none',
    leaders: { inf: { hero, widget }, cav: { hero: '', widget: 0 }, arc: { hero: '', widget: 0 } }, ...over,
  });
  const active = (...a) => activeWidgets(mk(...a)).length;
  assert.deepStrictEqual([active(), active({}, 'Amadeus', 1), active({ role: 'garrison' }), active({ role: 'garrison' }, 'Eric'), active({ leaderPreset: 'offense' })], [1, 0, 0, 1, 0]);
  assert.match(widgetReportToggle('rally.mine', mk()), /already include widget skills/);
  assert.match(widgetReportToggle('rally.mine', mk({ widgetNotInReport: true })), /warnbox.*added on top/s);
  for (const none of [mk({ statMode: 'build' }), mk({ role: 'garrison' })]) assert.strictEqual(widgetReportToggle('rally.mine', none), '');
}
console.log('ok: widget note for report totals');
