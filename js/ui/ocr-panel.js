// Screenshot panel: upload, read, and apply. All of its code is here, moved from app.js as one
// block, so it can be replaced as one block (feat/report-ocr).
//
// How it fits in
//  - renderSide() gives each editor a mount point, <div data-ocr-mount="mode:sideId">, and calls
//    mountOcrPanel(mount, { mode, sideId }). sideId is 'mine', 'enemy' or a threat id ('t3'), and
//    it never changes.
//  - An upload is tied to the panel it started in and to the epoch at that moment. Results stay in
//    that panel, and the user chooses the destination from this page's sides (threats included).
//  - Changes only go through applySidePatch() in state.js.
import { TYPES } from '../db.js';
import { recognize, parseReport } from '../ocr.js';
import { epoch, listSides, sideKey, sideLabel, applySidePatch } from '../state.js';
import { $, esc, fmt, tname, opts, registerActions, toast } from './dom.js';

// ---------------- OCR ----------------
const files = {};
export async function handleFiles(key, list) {
  const el = panels.get(key);
  if (!el) return;
  const startedIn = epoch;             // captured now: replacing the job later cancels it
  const run = (runs[key] = {});        // a newer upload in the same panel replaces this one
  const stale = () => startedIn !== epoch || runs[key] !== run;
  const box = $(`[data-ocr="${key}"]`, el);
  const crop = $(`[data-crop="${key}"]`, el).value;
  delete lastParsed[key];              // a redraw must not bring back the previous result
  files[key] = [...list];
  $(`[data-thumbs="${key}"]`, el).innerHTML = files[key].map(f => `<img src="${URL.createObjectURL(f)}" alt="">`).join('');
  box.innerHTML = `<div class="small muted">Reading…</div><div class="progress"><div></div></div>`;
  const bar = $('.progress > div', box);
  let text = '';
  try {
    for (let i = 0; i < files[key].length; i++) {
      text += '\n' + await recognize(files[key][i], crop, p => { bar.style.width = ((i + p) / files[key].length * 100) + '%'; });
    }
  } catch (e) {
    if (stale()) return;
    box.innerHTML = `<p class="danger small">${esc(e.message)}</p>`;
    return;
  }
  if (stale()) return;
  lastParsed[key] = { ...parseReport(text), text, epoch: startedIn };
  showResult(key);
}

// Redrawn whenever the panel is shown again, so the destinations are up to date.
function showResult(key) {
  const box = $(`[data-ocr="${key}"]`, panels.get(key));
  const parsed = lastParsed[key], text = parsed.text;
  const { sideId } = fromId(key);
  const col = (side, i) => {
    const cells = TYPES.flatMap(t => ['atk', 'let', 'def', 'hp'].map(k => side.stats[t][k])).filter(v => v != null).length;
    const tr = TYPES.filter(t => side.troops[t] != null).length;
    return `<div class="card" style="padding:10px">
      <b>${parsed.sides.length > 1 ? (i ? 'Right column' : 'Left column') : 'Detected'}</b> <span class="muted small">${cells}/12 stats · ${tr}/3 troop counts</span>
      <table class="small">${TYPES.map(t => `<tr><td>${tname(t)}</td>${['atk', 'let', 'def', 'hp'].map(k => `<td class="num">${side.stats[t][k] ?? '—'}${side.stats[t][k] != null ? '%' : ''}</td>`).join('')}<td class="num">${fmt(side.troops[t])}</td></tr>`).join('')}</table>
      <div class="row" style="margin-top:6px">
        ${listSides().sort((a, b) => (b.sideId === sideId) - (a.sideId === sideId)).map(d => `<button class="${d.sideId === sideId ? 'primary' : 'ghost'}" data-act="applyocr" data-key="${key}" data-side="${i}" data-to="${d.mode}:${d.sideId}">Apply to ${esc(d.label)}</button>`).join('')}
      </div></div>`;
  };
  box.innerHTML = `
    <h3 style="margin-top:12px">Read from report</h3>
    ${parsed.found ? parsed.sides.map(col).join('') : '<p class="small warn">No stat lines recognized. Try "left half only" / "right half only", a sharper screenshot, or type the values in.</p>'}
    <p class="small muted">Columns: Attack · Lethality · Defense · Health · troops. Troop counts go to the leader row.</p>
    <details><summary>Raw OCR text</summary><pre class="raw">${esc(text)}</pre></details>`;
}
const lastParsed = {};
function applyOcr(fromKey, sideIdx, toKey) {
  const parsed = lastParsed[fromKey];
  const p = parsed?.sides[sideIdx];
  if (!p) return;
  const { mode, sideId } = fromId(toKey);
  // A report can't tell which side is attacking, so the user picks the destination and its role stays.
  const ok = applySidePatch(mode, sideId, { stats: p.stats, troops: p.troops }, { epoch: parsed.epoch });
  toast(ok ? `Applied to ${sideLabel(sideKey(mode, sideId))}` : 'That side no longer exists, so nothing was changed');
}

// ---------- panels ----------
const panels = new Map(); // panel id → its element, kept while other tabs or rallies are shown
const runs = {};
const toId = ({ mode, sideId }) => `${mode}:${sideId}`;
const fromId = id => { const [mode, sideId] = id.split(':'); return { mode, sideId }; };

// Put the panel for { mode, sideId } inside `mount`. The same element is reused each time, so
// uploads in progress and results survive re-renders and tab and rally switches.
export function mountOcrPanel(mount, ref) {
  const id = toId(ref);
  let el = panels.get(id);
  if (!el) {
    el = document.createElement('div');
    el.innerHTML = `
      <div class="drop" data-drop="${id}" role="button" tabindex="0">Drop screenshots here, paste them, or click to choose<input type="file" accept="image/*" multiple hidden data-file="${id}"></div>
      <div class="row" style="margin-top:8px">
        <label class="small">Read <select data-crop="${id}">${opts([['full', 'whole image (2 columns)'], ['left', 'left half only'], ['right', 'right half only']], 'full')}</select></label>
      </div>
      <div class="thumbs" data-thumbs="${id}"></div>
      <div data-ocr="${id}"></div>`;
    panels.set(id, el);
  }
  mount.appendChild(el);
  if (lastParsed[id]) showResult(id);
}

// After an import, a reset, or loading a newer version, old screenshots belong to data that's gone.
export function resetOcrPanels() {
  panels.clear();
  for (const o of [files, lastParsed, runs]) for (const k of Object.keys(o)) delete o[k];
}

// Wires drop, click and paste once. currentSide() returns the { mode, sideId } of the side editor
// on screen, or null. It's read when the paste happens, before any reading starts.
export function bindOcr({ currentSide }) {
  registerActions({ applyocr: d => applyOcr(d.key, +d.side, d.to) });
  const images = list => [...list].filter(f => f.type.startsWith('image/'));
  document.addEventListener('change', e => {
    if (!e.target.matches?.('[data-file]')) return;
    handleFiles(e.target.dataset.file, e.target.files);
    e.target.value = ''; // so the same file can be chosen again
  });
  document.addEventListener('click', e => {
    const drop = e.target.closest?.('[data-drop]');
    if (drop && !e.target.matches('input')) $('input[type=file]', drop).click();
  });
  document.addEventListener('keydown', e => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('[data-drop]')) { e.preventDefault(); $('input[type=file]', e.target).click(); }
  });
  document.addEventListener('dragover', e => { const d = e.target.closest?.('[data-drop]'); if (d) { e.preventDefault(); d.classList.add('hover'); } });
  document.addEventListener('dragleave', e => { const d = e.target.closest?.('[data-drop]'); if (d) d.classList.remove('hover'); });
  document.addEventListener('drop', e => {
    const d = e.target.closest?.('[data-drop]');
    if (!d) return;
    e.preventDefault(); d.classList.remove('hover');
    handleFiles(d.dataset.drop, images(e.dataTransfer.files));
  });
  document.addEventListener('paste', e => {
    const ref = currentSide();
    const imgs = images(e.clipboardData?.files || []);
    if (ref && imgs.length) handleFiles(toId(ref), imgs);
  });
}
