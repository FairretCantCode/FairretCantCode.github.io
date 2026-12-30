// Army search for either job: which leader trio + joiner set + troop split does best in a scenario.
//
// searchSide() is the only search. It takes one side to optimize and a scenario (scenarios.js),
// which says what the candidate fights and how results are ranked (objectives.js). Opponents are
// already prepared inside the scenario, so the search can't change them. The older rally
// functions at the bottom are thin wrappers.
//
// How it works
//  1. Screen, without favouring attack or defence. With a fixed split, joiners only change six
//     expected multipliers: offense and defense for each troop type. A set that's no better than
//     another on all six can't do better in expected mode (apart from rounding), whichever side
//     it fights on. So the search keeps every undominated set for each trio, then adds the next
//     layers until there are at least `keep`. No fights are simulated unless there are more than
//     `maxKeep`, and then probe fights in the real scenario decide which to keep.
//  2. Run every kept set on every troop split, and rank by the scenario's key.
//  3. Run Monte Carlo on a shortlist with fixed seeds, and rank the shortlist by its chances.
//     The shortlist includes sets that tie in expected mode but roll different chance skills.
//  4. Search outward from the shortlist with random fights. Expected mode can put a whole cluster
//     of fragile splits on top, and a safer split far from them would never be checked.
import { TYPES, MAX_COUNTED_JOINERS } from './db.js';
import { prepareSide, simulate, monteCarlo, perTroopStats, tierMix, buildSkills, expectedOps, typeFamilies, offense, defense } from './engine.js';
import { getHero, isNoop, rollsOnce } from './heroes-data.js';
import { compareKeys, smallestPassing } from './objectives.js';
import { rallyScenario } from './scenarios.js';
import { fightSide } from './roles.js';
import { trioAllowed } from './presets.js';

const sum = n => n.inf + n.cav + n.arc;

// ---------- joiner sets ----------
// All multisets of up to `k` joiners from pool, respecting how many players have each hero.
// Duplicate chance-skill heroes are skipped (they share one roll, so they only waste a slot),
// including the same hero at another level.
export function joinerSets(pool, heroes, k = MAX_COUNTED_JOINERS) {
  // Fail-safe: rare / unknown heroes have no combat effect. They are merged into one filler
  // entry so they can fill an empty joiner slot without multiplying the search space.
  const all = pool.filter(p => +p.count > 0).map(p => ({ ...p, _h: getHero(heroes, p.hero) }));
  const real = all.filter(p => !isNoop(p._h));
  const filler = all.filter(p => isNoop(p._h));
  if (filler.length) real.push({ ...filler[0], count: filler.reduce((a, p) => a + +p.count, 0), level: 0, _h: getHero(heroes, filler[0].hero) });
  const once = it => rollsOnce(it._h.skills?.[0]);
  const items = real.map(p => ({ ...p, cap: once(p) ? 1 : +p.count }));
  const slots = list => list.filter(it => !once(it)).reduce((s, it) => s + it.cap, 0)
    + new Set(list.filter(once).map(it => it.hero)).size;
  const size = Math.min(k, slots(items));
  const out = [];
  const rec = (start, cur) => {
    if (cur.length === size) { out.push(cur.slice()); return; }
    for (let i = start; i < items.length; i++) {
      const it = items[i];
      const used = once(it) ? cur.filter(c => c.hero === it.hero).length : cur.filter(c => c === it).length;
      if (used >= it.cap) continue;
      cur.push(it);
      rec(i, cur);
      cur.pop();
    }
  };
  rec(0, []);
  // Filler only fills slots that real heroes can't: never swap a real skill for nothing.
  const realSlots = Math.min(size, slots(items.filter(it => !isNoop(it._h))));
  return out.filter(set => set.filter(it => !isNoop(it._h)).length === realSlots);
}

// Joiner sets that pass setOk(heroNames, set). With one hero per player, the largest sets may be
// impossible, so every size is listed. Smaller sets that add nothing are dropped as dominated.
function candidateSets(pool, heroes, setOk) {
  if (!setOk) { const s = joinerSets(pool, heroes); return s.length ? s : [[]]; }
  const out = [];
  const usable = pool.filter(p => !isNoop(getHero(heroes, p.hero)));
  for (let k = MAX_COUNTED_JOINERS; k >= 1; k--) {
    for (const set of joinerSets(usable, heroes, k)) if (set.length === k && setOk(set.map(s => s.hero), set)) out.push(set);
  }
  out.push([]);
  return out;
}

// ---------- troop splits ----------
// Candidate troop splits summing to `capacity`. With per-type limits (the troops you really
// have), each grid point is clamped to the limit and the surplus is moved to types that still
// have room, so you always get usable splits instead of only the few that fit exactly.
// Every split has the same total, so candidates are compared at equal size.
export function troopSplits(capacity, step, limits) {
  const lim = {};
  for (const t of TYPES) lim[t] = limits && limits[t] !== '' && limits[t] != null ? Math.max(0, +limits[t]) : Infinity;
  const avail = TYPES.reduce((a, t) => a + Math.min(lim[t], capacity), 0);
  const cap = Math.floor(Math.min(capacity, avail));
  const steps = Math.round(100 / step);
  const out = [];
  const seen = new Set();
  for (let a = 0; a <= steps; a++) for (let b = 0; a + b <= steps; b++) {
    const c = steps - a - b;
    const n = { inf: Math.round(cap * a / steps), cav: Math.round(cap * b / steps), arc: Math.round(cap * c / steps) };
    for (let pass = 0; pass < 3; pass++) {
      let surplus = 0;
      for (const t of TYPES) if (n[t] > lim[t]) { surplus += n[t] - lim[t]; n[t] = lim[t]; }
      if (surplus <= 0) break;
      const room = TYPES.filter(t => n[t] < lim[t]);
      const tot = room.reduce((x, t) => x + (lim[t] === Infinity ? cap : lim[t] - n[t]), 0) || 1;
      for (const t of room) n[t] += Math.round(surplus * (lim[t] === Infinity ? cap : lim[t] - n[t]) / tot);
    }
    for (const t of TYPES) n[t] = Math.floor(Math.max(0, Math.min(n[t], lim[t])));
    // Rounding can leave the total a few troops off.
    let off = cap - sum(n);
    for (const t of [...TYPES].sort((x, y) => n[y] - n[x])) {
      const d = off > 0 ? Math.min(off, Math.floor(lim[t] - n[t])) : Math.max(off, -n[t]);
      n[t] += d; off -= d;
    }
    addSplit(out, seen, n);
  }
  return out;
}

function addSplit(out, seen, n) {
  // Grid points that clamp to almost the same army count once. Small armies compare exactly.
  const q = Math.max(1, Math.min(100, Math.floor(sum(n) / 1000)));
  const key = TYPES.map(t => Math.round(n[t] / q)).join('|');
  if (seen.has(key)) return;
  seen.add(key);
  const tot = sum(n) || 1;
  out.push({ n, pct: { inf: Math.round(n.inf / tot * 100), cav: Math.round(n.cav / tot * 100), arc: Math.round(n.arc / tot * 100) } });
}

// The extreme armies these players can send at `capacity`: for each order of troop types, as many
// as possible of the first, then the second, then the third. Their middle points are included.
// When per-player limits rule out most grid points, these still give usable splits, including
// "as much infantry as possible".
export function vertexSplits(rows, capacity) {
  const most = types => rows.reduce((a, r) => a + Math.min(r.march, types.reduce((b, t) => b + r.max[t], 0)), 0);
  const cap = Math.floor(Math.min(capacity, most(TYPES)));
  const corners = [];
  for (const a of TYPES) for (const b of TYPES) {
    if (a === b) continue;
    const c = TYPES.find(t => t !== a && t !== b);
    const x = Math.floor(Math.min(cap, most([a])));
    const y = Math.floor(Math.min(cap, most([a, b]))) - x;
    corners.push({ [a]: x, [b]: y, [c]: cap - x - y });
  }
  const mean = list => {
    const n = {};
    for (const t of TYPES) n[t] = Math.floor(list.reduce((s, p) => s + p[t], 0) / list.length);
    n.inf += cap - sum(n); // rounding only: callers still check the split can be sent
    return n;
  };
  const points = [...corners, mean(corners)];
  for (let i = 0; i < corners.length; i++) for (let j = i + 1; j < corners.length; j++) points.push(mean([corners[i], corners[j]]));
  const out = [], seen = new Set();
  for (const p of points) addSplit(out, seen, { inf: p.inf, cav: p.cav, arc: p.arc });
  return out;
}

// Grid splits plus (with per-player rows) the extreme ones, keeping only those that can be sent.
export function candidateSplits({ capacity, step, limits, rows, splitOk }) {
  const out = [], seen = new Set();
  const grid = troopSplits(capacity, step, limits);
  for (const sp of [...grid, ...(rows ? vertexSplits(rows, capacity) : [])]) {
    if (!splitOk || splitOk(sp.n)) addSplit(out, seen, sp.n);
  }
  return out;
}

// ---------- screening ----------
const presetOf = (side, preset) => preset === 'current' ? side.leaderPreset : preset;

// The side with a given trio and joiner set, in its role. It shares the original's fields
// (leaders are never rebuilt), and only the trio preset and joiner list differ.
export const candidateSide = (side, role, preset, set) => fightSide({
  ...side, leaderPreset: presetOf(side, preset), joiners: set.map(s => ({ hero: s.hero, level: s.level, troops: {} })),
}, role);

// Distinct joiner sets for one side, grouped by expected multipliers. Sets in a group play out
// identically in expected mode. `variants` differ in their rolls, `alts` are the other sets.
// It's a generator that yields its progress, so callers can let the page redraw.
function* groupSteps({ side, role, heroes, sets, presets }) {
  let n = 0;
  const groups = new Map();
  const seen = new Set();
  for (const preset of presets) for (const set of sets) {
    if (++n % 100 === 0) yield n / (presets.length * sets.length);
    const skills = buildSkills(candidateSide(side, role, preset, set), heroes);
    const chanceSig = JSON.stringify(skills.chance.map(c => [c.p, c.ops, c.every, c.hit]).sort());
    const sig = preset + JSON.stringify(Object.entries(skills.fixed).filter(([, v]) => v).sort()) + chanceSig;
    const fam = typeFamilies(expectedOps(skills));
    const vec = TYPES.flatMap(t => [offense(fam[t]), defense(fam[t])]);
    const key = preset + '|' + vec.map(v => v.toFixed(9)).join('|');
    let g = groups.get(key);
    if (!g) groups.set(key, g = { preset, set, vec, variants: [], alts: [], chance: new Set() });
    if (seen.has(sig)) { if (g.alts.length < 8) g.alts.push(set); continue; }
    seen.add(sig);
    if (!g.chance.has(chanceSig)) { g.chance.add(chanceSig); g.variants.push(set); }
    if (g.set !== set && g.alts.length < 8) g.alts.push(set);
  }
  return { groups: [...groups.values()], distinct: seen.size };
}
export function buildGroups(args) {
  const steps = groupSteps(args);
  for (;;) { const r = steps.next(); if (r.done) return r.value; }
}
// pause(progress 0-1) is awaited between steps.
export async function buildGroupsAsync(args, pause) {
  const steps = groupSteps(args);
  for (;;) { const r = steps.next(); if (r.done) return r.value; await pause(r.value); }
}

// Pareto layers of groups. Layer 1 = not dominated by any other group with the same trio.
export function paretoLayers(groups, minCount = Infinity) {
  const byPreset = new Map();
  for (const g of groups) byPreset.set(g.preset, [...(byPreset.get(g.preset) || []), g]);
  let pending = [...byPreset.values()].map(list => list.sort((a, b) => b.vec.reduce((x, y) => x + y, 0) - a.vec.reduce((x, y) => x + y, 0)));
  const layers = [];
  let count = 0;
  while (pending.length && count < minCount) {
    const layer = [];
    pending = pending.map(list => {
      const front = [], rest = [];
      for (const g of list) (front.some(f => f.vec.every((v, i) => v >= g.vec[i] - 1e-9)) ? rest : front).push(g);
      layer.push(...front);
      return rest;
    }).filter(list => list.length);
    layers.push(layer);
    count += layer.length;
  }
  return layers;
}

// Keep every undominated group, then more layers until there are `keep`, up to `maxKeep`.
// `probe(g)` (only used when a layer doesn't fit) returns one key per probe fight. Groups are
// taken in turn from each probe's ranking, so a set that's best in one kind of fight survives.
export function selectGroups(groups, { keep = 25, maxKeep = 90, probe }) {
  const layers = paretoLayers(groups, keep);
  const kept = [];
  let trimmed = false;
  for (let i = 0; i < layers.length; i++) {
    const room = (i === 0 ? maxKeep : Math.min(maxKeep, Math.max(keep, layers[0].length))) - kept.length;
    if (layers[i].length <= room) { kept.push(...layers[i]); continue; }
    if (room <= 0) break;
    if (i === 0) trimmed = true;
    const scored = layers[i].map(g => ({ g, keys: probe ? probe(g) : [[g.vec.reduce((a, b) => a + b, 0)]] }));
    const ranks = scored[0].keys.map((_, p) => [...scored].sort((a, b) => compareKeys(a.keys[p], b.keys[p])));
    const pick = new Set();
    for (let k = 0; pick.size < room; k++) for (const r of ranks) if (pick.size < room) pick.add(r[k].g);
    kept.push(...pick);
    break;
  }
  return { kept, frontSize: layers[0]?.length || 0, trimmed };
}

// ---------- the search ----------
const PROBES = [[40, 30, 30], [30, 40, 30], [30, 30, 40], [60, 20, 20], [20, 60, 20], [20, 20, 60], [50, 0, 50], [50, 50, 0]];
const nearest = (splits, [inf, cav, arc]) => splits.reduce((best, sp) => {
  const d = Math.abs(sp.pct.inf - inf) + Math.abs(sp.pct.cav - cav) + Math.abs(sp.pct.arc - arc);
  return d < best.d ? { d, sp } : best;
}, { d: Infinity }).sp;

// Thrown when shouldStop() says to give up (cancelled, or the setup was replaced).
export class SearchStopped extends Error { constructor() { super('Search stopped'); this.name = 'SearchStopped'; } }
export const DEFAULT_SEED = 20240901;

// side         the side to optimize (its role comes from the scenario)
// scenario     from scenarios.js
// presets      leader trios to try: 'current' or LEADER_PRESETS keys. Presets that don't fit the
//              role are never ranked (also when 'current' is one) and are returned in `excluded`.
// pool         [{ hero, count, level }]
// capacity, step, limits, rows, splitOk(n)   troop splits (see candidateSplits)
// setOk(names, set)     extra check on a joiner set (e.g. one hero per player)
// mixForSplit(n)        tier mix when the players send split n (null = the side's current mix)
// mcRuns, seed, shortlist   Monte Carlo re-ranking (mcRuns 0 = expected mode only)
export async function searchSide({
  side, scenario, heroes, pool, capacity, step, limits, rows, presets: asked, splitOk, setOk, mixForSplit,
  onProgress, shouldStop, topN = 30, keep = 25, maxKeep = 90, mcRuns = 200, seed = DEFAULT_SEED, shortlist = 12,
}) {
  const role = scenario.role;
  const excluded = asked.filter(p => !trioAllowed(p, side, role));
  const presets = [...new Map(asked.filter(p => !excluded.includes(p)).map(p => [presetOf(side, p), p])).values()];
  let lastYield = performance.now();
  const pause = async frac => {
    if (performance.now() - lastYield < 40) return;
    if (frac != null) onProgress?.(frac);
    await new Promise(res => setTimeout(res, 0));
    lastYield = performance.now();
    if (shouldStop?.()) throw new SearchStopped();
  };

  const sets = candidateSets(pool, heroes, setOk);
  const splits = candidateSplits({ capacity, step, limits, rows, splitOk });
  const none = { total: 0, results: [], bestByArch: {}, sets: sets.length, splits: 0, combos: 0, finalists: 0, frontSize: 0, trimmed: false, checked: 0, mcRuns: 0, seed, excluded };
  if (!splits.length || !presets.length) return none;
  await pause(0);

  // ---- 1. screen ----
  const { groups, distinct } = await buildGroupsAsync({ side, role, heroes, sets, presets }, p => pause(0.1 * p));
  await pause(0.1);
  const ownMix = tierMix(side); // tier mix when no per-player allocation is given
  const mixes = new Map(), pts = new Map();
  const mixOf = sp => {
    if (!mixes.has(sp)) mixes.set(sp, mixForSplit?.(sp.n) || ownMix);
    return mixes.get(sp);
  };
  const prepare = (preset, set, base, sp) => {
    let bySplit = pts.get(preset);
    if (!bySplit) pts.set(preset, bySplit = new Map());
    if (!bySplit.has(sp)) bySplit.set(sp, perTroopStats(candidateSide(side, role, preset, []), mixOf(sp)));
    return { ...base, troops: sp.n, pt: bySplit.get(sp) };
  };
  const baseOf = (preset, set) => prepareSide(candidateSide(side, role, preset, set), heroes, { inf: 0, cav: 0, arc: 0 }, ownMix);

  let total = 0;
  const probeSplits = [...new Set(PROBES.map(p => nearest(splits, p)))];
  const probe = g => {
    const base = baseOf(g.preset, g.set);
    return probeSplits.map(sp => { total += scenario.fights; return scenario.evaluate(prepare(g.preset, g.set, base, sp)).key; });
  };
  const { kept, frontSize, trimmed } = selectGroups(groups, { keep, maxKeep, probe });

  // ---- 2. every split ----
  let results = [];
  const bestByArch = {};
  const work = kept.length * splits.length;
  let done = 0;
  for (const g of kept) {
    const base = baseOf(g.preset, g.set);
    for (const sp of splits) {
      const entry = makeEntry(g.preset, g.set, sp, mixOf(sp), scenario.evaluate(prepare(g.preset, g.set, base, sp)), g);
      results.push(entry);
      const arch = archetype(sp.pct);
      if (!bestByArch[arch] || compareKeys(entry.key, bestByArch[arch].key) < 0) bestByArch[arch] = entry;
      total += scenario.fights; done++;
      await pause(0.1 + (mcRuns ? 0.5 : 0.9) * done / work);
    }
    if (results.length > topN * 20) results = trimResults(results, topN * 4);
  }
  results.sort((a, b) => compareKeys(a.key, b.key));

  // ---- 3. Monte Carlo on the shortlist ----
  let checked = [];
  if (mcRuns > 0) {
    for (const e of pickShortlist(results, Object.values(bestByArch), shortlist)) {
      checked.push(e);
      // Same expected result, different rolls: the odds can differ, so check up to 2 more.
      for (const set of e.group.variants.filter(v => v !== e.set).slice(0, 2)) {
        const base = baseOf(e.preset, set);
        checked.push(makeEntry(e.preset, set, e.split, e.mix, scenario.evaluate(prepare(e.preset, set, base, e.split)), e.group));
        total += scenario.fights;
      }
    }
    const full = new Map(); // entry → its chances from all the runs
    const roll = async (e, runs, frac) => {
      if (runs === mcRuns && full.has(e)) return full.get(e);
      total += runs * scenario.fights;
      const c = await scenario.chance(prepare(e.preset, e.set, baseOf(e.preset, e.set), e.split), { runs, seed, pause: () => pause(frac) });
      if (runs === mcRuns) full.set(e, c);
      return c;
    };
    for (let i = 0; i < checked.length; i++) {
      checked[i].chance = await roll(checked[i], mcRuns, 0.6 + 0.2 * i / checked.length);
      await pause(0.6 + 0.2 * (i + 1) / checked.length);
    }

    // ---- 4. search outward from the shortlist ----
    const known = new Map([...results, ...checked].map(e => [entryKey(e), e]));
    const entryFor = (like, group, set, sp) => {
      const k = entryKey({ preset: like.preset, set, split: sp });
      if (!known.has(k)) {
        known.set(k, makeEntry(like.preset, set, sp, mixOf(sp), scenario.evaluate(prepare(like.preset, set, baseOf(like.preset, set), sp)), group));
        total += scenario.fights;
      }
      return known.get(k);
    };
    const found = await refine({
      checked, splits, kept, entryFor,
      quick: e => roll(e, Math.min(mcRuns, QUICK_RUNS), 0.8), full: e => roll(e, mcRuns, 0.9), onStep: f => pause(0.8 + 0.15 * f),
    });
    for (const e of found) if (!checked.includes(e)) {
      e.chance = await roll(e, mcRuns, 0.95);
      checked.push(e);
      await pause(0.95);
    }
    checked.sort((a, b) => compareKeys(a.chance.key, b.chance.key) || compareKeys(a.key, b.key));
    const inList = new Set(checked);
    results = [...checked, ...results.filter(e => !inList.has(e))];
    // Best of each army type: in random-fight order, but if anything of that type succeeds in
    // expected value, use one that does, so the card doesn't wrongly say the type can't.
    for (const a of Object.keys(bestByArch)) {
      const ofType = checked.filter(e => archetype(e.split.pct) === a);
      bestByArch[a] = ofType.find(e => e.success) || ofType[0] || bestByArch[a];
    }
  }
  onProgress?.(1);
  const finalCount = Math.max(topN, checked.length);
  return {
    total, results: results.slice(0, finalCount), bestByArch, sets: sets.length, combos: distinct,
    groups: groups.length, finalists: kept.length, frontSize, trimmed, splits: splits.length,
    checked: checked.length, mcRuns, seed, excluded,
  };
}

const entryKey = e => `${e.preset}|${e.set.map(j => `${j.hero}:${j.level}`).join()}|${TYPES.map(t => e.split.n[t]).join()}`;

const QUICK_RUNS = 60;           // random fights per opponent for each candidate in refine()
const REFINE_STARTS = 3;         // most starting points
const REFINE_SETS = 8;           // other joiner sets tried on the best split
const REFINE_STEPS = [20, 10, 5]; // % of the army moved from one troop type to another

// Climbs from the best checked entries to better troop splits, judged by random fights, then tries
// other joiner sets on the best split. Returns the entries worth a full check.
//   entryFor(like, group, set, split)   the entry for that army, with the same leaders as `like`
//   quick(entry), full(entry)           its chances from a few random fights, or from all of them
// The exact chance is compared before the ranking key. The key rounds chances to 5-point steps, so a
// climb would stop at 95% and only look for fewer losses, which is what leads to fragile splits.
async function refine({ checked, splits, kept, entryFor, quick, full, onStep }) {
  const scorer = (cache, run) => async e => {
    if (!cache.has(e)) {
      const c = await run(e);
      cache.set(e, [c.success ?? 0, ...c.key]);
    }
    return cache.get(e);
  };
  const cache = new Map(), at = scorer(cache, quick), exactly = scorer(new Map(), full);
  const climb = async (start, at, steps = REFINE_STEPS) => {
    let best = start, key = await at(start);
    for (const step of steps) for (let moved = true; moved;) {
      moved = false;
      const from = best.split.pct, tried = new Set([best.split]);
      for (const a of TYPES) for (const b of TYPES) {
        if (a === b) continue;
        const d = Math.min(step, from[a]);
        const p = { ...from, [a]: from[a] - d, [b]: from[b] + d };
        const sp = nearest(splits, [p.inf, p.cav, p.arc]);
        if (tried.has(sp)) continue;
        tried.add(sp);
        const e = entryFor(start, start.group, start.set, sp), k = await at(e);
        await onStep(0.5);
        if (compareKeys(k, key) < 0) { best = e; key = k; moved = true; }
      }
    }
    return best;
  };
  const byKey = (a, b) => compareKeys(cache.get(a), cache.get(b));

  // Start from the best entry of each army type, so one crowded corner can't take every start.
  const starts = new Map();
  for (const e of [...checked].sort((a, b) => compareKeys(a.chance.key, b.chance.key))) {
    const arch = archetype(e.split.pct);
    if (starts.size < REFINE_STARTS && !starts.has(arch)) starts.set(arch, e);
  }
  const tops = [];
  for (const e of starts.values()) tops.push(await climb(e, at));
  const top = [...tops].sort(byKey)[0];

  const others = kept.filter(g => g.preset === top.preset && g !== top.group).map(g => entryFor(top, g, g.set, top.split))
    .sort((a, b) => compareKeys(a.key, b.key)).slice(0, REFINE_SETS);
  for (const e of others) { await at(e); await onStep(1); }
  const better = [top, ...others].sort(byKey)[0];
  if (better !== top) tops.push(await climb(better, at));
  // A few fights can't tell 96% from 99.8%: both often win them all. So finish with all the runs,
  // from every find, because the few fights can't tell which of them is the best either.
  for (const e of new Set(tops)) tops.push(await climb(e, exactly, REFINE_STEPS.slice(1)));
  return [...new Set([...tops, ...others.sort(byKey).slice(0, 3)])];
}

function makeEntry(preset, set, split, mix, ev, group) {
  return {
    preset, set, joiners: set.map(s => s.hero), level: set.map(s => s.level), split, mix, group,
    alternatives: group.alts.filter(s => s !== set).map(s => s.map(x => x.hero)), ...ev,
  };
}

// Keep the best entries overall, plus the best entry of every joiner set (the shortlist needs
// different sets, not just neighbouring splits of one set).
function trimResults(results, n) {
  results.sort((a, b) => compareKeys(a.key, b.key));
  const seen = new Set();
  return results.filter((e, i) => { const first = !seen.has(e.group); seen.add(e.group); return i < n || first; });
}

// Half the shortlist is the top results. The rest is the best split of each other joiner set.
// The best result of each army type is always checked too.
function pickShortlist(results, archBest, size) {
  const pick = new Set(results.slice(0, Math.ceil(size / 2)));
  const groups = new Set([...pick].map(e => e.group));
  for (const e of results) {
    if (pick.size >= size) break;
    if (groups.has(e.group)) continue;
    groups.add(e.group); pick.add(e);
  }
  for (const e of results) { if (pick.size >= size) break; pick.add(e); }
  for (const e of archBest) pick.add(e);
  return [...pick];
}

export const ARCHETYPES = ['Infantry-heavy', 'Cavalry-heavy', 'Archer-heavy', 'Balanced'];
export function archetype(pct) {
  if (pct.inf >= 50) return 'Infantry-heavy';
  if (pct.cav >= 50) return 'Cavalry-heavy';
  if (pct.arc >= 50) return 'Archer-heavy';
  return 'Balanced';
}

// Rebuild the exact army of a search result (same trio, joiners, troops and tier mix).
export const prepareEntry = (side, role, heroes, e, n = e.split.n) =>
  prepareSide(candidateSide(side, role, e.preset, e.set), heroes, n, e.mix);

// Same troop proportions at another size (exact total).
export function scaleTroops(n, size) {
  const tot = sum(n) || 1;
  const out = { inf: Math.round(size * n.inf / tot), cav: Math.round(size * n.cav / tot), arc: 0 };
  out.arc = Math.max(0, size - out.inf - out.cav);
  if (!n.arc) { out.arc = 0; out[n.cav ? 'cav' : 'inf'] = size - (n.cav ? out.inf : 0); }
  return out;
}

// Smallest army with these proportions that succeeds in the scenario (wins / holds against
// everything) in expected mode. See smallestPassing for what the answer does and doesn't prove.
// The tier mix stays fixed: at another size, who sends what could change it.
export function minSizeFor(P, scenario, { hi, samples } = {}) {
  const n = P.troops;
  const top = hi || Math.max(sum(n) * 4, scenario.foeTotal * 6);
  return smallestPassing(size => scenario.evaluate({ ...P, troops: scaleTroops(n, size) }).success, { lo: 100, hi: top, samples, extra: [sum(n)] });
}

// ---------- earlier rally functions (thin wrappers) ----------
export function searchRallies({ attacker, defenderPrepared, opts, mcRuns = 0, ...rest }) {
  return searchSide({ ...rest, side: attacker, scenario: rallyScenario(defenderPrepared, opts), mcRuns });
}

// Smallest rally (same split %, same skills) that wins in expected mode, or null if none does.
export function minCapacityToWin(attackerSide, heroes, pct, defenderPrepared, opts, hi) {
  const P = prepareSide(fightSide(attackerSide, 'rally'), heroes, scaleTroops(pct, 10000));
  return minSizeFor(P, rallyScenario(defenderPrepared, opts), { hi }).size;
}

// The result also carries holdRate, drawRate and timeoutRate (see monteCarlo).
export function winRate(attackerSide, heroes, troops, defenderPrepared, opts, runs = 300) {
  return monteCarlo(prepareSide(fightSide(attackerSide, 'rally'), heroes, troops), defenderPrepared, runs, opts);
}

// Enemy fraction killed − own fraction lost (+1 for a win), from the rally's point of view.
// Kept for compatibility. The search screens on joiner strength instead (see selectGroups).
export function screenScore(r) {
  const tA = sum(r.start[0]) || 1, tD = sum(r.start[1]) || 1;
  return r.lost[1] / tD - r.lost[0] / tA + (r.winner === 'attacker' ? 1 : 0);
}
