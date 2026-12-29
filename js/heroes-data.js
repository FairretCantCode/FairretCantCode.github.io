// Hero catalog: Expedition skills mapped to SkillMod op codes.
//
// Sources
//  - Roster, class, rarity, generation, per-level skill values (levels 1-5):
//    KingshotPro data API + hero pages (kingshotpro.com, CC-BY-4.0). Raw copies in data/kingshotpro/.
//  - Op-code taxonomy and joiner values: kingshotsim.com/skillmod (engine-tested). Where the two
//    disagree on a joiner's first skill, kingshotsim's values win.
//  - Leader skills: op codes, chances and turn counts follow Absy's simulator (data/catalog.py),
//    including where KingshotPro says otherwise or has no number (Jabel 3, Jaeger 1, Long Fei 1,
//    Yang 3, Alcar 2-3, Thrud 1 and 3, Sophia 2-3, Triton 3). Gen 7 comes only from Absy.
//    Exception: where KingshotPro publishes 120-200% per level, those steps are used (same maximum).
//  - The op-code mapping below is hand-curated from each skill's text.
//
// Skill format
//  ops:    [[opKey, [lv1..lv5]], ...]   opKey "102" = all squads, "102@arc" = archers only,
//          "102>inf" = only when hitting infantry
//  chance: null (always on) | number | [lv1..lv5]   (probability the effect is active in a round)
//  every:  [period, turns] (optional): active for `turns` of every `period` turns, starting on the
//          last turn of the first period. `chance` holds the same share, for average fights. These
//          aren't rolled, so copies from several joiners add up.
//  hit:    rolled for each troop type's hit instead of once a round (Absy's per-attack skills)
//          'bonus'   raises that hit, multiplied with everything else
//          'target'  marks the squad that was hit: it takes more damage from the hits that follow
//                    this round too, and marks from several hits add up
//  q:      'ok'      matches the source description directly
//          'approx'  timed / every-N-turns / extra-hit effects folded into an expected chance
//          'none'    not modelled (non-combat, or no numeric value published)
//  role:   'rally' | 'garrison' (optional): only works when the side has that role
//  First skill in the list = the joiner skill. Epic leaders only use the first skill.

const lin = (max) => [1, 2, 3, 4, 5].map(i => +(max * i / 5).toFixed(2));
const S = (name, ops, chance = null, q = 'ok', note = '') => ({ name, ops, chance, q, note });
const every = (period, turns, sk) => ({ ...sk, chance: turns / period, every: [period, turns] });
const perHit = (hit, sk) => ({ ...sk, hit });
const NONE = (name, note = 'non-combat') => S(name, [], null, 'none', note);
const PROC8 = [8, 16, 24, 32, 40];
const STEP200 = [120, 140, 160, 180, 200];
// Share of turns an effect is active when it procs with chance p each turn and lasts `turns`.
const lasting = (p, turns) => +(1 - (1 - p) ** turns).toFixed(4);
// Long-run proc rate of a "pity" skill: the chance is p, then 2p, 3p... until it procs and resets.
const pity = p => {
  let left = 1, length = 0;
  for (let k = 1; left > 1e-12; k++) { const now = Math.min(1, k * p); length += k * left * now; left *= 1 - now; }
  return +(1 / length).toFixed(4);
};
// A dodge chance d means damage × (1 - d), so it's stored as the DefenseUp % that does the same.
const dodge = d => +(100 / (1 - d / 100) - 100).toFixed(2);

export const HERO_DB = {
  // ---------------- Gen 1 ----------------
  Amadeus: { cls: 'inf', rarity: 'legendary', gen: 1, skills: [
    S('Battle Ready', [['101', lin(25)]]),
    S('Way of the Blade', [['102', lin(25)]]),
    S('Unrighteous Strike', [['102', [50, 50, 50, 50, 50]]], PROC8, 'ok', 'chance to +50% damage dealt'),
  ] },
  Jabel: { cls: 'cav', rarity: 'legendary', gen: 1, skills: [
    S('Rally Flag', [['111', [50, 50, 50, 50, 50]]], PROC8, 'ok', 'chance to −50% damage taken'),
    S("Hero's Domain", [['102', lin(50)]], 0.5),
    S('Youthful Rage', [['102', lin(25)]]),
  ] },
  Helga: { cls: 'inf', rarity: 'legendary', gen: 1, skills: [
    S('Oath of Guardian', [['111', [50, 50, 50, 50, 50]]], PROC8),
    S('Echoes of Valhalla', [['102', lin(25)]]),
    S("Nature's Balance", [['101', lin(25)]]),
  ] },
  Saul: { cls: 'arc', rarity: 'legendary', gen: 1, skills: [
    S('Taskforce Training', [['112', lin(10)], ['113', lin(15)]], null, 'ok', 'values from kingshotsim'),
    NONE('Resourceful', 'construction only'),
    S('Positional Batter', [['101', lin(25)]]),
  ] },
  // ---------------- Gen 2 ----------------
  Zoe: { cls: 'inf', rarity: 'legendary', gen: 2, skills: [
    S('Sundering Wound', [['102', lin(40)]], lasting(0.2, 3), 'approx', '20% chance each turn, lasts 3 turns'),
    S('Stoic', [['102', lin(25)]]),
    S('Infinite Arsenal', [['211', lin(50)]], 0.5),
  ] },
  Hilde: { cls: 'cav', rarity: 'legendary', gen: 2, skills: [
    S('Noble Path', [['102', lin(15)], ['112', lin(10)]], null, 'ok', 'values from kingshotsim'),
    S('Elixir of Strength', [['102', STEP200]], 0.25, 'approx', '25% chance of +120–200% damage'),
    S('Trial by Fire', [['111', [50, 50, 50, 50, 50]]], PROC8),
  ] },
  Marlin: { cls: 'arc', rarity: 'legendary', gen: 2, skills: [
    S('Wild Card', [['102', [50, 50, 50, 50, 50]]], PROC8),
    S('Rumhead', [['203', lin(50)]], lasting(0.2, 2), 'approx', '20% chance each turn, lasts 2 turns'),
    S('Dynamo', [['102', lin(50)]], 0.5),
  ] },
  // ---------------- Gen 3 ----------------
  Petra: { cls: 'cav', rarity: 'legendary', gen: 3, skills: [
    perHit('target', S('Evil Eye', [['211', lin(50)]], 0.5)),
    S('The Favor', [['102', lin(50)]], 0.5),
    S('The Shield', [['111', lin(50)]], 0.4),
  ] },
  Eric: { cls: 'inf', rarity: 'legendary', gen: 3, skills: [
    S('Holy Warrior', [['202', lin(20)]]),
    S('Conviction', [['111', lin(20)]]),
    S('Exhortation', [['113', lin(25)]]),
  ] },
  Jaeger: { cls: 'arc', rarity: 'legendary', gen: 3, skills: [
    S('The Tempest', [['102', lin(40)]], lasting(0.2, 3), 'approx', '20% chance each turn, lasts 3 turns'),
    S('The Resistance', [['203', lin(50)]], lasting(0.2, 2), 'approx', '20% chance each turn, lasts 2 turns'),
    S('The Celebration', [['113', lin(25)]]),
  ] },
  // ---------------- Gen 4 ----------------
  Rosa: { cls: 'arc', rarity: 'legendary', gen: 4, skills: [
    S('Chaos Gambit', [['102', lin(50)]], 0.4),
    S('Rose of War', [['201', lin(20)]]),
    S('Golden Rhythm', [['102@arc', lin(30)]]),
  ] },
  Alcar: { cls: 'inf', rarity: 'legendary', gen: 4, skills: [
    every(5, 2, S('Rescuing Hands', [['111@inf', lin(70)], ['111@arc', lin(70)]], 0.4, 'approx', 'active 2 of every 5 turns')),
    S('Praetorian Will', [['102@inf', lin(100)], ['102@cav', lin(10)], ['102@arc', lin(10)]]),
    S('Carpe Diem', [['102@inf', lin(60)], ['211', lin(25)]]),
  ] },
  Margot: { cls: 'cav', rarity: 'legendary', gen: 4, skills: [
    S('Warbringer', [['102', lin(25)]]),
    S('Subterfuge', [['114', [4, 8, 12, 16, 20].map(dodge)]], null, 'approx', '4–20% chance to dodge an attack'),
    perHit('bonus', S('Sleight Hand', [['102@cav', STEP200]], 0.25, 'approx', 'cavalry 25% extra attack')),
  ] },
  // ---------------- Gen 5 ----------------
  Vivian: { cls: 'arc', rarity: 'legendary', gen: 5, skills: [
    S('Crouching Tiger', [['211', lin(25)]]),
    every(4, 1, S('Focus Fire', [['102', lin(100)], ['211', lin(15)]], 0.25, 'approx', 'every 4th attack')),
    every(4, 1, S('Trap of Greed', [['102', lin(60)]], 0.25, 'approx', 'every 4th attack')),
  ] },
  Thrud: { cls: 'cav', rarity: 'legendary', gen: 5, skills: [
    S('Battle Hunger', [['111@inf', lin(15)], ['111@arc', lin(15)], ['102@inf', lin(15)], ['102@arc', lin(15)]]),
    perHit('bonus', S('Reckless Charge', [['102@cav', lin(100)]], 0.2, 'approx')),
    every(4, 2, S('Ancestral Guidance', [['102', lin(25)], ['111', lin(25)]], 0.5, 'approx', 'active 2 of every 4 turns')),
  ] },
  'Long Fei': { cls: 'inf', rarity: 'legendary', gen: 5, skills: [
    S('Mighty Paragon', [['111', lin(50)]], 0.4),
    S('Celestial Sustenance', [['112', lin(25)]]),
    perHit('bonus', S('Art of War', [['102', STEP200]], 0.25, 'approx', '25% chance of +120–200% damage')),
  ] },
  // ---------------- Gen 6 ----------------
  Yang: { cls: 'arc', rarity: 'legendary', gen: 6, skills: [
    every(4, 1, S('Avalanche', [['102', lin(100)]], 0.25, 'approx', 'extra strike every 4 turns')),
    perHit('bonus', S('Ice Zone', [['102@arc', lin(100)]], 0.4, 'approx')),
    S('Ambush', [['102', lin(40)]], pity(0.4), 'approx', '40% chance that grows until it procs'),
  ] },
  Sophia: { cls: 'cav', rarity: 'legendary', gen: 6, skills: [
    S('Arcane Pact', [['111', [50, 50, 50, 50, 50]]], PROC8),
    S('Terror - Deathblow', [['102@cav', lin(200)]], 0.5, 'approx', 'cavalry hits, also applies Terror'),
    S('Terror - Annihilation', [['102', lin(75)]], 0.5, 'approx', 'only while Terror is on the target'),
  ] },
  Triton: { cls: 'inf', rarity: 'legendary', gen: 6, skills: [
    S('Command of Power', [['112', lin(25)]]),
    S('Warfare of Power', [['103', lin(30)]]),
    S('Oath of Power', [['113@inf', lin(20)], ['113@cav', lin(30)], ['113@arc', lin(30)]]),
  ] },
  // ---------------- Gen 7 ----------------
  Charles: { cls: 'inf', rarity: 'legendary', gen: 7, skills: [
    S('Intimidation', [['203', lin(20)]]),
    S('Iron Bodies', [['111', lin(20)]]),
    S('Great Justice', [['113', lin(25)]]),
  ] },
  Ava: { cls: 'cav', rarity: 'legendary', gen: 7, skills: [
    S('Dissolution', [['212', lin(25)]]),
    every(4, 2, S('Chiaroscuro', [['211', lin(50)]], 0.5, 'approx', 'active 2 of every 4 turns')),
    S('Light and Cold', [['101', lin(25)]]),
  ] },
  'Wee & Woo': { cls: 'arc', rarity: 'legendary', gen: 7, skills: [
    S('Artillerymen', [['102', lin(15)], ['101', lin(10)]]),
    S('Chain Shelling', [['102>inf', lin(25)], ['102>arc', lin(30)]]),
    S('Boom Boom', [['102', [50, 50, 50, 50, 50]]], [0.1, 0.2, 0.3, 0.4, 0.5].map(p => +(pity(p) * 100).toFixed(2)), 'approx', '10–50% chance that grows until it procs'),
  ] },
  // ---------------- Epic (joiner pool) ----------------
  Chenko: { cls: 'cav', rarity: 'epic', gen: 1, skills: [S('Stand of Arms', [['101', lin(25)]]), S('Shield Wall', [['111', lin(20)]])] },
  Amane: { cls: 'arc', rarity: 'epic', gen: 1, skills: [S('Tri-Phalanx', [['102', lin(25)]]), NONE('Exorcism', 'infirmary only')] },
  Yeonwoo: { cls: 'arc', rarity: 'epic', gen: 1, skills: [S('On Guard', [['101', lin(25)]]), NONE('Well-Traveled', 'research only')] },
  Gordon: { cls: 'cav', rarity: 'epic', gen: 1, skills: [S('Super Nutrients', [['113', lin(25)]]), S('Trash Talk', [['102', lin(25)]])] },
  Howard: { cls: 'inf', rarity: 'epic', gen: 1, skills: [S("Defenders' Edge", [['111', lin(20)]]), S('Weaken', [['202', lin(20)]])] },
  Quinn: { cls: 'arc', rarity: 'epic', gen: 1, skills: [S('Sixth Sense', [['111', lin(20)]]), S('Precision Shot', [['102', lin(50)]], 0.5)] },
  Fahd: { cls: 'cav', rarity: 'epic', gen: 1, skills: [S('Desert Eclipse', [['201', lin(20)]]), NONE('Pathfinder', 'march speed only')] },
  Diana: { cls: 'arc', rarity: 'epic', gen: 1, skills: [NONE('Iron Constitution', 'stamina only'), NONE('Quick Paced', 'march speed only')] },
  // ---------------- Rare (gathering) — no combat skills: count as joiners but add nothing ----------------
  Edwin: { cls: 'cav', rarity: 'rare', gen: 0, skills: [NONE('Demolitions Expert', 'quarry output only'), NONE('Stone Mining', 'gathering only')] },
  Forrest: { cls: 'inf', rarity: 'rare', gen: 0, skills: [NONE('Woodland Inheritor', 'sawmill output only'), NONE('Master Woodcutter', 'gathering only')] },
  Olive: { cls: 'arc', rarity: 'rare', gen: 0, skills: [NONE('Green Thumb', 'mill output only'), NONE("Forager's Luck", 'gathering only')] },
  Seth: { cls: 'inf', rarity: 'rare', gen: 0, skills: [NONE('Burnished Iron', 'iron output only'), NONE('Craftsmanship', 'gathering only')] },
};

// Fail-safe: any hero that is missing from the catalog (typo, old save, new release) resolves to
// this placeholder. It still occupies a joiner/leader slot but has zero effect on damage.
export const NOOP_HERO = Object.freeze({ cls: null, rarity: 'rare', gen: 0, noop: true, skills: [NONE('No combat skill', 'unknown or non-combat hero: no effect')] });
export const getHero = (heroes, name) => (name ? heroes?.[name] || NOOP_HERO : null);
export const isNoop = (h) => !h || h.noop || !h.skills?.some(s => s.q !== 'none');

// "102@arc" → { op: '102', only: 'arc' } · "102>inf" → { op: '102', vs: 'inf' }
export function parseOpKey(key) {
  const [, op, only, vs] = /^([^@>]+)(?:@([^>]+))?(?:>(.+))?$/.exec(String(key)) || [null, String(key)];
  return { op, only, vs };
}

// Do copies of this joiner skill share one roll, so only the first counts?
export const rollsOnce = sk => sk?.chance != null && !sk.every;

// One-line description of a skill at a level, e.g. "40% → +50% Attack".
export function describeSkill(sk, level = 5, opsMeta) {
  if (!sk || sk.q === 'none' || !sk.ops.length) return sk ? `${sk.name} (${sk.note || 'not modelled'})` : '';
  const i = Math.max(1, Math.min(5, level)) - 1;
  const ch = sk.chance == null ? null : Array.isArray(sk.chance) ? sk.chance[i] : sk.chance * 100;
  const eff = sk.ops.map(([k, lv]) => {
    const { op, only, vs } = parseOpKey(k);
    return `${lv[i]}% ${opsMeta?.[op]?.short || op}${only ? ` (${only})` : ''}${vs ? ` (vs ${vs})` : ''}`;
  }).join(' · ');
  return `${ch != null ? fmtPct(ch) + ' → ' : ''}${eff}`;
}
const fmtPct = (v) => `${+(+v).toFixed(1)}%`;

// ---------- widgets (exclusive gear) ----------
// Legendary leaders only, levels 0 (not owned) to 10. Each widget has a Conquest skill (odd levels,
// not used in rallies) and an Expedition skill that only works in ONE role:
//   'rally' = leading a rally · 'garrison' = defending.
// Role, stat and the five steps agree for all 19 heroes on kingshotguide.com (per-step values),
// ks.h5joy-games.com (formerly kingshot-data.com, per-step values) and kingshotmastery.com (max).
// Absy's catalog.py has the same roles and op codes. The kingshotsim presets above only add up
// with +15 on these op codes for Amadeus, Petra, Marlin, Eric, Hilde and Jaeger.
// The skill improves at even levels: kingshotmastery.com widget guide + Absy reference.py.
export const MAX_WIDGET = 10;
export const WIDGET_STEPS = [5, 7.5, 10, 12.5, 15]; // at widget level 2, 4, 6, 8, 10
const W = (gear, name, role, op) => ({ gear, name, role, ops: [[op, WIDGET_STEPS]], chance: null, q: 'ok', note: '' });
export const WIDGETS = {
  Amadeus:    W('Aegis of Fate', 'Discernment', 'rally', '102'),
  Jabel:      W('Greaves of Faith', 'Divine Strength', 'garrison', '101'),
  Helga:      W('Bands of Tyre', 'Zeal', 'rally', '101'),
  Saul:       W('Rabbitgear Cannon', 'Defend to Attack', 'garrison', '102'),
  Zoe:        W('The Unrighteous', 'Dark Lady', 'garrison', '102'),
  Hilde:      W('Revelation', 'Fortitude', 'garrison', '113'),
  Marlin:     W('Mistweaver', 'Admiral of the Line', 'rally', '101'),
  Petra:      W("Fate's Writ", 'Cosmic Eye', 'rally', '102'),
  Eric:       W('Anvil of Truth', 'Vanguard', 'garrison', '112'),
  Jaeger:     W('Wanderwail', 'Hymn to Survival', 'garrison', '113'),
  Rosa:       W('Aeolian', 'Perihelion', 'rally', '101'),
  Alcar:      W('Praetorian Guard', 'Vow of Honor', 'garrison', '113'),
  Margot:     W('Revel Fang', 'Pugilist', 'garrison', '101'),
  Vivian:     W('Lucky Spinner', 'Money Driven', 'garrison', '112'),
  Thrud:      W('Bloodfang', 'Wolf-Kissed', 'rally', '101'),
  'Long Fei': W("Immortal's Flask", 'Strategic Strike', 'garrison', '102'),
  Yang:       W('Frostkin', 'Offensive Defense', 'rally', '101'),
  Sophia:     W('Scarlet Rose', 'Queen of Night', 'garrison', '101'),
  Triton:     W('Tidal Scepter', 'Whale Call', 'garrison', '112'),
  // Gen 7: roles and stats from Absy only, skill names not published there.
  Charles:    W('Justice Fist', 'Expedition skill', 'garrison', '113'),
  Ava:        W('Chameleos', 'Expedition skill', 'rally', '101'),
  'Wee & Woo': W('Mortar', 'Expedition skill', 'garrison', '102'),
};
export const widgetLevel = v => Math.max(0, Math.min(MAX_WIDGET, Math.floor(+v || 0)));
// Skill step 0-5 at a widget level (levels 0 and 1: no Expedition skill yet).
export const widgetStep = level => Math.floor(widgetLevel(level) / 2);
export const widgetPct = level => widgetStep(level) ? WIDGET_STEPS[widgetStep(level) - 1] : 0;
// Lethality / Health % at a widget level. Only the level-10 value is published. Lower levels are
// DERIVED: Absy's simulator scales the maximum by level / 10.
export function widgetStats(hero, level) {
  const max = HERO_STATS[hero]?.excl || { let: 0, hp: 0 };
  const f = widgetLevel(level) / MAX_WIDGET;
  return { let: +(max.let * f).toFixed(2), hp: +(max.hp * f).toFixed(2) };
}

// Max-star Expedition Attack/Defense % (leader's own troop class) and max-level exclusive gear
// Expedition Lethality/Health %. Source: KingshotPro hero pages (data/kingshotpro/hero_pages.json).
// Per-star values are not published, so these are max values and editable in the app.
export const HERO_STATS = {
  "Alcar": { exp: 370.29, excl: { let: 92.5, hp: 92.5 } },
  "Amadeus": { exp: 260.2, excl: { let: 62.5, hp: 62.5 } },
  "Ava": { exp: 650.52, excl: { let: 160.5, hp: 160.5 } },
  "Charles": { exp: 650.52, excl: { let: 160.5, hp: 160.5 } },
  "Wee & Woo": { exp: 650.52, excl: { let: 160.5, hp: 160.5 } },
  "Amane": { exp: 140.11, excl: { let: 0, hp: 0 } },
  "Chenko": { exp: 140.11, excl: { let: 0, hp: 0 } },
  "Diana": { exp: 110.08, excl: { let: 0, hp: 0 } },
  "Edwin": { exp: 90.07, excl: { let: 0, hp: 0 } },
  "Eric": { exp: 290.23, excl: { let: 70.0, hp: 70.0 } },
  "Fahd": { exp: 140.11, excl: { let: 0, hp: 0 } },
  "Forrest": { exp: 90.07, excl: { let: 0, hp: 0 } },
  "Gordon": { exp: 140.11, excl: { let: 0, hp: 0 } },
  "Helga": { exp: 200.16, excl: { let: 55.5, hp: 55.5 } },
  "Hilde": { exp: 240.19, excl: { let: 60.0, hp: 60.0 } },
  "Howard": { exp: 140.11, excl: { let: 0, hp: 0 } },
  "Jabel": { exp: 200.16, excl: { let: 50.0, hp: 50.0 } },
  "Jaeger": { exp: 290.23, excl: { let: 70.0, hp: 70.0 } },
  "Long Fei": { exp: 444.35, excl: { let: 111.0, hp: 111.0 } },
  "Margot": { exp: 370.29, excl: { let: 92.5, hp: 92.5 } },
  "Marlin": { exp: 240.19, excl: { let: 60.0, hp: 60.0 } },
  "Olive": { exp: 90.07, excl: { let: 0, hp: 0 } },
  "Petra": { exp: 290.23, excl: { let: 70.0, hp: 70.0 } },
  "Quinn": { exp: 140.11, excl: { let: 0, hp: 0 } },
  "Rosa": { exp: 370.29, excl: { let: 92.5, hp: 92.5 } },
  "Saul": { exp: 200.16, excl: { let: 50.0, hp: 50.0 } },
  "Seth": { exp: 90.07, excl: { let: 0, hp: 0 } },
  "Sophia": { exp: 540.43, excl: { let: 133.5, hp: 133.5 } },
  "Thrud": { exp: 444.35, excl: { let: 111.0, hp: 111.0 } },
  "Triton": { exp: 540.43, excl: { let: 133.5, hp: 133.5 } },
  "Vivian": { exp: 444.35, excl: { let: 111.0, hp: 111.0 } },
  "Yang": { exp: 540.43, excl: { let: 133.5, hp: 133.5 } },
  "Yeonwoo": { exp: 140.11, excl: { let: 0, hp: 0 } },
  "Zoe": { exp: 240.19, excl: { let: 60.0, hp: 60.0 } },
};
