// What raising stats does to a fight (js/stat-impact.js).
import assert from 'node:assert';
import { HERO_DB } from '../js/heroes-data.js';
import { STAT_KEYS, TYPES } from '../js/db.js';
import { defaultJob, newSide } from '../js/migrate.js';
import { fightSide } from '../js/roles.js';
import { battle, statImpact, addPoints, pointsToWin, finish, MAX_POINTS } from '../js/stat-impact.js';
import { withPlus, hasPlus } from '../js/player-stats.js';

const side = (role, pct, n = { inf: 50000, cav: 30000, arc: 30000 }) => fightSide(newSide('x', n, [pct, pct, pct, pct], role), role);
// 'all' is the same as each type on its own, and adds to it
assert.deepStrictEqual(withPlus(side('rally', 300), { all: { atk: 10 }, inf: { atk: 5 } }).stats,
  withPlus(side('rally', 300), { inf: { atk: 15 }, cav: { atk: 10 }, arc: { atk: 10 } }).stats);
assert.ok(hasPlus({ all: { hp: 1 } }));
{
  const p = { inf: { atk: 5 } };
  assert.deepStrictEqual(addPoints(p, 'inf', 'atk', 10), { inf: { atk: 15 } });
  assert.deepStrictEqual([p, addPoints(undefined, 'all', 'hp', 2)], [{ inf: { atk: 5 } }, { all: { hp: 2 } }], 'the original isn\'t changed');
}
const O = { runs: 100, seed: 7 };
const impact = (fight, plus, step) => finish(statImpact(fight, plus, step));
// Losing fights in both jobs: more never hurts, and the points to win are enough, but not far too many
for (const role of ['rally', 'garrison']) {
  const foe = side(role === 'rally' ? 'garrison' : 'rally', 330), fight = battle(side(role, 300), foe, HERO_DB, O);
  const r = impact(fight, undefined, 20);
  assert.ok(r.now.chance < 0.5 && r.now.score < 0 && r.now.score >= -100);
  for (const t of ['all', ...TYPES]) for (const k of STAT_KEYS) {
    const { gain, toWin } = r.cells[t][k];
    assert.ok(gain > -0.5, `${role} ${t} ${k} ${gain}`);
    if (toWin == null) assert.ok(fight({ [t]: { [k]: MAX_POINTS } }).chance < 0.5);
    else {
      assert.ok(fight({ [t]: { [k]: toWin } }).chance >= 0.5, `${t} ${k} ${toWin}`);
      assert.ok(fight({ [t]: { [k]: Math.floor(toWin * 0.85) } }).chance < 0.5, `${t} ${k} ${toWin}`);
    }
  }
  const top = Math.max(...TYPES.flatMap(t => STAT_KEYS.map(k => r.cells[t][k].gain)));
  assert.strictEqual(r.cells[r.best.target][r.best.stat].gain, top);
}
// Equal stats: Attack and Lethality are interchangeable, and so are Defense and Health
{
  const c = impact(battle(side('rally', 300), side('garrison', 300), HERO_DB, O), undefined, 20).cells;
  for (const t of TYPES) for (const [a, b] of [['atk', 'let'], ['def', 'hp']]) assert.ok(Math.abs(c[t][a].gain - c[t][b].gain) < 1e-9);
}
// A fight where one average fight sees nothing in a small raise of Infantry Health. It's the best stat.
{
  const J = defaultJob('rally'), plus = { all: { atk: -90, def: -90, hp: -90 }, cav: { atk: 10 } };
  const r = impact(battle(fightSide(J.mine, 'rally'), fightSide(J.enemy, 'garrison'), HERO_DB, O), plus, 10);
  assert.deepStrictEqual(r.best, { target: 'inf', stat: 'hp' });
  assert.ok(r.cells.inf.hp.gain > 2);
}
// A hopeless fight gives up at the limit, a won one looks for nothing, and one without troops can't run
const tiny = side('rally', 0, { inf: 100, cav: 0, arc: 0 });
assert.strictEqual(finish(pointsToWin(battle(tiny, side('garrison', 500), HERO_DB, O), {}, 'inf', 'atk')), null);
assert.strictEqual(impact(battle(side('rally', 400), side('garrison', 200), HERO_DB, O), undefined, 10).cells.inf.atk.toWin, undefined);
assert.strictEqual(battle(side('rally', 0, { inf: 0, cav: 0, arc: 0 }), side('garrison', 500), HERO_DB, O), null);
console.log('ok: stat impact');
