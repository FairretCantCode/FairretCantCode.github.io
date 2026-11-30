// In-game display order, used by every screenshot-reading module and its review UI.
import { STAT_KEYS, STAT_NAMES } from './db.js';
export { STAT_KEYS, STAT_NAMES };

// Row order of the report's "Stat Bonuses" table. When labels can be read, they decide which stat
// each row is, and this order is only a cross-check. When they can't (such as in another language),
// the user says which stat one row is, and this order gives the rest. Nothing is used before that.
export const statRowOrder = (types) => types.flatMap(type => STAT_KEYS.map(stat => ({ type, stat })));

// Heroes are identified by class badge (the game lists infantry, ARCHER, cavalry). This returns
// whole hero records in display order, so widget and gear values always move with their hero.
export const heroesInDisplayOrder = (byClass, types) => types.map(type => ({ type, hero: byClass?.[type] ?? null }));

// Reading by order. order = { rows: [{ left: cell, right: cell, label }] }, from top to bottom.
// -> { row, choices: [{ top, type, stat }] }: the first row with a readable value, and each stat it
// could be. `top` is the position of the first row in the full table. A cut-off table has several
// choices. A full one has only one, but still needs the user's answer.
export function orderQuestion(order, types) {
  const all = statRowOrder(types), n = order.rows.length;
  const row = Math.max(0, order.rows.findIndex(r => r.left?.value != null || r.right?.value != null));
  return { row, choices: Array.from({ length: Math.max(0, all.length - n + 1) }, (_, top) => ({ top, ...all[top + row] })) };
}

// One side's stats for the chosen `top`. If a label that was read doesn't fit, every value is flagged.
export function statsByOrder(order, side, top, types) {
  const all = statRowOrder(types);
  const stats = Object.fromEntries(types.map(t => [t, {}]));
  const at = order.rows.map((r, i) => all[top + i]);
  if (!Number.isInteger(top) || top < 0 || at.includes(undefined)) return stats;
  const clash = order.rows.some((r, i) => r.label && (r.label.type !== at[i].type || r.label.stat !== at[i].stat));
  order.rows.forEach((r, i) => {
    const cell = r[side];
    if (!cell) return;
    stats[at[i].type][at[i].stat] = !clash ? cell : {
      ...cell, status: cell.value == null ? 'missing' : 'review', why: [cell.why, 'a stat name that was read doesn’t fit this row order'].filter(Boolean).join(', '),
    };
  });
  return stats;
}
