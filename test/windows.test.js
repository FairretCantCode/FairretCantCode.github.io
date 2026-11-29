// The Rally and Garrison pages open side by side, as real pages sharing one fake storage with
// `storage` events. Most tests run both with navigator.locks and without it.
import assert from 'node:assert';
import { openPage, sharedStorage, fakeLocks, fire, wait, until } from './helpers/dom.js';
import { defaultJob } from '../js/migrate.js';
import { KEYS, V1_KEY, parseItems } from '../js/storage.js';

const errors = [];
console.error = e => errors.push(e);
const hero = v => ({ cls: 'inf', rarity: 'epic', gen: 0, skills: [{ name: 'x', ops: [['101', [v, v, v, v, v]]], chance: null, q: 'ok', note: '' }] });
const d = defaultJob('rally');
const V1 = JSON.stringify({ target: d.enemy, attacker: { ...d.mine, cap: 123 }, chain: { waves: [] }, search: d.search, customHeroes: { Old: hero(1) }, maxGen: 5 });
const saved = (S, n) => JSON.parse(S.map.get(KEYS[n])).job;
const notice = p => p.$('#notice').textContent;
const settle = () => wait(25);
const setCap = (p, v) => { p.tab('mine'); p.set(`[data-bind="${p.S.state.mode}.mine.cap"]`, v); };
const addHero = (p, name, v = '20') => {
  p.tab('db');
  for (const [id, x] of [['name', name], ['v1', v], ['cls', 'inf'], ['op1', '101'], ['op2', ''], ['chance', '']]) p.$(`#nh-${id}`).value = x;
  p.click('[data-act="addhero"]');
  for (const id of ['name', 'v1']) p.$(`#nh-${id}`).value = '';
};

for (const locked of [true, false]) {
  const open = (file, S, locks) => openPage(file, S, { locks });
  const makeLocks = () => (locked ? fakeLocks() : undefined);

  // ---------- both open for the first time at the same moment ----------
  {
    const S = sharedStorage({ [V1_KEY]: V1 });
    S.held = true; // neither sees the other's storage events yet
    const locks = makeLocks();
    const [R, G] = await Promise.all([open('rally.html', S, locks), open('garrison.html', S, locks)]);
    S.held = false; S.deliver();
    await settle();
    assert.deepStrictEqual([saved(S, 'rally').mine.cap, saved(S, 'rally').maxGen, saved(S, 'garrison').maxGen], [123, 5, 5]);
    assert.ok(R.S.state.customHeroes.Old && G.S.state.customHeroes.Old && G.S.job().search.pool.Old);
    assert.strictEqual(S.map.get(V1_KEY), V1);
    assert.ok(!S.writes.some(w => w.key === V1_KEY));
    assert.deepStrictEqual([notice(R), notice(G)], ['', '']);
  }

  const S = sharedStorage();
  const locks = makeLocks();
  const R = await open('rally.html', S, locks);
  const G = await open('garrison.html', S, locks);
  await settle();

  // ---------- edits in turns lose nothing, and each page only writes its own job ----------
  {
    S.writes.length = 0;
    for (let i = 1; i <= 6; i++) { setCap(R, String(i)); setCap(G, String(i * 10)); if (i % 2) await settle(); }
    await settle();
    assert.deepStrictEqual([saved(S, 'rally').mine.cap, saved(S, 'garrison').mine.cap], [6, 60]);
    for (const w of S.writes) {
      if (w.key === KEYS.rally) assert.strictEqual(w.page, R.id);
      if (w.key === KEYS.garrison) assert.strictEqual(w.page, G.id);
    }
    assert.deepStrictEqual([notice(R), notice(G)], ['', '']);
    assert.ok(!R.S.saveStatus.unsaved && !G.S.saveStatus.unsaved);
  }

  // ---------- custom heroes: both windows at once, deletions, focus, typing and results ----------
  {
    // Both add one before either sees the other's.
    S.held = true;
    addHero(R, 'FromRally'); addHero(G, 'FromGarrison');
    await settle();
    S.held = false; S.deliver();
    await settle();
    for (const p of [R, G]) assert.deepStrictEqual(Object.keys(p.S.state.customHeroes).sort(), ['FromGarrison', 'FromRally']);
    // Deleted in one window while the other adds one: it stays deleted.
    S.held = true;
    R.tab('db'); R.click('[data-act="rmhero"][data-h="FromGarrison"]'); addHero(G, 'Third');
    await settle();
    S.held = false; S.deliver();
    await settle();
    for (const p of [R, G]) assert.deepStrictEqual(Object.keys(p.S.state.customHeroes).sort(), ['FromRally', 'Third']);
    assert.strictEqual(parseItems(S.map.get(KEYS.shared))['hero:FromGarrison'].del, true);

    // Typing on the Garrison page: an unfinished entry, its focus and the search results all stay.
    G.S.job().search.step = 25;
    for (const p of Object.values(G.S.job().search.pool)) p.count = 0;
    Object.assign(G.S.job().search.pool, { Saul: { count: 4, level: 5 } });
    G.tab('search');
    G.click('[data-act="search"]');
    addHero(R, 'DuringSearch'); // a running search isn't cancelled
    await until(() => G.S.session.lastSearch, 'search');
    const results = G.S.session.lastSearch;
    const field = G.$('[data-bind="garrison.search.pool.Saul.count"]');
    field.focus();
    field.value = '12x'; fire(field, 'input');
    addHero(R, 'WhileTyping');
    await settle();
    assert.ok(G.S.state.customHeroes.WhileTyping, 'used straight away');
    assert.ok(G.document.activeElement === field && field.isConnected && field.value === '12x', 'focus and typing are kept');
    assert.ok(!G.$('[data-bind="garrison.search.pool.WhileTyping.count"]'), 'so the list isn\'t redrawn yet');
    assert.strictEqual(G.S.session.lastSearch, results);
    assert.match(G.toasts(), /Custom heroes were updated from another window/);
    // Leaving the field doesn't redraw it either while the entry is invalid.
    G.document.activeElement = null; fire(field, 'focusout'); await settle();
    assert.ok(field.isConnected && field.value === '12x');
    field.value = '3'; fire(field, 'input'); fire(field, 'focusout');
    await settle();
    assert.ok(G.$('[data-bind="garrison.search.pool.WhileTyping.count"]'), 'it\'s redrawn once that\'s safe');
    assert.ok(G.S.session.lastSearch === results && /have changed since this search/.test(G.$('#search-out').textContent), 'results are kept and marked out of date');
    // A half-typed new hero isn't lost.
    G.tab('db');
    G.$('#nh-name').value = 'Half typed';
    addHero(R, 'Another');
    await settle();
    assert.strictEqual(G.$('#nh-name').value, 'Half typed');
    assert.ok(G.S.state.customHeroes.Another);
    G.$('#nh-name').value = '';
    assert.deepStrictEqual([notice(R), notice(G)], ['', ''], 'shared changes never look like a job conflict');
  }

  // ---------- a search on one page ignores edits on the other ----------
  {
    G.tab('search');
    G.click('[data-act="search"]');
    const job = G.S.session.jobs.search;
    setCap(R, '70K');
    R.S.resetJob();
    await until(() => G.S.session.lastSearch, 'search');
    assert.ok(!job.alive() && G.S.session.lastSearch && !R.S.session.lastSearch);
    assert.ok(!R.toasts().includes('The search is done'));
    await settle();
  }

  // ---------- two windows of one job ----------
  {
    const G2 = await open('garrison.html', S, locks);
    await settle();
    setCap(G, '500'); await settle();
    assert.match(notice(G2), /Not saving: this Garrison setup was changed in another window/, 'told before editing anything');
    assert.strictEqual(notice(R), '');
    setCap(G2, '600'); await settle();
    assert.strictEqual(saved(S, 'garrison').mine.cap, 500, 'nothing is overwritten');
    assert.strictEqual(G2.S.job().mine.cap, 600, 'and this window\'s edit isn\'t lost');
    assert.ok(G2.emit('beforeunload', { preventDefault() { this.stopped = true; } }).stopped, 'closing it warns first');
    // Saying no changes nothing.
    G2.answer = false;
    G2.click('[data-act="loadnewer"]'); G2.click('[data-act="keepmine"]'); await settle();
    assert.deepStrictEqual([saved(S, 'garrison').mine.cap, G2.S.job().mine.cap], [500, 600]);
    G2.answer = true;
    G2.click('[data-act="keepmine"]'); await settle();
    assert.deepStrictEqual([saved(S, 'garrison').mine.cap, notice(G2)], [600, '']);
    // Now the first window is the one that's behind.
    assert.match(notice(G), /Not saving/);
    const epoch = G.S.epoch;
    G.click('[data-act="loadnewer"]'); await settle();
    assert.deepStrictEqual([G.S.job().mine.cap, notice(G), G.S.epoch, G.S.session.lastSearch], [600, '', epoch + 1, null]);
    setCap(G, '700'); await settle();
    assert.strictEqual(saved(S, 'garrison').mine.cap, 700, 'and it saves normally again');
    // A window in the background that missed the event checks when it gets focus.
    G2.click('[data-act="loadnewer"]'); await settle();
    S.held = true;
    setCap(G, '800'); await settle();
    assert.strictEqual(notice(G2), '');
    G2.emit('focus'); await settle();
    assert.match(notice(G2), /Not saving/);
    S.held = false; S.deliver();
    G2.click('[data-act="loadnewer"]'); await settle();
    // Only switching tabs never causes a conflict.
    G2.tab('sim'); G2.tab('search'); G.tab('db'); await settle();
    assert.deepStrictEqual([notice(G), notice(G2)], ['', '']);
    // Leave G2 in step with the rest of the test.
    for (const k of ['storage', 'focus', 'pageshow']) G2.emit = () => ({});
  }

  // ---------- a failed save is shown, and can be retried ----------
  {
    S.fail = (k, v, page) => (k === KEYS.rally && page === R.id ? new Error('Quota exceeded') : null);
    setCap(R, '900'); await settle();
    assert.match(notice(R), /isn't being saved: Quota exceeded/);
    assert.strictEqual(notice(G), '');
    assert.strictEqual(R.S.job().mine.cap, 900);
    S.fail = null;
    R.click('[data-act="retrysave"]'); await settle();
    assert.deepStrictEqual([notice(R), saved(S, 'rally').mine.cap], ['', 900]);
    S.fail = k => (k === KEYS.shared ? new Error('full') : null);
    addHero(R, 'NotSavedYet'); await settle();
    assert.match(notice(R), /Custom hero changes aren't being saved: full/);
    S.fail = null;
    R.click('[data-act="retrysave"]'); await settle();
    assert.ok(notice(R) === '' && G.S.state.customHeroes.NotSavedYet);
    // Closing the page straight after an edit still saves it.
    R.tab('mine');
    R.set('[data-bind="rally.mine.cap"]', '901');
    R.emit('pagehide');
    assert.strictEqual(saved(S, 'rally').mine.cap, 901);
    await settle();
  }

  // ---------- Export: this page now, plus the newest saved data, all during the click ----------
  const exportFrom = p => {
    let opened = false, text = null;
    globalThis.showSaveFilePicker = async () => { opened = true; return { name: 'x.json', createWritable: async () => ({ write: async t => { text = t; }, close: async () => {} }) }; };
    p.click('#btn-export');
    assert.ok(opened, 'nothing is awaited before the Save window opens');
    assert.ok(p.$('#btn-export').disabled, 'one Save window at a time');
    return until(() => text != null && !p.$('#btn-export').disabled, 'export').then(() => { delete globalThis.showSaveFilePicker; return text; });
  };
  {
    S.held = true; // the Rally page hasn't been told about this change
    setCap(G, '4321'); await settle();
    R.tab('mine');
    R.set('[data-bind="rally.mine.cap"]', '1234'); // and hasn't saved its own edit yet
    const out = JSON.parse(await exportFrom(R));
    assert.deepStrictEqual([out.format, out.rally.mine.cap, out.garrison.mine.cap], ['kingshot-calc', 1234, 4321]);
    assert.deepStrictEqual(Object.keys(out.shared.customHeroes).sort(), Object.keys(R.S.state.customHeroes).sort());
    S.held = false; S.deliver(); await settle();
  }

  // ---------- Import: choose the parts, cancel, stale data, failure, and the other window ----------
  {
    const text = JSON.stringify({ format: 'kingshot-calc', version: 3, rally: { ...defaultJob('rally'), mark: 'R' }, garrison: { ...defaultJob('garrison'), mark: 'G' }, shared: { customHeroes: { Imported: hero(3), '<img src=x onerror=1>': hero(4) } } });
    const before = new Map(S.map);
    for (const bad of ['{"nope":1}', 'not json', JSON.stringify({ format: 'kingshot-calc', version: 3, rally: defaultJob('rally'), garrison: {} })]) {
      await R.importFile(bad);
      assert.strictEqual(R.$('#import-panel').childNodes.length, 0);
    }
    assert.match(R.toasts(), /Nothing was changed/);
    await R.importFile(text);
    const panel = R.$('#import-panel');
    assert.match(panel.textContent, /Rally setup \(this page\).*Garrison setup.*Custom heroes/s);
    assert.match(panel.textContent, /2 custom heroes: Imported/);
    assert.ok(![...panel.walk()].some(e => e.hasAttribute('onerror')));
    assert.deepStrictEqual(panel.querySelectorAll('[data-part]').map(x => [x.dataset.part, x.checked]), [['rally', true], ['garrison', false], ['shared', true]], 'the other job is never pre-selected');
    R.click('[data-act="cancelimport"]');
    assert.deepStrictEqual([S.map, panel.childNodes.length], [before, 0]);
    // Only the custom heroes.
    await R.importFile(text);
    R.$('[data-part="rally"]').checked = false;
    R.click('[data-act="doimport"]'); await settle();
    assert.deepStrictEqual([S.map.get(KEYS.rally), S.map.get(KEYS.garrison)], [before.get(KEYS.rally), before.get(KEYS.garrison)]);
    assert.ok(G.S.state.customHeroes.Imported && R.S.state.customHeroes.Imported);
    // The other job changed while the panel was open: nothing is imported.
    await R.importFile(text);
    R.$('[data-part="garrison"]').checked = true;
    setCap(G, '5555'); await settle();
    R.click('[data-act="doimport"]'); await settle();
    assert.match(R.toasts(), /Garrison setup changed while this was open. Nothing was imported/);
    assert.ok(!saved(S, 'rally').mark && !saved(S, 'garrison').mark);
    // This page's own edits while it's open don't get in the way, but a failed write undoes everything.
    await R.importFile(text);
    R.$('[data-part="garrison"]').checked = true;
    R.S.job().mine.cap = 77; R.S.save(); await settle();
    const now = new Map(S.map);
    S.fail = (k, v) => (k === KEYS.garrison && /"mark":"G"/.test(v || '') ? new Error('Quota exceeded') : null);
    R.click('[data-act="doimport"]'); await settle();
    S.fail = null;
    assert.match(R.toasts(), /The import failed: Quota exceeded. Nothing was changed/);
    assert.deepStrictEqual([S.map, R.S.job().mine.cap], [now, 77]);
    await settle();
    assert.deepStrictEqual([notice(R), notice(G)], ['', ''], 'the undone import leaves no conflict behind');
    // Both jobs, confirmed. The Garrison window must choose, and can't save its old data over it.
    R.click('[data-act="doimport"]'); await settle();
    assert.ok(R.asked.at(-1).includes('Rally and Garrison'));
    assert.deepStrictEqual([saved(S, 'rally').mark, saved(S, 'garrison').mark, R.S.job().mark], ['R', 'G', 'R']);
    assert.match(notice(G), /or by an import/);
    setCap(G, '6666'); await settle();
    assert.deepStrictEqual([saved(S, 'garrison').mark, saved(S, 'garrison').mine.cap], ['G', '']);
    G.click('[data-act="loadnewer"]'); await settle();
    assert.deepStrictEqual([G.S.job().mark, notice(G)], ['G', '']);
    setCap(R, '42'); await settle();
    assert.strictEqual(saved(S, 'rally').mine.cap, 42, 'the importing page keeps saving');
    // An old file only has a rally job. Opened on the Garrison page, it isn't ticked for you.
    await G.importFile(V1);
    assert.match(G.$('#import-panel').textContent, /earlier version of the app, which only had the Rally setup/);
    assert.deepStrictEqual(G.$('#import-panel').querySelectorAll('[data-part]').map(x => [x.dataset.part, x.checked]), [['rally', false], ['shared', true]]);
    const garrisonText = S.map.get(KEYS.garrison);
    G.$('[data-part="rally"]').checked = true;
    G.click('[data-act="doimport"]'); await settle();
    assert.deepStrictEqual([saved(S, 'rally').mine.cap, S.map.get(KEYS.garrison) === garrisonText], [123, true]);
    assert.match(notice(R), /Not saving: this Rally setup was changed/);
    R.click('[data-act="loadnewer"]'); await settle();
    assert.strictEqual(R.S.job().mine.cap, 123);
    // An export imports back unchanged.
    const all = await exportFrom(R);
    await R.importFile(all);
    R.$('[data-part="garrison"]').checked = true;
    R.click('[data-act="doimport"]'); await settle();
    G.click('[data-act="loadnewer"]'); await settle();
    assert.deepStrictEqual(JSON.parse(await exportFrom(R)), JSON.parse(all));
  }

  // ---------- Reset only resets this page ----------
  {
    setCap(R, '11'); setCap(G, '22'); await settle();
    const garrison = S.map.get(KEYS.garrison), heroes = Object.keys(G.S.state.customHeroes);
    R.answer = false; R.click('#btn-reset'); await settle();
    assert.strictEqual(saved(S, 'rally').mine.cap, 11);
    R.answer = true; R.click('#btn-reset'); await settle();
    assert.match(R.asked.at(-1), /Reset everything on the Rally page.*Garrison setup and custom heroes won't change/);
    assert.deepStrictEqual([saved(S, 'rally').mine.cap, S.map.get(KEYS.garrison) === garrison, Object.keys(G.S.state.customHeroes)], ['', true, heroes]);
    assert.strictEqual(notice(G), '');
  }

  // ---------- copying from the other job ----------
  {
    const rallyText = () => S.map.get(KEYS.rally);
    R.tab('mine'); R.set('[data-bind="rally.mine.stats.inf.atk"]', '401'); await settle();
    G.tab('mine');
    G.set('[data-copysrc="garrison.mine"]', 'rally:mine');
    assert.ok(G.$('#tab-mine').textContent.includes('401'), 'the preview shows what\'s saved now');
    assert.deepStrictEqual(G.$('[data-act="copyaccount"]').parentNode.parentNode.querySelectorAll('th').map(x => x.textContent).slice(1),
      ['Attack %', 'Defense %', 'Lethality %', 'Health %'], 'stats are in the in-game order');
    // It changed after the preview: show the new values, and copy nothing yet.
    R.set('[data-bind="rally.mine.stats.inf.atk"]', '402'); await settle();
    const asked = G.asked.length, before = JSON.stringify(G.S.job());
    G.click('[data-act="copyaccount"]');
    assert.ok(G.asked.length === asked && JSON.stringify(G.S.job()) === before && G.$('#tab-mine').textContent.includes('402'));
    // It changes while the question is open: same again.
    G.answer = () => {
      const o = JSON.parse(rallyText());
      o.rev = '999-other'; o.job.mine.stats.inf.atk = '403';
      S.map.set(KEYS.rally, JSON.stringify(o));
      return true;
    };
    G.click('[data-act="copyaccount"]');
    assert.strictEqual(JSON.stringify(G.S.job()), before);
    assert.match(G.toasts(), /has changed in the other window/);
    G.answer = false;
    G.click('[data-act="copysetup"]');
    assert.strictEqual(JSON.stringify(G.S.job()), before, 'cancelling copies nothing');
    G.answer = true;
    const source = rallyText();
    G.click('[data-act="copysetup"]'); await settle();
    const mine = G.S.job().mine;
    assert.deepStrictEqual([String(mine.stats.inf.atk), mine.role, mine.name], ['403', 'garrison', 'My garrison']);
    assert.strictEqual(rallyText(), source, 'the source never changes');
    assert.strictEqual(String(saved(S, 'garrison').mine.stats.inf.atk), '403');
  }
  assert.deepStrictEqual(errors.map(e => e.stack || e), []);
  console.log(`  two pages ${locked ? 'with' : 'without'} navigator.locks: ok`);
}
console.log('ok: windows');
process.exit(0);
