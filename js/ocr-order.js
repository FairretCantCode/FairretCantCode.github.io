// In-game display order, used by every screenshot-reading module and its review UI.
import { STAT_KEYS, STAT_NAMES } from './db.js';
export { STAT_KEYS, STAT_NAMES };

// Row order of the report's "Stat Bonuses" table. A row's recognized label decides which stat it
// is. This order is only a cross-check: when the two disagree, the row is flagged, never guessed.
export const statRowOrder = (types) => types.flatMap(type => STAT_KEYS.map(stat => ({ type, stat })));

// Heroes are identified by class badge (the game lists infantry, ARCHER, cavalry). This returns
// whole hero records in display order, so widget and gear values always move with their hero.
export const heroesInDisplayOrder = (byClass, types) => types.map(type => ({ type, hero: byClass?.[type] ?? null }));
