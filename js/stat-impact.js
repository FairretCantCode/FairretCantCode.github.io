// What raising a player's stats does to one fight. Pure functions, no DOM code. A search for the
// best way to spend points can use battle(), statImpact() and pointsToWin() as they are.
//
// Battle score = own troops left % minus enemy troops left %, from -100 to 100, averaged over many
// random fights. The win chance often sits at 0% or 100%, where no stat seems to matter. The score
// still moves. One average fight won't do for this: it changes in jumps, when a troop type falls a
// round later, so a small raise can look worthless. The random fights smooth that out, and every
// battle uses the same rolls, so equal inputs always give equal results.
import { TYPES, STAT_KEYS } from './db.js';
import { prepareSide, monteCarlo } from './engine.js';
import { withPlus } from './player-stats.js';

export const TARGETS = ['all', ...TYPES]; // 'all' raises the stat for all three types
export const MAX_POINTS = 1000;
export const GOAL = 0.5; // win chance to look for, unless another is given
const total = o => TYPES.reduce((a, t) => a + (o[t] || 0), 0);

// The fight between two sides (from fightSide), ready to run with different points added to `me`.
// Returns null if a side has no troops. opts: runs, seed, and simulate's options.
export function battle(me, foe, heroes, { runs = 200, ...opts }) {
  const rally = me.role === 'rally', enemy = prepareSide(foe, heroes), start = prepareSide(me, heroes);
  const own = total(start.troops), theirs = total(enemy.troops);
  if (!own || !theirs) return null;
  return plus => {
    const mine = prepareSide(withPlus(me, plus), heroes);
    const mc = rally ? monteCarlo(mine, enemy, runs, opts) : monteCarlo(enemy, mine, runs, opts);
    const i = rally ? 0 : 1, ownLeft = mc.avgLeft[i], foeLeft = mc.avgLeft[1 - i];
    return {
      chance: rally ? mc.winRate : mc.holdRate, score: 100 * (ownLeft / own - foeLeft / theirs),
      ownLeft, ownLost: mc.avgLost[i], foeLost: mc.avgLost[1 - i],
    };
  };
}

// A copy of `plus` with n more points in one place.
export function addPoints(plus, target, stat, n) {
  const out = { ...plus, [target]: { ...plus?.[target] } };
  out[target][stat] = +((+out[target][stat] || 0) + n).toFixed(4);
  return out;
}

// The functions below are generators, so a page can stay responsive: they yield after every battle.
// finish() runs one to its end and gives its result.
export function finish(gen) {
  let r;
  do r = gen.next(); while (!r.done);
  return r.value;
}

// About how many extra points in one stat reach the win chance `goal` (within 3%, and always enough).
// null = more than MAX_POINTS.
export function* pointsToWin(fight, plus, target, stat, goal = GOAL) {
  const wins = n => fight(addPoints(plus, target, stat, n)).chance >= goal;
  let lo = 0, hi = 8;
  while (!wins(hi)) {
    yield;
    if (hi >= MAX_POINTS) return null;
    lo = hi; hi = Math.min(MAX_POINTS, hi * 2);
  }
  while (hi - lo > Math.max(1, hi * 0.03)) {
    yield;
    const mid = (lo + hi) >> 1;
    if (wins(mid)) hi = mid; else lo = mid;
  }
  return hi;
}

// Every stat raised by `step` on its own, on top of `plus`. Yields the same object as it fills up:
// { now, cells: { all: { atk: { gain, chance, toWin } }, inf: ... }, best: { target, stat } | null }
// gain: change in battle score. toWin: see pointsToWin, only worked out while the win chance is below `goal`.
// best: the biggest gain in a single troop type, set once all gains are in. 'all' is left out
// because it adds three times the points.
export function* statImpact(fight, plus, step, goal = GOAL) {
  const now = fight(plus), cells = Object.fromEntries(TARGETS.map(t => [t, {}]));
  const r = { now, cells, best: null };
  yield r;
  for (const t of TARGETS) for (const k of STAT_KEYS) {
    const f = fight(addPoints(plus, t, k, step));
    cells[t][k] = { gain: f.score - now.score, chance: f.chance };
    yield r;
  }
  for (const t of TYPES) for (const k of STAT_KEYS) {
    const { gain } = cells[t][k];
    if (gain > 0.05 && (!r.best || gain > cells[r.best.target][r.best.stat].gain)) r.best = { target: t, stat: k };
  }
  yield r;
  if (now.chance < goal) for (const t of TARGETS) for (const k of STAT_KEYS) {
    const search = pointsToWin(fight, plus, t, k, goal);
    let s = search.next();
    while (!s.done) { yield r; s = search.next(); }
    cells[t][k].toWin = s.value;
    yield r;
  }
  return r;
}
