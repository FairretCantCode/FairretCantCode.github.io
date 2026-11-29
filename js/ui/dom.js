// Shared HTML helpers. Anything the user typed or imported must go through esc() before it's
// put into HTML, including inside attributes.
import { TYPES, TYPE_NAMES, OPS, FAMILIES, LEADER_PRESETS } from '../db.js';
import { HERO_DB, describeSkill } from '../heroes-data.js';
import { countedJoiners } from '../engine.js';
import { parseNum, formatQty } from '../numfmt.js';
import { state, getPath, heroes } from '../state.js';

export const $ = (s, r = document) => r.querySelector(s);
export const fmt = (n, d = 0) => (n == null || isNaN(n)) ? '—' : (n === Infinity ? '∞' : Number(n).toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d }));
export const pct = (v, d = 0) => `${fmt(v * 100, d)}%`;
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const sum = n => n.inf + n.cav + n.arc;
export const tname = t => `<span class="t-${t}">${TYPE_NAMES[t]}</span>`;

// Number boxes accept K/M/B shorthand ("250k", "1.5M") and separators ("1,200,000").
// Troop-sized fields redisplay compactly (40000 → "40K") when you leave them.
const isQty = path => /troops|\.cap$|capacity|limits|infirmary|calib\.|march|avail\.max/i.test(path);
export const numIn = (path, attrs = '') => {
  const v = getPath(path);
  const qty = isQty(path);
  const n = v === '' || v == null ? '' : parseNum(v);
  const shown = n === '' ? '' : qty && !Number.isNaN(n) ? formatQty(n) : String(v);
  const title = qty && n !== '' && !Number.isNaN(n) ? ` title="${Number(n).toLocaleString()}"` : '';
  return `<input type="text" inputmode="decimal" class="numfield${qty ? ' qty' : ''}" autocomplete="off" data-bind="${esc(path)}" data-parse value="${esc(shown)}"${title} ${attrs.replace(/placeholder="(\d{4,})"/, (m, d) => `placeholder="${formatQty(+d)}"`)}>`;
};
export const opts = (list, cur) => list.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(l)}</option>`).join('');
export const splitBar = n => { const t = sum(n) || 1; return `<div class="bar" aria-hidden="true">${TYPES.map(k => `<span style="width:${n[k] / t * 100}%"></span>`).join('')}</div>`; };
export const opName = key => { const [op, only] = String(key).split('@'); return esc(`${op} · ${OPS[op]?.label || 'unknown op'}${only ? ` (${TYPE_NAMES[only] || only} only)` : ''}`); };
export const typeTroops = n => TYPES.map(t => `<span class="t-${t}">${fmt(n[t])}</span>`).join(' / ');
export const bars = n => splitBar(n) + `<span class="mono small">${fmt(sum(n))}</span>`;

// ---------- heroes ----------
export const firstEff = (h, lvl = 5) => describeSkill(h?.skills?.[0], lvl, OPS);
// Server generation filter: heroes from later generations are hidden from dropdowns and the
// search pool. Epic, rare and custom heroes are never hidden. Existing picks stay (flagged).
export const MAX_GEN = Math.max(...Object.values(HERO_DB).map(h => h.gen || 0));
export const genOk = h => !+state.maxGen || h?.rarity !== 'legendary' || (h.gen || 0) <= +state.maxGen;
export const genTag = h => h.rarity === 'legendary' ? `Gen ${h.gen}` : h.rarity;
// Keep the current pick visible even if the filter would hide it, so nothing changes silently.
export const withCurrent = (list, cur, H) => !cur || list.some(([v]) => v === cur) ? list
  : [...list, [cur, H[cur] ? `${cur} (${genTag(H[cur])}: above server gen)` : `${cur} (unknown: no effect)`]];
export const heroTag = h => `<span class="t-${esc(heroes()[h]?.cls)}">${esc(h)}</span>`;
export const heroTags = list => list.map(heroTag).join(', ') || '<span class="muted">none</span>';

const presetName = p => (LEADER_PRESETS[p]?.label || String(p)).split(' (')[0];
export const trioNames = side => side.leaderPreset && side.leaderPreset !== 'none' ? presetName(side.leaderPreset) : TYPES.map(t => side.leaders?.[t]?.hero).filter(Boolean).join(' · ') || 'no leaders';
export const joinerNames = side => countedJoiners(side.joiners || []).map(j => j.hero).join(', ') || 'no joiners';

export function famTable(fam) {
  return `<div class="tablewrap"><table class="small"><tr>${FAMILIES.map(f => `<th class="num">${f}</th>`).join('')}</tr>
    <tr>${FAMILIES.map(f => `<td class="num">×${fam[f].toFixed(3)}</td>`).join('')}</tr></table></div>`;
}

// ---------- events and feedback ----------
// Buttons: <button data-act="name" data-...>. Each module registers its own actions.
export const actions = Object.create(null);
export const registerActions = map => Object.assign(actions, map);

// Re-render, then put keyboard focus back on the same control (matched by its data attributes).
export function keepFocus(fn) {
  const el = document.activeElement;
  const d = el?.dataset || {};
  const id = d.bind != null ? ['bind'] : d.act != null ? ['act', 'key', 'i', 'id', 'k'] : d.threat != null ? ['threat'] : null;
  const sel = id && id.filter(k => d[k] != null).map(k => `[data-${k}="${String(d[k]).replace(/["\\]/g, '\\$&')}"]`).join('')
    + (el.type === 'radio' ? `[value="${String(el.value).replace(/["\\]/g, '\\$&')}"]` : '');
  fn();
  if (sel && !el.isConnected) document.querySelector(sel)?.focus?.();
}

export function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.setAttribute('role', 'status');
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), Math.max(2600, msg.length * 45));
}
