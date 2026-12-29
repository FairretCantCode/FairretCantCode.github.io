import assert from 'node:assert';
import { HERO_DB } from '../js/heroes-data.js';
import {
  TYPES, STAT_KEYS, STAT_NAMES, TROOP_TIERS, TIER_NAMES, tierStats, canonTier, parseTier, tierId, levelId,
  tierRank, tierLabel, resolveLevel, tgSkill,
} from '../js/db.js';
import { tierMix, perTroopStats, prepareSide, simulate, defPerTroop, attPerTroop } from '../js/engine.js';
import { mixFromAlloc } from '../js/army.js';
import { prepareChain, runChain } from '../js/chain.js';
import { migrateSide, pickedTier, tierPicker, tierTable, tgSkillTable } from '../js/ui-troops.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);
const rngFrom = seed => () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const st = v => ({ atk: v, let: v, def: v, hp: v });
const troops = (inf = 0, cav = 0, arc = 0) => ({ inf, cav, arc });
const side = (n, tier, extra = {}) => ({
  tiers: { inf: tier, cav: tier, arc: tier }, stats: { inf: st(250), cav: st(250), arc: st(250) },
  leaderPreset: 'none', leaderOps: {}, leaders: {}, joiners: [], leaderTroops: n, ...extra,
});
const prep = (...a) => prepareSide(side(...a), HERO_DB);

// ---- ids: old ids are aliases with the same stats as before ----
const OLD = {
  'T10.1': [491, 1473, 1473, 491, 1964, 368], 'T10.2': [515, 1546, 1546, 515, 2062, 387],
  'T10.3': [541, 1624, 1624, 541, 2165, 406], 'T10.4': [568, 1705, 1705, 568, 2273, 426],
  'T10.5': [597, 1790, 1790, 597, 2387, 448],
  T6: [243, 730, 730, 243, 974, 183], T9: [400, 1200, 1200, 400, 1600, 300],
  T10: [472, 1416, 1416, 472, 1888, 354], T11: [566, 1699, 1699, 566, 2266, 390],
};
for (const [id, v] of Object.entries(OLD)) {
  const s = tierStats(id);
  assert.deepStrictEqual([s.inf.atk, s.inf.hp, s.cav.atk, s.cav.hp, s.arc.atk, s.arc.hp], v, id);
}
assert.strictEqual(canonTier('T10.3'), 'T10-TG3');
assert.strictEqual(canonTier('L10.0-TG2'), 'L10-TG2');
assert.strictEqual(canonTier('L10.3'), 'L10.3');            // an average level, not T10 at TG3
assert.strictEqual(parseTier('L10.3').tg, 0);
for (const bad of ['T10.6', 'T8.4', 'T12', 'T0', 'T10-TG9', 'L12', 'L0.5', '', null, undefined, 'junk']) assert.strictEqual(canonTier(bad), null, String(bad));
assert.strictEqual(TIER_NAMES.length, 99);
assert.deepStrictEqual([...TIER_NAMES].sort((a, b) => tierRank(a) - tierRank(b)), TIER_NAMES);
assert.ok(tierRank('T11') > tierRank('T10-TG5'));           // tier first, then TG
assert.ok(tierRank('L8.4') > tierRank('T8-TG8') && tierRank('L8.4') < tierRank('T9'));
assert.strictEqual(tierRank('T10.5'), tierRank('T10-TG5'));
assert.notStrictEqual(tierLabel('T10-TG1'), tierLabel('L10.1'));

// ---- grades: anything calculated is tagged ----
assert.strictEqual(TROOP_TIERS.T7.inf.atk, 287); assert.strictEqual(TROOP_TIERS.T7.conf, 'probable');
assert.strictEqual(TROOP_TIERS.T10.conf, 'confirmed'); assert.strictEqual(TROOP_TIERS['T10-TG5'].conf, 'confirmed');
assert.strictEqual(TROOP_TIERS['T11-TG5'].conf, 'derived'); assert.strictEqual(TROOP_TIERS['T11-TG5'].inf.atk, 716);
assert.strictEqual(TROOP_TIERS['T10-TG8'].conf, 'derived'); assert.ok(/no stated basis/.test(TROOP_TIERS['T10-TG8'].note));

// ---- average levels from battle reports ----
for (const [level, tg] of [[5.7, null], [6.8, null], [7.1, ''], [8.4, null], [10, 2]]) {
  const r = resolveLevel({ level, tg });
  assert.ok(r.ok && r.approx, JSON.stringify(r)); assert.strictEqual(canonTier(r.id), r.id);
}
const l84 = resolveLevel({ level: 8.4, tg: null });
assert.strictEqual(l84.id, 'L8.4'); assert.strictEqual(l84.conf, 'approx');
for (const t of TYPES) for (const k of ['atk', 'hp']) close(l84.stats[t][k], 0.6 * TROOP_TIERS.T8[t][k] + 0.4 * TROOP_TIERS.T9[t][k]);
assert.strictEqual(resolveLevel({ level: 10, tg: 2 }).stats.inf.atk, TROOP_TIERS['T10-TG2'].inf.atk);
for (const bad of [{ level: 11.2 }, { level: 0.4 }, { level: '' }, { level: null }, { level: 9, tg: 9 }, { level: 9, tg: 2.5 }, {}]) {
  const r = resolveLevel(bad);
  assert.ok(r.unsupported && !r.ok && r.reason && !r.id && !r.stats, JSON.stringify(bad));
}
assert.throws(() => perTroopStats(side(troops(1), 'L12.3')), /No sourced stats/);

// ---- ids in tierMix / mixFromAlloc / saved mixes / batches ----
{
  const s = side(troops(30000), 'T10.3', { joiners: [{ troops: troops(10000), tiers: { inf: 'T10-TG3' } }, { troops: troops(5000), tiers: { inf: 'L8.4' } }] });
  assert.deepStrictEqual(tierMix(s).inf, { 'T10-TG3': 40000, 'L8.4': 5000 });
  assert.deepStrictEqual(mixFromAlloc([troops(1), troops(2), troops(3)], s).inf, { 'T10-TG3': 3, 'L8.4': 3 });
  const saved = perTroopStats(s, { inf: { 'T10.3': 3, 'T10-TG3': 1 }, cav: {}, arc: {} });
  assert.deepStrictEqual(saved.inf.mix, { 'T10-TG3': 1 });
  // an average level is one batch, placed by its number
  const A = prepareSide(s, HERO_DB), D = prep(troops(10000), 'T10');
  assert.deepStrictEqual(simulate(A, D, { tierMode: 'strong' }).remainingTiers[0].inf.map(b => b.tier), ['T10-TG3', 'L8.4']);
  assert.deepStrictEqual(simulate(A, D, { tierMode: 'weak' }).remainingTiers[0].inf.map(b => b.tier), ['L8.4', 'T10-TG3']);
  const one = prep(troops(20000, 10000), 'L8.4');
  const r = ['blend', 'strong', 'weak'].map(tierMode => simulate(one, D, { tierMode }));
  assert.deepStrictEqual(r[1].lost, r[0].lost); assert.deepStrictEqual(r[2].lost, r[0].lost);
  // chain wave with an old saved mix
  const chain = m => runChain(prepareChain({ defender: side(troops(20000), 'T10'), heroes: HERO_DB, waves: [{ name: 'w', side: s, troops: troops(45000), mix: { inf: m, cav: {}, arc: {} } }] }));
  assert.strictEqual(chain({ 'T10.3': 45000 }).lostA, chain({ 'T10-TG3': 45000 }).lostA);
}

// ---- TG skill effect, first-round damage (no ceil) ----
const firstHit = (A, D, opts = {}) => simulate(A, D, { maxRounds: 1, log: true, ...opts }).history[0].hits;
const hitOf = (hits, s, from) => hits.filter(h => h.side === s && h.from === from).reduce((a, h) => a + h.dmg, 0);
const only = t => troops(...TYPES.map(x => x === t ? 20000 : 0));
const OUT = { cav: { 3: 1.1, 4: 1.1, 5: 1.15, 7: 1.15, 8: 1.15 }, arc: { 3: 1.1, 4: 1.1, 5: 1.15, 7: 1.15, 8: 1.225 } };
const IN = { inf: { 3: 0.91, 4: 0.91, 5: 0.865, 7: 0.865, 8: 0.8275 }, cav: { 8: 0.95 } };
for (const t of TYPES) for (const tg of [0, 1, 2, 3, 4, 5, 7, 8]) {
  const id = tierId(10, tg);
  const on = prep(only(t), id), off = prep(only(t), id, { tgSkills: false }), foe = prep(only('cav'), 'T10');
  const hOn = firstHit(on, foe), hOff = firstHit(off, foe);
  // dealt; TG8 archers also get +4 points of Attack
  const plusAtk = tg === 8 && t === 'arc' ? 3.54 / 3.5 : 1;
  close(hitOf(hOn, 0, t) / hitOf(hOff, 0, t), (OUT[t]?.[tg] || 1) * plusAtk);
  // taken: the cut is on the troop being hit; TG8 infantry also get +4 points of Defense
  const plusDef = tg === 8 && t === 'inf' ? 3.54 / 3.5 : 1;
  close(hitOf(hOn, 1, 'cav') / hitOf(hOff, 1, 'cav'), (IN[t]?.[tg] || 1) / plusDef);
}
// infantry's cut must not reduce what infantry deals
close(hitOf(firstHit(prep(only('inf'), 'T10-TG5'), prep(only('inf'), 'T10')), 0, 'inf'),
  hitOf(firstHit(prep(only('inf'), 'T10-TG5', { tgSkills: false }), prep(only('inf'), 'T10')), 0, 'inf'));

// ---- partial coverage ----
{
  const mixed = extra => side(troops(0, 0, 10000), 'T10-TG5', { joiners: [{ troops: troops(0, 0, 30000), tiers: { arc: 'T10' } }], ...extra });
  const A = prepareSide(mixed(), HERO_DB), Aoff = prepareSide(mixed({ tgSkills: false }), HERO_DB), D = prep(only('cav'), 'T10');
  close(hitOf(firstHit(A, D), 0, 'arc') / hitOf(firstHit(Aoff, D), 0, 'arc'), 1 + 0.25 * 0.15);          // blend: 25% have it
  close(hitOf(firstHit(A, D, { tierMode: 'strong' }), 0, 'arc') / hitOf(firstHit(Aoff, D, { tierMode: 'strong' }), 0, 'arc'), 1.15); // TG5 batch in front
  close(hitOf(firstHit(A, D, { tierMode: 'weak' }), 0, 'arc') / hitOf(firstHit(Aoff, D, { tierMode: 'weak' }), 0, 'arc'), 1);         // T10 batch in front
}

// ---- expected = mean of many seeded MC rounds (bypass and volley included) ----
{
  const all = troops(20000, 20000, 20000);
  const A = prep(all, 'T10-TG8'), D = prepareSide(side(all, 'T10-TG5', { joiners: [{ troops: troops(20000), tiers: { inf: 'T10' } }] }), HERO_DB);
  for (const tierMode of ['blend', 'strong', 'weak']) {
    const exp = firstHit(A, D, { tierMode }), rng = rngFrom(42), N = 40000, mean = {};
    for (let i = 0; i < N; i++) for (const h of firstHit(A, D, { tierMode, mode: 'mc', rng })) mean[h.side + h.from] = (mean[h.side + h.from] || 0) + h.dmg / N;
    for (const s of [0, 1]) for (const t of TYPES) {
      const e = hitOf(exp, s, t);
      assert.ok(Math.abs(mean[s + t] - e) / e < 0.02, `${tierMode} ${s} ${t}: ${mean[s + t]} vs ${e}`);
    }
  }
}

// ---- regression: numbers from the baseline commit (fede3e5), no TG3+ troops and no widgets ----
// They were recorded when Marlin's Rumhead counted as active 20% of the time (now 36%, because it
// lasts 2 turns), Petra's Evil Eye was rolled once a round (now for each hit), and T6 cavalry had the
// bypass (now T7+, see troop-skills.test.js). The old rules are put back here, so this still tests the fight and not hero data.
{
  const OLD = structuredClone(HERO_DB);
  OLD.Marlin.skills[1].chance = 0.2;
  delete OLD.Petra.skills[0].hit;
  const row = (atk, let_, def, hp) => ({ atk, let: let_, def, hp });
  const mk = (n, tiers, trio, extra = {}) => ({
    tiers, stats: { inf: row(290, 250, 260, 250), cav: row(270, 240, 250, 245), arc: row(300, 260, 240, 235) },
    leaderPreset: 'none', leaderOps: {}, leaderTroops: n, statMode: 'report',
    leaders: { inf: { hero: trio[0], lv: [5, 5, 5] }, cav: { hero: trio[1], lv: [5, 4, 3] }, arc: { hero: trio[2], lv: [5, 5, 5] } },
    joiners: [{ hero: 'Chenko', level: 5, troops: troops(5000, 4000, 6000), tiers: { inf: 'T9', arc: 'T11' } }], ...extra,
  });
  const GOLD = [
    ['T10.1', 'blend', 'expected', 'defender', 29, 90000, 79987], ['T10.1', 'blend', 'mc', 'defender', 29, 90000, 91258],
    ['T10.1', 'strong', 'expected', 'defender', 34, 90000, 74593], ['T10.1', 'strong', 'mc', 'defender', 32, 90000, 75744],
    ['T10.1', 'weak', 'expected', 'defender', 30, 90000, 76525], ['T10.1', 'weak', 'mc', 'defender', 30, 90000, 86493],
    ['T10.2', 'blend', 'expected', 'defender', 30, 90000, 83279], ['T10.2', 'blend', 'mc', 'defender', 29, 90000, 92464],
    ['T10.2', 'strong', 'expected', 'defender', 35, 90000, 77814], ['T10.2', 'strong', 'mc', 'defender', 33, 90000, 80298],
    ['T10.2', 'weak', 'expected', 'defender', 31, 90000, 79502], ['T10.2', 'weak', 'mc', 'defender', 31, 90000, 88374],
    ['T11', 'blend', 'expected', 'defender', 32, 90000, 106491], ['T11', 'blend', 'mc', 'defender', 33, 90000, 99975],
    ['T11', 'strong', 'expected', 'defender', 37, 90000, 84508], ['T11', 'strong', 'mc', 'defender', 36, 90000, 85177],
    ['T11', 'weak', 'expected', 'defender', 33, 90000, 85539], ['T11', 'weak', 'mc', 'defender', 35, 90000, 95264],
  ];
  for (const [mid, tierMode, mode, ...want] of GOLD) {
    const a = mk(troops(30000, 20000, 25000), { inf: mid, cav: 'T10', arc: 'T10.2' }, ['Amadeus', 'Petra', 'Marlin'], { statMode: 'build', passives: { helga: 3, amadeus: 2 } });
    const d = mk(troops(60000, 60000, 60000), { inf: 'T10', cav: 'T6', arc: 'T10.1' }, ['Eric', 'Hilde', 'Jaeger'], { territory: true, leaderPreset: 'defense' });
    const old = x => { const p = prepareSide(x, OLD); for (const t of TYPES) for (const part of p.pt[t].tiers) part.skilled = 1; return p; };
    const run = (x, y) => { const r = simulate(old(x), old(y), { tierMode, mode, rng: rngFrom(7), fatigue: true }); return [r.winner, r.rounds, ...r.lost]; };
    assert.deepStrictEqual(run(a, d), want, `${mid} ${tierMode} ${mode}`);
    // a migrated save (widget 0, roles set, ids upgraded) gives the same result
    assert.deepStrictEqual(run(migrateSide(structuredClone(a), 'rally'), migrateSide(structuredClone(d), 'garrison')), want, `migrated ${mid} ${tierMode} ${mode}`);
  }
}

// ---- picker, database tables, stat order and app defaults ----
assert.deepStrictEqual(pickedTier({ tier: '' }, 'T10'), { ok: true, id: '' });
assert.strictEqual(pickedTier({ tier: '11', tg: '4' }, '').id, 'T11-TG4');
assert.strictEqual(pickedTier({ tier: 'avg', level: '8.4', tg: '0' }, 'T10').id, 'L8.4');
assert.ok(pickedTier({ tier: 'avg', level: '12' }, '').unsupported);
assert.ok(/value="10" selected/.test(tierPicker('a.tiers.inf', 'T10.3', { key: 'a' })) && /value="3" selected/.test(tierPicker('a.tiers.inf', 'T10.3', { key: 'a' })));
assert.ok(/approx/.test(tierPicker('a.tiers.inf', levelId(8.4), { key: 'a' })) && /derived/.test(tierPicker('a.tiers.inf', 'T10-TG8', { key: 'a' })));
assert.ok(/derived/.test(tierTable()) && /Unyielding Shield/.test(tgSkillTable()));
assert.strictEqual(tgSkill('inf', 2), null);
assert.deepStrictEqual(STAT_KEYS.map(k => STAT_NAMES[k]), ['Attack', 'Defense', 'Lethality', 'Health']);
assert.deepStrictEqual(TYPES, ['inf', 'cav', 'arc']);
close(attPerTroop(100, 100, 50), 30); close(defPerTroop(100, 100, 50), 30);
{
  // Real defaults (js/migrate.js). stat()'s positional order isn't the display order.
  const { defaultJob } = await import('../js/migrate.js');
  const { mine, enemy } = defaultJob('rally');
  for (const t of TYPES) {
    assert.deepStrictEqual(mine.stats[t], { atk: 290, let: 250, def: 260, hp: 250 });
    assert.deepStrictEqual(enemy.stats[t], { atk: 250, let: 250, def: 250, hp: 250 });
    assert.strictEqual(mine.leaders[t].widget, 0);
  }
  assert.strictEqual(mine.role, 'rally'); assert.strictEqual(enemy.role, 'garrison');
  assert.strictEqual(defaultJob('garrison').mine.role, 'garrison');
}
console.log('ok: truegold (ids, stats, average levels, TG skills, baseline regression, stat order)');
