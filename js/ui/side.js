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
  keepFocus, registerActions, toast,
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
  el.innerHTML = `
  <div class="grid">
    <div class="card">
      <h2>${esc(sideLabel(key))}: battle report / scout</h2>
      <p class="muted small">Upload battle-report screenshots: the page with troops and Stat Bonuses, and/or the Hero Comparison page. They're read on your device. Nothing changes until you check the values and press Apply.</p>
      <div data-ocr-mount="${ref.mode}:${ref.sideId}"></div>
    </div>

    <div class="card">
      <h2>Leader heroes</h2>
      <p class="muted small">One hero per troop type. Here they add their <b>Expedition skills</b> to SkillMod. Their stats and gear are either already in your report totals or added under \"Leader hero stats &amp; gear\" (see Troop stats). Legendary leaders use all 3 skills, epic leaders only the first.</p>
      <div class="tablewrap"><table class="small">
        <tr><th>Slot</th><th>Hero</th><th class="num">Skill levels 1 · 2 · 3</th><th class="num">Widget level</th></tr>
        ${TYPES.map(t => { const L = s.leaders[t]; const h = H[L.hero]; const n = h ? (h.rarity === 'epic' ? 1 : h.skills.length) : 0; return `<tr>
          <td>${tname(t)}</td>
          <td><select data-bind="${key}.leaders.${t}.hero" data-rerender="${key}" ${s.leaderPreset !== 'none' ? 'disabled' : ''}>${opts(withCurrent(leaderOpts(t), L.hero, H), L.hero)}</select></td>
          <td class="num">${[0, 1, 2].map(k => k < n ? `<select data-bind="${key}.leaders.${t}.lv.${k}" data-num title="${esc(describeSkill(h.skills[k], L.lv[k] || 5, OPS))}" ${s.leaderPreset !== 'none' ? 'disabled' : ''}>${opts([0, 1, 2, 3, 4, 5].map(l => [l, l]), L.lv[k])}</select>` : '').join(' ')}</td>
          <td class="num">${widgetSelect(key, t, s, h)}</td></tr>
          ${h ? `<tr><td></td><td colspan="3" class="muted">${h.skills.slice(0, n).map((sk, k) => `${esc(sk.name)}: ${esc(describeSkill(sk, L.lv[k], OPS))}${sk.q === 'approx' ? ' <span class="badge warn" title="' + esc(sk.note) + '">approx</span>' : ''}`).concat(s.leaderPreset === 'none' ? widgetLine(t, s, h) : '').filter(Boolean).join('<br>')}</td></tr>` : ''}`; }).join('')}
      </table></div>
      ${widgetReportToggle(key, s)}
      <label class="small" style="display:block;margin-top:8px">Or use a kingshotsim full-kit preset (includes widgets, replaces the heroes above)
        <select data-bind="${key}.leaderPreset" data-rerender="${key}">${opts(presetOptions(roleOfKey(key), s.leaderPreset, { maxGen: job().maxGen, heroes: H }), s.leaderPreset)}</select></label>
      ${warnBox(presetWarning(s, roleOfKey(key)))}
      <details ${Object.values(s.leaderOps || {}).some(v => +v) ? 'open' : ''}>
        <summary>Advanced: extra / custom skill ops (added on top of the trio and widgets)</summary>
        <div class="tablewrap"><table class="small">${OP_CODES.map(op => `<tr><td>${opName(op)}<span class="muted"> · ${OPS[op].family}</span></td><td>${numIn(`${key}.leaderOps.${op}`, 'placeholder="0"')}%</td></tr>`).join('')}</table></div>
      </details>
      ${isTarget ? `<label class="chk" style="margin-top:8px"><input type="checkbox" data-bind="${key}.territory" ${s.territory ? 'checked' : ''}> Garrisoned in allied territory (+10% Atk/Def, B = A×1.1 + 10)</label>
      <p class="note">Enter the <b>active</b> garrison leader. If a higher-power player joins the garrison, they replace the leader, and their stats and heroes count instead. The app doesn't check for this.</p>` : ''}
    </div>
    ${copyCard(key)}

    <div class="card wide">
      <h2>Troop stats <span class="muted small">(leader's account bonuses apply to every troop in the ${isTarget ? 'garrison' : 'rally'})</span></h2>
      <div class="row small" style="margin-bottom:8px">The bonuses I enter below are
        <label class="chk"><input type="radio" name="${key}-mode" data-bind="${key}.statMode" value="report" data-rerender="${key}" ${s.statMode !== 'build' ? 'checked' : ''}> battle-report totals (hero stats &amp; gear already included)</label>
        <label class="chk"><input type="radio" name="${key}-mode" data-bind="${key}.statMode" value="build" data-rerender="${key}" ${s.statMode === 'build' ? 'checked' : ''}> account only, so add leader hero stats &amp; gear</label>
      </div>
      <div class="tablewrap"><table>
        <tr><th>Type</th><th title="Used by any player who doesn't pick their own tier">Default tier</th>${STAT_KEYS.map(k => `<th class="num">${STAT_NAMES[k]} %</th>`).join('')}<th class="num">Att / troop</th><th class="num">Def / troop</th></tr>
        ${TYPES.map(t => `<tr>
          <td>${tname(t)}</td>
          <td>${tierPicker(`${key}.tiers.${t}`, s.tiers[t], { key, title: `${TYPE_NAMES[t]} default` })}</td>
          ${STAT_KEYS.map(k => `<td class="num">${numIn(`${key}.stats.${t}.${k}`)}</td>`).join('')}
          <td class="num" data-pt="${key}.${t}.att"></td>
          <td class="num" data-pt="${key}.${t}.def"></td>
        </tr>${s.statMode === 'build' ? `<tr class="small muted"><td></td><td>fighting with</td>${STAT_KEYS.map(k => `<td class="num" data-eff="${key}.${t}.${k}"></td>`).join('')}<td colspan="2"></td></tr>` : ''}`).join('')}
      </table></div>
      ${tgSkillToggle(key, s)}
    </div>

    ${s.statMode === 'build' ? heroStatsCard(key) : ''}

    <div class="card wide">
      <h2>Troops &amp; joiners</h2>
      <div class="row small" style="margin-bottom:6px"><label>${isTarget ? 'Garrison' : 'Rally'} capacity ${numIn(`${key}.cap`, 'placeholder="no cap" style="width:110px"')}</label>
        <span class="muted">The leader fills first, then joiners in join order. Marches past the cap are cut off.</span></div>
      <p class="muted small">Only the leader's stats fight. Joiners add troops, and the 4 with the highest first-skill level (ties: join order) add their first hero's first skill. Duplicate chance skills only roll once.</p>
      <div class="row small" style="margin-bottom:6px">
        <button class="ghost small" data-act="swapentry" data-key="${key}" title="Switch how you type troops; the other format is always shown underneath">⇄ Entry: <b>${ratioMode ? 'Ratio % + march' : 'Troop counts'}</b></button>
        <button class="ghost small" data-act="toggleavail" data-key="${key}" title="Per-player limits the optimizer may use">${s.showAvail ? '▾' : '▸'} Availability for the optimizer (max per type, march size, heroes owned)</button>
      </div>
      <div class="tablewrap"><table>
        <tr><th>#</th><th>Player</th><th>First hero</th><th class="num">Skill lvl</th>
          ${ratioMode ? `<th class="num t-inf">Inf %</th><th class="num t-cav">Cav %</th><th class="num t-arc">Arc %</th><th class="num">March</th>` : `<th class="num t-inf">Inf</th><th class="num t-cav">Cav</th><th class="num t-arc">Arc</th><th></th>`}
          <th>Skill</th><th></th></tr>
        ${troopRow(key, -1)}
        ${s.joiners.map((j, i) => troopRow(key, i)).join('')}
        <tr><td></td><td colspan="3"><b>Marching</b></td>${TYPES.map(t => `<td class="num" data-total="${key}.${t}"></td>`).join('')}<td></td><td class="small" data-total="${key}.all" colspan="2"></td></tr>
      </table></div>
      <div class="row" style="margin-top:8px">
        <button data-act="addjoiner" data-key="${key}">+ Add joiner</button>
        <button class="ghost" data-act="addjoiners4" data-key="${key}">+ Add 4</button>
      </div>
    </div>

    <div class="card wide" data-summary="${key}"></div>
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
    ? `<tr><td>★</td><td><b>Leader</b></td><td class="muted small">see trio</td><td></td>`
    : `<tr data-jrow="${key}.${i}"><td>${i + 1}</td>
      <td><input type="text" data-bind="${key}.joiners.${i}.player" value="${esc(j.player)}" placeholder="name"></td>
      <td><select data-bind="${key}.joiners.${i}.hero" data-rerender="${key}">${opts(withCurrent(heroOpts, j.hero, H), j.hero)}</select></td>
      <td class="num"><select data-bind="${key}.joiners.${i}.level" data-num>${opts([0, 1, 2, 3, 4, 5].map(l => [l, l]), j.level)}</select></td>`;
  const tail = i < 0 ? '<td></td><td></td></tr>'
    : `<td class="small"><span data-jstatus="${key}.${i}"></span> <span data-jcut="${key}.${i}" class="badge warn" hidden></span></td>
      <td><button class="icon danger" data-act="rmjoiner" data-key="${key}" data-i="${i}" title="Remove">✕</button></td></tr>`;
  // Tier each player sends per type ('' = the side's default tier from the Troop stats table).
  const tierPath = i < 0 ? `${key}.leaderTiers` : `${key}.joiners.${i}.tiers`;
  const tierSel = t => tierPicker(`${tierPath}.${t}`, getPath(`${tierPath}.${t}`) || '', { def: s.tiers[t], key, title: `${TYPE_NAMES[t]} this player sends` });
  const hint = `<tr class="hintrow"><td></td><td colspan="3" class="small muted mono" data-hint="${key}.${i}"></td>${TYPES.map(t => `<td class="num">${tierSel(t)}</td>`).join('')}<td></td><td colspan="2"></td></tr>`;
  let avail = '';
  if (s.showAvail) {
    const av = getPath(P.avail) || {};
    const owned = av.heroes || [];
    const combat = Object.keys(H).filter(h => genOk(H[h]) && !isNoop(H[h])).sort();
    avail = `<tr class="availrow"><td></td><td colspan="9" class="small">
      <span class="muted">Can send:</span>
      ${TYPES.map(t => `<label class="t-${t}">max ${TYPE_NAMES[t]} ${numIn(`${P.avail}.max.${t}`, 'placeholder="as sent" style="width:76px"')}</label>`).join(' ')}
      <label>march ${numIn(`${P.avail}.march`, 'placeholder="as sent" style="width:76px"')}</label>
      ${i >= 0 ? `<details class="heropick"><summary data-hsum="${key}.${i}">heroes they can bring: ${owned.length ? esc(owned.join(', ')) : `<span class="muted">${j.hero ? esc(j.hero) + ' (picked)' : 'none'}</span>`}</summary>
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
    <h2>Leader hero stats &amp; gear</h2>
    <p class="small muted">Each leader adds to <b>its own troop class</b>: Expedition Attack &amp; Defense % (from its stars) + exclusive gear Lethality &amp; Health % + the 4 hero-gear pieces. Grey placeholders are the max-star Expedition % (KingshotPro) and the gear % for the widget level picked above (max × level / 10; only level 10 is published). Type your hero's real numbers (shown on its stat page) over them. Typed numbers always win. Hero gear stays with the slot when you swap heroes.</p>
    <div class="tablewrap"><table class="small">
      <tr><th>Slot</th><th>Hero</th><th class="num">Exp. Atk/Def %</th><th class="num">Excl. gear Let %</th><th class="num">Excl. gear HP %</th>
        ${STAT_KEYS.map(k => `<th class="num">Gear ${STAT_NAMES[k]} %</th>`).join('')}<th class="num">Adds ${STAT_KEYS.map(k => STAT_NAMES[k]).join(' / ')}</th></tr>
      ${TYPES.map(t => { const h = lead[t]; return `<tr><td>${tname(t)}</td><td>${h ? esc(h) : '<span class="muted">none</span>'}</td>
        ${['exp', 'exclLet', 'exclHp'].map(k => `<td class="num">${h ? numIn(`${key}.heroOver.${pathKey(h)}.${k}`, `placeholder="${ph(t, h, k)}"`) : ''}</td>`).join('')}
        ${STAT_KEYS.map(k => `<td class="num">${numIn(`${key}.heroGear.${t}.${k}`, 'placeholder="0"')}</td>`).join('')}
        <td class="num mono" data-hc="${key}.${t}"></td></tr>`; }).join('')}
    </table></div>
    <div class="row small" style="margin-top:8px">Account-wide passives (count even if the hero isn't deployed):
      <label>Helga ★ <select data-bind="${key}.passives.helga" data-num>${opts([0, 1, 2, 3, 4, 5].map(v => [v, v ? v + '★ (+' + 2 * v + '% Atk & Def)' : 'not owned']), s.passives.helga)}</select></label>
      <label>Amadeus ★ <select data-bind="${key}.passives.amadeus" data-num>${opts([0, 1, 2, 3, 4, 5].map(v => [v, v ? v + '★ (+' + 3 * v + '% Let & HP)' : 'not owned']), s.passives.amadeus)}</select></label>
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
  $(`[data-summary="${key}"]`, el).innerHTML = `
    <h2>SkillMod contribution (expected)</h2>
    ${famTable(fam)}
    <p class="small muted">Offense ×${(fam.DamageUp * fam.OppDefenseDown).toFixed(3)} (DamageUp × OppDefenseDown) · Defense ÷${(fam.OppDamageDown * fam.DefenseUp).toFixed(3)} (OppDamageDown × DefenseUp)</p>
    <details><summary>Op-code sums</summary><table class="small">${Object.entries(ops).filter(([, v]) => v).sort().map(([op, v]) => `<tr><td>${opName(op)}</td><td class="num">${fmt(v, 1)}%</td></tr>`).join('') || '<tr><td class="muted">No skills</td></tr>'}</table></details>`;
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
  return `<div class="card">
      <h2>Copy from another setup</h2>
      <p class="muted small">The Rally and Garrison pages keep separate setups. You can copy one into this setup. ${JOB_NAMES[OTHER_JOB]} setups are read as they're saved now and never changed.</p>
      ${error ? warnBox(`The ${JOB_NAMES[OTHER_JOB]} setups can't be read: ${error}.`) : ''}
      <div class="row small"><label>Copy from <select data-copysrc="${key}">${opts([['', 'choose…'], ...sources.map(x => [x.id, `${JOB_NAMES[x.job]}: ${x.label}`])], pick ? pick.id : '')}</select></label></div>
      ${pick ? `${copyPreview(pick.side, sideAt(key))}
      <div class="row small">
        <button class="ghost small" data-act="copyaccount" data-key="${key}">Copy account stats</button>
        <button class="ghost small" data-act="copysetup" data-key="${key}">Copy whole setup</button>
      </div>
      <p class="muted small"><b>Account stats</b>: default tiers, bonuses, hero stats, gear and passives. <b>Whole setup</b>: also leader heroes, joiners and troops. The territory setting never changes, nor does attacking or defending.${pick.role !== roleOfKey(key) ? ' Capacity isn\'t copied between a rally and a garrison.' : ''}</p>` : ''}
    </div>`;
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
