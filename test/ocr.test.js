// Screenshot-reading unit tests. No screenshots, network or npm packages needed.
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { TYPES } from '../js/db.js';
import { HERO_DB } from '../js/heroes-data.js';
import { HERO_REFS } from '../js/hero-refs.js';
import { BADGE_REFS } from '../js/badge-refs.js';
import { autoTop, heroesInDisplayOrder, orderQuestion, STAT_KEYS, STAT_NAMES, statRowOrder, statsByOrder } from '../js/ocr-order.js';
import { brightInk, components, crop, inkMap, resize, toPGM } from '../js/ocr-image.js';
import { cellShape, combineReads, crossCheckDigits, parseCell, readCell, shapeAgrees, textLine, worldNumbers } from '../js/ocr-cells.js';
import { countStars, findGear, findStatGrid, findTroopStrips, GEAR_SLOTS } from '../js/ocr-layout.js';
import { assignStatRows, dropFalseTroops, parseLabel, pickLevel, readByOrder, readReport } from '../js/ocr-report.js';
import { GRID, MATCH, matchHero } from '../js/hero-match.js';
import { assumedSkillLevels } from '../js/skill-rule.js';
import { applyPatch, buildPatch, heroSkills, issues, makeDraft } from '../js/ocr-patch.js';
import { fromText, keepSide, makeOcr, parseReport } from '../js/ocr.js';
import { parseEdit } from '../js/ocr-ui.js';

let n = 0;
const test = async (name, fn) => { try { await fn(); n++; } catch (e) { console.error(`FAILED: ${name}`); throw e; } };
const ok = (value, extra = {}) => ({ value, status: 'ok', confidence: 95, why: '', ...extra });
const review = (value, why = 'unsure') => ({ value, status: 'review', confidence: 40, why });
const missing = (why = 'could not be read') => ({ value: null, status: 'missing', confidence: 0, why });

// ---------------- drawing helpers ----------------
const image = (w, h, rgb = [235, 222, 203]) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([...rgb, 255], i * 4);
  return { data, width: w, height: h };
};
const rect = (img, x, y, w, h, rgb) => {
  for (let yy = Math.round(y); yy < Math.round(y + h); yy++) for (let xx = Math.round(x); xx < Math.round(x + w); xx++) {
    if (xx >= 0 && yy >= 0 && xx < img.width && yy < img.height) img.data.set([...rgb, 255], (yy * img.width + xx) * 4);
  }
};
const glyph = (x0, y0, w, h) => ({ x0, y0, x1: x0 + w - 1, y1: y0 + h - 1, w, h, area: w * h, cx: x0 + (w - 1) / 2, cy: y0 + (h - 1) / 2, id: x0 + 1 });
// "+570.6%": sign, three digits, point, digit, then the three parts of the "%"
const PCT = [glyph(0, 8, 16, 16), glyph(22, 0, 20, 33), glyph(46, 0, 20, 33), glyph(70, 0, 20, 33), glyph(94, 27, 6, 6), glyph(104, 0, 20, 33), glyph(128, 0, 12, 15), glyph(133, 0, 20, 34), glyph(148, 18, 12, 15)];
const shapeOf = (run, kind) => cellShape({ run, H: 33, top: 0, base: 32 }, kind);

// ---------------- order ----------------
await test('stats are shown in the in-game order: Attack, Defense, Lethality, Health', () => {
  assert.deepEqual(STAT_KEYS, ['atk', 'def', 'let', 'hp']);
  assert.deepEqual(STAT_KEYS.map(k => STAT_NAMES[k]), ['Attack', 'Defense', 'Lethality', 'Health']);
  assert.deepEqual(statRowOrder(TYPES).slice(3, 6), [{ type: 'inf', stat: 'hp' }, { type: 'cav', stat: 'atk' }, { type: 'cav', stat: 'def' }]);
});
await test('heroes are shown inf, cav, arc, and each keeps its own widget and gear', () => {
  const mk = (value, widget, plus) => ({ hero: ok(value), stars: ok(5), level: ok(70), widget: ok(widget), gear: { helmet: { plus: ok(plus), mastery: ok(1) } } });
  // Built in the report's row order: inf, ARC, cav
  const heroes = { inf: mk('Helga', 4, 41), arc: mk('Saul', 3, 42), cav: mk('Jabel', 2, 43) };
  const rows = heroesInDisplayOrder(heroes, TYPES);
  assert.deepEqual(rows.map(r => [r.type, r.hero.hero.value, r.hero.widget.value, r.hero.gear.helmet.plus.value]),
    [['inf', 'Helga', 4, 41], ['cav', 'Jabel', 2, 43], ['arc', 'Saul', 3, 42]]);
  const p = buildPatch(makeDraft({ heroes }), { heroes: true }, HERO_DB);
  assert.deepEqual([p.heroes.cav.hero, p.heroes.cav.widget, p.heroes.cav.gear.helmet.plus.value], ['Jabel', 2, 43]);
  assert.deepEqual([p.heroes.arc.hero, p.heroes.arc.widget], ['Saul', 3]);
  assert.equal(heroesInDisplayOrder({ arc: heroes.arc }, TYPES)[1].hero, null);
});

// ---------------- strict parsing ----------------
await test('percentages need a decimal point with exactly one digit after it', () => {
  assert.equal(parseCell('+570.6%', 'pct').value, 570.6);
  assert.equal(parseCell(' + 12.0 %', 'pct').value, 12);
  assert.equal(parseCell('-3.5%', 'pct').value, -3.5);
  for (const bad of ['+5706%', '+380.47%', '570', '+57.%', '+57O.6%', '', null, '++5.0%', '+007.5%']) assert.equal(parseCell(bad, 'pct'), null, String(bad));
});
await test('troop counts, levels and +N', () => {
  assert.equal(parseCell('397,569', 'count').value, 397569);
  assert.equal(parseCell('950', 'count').value, 950);
  for (const bad of ['397569', '39,75', '1,23,456', ',123']) assert.equal(parseCell(bad, 'count'), null, bad);
  assert.equal(parseCell('Lv. 10.0', 'level').value, 10);
  assert.equal(parseCell('.Lv.5.7.', 'level').value, 5.7);
  assert.equal(parseCell('Lv.84', 'level'), null); // a dropped point is never put back by guessing
  assert.equal(parseCell('Lv. 72', 'lv').value, 72);
  assert.equal(parseCell('+8', 'plus').value, 8);
});
await test('row labels: small typos are fine, unclear labels are not', () => {
  assert.deepEqual(parseLabel('Cavalry Lethality'), { type: 'cav', stat: 'let' });
  assert.deepEqual(parseLabel('lnfantry Defence'), { type: 'inf', stat: 'def' });
  assert.deepEqual(parseLabel('| Archer Heaith'), { type: 'arc', stat: 'hp' });
  for (const bad of ['Infantry', 'Attack', 'Battle Details', '', null]) assert.equal(parseLabel(bad), null);
});

// ---------------- shape checks ----------------
await test('pixel shapes: digit count, decimal point and sign', () => {
  const s = shapeOf(PCT, 'pct');
  assert.deepEqual([s.int, s.frac, s.sign, s.tail.length], [3, 1, '+', 3]);
  assert.equal(shapeAgrees(parseCell('+570.6%', 'pct'), s, 'pct'), 'match');
  assert.equal(shapeAgrees(parseCell('+57.6%', 'pct'), s, 'pct'), 'mismatch'); // a dropped digit
  // Touching digits can't be counted, so the shape can't confirm anything.
  const merged = shapeOf([PCT[0], glyph(22, 0, 44, 33), ...PCT.slice(3)], 'pct');
  assert.equal(shapeAgrees(parseCell('+570.6%', 'pct'), merged, 'pct'), 'unknown');
  // Two joined narrow digits ("71") can be only a little wider than one. "371.8" must not be accepted as "37.8".
  const joined = shapeOf([PCT[0], glyph(22, 0, 23, 33), glyph(48, 0, 37, 33), ...PCT.slice(4)], 'pct');
  const r = combineReads(['+37.8%', '+37.8', '+37.8', '+371.8'].map(t => ({ text: t, confidence: 90 })), joined, 'pct');
  assert.deepEqual([joined.unsure, r.status], [true, 'review']);
  // Troop counts split a wide shape only when it's close to a whole number of digits.
  const count = (w) => shapeOf([glyph(0, 0, 24, 33), glyph(28, 0, 24, 33), glyph(56, 0, 24, 33), glyph(84, 27, 7, 13), glyph(95, 0, w, 33)], 'count');
  assert.deepEqual([count(72).int, count(72).unsure], [6, false]);
  assert.equal(count(60).unsure, true);
});
await test('"Lv. 74": bits of artwork between the dot and the number are left out with the "Lv."', () => {
  const L = glyph(0, 0, 24, 33), v = glyph(30, 12, 20, 21), dot = glyph(54, 27, 6, 6);
  const bits = [glyph(62, 22, 12, 3), glyph(64, 28, 5, 4)], digits = [glyph(84, 0, 22, 33), glyph(110, 0, 30, 33)];
  const s = shapeOf([L, v, dot, ...bits, ...digits], 'lv');
  assert.deepEqual([s.int, s.unsure], [2, false]);
  assert.deepEqual(s.digits, digits);
  assert.deepEqual(s.tail, [L, v, dot, ...bits]);
});
await test('hero levels: yellow (Drill Camp) is only used when white isn\'t clear, and never hides a conflict', () => {
  const pick = (...a) => { const r = pickLevel(...a); return [r.value, r.status]; };
  assert.deepEqual(pick(missing(), ok(74), 16), [74, 'ok']);
  assert.deepEqual(pick(ok(75), ok(74), 16), [75, 'ok']);
  assert.deepEqual(pick(review(75), missing(), 16), [75, 'review']);
  assert.deepEqual(pick(missing(), undefined, 16), [null, 'missing']);
  assert.deepEqual(pick(review(74), ok(74), 16), [74, 'ok']);
  assert.deepEqual(pick(review(14), ok(74), 16), [74, 'review']); // they disagree
  assert.deepEqual(pick(review(14), review(74), 16), [14, 'review']);
  assert.deepEqual(pick(missing(), review(14), 16), [14, 'review']);
  assert.deepEqual(pick(missing(), ok(74), 9), [74, 'review']); // too small
  // The colour of a real Drill Camp level. White filters lose it, and the yellow one doesn't pick up white, blonde hair or orange.
  const ink = (rgb, colour) => brightInk(image(1, 1, rgb), colour).ink[0];
  assert.ok(ink([245, 232, 114], 'yellow') > 200 && ink([245, 232, 114], 'white') < 110 && ink([245, 232, 114], 'core') < 110);
  for (const rgb of [[255, 255, 255], [230, 150, 60], [247, 150, 90]]) assert.ok(ink(rgb, 'yellow') < 110, rgb.join());
});
await test('a comma only counts as the decimal point when other number formats are allowed', () => {
  // A tall comma whose tail goes below the line.
  const run = PCT.map((c, i) => (i === 4 ? glyph(94, 24, 12, 17) : c)), line = { run, H: 33, top: 0, base: 32 };
  const s = cellShape(line, 'pct', { comma: true });
  assert.deepEqual([s.int, s.frac, s.unsure], [3, 1, false]);
  assert.equal(cellShape(line, 'pct').int, null);
  // A mark of the same size on or above the line isn't one.
  for (const y of [10, 15]) assert.equal(cellShape({ ...line, run: run.map((c, i) => (i === 4 ? glyph(94, y, 12, 17) : c)) }, 'pct', { comma: true }).int, null);
  assert.deepEqual(cellShape({ ...line, run: PCT }, 'pct', { comma: true }), shapeOf(PCT, 'pct')); // a normal point still works
});
await test('textLine drops specks and picks the run nearest the anchor', () => {
  const run = [glyph(40, 10, 20, 30), glyph(64, 10, 20, 30)], other = [glyph(150, 10, 20, 30)], speck = glyph(2, 2, 2, 2);
  assert.deepEqual(textLine([speck, ...run, ...other], 180, 50, 'right').run, other);
  assert.deepEqual(textLine([speck, ...run, ...other], 130, 50, 'centre').run, run);
  assert.equal(textLine([speck], 100, 50), null);
});

// ---------------- combining reads ----------------
const R = (text, confidence = 90) => ({ text, confidence });
await test('only agreeing reads that match the pixels are accepted', () => {
  const s = shapeOf(PCT, 'pct');
  const good = combineReads([R('+570.6%'), R('+570.6')], s, 'pct');
  assert.deepEqual([good.value, good.status], [570.6, 'ok']);
  assert.equal(combineReads([R('+570.6%')], s, 'pct').status, 'review');
  assert.equal(combineReads([R('+570.6%', 40), R('+570.6', 40)], s, 'pct').status, 'review');
  assert.equal(combineReads([R('+570.6%'), R('+578.6')], s, 'pct').status, 'review'); // conflict
  assert.equal(combineReads([R('+570.6%'), R('+570.6%')], null, 'pct').status, 'review'); // no pixel check
});
await test('a dropped decimal point is never turned into a value', () => {
  const s = shapeOf(PCT, 'pct');
  assert.deepEqual([combineReads([R('+5706%'), R('5706')], s, 'pct').value, combineReads([R('+5706%'), R('5706')], s, 'pct').status], [null, 'missing']);
  // "5706" backs up a complete "570.6" read, because the point is visible in the pixels.
  assert.equal(combineReads([R('+570.6%'), R('+5706')], s, 'pct').status, 'ok');
  assert.equal(combineReads([R('+570.6%'), R('+5708')], s, 'pct').status, 'review');
});
await test('agreeing reads that contradict the pixels are flagged', () => {
  const s = shapeOf(PCT, 'pct');
  assert.equal(combineReads([R('+57.6%'), R('+57.6%')], s, 'pct').status, 'review');
  assert.equal(combineReads([R('+57.6%')], s, 'pct').value, null);
  const five = { int: 5, frac: 0, sign: '', unsure: false, digits: [], tail: [] };
  const two = [R('11,768'), R('11,768'), R('1,768'), R('1,768')];
  assert.deepEqual([combineReads(two, five, 'count').value, combineReads(two, five, 'count').status], [11768, 'ok']);
  assert.equal(combineReads(two, five, 'count', { flat: false }).status, 'review'); // over artwork, the pixels can be wrong too
});
await test('signs: a worn-away plus is not a minus, and negatives are always flagged', () => {
  const flatSign = shapeOf([glyph(0, 14, 16, 4), ...PCT.slice(1)], 'pct');
  assert.equal(flatSign.sign, '-');
  assert.deepEqual([combineReads([R('+570.6%'), R('570.6')], flatSign, 'pct').value, combineReads([R('+570.6%'), R('570.6')], flatSign, 'pct').status], [570.6, 'ok']);
  assert.equal(combineReads([R('570.6%'), R('570.6')], flatSign, 'pct').status, 'review');
  const neg = combineReads([R('-570.6%'), R('-570.6')], flatSign, 'pct');
  assert.deepEqual([neg.value, neg.status], [-570.6, 'review']);
});
await test('cross-check: a digit that looks like a different digit is flagged but not changed', () => {
  const A = { aspect: 0.6, v: new Array(140).fill(0).map((_, i) => (i % 2 ? 1 : 0)) };
  const B = { aspect: 0.6, v: new Array(140).fill(0).map((_, i) => (i % 3 ? 1 : 0)) };
  const cell = (d, g) => ({ value: +d, status: 'ok', why: '', parsed: { int: d, frac: '' }, glyphs: [g] });
  const cells = [cell('3', A), cell('3', A), cell('3', A), cell('8', B), cell('8', B), cell('8', B), cell('8', A)];
  crossCheckDigits(cells);
  assert.deepEqual(cells.map(c => c.status), ['ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'review']);
  assert.equal(cells[6].value, 8);
});
await test('readCell: a blank region is missing, and wrong OCR never gets accepted', async () => {
  assert.equal((await readCell(async () => R('+1.0%'), null, { kind: 'pct', textH: 20 })).status, 'missing');
  const blank = await readCell(async () => R('+123.4%'), image(120, 40), { kind: 'pct', textH: 20 });
  assert.deepEqual([blank.value, blank.status], [null, 'missing']);
  // Two bars of ink that the OCR claims say "+123.4%"
  const img = image(120, 40); rect(img, 40, 10, 10, 20, [60, 170, 40]); rect(img, 60, 10, 10, 20, [60, 170, 40]);
  assert.notEqual((await readCell(async () => R('+123.4%'), img, { kind: 'pct', textH: 20 })).status, 'ok');
});

// ---------------- label vs position ----------------
const L = (type, stat) => ({ type, stat });
await test('labels decide the stat, and a label in the wrong place is flagged', () => {
  const order = statRowOrder(TYPES);
  // Scrolled: the first visible row is Infantry Lethality
  const rows = order.slice(2).map((o, i) => ({ k: i, label: { ...o } }));
  assert.ok(assignStatRows(rows).every(r => !r.conflict));
  const swapped = rows.map(r => ({ ...r })); swapped[4] = { k: 4, label: L('arc', 'hp') }; // really Cavalry Lethality
  const out = assignStatRows(swapped);
  assert.match(out[4].conflict, /more than one row/);
  assert.match(out[9].conflict, /more than one row/);
  assert.equal(out.filter(r => r.conflict).length, 2);
  const one = [0, 1, 2].map(k => ({ k, label: { ...order[k] } })); one[1] = { k: 1, label: L('cav', 'hp') };
  assert.match(assignStatRows(one)[1].conflict, /disagree/);
  assert.equal(assignStatRows(one)[1].label.stat, 'hp'); // kept from the label, never swapped by position
});
await test('reading by order: a full table has one choice, and a cut-off one has several', () => {
  const rows = n => ({ rows: Array.from({ length: n }, (_, i) => ({ left: ok(100 + i), right: ok(200 + i), label: null })) });
  const full = orderQuestion(rows(12), TYPES);
  assert.deepEqual(full, { row: 0, choices: [{ top: 0, type: 'inf', stat: 'atk' }] });
  const cut = orderQuestion(rows(10), TYPES);
  assert.deepEqual(cut.choices.map(c => c.type + c.stat), ['infatk', 'infdef', 'inflet']);
  // The first row's values weren't read, so it asks about the next row. The choices move with it.
  const unread = rows(11);
  Object.assign(unread.rows[0], { left: missing(), right: missing() });
  assert.deepEqual(orderQuestion(unread, TYPES), { row: 1, choices: [{ top: 0, type: 'inf', stat: 'def' }, { top: 1, type: 'inf', stat: 'let' }] });
  // Every side and stat, for every possible choice.
  for (const n of [4, 9, 12]) for (const { top } of orderQuestion(rows(n), TYPES).choices) {
    const l = statsByOrder(rows(n), 'left', top, TYPES), r = statsByOrder(rows(n), 'right', top, TYPES);
    statRowOrder(TYPES).forEach(({ type, stat }, i) => {
      const at = i - top, here = at >= 0 && at < n;
      assert.deepEqual([l[type][stat]?.value, r[type][stat]?.value], here ? [100 + at, 200 + at] : [undefined, undefined]);
    });
  }
  // Not answered, or impossible: no stats.
  for (const top of ['', null, undefined, -1, 1, 1.5]) assert.deepEqual(statsByOrder(rows(12), 'left', top, TYPES), { inf: {}, cav: {}, arc: {} });
  // A side that was left out stays empty.
  const one = rows(12); one.rows.forEach(x => { x.right = null; });
  assert.deepEqual(statsByOrder(one, 'right', 0, TYPES), { inf: {}, cav: {}, arc: {} });
});
await test('reading by order: only a full, readable table with no conflicting names is filled in without asking', () => {
  const rows = (n, change = () => {}) => { const o = { rows: Array.from({ length: n }, (_, i) => ({ left: ok(i), right: ok(i), label: null })) }; change(o.rows); return autoTop(o, TYPES); };
  assert.equal(rows(12), 0);
  for (const n of [4, 10, 11, 13]) assert.equal(rows(n), '', `${n} rows`);
  // One value in each row is enough (the other may be blank, or that side may be left out).
  assert.equal(rows(12, r => { r[0].left = missing(); r[5].right = null; }), 0);
  assert.equal(rows(12, r => { r.forEach(x => { x.right = null; }); }), 0);
  assert.equal(rows(12, r => { r[11].left = missing(); r[11].right = missing(); }), '', 'a row with no values might not be a stat');
  assert.equal(rows(12, r => { r[4].label = L('cav', 'atk'); }), 0);
  assert.equal(rows(12, r => { r[4].label = L('inf', 'hp'); }), '', 'a name that was read disagrees');
});
await test('reading by order: a name that was read and does not fit flags every value', () => {
  const order = { rows: Array.from({ length: 10 }, (_, i) => ({ left: i ? ok(i) : missing(), right: ok(i), label: i === 3 ? L('cav', 'atk') : null })) };
  assert.equal(statsByOrder(order, 'left', 1, TYPES).cav.atk.status, 'ok'); // row 3 from Infantry Defense is Cavalry Attack
  const bad = statsByOrder(order, 'left', 0, TYPES);
  assert.deepEqual([bad.inf.atk.status, bad.inf.def.status, bad.inf.def.value], ['missing', 'review', 1]);
  assert.ok(Object.values(bad).flatMap(o => Object.values(o)).every(c => c.status !== 'ok' && /doesn’t fit/.test(c.why)));
});
await test('reading by order: guessed rows around the table are left out, unless both values can be read', async () => {
  // Rows 0-19, with the table at 4-15. `seen` is where red or green text was found.
  const make = seen => Array.from({ length: 20 }, (_, k) => ({ k, seen: seen(k), label: null, cells: { left: k, right: k + 0.5 } }));
  const read = async c => (c >= 4 && c < 16 ? ok(c) : missing());
  const tops = async (...a) => (await readByOrder(...a))?.rows.map(r => r.left.value);
  const all = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
  assert.deepEqual(await tops(make(k => k >= 4 && k < 16), read), all);
  assert.deepEqual(await tops(make(k => k >= 6 && k < 14), read), all); // equal values aren't red or green
  assert.deepEqual(await tops(make(k => k === 4 || k === 15), read), all);
  // Only one side could be read, so it might not be a stat row.
  assert.deepEqual(await tops(make(k => k >= 6 && k < 14), async c => (c === 5 ? missing() : read(c))), all.slice(2));
  // It never grows past 12 rows, and too many seen rows can't be the stat table.
  assert.equal((await tops(make(k => k >= 4 && k < 16), async c => ok(c))).length, 12);
  assert.equal(await tops(make(k => k >= 3 && k < 16), read), undefined);
  assert.equal(await tops(make(() => false), read), undefined);
  assert.equal(await tops(make(k => k >= 4 && k < 7), async c => (c >= 4 && c < 7 ? ok(c) : missing())), undefined); // too short
  assert.equal(await tops(make(k => k >= 4 && k < 16), async c => (c < 8 ? read(c) : missing())), undefined); // mostly unreadable
  assert.equal(await tops(make(k => k >= 4 && k < 16).filter(r => r.k !== 9), read), undefined); // a row is missing
});
await test('number formats: other languages use the same strict checks, and English reads are unchanged', async () => {
  const asked = [];
  const as = async (text, kind, chars) => {
    const r = await worldNumbers(async (b, o) => { asked.push(o.chars); return R(text); })(kind)(null, { chars: chars ?? { pct: '+-0123456789.%', count: '0123456789,', level: 'Lv.0123456789' }[kind] });
    return parseCell(r.text, kind)?.value ?? null;
  };
  for (const [text, v] of [['+313,6%', 313.6], ['+313.6%', 313.6], ['-5,0 %', -5], ['+1.234,5%', null], ['+313,65%', null], ['+3136%', null]]) assert.equal(await as(text, 'pct'), v, text);
  for (const [text, v] of [['397.569', 397569], ['397 569', 397569], ["1'234'567", 1234567], ['397,569', 397569], ['313.6', null], ['39.75', null], ['12.3456', null], ['397569', null]]) assert.equal(await as(text, 'count'), v, text);
  assert.deepEqual([await as('Lv.8,7', 'level'), await as('Lv.8.7', 'level')], [8.7, 8.7]);
  assert.deepEqual(asked.slice(0, 1), ['+-0123456789.%,']);
  asked.length = 0;
  await as('12', 'pct', '0123456789'); // reading digits on their own doesn't allow a comma
  assert.deepEqual(asked, ['0123456789']);
  for (const text of ['+313,6%', '+313,65%']) assert.equal(parseCell(text, 'pct'), null);
  for (const text of ['397.569', '397 569.0']) assert.equal(parseCell(text, 'count'), null);
});
await test('keeping one side also keeps only its values when reading by order', () => {
  const report = { sides: { left: {}, right: {} }, order: { rows: [{ left: ok(1), right: ok(2), label: null }] } };
  assert.deepEqual(keepSide(report, 'left').order.rows[0].right, null);
  assert.equal(keepSide(report, 'right').order.rows[0].right.value, 2);
  assert.equal(keepSide({ sides: {}, order: null }, 'left').order, null);
});
await test('an unreadable label is never filled in from its position', () => {
  const order = statRowOrder(TYPES);
  const rows = [0, 1, 2, 3].map(k => ({ k, label: k === 2 ? null : { ...order[k] } }));
  const out = assignStatRows(rows);
  assert.equal(out[2].label, null);
  assert.deepEqual(out[2].expected, L('inf', 'let'));
});

// ---------------- geometry ----------------
const GREEN = [60, 170, 40], RED = [230, 20, 20];
function drawTable(k, dy, { skip = [], swap = false, dx = 0 } = {}) {
  const img = image(Math.round((923 + 2 * dx) * k), Math.round(1100 * k));
  for (let i = 0; i < 12; i++) {
    if (skip.includes(i)) continue;
    for (const [cx, rgb] of [[223, swap ? RED : GREEN], [699, swap ? GREEN : RED]]) for (let g = 0; g < 5; g++) rect(img, (cx + dx - 59 + g * 25) * k, (dy + i * 75 - 11) * k, 18 * k, 22 * k, rgb);
  }
  return img;
}
await test('the stat grid is found at any scale, scroll offset and side padding, whichever side is green', () => {
  for (const [k, dy, o] of [[1, 100, {}], [0.6, 160, { swap: true }], [1.5, 60, {}], [0.8, 130, { dx: 150 }]]) {
    const g = findStatGrid(drawTable(k, dy, o));
    assert.ok(g, `k=${k}`);
    assert.ok(Math.abs(g.pitch - 75 * k) < 1.2, `pitch ${g.pitch} at ${k}x`);
    assert.ok(Math.abs(g.xL - (223 + (o.dx || 0)) * k) < 4 && Math.abs(g.xR - (699 + (o.dx || 0)) * k) < 4);
    assert.equal(g.rows.filter(r => r.seen).length, 12);
  }
});
await test('rows whose coloured text was missed are still in the grid, in the right place', () => {
  const g = findStatGrid(drawTable(1, 100, { skip: [4, 5] }));
  for (const i of [4, 5]) assert.ok(g.rows.some(r => Math.abs(r.y - (100 + i * 75)) < 3 && !r.seen));
  assert.equal(findStatGrid(image(400, 400)), null);
});
const tile = (x0, y1, size = 113, extra = 0) => ({ x0, y0: y1 - size - extra + 1, x1: x0 + size + extra - 1, y1, w: size + extra, h: size + extra });
await test('troop strips: three tiles per side, and a badge that sticks out does not shift the tile', () => {
  const badged = [57, 184, 311].map(x => tile(x, 593, 113, 7)), plain = [501, 628, 755].map(x => tile(x, 593));
  const [s] = findTroopStrips(image(923, 700), [...badged, ...plain]);
  assert.ok(s.sides[0] && s.sides[1]);
  assert.ok(Math.abs(s.sides[0][0].x - 57) < 2 && Math.abs(s.sides[0][0].y - s.sides[1][0].y) < 2);
});
await test('a missing tile is only inferred from the other side, and is marked', () => {
  const left = [57, 184, 311].map(x => tile(x, 593));
  const [s] = findTroopStrips(image(923, 700), [...left, tile(628, 593), tile(755, 593)]);
  assert.deepEqual(s.sides[1].map(t => !!t.inferred), [true, false, false]);
  const [only] = findTroopStrips(image(923, 700), left);
  assert.deepEqual([!!only.sides[0], only.sides[1]], [true, null]);
  assert.deepEqual(findTroopStrips(image(923, 700), [tile(57, 593), tile(184, 593)]), []);
});
await test('gear slots are mirrored: the widget is always next to the portrait', () => {
  const img = image(923, 2000), T = 70, at = (x, y) => ({ x0: x, y0: y, w: T, h: T });
  const L1 = findGear(img, { x: 58, y: 1255, size: 110 }, [at(185, 1251), at(262, 1251), at(338, 1251), at(185, 1327), at(262, 1327)]);
  const R1 = findGear(img, { x: 755, y: 1258, size: 110 }, [at(514, 1251), at(591, 1251), at(667, 1251), at(591, 1327), at(667, 1327)]);
  const xs = (g) => Object.fromEntries(GEAR_SLOTS.flat().map(s => [s, g.slots[s]?.x]));
  assert.equal(L1.side, 'left'); assert.equal(R1.side, 'right');
  assert.deepEqual(xs(L1), { widget: 185, helmet: 262, gloves: 338, chest: 185, boots: 262 });
  assert.deepEqual(xs(R1), { widget: 667, helmet: 591, gloves: 514, chest: 667, boots: 591 });
  assert.equal(findGear(img, { x: 400, y: 400, size: 110 }, []).side, null);
});

await test('stars: a star is only "not full" if a segment is clearly empty', () => {
  const F = [1, 1, 1, 1, 1, 1], E = [0, 0, 0, 0, 0, 0], get = (...a) => { const r = countStars(...a); return [r.stars, r.sub, r.status]; };
  assert.deepEqual(get([F, F, F, F, F]), [5, 0, 'ok']);
  assert.deepEqual(get([F, F, F, F, [1, 0, 0, 0, 0, 0]]), [4, 1, 'ok']);
  assert.deepEqual(get([F, F, F, F, [1, 1, 0.5, 0, 0, 0]]), [4, null, 'ok']);
  assert.deepEqual(get([F, F, F, F, [1, 1, 1, 0.5, 1, 1]]), [4, null, 'review']); // could be 5 stars
  assert.deepEqual(get([F, [1, 1, 1, 1, 1, 0.5], E, E, E]), [1, null, 'review']);
  assert.equal(get([F, F, E, F, E])[2], 'missing');
  assert.equal(get([F, F, F, F, F], 60)[2], 'review'); // too small
  assert.deepEqual(get([F, F, F, E, E], 88), [3, null, 'ok']); // one filled segment could be hidden, so only full stars count
  assert.deepEqual([get([F, F, F, E, E], 112), get([F, F, F, F, F], 88)], [[3, 0, 'ok'], [5, 0, 'ok']]);
});

// ---------------- images ----------------
await test('image helpers: crop limits, resize, components, ink colours and PGM', () => {
  const img = image(40, 20);
  assert.equal(crop(img, 100, 100, 5, 5), null);
  assert.equal(crop(img, -5, -5, 20, 20).width, 15);
  assert.deepEqual([resize(img, 80, 40).width, resize(img, 80, 40).data[0]], [80, 235]);
  assert.equal(components(new Uint8Array([1, 0, 0, 1, 0, 0, 0, 0, 1]), 3, 3).length, 2);
  for (const rgb of [GREEN, RED, [110, 80, 70]]) {
    const t = image(40, 20); rect(t, 15, 5, 8, 10, rgb);
    const m = inkMap(t);
    assert.ok(m.ink[10 * 40 + 18] > 230 && m.ink[0] < 10);
  }
  const pgm = toPGM({ ink: new Uint8ClampedArray([0, 255]), width: 2, height: 1 }, 0);
  assert.deepEqual([new TextDecoder().decode(pgm.slice(0, 11)), pgm[11], pgm[12]], ['P5\n2 1\n255\n', 255, 0]);
});
await test('a plain image gives no results and no made-up values', async () => {
  const r = await readReport(image(300, 600), async () => R('+999.9% Infantry Attack'), { heroes: HERO_DB });
  assert.deepEqual(r.found, { stats: false, troops: false, heroes: false });
  assert.deepEqual(r.sides.left.heroes, {});
});

// ---------------- hero identity ----------------
function portraitFrom(ref) {
  // A portrait whose middle band is exactly the reference's colour grid
  const W = 240, H = 240, img = image(W, H, [247, 154, 75]);
  const x0 = Math.round(GRID.u0 * W), y0 = Math.round(GRID.v0 * H), bw = Math.round((GRID.u1 - GRID.u0) * W), bh = Math.round((GRID.v1 - GRID.v0) * H);
  for (let i = 0; i < GRID.w * GRID.h; i++) {
    if (ref.m[i] !== '1') continue;
    rect(img, x0 + (i % GRID.w) * bw / GRID.w, y0 + Math.floor(i / GRID.w) * bh / GRID.h, bw / GRID.w, bh / GRID.h, [0, 1, 2].map(c => parseInt(ref.d[i * 3 + c], 16) * 17));
  }
  return img;
}
await test('every hero has a valid descriptor, and there are three class badges', () => {
  // No portraits for Gen 7 yet: screenshots leave those heroes for the user to pick.
  assert.deepEqual(Object.keys(HERO_REFS).sort(), Object.keys(HERO_DB).filter(h => HERO_DB[h].gen < 7).sort());
  for (const r of Object.values(HERO_REFS)) assert.ok(/^[0-9a-f]{216}$/.test(r.d) && /^[01]{72}$/.test(r.m));
  for (const t of TYPES) assert.match(BADGE_REFS[t], /^[0-9a-f]{144}$/);
});
await test('each hero matches its own class, and a removed (unknown) hero is rejected', () => {
  for (const [name, ref] of Object.entries(HERO_REFS)) {
    const img = portraitFrom(ref), cls = HERO_DB[name].cls;
    assert.equal(matchHero(img, HERO_REFS, { cls, heroes: HERO_DB }).hero, name, name);
    const { [name]: _, ...rest } = HERO_REFS;
    const r = matchHero(img, rest, { cls, heroes: HERO_DB });
    assert.equal(r.hero, null, `${name} without its reference`);
    assert.ok(r.candidates.length && r.candidates.every(c => HERO_DB[c.name].cls === cls));
  }
});
await test('no class badge, or two similar heroes: suggestions only, nothing preselected', () => {
  const ref = HERO_REFS.Helga, img = portraitFrom(ref);
  const r = matchHero(img, HERO_REFS, { heroes: HERO_DB });
  assert.deepEqual([r.hero, r.candidates.length], [null, 3]);
  const twin = matchHero(img, { A: ref, B: ref }, { cls: 'inf', heroes: { A: { cls: 'inf' }, B: { cls: 'inf' } } });
  assert.equal(twin.hero, null);
  assert.ok(twin.margin < MATCH.minMargin);
});

// ---------------- assumed skills ----------------
await test('skill levels are only assumed where the rule is sourced (4 stars or more)', () => {
  assert.deepEqual(assumedSkillLevels({ stars: 5, rarity: 'legendary' }).levels, [5, 5, 5]);
  assert.deepEqual(assumedSkillLevels({ stars: 4, rarity: 'epic' }).levels, [5, 5, null]);
  for (const o of [{ stars: 3, rarity: 'legendary' }, { stars: 0, rarity: 'epic' }, { stars: null, rarity: 'legendary' }, { stars: 5 }, { stars: 5, rarity: 'rare' }, { stars: 6, rarity: 'epic' }, { stars: 4.5, rarity: 'epic' }, {}, undefined]) {
    const r = assumedSkillLevels(o);
    assert.deepEqual([r.levels, r.assumed], [[null, null, null], false], JSON.stringify(o));
    assert.ok(r.reason);
  }
  assert.match(assumedSkillLevels({ stars: 5, rarity: 'legendary' }).reason, /assumed, not read/);
});

// ---------------- drafts and patches ----------------
const sample = () => ({
  stats: { inf: { atk: ok(570.6), def: review(549.7), let: missing(), hp: ok(540.2) }, cav: {}, arc: {} },
  troops: { inf: ok(100), cav: review(200) },
  level: { inf: ok(10), cav: ok(8.4), arc: ok(5.7) },
  tg: { inf: ok(2, { state: 'badge' }), cav: { ...ok(null), state: 'absent' }, arc: { ...missing('unreadable badge'), state: 'unread' } },
  heroes: {
    inf: { hero: ok('Helga', { candidates: [{ name: 'Helga', score: 0.95 }] }), stars: ok(4, { sub: 1 }), level: ok(72), widget: ok(4), gear: {} },
    arc: { hero: missing('Unknown: pick a hero'), stars: ok(5), level: ok(70), widget: missing(), gear: {} },
  },
});
const all = { stats: true, troops: true, level: true, heroes: true };
await test('only clean or confirmed values go into the patch, and it is keyed by name', () => {
  const d = makeDraft(sample());
  let p = buildPatch(d, all, HERO_DB);
  assert.deepEqual(p.stats, { inf: { atk: 570.6, hp: 540.2 } });
  assert.deepEqual(p.troops, { inf: 100 });
  assert.deepEqual(Object.keys(p.heroes), ['inf']); // an unknown hero is never applied
  d.stats.inf.def.confirmed = true;
  p = buildPatch(d, all, HERO_DB);
  assert.equal(p.stats.inf.def, 549.7);
  assert.deepEqual(buildPatch(d, { stats: true }, HERO_DB), { stats: { inf: { atk: 570.6, def: 549.7, hp: 540.2 } } });
  assert.deepEqual(buildPatch(d, {}, HERO_DB), {});
});
await test('TrueGold: no badge is null, and an unreadable badge is left out (never null)', () => {
  const d = makeDraft(sample()), p = buildPatch(d, all, HERO_DB);
  assert.deepEqual(p.level, { inf: 10, cav: 8.4, arc: 5.7 });
  assert.deepEqual(p.tg, { inf: 2, cav: null });
  const flagged = sample(); flagged.tg.inf = { ...review(2), state: 'unread' };
  const f = makeDraft(flagged);
  assert.equal('inf' in buildPatch(f, all, HERO_DB).tg, false);
  Object.assign(f.tg.inf, { value: 'none', confirmed: true });
  assert.equal(buildPatch(f, all, HERO_DB).tg.inf, null);
  assert.equal(makeDraft({}).tg.inf.value, null);
});
await test('assumed skills need a known hero and known stars, and typed levels take priority', () => {
  const h = makeDraft(sample()).heroes.inf;
  assert.deepEqual([heroSkills(h, HERO_DB).levels, heroSkills(h, HERO_DB).assumed], [[5, 5, 5], [true, true, true]]);
  h.skills[1] = 3;
  assert.deepEqual([heroSkills(h, HERO_DB).levels, heroSkills(h, HERO_DB).assumed], [[5, 3, 5], [true, false, true]]);
  h.stars = { ...h.stars, status: 'review' };
  assert.deepEqual(heroSkills(h, HERO_DB).levels, [null, 3, null]);
});
await test('the list of cells to check is in the in-game order', () => {
  const d = makeDraft(sample());
  const labels = issues(d).map(i => i.label);
  assert.deepEqual(labels, ['Infantry Defense', 'Infantry Lethality', 'Cavalry troop count', 'Archer TrueGold badge', 'Archer hero', 'Archer widget level']);
});
const side = () => ({
  role: 'garrison', widgetNotInReport: true, custom: { keep: 1 }, statMode: 'build', leaderPreset: 'offense',
  stats: { inf: { atk: 1, def: 2, let: 3, hp: 4 }, cav: { atk: 5, def: 6, let: 7, hp: 8 }, arc: {} },
  leaderTroops: { inf: 1, cav: 2, arc: 3 }, tiers: { inf: 'T10', cav: 'T10', arc: 'T9' },
  leaderTiers: { inf: 'T9', cav: 'T11' }, joiners: [{ tiers: { inf: 'T8', arc: 'T7' } }, {}],
  leaders: { inf: { hero: 'Amadeus', lv: [1, 2, 3], widget: 9, note: 'mine' }, cav: { hero: 'Jabel', lv: [4, 4, 4], widget: 6 } },
});
const okLevel = ({ level, tg }) => ({ ok: true, id: `L${level}${tg ? `-TG${tg}` : ''}`, approx: true, conf: 'approx', note: '' });
await test('applying never overwrites with blanks and leaves role, widgetNotInReport and other fields alone', () => {
  const s = side();
  const r = applyPatch(s, { stats: { inf: { atk: 570.6, let: null, def: NaN } }, troops: { inf: 100, cav: null }, heroes: { inf: { hero: 'Helga' } } }, { heroes: HERO_DB });
  assert.deepEqual(s.stats.inf, { atk: 570.6, def: 2, let: 3, hp: 4 });
  assert.deepEqual(s.leaderTroops, { inf: 100, cav: 2, arc: 3 });
  assert.deepEqual([s.role, s.widgetNotInReport, s.custom.keep, s.leaders.inf.note], ['garrison', true, 1, 'mine']);
  assert.deepEqual(s.leaders.inf.lv, [1, 2, 3]);
  assert.equal(s.leaders.inf.widget, 9); // unknown is never turned into 0...
  assert.ok(r.skipped.some(x => /widget level is unknown/.test(x)) && r.skipped.some(x => /skill levels are unknown/.test(x))); // ...but is reported
  assert.equal(s.leaderPreset, 'none');
});
await test('applying report stats turns off "account only" so nothing is counted twice; heroes alone do not', () => {
  const a = side(); applyPatch(a, { stats: { inf: { atk: 1 } } }, { heroes: HERO_DB });
  assert.equal(a.statMode, 'report');
  const b = side(); applyPatch(b, { heroes: { inf: { hero: 'Helga', widget: 4, skills: [5, null, 2], skillsAssumed: true } } }, { heroes: HERO_DB });
  assert.equal(b.statMode, 'build');
  assert.deepEqual([b.leaders.inf.hero, b.leaders.inf.widget, b.leaders.inf.lv], ['Helga', 4, [5, 2, 2]]);
});
await test('bad heroes and widget levels are refused', () => {
  const s = side();
  const r = applyPatch(s, { heroes: { inf: { hero: 'Jabel' }, cav: { hero: 'constructor' }, arc: { hero: 'Saul', widget: 11, skills: [9, -1, 2.5] } } }, { heroes: HERO_DB });
  assert.deepEqual([s.leaders.inf.hero, s.leaders.cav.hero, s.leaders.arc.hero, s.leaders.arc.widget], ['Amadeus', 'Jabel', 'Saul', undefined]);
  assert.equal(r.skipped.filter(x => /not a known/.test(x)).length, 2);
});
await test('levels: the passed-in function sets the tier and clears row tiers for that type only', () => {
  const s = side();
  const calls = [];
  const r = applyPatch(s, { level: { inf: 8.4, cav: 10, arc: 5.7 }, tg: { inf: null, cav: 2 } }, { heroes: HERO_DB, resolveLevel: (q) => { calls.push(q); return okLevel(q); } });
  assert.deepEqual(calls, [{ level: 8.4, tg: null }, { level: 10, tg: 2 }]);
  assert.deepEqual(s.tiers, { inf: 'L8.4', cav: 'L10-TG2', arc: 'T9' });
  assert.deepEqual([s.leaderTiers, s.joiners[0].tiers], [{}, { arc: 'T7' }]);
  assert.ok(r.skipped.some(x => /Archer level: set the TrueGold badge/.test(x))); // unknown isn't "no badge"
});
await test('levels: a refused level, or no function, changes nothing', () => {
  for (const resolveLevel of [() => ({ ok: false, reason: 'outside the sourced tiers' }), null]) {
    const s = side(), r = applyPatch(s, { level: { inf: 99 }, tg: { inf: null } }, { heroes: HERO_DB, resolveLevel });
    assert.deepEqual([s.tiers, s.leaderTiers, s.joiners], [side().tiers, side().leaderTiers, side().joiners]);
    assert.match(r.skipped[0], resolveLevel ? /outside the sourced tiers/ : /not supported/);
  }
});

// ---------------- edits, fallback and OCR queue ----------------
await test('typed edits are checked, and blank stays blank', () => {
  assert.equal(parseEdit(['stats', 'inf', 'atk'], '+570.6%'), 570.6);
  assert.equal(parseEdit(['troops', 'inf'], '397.5k'), 397500);
  assert.equal(parseEdit(['tg', 'inf'], 'none'), 'none');
  assert.equal(parseEdit(['tg', 'inf'], ''), null);
  assert.equal(parseEdit(['heroes', 'inf', 'widget'], ''), null);
  assert.equal(parseEdit(['heroes', 'inf', 'level'], '72'), 72);
  for (const [p, v] of [[['stats', 'inf', 'atk'], 'abc'], [['heroes', 'inf', 'widget'], '11'], [['tg', 'inf'], '9'], [['troops', 'inf'], '-5'], [['heroes', 'inf', 'stars'], '4.5']]) assert.equal(parseEdit(p, v), undefined, v);
});
await test('the old text reader still works, and its values all need confirming', () => {
  const parsed = parseReport('Infantry Attack +100.5% +200%\nCavalry 12,345 6,789\nInfantry Health 10% 20%');
  assert.equal(parsed.sides[1].stats.inf.hp, 20);
  const r = fromText(parsed);
  assert.deepEqual([r.sides.left.stats.inf.atk.value, r.sides.right.troops.cav.value], [100.5, 6789]);
  assert.deepEqual(buildPatch(makeDraft(r.sides.left), all, HERO_DB), {});
  assert.equal(fromText(parsed, 'right').sides.right.stats.inf.atk.value, 100.5);
  assert.deepEqual(fromText(parsed, 'right').sides.left.troops, {});
  const kept = keepSide(r, 'left');
  assert.deepEqual([kept.sides.left.stats.inf.atk.value, kept.sides.right.troops], [100.5, {}]);
});
await test('OCR calls wait their turn, so each uses its own settings', async () => {
  let params = null, busy = false;
  const worker = {
    setParameters: async (p) => { await null; params = { ...params, ...p }; },
    recognize: async () => { assert.equal(busy, false); busy = true; const p = { ...params }; await new Promise(r => setTimeout(r, 2)); busy = false; if (p.tessedit_char_whitelist === 'fail') throw new Error('x'); return { data: { text: p.tessedit_char_whitelist, confidence: 1 } }; },
  };
  const ocr = await makeOcr(worker, b => b);
  const out = await Promise.allSettled(['ab', 'cd', 'fail', 'ab'].map(chars => ocr([], { psm: '7', chars })));
  assert.deepEqual(out.map(o => o.value?.text ?? 'failed'), ['ab', 'cd', 'failed', 'ab']);
});
await test('gear on a hero page is not mistaken for troops, but a real troop row is kept', () => {
  const cell = (value, status) => ({ value, status });
  const make = (count, level) => {
    const side = () => ({ troops: { inf: count }, level: { inf: level }, tg: { inf: { state: 'absent' } }, heroes: { inf: { hero: 1 } } });
    return { left: side(), right: side() };
  };
  const doubtful = () => make(cell(3, 'review'), cell(null, 'missing'));
  const warnings = ["The left side doesn't show three troop types, so its troops were left out.", 'Another warning'];
  const found = { stats: false, troops: true, heroes: true }, sides = doubtful();
  assert.equal(dropFalseTroops(found, sides, warnings), true);
  assert.equal(found.troops, false);
  assert.deepEqual(warnings, ['Another warning']);
  for (const s of ['left', 'right']) assert.deepEqual([sides[s].troops, sides[s].level, sides[s].tg, sides[s].heroes], [{}, {}, {}, { inf: { hero: 1 } }]);
  // One or two clear numbers aren't enough: the gems under governor gear can read as a "5".
  for (const counts of [{ arc: cell(5, 'ok') }, { inf: cell(1, 'ok'), cav: cell(7, 'ok'), arc: cell(5, 'review') }]) {
    const f = { stats: false, troops: true, heroes: true }, s = doubtful();
    Object.assign(s.right.troops, counts);
    assert.equal(dropFalseTroops(f, s, []), true);
    assert.deepEqual([f.troops, s.right.troops], [false, {}]);
  }
  const three = doubtful();
  three.left.troops = { inf: cell(12345, 'ok'), cav: cell(2345, 'ok'), arc: cell(345, 'ok') };
  // Kept: a clear level or three clear counts on one side, a report page, or a page with no heroes.
  const right = { left: doubtful().left, right: make(cell(null, 'missing'), cell(8.4, 'ok')).right };
  for (const [f, s] of [
    [{ stats: false, troops: true, heroes: true }, three],
    [{ stats: false, troops: true, heroes: true }, right],
    [{ stats: true, troops: true, heroes: true }, doubtful()],
    [{ stats: false, troops: true, heroes: false }, doubtful()],
  ]) {
    const before = JSON.stringify([f, s]);
    assert.equal(dropFalseTroops(f, s, []), false);
    assert.equal(JSON.stringify([f, s]), before);
  }
});
await test('the browser module loads Tesseract at one exact version, and no OCR module uses browser storage', () => {
  const read = f => readFileSync(new URL(`../js/${f}`, import.meta.url), 'utf8');
  assert.match(read('ocr.js'), /TESSERACT_VERSION = '\d+\.\d+\.\d+'/);
  for (const f of ['ocr.js', 'ocr-ui.js', 'ocr-patch.js', 'ocr-report.js', 'ocr-cells.js', 'ocr-layout.js']) assert.ok(!/localStorage|sessionStorage|indexedDB|getElementById/.test(read(f)), f);
});

console.log(`ocr.test.js: ${n} tests passed`);
