// Raising a player's stats to compare fights. No DOM code.
// side.statPlus = { all: { atk, ... }, inf: { ... }, ... }: points to add to the stats entered for the
// side when comparing. 'all' counts for every troop type, on top of the type's own.
import { TYPES, STAT_KEYS } from './db.js';

// Points added to one stat of one troop type
export const plusFor = (plus, t, k) => (+plus?.all?.[k] || 0) + (+plus?.[t]?.[k] || 0);
export const hasPlus = plus => TYPES.some(t => STAT_KEYS.some(k => plusFor(plus, t, k)));

// The side with the points added. Report totals can't go below 0.
export function withPlus(side, plus = side.statPlus) {
  const stats = {};
  for (const t of TYPES) {
    stats[t] = { ...side.stats[t] };
    for (const k of STAT_KEYS) {
      const add = plusFor(plus, t, k);
      if (add) stats[t][k] = Math.max(side.statMode === 'build' ? -Infinity : 0, (+stats[t][k] || 0) + add);
    }
  }
  return { ...side, stats };
}
