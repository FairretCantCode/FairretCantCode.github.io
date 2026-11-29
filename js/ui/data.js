// Saving problems, conflicts between windows, import, and reset for this page.
import { JOB, OTHER_JOB, JOB_NAMES } from '../job.js';
import { JOBS, parseFile } from '../migrate.js';
import { marchTroops } from '../engine.js';
import { fightSide } from '../roles.js';
import { saveStatus, store, retrySave, loadNewer, keepMine, importParts, resetJob } from '../state.js';
import { $, esc, fmt, sum, keepFocus, registerActions, toast } from './dom.js';

// ---------- notice bar ----------
// Separate from the tabs, so showing it never redraws what the user is doing.
let shown = '';
export function renderNotice() {
  const { warnings, conflict, jobError, sharedError } = saveStatus;
  const box = (text, buttons = '') => `<div class="notice"><span>${text}</span>${buttons ? `<span class="row">${buttons}</span>` : ''}</div>`;
  const html = [
    conflict ? box(`<b>Not saving: this ${JOB_NAMES[JOB]} setup was ${conflict.missing ? 'deleted from this browser\'s saved data' : 'changed in another window, or by an import'}.</b> Your changes here are only in this window. Choose which version to keep.`,
      `<button class="ghost small" data-act="loadnewer">${conflict.missing ? 'Start again without this window\'s version' : 'Load the newer version'}</button><button class="ghost small danger" data-act="keepmine">Keep this window's version</button>`) : '',
    jobError ? box(`<b>This ${JOB_NAMES[JOB]} setup isn't being saved:</b> ${esc(jobError)} Use Export to keep a copy.`, '<button class="ghost small" data-act="retrysave">Try again</button>') : '',
    sharedError ? box(`<b>Custom hero changes aren't being saved:</b> ${esc(sharedError)} Use Export to keep a copy.`, '<button class="ghost small" data-act="retrysave">Try again</button>') : '',
    ...warnings.map((w, i) => box(esc(w), `<button class="ghost small" data-act="hidewarning" data-i="${i}">Dismiss</button>`)),
  ].join('');
  if (shown === html) return; // unchanged: don't announce it again to screen readers
  shown = html;
  keepFocus(() => { $('#notice').innerHTML = html; });
}

// ---------- import ----------
let pending = null; // { parts, seen }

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
  pending = { parts: parsed.parts, seen };
  const row = name => {
    const part = parsed.parts[name];
    if (!part) return '';
    const label = name === 'shared' ? 'Custom heroes (shared by both pages)' : `${JOB_NAMES[name]} setup${name === JOB ? ' (this page)' : ''}`;
    const effect = name === 'shared' ? '' : `Replaces everything saved for ${JOB_NAMES[name]}${name === JOB ? ', including this window\'s unsaved changes' : '. If its window is open, it will ask which version to keep'}.`;
    return `<label class="chk block"><input type="checkbox" data-part="${name}" ${name === OTHER_JOB ? '' : 'checked'}> <span><b>${label}</b><br><span class="small muted">${esc(describe(name, part))} ${effect}</span></span></label>`;
  };
  const el = $('#import-panel');
  el.innerHTML = `<div class="card highlight" role="region" aria-label="Import">
      <h2>Import ${esc(file.name || 'file')}</h2>
      <p class="small muted">${parsed.kind === 'old' ? 'This file is from the earlier version of the app, which only had the Rally setup. ' : ''}The whole file has been checked. Choose what to import. Nothing changes until you confirm. Export first if you might want the current data back.</p>
      ${[...JOBS, 'shared'].map(row).join('')}
      <div class="row" style="margin-top:8px"><button class="primary" data-act="doimport">Import the ticked parts</button><button class="ghost" data-act="cancelimport">Cancel</button></div>
    </div>`;
  el.querySelector('input')?.focus?.();
}
function closeImport() {
  pending = null;
  $('#import-panel').innerHTML = '';
  $('#btn-import').focus?.();
}

async function doImport() {
  if (!pending) return;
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
