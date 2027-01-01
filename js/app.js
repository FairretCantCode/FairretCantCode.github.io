// Starts a workspace page (rally.html or garrison.html): tabs, form fields and header controls.
// The page's <body data-job> decides the job (js/job.js). Each tab's code is in js/ui/. State and
// saving are in js/state.js.
import { JOB } from './job.js';
import { CASUALTY_PRESETS } from './casualties.js';
import { ratioToTroops } from './army.js';
import { parseNum, formatQty } from './numfmt.js';
import { saveTextFile } from './save-file.js';
import {
  save, getPath, setPath, job, sideAt, rowPath, SIDE_KEY, enemyKey, exportText, exportSideText, listSides,
  dropResults, onReplace, onSidePatched, onSaveStatus, onHeroesChanged,
} from './state.js';
import { $, esc, opts, actions, keepFocus, toast, bindDisclosure, MAX_GEN } from './ui/dom.js';
import { view, nav, TABS, currentSide } from './ui/view.js';
import { bindTierPickers } from './ui-troops.js';
import { renderSide, refreshSide, chooseCopySource, tierChanged } from './ui/side.js';
import { renderThreats } from './ui/threats.js';
import { renderStats, refreshStats } from './ui/stats.js';
import { renderSim, refreshCasualties } from './ui/simulate.js';
import { renderSearch } from './ui/search.js';
import { renderChain, scheduleChain } from './ui/chain.js';
import { renderDb, loadKingshotPro, setHeroFilter } from './ui/database.js';
import { bindOcr, resetOcrPanels } from './ui/ocr-panel.js';
import { renderNotice, openImport, askReset } from './ui/data.js';

// ---------------- windows ----------------
// Links between the pages use named windows (target="kingshot-rally" / "kingshot-garrison"). This
// names the window after the page in it, so this page's link to the other job can't replace it.
// Also done when coming back with the Back button.
const nameWindow = () => { window.name = `kingshot-${JOB}`; };
nameWindow();
window.addEventListener('pageshow', nameWindow);

// ---------------- tabs ----------------
let redrawWaiting = false; // see redrawIfSafe
const RENDER = {
  enemy: () => (JOB === 'garrison' ? renderThreats() : renderSide(enemyKey())),
  mine: () => renderSide(`${JOB}.mine`),
  stats: renderStats, sim: renderSim, search: renderSearch, chain: renderChain, db: renderDb,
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

// The open tab has its own key, not part of the job, so switching tabs can't cause a conflict.
const TAB_KEY = `kingshot-calc-tab-${JOB}`;
const savedTab = () => { try { return window.localStorage.getItem(TAB_KEY); } catch { return null; } };

function show(tab) {
  redrawWaiting = false; // the tab is about to be drawn with the newest data
  if (!TABS.some(([id]) => id === tab)) tab = 'enemy';
  view.tab = tab;
  try { window.localStorage.setItem(TAB_KEY, tab); } catch { /* only a convenience */ }
  $('#tabs').innerHTML = TABS.map(([id, label]) =>
    `<button data-tab="${id}" class="${id === tab ? 'on' : ''}" ${id === tab ? 'aria-current="page"' : ''}>${label}</button>`).join('');
  // Only the open tab has content. Every tab is redrawn from state when it opens.
  document.querySelectorAll('.tab').forEach(s => {
    const on = s.id === `tab-${tab}`;
    s.classList.toggle('on', on);
    if (!on) s.innerHTML = '';
  });
  renderCurrent();
}
nav.show = tab => { show(tab); $(`#tabs [data-tab="${view.tab}"]`)?.focus?.(); };
nav.renderCurrent = renderCurrent;

// What to export: everything, or one of this page's sides. Redrawn when the menu opens, because
// incoming rallies can be added, renamed and removed.
function syncExport() {
  const el = $('#export-what'), cur = el.value, list = [['', 'Both setups'], ...listSides().map(x => [x.sideId, `${x.label} only`])];
  el.innerHTML = opts(list, list.some(([v]) => v === cur) ? cur : '');
}
document.addEventListener('click', e => { if (e.target.closest?.('.menu > summary')) syncExport(); });

function syncHeader() {
  syncExport();
  $('#opt-gen').innerHTML = opts([[0, 'All'], ...Array.from({ length: MAX_GEN }, (_, i) => [i + 1, `Gen ${i + 1}`])], job().maxGen);
  $('#opt-gen').value = String(+job().maxGen || 0);
  $('#opt-tiermode').value = job().tierMode || 'blend';
  $('#opt-fatigue').checked = !!job().fatigue;
  // Settings are in a menu, so any that change results are also shown next to it.
  const on = [+job().maxGen ? `Up to Gen ${+job().maxGen}` : '', { strong: 'Strongest tier first', weak: 'Weakest tier first' }[job().tierMode], job().fatigue ? 'Fatigue on' : ''];
  $('#active-settings').innerHTML = on.filter(Boolean).map(t => `<span class="badge gold">${t}</span>`).join('');
}

// ---------------- custom heroes changed in the other window ----------------
// They're used straight away, but hero lists are only redrawn when that can't disturb anything:
// not while a field has focus, an entry is invalid, or a new hero is half typed. Search results
// are kept, and marked as out of date where they use the old heroes.
function redrawIfSafe() {
  if (!redrawWaiting) return;
  const main = $('main'), active = document.activeElement;
  if (active?.matches?.('input, select, textarea') && active.closest('main')) return;
  if (main.querySelector('input.bad')) return; // not just '.bad', which result badges use too
  if (['#nh-name', '#nh-chance', '#nh-v1', '#nh-v2'].some(id => $(id)?.value)) return;
  if ($('#search-prog') && !$('#search-prog').hidden) return; // wait for the search to finish
  redrawWaiting = false;
  keepFocus(renderCurrent);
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
    if (view.tab === 'stats') { refreshStats(); return; }
    if (el.dataset.rerender) renderSide(key); else refreshSide(key);
    return;
  }
  const area = path.split('.')[1];
  if (area === 'casualty' && path.endsWith('.type') && CASUALTY_PRESETS[v]?.attDeadPct != null) {
    job().casualty.attDeadPct = CASUALTY_PRESETS[v].attDeadPct;
    job().casualty.defDeadPct = CASUALTY_PRESETS[v].defDeadPct;
  }
  save();
  if (el.hasAttribute('data-rename')) return;
  if (area === 'statStep' || area === 'statGoal') { refreshStats(); return; }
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
  if (sm) sm.textContent = 'Heroes they can bring: ' + (j.avail.heroes.join(', ') || (j.hero ? j.hero + ' (picked)' : 'none'));
}

document.addEventListener('focusout', e => {
  setTimeout(redrawIfSafe, 0); // after focus has moved
  const el = e.target;
  if (!el.matches?.('input.qty[data-parse]')) return;
  const v = parseNum(el.value);
  if (v !== '' && !Number.isNaN(v)) el.value = formatQty(v);
});

document.addEventListener('click', e => {
  const tab = e.target.closest('[data-tab]');
  if (tab) { show(tab.dataset.tab); $(`#tabs [data-tab="${view.tab}"]`)?.focus?.(); return; }
  const a = e.target.closest('[data-act]');
  if (a && actions[a.dataset.act]) actions[a.dataset.act](a.dataset);
});

// ---------------- header ----------------
// These are saved for this page's job only. They change every fight, so earlier results no longer
// apply.
function settingChanged(msg) { dropResults(); save(); syncHeader(); keepFocus(renderCurrent); toast(msg); }
$('#opt-gen').addEventListener('change', e => { job().maxGen = +e.target.value; settingChanged(job().maxGen ? `Showing heroes up to Gen ${job().maxGen}` : 'Showing all generations'); });
$('#opt-tiermode').addEventListener('change', e => {
  job().tierMode = e.target.value;
  settingChanged({ blend: 'Mixed tiers fight as one blended squad', strong: 'Highest tier fights first, then the next batch', weak: 'Lowest tier fights first, then the next batch' }[job().tierMode]);
});
$('#opt-fatigue').addEventListener('change', e => { job().fatigue = e.target.checked; settingChanged(job().fatigue ? 'Fatigue on' : 'Fatigue off'); });
$('#btn-reset').addEventListener('click', askReset);
// Export: everything, or one side (exportSideText). For everything, `text` has this page's job as it is now, plus the other job and custom heroes read
// fresh from storage. It's built synchronously, and nothing may be awaited before saveTextFile():
// browsers only open a Save window directly from the click.
$('#btn-export').addEventListener('click', async e => {
  const side = listSides().find(x => x.sideId === $('#export-what').value);
  const text = side ? exportSideText(side.sideId) : exportText();
  const btn = e.target.closest('button');
  btn.disabled = true; // one Save window at a time
  try {
    const r = await saveTextFile(text, side ? { suggested: `kingshot ${side.label}`, remember: false } : {});
    if (r.status === 'saved') toast(`Saved ${r.name}`);
    if (r.status === 'downloading') toast(`Download started: ${r.name}`);
  } catch (err) {
    toast(`Export failed, nothing was saved: ${err.message}`);
  } finally { btn.disabled = false; }
});
$('#btn-import').addEventListener('change', e => {
  const file = e.target.files[0];
  if (file) openImport(file);
  e.target.value = ''; // so the same file can be chosen again
});

// ---------------- start ----------------
onReplace(() => { resetOcrPanels(); syncHeader(); show(view.tab); });
onSidePatched(() => { if (view.tab !== 'db') renderCurrent(); });
onSaveStatus(renderNotice);
onHeroesChanged(() => { toast('Custom heroes were updated from another window'); redrawWaiting = true; redrawIfSafe(); });
bindOcr({ currentSide });
bindDisclosure();
// Once, for every side's tier pickers.
bindTierPickers(document, { getPath, onChange: tierChanged, onError: r => toast(`Not supported: ${r}`) });
syncHeader();
renderNotice();
show(savedTab() || 'enemy');
// Tells the page's own check (in the HTML) that the app has started.
document.body.dataset.started = '1';
$('#load-error').hidden = true;
loadKingshotPro();
