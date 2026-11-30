// File versions: every page asks for the current version of every file, so an update can't mix
// new pages with old cached scripts. See scripts/version_files.mjs.
import assert from 'node:assert';
import { existsSync, readFileSync } from 'node:fs';
import { PAGES, scripts, versionedPage } from '../scripts/version_files.mjs';
import { openPage, sharedStorage } from './helpers/dom.js';

const read = f => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const APPS = ['rally.html', 'garrison.html'];

for (const page of PAGES) {
  const html = read(page);
  assert.strictEqual(versionedPage(html), html, `${page} is out of date. Run: node scripts/version_files.mjs`);
  for (const [, file] of html.matchAll(/<(?:link|script)[^>]*(?:href|src)="([^"]+)"/g)) assert.match(file, /\?v=\w{10}$/, `${page}: ${file} needs a version`);
}

// The import map lists every script, so none can come from an old copy.
const maps = APPS.map(page => JSON.parse(read(page).match(/<script type="importmap" id="versions">([\s\S]*?)<\/script>/)[1]).imports);
assert.deepStrictEqual(maps[0], maps[1]);
assert.deepStrictEqual(Object.keys(maps[0]), scripts().map(f => `./${f}`));
for (const [from, to] of Object.entries(maps[0])) assert.ok(to.startsWith(`${from}?v=`), from);

// Imports that the map can't version, or that point to missing files.
for (const file of scripts()) {
  const code = read(file);
  assert.ok(!/\bimport\s*\(|new Worker\(/.test(code), `${file}: the map and load check only cover normal imports`);
  for (const [, spec] of code.matchAll(/^(?:import|export)\b[^;]*?from\s+'([^']+)'/gm)) {
    assert.ok(spec.startsWith('.') && !spec.includes('?'), `${file}: ${spec}`);
    assert.ok(existsSync(new URL(spec, new URL(`../${file}`, import.meta.url))), `${file}: ${spec} is missing`);
  }
}

for (const page of APPS) {
  const html = read(page);
  // Browsers ignore an import map that comes after a module script.
  assert.ok(html.indexOf('type="importmap"') < html.indexOf('type="module"'), page);
  // The app has to load this stylesheet from its versioned address, not add its own copy.
  assert.match(html, /<link rel="stylesheet" href="ocr\.css\?v=\w+" data-ocr-css>/);
  // The message is in the page itself. It starts hidden, and stays hidden once the app has started.
  assert.match(html, /<div id="load-error" role="alert" hidden>/);
  const P = await openPage(page, sharedStorage());
  assert.ok(P.document.body.dataset.started, 'the app says it has started');
  assert.ok(P.$('#load-error').hidden);
  assert.strictEqual(P.$$('link[data-ocr-css]').length, 1);
}
const check = page => read(page).match(/<script id="load-check">([\s\S]*?)<\/script>/)[1];
assert.strictEqual(check('rally.html'), check('garrison.html'));

// Run the page's own check, with and without the app having started.
for (const started of [false, true]) {
  const on = {}, box = { hidden: true }, fetched = [];
  let reloads = 0;
  const retry = { addEventListener: (type, fn) => { on.retry = fn; } };
  const document = {
    body: { dataset: started ? { started: '1' } : {} },
    getElementById: id => ({ 'load-error': box, 'load-retry': retry, versions: { textContent: JSON.stringify({ imports: maps[0] }) } })[id],
    querySelectorAll: () => [{ href: 'styles.css?v=1' }],
  };
  const fetch = async (url, o) => { fetched.push([url, o.cache]); if (fetched.length === 2) throw new Error('offline'); };
  new Function('document', 'addEventListener', 'location', 'fetch', check('rally.html'))(
    document, (type, fn) => { on[type] = fn; }, { href: 'page', reload: () => { reloads++; } }, fetch);
  on.load();
  assert.strictEqual(box.hidden, started);
  if (started) continue;
  on.retry();
  assert.ok(retry.disabled);
  await new Promise(r => setTimeout(r, 5));
  assert.strictEqual(reloads, 1, 'it reloads even if a file fails');
  assert.ok(fetched.every(([, cache]) => cache === 'reload'), 'it skips cached copies');
  for (const url of ['page', 'styles.css?v=1', ...Object.values(maps[0])]) assert.ok(fetched.some(([u]) => u === url), url);
}
console.log('versions.test.js: all checks passed');
