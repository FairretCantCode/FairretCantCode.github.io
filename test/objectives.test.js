import assert from 'node:assert';
import { HERO_DB } from '../js/heroes-data.js';
import { prepareSide, simulate, monteCarlo, runRng } from '../js/engine.js';
import { runChain, chainMonteCarlo, prepareChain } from '../js/chain.js';
import {
  compareKeys, fightView, rallyKey, rallyChanceKey, holdMargin, threatKey, threatSummary, threatChance, threatChanceKey,
  chainHold, chainHoldKey, rallyChainKey, smallestPassing, cleanWeights, weightedMean,
} from '../js/objectives.js';

// Hand-made fight result. a/d = troops left, A/D = troops at the start.
const fight = (a, d, A = 1000, D = 1000, winner) => ({
  winner: winner ?? (a > 0 && !d ? 'attacker' : d > 0 && !a ? 'defender' : !a && !d ? 'draw' : 'timeout'),
  start: [{ inf: A, cav: 0, arc: 0 }, { inf: D, cav: 0, arc: 0 }],
  remaining: [{ inf: a, cav: 0, arc: 0 }, { inf: d, cav: 0, arc: 0 }],
  lost: [A - a, D - d], trade: (D - d) / (A - a),
});
const better = (x, y, msg) => assert.ok(compareKeys(x, y) < 0, msg || `${x} should beat ${y}`);

// ---------- rally ----------
better(rallyKey(fight(1, 0)), rallyKey(fight(0, 0)), 'a win beats a draw');
better(rallyKey(fight(600, 0)), rallyKey(fight(500, 0)), 'between wins, fewer own losses');
better(rallyKey(fight(0, 100)), rallyKey(fight(0, 300)), 'between losses, more garrison destroyed');
assert.strictEqual(fightView(fight(0, 0), 'rally').success, false);
// Candidates of the same size: the new order for losses is the old trade order.
{
  const losses = [50, 100, 400, 900].map(left => fight(0, left));
  const byKey = [...losses].sort((x, y) => compareKeys(rallyKey(x), rallyKey(y)));
  const byTrade = [...losses].sort((x, y) => y.trade - x.trade);
  assert.deepStrictEqual(byKey, byTrade);
}
// Different sizes: the old score (trade × 1000 − garrison left) put a 3-troop rally above one
// that nearly broke the garrison.
{
  const st = v => ({ atk: v, let: v, def: v, hp: v });
  const P = n => prepareSide({ tiers: { inf: 'T10', cav: 'T10', arc: 'T10' }, stats: { inf: st(250), cav: st(250), arc: st(250) }, leaderPreset: 'none', leaders: {}, joiners: [], leaderTroops: {} }, HERO_DB, { inf: n, cav: n, arc: n });
  const garrison = P(300);
  const tiny = simulate(P(1), garrison), near = simulate(P(270), garrison);
  assert.ok(tiny.winner === 'defender' && near.winner === 'defender' && near.lost[1] > 50 * tiny.lost[1]);
  const oldScore = r => r.trade * 1e3 - r.remaining[1].inf - r.remaining[1].cav - r.remaining[1].arc;
  assert.ok(oldScore(tiny) > oldScore(near), 'the old score had this problem');
  better(rallyKey(near), rallyKey(tiny), 'the new ranking prefers the rally that nearly broke it');
}
better(rallyChanceKey({ winRate: 0.9, avgLost: [900, 0] }), rallyChanceKey({ winRate: 0.6, avgLost: [100, 0] }));
better(rallyChanceKey({ winRate: 0.99, avgLost: [100, 0] }), rallyChanceKey({ winRate: 1, avgLost: [900, 0] }), 'a 1-point gap is noise, so losses decide');
better(rallyChanceKey({ winRate: 0, avgLost: [900, 800] }), rallyChanceKey({ winRate: 0.01, avgLost: [100, 200] }), 'when neither really wins, most destroyed');

// ---------- garrison: one rally ----------
better(threatKey([fight(0, 1)]), threatKey([fight(0, 0)]), 'a hold beats a draw');
better(threatKey([fight(0, 0)]), threatKey([fight(1, 0)]), 'a draw (no attackers left) beats a loss');
better(threatKey([fight(0, 500)]), threatKey([fight(0, 400)]), 'between holds, more troops left');
better(threatKey([fight(0, 2)]), threatKey([fight(0, 1)]), 'small gaps still decide with one rally');
better(threatKey([fight(100, 0)]), threatKey([fight(300, 0)]), 'between losses, fewer attackers left');
// Neither a draw nor a timeout counts as held, even if the garrison has troops left.
assert.deepStrictEqual(threatSummary([fight(0, 0), fight(5, 900), fight(0, 10)]).held, [false, false, true]);
better(threatKey([fight(0, 1)]), threatKey([fight(10, 990)]), 'a narrow hold beats a timeout');

// ---------- garrison: several rallies ----------
const list = (...rs) => threatKey(rs);
better(list(fight(0, 100), fight(0, 100)), list(fight(0, 900), fight(1, 0)), 'worst case first');
better(list(fight(0, 100), fight(900, 0)), list(fight(1, 0), fight(1, 0)), 'one rally can\'t be stopped: still hold the other');
better(list(fight(0, 300), fight(0, 300)), list(fight(0, 900), fight(0, 290)), 'all held: best worst margin');
better(list(fight(0, 900), fight(0, 300)), list(fight(0, 400), fight(0, 301)), 'worst margins within the tie band: the average decides');
better(list(fight(0, 1)), list(fight(0, 0)), 'the tie band can\'t turn a draw into a hold');
// Weights only shape averages.
assert.deepStrictEqual(cleanWeights(['', 2, 'x', -1], 4), [1, 2, 1, 1]);
assert.deepStrictEqual(cleanWeights([0, 0], 2), [1, 1]);
assert.strictEqual(weightedMean([1, 0], [3, 1]), 0.75);
assert.ok(threatKey([fight(0, 900), fight(9, 0)], [0, 1])[0] === 0, 'a zero weight doesn\'t hide the worst case');
{
  const a = [fight(0, 100), fight(500, 0)], b = [fight(500, 0), fight(0, 100)];
  better(threatKey(a, [3, 1]), threatKey(b, [3, 1]), 'the heavier rally counts for more in the average');
}
{
  const mc = (hold, draw, left) => ({ holdRate: hold, drawRate: draw, avgLeft: left });
  const starts = [{ own: 1000, foe: 1000 }, { own: 1000, foe: 1000 }];
  const c = threatChance([mc(0.5, 0.4, [0, 100]), mc(1, 0, [0, 800])], starts);
  assert.strictEqual(c.worst, 0); assert.strictEqual(c.worstHold, 0.5); assert.strictEqual(c.worstDraw, 0.4);
  const c2 = threatChance([mc(0.8, 0, [10, 100]), mc(0.8, 0, [10, 100])], starts);
  better(threatChanceKey(c2), threatChanceKey(c), 'the worst hold chance comes first, even over a better average');
}
assert.strictEqual(holdMargin(fight(0, 0)), 0);

// ---------- Monte Carlo rates ----------
{
  const st = v => ({ atk: v, let: v, def: v, hp: v });
  const side = n => prepareSide({ tiers: { inf: 'T10', cav: 'T10', arc: 'T10' }, stats: { inf: st(250), cav: st(250), arc: st(250) }, leaderPreset: 'none', leaders: {}, joiners: [], leaderTroops: n }, HERO_DB);
  // Identical infantry-only armies roll nothing and always wipe each other out.
  const A = side({ inf: 1000, cav: 0, arc: 0 });
  assert.strictEqual(simulate(A, A).winner, 'draw');
  const mc = monteCarlo(A, A, 20);
  assert.strictEqual(mc.winRate, 0); assert.strictEqual(mc.holdRate, 0); assert.strictEqual(mc.drawRate, 1);
  // Holding isn't 1 - winRate: here winRate is 0 and nothing is held.
  assert.notStrictEqual(mc.holdRate, 1 - mc.winRate);
  const t = monteCarlo(A, A, 5, { maxRounds: 1 });
  assert.strictEqual(t.timeoutRate, 1); assert.strictEqual(t.holdRate, 0);
  // Mixed troops roll dice: the four outcomes add up to 1, and a seed makes it reproducible.
  const X = side({ inf: 5000, cav: 5000, arc: 5000 });
  const m1 = monteCarlo(X, X, 60, { seed: 7 }), m2 = monteCarlo(X, X, 60, { seed: 7 }), m3 = monteCarlo(X, X, 60, { seed: 8 });
  assert.ok(Math.abs(m1.winRate + m1.holdRate + m1.drawRate + m1.timeoutRate - 1) < 1e-9);
  assert.deepStrictEqual(m1, m2);
  assert.notDeepStrictEqual(m1.avgLost, m3.avgLost);
  // The generator is even enough and doesn't repeat between runs.
  const r = runRng(1, 0); let s = 0; for (let i = 0; i < 10000; i++) s += r();
  assert.ok(Math.abs(s / 10000 - 0.5) < 0.02);
  assert.notStrictEqual(runRng(1, 0)(), runRng(1, 1)());

  // ---------- draws in a chain ----------
  const raw = n => ({ tiers: { inf: 'T10', cav: 'T10', arc: 'T10' }, stats: { inf: st(250), cav: st(250), arc: st(250) }, leaderPreset: 'none', leaders: {}, joiners: [], leaderTroops: n });
  const wave = (n, extra = {}) => ({ name: 'w', side: raw({ inf: 0, cav: 0, arc: 0 }), troops: { inf: n, cav: 0, arc: 0 }, ...extra });
  const prep = prepareChain({ defender: raw({ inf: 1000, cav: 0, arc: 0 }), heroes: HERO_DB, waves: [wave(1000), wave(10, { reinforceTroops: { inf: 5000, cav: 0, arc: 0 } })] });
  const c = runChain(prep);
  assert.strictEqual(c.brokenAt, 0); assert.strictEqual(c.brokenBy, 'draw');
  assert.ok(c.waves[1].r.winner === 'defender', 'reinforcements still fight wave 2 (unchanged)');
  const h = chainHold(c);
  assert.deepStrictEqual([h.held, h.total, h.fail.kind, h.allHeld, h.left], [0, 2, 'draw', false, 0], 'waves after the garrison falls don\'t count');
  const cm = chainMonteCarlo(prep, 10, { seed: 1 });
  assert.deepStrictEqual([cm.breakByWave[0], cm.winByWave[0], cm.drawByWave[0], cm.holdByWave[0], cm.holdAll], [1, 0, 1, 0, 0]);
  // A wave with no troops isn't an attack.
  const h2 = chainHold(runChain(prepareChain({ defender: raw({ inf: 1000, cav: 0, arc: 0 }), heroes: HERO_DB, waves: [wave(0), wave(10)] })));
  assert.deepStrictEqual([h2.held, h2.total, h2.allHeld], [1, 1, true]);
}
// Successive waves: waves survived, then troops left, then attackers alive where it fell.
{
  const chain = (...fs) => ({ waves: fs.map(r => ({ r, sent: r.start[0] })), final: fs.at(-1).remaining[1] });
  better(chainHoldKey(chain(fight(0, 100), fight(0, 1))), chainHoldKey(chain(fight(0, 900), fight(1, 0))));
  better(chainHoldKey(chain(fight(0, 500), fight(0, 90))), chainHoldKey(chain(fight(0, 900), fight(0, 80))));
  better(chainHoldKey(chain(fight(0, 500), fight(10, 0))), chainHoldKey(chain(fight(0, 900), fight(90, 0))));
  better(chainHoldKey(chain(fight(0, 1), fight(0, 1))), chainHoldKey(chain(fight(0, 1), fight(0, 0))), 'a draw isn\'t a wave survived');
}
// Rally chain: a clean break beats a draw, and a draw beats leaving garrison troops.
better(rallyChainKey({ won: true, left: 0, lostA: 9e9 }), rallyChainKey({ won: false, left: 0, lostA: 1 }));
better(rallyChainKey({ won: false, left: 0, lostA: 9e9 }), rallyChainKey({ won: false, left: 1, lostA: 1 }));

// ---------- smallest size, when success isn't monotonic ----------
{
  const mono = smallestPassing(n => n >= 5000, { hi: 100000 });
  assert.ok(mono.size >= 5000 && mono.size <= 5020 && mono.monotonic && mono.reliableFrom === mono.size, JSON.stringify(mono));
  // Works from 2K to 4K, fails up to 20K, works again above that. Bisecting from the top
  // (the old method) would only ever find about 20K.
  const ok = n => (n >= 2000 && n <= 4000) || n >= 20000;
  const odd = smallestPassing(ok, { hi: 100000 });
  assert.ok(ok(odd.size) && odd.size < 2100, JSON.stringify(odd));
  assert.strictEqual(odd.monotonic, false);
  assert.ok(odd.failsAbove.length && odd.failsAbove.every(n => !ok(n)));
  assert.ok(odd.reliableFrom >= 20000);
  // The largest size can fail even though a smaller one works (the old method said "never").
  const island = smallestPassing(n => n >= 3000 && n <= 6000, { hi: 100000 });
  assert.ok(island.size >= 3000 && island.size <= 3100 && island.reliableFrom === null);
  assert.strictEqual(smallestPassing(() => false, { hi: 1000 }).size, null);
  assert.strictEqual(smallestPassing(() => true, { lo: 100, hi: 1000 }).size, 100);
}
console.log('ok: objectives');
