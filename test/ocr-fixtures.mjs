// PRIVATE end-to-end test: real screenshots -> decode -> the app's own pipeline -> real Tesseract.js.
// Needs the git-ignored screenshots and truth.json, plus two packages in a temp directory:
//   npm i --save-exact tesseract.js@5.1.1 sharp@0.34.4      (in a directory OUTSIDE the repo)
//   OCR_NODE_MODULES=<that dir>/node_modules node test/ocr-fixtures.mjs [--variants] [--holdout] [--holdout2] [--holdout3] [--synthetic] [--order] [-v]
// KINGSHOT_OCR_FIXTURES sets the screenshot folder (default ./test_human/ocr).
// Exit codes: 0 = passed, 1 = failed, 77 = SKIPPED (nothing was tested, so it isn't a pass).
// It only prints numbers, never text from the screenshots (names, mail ID). Nothing is uploaded:
// the first run downloads Tesseract's English data, and the images stay on this computer.
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { TYPES } from '../js/db.js';
import { HERO_DB } from '../js/heroes-data.js';
import { autoTop, orderQuestion, STAT_KEYS, statsByOrder } from '../js/ocr-order.js';
import { findStatGrid, statCells } from '../js/ocr-layout.js';
import { readReport, SIDES } from '../js/ocr-report.js';
import { TESSERACT_VERSION, makeOcr } from '../js/ocr.js';

const skip = (why) => { console.log(`SKIPPED (not a pass, nothing was tested): ${why}`); process.exit(77); };
const flags = new Set(process.argv.slice(2)), verbose = flags.has('-v');
const dir = resolve(process.env.KINGSHOT_OCR_FIXTURES || './test_human/ocr');
if (!process.env.OCR_NODE_MODULES) skip('set OCR_NODE_MODULES (see the top of this file)');
const req = createRequire(join(resolve(process.env.OCR_NODE_MODULES), 'x.js'));
let sharp, tess, version;
try { sharp = req('sharp'); tess = req('tesseract.js'); version = JSON.parse(readFileSync(join(resolve(process.env.OCR_NODE_MODULES), 'tesseract.js/package.json'))).version; } catch (e) { skip(`can't load sharp and tesseract.js: ${e.message}`); }
if (version !== TESSERACT_VERSION) { console.error(`FAILED: the browser uses tesseract.js ${TESSERACT_VERSION}, but ${version} is installed here`); process.exit(1); }
const haveReal = existsSync(join(dir, 'truth.json'));
if (!haveReal && !flags.has('--synthetic') && !flags.has('--order')) skip(`no private screenshots in ${dir}`);
if (!haveReal) console.log(`NOTE: no private screenshots in ${dir}, so only the synthetic images are tested.`);

const cache = resolve(process.env.OCR_NODE_MODULES, '..');
const worker = await tess.createWorker('eng', 1, { cachePath: cache });
const ocr = await makeOcr(worker, b => Buffer.from(b));
const decode = async (s) => {
  const { data, info } = await s.flatten({ background: '#fff' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8ClampedArray(data), width: info.width, height: info.height };
};

// ---------------- scoring ----------------
const groups = ['stats', 'counts', 'levels', 'badges', 'hero id', 'hero level', 'stars', 'star sixths', 'widget', 'gear +N', 'gear mastery'];
const newScore = () => Object.fromEntries(groups.map(g => [g, { ok: 0, flagRight: 0, flagWrong: 0, blank: 0, WRONG: 0, n: 0, notes: [] }]));
function tally(score, group, cell, expected, where) {
  const s = score[group]; s.n++;
  where = `${group}: ${where}`;
  const v = cell?.value ?? null, right = v === expected;
  // "Nothing there" is right when the expected value is null and the cell says so confidently.
  if (cell && cell.status === 'ok') { if (right) s.ok++; else { s.WRONG++; s.notes.push(`WRONG ${where}: ${v} (expected ${expected})`); } }
  else if (v == null) { s.blank++; s.notes.push(`blank ${where}`); }
  else { s[right ? 'flagRight' : 'flagWrong']++; s.notes.push(`flagged ${where}: ${v} (expected ${expected}): ${cell.why}`); }
}
// Used when truth.json doesn't name the hero. Identified from public art (see the README).
const HERO_IDS = { inf: 'Helga', arc: 'Saul', cav: 'Jabel' };
// What the app does: if it would fill the stats in without asking, that choice is used here too,
// right or wrong, so a mistake counts. Otherwise this answers the question as a user would: the choice whose stat has the values it shows. One
// side isn't enough, because it can have the same value for two stats (such as Attack and Defense).
// -> { top, auto }, or null unless exactly one choice fits.
const statOf = (truth, side, t, k) => (Array.isArray(truth[side].stats?.[t]) ? truth[side].stats[t][STAT_KEYS.indexOf(k)] : truth[side].stats?.[t]?.[k]);
function answerOrder(r, truth) {
  const auto = autoTop(r.order, TYPES);
  if (auto !== '') return { top: auto, auto: true };
  const { row, choices } = orderQuestion(r.order, TYPES), shown = r.order.rows[row];
  const fit = choices.filter(c => SIDES.every(s => shown[s].value == null || shown[s].value === statOf(truth, s, c.type, c.stat)));
  return fit.length === 1 ? fit[0] : null;
}
function scoreFile(score, file, truth, r) {
  if (r.order) {
    const answer = Array.isArray(truth.left) ? null : answerOrder(r, truth);
    for (const s of SIDES) r.sides[s].stats = statsByOrder(r.order, s, answer?.top, TYPES);
    if (Array.isArray(truth.left)) { score.stats.n++; score.stats.WRONG++; score.stats.notes.push(`WRONG stats: ${file}: asked about a stat table on a hero page`); }
  }
  for (const side of SIDES) {
    const T = truth[side], S = r.sides[side];
    if (Array.isArray(T)) {
      // A hero page has no stats or troops, so any accepted value there is made up (like a number
      // read from governor gear).
      const extra = (group, cell, where) => { if (cell?.status === 'ok' && cell.value != null) { score[group].n++; score[group].WRONG++; score[group].notes.push(`WRONG ${group}: ${file} ${side} ${where}: made-up value ${cell.value}`); } };
      for (const t of TYPES) {
        extra('counts', S.troops[t], t); extra('levels', S.level[t], t); extra('badges', S.tg[t], t);
        for (const k of STAT_KEYS) extra('stats', S.stats[t][k], `${t} ${k}`);
      }
      for (const h of T) {
        const g = S.heroes[h.cls], w = `${file} ${side} ${h.cls}`;
        tally(score, 'hero id', g?.hero, h.hero ?? HERO_IDS[h.cls], w);
        tally(score, 'hero level', g?.level, h.level, w);
        tally(score, 'stars', g?.stars, h.stars, w);
        if (h.sub != null) tally(score, 'star sixths', g && { value: g.stars.sub, status: g.stars.sub == null ? 'missing' : g.stars.status }, h.sub, w);
        tally(score, 'widget', g?.widget, h.widget, w);
        for (const slot of ['helmet', 'gloves', 'chest', 'boots']) {
          tally(score, 'gear +N', g?.gear?.[slot]?.plus, h[slot][0], `${w} ${slot}`);
          tally(score, 'gear mastery', g?.gear?.[slot]?.mastery, h[slot][1], `${w} ${slot}`);
        }
      }
      continue;
    }
    for (const t of TYPES) {
      STAT_KEYS.forEach((k, i) => tally(score, 'stats', S.stats[t][k], T.stats[t][i], `${file} ${side} ${t} ${k}`));
      tally(score, 'counts', S.troops[t], T.troops[t], `${file} ${side} ${t}`);
      tally(score, 'levels', S.level[t], T.level[t], `${file} ${side} ${t}`);
      // A null badge in truth.json means no badge is shown, so anything but 'absent' isn't an ok read.
      const b = S.tg[t];
      const cell = !b || ['unread', 'unknown'].includes(b.state) ? { ...(b || {}), status: 'review', value: b?.value ?? null, why: b?.why || 'not found' } : b;
      tally(score, 'badges', cell, T.tgBadge ? T.tgBadge[t] : null, `${file} ${side} ${t}`);
    }
  }
}
const show = (name, score, ms) => {
  console.log(`\n${name} (${(ms / 1000).toFixed(1)} s)`);
  for (const g of groups) {
    const s = score[g]; if (!s.n) continue;
    console.log(`  ${g.padEnd(13)} ${`${s.ok}/${s.n}`.padEnd(7)} accepted and right | flagged ${s.flagRight} right, ${s.flagWrong} wrong | blank ${s.blank} | WRONG-ACCEPTED ${s.WRONG}`);
    for (const n of s.notes) if (verbose || n.startsWith('WRONG')) console.log(`      ${n}`);
  }
};
const wrongOf = (score) => groups.reduce((n, g) => n + score[g].WRONG, 0);

let failed = false, totalWrong = 0;
if (haveReal) {
  const truth = JSON.parse(readFileSync(join(dir, 'truth.json'), 'utf8'));
  const names = Object.keys(truth).filter(k => !k.startsWith('_'));
  const absent = names.filter(f => !existsSync(join(dir, f)));
  if (absent.length) { console.error(`FAILED: truth.json lists ${absent.length} missing image(s)`); process.exit(1); }
  const base = {}; for (const f of names) base[f] = readFileSync(join(dir, f));
  const size = {}; for (const f of names) size[f] = await sharp(base[f]).metadata();
  const scaled = k => (f) => sharp(base[f]).resize(Math.round(size[f].width * k));
  const jpeg = (make, q) => async (f) => sharp(await (await make(f)).flatten({ background: '#fff' }).jpeg({ quality: q }).toBuffer());
  const same = (f) => sharp(base[f]);
  const cut = (l, t, r, b) => (f) => sharp(base[f]).extract({ left: l, top: t, width: size[f].width - l - r, height: size[f].height - t - b });
  const pad = (p) => async (f) => sharp(await sharp(base[f]).extend({ ...p, background: '#101010' }).png().toBuffer());
  const variants = [['original', same]];
  if (flags.has('--variants')) variants.push(
    ['scale 0.6x', scaled(0.6)], ['scale 0.8x', scaled(0.8)], ['scale 1.5x', scaled(1.5)],
    ['JPEG q80', jpeg(same, 80)], ['JPEG q60', jpeg(same, 60)],
    ['0.6x + JPEG q60', jpeg(scaled(0.6), 60)], ['0.8x + JPEG q80', jpeg(scaled(0.8), 80)], ['1.5x + JPEG q60', jpeg(scaled(1.5), 60)],
    ['crop 237 px off the top', cut(0, 237, 0, 0)], ['crop 170 px off the bottom', cut(0, 0, 0, 170)],
    ['crop 20 px off both sides', cut(20, 0, 20, 0)],
    ['padding 60/40/90/10', pad({ left: 60, right: 40, top: 90, bottom: 10 })],
    ['tablet-like (wide side padding)', pad({ left: 300, right: 300 })],
  );
  // Held-out set: none of these was used while choosing the thresholds.
  if (flags.has('--holdout')) variants.push(
    ['HELD-OUT 0.7x', scaled(0.7)], ['HELD-OUT 1.2x', scaled(1.2)], ['HELD-OUT 2x', scaled(2)],
    ['HELD-OUT JPEG q70', jpeg(same, 70)], ['HELD-OUT JPEG q50', jpeg(same, 50)], ['HELD-OUT 0.9x + JPEG q70', jpeg(scaled(0.9), 70)],
    ['HELD-OUT 1.17x + JPEG q75', jpeg(scaled(1.17), 75)],
    ['HELD-OUT WebP q50', async f => sharp(await sharp(base[f]).webp({ quality: 50 }).toBuffer())],
    ['HELD-OUT blur 0.7', async f => sharp(await sharp(base[f]).blur(0.7).png().toBuffer())],
    ['HELD-OUT nearest 0.85x', f => sharp(base[f]).resize(Math.round(size[f].width * 0.85), null, { kernel: 'nearest' })],
    ['HELD-OUT crop 13/291/7/121', cut(13, 291, 7, 121)],
    ['HELD-OUT darker, less contrast', async f => sharp(await sharp(base[f]).linear(0.88, 6).png().toBuffer())],
  );
  // A second held-out set, run once at the end (the first one showed the 0.7x star problem).
  if (flags.has('--holdout2')) variants.push(
    ['HELD-OUT-2 0.65x', scaled(0.65)], ['HELD-OUT-2 0.75x', scaled(0.75)], ['HELD-OUT-2 1.35x', scaled(1.35)],
    ['HELD-OUT-2 JPEG q85', jpeg(same, 85)], ['HELD-OUT-2 JPEG q55', jpeg(same, 55)], ['HELD-OUT-2 0.72x + JPEG q80', jpeg(scaled(0.72), 80)],
    ['HELD-OUT-2 1.1x + JPEG q65', jpeg(scaled(1.1), 65)], ['HELD-OUT-2 WebP q70', async f => sharp(await sharp(base[f]).webp({ quality: 70 }).toBuffer())],
    ['HELD-OUT-2 blur 1.0', async f => sharp(await sharp(base[f]).blur(1.0).png().toBuffer())],
    ['HELD-OUT-2 crop 5/260/5/60', cut(5, 260, 5, 60)],
  );
  // A third set, also run once, after fixing the blurred-star bug the second set found.
  if (flags.has('--holdout3')) variants.push(
    ['HELD-OUT-3 0.83x', scaled(0.83)], ['HELD-OUT-3 0.95x', scaled(0.95)], ['HELD-OUT-3 1.7x', scaled(1.7)],
    ['HELD-OUT-3 JPEG q75', jpeg(same, 75)], ['HELD-OUT-3 JPEG q45', jpeg(same, 45)],
    ['HELD-OUT-3 1.3x + JPEG q50', jpeg(scaled(1.3), 50)], ['HELD-OUT-3 WebP q60', async f => sharp(await sharp(base[f]).webp({ quality: 60 }).toBuffer())],
    ['HELD-OUT-3 blur 0.85', async f => sharp(await sharp(base[f]).blur(0.85).png().toBuffer())],
    ['HELD-OUT-3 blur 1.2', async f => sharp(await sharp(base[f]).blur(1.2).png().toBuffer())],
    ['HELD-OUT-3 1.5x + blur 1.5', async f => sharp(await scaled(1.5)(f).blur(1.5).png().toBuffer())],
  );
  for (const [name, make] of variants) {
    const score = newScore(), t0 = Date.now();
    for (const f of names) {
      const img = await decode(await make(f));
      scoreFile(score, f, truth[f], await readReport(img, ocr, { heroes: HERO_DB }));
    }
    show(name, score, Date.now() - t0);
    totalWrong += wrongOf(score);
    if (name === 'original' && (score.stats.ok !== score.stats.n || score.counts.ok !== score.counts.n)) {
      console.log('  FAILED: the original screenshots need every stat and troop count accepted and right'); failed = true;
    }
  }
}

// ---------------- synthetic report images (no private data) ----------------
if (flags.has('--synthetic')) {
  let seed = 11; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const LABELS = ['Infantry', 'Cavalry', 'Archer'].flatMap(t => ['Attack', 'Defense', 'Lethality', 'Health'].map(s => `${t} ${s}`));
  const score = newScore(), t0 = Date.now();
  for (let n = 0; n < 8; n++) {
    const W = pick([720, 923, 1080]), k = W / 923, H = Math.round(1250 * k), y0 = 120 + rnd() * 80, font = pick(['Verdana', 'Arial', 'Trebuchet MS']);
    const truth = { left: {}, right: {} };
    let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="100%" height="100%" fill="#e8dcc5"/><g transform="scale(${k})" font-family="${font}" font-weight="bold">`;
    LABELS.forEach((label, i) => {
      const y = y0 + i * 75, v = [0, 1].map(() => +(rnd() < 0.2 ? rnd() * 60 : rnd() * 900 + (rnd() < 0.1 ? 600 : 0)).toFixed(1));
      const t = TYPES[Math.floor(i / 4)], key = STAT_KEYS[i % 4];
      (truth.left[t] ||= {})[key] = v[0]; (truth.right[t] ||= {})[key] = v[1];
      const up = v[0] >= v[1];
      svg += `<rect x="34" y="${y - 38}" width="856" height="75" fill="${i % 2 ? '#faeddd' : '#ebdecb'}"/>`
        + `<text x="223" y="${y + 9}" font-size="27" text-anchor="middle" fill="${up ? '#4caf2a' : '#f02020'}">+${v[0].toFixed(1)}%</text>`
        + `<text x="461" y="${y + 9}" font-size="27" text-anchor="middle" fill="#6b4a3a">${label}</text>`
        + `<text x="699" y="${y + 9}" font-size="27" text-anchor="middle" fill="${up ? '#f02020' : '#4caf2a'}">+${v[1].toFixed(1)}%</text>`;
    });
    svg += '</g></svg>';
    let s = sharp(Buffer.from(svg));
    if (n % 2) s = sharp(await s.flatten({ background: '#fff' }).jpeg({ quality: pick([60, 80]) }).toBuffer());
    const r = await readReport(await decode(s), ocr, { heroes: HERO_DB });
    for (const side of SIDES) for (const t of TYPES) for (const key of STAT_KEYS) tally(score, 'stats', r.sides[side].stats[t][key], truth[side][t][key], `synthetic #${n} ${side} ${t} ${key}`);
  }
  show('synthetic tables: 8 images with random numbers, fonts and sizes, half as JPEG', score, Date.now() - t0);
  totalWrong += wrongOf(score);
}

// ---------------- stats read by order, without readable names ----------------
let filled = 0; // how many tables were filled in without asking
function scoreOrder(score, r, truth, from, where) {
  const before = SIDES.flatMap(s => TYPES.flatMap(t => Object.keys(r.sides[s].stats[t])));
  if (before.length) { score.stats.n++; score.stats.WRONG++; score.stats.notes.push(`WRONG stats: ${where}: ${before.length} stats were used before the question`); }
  const all = TYPES.flatMap(t => STAT_KEYS.map(k => ({ t, k })));
  const expected = (side, { t, k }) => statOf(truth, side, t, k);
  if (!r.order) { for (const s of SIDES) for (const a of all.slice(from)) tally(score, 'stats', null, expected(s, a), `${where} ${s} ${a.t} ${a.k} (no question)`); return; }
  const right = answerOrder(r, truth);
  score.question.n++;
  if (right?.auto) filled++;
  if (right && right.top >= from) score.question.ok++;
  else { score.question.blank++; score.question.notes.push(`blank question: ${where}: ${r.order.rows.length} rows, no single choice fits`); }
  for (const s of SIDES) {
    const stats = right ? statsByOrder(r.order, s, right.top, TYPES) : null;
    for (const a of all.slice(from)) tally(score, 'stats', stats?.[a.t][a.k], expected(s, a), `${where} ${s} ${a.t} ${a.k}`);
  }
}
if (flags.has('--order')) {
  groups.push('question');
  if (haveReal) {
    const truth = JSON.parse(readFileSync(join(dir, 'truth.json'), 'utf8'));
    const files = Object.keys(truth).filter(f => truth[f].left?.stats);
    const score = newScore(), t0 = Date.now();
    for (const f of files) for (const cut of [0, 1, 5]) for (const k of [1, 0.8]) {
      const full = await decode(sharp(readFileSync(join(dir, f))).resize(Math.round((await sharp(join(dir, f)).metadata()).width * k)));
      const g = findStatGrid(full), seen = g.rows.filter(x => x.seen);
      // Cover every stat name with the colour beside it, then cut off the top rows.
      for (const row of g.rows) {
        const c = statCells(full, g, row).label;
        if (!c) continue;
        for (let y = c.y; y < c.y + c.height; y++) for (let x = c.x; x < c.x + c.width; x++) full.data.copyWithin((y * full.width + x) * 4, (y * full.width + c.x) * 4, (y * full.width + c.x) * 4 + 4);
      }
      const top = cut ? Math.round(seen[cut].y - g.pitch / 2) : 0;
      const img = { width: full.width, height: full.height - top, data: full.data.slice(top * full.width * 4) };
      scoreOrder(score, await readReport(img, ocr, { heroes: HERO_DB }), truth[f], cut, `${f} at ${k}x, first ${cut} rows cut off`);
    }
    show(`real reports with the stat names covered, ${files.length} files x 6`, score, Date.now() - t0);
    totalWrong += wrongOf(score);
  }
  let seed = 77; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  // Made-up labels, not the game's own wording. They only have to look like another language.
  const LANGS = {
    Spanish: [['Infantería', 'Caballería', 'Arquero'], ['Ataque', 'Defensa', 'Letalidad', 'Salud'], ','],
    German: [['Infanterie', 'Kavallerie', 'Bogenschützen'], ['Angriff', 'Verteidigung', 'Letalität', 'Gesundheit'], ','],
    French: [['Infanterie', 'Cavalerie', 'Archer'], ['Attaque', 'Défense', 'Létalité', 'Santé'], ','],
    Russian: [['Пехота', 'Кавалерия', 'Лучники'], ['Атака', 'Защита', 'Летальность', 'Здоровье'], ','],
    Japanese: [['歩兵', '騎兵', '弓兵'], ['攻撃力', '防御力', '殺傷力', 'HP'], '.'],
    Chinese: [['步兵', '骑兵', '弓兵'], ['攻击', '防御', '杀伤', '生命'], '.'],
  };
  for (const [lang, [types, stats, point]] of Object.entries(LANGS)) {
    const score = newScore(), t0 = Date.now();
    // Several fonts, because the game's font in each language is unknown.
    for (const [n, cut, font] of [[0, 0, 'Verdana'], [1, 3, 'Arial'], [0, 1, 'Trebuchet MS']]) {
      const W = [923, 1080][n], k = W / 923, truth = { left: { stats: {} }, right: { stats: {} } };
      let svg = '', line = 0;
      TYPES.forEach((t, ti) => STAT_KEYS.forEach((key, si) => {
        const v = SIDES.map(s => ((truth[s].stats[t] ||= {})[key] = +(rnd() * 700 + 20).toFixed(1)));
        if (ti * 4 + si < cut) return;
        const y = 140 + line++ * 75, up = v[0] >= v[1], num = x => `+${x.toFixed(1).replace('.', point)}%`;
        svg += `<rect x="34" y="${y - 38}" width="856" height="75" fill="${line % 2 ? '#faeddd' : '#ebdecb'}"/>`
          + `<text x="223" y="${y + 9}" fill="${up ? '#4caf2a' : '#f02020'}">${num(v[0])}</text><text x="461" y="${y + 9}" fill="#6b4a3a">${types[ti]} ${stats[si]}</text>`
          + `<text x="699" y="${y + 9}" fill="${up ? '#f02020' : '#4caf2a'}">${num(v[1])}</text>`;
      }));
      const s = sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${Math.round(1250 * k)}"><rect width="100%" height="100%" fill="#e8dcc5"/><g transform="scale(${k})" font-family="${font}" font-weight="bold" font-size="27" text-anchor="middle">${svg}</g></svg>`));
      scoreOrder(score, await readReport(await decode(s), ocr, { heroes: HERO_DB }), truth, cut, `${lang}, ${font}, first ${cut} rows cut off`);
    }
    show(`${lang} (made-up report, "${point}" decimals)`, score, Date.now() - t0);
    totalWrong += wrongOf(score);
  }
}

if (flags.has('--order')) console.log(`\nTables filled in without asking: ${filled}`);
await worker.terminate();
console.log(`\nWrong-but-accepted values in every run combined: ${totalWrong}`);
if (totalWrong) failed = true;
console.log(failed ? 'FAILED' : `PASSED${haveReal ? '' : ' (synthetic images only, no private screenshots)'}`);
process.exit(failed ? 1 : 0);
