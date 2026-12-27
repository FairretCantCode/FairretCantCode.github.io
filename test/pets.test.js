// Pets, buffs, debuffs, territory and widgets, checked against the worked examples in the community
// guide "How Much Power Do You Really Have?".
import assert from 'node:assert';
import { HERO_DB } from '../js/heroes-data.js';
import { boosted, perTroopStats, effectiveStats, marchTroops, prepareSide, simulate } from '../js/engine.js';
import { PETS, MAX_PET_GEN, petValue, boosts, capacityOf, hasPetsOrBuffs } from '../js/pets.js';
import { armyLimits } from '../js/army.js';
import { newSide, normalizeJob, defaultJob } from '../js/migrate.js';
import { copyAccount } from '../js/roles.js';

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const side = (extra = {}, pct = [500, 500, 500, 500], role = 'rally') => ({ ...newSide('x', { inf: 50000, cav: 20000, arc: 30000 }, pct, role), ...extra });
const att = s => perTroopStats(s).inf.att, def = s => perTroopStats(s).inf.def;

// Guide examples: A, B and the three battle reports in C
near(boosted(525.9, 10), 588.49);
near(boosted(806.9, 30), 1078.97);
near(boosted(770.4, 25), 988);
near((boosted(612.9, 25) - 3) / 1.03, 765.17, 1e-4);
// Zoe's level 4 widget and territory add up first: 506.6 × 1.175 + 17.5
{
  const s = side({ territory: true, statMode: 'build', leaders: { inf: { hero: 'Zoe', lv: [5, 5, 5], widget: 4 } }, heroOver: { Zoe: { exp: 0, exclLet: 0, exclHp: 257 } } }, [506.6, 0, 525.9, 215.7], 'garrison');
  near(effectiveStats(s).inf.hp, 472.7);                       // section A
  assert.deepStrictEqual([boosts(s).own.atk, boosts(s).own.def], [17.5, 10]);
  near(att(s) / att(side({}, [0, 0, 0, 0], 'garrison')), 1 + 612.755 / 100);
}

// Each stat pet does what its boost says. A debuff works on the enemy's stat, so for damage it's
// the same as dividing that stat by (1 + y).
const base = side();
for (const [id, p] of Object.entries(PETS)) {
  assert.strictEqual(petValue(side({ pets: { [id]: 99 } }), id), p.values.at(-1));
  assert.ok(p.values.every((v, i) => !i || v > p.values[i - 1]) && p.gen <= MAX_PET_GEN);
  const s = side({ pets: { [id]: 3 } }), f = p.stat ? 1 + p.values[2] / 100 : 1;
  const hitsAttack = p.kind === 'own' ? ['atk', 'let'].includes(p.stat) : ['def', 'hp'].includes(p.stat);
  near(att(s) / att(base), hitsAttack ? f : 1);
  near(def(s) / def(base), hitsAttack || !p.stat ? 1 : f);
  assert.strictEqual(hasPetsOrBuffs(s), !!p.stat);
}
// Boosts to one stat add together. Different stats multiply.
near(att(side({ pets: { rhino: 10 }, buffs: { atk: 20 } })) / att(base), 1.3);
near(att(side({ pets: { rhino: 10, panther: 10 } })) / att(base), 1.21);
near(att(side({ pets: { warBear: 10 }, debuffs: { def: 5 } })) / att(base), 1.15);
// A widget multiplies with a joiner's skill instead of adding to it
{
  const s = side({ statMode: 'build', leaders: { inf: { hero: 'Amadeus', lv: [0, 0, 0], widget: 10 } }, heroOver: { Amadeus: { exp: 0, exclLet: 0, exclHp: 0 } }, joiners: [{ hero: 'Amane', level: 5, troops: {} }] });
  const P = prepareSide(s, HERO_DB);
  near(P.pt.inf.att / att(base) * P.expFam.DamageUp, 1.15 * 1.25);
}
// A debuffed enemy fights exactly like one with that lower stat
{
  const foe = side({}, [300, 300, 300, 300], 'garrison'), lower = structuredClone(foe);
  for (const t of ['inf', 'cav', 'arc']) lower.stats[t].def = (300 - 10) / 1.1;
  const fight = (a, d) => simulate(prepareSide(a, HERO_DB), prepareSide(d, HERO_DB)).remaining;
  assert.deepStrictEqual(fight(side({ pets: { warBear: 10 } }), foe), fight(base, lower));
}

// Capacity pets
assert.strictEqual(capacityOf(side({ cap: 90000, pets: { greatMoose: 10 } })), 240000);
assert.strictEqual(capacityOf(side({ cap: 90000, pets: { greatMoose: 10 } }, undefined, 'garrison')), 90000);
assert.strictEqual(capacityOf(side({ pets: { greatMoose: 10 } })), Infinity);
assert.strictEqual(marchTroops(side({ cap: 90000 })).rejected > 0, true);
assert.strictEqual(marchTroops(side({ cap: 90000, pets: { greatMoose: 1 } })).rejected, 0);
{
  const avail = { march: 60000, max: { inf: 100000, cav: 100000, arc: 100000 } };
  assert.strictEqual(armyLimits(side({ leaderAvail: avail, pets: { bison: 10 } })).capacity, 75000);
  assert.strictEqual(armyLimits(side({ pets: { bison: 10 } })).capacity, 100000, 'without a march limit nothing changes');
}

// Everything off changes nothing, whatever an old save is missing
{
  const old = side(); for (const k of ['pets', 'petGen', 'buffs', 'debuffs']) delete old[k];
  assert.deepStrictEqual(perTroopStats(old), perTroopStats(base));
  const job = defaultJob('rally'); job.mine = old; job.enemy.pets = 'bad';
  const J = normalizeJob('rally', job);
  assert.deepStrictEqual([J.mine.pets, J.mine.petGen, J.enemy.pets], [{}, 0, {}]);
  const copied = copyAccount(side({ pets: { rhino: 4 }, petGen: 5, debuffs: { hp: 2 } }), side());
  assert.deepStrictEqual([copied.pets, copied.petGen, copied.debuffs], [{ rhino: 4 }, 5, { hp: 2 }]);
}
console.log('ok: pets, buffs and the guide\'s examples');
