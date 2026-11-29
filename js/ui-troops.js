// UI helpers for troop tiers (tier + TrueGold level, average levels) and widgets, plus the saved
// state migration they need. Nothing here touches the DOM until bindTierPickers() is called.
import {
  TYPES, TYPE_NAMES, STAT_NAMES, TIERS, TG_LEVELS, TROOP_TIERS, TIER_NAMES, TG_SKILL_STEPS, TG_SKILL_CONF,
  parseTier, tierId, tierLabel, tierStats, canonTier, resolveLevel, tgSkill, tgSkillName,
} from './db.js';
import {
  HERO_STATS, WIDGETS, MAX_WIDGET, WIDGET_STEPS, widgetLevel, widgetPct, widgetStats,
} from './heroes-data.js';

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
  const tiers = [...(def == null ? [] : [['', `${tierLabel(def)} (def)`]]), ...TIERS.map(n => [n, `T${n}`]), ['avg', 'Avg Lv']];
  return `<span class="tierpick" data-tierpick="${esc(path)}" data-key="${esc(key)}" title="${esc(title)}">
    <select class="tiersel" data-part="tier" aria-label="${esc(title)} tier">${options(tiers, sel)}</select>
    ${p?.avg ? `<input type="text" inputmode="decimal" class="avglevel" data-part="level" value="${p.level}" aria-label="Average level" title="Average level from a battle report, e.g. 8.4">` : ''}
    ${p ? `<select class="tiersel" data-part="tg" aria-label="${esc(title)} TrueGold level">${options(TG_LEVELS.map(g => [g, `TG${g}`]), p.tg)}</select>` : ''}
    ${p ? confBadge(id) : ''}</span>`;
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
  return `<label class="chk small" title="Turns off the TG3/TG5/TG8 troop skills and the TG8 +4% stats. TG base stats stay."><input type="checkbox" data-bind="${key}.tgSkills" ${side.tgSkills !== false ? 'checked' : ''}> TrueGold troop skills (TG3+)</label>`;
}

// ---------- widgets ----------
export function widgetSelect(key, t, side, hero) {
  const L = side.leaders[t];
  if (hero?.rarity !== 'legendary' || !WIDGETS[L.hero]) return '<span class="muted">none</span>';
  const off = side.leaderPreset !== 'none';
  const levels = Array.from({ length: MAX_WIDGET + 1 }, (_, i) => [i, i || '0 (not owned)']);
  return `<select data-bind="${key}.leaders.${t}.widget" data-num data-rerender="${key}" aria-label="${TYPE_NAMES[t]} widget level" ${off ? 'disabled title="The preset already includes widgets"' : ''}>${options(levels, widgetLevel(L.widget))}</select>`;
}
const WIDGET_STAT = { 101: 'let', 102: 'atk', 112: 'def', 113: 'hp' };
const widgetOp = w => w.ops[0][0];
const roleName = r => r === 'rally' ? 'when leading a rally' : 'when defending';
export function widgetLine(t, side, hero) {
  const L = side.leaders[t], w = WIDGETS[L.hero];
  if (!w || hero?.rarity !== 'legendary') return '';
  const v = widgetPct(L.widget);
  const skill = v ? `+${v}% ${STAT_NAMES[WIDGET_STAT[widgetOp(w)]]}` : 'no Expedition skill until level 2';
  let off = '';
  if (w.role !== side.role) off = 'inactive here';
  else if (side.widgetInReport && side.statMode !== 'build') off = 'already in the report';
  return `${esc(w.gear)} · ${esc(w.name)} (only ${roleName(w.role)}): ${skill}${off ? ` <span class="badge">${off}</span>` : ''}`;
}
// True when a widget skill is active for this side and its stats are report totals, which is when
// it might be counted twice.
export function widgetMayDoubleCount(side) {
  return side.statMode !== 'build' && side.leaderPreset === 'none'
    && TYPES.some(t => { const L = side.leaders[t], w = WIDGETS[L.hero]; return w && w.role === side.role && widgetPct(L.widget) > 0; });
}
export function widgetReportToggle(key, side) {
  const warn = widgetMayDoubleCount(side) ? `<p class="note warnbox" role="note"><b>Unconfirmed:</b> we don't know if battle-report totals already include widget skills. ${side.widgetInReport ? "They're left out here. If reports don't include them, this side is understated." : "They're added here. If reports already include them, they're counted twice."} Try it both ways: if the winner changes, the fight is too close to call.</p>` : '';
  return `${warn}<label class="chk small" title="Sources disagree on whether report totals include an active widget skill. Tick this if yours do, so it isn't counted twice. Has no effect in account-only mode."><input type="checkbox" data-bind="${key}.widgetInReport" data-rerender="${key}" ${side.widgetInReport ? 'checked' : ''}> My report totals already include the widget skill</label>`;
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
    <p class="small muted">T10 TG1-5 were called T10.1-T10.5 before. They have nothing to do with the "Lv. 10.1" average level in a battle report. <b>derived</b> = TG0 × a TG multiplier: TG1-5 are within 1 point of a second table, but the TG6-8 multiplier has one source and no stated basis. T12 isn't available (no sourced stats).</p>`;
}
export function tgSkillTable() {
  const desc = e => !e ? '' : `${pct(e.p)} chance: ${e.mult >= 1 ? `+${pct(e.mult - 1)} damage dealt` : `−${pct(1 - e.mult)} damage taken`}`;
  return `<table class="small"><tr><th>Troop</th><th>Skill</th>${TG_SKILL_STEPS.map(s => `<th>TG${s}+ (${TG_SKILL_CONF[s]})</th>`).join('')}</tr>
    ${TYPES.map(t => `<tr><td class="t-${t}">${TYPE_NAMES[t]}</td><td>${tgSkillName(t)}</td>${TG_SKILL_STEPS.map(s => { const k = tgSkill(t, s); return `<td>${[desc(k.out), desc(k.in)].filter(Boolean).join('<br>')}</td>`; }).join('')}</tr>`).join('')}</table>
    <p class="small muted">A separate multiplier outside SkillMod, on top of cavalry bypass (20%) and archer volley (10%). TG8 also adds +4% infantry Defense and +4% archer Attack, modelled as percentage points. The TG8 infantry and archer extras only count when the skill fires.</p>`;
}
export function widgetTable() {
  return `<table class="small"><tr><th>Hero</th><th>Widget</th><th>Expedition skill</th><th>Only</th><th>Stat (op)</th><th class="num">Lethality / Health % at Lv ${MAX_WIDGET}</th></tr>
    ${Object.entries(WIDGETS).map(([h, w]) => `<tr><td>${esc(h)}</td><td>${esc(w.gear)}</td><td>${esc(w.name)}</td><td>${roleName(w.role)}</td><td>${STAT_NAMES[WIDGET_STAT[widgetOp(w)]]} (${widgetOp(w)})</td><td class="num">${HERO_STATS[h].excl.let} / ${HERO_STATS[h].excl.hp}</td></tr>`).join('')}</table>
    <p class="small muted">Every Expedition skill gives +${WIDGET_STEPS.join(' / ')}% at widget level 2 / 4 / 6 / 8 / 10 (odd levels upgrade the Conquest skill instead). Lethality and Health below level ${MAX_WIDGET} are <b>derived</b> (maximum × level / ${MAX_WIDGET}). Only the maximum is published.</p>`;
}
