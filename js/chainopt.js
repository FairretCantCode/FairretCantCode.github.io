// Rally-chain optimizer (attacker side): pick joiners + troop split for every wave of a double /
// successive rally so the chain breaks the garrison with the fewest own losses (or, if it can't,
// leaves the least garrison standing). A draw empties the garrison but isn't a break: it ranks
// between the two (objectives.js rallyChainKey). The garrison side of this is the successive-
// rallies search (solver.js searchSide with wavesScenario).
//
// Each wave keeps its own leader account (stats, tiers, leader trio, capacity) from its
// template; the optimizer chooses the counted joiners and the troop split.
//
// Method: beam search.
//  1. For each template, group joiner sets by expected multipliers (solver.js buildGroups).
//  2. Wave by wave, expand every beam state: from the sets its remaining players can still form,
//     take the undominated ones plus further layers, up to `topCombos`. Simulate each with every
//     split against what that state left, and keep the best `beam` states.
//  shared = true (double rally): a player can only be in one wave, so joiner counts from the
//  pool are used up across waves. shared = false (successive): everyone can rejoin each wave.
//  Reinforcements on a template arrive before its wave, exactly as in runChain.
import { prepareSide, simulate, perTroopStats, tierMix } from './engine.js';
import { joinerSets, candidateSplits, buildGroupsAsync, selectGroups, candidateSide } from './solver.js';
import { feasibleSplit, allocate, mixFromAlloc } from './army.js';
import { addReinforcements, chainCap, troopNums } from './chain.js';
import { compareKeys, rallyChainKey, rallyKey } from './objectives.js';
import { fightSide } from './roles.js';
import { presetFitsRole, presetWarning } from './presets.js';

const total = n => n.inf + n.cav + n.arc;
const keyOf = s => rallyChainKey({ won: s.won, left: total(s.d), lostA: s.lostA });
// While the chain is still running, own losses count a little: they matter if a later wave wins.
const midKey = s => total(s.d) === 0 ? keyOf(s) : [0, -(total(s.d) + 0.3 * s.lostA), 0];

const usedUp = (set, used, pool) => {
  const need = {};
  for (const s of set) need[s.hero] = (need[s.hero] || 0) + 1;
  return Object.entries(need).some(([h, n]) => (used[h] || 0) + n > pool.filter(p => p.hero === h).reduce((a, p) => a + +p.count, 0));
};

export async function optimizeChain({
  defender, templates, heroes, pool, shared = true, step = 20, opts = {},
  beam = 6, perState = 4, topCombos = 24, onProgress, shouldStop,
}) {
  // A garrison-only preset would be overstated in a rally, so it's never ranked.
  const bad = templates.find(T => !presetFitsRole(T.side.leaderPreset, 'rally'));
  if (bad) throw new Error(`${bad.name}: ${presetWarning(bad.side, 'rally')}`);
  const D0 = prepareSide(fightSide(defender, 'garrison'), heroes);
  const cap = chainCap(defender);
  const allSets = joinerSets(pool, heroes);
  if (!allSets.length) allSets.push([]);

  let lastYield = performance.now(), stopped = false;
  const tick = async (p) => {
    if (performance.now() - lastYield < 40) return;
    onProgress?.(p);
    await new Promise(r => setTimeout(r, 0));
    lastYield = performance.now();
    stopped ||= !!shouldStop?.();
  };

  // ---- 1. templates ----
  const cache = new Map();
  const W = [];
  for (const T of templates) {
    const side = fightSide(T.side, 'rally');
    // T.rows (optional): per-player availability; drop splits the players can't actually send.
    const splits = candidateSplits({ capacity: T.capacity, step, limits: T.limits, rows: T.rows, splitOk: T.rows ? n => feasibleSplit(n, T.rows) : null });
    // Tier mix: from who sends what (availability rows), or the mix saved with the wave.
    const ownMix = T.mix || tierMix(side);
    const mixBySplit = splits.map(sp => { const al = T.rows ? allocate(sp.n, T.rows) : null; return al ? mixFromAlloc(al, side) : ownMix; });
    const ptBySplit = mixBySplit.map(m => perTroopStats(side, m));
    const probeSplits = [[40, 30, 30], [60, 20, 20], [20, 60, 20], [20, 20, 60]].filter(() => splits.length).map(([i, c, a]) => splits.reduce((b, sp) => {
      const d = Math.abs(sp.pct.inf - i) + Math.abs(sp.pct.cav - c) + Math.abs(sp.pct.arc - a);
      return d < b.d ? { d, sp } : b;
    }, { d: Infinity }).sp);
    W.push({ T, side, splits, ptBySplit, mixBySplit, ownMix, probeSplits, cacheKey: JSON.stringify([T.side, ownMix]), reinforce: troopNums(T.reinforceTroops) });
    await tick(0.02);
  }
  const groupsFor = async (w, sets, key) => {
    const k = w.cacheKey + '|' + key;
    if (!cache.has(k)) {
      const built = await buildGroupsAsync({ side: w.side, role: 'rally', heroes, sets, presets: ['current'] }, () => tick(0.05));
      cache.set(k, built.groups
        .map(g => ({ ...g, base: prepareSide(candidateSide(w.side, 'rally', 'current', g.set), heroes, { inf: 0, cav: 0, arc: 0 }, w.ownMix) })));
    }
    return cache.get(k);
  };
  // Joiner sets this state can still field. A group's other sets play out the same, so they
  // count too when the first one's players are already used.
  const combosFor = async (w, used) => {
    const key = shared ? JSON.stringify(Object.entries(used).filter(([, n]) => n).sort()) : '';
    const k = `pick|${w.cacheKey}|${key}`;
    if (cache.has(k)) return cache.get(k);
    let groups = await groupsFor(w, allSets, '');
    if (shared && key !== '[]') {
      groups = groups.map(g => {
        const set = [g.set, ...g.variants, ...g.alts].find(s => !usedUp(s, used, pool));
        return set ? (set === g.set ? g : { ...g, set, base: prepareSide(candidateSide(w.side, 'rally', 'current', set), heroes, { inf: 0, cav: 0, arc: 0 }, w.ownMix) }) : null;
      }).filter(Boolean);
      if (!groups.length) { // too few players left for a full set: list what they can still form
        const left = pool.map(p => ({ ...p, count: Math.max(0, +p.count - (used[p.hero] || 0)) }));
        const sets = joinerSets(left, heroes);
        groups = await groupsFor(w, sets.length ? sets : [[]], key);
      }
    }
    const probe = g => w.probeSplits.map(sp => rallyKey(simulate({ ...g.base, troops: sp.n, pt: w.ptBySplit[w.splits.indexOf(sp)] }, D0, opts)));
    const picked = selectGroups(groups, { keep: topCombos, maxKeep: topCombos, probe: w.probeSplits.length ? probe : null }).kept;
    cache.set(k, picked);
    return picked;
  };

  // ---- 2. beam search over waves ----
  let states = [{ d: { ...D0.troops }, used: {}, lostA: 0, won: false, plan: [] }];
  for (let wi = 0; wi < W.length; wi++) {
    const w = W[wi];
    const next = [];
    for (let si = 0; si < states.length; si++) {
      const st = states[si];
      // Once the garrison is empty the chain is over, so later waves aren't sent.
      if (total(st.d) === 0) { next.push({ ...st, plan: [...st.plan, { name: w.T.name, skipped: true }] }); continue; }
      const start = wi > 0 ? addReinforcements(st.d, w.reinforce, cap).troops : st.d;
      const cand = [];
      const combos = await combosFor(w, st.used);
      if (stopped) return [];
      for (let ci = 0; ci < combos.length; ci++) {
        const c = combos[ci];
        for (let k = 0; k < w.splits.length; k++) {
          const sp = w.splits[k];
          const r = simulate({ ...c.base, troops: sp.n, pt: w.ptBySplit[k] }, { ...D0, troops: start }, opts);
          const used = { ...st.used };
          if (shared) for (const s of c.set) used[s.hero] = (used[s.hero] || 0) + 1;
          cand.push({
            d: { ...r.remaining[1] }, used, lostA: st.lostA + r.lost[0], won: r.winner === 'attacker',
            plan: [...st.plan, {
              name: w.T.name, side: w.T.side, joiners: c.set.map(s => s.hero), level: c.set.map(s => s.level), split: sp, r,
              defStart: { ...start }, mix: w.mixBySplit[k], reinforceTroops: w.T.reinforceTroops || null,
            }],
          });
        }
        await tick(0.05 + 0.95 * (wi + (si + ci / combos.length) / states.length) / W.length);
        if (stopped) return [];
      }
      cand.sort((a, b) => compareKeys(midKey(a), midKey(b)));
      next.push(...cand.slice(0, perState));
    }
    // Dedupe near-identical outcomes so the beam keeps genuinely different plans.
    next.sort((a, b) => compareKeys(midKey(a), midKey(b)));
    const seen = new Set();
    states = next.filter(s => {
      const k = `${s.won}|${Math.round(total(s.d) / 500)}|${Math.round(s.lostA / 500)}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    }).slice(0, beam);
  }
  onProgress?.(1);
  states.sort((a, b) => compareKeys(keyOf(a), keyOf(b)));
  return states.map(s => ({
    ...s, broken: total(s.d) === 0 && s.won, draw: total(s.d) === 0 && !s.won,
    brokenAt: s.plan.findIndex(p => p.r && total(p.r.remaining[1]) === 0),
  }));
}
