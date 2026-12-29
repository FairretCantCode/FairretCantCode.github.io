// Taking buffs and widgets out of report totals, and raising stats (js/player-stats.js).
import assert from 'node:assert';
import { TYPES, STAT_KEYS } from '../js/db.js';
import { boosted, perTroopStats } from '../js/engine.js';
import { newSide, normalizeJob, defaultJob } from '../js/migrate.js';
import { copyAccount, copySetup, reportFrom } from '../js/roles.js';
import { unboosted, reportBoosts, baseStats, widgetFlat, withPlus, hasPlus } from '../js/player-stats.js';

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const lead = (hero, widget) => ({ hero, lv: [5, 5, 5], widget });
const side = (extra = {}, pct = [500, 500, 500, 500], role = 'rally') => ({ ...newSide('x', { inf: 50000, cav: 20000, arc: 30000 }, pct, role), ...extra });

// The community guide's examples, backwards (its numbers are rounded to 0.1)
near(unboosted(1078.9, 30), 806.9, 1e-3);
near(unboosted(988, 25), 770.4, 1e-3);
near(unboosted(765.1, 25, 3), 612.9, 1e-3);
near(unboosted(588.49, 10), 525.9, 1e-3);
// Zoe's level 4 widget (+7.5% when defending) and territory
{
  const s = side({ leaders: { inf: lead('Zoe', 4), cav: lead('', 0), arc: lead('', 0) }, reportBuffs: { territory: true } }, [612.755, 0, 588.49, 472.7], 'garrison');
  const b = baseStats(s);
  near(b.inf.atk, 506.6); near(b.inf.def, 525.9);
  assert.deepStrictEqual(widgetFlat(s).inf, { let: 24, hp: 24 });
  near(b.inf.hp, 472.7 - 24); near(b.cav.hp, 472.7);           // only her own troop type
  near(baseStats({ ...s, reportBuffs: { territory: true, keepWidgetStats: true } }).inf.hp, 472.7);
  // In a rally or solo report, neither her skill nor territory was active
  for (const from of ['rally', 'solo']) near(baseStats({ ...s, reportBuffs: { from, territory: true } }).inf.atk, 612.755);
  // "Mine don't, add them": the skill isn't in the totals
  assert.strictEqual(reportBoosts({ ...s, reportBuffs: undefined, widgetNotInReport: true }).widget.atk, 0);
}
// Everything at once goes in and comes back out, for every type and stat
{
  const s = side({ leaders: { inf: lead('Amadeus', 10), cav: lead('Petra', 6), arc: lead('Marlin', 8) }, reportBuffs: { pets: { rhino: 10, panther: 3, elephant: 1, whiteLion: 5 }, buffs: { atk: 20, hp: 10 }, debuffs: { def: 10, let: 5 } } });
  const b = reportBoosts(s), flat = widgetFlat(s);
  assert.deepStrictEqual(b.own, { atk: 55, def: 5, let: 16, hp: 12.5 }); // Amadeus 15 + Petra 10 + Rhino 10 + 20; Marlin 12.5 + 3.5
  const truth = { atk: 400, def: 380, let: 300, hp: 310 };
  for (const t of TYPES) for (const k of STAT_KEYS) s.stats[t][k] = (boosted(truth[k] + (flat[t][k] || 0), b.own[k]) - b.enemy[k]) / (1 + b.enemy[k] / 100);
  const base = baseStats(s);
  for (const t of TYPES) for (const k of STAT_KEYS) near(base[t][k], truth[k]);
  // Raising a base stat by N raises exactly that base stat by N, and only that
  const up = withPlus(s, { inf: { atk: 20 }, arc: { let: -15 } }), after = baseStats(up);
  near(after.inf.atk, 420); near(after.arc.let, 285); near(after.cav.atk, 400); near(after.inf.def, 380);
  near(perTroopStats(up).inf.att / perTroopStats(s).inf.att, 5.2 / 5); // buffs cancel out
  assert.strictEqual(perTroopStats(up).inf.def, perTroopStats(s).inf.def);
  assert.ok(withPlus(s, { inf: { atk: -9999 } }).stats.inf.atk === 0, 'never below 0');
}
// Account only: nothing to divide out, points are simply added, and hero stats count as base
{
  const s = side({ statMode: 'build', leaders: { inf: lead('Amadeus', 10), cav: lead('', 0), arc: lead('', 0) }, reportBuffs: { buffs: { atk: 50 } } });
  near(baseStats(s).inf.atk, 760.2); near(baseStats(s).inf.let, 500);
  near(withPlus(s, { inf: { atk: 10 } }).stats.inf.atk, 510);
}
// No comparison changes nothing. A preset's widgets are unknown, so none are removed.
assert.deepStrictEqual(withPlus(side()).stats, side().stats);
assert.deepStrictEqual([hasPlus(undefined), hasPlus({ inf: { atk: '' } }), hasPlus({ arc: { hp: 5 } })], [false, false, true]);
near(baseStats(side({ leaderPreset: 'offense', leaders: { inf: lead('Amadeus', 10), cav: lead('', 0), arc: lead('', 0) } })).inf.let, 500);

// Copies: the report's battle goes with the stats, also into the other job. A comparison doesn't.
{
  const from = side({ statPlus: { inf: { atk: 5 } }, reportBuffs: { buffs: { atk: 20 } } }), to = side({ reportBuffs: { territory: true } }, undefined, 'garrison');
  for (const c of [copyAccount(from, to), copySetup(from, to, 'garrison')]) {
    assert.deepStrictEqual([reportFrom(c), c.reportBuffs.buffs, c.statPlus], ['rally', { atk: 20 }, undefined]);
  }
  assert.strictEqual(copyAccount(side(), side({ reportBuffs: { buffs: { atk: 20 } } })).reportBuffs, undefined);
}
// Damaged saves
{
  const job = defaultJob('rally');
  Object.assign(job.mine, { reportBuffs: { pets: 'bad', buffs: { atk: 5 } }, statPlus: 'bad' });
  const J = normalizeJob('rally', job);
  assert.deepStrictEqual([J.mine.reportBuffs, J.mine.statPlus, J.enemy.reportBuffs], [{ buffs: { atk: 5 } }, undefined, undefined]);
}
console.log('ok: base stats and raised stats');
