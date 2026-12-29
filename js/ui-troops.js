// UI helpers for troop tiers (tier + TrueGold level, average levels) and widgets, plus the saved
// state migration they need. Nothing here touches the DOM until bindTierPickers() is called.
import {
  TYPES, TYPE_NAMES, STAT_NAMES, TIERS, TG_LEVELS, TROOP_TIERS, TIER_NAMES, TG_SKILL_STEPS, TG_SKILL_CONF,
  parseTier, tierId, tierLabel, tierStats, canonTier, resolveLevel, tgSkill, tgSkillName,
} from './db.js';
import {
  HERO_STATS, WIDGETS, MAX_WIDGET, WIDGET_STEPS, widgetLevel, widgetPct, widgetStats,
} from './heroes-data.js';

import { PETS, WIDGET_STAT, activeWidgets, widgetsAdded } from './pets.js';

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const options = (list, cur) => list.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(l)}</option>`).join('');
const pct = v => `${+(v * 100).toFixed(2)}%`;

// ---------- saved state ----------
// Upgrade one side in place (Target, Your rally, or a chain wave's side).
export function migrateSide(side, role) {
  side.role = role;
  side.leaders ??= {};
  side.heroOver ??= {};
  side.tgSkills ??= true;
  delete side.widgetInReport; // replaced: report totals now include widget skills by default
  for (const t of TYPES) {
    const L = (side.leaders[t] ??= { hero: '', lv: [5, 5, 5] });
    if (L.widget == null) {
      // Older saves always added the level-10 gear stats in account-only mode. Keep those numbers
      // as visible overrides so results don't change. Clear the boxes to follow the widget level.
      const max = HERO_STATS[L.hero]?.excl;
      if (side.statMode === 'build' && max?.let) {
        const o = (side.heroOver[L.hero] ??= {});
        if (o.exclLet == null || o.exclLet === '') o.exclLet = max.let;
        if (o.exclHp == null || o.exclHp === '') o.exclHp = max.hp;
      }
      L.widget = 0;
    }
    L.widget = widgetLevel(L.widget);
  }
  // Old ids ('T10.3') → canonical ids ('T10-TG3')
  for (const row of [side.tiers, side.leaderTiers, ...(side.joiners || []).map(j => j.tiers)]) {
    if (row) for (const t of TYPES) if (row[t]) row[t] = canonTier(row[t]) || row[t];
  }
  return side;
}

// ---------- tier + TG picker ----------
// Edits one id at state path `path`. def = the side's default id (adds a "use default" choice).
export function tierPicker(path, id, { def = null, key, title = '' } = {}) {
  const p = parseTier(id);
  const sel = !p ? '' : p.avg ? 'avg' : p.level;
  const tiers = [...(def == null ? [] : [['', `${tierLabel(def)} (def)`]]), ...TIERS.map(n => [n, `T${n}`]), ['avg', 'Avg']];
  return `<span class="tierpick" data-tierpick="${esc(path)}" data-key="${esc(key)}" title="${esc(title)}">
    <select class="tiersel" data-part="tier" aria-label="${esc(title)} tier">${options(tiers, sel)}</select>
    ${p?.avg ? `<input type="text" inputmode="decimal" class="avglevel" data-part="level" value="${p.level}" aria-label="Average level" title="Average level from a battle report, such as 8.4. Its stats are approximate, because the real mix of tiers is unknown.">` : ''}
    ${p ? `<select class="tiersel" data-part="tg" aria-label="${esc(title)} TrueGold level">${options(TG_LEVELS.map(g => [g, `TG${g}`]), p.tg)}</select>` : ''}
    ${p && !p.avg ? confBadge(id) : ''}</span>`;
}
export function confBadge(id) {
  const s = tierStats(id);
  return !s || s.conf === 'confirmed' || s.conf === 'probable' ? '' : `<span class="badge warn" title="${esc(s.note)}">${s.conf}</span>`;
}
// New id from the picker's parts: { ok: true, id } ('' = use the default) or { ok: false, reason }.
export function pickedTier({ tier, level, tg }, prev) {
  if (tier === '') return { ok: true, id: '' };
  const g = tg == null ? 0 : +tg;
  if (tier !== 'avg') return { ok: true, id: tierId(+tier, g) };
  return resolveLevel({ level: level ?? parseTier(prev)?.level ?? 10, tg: g });
}
// onChange(path, id, key) saves and redraws. onError(reason) reports an unsupported level.
export function bindTierPickers(root, { getPath, onChange, onError }) {
  root.addEventListener('change', e => {
    const box = e.target.closest?.('[data-tierpick]');
    if (!box) return;
    const part = n => box.querySelector(`[data-part="${n}"]`)?.value;
    const path = box.dataset.tierpick;
    const r = pickedTier({ tier: part('tier'), level: part('level'), tg: part('tg') }, getPath(path));
    if (!r.ok) { e.target.classList.add('bad'); onError(r.reason); return; }
    onChange(path, r.id, box.dataset.key);
  });
}

export function tgSkillToggle(key, side) {
  return `<label class="chk small" title="Turns off the TG3/TG5/TG8 troop skills and the TG8 +4% stats. TG base stats stay."><input type="checkbox" data-bind="${key}.tgSkills" ${side.tgSkills !== false ? 'checked' : ''}> TrueGold troop skills (TG3 and up)</label>`;
}

// ---------- widgets ----------
export function widgetSelect(key, t, side, hero) {
  const L = side.leaders[t];
  if (hero?.rarity !== 'legendary' || !WIDGETS[L.hero]) return '<span class="muted">none</span>';
  const off = side.leaderPreset !== 'none';
  const levels = Array.from({ length: MAX_WIDGET + 1 }, (_, i) => [i, i || 'None']);
  return `<select data-bind="${key}.leaders.${t}.widget" data-num data-rerender="${key}" aria-label="${TYPE_NAMES[t]} widget level" ${off ? 'disabled title="The preset already includes widgets"' : ''}>${options(levels, widgetLevel(L.widget))}</select>`;
}
const widgetOp = w => w.ops[0][0];
const roleName = r => r === 'rally' ? 'when leading a rally' : 'when defending';
export function widgetLine(t, side, hero) {
  const L = side.leaders[t], w = WIDGETS[L.hero];
  if (!w || hero?.rarity !== 'legendary') return '';
  const v = widgetPct(L.widget);
  const skill = v ? `+${v}% ${STAT_NAMES[WIDGET_STAT[widgetOp(w)]]}` : 'no Expedition skill until level 2';
  let off = '';
  if (w.role !== side.role) off = 'inactive here';
  else if (!widgetsAdded(side)) off = 'already in the report';
  return `${esc(w.gear)} · ${esc(w.name)} (only ${roleName(w.role)}): ${skill}${off ? ` <span class="badge">${off}</span>` : ''}`;
}
// Shown when a widget skill is active and the stats are report totals, because it's then either
// in the totals or added on top. help: the page's info icon helper (importing it is a cycle).
export function widgetReportToggle(key, side, help = () => '') {
  if (side.statMode === 'build' || !activeWidgets(side).length) return ''; // it can't change anything
  const added = widgetsAdded(side);
  return `<div class="note warnline${added ? ' warnbox' : ''}" role="note"><span>${added ? 'Widget skills are added on top of your report totals.' : 'Report totals already include widget skills, so they aren\'t added again.'}</span><label class="chk"><input type="checkbox" data-bind="${key}.widgetNotInReport" data-rerender="${key}" ${added ? 'checked' : ''}> Mine don't, add them</label>
    ${help('widget skills in reports', 'A report includes a widget skill only if it was working in that battle. Tick this if the report is from the other job (a rally report used for a garrison, or the reverse), from before the widget\'s current level, or if you typed totals without it.')}</div>`;
}
// Lethality / Health % the gear boxes fall back to (same rule as heroContribution).
export function gearDefault(side, t, hero) {
  const L = side.leaders?.[t];
  if (side.leaderPreset !== 'none' || L?.hero !== hero || L.widget == null) return HERO_STATS[hero]?.excl || { let: 0, hp: 0 };
  return widgetStats(hero, L.widget);
}

// ---------- Database tab ----------
export function tierTable() {
  const rows = TIER_NAMES.map(id => { const s = TROOP_TIERS[id]; return `<tr><td>${tierLabel(id)}</td>${TYPES.map(t => `<td class="num">${s[t].atk}</td><td class="num">${s[t].hp}</td>`).join('')}<td title="${esc(s.note)}">${s.conf}</td></tr>`; });
  return `<div class="tablewrap" style="max-height:420px;overflow:auto"><table class="small"><tr><th>Tier</th>${TYPES.map(t => `<th class="num t-${t}">${TYPE_NAMES[t]} Attack</th><th class="num t-${t}">${TYPE_NAMES[t]} Health</th>`).join('')}<th>Source grade</th></tr>${rows.join('')}</table></div>
    <p class="small muted"><b>Derived</b> stats are estimated from TG0. <b>TG6–8 come from a single source, so they're the least certain.</b> No stats are available for T12. A report's "Lv. 10.1" is an average level, not T10 TG1.</p>`;
}
export function tgSkillTable() {
  const desc = e => !e ? '' : `${pct(e.p)} chance: ${e.mult >= 1 ? `+${pct(e.mult - 1)} damage dealt` : `−${pct(1 - e.mult)} damage taken`}`;
  return `<table class="small"><tr><th>Troop</th><th>Skill</th>${TG_SKILL_STEPS.map(s => `<th>TG${s}+ (${TG_SKILL_CONF[s]})</th>`).join('')}</tr>
    ${TYPES.map(t => `<tr><td class="t-${t}">${TYPE_NAMES[t]}</td><td>${tgSkillName(t)}</td>${TG_SKILL_STEPS.map(s => { const k = tgSkill(t, s); return `<td>${[desc(k.out), desc(k.in)].filter(Boolean).join('<br>')}</td>`; }).join('')}</tr>`).join('')}</table>
    <p class="small muted">TG8 also adds 4 percentage points of infantry Defense and archer Attack (an assumption). These skills come on top of cavalry bypass (20%) and archer volley (10%), which T7 and higher troops have.</p>`;
}
const PET_EFFECT = { own: p => `Your ${STAT_NAMES[p.stat]} up`, enemy: p => `Enemy ${STAT_NAMES[p.stat]} down`, march: () => 'Squad capacity up', rallyCap: () => 'Rally capacity up' };
export function petTable() {
  return `<table class="small"><tr><th>Pet</th><th class="num">Gen</th><th>Skill</th><th>Effect</th><th>By skill level</th></tr>
    ${Object.values(PETS).map(p => `<tr><td>${esc(p.name)}</td><td class="num">${p.gen}</td><td>${esc(p.skill)}</td><td>${PET_EFFECT[p.kind](p)}</td><td class="mono">${p.values.map(v => (p.stat ? `${v}%` : `${v / 1000}K`)).join(' / ')}</td></tr>`).join('')}</table>`;
}
export function widgetTable() {
  return `<table class="small"><tr><th>Hero</th><th>Widget</th><th>Expedition skill</th><th>Only</th><th>Stat (op)</th><th class="num">Lethality / Health % at Lv ${MAX_WIDGET}</th></tr>
    ${Object.entries(WIDGETS).map(([h, w]) => `<tr><td>${esc(h)}</td><td>${esc(w.gear)}</td><td>${esc(w.name)}</td><td>${roleName(w.role)}</td><td>${STAT_NAMES[WIDGET_STAT[widgetOp(w)]]} (${widgetOp(w)})</td><td class="num">${HERO_STATS[h].excl.let} / ${HERO_STATS[h].excl.hp}</td></tr>`).join('')}</table>
    <p class="small muted">Each skill gives +${WIDGET_STEPS.join(' / ')}% at levels 2 / 4 / 6 / 8 / 10. Lethality and Health below level ${MAX_WIDGET} are estimates.</p>`;
}
