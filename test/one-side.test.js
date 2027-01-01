// Exporting and importing a single side, on the real pages.
import assert from 'node:assert';
import { openPage, sharedStorage, wait, until } from './helpers/dom.js';
import { defaultJob, newThreat, parseFile, sidesIn } from '../js/migrate.js';
import { KEYS } from '../js/storage.js';

const copy = o => JSON.parse(JSON.stringify(o));
const settle = () => wait(20);
const hero = v => ({ cls: 'inf', rarity: 'epic', skills: [{ name: 'x', ops: [['101', [v, v, v, v, v]]], chance: null, q: 'ok', note: '' }] });
const exportFrom = (p, what) => {
  let text = null, name;
  globalThis.showSaveFilePicker = async o => { name = o.suggestedName; return { name, createWritable: async () => ({ write: async t => { text = t; }, close: async () => {} }) }; };
  p.$('#export-what').value = what;
  p.click('#btn-export');
  return until(() => text != null && !p.$('#btn-export').disabled, 'export').then(() => { delete globalThis.showSaveFilePicker; return { text, name }; });
};
const oneMode = p => { const r = p.$$('[data-import-mode]').find(x => x.getAttribute('value') === 'one'); r.checked = true; r.value = 'one'; p.emitChange(r); };
const open = async (file, S) => {
  const p = await openPage(file, S);
  p.emitChange = el => { p.click(el); const d = p.$('#import-panel'); d.listeners.change?.forEach(fn => fn({ target: el })); };
  return p;
};
const S = sharedStorage();
const R = await open('rally.html', S), G = await open('garrison.html', S);
await settle();

// ---------- export one side ----------
Object.assign(R.S.job().enemy, { cap: 777, territory: true, pets: { rhino: 4 }, joiners: [{ player: 'P', hero: 'Mine', level: 5, troops: { inf: 5, cav: 6, arc: 7 } }] });
R.S.setHero('Mine', hero(3)); R.S.setHero('Unused', hero(9)); R.S.save(); await settle();
const side = await exportFrom(R, 'enemy');
const file = JSON.parse(side.text);
assert.deepStrictEqual(Object.keys(file), ['format', 'version', 'side', 'shared']);
assert.deepStrictEqual([file.side.role, file.side.label, file.side.setup], ['garrison', 'Target garrison', copy(R.S.job().enemy)]);
assert.deepStrictEqual(Object.keys(file.shared.customHeroes), ['Mine'], 'only the custom heroes it uses');
assert.strictEqual(side.name, 'kingshot Target garrison.json');
const full = await exportFrom(R, '');
assert.ok(JSON.parse(full.text).rally && JSON.parse(full.text).garrison && full.name !== side.name, 'a side\'s filename isn\'t offered for a full export');

// ---------- import it back: only that side changes ----------
{
  Object.assign(R.S.job().enemy, { cap: 1, territory: false, pets: {}, joiners: [] }); R.S.job().mine.cap = 55; R.S.job().maxGen = 3; R.S.save(); await settle();
  const rest = J => { const c = copy(J); delete c.enemy; return c; };
  const before = rest(R.S.job()), other = S.map.get(KEYS.garrison);
  await R.importFile(side.text);
  assert.ok(!R.$('[data-import-mode]') && !R.$('[data-part="rally"]'));
  assert.strictEqual(R.$('[data-import-to]').value, 'enemy', 'a garrison goes to the garrison side');
  R.answer = false; R.click('[data-act="doimport"]'); await settle();
  assert.strictEqual(R.S.job().enemy.cap, 1, 'nothing happens without a yes');
  R.answer = true; R.click('[data-act="doimport"]'); await settle();
  assert.match(R.asked.at(-1), /Replace "Target garrison" with "Target garrison"/);
  assert.deepStrictEqual(copy(R.S.job().enemy), file.side.setup);
  assert.deepStrictEqual([rest(R.S.job()), S.map.get(KEYS.garrison)], [before, other]);
  assert.deepStrictEqual(JSON.parse(S.map.get(KEYS.rally)).job.enemy, file.side.setup, 'it was saved');
  assert.strictEqual(R.$('#import-panel').childNodes.length, 0);
}
// ---------- one side out of a full export, on the whole-setup panel ----------
{
  R.S.job().enemy.cap = 2; R.S.job().mine.cap = 56; R.S.save(); await settle();
  await R.importFile(full.text);
  assert.ok(R.$('[data-import-one]').hidden && !R.$('[data-import-all]').hidden);
  oneMode(R);
  assert.ok(!R.$('[data-import-one]').hidden && R.$('[data-import-all]').hidden);
  const from = R.$('[data-import-from]');
  assert.deepStrictEqual(from.querySelectorAll('option').map(o => o.textContent), ['My rally', 'Target garrison', 'My garrison (Garrison page)', 'Rally A (Garrison page)']);
  from.value = 'rally:enemy'; from.parentNode && R.$('#import-panel').listeners.change.forEach(fn => fn({ target: from }));
  assert.strictEqual(R.$('[data-import-to]').value, 'enemy', 'the place follows the side');
  R.click('[data-act="doimport"]'); await settle();
  assert.deepStrictEqual([R.S.job().enemy.cap, R.S.job().mine.cap], [777, 56]);
}
// ---------- onto the garrison page: another job's slot, a new rally, and hero clashes ----------
{
  const rally = JSON.stringify({ format: 'kingshot-calc', version: 3, side: { role: 'rally', label: 'Foe', setup: { ...defaultJob('rally').mine, cap: 999, joiners: [{ player: '', hero: 'Mine', level: 5, troops: { inf: 1, cav: 0, arc: 0 } }] } }, shared: { customHeroes: { Mine: hero(50), New: hero(1) } } });
  const mineBefore = copy(G.S.job().mine), t1 = copy(G.S.job().threats[0]);
  await G.importFile(rally);
  assert.strictEqual(G.$('[data-import-to]').value, 't1');
  assert.match(G.$('[data-import-info]').textContent, /Use the file's version of Mine/);
  const to = G.$('[data-import-to]');
  to.value = 'new'; G.$('#import-panel').listeners.change.forEach(fn => fn({ target: to }));
  G.click('[data-act="doimport"]'); await settle();
  const list = G.S.job().threats;
  assert.deepStrictEqual([list.length, list[1].name, list[1].side.cap, list[1].side.role, G.S.job().active], [2, 'Foe', 999, 'rally', list[1].id]);
  assert.deepStrictEqual([copy(list[0]), copy(G.S.job().mine)], [t1, mineBefore]);
  assert.deepStrictEqual(copy(G.S.state.customHeroes.Mine), hero(3), 'your own hero is kept unless you tick the box');
  assert.ok(!G.S.state.customHeroes.New, 'heroes the side doesn\'t use aren\'t added');
  // A rally into the garrison's slot: the role, capacity and territory stay the slot's.
  G.S.job().mine.cap = 321; G.S.job().mine.territory = true;
  await G.importFile(rally);
  const to2 = G.$('[data-import-to]'); to2.value = 'mine'; G.$('#import-panel').listeners.change.forEach(fn => fn({ target: to2 }));
  assert.match(G.$('[data-import-info]').textContent, /leading a rally in the file, and it will be defending here/);
  G.$('[data-import-heroes]').checked = true;
  G.click('[data-act="doimport"]'); await settle();
  const m = G.S.job().mine;
  assert.deepStrictEqual([m.role, m.cap, m.territory, m.joiners[0].hero], ['garrison', 321, true, 'Mine']);
  assert.deepStrictEqual(copy(G.S.state.customHeroes.Mine), hero(50));
  // The rally was removed while the panel was open
  await G.importFile(rally);
  const gone = G.$('[data-import-to]').value;
  G.S.removeThreat(gone);
  const now = copy(G.S.job());
  G.click('[data-act="doimport"]'); await settle();
  assert.match(G.toasts(), /no longer exists, so nothing was imported/);
  assert.deepStrictEqual(copy(G.S.job()), now);
  // Every rally can be exported by name
  G.S.addThreat(undefined, 'Second'); await settle();
  G.click(G.$('.menu').querySelector('summary'));
  assert.ok(G.$('#export-what').querySelectorAll('option').some(o => o.textContent === 'Second only'));
}
// ---------- bad files change nothing ----------
{
  const before = copy(R.S.job());
  for (const s of [5, {}, { role: 'king', setup: defaultJob('rally').mine }, { role: 'rally', setup: {} }]) {
    assert.throws(() => parseFile({ format: 'kingshot-calc', version: 3, side: s }), /incomplete/);
    await R.importFile(JSON.stringify({ format: 'kingshot-calc', version: 3, side: s }));
    assert.strictEqual(R.$('#import-panel').childNodes.length, 0);
  }
  assert.deepStrictEqual(copy(R.S.job()), before);
  const g = { ...defaultJob('garrison'), threats: [newThreat('t1', 'A'), newThreat('t2', 'B')] };
  assert.deepStrictEqual(sidesIn(parseFile({ format: 'kingshot-calc', version: 3, rally: defaultJob('rally'), garrison: g }), 'garrison').map(x => x.id), ['garrison:mine', 'garrison:t1', 'garrison:t2', 'rally:mine', 'rally:enemy']);
}
console.log('ok: one-side export and import');
