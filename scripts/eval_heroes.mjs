// Measures hero matching on synthetic report portraits made from PUBLIC avatars (never the private
// screenshots). Same setup as build_hero_refs.mjs:
//   OCR_NODE_MODULES=<dir>/node_modules node scripts/eval_heroes.mjs <avatar dir> [<framed crops dir>]
// Avatars of heroes that aren't in HERO_DB are used as "unknown hero" negatives.
import { createRequire } from 'node:module';
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { HERO_DB } from '../js/heroes-data.js';
import { HERO_REFS } from '../js/hero-refs.js';
import { matchHero } from '../js/hero-match.js';
import { components, crop, maskOf } from '../js/ocr-image.js';

const [dir, framed] = process.argv.slice(2), mods = process.env.OCR_NODE_MODULES;
if (!dir || !mods) { console.error('usage: OCR_NODE_MODULES=... node scripts/eval_heroes.mjs <avatar dir> [<framed crops dir>]'); process.exit(2); }
const sharp = createRequire(join(resolve(mods), 'x.js'))('sharp');
const slug = n => n.toLowerCase().replace(/ /g, '-');
const bySlug = Object.fromEntries(Object.keys(HERO_DB).map(n => [slug(n), n]));
let seed = 7; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const raw = async s => { const { data, info } = await s.ensureAlpha().raw().toBuffer({ resolveWithObject: true }); return { data: new Uint8ClampedArray(data), width: info.width, height: info.height }; };

// Avatar on a rarity background, with badge, level text and stars, then scaled, shifted, blurred and compressed.
async function synth(file, { size, bg, blur, q, shift }) {
  const S = 256;
  const over = Buffer.from(`<svg width="${S}" height="${S}"><path d="M0 0h74v60l-37 26L0 62z" fill="#3f6d99"/><text x="78" y="56" font-size="46" font-weight="bold" font-family="sans-serif" fill="#fff" stroke="#333" stroke-width="2">Lv. 72</text>${[0, 1, 2, 3, 4].map(i => `<circle cx="${32 + i * 48}" cy="216" r="18" fill="#fbe9a0" stroke="#7a5a20"/>`).join('')}</svg>`);
  const art = await sharp(file).resize(S, S).png().toBuffer();
  const full = await sharp({ create: { width: S, height: S, channels: 3, background: bg } }).composite([{ input: art }, { input: over }]).png().toBuffer();
  const dx = Math.round((rnd() * 2 - 1) * shift * S), dy = Math.round((rnd() * 2 - 1) * shift * S), m = Math.ceil(shift * S);
  const padded = await sharp(full).extend({ top: m, bottom: m, left: m, right: m, background: bg }).png().toBuffer();
  let s = sharp(await sharp(padded).extract({ left: m + dx, top: m + dy, width: S, height: S }).png().toBuffer()).resize(size, size);
  if (blur) s = s.blur(blur);
  return raw(sharp(await s.jpeg({ quality: q }).toBuffer()));
}

const variants = [
  ['clean 98px', { size: 98, blur: 0, q: 95, shift: 0 }],
  ['0.6x, q60', { size: 59, blur: 0, q: 60, shift: 0.01 }],
  ['1.5x, q80', { size: 147, blur: 0, q: 80, shift: 0.02 }],
  ['blur 1.2, q60', { size: 98, blur: 1.2, q: 60, shift: 0.02 }],
  ['3% shift, 0.6x, blur, q50', { size: 59, blur: 0.8, q: 50, shift: 0.03 }],
];
const BGS = ['#f79a4b', '#9a7bea', '#5aa9e0'];
const files = readdirSync(dir).filter(f => f.endsWith('.png'));
const known = files.filter(f => bySlug[f.slice(0, -4)]), unknown = files.filter(f => !bySlug[f.slice(0, -4)]);
console.log(`${known.length} known heroes, ${unknown.length} unknown heroes (${unknown.map(f => f.slice(0, -4)).join(', ')})`);
console.log('variant | correct / rejected / WRONG (class known) | top-1 ignoring thresholds | lowest true score | unknown heroes accepted | removed heroes accepted | highest false score');
for (const [label, o] of variants) {
  const c = { ok: 0, rej: 0, wrong: [], top1: 0, n: 0, min: 1, unk: 0, unkN: 0, loo: 0, looN: 0, maxFalse: 0, falseNames: [] };
  for (const bg of BGS) {
    for (const f of known) {
      const name = bySlug[f.slice(0, -4)], cls = HERO_DB[name].cls, px = await synth(join(dir, f), { ...o, bg });
      const r = matchHero(px, HERO_REFS, { cls, heroes: HERO_DB });
      c.n++; if (r.candidates[0]?.name === name) c.top1++;
      c.min = Math.min(c.min, r.candidates.find(x => x.name === name)?.score ?? -1);
      if (!r.hero) c.rej++; else if (r.hero === name) c.ok++; else c.wrong.push(`${name}->${r.hero}`);
      const { [name]: _, ...without } = HERO_REFS;
      const l = matchHero(px, without, { cls, heroes: HERO_DB });
      c.looN++; c.maxFalse = Math.max(c.maxFalse, l.candidates[0]?.score ?? 0);
      if (l.hero) { c.loo++; c.falseNames.push(`${name}->${l.hero} ${l.candidates[0].score}/${l.margin}`); }
    }
    for (const f of unknown) {
      const px = await synth(join(dir, f), { ...o, bg });
      for (const cls of ['inf', 'cav', 'arc']) {
        const r = matchHero(px, HERO_REFS, { cls, heroes: HERO_DB });
        c.unkN++; c.maxFalse = Math.max(c.maxFalse, r.candidates[0]?.score ?? 0);
        if (r.hero) { c.unk++; c.falseNames.push(`${f.slice(0, -4)}->${r.hero} ${r.candidates[0].score}/${r.margin}`); }
      }
    }
  }
  console.log(`${label} | ${c.ok} / ${c.rej} / ${c.wrong.length} of ${c.n} | ${c.top1}/${c.n} | ${c.min} | ${c.unk}/${c.unkN} | ${c.loo}/${c.looN} | ${c.maxFalse}`, [...c.wrong, ...c.falseNames].join('; '));
}

if (framed) {
  console.log('\nHeld-out framed crops from another site (a different crop than the report uses):');
  let ok = 0, rej = 0, wrong = 0, top1 = 0, n = 0;
  for (const f of readdirSync(framed).filter(x => bySlug[x.replace(/\.\w+$/, '')])) {
    const name = bySlug[f.replace(/\.\w+$/, '')], img = await raw(sharp(join(framed, f)).flatten({ background: '#888' }));
    const ring = components(maskOf(img, (r, g, b) => Math.min(r, g, b) > 240), img.width, img.height).sort((a, b) => b.w * b.h - a.w * a.h)[0];
    const p = ring.w * 0.07, inner = crop(img, ring.x0 + p, ring.y0 + p, ring.w - 2 * p, ring.h - 2 * p);
    const r = matchHero(inner, HERO_REFS, { cls: HERO_DB[name].cls, heroes: HERO_DB });
    n++; if (r.candidates[0].name === name) top1++;
    if (!r.hero) rej++; else if (r.hero === name) ok++; else wrong++;
    console.log(' ', name, '->', r.hero || `(rejected: ${r.reason})`, JSON.stringify(r.candidates), 'margin', r.margin);
  }
  console.log(`framed crops: ${ok} correct, ${rej} rejected, ${wrong} WRONG of ${n}; top-1 ${top1}/${n}`);
}
