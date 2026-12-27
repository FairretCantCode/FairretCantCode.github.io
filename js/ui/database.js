// Database tab: formula, tiers, op codes, heroes, gear and charms. Moved from app.js with few
// changes: renderDb, loadKingshotPro, addHero.
import { TYPES, TYPE_NAMES, OPS, OP_CODES, LEADER_PRESETS } from '../db.js';
import { tierTable, tgSkillTable, widgetTable, petTable } from '../ui-troops.js';
import { state, heroes, setHero, deleteHero } from '../state.js';
import { $, fmt, esc, opts, opName, help, panel, registerActions, toast } from './dom.js';
import { view } from './view.js';

// ---------------- database ----------------
export function renderDb() {
  const H = heroes();
  const el = $('#tab-db');
  el.innerHTML = `
  <div>
    ${panel('db.heroes', 'Heroes', `<div class="actionbar" style="margin-bottom:12px"><input type="text" id="hero-filter" placeholder="Find a hero" aria-label="Find a hero" style="width:220px" value="${esc(heroFilter)}">${help('the hero table', 'J marks the skill a hero adds as a joiner. Approx means the app turns a timed or repeated effect into an average chance. Not modelled means the skill isn\'t used in battle, or its numbers aren\'t published.\n\nThe app matched each skill to its effect code. Expedition % is only published for max-star heroes. Community tiers are for leading a rally, leading a garrison and joining.')}</div>
      <div class="tablewrap"><table class="small" id="hero-table">
        <tr><th>Hero</th><th>Class</th><th>Rarity</th><th class="num">Attack, Defense %</th><th>Widget adds %</th><th class="nowrap">Community tiers</th><th>Expedition skills, levels 1 to 5</th><th></th></tr>
        ${Object.keys(H).sort((a, b) => (H[a].rarity === 'epic') - (H[b].rarity === 'epic') || (H[a].gen || 0) - (H[b].gen || 0) || a.localeCompare(b)).filter(h => h.toLowerCase().includes(heroFilter.toLowerCase())).map(h => {
          const d = H[h]; const m = kp.meta[h] || {}; const pg = kp.pages[slug(h)] || {};
          const ex = pg.baseStats?.['Expedition attack %'];
          const add = Object.entries(pg.exclusiveGear?.expedition || {}).map(([k, v]) => `${/lethality/i.test(k) ? 'Lethality' : /health/i.test(k) ? 'Health' : esc(k)} ${v}`).join(', ');
          return `<tr><td><b>${esc(h)}</b>${state.customHeroes[h] ? ' <span class="badge gold">custom</span>' : ''}</td>
          <td class="t-${d.cls}">${TYPE_NAMES[d.cls]}</td><td class="nowrap">${d.gen ? `Gen ${d.gen}` : esc(d.rarity || '')}</td>
          <td class="num">${ex != null ? fmt(ex, 2) : '—'}</td><td class="small muted">${add || '—'}</td>
          <td>${m.rally ? `${esc(m.rally)} / ${esc(m.garrison)} / ${esc(m.joiner)}` : '—'}</td>
          <td>${d.skills.map((sk, k) => `<div>${k === 0 ? '<span class="badge gold" title="joiner skill">J</span> ' : ''}<b>${esc(sk.name)}</b> ${sk.q === 'none' ? `<span class="badge">not modelled</span> <span class="muted">${esc(sk.note)}</span>` : `<span class="mono">${sk.ops.map(([op, lv]) => `${op}: ${lv.join('/')}`).join(' · ')}${sk.chance != null ? ` @ ${Array.isArray(sk.chance) ? sk.chance.join('/') + '%' : sk.chance * 100 + '%'}` : ''}</span>${sk.q === 'approx' ? ` <span class="badge warn" title="${esc(sk.note)}">approx</span>` : ''}`}</div>`).join('')}</td>
          <td>${state.customHeroes[h] ? `<button class="icon danger" data-act="rmhero" data-h="${esc(h)}">✕</button>` : ''}</td></tr>`;
        }).join('')}
      </table></div>
      <p class="small muted">Hero data from <a href="https://kingshotpro.com/data/" target="_blank" rel="noopener">KingshotPro</a> (CC BY 4.0)</p>`, { open: true, full: true, meta: `${Object.keys(H).length} heroes` })}
    ${panel('db.add', 'Add or replace a hero', `<p class="small muted">Adds the hero\'s first skill. Shared by Rally and Garrison.</p>
      <div class="row" id="newhero">
        <input type="text" id="nh-name" placeholder="Hero name" aria-label="Hero name">
        <select id="nh-cls" aria-label="Troop type">${opts(TYPES.map(t => [t, TYPE_NAMES[t]]), 'inf')}</select>
        <label class="small">Chance % <input type="number" id="nh-chance" placeholder="always" style="width:70px"></label>
        <select id="nh-op1" aria-label="First effect">${opts(OP_CODES.map(o => [o, opName(o)]), 102)}</select><input type="number" id="nh-v1" aria-label="First effect % at level 5" placeholder="% at Lv5">
        <select id="nh-op2" aria-label="Second effect">${opts([['', '— second op —'], ...OP_CODES.map(o => [o, opName(o)])], '')}</select><input type="number" id="nh-v2" aria-label="Second effect % at level 5" placeholder="% at Lv5">
        <button class="primary" data-act="addhero">Save hero</button>
      </div>`, { meta: Object.keys(state.customHeroes).length ? `${Object.keys(state.customHeroes).length} custom` : '' })}
    ${panel('db.troops', 'Troop stats', `<p class="small muted">Values used in fights, which differ from the in-game training screen. Base Lethality and Defense are always 10. From kingshotsim and Absy\'s open-source simulator.</p>
      ${tierTable()}`)}
    ${panel('db.tg', 'TrueGold skills', `<div class="tablewrap">${tgSkillTable()}</div>`)}
    ${panel('db.widgets', 'Widgets', `<div class="tablewrap">${widgetTable()}</div>`)}
    ${panel('db.pets', 'Pets', `<p class="small muted">Combat skills only. From <a href="https://kingshotguide.org/data-center/kingshot-pets-database" target="_blank" rel="noopener">kingshotguide.org</a>, a fan site.</p><div class="tablewrap">${petTable()}</div>`)}
    ${panel('db.gear', 'Governor gear', `<p class="small muted">Total % for each piece. From KingshotPro.</p><div class="tablewrap" style="max-height:320px;overflow:auto"><table><tr><th>Tier</th><th class="num">★</th><th class="num">Attack</th><th class="num">Defense</th></tr>
        ${(kp.gear || []).map(g => `<tr><td>${esc(g.tier)}</td><td class="num">${g.stars}</td><td class="num">${esc(g.bonuses?.attack)}</td><td class="num">${esc(g.bonuses?.defense)}</td></tr>`).join('') || '<tr><td class="muted">loading…</td></tr>'}</table></div>`)}
    ${panel('db.charm', 'Governor charms', `<p class="small muted">Lethality and Health %. From KingshotPro.</p><div class="tablewrap" style="max-height:320px;overflow:auto"><table><tr><th class="num">Level</th><th class="num">+%</th><th class="num">Total %</th></tr>
        ${(() => { let c = 0; return (kp.charm || []).map(r => { c += +r.statIncreasePct || 0; return `<tr><td class="num">${r.level}</td><td class="num">${r.statIncreasePct}</td><td class="num">${fmt(c, 1)}</td></tr>`; }).join(''); })() || '<tr><td class="muted">loading…</td></tr>'}</table></div>`)}
    ${panel('db.presets', 'Leader presets', `<div class="tablewrap"><table><tr><th>Preset</th><th>Op sums (full kit incl. widgets, expected)</th></tr>
        ${Object.values(LEADER_PRESETS).map(p => `<tr><td class="nowrap">${esc(p.label)}</td><td class="mono small">${Object.entries(p.ops).map(([o, v]) => `${o}:${v}`).join(' · ') || '—'}</td></tr>`).join('')}</table></div><p class="small muted">From kingshotsim. Level-10 widgets are included.</p>`)}
    ${panel('db.ops', 'Effect codes', `<p class="small muted">Effects with the same code add together. Different codes multiply.</p><div class="tablewrap"><table><tr><th>Op</th><th>Family</th><th>Effect</th></tr>
        ${OP_CODES.map(op => `<tr><td class="mono">${op}</td><td>${OPS[op].family}</td><td>${OPS[op].label}</td></tr>`).join('')}</table></div>`)}
    ${panel('db.formula', 'Damage formula', `<pre class="raw" style="max-height:none;font-size:12px">damage = army_factor × att_per_troop_attacker / def_per_troop_target × type_bonus × SkillMod × TG skills × fatigue / 100
deaths = ceil(damage)

army_factor   = √(N_squad_attacker × armyMin)        armyMin = min(total_attacker, total_defender), fixed at start
att_per_troop = base_atk × (1+atk%) × 10 × (1+let%) / 100
def_per_troop = 10 × (1+def%) × base_hp × (1+hp%) / 100
type_bonus    = 1.10 when Inf→Cav, Cav→Arc, Arc→Inf (damage only)
boosted stat% = (stat% × (1+x) + x − y) / (1+y)      x = own widgets + territory + pets + buffs, y = enemy debuffs
SkillMod      = (DamageUp × OppDefenseDown) / (OppDamageDown × DefenseUp)
                each family = ∏ over op codes (1 + Σ same-op values / 100)
fatigue       = 1 − round × 0.0001   (speculative, toggle in header)

winner        = the side that still has troops when the other reaches 0
                (no round cap or timeout in PvP; kills / trade ratio don't decide it)
mixed tiers   = header setting (not published by Kingshot — compare with your reports):
                Blend: one squad, troop-weighted average att/def, losses spread proportionally
                Strongest / Weakest first: tiers fight in batches; only the front batch attacks
                (its own count feeds the army factor) and takes hits; excess damage carries over</pre>
      <p class="small muted">From <a href="https://kingshotsim.com/damage-formula" target="_blank" rel="noopener">kingshotsim.com</a>. Test case: 40,233 T10 TG1 Inf (+293.66% atk, +251.82% let) vs def 2,557.9, armyMin 78,872, SkillMod 1.26 → <b>189</b> deaths.</p>`)}
  </div>`;
}

// KingshotPro reference data (display only; the engine uses js/heroes-data.js).
const kp = { meta: {}, pages: {}, gear: [], charm: [] };
const slug = h => h.toLowerCase().replace(/[^a-z]+/g, '-');
let heroFilter = '';
export function setHeroFilter(v) { heroFilter = v; renderDb(); }
export async function loadKingshotPro() {
  const get = f => fetch('data/kingshotpro/' + f).then(r => r.ok ? r.json() : null).catch(() => null);
  const [h, pages, gear, charm] = await Promise.all([get('heroes.json'), get('hero_pages.json'), get('gear.json'), get('charm.json')]);
  for (const x of h?.heroes || []) kp.meta[x.name] = x;
  kp.pages = pages || {};
  kp.gear = gear?.upgradeSteps || [];
  const ck = charm && Object.keys(charm).find(k => Array.isArray(charm[k]));
  kp.charm = ck ? charm[ck] : [];
  if (view.tab === 'db') renderDb(); // otherwise it's drawn when the tab opens
}

function addHero() {
  const name = $('#nh-name').value.trim();
  const v1 = +$('#nh-v1').value;
  if (['__proto__', 'constructor', 'prototype'].includes(name)) { toast('Use another name'); return; }
  if (!name || !v1) { toast('Enter a name and the first effect\'s %'); return; }
  const lin = v => [1, 2, 3, 4, 5].map(i => +(v * i / 5).toFixed(2));
  const ops = [[$('#nh-op1').value, lin(v1)]];
  if ($('#nh-op2').value && +$('#nh-v2').value) ops.push([$('#nh-op2').value, lin(+$('#nh-v2').value)]);
  const ch = $('#nh-chance').value;
  const chance = ch === '' ? null : Math.min(100, +ch) / 100;
  setHero(name, { cls: $('#nh-cls').value, rarity: 'epic', gen: 0, skills: [{ name: 'Custom first skill', ops, chance, q: 'ok', note: 'custom' }] });
  renderDb(); toast(`Saved ${name}`);
}

registerActions({
  addhero: addHero,
  rmhero: ({ h }) => { if (confirm(`Delete the custom hero "${h}"? It's shared, so it's deleted for both Rally and Garrison.`)) { deleteHero(h); renderDb(); } },
});
