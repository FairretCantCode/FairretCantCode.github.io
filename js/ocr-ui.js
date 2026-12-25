// Review and apply screen for screenshots. The app passes everything in, so this module never
// touches app state.
//
//   const ui = createOcrUI({
//     esc,                       // HTML escape helper
//     help(topic, text),         // HTML for a help button
//     getHeroes: () => heroes,   // {name: {cls, rarity, ...}}
//     getDestinations,           // () => [{id, label}, ...], read every time, so the list can change
//     resolveLevel,              // resolveLevel from db.js, or null (levels are then info only)
//     onApply(id, patch),        // writes the patch (see applyPatch) -> {applied, skipped}
//     onEmpty(panel),            // optional: the user removed the last screenshot
//   });
//   ui.start(panel, files, crop) // reads files for a panel. A newer upload replaces an older one
//   ui.mount(panel, element)     // shows that panel's results. Call it after every re-render
//   ui.dispose(panel)            // drops a removed panel's results, previews and listeners
//
// 'panel' is any name the page chooses. Panels share nothing: no element ids, no listeners on the
// page itself, and no browser storage. It works on any page, with any number of panels.
//
// Every screenshot keeps its own results: values are never merged across files. Nothing is
// applied until a destination is picked.
import { TYPES, TYPE_NAMES } from './db.js';
import { autoTop, heroesInDisplayOrder, orderQuestion, STAT_KEYS, STAT_NAMES, statsByOrder } from './ocr-order.js';
import { availableParts, buildPatch, heroSkills, issues, makeDraft, PARTS, setDraftStats, usable } from './ocr-patch.js';
import { readFile, withWorker } from './ocr.js';
import { parseNum } from './numfmt.js';

// Loads this module's own stylesheet, unless the page already has it (with its file version).
const CSS_URL = new URL('../ocr.css', import.meta.url).href;
function loadCSS() {
  if ([...document.styleSheets].some(s => s.href === CSS_URL) || document.querySelector('link[data-ocr-css]')) return;
  const l = document.createElement('link');
  l.rel = 'stylesheet'; l.href = CSS_URL; l.dataset.ocrCss = '';
  document.head.appendChild(l);
}

const PART_NAMES = { stats: 'Stats', troops: 'Troops', level: 'Average levels', heroes: 'Heroes, widgets and skills' };
const SIDE_NAMES = { left: 'Left side', right: 'Right side' };
const GEAR_NAMES = ['helmet', 'gloves', 'chest', 'boots'];
class Stale extends Error {}

// Validates a typed value. -> number, 'none' (TrueGold), text (hero), null (blank) or undefined (invalid)
export function parseEdit(path, text) {
  const s = String(text ?? '').trim(), kind = path[0] === 'heroes' ? path[2] : path[0];
  if (s === '') return null;
  if (kind === 'hero') return s;
  if (kind === 'tg' && s === 'none') return 'none';
  const n = kind === 'troops' ? parseNum(s) : Number(s.replace(/[+%\s]/g, ''));
  if (!Number.isFinite(n)) return undefined;
  const whole = (lo, hi) => (Number.isInteger(n) && n >= lo && n <= hi ? n : undefined);
  if (kind === 'stats') return n >= -100 && n < 10000 ? n : undefined;
  if (kind === 'troops') return whole(0, 1e9);
  if (kind === 'level') return path[0] === 'heroes' ? whole(1, 200) : n >= 1 && n <= 20 ? n : undefined;
  if (kind === 'tg') return whole(1, 8);
  if (kind === 'stars' || kind === 'skills') return whole(0, 5);
  if (kind === 'widget') return whole(0, 10);
  return undefined;
}

export function createOcrUI({ esc, help = () => '', getHeroes, getDestinations, resolveLevel = null, onApply, onEmpty }) {
  const jobs = {}, mounted = {}, listeners = new WeakMap();
  loadCSS();

  function draw(key) {
    const el = mounted[key];
    if (!el?.isConnected) return;
    const job = jobs[key];
    if (!job) { el.innerHTML = ''; return; }
    const shownFiles = job.items.filter(it => it.error || it.sides).length;
    el.innerHTML = `${job.running ? `<div class="small muted">Reading screenshot ${job.at + 1} of ${job.items.length}…</div><div class="progress"><div style="width:${progressOf(job)}%"></div></div>` : ''}
      ${shownFiles > 1 ? '<div class="row"><span class="spacer"></span><button type="button" data-ocr-remove="all" title="Values you applied stay in your setup">Remove all</button></div>' : ''}
      ${job.items.map((it, i) => (it.error || it.sides ? fileView(it, i, job.items.length) : '')).join('')}`;
  }
  const progressOf = (job) => Math.round((job.at + job.progress) / Math.max(1, job.items.length) * 100);

  function fileView(it, i, total) {
    const head = `<div class="row ocr-head"><img class="ocr-thumb" src="${esc(it.url)}" alt="Screenshot ${i + 1}"><h3>Screenshot ${i + 1}${total > 1 ? ` of ${total}` : ''}</h3><span class="spacer"></span><button type="button" data-ocr-remove="${i}" aria-label="Remove screenshot ${i + 1}" title="Values you applied stay in your setup">Remove</button></div>`;
    if (it.error) return `<div class="ocr-file">${head}<p class="danger small">${esc(it.error)}</p></div>`;
    const found = Object.entries(it.found).filter(([, v]) => v).map(([k]) => ({ stats: 'stats', troops: 'troops', heroes: 'heroes' })[k]);
    return `<div class="ocr-file">${head}
      <p class="small ${found.length ? 'muted' : 'warn'}">${found.length ? `Found: ${found.join(', ')}` : 'Nothing found. Try a sharper screenshot, or type the values in.'}</p>
      ${it.warnings.map(w => `<p class="small warn">${esc(w)}</p>`).join('')}
      ${it.order ? orderView(it, i) : ''}
      ${Object.entries(it.sides).map(([name, s]) => sideView(s, `${i}.${name}`, SIDE_NAMES[name])).join('')}</div>`;
  }

  // The stat names couldn't be read. A full table is already filled in by order, so ask the user to
  // check one row. If rows are cut off, ask which stat a row is, and use no stats before they answer.
  // Either way, it shows that row's values so they can find it.
  function orderView(it, i) {
    const { row, choices } = orderQuestion(it.order, TYPES);
    const values = ['left', 'right'].map(s => it.order.rows[row][s]).filter(c => c?.value != null).map(c => `${c.value >= 0 ? '+' : ''}${c.value.toFixed(1)}%`);
    return `<div class="note warnbox ocr-order">
      <div>${it.auto && it.top !== '' ? `The stat names couldn't be read, so all 12 stats were filled in by row order. Check that the row with <b>${esc(values.join(' and '))}</b> is <b>${esc(`${TYPE_NAMES[choices[0].type]} ${STAT_NAMES[choices[0].stat]}`)}</b>.` : `The stat names couldn't be read. Find the row with <b>${esc(values.join(' and '))}</b> in your screenshot.`} ${help('reading stats by order', 'This can happen in other languages. The app assumes the game still lists the stats in the same order as in English: Attack, Defense, Lethality and Health for Infantry, then Cavalry, then Archer. If all 12 rows are visible, they\'re filled in for you. If some are cut off, choose the stat for one row, and the app fills in the rest.\n\nIf the order is different or the choice is wrong, stats go in the wrong place, so compare them with your screenshot. If the right stat isn\'t listed, choose the first option and type the stats into your setup yourself.')}</div>
      <label>Which stat is it? <select data-ocr-top="${i}">${options([['', it.auto ? 'don\'t use these stats' : 'choose…'], ...choices.map(c => [c.top, `${TYPE_NAMES[c.type]} ${STAT_NAMES[c.stat]}`])], it.top)}</select></label>
      ${it.top === '' ? '' : `<div>${it.auto ? '' : 'Matched by row order. '}Compare a few stats with your screenshot before you apply them.</div>`}</div>`;
  }

  const mark = (f) => (usable(f) ? 'ok' : f.value == null ? 'missing' : 'review');
  function tip(f) { return [f.confirmed ? 'confirmed by you' : f.status === 'ok' ? 'clear read' : f.value == null ? 'not read' : 'check this', f.confidence && !f.confirmed ? `confidence ${f.confidence}%` : '', f.why].filter(Boolean).join(' · '); }
  function conf(f) { return f.confirmed ? '✓' : f.status === 'ok' ? '' : f.value == null ? 'blank' : 'check'; }
  const confirmBox = (f, path, label) => (f.status !== 'ok' && f.value != null ? `<label class="small ocr-ok"><input type="checkbox" data-ocr-confirm="${path}" aria-label="Confirm ${esc(label)}" ${f.confirmed ? 'checked' : ''}> correct</label>` : '');
  function input(f, path, label) {
    return `<span class="ocr-cell ${mark(f)}" title="${esc(tip(f))}"><input type="text" inputmode="decimal" class="numfield" data-ocr-field="${path}" value="${esc(f.value ?? '')}" aria-label="${esc(label)}"><small>${esc(conf(f))}</small>${confirmBox(f, path, label)}</span>`;
  }
  const options = (list, cur) => list.map(([v, l]) => `<option value="${esc(v)}" ${String(cur ?? '') === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('');

  function sideView(s, id, name) {
    const { draft } = s, has = availableParts(draft), heroes = getHeroes();
    const shown = (...fs) => fs.some(f => f.value != null || f.why);
    const anyStats = TYPES.some(t => STAT_KEYS.some(k => shown(draft.stats[t][k])));
    const anyTroops = TYPES.some(t => shown(draft.troops[t], draft.level[t]) || draft.tg[t].state !== 'unknown');
    const heroRows = heroesInDisplayOrder(draft.heroes, TYPES).filter(r => r.hero);
    if (!anyStats && !anyTroops && !heroRows.length) return '';
    const todo = issues(draft);
    const tgOpts = [['', '? unknown'], ['none', 'no badge'], ...[1, 2, 3, 4, 5, 6, 7, 8].map(n => [n, `TG${n}`])];
    return `<div class="card ocr-side"><b>${name}</b>
      ${anyStats || anyTroops ? `<div class="tablewrap"><table class="fixed"><tr><th class="w-type">Type</th>${anyStats ? STAT_KEYS.map(k => `<th class="num">${STAT_NAMES[k]} %</th>`).join('') : ''}${anyTroops ? '<th class="num">Troops</th><th class="num">Level</th><th>Badge</th>' : ''}</tr>
        ${TYPES.map(t => `<tr><td class="t-${t}">${TYPE_NAMES[t]}</td>${anyStats ? STAT_KEYS.map(k => `<td class="num">${input(draft.stats[t][k], `${id}.stats.${t}.${k}`, `${name} ${TYPE_NAMES[t]} ${STAT_NAMES[k]}`)}</td>`).join('') : ''}
          ${anyTroops ? `<td class="num">${input(draft.troops[t], `${id}.troops.${t}`, `${name} ${TYPE_NAMES[t]} troops`)}</td>
          <td class="num">${input(draft.level[t], `${id}.level.${t}`, `${name} ${TYPE_NAMES[t]} troop level`)}</td>
          <td><span class="ocr-cell ${mark(draft.tg[t])}" title="${esc(tip(draft.tg[t]))}"><select data-ocr-field="${id}.tg.${t}" aria-label="${esc(`${name} ${TYPE_NAMES[t]} TrueGold badge`)}">${options(tgOpts, draft.tg[t].value)}</select><small>${esc(conf(draft.tg[t]))}</small>${confirmBox(draft.tg[t], `${id}.tg.${t}`, 'TrueGold badge')}</span></td>` : ''}</tr>`).join('')}</table></div>
        ${anyTroops && !resolveLevel ? '<p class="small muted">Troop levels can\'t be applied in this version.</p>' : ''}` : ''}
      ${heroRows.length ? `<div class="tablewrap"><table class="fixed ocr-heroes"><tr><th class="w-type">Type</th><th class="w-hero">Hero</th><th class="num w-skill">Level</th><th class="num w-skill">Stars</th><th class="num w-skill">Widget</th><th>Skill 1</th><th>Skill 2</th><th>Skill 3</th></tr>
        ${heroRows.map(({ type, hero }) => heroRow(hero, type, id, name, heroes)).join('')}</table></div>
        ${heroRows.some(({ hero }) => heroSkills(hero, heroes).assumed.some(Boolean)) ? '<p class="small"><span class="badge warn">assumed</span> Screenshots don\'t show skill levels. These are the highest the stars allow, so lower any that should be lower.</p>' : ''}
        <details><summary>Gear (not applied)</summary>${heroRows.map(({ type, hero }) => `<div class="small"><span class="t-${type}">${TYPE_NAMES[type]}</span>: ${esc(gearText(hero))}</div>`).join('')}</details>` : ''}
      ${todo.length ? `<details ${s.todoOpen ? 'open' : ''}><summary data-ocr-todo="${id}"><span class="warn">${todo.length} to check.</span> Skipped unless you fill them in or tick "correct".</summary><ul class="small">${todo.map(x => `<li>${esc(x.label)}: ${esc(x.why)}</li>`).join('')}</ul></details>` : ''}
      ${has.level && s.parts.level && resolveLevel ? `<p class="note warnbox">Average levels replace this setup's tiers, including each player's own.${has.troops && s.parts.troops ? ' Joiner troops are added on top.' : ''}</p>` : has.troops && s.parts.troops ? '<p class="note">Joiner troops are added on top.</p>' : ''}
      <div class="row ocr-apply">
        ${PARTS.map(p => { const off = !has[p] || (p === 'level' && !resolveLevel); return `<label class="chk ${off ? 'muted' : ''}"><input type="checkbox" data-ocr-part="${id}.${p}" ${s.parts[p] && !off ? 'checked' : ''} ${off ? 'disabled' : ''}> ${PART_NAMES[p]}</label>`; }).join('')}
        ${help('applying a screenshot', 'Stats: switches this setup to Report totals, so hero stats aren\'t counted twice.\nTroops: totals for the whole side. They go in the leader row, so any joiner troops are added on top.\nAverage levels: replace the tiers. A type with an unknown badge is skipped.\nHeroes: turns off any leader preset. Screenshots don\'t show skill levels, so check any marked "assumed". Gear is shown for information only.\n\nThe left side isn\'t always the attacker, and each screenshot can be from a different battle, so check where each side goes.')}
        <span class="spacer"></span>
        <label>Apply to <select data-ocr-dest="${id}">${options([['', 'choose…'], ...getDestinations().map(d => [d.id, d.label])], s.dest)}</select></label>
        <button type="button" class="primary" data-ocr-apply="${id}" ${getDestinations().some(d => d.id === s.dest) ? '' : 'disabled'}>Apply</button></div>
      ${s.result ? `<p class="small" role="status">${esc(s.result)}</p>` : ''}
      ${s.result && s.applied ? `<button type="button" data-ocr-remove="${id.split('.')[0]}" title="Removes the results for both sides. Values you applied stay in your setup.">Remove screenshot</button>` : ''}</div>`;
  }

  function gearText(h) {
    const val = (c) => (c?.value != null ? `${c.value}${c.status === 'ok' ? '' : '?'}` : c?.state === 'none' ? 'none' : '—');
    return GEAR_NAMES.map(g => `${g} +${val(h.gear[g]?.plus)}, mastery ${val(h.gear[g]?.mastery)}`).join('; ');
  }

  function heroRow(h, type, id, name, heroes) {
    const p = `${id}.heroes.${type}`, sk = heroSkills(h, heroes), T = TYPE_NAMES[type];
    const list = Object.keys(heroes).filter(n => heroes[n].cls === type).sort();
    const suggest = h.candidates.map(c => `${c.name} ${Math.round(c.score * 100)}%`).join(', ');
    const note = [usable(h.hero) ? '' : `Closest: ${suggest || 'none'}`, !sk.assumed.some(Boolean) && sk.rule.levels.every(l => l == null) ? sk.rule.reason : ''].filter(Boolean).join('. ');
    return `<tr><td class="t-${type}">${T}</td>
      <td><span class="ocr-cell ${mark(h.hero)}" title="${esc(tip(h.hero))}"><select data-ocr-field="${p}.hero" aria-label="${esc(`${name} ${T} hero`)}">${options([['', 'Unknown: pick a hero'], ...list.map(n => [n, n])], h.hero.value)}</select><small>${esc(conf(h.hero))}</small></span></td>
      <td class="num">${input(h.level, `${p}.level`, `${name} ${T} hero level`)}</td>
      <td class="num">${input(h.stars, `${p}.stars`, `${name} ${T} stars`)}${h.sub ? `<span class="alt">+${h.sub}/6</span>` : ''}</td>
      <td class="num">${input(h.widget, `${p}.widget`, `${name} ${T} widget level`)}</td>
      ${[0, 1, 2].map(i => `<td title="${esc(sk.rule.reason)}"><select data-ocr-field="${p}.skills.${i}" aria-label="${esc(`${name} ${T} skill ${i + 1}`)}">${options([['', sk.rule.levels[i] != null ? `${sk.rule.levels[i]} (assumed)` : 'not set'], ...[0, 1, 2, 3, 4, 5].map(n => [n, n])], h.skills[i])}</select></td>`).join('')}</tr>
      ${note ? `<tr><td></td><td colspan="7" class="small muted">${esc(note)}</td></tr>` : ''}`;
  }

  // ---------------- events (delegated on the mounted element) ----------------
  function locate(key, path) {
    const [i, side, ...rest] = path.split('.');
    const s = jobs[key]?.items[+i]?.sides?.[side];
    return s && { s, rest };
  }
  function fieldAt(draft, rest) {
    let o = draft;
    for (const k of rest) o = o?.[k];
    return o;
  }
  function edit(key, el) {
    const hit = locate(key, el.dataset.ocrField);
    if (!hit) return;
    const v = parseEdit(hit.rest, el.value);
    if (v === undefined) { el.classList.add('bad'); el.setAttribute('aria-invalid', 'true'); return false; }
    el.classList.remove('bad'); el.removeAttribute('aria-invalid');
    if (hit.rest[2] === 'skills') { hit.s.draft.heroes[hit.rest[1]].skills[+hit.rest[3]] = v; return true; }
    const f = fieldAt(hit.s.draft, hit.rest);
    f.value = v; f.confirmed = v != null; hit.s.result = '';
    return true;
  }
  function fillByOrder(it) {
    for (const [name, s] of Object.entries(it.sides)) {
      setDraftStats(s.draft, it.top === '' ? null : statsByOrder(it.order, name, it.top, TYPES));
      s.result = ''; s.applied = false;
    }
  }
  function onChange(key, e) {
    const el = e.target, d = el.dataset;
    if (d.ocrField) {
      if (!edit(key, el)) return;
      redraw(key); return;
    }
    if (d.ocrConfirm) { const hit = locate(key, d.ocrConfirm); if (hit) { fieldAt(hit.s.draft, hit.rest).confirmed = el.checked; redraw(key); } }
    if (d.ocrTop) {
      const it = jobs[key]?.items[+d.ocrTop];
      if (it?.order) {
        it.top = el.value === '' ? '' : +el.value;
        fillByOrder(it);
        redraw(key);
      }
    }
    if (d.ocrPart) { const hit = locate(key, d.ocrPart); if (hit) { hit.s.parts[hit.rest[0]] = el.checked; redraw(key); } }
    if (d.ocrDest) { const hit = locate(key, d.ocrDest); if (hit) { hit.s.dest = el.value; hit.s.result = ''; redraw(key); } }
  }
  // Redraws without losing keyboard focus (the change event fires before focus moves on).
  function redraw(key) {
    setTimeout(() => {
      const el = mounted[key], a = document.activeElement;
      const sel = el?.contains(a) && ['ocrField', 'ocrConfirm', 'ocrTop', 'ocrPart', 'ocrDest', 'ocrApply'].filter(k => a.dataset[k]).map(k => `[data-${k.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}="${a.dataset[k]}"]`)[0];
      draw(key);
      if (sel) mounted[key]?.querySelector(sel)?.focus();
    });
  }
  function onClick(key, e) {
    const list = e.target.closest('[data-ocr-todo]');
    if (list) { const hit = locate(key, `${list.dataset.ocrTodo}.x`); if (hit) hit.s.todoOpen = !hit.s.todoOpen; return; } // stays open after a redraw
    const gone = e.target.closest('[data-ocr-remove]');
    if (gone) { remove(key, gone.dataset.ocrRemove); return; }
    const b = e.target.closest('[data-ocr-apply]');
    if (!b) return;
    const s = locate(key, b.dataset.ocrApply)?.s;
    if (!s) return;
    const dest = getDestinations().find(d => d.id === s.dest);
    if (!dest) { s.dest = ''; s.result = 'That destination no longer exists. Choose another one.'; draw(key); return; }
    if (mounted[key].querySelector(`[data-ocr-field^="${b.dataset.ocrApply}."].bad`)) { s.result = 'Fix the values outlined in red first.'; mounted[key].querySelector('[aria-invalid]')?.focus(); return; }
    s.applied = false;
    const parts = { ...s.parts };
    if (!resolveLevel) parts.level = false;
    const patch = buildPatch(s.draft, parts, getHeroes());
    const item = jobs[key].items[+b.dataset.ocrApply.split('.')[0]], noStats = item.order && item.top === '' && parts.stats;
    if (!Object.keys(patch).length) { s.result = noStats && !item.auto ? 'Nothing to apply yet. Choose which stat the row is first.' : 'Nothing to apply. Tick at least one part, and fill in or confirm its values.'; draw(key); return; }
    const { applied, skipped } = onApply(dest.id, patch) || { applied: [], skipped: [] };
    const to = dest.label;
    s.applied = applied.length > 0;
    // Otherwise the old tiers stay, and nothing says why.
    const noLevels = resolveLevel && !parts.level && availableParts(s.draft).level;
    s.result = [applied.length ? `Applied to ${to}: ${applied.join(', ')}.` : `Nothing was changed in ${to}.`, skipped.length ? `Not applied or needs checking: ${skipped.join('; ')}.` : '', noStats ? (item.auto ? 'Stats weren\'t applied, because you chose not to use them.' : 'Stats weren\'t applied, because you haven\'t chosen which stat the row is.') : '', noLevels ? 'Troop tiers weren\'t changed, because Average levels isn\'t ticked.' : ''].filter(Boolean).join(' ');
    draw(key);
  }

  // Removes one screenshot's results, or 'all' of them. Applied values aren't touched. A removed
  // screenshot keeps its place in the list, so the others' numbers (and any still being read)
  // don't change. Removing all of them also stops the reading.
  function remove(key, which) {
    const job = jobs[key];
    if (!job) return;
    for (const it of which === 'all' ? job.items : [job.items[+which]]) {
      if (!it) continue;
      URL.revokeObjectURL(it.url);
      Object.assign(it, { removed: true, order: null, sides: null, found: null, warnings: null, error: '' });
    }
    if (which === 'all' || job.items.every(it => it.removed)) delete jobs[key];
    draw(key);
    if (jobs[key]) mounted[key]?.querySelector('[data-ocr-remove]')?.focus();
    else onEmpty?.(key);
  }

  function mount(key, el) {
    for (const old of [mounted[key], el]) if (old) { listeners.get(old)?.abort(); listeners.delete(old); }
    mounted[key] = el;
    const ctl = new AbortController();
    listeners.set(el, ctl);
    el.addEventListener('change', (e) => onChange(key, e), { signal: ctl.signal });
    el.addEventListener('click', (e) => onClick(key, e), { signal: ctl.signal });
    draw(key);
  }

  function dispose(key) {
    for (const it of jobs[key]?.items || []) URL.revokeObjectURL(it.url);
    if (mounted[key]) listeners.get(mounted[key])?.abort();
    delete jobs[key]; delete mounted[key]; // a running job sees this and stops
  }

  async function start(key, fileList, crop = 'full') {
    const files = [...fileList];
    if (!files.length) return;
    for (const it of jobs[key]?.items || []) URL.revokeObjectURL(it.url);
    const job = { running: true, at: 0, progress: 0, items: files.map(f => ({ url: URL.createObjectURL(f) })) };
    jobs[key] = job;
    const live = () => { if (jobs[key] !== job) throw new Stale(); };
    draw(key);
    try {
      await withWorker(async (ocr) => {
        live();
        for (let i = 0; i < files.length; i++) {
          job.at = i; job.progress = 0; draw(key);
          try {
            const r = await readFile(files[i], {
              crop, heroes: getHeroes(),
              // A replaced job stops at its next OCR call, so it can't overwrite newer results.
              ocr: (...a) => { live(); return ocr(...a); },
              onProgress: (p) => { if (jobs[key] === job) { job.progress = p; const bar = mounted[key]?.querySelector('.progress > div'); if (bar) bar.style.width = `${progressOf(job)}%`; } },
            });
            live();
            Object.assign(job.items[i], {
              found: r.found, warnings: r.warnings, order: r.order || null, top: r.order ? autoTop(r.order, TYPES) : '',
              sides: Object.fromEntries(Object.entries(r.sides).map(([name, s]) => [name, { draft: makeDraft(s), dest: '', result: '', parts: { stats: true, troops: true, level: true, heroes: true } }])),
            });
            if (job.items[i].order) { job.items[i].auto = job.items[i].top !== ''; fillByOrder(job.items[i]); }
          } catch (e) {
            if (e instanceof Stale) throw e;
            job.items[i].error = `Couldn't read this screenshot: ${e?.message || e}`;
          }
          draw(key);
        }
      });
    } catch (e) {
      if (jobs[key] === job && !(e instanceof Stale)) for (const it of job.items) if (!it.sides && !it.removed) it.error ||= `Couldn't start the reader: ${e?.message || e}`;
    }
    if (jobs[key] === job) { job.running = false; draw(key); }
  }

  return { start, mount, dispose };
}
