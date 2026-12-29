// The fewest stat points that win a fight (js/min-stats.js).
import assert from 'node:assert';
import { HERO_DB } from '../js/heroes-data.js';
import { newSide } from '../js/migrate.js';
import { fightSide } from '../js/roles.js';
import { battle, finish, pointsToWin } from '../js/stat-impact.js';
import { minimumStats, withSlots, MAX_TOTAL } from '../js/min-stats.js';
import { TYPES, STAT_KEYS } from '../js/db.js';

const side = (role, p, n = { inf: 60000, cav: 20000, arc: 60000 }) => fightSide(newSide('x', n, p, role), role);
const min = (me, foe, plus, goal) => {
  const f = seed => runs => battle(me, foe, HERO_DB, { runs, seed });
  return [finish(minimumStats(f(7)(60), f(99)(500), plus, goal)), f(99)(500), f(7)(60)];
};
assert.deepStrictEqual(withSlots({ inf: { atk: 5 } }, [2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3]), { inf: { atk: 7 }, arc: { hp: 3 } });
{
  const me = side('rally', [500, 300, 250, 400]), foe = side('garrison', [450, 420, 360, 390]);
  const [r, check, fight] = min(me, foe, { inf: { hp: 10 } }, 0.5);
  assert.ok(check({ inf: { hp: 10 } }).chance < 0.5 && r.total > 0);
  assert.ok(r.chance >= 0.5 && check(r.plus).chance === r.chance, 'it wins the checked fight');
  assert.strictEqual(r.split.reduce((a, s) => a + s.points, 0), r.total);
  assert.ok(r.split.every(s => Number.isInteger(s.points) && s.points > 0));
  for (const { type, stat, points } of r.split) assert.strictEqual(r.plus[type][stat], points + (type === 'inf' && stat === 'hp' ? 10 : 0), 'on top of the points already there');
  // No single stat does it with clearly fewer points
  for (const t of TYPES) for (const k of STAT_KEYS) {
    const one = finish(pointsToWin(fight, { inf: { hp: 10 } }, t, k));
    assert.ok(one == null || r.total <= one * 1.05 + 2, `${t} ${k} ${one} < ${r.total}`);
  }
  // A higher target costs more
  assert.ok(min(me, foe, { inf: { hp: 10 } }, 0.9)[0].total >= r.total);
}
assert.strictEqual(min(side('garrison', [400, 400, 400, 400]), side('rally', [200, 200, 200, 200]), {}, 0.5)[0].total, 0);
assert.strictEqual(min(side('rally', [0, 0, 0, 0], { inf: 50, cav: 0, arc: 0 }), side('garrison', [900, 900, 900, 900]), {}, 0.5)[0], null, `more than ${MAX_TOTAL}`);
console.log('ok: minimum stats');
