// Runs the real app (index.html + js/app.js) on a small DOM stub: every tab in both jobs, keeping
// the two jobs apart, searches that finish late, screenshots, imports and escaping.
// It can't check layout or styling, so those still need a browser.
import assert from 'node:assert';
import { installDom, fire } from './helpers/dom.js';
import { defaultState } from '../js/migrate.js';

const EVIL = '"><img src=x onerror=alert(1)>\'';
// A made-up save from the previous version, with hostile text in every name.
const d = defaultState();
const v1 = {
  target: { ...d.rally.enemy, joiners: [{ player: EVIL, hero: EVIL, level: EVIL, troops: { inf: 5, cav: 0, arc: 0 } }] },
  attacker: { ...d.rally.mine, joiners: [{ player: EVIL, hero: 'Saul', level: 5, troops: { inf: 5000, cav: 0, arc: 0 }, avail: { heroes: [EVIL, 'Saul'] } }] },
  customHeroes: { [EVIL]: { cls: 'inf', rarity: EVIL, gen: 0, skills: [{ name: EVIL, ops: [['101', [1, 2, 3, 4, 5]]], chance: null, q: 'approx', note: EVIL }] }, 'A.B': { cls: 'arc', rarity: 'epic', gen: 0, skills: [{ name: 'x', ops: [['102', [1, 2, 3, 4, 5]]], chance: null, q: 'ok', note: '' }] } },
  chain: { waves: [{ name: EVIL, side: { ...d.rally.mine }, troops: { inf: 30000, cav: 30000, arc: 30000 }, reinforceTroops: { inf: '', cav: '', arc: '' } }] },
  fatigue: false, maxGen: 0, tierMode: 'blend',
  search: { ...d.rally.search, step: 25, pool: { [EVIL]: { count: 2, level: 5 }, 'A.B': { count: 1, level: 5 }, Saul: { count: 2, level: 5 }, Chenko: { count: 2, level: 5 } } },
};
const V1 = JSON.stringify(v1);
const { root, saved, alerts } = installDom({ 'kingshot-rally-calc-v1': V1 });
const errors = [];
console.error = e => errors.push(e);

// Tesseract stub: the test decides when each screenshot finishes.
const ocr = [];
globalThis.Tesseract = { recognize: () => new Promise(res => ocr.push(text => res({ data: { text } }))) };
globalThis.createImageBitmap = async () => ({ width: 10, height: 10 });
const createElement = document.createElement;
document.createElement = t => (t === 'canvas' ? { getContext: () => ({ drawImage() {} }) } : createElement(t));

await import('../js/app.js');
const S = await import('../js/state.js');
const { view } = await import('../js/ui/view.js');
const { sideRoot, tierChanged } = await import('../js/ui/side.js');
const $ = s => root.querySelector(s), $$ = s => root.querySelectorAll(s);
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, what) => { for (let i = 0; i < 1500; i++) { if (fn()) return; await wait(10); } throw new Error(`timed out: ${what}`); };
const click = sel => { const el = typeof sel === 'string' ? $(sel) : sel; assert.ok(el, `no ${sel}`); assert.ok(!el.disabled, `${sel} is disabled`); fire(el, 'click'); };
const set = (sel, v) => { const el = $(sel); assert.ok(el, `no ${sel}`); if (el.type === 'checkbox') el.checked = v; else el.value = v; fire(el, 'input'); fire(el, 'change'); };
const tab = id => click(`[data-tab="${id}"]`);
const mode = m => click(`[data-mode="${m}"]`);
const toasts = () => $$('.toast').map(t => t.textContent).join('\n');
const clean = where => {
  assert.deepStrictEqual(errors.map(e => e.stack || e), [], where);
  assert.ok(!$$('img').some(i => i.getAttribute('src') === 'x'), `unescaped HTML: ${where}`);
  assert.ok(!$$('*') || ![...root.walk()].some(e => e.hasAttribute('onerror')), `unescaped attribute: ${where}`);
};

// ---------- the old save opens as the rally job, and stays untouched ----------
assert.strictEqual(S.loadInfo.source, 'v1');
assert.strictEqual(S.state.mode, 'rally');
assert.strictEqual(saved.get('kingshot-rally-calc-v1'), V1);
assert.deepStrictEqual(S.state.rally.mine.joiners[0].avail.heroes, [EVIL, 'Saul']);

// ---------- every tab in both jobs ----------
const labels = {};
for (const m of ['rally', 'garrison']) {
  mode(m);
  labels[m] = $$('#tabs button').map(b => b.textContent);
  for (const t of ['enemy', 'mine', 'sim', 'search', 'chain', 'db']) {
    tab(t);
    assert.ok($(`#tab-${t}`).textContent.length > 100, `${m} ${t} is empty`);
    assert.ok($(`#tab-${t}`).classList.contains('on'));
    assert.strictEqual($$('.tab').filter(s => s.childNodes.length).length, 1, 'only the open tab has content');
    clean(`${m} ${t}`);
  }
}
assert.deepStrictEqual(labels.rally, ['1 · Target garrison', '2 · My rally', '3 · Simulate', '4 · Find a winning rally', '5 · Rally chain', 'Database']);
assert.deepStrictEqual(labels.garrison, ['1 · Incoming rallies', '2 · My garrison', '3 · Simulate', '4 · Find a winning garrison', '5 · Hold successive rallies', 'Database']);
// The job and each job's tab are saved.
mode('garrison'); tab('mine'); mode('rally'); tab('sim'); mode('garrison');
assert.strictEqual(view.tab, 'mine');
const stored = JSON.parse(saved.get('kingshot-calc-v2'));
assert.deepStrictEqual([stored.mode, stored.rally.tab, stored.garrison.tab], ['garrison', 'sim', 'mine']);
assert.strictEqual($('[data-mode="garrison"]').getAttribute('aria-pressed'), 'true');

// ---------- editing one job never changes the other ----------
{
  const rallyBefore = JSON.stringify(S.state.rally);
  set('[data-bind="garrison.mine.stats.inf.atk"]', '555');
  set('[data-bind="garrison.mine.cap"]', '250k');
  assert.strictEqual(S.state.garrison.mine.cap, 250000);
  set('[data-bind="garrison.mine.leaderPreset"]', 'none');
  click('[data-act="addjoiners4"]');
  assert.strictEqual(S.state.garrison.mine.joiners.length, 4);
  click('[data-act="rmjoiner"][data-i="3"]');
  click('[data-act="toggleavail"]');
  set('[data-bind="garrison.mine.joiners.0.avail.max.inf"]', '1.5K');
  set('[data-hero-toggle="garrison.mine.0"][value="Saul"]', true);
  assert.deepStrictEqual(S.state.garrison.mine.joiners[0].avail, { max: { inf: 1500 }, heroes: ['Saul'] });
  tab('search');
  set('[data-bind="garrison.search.pool.Saul.count"]', '3');
  set('[data-bind="garrison.search.step"]', '25');
  set('[data-bind="garrison.search.pool.A%2EB.count"]', '4');
  assert.strictEqual(S.state.garrison.search.pool['A.B'].count, 4, 'names with dots work');
  assert.strictEqual(S.state.garrison.search.pool.Saul.count, 3);
  // Bad numbers are flagged and not saved.
  set('[data-bind="garrison.search.pool.Saul.count"]', 'abc');
  assert.ok($('[data-bind="garrison.search.pool.Saul.count"]').classList.contains('bad') && S.state.garrison.search.pool.Saul.count === 3);
  const parsed = JSON.parse(rallyBefore); parsed.tab = S.state.rally.tab;
  assert.strictEqual(JSON.stringify(S.state.rally), JSON.stringify(parsed));
  assert.strictEqual(S.state.rally.search.pool.Saul.count, 2);
  // Count / ratio entry, in a threat's editor.
  tab('enemy');
  click('[data-act="swapentry"]');
  const k = 'garrison.threats.0.side';
  assert.strictEqual(S.getPath(k).entryMode, 'ratio');
  set(`[data-bind="${k}.leaderMarch"]`, '100K');
  for (const [t, v] of [['inf', 50], ['cav', 30], ['arc', 20]]) set(`[data-bind="${k}.leaderRatio.${t}"]`, v);
  assert.deepStrictEqual(S.getPath(k).leaderTroops, { inf: 50000, cav: 30000, arc: 20000 });
  click('[data-act="swapentry"]');
  clean('editing');
}

// ---------- incoming rallies, roles and the tier-picker hook ----------
click('[data-act="addthreat"]');
assert.strictEqual(S.state.garrison.threats.length, 2);
assert.strictEqual(S.activeThreat().id, 't2');
set('[data-bind="garrison.threats.1.name"]', EVIL);
assert.strictEqual($('[data-threat-title]').textContent, EVIL);
set('[data-bind="garrison.threats.1.weight"]', '2');
for (const [t, n] of [['inf', 10000], ['cav', 10000], ['arc', 60000]]) set(`[data-bind="garrison.threats.1.side.leaderTroops.${t}"]`, n);
assert.ok(S.state.garrison.threats.every(t => t.side.role === 'rally'));
tierChanged('garrison.threats.1.side.tiers.inf', 'T9', 'garrison.threats.1.side');
assert.strictEqual(S.state.garrison.threats[1].side.tiers.inf, 'T9', 'tier changes work for any side');
tierChanged('garrison.threats.1.side.leaderTiers.cav', 'T11', 'garrison.threats.1.side');
assert.strictEqual(S.state.garrison.threats[1].side.leaderTiers.cav, 'T11');
assert.ok(sideRoot('garrison.threats.1.side') && !sideRoot('garrison.threats.0.side') && !sideRoot('rally.enemy'));
tab('sim'); clean('simulate with two rallies');
assert.match($('#tab-sim').textContent, /Hold chance.*Draw chance/);
set('[data-bind="garrison.simThreat"]', 't2');
assert.ok($('#tab-sim').textContent.includes(EVIL));

// ---------- copying between setups asks first and keeps the role ----------
{
  tab('mine');
  const before = JSON.stringify(S.state.rally);
  set('[data-copysrc="garrison.mine"]', 'rally:mine');
  assert.deepStrictEqual([...$('[data-act="copyaccount"]').parentNode.parentNode.querySelectorAll('th')].map(x => x.textContent).slice(1),
    ['Attack %', 'Defense %', 'Lethality %', 'Health %'], 'stats are in the in-game order');
  alerts.confirm = false;
  click('[data-act="copyaccount"]');
  assert.strictEqual(S.state.garrison.mine.stats.inf.atk, 555, 'cancelling changes nothing');
  alerts.confirm = true;
  click('[data-act="copyaccount"]');
  assert.strictEqual(S.state.garrison.mine.stats.inf.atk, 290);
  assert.strictEqual(S.state.garrison.mine.role, 'garrison');
  set('[data-copysrc="garrison.mine"]', 'garrison:t2');
  click('[data-act="copysetup"]');
  assert.deepStrictEqual([S.state.garrison.mine.role, S.state.garrison.mine.leaderTroops.arc, S.state.garrison.mine.cap], ['garrison', 60000, 250000]);
  assert.strictEqual(JSON.stringify(S.state.rally), before);
  clean('copy');
}

// ---------- presets: only the one that fits, and saved mismatches are flagged ----------
{
  const ids = () => $('[data-bind="garrison.mine.leaderPreset"]').querySelectorAll('option').map(o => o.getAttribute('value'));
  assert.deepStrictEqual(ids(), ['none', 'defense']);
  S.state.garrison.mine.leaderPreset = 'offense';
  tab('mine');
  assert.deepStrictEqual(ids(), ['none', 'defense', 'offense']);
  assert.match($('#tab-mine').textContent, /this side's result is overstated/);
  tab('search');
  assert.ok($('[data-bind="garrison.search.presets.current"]').disabled && !$('[data-bind="garrison.search.presets.offense"]'));
  assert.match($('#tab-search').textContent, /Your trio isn't searched/);
  click('[data-act="search"]');
  assert.match(toasts(), /Pick at least one leader trio/);
  assert.strictEqual(S.state.garrison.mine.leaderPreset, 'offense', 'the saved choice is kept');
  S.state.garrison.mine.leaderPreset = 'none';
}

// ---------- a search that finishes after switching jobs ----------
{
  Object.assign(S.state.garrison.mine, { joiners: [], leaderTroops: { inf: 40000, cav: 30000, arc: 30000 }, cap: '' });
  S.state.garrison.search.useActual = false;
  tab('search');
  set('[data-bind="garrison.search.objective"][value="list"]', 'list');
  click('[data-act="search"]');
  assert.ok($('[data-act="search"]').disabled && S.session.garrison.jobs.search);
  mode('rally'); tab('search');
  assert.ok(!$('[data-act="search"]').disabled, 'the rally job can search at the same time');
  await until(() => !S.session.garrison.jobs.search, 'garrison search');
  assert.ok(S.session.garrison.lastSearch?.out.results.length && !S.session.rally.lastSearch);
  assert.strictEqual($('#search-out').childNodes.length, 0, 'garrison results are never shown in the rally job');
  assert.match(toasts(), /Garrison search is done/);
  const before = JSON.stringify(S.state.rally);
  const ACT = (await import('../js/ui/dom.js')).actions;
  for (const a of ['applyres', 'addwaveres', 'wr']) ACT[a]({ i: '0' });
  assert.strictEqual(JSON.stringify(S.state.rally), before, 'or applied there');
  mode('garrison'); tab('search');
  const text = $('#search-out').textContent;
  assert.match(text, /How it's ranked/); assert.match(text, /Hold chance/); assert.ok(text.includes(EVIL));
  clean('garrison results');
  click('[data-act="wr"][data-i="0"]');
  await until(() => S.session.garrison.lastSearch.out.results[0].min, 'check');
  click('[data-act="applyres"][data-i="0"]');
  const best = S.session.garrison.lastSearch.out.results[0];
  assert.deepStrictEqual(S.state.garrison.mine.joiners.filter(j => j.hero).map(j => j.hero).sort(), [...best.joiners].sort());
  assert.strictEqual(S.state.garrison.mine.role, 'garrison');
  assert.match($('#search-out').textContent, /have changed since this search/, 'it says when the results are out of date');
  // Cancelling, and settings that change every fight, drop a running search.
  for (const stop of [() => click('[data-act="cancelsearch"]'), () => { const el = $('#opt-tiermode'); el.value = 'strong'; fire(el, 'change'); }]) {
    click('[data-act="search"]');
    stop();
    await wait(150);
    assert.ok(!S.session.garrison.lastSearch && !S.session.garrison.jobs.search);
  }
  clean('cancelled search');
}

// ---------- holding successive rallies, and searching for it ----------
{
  tab('chain');
  set('[data-bind="garrison.active"]', 't1');
  click('[data-act="addwave"]');
  set('[data-bind="garrison.active"]', 't2');
  click('[data-act="addwave"]'); click('[data-act="dupwave"][data-i="1"]'); click('[data-act="upwave"][data-i="2"]'); click('[data-act="rmwave"][data-i="2"]');
  set('[data-bind="garrison.chain.waves.1.reinforceTroops.inf"]', '2K');
  click('[data-act="updwave"][data-i="1"]');
  assert.strictEqual(S.state.garrison.chain.waves.length, 2);
  assert.strictEqual(S.state.garrison.chain.waves[1].reinforceTroops.inf, 2000);
  assert.ok(S.state.garrison.chain.waves.every(w => w.side.role === 'rally'));
  assert.strictEqual(S.state.rally.chain.waves.length, 1, 'the rally chain is separate');
  await wait(250);
  assert.match($('#chain-out').textContent, /Chance to hold every wave/);
  click('[data-act="searchwaves"]');
  await until(() => S.session.garrison.lastSearch, 'waves search');
  assert.strictEqual(S.session.garrison.lastSearch.scenario.kind, 'waves');
  assert.match($('#search-out').textContent, /Waves held/);
  tab('chain'); click('[data-act="wavetothreat"][data-i="0"]');
  assert.ok(view.tab === 'enemy' && S.state.garrison.threats.length === 3);
  click('[data-act="dupthreat"][data-id="t3"]'); click('[data-act="rmthreat"][data-id="t4"]');
  assert.strictEqual(S.state.garrison.nextThreatId, 5);
  clean('successive');
}

// ---------- rally job: search, Use, + Wave, find next rally, optimizer ----------
{
  mode('rally');
  tab('search');
  click('[data-act="search"]');
  await until(() => S.session.rally.lastSearch, 'rally search');
  assert.match($('#search-out').textContent, /Win chance/);
  assert.ok($('[data-act="addwaveres"]'));
  clean('rally results');
  click('[data-act="applyres"][data-i="0"]');
  click('[data-act="addwaveres"][data-i="1"]');
  assert.strictEqual(S.state.rally.chain.waves.length, 2);
  assert.deepStrictEqual(S.state.rally.chain.waves[1].mix, S.session.rally.lastSearch.out.results[1].mix);
  tab('chain');
  assert.match($('#chain-out').textContent, /Chance to break it with a clean win/);
  set('[data-bind="rally.chainOpt.step"]', '25');
  set('[data-bind="rally.chainOpt.shared"][value=""]', '');
  assert.strictEqual(S.state.rally.chainOpt.shared, false);
  click('[data-act="optchain"]');
  mode('garrison');
  await until(() => S.session.rally.chainPlans, 'optimizer');
  assert.ok(!$('[data-act="useplan"]'));
  mode('rally');
  assert.strictEqual(view.tab, 'chain');
  click('[data-act="useplan"][data-i="0"]');
  assert.ok(S.state.rally.chain.waves.length >= 1);
  clean('optimizer');
  Object.assign(S.state.rally.chain.waves[0].troops, { inf: 3000, cav: 3000, arc: 3000 });
  tab('chain');
  click('[data-act="findnext"][data-k="0"]');
  assert.ok(view.tab === 'search' && S.session.rally.target && !S.session.rally.lastSearch);
  click('[data-act="cleartarget"]');
  assert.strictEqual(S.session.rally.target, null);
  tab('chain'); click('[data-act="loadwave"][data-i="0"]');
  assert.deepStrictEqual([view.tab, S.state.rally.mine.role], ['mine', 'rally']);
}

// ---------- screenshots and applySidePatch ----------
{
  mode('garrison'); tab('enemy'); click('[data-act="editthreat"][data-id="t2"]');
  const image = { type: 'image/png' };
  fire(document.body, 'paste', { clipboardData: { files: [image] } });
  await until(() => ocr.length === 1, 'reading');
  mode('rally'); tab('enemy'); // switch before it finishes
  const rallyBefore = JSON.stringify(S.state.rally), t1Before = JSON.stringify(S.state.garrison.threats[0]);
  ocr.shift()('Infantry Attack 401.5% 12.5%\nInfantry 12,345 54,321');
  await wait(30);
  assert.ok(!$('#tab-enemy').textContent.includes('Read from report'), 'the result isn\'t shown in the other job');
  mode('garrison'); click('[data-act="editthreat"][data-id="t2"]');
  assert.match($('#tab-enemy').textContent, /Read from report/);
  const buttons = $$('[data-act="applyocr"][data-side="0"]').map(b => b.dataset.to);
  assert.deepStrictEqual(buttons.slice().sort(), ['garrison:mine', 'garrison:t1', 'garrison:t2', 'garrison:t3']);
  assert.strictEqual(buttons[0], 'garrison:t2', 'where the upload started comes first');
  click('[data-act="applyocr"][data-side="0"][data-to="garrison:t2"]');
  const t2 = S.state.garrison.threats.find(t => t.id === 't2');
  assert.deepStrictEqual([t2.side.stats.inf.atk, t2.side.leaderTroops.inf, t2.side.role], [401.5, 12345, 'rally']);
  assert.strictEqual(JSON.stringify(S.state.rally), rallyBefore);
  assert.strictEqual(JSON.stringify(S.state.garrison.threats[0]), t1Before);
  clean('screenshot');

  // Ratio entry stays in sync, but only for the rows the patch changed.
  const side = () => S.state.garrison.threats.find(t => t.id === 't2').side;
  Object.assign(side(), { entryMode: 'ratio', leaderRatio: { inf: 1, cav: 1, arc: 1 }, leaderMarch: 3, joiners: [{ player: 'p', hero: '', level: 5, troops: { inf: 0, cav: 0, arc: 0 }, ratio: { inf: 40, cav: 30, arc: 30 }, march: '' }] });
  assert.ok(S.applySidePatch('garrison', 't2', { role: 'garrison', troops: { inf: 50, cav: 30, arc: 20 }, leaders: { inf: { hero: 'Zoe', widget: 4 } }, stats: { cav: { atk: '' } } }));
  assert.deepStrictEqual([side().leaderRatio, side().leaderMarch, side().role], [{ inf: 50, cav: 30, arc: 20 }, 100, 'rally']);
  assert.deepStrictEqual(side().joiners[0].ratio, { inf: 40, cav: 30, arc: 30 });
  assert.deepStrictEqual([side().leaders.inf.hero, side().leaders.inf.widget, side().leaders.inf.lv], ['Zoe', 4, [5, 5, 5]]);
  assert.notStrictEqual(side().stats.cav.atk, '');
  assert.ok(S.applySidePatch('garrison', 't2', { leaderMarch: 200 }));
  assert.deepStrictEqual(side().leaderTroops, { inf: 100, cav: 60, arc: 40 });
  for (const args of [['garrison', 'gone'], ['nope', 'mine'], ['garrison', 'enemy'], ['rally', 't2']]) assert.strictEqual(S.applySidePatch(...args, { troops: { inf: 1 } }), false);
  // Work that started before an import or reset is dropped, even if the same id exists afterwards.
  const startedIn = S.epoch;
  fire(document.body, 'paste', { clipboardData: { files: [image] } });
  await until(() => ocr.length === 1, 'second reading');
  S.importData(JSON.parse(JSON.stringify(S.state)));
  ocr.shift()('Infantry Attack 999%');
  await wait(30);
  assert.ok(!$('#tab-enemy').textContent.includes('Read from report'));
  assert.strictEqual(S.applySidePatch('garrison', 't2', { stats: { inf: { atk: 999 } } }, { epoch: startedIn }), false);
  assert.notStrictEqual(side().stats.inf.atk, 999);
  // Changing the generation filter doesn't cancel a screenshot.
  const e1 = S.epoch; const gen = $('#opt-gen'); gen.value = '3'; fire(gen, 'change');
  assert.ok(S.epoch === e1 && S.state.maxGen === 3);
}

// ---------- import ----------
{
  const file = text => ({ files: [{ text: async () => text }], set value(_) {} });
  const imp = async text => { const el = $('#btn-import'); el.files = file(text).files; fire(el, 'change'); await wait(20); };
  const before = JSON.stringify(S.state);
  await imp('{"nope":1}'); await imp('not json');
  assert.strictEqual(JSON.stringify(S.state), before);
  assert.match(toasts(), /Nothing was changed/);
  const garrisonBefore = JSON.stringify(S.state.garrison);
  await imp(V1);
  assert.strictEqual(JSON.stringify({ ...S.state.garrison, tab: '' }), JSON.stringify({ ...JSON.parse(garrisonBefore), tab: '' }), 'a v1 file keeps the garrison job');
  assert.strictEqual(S.state.rally.mine.joiners[0].player, EVIL);
  assert.strictEqual($('#opt-gen').value, '0', 'the header shows the imported settings');
  clean('import');
  // A side with a troop tier this version doesn't know: the tab says so, and the app still works.
  S.state.rally.mine.tiers.inf = 'TG99-future';
  tab('mine');
  assert.match($('#tab-mine').textContent, /can't be shown/);
  assert.ok(errors.length); errors.length = 0;
  tab('db'); clean('after a tab error');
  assert.strictEqual(S.state.rally.mine.tiers.inf, 'TG99-future');
  // Database: add and remove a custom hero.
  $('#nh-name').value = 'Test.Hero'; $('#nh-v1').value = '20'; $('#nh-cls').value = 'arc'; $('#nh-op1').value = '102'; $('#nh-op2').value = ''; $('#nh-chance').value = '';
  click('[data-act="addhero"]');
  assert.ok(S.state.customHeroes['Test.Hero'] && S.state.rally.search.pool['Test.Hero'] && S.state.garrison.search.pool['Test.Hero']);
  click('[data-act="rmhero"][data-h="Test.Hero"]');
  assert.ok(!S.state.customHeroes['Test.Hero']);
  set('#hero-filter', 'sau');
  clean('database');
  click('#btn-reset');
  assert.ok(alerts.asked.at(-1).includes('BOTH') && S.state.rally.mine.tiers.inf === 'T10' && S.state.garrison.threats.length === 1);
  // Export.
  let exported = null, blob = null;
  S.state.rally.mine.cap = 111; S.state.garrison.mine.cap = 222;
  URL.createObjectURL = b => { blob = b; return 'blob:test'; };
  const make = document.createElement;
  document.createElement = t => { const el = make(t); if (t === 'a') { el.click = () => { exported = el; }; } return el; };
  click('#btn-export');
  assert.ok(exported?.download.endsWith('.json') && blob, 'the export happens during the click, with nothing awaited first');
  const text = await blob.text();
  assert.deepStrictEqual([JSON.parse(text).rally.mine.cap, JSON.parse(text).garrison.mine.cap], [111, 222], 'both jobs are exported');
  const all = JSON.stringify(S.state);
  await imp(text);
  assert.strictEqual(JSON.stringify(S.state), all, 'importing an export changes nothing');
}
assert.strictEqual(saved.get('kingshot-rally-calc-v1'), V1, 'the old save was never written to');
assert.strictEqual({}.polluted, undefined);
assert.ok(!S.setPath('__proto__.polluted', 1) && {}.polluted === undefined);
console.log('ok: ui');
process.exit(0);
