// The fewest stat points that win a fight, and where to put them. Pure functions, no DOM code.
// One point is +1% in one stat of one troop type.
import { TYPES, STAT_KEYS } from './db.js';
import { addPoints } from './stat-impact.js';

export const MAX_TOTAL = 3000; // most points it will suggest
const SLOTS = TYPES.flatMap(t => STAT_KEYS.map(k => [t, k]));
const total = x => x.reduce((a, v) => a + v, 0);

// `plus` with the points of x added. x holds one whole number per slot.
export function withSlots(plus, x) {
  return SLOTS.reduce((p, [t, k], i) => (x[i] ? addPoints(p, t, k, x[i]) : p), plus);
}

// x scaled to n points in whole numbers, keeping its proportions
function scaled(x, n) {
  const f = n / (total(x) || 1), out = x.map(v => Math.floor(v * f));
  const rest = x.map((v, i) => [v * f - out[i], i]).sort((a, b) => b[0] - a[0]);
  for (let i = 0, left = n - total(out); i < left; i++) out[rest[i % rest.length][1]]++;
  return out;
}

// Generator: yields { total } after each battle (the best total so far, null until there is one)
// and returns { total, split: [{ type, stat, points }], plus, chance }.
// Returns null if MAX_TOTAL points aren't enough.
// fight: from battle(), run hundreds of times. check: the same fight with other rolls and more runs. The
// answer has to win that one too, so it doesn't rely on lucky rolls.
export function* minimumStats(fight, check, plus, goal) {
  const state = { total: null }, cache = new Map();
  const at = x => {
    const key = x.join();
    if (!cache.has(key)) cache.set(key, fight(withSlots(plus, x)));
    return cache.get(key);
  };
  // Chance is what counts. The score still tells two splits apart where the chance hardly moves.
  const worth = x => { const r = at(x); return Math.min(r.chance, goal + 0.1) * 100 + r.score; };
  const wins = x => at(x).chance >= goal;
  // Fewest points in the proportions of x that win, searched between lo (loses) and hi (wins)
  function* shrink(x, lo, hi) {
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (wins(scaled(x, mid))) hi = mid; else lo = mid;
      yield state;
    }
    return scaled(x, hi);
  }
  const zero = SLOTS.map(() => 0);
  if (wins(zero) && check(plus).chance >= goal) return { total: 0, split: [], plus, chance: check(plus).chance };

  // 1. Always add the next points where they help most, until it wins. The steps grow along the way.
  let x = zero;
  while (!wins(x)) {
    const n = total(x), step = Math.max(8, Math.round(n / 6));
    if (n + step > MAX_TOTAL) return null;
    let best = null, top = -Infinity;
    for (let i = 0; i < SLOTS.length; i++) {
      const y = x.slice(); y[i] += step;
      const w = worth(y);
      if (w > top) { top = w; best = y; }
      yield state;
    }
    x = best;
  }
  x = yield* shrink(x, 0, total(x));
  state.total = total(x);

  // One type's Attack and Lethality multiply each other, and so do its Defense and Health. Going all in
  // on one type can beat every small step from here, so try those splits too: one type takes the hits,
  // one deals the damage. `share` is the part that goes to Defense and Health.
  for (const tank of TYPES) for (const hitter of TYPES) for (const share of [0, 0.3, 0.45, 0.6, 0.7, 0.8, 0.9, 1]) {
    const y = SLOTS.map(([t, k]) => (k === 'def' || k === 'hp' ? (t === tank ? share / 2 : 0) : t === hitter ? (1 - share) / 2 : 0));
    if (wins(scaled(y, total(x) - 1))) { x = yield* shrink(y, 0, total(x) - 1); state.total = total(x); }
    yield state;
  }

  // 2. Move points between stats while that helps, then see how many are no longer needed.
  for (let step = Math.max(1, Math.round(total(x) / 5)); ; step = Math.floor(step / 2)) {
    for (let moved = true; moved;) {
      moved = false;
      let best = x, top = worth(x);
      const loss = [], gain = [];
      for (let i = 0; i < SLOTS.length; i++) {
        if (x[i]) { const y = x.slice(); y[i] -= Math.min(step, x[i]); loss.push([worth(y), i]); yield state; }
        const z = x.slice(); z[i] += step; gain.push([worth(z), i]); yield state;
      }
      loss.sort((a, b) => b[0] - a[0]); gain.sort((a, b) => b[0] - a[0]);
      for (const [, i] of loss.slice(0, 3)) for (const [, j] of gain.slice(0, 3)) {
        if (i === j) continue;
        const y = x.slice(), n = Math.min(step, x[i]); y[i] -= n; y[j] += n;
        const w = worth(y);
        if (w > top + 1e-9 && wins(y)) { top = w; best = y; }
        yield state;
      }
      if (best === x) break;
      const y = yield* shrink(best, 0, total(best));
      if (total(y) < total(x)) { x = y; state.total = total(x); moved = true; }
    }
    if (step <= Math.max(1, total(x) / 50)) break;
  }

  // 3. Settle the total on the other rolls, in the same proportions: more points if it falls short,
  // fewer if there are some to spare.
  const passes = n => check(withSlots(plus, scaled(x, n))).chance >= goal;
  const unit = n => Math.max(1, Math.round(n * 0.02));
  let n = total(x), low;
  if (passes(n)) {
    do { yield state; low = n - unit(n); if (low <= 0 || !passes(low)) break; n = low; } while (true);
  } else {
    do { yield state; low = n; n += unit(n); if (n > MAX_TOTAL) return null; } while (!passes(n));
  }
  low = Math.max(0, low);
  while (n - low > 1) { const mid = (low + n) >> 1; if (passes(mid)) n = mid; else low = mid; yield state; }
  const y = scaled(x, n), r = check(withSlots(plus, y));
  return {
    total: n, plus: withSlots(plus, y), chance: r.chance,
    split: SLOTS.map(([type, stat], i) => ({ type, stat, points: y[i] })).filter(s => s.points).sort((a, b) => b.points - a.points),
  };
}
