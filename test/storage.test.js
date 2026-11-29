// js/storage.js on its own: several stores (windows) on one fake storage.
import assert from 'node:assert';
import { openStore, withLock, mergeItems, parseItems, parseJob, revOf, KEYS, V1_KEY } from '../js/storage.js';
import { defaultJob, parseFile, VERSION } from '../js/migrate.js';
import { sharedStorage, fakeLocks } from './helpers/dom.js';

const copy = o => JSON.parse(JSON.stringify(o));
const hero = v => ({ cls: 'inf', rarity: 'epic', gen: 0, skills: [{ name: 'x', ops: [['101', [v, v, v, v, v]]], chance: null, q: 'ok', note: '' }] });
const d = { rally: defaultJob('rally'), garrison: defaultJob('garrison') };
const v1 = copy({
  target: d.rally.enemy, attacker: { ...d.rally.mine, cap: 123 }, chain: { waves: [] }, search: d.rally.search,
  customHeroes: { Old: hero(1), Broken: { atk: 1 } }, fatigue: true, maxGen: 4, tierMode: 'weak', somethingNew: [1],
});
const V1 = JSON.stringify(v1);
let clock = 1000;
const open = (S, name, id, now = () => ++clock) => {
  const store = openStore({ storage: S ? S.view({ id, emit() {} }) : null, name, pageId: id, now });
  const started = store.start();
  return { store, job: started.job, started };
};
const savedJob = (S, name) => JSON.parse(S.map.get(KEYS[name])).job;

// ---------- both pages save in turns, and nothing is lost ----------
{
  const S = sharedStorage();
  const r = open(S, 'rally', 'R'), g = open(S, 'garrison', 'G');
  for (let i = 1; i <= 5; i++) {
    r.job.mine.cap = i; g.job.mine.cap = i * 100;
    assert.strictEqual(r.store.saveJob(r.job).status, 'saved');
    assert.strictEqual(g.store.saveJob(g.job).status, 'saved');
    assert.strictEqual(g.store.saveJob(g.job).status, 'unchanged');
  }
  assert.deepStrictEqual([savedJob(S, 'rally').mine.cap, savedJob(S, 'garrison').mine.cap], [5, 500]);
  for (const w of S.writes) assert.strictEqual(w.key, w.page === 'R' ? KEYS.rally : KEYS.garrison, 'each page only writes its own job');
}

// ---------- both pages upgrade the old save at the same moment ----------
{
  const S = sharedStorage({ [V1_KEY]: V1 });
  // All pages load before any of them saves, including two windows of one job.
  const pages = [open(S, 'rally', 'R1'), open(S, 'garrison', 'G1'), open(S, 'rally', 'R2'), open(S, 'garrison', 'G2')];
  assert.ok(pages.every(p => p.started.isNew && p.started.source === 'v1'));
  for (const p of [...pages].reverse()) {
    assert.strictEqual(p.store.saveJob(p.job).status, 'saved', 'the same first save isn\'t a conflict');
    assert.ok(['saved', 'unchanged'].includes(p.store.saveShared().status));
  }
  assert.strictEqual(savedJob(S, 'rally').mine.cap, 123);
  assert.deepStrictEqual(['rally', 'garrison'].map(n => [savedJob(S, n).maxGen, savedJob(S, n).tierMode, savedJob(S, n).fatigue]), [[4, 'weak', true], [4, 'weak', true]]);
  assert.strictEqual(S.map.get(V1_KEY), V1);
  assert.ok(!S.writes.some(w => w.key === V1_KEY), 'the old save is never written');
  assert.deepStrictEqual(Object.keys(pages[0].store.heroes()), ['Old'], 'unusable heroes are hidden');
  assert.ok('hero:Broken' in parseItems(S.map.get(KEYS.shared)) && 'extra:somethingNew' in parseItems(S.map.get(KEYS.shared)), 'but kept');
  // It only happens once: later changes to the old save don't come back.
  S.map.set(V1_KEY, JSON.stringify({ ...v1, attacker: { ...v1.attacker, cap: 9 }, customHeroes: { Late: hero(1) } }));
  const later = open(S, 'rally', 'R3');
  assert.deepStrictEqual([later.started.source, later.job.mine.cap, Object.keys(later.store.heroes())], ['saved', 123, ['Old']]);
}
// Open Rally, delete an old hero, and only then open Garrison for the first time: it stays deleted.
{
  const S = sharedStorage({ [V1_KEY]: V1 });
  const r = open(S, 'rally', 'R');
  r.store.saveJob(r.job); r.store.saveShared();
  r.store.deleteHero('Old'); r.store.saveShared();
  const g = open(S, 'garrison', 'G');
  assert.strictEqual(g.started.source, 'v1');
  g.store.saveJob(g.job); g.store.saveShared();
  assert.deepStrictEqual([Object.keys(g.store.heroes()), parseItems(S.map.get(KEYS.shared))['hero:Old'].del], [[], true]);
}

// ---------- custom heroes: changes in both windows ----------
{
  const S = sharedStorage();
  const a = open(S, 'rally', 'A').store, b = open(S, 'garrison', 'B').store;
  a.setHero('One', hero(1)); a.saveShared();
  b.setHero('Two', hero(2)); b.saveShared(); // B never saw One before this
  a.setHero('Three', hero(3)); b.deleteHero('One');
  a.saveShared(); b.saveShared(); a.saveShared();
  for (const s of [a, b]) assert.deepStrictEqual(Object.keys(s.heroes()).sort(), ['Three', 'Two']);
  // A window with an old copy can't bring a deleted hero back.
  const stale = open(S, 'garrison', 'C').store;
  a.deleteHero('Two'); a.saveShared();
  stale.setHero('Four', hero(4)); stale.saveShared(); a.saveShared();
  assert.deepStrictEqual(Object.keys(a.heroes()).sort(), ['Four', 'Three']);
  // Adding it again after a deletion works, even if this window's clock is behind.
  const slow = open(S, 'rally', 'D', () => 1).store;
  slow.setHero('Two', hero(9)); slow.saveShared(); a.saveShared();
  assert.strictEqual(a.heroes().Two.skills[0].ops[0][1][0], 9);
  // Names that mean something to JavaScript are just names.
  a.setHero('__proto__', hero(5)); a.setHero('constructor', hero(6)); a.saveShared(); b.saveShared();
  assert.ok(Object.hasOwn(b.heroes(), '__proto__') && Object.hasOwn(b.heroes(), 'constructor') && {}.skills === undefined);
}
// No locks, and two writes collide: one is overwritten, then put back when its window notices.
{
  const S = sharedStorage();
  const a = open(S, 'rally', 'A').store, b = open(S, 'garrison', 'B').store;
  a.setHero('A', hero(1)); b.setHero('B', hero(2));
  b.saveShared();
  const onlyB = S.map.get(KEYS.shared);
  a.saveShared();
  S.map.set(KEYS.shared, onlyB); // as if B's write had landed after A's
  assert.strictEqual(a.saveShared().status, 'saved', 'A notices (from its storage event) and adds its change back');
  assert.strictEqual(b.saveShared().changed, true);
  for (const s of [a, b]) assert.deepStrictEqual(Object.keys(s.heroes()).sort(), ['A', 'B']);
  assert.strictEqual(a.saveShared().status, 'unchanged', 'and the windows don\'t keep writing back and forth');
  assert.strictEqual(b.saveShared().status, 'unchanged');
}
// Merging gives the same result in any order, including ties.
{
  const x = { k: { at: 5, by: 'a', v: 1 }, only: { at: 1, by: 'a', v: 1 } }, y = { k: { at: 5, by: 'b', del: true } }, z = { k: { at: 4, by: 'z', v: 3 } };
  const want = { k: { at: 5, by: 'b', del: true }, only: { at: 1, by: 'a', v: 1 } };
  for (const [p, q, r] of [[x, y, z], [z, y, x], [y, x, z], [z, x, y]]) {
    assert.deepStrictEqual(mergeItems(mergeItems(p, q), r), want);
    assert.deepStrictEqual(mergeItems(p, mergeItems(q, r)), want);
  }
  assert.deepStrictEqual(mergeItems(x, x), x);
}

// ---------- two windows of the same job ----------
{
  const S = sharedStorage();
  const first = open(S, 'rally', 'W0'); first.store.saveJob(first.job);
  const a = open(S, 'rally', 'A'), b = open(S, 'rally', 'B');
  a.job.mine.cap = 1; assert.strictEqual(a.store.saveJob(a.job).status, 'saved');
  b.job.mine.cap = 2;
  assert.strictEqual(b.store.saveJob(b.job).status, 'conflict');
  assert.strictEqual(b.store.saveJob(b.job).status, 'conflict', 'it stays blocked until the user chooses');
  assert.strictEqual(savedJob(S, 'rally').mine.cap, 1, 'nothing is overwritten silently');
  // Keep mine: if the saved version changes again first, ask again.
  a.job.mine.cap = 11; a.store.saveJob(a.job);
  assert.deepStrictEqual(b.store.keepMine(b.job), { status: 'conflict', changedAgain: true });
  assert.strictEqual(savedJob(S, 'rally').mine.cap, 11);
  assert.strictEqual(b.store.keepMine(b.job).status, 'saved');
  assert.strictEqual(savedJob(S, 'rally').mine.cap, 2);
  // Load newer, on the other side. Then both save normally.
  assert.ok(a.store.checkForNewer());
  assert.strictEqual(a.store.loadNewer().job.mine.cap, 2);
  assert.strictEqual(a.store.conflict, null);
  const job = a.store.loadNewer().job; job.mine.cap = 3;
  assert.strictEqual(a.store.saveJob(job).status, 'saved');
  // Saved data deleted elsewhere: also a question, not a silent re-save.
  S.map.delete(KEYS.rally);
  assert.deepStrictEqual([a.store.saveJob({ ...job, x: 1 }).status, a.store.conflict.missing], ['conflict', true]);
  assert.strictEqual(a.store.keepMine(job).status, 'saved');
  // If keepMine can't write, the conflict remains.
  const c = open(S, 'rally', 'C'); job.mine.cap = 4; a.store.saveJob(job);
  c.store.checkForNewer();
  S.fail = () => new Error('full');
  assert.strictEqual(c.store.keepMine(c.job).status, 'error');
  assert.ok(c.store.conflict);
  S.fail = null;
  assert.strictEqual(savedJob(S, 'rally').mine.cap, 4);
}

// ---------- locks ----------
{
  const locks = fakeLocks();
  const order = [];
  await Promise.all([withLock(locks, () => order.push(1)), withLock(locks, () => order.push(2))]);
  assert.deepStrictEqual(order, [1, 2]);
  // Not supported, or refused: it still runs, exactly once.
  let runs = 0;
  await withLock(undefined, () => { runs++; });
  await withLock({ request: () => Promise.reject(new Error('no')) }, () => { runs++; });
  await withLock({ request: () => { throw new Error('no'); } }, () => { runs++; });
  assert.strictEqual(runs, 3);
  await assert.rejects(withLock(locks, () => { runs++; throw new Error('from fn'); }), /from fn/);
  assert.strictEqual(runs, 4);
}

// ---------- failed, blocked, unreadable or newer storage ----------
{
  const S = sharedStorage();
  const a = open(S, 'garrison', 'A');
  S.fail = k => (k === KEYS.garrison ? new Error('Quota exceeded') : null);
  assert.deepStrictEqual(a.store.saveJob(a.job), { status: 'error', error: 'Quota exceeded' });
  assert.ok(!S.map.has(KEYS.garrison));
  S.fail = null;
  assert.strictEqual(a.store.saveJob(a.job).status, 'saved', 'a later try works');
  S.fail = () => new Error('full');
  a.store.setHero('H', hero(1));
  assert.deepStrictEqual([a.store.saveShared().status, Object.keys(a.store.heroes())], ['error', ['H']]);
  S.fail = null;
  assert.strictEqual(a.store.saveShared().status, 'saved', 'a hero that failed to save is saved by the next try');

  const blocked = open(null, 'rally', 'X');
  assert.ok(blocked.started.warnings.length && !blocked.started.isNew && blocked.job.mine);
  assert.strictEqual(blocked.store.saveJob(blocked.job).status, 'error');
  assert.deepStrictEqual(JSON.parse(blocked.store.exportText(blocked.job)).rally, copy(blocked.job), 'this window can still be exported');

  // Unreadable data is backed up before it's replaced. Earlier backups are kept.
  for (const bad of ['{oops', JSON.stringify({ version: VERSION, rev: '3-x', job: { mine: 5 } })]) {
    const B = sharedStorage({ [KEYS.rally]: bad, [KEYS.shared]: 'broken', [`${KEYS.rally}-unreadable`]: 'earlier' });
    const p = open(B, 'rally', 'P');
    assert.strictEqual(p.started.warnings.length, 2);
    assert.strictEqual(B.map.get(KEYS.rally), bad, 'opening the page doesn\'t replace it');
    p.job.mine.cap = 1;
    assert.strictEqual(p.store.saveJob(p.job).status, 'saved');
    p.store.saveShared();
    assert.deepStrictEqual([B.map.get(`${KEYS.rally}-unreadable`), B.map.get(`${KEYS.rally}-unreadable-2`), B.map.get(`${KEYS.shared}-unreadable`)], ['earlier', bad, 'broken']);
  }
  const N = sharedStorage({ [KEYS.rally]: '{oops' });
  N.fail = () => new Error('full');
  const p = open(N, 'rally', 'P');
  N.fail = null;
  assert.strictEqual(p.store.saveJob(p.job).status, 'error', 'no backup, no saving');
  assert.strictEqual(N.map.get(KEYS.rally), '{oops');
  // Data from a newer version is never changed, not even by an import.
  const future = JSON.stringify({ version: VERSION + 1, rev: '9-z', job: {} }), futureItems = JSON.stringify({ version: VERSION + 1, items: {} });
  const F = sharedStorage({ [KEYS.rally]: future, [KEYS.garrison]: future, [KEYS.shared]: futureItems });
  const f = open(F, 'rally', 'F');
  assert.strictEqual(f.store.saveJob(f.job).status, 'error');
  f.store.setHero('H', hero(1));
  assert.strictEqual(f.store.saveShared().status, 'error');
  for (const part of [{ rally: d.rally }, { garrison: d.garrison }, { shared: { customHeroes: {}, extra: {} } }]) assert.strictEqual(f.store.importParts(part, f.store.revisions()).status, 'error');
  assert.deepStrictEqual([F.map.get(KEYS.rally), F.map.get(KEYS.garrison), F.map.get(KEYS.shared)], [future, future, futureItems]);
  const ex = JSON.parse(f.store.exportText(f.job));
  assert.deepStrictEqual(ex.unreadable, { garrison: future, shared: futureItems }, 'an export includes data it can\'t read, as raw text');
  // A broken old save doesn't stop the page, and stays where it is.
  const O = sharedStorage({ [V1_KEY]: '{bad' });
  const o = open(O, 'rally', 'O');
  assert.ok(o.started.source === 'default' && o.started.warnings[0].includes(V1_KEY));
  o.store.saveJob(o.job);
  assert.strictEqual(O.map.get(V1_KEY), '{bad');
}

// ---------- export is up to date ----------
{
  const S = sharedStorage();
  const r = open(S, 'rally', 'R'), g = open(S, 'garrison', 'G');
  r.store.saveJob(r.job); g.store.saveJob(g.job);
  g.job.mine.cap = 777; g.store.saveJob(g.job);
  g.store.setHero('FromG', hero(1)); g.store.saveShared();
  r.job.mine.cap = 55; // not saved yet
  r.store.setHero('FromR', hero(2));
  const writes = S.writes.length;
  const text = r.store.exportText(r.job);
  assert.strictEqual(S.writes.length, writes, 'exporting writes nothing');
  const out = JSON.parse(text);
  assert.deepStrictEqual([out.rally.mine.cap, out.garrison.mine.cap, Object.keys(out.shared.customHeroes).sort()], [55, 777, ['FromG', 'FromR']]);
  const { kind, parts } = parseFile(out);
  assert.deepStrictEqual([kind, parts.rally, parts.garrison], ['current', JSON.parse(JSON.stringify(r.job)), JSON.parse(JSON.stringify(g.job))]);
  // Before Garrison has ever been opened, the export still includes what it would start with.
  const fresh = open(sharedStorage({ [V1_KEY]: V1 }), 'rally', 'F');
  assert.strictEqual(JSON.parse(fresh.store.exportText(fresh.job)).garrison.maxGen, 4);
}

// ---------- selective import, conflicts and rollback ----------
{
  const setup = () => {
    const S = sharedStorage();
    const r = open(S, 'rally', 'R'), g = open(S, 'garrison', 'G');
    r.job.mine.cap = 1; g.job.mine.cap = 2;
    r.store.saveJob(r.job); g.store.saveJob(g.job);
    r.store.setHero('Mine', hero(1)); r.store.setHero('Both', hero(1)); r.store.saveShared(); g.store.saveShared();
    return { S, r, g };
  };
  const file = parseFile({ format: 'kingshot-calc', version: VERSION, rally: { ...copy(d.rally), imported: true }, garrison: { ...copy(d.garrison), imported: true }, shared: { customHeroes: { New: hero(5), Both: hero(7) } } }).parts;
  const pick = (...names) => Object.fromEntries(names.map(n => [n, file[n]]));

  // One part at a time: the others stay exactly the same.
  for (const name of ['rally', 'garrison', 'shared']) {
    const { S, r } = setup();
    const before = new Map(S.map);
    const res = r.store.importParts(pick(name), r.store.revisions());
    assert.strictEqual(res.status, 'saved');
    for (const n of ['rally', 'garrison', 'shared']) assert.strictEqual(S.map.get(KEYS[n]) !== before.get(KEYS[n]), n === name, `${name} import, ${n}`);
    assert.strictEqual(!!res.job, name === 'rally');
  }
  // Shared: by name, and other heroes are kept.
  {
    const { r, g } = setup();
    r.store.importParts(pick('shared'), r.store.revisions());
    g.store.saveShared();
    const H = g.store.heroes();
    assert.deepStrictEqual([Object.keys(H).sort(), H.Both.skills[0].ops[0][1][0]], [['Both', 'Mine', 'New'], 7]);
  }
  // The other page finds out through a conflict. Its old data never overwrites the import.
  {
    const { S, r, g } = setup();
    assert.strictEqual(r.store.importParts(pick('rally', 'garrison', 'shared'), r.store.revisions()).status, 'saved');
    g.job.mine.cap = 99;
    assert.strictEqual(g.store.saveJob(g.job).status, 'conflict');
    assert.strictEqual(savedJob(S, 'garrison').imported, true);
    assert.strictEqual(g.store.loadNewer().job.imported, true);
    const after = r.store.importParts(pick('rally'), r.store.revisions()).job;
    after.mine.cap = 3;
    assert.strictEqual(r.store.saveJob(after).status, 'saved', 'the importing page can keep saving');
  }
  // Something changed while the user was choosing: nothing is imported.
  {
    const { S, r, g } = setup();
    const seen = r.store.revisions();
    g.job.mine.cap = 50; g.store.saveJob(g.job);
    const before = new Map(S.map);
    assert.deepStrictEqual(r.store.importParts(file, seen), { status: 'changed', changed: 'garrison' });
    assert.deepStrictEqual(S.map, before);
  }
  // Any write failing puts everything back, whichever one it is.
  for (const failing of ['rally', 'garrison', 'shared']) {
    const { S, r, g } = setup();
    const before = new Map(S.map);
    S.fail = (k, v) => (k === KEYS[failing] && v !== before.get(k) ? new Error('Quota exceeded') : null);
    const res = r.store.importParts(file, r.store.revisions());
    assert.deepStrictEqual([res.status, res.error, res.restored, res.job], ['error', 'Quota exceeded', true, undefined], failing);
    assert.deepStrictEqual(S.map, before, failing);
    S.fail = null;
    // Nobody is left with a false conflict, and heroes from the failed import don't appear later.
    assert.ok(!g.store.checkForNewer() && !r.store.checkForNewer());
    r.job.mine.cap = 8;
    assert.strictEqual(r.store.saveJob(r.job).status, 'saved');
    r.store.saveShared();
    assert.ok(!('New' in r.store.heroes()) && !S.map.get(KEYS.shared).includes('hero:New'));
  }
  // It says when the earlier data couldn't be put back.
  {
    const { S, r } = setup();
    let armed = false;
    S.fail = k => { if (armed) return new Error('gone'); if (k === KEYS.rally) armed = true; return null; };
    assert.strictEqual(r.store.importParts(file, r.store.revisions()).restored, false);
  }
  // Jobs that didn't exist are removed again if the import fails.
  {
    const S = sharedStorage();
    const r = open(S, 'rally', 'R');
    S.fail = k => (k === KEYS.shared ? new Error('full') : null);
    assert.strictEqual(r.store.importParts(file, r.store.revisions()).restored, true);
    assert.strictEqual(S.map.size, 0);
  }
  // Files are checked completely before anything is written.
  const ok = { format: 'kingshot-calc', version: VERSION, rally: d.rally };
  for (const bad of [{ ...ok, garrison: { mine: {} } }, { ...ok, garrison: null }, { ...ok, shared: 5 }, { ...ok, shared: { customHeroes: [] } }, { ...ok, version: VERSION + 1 }, { ...ok, version: 2 }, { ...ok, format: 'x' }, { format: 'kingshot-calc', version: VERSION }, null, 5]) assert.throws(() => parseFile(bad));
  const old = parseFile(copy(v1));
  assert.deepStrictEqual([old.kind, Object.keys(old.parts).sort()], ['old', ['rally', 'shared']]);
}

// ---------- copies read the other job fresh ----------
{
  const S = sharedStorage();
  const r = open(S, 'rally', 'R'), g = open(S, 'garrison', 'G');
  g.store.saveJob(g.job);
  const one = r.store.readOther();
  g.job.mine.cap = 5; g.store.saveJob(g.job);
  const two = r.store.readOther();
  assert.ok(one.rev !== two.rev && two.job.mine.cap === 5, 'a change shows up as a new revision');
  S.map.set(KEYS.garrison, '{bad');
  assert.ok(r.store.readOther().error);
}
assert.strictEqual(revOf(null), null);
assert.notStrictEqual(revOf('{a'), revOf('{b'));
assert.throws(() => parseJob('rally', JSON.stringify({ version: VERSION, job: d.garrison })));
assert.throws(() => openStore({ storage: null, name: 'other', pageId: 'x' }));
console.log('ok: storage');
