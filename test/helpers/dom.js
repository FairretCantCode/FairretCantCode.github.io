// A tiny DOM for running the real app in Node: HTML parsing, simple selectors, bubbling events,
// form values and focus. It has no layout or CSS, so it can't replace a browser check.
import fs from 'node:fs';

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
  get checked() { return this._checked ?? this.attrs.has('checked'); }
  set checked(v) { this._checked = !!v; }
  get value() {
    if (this._value != null) return this._value;
    if (this.tagName === 'select') { const o = this.querySelectorAll('option'); return (o.find(x => x.attrs.has('selected')) || o[0])?.getAttribute('value') ?? ''; }
    return this.attrs.get('value') ?? '';
  }
  set value(v) { this._value = String(v); }
  get isConnected() { let n = this; while (n.parentNode) n = n.parentNode; return n === globalThis.document.root; }
  get textContent() { return this.childNodes.map(n => n.textContent).join(''); }
  set textContent(v) { this.childNodes.forEach(n => { n.parentNode = null; }); this.childNodes = [new Text(String(v))]; }
  set innerHTML(html) { this.childNodes.forEach(n => { n.parentNode = null; }); this.childNodes = []; parseInto(this, String(html)); }
  get innerHTML() { return this.childNodes.map(serialize).join(''); }
  appendChild(n) { n.remove?.(); n.parentNode = this; this.childNodes.push(n); return n; }
  remove() { if (this.parentNode) { this.parentNode.childNodes = this.parentNode.childNodes.filter(x => x !== this); this.parentNode = null; } }
  focus() { globalThis.document.activeElement = this; }
  setSelectionRange() {}
  click() { fire(this, 'click'); }
  matches(sel) { return sel.split(',').some(s => matchComplex(this, s.trim())); }
  closest(sel) { let n = this; while (n instanceof Element) { if (n.matches(sel)) return n; n = n.parentNode; } return null; }
  *walk() { for (const c of this.childNodes) if (c instanceof Element) { yield c; yield* c.walk(); } }
  querySelectorAll(sel) { return [...this.walk()].filter(e => e.matches(sel)); }
  querySelector(sel) { for (const e of this.walk()) if (e.matches(sel)) return e; return null; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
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
  const e = { type, target: el, key: '', preventDefault() {}, ...extra };
  for (let n = el; n; n = n.parentNode) for (const fn of [...(n.listeners[type] || [])]) fn(e);
  if (el.isConnected !== false) for (const fn of document.listeners[type] || []) fn(e);
}

// Sets up the globals the app needs from index.html. Returns handles for the test.
export function installDom(store = {}) {
  const root = new Element('#document');
  const alerts = { confirm: true, asked: [] };
  globalThis.document = {
    root, listeners: {}, activeElement: null,
    get body() { return root.querySelector('body'); },
    get head() { return root.querySelector('head'); },
    createElement: t => new Element(t),
    querySelector: s => root.querySelector(s),
    querySelectorAll: s => root.querySelectorAll(s),
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
  };
  root.innerHTML = fs.readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  const saved = new Map(Object.entries(store));
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: k => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v) } });
  globalThis.confirm = msg => { alerts.asked.push(msg); return alerts.confirm; };
  globalThis.fetch = () => Promise.resolve({ ok: false });
  globalThis.URL.createObjectURL = () => 'blob:test';
  globalThis.window = globalThis;
  return { root, saved, alerts };
}
