import assert from 'node:assert';
import { HERO_DB } from '../js/heroes-data.js';
import { LEADER_PRESETS } from '../js/db.js';
import { prepareSide } from '../js/engine.js';
import { presetAllowed, presetFitsRole, presetOptions, presetWarning, presetGen, trioAllowed, PRESET_ROLE } from '../js/presets.js';
import { searchSide, searchRallies } from '../js/solver.js';
import { rallyScenario, threatScenario } from '../js/scenarios.js';
import { optimizeChain } from '../js/chainopt.js';
import { fromV1, normalizeJob, defaultJob } from '../js/migrate.js';

// Every preset has a role, so a new preset can't be offered to both by accident.
for (const id of Object.keys(LEADER_PRESETS)) if (id !== 'none') assert.ok(PRESET_ROLE[id], `${id} needs a role in presets.js`);
// The totals themselves are unchanged.
assert.deepStrictEqual(LEADER_PRESETS.offense.ops, { 101: 40, 102: 145, 211: 25, 111: 25, 203: 18 });
assert.deepStrictEqual(LEADER_PRESETS.defense.ops, { 102: 84.5, 111: 40, 112: 25, 113: 80, 202: 20, 203: 18 });

// ---------- the helper: role and generation ----------
assert.deepStrictEqual(['none', 'offense', 'defense'].map(p => presetAllowed(p, 'rally')), [true, true, false]);
assert.deepStrictEqual(['none', 'offense', 'defense'].map(p => presetAllowed(p, 'garrison')), [true, false, true]);
assert.ok(presetFitsRole(undefined, 'rally') && presetFitsRole('from-the-future', 'garrison'));
assert.strictEqual(presetGen('offense'), 3);
assert.ok(!presetAllowed('offense', 'rally', { maxGen: 2 }) && presetAllowed('offense', 'rally', { maxGen: 3 }) && presetAllowed('none', 'rally', { maxGen: 1 }));
assert.ok(!presetAllowed('defense', 'rally', { maxGen: 6 }), 'a high generation doesn\'t override the role');
// "current" follows the side's own preset. The generation doesn't hide the user's own pick.
assert.ok(!trioAllowed('current', { leaderPreset: 'defense' }, 'rally') && trioAllowed('current', { leaderPreset: 'defense' }, 'garrison', { maxGen: 1 }));
assert.ok(trioAllowed('current', { leaderPreset: 'none' }, 'rally') && !trioAllowed('offense', {}, 'garrison'));
// The dropdown offers what fits, and keeps a saved mismatch visible and labelled.
assert.deepStrictEqual(presetOptions('rally', 'none').map(o => o[0]), ['none', 'offense']);
assert.deepStrictEqual(presetOptions('garrison', 'none').map(o => o[0]), ['none', 'defense']);
const kept = presetOptions('rally', 'defense');
assert.deepStrictEqual(kept.map(o => o[0]), ['none', 'offense', 'defense']);
assert.match(kept[2][1], /garrison only: overstated/);
assert.match(presetOptions('rally', 'offense', { maxGen: 1 }).at(-1)[1], /above server gen/);
assert.match(presetWarning({ leaderPreset: 'defense' }, 'rally'), /when defending.*overstated/);
assert.match(presetWarning({ leaderPreset: 'offense' }, 'garrison'), /leading a rally.*overstated/);
for (const [p, r] of [['offense', 'rally'], ['defense', 'garrison'], ['none', 'rally']]) assert.strictEqual(presetWarning({ leaderPreset: p }, r), '');

// ---------- searches ----------
const st = v => ({ atk: v, let: v, def: v, hp: v });
const side = (leaderPreset, troops = { inf: 0, cav: 0, arc: 0 }) => ({
  tiers: { inf: 'T10', cav: 'T10', arc: 'T10' }, stats: { inf: st(250), cav: st(250), arc: st(250) },
  leaderPreset, leaderOps: {}, leaderTroops: troops, joiners: [], leaders: {},
});
const foe = prepareSide(side('none', { inf: 20000, cav: 20000, arc: 20000 }), HERO_DB);
const common = { heroes: HERO_DB, pool: [{ hero: 'Saul', count: 4, level: 5 }], capacity: 60000, step: 25, presets: ['current', 'offense', 'defense'], mcRuns: 0 };
for (const [role, scenario, own, wrong] of [
  ['rally', rallyScenario(foe), 'offense', 'defense'],
  ['garrison', threatScenario([{ name: 'a', P: foe }]), 'defense', 'offense'],
]) {
  const plain = await searchSide({ ...common, side: side('none'), scenario });
  assert.deepStrictEqual(new Set(plain.results.map(e => e.preset)).has(wrong), false, role);
  assert.deepStrictEqual(plain.excluded, [wrong]);
  // "Current" is a mismatched preset: it's left out too.
  const bad = await searchSide({ ...common, side: side(wrong), scenario });
  assert.deepStrictEqual(bad.excluded.sort(), ['current', wrong].sort());
  assert.ok(bad.results.length && bad.results.every(e => e.preset === own));
  assert.ok(Object.values(bad.bestByArch).every(e => e.preset === own));
  // Nothing left to rank.
  const none = await searchSide({ ...common, side: side(wrong), scenario, presets: ['current', wrong] });
  assert.deepStrictEqual([none.results, none.excluded.length], [[], 2]);
  // "Current" and the same preset are one trio, so they aren't tested twice.
  const dup = await searchSide({ ...common, side: side(own), scenario });
  assert.strictEqual(new Set(dup.results.map(e => e.preset)).size, 1);
}
assert.deepStrictEqual((await searchRallies({ ...common, attacker: side('none'), defenderPrepared: foe, opts: {} })).excluded, ['defense'], 'the older function is covered too');
// Chain optimizer: says which wave it is instead of ranking it.
const tmpl = (name, preset) => ({ name, side: side(preset), capacity: 30000, limits: null });
const chain = templates => optimizeChain({ defender: side('none', { inf: 9000, cav: 9000, arc: 9000 }), templates, heroes: HERO_DB, pool: common.pool, step: 25 });
await assert.rejects(chain([tmpl('First', 'offense'), tmpl('Second', 'defense')]), /^Error: Second: .*overstated/);
assert.ok((await chain([tmpl('First', 'offense')])).length);

// ---------- saved files keep their choice ----------
{
  const d = { rally: defaultJob('rally'), garrison: defaultJob('garrison') };
  const v1 = { target: { ...d.rally.enemy, leaderPreset: 'offense' }, attacker: { ...d.rally.mine, leaderPreset: 'defense' },
    search: { presets: { current: true, offense: false, defense: true } },
    chain: { waves: [{ name: 'W', side: { ...d.rally.mine, leaderPreset: 'defense' }, troops: { inf: 1, cav: 1, arc: 1 } }] } };
  const m = fromV1(JSON.parse(JSON.stringify(v1)));
  assert.deepStrictEqual([m.rally.mine.leaderPreset, m.rally.enemy.leaderPreset, m.rally.chain.waves[0].side.leaderPreset], ['defense', 'offense', 'defense']);
  assert.strictEqual(m.rally.search.presets.defense, true);
  assert.deepStrictEqual(normalizeJob('rally', m.rally), m.rally);
  for (const s of [m.rally.mine, m.rally.enemy, m.rally.chain.waves[0].side]) assert.ok(presetWarning(s, s.role));
}

// ---------- merging with feat/truegold-widgets ----------
{
  // Old leaders keep their missing widget level, so upgradeSide can convert them exactly once.
  // New sides start at 0 and are left alone.
  const d = { rally: defaultJob('rally'), garrison: defaultJob('garrison') };
  for (const s of [d.rally.mine, d.rally.enemy, d.garrison.mine, d.garrison.threats[0].side]) {
    assert.ok(Object.values(s.leaders).every(l => l.widget === 0));
    assert.deepStrictEqual([s.tgSkills, s.widgetNotInReport], [true, false]);
  }
  const old = JSON.parse(JSON.stringify({ target: d.rally.enemy, attacker: d.rally.mine, chain: { waves: [{ side: { leaderTroops: {} } }] } }));
  for (const s of [old.target, old.attacker]) for (const l of Object.values(s.leaders)) delete l.widget;
  const { upgradeSide } = await import('../js/side-upgrade.js');
  const m = fromV1(old);
  if (/role = role/.test(upgradeSide.toString()) && !/widget/.test(upgradeSide.toString())) {
    assert.ok(Object.values(m.rally.mine.leaders).every(l => !('widget' in l)), 'the base version leaves old leaders as they are');
  }
  // A wave with no saved leaders must not gain the default trio.
  assert.ok(Object.values(m.rally.chain.waves[0].side.leaders).every(l => l.hero === ''));
}
console.log('ok: presets');
