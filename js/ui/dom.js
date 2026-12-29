// Shared HTML helpers. Anything the user typed or imported must go through esc() before it's
// put into HTML, including inside attributes.
import { TYPES, TYPE_NAMES, OPS, FAMILIES, LEADER_PRESETS } from '../db.js';
import { HERO_DB, describeSkill, parseOpKey } from '../heroes-data.js';
import { countedJoiners } from '../engine.js';
import { parseNum, formatQty } from '../numfmt.js';
import { job, getPath, heroes } from '../state.js';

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
export const opName = key => { const { op, only, vs } = parseOpKey(key); return esc(`${op} · ${OPS[op]?.label || 'unknown op'}${only ? ` (${TYPE_NAMES[only] || only} only)` : ''}${vs ? ` (vs ${TYPE_NAMES[vs] || vs} only)` : ''}`); };
export const typeTroops = n => TYPES.map(t => `<span class="t-${t}">${fmt(n[t])}</span>`).join(' / ');
export const bars = n => splitBar(n) + `<span class="mono small">${fmt(sum(n))}</span>`;

// ---------- heroes ----------
export const firstEff = (h, lvl = 5) => describeSkill(h?.skills?.[0], lvl, OPS);
// Server generation filter: heroes from later generations are hidden from dropdowns and the
// search pool. Epic, rare and custom heroes are never hidden. Existing picks stay (flagged).
export const MAX_GEN = Math.max(...Object.values(HERO_DB).map(h => h.gen || 0));
export const genOk = h => !+job().maxGen || h?.rarity !== 'legendary' || (h.gen || 0) <= +job().maxGen;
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

// ---------- help tips, collapsible sections and menus ----------
// Info icon. Click, tap or press Enter to show the text, and Escape or a click elsewhere to close
// it. It goes straight after the heading or label it explains. For background only: anything that
// can change a result or lose data must stay visible.
export const help = (topic, text) => `<button type="button" class="help" data-help="${esc(text)}" aria-label="Help: ${esc(topic)}" aria-expanded="false">i</button>`;

// One section of a page. The heading, info icon and options (`tools`) go in the left column, and
// the content in the right one. full: the content needs the whole width, so it goes underneath.
export const section = (title, body, { info = '', tools = '', full = false } = {}) => `<section class="sec${full ? ' full' : ''}">
    <div class="sec-head"><div class="sec-title"><h2>${title}</h2>${info}</div>${tools ? `<div class="tools">${tools}</div>` : ''}</div>
    <div class="sec-body">${body}</div></section>`;

// Section that opens and closes. `meta` sums it up while it's closed. Once the user
// opens or closes one, it stays that way when the page redraws (until the page is reloaded).
// `title`, `meta` and `body` are HTML.
const panelState = new Map();
export const panel = (id, title, body, { open = false, meta = '', full = false } = {}) => `<details class="sec panel${full ? ' full' : ''}" data-panel="${esc(id)}" ${panelState.get(id) ?? open ? 'open' : ''}>
    <summary><h2>${title}</h2>${meta ? `<span class="meta">${meta}</span>` : ''}</summary>
    <div class="panel-body">${body}</div></details>`;

// The same memory for a small <details>: <details ${keepOpen('some.id')}>
export const keepOpen = (id, open = false) => `data-panel="${esc(id)}" ${panelState.get(id) ?? open ? 'open' : ''}`;

let tip = null; // { el, button }
function closeTip(refocus) {
  if (!tip) return;
  const { el, button } = tip;
  tip = null;
  el.remove();
  button.setAttribute('aria-expanded', 'false');
  if (refocus) button.focus();
}
function openTip(button) {
  const el = document.createElement('div');
  el.className = 'tip';
  el.setAttribute('role', 'status'); // read out when it appears
  document.body.appendChild(el);
  el.textContent = button.dataset.help;
  button.setAttribute('aria-expanded', 'true');
  tip = { el, button };
  const b = button.getBoundingClientRect(), t = el.getBoundingClientRect(), gap = 8;
  // Beside the icon if there's room, so it doesn't cover what's below. Otherwise under or over it.
  if (b.right + gap + t.width + gap <= window.innerWidth) {
    el.style.left = `${b.right + gap}px`;
    el.style.top = `${Math.max(gap, Math.min(b.top - 12, window.innerHeight - t.height - gap))}px`;
    return;
  }
  const below = b.bottom + gap + t.height <= window.innerHeight;
  el.style.left = `${Math.max(gap, Math.min(b.left - 12, window.innerWidth - t.width - gap))}px`;
  el.style.top = `${below ? b.bottom + gap : Math.max(gap, b.top - t.height - gap)}px`;
}

// Wires all of the above, once per page.
export function bindDisclosure() {
  const closeMenus = keep => document.querySelectorAll('details.menu').forEach(m => { if (m !== keep && m.open) m.open = false; });
  document.addEventListener('click', e => {
    const button = e.target.closest?.('.help');
    if (!e.target.closest?.('.tip')) {
      const same = button && tip?.button === button;
      closeTip();
      if (button && !same) openTip(button);
    }
    closeMenus(e.target.closest?.('details.menu') || button?.closest('details.menu'));
    // Clicks (and Enter or Space) on a heading arrive before the section opens or closes.
    const box = e.target.closest?.('summary')?.parentNode;
    if (box?.dataset?.panel) panelState.set(box.dataset.panel, !box.open);
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (tip) { closeTip(true); return; }
    const menu = [...document.querySelectorAll('details.menu')].find(m => m.open);
    if (menu) { menu.open = false; menu.querySelector('summary').focus(); }
  });
  window.addEventListener('resize', () => closeTip());
  window.addEventListener('scroll', () => closeTip(), true);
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
  document.querySelectorAll('.toast').forEach(t => t.remove()); // one at a time, newest wins
  const t = document.createElement('div');
  t.className = 'toast';
  t.setAttribute('role', 'status');
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), Math.max(2600, msg.length * 45));
}
