// The app's state, how sides are addressed, and results that aren't saved. No DOM code here.
import { HERO_DB } from './heroes-data.js';
import { loadState, saveState } from './storage.js';
import { defaultState, importState, newThreat } from './migrate.js';
import { ratioToTroops, troopsToRatio } from './army.js';
import { patchSide } from './roles.js';

const memory = new Map();
const storage = (() => {
  try { if (globalThis.localStorage) return globalThis.localStorage; } catch { /* blocked */ }
  return { getItem: k => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v) };
})();

const loaded = loadState(storage);
export const loadInfo = { source: loaded.source, warning: loaded.warning };
export let state = loaded.state;
export function save() { return loaded.canSave && saveState(storage, state); }

export const job = (mode = state.mode) => state[mode];
// No prototype, so a hero called "constructor" isn't mistaken for something built in.
export const heroes = () => Object.assign(Object.create(null), HERO_DB, state.customHeroes);
export const simOpts = () => ({ fatigue: !!state.fatigue, tierMode: state.tierMode || 'blend' });

// ---------- unsaved results, kept apart for each job ----------
// candidate (garrison): a search result being checked against the successive rallies.
const blankSession = () => ({ jobs: {}, lastSearch: null, target: null, candidate: null, chainPlans: null, lastSim: null });
export const session = { rally: blankSession(), garrison: blankSession() };
// The epoch changes when all the data is replaced (import, reset). Anything that started in an
// earlier epoch, such as a screenshot being read, is dropped.
export let epoch = 0;
// Results are also dropped when something that changes every fight changes (tier mode, fatigue,
// generation, custom heroes). Searches that were running then are dropped too.
export function dropResults() {
  for (const m of Object.keys(session)) session[m] = blankSession();
}

// A running search belongs to the job it started in. `alive()` is false once it's cancelled,
// replaced, or its results were dropped. Switching jobs doesn't stop it, and its result stays with
// the job that started it.
export function startJob(mode, kind) {
  const own = session[mode];
  const token = { mode, kind, epoch, progress: 0, alive: () => token.epoch === epoch && session[mode] === own && own.jobs[kind] === token };
  own.jobs[kind] = token;
  return token;
}
export function endJob(token) {
  const jobs = session[token.mode].jobs;
  if (jobs[token.kind] === token) jobs[token.kind] = null;
}
export function cancelJob(mode, kind) { session[mode].jobs[kind] = null; }

// ---------- replacing everything ----------
const replaceListeners = [];
export const onReplace = fn => { replaceListeners.push(fn); };
function replaceState(next) {
  state = next;
  epoch++;
  dropResults();
  save();
  replaceListeners.forEach(fn => fn());
}
export function importData(raw) { replaceState(importState(state, raw)); } // throws before changing anything
export function resetAll() { replaceState({ ...defaultState(), mode: state.mode }); }

// ---------- paths ("rally.mine.stats.inf.atk") ----------
// Names used as path parts (heroes) can contain dots, so encode them with pathKey().
export const pathKey = name => String(name).replace(/%/g, '%25').replace(/\./g, '%2E');
const decodeKey = k => k.replace(/%2E/g, '.').replace(/%25/g, '%');
const UNSAFE = new Set(['__proto__', 'constructor', 'prototype']);
const own = (o, k) => (o != null && Object.hasOwn(Object(o), k) ? o[k] : undefined);
export const getPath = p => p.split('.').map(decodeKey).reduce(own, state);
export function setPath(p, v) {
  const ks = p.split('.').map(decodeKey);
  if (ks.some(k => UNSAFE.has(k))) return false;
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
  if (sideId === 'mine' && state[mode]) return `${mode}.mine`;
  if (mode === 'rally') return sideId === 'enemy' ? 'rally.enemy' : null;
  if (mode !== 'garrison') return null;
  const i = state.garrison.threats.findIndex(t => t.id === sideId);
  return i < 0 ? null : `garrison.threats.${i}.side`;
}
export function sideRef(key) {
  const [mode, part, i] = key.split('.');
  return { mode, sideId: part === 'threats' ? state.garrison.threats[+i]?.id : part };
}
export const sideAt = key => getPath(key);
// The only place a role is decided: rally.mine and every incoming rally attack; the rest defend.
export const roleOfKey = key => (key === 'rally.mine' || key.startsWith('garrison.threats.') ? 'rally' : 'garrison');
export function setSide(key, side) { setPath(key, { ...side, role: roleOfKey(key) }); }

export const activeThreat = () => state.garrison.threats.find(t => t.id === state.garrison.active) || state.garrison.threats[0];
export const enemyKey = (mode = state.mode) => (mode === 'rally' ? 'rally.enemy' : sideKey('garrison', activeThreat().id));

export function sideLabel(key) {
  if (key === 'rally.mine') return 'My rally';
  if (key === 'rally.enemy') return 'Target garrison';
  if (key === 'garrison.mine') return 'My garrison';
  return state.garrison.threats[+key.split('.')[2]]?.name || 'Incoming rally';
}
// Every side in one job, or in both: where screenshots and copies can go.
export function listSides(mode) {
  const out = [];
  if (mode !== 'garrison') out.push('rally.mine', 'rally.enemy');
  if (mode !== 'rally') out.push('garrison.mine', ...state.garrison.threats.map((_, i) => `garrison.threats.${i}.side`));
  return out.map(key => ({ key, ...sideRef(key), role: roleOfKey(key), label: sideLabel(key) }));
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
// slow job can't land on another job, rally or imported setup.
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
