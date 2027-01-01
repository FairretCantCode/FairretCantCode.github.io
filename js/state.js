// This page's job, how its sides are addressed, and results that aren't saved. No DOM code here,
// apart from window events for saving.
//
// `state` holds only this page's job: { mode, customHeroes, rally } or { mode, customHeroes,
// garrison }. The other job is never loaded here, so nothing on the page can change it. Copies
// read it fresh from storage, and only an import the user confirms can write it (storage.js).
import { HERO_DB } from './heroes-data.js';
import { JOB } from './job.js';
import { openStore, withLock } from './storage.js';
import { defaultJob, newThreat, heroesUsed, VERSION } from './migrate.js';
import { ratioToTroops, troopsToRatio } from './army.js';
import { patchSide, importedSetup } from './roles.js';

const browserStorage = (() => { try { return window.localStorage; } catch { return null; } })();
const locks = (() => { try { return window.navigator?.locks; } catch { return undefined; } })();
const pageId = Math.random().toString(36).slice(2, 10);
export const store = openStore({ storage: browserStorage, name: JOB, pageId });

const started = store.start();
export let state = { mode: JOB, customHeroes: store.heroes(), [JOB]: started.job };
export const job = () => state[JOB];
// No prototype, so a hero called "constructor" isn't mistaken for something built in.
export const heroes = () => Object.assign(Object.create(null), HERO_DB, state.customHeroes);
export const simOpts = () => ({ fatigue: !!job().fatigue, tierMode: job().tierMode || 'blend' });
// Custom heroes are shared, so one added in the other window needs a place in this pool too. This
// is saved with the next edit: saving it now could look like a conflict in another window.
function fillPool() {
  const pool = job().search.pool;
  for (const h of Object.keys(state.customHeroes)) if (!Object.hasOwn(pool, h)) pool[h] = { count: 1, level: 5 };
}
fillPool();

// ---------- saving ----------
// saveStatus: what the notice bar shows. unsaved = this window has changes that aren't saved.
export const saveStatus = { warnings: started.warnings, conflict: null, jobError: '', sharedError: '', unsaved: false };
const statusListeners = [];
export const onSaveStatus = fn => { statusListeners.push(fn); };
const changed = () => statusListeners.forEach(fn => fn());

function flushJob() {
  queued = false;
  const r = store.saveJob(job());
  if (r.status === 'saved' || r.status === 'unchanged') saveStatus.unsaved = false;
  saveStatus.conflict = store.conflict;
  saveStatus.jobError = r.status === 'error' ? r.error : '';
  changed();
  return r;
}
function flushShared() {
  const r = store.saveShared();
  saveStatus.sharedError = r.status === 'error' ? r.error : '';
  if (r.changed) showHeroes();
  changed();
  return r;
}
// Edits made in quick succession are saved together, under the lock shared by all windows.
let queued = false;
export function save() {
  saveStatus.unsaved = true;
  if (queued) return;
  queued = true;
  withLock(locks, flushJob).catch(e => { queued = false; saveStatus.jobError = e.message; changed(); });
}
export function retrySave() { save(); withLock(locks, flushShared); }

// Local changes to custom heroes. They're merged with other windows' changes as they're saved.
const heroListeners = [];
export const onHeroesChanged = fn => { heroListeners.push(fn); };
function showHeroes() {
  const before = JSON.stringify(state.customHeroes);
  state.customHeroes = store.heroes();
  fillPool();
  if (JSON.stringify(state.customHeroes) !== before) heroListeners.forEach(fn => fn());
}
export function setHero(name, hero) { store.setHero(name, hero); state.customHeroes = store.heroes(); fillPool(); return withLock(locks, flushShared); }
export function deleteHero(name) { store.deleteHero(name); state.customHeroes = store.heroes(); return withLock(locks, flushShared); }

// Another window saved something, or this window was in the background and may have missed it.
export function checkStorage() {
  store.checkForNewer();
  saveStatus.conflict = store.conflict;
  if (!store.conflict && saveStatus.unsaved) save();
  withLock(locks, flushShared); // reads, merges, and writes only if this window knows something new
  changed();
}

// ---------- results that aren't saved ----------
// candidate (garrison): a search result being checked against the successive rallies.
const blankSession = () => ({ jobs: {}, lastSearch: null, target: null, candidate: null, chainPlans: null, lastSim: null });
export let session = blankSession();
// The epoch changes when the whole job is replaced (newer version loaded, import, reset). Anything
// that started in an earlier epoch, such as a screenshot being read, is dropped.
export let epoch = 0;
// Results are also dropped when a setting that changes every fight changes (tier mode, fatigue,
// generation). Searches that were running then are dropped too.
export function dropResults() { session = blankSession(); }

// A running search. `alive()` is false once it's cancelled, replaced, or its results were dropped.
export function startJob(kind) {
  const mine = session;
  const token = { kind, epoch, progress: 0, alive: () => token.epoch === epoch && session === mine && mine.jobs[kind] === token };
  mine.jobs[kind] = token;
  return token;
}
export function endJob(token) { if (session.jobs[token.kind] === token) session.jobs[token.kind] = null; }
export function cancelJob(kind) { session.jobs[kind] = null; }

// ---------- replacing this job ----------
const replaceListeners = [];
export const onReplace = fn => { replaceListeners.push(fn); };
function replaceJob(next) {
  state[JOB] = next;
  epoch++;
  dropResults();
  fillPool();
  replaceListeners.forEach(fn => fn());
}
// Reset this page's job. The other job and custom heroes don't change.
export function resetJob() { replaceJob(defaultJob(JOB)); save(); }

// Conflict choices. Neither does anything unless the user asks.
export function loadNewer() {
  return withLock(locks, () => {
    const r = store.loadNewer();
    if (r.error) { saveStatus.jobError = `The newer version can't be opened (${r.error}). This window's version hasn't changed.`; changed(); return r; }
    Object.assign(saveStatus, { conflict: null, jobError: '', unsaved: false });
    replaceJob(r.job);
    changed();
    return r;
  });
}
export function keepMine() {
  return withLock(locks, () => {
    const r = store.keepMine(job());
    if (r.status === 'saved') saveStatus.unsaved = false;
    saveStatus.conflict = store.conflict;
    saveStatus.jobError = r.status === 'error' ? r.error : '';
    changed();
    return r;
  });
}
// parts and seen: see store.importParts().
export function importParts(parts, seen) {
  return withLock(locks, () => {
    const r = store.importParts(parts, seen);
    if (r.job) {
      Object.assign(saveStatus, { conflict: null, jobError: '', unsaved: false });
      replaceJob(r.job);
    }
    if (r.sharedChanged) showHeroes();
    changed();
    return r;
  });
}
// Synchronous, because browsers only open a Save window directly from a click.
export const exportText = () => store.exportText(job());
// One side by itself, with the custom heroes it uses. Also synchronous.
export function exportSideText(sideId) {
  const key = sideKey(JOB, sideId), setup = sideAt(key);
  const customHeroes = Object.fromEntries(heroesUsed(setup).filter(h => Object.hasOwn(state.customHeroes, h)).map(h => [h, state.customHeroes[h]]));
  return JSON.stringify({ format: 'kingshot-calc', version: VERSION, side: { role: roleOfKey(key), label: sideLabel(key), setup }, shared: { customHeroes } }, null, 2);
}

// ---------- paths ("rally.mine.stats.inf.atk") ----------
// Names used as path parts (heroes) can contain dots, so encode them with pathKey().
export const pathKey = name => String(name).replace(/%/g, '%25').replace(/\./g, '%2E');
const decodeKey = k => k.replace(/%2E/g, '.').replace(/%25/g, '%');
const UNSAFE = new Set(['__proto__', 'constructor', 'prototype']);
const own = (o, k) => (o != null && Object.hasOwn(Object(o), k) ? o[k] : undefined);
export const getPath = p => p.split('.').map(decodeKey).reduce(own, state);
export function setPath(p, v) {
  const ks = p.split('.').map(decodeKey);
  // Only this page's job can be written, never the other one.
  if (ks[0] !== JOB || ks.length < 2 || ks.some(k => UNSAFE.has(k))) return false;
  const last = ks.pop();
  const o = ks.reduce((o, k) => (own(o, k) == null ? (o[k] = {}) : o[k]), state);
  o[last] = v;
  return true;
}

// ---------- sides ----------
// Side ids: 'mine', 'enemy' (rally job) or a threat id like 't3' (garrison job). Ids are stable.
// Keys are paths used for editing ("garrison.threats.0.side"), and a threat's key changes when
// the list does, so anything that outlives a render should hold { mode, sideId } instead.
export const SIDE_KEY = /^(?:rally\.(?:mine|enemy)|garrison\.(?:mine|threats\.\d+\.side))(?=\.|$)/;
export function sideKey(mode, sideId) {
  if (mode !== JOB) return null;
  if (sideId === 'mine') return `${mode}.mine`;
  if (mode === 'rally') return sideId === 'enemy' ? 'rally.enemy' : null;
  const i = state.garrison.threats.findIndex(t => t.id === sideId);
  return i < 0 ? null : `garrison.threats.${i}.side`;
}
export function sideRef(key) {
  const [mode, part, i] = key.split('.');
  return { mode, sideId: part === 'threats' ? state.garrison?.threats[+i]?.id : part };
}
export const sideAt = key => getPath(key);
// The only place a role is decided: rally.mine and every incoming rally attack; the rest defend.
export const roleOfKey = key => (key === 'rally.mine' || key.startsWith('garrison.threats.') ? 'rally' : 'garrison');
export function setSide(key, side) { return setPath(key, { ...side, role: roleOfKey(key) }); }

export const activeThreat = () => state.garrison.threats.find(t => t.id === state.garrison.active) || state.garrison.threats[0];
export const enemyKey = () => (JOB === 'rally' ? 'rally.enemy' : sideKey('garrison', activeThreat().id));

export function sideLabel(key) {
  if (key === 'rally.mine') return 'My rally';
  if (key === 'rally.enemy') return 'Target garrison';
  if (key === 'garrison.mine') return 'My garrison';
  return getPath(key.replace(/\.side$/, '.name')) || 'Incoming rally';
}
// Every side in this job: where screenshots can go.
export function listSides() {
  const keys = JOB === 'rally' ? ['rally.mine', 'rally.enemy'] : ['garrison.mine', ...state.garrison.threats.map((_, i) => `garrison.threats.${i}.side`)];
  return keys.map(key => ({ key, ...sideRef(key), role: roleOfKey(key), label: sideLabel(key) }));
}
// Every setup that can be copied from: this job's sides, and the other job's as saved now.
// → { list: [{ id, job, label, role, side, rev }], error }. rev is null for this job's own sides.
export function copySources() {
  const list = listSides().map(x => ({ id: `${JOB}:${x.sideId}`, job: JOB, label: x.label, role: x.role, side: getPath(x.key), rev: null }));
  const o = store.readOther();
  if (o.error) return { list, error: o.error };
  const add = (sideId, label, role, side) => list.push({ id: `${o.name}:${sideId}`, job: o.name, label, role, side, rev: `${o.rev}` });
  if (o.name === 'rally') { add('mine', 'My rally', 'rally', o.job.mine); add('enemy', 'Target garrison', 'garrison', o.job.enemy); } else {
    add('mine', 'My garrison', 'garrison', o.job.mine);
    for (const t of o.job.threats) add(t.id, t.name || 'Incoming rally', 'rally', t.side);
  }
  return { list, error: '' };
}

export function addThreat(side, name) {
  const G = state.garrison;
  const id = `t${G.nextThreatId++}`;
  const t = newThreat(id, name || `Rally ${String.fromCharCode(65 + (G.threats.length % 26))}`, side);
  t.side.role = 'rally';
  G.threats.push(t);
  G.active = id;
  save();
  return t;
}
export function removeThreat(id) {
  const G = state.garrison;
  if (G.threats.length < 2) return false;
  G.threats = G.threats.filter(t => t.id !== id);
  for (const [o, k] of [[G, 'active'], [G, 'simThreat'], [G.search, 'single']]) if (o[k] === id) o[k] = G.threats[0].id;
  save();
  return true;
}

// ---------- troop rows (leader = -1) and ratio entry ----------
export const rowPath = (key, i) => i < 0
  ? { troops: `${key}.leaderTroops`, ratio: `${key}.leaderRatio`, march: `${key}.leaderMarch`, avail: `${key}.leaderAvail` }
  : { troops: `${key}.joiners.${i}.troops`, ratio: `${key}.joiners.${i}.ratio`, march: `${key}.joiners.${i}.march`, avail: `${key}.joiners.${i}.avail` };

// In ratio-entry mode, re-derive ratio + march from troop counts set by code (screenshots, Use,
// plans). `only` limits it to those rows, so others keep what was typed.
export function syncRatio(key, only) {
  const s = sideAt(key);
  if (s.entryMode !== 'ratio') return;
  (only || [-1, ...s.joiners.map((_, i) => i)]).forEach(i => {
    const P = rowPath(key, i);
    const { ratio, march } = troopsToRatio(getPath(P.troops));
    setPath(P.ratio, ratio); setPath(P.march, march);
  });
}

const sideListeners = [];
export const onSidePatched = fn => { sideListeners.push(fn); };

// Merge a partial { stats, troops, leaders, tiers, joiners, ... } into a side, for example from
// a screenshot. Take `mode`, `sideId` and `epoch` when the work STARTS and pass them here, so a
// slow job can't land on another side, or on a setup that has since been replaced. `mode` must be
// this page's job.
//  - Unknown fields are kept, and blanks never replace values (see roles.js mergePatch).
//  - The role never changes: it belongs to the slot.
//  - In the rows the patch touches, counts and ratio + march stay in sync, whichever was given.
// Saves, re-renders, and returns false (changing nothing) if the side is gone or the data was
// replaced in the meantime.
export function applySidePatch(mode, sideId, patch, { epoch: startedIn = epoch } = {}) {
  const key = startedIn === epoch ? sideKey(mode, sideId) : null;
  if (!key) return false;
  setSide(key, patchSide(sideAt(key), patch));
  const rows = [[-1, patch?.troops || patch?.leaderTroops, patch?.leaderRatio, patch?.leaderMarch],
    ...(patch?.joiners || []).map((j, i) => [i, j?.troops, j?.ratio, j?.march])];
  for (const [i, troops, ratio, march] of rows) {
    if (troops) syncRatio(key, [i]);
    else if (ratio || march) {
      const P = rowPath(key, i);
      if (sideAt(key).entryMode === 'ratio' || (ratio && march)) setPath(P.troops, ratioToTroops(getPath(P.ratio), getPath(P.march)));
    }
  }
  save();
  sideListeners.forEach(fn => fn(key));
  return true;
}

// Replace one side with one from a file ({ label, setup }, checked by parseFile). sideId 'new' adds
// an incoming rally (garrison job only). Nothing else in the job changes. It's saved like any edit,
// so a conflict with another window is handled the same way. Returns the side's label, or null if
// that side no longer exists.
export function importSide(sideId, { label, setup }) {
  let key;
  if (sideId === 'new' && JOB === 'garrison') {
    const t = addThreat(importedSetup(setup, { name: label }, 'rally'), label);
    key = sideKey(JOB, t.id);
  } else {
    key = sideKey(JOB, sideId);
    if (!key) return null;
    setSide(key, importedSetup(setup, sideAt(key), roleOfKey(key)));
    save();
  }
  sideListeners.forEach(fn => fn(key));
  return sideLabel(key);
}

// Like applySidePatch, for changes a merge can't express (such as clearing row tiers). `edit` gets
// a copy of the side and changes it. The same rules apply: the role belongs to the slot, stale
// work is refused, and if `edit` throws, nothing changes. Returns { result } with what `edit`
// returned, or null if the side is gone or the data was replaced.
export function changeSide(mode, sideId, edit, { epoch: startedIn = epoch } = {}) {
  const key = startedIn === epoch ? sideKey(mode, sideId) : null;
  if (!key) return null;
  const before = sideAt(key);
  const copy = JSON.parse(JSON.stringify(before));
  const result = edit(copy);
  const recount = JSON.stringify(copy.leaderTroops) !== JSON.stringify(before.leaderTroops);
  setSide(key, copy);
  if (recount) syncRatio(key, [-1]);
  save();
  sideListeners.forEach(fn => fn(key));
  return { result };
}

// ---------- other windows ----------
window.addEventListener('storage', e => { if (!browserStorage || !e.storageArea || e.storageArea === browserStorage) checkStorage(); });
for (const type of ['focus', 'pageshow']) window.addEventListener(type, checkStorage);
// Last chance to save when the page closes: there's no time to wait for a lock, but the revision
// is still checked.
window.addEventListener('pagehide', () => { if (saveStatus.unsaved) flushJob(); });
window.addEventListener('beforeunload', e => { if (saveStatus.unsaved && (saveStatus.conflict || saveStatus.jobError)) { e.preventDefault(); e.returnValue = ''; } });

// First visit: save the new or upgraded job. Shared data saves itself if anything is new.
if (started.isNew) save();
withLock(locks, flushShared);
