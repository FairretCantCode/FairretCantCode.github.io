import assert from 'node:assert';
import { HERO_DB } from '../js/heroes-data.js';
import { tierMix, perTroopStats, attPerTroop, prepareSide, simulate } from '../js/engine.js';
import { allocate, sideRows, mixFromAlloc } from '../js/army.js';
import { TROOP_TIERS } from '../js/db.js';

const st = v => ({ atk: v, let: v, def: v, hp: v });
const base = (extra = {}) => ({ tiers: { inf: 'T10', cav: 'T10', arc: 'T10' }, stats: { inf: st(250), cav: st(250), arc: st(250) },
  leaderPreset: 'none', leaderOps: {}, leaders: {}, joiners: [], leaderTroops: { inf: 0, cav: 0, arc: 0 }, ...extra });

// Leader T10 inf 30k, joiner T9 inf 10k, joiner (default tier) cav 5k
const s = base({ leaderTroops: { inf: 30000, cav: 0, arc: 0 }, leaderTiers: { inf: 'T10' },
  joiners: [{ troops: { inf: 10000, cav: 0, arc: 0 }, tiers: { inf: 'T9' } }, { troops: { inf: 0, cav: 5000, arc: 0 } }] });
assert.deepStrictEqual(tierMix(s), { inf: { T10: 30000, T9: 10000 }, cav: { T10: 5000 }, arc: {} });
const pt = perTroopStats(s);
const a10 = attPerTroop(TROOP_TIERS.T10.inf.atk, 250, 250), a9 = attPerTroop(TROOP_TIERS.T9.inf.atk, 250, 250);
assert.ok(Math.abs(pt.inf.att - (0.75 * a10 + 0.25 * a9)) < 1e-9);
assert.deepStrictEqual(pt.inf.mix, { T10: 0.75, T9: 0.25 });
assert.deepStrictEqual(pt.arc.mix, { T10: 1 }); // no archers → default tier
// Rally cap cuts the last joiner → its tier drops out of the mix
assert.deepStrictEqual(tierMix({ ...s, cap: 30000 }).inf, { T10: 30000 });
// Same total troops: an all-T10 army beats the mixed one
const all10 = base({ leaderTroops: { inf: 40000, cav: 5000, arc: 0 } });
const D = prepareSide(base({ leaderTroops: { inf: 30000, cav: 20000, arc: 10000 } }), HERO_DB);
const rMix = simulate(prepareSide(s, HERO_DB), D), r10 = simulate(prepareSide(all10, HERO_DB), D);
assert.ok(r10.lost[1] > rMix.lost[1], `${r10.lost[1]} vs ${rMix.lost[1]}`);
// Allocation → mix: a T11 joiner filling archers
const s2 = base({ leaderAvail: { march: 100, max: { inf: 100, cav: 100, arc: 0 } }, leaderTiers: { inf: 'T10', cav: 'T10' },
  joiners: [{ troops: {}, tiers: { arc: 'T11', inf: 'T9' }, avail: { march: 100, max: { inf: 100, cav: 0, arc: 100 } } }] });
const al = allocate({ inf: 50, cav: 50, arc: 100 }, sideRows(s2));
assert.deepStrictEqual(mixFromAlloc(al, s2), { inf: { T10: 50 }, cav: { T10: 50 }, arc: { T11: 100 } });
console.log('ok: tiers');

// ---- tier batch modes ----
{
  const { simulate: sim } = await import('../js/engine.js');
  const single = base({ leaderTroops: { inf: 40000, cav: 0, arc: 0 } });
  const Dd = prepareSide(base({ leaderTroops: { inf: 30000, cav: 20000, arc: 10000 } }), HERO_DB);
  // One tier only: all three modes are identical
  const A1 = prepareSide(single, HERO_DB);
  const r = ['blend', 'strong', 'weak'].map(m => sim(A1, Dd, { tierMode: m }));
  assert.deepStrictEqual(r[1].remaining, r[0].remaining); assert.deepStrictEqual(r[2].remaining, r[0].remaining);
  // Mixed T11/T9 infantry: strongest-first keeps T11 in front, so the T9 batch dies last
  const mixed = base({ leaderTroops: { inf: 20000, cav: 0, arc: 0 }, leaderTiers: { inf: 'T11' }, joiners: [{ troops: { inf: 20000, cav: 0, arc: 0 }, tiers: { inf: 'T9' } }] });
  const Am = prepareSide(mixed, HERO_DB);
  const big = prepareSide(base({ leaderTroops: { inf: 15000, cav: 0, arc: 0 } }), HERO_DB);
  const rs = sim(Am, big, { tierMode: 'strong', log: true }), rw = sim(Am, big, { tierMode: 'weak', log: true });
  const tiersLeft = (res) => Object.fromEntries(res.remainingTiers[0].inf.map(b => [b.tier, b.n]));
  const ls = tiersLeft(rs), lw = tiersLeft(rw);
  assert.ok(ls.T9 === 20000 && ls.T11 < 20000, 'strong: T11 absorbs first ' + JSON.stringify(ls));
  assert.ok(lw.T11 === 20000 && lw.T9 < 20000, 'weak: T9 absorbs first ' + JSON.stringify(lw));
  // Overflow carries into the next batch (no damage lost): a tiny front batch can't shield the rest
  const tinyFront = base({ leaderTroops: { inf: 10, cav: 0, arc: 0 }, leaderTiers: { inf: 'T11' }, joiners: [{ troops: { inf: 39990, cav: 0, arc: 0 }, tiers: { inf: 'T9' } }] });
  const hitBy = prepareSide(base({ leaderTroops: { inf: 60000, cav: 0, arc: 0 } }), HERO_DB);
  const r1 = sim(hitBy, prepareSide(tinyFront, HERO_DB), { tierMode: 'strong', log: true });
  assert.ok(r1.history[0].after[1].inf < 40000 - 10, 'round-1 damage should spill past the 10-troop front batch');
  console.log('  strong-first left', JSON.stringify(ls), '| weak-first left', JSON.stringify(lw), '| blend left', rs.remaining[0].inf, '/', sim(Am, big).remaining[0].inf);
}
console.log('ok: tier batch modes');
