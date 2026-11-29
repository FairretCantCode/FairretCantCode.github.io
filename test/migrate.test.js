import assert from 'node:assert';
import { fromV1, normalizeJob, defaultJob, newSide, isV1, usableHero, parseFile } from '../js/migrate.js';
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
  const out = fromV1(input), R = out.rally, G = out.garrison;
  assert.deepStrictEqual(input, v1, 'the input is never changed');
  assert.ok(isV1(v1) && !isV1(R) && !isV1({ format: 'kingshot-calc', target: {}, attacker: {} }));
  contains(R.mine, v1.attacker);
  contains(R.enemy, v1.target);
  contains(R.chain, copy(v1.chain));
  contains(R.search, v1.search);
  assert.deepStrictEqual([R.fatigue, R.maxGen, R.tierMode], [true, 4, 'blend']);
  assert.deepStrictEqual([G.fatigue, G.maxGen], [true, 4], 'a new garrison job starts with the same settings');
  assert.deepStrictEqual(out.customHeroes, v1.customHeroes, 'every custom hero is kept, even unusable ones');
  assert.deepStrictEqual([usableHero(v1.customHeroes.Mine), usableHero(v1.customHeroes.Ancient)], [true, false]);
  assert.deepStrictEqual(out.extra, { somethingNew: v1.somethingNew });
  assert.deepStrictEqual(R.mine.leaders.inf, v1.attacker.leaders.inf, 'unknown leader fields (widget, TG) survive');
  assert.ok(R.casualty.type === 'city' && R.chainOpt.waves === 2 && R.search.pool.Chenko);
  // Newer v1 settings are kept too.
  const o2 = fromV1({ ...copy(v1), casualty: { type: 'custom', attDeadPct: 12 }, calib: { dead: 4 }, chainOpt: { waves: 4, shared: false, step: 10 }, tierMode: 'weak' });
  assert.deepStrictEqual([o2.rally.casualty.attDeadPct, o2.rally.calib.dead, o2.rally.chainOpt.waves, o2.rally.tierMode], [12, 4, 4, 'weak']);
  assert.strictEqual(o2.garrison.casualty.attDeadPct, 35, 'the garrison job gets its own casualty settings');
  // Every side has the role of its slot.
  assert.deepStrictEqual([R.mine.role, R.enemy.role, G.mine.role, G.threats[0].side.role, R.chain.waves[0].side.role],
    ['rally', 'garrison', 'garrison', 'rally', 'rally']);
  // The chain fights exactly as before.
  const simple = t => ({ ...t, tiers: { inf: 'T10', cav: 'T9', arc: 'T10' } });
  const fight = (defender, waves) => runChain(prepareChain({ defender: simple(defender), heroes: HERO_DB, waves: waves.map(w => ({ ...w, side: simple(w.side) })) })).final;
  assert.deepStrictEqual(fight(R.enemy, R.chain.waves), fight(v1.target, v1.chain.waves));
  // Pages that upgrade the same save must agree exactly.
  assert.strictEqual(JSON.stringify(fromV1(copy(v1))), JSON.stringify(out));
  // Idempotent, also after saving and loading.
  for (const [n, J] of [['rally', R], ['garrison', G], ['rally', defaultJob('rally')], ['garrison', defaultJob('garrison')]]) {
    assert.deepStrictEqual(normalizeJob(n, J), J);
    assert.deepStrictEqual(normalizeJob(n, copy(normalizeJob(n, copy(J)))), J);
  }
}

// ---------- roles are repaired and gaps filled ----------
{
  const r = defaultJob('rally');
  r.mine.role = 'garrison'; r.enemy.role = undefined;
  const mr = normalizeJob('rally', r);
  assert.deepStrictEqual([mr.mine.role, mr.enemy.role, r.mine.role], ['rally', 'garrison', 'garrison']);
  const g = defaultJob('garrison');
  g.mine.role = 'rally';
  g.threats = [{ id: 't5', name: 'A', side: { role: 'garrison', mystery: 1 } }, { id: 't5', name: 'B' }, { id: '"><img src=x>' }];
  g.chain.waves = [{ side: { role: 'garrison' } }];
  g.active = 'gone';
  const m = normalizeJob('garrison', g);
  assert.strictEqual(m.mine.role, 'garrison');
  assert.ok(m.threats.every(t => t.side.role === 'rally') && m.chain.waves[0].side.role === 'rally');
  assert.strictEqual(m.threats[0].side.mystery, 1);
  const ids = m.threats.map(t => t.id);
  assert.ok(new Set(ids).size === 3 && ids[0] === 't5' && ids.every(id => /^t\d+$/.test(id)));
  assert.ok(ids.every(id => +id.slice(1) < m.nextThreatId), 'new ids are never reused');
  assert.strictEqual(m.active, 't5');
  assert.deepStrictEqual(normalizeJob('garrison', m), m);
  assert.strictEqual(normalizeJob('garrison', { mine: {}, threats: [] }).threats.length, 1);
}
for (const bad of [null, 5, 'x', [], {}, { mine: {} }, { mine: 1, enemy: {} }]) { assert.throws(() => normalizeJob('rally', bad)); assert.throws(() => normalizeJob('garrison', bad)); assert.throws(() => parseFile(bad)); }

// ---------- default values ----------
// newSide takes [attack, lethality, defense, health], while the game (and the screen) list
// Attack, Defense, Lethality, Health. Changing the display order must not change these values.
{
  const d = { rally: defaultJob('rally'), garrison: defaultJob('garrison') };
  const mine = { atk: 290, def: 260, let: 250, hp: 250 }, even = { atk: 250, def: 250, let: 250, hp: 250 };
  for (const t of ['inf', 'cav', 'arc']) {
    assert.deepStrictEqual(d.rally.mine.stats[t], mine); assert.deepStrictEqual(d.garrison.threats[0].side.stats[t], mine);
    assert.deepStrictEqual(d.rally.enemy.stats[t], even); assert.deepStrictEqual(d.garrison.mine.stats[t], even);
  }
  assert.deepStrictEqual(newSide('x', {}, [1, 2, 3, 4], 'rally').stats.cav, { atk: 1, let: 2, def: 3, hp: 4 });
  assert.deepStrictEqual(d.rally.mine.leaderTroops, { inf: 40000, cav: 40000, arc: 40000 });
  assert.deepStrictEqual(d.rally.enemy.leaderTroops, { inf: 30000, cav: 25000, arc: 25000 });
  assert.deepStrictEqual(Object.values(d.rally.mine.leaders).map(l => l.hero), ['Amadeus', 'Petra', 'Marlin']);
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
