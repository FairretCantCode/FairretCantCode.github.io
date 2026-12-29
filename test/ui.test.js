// Runs the real pages (rally.html and garrison.html) on a small DOM stub: every tab, editing,
// searches, screenshots, escaping, and the start page's links. Two pages at once are in
// windows.test.js. It can't check layout or styling, so those still need a browser.
import assert from 'node:assert';
import fs from 'node:fs';
import { openPage, sharedStorage, fire, wait, until } from './helpers/dom.js';
import { defaultJob } from '../js/migrate.js';
import { KEYS, V1_KEY } from '../js/storage.js';

const EVIL = '"><img src=x onerror=alert(1)>\'';
// A made-up save from the old app, with hostile text in every name.
const d = defaultJob('rally');
const { fatigue, maxGen, tierMode, ...rallyPart } = d;
const V1 = JSON.stringify({
  target: { ...rallyPart.enemy, joiners: [{ player: EVIL, hero: EVIL, level: EVIL, troops: { inf: 5, cav: 0, arc: 0 } }] },
  attacker: { ...rallyPart.mine, joiners: [{ player: EVIL, hero: 'Saul', level: 5, troops: { inf: 5000, cav: 0, arc: 0 }, avail: { heroes: [EVIL, 'Saul'] } }] },
  customHeroes: { [EVIL]: { cls: 'inf', rarity: EVIL, gen: 0, skills: [{ name: EVIL, ops: [['101', [1, 2, 3, 4, 5]]], chance: null, q: 'approx', note: EVIL }] }, 'A.B': { cls: 'arc', rarity: 'epic', gen: 0, skills: [{ name: 'x', ops: [['102', [1, 2, 3, 4, 5]]], chance: null, q: 'ok', note: '' }] } },
  chain: { waves: [{ name: EVIL, side: rallyPart.mine, troops: { inf: 30000, cav: 30000, arc: 30000 }, reinforceTroops: { inf: '', cav: '', arc: '' } }] },
  fatigue, maxGen, tierMode,
  search: { ...rallyPart.search, step: 25, pool: { [EVIL]: { count: 2, level: 5 }, 'A.B': { count: 1, level: 5 }, Saul: { count: 2, level: 5 }, Chenko: { count: 2, level: 5 } } },
});

// The test decides when each screenshot finishes, and what's in it: ocr.shift()(report(...)).
const ocr = [];
globalThis.__readFile = () => new Promise(res => ocr.push(res));
const ok = value => ({ value, status: 'ok', confidence: 95 });
const report = left => ({ found: { stats: true, troops: !!left.troops, heroes: !!left.heroes }, warnings: [], sides: { left, right: {} } });
const errors = [];
console.error = e => errors.push(e);
const clean = (page, where) => {
  assert.deepStrictEqual(errors.map(e => e.stack || e), [], where);
  assert.ok(![...page.root.walk()].some(e => e.hasAttribute('onerror') || (e.tagName === 'img' && e.getAttribute('src') === 'x')), `unescaped HTML: ${where}`);
};
const TABS = {
  rally: ['Target garrison', 'My rally', 'Player stats', 'Simulate', 'Find a winning rally', 'Rally chain', 'Database'],
  garrison: ['Incoming rallies', 'My garrison', 'Player stats', 'Simulate', 'Find a winning garrison', 'Hold successive rallies', 'Database'],
};

// ---------- start page, and the links between pages ----------
{
  const start = await openPage('index.html', sharedStorage(), { start: false });
  const links = start.$$('a').map(a => [a.getAttribute('href'), a.getAttribute('target'), a.getAttribute('rel')]);
  assert.deepStrictEqual(links, [['rally.html', 'kingshot-rally', null], ['garrison.html', 'kingshot-garrison', null]], 'real links. rel="noopener" would open a new window every time.');
  assert.strictEqual(start.$$('script').length, 0, 'the start page needs no script');
  for (const [job, other] of [['rally', 'garrison'], ['garrison', 'rally']]) {
    const html = await openPage(`${job}.html`, sharedStorage(), { start: false });
    assert.strictEqual(html.document.body.dataset.job, job);
    assert.deepStrictEqual(html.$$('a').map(a => [a.getAttribute('href'), a.getAttribute('target')]), [[`${other}.html`, `kingshot-${other}`]]);
    assert.ok(!/(?:src|href)="\//.test(fs.readFileSync(new URL(`../${job}.html`, import.meta.url), 'utf8')), 'relative paths only');
  }
  for (const f of fs.readdirSync(new URL('../js/', import.meta.url), { recursive: true }).filter(x => x.endsWith('.js'))) {
    const src = fs.readFileSync(new URL(`../js/${f}`, import.meta.url), 'utf8');
    assert.ok(!/window\.open|\.opener/.test(src), `${f} must not open windows or use window.opener`);
    assert.ok(!/from '\//.test(src), f);
  }
}

// ---------- every tab on both pages ----------
const storage = sharedStorage({ [V1_KEY]: V1 });
const R = await openPage('rally.html', storage);
const G = await openPage('garrison.html', storage);
for (const [page, job] of [[R, 'rally'], [G, 'garrison']]) {
  assert.deepStrictEqual(page.$$('#tabs button').map(b => b.textContent), TABS[job], 'only its own tabs');
  assert.deepStrictEqual([page.S.state.mode, page.window.name, Object.keys(page.S.state).sort()], [job, `kingshot-${job}`, ['customHeroes', job, 'mode'].sort()], 'only its own job is loaded');
  page.window.name = 'kingshot-other';
  page.emit('pageshow');
  assert.strictEqual(page.window.name, `kingshot-${job}`, 'a link to the other page can\'t replace this one, also after Back');
  for (const t of ['enemy', 'mine', 'stats', 'sim', 'search', 'chain', 'db']) {
    page.tab(t);
    assert.ok(page.$(`#tab-${t}`).textContent.length > 100, `${job} ${t} is empty`);
    assert.strictEqual(page.$$('.tab').filter(s => s.childNodes.length).length, 1, 'only the open tab has content');
    clean(page, `${job} ${t}`);
  }
  const other = job === 'rally' ? 'garrison' : 'rally';
  assert.strictEqual(page.S.setPath(`${other}.mine.cap`, 1), false, 'nothing can write to the other job');
  assert.strictEqual(page.S.setPath('customHeroes.X', {}), false);
  assert.strictEqual(page.S.applySidePatch(other, 'mine', { troops: { inf: 1 } }), false);
  assert.strictEqual(page.S.getPath(`${other}.mine`), undefined);
}
assert.deepStrictEqual(R.S.state.rally.mine.joiners[0].avail.heroes, [EVIL, 'Saul']);
assert.ok(G.S.state.garrison.search.pool['A.B'], 'shared custom heroes are in the garrison pool');
// The open tab is remembered for each page, and isn't part of the job.
R.tab('sim');
await wait(20);
{
  const before = storage.map.get(KEYS.rally);
  R.tab('mine'); await wait(20);
  assert.strictEqual(storage.map.get(KEYS.rally), before, 'switching tabs doesn\'t save the job');
  const R2 = await openPage('rally.html', storage);
  assert.strictEqual(R2.view.tab, 'mine');
  assert.notStrictEqual(G.view.tab, 'mine');
}

// ---------- editing, on the garrison page ----------
{
  G.tab('mine');
  G.set('[data-bind="garrison.mine.stats.inf.atk"]', '555');
  G.set('[data-bind="garrison.mine.cap"]', '250k');
  assert.strictEqual(G.S.job().mine.cap, 250000);
  G.click('[data-act="addjoiners4"]');
  G.click('[data-act="rmjoiner"][data-i="3"]');
  assert.strictEqual(G.S.job().mine.joiners.length, 3);
  G.click('[data-act="toggleavail"]');
  G.set('[data-bind="garrison.mine.joiners.0.avail.max.inf"]', '1.5K');
  G.set('[data-hero-toggle="garrison.mine.0"][value="Saul"]', true);
  assert.deepStrictEqual(G.S.job().mine.joiners[0].avail, { max: { inf: 1500 }, heroes: ['Saul'] });
  G.tab('search');
  G.set('[data-bind="garrison.search.pool.A%2EB.count"]', '4');
  assert.strictEqual(G.S.job().search.pool['A.B'].count, 4, 'names with dots work');
  G.set('[data-bind="garrison.search.pool.Saul.count"]', '3');
  G.set('[data-bind="garrison.search.pool.Saul.count"]', 'abc');
  assert.ok(G.$('[data-bind="garrison.search.pool.Saul.count"]').classList.contains('bad') && G.S.job().search.pool.Saul.count === 3, 'bad numbers are flagged and not saved');
  // Count / ratio entry in an incoming rally's editor.
  G.tab('enemy');
  G.click('[data-act="swapentry"]');
  const k = 'garrison.threats.0.side';
  G.set(`[data-bind="${k}.leaderMarch"]`, '100K');
  for (const [t, v] of [['inf', 50], ['cav', 30], ['arc', 20]]) G.set(`[data-bind="${k}.leaderRatio.${t}"]`, v);
  assert.deepStrictEqual(G.S.getPath(k).leaderTroops, { inf: 50000, cav: 30000, arc: 20000 });
  G.click('[data-act="swapentry"]');
  // Incoming rallies, roles and the tier-picker hook.
  // One rally is one line, without a weight (it has no effect). Include shows only when it's off.
  assert.ok(!G.$('[data-bind="garrison.threats.0.weight"]') && !G.$('[data-bind="garrison.threats.0.on"]'));
  G.S.job().threats[0].on = false; G.tab('enemy');
  assert.ok(G.$('[data-bind="garrison.threats.0.on"]'), 'a rally that searches skip is never hidden');
  G.S.job().threats[0].on = true;
  G.click('[data-act="addthreat"]');
  assert.strictEqual(G.S.activeThreat().id, 't2');
  G.set('[data-bind="garrison.threats.1.name"]', EVIL);
  assert.strictEqual(G.S.job().threats[1].name, EVIL);
  G.set('[data-bind="garrison.threats.1.weight"]', '2');
  for (const [t, n] of [['inf', 10000], ['cav', 10000], ['arc', 60000]]) G.set(`[data-bind="garrison.threats.1.side.leaderTroops.${t}"]`, n);
  assert.strictEqual(G.$('[data-sum="garrison.threats.1.side"]').textContent, (80000).toLocaleString(), 'the list follows the editor');
  assert.ok(G.S.job().threats.every(t => t.side.role === 'rally'));
  const { tierChanged, sideRoot } = await G.import('ui/side.js');
  tierChanged('garrison.threats.1.side.tiers.inf', 'T9', 'garrison.threats.1.side');
  assert.strictEqual(G.S.job().threats[1].side.tiers.inf, 'T9', 'tier changes work for any side');
  assert.ok(sideRoot('garrison.threats.1.side') && !sideRoot('garrison.threats.0.side') && !sideRoot('rally.enemy'));
  G.tab('sim');
  assert.match(G.$('#tab-sim').textContent, /Hold chance.*Draw chance/);
  G.set('[data-bind="garrison.simThreat"]', 't2');
  assert.ok(G.$('#tab-sim').textContent.includes(EVIL));
  // Casualty settings.
  G.set('[data-bind="garrison.casualty.type"]', 'castle');
  assert.deepStrictEqual([G.S.job().casualty.attDeadPct, G.$('[data-bind="garrison.casualty.type"]').value], [0, 'castle']);
  G.set('[data-bind="garrison.casualty.defInfirmary"]', '10K');
  assert.strictEqual(G.S.job().casualty.defInfirmary, 10000);
  for (const [k2, v] of [['dead', 10], ['severe', 70], ['light', 20]]) G.set(`[data-bind="garrison.calib.${k2}"]`, v);
  G.click('[data-act="calib"][data-to="def"]');
  assert.deepStrictEqual([G.S.job().casualty.type, G.S.job().casualty.defDeadPct, G.S.job().casualty.lightPct], ['custom', 10, 20]);
  clean(G, 'editing');
}

// ---------- presets: only the one that fits, and saved mismatches are flagged ----------
{
  G.tab('mine');
  const ids = () => G.$('[data-bind="garrison.mine.leaderPreset"]').querySelectorAll('option').map(o => o.getAttribute('value'));
  assert.deepStrictEqual(ids(), ['none', 'defense']);
  G.S.job().mine.leaderPreset = 'offense';
  G.tab('mine');
  assert.deepStrictEqual(ids(), ['none', 'defense', 'offense']);
  assert.match(G.$('#tab-mine').textContent, /this side's result is overstated/);
  G.tab('search');
  assert.ok(G.$('[data-bind="garrison.search.presets.current"]').disabled && !G.$('[data-bind="garrison.search.presets.offense"]'));
  G.click('[data-act="search"]');
  assert.match(G.toasts(), /Pick at least one leader trio/);
  assert.strictEqual(G.S.job().mine.leaderPreset, 'offense', 'the saved choice is kept');
  G.S.job().mine.leaderPreset = 'none';
  // Generation limits apply to this page only.
  const gen = G.$('#opt-gen'); gen.value = '2'; fire(gen, 'change');
  assert.ok(!G.$('[data-bind="garrison.search.pool.Vivian.count"]') && G.$('[data-bind="garrison.search.presets.defense"]').disabled);
  assert.deepStrictEqual([G.S.job().maxGen, R.S.job().maxGen], [2, 0]);
  gen.value = '0'; fire(gen, 'change');
  const fat = G.$('#opt-fatigue'); fat.checked = true; fire(fat, 'change');
  assert.deepStrictEqual([G.S.job().fatigue, R.S.job().fatigue], [true, false]);
  fat.checked = false; fire(fat, 'change');
}

// ---------- rally page: search, Use, + Wave, waves, find next, optimizer ----------
{
  const rallies = () => R.S.job().chain.waves;
  R.tab('search');
  R.click('[data-act="search"]');
  assert.ok(R.$('[data-act="search"]').disabled && !R.$('[data-act="cancelsearch"]').hidden && !R.$('#search-prog').hidden);
  R.tab('mine');
  await until(() => R.S.session.lastSearch, 'rally search');
  assert.match(R.toasts(), /The search is done/);
  R.tab('search');
  assert.match(R.$('#search-out').textContent, /Win chance/);
  clean(R, 'rally results');
  R.click('[data-act="wr"][data-i="0"]');
  await until(() => R.S.session.lastSearch.out.results[0].min, 'check');
  R.click('[data-act="applyres"][data-i="0"]');
  const x0 = R.S.session.lastSearch.out.results[0];
  assert.deepStrictEqual(R.S.job().mine.joiners.filter(j => j.hero).map(j => j.hero).sort(), x0.joiners.filter(Boolean).sort());
  assert.match(R.$('#search-out').textContent, /have changed since this search/, 'it says when results are out of date');
  R.click('[data-act="addwaveres"][data-i="1"]');
  assert.strictEqual(rallies().length, 2);
  assert.deepStrictEqual(rallies()[1].mix, R.S.session.lastSearch.out.results[1].mix);
  R.tab('chain');
  R.click('[data-act="addwave"]'); R.click('[data-act="dupwave"][data-i="2"]'); R.click('[data-act="upwave"][data-i="3"]');
  R.click('[data-act="updwave"][data-i="2"]'); R.click('[data-act="rmwave"][data-i="3"]'); R.click('[data-act="rmwave"][data-i="2"]');
  assert.strictEqual(rallies().length, 2);
  assert.match(R.$('#chain-out').textContent, /Chance to break it/);
  R.set('[data-bind="rally.chainOpt.step"]', '25');
  R.set('[data-bind="rally.chainOpt.shared"][value=""]', '');
  assert.strictEqual(R.S.job().chainOpt.shared, false);
  R.click('[data-act="optchain"]');
  R.click('[data-act="cancelopt"]');
  await wait(100);
  assert.ok(!R.S.session.chainPlans && !R.S.session.jobs.chainopt, 'cancelled');
  R.click('[data-act="optchain"]');
  await until(() => R.S.session.chainPlans, 'optimizer');
  R.click('[data-act="useplan"][data-i="0"]');
  assert.ok(rallies().length >= 1);
  Object.assign(rallies()[0].troops, { inf: 3000, cav: 3000, arc: 3000 });
  R.tab('chain');
  R.click('[data-act="findnext"][data-k="0"]');
  assert.ok(R.view.tab === 'search' && R.S.session.target && !R.S.session.lastSearch);
  R.click('[data-act="cleartarget"]');
  assert.strictEqual(R.S.session.target, null);
  // Cancelling, and settings that change every fight, drop a running search.
  for (const stop of [() => R.click('[data-act="cancelsearch"]'), () => { const el = R.$('#opt-tiermode'); el.value = 'strong'; fire(el, 'change'); }]) {
    R.click('[data-act="search"]');
    stop();
    await wait(150);
    assert.ok(!R.S.session.lastSearch && !R.S.session.jobs.search);
  }
  R.tab('chain');
  R.click('[data-act="loadwave"][data-i="0"]');
  assert.deepStrictEqual([R.view.tab, R.S.job().mine.role], ['mine', 'rally']);
  R.tab('chain');
  R.click('[data-act="clearchain"]');
  assert.strictEqual(rallies().length, 0);
  clean(R, 'rally chain');
}

// ---------- screenshots and applySidePatch ----------
{
  const image = { type: 'image/png' };
  G.tab('enemy'); G.click('[data-act="editthreat"][data-id="t2"]');
  fire(G.document.body, 'paste', { clipboardData: { files: [image] } });
  await until(() => ocr.length === 1, 'reading');
  G.click('[data-act="editthreat"][data-id="t1"]'); // another rally before it finishes
  const t1Before = JSON.stringify(G.S.job().threats[0]);
  ocr.shift()(report({
    stats: { inf: { atk: ok(401.5), def: { value: 999, status: 'review', confidence: 40, why: 'unclear' } } },
    troops: { inf: ok(12345) },
    level: { inf: ok(8.4), cav: ok(10), arc: ok(7.4) },
    tg: { inf: { state: 'absent' }, cav: { ...ok(2), state: 'badge' }, arc: { state: 'unknown' } },
    heroes: {
      inf: { hero: ok('Helga'), stars: ok(5), level: ok(78), widget: ok(8) },
      arc: { hero: { value: null, status: 'missing', why: EVIL, candidates: [{ name: EVIL, score: 0.5 }] }, stars: ok(5) },
    },
  }));
  await wait(30);
  const APPLY = '[data-ocr-apply="0.left"]';
  assert.ok(!G.$(APPLY), 'the result isn\'t shown for another rally');
  G.click('[data-act="editthreat"][data-id="t2"]');
  assert.ok(G.$(APPLY).disabled, 'no destination is chosen for the user');
  assert.deepStrictEqual(G.$('[data-ocr-dest="0.left"]').querySelectorAll('option').map(o => o.getAttribute('value')), ['', 'garrison:mine', 'garrison:t1', 'garrison:t2'], 'only this page\'s sides');
  assert.deepStrictEqual(G.$('.ocr-side').querySelectorAll('th').slice(1, 5).map(x => x.textContent), ['Attack %', 'Defense %', 'Lethality %', 'Health %'], 'in-game order');
  assert.match(G.$('.ocr-side').textContent, /assumed/);
  const side = () => G.S.job().threats.find(t => t.id === 't2').side;
  Object.assign(side(), { statMode: 'build', leaderPreset: 'offense', widgetNotInReport: true, leaderTiers: { inf: 'T9', arc: 'T9' }, extra: { keep: 1 } });
  const old = { def: side().stats.inf.def, tier: side().tiers.arc, hero: side().leaders.arc.hero };
  // Levels are applied by default. With them unticked, the tiers stay the same and the result says so.
  const LEVELS = '[data-ocr-part="0.left.level"]';
  assert.ok(G.$(LEVELS).hasAttribute('checked') && G.$$('.ocr-side .warnbox').some(w => /Average levels replace/.test(w.textContent)));
  const tiersBefore = JSON.stringify([side().tiers, side().leaderTiers]);
  G.set('[data-ocr-dest="0.left"]', 'garrison:t2');
  G.set(LEVELS, false);
  await wait(5);
  G.click(APPLY);
  assert.strictEqual(JSON.stringify([side().tiers, side().leaderTiers]), tiersBefore);
  assert.match(G.$('.ocr-side [role="status"]').textContent, /Troop tiers weren't changed, because Average levels isn't ticked/);
  Object.assign(side(), { statMode: 'build', leaderPreset: 'offense' });
  G.set(LEVELS, true);
  G.set('[data-ocr-dest="0.left"]', 'garrison:t2');
  await wait(5);
  G.click(APPLY);
  assert.deepStrictEqual([side().stats.inf.atk, side().leaderTroops.inf, side().role], [401.5, 12345, 'rally']);
  assert.strictEqual(side().stats.inf.def, old.def, 'a doubtful value isn\'t applied until it\'s confirmed');
  assert.deepStrictEqual([side().tiers.inf, side().tiers.cav], ['L8.4', 'L10-TG2'], 'an average level isn\'t a T10.x tier');
  assert.deepStrictEqual([side().tiers.arc, side().leaderTiers], [old.tier, { arc: 'T9' }], 'an unknown badge changes nothing, and applied types lose their row tiers');
  assert.deepStrictEqual([side().leaders.inf.hero, side().leaders.inf.widget, side().leaders.inf.lv], ['Helga', 8, [5, 5, 5]]);
  assert.strictEqual(side().leaders.arc.hero, old.hero, 'an unknown hero changes nothing');
  assert.deepStrictEqual([side().statMode, side().leaderPreset, side().widgetNotInReport, side().extra], ['report', 'none', true, { keep: 1 }]);
  assert.match(G.$('#tab-enemy').textContent, /Applied to [\s\S]*Not applied or needs checking: Archer level/);
  assert.ok(!/weren't changed/.test(G.$('.ocr-side [role="status"]').textContent));
  // The tier menus show the imported levels.
  for (const [t, level] of [['inf', '8.4'], ['cav', '10']]) {
    const box = G.$(`[data-tierpick="garrison.threats.1.side.tiers.${t}"]`);
    assert.strictEqual(box.querySelector('[data-part="level"]').getAttribute('value'), level, t);
  }
  assert.strictEqual(JSON.stringify(G.S.job().threats[0]), t1Before);
  // changeSide works on a copy: an error changes nothing, the role can't change, and stale work or
  // the other page's sides are refused.
  const same = JSON.stringify(side());
  assert.throws(() => G.S.changeSide('garrison', 't2', x => { x.stats.inf.atk = 1; throw new Error('stop'); }), /stop/);
  assert.strictEqual(G.S.changeSide('garrison', 't2', x => { x.stats.inf.atk = 1; }, { epoch: G.S.epoch - 1 }), null);
  assert.strictEqual(G.S.changeSide('rally', 'mine', x => { x.stats.inf.atk = 1; }), null);
  assert.strictEqual(JSON.stringify(side()), same);
  assert.deepStrictEqual(G.S.changeSide('garrison', 't2', x => { x.role = 'garrison'; return 7; }), { result: 7 });
  assert.strictEqual(side().role, 'rally');
  clean(G, 'screenshot review');

  // Ratio entry stays in sync, but only for the rows the patch changed.
  Object.assign(side(), { entryMode: 'ratio', leaderRatio: { inf: 1, cav: 1, arc: 1 }, leaderMarch: 3, joiners: [{ player: 'p', hero: '', level: 5, troops: { inf: 0, cav: 0, arc: 0 }, ratio: { inf: 40, cav: 30, arc: 30 }, march: '' }] });
  assert.ok(G.S.applySidePatch('garrison', 't2', { role: 'garrison', troops: { inf: 50, cav: 30, arc: 20 }, leaders: { inf: { hero: 'Zoe', widget: 4 } }, stats: { cav: { atk: '' } } }));
  assert.deepStrictEqual([side().leaderRatio, side().leaderMarch, side().role], [{ inf: 50, cav: 30, arc: 20 }, 100, 'rally']);
  assert.deepStrictEqual(side().joiners[0].ratio, { inf: 40, cav: 30, arc: 30 });
  assert.deepStrictEqual([side().leaders.inf.hero, side().leaders.inf.widget, side().leaders.inf.lv], ['Zoe', 4, [5, 5, 5]]);
  assert.notStrictEqual(side().stats.cav.atk, '');
  assert.ok(G.S.applySidePatch('garrison', 't2', { leaderMarch: 200 }));
  assert.deepStrictEqual(side().leaderTroops, { inf: 100, cav: 60, arc: 40 });
  for (const args of [['garrison', 'gone'], ['nope', 'mine'], ['garrison', 'enemy'], ['rally', 'mine']]) assert.strictEqual(G.S.applySidePatch(...args, { troops: { inf: 1 } }), false);

  // Removing a screenshot clears its results but keeps what was applied.
  const applied = JSON.stringify(side());
  const buttons = () => G.$$('[data-ocr-remove]').map(b => b.dataset.ocrRemove);
  assert.deepStrictEqual(buttons(), ['0', '0'], 'one at the top, and one beside the applied message');
  G.click('[data-ocr-remove="0"]');
  assert.ok(!G.$('.ocr-file') && !G.$(APPLY) && !buttons().length);
  G.tab('mine'); G.tab('enemy');
  assert.ok(!G.$('.ocr-file'), 'it stays removed after a redraw');
  assert.strictEqual(JSON.stringify(side()), applied);

  // With several, the others keep their own results, even while one is still being read.
  fire(G.document.body, 'paste', { clipboardData: { files: [image, image, image] } });
  await until(() => ocr.length === 1, 'first of three');
  ocr.shift()(report({ stats: { inf: { atk: ok(11) } } }));
  await until(() => ocr.length === 1, 'second of three');
  assert.deepStrictEqual(buttons(), ['0']);
  G.click('[data-ocr-remove="0"]');
  assert.ok(!G.$('.ocr-file') && G.$('.progress'), 'the rest are still being read');
  ocr.shift()(report({ stats: { inf: { atk: ok(22) } } }));
  await until(() => ocr.length === 1, 'third of three');
  assert.strictEqual(G.$('[data-ocr-field="1.left.stats.inf.atk"]').getAttribute('value'), '22', 'not mixed up with the removed one');
  ocr.shift()(report({ stats: { inf: { atk: ok(33) } } }));
  await until(() => G.$('[data-ocr-field="2.left.stats.inf.atk"]'), 'all read');
  assert.ok(!G.$('[data-ocr-field="0.left.stats.inf.atk"]') && buttons().includes('all'));
  G.click('[data-ocr-remove="all"]');
  assert.ok(!G.$('.ocr-file') && !buttons().length);
  assert.strictEqual(JSON.stringify(side()), applied);
  clean(G, 'removing screenshots');

  // The stat names couldn't be read, but all 12 rows are there: they're filled in and applied, with
  // a visible note, and the user can still turn them off.
  {
    fire(G.document.body, 'paste', { clipboardData: { files: [image] } });
    await until(() => ocr.length === 1, 'a full table');
    const rows = Array.from({ length: 12 }, (_, i) => ({ left: ok(100 + i), right: ok(900 + i), label: null }));
    ocr.shift()({ ...report({ troops: { inf: ok(555) } }), order: { rows } });
    await until(() => G.$('.ocr-order'), 'the note');
    const note = G.$('.ocr-order');
    assert.match(note.textContent, /filled in by row order\. Check that the row with \+100\.0% and \+900\.0% is Infantry Attack/);
    assert.ok(note.classList.contains('warnbox') && !note.closest('details'), 'the note is always visible');
    assert.deepStrictEqual(G.$('[data-ocr-top="0"]').querySelectorAll('option').map(o => [o.textContent, o.hasAttribute('selected')]), [["don't use these stats", false], ['Infantry Attack', true]]);
    const boxes = () => G.$$('[data-ocr-field]').map(x => x.dataset.ocrField).filter(f => f.startsWith('0.right.stats.')).length;
    assert.strictEqual(boxes(), 12, 'the right side is filled in too');
    G.set('[data-ocr-top="0"]', '');
    await wait(5);
    G.set('[data-ocr-dest="0.left"]', 'garrison:t2');
    await wait(5);
    const kept = JSON.stringify(side().stats);
    G.click(APPLY);
    assert.strictEqual(JSON.stringify(side().stats), kept);
    assert.match(G.$('.ocr-side [role="status"]').textContent, /Stats weren't applied, because you chose not to use them/);
    G.set('[data-ocr-top="0"]', '0');
    await wait(5);
    G.click(APPLY);
    assert.deepStrictEqual(['inf', 'cav', 'arc'].flatMap(t => ['atk', 'def', 'let', 'hp'].map(k => side().stats[t][k])), rows.map((_, i) => 100 + i));
    G.click('[data-ocr-remove="0"]');

    // The same, without touching the choice at all.
    fire(G.document.body, 'paste', { clipboardData: { files: [image] } });
    await until(() => ocr.length === 1, 'a full table again');
    ocr.shift()({ ...report({}), order: { rows: rows.map((r, i) => ({ ...r, left: ok(200 + i) })) } });
    await until(() => G.$('[data-ocr-dest="0.left"]'), 'its review');
    G.set('[data-ocr-dest="0.left"]', 'garrison:t2');
    await wait(5);
    G.click(APPLY);
    assert.deepStrictEqual([side().stats.inf.atk, side().stats.cav.atk, side().stats.arc.hp], [200, 204, 211]);
    G.click('[data-ocr-remove="0"]');
    clean(G, 'a full table read by order');
  }

  // Some rows are cut off: no stats are used until the user says which stat a row is.
  fire(G.document.body, 'paste', { clipboardData: { files: [image] } });
  await until(() => ocr.length === 1, 'reading by order');
  const orderRows = Array.from({ length: 11 }, (_, i) => ({ left: ok(300 + i), right: ok(500 + i), label: null }));
  const rep = report({ troops: { inf: ok(777) } });
  ocr.shift()({ ...rep, order: { rows: orderRows } });
  const TOP = '[data-ocr-top="0"]', STAT = (t, k) => `[data-ocr-field="0.left.stats.${t}.${k}"]`;
  await until(() => G.$(TOP), 'the question');
  assert.match(G.$('.ocr-order').textContent, /Find the row with \+300\.0% and \+500\.0%/);
  assert.deepStrictEqual(G.$(TOP).querySelectorAll('option').map(o => o.textContent), ['choose…', 'Infantry Attack', 'Infantry Defense']);
  assert.ok(!G.$(STAT('inf', 'atk')) && G.$('[data-ocr-part="0.left.stats"]').disabled);
  const statsBefore = JSON.stringify(side().stats);
  G.set('[data-ocr-dest="0.left"]', 'garrison:t2');
  await wait(5);
  G.click(APPLY);
  assert.strictEqual(JSON.stringify(side().stats), statsBefore, 'no stats before the answer');
  assert.strictEqual(side().leaderTroops.inf, 777);
  assert.match(G.$('.ocr-side [role="status"]').textContent, /Stats weren't applied, because you haven't chosen/);
  const pickTop = async v => { G.set(TOP, v); await wait(5); };
  await pickTop('0');
  assert.deepStrictEqual([['inf', 'atk'], ['cav', 'atk'], ['arc', 'let']].map(([t, k]) => G.$(STAT(t, k)).getAttribute('value')), ['300', '304', '310']);
  assert.match(G.$('.ocr-order').textContent, /Matched by row order/);
  await pickTop('1'); // changing the answer moves every value
  assert.deepStrictEqual([['inf', 'atk'], ['inf', 'def'], ['cav', 'atk'], ['arc', 'hp']].map(([t, k]) => G.$(STAT(t, k)).getAttribute('value')), ['', '300', '303', '310']);
  await pickTop('');
  assert.ok(!G.$(STAT('inf', 'def')));
  await pickTop('1');
  const atkBefore = side().stats.inf.atk;
  G.click(APPLY);
  assert.deepStrictEqual([side().stats.inf.atk, side().stats.inf.def, side().stats.arc.hp], [atkBefore, 300, 310], 'the cut-off stat is left alone');
  G.click('[data-ocr-remove="0"]');
  assert.ok(!G.$(TOP));
  clean(G, 'reading by order');

  // A newer upload in the same panel replaces an older one that finishes later.
  fire(G.document.body, 'paste', { clipboardData: { files: [image] } });
  await until(() => ocr.length === 1, 'older');
  fire(G.document.body, 'paste', { clipboardData: { files: [image] } });
  await until(() => ocr.length === 2, 'newer');
  ocr.pop()(report({ stats: { inf: { atk: ok(222) } } })); ocr.pop()(report({ stats: { inf: { atk: ok(111) } } }));
  await wait(30);
  assert.strictEqual(G.$('[data-ocr-field="0.left.stats.inf.atk"]').value, '222');
  // A result for a removed rally can't be applied to anything.
  fire(G.document.body, 'paste', { clipboardData: { files: [image] } });
  await until(() => ocr.length === 1, 'removed');
  const t2Epoch = G.S.epoch, count = G.S.job().threats.length;
  G.click('[data-act="dupthreat"][data-id="t2"]'); // becomes t3
  G.click('[data-act="rmthreat"][data-id="t2"]');
  ocr.shift()(report({ stats: { inf: { atk: ok(333) } } }));
  await wait(30);
  assert.strictEqual(G.S.applySidePatch('garrison', 't2', { stats: { inf: { atk: 333 } } }, { epoch: t2Epoch }), false);
  assert.ok(G.S.job().threats.length === count && !JSON.stringify(G.S.job()).includes('333'));
  clean(G, 'screenshots');
}

// ---------- database, and a tab that can't be shown ----------
{
  R.tab('db');
  for (const [id, v] of [['name', 'Test.Hero'], ['v1', '20'], ['cls', 'arc'], ['op1', '102'], ['op2', ''], ['chance', '']]) R.$(`#nh-${id}`).value = v;
  R.click('[data-act="addhero"]');
  assert.ok(R.S.state.customHeroes['Test.Hero'] && R.S.job().search.pool['Test.Hero']);
  R.set('#hero-filter', 'test.h');
  assert.ok(R.$('#hero-table').textContent.includes('Test.Hero') && !R.$('#hero-table').textContent.includes('Chenko'));
  R.answer = false;
  R.click('[data-act="rmhero"][data-h="Test.Hero"]');
  assert.ok(R.S.state.customHeroes['Test.Hero'], 'deleting a shared hero asks first');
  R.answer = true;
  R.click('[data-act="rmhero"][data-h="Test.Hero"]');
  assert.ok(!R.S.state.customHeroes['Test.Hero'] && /both Rally and Garrison/.test(R.asked.at(-1)));
  clean(R, 'database');
  R.S.job().mine.tiers.inf = 'TG99-future';
  R.tab('mine');
  assert.match(R.$('#tab-mine').textContent, /can't be shown/);
  assert.ok(errors.length); errors.length = 0;
  R.tab('db'); clean(R, 'after a tab error');
  assert.strictEqual(R.S.job().mine.tiers.inf, 'TG99-future');
}
assert.strictEqual(storage.map.get(V1_KEY), V1, 'the old save was never written to');
assert.ok(!R.S.setPath('rally.__proto__.polluted', 1) && {}.polluted === undefined);

// ---------- warnings stay visible, and sections and settings behave ----------
{
  const P = await openPage('rally.html', sharedStorage());
  const visible = re => P.$$('.warnbox').some(w => re.test(w.textContent) && !w.closest('details'));
  P.tab('mine');
  P.set('[data-bind="rally.mine.leaders.inf.widget"]', '4');
  const shown = re => P.$$('.note').some(w => re.test(w.textContent) && !w.closest('details'));
  assert.ok(shown(/already include widget skills/), 'the widget note is never in a closed section');
  P.set('[data-bind="rally.mine.widgetNotInReport"]', true);
  assert.ok(visible(/added on top of your report totals/));
  P.set('[data-bind="rally.mine.widgetNotInReport"]', false);
  P.set('[data-bind="rally.mine.leaders.inf.widget"]', '0');
  assert.ok(!P.$('[data-bind="rally.mine.widgetNotInReport"]'), 'the choice is only shown when it matters');
  // Pets: the generation filter hides pets but never one that's on, and a closed panel says what's on.
  const petSel = id => P.$(`[data-bind="rally.mine.pets.${id}"]`);
  const meta = () => P.$('[data-petmeta="rally.mine"]').textContent;
  assert.strictEqual(meta(), 'None on');
  P.set('[data-bind="rally.mine.pets.panther"]', '10');
  P.set('[data-bind="rally.mine.petGen"]', '4');
  assert.ok(petSel('rhino') && petSel('panther') && !petSel('elephant') && !petSel('warBear'));
  assert.match(meta(), /Alpha Black Panther 10/);
  assert.ok(visible(/Pets and buffs are added to these report totals/));
  P.set('[data-bind="rally.mine.pets.panther"]', '0');
  assert.ok(!petSel('panther') && !visible(/Pets and buffs/));
  P.set('[data-bind="rally.mine.buffs.atk"]', '20');
  assert.strictEqual(P.$('[data-boost="rally.mine.own.atk"]').textContent.replace(/\.0/, ''), '20%');
  assert.match(meta(), /Attack \+20%/);
  P.set('[data-bind="rally.mine.buffs.atk"]', '');
  P.set('[data-bind="rally.mine.cap"]', '1K');
  P.tab('sim');
  assert.ok(visible(/over the capacity and don't fight/));
  // A player's own tier changes results, so it's shown even when player details are hidden.
  P.tab('mine');
  P.click('[data-act="addjoiner"]');
  assert.ok(!P.$('[data-tierpick="rally.mine.joiners.0.tiers.inf"]'));
  P.S.job().mine.joiners[0].tiers = { inf: 'T9' };
  P.tab('mine');
  assert.ok(P.$('[data-tierpick="rally.mine.joiners.0.tiers.inf"]'));
  // Sections stay as the user left them when the tab is redrawn.
  const skill = () => P.$('[data-panel="rally.mine.skillmod"]');
  assert.ok(!skill().hasAttribute('open'));
  fire(skill().querySelector('h2'), 'click');
  P.set('[data-bind="rally.mine.leaders.inf.lv.0"]', '3');
  assert.ok(skill().hasAttribute('open'));
  // Settings are in a menu, so any that change results are also shown next to it.
  assert.strictEqual(P.$('#active-settings').textContent, '');
  for (const [id, v] of [['#opt-gen', '2'], ['#opt-tiermode', 'weak']]) { const el = P.$(id); el.value = v; fire(el, 'change'); }
  assert.match(P.$('#active-settings').textContent, /Up to Gen 2.*Weakest tier first/);
  // Every help button has a name and some text.
  for (const t of ['enemy', 'mine', 'stats', 'sim', 'search', 'chain', 'db']) {
    P.tab(t);
    for (const b of P.$$('.help')) assert.ok(/^Help: ./.test(b.getAttribute('aria-label')) && b.dataset.help.length > 20, t);
  }
  clean(P, 'sections');
}

// ---------- "All joiners" ignores the entered players, but not the server generation ----------
{
  for (const job of ['rally', 'garrison']) {
    const P = await openPage(`${job}.html`, sharedStorage());
    const S = P.S.job().search;
    P.tab('search');
    assert.strictEqual(S.poolSource, 'manual', 'the default is unchanged');
    for (const p of Object.values(S.pool)) p.count = 0;
    S.pool.Saul.count = 1;
    const before = JSON.stringify(S.pool);
    S.poolSource = 'all'; S.step = 25;
    P.tab('search');
    assert.ok(P.$(`[data-bind="${job}.search.poolSource"][value="all"]`).hasAttribute('checked'));
    assert.ok(!P.$(`[data-bind="${job}.search.pool.Saul.count"]`), 'no numbers to enter');
    assert.match(P.$('#tab-search').textContent, /Any of \d+ heroes, at skill level 5/);
    P.click('[data-act="search"]');
    await until(() => P.S.session.lastSearch);
    const L = P.S.session.lastSearch, H = P.S.heroes();
    assert.ok(L.out.results.length && L.out.results.every(r => r.joiners.length === 4), 'every slot is filled');
    assert.ok(L.out.results.some(r => new Set(r.joiners).size < 4), 'heroes can repeat');
    assert.ok(L.out.results.every(r => r.joiners.every(h => H[h])));
    assert.strictEqual(JSON.stringify(P.S.job().search.pool), before, 'the entered numbers are kept');
    P.S.job().maxGen = 1;
    P.tab('search');
    P.click('[data-act="search"]');
    await until(() => P.S.session.lastSearch && P.S.session.lastSearch !== L);
    const used = P.S.session.lastSearch.out.results.flatMap(r => r.joiners);
    assert.ok(used.length && used.every(h => H[h].rarity !== 'legendary' || (H[h].gen || 0) <= 1), 'the generation limit still applies');
    if (job === 'rally') {
      P.tab('chain');
      assert.match(P.$('#tab-chain').textContent, /Joiners\s*all \d+ heroes, no player limit, up to Gen 1/);
    }
    clean(P, `all joiners, ${job}`);
  }
}

// ---------- layout: both troop formats, limits, details rows and info icons ----------
{
  const P = await openPage('rally.html', sharedStorage());
  P.tab('mine');
  P.click('[data-act="addjoiner"]');
  const alt = (i, part) => P.$(`[data-alt="rally.mine.${i}.${part}"]`);
  P.set('[data-bind="rally.mine.joiners.0.troops.inf"]', '30K'); P.set('[data-bind="rally.mine.joiners.0.troops.arc"]', '10K');
  assert.deepStrictEqual(['inf', 'cav', 'arc', 'march'].map(p => alt(0, p).textContent), ['75%', '0%', '25%', '40K'], 'the ratio shows under the counts');
  P.click('[data-act="swapentry"]');
  assert.strictEqual(P.S.job().mine.entryMode, 'ratio');
  assert.deepStrictEqual(['inf', 'cav', 'arc'].map(p => alt(0, p).textContent), ['30K', '0', '10K'], 'the counts show under the ratio');
  P.set('[data-bind="rally.mine.joiners.0.ratio.cav"]', '25');
  assert.strictEqual(alt(0, 'march').textContent, '125% total', 'a ratio that is scaled says so');
  P.set('[data-bind="rally.mine.cap"]', '100K');
  const over = P.$('[data-over="rally.mine"]');
  assert.match(over.textContent, /60,00\d troops are over the capacity of 100,000, so they don't march/);
  assert.ok(!over.closest('details') && over.querySelector('.warnbox'), 'always visible');
  P.set('[data-bind="rally.mine.cap"]', '');
  assert.strictEqual(over.textContent, '');

  // More opens one result, stays open when the list is redrawn, and only affects that search.
  P.S.job().search.step = 25;
  P.tab('search');
  P.click('[data-act="search"]');
  await until(() => P.S.session.lastSearch, 'results');
  const more = i => P.$(`#search-out [data-more="${i}"]`), button = i => P.$(`#search-out [data-act="morerow"][data-i="${i}"]`);
  assert.ok(more(0).hidden && button(0).getAttribute('aria-expanded') === 'false');
  fire(button(1), 'click');
  assert.ok(!more(1).hidden && more(0).hidden && button(1).getAttribute('aria-expanded') === 'true' && button(1).textContent === 'Less');
  P.tab('mine'); P.tab('search');
  assert.ok(!more(1).hidden && more(0).hidden, 'still open');
  fire(button(1), 'click');
  assert.ok(more(1).hidden);
  // Headings, info icons and options are in the same place in every section.
  for (const t of ['enemy', 'mine', 'stats', 'sim', 'search', 'chain']) {
    P.tab(t);
    const secs = P.$$(`#tab-${t} section.sec`);
    assert.ok(secs.length, t);
    for (const s of secs) assert.ok(s.querySelector('.sec-head h2') && s.querySelector('.sec-body'), t);
    for (const h of P.$$(`#tab-${t} .sec-title .help`)) assert.strictEqual(h.parentNode.querySelector('h2') && h.textContent, 'i', t);
  }
  clean(P, 'layout');
}

// ---------- player stats: base stats, raised stats and the benchmark fight ----------
{
  const P = await openPage('garrison.html', sharedStorage());
  const g = 'garrison.mine', text = n => P.$(`[data-ps="${n}"]`).textContent;
  P.tab('stats');
  P.set(`[data-bind="${g}.reportBuffs.territory"]`, true);
  P.set(`[data-bind="${g}.reportBuffs.buffs.atk"]`, '15');
  assert.deepStrictEqual([text('own.atk'), text('base.inf.atk')], ['25.0%', '180.0'], '3.5 / 1.25 - 1');
  P.set(`[data-bind="${g}.reportBuffs.from"]`, 'solo');
  assert.ok(P.$('[data-ps="territoryrow"]').hidden && text('own.atk') === '15.0%');
  // Eric's widget: his Defense skill comes off everyone, and its Health only off infantry
  P.set(`[data-bind="${g}.reportBuffs.from"]`, 'garrison');
  P.set(`[data-bind="${g}.leaders.inf.widget"]`, '10');
  assert.deepStrictEqual([text('widget.def'), text('base.inf.hp'), text('base.cav.hp')], ['15.0%', '180.0', '250.0']);
  const stats = JSON.stringify(P.S.job().mine.stats);
  assert.match(text('result'), /Add points under Raise stats/);
  P.set(`[data-bind="${g}.statPlus.inf.def"]`, '200');
  await until(() => / → /.test(text('result')), 'the benchmark');
  assert.match(text('after.inf.def'), / → /);
  assert.strictEqual(JSON.stringify(P.S.job().mine.stats), stats, 'the setup doesn\'t change');
  // Clicking a stat's effect adds the points
  P.set('[data-bind="garrison.statStep"]', '25');
  await until(() => /\+25 to/.test(text('impact')), 'the new step');
  await until(() => /Best next \+25/.test(text('best')), 'the best stat');
  assert.strictEqual(P.$$('button.gain').length, 16);
  assert.strictEqual(P.$$('button.gain.best').length, 1);
  P.click('[data-act="addplus"][data-i="inf"][data-k="def"]');
  P.click('[data-act="addplus"][data-i="all"][data-k="hp"]');
  assert.deepStrictEqual([P.S.job().mine.statPlus.inf.def, P.S.job().mine.statPlus.all.hp], [225, 25]);
  assert.match(text('after.cav.hp'), /250\.0 → 275\.0/);
  // The fewest points to win: find them, then add them
  P.set('[data-bind="garrison.statGoal"]', '60');
  P.click('[data-act="clearplus"]');
  P.click('[data-act="findmin"]');
  await until(() => /in total, for a \d/.test(text('minimum')), 'the minimum');
  P.click('[data-act="usemin"]');
  assert.ok(P.S.job().mine.statPlus);
  assert.match(text('minimum'), /Already/, 'what it found is enough');
  P.click('[data-act="clearplus"]');
  assert.ok(!P.S.job().mine.statPlus && !/ → /.test(text('result')));
  P.set('[data-bind="garrison.statSide"]', 't1');
  assert.match(text('result'), /Rally A against My garrison/);
  P.S.job().statSide = 't99'; P.tab('stats');
  assert.match(text('result'), /My garrison against Rally A/, 'a removed rally');
  clean(P, 'player stats');
}

// ---------- blocked storage is shown, and the page still works ----------
{
  const X = await openPage('garrison.html', null);
  await wait(10);
  assert.match(X.$('#notice').textContent, /can't be opened.*won't be kept/);
  X.tab('mine');
  X.set('[data-bind="garrison.mine.cap"]', '5k');
  await wait(10);
  assert.match(X.$('#notice').textContent, /isn't being saved/);
  assert.strictEqual(X.S.job().mine.cap, 5000);
  assert.strictEqual(JSON.parse(X.S.exportText()).garrison.mine.cap, 5000);
  assert.ok(X.emit('beforeunload', { preventDefault() { this.stopped = true; } }).stopped, 'it warns before closing');
}
console.log('ok: ui');
process.exit(0);
