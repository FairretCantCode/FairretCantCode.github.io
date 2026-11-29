import assert from 'node:assert';
import { migrate, importState, defaultState, newSide, isV1, STATE_VERSION } from '../js/migrate.js';
import { loadState, saveState, V1_KEY, V2_KEY, BACKUP_KEY } from '../js/storage.js';
import { copyAccount, copySetup, fightSide, patchSide } from '../js/roles.js';
import { HERO_DB } from '../js/heroes-data.js';
import { prepareChain, runChain } from '../js/chain.js';

const copy = o => JSON.parse(JSON.stringify(o));
// Every key and value of `a` is somewhere at the same path in `b` (b may have more).
function contains(b, a, path = '') {
  if (a && typeof a === 'object') {
    assert.ok(b && typeof b === 'object', `missing ${path}`);
    if (Array.isArray(a)) assert.strictEqual(b.length, a.length, path);
    for (const k of Object.keys(a)) contains(b[k], a[k], `${path}.${k}`);
  } else assert.strictEqual(b, a, path);
}

// ---------- a made-up v1 save, shaped like an early export ----------
// It has string stats, no casualty/chainOpt/tierMode, and fields this version doesn't know.
const v1Side = (name, extra = {}) => ({
  name, tiers: { inf: 'T10', cav: 'T9', arc: 'TG5-future' },
  stats: { inf: { atk: '301.5', let: '120', def: '', hp: 99 }, cav: { atk: 1, let: 2, def: 3, hp: 4 }, arc: { atk: 5, let: 6, def: 7, hp: 8 } },
  territory: false, leaderPreset: 'none', leaderOps: { 102: '5' },
  leaders: { inf: { hero: 'Eric', lv: [5, 4, 3], widget: 6, tg: { badge: 3 } }, cav: { hero: '', lv: [5, 5, 5] }, arc: { hero: 'Jaeger', lv: [1, 2, 3] } },
  statMode: 'report', heroOver: { Eric: { exp: 12 } }, heroGear: { inf: { atk: 3 }, cav: {}, arc: {} }, passives: { helga: 2, amadeus: 1 }, cap: '',
  leaderTroops: { inf: 100, cav: 200, arc: 300 }, avgLevel: 10.4,
  joiners: [{ player: 'Player <One>', hero: 'Saul', level: 3, troops: { inf: 1, cav: 2, arc: 3 }, tiers: { inf: 'T11' }, avail: { heroes: ['Saul'], march: 500 }, extra: true }],
  ...extra,
});
const v1 = copy({
  target: v1Side('Target', { territory: true }),
  attacker: v1Side('Me', { entryMode: 'ratio', leaderRatio: { inf: 50, cav: 30, arc: 20 }, leaderMarch: 600, showAvail: true }),
  customHeroes: { Mine: { cls: 'inf', rarity: 'epic', gen: 0, skills: [{ name: 'x', ops: [['101', [1, 2, 3, 4, 5]]], chance: null, q: 'ok', note: '' }] }, Ancient: { atk: 5 } },
  chain: { waves: [{ name: 'W1', side: v1Side(undefined), troops: { inf: 10, cav: 20, arc: 30 }, reinforceTroops: { inf: '', cav: 5, arc: '' }, mix: { inf: { T9: 1 } } }] },
  fatigue: true, maxGen: 4, somethingNew: { a: [1, 2] },
  search: { capacity: 12345, step: 5, limits: { inf: 1, cav: '', arc: 3 }, presets: { current: false, offense: true, defense: false }, useActual: false, pool: { Saul: { count: 7, level: 2 } } },
});

// ---------- v1 → rally job, with nothing lost ----------
{
  const input = copy(v1);
  const s = migrate(input);
  assert.deepStrictEqual(input, v1, 'the input is never changed');
  assert.ok(isV1(v1) && !isV1(s) && s.version === STATE_VERSION && s.mode === 'rally');
  contains(s.rally.mine, v1.attacker);
  contains(s.rally.enemy, v1.target);
  contains(s.rally.chain, copy(v1.chain));
  contains(s.rally.search, v1.search);
  for (const k of ['fatigue', 'maxGen', 'somethingNew']) assert.deepStrictEqual(s[k], v1[k]);
  assert.deepStrictEqual(s.customHeroes, { Mine: v1.customHeroes.Mine });
  assert.deepStrictEqual(s.unusedCustomHeroes, { Ancient: { atk: 5 } }, 'unusable heroes are set aside, not deleted');
  assert.deepStrictEqual(s.rally.mine.leaders.inf, v1.attacker.leaders.inf, 'unknown leader fields (widget, TG) survive');
  assert.strictEqual(s.tierMode, 'blend');
  assert.deepStrictEqual([s.garrison.search.pool.Mine, s.rally.search.pool.Mine], [{ count: 1, level: 5 }, undefined], 'custom heroes are available to the garrison job');
  assert.ok(s.rally.casualty.type === 'city' && s.rally.chainOpt.waves === 2 && s.rally.search.pool.Chenko);
  // Newer v1 settings are kept too.
  const s2 = migrate({ ...copy(v1), casualty: { type: 'custom', attDeadPct: 12 }, calib: { dead: 4 }, chainOpt: { waves: 4, shared: false, step: 10 }, tierMode: 'weak' });
  assert.deepStrictEqual([s2.rally.casualty.attDeadPct, s2.rally.calib.dead, s2.rally.chainOpt.waves, s2.tierMode], [12, 4, 4, 'weak']);
  assert.strictEqual(s2.garrison.casualty.attDeadPct, 35, 'the garrison job gets its own settings');
  // Every side has the role of its slot.
  assert.deepStrictEqual([s.rally.mine.role, s.rally.enemy.role, s.garrison.mine.role, s.garrison.threats[0].side.role, s.rally.chain.waves[0].side.role],
    ['rally', 'garrison', 'garrison', 'rally', 'rally']);
  // The chain fights exactly as before.
  const simple = t => ({ ...t, tiers: { inf: 'T10', cav: 'T9', arc: 'T10' } });
  const fight = (defender, waves) => runChain(prepareChain({ defender: simple(defender), heroes: HERO_DB, waves: waves.map(w => ({ ...w, side: simple(w.side) })) })).final;
  assert.deepStrictEqual(fight(s.rally.enemy, s.rally.chain.waves), fight(v1.target, v1.chain.waves));

  // ---------- idempotent ----------
  const twice = migrate(s);
  assert.deepStrictEqual(twice, s);
  assert.deepStrictEqual(migrate(copy(twice)), s, 'also after saving and loading');
  assert.deepStrictEqual(migrate(defaultState()), defaultState());
}

// ---------- roles are repaired, and gaps filled, in v2 files ----------
{
  const s = defaultState();
  s.rally.mine.role = 'garrison'; s.rally.enemy.role = undefined; s.garrison.mine.role = 'rally';
  s.garrison.threats = [{ id: 't5', name: 'A', side: { role: 'garrison', mystery: 1 } }, { id: 't5', name: 'B' }, { id: '"><img src=x>' }];
  s.garrison.chain.waves = [{ side: { role: 'garrison' } }];
  s.garrison.active = 'gone';
  const m = migrate(s);
  assert.deepStrictEqual([m.rally.mine.role, m.rally.enemy.role, m.garrison.mine.role], ['rally', 'garrison', 'garrison']);
  assert.ok(m.garrison.threats.every(t => t.side.role === 'rally') && m.garrison.chain.waves[0].side.role === 'rally');
  assert.strictEqual(m.garrison.threats[0].side.mystery, 1);
  const ids = m.garrison.threats.map(t => t.id);
  assert.ok(new Set(ids).size === 3 && ids[0] === 't5' && ids.every(id => /^t\d+$/.test(id)));
  assert.ok(ids.every(id => +id.slice(1) < m.garrison.nextThreatId), 'new ids are never reused');
  assert.strictEqual(m.garrison.active, 't5');
  assert.deepStrictEqual(migrate(m), m);
  assert.strictEqual(migrate({ ...defaultState(), garrison: { threats: [] } }).garrison.threats.length, 1);
}
for (const bad of [null, 5, 'x', [], {}, { target: {} }, { rally: {} }]) assert.throws(() => migrate(bad));
assert.throws(() => migrate({ ...defaultState(), version: 99 }), /newer version/);

// ---------- default values ----------
// newSide takes [attack, lethality, defense, health], while the game (and the screen) list
// Attack, Defense, Lethality, Health. Changing the display order must not change these values.
{
  const d = defaultState();
  const mine = { atk: 290, def: 260, let: 250, hp: 250 }, even = { atk: 250, def: 250, let: 250, hp: 250 };
  for (const t of ['inf', 'cav', 'arc']) {
    assert.deepStrictEqual(d.rally.mine.stats[t], mine); assert.deepStrictEqual(d.garrison.threats[0].side.stats[t], mine);
    assert.deepStrictEqual(d.rally.enemy.stats[t], even); assert.deepStrictEqual(d.garrison.mine.stats[t], even);
  }
  assert.deepStrictEqual(newSide('x', {}, [1, 2, 3, 4], 'rally').stats.cav, { atk: 1, let: 2, def: 3, hp: 4 });
  assert.deepStrictEqual(d.rally.mine.leaderTroops, { inf: 40000, cav: 40000, arc: 40000 });
  assert.deepStrictEqual(d.rally.enemy.leaderTroops, { inf: 30000, cav: 25000, arc: 25000 });
  assert.deepStrictEqual(Object.values(d.rally.mine.leaders).map(l => l.hero), ['Amadeus', 'Petra', 'Marlin']);
  assert.notStrictEqual(d.rally.search.pool, d.garrison.search.pool, 'each job has its own pool');
}

// ---------- import ----------
{
  const cur = defaultState();
  cur.garrison.mine.cap = 777; cur.customHeroes = { Keep: v1.customHeroes.Mine, Mine: { ...v1.customHeroes.Mine, cls: 'arc' } };
  const before = copy(cur);
  const out = importState(cur, copy(v1));
  assert.strictEqual(out.garrison.mine.cap, 777, 'a v1 file keeps the current garrison job');
  contains(out.rally.mine, v1.attacker);
  assert.deepStrictEqual([out.customHeroes.Keep.cls, out.customHeroes.Mine.cls], ['inf', 'inf']);
  assert.deepStrictEqual(cur, before);
  const full = defaultState(); full.garrison.mine.cap = 5;
  assert.strictEqual(importState(cur, full).garrison.mine.cap, 5, 'a v2 file replaces both jobs');
  assert.throws(() => importState(cur, { nope: 1 }));
  assert.deepStrictEqual(cur, before);
}

// ---------- saved data is never destroyed ----------
{
  const fake = (init = {}, fail = false) => {
    const m = new Map(Object.entries(init));
    return { m, getItem: k => m.get(k) ?? null, setItem: (k, v) => { if (fail) throw new Error('full'); m.set(k, v); } };
  };
  const raw = JSON.stringify(v1);
  const a = fake({ [V1_KEY]: raw });
  const r = loadState(a);
  assert.ok(r.source === 'v1' && r.canSave && !r.warning);
  saveState(a, r.state);
  assert.strictEqual(a.m.get(V1_KEY), raw, 'the v1 save is left exactly as it was');
  const again = loadState(a);
  assert.strictEqual(again.source, 'v2'); assert.deepStrictEqual(again.state, r.state);
  // A broken v1 save: defaults, a warning, and the original stays.
  for (const broken of ['{not json', '{"target":1}']) {
    const b = fake({ [V1_KEY]: broken });
    const rb = loadState(b); saveState(b, rb.state);
    assert.ok(rb.source === 'default' && rb.warning.includes(V1_KEY) && b.m.get(V1_KEY) === broken);
  }
  // A broken v2 save is backed up before anything can overwrite it, without replacing an earlier backup.
  const c = fake({ [V2_KEY]: 'broken', [V1_KEY]: raw, [BACKUP_KEY]: 'older backup' });
  const rc = loadState(c); saveState(c, rc.state);
  assert.ok(rc.source === 'v1' && rc.canSave && rc.warning);
  assert.strictEqual(c.m.get(BACKUP_KEY), 'older backup'); assert.strictEqual(c.m.get(`${BACKUP_KEY}-2`), 'broken');
  // If the backup fails, saving is turned off.
  assert.strictEqual(loadState(fake({ [V2_KEY]: 'broken' }, true)).canSave, false);
  assert.strictEqual(loadState({ getItem() { throw new Error('blocked'); } }).source, 'default');
}

// ---------- copies between sides ----------
{
  const from = { ...v1Side('From'), role: 'rally', cap: 100 };
  const to = { ...newSide('To', { inf: 1, cav: 1, arc: 1 }, [1, 1, 1, 1], 'garrison'), territory: true, cap: 200, joiners: [{ player: 'x' }] };
  const fromBefore = copy(from), toBefore = copy(to);
  const acc = copyAccount(from, to);
  assert.deepStrictEqual(acc.stats, from.stats); assert.deepStrictEqual(acc.tiers, from.tiers); assert.deepStrictEqual(acc.heroOver, from.heroOver);
  assert.deepStrictEqual([acc.role, acc.territory, acc.cap, acc.name, acc.joiners, acc.leaders], ['garrison', true, 200, 'To', to.joiners, to.leaders]);
  const all = copySetup(from, to, 'garrison');
  assert.deepStrictEqual([all.role, all.territory, all.cap, all.name], ['garrison', true, 200, 'To']);
  assert.deepStrictEqual(all.leaders, from.leaders); assert.strictEqual(all.avgLevel, 10.4);
  const back = copySetup(to, from, 'rally');
  assert.deepStrictEqual([back.role, back.territory, back.cap], ['rally', false, 100]);
  all.leaders.inf.hero = 'changed'; acc.stats.inf.atk = 0;
  assert.deepStrictEqual(from, fromBefore, 'copies are deep'); assert.deepStrictEqual(to, toBefore);
  assert.deepStrictEqual([fightSide(from, 'garrison').role, fightSide({ ...to }, 'rally').territory], ['garrison', false]);
}

// ---------- partial updates (screenshot results) ----------
{
  const base = { ...v1Side('Base'), role: 'garrison' };
  const before = copy(base);
  const out = patchSide(base, {
    role: 'rally',
    stats: { inf: { atk: 400, def: '', let: null, hp: NaN }, cav: undefined, arc: {} },
    troops: { inf: 999, cav: '' },
    leaders: { inf: { hero: 'Zoe', lv: [null, 5], widget: '' }, cav: { tgLevel: 2 } },
    tiers: { inf: 'T11', cav: ' ' },
    joiners: [{ player: '', level: 5 }],
    avgLevel: 10.7, tgBadge: 5,
  });
  assert.deepStrictEqual(base, before);
  assert.strictEqual(out.role, 'garrison', 'the role never changes');
  assert.deepStrictEqual(out.stats.inf, { atk: 400, let: '120', def: '', hp: 99 });
  assert.deepStrictEqual(out.stats.cav, before.stats.cav);
  assert.deepStrictEqual(out.leaderTroops, { inf: 999, cav: 200, arc: 300 });
  assert.deepStrictEqual(out.leaders.inf, { hero: 'Zoe', lv: [5, 5, 3], widget: 6, tg: { badge: 3 } });
  assert.deepStrictEqual(out.leaders.cav, { hero: '', lv: [5, 5, 5], tgLevel: 2 });
  assert.deepStrictEqual(out.tiers, { inf: 'T11', cav: 'T9', arc: 'TG5-future' });
  assert.deepStrictEqual(out.joiners[0], { ...before.joiners[0], level: 5 });
  assert.deepStrictEqual([out.avgLevel, out.tgBadge], [10.7, 5]);
  assert.deepStrictEqual(patchSide(base, {}), base); assert.deepStrictEqual(patchSide(base, null), base);
  assert.strictEqual(patchSide(base, { leaders: { inf: { widget: 0 } } }).leaders.inf.widget, 0, 'zero is a value, not a blank');
  patchSide(base, JSON.parse('{"__proto__":{"polluted":1},"stats":{"__proto__":{"polluted":1}}}'));
  assert.strictEqual({}.polluted, undefined);
}
console.log('ok: migrate');
