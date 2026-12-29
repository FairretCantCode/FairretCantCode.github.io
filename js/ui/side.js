// Side editor for any side: my rally, target garrison, my garrison, or one incoming rally.
// `key` is the side's path in state (state.js sideKey), for example 'rally.mine' or
// 'garrison.threats.0.side'. Moved from app.js with few changes: renderSide, troopRow (with
// tierSel), refreshHints, swapEntry, heroStatsCard, refreshSide.
import { TYPES, TYPE_NAMES, OPS, OP_CODES, STAT_KEYS, STAT_NAMES, tierLabel, canonTier } from '../db.js';
import { HERO_STATS, describeSkill, getHero, isNoop, rollsOnce } from '../heroes-data.js';
import {
  perTroopStats, buildSkills, expectedOps, familyValues, countedJoiners,
  effectiveStats, leaderHeroes, marchTroops,
} from '../engine.js';
import { formatQty } from '../numfmt.js';
import { troopsToRatio } from '../army.js';
import { fightSide, copyAccount, copySetup } from '../roles.js';
import { presetOptions, presetWarning } from '../presets.js';
import {
  job, save, heroes, getPath, setPath, pathKey, sideAt, setSide, sideRef, sideLabel, roleOfKey,
  copySources, activeThreat, rowPath,
} from '../state.js';
import {
  $, fmt, esc, sum, tname, numIn, opts, opName, famTable, firstEff, genOk, genTag, withCurrent,
  help, section, panel, keepOpen, keepFocus, registerActions, toast, trioNames,
} from './dom.js';
import { JOB, OTHER_JOB, JOB_NAMES } from '../job.js';
import { tierPicker, tgSkillToggle, widgetSelect, widgetLine, widgetReportToggle, gearDefault } from '../ui-troops.js';
import { PETS, MAX_PET_GEN, petValue, boosts, hasPetsOrBuffs, activeWidgets, widgetsAdded } from '../pets.js';
import { mountOcrPanel } from './ocr-panel.js';
import { view } from './view.js';

export const warnBox = text => (text ? `<p class="note warnbox" role="note">${esc(text)}</p>` : '');

// Where a side's editor is on screen, or null if it isn't shown.
export function sideRoot(key) {
  const { mode, sideId } = sideRef(key);
  if (mode !== JOB) return null;
  if (sideId === 'mine') return view.tab === 'mine' ? $('#tab-mine') : null;
  if (view.tab !== 'enemy') return null;
  if (mode === 'rally') return $('#tab-enemy');
  return sideId === activeThreat().id ? $('#threat-editor') : null;
}

// ---------------- side editor (any side, by key) ----------------
export function renderSide(key) {
  const el = sideRoot(key);
  if (!el) return; // not on screen: it's drawn from state when its tab opens
  const s = sideAt(key);
  const isTarget = roleOfKey(key) === 'garrison';
  const ref = sideRef(key);
  const ratioMode = s.entryMode === 'ratio';
  const H = heroes();
  const heroOpts = [['', '— none —'], ...Object.keys(H).filter(h => genOk(H[h])).sort().map(h => [h, `${h} — ${firstEff(H[h])}`])];
  const leaderOpts = t => [['', '— none —'], ...Object.keys(H).filter(h => H[h].cls === t && genOk(H[h])).sort((a, b) => (H[b].rarity === 'legendary') - (H[a].rarity === 'legendary') || (H[b].gen || 0) - (H[a].gen || 0) || a.localeCompare(b)).map(h => [h, `${h} (${genTag(H[h])})`])];
  keepFocus(() => {
  const noPreset = s.leaderPreset === 'none';
  const advanced = [s.tgSkills === false ? 'TrueGold skills off' : '', Object.values(s.leaderOps || {}).some(v => +v) ? 'custom skill effects' : ''].filter(Boolean).join(' · ');
  const skillText = t => {
    const L = s.leaders[t], h = H[L.hero];
    if (!h) return '';
    const lines = h.skills.slice(0, h.rarity === 'epic' ? 1 : h.skills.length).map((sk, k) => `${esc(sk.name)}: ${esc(describeSkill(sk, L.lv[k], OPS))}${sk.q === 'approx' ? ` <span class="badge warn" title="${esc(sk.note)}">approx</span>` : ''}`)
      .concat(noPreset ? widgetLine(t, s, h) : '').filter(Boolean);
    return `<dt>${tname(t)}</dt><dd>${lines.join('<br>')}</dd>`;
  };
  const noun = isTarget ? 'garrison' : 'rally';
  const typeHead = '<th class="w-type">Type</th>';
  el.innerHTML = `<div>
    ${section('Screenshots', `<div data-ocr-mount="${ref.mode}:${ref.sideId}"></div>`, { info: help('reading screenshots', 'Use the report page with troops and Stat Bonuses, the Hero Comparison page, or both. Images are read on this device and never uploaded. You check the values before anything changes.') })}

    ${section('Troop stats', `<div class="tablewrap"><table class="fixed stats">
        <tr>${typeHead}<th class="w-tier">Tier</th>${STAT_KEYS.map(k => `<th class="num">${STAT_NAMES[k]} %</th>`).join('')}</tr>
        ${TYPES.map(t => `<tr>
          <td>${tname(t)}</td>
          <td>${tierPicker(`${key}.tiers.${t}`, s.tiers[t], { key, title: `${TYPE_NAMES[t]} default` })}</td>
          ${STAT_KEYS.map(k => `<td class="num">${numIn(`${key}.stats.${t}.${k}`, `aria-label="${TYPE_NAMES[t]} ${STAT_NAMES[k]} %"`)}${s.statMode === 'build' ? `<span class="alt" data-eff="${key}.${t}.${k}" title="With leader hero stats and gear"></span>` : ''}</td>`).join('')}
        </tr>`).join('')}
      </table></div>
      <div data-boostnote="${key}"></div>`, {
    info: help('troop stats', `Report totals: copied from a battle report, so hero stats, gear, pet levels and widget skills are already included.\nAccount only: the bonuses from your Bonus Overview, which include pet levels. Leader hero stats and gear are added for you, and the totals show under each box.\n\nThe leader's bonuses apply to every troop in the ${noun}. Tier is used for any player without their own tier.`),
    tools: `<div class="segmented" role="radiogroup" aria-label="What these bonuses include">
          <label><input type="radio" name="${key}-mode" data-bind="${key}.statMode" value="report" data-rerender="${key}" ${s.statMode !== 'build' ? 'checked' : ''}>Report totals</label>
          <label><input type="radio" name="${key}-mode" data-bind="${key}.statMode" value="build" data-rerender="${key}" ${s.statMode === 'build' ? 'checked' : ''}>Account only</label>
        </div>
        ${isTarget ? `<label class="chk" title="+10% Attack and Defense"><input type="checkbox" data-bind="${key}.territory" ${s.territory ? 'checked' : ''}> Alliance territory, +10%</label>` : ''}`,
  })}

    ${s.statMode === 'build' ? heroStatsCard(key) : ''}

    ${section('Leader heroes', `${warnBox(presetWarning(s, roleOfKey(key)))}
      ${noPreset ? `<div class="tablewrap"><table class="fixed">
        <tr>${typeHead}<th class="w-hero">Hero</th><th>Skill levels</th><th class="w-qty">Widget</th></tr>
        ${TYPES.map(t => { const L = s.leaders[t]; const h = H[L.hero]; const n = h ? (h.rarity === 'epic' ? 1 : h.skills.length) : 0; return `<tr>
          <td>${tname(t)}</td>
          <td><select data-bind="${key}.leaders.${t}.hero" data-rerender="${key}" aria-label="${TYPE_NAMES[t]} leader">${opts(withCurrent(leaderOpts(t), L.hero, H), L.hero)}</select></td>
          <td><div class="skills">${[0, 1, 2].map(k => k < n ? `<select data-bind="${key}.leaders.${t}.lv.${k}" data-num data-rerender="${key}" aria-label="${TYPE_NAMES[t]} skill ${k + 1} level" title="${esc(h.skills[k].name)}">${opts([0, 1, 2, 3, 4, 5].map(l => [l, l]), L.lv[k])}</select>` : '').join('')}</div></td>
          <td>${widgetSelect(key, t, s, h)}</td></tr>`; }).join('')}
      </table></div>
      ${widgetReportToggle(key, s, help)}
      ${TYPES.some(t => H[s.leaders[t].hero]) ? `<details ${keepOpen(`${key}.skills`)}><summary>What these skills do</summary><dl class="details-list">${TYPES.map(skillText).join('')}</dl></details>` : ''}`
    : `<p class="muted">This preset sets all three heroes, their skills and level-10 widgets.${s.statMode === 'build' ? '' : ' Report totals may already include widgets, so choosing the heroes one by one is more accurate.'}</p>`}`, {
    info: help('leader heroes', `Leaders add their Expedition skills. Legendary heroes use all three, and epic heroes use the first one.${isTarget ? '\n\nEnter the active garrison leader. A higher-power player who joins replaces the leader, and the app doesn\'t check for this.' : ''}`),
    tools: `<label>Preset <select data-bind="${key}.leaderPreset" data-rerender="${key}">${opts(presetOptions(roleOfKey(key), s.leaderPreset, { maxGen: job().maxGen, heroes: H }), s.leaderPreset)}</select></label>`,
  })}

    ${section('Troops and joiners', `<div class="tablewrap"><table class="fixed troops">
        <tr><th class="w-n"></th><th>Player</th><th class="w-first">First hero</th><th class="w-skill">Skill</th>
          ${TYPES.map(t => `<th class="num w-qty t-${t}">${TYPE_NAMES[t]}${ratioMode ? ' %' : ''}</th>`).join('')}<th class="num w-qty">March</th><th class="w-x"></th></tr>
        ${troopRow(key, -1)}
        ${s.joiners.map((j, i) => troopRow(key, i)).join('')}
        <tr class="total"><td></td><td colspan="3">Total</td>${TYPES.map(t => `<td class="num" data-total="${key}.${t}"></td>`).join('')}<td class="num" data-total="${key}.all"></td><td></td></tr>
      </table></div>
      <div data-over="${key}"></div>
      <div class="row">
        <button data-act="addjoiner" data-key="${key}">+ Joiner</button>
        <button data-act="addjoiners4" data-key="${key}">+ 4 joiners</button>
      </div>`, {
    info: help('troops and joiners', 'Troops: the leader fills the capacity first, then joiners in order. Anything over the capacity is cut off. Enter counts, or a ratio and march size. The other format shows under each box, and a ratio that doesn\'t add up to 100% is scaled.\n\nJoiners: only the four with the highest first-skill level add a skill. If there\'s a tie, the first in the list counts. Copies of the same chance skill don\'t stack. A joiner\'s own stats and gear never count.\n\nPlayer details: each player\'s own tiers, and the limits and heroes that searches may use.'),
    tools: `<div class="segmented" role="group" aria-label="How troops are entered">${[['counts', 'Counts'], ['ratio', 'Ratio']].map(([v, label]) => (ratioMode === (v === 'ratio') ? `<span aria-current="true">${label}</span>` : `<button data-act="swapentry" data-key="${key}">${label}</button>`)).join('')}</div>
        <label>Capacity ${numIn(`${key}.cap`, 'placeholder="none"')}</label>
        <button data-act="toggleavail" data-key="${key}" aria-pressed="${!!s.showAvail}">${s.showAvail ? 'Hide' : 'Show'} player details</button>`,
  })}

    ${petCard(key)}
    <div data-summary="${key}"></div>
    ${copyCard(key)}
    ${panel(`${key}.advanced`, 'Advanced', `${tgSkillToggle(key, s)}
      <h3>Custom skill effects ${help('custom skill effects', 'Extra effects, added on top of the leaders\' skills.')}</h3>
      <div class="tablewrap"><table class="small">${OP_CODES.map(op => `<tr><td>${opName(op)}</td><td class="num">${numIn(`${key}.leaderOps.${op}`, 'placeholder="0"')} %</td></tr>`).join('')}</table></div>`, { meta: advanced ? `<span class="badge gold">${advanced}</span>` : 'TrueGold skills, custom effects' })}
  </div>`;
  mountOcrPanel($('[data-ocr-mount]', el), ref);
  });
  refreshSide(key);
}
// One player. Under each number is what it works out to in the other format, then this player's own
// tier. With player details open, a second row has their limits, under the same columns.
function troopRow(key, i) {
  const s = sideAt(key);
  const H = heroes();
  const P = rowPath(key, i);
  const ratioMode = s.entryMode === 'ratio';
  const j = i >= 0 ? s.joiners[i] : null;
  const who = i < 0 ? 'Leader' : esc(j.player || `Joiner ${i + 1}`);
  const heroOpts = [['', '— none —'], ...Object.keys(H).filter(h => genOk(H[h])).sort().map(h => [h, `${h} — ${firstEff(H[h])}`])];
  // Tier each player sends per type ('' = the side's default tier from the Troop stats table).
  const tierPath = i < 0 ? `${key}.leaderTiers` : `${key}.joiners.${i}.tiers`;
  const tierSel = t => tierPicker(`${tierPath}.${t}`, getPath(`${tierPath}.${t}`) || '', { def: s.tiers[t], key, title: `${TYPE_NAMES[t]} this player sends` });
  // Shown with the player details, or whenever this player has their own tier (it changes results).
  const tiersShown = s.showAvail || TYPES.some(t => getPath(`${tierPath}.${t}`));
  const alt = (part, cls = 'alt') => `<span class="${cls}" data-alt="${key}.${i}.${part}"></span>`;
  const row = `<tr class="player" ${i < 0 ? '' : `data-jrow="${key}.${i}"`}><td class="lead muted">${i < 0 ? '' : i + 1}</td>
      ${i < 0 ? '<td colspan="3" class="lead"><b>Leader</b></td>' : `<td><input type="text" data-bind="${key}.joiners.${i}.player" value="${esc(j.player)}" placeholder="name" aria-label="Joiner ${i + 1} name"></td>
      <td><select data-bind="${key}.joiners.${i}.hero" data-rerender="${key}" aria-label="${who} first hero">${opts(withCurrent(heroOpts, j.hero, H), j.hero)}</select>
        <span class="alt"><span data-jstatus="${key}.${i}"></span> <span data-jcut="${key}.${i}" class="badge warn" hidden></span></span></td>
      <td><select data-bind="${key}.joiners.${i}.level" data-num aria-label="${who} first skill level">${opts([0, 1, 2, 3, 4, 5].map(l => [l, l]), j.level)}</select></td>`}
      ${TYPES.map(t => `<td class="num">${numIn(`${ratioMode ? P.ratio : P.troops}.${t}`, `aria-label="${who} ${TYPE_NAMES[t]}${ratioMode ? ' %' : ''}"`)}${alt(t)}${tiersShown ? tierSel(t) : ''}</td>`).join('')}
      <td class="num">${ratioMode ? `${numIn(P.march, `aria-label="${who} march"`)}${alt('march')}` : alt('march', 'calc')}</td>
      <td>${i < 0 ? '' : `<button class="icon danger" data-act="rmjoiner" data-key="${key}" data-i="${i}" title="Remove" aria-label="Remove ${who}">✕</button>`}</td></tr>`;
  if (!s.showAvail) return row;
  const owned = (getPath(P.avail) || {}).heroes || [];
  const combat = Object.keys(H).filter(h => genOk(H[h]) && !isNoop(H[h])).sort();
  return `${row}<tr class="limits"><td></td><td colspan="3"><span class="lead">Most they can send</span>
      ${i >= 0 ? `<details class="heropick" ${keepOpen(`${key}.${i}.heroes`)}><summary data-hsum="${key}.${i}">Heroes they can bring: ${owned.length ? esc(owned.join(', ')) : j.hero ? `${esc(j.hero)} (picked)` : 'none'}</summary>
        <div class="herogrid">${combat.map(h => `<label class="chk t-${H[h].cls}"><input type="checkbox" data-hero-toggle="${key}.${i}" value="${esc(h)}" ${owned.includes(h) ? 'checked' : ''}> ${esc(h)}</label>`).join('')}</div></details>` : ''}</td>
      ${TYPES.map(t => `<td class="num">${numIn(`${P.avail}.max.${t}`, `placeholder="as sent" aria-label="Most ${TYPE_NAMES[t]} for ${who}"`)}</td>`).join('')}
      <td class="num">${numIn(`${P.avail}.march`, `placeholder="as sent" aria-label="Largest march for ${who}"`)}</td><td></td></tr>`;
}

function refreshHints(key) {
  const s = sideAt(key);
  const el = sideRoot(key);
  const ratioMode = s.entryMode === 'ratio';
  [-1, ...s.joiners.map((_, i) => i)].forEach(i => {
    const at = part => $(`[data-alt="${key}.${i}.${part}"]`, el);
    if (!at('march')) return;
    const tr = getPath(rowPath(key, i).troops) || {};
    const n = { inf: +tr.inf || 0, cav: +tr.cav || 0, arc: +tr.arc || 0 }, total = sum(n);
    const r = getPath(rowPath(key, i).ratio) || {}, added = (+r.inf || 0) + (+r.cav || 0) + (+r.arc || 0);
    const { ratio } = troopsToRatio(n);
    for (const t of TYPES) at(t).textContent = !total ? '' : ratioMode ? formatQty(n[t]) || '0' : `${ratio[t]}%`;
    const off = ratioMode && total && added && Math.abs(added - 100) > 0.05;
    at('march').textContent = !ratioMode ? formatQty(total) || '0' : off ? `${+added.toFixed(1)}% total` : '';
    at('march').classList.toggle('warn', !!off);
    at('march').title = off ? 'The ratio doesn\'t add up to 100%, so it\'s scaled' : '';
  });
}

function swapEntry(key) {
  const s = sideAt(key);
  if (s.entryMode !== 'ratio') {
    // Seed ratio + march from the current counts so nothing changes.
    [-1, ...s.joiners.map((_, i) => i)].forEach(i => {
      const P = rowPath(key, i);
      const { ratio, march } = troopsToRatio(getPath(P.troops));
      setPath(P.ratio, ratio); setPath(P.march, march);
    });
    s.entryMode = 'ratio';
  } else s.entryMode = 'counts';
  save(); renderSide(key);
}

// ---------- pets and buffs ----------
const petEffect = (s, id) => {
  const p = PETS[id], v = petValue(s, id);
  if (p.stat) return `${p.kind === 'own' ? 'Your' : 'Enemy'} ${STAT_NAMES[p.stat]} ${v ? `${p.kind === 'own' ? '+' : '−'}${v}%` : p.kind === 'own' ? 'up' : 'down'}`;
  const plus = v ? `+${formatQty(v)}` : 'up';
  return p.kind === 'march' ? `Leader's largest march ${plus}${s.leaderAvail?.march ? '' : ' <span class="muted">(searches only, needs a march limit in player details)</span>'}`
    : `Rally capacity ${plus}${+s.cap > 0 ? '' : ' <span class="muted">(needs a Capacity above)</span>'}`;
};
// Pets up to the chosen generation. One that's already on stays listed and keeps counting, the
// same as heroes above the server generation. Great Moose only helps a rally.
const petsShown = (s, role) => Object.keys(PETS).filter(id => (PETS[id].kind !== 'rallyCap' || role === 'rally')
  && (!s.petGen || PETS[id].gen <= s.petGen || petValue(s, id)));
function petCard(key) {
  const s = sideAt(key), role = roleOfKey(key);
  const shown = petsShown(s, role);
  const late = p => s.petGen && p.gen > s.petGen;
  const boxes = (path, label) => STAT_KEYS.map(k => `<td class="num">${numIn(`${key}.${path}.${k}`, `placeholder="0" aria-label="${label} ${STAT_NAMES[k]} %"`)}</td>`).join('');
  const totals = kind => STAT_KEYS.map(k => `<td class="num" data-boost="${key}.${kind}.${k}"></td>`).join('');
  return panel(`${key}.pets`, 'Pets and buffs', `<div class="actionbar"><label>Pet generation <select data-bind="${key}.petGen" data-num data-rerender="${key}">${opts([[0, 'All'], ...Array.from({ length: MAX_PET_GEN - 1 }, (_, i) => [i + 2, `Up to Gen ${i + 2}`])], s.petGen || 0)}</select></label>
      ${help('pets', 'Set the skill level of each pet that\'s active in this fight, and leave the others Off. Only the leader\'s pets count (an assumption).\n\nPets without a combat skill aren\'t listed. The Attack and Defense a pet gives for its level are already in your stats.')}</div>
      <div class="tablewrap"><table class="fixed fit pets">
        <tr><th>Pet</th><th class="w-lvl">Skill level</th><th>Effect</th></tr>
        ${shown.map(id => { const p = PETS[id]; return `<tr>
          <td>${p.name} <span class="${late(p) ? 'badge warn' : 'muted'} nowrap">Gen ${p.gen}${late(p) ? ', newer' : ''}</span></td>
          <td><select data-bind="${key}.pets.${id}" data-num data-rerender="${key}" aria-label="${p.name} skill level">${opts([[0, 'Off'], ...p.values.map((_, i) => [i + 1, i + 1])], Math.min(p.values.length, +s.pets?.[id] || 0))}</select></td>
          <td>${petEffect({ ...s, role }, id)}</td></tr>`; }).join('')}
      </table></div>
      <h3>Buffs ${help('buffs', 'Extra boosts for this fight, such as gem buffs, minister appointments or an enemy debuff you use. Only the leader\'s count.\n\nBoosts to the same stat add together, then raise it once: a 20% boost on 500% gives 500 × 1.2 + 20 = 620%. The totals include pets, territory and any widget skills added here.')}</h3>
      <div class="tablewrap"><table class="fixed">
        <tr><th class="w-boost"></th>${STAT_KEYS.map(k => `<th class="num">${STAT_NAMES[k]} %</th>`).join('')}</tr>
        <tr><td>Your other boosts</td>${boxes('buffs', 'Your other boosts:')}</tr>
        <tr class="total"><td>Total boost</td>${totals('own')}</tr>
        <tr><td>Other enemy debuffs</td>${boxes('debuffs', 'Other enemy debuffs:')}</tr>
        <tr class="total"><td>Total debuff</td>${totals('enemy')}</tr>
      </table></div>`, { meta: `<span data-petmeta="${key}"></span>` });
}
// The parts that change while typing. The panel can be closed, so its heading says what's on, and
// anything a report may already include is flagged next to the stats.
function refreshPets(key, s, el) {
  const b = boosts(s);
  for (const kind of ['own', 'enemy']) for (const k of STAT_KEYS) $(`[data-boost="${key}.${kind}.${k}"]`, el).textContent = `${fmt(b[kind][k], 1)}%`;
  const typed = (o, sign, who) => STAT_KEYS.filter(k => +o?.[k] > 0).map(k => `${who}${STAT_NAMES[k]} ${sign}${+o[k]}%`);
  const on = [...petsShown(s, s.role).filter(id => petValue(s, id)).map(id => `${PETS[id].name} ${Math.min(PETS[id].values.length, +s.pets[id])}`), ...typed(s.buffs, '+', ''), ...typed(s.debuffs, '−', 'enemy ')];
  $(`[data-petmeta="${key}"]`, el).innerHTML = on.length ? `<span class="badge gold">${esc(on.join(', '))}</span>` : 'None on';
  const report = s.statMode !== 'build';
  $(`[data-boostnote="${key}"]`, el).innerHTML = [
    report && s.territory ? 'Alliance territory adds 10% to these report totals. Untick it if the report is from a garrison in your territory, because that already includes it.' : '',
    report && hasPetsOrBuffs(s) ? 'Pets and buffs are added to these report totals. Turn off any that were active in that battle.' : '',
  ].map(warnBox).join('');
}

function heroStatsCard(key) {
  const s = sideAt(key);
  const lead = leaderHeroes(s);
  const ph = (t, h, k) => { const d = HERO_STATS[h]; if (!d) return '0'; return k === 'exp' ? d.exp : gearDefault(s, t, h)[k === 'exclLet' ? 'let' : 'hp']; };
  const star = (n, text) => [0, 1, 2, 3, 4, 5].map(v => [v, v ? `${v}★, +${n * v}% ${text}` : 'Not owned']);
  return section('Hero stats and gear', `<div class="tablewrap"><table class="fixed">
      <tr><th class="w-tier">From the hero</th>${TYPES.map(t => `<th class="num">${tname(t)}${lead[t] ? ` <span class="muted">${esc(lead[t])}</span>` : ''}</th>`).join('')}</tr>
      ${[['exp', 'Attack and Defense %'], ['exclLet', 'Widget Lethality %'], ['exclHp', 'Widget Health %']].map(([k, label]) => `<tr><td>${label}</td>${TYPES.map(t => { const h = lead[t]; return `<td class="num">${h ? numIn(`${key}.heroOver.${pathKey(h)}.${k}`, `placeholder="${ph(t, h, k)}" aria-label="${esc(h)} ${label}"`) : ''}</td>`; }).join('')}</tr>`).join('')}
      <tr><th>From gear</th><th></th><th></th><th></th></tr>
      ${STAT_KEYS.map(k => `<tr><td>${STAT_NAMES[k]} %</td>${TYPES.map(t => `<td class="num">${numIn(`${key}.heroGear.${t}.${k}`, `placeholder="0" aria-label="${TYPE_NAMES[t]} gear ${STAT_NAMES[k]} %"`)}</td>`).join('')}</tr>`).join('')}
    </table></div>`, {
    info: help('hero stats and gear', 'Each leader adds these bonuses to its own troop type. Grey numbers are used unless you type your hero\'s real ones: the max-star Expedition %, and an estimate for the widget level (only level 10 is published). Hero gear stays with the troop type when you change heroes.\n\nHelga and Amadeus boost all your troops as long as you own them, even when they aren\'t leading.'),
    tools: `<label>Helga <select data-bind="${key}.passives.helga" data-num>${opts(star(2, 'Atk, Def'), s.passives.helga)}</select></label>
      <label>Amadeus <select data-bind="${key}.passives.amadeus" data-num>${opts(star(3, 'Let, HP'), s.passives.amadeus)}</select></label>`,
  });
}

export function refreshSide(key) {
  const el = sideRoot(key);
  if (!el || !$(`[data-summary="${key}"]`, el)) return;
  const s = fightSide(sideAt(key), roleOfKey(key));
  const pt = perTroopStats(s);
  const tierText = t => (Object.keys(pt[t].mix).length > 1 || !pt[t].mix[canonTier(s.tiers[t])] ? Object.entries(pt[t].mix).sort((a, b) => b[1] - a[1]).map(([tier, f]) => `${tierLabel(tier)} ${fmt(f * 100, 0)}%`).join(', ') : tierLabel(s.tiers[t]));
  refreshHints(key);
  const m = marchTroops(s);
  const n = m.n;
  for (const t of TYPES) $(`[data-total="${key}.${t}"]`, el).textContent = fmt(n[t]);
  $(`[data-total="${key}.all"]`, el).textContent = fmt(sum(n));
  // The list of incoming rallies, if this is one of several.
  const inList = $(`[data-sum="${key}"]`);
  if (inList) { inList.textContent = fmt(sum(n)); $(`[data-trio="${key}"]`).textContent = trioNames(s); }
  $(`[data-over="${key}"]`, el).innerHTML = m.rejected > 0 ? warnBox(`${fmt(m.rejected)} troops are over the capacity of ${fmt(m.cap)}, so they don't march.`) : '';
  s.joiners.forEach((j, i) => {
    const c = $(`[data-jcut="${key}.${i}"]`, el); if (!c) return;
    const want = TYPES.reduce((a, t) => a + (+j.troops?.[t] || 0), 0), got = sum(m.accepted[i + 1]);
    c.hidden = !(want > got);
    c.textContent = got === 0 ? 'Doesn\'t march: capacity full' : `Cut to ${fmt(got)}`;
  });
  refreshPets(key, s, el);
  if (s.statMode === 'build') {
    const eff = effectiveStats(s);
    for (const t of TYPES) for (const k of STAT_KEYS) { const c = $(`[data-eff="${key}.${t}.${k}"]`, el); if (c) c.textContent = fmt(eff[t][k], 2) + '%'; }
  }

  const H = heroes();
  const sk = buildSkills(s, H);
  const countedIdx = new Set(countedJoiners(s.joiners).map(j => j._i));
  const chanceHeroes = new Set(sk.chance.map(c => c.hero));
  const seenChance = new Set();
  s.joiners.forEach((j, i) => {
    const row = $(`[data-jrow="${key}.${i}"]`, el);
    const st = $(`[data-jstatus="${key}.${i}"]`, el);
    if (!row) return;
    const counted = countedIdx.has(i);
    row.classList.toggle('counted', counted);
    let badge = 'Troops only';
    const hj = getHero(H, j.hero);
    if (counted && hj && isNoop(hj)) badge = `<span class="badge warn">Takes a slot with no effect: ${H[j.hero] ? 'not a combat skill' : 'unknown hero'}</span>`;
    else if (counted && H[j.hero]) {
      const isChance = rollsOnce(H[j.hero].skills?.[0]);
      const dup = isChance && seenChance.has(j.hero);
      if (isChance) seenChance.add(j.hero);
      badge = dup ? '<span class="badge warn">No effect: the same chance skill already counts</span>'
        : `<span class="badge gold">Counts:</span> ${esc(firstEff(H[j.hero], j.level))}`;
    } else if (j.hero && !(+j.level)) badge = 'Troops only (skill level 0)';
    st.innerHTML = badge;
  });

  const ops = expectedOps(sk);
  const fam = familyValues(ops);
  $(`[data-summary="${key}"]`, el).innerHTML = panel(`${key}.skillmod`, 'Strength', `<div class="tablewrap"><table class="fixed">
      <tr><th class="w-type">Type</th><th>Tier</th><th class="num">Attack per troop</th><th class="num">Defense per troop</th></tr>
      ${TYPES.map(t => `<tr><td>${tname(t)}</td><td>${tierText(t)}</td><td class="num">${fmt(pt[t].att, 1)}</td><td class="num">${fmt(pt[t].def, 1)}</td></tr>`).join('')}</table></div>
    <h3>Skills</h3>${famTable(fam)}
    <h3>Effects by code</h3><div class="tablewrap"><table class="small">${Object.entries(ops).filter(([, v]) => v).sort().map(([op, v]) => `<tr><td>${opName(op)}</td><td class="num">${fmt(v, 1)}%</td></tr>`).join('') || '<tr><td class="muted">No skills</td></tr>'}</table></div>`, { meta: `Skills: attack ×${(fam.DamageUp * fam.OppDefenseDown).toFixed(2)}, defense ×${(fam.OppDamageDown * fam.DefenseUp).toFixed(2)}` });
}

// For bindTierPickers() in app.js: `path` is the tier's path, `key` its side's key.
export function tierChanged(path, id, key) {
  if (!setPath(path, id)) return;
  save();
  renderSide(key);
}

// ---------- copy from another setup ----------
// Chosen source for each destination: { id, rev }. rev is the other job's revision shown in the
// preview (null for this job's own sides), so a copy is never made from data that wasn't shown.
const copySource = {};
const destId = key => sideRef(key).sideId;

function copyCard(key) {
  const own = `${JOB}:${destId(key)}`;
  const { list, error } = copySources();
  const sources = list.filter(x => x.id !== own);
  const chosen = copySource[destId(key)];
  const pick = chosen && sources.find(x => x.id === chosen.id);
  if (pick) chosen.rev = pick.rev;
  return panel(`${key}.copy`, 'Copy a setup', `${error ? warnBox(`The ${JOB_NAMES[OTHER_JOB]} setups can't be read: ${error}.`) : ''}
      <div class="actionbar"><label>From <select data-copysrc="${key}">${opts([['', 'choose…'], ...sources.map(x => [x.id, `${JOB_NAMES[x.job]}: ${x.label}`])], pick ? pick.id : '')}</select></label></div>
      ${pick ? `${copyPreview(pick.side, sideAt(key))}
      <div class="row">
        <button data-act="copyaccount" data-key="${key}">Copy stats only</button>
        <button data-act="copysetup" data-key="${key}">Copy everything</button>
        ${help('copying', `Stats only: default tiers, bonuses, hero stats, gear, owned heroes, pets and buffs.\nEverything: also leaders, joiners and troops.\n\nThe territory setting stays the same${pick.role !== roleOfKey(key) ? ', and so does the capacity' : ''}. The setup you copy from never changes.`)}
      </div>` : ''}`, { meta: 'From another rally or garrison' });
}

function copyPreview(from, to) {
  const cell = (t, k) => {
    const a = to.stats[t][k], b = from.stats[t][k];
    return `<td class="num">${esc(b)}${String(a) !== String(b) ? `<div class="small muted">now ${esc(a === '' ? 'blank' : a)}</div>` : ''}</td>`;
  };
  return `<div class="tablewrap"><table class="small">
      <tr><th>Will become</th>${STAT_KEYS.map(k => `<th class="num">${STAT_NAMES[k]} %</th>`).join('')}</tr>
      ${TYPES.map(t => `<tr><td>${tname(t)}</td>${STAT_KEYS.map(k => cell(t, k)).join('')}</tr>`).join('')}
    </table></div>`;
}

export function chooseCopySource(key, id) {
  copySource[destId(key)] = id ? { id, rev: null } : undefined;
  renderSide(key);
}

function copyInto(key, whole) {
  const chosen = copySource[destId(key)];
  const find = () => chosen && copySources().list.find(x => x.id === chosen.id);
  const moved = src => !src || src.rev !== chosen.rev;
  const tellMoved = src => { toast(src ? 'That setup has changed in the other window. The preview now shows the new values. Check them and copy again.' : 'That setup can\'t be found any more. Choose another one.'); renderSide(key); };
  const src = find();
  if (moved(src)) { tellMoved(src); return; }
  const role = roleOfKey(key), otherRole = src.role !== role, from = src.side;
  const notes = [];
  if (from.statMode !== 'build') notes.push('These are battle-report totals, so they include the source\'s own leader heroes. If the leaders differ, the totals will be off.');
  if (otherRole && !widgetsAdded(from) && activeWidgets({ ...from, role: src.role }).length) notes.push('The totals include a widget skill that doesn\'t work in the other role.');
  const next = whole ? copySetup(from, sideAt(key), role) : copyAccount(from, sideAt(key));
  if (whole && presetWarning(next, role)) notes.push(presetWarning(next, role));
  if (!confirm([`Replace ${whole ? 'the whole setup' : 'the account stats'} of "${sideLabel(key)}" with "${src.label}" (${JOB_NAMES[src.job]})?`, ...notes].join('\n\n'))) return;
  const still = find(); // it may have changed while the question was open
  if (moved(still)) { tellMoved(still); return; }
  setSide(key, next);
  save();
  renderSide(key);
  toast(`Copied from ${src.label}`);
}

// ---------- actions ----------
const blankJoiner = () => ({ player: '', hero: '', level: 5, troops: { inf: 0, cav: 0, arc: 0 } });
const change = (key, fn) => { fn(sideAt(key)); save(); renderSide(key); };
registerActions({
  swapentry: ({ key }) => swapEntry(key),
  toggleavail: ({ key }) => change(key, s => { s.showAvail = !s.showAvail; }),
  addjoiner: ({ key }) => change(key, s => s.joiners.push(blankJoiner())),
  addjoiners4: ({ key }) => change(key, s => { for (let i = 0; i < 4; i++) s.joiners.push(blankJoiner()); }),
  rmjoiner: ({ key, i }) => change(key, s => s.joiners.splice(+i, 1)),
  copyaccount: ({ key }) => copyInto(key, false),
  copysetup: ({ key }) => copyInto(key, true),
});
