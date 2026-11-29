import assert from 'node:assert';
import { cleanFileName, saveTextFile, DEFAULT_NAME } from '../js/save-file.js';

// ---- names ----
const names = {
  'my rally': 'my rally.json', 'my rally.json': 'my rally.json', 'Test.JSON': 'Test.json',
  'a/b\\c:d*e?': 'a-b-c-d-e-.json', '../../etc/passwd': '-..-etc-passwd.json', '王国 rally': '王国 rally.json',
  'v1.2': 'v1.2.json', '  .hidden. ': 'hidden.json', 'CON': '_CON.json', 'con.txt': '_con.txt.json',
  '': DEFAULT_NAME, '   ': DEFAULT_NAME, '.json': DEFAULT_NAME, '///': DEFAULT_NAME,
};
for (const [k, v] of Object.entries(names)) assert.strictEqual(cleanFileName(k), v, JSON.stringify(k));
assert.strictEqual(cleanFileName(null), DEFAULT_NAME);
assert.ok(cleanFileName('x'.repeat(500)).length <= 105);
assert.ok(!/[\ud800-\udbff](?![\udc00-\udfff])/.test(cleanFileName('😀'.repeat(300)))); // no half characters

const err = name => Object.assign(new Error(name), { name });
const never = what => () => { throw new Error(`${what} must not be called`); };

// ---- Save window: written, closed, then reported as saved ----
{
  const log = []; let opts;
  const r = await saveTextFile('{"a":1}', {
    suggested: 'week 3', askName: never('askName'), download: never('download'),
    picker: async o => { opts = o; return { name: 'chosen.json', createWritable: async () => ({ write: async t => log.push('write ' + t), close: async () => log.push('close') }) }; },
  });
  assert.deepStrictEqual(r, { status: 'saved', name: 'chosen.json' });
  assert.deepStrictEqual(log, ['write {"a":1}', 'close']);
  assert.strictEqual(opts.suggestedName, 'week 3.json');
}
// ---- Cancelling the Save window saves nothing ----
assert.deepStrictEqual(await saveTextFile('x', { picker: async () => { throw err('AbortError'); }, askName: never('askName'), download: never('download') }), { status: 'cancelled' });
// ---- A failed write is reported, cleaned up, and never called saved or downloaded instead ----
for (const bad of ['write', 'close']) {
  let aborted = false;
  const w = { write: async () => {}, close: async () => {}, abort: async () => { aborted = true; } };
  w[bad] = async () => { throw err('QuotaExceededError'); };
  await assert.rejects(saveTextFile('x', { picker: async () => ({ name: 'f.json', createWritable: async () => w }), askName: never('askName'), download: never('download') }), { name: 'QuotaExceededError' });
  assert.ok(aborted, bad);
}
await assert.rejects(saveTextFile('x', { picker: async () => ({ name: 'f.json', createWritable: async () => { throw err('NotAllowedError'); } }), askName: never('askName'), download: never('download') }), { name: 'NotAllowedError' });
// ---- Save window missing or blocked: ask for the name, then download ----
for (const picker of [undefined, async () => { throw err('SecurityError'); }]) {
  const got = [];
  const r = await saveTextFile('data', { picker, suggested: 'old', askName: async s => { assert.strictEqual(s, 'old.json'); return 'new/name'; }, download: (t, n) => got.push([t, n]) });
  assert.deepStrictEqual(r, { status: 'downloading', name: 'new-name.json' });
  assert.deepStrictEqual(got, [['data', 'new-name.json']]);
}
// ---- Cancelling the name box downloads nothing; a blank name keeps the suggestion ----
assert.deepStrictEqual(await saveTextFile('x', { picker: undefined, askName: async () => null, download: never('download') }), { status: 'cancelled' });
{
  const r = await saveTextFile('x', { picker: undefined, suggested: 'keep', askName: async () => '  ', download: () => {} });
  assert.strictEqual(r.name, 'keep.json');
}
console.log('ok: save-file');
