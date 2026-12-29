// Raising stats (js/player-stats.js), and what happens to it in copies and saves.
import assert from 'node:assert';
import { perTroopStats } from '../js/engine.js';
import { newSide, normalizeJob, defaultJob } from '../js/migrate.js';
import { copyAccount, copySetup } from '../js/roles.js';
import { withPlus, hasPlus } from '../js/player-stats.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9 * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const lead = (hero, widget) => ({ hero, lv: [5, 5, 5], widget });
const side = (extra = {}, role = 'rally') => ({ ...newSide('x', { inf: 50000, cav: 20000, arc: 30000 }, [500, 500, 500, 500], role), ...extra });

// Points are added to exactly the stat they're for, whatever widgets the leaders have
{
  const s = side({ leaders: { inf: lead('Amadeus', 10), cav: lead('Petra', 6), arc: lead('Marlin', 8) } });
  const up = withPlus(s, { all: { hp: 10 }, inf: { atk: 20, hp: 5 }, arc: { let: -15 } });
  assert.deepStrictEqual(up.stats.inf, { atk: 520, let: 500, def: 500, hp: 515 });
  assert.deepStrictEqual(up.stats.arc, { atk: 500, let: 485, def: 500, hp: 510 });
  near(perTroopStats(up).inf.att / perTroopStats(s).inf.att, 6.2 / 6);
  assert.strictEqual(s.stats.inf.atk, 500, 'the original isn\'t changed');
  assert.strictEqual(withPlus(s, { inf: { atk: -9999 } }).stats.inf.atk, 0, 'never below 0');
  near(withPlus(side({ statMode: 'build' }), { inf: { atk: 10 } }).stats.inf.atk, 510);
}
assert.deepStrictEqual(withPlus(side()).stats, side().stats);
assert.deepStrictEqual([hasPlus(undefined), hasPlus({ inf: { atk: '' } }), hasPlus({ arc: { hp: 5 } }), hasPlus({ all: { hp: 5 } })], [false, false, true, true]);
// A comparison isn't copied
{
  const from = side({ statPlus: { inf: { atk: 5 } } }), to = side({}, 'garrison');
  for (const c of [copyAccount(from, to), copySetup(from, to, 'garrison')]) assert.strictEqual(c.statPlus, undefined);
}
// Damaged and older saves
{
  const job = defaultJob('rally');
  Object.assign(job.mine, { reportBuffs: { buffs: { atk: 5 } }, statPlus: 'bad' });
  Object.assign(job.enemy, { statPlus: { all: 3, inf: { atk: 4 } } });
  const J = normalizeJob('rally', job);
  assert.ok(!('reportBuffs' in J.mine) && !('statPlus' in J.mine));
  assert.deepStrictEqual(J.enemy.statPlus, { inf: { atk: 4 } });
}
console.log('ok: raised stats');
