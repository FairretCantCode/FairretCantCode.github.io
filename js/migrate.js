// Job data: shape, defaults, filling gaps, and reading old saves and files. Pure: no DOM, no
// storage, and the input is never changed. Each job is saved separately (storage.js).
//
// rally:    { mine (role rally), enemy (role garrison), chain, chainOpt, search, casualty, calib }
// garrison: { mine (role garrison), threats: [{ id, name, on, weight, side (role rally) }],
//             active, nextThreatId, simThreat, chain, search, casualty, calib }
// Both also have their own settings: fatigue, maxGen, tierMode.
// Custom heroes are the only data the two jobs share.
//
// The old app's save (v1: no `version`, with top-level target/attacker) becomes the rally job. Its
// custom heroes and any fields this version doesn't know go to the shared data. A new garrison job
// starts with v1's settings (fatigue, maxGen, tierMode).
import { TYPES } from './db.js';
import { HERO_DB } from './heroes-data.js';
import { DEFAULT_CASUALTY } from './casualties.js';
import { clone } from './roles.js';
import { upgradeSide } from './side-upgrade.js';

export const VERSION = 3;
export const JOBS = ['rally', 'garrison'];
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
  widgetNotInReport: false,
  petGen: 0, // newest pet generation to list, 0 = all
  pets: {}, // skill level of each active pet (pets.js)
  buffs: {}, // extra % on this side's own stats: { atk, def, let, hp }
  debuffs: {}, // % taken off the enemy's stats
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
  poolSource: 'manual', // joiners: 'all' | 'manual' (the pool below) | 'roster' (the side's players)
  pool: defaultPool(),
});
const defaultRallySide = name => withLeaders(newSide(name, { inf: 40000, cav: 40000, arc: 40000 }, [290, 250, 260, 250], 'rally'), 'Amadeus', 'Petra', 'Marlin');
const defaultGarrisonSide = name => withLeaders(newSide(name, { inf: 30000, cav: 25000, arc: 25000 }, [250, 250, 250, 250], 'garrison'), 'Eric', 'Hilde', 'Jaeger');
// Fills gaps in waves and extra rallies. It has no heroes, so a save with missing leaders
// doesn't gain skills it never had.
const blankRally = name => newSide(name, { inf: 0, cav: 0, arc: 0 }, [0, 0, 0, 0], 'rally');
const defaultCasualty = () => ({ ...DEFAULT_CASUALTY });
const defaultCalib = () => ({ dead: '', severe: '', light: '' });

const defaultSettings = () => ({
  fatigue: false,
  maxGen: 0, // 0 = all generations
  tierMode: 'blend', // mixed tiers: 'blend' | 'strong' | 'weak'
});
const SETTINGS = Object.keys(defaultSettings());

const defaultRallyJob = () => ({
  ...defaultSettings(),
  mine: defaultRallySide('Your rally'),
  enemy: defaultGarrisonSide('Target garrison'),
  chain: { waves: [] },
  chainOpt: { waves: 2, shared: true, step: 20 },
  search: defaultSearch(),
  casualty: defaultCasualty(), calib: defaultCalib(),
});
export const newThreat = (id, name, side) => ({ id, name, on: true, weight: '', side: side || defaultRallySide(name) });
const defaultGarrisonJob = () => ({
  ...defaultSettings(),
  mine: defaultGarrisonSide('My garrison'),
  threats: [newThreat('t1', 'Rally A')],
  active: 't1', nextThreatId: 2, simThreat: 't1',
  chain: { waves: [] },
  search: { ...defaultSearch(), objective: 'list', single: 't1' },
  casualty: defaultCasualty(), calib: defaultCalib(),
});
export const defaultJob = name => (name === 'garrison' ? defaultGarrisonJob() : defaultRallyJob());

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
  for (const k of ['pets', 'buffs', 'debuffs']) if (!isObj(s[k])) s[k] = {};
  s.petGen = +s.petGen || 0;
  // Player stats tab. Only there once it's used.
  if (s.statPlus !== undefined && !isObj(s.statPlus)) delete s.statPlus;
  for (const p of ['all', ...TYPES]) if (s.statPlus?.[p] !== undefined && !isObj(s.statPlus[p])) delete s.statPlus[p];
  delete s.reportBuffs; // from an older version of that tab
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
function fillJob(job, d) {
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

// Can the engine and the page use this custom hero? Others (very old or damaged) stay saved but
// aren't shown.
export const usableHero = c => isObj(c) && TYPES.includes(c.cls) && Array.isArray(c.skills) && c.skills.length > 0 && c.skills.every(sk =>
  isObj(sk) && Array.isArray(sk.ops) && [null, undefined].concat(sk.chance).flat().every(v => v == null || typeof v === 'number')
  && sk.ops.every(op => Array.isArray(op) && /^\d+(@(inf|cav|arc))?$/.test(String(op[0])) && Array.isArray(op[1]) && op[1].every(v => typeof v === 'number')));

// One job, in its full current shape. Each side's role comes from its slot. Throws if it isn't job
// data. Running it again on its own output changes nothing.
export function normalizeJob(name, raw) {
  if (!isObj(raw) || !isObj(raw.mine) || (name === 'rally' ? !isObj(raw.enemy) : !Array.isArray(raw.threats))) {
    throw new Error(`the ${name} setup is incomplete`);
  }
  const d = defaultJob(name);
  const J = fillJob(clone(raw), d);
  if (name === 'rally') {
    J.mine = normalizeSide(J.mine, d.mine, 'rally');
    J.enemy = normalizeSide(J.enemy, d.enemy, 'garrison');
    J.chainOpt = { ...d.chainOpt, ...(isObj(J.chainOpt) ? J.chainOpt : {}) };
    return J;
  }
  J.mine = normalizeSide(J.mine, d.mine, 'garrison');
  J.threats = J.threats.filter(isObj);
  if (!J.threats.length) J.threats = d.threats;
  // Ids are unique and never reused, so a late result can't land on a different rally.
  const used = new Set();
  let next = Math.max(+J.nextThreatId || 1, ...J.threats.map(t => (+String(t.id ?? '').match(/^t(\d+)$/)?.[1] || 0) + 1));
  J.threats.forEach((t, i) => {
    if (!/^t\d+$/.test(String(t.id ?? '')) || used.has(t.id)) t.id = `t${next++}`;
    used.add(t.id);
    t.name ??= `Rally ${i + 1}`; t.on ??= true; t.weight ??= '';
    t.side = normalizeSide(t.side, blankRally(t.name), 'rally');
  });
  J.nextThreatId = next;
  for (const [o, k] of [[J, 'active'], [J, 'simThreat'], [J.search, 'single']]) if (!used.has(o[k])) o[k] = J.threats[0].id;
  if (!['single', 'list', 'waves'].includes(J.search.objective)) J.search.objective = 'list';
  return J;
}

// ---------- the old app's save ----------
export const isV1 = s => isObj(s) && s.format === undefined && isObj(s.target) && isObj(s.attacker);
const V1_RALLY_KEYS = { target: 'enemy', attacker: 'mine', chain: 'chain', chainOpt: 'chainOpt', search: 'search', casualty: 'casualty', calib: 'calib' };

// → { rally, garrison, customHeroes, extra }. The same save always gives the same result, so pages
// that upgrade it at the same time agree. extra = fields this version doesn't know.
export function fromV1(raw) {
  const s = clone(raw);
  const rally = {}, settings = {}, extra = {};
  for (const [k, v] of Object.entries(s)) {
    if (V1_RALLY_KEYS[k]) rally[V1_RALLY_KEYS[k]] = v;
    else if (SETTINGS.includes(k)) settings[k] = v;
    else if (k !== 'customHeroes') extra[k] = v;
  }
  return {
    rally: normalizeJob('rally', { ...settings, ...rally }),
    garrison: normalizeJob('garrison', { ...defaultJob('garrison'), ...clone(settings) }),
    customHeroes: isObj(s.customHeroes) ? s.customHeroes : {},
    extra,
  };
}

// ---------- files ----------
// A file has either whole setups or one side: { format, version, side: { role, label, setup },
// shared: the custom heroes that side uses }.
//
// Check a whole file before anything is replaced. → { kind: 'old' | 'current' | 'side', parts,
// side } where parts has rally, garrison and/or shared ({ customHeroes, extra }), and side is only
// set for a one-side file. Throws if any part is bad.
export function parseFile(raw) {
  if (isV1(raw)) {
    const { rally, customHeroes, extra } = fromV1(raw);
    const shared = Object.keys(customHeroes).length || Object.keys(extra).length ? { customHeroes, extra } : null;
    return { kind: 'old', parts: { rally, ...(shared ? { shared } : {}) } };
  }
  if (!isObj(raw) || raw.format !== 'kingshot-calc') throw new Error('This isn\'t a Kingshot calculator export.');
  if (+raw.version > VERSION) throw new Error('This file is from a newer version of the app.');
  if (+raw.version !== VERSION) throw new Error('This file\'s version isn\'t supported.');
  const parts = {};
  let side;
  if (raw.side !== undefined) {
    const { role, label, setup } = isObj(raw.side) ? raw.side : {};
    if (!['rally', 'garrison'].includes(role) || !isObj(setup) || !isObj(setup.stats) || !isObj(setup.leaderTroops)) throw new Error('The side in this file is incomplete.');
    const name = String(label || (role === 'rally' ? 'Rally' : 'Garrison'));
    side = { role, label: name, setup: normalizeSide(clone(setup), newSide(name, { inf: 0, cav: 0, arc: 0 }, [0, 0, 0, 0], role), role) };
  }
  for (const n of JOBS) if (raw[n] !== undefined) parts[n] = normalizeJob(n, raw[n]);
  if (raw.shared !== undefined) {
    const { customHeroes = {}, extra = {} } = isObj(raw.shared) ? raw.shared : { customHeroes: null };
    if (!isObj(customHeroes) || !isObj(extra)) throw new Error('The shared data is damaged.');
    if (Object.keys(customHeroes).length || Object.keys(extra).length) parts.shared = clone({ customHeroes, extra });
  }
  if (side) return { kind: 'side', parts, side };
  if (!Object.keys(parts).length) throw new Error('This file has nothing to import.');
  return { kind: 'current', parts };
}

// Every side in a parsed file that can be imported by itself → [{ id, label, role, setup }].
// `first` is the job to list first.
export function sidesIn({ parts, side }, first = 'rally') {
  if (side) return [{ id: 'side', ...side }];
  const of = {
    rally: J => [['mine', 'My rally', 'rally', J.mine], ['enemy', 'Target garrison', 'garrison', J.enemy]],
    garrison: J => [['mine', 'My garrison', 'garrison', J.mine], ...J.threats.map(t => [t.id, t.name || 'Incoming rally', 'rally', t.side])],
  };
  return [...JOBS].sort((a, b) => (b === first) - (a === first)).filter(n => parts[n])
    .flatMap(n => of[n](parts[n]).map(([id, label, role, setup]) => ({ id: `${n}:${id}`, label, role, setup })));
}
// Names of every hero a side uses or lets its players bring.
export const heroesUsed = s => [...new Set([...TYPES.map(t => s.leaders?.[t]?.hero), ...(s.joiners || []).flatMap(j => [j.hero, ...(j.avail?.heroes || [])])])].filter(Boolean);
