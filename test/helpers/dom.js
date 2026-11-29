// A tiny DOM for running the real app in Node: HTML parsing, simple selectors, bubbling events,
// form values and focus. It has no layout or CSS, so it can't replace a browser check.
//
// openPage('rally.html', storage) loads a real page. Every page gets its own copy of the app's
// modules, with its own document and window, so two pages can share one fake storage like two
// browser windows do.
import fs from 'node:fs';
import { registerHooks } from 'node:module';

const pages = (globalThis.__pages = {});
registerHooks({
  resolve(spec, ctx, next) {
    const r = next(spec, ctx);
    const page = ctx.parentURL && /\/js\/.*[?&]page=(\w+)/.exec(ctx.parentURL)?.[1];
    return page && r.url.startsWith('file:') && !r.url.includes('page=') ? { ...r, url: `${r.url}?page=${page}` } : r;
  },
  load(url, ctx, next) {
    const page = /[?&]page=(\w+)/.exec(url)?.[1];
    if (!page) return next(url, ctx);
    // Image decoding and Tesseract need a browser, so the test decides what each screenshot
    // contains (globalThis.__readFile). The review screen and everything after it are real.
    if (/\/js\/ocr\.js\?/.test(url)) return { format: 'module', shortCircuit: true, source: 'export const withWorker = fn => fn(async () => {}); export const readFile = (file, o) => globalThis.__readFile(file, o);' };
    const source = fs.readFileSync(new URL(url), 'utf8');
    return { format: 'module', shortCircuit: true, source: `const { document, window, confirm, fetch } = globalThis.__pages.${page};\n${source}` };
  },
});

const VOID = new Set(['input', 'br', 'img', 'meta', 'link', 'hr']);
const decode = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const camel = s => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
const kebab = s => s.replace(/[A-Z]/g, c => '-' + c.toLowerCase());

class Text { constructor(t) { this.text = t; } get textContent() { return this.text; } }

export class Element {
  constructor(tag) {
    this.tagName = tag; this.attrs = new Map(); this.childNodes = []; this.parentNode = null; this.listeners = {}; this.style = {};
    const el = this;
    this.dataset = new Proxy({}, {
      get: (_, k) => (typeof k === 'string' ? el.attrs.get('data-' + kebab(k)) : undefined),
      set: (_, k, v) => { el.attrs.set('data-' + kebab(k), String(v)); return true; },
      ownKeys: () => [...el.attrs.keys()].filter(k => k.startsWith('data-')).map(k => camel(k.slice(5))),
      getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }),
    });
    this.classList = {
      contains: c => el.className.split(/\s+/).includes(c),
      toggle: (c, on) => { const s = new Set(el.className.split(/\s+/).filter(Boolean)); if (on ?? !s.has(c)) s.add(c); else s.delete(c); el.className = [...s].join(' '); },
      add: c => el.classList.toggle(c, true), remove: c => el.classList.toggle(c, false),
    };
  }
  get className() { return this.attrs.get('class') || ''; }
  set className(v) { this.attrs.set('class', v); }
  get id() { return this.attrs.get('id') || ''; }
  get type() { return this.attrs.get('type') || (this.tagName === 'select' ? 'select-one' : ''); }
  getAttribute(k) { return this.attrs.get(k) ?? null; }
  setAttribute(k, v) { this.attrs.set(k, String(v)); }
  hasAttribute(k) { return this.attrs.has(k); }
  get hidden() { return this.attrs.has('hidden'); }
  set hidden(v) { if (v) this.attrs.set('hidden', ''); else this.attrs.delete('hidden'); }
  get disabled() { return this.attrs.has('disabled'); }
  set disabled(v) { if (v) this.attrs.set('disabled', ''); else this.attrs.delete('disabled'); }
  get checked() { return this._checked ?? this.attrs.has('checked'); }
  set checked(v) { this._checked = !!v; }
  get value() {
    if (this._value != null) return this._value;
    if (this.tagName === 'select') { const o = this.querySelectorAll('option'); return (o.find(x => x.attrs.has('selected')) || o[0])?.getAttribute('value') ?? ''; }
    return this.attrs.get('value') ?? '';
  }
  set value(v) { this._value = String(v); }
  get top() { let n = this; while (n.parentNode) n = n.parentNode; return n; }
  get isConnected() { return !!this.top.doc; }
  get textContent() { return this.childNodes.map(n => n.textContent).join(''); }
  set textContent(v) { this.childNodes.forEach(n => { n.parentNode = null; }); this.childNodes = [new Text(String(v))]; }
  set innerHTML(html) { this.childNodes.forEach(n => { n.parentNode = null; }); this.childNodes = []; parseInto(this, String(html)); }
  get innerHTML() { return this.childNodes.map(serialize).join(''); }
  appendChild(n) { n.remove?.(); n.parentNode = this; this.childNodes.push(n); return n; }
  remove() { if (this.parentNode) { this.parentNode.childNodes = this.parentNode.childNodes.filter(x => x !== this); this.parentNode = null; } }
  focus() { if (this.top.doc) this.top.doc.activeElement = this; }
  setSelectionRange() {}
  click() { fire(this, 'click'); }
  matches(sel) { return sel.split(',').some(s => matchComplex(this, s.trim())); }
  closest(sel) { let n = this; while (n instanceof Element) { if (n.matches(sel)) return n; n = n.parentNode; } return null; }
  *walk() { for (const c of this.childNodes) if (c instanceof Element) { yield c; yield* c.walk(); } }
  querySelectorAll(sel) { return [...this.walk()].filter(e => e.matches(sel)); }
  querySelector(sel) { for (const e of this.walk()) if (e.matches(sel)) return e; return null; }
  contains(n) { for (; n; n = n.parentNode) if (n === this) return true; return false; }
  addEventListener(type, fn, { signal } = {}) {
    (this.listeners[type] ||= []).push(fn);
    signal?.addEventListener('abort', () => { this.listeners[type] = this.listeners[type].filter(f => f !== fn); });
  }
}

function serialize(n) {
  if (!(n instanceof Element)) return n.text;
  return `<${n.tagName}${[...n.attrs].map(([k, v]) => ` ${k}="${v}"`).join('')}>${n.childNodes.map(serialize).join('')}</${n.tagName}>`;
}

// tag, #id, .class, [attr], [attr="value"], combined, with descendant and child (>) combinators.
function matchComplex(el, sel) {
  const parts = sel.match(/>|(?:\[[^\]]*\]|[^\s>[\]])+/g);
  const step = (node, i) => {
    if (!matchSimple(node, parts[i])) return false;
    if (i === 0) return true;
    if (parts[i - 1] === '>') return node.parentNode instanceof Element && step(node.parentNode, i - 2);
    for (let p = node.parentNode; p instanceof Element; p = p.parentNode) if (step(p, i - 1)) return true;
    return false;
  };
  return step(el, parts.length - 1);
}
function matchSimple(el, s) {
  for (const t of s.match(/\[[^\]]*\]|[.#]?[\w-]+/g) || []) {
    if (t[0] === '[') {
      const [, k, v] = t.match(/^\[([\w-]+)(?:=(?:"((?:[^"\\]|\\.)*)"|[^\]]+))?\]$/) || [];
      const want = v?.replace(/\\(.)/g, '$1') ?? t.match(/^\[[\w-]+=([^"\]]+)\]$/)?.[1];
      if (!el.attrs.has(k) || (want != null && el.attrs.get(k) !== want)) return false;
    } else if (t[0] === '#') { if (el.id !== t.slice(1)) return false;
    } else if (t[0] === '.') { if (!el.classList.contains(t.slice(1))) return false;
    } else if (el.tagName !== t) return false;
  }
  return true;
}

function parseInto(root, html) {
  const re = /<!--[\s\S]*?-->|<!doctype[^>]*>|<\/([a-z][a-z0-9]*)\s*>|<([a-z][a-z0-9]*)((?:\s+[^\s"'=<>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*\/?>|[^<]+|</gi;
  let cur = root;
  for (const m of html.matchAll(re)) {
    if (m[2]) {
      const el = new Element(m[2].toLowerCase());
      for (const a of (m[3] || '').matchAll(/([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) el.attrs.set(a[1], decode(a[2] ?? a[3] ?? a[4] ?? ''));
      el.parentNode = cur; cur.childNodes.push(el);
      if (!VOID.has(el.tagName)) cur = el;
    } else if (m[1]) {
      const tag = m[1].toLowerCase();
      let n = cur;
      while (n !== root && n.tagName !== tag) n = n.parentNode;
      if (n === root) throw new Error(`Unexpected </${tag}> in: ${html.slice(Math.max(0, m.index - 120), m.index + 20)}`);
      cur = n.parentNode;
    } else if (!m[0].startsWith('<!')) { const t = new Text(decode(m[0])); cur.childNodes.push(t); }
  }
}

export function fire(el, type, extra = {}) {
  const doc = el.top.doc;
  const e = { type, target: el, key: '', defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...extra };
  for (let n = el; n; n = n.parentNode) for (const fn of [...(n.listeners[type] || [])]) fn(e);
  for (const fn of doc?.listeners[type] || []) fn(e);
  return e;
}

// ---------- storage shared by pages ----------
// Each page gets its own view. Writes reach the other pages as `storage` events, in order, on the
// next turn (or only after deliver(), when `held`).
export function sharedStorage(init = {}) {
  const map = new Map(Object.entries(init));
  const views = [], queue = [];
  const S = {
    map, held: false, writes: [], fail: null, // fail(key, value, page) → an Error to throw, or null
    deliver() { while (queue.length) { const { to, e } = queue.shift(); to.emit('storage', e); } },
    view(page) {
      const send = (key, newValue) => {
        for (const v of views) if (v.page !== page) queue.push({ to: v.page, e: { type: 'storage', key, newValue, storageArea: v.storage } });
        if (!S.held) setTimeout(() => { if (!S.held) S.deliver(); }, 0);
      };
      const check = (k, v) => { const err = S.fail?.(k, v, page?.id); if (err) throw err; };
      const storage = {
        getItem: k => map.get(k) ?? null,
        setItem: (k, v) => { v = String(v); check(k, v); S.writes.push({ key: k, page: page?.id }); if (map.get(k) === v) return; map.set(k, v); send(k, v); },
        removeItem: k => { check(k, null); S.writes.push({ key: k, page: page?.id }); if (map.delete(k)) send(k, null); },
      };
      views.push({ page, storage });
      return storage;
    },
  };
  return S;
}
// A fake navigator.locks, shared by all pages: one holder at a time, in order.
export function fakeLocks() {
  let last = Promise.resolve();
  return { request: (name, fn) => { const run = last.then(() => fn()); last = run.catch(() => {}); return run; } };
}

// ---------- pages ----------
let count = 0;
export async function openPage(file, storage, { locks, start = true } = {}) {
  const id = `p${++count}`;
  const root = new Element('#document');
  const listeners = {};
  const page = {
    id, root, asked: [], answer: true, errors: [],
    confirm: msg => { page.asked.push(msg); return typeof page.answer === 'function' ? page.answer(msg) : page.answer; },
    fetch: () => Promise.resolve({ ok: false }),
    emit: (type, e = { type }) => { for (const fn of listeners[type] || []) fn(e); return e; },
    $: s => root.querySelector(s), $$: s => root.querySelectorAll(s),
    toasts: () => root.querySelectorAll('.toast').map(t => t.textContent).join('\n'),
    import: f => import(`../../js/${f}?page=${id}`),
  };
  page.document = root.doc = {
    root, listeners: {}, activeElement: null, styleSheets: [],
    get body() { return root.querySelector('body'); },
    get head() { return root.querySelector('head'); },
    createElement: t => (t === 'canvas' ? { getContext: () => ({ drawImage() {} }) } : new Element(t)),
    querySelector: s => root.querySelector(s),
    querySelectorAll: s => root.querySelectorAll(s),
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
  };
  page.window = { name: '', navigator: { locks }, localStorage: storage?.view(page), addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); } };
  if (!storage) Object.defineProperty(page.window, 'localStorage', { get() { throw new Error('blocked'); } });
  pages[id] = page;
  root.innerHTML = fs.readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
  if (start) {
    await page.import('app.js');
    page.S = await page.import('state.js');
    page.view = (await page.import('ui/view.js')).view;
  }
  // Test actions
  page.click = sel => {
    const el = typeof sel === 'string' ? page.$(sel) : sel;
    if (!el) throw new Error(`nothing matches ${sel}`);
    if (el.disabled) throw new Error(`${sel} is disabled`);
    return fire(el, 'click');
  };
  page.set = (sel, v) => {
    const el = page.$(sel);
    if (!el) throw new Error(`nothing matches ${sel}`);
    if (el.type === 'checkbox') el.checked = v; else el.value = v;
    fire(el, 'input'); fire(el, 'change');
  };
  page.tab = t => page.click(`[data-tab="${t}"]`);
  page.importFile = async text => {
    const el = page.$('#btn-import');
    el.files = [{ name: 'test.json', text: async () => text }];
    fire(el, 'change');
    await wait(5);
  };
  return page;
}
globalThis.URL.createObjectURL = () => 'blob:test';

export const wait = ms => new Promise(r => setTimeout(r, ms));
export async function until(fn, what) {
  for (let i = 0; i < 2000; i++) { if (fn()) return; await wait(10); }
  throw new Error(`timed out: ${what}`);
}
