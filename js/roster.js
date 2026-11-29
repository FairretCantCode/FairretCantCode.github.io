// Joiner pool from the real roster, where each hero has its owner's skill level. (army.js
// rosterPool/matchHeroes keep only the best level, which can promise a level 5 skill that the
// matched player doesn't have.)
import { ownedHeroes, matchHeroes } from './army.js';

const levelOf = j => (j.level === '' || j.level == null || isNaN(+j.level)) ? 5 : +j.level;
const tag = (hero, level) => `${hero}\u0000${level}`;

// One pool entry per hero and level. Level 0 (skill not unlocked) adds nothing, so it's left out.
export function rosterPoolByLevel(joiners) {
  const pool = new Map();
  for (const j of joiners || []) {
    const level = levelOf(j);
    if (!(level > 0)) continue;
    for (const hero of ownedHeroes(j)) {
      const k = tag(hero, level);
      if (!pool.has(k)) pool.set(k, { hero, level, count: 0 });
      pool.get(k).count++;
    }
  }
  return [...pool.values()];
}

// Give each { hero, level } to a different player who owns that hero at that level.
// Returns the joiner index for each entry, or null if it can't be done.
export function matchRoster(set, joiners) {
  const tagged = (joiners || []).map(j => ({ avail: { heroes: levelOf(j) > 0 ? ownedHeroes(j).map(h => tag(h, levelOf(j))) : [] } }));
  return matchHeroes(set.map(s => tag(s.hero, s.level)), tagged);
}
