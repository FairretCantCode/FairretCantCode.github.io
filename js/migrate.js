// State shape, defaults and migration. Pure: no DOM, no storage, and the input is never changed.
//
// v2 shape
//   version, mode: 'rally' | 'garrison'
//   shared:   customHeroes, fatigue, maxGen, tierMode
//   rally:    { mine (role rally), enemy (role garrison), chain, chainOpt, search, casualty, calib, tab }
//   garrison: { mine (role garrison), threats: [{ id, name, on, weight, side (role rally) }],
//               active, nextThreatId, chain, search, simThreat, casualty, calib, tab }
// v1 (saves and exports without `version`, with top-level target/attacker) becomes the rally job.
import { TYPES } from './db.js';
import { HERO_DB } from './heroes-data.js';
import { DEFAULT_CASUALTY } from './casualties.js';
import { clone } from './roles.js';
import { upgradeSide } from './side-upgrade.js';

export const STATE_VERSION = 2;
export const MODES = ['rally', 'garrison'];
const isObj = v => v != null && typeof v === 'object' && !Array.isArray(v);

// ---------- defaults ----------
const stat = (atk, let_, def, hp) => ({ atk, let: let_, def, hp });
const newLeader = hero => ({ hero, lv: [5, 5, 5], widget: 0 });
export const newSide = (name, troops, pct, role) => ({
  name,
  role, // 'rally' (attacking) or 'garrison' (defending)
  tiers: { inf: 'T10', cav: 'T10', arc: 'T10' },
  stats: { inf: stat(...pct), cav: stat(...pct), arc: stat(...pct) },
  territory: false,
  leaderPreset: 'none',
  leaders: { inf: newLeader(''), cav: newLeader(''), arc: newLeader('') },
  tgSkills: true,
  widgetInReport: false,
  leaderOps: {},
  statMode: 'report',
  heroOver: {},
  heroGear: { inf: {}, cav: {}, arc: {} },
  passives: { helga: 0, amadeus: 0 },
  cap: '',
  leaderTroops: troops,
  joiners: [],
});
function withLeaders(side, inf, cav, arc) {
  side.leaders = { inf: newLeader(inf), cav: newLeader(cav), arc: newLeader(arc) };
  return side;
}
function defaultPool() {
  const pool = {};
  for (const [h, d] of Object.entries(HERO_DB)) if (d.skills[0]?.q !== 'none') pool[h] = { count: 1, level: 5 };
  return pool;
}
const defaultSearch = () => ({
  capacity: '',
  step: 10,
  limits: { inf: '', cav: '', arc: '' },
  presets: { current: true, offense: false, defense: false },
  useActual: true,
  poolSource: 'manual',
  pool: defaultPool(),
});
const defaultRallySide = name => withLeaders(newSide(name, { inf: 40000, cav: 40000, arc: 40000 }, [290, 250, 260, 250], 'rally'), 'Amadeus', 'Petra', 'Marlin');
const defaultGarrisonSide = name => withLeaders(newSide(name, { inf: 30000, cav: 25000, arc: 25000 }, [250, 250, 250, 250], 'garrison'), 'Eric', 'Hilde', 'Jaeger');
// Fills gaps in waves and extra rallies. It has no heroes, so a save with missing leaders
// doesn't gain skills it never had.
const blankRally = name => newSide(name, { inf: 0, cav: 0, arc: 0 }, [0, 0, 0, 0], 'rally');
const defaultCasualty = () => ({ ...DEFAULT_CASUALTY });
const defaultCalib = () => ({ dead: '', severe: '', light: '' });

export const defaultRallyJob = () => ({
  mine: defaultRallySide('Your rally'),
  enemy: defaultGarrisonSide('Target garrison'),
  chain: { waves: [] },
  chainOpt: { waves: 2, shared: true, step: 20 },
  search: defaultSearch(),
  casualty: defaultCasualty(), calib: defaultCalib(),
  tab: 'enemy',
});
export const newThreat = (id, name, side) => ({ id, name, on: true, weight: '', side: side || defaultRallySide(name) });
export const defaultGarrisonJob = () => ({
  mine: defaultGarrisonSide('My garrison'),
  threats: [newThreat('t1', 'Rally A')],
  active: 't1', nextThreatId: 2, simThreat: 't1',
  chain: { waves: [] },
  search: { ...defaultSearch(), objective: 'list', single: 't1' },
  casualty: defaultCasualty(), calib: defaultCalib(),
  tab: 'enemy',
});
export const defaultState = () => ({
  version: STATE_VERSION,
  mode: 'rally',
  customHeroes: {},
  fatigue: false,
  maxGen: 0, // 0 = all generations
  tierMode: 'blend', // mixed tiers: 'blend' | 'strong' | 'weak'
  rally: defaultRallyJob(),
  garrison: defaultGarrisonJob(),
});

// ---------- normalizing (fills gaps, keeps everything else, unknown fields included) ----------
// Works on already-cloned data. `role` comes from the slot the side sits in. Fields that mark a
// side as new (widget levels) are never filled in here: upgradeSide needs to see them missing to
// convert an old side, and only does so once.
export function normalizeSide(s, d, role) {
  s = isObj(s) ? s : clone(d);
  s.tiers = { ...d.tiers, ...(isObj(s.tiers) ? s.tiers : {}) };
  s.stats = isObj(s.stats) ? s.stats : {};
  for (const t of TYPES) s.stats[t] = { ...stat(0, 0, 0, 0), ...(isObj(s.stats[t]) ? s.stats[t] : {}) };
  s.leaderPreset ??= 'none'; s.leaderOps ??= {}; s.territory ??= false;
  if (!isObj(s.leaders)) s.leaders = clone(d.leaders);
  for (const t of TYPES) {
    if (!isObj(s.leaders[t])) s.leaders[t] = newLeader('');
    s.leaders[t].lv ??= [5, 5, 5];
  }
  s.statMode ??= 'report'; s.heroOver ??= {}; s.heroGear ??= { inf: {}, cav: {}, arc: {} };
  s.passives ??= { helga: 0, amadeus: 0 }; s.cap ??= '';
  s.leaderTroops ??= { inf: 0, cav: 0, arc: 0 };
  s.joiners = Array.isArray(s.joiners) ? s.joiners.filter(isObj) : [];
  for (const j of s.joiners) j.troops ??= { inf: 0, cav: 0, arc: 0 };
  return upgradeSide(s, role);
}
function normalizeWave(w, i) {
  w.name ??= `Wave ${i + 1}`;
  w.side = normalizeSide(w.side, blankRally(w.name), 'rally'); // every wave attacks, in both jobs
  w.troops ??= { inf: 0, cav: 0, arc: 0 };
  w.reinforceTroops ??= { inf: '', cav: '', arc: '' };
  return w;
}
function normalizeJob(job, d) {
  job = isObj(job) ? job : {};
  for (const [k, v] of Object.entries(d)) job[k] ??= v;
  job.search = { ...d.search, ...(isObj(job.search) ? job.search : {}) };
  job.search.limits = { ...d.search.limits, ...(job.search.limits || {}) };
  job.search.presets = { ...d.search.presets, ...(job.search.presets || {}) };
  job.search.pool = isObj(job.search.pool) ? job.search.pool : {};
  for (const [h, p] of Object.entries(d.search.pool)) job.search.pool[h] ??= p;
  job.chain = isObj(job.chain) ? job.chain : {};
  job.chain.waves = (Array.isArray(job.chain.waves) ? job.chain.waves : []).filter(isObj).map(normalizeWave);
  job.casualty = { ...d.casualty, ...(job.casualty || {}) };
  job.calib = { ...d.calib, ...(job.calib || {}) };
  return job;
}

const usableHero = c => isObj(c) && TYPES.includes(c.cls) && Array.isArray(c.skills) && c.skills.length > 0 && c.skills.every(sk =>
  isObj(sk) && Array.isArray(sk.ops) && [null, undefined].concat(sk.chance).flat().every(v => v == null || typeof v === 'number')
  && sk.ops.every(op => Array.isArray(op) && /^\d+(@(inf|cav|arc))?$/.test(String(op[0])) && Array.isArray(op[1]) && op[1].every(v => typeof v === 'number')));

function normalizeV2(s) {
  const d = defaultState();
  for (const k of ['customHeroes', 'fatigue', 'maxGen', 'tierMode']) s[k] ??= d[k];
  if (!isObj(s.customHeroes)) s.customHeroes = {};
  // Custom heroes the engine can't use (very old or damaged) are set aside, not deleted.
  for (const [h, c] of Object.entries(s.customHeroes)) if (!usableHero(c)) {
    s.unusedCustomHeroes = { ...(s.unusedCustomHeroes || {}), [h]: c };
    delete s.customHeroes[h];
  }
  s.version = STATE_VERSION;
  if (!MODES.includes(s.mode)) s.mode = 'rally';

  const R = s.rally = normalizeJob(s.rally, d.rally);
  R.mine = normalizeSide(R.mine, d.rally.mine, 'rally');
  R.enemy = normalizeSide(R.enemy, d.rally.enemy, 'garrison');
  R.chainOpt = { ...d.rally.chainOpt, ...(R.chainOpt || {}) };

  const G = s.garrison = normalizeJob(s.garrison, d.garrison);
  G.mine = normalizeSide(G.mine, d.garrison.mine, 'garrison');
  // Custom heroes are shared, so a new garrison job needs them in its pool. The rally pool is
  // left as saved.
  for (const h of Object.keys(s.customHeroes)) if (!Object.hasOwn(G.search.pool, h)) G.search.pool[h] = { count: 1, level: 5 };
  G.threats = (Array.isArray(G.threats) ? G.threats : []).filter(isObj);
  if (!G.threats.length) G.threats = d.garrison.threats;
  // Ids are unique and never reused, so a late result can't land on a different rally.
  const used = new Set();
  let next = Math.max(+G.nextThreatId || 1, ...G.threats.map(t => (+String(t.id ?? '').match(/^t(\d+)$/)?.[1] || 0) + 1));
  G.threats.forEach((t, i) => {
    if (!/^t\d+$/.test(String(t.id ?? '')) || used.has(t.id)) t.id = `t${next++}`;
    used.add(t.id);
    t.name ??= `Rally ${i + 1}`; t.on ??= true; t.weight ??= '';
    t.side = normalizeSide(t.side, blankRally(t.name), 'rally');
  });
  G.nextThreatId = next;
  for (const [o, k] of [[G, 'active'], [G, 'simThreat'], [G.search, 'single']]) if (!used.has(o[k])) o[k] = G.threats[0].id;
  if (!['single', 'list', 'waves'].includes(G.search.objective)) G.search.objective = 'list';
  return s;
}

// ---------- migration ----------
export const isV1 = s => isObj(s) && !isObj(s.rally) && !isObj(s.garrison) && isObj(s.target) && isObj(s.attacker);
const V1_RALLY_KEYS = { target: 'enemy', attacker: 'mine', chain: 'chain', chainOpt: 'chainOpt', search: 'search', casualty: 'casualty', calib: 'calib' };

// Any saved or exported state → the current shape. Throws if it isn't one of ours.
// Running it again on its own output changes nothing.
export function migrate(raw) {
  if (isV1(raw)) {
    const s = clone(raw);
    const out = { version: STATE_VERSION, mode: 'rally', rally: {} };
    for (const [k, v] of Object.entries(s)) {
      if (V1_RALLY_KEYS[k]) out.rally[V1_RALLY_KEYS[k]] = v;
      else if (!(k in out)) out[k] = v; // shared settings, plus any unknown top-level field
    }
    return normalizeV2(out);
  }
  if (isObj(raw) && isObj(raw.rally) && isObj(raw.garrison)) {
    if (+raw.version > STATE_VERSION) throw new Error(`This file is from a newer version of the app (v${raw.version}).`);
    return normalizeV2(clone(raw));
  }
  throw new Error('This is not a Kingshot calculator save.');
}

// Import a file into the current state. A v1 file only knows the rally job, so the current
// garrison job is kept, along with any custom heroes it may use (the file wins on conflicts).
export function importState(current, raw) {
  const next = migrate(raw);
  if (!isV1(raw)) return next;
  return normalizeV2({
    ...next,
    garrison: clone(current.garrison),
    customHeroes: { ...clone(current.customHeroes), ...next.customHeroes },
  });
}
