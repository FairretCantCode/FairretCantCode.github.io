// Saving problems, conflicts between windows, import, and reset for this page.
import { JOB, OTHER_JOB, JOB_NAMES } from '../job.js';
import { JOBS, parseFile, sidesIn, heroesUsed, usableHero } from '../migrate.js';
import { marchTroops } from '../engine.js';
import { fightSide, importedSetup } from '../roles.js';
import { presetWarning } from '../presets.js';
import { saveStatus, store, retrySave, loadNewer, keepMine, importParts, resetJob, importSide, listSides, sideKey, sideAt, sideLabel, heroes, setHero, activeThreat } from '../state.js';
import { nav } from './view.js';
import { $, esc, fmt, sum, opts, keepFocus, registerActions, toast } from './dom.js';

// ---------- notice bar ----------
// Separate from the tabs, so showing it never redraws what the user is doing.
let shown = '';
export function renderNotice() {
  const { warnings, conflict, jobError, sharedError } = saveStatus;
  const box = (text, buttons = '') => `<div class="notice"><span>${text}</span>${buttons ? `<span class="row">${buttons}</span>` : ''}</div>`;
  const html = [
    conflict ? box(`<b>Not saving: this ${JOB_NAMES[JOB]} setup was ${conflict.missing ? 'deleted from this browser\'s saved data' : 'changed in another window, or by an import'}.</b> Choose which version to keep.`,
      `<button data-act="loadnewer">${conflict.missing ? 'Start again without this window\'s version' : 'Load the newer version'}</button><button class="danger" data-act="keepmine">Keep this window's version</button>`) : '',
    jobError ? box(`<b>This ${JOB_NAMES[JOB]} setup isn't being saved:</b> ${esc(jobError)} Use Export to keep a copy.`, '<button data-act="retrysave">Try again</button>') : '',
    sharedError ? box(`<b>Custom hero changes aren't being saved:</b> ${esc(sharedError)} Use Export to keep a copy.`, '<button data-act="retrysave">Try again</button>') : '',
    ...warnings.map((w, i) => box(esc(w), `<button data-act="hidewarning" data-i="${i}">Dismiss</button>`)),
  ].join('');
  if (shown === html) return; // unchanged: don't announce it again to screen readers
  shown = html;
  keepFocus(() => { $('#notice').innerHTML = html; });
}

// ---------- import ----------
let pending = null; // { parts, seen, sides, one } (one: replace a single side, not whole setups)

const troopsOf = (side, role) => fmt(sum(marchTroops(fightSide(side, role)).n));
function describe(name, part) {
  if (name === 'shared') {
    const names = Object.keys(part.customHeroes), extra = Object.keys(part.extra).length;
    return [names.length ? `${names.length} custom hero${names.length > 1 ? 'es' : ''}: ${names.slice(0, 8).join(', ')}${names.length > 8 ? '…' : ''}` : '', extra ? `${extra} field${extra > 1 ? 's' : ''} this version doesn't use` : ''].filter(Boolean).join('. ')
      + '. Heroes with the same name are replaced, and the others are kept.';
  }
  const waves = `${part.chain.waves.length} saved wave${part.chain.waves.length === 1 ? '' : 's'}`;
  return name === 'rally'
    ? `My rally (${troopsOf(part.mine, 'rally')} troops), target garrison (${troopsOf(part.enemy, 'garrison')}), ${waves}`
    : `My garrison (${troopsOf(part.mine, 'garrison')} troops), ${part.threats.length} incoming ${part.threats.length === 1 ? 'rally' : 'rallies'}, ${waves}`;
}

export async function openImport(file) {
  let parsed;
  try { parsed = parseFile(JSON.parse(await file.text())); } catch (e) {
    toast(`Couldn't import that file: ${e instanceof SyntaxError ? 'it isn\'t a JSON export.' : e.message} Nothing was changed.`);
    return;
  }
  const seen = store.revisions();
  const sides = sidesIn(parsed, JOB);
  pending = { parts: parsed.parts, seen, sides, one: parsed.kind === 'side' };
  const row = name => {
    const part = parsed.parts[name];
    if (!part) return '';
    const label = name === 'shared' ? 'Custom heroes (shared by both pages)' : `${JOB_NAMES[name]} setup${name === JOB ? ' (this page)' : ''}`;
    const effect = name === 'shared' ? '' : name === JOB ? '. This also replaces unsaved changes in this window.' : `. If ${JOB_NAMES[name]} is open, its window will ask which version to keep.`;
    return `<label class="chk block"><input type="checkbox" data-part="${name}" ${name === OTHER_JOB ? '' : 'checked'}> <span><b>${label}</b><br><span class="small muted">${esc(describe(name, part))}${effect}</span></span></label>`;
  };
  const el = $('#import-panel');
  el.innerHTML = `<div class="card highlight" role="region" aria-label="Import">
      <h2>Import ${esc(file.name || 'file')}</h2>
      <p class="small muted">${parsed.kind === 'old' ? 'This file is from the earlier version of the app, which only had the Rally setup. ' : ''}Choose what to replace. To keep a copy of your current data, export it first.</p>
      ${parsed.kind === 'side' || !sides.length ? '' : `<div class="segmented" role="radiogroup" aria-label="What to import">${[['all', 'Whole setups'], ['one', 'One side only']].map(([v, text]) => `<label><input type="radio" name="import-mode" data-import-mode value="${v}" ${v === 'all' ? 'checked' : ''}>${text}</label>`).join('')}</div>`}
      <div data-import-all ${pending.one ? 'hidden' : ''}>${[...JOBS, 'shared'].map(row).join('')}</div>
      <div data-import-one ${pending.one ? '' : 'hidden'}>${sides.length ? oneSide(sides) : ''}</div>
      <div class="row" style="margin-top:8px"><button class="primary" data-act="doimport">Import</button><button data-act="cancelimport">Cancel</button></div>
    </div>`;
  if (sides.length) showOneSide();
  if (!bound) { bound = true; el.addEventListener('change', importChanged); }
  el.querySelector(pending.one ? 'select' : 'input')?.focus?.();
}

// ---------- import one side ----------
let bound = false;
// The side on this page that a side from the file most likely belongs in.
const likelyPlace = role => (JOB === 'rally' ? (role === 'rally' ? 'mine' : 'enemy') : (role === 'garrison' ? 'mine' : activeThreat().id));
// Sides from this page's job are listed first, and the other page's are labelled.
function oneSide(sides) {
  const fromOther = x => x.id.startsWith(`${OTHER_JOB}:`);
  const places = [...listSides().map(x => [x.sideId, x.label]), ...(JOB === 'garrison' ? [['new', 'A new incoming rally']] : [])];
  return `<div class="actionbar">
      <label>From the file <select data-import-from>${opts(sides.map(x => [x.id, `${x.label}${fromOther(x) ? ` (${JOB_NAMES[OTHER_JOB]} page)` : ''}`]), sides[0].id)}</select></label>
      <label>Goes into <select data-import-to>${opts(places, likelyPlace(sides[0].role))}</select></label></div>
    <div data-import-info></div>`;
}
const chosenSide = () => pending.sides.find(x => x.id === $('[data-import-from]').value);
const chosenPlace = () => $('[data-import-to]').value;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// Custom heroes in the file that the side uses. Heroes are shared by every side, so one this
// browser already has under that name is only replaced if the user ticks it.
function sideHeroes(x) {
  const inFile = pending.parts.shared?.customHeroes || {}, mine = heroes();
  const used = heroesUsed(x.setup).filter(h => Object.hasOwn(inFile, h) && usableHero(inFile[h]) && !same(inFile[h], mine[h]));
  return { inFile, added: used.filter(h => !mine[h]), differ: used.filter(h => mine[h]) };
}
function showOneSide() {
  const x = chosenSide(), to = chosenPlace();
  const role = to === 'new' ? 'rally' : sideKey(JOB, to) && listSides().find(s => s.sideId === to).role;
  const { added, differ } = sideHeroes(x);
  const now = to === 'new' || !sideKey(JOB, to) ? null : sideAt(sideKey(JOB, to));
  const next = importedSetup(x.setup, now || { name: x.label }, role);
  const warnings = [
    x.role !== role ? `This side was ${x.role === 'rally' ? 'leading a rally' : 'defending'} in the file, and it will be ${role === 'rally' ? 'leading a rally' : 'defending'} here. Its capacity and territory setting aren't imported.` : '',
    presetWarning(next, role),
  ].filter(Boolean);
  $('[data-import-info]').innerHTML = `<p class="small muted">${troopsOf(x.setup, x.role)} troops in the file${now ? `, ${troopsOf(now, role)} now` : ''}. Nothing else on this page changes, including the Settings menu and saved waves.</p>
    ${warnings.map(w => `<p class="note warnbox">${esc(w)}</p>`).join('')}
    ${added.length ? `<p class="small">Adds the custom hero${added.length > 1 ? 'es' : ''} it uses: ${esc(added.join(', '))}</p>` : ''}
    ${differ.length ? `<label class="chk block"><input type="checkbox" data-import-heroes> <span>Use the file's version of ${esc(differ.join(', '))}<br><span class="small muted">Yours is different. Replacing it also changes every other side that uses it. Without this, your version is kept.</span></span></label>` : ''}`;
}
function importChanged(e) {
  const d = e.target.dataset;
  if (!pending) return;
  if (d.importMode != null) {
    pending.one = e.target.value === 'one';
    $('[data-import-all]').hidden = pending.one;
    $('[data-import-one]').hidden = !pending.one;
  }
  if (d.importFrom != null) $('[data-import-to]').value = likelyPlace(chosenSide().role);
  if (d.importFrom != null || d.importTo != null) showOneSide();
}
function doImportSide() {
  const x = chosenSide(), to = chosenPlace();
  const gone = () => { closeImport(); toast('That side no longer exists, so nothing was imported. Open the file again.'); };
  if (to !== 'new') {
    const key = sideKey(JOB, to);
    if (!key) { gone(); return; }
    if (!confirm(`Replace "${sideLabel(key)}" with "${x.label}" from the file? The other side${JOB === 'garrison' ? 's' : ''} won't change.`)) return;
  }
  const { inFile, added, differ } = sideHeroes(x);
  const replace = $('[data-import-heroes]')?.checked ? differ : [];
  const label = importSide(to, x);
  if (label == null) { gone(); return; }
  for (const h of [...added, ...replace]) setHero(h, inFile[h]);
  closeImport();
  nav.renderCurrent(); // the heroes are known now
  toast(to === 'new' ? `Added ${label}` : `Imported into ${label}`);
}

function closeImport() {
  pending = null;
  $('#import-panel').innerHTML = '';
  $('#btn-import').focus?.();
}

async function doImport() {
  if (!pending) return;
  if (pending.one) { doImportSide(); return; }
  const { parts: all } = pending;
  // This window's own saves since the panel opened don't count as changes. Other windows' do.
  const seen = { ...pending.seen, ...(store.conflict ? {} : { [JOB]: store.rev }) };
  const names = [...JOBS, 'shared'].filter(n => all[n] && $(`#import-panel [data-part="${n}"]`)?.checked);
  if (!names.length) { toast('Tick at least one part to import'); return; }
  const jobs = names.filter(n => n !== 'shared').map(n => JOB_NAMES[n]);
  if (jobs.length && !confirm(`Replace the whole saved ${jobs.join(' and ')} setup?${names.includes(JOB) ? ' This window\'s current setup is replaced too.' : ''}`)) return;
  const r = await importParts(Object.fromEntries(names.map(n => [n, all[n]])), seen);
  if (r.status === 'saved') { closeImport(); toast('Imported'); return; }
  if (r.status === 'changed') {
    closeImport();
    toast(`The saved ${JOB_NAMES[r.changed]} setup changed while this was open. Nothing was imported. Open the file again to check it against the new data.`);
    return;
  }
  toast(`The import failed: ${r.error}. ${r.restored ? 'Nothing was changed.' : 'Some of the earlier data couldn\'t be put back. Check both pages before making changes.'}`);
}

// ---------- actions ----------
registerActions({
  retrysave: () => retrySave(),
  hidewarning: ({ i }) => { saveStatus.warnings.splice(+i, 1); renderNotice(); },
  loadnewer: async () => {
    if (saveStatus.unsaved && !confirm('Load the saved version? This window\'s unsaved changes will be lost.')) return;
    const r = await loadNewer();
    if (!r.error) toast('Loaded the saved version');
  },
  keepmine: async () => {
    if (!confirm(`Keep this window's ${JOB_NAMES[JOB]} setup and replace the other saved version? That version will be lost unless it's still open in another window or you've exported it.`)) return;
    const r = await keepMine();
    toast(r.status === 'saved' ? 'This window\'s version is now saved' : r.changedAgain ? 'The saved version has changed again, so nothing was replaced. Choose again.' : `Couldn't save: ${r.error || 'choose again'}`);
  },
  doimport: () => { doImport(); },
  cancelimport: closeImport,
});

export function askReset() {
  if (!confirm(`Reset everything on the ${JOB_NAMES[JOB]} page to the defaults? The ${JOB_NAMES[OTHER_JOB]} setup and custom heroes won't change. Export first if you want a copy.`)) return;
  resetJob();
  toast(`The ${JOB_NAMES[JOB]} setup was reset`);
}
