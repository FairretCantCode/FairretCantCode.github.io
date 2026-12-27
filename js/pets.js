// Pets, buffs and debuffs, and everything else that boosts a side's stats during a fight.
//
// Formula from the community guide "How Much Power Do You Really Have?" (checked against its
// battle reports), for a stat bonus A %:
//   C = (A × (1 + x) + x − y) / (1 + y),  which is the same as  1 + C = (1 + A)(1 + x) / (1 + y)
//   x = own boosts added together: active widget skill, territory garrison, pet skills, gem buffs
//   y = the enemy's debuffs added together
//
// Only pets with a combat skill are listed. A pet's Attack and Defense from its level are part of
// the account's basic bonuses, so the stats a user enters already include them.
// Skill values: kingshotguide.org, one value per skill level. Top Moose and Grizzly Bear values
// also match kingshot.net. Assumption: only the leader's pets count.
import { TYPES, TERRITORY_BONUS } from './db.js';
import { WIDGETS, widgetPct } from './heroes-data.js';

const UP10 = [2.5, 3, 3.5, 4, 5, 6, 7, 8, 9, 10];
const steps = (from, by) => Array.from({ length: 10 }, (_, i) => from + by * i);
const pet = (name, gen, skill, kind, stat, values) => ({ name, gen, skill, kind, stat, values });
// kind: 'own' raises your stat, 'enemy' lowers theirs, 'rallyCap' and 'march' raise a limit
export const PETS = {
  moose:      pet('Moose', 2, 'Horror Stare', 'enemy', 'hp', [1.5, 2, 2.5, 3, 3.5, 4, 5]),
  grizzly:    pet('Grizzly Bear', 3, 'The Howler', 'enemy', 'let', [1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5]),
  bison:      pet('Mighty Bison', 4, 'Fearless Roar', 'march', null, steps(1500, 1500)),
  rhino:      pet('Giant Rhino', 4, 'Wild Charge', 'own', 'atk', UP10),
  greatMoose: pet('Great Moose', 5, 'Antler Impact', 'rallyCap', null, steps(60000, 10000)),
  panther:    pet('Alpha Black Panther', 5, 'Deadly Bite', 'own', 'let', UP10),
  elephant:   pet('Ironclad War Elephant', 6, "Elephant's Guard", 'own', 'hp', UP10),
  whiteLion:  pet('Regal White Lion', 6, 'Territorial Power', 'own', 'def', UP10),
  warBear:    pet('Ironclad War Bear', 7, "Ursa's Rage", 'enemy', 'def', UP10),
};
export const MAX_PET_GEN = Math.max(...Object.values(PETS).map(p => p.gen));

// Skill value a side gets from one pet (0 = off). Levels above the maximum count as the maximum.
export function petValue(side, id) {
  const { values } = PETS[id];
  const level = Math.min(values.length, Math.floor(+side.pets?.[id] || 0));
  return level > 0 ? values[level - 1] : 0;
}
// Great Moose raises a rally's capacity only. A side without a capacity has no limit to raise.
export const capacityOf = side => (+side.cap > 0 ? +side.cap + (side.role === 'rally' ? petValue(side, 'greatMoose') : 0) : Infinity);

// Does this leader's widget skill work in this side's role?
export const WIDGET_STAT = { 101: 'let', 102: 'atk', 112: 'def', 113: 'hp' };
export function activeWidgets(side) {
  if ((side.leaderPreset || 'none') !== 'none') return []; // presets include theirs
  return TYPES.map(t => side.leaders?.[t]).filter(L => L && WIDGETS[L.hero]?.role === side.role && widgetPct(L.widget) > 0)
    .map(L => ({ hero: L.hero, stat: WIDGET_STAT[WIDGETS[L.hero].ops[0][0]], v: widgetPct(L.widget) }));
}
// Report totals already include active widget skills, unless the user says theirs don't.
export const widgetsAdded = side => side.statMode === 'build' || !!side.widgetNotInReport;

const zero = () => ({ atk: 0, def: 0, let: 0, hp: 0 });
// { own: x, enemy: y } in %, per stat.
export function boosts(side) {
  const own = zero(), enemy = zero();
  if (side.territory) { own.atk += TERRITORY_BONUS; own.def += TERRITORY_BONUS; }
  if (widgetsAdded(side)) for (const w of activeWidgets(side)) own[w.stat] += w.v;
  for (const [id, p] of Object.entries(PETS)) if (p.stat) (p.kind === 'own' ? own : enemy)[p.stat] += petValue(side, id);
  for (const k in own) {
    own[k] += Math.max(0, +side.buffs?.[k] || 0);
    enemy[k] += Math.max(0, +side.debuffs?.[k] || 0);
  }
  return { own, enemy };
}
// Pets and typed buffs that change stats, which a battle report may already include.
export const hasPetsOrBuffs = side => Object.entries(PETS).some(([id, p]) => p.stat && petValue(side, id) > 0)
  || [side.buffs, side.debuffs].some(o => Object.values(o || {}).some(v => +v > 0));
