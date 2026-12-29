// Player stats: take the buffs back out of a battle report, and raise single stats. No DOM code.
//
// A report shows C = (A × (1 + x) + x − y) / (1 + y) (see pets.js), so the stat before buffs is
//   A = (1 + C) × (1 + y) / (1 + x) − 1
//   x = own boosts active in that battle, added together: widget skill, territory, pet skills, buffs
//   y = the enemy's debuffs active in that battle, added together
// A still includes everything that simply adds up: research, gear, charms, heroes, pet levels, and
// the Lethality and Health a widget gives its hero's own troop type. That last part comes off by
// subtraction.
//
// side.reportBuffs describes the battle in the report: { from, territory, pets, buffs, debuffs,
// keepWidgetStats }. It's separate from side.pets, side.buffs and side.territory, which are what
// a fight adds on top of the stats.
// side.statPlus = { all: { atk, ... }, inf: { ... }, ... }: points to add to the base stats when
// comparing. 'all' counts for every troop type, on top of the type's own.
import { TYPES, STAT_KEYS, TERRITORY_BONUS } from './db.js';
import { widgetStats } from './heroes-data.js';
import { effectiveStats } from './engine.js';
import { PETS, petValue, activeWidgets } from './pets.js';
import { reportFrom } from './roles.js';

export const hasReport = side => side.statMode !== 'build';
const zero = () => ({ atk: 0, def: 0, let: 0, hp: 0 });
const positive = v => Math.max(0, +v || 0);

// The pet that raises each of its owner's stats: { atk: 'rhino', ... }
export const OWN_PETS = Object.fromEntries(Object.entries(PETS).filter(([, p]) => p.kind === 'own').map(([id, p]) => [p.stat, id]));

// Boosts inside the report, in %: { widget, territory, pets, buffs, own: x, enemy: y }, each per stat.
export function reportBoosts(side) {
  const b = { widget: zero(), territory: zero(), pets: zero(), buffs: zero(), own: zero(), enemy: zero() };
  if (!hasReport(side)) return b; // account bonuses have no buffs in them
  const R = side.reportBuffs || {}, from = reportFrom(side);
  for (const w of activeWidgets({ ...side, role: from })) b.widget[w.stat] += w.v;
  if (from === 'garrison' && R.territory) b.territory.atk = b.territory.def = TERRITORY_BONUS;
  for (const k of STAT_KEYS) {
    b.pets[k] = petValue({ pets: R.pets }, OWN_PETS[k]);
    b.buffs[k] = positive(R.buffs?.[k]);
    b.own[k] = b.widget[k] + b.territory[k] + b.pets[k] + b.buffs[k];
    b.enemy[k] = positive(R.debuffs?.[k]);
  }
  return b;
}

export const unboosted = (pct, x, y = 0) => ((1 + pct / 100) * (1 + y / 100) / (1 + x / 100) - 1) * 100;

// Lethality and Health % each leader's widget gives its own troop type.
export function widgetFlat(side) {
  const none = { let: 0, hp: 0 };
  return Object.fromEntries(TYPES.map(t => {
    const L = side.leaders?.[t];
    if ((side.leaderPreset || 'none') !== 'none' || !L?.hero) return [t, none];
    const d = widgetStats(L.hero, L.widget), o = side.heroOver?.[L.hero] || {};
    const pick = (v, dflt) => (v === '' || v == null || !Number.isFinite(+v) ? dflt : +v);
    return [t, { let: pick(o.exclLet, d.let), hp: pick(o.exclHp, d.hp) }];
  }));
}

// Base stats per troop type: no buffs, no widget skill and, unless kept, no widget Lethality or Health.
export function baseStats(side) {
  const shown = effectiveStats(side), b = reportBoosts(side), flat = widgetFlat(side);
  const keep = !!side.reportBuffs?.keepWidgetStats;
  return Object.fromEntries(TYPES.map(t => [t, Object.fromEntries(STAT_KEYS.map(k =>
    [k, unboosted(shown[t][k], b.own[k], b.enemy[k]) - (keep ? 0 : flat[t][k] || 0)]))]));
}

// Points added to one stat of one troop type
export const plusFor = (plus, t, k) => (+plus?.all?.[k] || 0) + (+plus?.[t]?.[k] || 0);
export const hasPlus = plus => TYPES.some(t => STAT_KEYS.some(k => plusFor(plus, t, k)));

// The side with points added to its base stats. The buffs in the report multiply the added points
// too, the same as they do for the rest of the stat.
export function withPlus(side, plus = side.statPlus) {
  const b = reportBoosts(side), stats = {};
  for (const t of TYPES) {
    stats[t] = { ...side.stats[t] };
    for (const k of STAT_KEYS) {
      const add = plusFor(plus, t, k);
      if (add) stats[t][k] = Math.max(hasReport(side) ? 0 : -Infinity, (+stats[t][k] || 0) + add * (1 + b.own[k] / 100) / (1 + b.enemy[k] / 100));
    }
  }
  return { ...side, stats };
}
