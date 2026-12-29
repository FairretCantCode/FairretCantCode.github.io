// Leader skills against Absy's catalog, for every generation, at skill level 5.
import assert from 'node:assert';
import { HERO_DB, HERO_STATS, WIDGETS, describeSkill, parseOpKey } from '../js/heroes-data.js';
import { OPS, LEADER_PRESETS, TYPES } from '../js/db.js';
import { joinerSets } from '../js/solver.js';
import { buildSkills, expectedOps, familyValues, prepareSide, simulate, defense } from '../js/engine.js';

const kit = (hero, lv = [5, 5, 5]) => ({ role: 'rally', leaderPreset: 'none', leaderOps: {}, joiners: [], leaders: { [HERO_DB[hero].cls]: { hero, lv, widget: 0 } } });
const ops = (hero, lv) => Object.fromEntries(Object.entries(expectedOps(buildSkills(kit(hero, lv), HERO_DB))).map(([k, v]) => [k, +v.toFixed(2)]));
const near = (a, b, e = 0.02) => assert.ok(Math.abs(a - b) <= e, `${a} vs ${b}`);

// Expected totals worked out by hand from the catalog: value × share of turns
const WANT = {
  Amadeus: { 101: 25, 102: 45 }, Helga: { 111: 20, 102: 25, 101: 25 }, Jabel: { 111: 20, 102: 50 }, Saul: { 112: 10, 113: 15, 101: 25 },
  Zoe: { 102: 44.52, 211: 25 }, Hilde: { 102: 65, 112: 10, 111: 20 }, Marlin: { 102: 45, 203: 18 },
  Petra: { 211: 43.75, 102: 25, 111: 20 }, Eric: { 202: 20, 111: 20, 113: 25 }, Jaeger: { 102: 19.52, 203: 18, 113: 25 },
  Alcar: { '111@inf': 28, '111@arc': 28, '102@inf': 160, '102@cav': 10, '102@arc': 10, 211: 25 },
  Margot: { 102: 25, 114: 25, '102@cav': 50 }, Rosa: { 102: 20, 201: 20, '102@arc': 30 },
  'Long Fei': { 111: 20, 112: 25, 102: 50 }, Vivian: { 211: 28.75, 102: 40 },
  Thrud: { '111@inf': 15, '111@arc': 15, '102@inf': 15, '102@arc': 15, '102@cav': 20, 102: 12.5, 111: 12.5 },
  Triton: { 112: 25, 103: 30, '113@inf': 20, '113@cav': 30, '113@arc': 30 },
  Sophia: { 111: 20, '102@cav': 100, 102: 37.5 }, Yang: { 102: 48.26, '102@arc': 40 },
  Charles: { 203: 20, 111: 20, 113: 25 }, Ava: { 212: 25, 211: 25, 101: 25 },
  'Wee & Woo': { 102: 15 + 50 / 1.5, 101: 10, '102>inf': 25, '102>arc': 30 },
};
const legendary = Object.keys(HERO_DB).filter(h => HERO_DB[h].rarity === 'legendary');
assert.deepStrictEqual(Object.keys(WANT).sort(), [...legendary].sort(), 'every legendary hero is checked');
for (const [h, want] of Object.entries(WANT)) {
  const got = ops(h);
  assert.deepStrictEqual(Object.keys(got).sort(), Object.keys(want).sort(), h);
  for (const k in want) try { near(got[k], want[k]); } catch (e) { throw new Error(`${h} ${k}: ${e.message}`); }
}

// Data every hero needs, and skills never get weaker with level
for (const h of legendary) {
  assert.ok(HERO_STATS[h] && WIDGETS[h] && TYPES.includes(HERO_DB[h].cls), h);
  for (const sk of HERO_DB[h].skills) {
    for (const [k, v] of sk.ops) assert.ok(OPS[parseOpKey(k).op] && v.length === 5 && v.every((x, i) => !i || x >= v[i - 1]), `${h} ${sk.name}`);
    assert.doesNotMatch(describeSkill(sk, 5, OPS), /undefined|NaN/);
  }
}

// Heroes and widgets rebuild kingshotsim's defensive preset (the +15s are Eric's, Hilde's and Jaeger's widgets)
const d = {};
for (const h of ['Eric', 'Hilde', 'Jaeger']) for (const [k, v] of Object.entries(ops(h))) d[k] = (d[k] || 0) + v;
for (const [k, v] of Object.entries(LEADER_PRESETS.defense.ops)) near(d[k] + ({ 112: 15, 113: 30 }[k] || 0), v, 0.1);

// 20% dodge = 20% less damage, separate from other defensive skills
near(1 / defense(familyValues({ 114: 25 })), 0.8, 1e-9);
near(defense(familyValues({ 114: 25, 111: 20 })), 1.5, 1e-9);

// A skill against one troop type only counts there, and adds to others of its kind
assert.deepStrictEqual(parseOpKey('102@arc'), { op: '102', only: 'arc', vs: undefined });
assert.deepStrictEqual(parseOpKey('102>inf'), { op: '102', only: undefined, vs: 'inf' });
near(familyValues({ 102: 50, '102>inf': 25 }, 'arc', 'inf').DamageUp, 1.75, 1e-9);
near(familyValues({ 102: 50, '102>inf': 25 }, 'arc', 'cav').DamageUp, 1.5, 1e-9);
near(familyValues({ 102: 50, '102>inf': 25 }).DamageUp, 1.5, 1e-9);
{
  const st = { atk: 250, def: 250, let: 250, hp: 250 };
  const side = (o, n) => prepareSide({ role: 'rally', tiers: { inf: 'T10', cav: 'T10', arc: 'T10' }, stats: { inf: st, cav: st, arc: st }, leaderPreset: 'none', leaders: {}, joiners: [], leaderTroops: n, leaderOps: o }, HERO_DB);
  const first = (o, type) => simulate(side(o, { inf: 0, cav: 0, arc: 9000 }), side({}, { inf: 0, cav: 0, arc: 0, [type]: 9000 }), { log: true }).history[0].hits.find(h => h.side === 0).dmg;
  for (const [type, by] of [['inf', 1.25], ['cav', 1], ['arc', 1.3]]) near(first({ '102>inf': 25, '102>arc': 30 }, type) / first({}, type), by, 1e-9);
}
// Timed joiner skills add up across copies, chance skills don't
{
  const joined = (hero, n) => expectedOps(buildSkills({ ...kit('Eric', [0, 0, 0]), joiners: Array(n).fill({ hero, level: 5 }) }, HERO_DB));
  near(joined('Yang', 4)['102'], 100, 1e-9); near(joined('Alcar', 3)['111@inf'], 84, 1e-9);
  near(joined('Marlin', 4)['102'], 20, 1e-9);
  const sets = joinerSets([{ hero: 'Yang', count: 4, level: 5 }, { hero: 'Marlin', count: 4, level: 5 }], HERO_DB).map(s => s.map(x => x.hero).join());
  assert.deepStrictEqual(sets.sort(), ['Yang,Yang,Yang,Marlin', 'Yang,Yang,Yang,Yang']);
}

// Random fights
{
  const st = { atk: 250, def: 250, let: 250, hp: 250 };
  const side = (cls, hero, lv, n) => prepareSide({ role: 'rally', tiers: { inf: 'T10', cav: 'T10', arc: 'T10' }, stats: { inf: st, cav: st, arc: st }, leaderPreset: 'none', leaders: hero ? { [cls]: { hero, lv, widget: 0 } } : {}, joiners: [], leaderTroops: n }, HERO_DB);
  const ALL = { inf: 9000, cav: 9000, arc: 9000 }, always = () => 0, never = () => 0.999;
  const fight = (A, D, rng) => simulate(A, D, { mode: 'mc', rng, log: true }).history;
  const dmg = (round, from) => round.hits.find(h => h.side === 0 && h.from === from)?.dmg;
  const foe = side('inf', '', [], ALL);

  // Alcar's shield: turns 5-6, 10-11, 15-16, for infantry and archers
  const on = fight(side('inf', 'Eric', [0, 0, 0], ALL), side('inf', 'Alcar', [5, 0, 0], ALL), never).map((r, i) => [i + 1, r.hits.find(h => h.side === 0 && h.to === 'inf')?.sm]).filter(([, sm]) => sm && sm < 0.99).map(([i]) => i);
  assert.deepStrictEqual(on.slice(0, 4), [5, 6, 10, 11]);

  // Petra: each hit marks the squad it lands on, for itself and the hits after it
  const evil = fight(side('cav', 'Petra', [5, 0, 0], { inf: 9000, cav: 0, arc: 9000 }), side('inf', '', [], { inf: 27000, cav: 0, arc: 0 }), always)[0];
  const calm = fight(side('cav', 'Petra', [5, 0, 0], { inf: 9000, cav: 0, arc: 9000 }), side('inf', '', [], { inf: 27000, cav: 0, arc: 0 }), never)[0];
  near(dmg(evil, 'inf') / dmg(calm, 'inf'), 1.5, 1e-9);
  near(dmg(evil, 'arc') / dmg(calm, 'arc'), 2 * 2, 1e-9);                     // two marks, and archers hit twice

  // Margot: +200% multiplies with her +25%, for cavalry only, and dodged hits do nothing
  const cav = { inf: 0, cav: 9000, arc: 0 }, inf = { inf: 9000, cav: 0, arc: 0 };
  const m = (lv, n, rng) => dmg(fight(side('cav', 'Margot', lv, n), side('inf', '', [], inf), rng)[0], n.cav ? 'cav' : 'inf');
  near(m([5, 0, 5], cav, always) / m([5, 0, 5], cav, never), 3, 1e-9);
  near(m([5, 0, 5], inf, always) / m([5, 0, 5], inf, never), 1, 1e-9);
  const dodged = fight(side('inf', '', [], inf), side('cav', 'Margot', [0, 5, 0], inf), (n => () => (n++ < 1 ? 0 : 0.999))(0));
  assert.strictEqual(dmg(dodged[0], 'inf'), undefined); assert.ok(dmg(dodged[1], 'inf') > 0);
}
console.log('skills ok');
