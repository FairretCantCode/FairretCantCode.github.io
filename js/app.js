// Starts the app: job switch, tabs, header controls, and the shared event handlers.
// Each tab's code is in js/ui/. State is in js/state.js.
import { CASUALTY_PRESETS } from './casualties.js';
import { ratioToTroops } from './army.js';
import { parseNum, formatQty } from './numfmt.js';
import { MODES } from './migrate.js';
import {
  state, loadInfo, save, getPath, setPath, job, sideAt, rowPath, SIDE_KEY, enemyKey,
  dropResults, importData, resetAll, onReplace, onSidePatched,
} from './state.js';
import { $, esc, opts, actions, keepFocus, toast, MAX_GEN } from './ui/dom.js';
import { view, nav, TABS, currentSide } from './ui/view.js';
import { renderSide, refreshSide, chooseCopySource } from './ui/side.js';
import { renderThreats } from './ui/threats.js';
import { renderSim, refreshCasualties } from './ui/simulate.js';
import { renderSearch } from './ui/search.js';
import { renderChain, scheduleChain } from './ui/chain.js';
import { renderDb, loadKingshotPro, setHeroFilter } from './ui/database.js';
import { bindOcr, resetOcrPanels } from './ui/ocr-panel.js';

// ---------------- jobs and tabs ----------------
const RENDER = {
  enemy: () => (state.mode === 'garrison' ? renderThreats() : renderSide(enemyKey())),
  mine: () => renderSide(`${state.mode}.mine`),
  sim: renderSim, search: renderSearch, chain: renderChain, db: renderDb,
};

// Draws the current tab. An error (such as a troop tier this version doesn't know) is shown there
// instead of stopping the app, so the data can still be fixed, exported or replaced.
function renderCurrent() {
  const el = $(`#tab-${view.tab}`);
  try { RENDER[view.tab](); } catch (e) {
    console.error(e);
    el.innerHTML = `<div class="card"><h2>This tab can't be shown</h2><p>${esc(e.message)}</p><p class="muted">Your data hasn't been changed. You can export it, fix the setup on another tab, or import another file.</p></div>`;
  }
}

function show(tab) {
  if (!TABS[state.mode].some(([id]) => id === tab)) tab = 'enemy';
  view.tab = tab;
  job().tab = tab;
  save();
  $('#tabs').innerHTML = TABS[state.mode].map(([id, label], i) =>
    `<button data-tab="${id}" class="${id === tab ? 'on' : ''}" ${id === tab ? 'aria-current="page"' : ''}>${id === 'db' ? '' : `${i + 1} · `}${label}</button>`).join('');
  // Clear the other tabs, so nothing from the other job is left behind.
  document.querySelectorAll('.tab').forEach(s => {
    const on = s.id === `tab-${tab}`;
    s.classList.toggle('on', on);
    if (!on) s.innerHTML = '';
  });
  renderCurrent();
}

function setMode(mode) {
  if (!MODES.includes(mode)) return;
  state.mode = mode;
  document.body.dataset.job = mode;
  document.querySelectorAll('[data-mode]').forEach(b => {
    b.classList.toggle('on', b.dataset.mode === mode);
    b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
  });
  document.querySelectorAll('.tab').forEach(s => { s.innerHTML = ''; });
  show(job().tab);
}
nav.show = tab => { show(tab); $(`#tabs [data-tab="${view.tab}"]`)?.focus?.(); };
nav.renderCurrent = renderCurrent;

function syncHeader() {
  $('#opt-gen').innerHTML = opts([[0, 'All'], ...Array.from({ length: MAX_GEN }, (_, i) => [i + 1, `Gen ${i + 1}`])], state.maxGen);
  $('#opt-gen').value = String(+state.maxGen || 0);
  $('#opt-tiermode').value = state.tierMode || 'blend';
  $('#opt-fatigue').checked = !!state.fatigue;
}

// ---------------- form fields ----------------
function bindValue(el) {
  let v = el.type === 'checkbox' ? el.checked : el.value;
  if (el.dataset.num != null) v = +v;
  if (el.dataset.bool != null) v = !!v;
  if (el.dataset.parse != null) {
    v = parseNum(v);
    const bad = Number.isNaN(v);
    el.classList.toggle('bad', bad);
    el.setAttribute('aria-invalid', String(bad));
    el.title = bad ? 'Use a number, optionally with K, M or B (e.g. 250k, 1.5M)' : (el.classList.contains('qty') && v !== '' ? Number(v).toLocaleString() : '');
    if (bad) return undefined;
  }
  return v;
}

document.addEventListener('input', e => {
  const el = e.target;
  if (el.id === 'hero-filter') {
    const pos = el.selectionStart;
    setHeroFilter(el.value);
    const f = $('#hero-filter'); f.focus(); f.setSelectionRange(pos, pos);
    return;
  }
  if (el.dataset?.copysrc) { chooseCopySource(el.dataset.copysrc, el.value); return; }
  if (el.dataset?.heroToggle) { toggleHero(el); return; }
  const path = el.dataset?.bind;
  if (!path) return;
  const v = bindValue(el);
  if (v === undefined || !setPath(path, v)) return;

  const key = path.match(SIDE_KEY)?.[0];
  if (key) {
    // Ratio + march entry: keep the troop counts (what the engine uses) in sync.
    const rm = path.slice(key.length + 1).match(/^(?:(leader)(?:Ratio\.\w+|March)|joiners\.(\d+)\.(?:ratio\.\w+|march))$/);
    if (rm) { const P = rowPath(key, rm[1] ? -1 : +rm[2]); setPath(P.troops, ratioToTroops(getPath(P.ratio), getPath(P.march))); }
    save();
    if (el.dataset.rerender) renderSide(key); else refreshSide(key);
    return;
  }
  const [mode, area] = path.split('.');
  if (area === 'casualty' && path.endsWith('.type') && CASUALTY_PRESETS[v]?.attDeadPct != null) {
    state[mode].casualty.attDeadPct = CASUALTY_PRESETS[v].attDeadPct;
    state[mode].casualty.defDeadPct = CASUALTY_PRESETS[v].defDeadPct;
  }
  save();
  if (el.hasAttribute('data-rename')) { if (path === enemyKey('garrison').replace(/side$/, 'name')) $('[data-threat-title]').textContent = v; return; }
  if (['data-rerender-search', 'data-rerender-sim', 'data-rerender-chain'].some(a => el.hasAttribute(a))) { renderCurrent(); return; }
  if (area === 'chain') scheduleChain();
  if (area === 'casualty' || area === 'calib') refreshCasualties();
});

function toggleHero(el) {
  const cut = el.dataset.heroToggle.lastIndexOf('.');
  const key = el.dataset.heroToggle.slice(0, cut), i = +el.dataset.heroToggle.slice(cut + 1);
  const j = sideAt(key)?.joiners[i];
  if (!j) return;
  j.avail ??= {};
  const set = new Set(j.avail.heroes || []);
  if (el.checked) set.add(el.value); else set.delete(el.value);
  j.avail.heroes = [...set].sort();
  save();
  const sm = $(`[data-hsum="${key}.${i}"]`);
  if (sm) sm.textContent = 'heroes they can bring: ' + (j.avail.heroes.join(', ') || (j.hero ? j.hero + ' (picked)' : 'none'));
}

document.addEventListener('focusout', e => {
  const el = e.target;
  if (!el.matches?.('input.qty[data-parse]')) return;
  const v = parseNum(el.value);
  if (v !== '' && !Number.isNaN(v)) el.value = formatQty(v);
});

document.addEventListener('click', e => {
  const tab = e.target.closest('[data-tab]');
  if (tab) { show(tab.dataset.tab); $(`#tabs [data-tab="${view.tab}"]`)?.focus?.(); return; }
  const mode = e.target.closest('[data-mode]');
  if (mode) { setMode(mode.dataset.mode); return; }
  const a = e.target.closest('[data-act]');
  if (a && actions[a.dataset.act]) actions[a.dataset.act](a.dataset);
});

// ---------------- header ----------------
// These change every fight, so earlier results no longer apply.
function settingChanged(msg) { dropResults(); save(); keepFocus(renderCurrent); toast(msg); }
$('#opt-gen').addEventListener('change', e => { state.maxGen = +e.target.value; settingChanged(state.maxGen ? `Showing heroes up to Gen ${state.maxGen}` : 'Showing all generations'); });
$('#opt-tiermode').addEventListener('change', e => {
  state.tierMode = e.target.value;
  settingChanged({ blend: 'Mixed tiers fight as one blended squad', strong: 'Highest tier fights first, then the next batch', weak: 'Lowest tier fights first, then the next batch' }[state.tierMode]);
});
$('#opt-fatigue').addEventListener('change', e => { state.fatigue = e.target.checked; settingChanged(state.fatigue ? 'Fatigue on' : 'Fatigue off'); });
$('#btn-reset').addEventListener('click', () => { if (confirm('Reset everything in BOTH jobs (Rally and Garrison) to the defaults? Export first if you want a copy.')) resetAll(); });
// Export (one block, so it can be replaced). `text` holds both jobs' setups and is built
// synchronously. Nothing may be awaited before saving: browsers only open a Save window
// directly from the click.
$('#btn-export').addEventListener('click', () => {
  const text = JSON.stringify(state, null, 2);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = 'kingshot-rally.json'; a.click();
});
$('#btn-import').addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const raw = JSON.parse(await file.text());
    if (!confirm(`Import this file? ${raw?.version ? 'It replaces both the Rally and Garrison setups.' : 'It\'s from an earlier version: it replaces your Rally setup, and keeps your Garrison setup.'}`)) return;
    importData(raw);
    toast('Imported');
  } catch (err) {
    toast(`Couldn't import that file: ${err instanceof SyntaxError ? 'it isn\'t a JSON export' : err.message} Nothing was changed.`);
  } finally { e.target.value = ''; }
});

// ---------------- start ----------------
onReplace(() => { resetOcrPanels(); syncHeader(); setMode(state.mode); });
onSidePatched(() => {
  if (view.tab === 'enemy' && state.mode === 'garrison') renderThreats();
  else if (view.tab !== 'db') renderCurrent();
});
bindOcr({ currentSide });
// MERGE NOTE (feat/truegold-widgets): bind the tier pickers here, once, for every side:
//   bindTierPickers(document, { getPath, onChange: tierChanged, onError: r => toast(`Not supported: ${r}`) });
// with tierChanged imported from './ui/side.js'.
syncHeader();
setMode(state.mode);
if (loadInfo.warning) toast(loadInfo.warning);
loadKingshotPro();
