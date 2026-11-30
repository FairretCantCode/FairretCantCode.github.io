// Side editor for any side: my rally, target garrison, my garrison, or one incoming rally.
// `key` is the side's path in state (state.js sideKey), for example 'rally.mine' or
// 'garrison.threats.0.side'. Moved from app.js with few changes: renderSide, troopRow (with
// tierSel), refreshHints, swapEntry, heroStatsCard, refreshSide.
import { TYPES, TYPE_NAMES, OPS, OP_CODES, STAT_KEYS, STAT_NAMES, tierLabel, canonTier } from '../db.js';
import { HERO_STATS, describeSkill, getHero, isNoop } from '../heroes-data.js';
import {
  perTroopStats, buildSkills, expectedOps, familyValues, countedJoiners,
  effectiveStats, heroContribution, leaderHeroes, marchTroops,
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
  help, panel, keepOpen, keepFocus, registerActions, toast,
} from './dom.js';
import { JOB, OTHER_JOB, JOB_NAMES } from '../job.js';
import { tierPicker, tgSkillToggle, widgetSelect, widgetLine, widgetReportToggle, gearDefault } from '../ui-troops.js';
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
  el.innerHTML = `
  <div class="grid">
    <div class="card wide">
      <div class="actionbar"><h2>Fill in from screenshots</h2>${help('reading screenshots', 'Use the report page with troops and Stat Bonuses, the Hero Comparison page, or both. Images are read on this device and never uploaded. You check the values before anything changes.')}</div>
      <div data-ocr-mount="${ref.mode}:${ref.sideId}"></div>
    </div>

    <div class="card wide">
      <div class="actionbar" style="margin-bottom:10px"><h2>Troop stats</h2>
        <div class="segmented" role="radiogroup" aria-label="What these bonuses include">
          <label><input type="radio" name="${key}-mode" data-bind="${key}.statMode" value="report" data-rerender="${key}" ${s.statMode !== 'build' ? 'checked' : ''}>Report totals</label>
          <label><input type="radio" name="${key}-mode" data-bind="${key}.statMode" value="build" data-rerender="${key}" ${s.statMode === 'build' ? 'checked' : ''}>Account only</label>
        </div>
        ${help('stat bonuses', `Report totals: copied from a battle report, so hero stats and gear are already included.\nAccount only: your own bonuses. Leader hero stats and gear are added for you.\n\nThe leader's bonuses apply to every troop in the ${isTarget ? 'garrison' : 'rally'}. Default tier is used for any player without their own tier.`)}
      </div>
      <div class="tablewrap"><table>
        <tr><th>Type</th><th>Default tier</th>${STAT_KEYS.map(k => `<th class="num">${STAT_NAMES[k]} %</th>`).join('')}<th class="num">Att / troop</th><th class="num">Def / troop</th></tr>
        ${TYPES.map(t => `<tr>
          <td>${tname(t)}</td>
          <td>${tierPicker(`${key}.tiers.${t}`, s.tiers[t], { key, title: `${TYPE_NAMES[t]} default` })}</td>
          ${STAT_KEYS.map(k => `<td class="num">${numIn(`${key}.stats.${t}.${k}`, `aria-label="${TYPE_NAMES[t]} ${STAT_NAMES[k]} %"`)}</td>`).join('')}
          <td class="num" data-pt="${key}.${t}.att"></td>
          <td class="num" data-pt="${key}.${t}.def"></td>
        </tr>${s.statMode === 'build' ? `<tr class="small muted"><td></td><td>with heroes</td>${STAT_KEYS.map(k => `<td class="num" data-eff="${key}.${t}.${k}"></td>`).join('')}<td colspan="2"></td></tr>` : ''}`).join('')}
      </table></div>
      ${isTarget ? `<label class="chk" style="margin-top:10px"><input type="checkbox" data-bind="${key}.territory" ${s.territory ? 'checked' : ''}> In alliance territory (+10% Attack and Defense)</label>` : ''}
    </div>

    ${s.statMode === 'build' ? heroStatsCard(key) : ''}

    <div class="card wide">
      <div class="actionbar" style="margin-bottom:10px"><h2>Leader heroes</h2>
        ${help('leader heroes', `Leaders add their Expedition skills. Legendary heroes use all three, and epic heroes use the first one.${isTarget ? '\n\nEnter the active garrison leader. A higher-power player who joins replaces the leader, and the app doesn\'t check for this.' : ''}`)}
        <span class="spacer"></span>
        <label>Preset <select data-bind="${key}.leaderPreset" data-rerender="${key}">${opts(presetOptions(roleOfKey(key), s.leaderPreset, { maxGen: job().maxGen, heroes: H }), s.leaderPreset)}</select></label>
      </div>
      ${warnBox(presetWarning(s, roleOfKey(key)))}
      ${noPreset ? `<div class="tablewrap"><table>
        <tr><th>Type</th><th>Hero</th><th>Skill levels</th><th>Widget level</th></tr>
        ${TYPES.map(t => { const L = s.leaders[t]; const h = H[L.hero]; const n = h ? (h.rarity === 'epic' ? 1 : h.skills.length) : 0; return `<tr>
          <td>${tname(t)}</td>
          <td><select data-bind="${key}.leaders.${t}.hero" data-rerender="${key}" aria-label="${TYPE_NAMES[t]} leader">${opts(withCurrent(leaderOpts(t), L.hero, H), L.hero)}</select></td>
          <td class="nowrap">${[0, 1, 2].map(k => k < n ? `<select data-bind="${key}.leaders.${t}.lv.${k}" data-num data-rerender="${key}" aria-label="${TYPE_NAMES[t]} skill ${k + 1} level" title="${esc(h.skills[k].name)}">${opts([0, 1, 2, 3, 4, 5].map(l => [l, l]), L.lv[k])}</select>` : '').join(' ')}</td>
          <td>${widgetSelect(key, t, s, h)}</td></tr>`; }).join('')}
      </table></div>
      ${widgetReportToggle(key, s)}
      ${TYPES.some(t => H[s.leaders[t].hero]) ? `<details ${keepOpen(`${key}.skills`)}><summary>What these skills do</summary><dl class="details-list small">${TYPES.map(skillText).join('')}</dl></details>` : ''}`
    : '<p class="muted">This preset sets all three heroes, their skills and level-10 widgets.</p>'}
    </div>

    <div class="card wide">
      <div class="actionbar" style="margin-bottom:10px"><h2>Troops and joiners</h2>
        ${help('troops and joiners', 'Troops: the leader fills the capacity first, then joiners in order. Anything over the capacity is cut off.\n\nJoiners: only the four with the highest first-skill level add a skill. If there\'s a tie, the first in the list counts. Copies of the same chance skill don\'t stack. A joiner\'s own stats and gear never count.')}
        <span class="spacer"></span>
        <label>Capacity ${numIn(`${key}.cap`, 'placeholder="none" style="width:90px"')}</label>
        <button class="ghost" data-act="swapentry" data-key="${key}" title="Switch how troops are entered. The other format is shown under each row.">⇄ ${ratioMode ? 'Ratio and march' : 'Troop counts'}</button>
        <button class="ghost" data-act="toggleavail" data-key="${key}" aria-pressed="${!!s.showAvail}" title="Each player's own tiers, and the limits and heroes that searches may use">${s.showAvail ? 'Hide' : 'Show'} player details</button>
      </div>
      <div class="tablewrap"><table>
        <tr><th>#</th><th>Player</th><th>First hero</th><th class="num">Skill</th>
          ${ratioMode ? `<th class="num t-inf">Infantry %</th><th class="num t-cav">Cavalry %</th><th class="num t-arc">Archer %</th><th class="num">March</th>` : `<th class="num t-inf">Infantry</th><th class="num t-cav">Cavalry</th><th class="num t-arc">Archer</th><th></th>`}
          <th>Effect</th><th></th></tr>
        ${troopRow(key, -1)}
        ${s.joiners.map((j, i) => troopRow(key, i)).join('')}
        <tr><td></td><td colspan="3"><b>Total</b></td>${TYPES.map(t => `<td class="num" data-total="${key}.${t}"></td>`).join('')}<td></td><td data-total="${key}.all" colspan="2"></td></tr>
      </table></div>
      <div class="row" style="margin-top:10px">
        <button data-act="addjoiner" data-key="${key}">+ Joiner</button>
        <button class="ghost" data-act="addjoiners4" data-key="${key}">+ 4 joiners</button>
      </div>
    </div>

    ${copyCard(key)}
    ${panel(`${key}.advanced`, 'Advanced', `${tgSkillToggle(key, s)}
      <h3 style="margin-top:14px">Custom skill effects</h3>
      <p class="small muted">Added on top of the leaders and their widgets.</p>
      <div class="tablewrap"><table class="small">${OP_CODES.map(op => `<tr><td>${opName(op)}</td><td class="num">${numIn(`${key}.leaderOps.${op}`, 'placeholder="0"')}%</td></tr>`).join('')}</table></div>`, { meta: advanced ? `<span class="badge gold">${advanced}</span>` : '' })}
    <div class="wide" data-summary="${key}"></div>
  </div>`;
  mountOcrPanel($('[data-ocr-mount]', el), ref);
  });
  refreshSide(key);
}
function troopRow(key, i) {
  const s = sideAt(key);
  const H = heroes();
  const P = rowPath(key, i);
  const ratioMode = s.entryMode === 'ratio';
  const j = i >= 0 ? s.joiners[i] : null;
  const heroOpts = [['', '— none —'], ...Object.keys(H).filter(h => genOk(H[h])).sort().map(h => [h, `${h} — ${firstEff(H[h])}`])];
  const entry = ratioMode
    ? TYPES.map(t => `<td class="num">${numIn(`${P.ratio}.${t}`, 'placeholder="%" style="width:60px"')}</td>`).join('') + `<td class="num">${numIn(P.march)}</td>`
    : TYPES.map(t => `<td class="num">${numIn(`${P.troops}.${t}`)}</td>`).join('') + '<td></td>';
  const head = i < 0
    ? `<tr><td>★</td><td><b>Leader</b></td><td></td><td></td>`
    : `<tr data-jrow="${key}.${i}"><td>${i + 1}</td>
      <td><input type="text" data-bind="${key}.joiners.${i}.player" value="${esc(j.player)}" placeholder="name"></td>
      <td><select class="heropickone" data-bind="${key}.joiners.${i}.hero" data-rerender="${key}">${opts(withCurrent(heroOpts, j.hero, H), j.hero)}</select></td>
      <td class="num"><select data-bind="${key}.joiners.${i}.level" data-num>${opts([0, 1, 2, 3, 4, 5].map(l => [l, l]), j.level)}</select></td>`;
  const tail = i < 0 ? '<td></td><td></td></tr>'
    : `<td class="small"><span data-jstatus="${key}.${i}"></span> <span data-jcut="${key}.${i}" class="badge warn" hidden></span></td>
      <td><button class="icon danger" data-act="rmjoiner" data-key="${key}" data-i="${i}" title="Remove">✕</button></td></tr>`;
  // Tier each player sends per type ('' = the side's default tier from the Troop stats table).
  const tierPath = i < 0 ? `${key}.leaderTiers` : `${key}.joiners.${i}.tiers`;
  const tierSel = t => tierPicker(`${tierPath}.${t}`, getPath(`${tierPath}.${t}`) || '', { def: s.tiers[t], key, title: `${TYPE_NAMES[t]} this player sends` });
  // Shown with the player details, or whenever this player has their own tier (it changes results).
  const tiersShown = s.showAvail || TYPES.some(t => getPath(`${tierPath}.${t}`));
  const hint = `<tr class="hintrow"><td></td><td colspan="3" class="small muted" data-hint="${key}.${i}"></td>${TYPES.map(t => `<td class="num">${tiersShown ? tierSel(t) : ''}</td>`).join('')}<td></td><td colspan="2"></td></tr>`;
  let avail = '';
  if (s.showAvail) {
    const av = getPath(P.avail) || {};
    const owned = av.heroes || [];
    const combat = Object.keys(H).filter(h => genOk(H[h]) && !isNoop(H[h])).sort();
    avail = `<tr class="availrow"><td></td><td colspan="9" class="small">
      <b>Search limits</b>
      ${TYPES.map(t => `<label class="t-${t}">Max ${TYPE_NAMES[t]} ${numIn(`${P.avail}.max.${t}`, 'placeholder="as sent" style="width:76px"')}</label>`).join(' ')}
      <label>March ${numIn(`${P.avail}.march`, 'placeholder="as sent" style="width:76px"')}</label>
      ${i >= 0 ? `<details class="heropick"><summary data-hsum="${key}.${i}">Heroes they can bring: ${owned.length ? esc(owned.join(', ')) : `<span class="muted">${j.hero ? esc(j.hero) + ' (picked)' : 'none'}</span>`}</summary>
        <div class="herogrid">${combat.map(h => `<label class="chk t-${H[h].cls}"><input type="checkbox" data-hero-toggle="${key}.${i}" value="${esc(h)}" ${owned.includes(h) ? 'checked' : ''}> ${esc(h)}</label>`).join('')}</div></details>` : ''}
    </td></tr>`;
  }
  return head + entry + tail + hint + avail;
}

function refreshHints(key) {
  const s = sideAt(key);
  const el = sideRoot(key);
  const ratioMode = s.entryMode === 'ratio';
  [-1, ...s.joiners.map((_, i) => i)].forEach(i => {
    const c = $(`[data-hint="${key}.${i}"]`, el); if (!c) return;
    const tr = getPath(rowPath(key, i).troops) || {};
    const n = { inf: +tr.inf || 0, cav: +tr.cav || 0, arc: +tr.arc || 0 };
    if (!sum(n)) { c.textContent = ''; return; }
    if (ratioMode) {
      const r = getPath(rowPath(key, i).ratio) || {};
      const rs = (+r.inf || 0) + (+r.cav || 0) + (+r.arc || 0);
      c.textContent = `= ${TYPES.map(t => formatQty(n[t]) || '0').join(' / ')}${rs && Math.abs(rs - 100) > 0.05 ? `  (ratios add to ${+rs.toFixed(1)}%, scaled to 100)` : ''}`;
    } else {
      const { ratio } = troopsToRatio(n);
      c.textContent = `= ${ratio.inf}% / ${ratio.cav}% / ${ratio.arc}% · march ${formatQty(sum(n))}`;
    }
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

function heroStatsCard(key) {
  const s = sideAt(key);
  const lead = leaderHeroes(s);
  const ph = (t, h, k) => { const d = HERO_STATS[h]; if (!d) return '0'; return k === 'exp' ? d.exp : gearDefault(s, t, h)[k === 'exclLet' ? 'let' : 'hp']; };
  return `<div class="card wide">
    <h2>Hero stats and gear ${help('hero stats and gear', 'Each leader adds these bonuses to its own troop type. Grey numbers are used unless you type your hero\'s real ones: the max-star Expedition %, and an estimate for the widget level (only level 10 is published). Hero gear stays with the troop type when you change heroes.')}</h2>
    <div class="tablewrap"><table class="small">
      <tr><th>Type</th><th>Hero</th><th class="num">Expedition Attack/Defense %</th><th class="num">Widget Lethality %</th><th class="num">Widget Health %</th>
        ${STAT_KEYS.map(k => `<th class="num">Gear ${STAT_NAMES[k]} %</th>`).join('')}<th class="num">Adds ${STAT_KEYS.map(k => STAT_NAMES[k]).join(' / ')}</th></tr>
      ${TYPES.map(t => { const h = lead[t]; return `<tr><td>${tname(t)}</td><td>${h ? esc(h) : '<span class="muted">none</span>'}</td>
        ${['exp', 'exclLet', 'exclHp'].map(k => `<td class="num">${h ? numIn(`${key}.heroOver.${pathKey(h)}.${k}`, `placeholder="${ph(t, h, k)}"`) : ''}</td>`).join('')}
        ${STAT_KEYS.map(k => `<td class="num">${numIn(`${key}.heroGear.${t}.${k}`, 'placeholder="0"')}</td>`).join('')}
        <td class="num mono" data-hc="${key}.${t}"></td></tr>`; }).join('')}
    </table></div>
    <div class="row" style="margin-top:10px">Owned heroes ${help('owned heroes', 'Helga and Amadeus boost all your troops as long as you own them, even when they aren\'t leading.')}
      <label>Helga <select data-bind="${key}.passives.helga" data-num>${opts([0, 1, 2, 3, 4, 5].map(v => [v, v ? v + '★ (+' + 2 * v + '% Atk & Def)' : 'not owned']), s.passives.helga)}</select></label>
      <label>Amadeus <select data-bind="${key}.passives.amadeus" data-num>${opts([0, 1, 2, 3, 4, 5].map(v => [v, v ? v + '★ (+' + 3 * v + '% Let & HP)' : 'not owned']), s.passives.amadeus)}</select></label>
    </div>
  </div>`;
}

export function refreshSide(key) {
  const el = sideRoot(key);
  if (!el || !$(`[data-summary="${key}"]`, el)) return;
  const s = fightSide(sideAt(key), roleOfKey(key));
  const pt = perTroopStats(s);
  for (const t of TYPES) {
    const mixTxt = Object.keys(pt[t].mix).length > 1 || !pt[t].mix[canonTier(s.tiers[t])] ? Object.entries(pt[t].mix).sort((a, b) => b[1] - a[1]).map(([tier, f]) => `${tierLabel(tier)} ${fmt(f * 100, 0)}%`).join(' · ') : '';
    $(`[data-pt="${key}.${t}.att"]`, el).innerHTML = fmt(pt[t].att, 1) + (mixTxt ? `<div class="small muted">${mixTxt}</div>` : '');
    $(`[data-pt="${key}.${t}.def"]`, el).textContent = fmt(pt[t].def, 1);
  }
  refreshHints(key);
  const m = marchTroops(s);
  const n = m.n;
  for (const t of TYPES) $(`[data-total="${key}.${t}"]`, el).textContent = fmt(n[t]);
  $(`[data-total="${key}.all"]`, el).innerHTML = `<b class="mono">${fmt(sum(n))}</b>${m.cap !== Infinity ? ` / ${fmt(m.cap)} cap` : ''}${m.rejected > 0 ? ` <span class="badge bad">${fmt(m.rejected)} over cap, not marching</span>` : ''}`;
  s.joiners.forEach((j, i) => {
    const c = $(`[data-jcut="${key}.${i}"]`, el); if (!c) return;
    const want = TYPES.reduce((a, t) => a + (+j.troops?.[t] || 0), 0), got = sum(m.accepted[i + 1]);
    c.hidden = !(want > got);
    c.textContent = got === 0 ? 'rejected: capacity full' : `cut to ${fmt(got)}`;
  });
  if (s.statMode === 'build') {
    const eff = effectiveStats(s);
    for (const t of TYPES) for (const k of STAT_KEYS) { const c = $(`[data-eff="${key}.${t}.${k}"]`, el); if (c) c.textContent = fmt(eff[t][k], 2) + '%'; }
    const lead = leaderHeroes(s);
    for (const t of TYPES) { const c = $(`[data-hc="${key}.${t}"]`, el); if (c) { const h = heroContribution(s, t, lead[t]); c.textContent = STAT_KEYS.map(k => `+${fmt(h[k], 2)}`).join(' / '); } }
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
    let badge = '<span class="badge">troops only</span>';
    const hj = getHero(H, j.hero);
    if (counted && hj && isNoop(hj)) badge = `<span class="badge warn">counted, but ${H[j.hero] ? 'its first skill is non-combat' : 'unknown hero'}: no effect</span>`;
    else if (counted && H[j.hero]) {
      const isChance = H[j.hero].skills?.[0]?.chance != null;
      const dup = isChance && seenChance.has(j.hero);
      if (isChance) seenChance.add(j.hero);
      badge = dup ? '<span class="badge warn">duplicate chance skill: no effect</span>'
        : `<span class="badge gold">counted</span> <span class="muted">${esc(firstEff(H[j.hero], j.level))}</span>`;
    } else if (j.hero && !(+j.level)) badge = '<span class="badge">skill lvl 0</span>';
    st.innerHTML = badge;
  });

  const ops = expectedOps(sk);
  const fam = familyValues(ops);
  $(`[data-summary="${key}"]`, el).innerHTML = panel(`${key}.skillmod`, 'Skill strength', `
    ${famTable(fam)}
    <h3 style="margin-top:14px">Effects by code</h3><div class="tablewrap"><table class="small">${Object.entries(ops).filter(([, v]) => v).sort().map(([op, v]) => `<tr><td>${opName(op)}</td><td class="num">${fmt(v, 1)}%</td></tr>`).join('') || '<tr><td class="muted">No skills</td></tr>'}</table></div>`, { meta: `Attack ×${(fam.DamageUp * fam.OppDefenseDown).toFixed(2)} · Defense ×${(fam.OppDamageDown * fam.DefenseUp).toFixed(2)}` });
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
  return panel(`${key}.copy`, 'Copy from another setup', `${error ? warnBox(`The ${JOB_NAMES[OTHER_JOB]} setups can't be read: ${error}.`) : ''}
      <div class="row"><label>From <select data-copysrc="${key}">${opts([['', 'choose…'], ...sources.map(x => [x.id, `${JOB_NAMES[x.job]}: ${x.label}`])], pick ? pick.id : '')}</select></label></div>
      ${pick ? `${copyPreview(pick.side, sideAt(key))}
      <div class="row small">
        <button data-act="copyaccount" data-key="${key}">Copy stats only</button>
        <button data-act="copysetup" data-key="${key}">Copy everything</button>
        ${help('copying', `Stats only: default tiers, bonuses, hero stats, gear and owned heroes.\nEverything: also leaders, joiners and troops.\n\nThe territory setting stays the same${pick.role !== roleOfKey(key) ? ', and so does the capacity' : ''}. The setup you copy from never changes.`)}
      </div>` : ''}`);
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
  if (otherRole && from.widgetInReport) notes.push('The totals include a widget skill that doesn\'t work in the other role.');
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
