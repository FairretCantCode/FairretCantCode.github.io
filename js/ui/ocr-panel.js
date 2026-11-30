// Screenshot panel: the upload area and page wiring. Reading is in js/ocr*.js, the review screen
// in js/ocr-ui.js, and the rules for applying values in js/ocr-patch.js.
//
//  - renderSide() gives each editor a mount point and calls mountOcrPanel(mount, { mode, sideId }).
//    sideId is 'mine', 'enemy' or a threat id ('t3'), and it never changes.
//  - An upload belongs to the panel it started in. The user checks the values there and chooses
//    the destination from this page's sides (threats included), because a report can't tell which
//    side is attacking.
//  - Changes only go through changeSide() in state.js. Replacing the job (import, reset, newer
//    version) drops every panel, including screenshots still being read.
import { resolveLevel } from '../db.js';
import { createOcrUI } from '../ocr-ui.js';
import { applyPatch } from '../ocr-patch.js';
import { epoch, heroes, listSides, changeSide } from '../state.js';
import { $, esc, opts, help } from './dom.js';

const toId = ({ mode, sideId }) => `${mode}:${sideId}`;
const fromId = id => { const [mode, sideId] = id.split(':'); return { mode, sideId }; };
const panels = new Map(); // panel id → its element, kept while other tabs or rallies are shown
let panelEpoch = epoch;   // every panel's results belong to this version of the job

const ui = createOcrUI({
  esc,
  help,
  getHeroes: heroes,
  getDestinations: () => listSides().map(s => ({ id: toId(s), label: s.label })),
  resolveLevel,
  onEmpty: id => { const el = panels.get(id); if (el) $('[data-drop]', el)?.focus(); },
  onApply(id, patch) {
    const { mode, sideId } = fromId(id);
    const done = changeSide(mode, sideId, side => applyPatch(side, patch, { heroes: heroes(), resolveLevel }), { epoch: panelEpoch });
    return done ? done.result : { applied: [], skipped: ['that setup no longer exists or was replaced'] };
  },
});

export function handleFiles(id, list) {
  const el = panels.get(id);
  if (el && list.length) ui.start(id, list, $('[data-crop]', el).value);
}

// Put the panel for { mode, sideId } inside `mount`. The same element is reused each time, so
// uploads in progress and results survive re-renders and tab and rally switches.
export function mountOcrPanel(mount, ref) {
  const live = new Set(listSides().map(toId));
  for (const old of [...panels.keys()]) if (!live.has(old)) { ui.dispose(old); panels.delete(old); }
  const id = toId(ref);
  let el = panels.get(id);
  if (!el) {
    el = document.createElement('div');
    el.innerHTML = `
      <div class="drop" data-drop="${id}" role="button" tabindex="0"><b>Choose screenshots</b> or drop or paste them here<input type="file" accept="image/*" multiple hidden data-file="${id}"></div>
      <div class="row small" style="margin-top:8px">
        <label>Read <select data-crop="${id}">${opts([['full', 'both sides'], ['left', 'left side only'], ['right', 'right side only']], 'full')}</select></label>
      </div>
      <div data-ocr="${id}"></div>`;
    panels.set(id, el);
  }
  mount.appendChild(el);
  ui.mount(id, $('[data-ocr]', el));
}

// After an import, a reset, or loading a newer version, old screenshots belong to data that's gone.
export function resetOcrPanels() {
  for (const id of panels.keys()) ui.dispose(id);
  panels.clear();
  panelEpoch = epoch;
}

// Wires drop, click and paste once. currentSide() returns the { mode, sideId } of the side editor
// on screen, or null. It's read when the paste happens, before any reading starts.
export function bindOcr({ currentSide }) {
  const images = list => [...list].filter(f => f.type.startsWith('image/'));
  document.addEventListener('change', e => {
    if (!e.target.matches?.('[data-file]')) return;
    handleFiles(e.target.dataset.file, [...e.target.files]);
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
