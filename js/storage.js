// Loading and saving. `storage` is passed in (localStorage in the app, a fake in tests).
//
// v2 saves go under a new key. The v1 key is only ever read, so the original save survives
// the upgrade whether the migration works or not.
import { migrate, defaultState } from './migrate.js';

export const V1_KEY = 'kingshot-rally-calc-v1';
export const V2_KEY = 'kingshot-calc-v2';
export const BACKUP_KEY = 'kingshot-calc-v2-unreadable';

const read = (storage, key) => { try { return storage.getItem(key); } catch { return null; } };

// → { state, source: 'v2' | 'v1' | 'default', warning, canSave }
export function loadState(storage) {
  let warning = '';
  let canSave = true;
  const v2 = read(storage, V2_KEY);
  if (v2 != null) {
    try { return { state: migrate(JSON.parse(v2)), source: 'v2', warning, canSave }; } catch (e) {
      // Keep the unreadable save before anything can overwrite it. If it can't be backed up,
      // don't save at all.
      try {
        let key = BACKUP_KEY, n = 1;
        while (read(storage, key) != null && read(storage, key) !== v2) key = `${BACKUP_KEY}-${++n}`;
        storage.setItem(key, v2);
        warning = `Your saved data couldn't be read (${e.message}). It was kept in this browser as "${key}".`;
      } catch {
        canSave = false;
        warning = `Your saved data couldn't be read (${e.message}) or backed up, so changes won't be saved. Export anything you need.`;
      }
    }
  }
  const v1 = read(storage, V1_KEY);
  if (v1 != null) {
    try { return { state: migrate(JSON.parse(v1)), source: 'v1', warning, canSave }; } catch (e) {
      warning = `${warning} Your save from the previous version couldn't be read (${e.message}). It's still stored as "${V1_KEY}".`.trim();
    }
  }
  return { state: defaultState(), source: 'default', warning, canSave };
}

export function saveState(storage, state) {
  try { storage.setItem(V2_KEY, JSON.stringify(state)); return true; } catch { return false; }
}
