// Cavalry bypass (20%) and archer volley (10%) only work for T7 troops and higher.
import assert from 'node:assert';
import { HERO_DB } from '../js/heroes-data.js';
import { troopSkillShare } from '../js/db.js';
import { newSide } from '../js/migrate.js';
import { fightSide } from '../js/roles.js';
import { prepareSide, simulate, runRng } from '../js/engine.js';

const N = { inf: 40000, cav: 30000, arc: 30000 };
const none = Object.fromEntries(['inf', 'cav', 'arc'].map(t => [t, { hero: '', lv: [5, 5, 5], widget: 0 }]));
const side = (role, id, mix) => prepareSide(fightSide({ ...newSide('x', N, [300, 300, 300, 300], role), leaders: none, tiers: { inf: id, cav: id, arc: id } }, role), HERO_DB, undefined, mix);
// First round, my hits: { 'cav>arc': damage, ... }
const first = (me, opts = {}) => {
  const out = {};
  for (const h of simulate(me, side('garrison', 'T10'), { log: true, ...opts }).history[0].hits) if (h.side === 0) out[`${h.from}>${h.to}`] = h.dmg;
  return out;
};
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9 * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);

assert.deepStrictEqual(['T1', 'T6', 'T6-TG8', 'T7', 'T10-TG3', 'T10.3', 'T11', 'L6', 'L6.5', 'L7', 'L8.7'].map(troopSkillShare), [0, 0, 0, 1, 1, 1, 1, 0, 0.5, 1, 1]);
for (const [id, share] of [['T1', 0], ['T6', 0], ['L6.5', 0.5], ['T7', 1], ['T10', 1], ['T11', 1]]) {
  const me = side('rally', id), hits = first(me), bare = first({ ...me, pt: { ...me.pt, cav: { ...me.pt.cav, tiers: [{ ...me.pt.cav.tiers[0], skilled: 0 }] }, arc: { ...me.pt.arc, tiers: [{ ...me.pt.arc.tiers[0], skilled: 0 }] } } });
  assert.strictEqual('cav>arc' in hits, share > 0, id);
  near(hits['cav>inf'], bare['cav>inf'] * (1 - 0.2 * share));
  near(hits['arc>inf'], bare['arc>inf'] * (1 + 0.1 * share));
}
// Random fights: never below T7, and at the full rates from T7 on
for (const [id, on] of [['T6', false], ['T7', true]]) {
  const me = side('rally', id), one = first(side('rally', id))['arc>inf'] / (on ? 1.1 : 1);
  let past = 0, twice = 0;
  for (let i = 0; i < 2000; i++) {
    const h = first(me, { mode: 'mc', rng: runRng(3, i), maxRounds: 1 });
    if (h['cav>arc']) { past++; assert.ok(!h['cav>inf']); }
    if (h['arc>inf'] > one * 1.5) twice++;
  }
  if (!on) assert.deepStrictEqual([past, twice], [0, 0]);
  else assert.ok(Math.abs(past / 2000 - 0.2) < 0.03 && Math.abs(twice / 2000 - 0.1) < 0.03, `${past} ${twice}`);
}
// Mixed tiers: blended squads use the T7+ share. In batches it's the batch in front.
{
  const half = { T6: 15000, T10: 15000 }, me = side('rally', 'T10', { inf: { T10: 1 }, cav: half, arc: half });
  const h = first(me), full = first(side('rally', 'T10', { inf: { T10: 1 }, cav: { T7: 1 }, arc: { T7: 1 } }));
  assert.ok(h['cav>arc'] > 0 && h['cav>arc'] / h['cav>inf'] < full['cav>arc'] / full['cav>inf']);
  near((h['cav>arc'] / h['cav>inf']) / (full['cav>arc'] / full['cav>inf']), (0.1 / 0.9) / (0.2 / 0.8));
  assert.ok('cav>arc' in first(me, { tierMode: 'strong' }) && !('cav>arc' in first(me, { tierMode: 'weak' })));
}
console.log('ok: bypass and volley from T7 on');
