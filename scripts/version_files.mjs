// Updates the file versions in the pages. Run this after changing any script or stylesheet:
//   node scripts/version_files.mjs           update the pages
//   node scripts/version_files.mjs --check   change nothing, exit 1 if a page is out of date
//
// GitHub Pages lets browsers reuse files for 10 minutes. Without versions, an update can mix new
// pages with old cached scripts, and the app doesn't start. Each file's version comes from its
// contents, so a changed file gets a new address. Scripts get theirs from an import map, so their
// own import lines stay the same.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = new URL('../', import.meta.url);
export const PAGES = ['index.html', 'rally.html', 'garrison.html'];
const read = f => readFileSync(new URL(f, ROOT));
const versioned = f => `${f}?v=${createHash('sha256').update(read(f)).digest('hex').slice(0, 10)}`;

export function scripts() {
  return readdirSync(new URL('js/', ROOT), { recursive: true })
    .map(f => `js/${f.replaceAll('\\', '/')}`).filter(f => f.endsWith('.js')).sort();
}

// The page's text with up-to-date versions.
export function versionedPage(html) {
  const map = scripts().map(f => `    "./${f}": "./${versioned(f)}"`).join(',\n');
  return html
    .replace(/(<link rel="stylesheet" href=")([\w./-]+\.css)(?:\?v=\w+)?(")/g, (_, a, f, b) => a + versioned(f) + b)
    .replace(/(<script type="module" src=")([\w./-]+\.js)(?:\?v=\w+)?(")/g, (_, a, f, b) => a + versioned(f) + b)
    .replace(/(<script type="importmap" id="versions">)[\s\S]*?(<\/script>)/, (_, a, b) => `${a}\n  { "imports": {\n${map}\n  } }\n  ${b}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  let old = 0;
  for (const page of PAGES) {
    const html = read(page).toString(), next = versionedPage(html);
    if (html === next) continue;
    old++;
    if (!check) writeFileSync(new URL(page, ROOT), next);
    console.log(`${page}: ${check ? 'out of date' : 'updated'}`);
  }
  if (!old) console.log('Every page is up to date');
  if (check && old) process.exitCode = 1;
}
