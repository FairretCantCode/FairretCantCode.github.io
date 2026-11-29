// Saved data for two pages (Rally and Garrison) that may be open at the same time, in any number
// of windows. No DOM code: `storage`, the clock and the page id are passed in, so tests can run
// several pages on one fake storage.
//
// Keys
//   kingshot-rally-calc-v1   the old app's save. Only ever read, so it stays as a backup.
//   kingshot-calc-rally      { version, rev, job }  written by Rally pages
//   kingshot-calc-garrison   { version, rev, job }  written by Garrison pages
//   kingshot-calc-shared     { version, items }     custom heroes, merged item by item
// The only write to the other job is importParts(), for parts the user ticked.
//
// Jobs: every write changes `rev`. A page remembers the rev it last loaded or saved, and checks it
// just before writing. If it has changed, the page stops saving and reports a conflict. Nothing is
// overwritten until the user chooses.
//
// Shared items: key → { at, by, v } or, when deleted, { at, by, del: true }. Merging keeps the
// newest change to each item (ties: higher `by`). Deletions are kept as markers, so a window with
// an older copy can't bring an item back. Merging gives the same result in any order, however many
// times it runs.
//
// Locking: callers run each write inside withLock() (navigator.locks, shared by all windows).
// Without that API, the check and the write still happen in one synchronous step, but two windows
// can write at almost the same moment, and one write is lost. The losing window notices from its
// `storage` event: for a job it reports a conflict, and for shared items it merges its changes
// back in. Browsers don't strictly promise that other windows see a write at once, even with a
// lock, and those same checks cover that too.
import { VERSION, JOBS, isV1, fromV1, defaultJob, normalizeJob, usableHero } from './migrate.js';

export const V1_KEY = 'kingshot-rally-calc-v1';
export const KEYS = { rally: 'kingshot-calc-rally', garrison: 'kingshot-calc-garrison', shared: 'kingshot-calc-shared' };
export const LOCK_NAME = 'kingshot-calc-storage';
export const FORMAT = 'kingshot-calc';
const INIT_REV = '1-init'; // the first save. Every page makes the same one, so they can't conflict.

const isObj = v => v != null && typeof v === 'object' && !Array.isArray(v);
const otherOf = name => (name === 'rally' ? 'garrison' : 'rally');
class NewerVersion extends Error {}

// Run fn (synchronous) while holding the lock. If locks aren't supported or the request is
// refused, run it without one.
export function withLock(locks, fn) {
  if (!locks?.request) { try { return Promise.resolve(fn()); } catch (e) { return Promise.reject(e); } }
  let ran = false;
  return Promise.resolve().then(() => locks.request(LOCK_NAME, () => { ran = true; return fn(); }))
    .catch(e => { if (ran) throw e; return fn(); });
}

// ---------- reading ----------
// A value that changes whenever the saved text does: its rev, or the text itself if unreadable.
export function revOf(text) {
  if (text == null) return null;
  try { const r = JSON.parse(text).rev; if (typeof r === 'string') return r; } catch { /* unreadable */ }
  return `text:${text}`;
}
function checkVersion(o) {
  if (!isObj(o)) throw new Error('the data is damaged');
  if (+o.version > VERSION) throw new NewerVersion('it was saved by a newer version of the app');
  if (+o.version !== VERSION) throw new Error('it isn\'t a saved setup');
}
export function parseJob(name, text) {
  const o = JSON.parse(text);
  checkVersion(o);
  return normalizeJob(name, o.job);
}
export function parseItems(text) {
  if (text == null) return {};
  const o = JSON.parse(text);
  checkVersion(o);
  if (!isObj(o.items)) throw new Error('the shared data is damaged');
  const out = {};
  for (const [k, x] of Object.entries(o.items)) if (isObj(x) && Number.isFinite(x.at)) out[k] = x;
  return out;
}

// ---------- shared items ----------
const newer = (a, b) => {
  if (a.at !== b.at) return a.at > b.at;
  if (String(a.by) !== String(b.by)) return String(a.by) > String(b.by);
  return JSON.stringify(a) > JSON.stringify(b);
};
export function mergeItems(a, b) {
  const out = { ...a };
  for (const [k, x] of Object.entries(b)) if (!Object.hasOwn(out, k) || newer(x, out[k])) out[k] = x;
  return out;
}
const sortedText = items => JSON.stringify({ version: VERSION, items: Object.fromEntries(Object.keys(items).sort().map(k => [k, items[k]])) });
// Prefixes keep kinds apart and make names like "__proto__" harmless.
const HERO = 'hero:', EXTRA = 'extra:';
const listItems = (items, prefix) => {
  const out = Object.create(null);
  for (const [k, x] of Object.entries(items)) if (k.startsWith(prefix) && !x.del) out[k.slice(prefix.length)] = x.v;
  return out;
};
const sharedParts = (customHeroes, extra) => [
  ...Object.entries(customHeroes || {}).map(([h, v]) => [HERO + h, v]),
  ...Object.entries(extra || {}).map(([k, v]) => [EXTRA + k, v]),
];

// ---------- one page's view of the saved data ----------
export function openStore({ storage, name, pageId, now = Date.now }) {
  if (!JOBS.includes(name)) throw new Error(`Unknown job: ${name}`);
  const key = KEYS[name];
  let base = null;         // rev this page last loaded or saved (null = nothing was saved)
  let savedText = null;    // job text at `base`
  let initText = null;     // job text at startup, if nothing was saved yet
  let conflict = null;     // { rev, missing } found in storage, waiting for the user's choice
  let jobOff = '', sharedOff = ''; // reasons not to save (data from a newer version, no backup)
  let items = {};          // every shared item this page knows
  let count = 0;

  const need = () => { if (!storage) throw new Error('this browser is blocking saved data'); return storage; };
  const get = k => need().getItem(k);
  const tryGet = k => { try { return get(k); } catch { return null; } };
  const nextRev = prev => `${(parseInt(prev, 10) || 0) + 1}-${pageId}-${++count}`;
  const envelope = (rev, job) => JSON.stringify({ version: VERSION, rev, job });
  const readV1 = () => {
    const text = tryGet(V1_KEY);
    if (text == null) return null;
    const raw = JSON.parse(text);
    if (!isV1(raw)) throw new Error('it isn\'t a save from the old app');
    return fromV1(raw);
  };
  const initialJob = n => { try { return readV1()?.[n] || defaultJob(n); } catch { return defaultJob(n); } };

  // Keep unreadable text under another key before anything can replace it. Throws if that fails.
  function backUp(k, text) {
    let to = `${k}-unreadable`, n = 1;
    while (get(to) != null && get(to) !== text) to = `${k}-unreadable-${++n}`;
    if (get(to) !== text) need().setItem(to, text);
    return to;
  }

  function absorb() {
    if (sharedOff) return false;
    let stored;
    try { stored = parseItems(get(KEYS.shared)); } catch { return false; }
    const before = sortedText(items);
    items = mergeItems(items, stored);
    return sortedText(items) !== before;
  }
  const stamp = () => Math.max(now(), ...Object.values(items).map(x => x.at + 1));
  const put = (list, at = stamp()) => Object.fromEntries(list.map(([k, v]) => [k, { at, by: pageId, v }]));

  const store = {
    name,
    get conflict() { return conflict; },
    get rev() { return base; }, // the version this window last loaded or saved

    // Load this page's job and the shared items. Writes nothing except backups of unreadable data.
    // `isNew` = nothing is saved for this job yet, so the caller should save it.
    start() {
      const warnings = [];
      let job = null, source = 'saved', first = false, v1 = null;
      let text = null, failed = false;
      try { text = get(key); } catch (e) { failed = true; warnings.push(`Saved data can't be opened (${e.message}), so changes won't be kept after this window closes. Export to keep them.`); }
      base = revOf(text);
      conflict = null; jobOff = '';
      if (text != null) {
        try { job = parseJob(name, text); } catch (e) {
          if (e instanceof NewerVersion) { jobOff = e.message; warnings.push(`This job's saved data can't be opened: ${e.message}. Saving is off, so it won't be changed.`); } else {
            try { warnings.push(`This job's saved data couldn't be read (${e.message}). A copy is kept in this browser as "${backUp(key, text)}".`); } catch (e2) {
              jobOff = 'unreadable data couldn\'t be backed up';
              warnings.push(`This job's saved data couldn't be read (${e.message}) or backed up (${e2.message}). Saving is off, so it won't be changed. Export to keep your work.`);
            }
          }
        }
      }
      first = text == null && !failed;
      if (!job || first || (!failed && tryGet(KEYS.shared) == null)) {
        try { v1 = readV1(); } catch (e) { warnings.push(`The old app's save couldn't be read (${e.message}). It's still stored as "${V1_KEY}".`); }
      }
      if (!job) { job = v1?.[name] || defaultJob(name); source = v1 ? 'v1' : 'default'; }
      savedText = text == null ? null : JSON.stringify(job);
      initText = first ? JSON.stringify(job) : null;

      items = {}; sharedOff = '';
      const sharedText = tryGet(KEYS.shared);
      try { items = parseItems(sharedText); } catch (e) {
        if (e instanceof NewerVersion) { sharedOff = e.message; warnings.push(`Custom heroes can't be opened: ${e.message}. They won't be changed.`); } else {
          try { warnings.push(`Custom heroes couldn't be read (${e.message}). A copy is kept in this browser as "${backUp(KEYS.shared, sharedText)}".`); } catch (e2) {
            sharedOff = 'unreadable data couldn\'t be backed up';
            warnings.push(`Custom heroes couldn't be read (${e.message}) or backed up (${e2.message}). Custom hero changes won't be saved.`);
          }
        }
      }
      // Old heroes get the oldest possible time, so they never undo a newer change or deletion.
      if (v1) items = mergeItems(items, Object.fromEntries(sharedParts(v1.customHeroes, v1.extra).map(([k, v]) => [k, { at: 0, by: 'v1', v }])));
      return { job, source, warnings, isNew: first };
    },

    // ---------- this page's job ----------
    // → { status: 'saved' | 'unchanged' | 'conflict' | 'error', error }
    saveJob(job) {
      if (jobOff) return { status: 'error', error: jobOff };
      if (conflict) return { status: 'conflict' };
      try {
        const text = JSON.stringify(job);
        const current = get(key), rev = revOf(current);
        if (rev !== base) {
          // Another window of this job made the same first save, so there's nothing to resolve.
          if (base === null && rev === INIT_REV && JSON.stringify(JSON.parse(current).job) === text) {
            base = rev; savedText = text;
            return { status: 'saved' };
          }
          conflict = { rev, missing: rev === null };
          return { status: 'conflict' };
        }
        if (current != null && text === savedText) return { status: 'unchanged' };
        const next = base === null && text === initText ? INIT_REV : nextRev(base);
        need().setItem(key, envelope(next, job));
        base = next; savedText = text;
        return { status: 'saved' };
      } catch (e) { return { status: 'error', error: e.message || String(e) }; }
    },

    // Has another window (or an import) changed this job since this page loaded or saved it?
    // Clears the conflict if storage is back to the version this page knows (a rolled-back import).
    checkForNewer() {
      let rev;
      try { rev = revOf(get(key)); } catch { return conflict; }
      conflict = rev === base ? null : { rev, missing: rev === null };
      return conflict;
    },

    // Use the saved version. → { job } or { error }, changing nothing on an error.
    loadNewer() {
      try {
        const text = get(key);
        const job = text == null ? initialJob(name) : parseJob(name, text);
        base = revOf(text); savedText = text == null ? null : JSON.stringify(job);
        conflict = null;
        return { job };
      } catch (e) { return { error: e.message }; }
    },

    // Replace the version the user was told about with this page's. If it has changed again since,
    // that's a new conflict and nothing is written.
    keepMine(job) {
      if (!conflict) return store.saveJob(job);
      const before = { base, savedText, conflict };
      try {
        const text = get(key);
        if (revOf(text) !== conflict.rev) { conflict = { rev: revOf(text), missing: text == null }; return { status: 'conflict', changedAgain: true }; }
        if (text != null) protect(key, text, t => parseJob(name, t));
      } catch (e) { return { status: 'error', error: e.message }; }
      base = conflict.rev; savedText = null; conflict = null;
      const r = store.saveJob(job);
      if (r.status !== 'saved') ({ base, savedText, conflict } = before);
      return r;
    },

    // ---------- shared data ----------
    heroes() {
      const out = Object.create(null);
      for (const [h, v] of Object.entries(listItems(items, HERO))) if (usableHero(v)) out[h] = v;
      return out;
    },
    setHero(h, v) { absorb(); items = mergeItems(items, put([[HERO + h, v]])); },
    deleteHero(h) { absorb(); items = mergeItems(items, { [HERO + h]: { at: stamp(), by: pageId, del: true } }); },

    // Re-read, merge and write (only if something differs). → { status, error, changed }
    // changed = this page learned something new.
    saveShared() {
      if (sharedOff) return { status: 'error', error: sharedOff, changed: false };
      try {
        const current = get(KEYS.shared);
        let stored;
        try { stored = parseItems(current); } catch (e) {
          if (e instanceof NewerVersion) throw e;
          backUp(KEYS.shared, current);
          stored = {};
        }
        const before = sortedText(items);
        items = mergeItems(items, stored);
        const text = sortedText(items);
        const same = current == null ? !Object.keys(items).length : text === current || text === sortedText(stored);
        if (!same) need().setItem(KEYS.shared, text);
        return { status: same ? 'unchanged' : 'saved', changed: text !== before };
      } catch (e) { return { status: 'error', error: e.message || String(e), changed: false }; }
    },

    // ---------- both jobs ----------
    // The other job as saved now (for copies). Nothing saved yet = what its page would start with.
    readOther() {
      const n = otherOf(name);
      try {
        const text = get(KEYS[n]);
        return { name: n, rev: revOf(text), job: text == null ? initialJob(n) : parseJob(n, text) };
      } catch (e) { return { name: n, rev: null, error: e.message }; }
    },

    // Export: this page's job as it is on screen, plus the other job and shared data from storage
    // now. Synchronous. Data that can't be read is exported as its raw text, so it isn't lost.
    exportText(job) {
      const n = otherOf(name), other = store.readOther();
      absorb();
      const out = { format: FORMAT, version: VERSION, [name]: job };
      const unreadable = {};
      if (other.error) unreadable[n] = tryGet(KEYS[n]); else out[n] = other.job;
      if (sharedOff) unreadable.shared = tryGet(KEYS.shared);
      out.shared = { customHeroes: { ...listItems(items, HERO) }, extra: { ...listItems(items, EXTRA) } };
      if (Object.keys(unreadable).length) out.unreadable = unreadable;
      const ordered = { format: out.format, version: out.version, rally: out.rally, garrison: out.garrison, shared: out.shared, unreadable: out.unreadable };
      return JSON.stringify(ordered, null, 2);
    },

    // Revs of both jobs now. Take them when asking the user, and pass them to importParts().
    revisions() { return Object.fromEntries(JOBS.map(n => [n, revOf(tryGet(KEYS[n]))])); },

    // Replace the chosen parts ({ rally, garrison, shared }, already checked by parseFile). Custom
    // heroes are added or replaced by name, and the others are kept.
    // Shared data is written last: other windows merge it straight away, so it can't be undone.
    // If a write fails, the jobs already written are put back.
    // → { status: 'saved' | 'changed' | 'error', error, restored, job, sharedChanged }
    importParts(parts, seen) {
      const names = JOBS.filter(n => parts[n]);
      const done = [];
      let next, nextItems = null, revs;
      try {
        for (const n of names) if (revOf(get(KEYS[n])) !== seen[n]) return { status: 'changed', changed: n };
        if (parts.shared && sharedOff) throw new Error(sharedOff);
        // Everything that can fail is done before the first write.
        const old = {};
        for (const n of names) {
          old[n] = get(KEYS[n]);
          if (old[n] != null) protect(KEYS[n], old[n], t => parseJob(n, t));
        }
        revs = Object.fromEntries(names.map(n => [n, nextRev(seen[n])]));
        next = names.map(n => [n, envelope(revs[n], parts[n]), old[n]]);
        let sharedText = null;
        if (parts.shared) {
          const current = get(KEYS.shared);
          if (current != null) protect(KEYS.shared, current, parseItems);
          let stored = {};
          try { stored = parseItems(current); } catch { /* backed up above */ }
          const merged = mergeItems(items, stored);
          const at = Math.max(now(), ...Object.values(merged).map(x => x.at + 1));
          nextItems = mergeItems(merged, put(sharedParts(parts.shared.customHeroes, parts.shared.extra), at));
          sharedText = sortedText(nextItems);
        }
        for (const [n, text, before] of next) {
          done.push([n, before]);
          need().setItem(KEYS[n], text);
        }
        if (sharedText != null) need().setItem(KEYS.shared, sharedText);
      } catch (e) {
        let restored = true;
        for (const [n, before] of done.reverse()) {
          try {
            if (before == null) need().removeItem(KEYS[n]); else if (get(KEYS[n]) !== before) need().setItem(KEYS[n], before);
          } catch { restored = false; }
        }
        return { status: 'error', error: e.message || String(e), restored };
      }
      if (nextItems) items = nextItems;
      const result = { status: 'saved', sharedChanged: !!nextItems };
      if (parts[name]) {
        base = revs[name]; savedText = JSON.stringify(parts[name]); conflict = null; jobOff = '';
        result.job = parts[name];
      }
      return result;
    },
  };

  // Before replacing saved text: refuse if it's from a newer version, back it up if unreadable.
  function protect(k, text, parse) {
    try { parse(text); } catch (e) {
      if (e instanceof NewerVersion) throw e;
      backUp(k, text);
    }
  }
  return store;
}
