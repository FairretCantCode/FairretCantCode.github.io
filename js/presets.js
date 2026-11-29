// Which kingshotsim full-kit presets may be used for which job. Pure functions.
//
// Preset totals include the heroes' level-10 widget skills, and those only work in one role:
//   offense  Amadeus' and Petra's widgets count only when leading a rally
//   defense  Eric's widget counts only when defending
// So a preset used in the other role is overstated. Saved sides keep their choice, with a
// warning, but a mismatched preset is never offered or ranked. To try the other trio, pick its
// heroes one by one.
import { LEADER_PRESETS } from './db.js';
import { HERO_DB } from './heroes-data.js';

export const PRESET_ROLE = { offense: 'rally', defense: 'garrison' };
export const PRESET_IDS = Object.keys(PRESET_ROLE);

// Does this preset fit this role? 'none' and unknown ids (the engine ignores those) always do.
export const presetFitsRole = (id, role) => !PRESET_ROLE[id] || PRESET_ROLE[id] === role;

export function presetGen(id, heroes = HERO_DB) {
  const gens = Object.values(LEADER_PRESETS[id]?.slots || {}).map(n => (heroes[n]?.rarity === 'legendary' ? heroes[n].gen || 0 : 0));
  return Math.max(0, ...gens);
}

// May this preset be offered or searched? Checks the role and the server generation (0 = all).
export function presetAllowed(id, role, { maxGen = 0, heroes = HERO_DB } = {}) {
  return presetFitsRole(id, role) && (!+maxGen || presetGen(id, heroes) <= +maxGen);
}

// Trio choices for a search: 'current' or a preset id. 'current' is the user's own pick, so only
// the role can rule it out (the generation is already flagged where it was picked).
export const trioAllowed = (trio, side, role, o) => (trio === 'current' ? presetFitsRole(side.leaderPreset, role) : presetAllowed(trio, role, o));

// Warning for a side whose saved preset doesn't fit its role, or '' if it's fine.
export function presetWarning(side, role) {
  if (presetFitsRole(side?.leaderPreset, role)) return '';
  const name = (LEADER_PRESETS[side.leaderPreset]?.label || side.leaderPreset).split(' (')[0];
  return `${name} preset: its totals include widget skills that only work ${role === 'garrison' ? 'when leading a rally' : 'when defending'}, so this side's result is overstated. Pick the heroes one by one instead.`;
}

// Options for the leader card: 'none', the presets that fit, and the current choice if it doesn't.
export function presetOptions(role, current, o) {
  const list = Object.entries(LEADER_PRESETS).filter(([id]) => presetAllowed(id, role, o))
    .map(([id, p]) => [id, id === 'none' ? 'No — use the heroes above' : p.label]);
  if (current && !list.some(([id]) => id === current)) {
    const label = LEADER_PRESETS[current]?.label || `${current} (unknown: no effect)`;
    list.push([current, !LEADER_PRESETS[current] ? label : presetFitsRole(current, role)
      ? `${label} (above server gen)` : `${label} (${PRESET_ROLE[current]} only: overstated here)`]);
  }
  return list;
}
