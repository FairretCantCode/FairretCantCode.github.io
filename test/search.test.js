import assert from 'node:assert';
import { HERO_DB } from '../js/heroes-data.js';
import { prepareSide, simulate } from '../js/engine.js';
import { armyLimits, feasibleSplit, allocate, mixFromAlloc } from '../js/army.js';
import { prepareWaves, runChain, prepareChain } from '../js/chain.js';
import { optimizeChain } from '../js/chainopt.js';
import { compareKeys, chainHold } from '../js/objectives.js';
import { rallyScenario, threatScenario, wavesScenario } from '../js/scenarios.js';
import { rosterPoolByLevel, matchRoster } from '../js/roster.js';
import {
  searchSide, joinerSets, troopSplits, vertexSplits, candidateSplits, prepareEntry, candidateSide, minSizeFor,
  buildGroups, paretoLayers, selectGroups, scaleTroops, minCapacityToWin, winRate, searchRallies, SearchStopped,
} from '../js/solver.js';

const st = v => ({ atk: v, let: v, def: v, hp: v });
const side = (troops, extra = {}) => ({
  tiers: { inf: 'T10', cav: 'T10', arc: 'T10' }, stats: { inf: st(250), cav: st(250), arc: st(250) },
  leaderPreset: 'none', leaderOps: {}, leaderTroops: troops, joiners: [], leaders: {}, ...extra,
});
const total = n => n.inf + n.cav + n.arc;
const names = e => [...e.joiners].sort().join('/');
const POOL = ['Chenko', 'Amane', 'Gordon', 'Howard', 'Fahd', 'Saul', 'Petra', 'Eric', 'Alcar'].map(hero => ({ hero, count: 2, level: 5 }));

// Score every joiner set × trio × split, with no screening.
function bruteForce({ side: s, scenario, pool, capacity, step, presets = ['current'] }) {
  const all = [];
  for (const preset of presets) for (const set of joinerSets(pool, HERO_DB)) for (const sp of troopSplits(capacity, step)) {
    const P = prepareSide(candidateSide(s, scenario.role, preset, set), HERO_DB, sp.n);
    all.push({ preset, set, split: sp, ...scenario.evaluate(P) });
  }
  return all.sort((a, b) => compareKeys(a.key, b.key));
}
const rally = (n, extra) => prepareSide({ ...side({ inf: 0, cav: 0, arc: 0 }, extra), role: 'rally' }, HERO_DB, n);

// ---------- heuristic vs brute force, both modes ----------
{
  const garrison = prepareSide(side({ inf: 40000, cav: 30000, arc: 30000 }, { leaders: { inf: { hero: 'Eric', lv: [5, 5, 5] }, cav: { hero: 'Hilde', lv: [5, 5, 5] } } }), HERO_DB);
  const threats = [
    { name: 'inf', P: rally({ inf: 70000, cav: 15000, arc: 15000 }) },
    { name: 'arc', P: rally({ inf: 15000, cav: 15000, arc: 70000 }, { leaders: { arc: { hero: 'Marlin', lv: [5, 5, 5] } } }) },
  ];
  const waves = prepareWaves([
    { name: '1', side: side({}), troops: { inf: 25000, cav: 25000, arc: 25000 } },
    { name: '2', side: side({}), troops: { inf: 10000, cav: 10000, arc: 40000 }, reinforceTroops: { inf: 5000, cav: 0, arc: 0 } },
  ], HERO_DB);
  const cases = [
    ['rally, win', { side: side({}, { leaders: { arc: { hero: 'Marlin', lv: [5, 5, 5] } } }), scenario: rallyScenario(garrison), capacity: 120000, presets: ['current', 'offense'] }],
    ['rally, no win', { side: side({}), scenario: rallyScenario(garrison), capacity: 30000 }],
    ['garrison, one rally', { side: side({}), scenario: threatScenario(threats.slice(0, 1)), capacity: 90000, presets: ['current', 'defense'] }],
    ['garrison, two rallies', { side: side({}), scenario: threatScenario(threats), capacity: 100000 }],
    ['garrison, nothing holds', { side: side({}), scenario: threatScenario(threats), capacity: 25000 }],
    ['garrison, successive', { side: side({}), scenario: wavesScenario(waves, 150000), capacity: 100000 }],
  ];
  for (const [label, c] of cases) {
    const bf = bruteForce({ ...c, pool: POOL, step: 25 });
    const out = await searchSide({ ...c, heroes: HERO_DB, pool: POOL, step: 25, presets: c.presets || ['current'], mcRuns: 0 });
    assert.deepStrictEqual(out.results[0].key, bf[0].key, `${label}: ${names(out.results[0])} ${JSON.stringify(out.results[0].key)} vs ${JSON.stringify(bf[0].key)}`);
    assert.ok(!out.trimmed, label);
    console.log(`  ${label}: same best as brute force (${bf.length} candidates, ${out.finalists} sets kept of ${out.combos}) → ${names(out.results[0])} ${JSON.stringify(out.results[0].split.pct)}`);
  }
}

// ---------- screening doesn't prefer offense ----------
{
  const g = buildGroups({ side: side({}), role: 'garrison', heroes: HERO_DB, sets: joinerSets(POOL, HERO_DB), presets: ['current'] }).groups;
  const front = paretoLayers(g)[0];
  const bestOff = Math.max(...g.map(x => x.vec[0])), bestDef = Math.max(...g.map(x => x.vec[1]));
  assert.ok(front.some(x => x.vec[0] === bestOff) && front.some(x => x.vec[1] === bestDef), 'both extremes are kept');
  // No group that was left out beats any kept one on all six numbers.
  assert.ok(g.every(x => front.includes(x) || front.some(f => f.vec.every((v, i) => v >= x.vec[i] - 1e-9))));
  // When it has to trim, each probe's best set survives.
  const sel = selectGroups(g, { keep: 2, maxKeep: 2, probe: x => [[x.vec[0]], [x.vec[1]]] });
  assert.ok(sel.trimmed && sel.kept.length === 2);
  assert.ok(sel.kept.some(x => x.vec[0] === bestOff) && sel.kept.some(x => x.vec[1] === bestDef));
}

// ---------- the best defence against one rally isn't the best against several ----------
{
  const arcRally = { name: 'archers', P: rally({ inf: 5000, cav: 5000, arc: 80000 }) };
  const mixRally = { name: 'infantry + archers', P: rally({ inf: 45000, cav: 0, arc: 45000 }) };
  const common = { side: side({}), heroes: HERO_DB, pool: POOL.slice(0, 5), capacity: 45000, step: 10, presets: ['current'], mcRuns: 0 };
  const one = (await searchSide({ ...common, scenario: threatScenario([arcRally]) })).results[0];
  const both = threatScenario([arcRally, mixRally]);
  const robust = (await searchSide({ ...common, scenario: both })).results[0];
  assert.ok(one.joiners.length === 4);
  assert.notDeepStrictEqual([one.split.n, one.joiners], [robust.split.n, robust.joiners], 'the robust pick is a different garrison');
  const oneVsBoth = both.evaluate(prepareEntry(common.side, 'garrison', HERO_DB, one));
  assert.ok(compareKeys(robust.key, oneVsBoth.key) < 0);
  assert.deepStrictEqual([one.success, oneVsBoth.summary.heldCount, robust.summary.heldCount], [true, 1, 2], 'the single-rally pick falls to the other rally, the robust one holds both');
  assert.ok(threatScenario([arcRally]).evaluate(prepareEntry(common.side, 'garrison', HERO_DB, one)).summary.worstMargin
    > threatScenario([arcRally]).evaluate(prepareEntry(common.side, 'garrison', HERO_DB, robust)).summary.worstMargin, 'but it is worse against archers alone');
  console.log(`  vs archers only ${JSON.stringify(one.split.pct)} ${names(one)} (worst of both ${oneVsBoth.summary.worstMargin.toFixed(3)}) | vs both ${JSON.stringify(robust.split.pct)} ${names(robust)} (${robust.summary.worstMargin.toFixed(3)})`);
}

// ---------- the search never changes its inputs, and sets the role ----------
{
  const freeze = o => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(freeze); } return o; };
  const mine = freeze(side({ inf: 30000, cav: 30000, arc: 30000 }, {
    role: 'rally', territory: true, futureField: { keep: 1 }, leaders: { inf: { hero: 'Eric', lv: [5, 5, 5], widget: 7 } },
    joiners: [{ player: 'P1', hero: 'Saul', level: 5, troops: { inf: 10, cav: 0, arc: 0 } }],
  }));
  const threats = freeze([{ name: 'a', weight: 2, P: rally({ inf: 30000, cav: 30000, arc: 30000 }) }]);
  const before = JSON.stringify([mine, threats]);
  const run = seed => searchSide({ side: mine, scenario: threatScenario(threats), heroes: HERO_DB, pool: POOL.slice(0, 5), capacity: 90000, step: 25, presets: ['current'], mcRuns: 20, seed });
  const a = await run(5), b = await run(5);
  assert.strictEqual(JSON.stringify([mine, threats]), before);
  const strip = o => o.results.map(e => [e.joiners, e.split.n, e.chance?.worstHold, e.chance?.avgMargin]);
  assert.deepStrictEqual(strip(a), strip(b), 'same seed, same ranking');
  // Shortlisted results come first, in Monte Carlo order.
  assert.ok(a.checked >= 12 && a.results.slice(0, a.checked).every(e => e.chance) && a.results.slice(a.checked).every(e => !e.chance));
  for (let i = 1; i < a.checked; i++) assert.ok(compareKeys(a.results[i - 1].chance.key, a.results[i].chance.key) <= 0);
  const c = candidateSide(mine, 'garrison', 'current', [{ hero: 'Saul', level: 5 }]);
  assert.strictEqual(c.role, 'garrison'); assert.strictEqual(c.territory, true);
  assert.strictEqual(c.leaders.inf.widget, 7); assert.deepStrictEqual(c.futureField, { keep: 1 });
  const r = candidateSide(mine, 'rally', 'current', []);
  assert.strictEqual(r.role, 'rally'); assert.strictEqual(r.territory, false, 'territory only helps garrisons');
  assert.strictEqual(mine.territory, true);
  // The chain sets roles too, whatever the stored sides say.
  const wrong = { ...side({ inf: 100, cav: 0, arc: 0 }), role: 'garrison', territory: true };
  const W = prepareWaves([{ name: 'w', side: wrong, troops: { inf: 100, cav: 0, arc: 0 } }], HERO_DB)[0].A;
  assert.strictEqual(W.pt.inf.def, prepareSide({ ...wrong, territory: false }, HERO_DB).pt.inf.def);
  // Stopping a search.
  let stop = false; setTimeout(() => { stop = true; }, 20);
  await assert.rejects(searchSide({ side: mine, scenario: threatScenario(threats), heroes: HERO_DB, pool: POOL, capacity: 90000, step: 5, presets: ['current'], mcRuns: 5000, shouldStop: () => stop }), SearchStopped);
}

// ---------- fragile splits at the top of the average fight don't hide a safer one ----------
{
  // A real fight where the average-fight shortlist held only splits that win about 92% of the time,
  // while others win over 99%.
  const stats = rows => Object.fromEntries(['inf', 'cav', 'arc'].map((t, i) => [t, { atk: rows[i][0], let: rows[i][1], def: rows[i][2], hp: rows[i][3] }]));
  const lead = (...names) => Object.fromEntries(['inf', 'cav', 'arc'].map((t, i) => [t, { hero: names[i], lv: [5, 5, 5], widget: 10 }]));
  const base = { tiers: { inf: 'L10-TG3', cav: 'L10-TG3', arc: 'L10-TG3' }, statMode: 'report', pets: { moose: 7 }, debuffs: { atk: 20, def: 20 } };
  const mine = side({ inf: 500000, cav: 200000, arc: 300000 }, {
    ...base, leaders: lead('Amadeus', 'Hilde', 'Marlin'), buffs: { atk: 20, def: 20, let: 20, hp: 20 },
    stats: stats([[713.3, 640.7, 709, 682.9], [663.2, 584.8, 633.5, 502.5], [695.2, 641.7, 659, 569.6]]),
  });
  const garrison = prepareSide({ ...side({ inf: 600000, cav: 200000, arc: 200000 }, {
    ...base, leaders: lead('Zoe', 'Hilde', 'Saul'),
    stats: stats([[931, 851.7, 936.4, 1058.2], [804, 795.9, 857.4, 513.5], [834.1, 886.6, 863.5, 553.1]]),
  }), role: 'garrison' }, HERO_DB);
  const scenario = rallyScenario(garrison);
  const out = await searchSide({
    side: mine, scenario, heroes: HERO_DB, capacity: 1000000, step: 5, presets: ['current'], // 200 random fights, as in the app
    pool: ['Saul', 'Fahd', 'Chenko'].map(hero => ({ hero, count: 4, level: 5 })),
  });
  const best = out.results[0];
  // Judged with rolls the search never saw. The average fight's own favourite is the control.
  const odds = async e => (await scenario.chance(prepareEntry(mine, 'rally', HERO_DB, e), { runs: 400, seed: 7 })).success;
  const favourite = [...out.results].sort((a, b) => compareKeys(a.key, b.key))[0];
  const [found, fragile] = [await odds(best), await odds(favourite)];
  assert.ok(fragile < 0.96, `the average fight's favourite is fragile here (${fragile})`);
  assert.ok(found >= 0.98, `${names(best)} ${JSON.stringify(best.split.pct)} only wins ${found}`);
  // Entries found on the way are real, checked results, and none is listed twice.
  assert.ok(out.results.slice(0, out.checked).every(e => e.chance));
  assert.strictEqual(new Set(out.results.map(e => e.joiners.join() + JSON.stringify(e.split.n))).size, out.results.length);
  console.log(`  fragile favourite ${JSON.stringify(favourite.split.pct)} wins ${fragile}, search picks ${JSON.stringify(best.split.pct)} at ${found}`);
}

// ---------- splits: equal totals, and per-player limits ----------
{
  for (const cap of [99999, 100001, 12345, 777]) for (const sp of troopSplits(cap, 10)) assert.strictEqual(total(sp.n), cap);
  for (const sp of troopSplits(90000, 10, { inf: 20001, cav: '', arc: 33333 })) {
    assert.strictEqual(total(sp.n), 90000);
    assert.ok(sp.n.inf <= 20001 && sp.n.arc <= 33333);
  }
  assert.ok(troopSplits(50, 10).length > 20, 'tiny armies still get different splits');
  const s = side({ inf: 0, cav: 0, arc: 0 }, {
    leaderAvail: { march: 1001, max: { inf: 1001, cav: 200, arc: 0 } },
    joiners: [{ troops: {}, avail: { march: 999, max: { inf: 0, cav: 999, arc: 500 } } }, { troops: {}, avail: { march: 500, max: { inf: 500, cav: 0, arc: 123 } } }],
  });
  const L = armyLimits(s);
  const splits = candidateSplits({ capacity: L.capacity, step: 10, limits: L.limits, rows: L.rows, splitOk: n => feasibleSplit(n, L.rows) });
  assert.ok(splits.length);
  for (const sp of splits) { assert.ok(allocate(sp.n, L.rows)); assert.strictEqual(total(sp.n), L.capacity); }
  assert.strictEqual(Math.max(...splits.map(x => x.n.inf)), 1501, 'the most infantry they can send is included');
  for (const sp of vertexSplits(L.rows, 1800)) assert.strictEqual(total(sp.n), 1800);
  // Tier mix: the chosen split fights with the tiers of whoever sends it.
  const t = side({ inf: 0, cav: 0, arc: 0 }, {
    leaderTiers: { inf: 'T11' }, leaderAvail: { march: 1000, max: { inf: 1000, cav: 0, arc: 0 } },
    joiners: [{ troops: {}, tiers: { inf: 'T6', arc: 'T6' }, avail: { march: 1000, max: { inf: 1000, cav: 0, arc: 1000 } } }],
  });
  const TL = armyLimits(t);
  const out = await searchSide({
    side: t, scenario: threatScenario([{ name: 'a', P: rally({ inf: 1000, cav: 500, arc: 500 }) }]), heroes: HERO_DB, pool: POOL.slice(0, 4), capacity: TL.capacity,
    limits: TL.limits, rows: TL.rows, step: 25, presets: ['current'], splitOk: n => feasibleSplit(n, TL.rows), mixForSplit: n => mixFromAlloc(allocate(n, TL.rows), t), mcRuns: 10,
  });
  for (const e of out.results) {
    assert.deepStrictEqual(e.mix, mixFromAlloc(allocate(e.split.n, TL.rows), t));
    const again = threatScenario([{ name: 'a', P: rally({ inf: 1000, cav: 500, arc: 500 }) }]).evaluate(prepareEntry(t, 'garrison', HERO_DB, e));
    assert.deepStrictEqual(again.key, e.key, 'rebuilding a result gives the same fight');
  }
}

// ---------- roster: one hero per player, at that player's level ----------
{
  const joiners = [
    { hero: 'Saul', level: 5, avail: { heroes: ['Saul', 'Chenko'] } },
    { hero: 'Saul', level: 2 },
    { hero: 'Petra', level: 0 },
  ];
  assert.deepStrictEqual(rosterPoolByLevel(joiners), [{ hero: 'Saul', level: 5, count: 1 }, { hero: 'Chenko', level: 5, count: 1 }, { hero: 'Saul', level: 2, count: 1 }]);
  assert.deepStrictEqual(matchRoster([{ hero: 'Saul', level: 2 }, { hero: 'Chenko', level: 5 }], joiners), [1, 0]);
  assert.strictEqual(matchRoster([{ hero: 'Saul', level: 5 }, { hero: 'Chenko', level: 5 }], joiners), null, 'player 1 can only bring one hero');
  const out = await searchSide({
    side: side({}), scenario: threatScenario([{ name: 'a', P: rally({ inf: 9000, cav: 9000, arc: 9000 }) }]), heroes: HERO_DB,
    pool: rosterPoolByLevel(joiners), setOk: (_, set) => matchRoster(set, joiners) != null, capacity: 30000, step: 25, presets: ['current'], mcRuns: 0,
  });
  // Only two players can bring a skill, so a set of four is impossible. The search used to fall
  // back to no joiners at all.
  assert.strictEqual(out.results[0].joiners.length, 2);
  for (const e of out.results) assert.ok(matchRoster(e.set, joiners));
  // The same chance hero at two levels only fills one slot.
  assert.ok(joinerSets([{ hero: 'Petra', count: 1, level: 5 }, { hero: 'Petra', count: 1, level: 3 }, { hero: 'Saul', count: 3, level: 5 }], HERO_DB)
    .every(x => x.length === 4 && x.filter(y => y.hero === 'Petra').length === 1));
}

// ---------- successive waves: search, chain and objective agree ----------
{
  const waves = [40000, 45000, 50000].map((n, i) => ({ name: `W${i}`, side: side({}), troops: { inf: n / 2, cav: n / 4, arc: n / 4 }, reinforceTroops: { inf: i ? 2000 : 0, cav: 0, arc: 0 } }));
  const mine = side({ inf: 0, cav: 0, arc: 0 }, { cap: 60000 });
  const scenario = wavesScenario(prepareWaves(waves, HERO_DB), 60000);
  const out = await searchSide({ side: mine, scenario, heroes: HERO_DB, pool: POOL.slice(0, 6), capacity: 60000, step: 20, presets: ['current'], mcRuns: 20 });
  const best = out.results[0];
  assert.ok(best.hold.held >= 1 && best.chance.mc.avgWavesHeld > 0);
  // Put the result in the garrison: runChain gives the same answer.
  const asGarrison = { ...mine, leaderTroops: best.split.n, joiners: best.set.map(s => ({ ...s, troops: {} })) };
  const chain = runChain(prepareChain({ defender: asGarrison, waves, heroes: HERO_DB }));
  assert.deepStrictEqual(chainHold(chain), best.hold);
  const worst = out.results.at(-1);
  assert.ok(best.hold.held >= worst.hold.held);
  console.log(`  successive: best holds ${best.hold.held}/${best.hold.total} waves, ${best.hold.left} troops left, all-held chance ${best.chance.mc.holdAll}`);
}

// ---------- smallest size ----------
{
  assert.deepStrictEqual(scaleTroops({ inf: 50, cav: 50, arc: 0 }, 101), { inf: 51, cav: 50, arc: 0 });
  for (const size of [100, 101, 9999]) assert.strictEqual(total(scaleTroops({ inf: 33, cav: 33, arc: 34 }, size)), size);
  const P = prepareSide({ ...side({ inf: 40000, cav: 30000, arc: 30000 }), role: 'garrison' }, HERO_DB);
  const scenario = threatScenario([{ name: 'a', P: rally({ inf: 30000, cav: 20000, arc: 20000 }) }]);
  const m = minSizeFor(P, scenario);
  assert.ok(m.size > 1000 && m.size < 100000, JSON.stringify(m));
  assert.ok(scenario.evaluate({ ...P, troops: scaleTroops(P.troops, m.size) }).success, 'the reported size was really tested');
  // Earlier exports still work.
  const D = prepareSide(side({ inf: 10000, cav: 10000, arc: 10000 }), HERO_DB);
  const min = minCapacityToWin(side({}), HERO_DB, { inf: 40, cav: 30, arc: 30 }, D, {}, 200000);
  assert.ok(min > 100);
  assert.strictEqual(simulate(prepareSide(side({}), HERO_DB, scaleTroops({ inf: 40, cav: 30, arc: 30 }, min)), D).winner, 'attacker');
  const wr = winRate(side({}), HERO_DB, { inf: 20000, cav: 20000, arc: 20000 }, D, { seed: 1 }, 20);
  assert.ok(wr.winRate > 0.9 && 'holdRate' in wr && 'drawRate' in wr);
  const old = await searchRallies({ attacker: side({}), defenderPrepared: D, heroes: HERO_DB, pool: POOL.slice(0, 3), capacity: 60000, step: 25, presets: ['none'], opts: {} });
  assert.ok(old.results[0].r.winner === 'attacker' && old.bestByArch['Infantry-heavy']);
}

// ---------- rally chain optimizer ----------
{
  const def = side({ inf: 60000, cav: 50000, arc: 50000 }, { cap: 170000 });
  // Four heroes with one player each: wave 2 of a double rally has nobody left to bring a skill.
  // That used to return no plan.
  const pool = ['Chenko', 'Amane', 'Saul', 'Gordon'].map(hero => ({ hero, count: 1, level: 5 }));
  const tmpl = { name: 'w', side: side({}), capacity: 90000, limits: null };
  const plans = await optimizeChain({ defender: def, templates: [tmpl, { ...tmpl, reinforceTroops: { inf: 8000, cav: '', arc: 0 } }], heroes: HERO_DB, pool, shared: true, step: 25 });
  assert.ok(plans.length);
  for (const p of plans) {
    const used = p.plan.flatMap(w => w.joiners || []);
    assert.strictEqual(new Set(used).size, used.length, 'each player joins one wave');
    // Reinforcements count, and the saved plan replays to the same result.
    const waves = p.plan.filter(w => !w.skipped).map(w => ({ name: w.name, side: { ...w.side, joiners: w.joiners.map((hero, i) => ({ hero, level: w.level[i], troops: {} })) }, troops: w.split.n, mix: w.mix, reinforceTroops: w.reinforceTroops }));
    const replay = runChain(prepareChain({ defender: def, waves, heroes: HERO_DB }));
    assert.deepStrictEqual([replay.lostA, replay.final], [p.lostA, p.d]);
    assert.ok(!(p.broken && p.draw));
  }
}
console.log('ok: search');
