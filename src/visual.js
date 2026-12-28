import { parseSource, buildBody, serialize, prepareCanvas, maskNames, SHOWN, isShown, isSetByScript, setShown, adoptShown, clearShown, splitText, joinText, markMoved, markHelper, isOriginal } from './doc.js';
import { h, icon, iconButton, menu, popover, closePopover, place, toast, pickFile, dialog, keys } from './ui.js';
import { TYPES, INSERTS, COLORS, HIGHLIGHTS } from './blocks.js';
import { cleanPasted, rename, unwrap } from './clean.js';
import { FONTS, SIZES, firstFamily, hasFont, loadFont, loadSamples, lookUp, withFont, withoutUnused, pageFonts, setPageFont } from './fonts.js';
import { hasScripts, runScripts, show } from './scripts.js';
import { codeEditor } from './code.js';

const ATOM = /^(IMG|VIDEO|AUDIO|IFRAME|CANVAS|PICTURE|HR|EMBED|OBJECT)$/;
const INLINE_BOX = /^(A|BUTTON|SPAN|LABEL|INPUT|SELECT|TEXTAREA|B|I|STRONG|EM|CODE|SMALL|TIME|METER|PROGRESS|svg)$/;
const SPLITS = /^(P|H[1-6]|LI|DT|DD)$/;
const TURNABLE = /^(P|H[1-6]|LI|BLOCKQUOTE|PRE|DIV)$/;
const CLIP = '<!--html-editor-->';
const CANVAS_CSS = `
  body { cursor: text; outline: none !important; min-height: 100vh; }
  body * { -webkit-user-select: text !important; user-select: text !important; }
  body *:focus { outline: none; }
  iframe, embed, object, [data-htmled-shown] { pointer-events: none !important; }
  img, hr { cursor: default; }
  [data-htmled-follow] a, [data-htmled-follow] a * { cursor: pointer !important; }
  [data-htmled-empty] { position: relative; }
  [data-htmled-empty]::before { content: attr(data-htmled-empty); position: absolute; opacity: .4; pointer-events: none; white-space: nowrap; font-style: normal; }
  ::selection { background: rgba(20, 119, 181, .28); }`;
const READER_CSS = `
  body { max-width: 720px; margin: 0 auto; padding: 56px 32px 160px; box-sizing: border-box; font: 17px/1.6 -apple-system, "Segoe UI", Roboto, sans-serif; color: #17262e; background: #fff; }
  h1, h2, h3, h4 { line-height: 1.25; margin: 1.4em 0 .4em; } h1 { font-size: 2.1em; } h2 { font-size: 1.5em; } h3 { font-size: 1.2em; }
  img, video, iframe { max-width: 100%; } a { color: #1477b5; }
  blockquote { margin: 1em 0; padding-left: 1em; border-left: 3px solid #17262e; }
  pre { padding: 16px; border-radius: 6px; background: #f1f5f7; overflow: auto; } code { font: .88em ui-monospace, Menlo, monospace; }
  hr { border: 0; border-top: 1px solid #c9d3da; margin: 2em 0; }
  table { border-collapse: collapse; } td, th { border: 1px solid #c9d3da; padding: 6px 10px; }`;
const REVEAL_CSS = 'body * { opacity: 1 !important; visibility: visible !important; animation: none !important; transition: none !important; }';

const el1 = (doc, html) => { const t = doc.createElement('template'); t.innerHTML = html; t.content.querySelectorAll('meta[http-equiv]').forEach((m) => m.remove()); return doc.importNode(maskNames(t.content), true); };
const hrefOf = (a) => (a.getAttribute('href') ?? a.getAttribute('xlink:href') ?? '').trim();
const next = (el) => el.nextElementSibling;
const textLen = (n) => n.textContent.length;

const HANDLE = 52, markerOf = (e) => (e.nodeName === 'LI' ? 22 : 0); // how far left of a block its buttons start

export class Visual {
  /** hooks: change(source, kind), current(el), shortcut(event) -> handled, files(fileList) */
  constructor(stage, hooks) {
    Object.assign(this, { stage, hooks, ranges: new Map(), reveal: false, plain: false, composing: false, load: 0 });
    this.ui = {
      hover: h('div', { class: 'ov hover' }), outline: h('div', { class: 'ov outline' }), drop: h('div', { class: 'ov dropline' }),
      grip: h('div', { class: 'ov img-grip', title: 'Drag to resize' }),
      addRow: h('button', { class: 'ov add-edge', title: 'Add row', onclick: () => this.tableOp('row-end', this.hover) }, icon('plus', 14)),
      addCol: h('button', { class: 'ov add-edge', title: 'Add column', onclick: () => this.tableOp('col-end', this.hover) }, icon('plus', 14)),
      handle: h('div', { class: 'ov handle' },
        h('button', { title: 'Add a block below', 'aria-label': 'Add a block below', onclick: () => this.addBelow(this.hover) }, icon('plus', 18)),
        h('button', { class: 'grab', title: 'Drag to move, click for options', 'aria-label': 'Block options' }, icon('grip', 18))),
    };
    Object.values(this.ui).forEach((e) => { e.style.display = 'none'; });
    this.over = h('div', { class: 'overlay' }, Object.values(this.ui));
    stage.append(this.over);
    this.bubble = h('div', { class: 'bubble', role: 'toolbar', 'aria-label': 'Formatting', hidden: true, onmousedown: (e) => e.preventDefault() });
    document.body.append(this.bubble);
    this.bindHandle();
    this.bindGrip();
    addEventListener('resize', () => this.position());
    new ResizeObserver(() => this.position()).observe(stage);
  }

  // ---------- loading ----------
  async render(source, sel) {
    const parsed = parseSource(source);
    this.hideFloating();
    if (parsed.unsupported) { this.unsupported = true; return false; }
    this.unsupported = false;
    const turn = ++this.load;
    if (!this.frame || this.prefix !== parsed.prefix) {
      const frame = h('iframe', { class: 'canvas', title: 'Page editor' });
      frame.style.visibility = 'hidden';
      this.stage.insertBefore(frame, this.over);
      const doc = frame.contentDocument;
      const shell = await prepareCanvas(parsed, doc, frame.contentWindow);
      if (turn !== this.load) { frame.remove(); return false; }
      const scroll = this.win?.scrollY || 0;
      const old = this.frame;
      Object.assign(this, { frame, doc, body: shell.body, head: shell.head, win: frame.contentWindow, prefix: parsed.prefix, styled: shell.styled, hover: null });
      this.fill(parsed);
      this.applySheets();
      this.body.contentEditable = 'true';
      this.body.spellcheck = false;
      this.bindDoc(doc);
      frame.style.visibility = '';
      old?.remove();
      if (old) this.win.scrollTo(0, scroll);
      setTimeout(() => this.checkHidden(), 1500);
    } else {
      const { scrollX, scrollY } = this.win;
      this.fill(parsed);
      this.win.scrollTo(scrollX, scrollY);
    }
    if (sel) this.restore(sel);
    this.position();
    this.updateCurrent();
    this.probe(source, this.report ? 1200 : 0);
    return true;
  }
  // ---------- what the page's scripts add ----------
  /** Run the page's scripts in a sealed copy and show the result here. */
  probe(source, delay = 1500) {
    clearTimeout(this.probeTimer);
    if (this.scriptsOff || source === this.probed) return;
    this.probeTimer = setTimeout(() => {
      this.stopProbe?.(); this.probed = source;
      if (!hasScripts(source)) { if (this.report) this.display(null); return; }
      if (this.hiddenPane() || !this.frame) { this.probed = null; return; }
      this.stopProbe = runScripts(source, this.stage, this.frame, (report, final) => {
        if (this.dragging || this.composing) { this.probed = null; this.probe(this.baseline); return; }
        this.display(report);
        if (!final) return;
        if (!this.errors) this.errors = new Set(report.errors);
        const fresh = report.errors.find((e) => !this.errors.has(e));
        if (fresh) { this.errors.add(fresh); const why = fresh.split('\n')[0]; toast(/^Script error/i.test(why) ? 'The page’s own script now fails.' : `The page’s own script now fails: ${why.slice(0, 120)}`, { label: 'Undo last edit', run: () => this.hooks.history(true) }); }
      });
    }, delay);
  }
  display(report) {
    this.report = report;
    const at = this.capture(), spot = () => { const s = this.sel; return [s?.anchorNode, s?.anchorOffset, s?.focusNode, s?.focusOffset]; }, was = spot();
    show(report, this);
    if (at && spot().some((x, i) => x !== was[i])) this.restore(at); // setting the caret again would drop a pending bold or italic
    this.position();
  }
  setScripts(on) {
    this.scriptsOff = !on; this.probed = null; clearTimeout(this.probeTimer); this.stopProbe?.();
    if (on) this.probe(this.baseline, 0); else this.display(null);
  }
  /** Leave only the page's own content, for tools that rewrite it. */
  bare(run) { clearShown(this.body); run(this.body); this.commit(); if (this.report) this.display(this.report); }
  destroy() { clearTimeout(this.probeTimer); this.stopProbe?.(); this.bubble.remove(); }

  fill(parsed) {
    const { body } = this;
    this.selected = this.hover = null;
    this.suffix = parsed.suffix;
    body.replaceChildren(buildBody(parsed, this.doc));
    if (!body.firstElementChild && !body.textContent.trim()) body.append(el1(this.doc, '<p><br></p>'));
    if (this.report) show(this.report, this);
    const out = serialize(body, this.prefix, this.suffix);
    this.baseline = out.html; this.ranges = out.ranges;
    this.known = new WeakSet(body.querySelectorAll('*'));
  }
  applySheets() {
    if (!this.win) return;
    const sheet = (css) => { const s = new this.win.CSSStyleSheet(); s.replaceSync(css); return s; };
    const list = [sheet(CANVAS_CSS)];
    if (!this.styled && !this.plain) list.unshift(sheet(READER_CSS));
    if (this.reveal) list.push(sheet(REVEAL_CSS));
    this.doc.adoptedStyleSheets = list;
  }
  checkHidden() {
    if (this.reveal || !this.doc) return;
    const n = [...this.body.querySelectorAll('h1,h2,h3,p,section,article,li,img,div')].slice(0, 3000).filter((e) => e.textContent.trim() && +this.win.getComputedStyle(e).opacity < 0.05).length;
    if (n) toast(`${n} element${n > 1 ? 's are' : ' is'} hidden until the page’s own scripts run.`, { label: 'Show while editing', run: () => this.setReveal(true) });
  }
  setReveal(on) { this.reveal = on; this.applySheets(); this.position(); }
  setPlain(on) { this.plain = on; this.applySheets(); this.position(); }

  // ---------- committing ----------
  commit(kind = 'edit') {
    clearTimeout(this.timer); this.timer = null;
    if (!this.doc || this.composing || this.unsupported) return;
    this.tidy();
    const out = serialize(this.body, this.prefix, this.suffix);
    this.ranges = out.ranges;
    if (out.html !== this.baseline) { this.baseline = out.html; this.hooks.change(out.html, kind); if (kind === 'edit') this.probe(out.html); }
    this.position();
  }
  later() { clearTimeout(this.timer); this.timer = setTimeout(() => this.commit('typing'), 180); }
  flush() { if (this.timer) this.commit('typing'); }
  tidy() {
    const stale = [...this.body.querySelectorAll('b,i,strike,font')].filter((e) => !this.known.has(e) && !isOriginal(e));
    const at = this.capture();
    for (const e of stale) {
      const tag = { B: 'strong', I: 'em', STRIKE: 's', FONT: 'span' }[e.nodeName];
      const n = rename(e, tag);
      if (e.nodeName === 'FONT') { n.style.color = e.color; n.removeAttribute('color'); }
    }
    joinText(this.body);
    if (stale.length) this.restore(at);
    this.body.querySelectorAll('*').forEach((e) => this.known.add(e));
  }

  // ---------- selection ----------
  get sel() { return this.doc?.getSelection(); }
  get range() { const s = this.sel; return s?.rangeCount && this.body.contains(s.anchorNode) ? s.getRangeAt(0) : null; }
  /** Position as a path plus character offsets, which survives a re-render. */
  capture() {
    const r = this.range;
    if (!r) return null;
    const point = (node, off) => {
      const pre = this.doc.createRange(); pre.setStart(this.body, 0); pre.setEnd(node, off);
      const path = []; for (let n = node; n !== this.body; n = n.parentNode) path.unshift([...n.parentNode.childNodes].indexOf(n));
      return { path, off, chars: pre.toString().length };
    };
    return { a: point(r.startContainer, r.startOffset), b: point(r.endContainer, r.endOffset) };
  }
  restore(s) {
    if (!s) return;
    const find = ({ path, off, chars }) => {
      let n = this.body;
      for (const i of path) { n = n?.childNodes[i]; }
      if (n && off <= (n.nodeType === 3 ? n.length : n.childNodes.length)) return [n, off];
      return this.pointAt(this.body, chars);
    };
    try { this.sel.setBaseAndExtent(...find(s.a), ...find(s.b)); } catch { /* the target is gone */ }
  }
  pointAt(root, chars, start = false) { // `start` prefers the beginning of the next text over the end of the previous
    const w = this.doc.createTreeWalker(root, 4); let last = null;
    while (w.nextNode()) { last = w.currentNode; if (start ? chars < last.length : chars <= last.length) return [last, chars]; chars -= last.length; }
    if (last) return [last, last.length];
    const br = root.querySelector?.('br');
    return br ? [br.parentNode, [...br.parentNode.childNodes].indexOf(br)] : [root, 0];
  }
  caret(el, chars = 0) {
    this.focus();
    const pt = chars === 'end' ? this.pointAt(el, 1e9) : this.pointAt(el, chars);
    this.sel.collapse(...pt);
    this.updateCurrent();
  }
  focus() { this.win.focus(); if (this.doc.activeElement !== this.body) this.body.focus({ preventScroll: true }); }
  before(el) { // text between the start of a block and the caret
    const r = this.range; if (!r || !el) return '';
    const p = this.doc.createRange(); p.selectNodeContents(el); p.setEnd(r.startContainer, r.startOffset);
    return p.toString();
  }
  atEnd(el) {
    const r = this.range, p = this.doc.createRange(); p.selectNodeContents(el); p.setStart(r.endContainer, r.endOffset);
    return !p.toString().trim() && !p.cloneContents().querySelector('img,video,iframe,ul,ol');
  }

  // ---------- blocks ----------
  isBlock(e) {
    if (e.nodeType !== 1 || e === this.body || e.closest(`[${SHOWN}]`)) return false;
    if (ATOM.test(e.nodeName)) return e.nodeName === 'HR' || ![...e.parentNode.childNodes].some((n) => n.nodeType === 3 && n.data.trim());
    if (/^(TBODY|THEAD|TFOOT|TR|TD|TH|CAPTION|COL|COLGROUP|SUMMARY|BR|SCRIPT|STYLE|TEMPLATE|LINK|META)$/.test(e.nodeName)) return false;
    const d = this.win.getComputedStyle(e).display;
    if (d === 'inline' || d === 'none' || d === 'contents') return false;
    return !(d.startsWith('inline') && INLINE_BOX.test(e.nodeName));
  }
  blockOf(node) {
    let e = node?.nodeType === 1 ? node : node?.parentElement;
    if (!e || !this.body.contains(e)) return null;
    while (e && e !== this.body && !(this.isBlock(e) && !e.parentElement.closest('svg'))) e = e.parentElement;
    if (!e || e === this.body) return null;
    const p = e.parentElement; // an image alone in its paragraph moves with it
    if (ATOM.test(e.nodeName) && e.nodeName !== 'HR' && p !== this.body && p.children.length === 1 && /^(P|FIGURE|A|PICTURE)$/.test(p.nodeName)) return this.blockOf(p) || e;
    return e;
  }
  childBlocks(e) { return [...e.children].filter((c) => this.isBlock(c)); }
  isLeaf(e) { return !this.childBlocks(e).some((c) => !ATOM.test(c.nodeName)); }
  caretBlock() { return this.blockOf(this.range?.startContainer); }
  get current() { return this.selected || this.caretBlock(); }
  blocksInRange() {
    const r = this.range; if (!r) return [];
    const hits = [...this.body.querySelectorAll('*')].filter((e) => r.intersectsNode(e) && this.isBlock(e) && this.isLeaf(e));
    return hits.length ? hits : [this.caretBlock()].filter(Boolean);
  }
  isEmpty(e) { return !e.textContent.trim() && !e.querySelector('img,video,iframe,hr,table,input,svg,button,canvas'); }
  make(tag, html = '<br>') { const e = this.doc.createElement(tag); e.append(el1(this.doc, html)); return e; }

  select(e) {
    this.selected = e;
    if (e) { this.focus(); this.sel.removeAllRanges(); this.bubble.hidden = true; if (e.nodeName === 'IMG') this.imageBar(e); }
    this.position(); this.updateCurrent();
  }
  updateCurrent() {
    const cur = this.doc ? this.current : null;
    this.body?.querySelectorAll('[data-htmled-empty]').forEach((e) => e.removeAttribute('data-htmled-empty'));
    if (cur && !this.selected && this.range?.collapsed && this.isEmpty(cur) && /^(P|H[1-6]|LI|DIV|BLOCKQUOTE)$/.test(cur.nodeName) && this.isLeaf(cur)) {
      cur.setAttribute('data-htmled-empty', /^H/.test(cur.nodeName) ? `Heading ${cur.nodeName[1]}` : cur.nodeName === 'P' ? 'Write, or press / for blocks' : '');
    }
    this.hooks.current(cur);
  }

  after(ref, node) { ref.after(node); markMoved(node); return node; }
  insertHTML(html, ref = this.current) {
    const nodes = [...el1(this.doc, html).childNodes].filter((n) => n.nodeType === 1 || n.textContent.trim());
    let at = ref;
    for (const n of nodes) { if (at) at = this.after(at, n); else { this.body.append(n); at = n; } }
    if (ref && ref.nodeName === 'P' && this.isEmpty(ref)) ref.remove();
    const last = nodes.at(-1);
    if (last?.nodeType === 1 && !next(last) && last.nodeName !== 'P') this.after(last, this.make('p'));
    const spot = nodes[0]?.nodeType === 1 && (nodes[0].querySelector('th,td,p') || (nodes[0].textContent.trim() && nodes[0]));
    if (spot) this.caret(spot, 'end'); else if (last && next(last)) this.caret(next(last));
    this.commit();
    return nodes[0];
  }
  addBelow(ref) {
    if (!ref) return;
    const n = this.after(ref, this.make(ref.nodeName === 'LI' ? 'li' : 'p'));
    this.selected = null;
    this.caret(n); this.commit();
    this.openSlash(n, 0, 0);
  }
  duplicate(e) {
    const c = e.cloneNode(true);
    [c, ...c.querySelectorAll('[id],[data-htmled-id]')].forEach((x) => { x.removeAttribute('id'); x.removeAttribute('data-htmled-id'); });
    adoptShown(c); // a script finds pictures by place or ID, so it would miss the copy
    this.after(e, c); this.select(c); this.commit();
  }
  removeBlock(e) {
    const p = e.parentElement;
    const near = e.nextElementSibling || e.previousElementSibling || (p !== this.body ? p : null);
    if (e.previousSibling?.nodeType === 3 && !e.previousSibling.data.trim()) e.previousSibling.remove();
    e.remove();
    if (/^(UL|OL|DL)$/.test(p.nodeName) && !p.children.length) p.remove();
    if (!this.body.firstElementChild && !this.body.textContent.trim()) this.body.append(this.make('p'));
    this.select(near?.isConnected ? near : null); this.commit();
  }
  shift(e, dir) {
    const sib = dir < 0 ? e.previousElementSibling : e.nextElementSibling;
    if (!sib || !this.isBlock(sib)) return;
    const at = this.capture() && !this.selected ? [this.before(e).length] : null;
    this.moveTo(e, sib, dir > 0);
    if (at) this.caret(e, at[0]);
    e.scrollIntoView({ block: 'nearest' }); this.commit();
  }
  moveTo(e, target, after) {
    const from = e.parentElement; let node = e;
    if (e.previousSibling?.nodeType === 3 && !e.previousSibling.data.trim()) e.previousSibling.remove();
    if (e.nodeName === 'LI' && target.nodeName !== 'LI') { node = from.cloneNode(false); node.removeAttribute('id'); node.append(e); } else if (e.nodeName !== 'LI' && target.nodeName === 'LI') {
      while (target.parentElement?.closest('ul,ol')) target = target.parentElement.closest('ul,ol');
    }
    if (after) target.after(node); else target.before(node);
    markMoved(node); if (!after) markMoved(target);
    if (/^(UL|OL)$/.test(from.nodeName) && !from.children.length) from.remove();
  }

  // ---------- turning one block into another ----------
  typeOf(e) {
    if (!e) return null;
    if (e.nodeName === 'LI') return e.querySelector(':scope > input[type=checkbox]') ? 'todo' : e.parentElement.nodeName.toLowerCase();
    return e.nodeName.toLowerCase();
  }
  lift(li) { // take a list item out of its list, as a paragraph
    const list = li.parentElement;
    const rest = [...list.children].slice([...list.children].indexOf(li) + 1);
    const p = this.make('p', '');
    li.querySelector(':scope > input[type=checkbox]')?.remove();
    const nested = [...li.children].filter((c) => /^(UL|OL)$/.test(c.nodeName));
    p.append(...[...li.childNodes].filter((n) => !nested.includes(n)));
    if (!p.textContent.trim() && !p.children.length) p.replaceChildren(this.doc.createElement('br'));
    li.remove(); this.after(list, p);
    let at = p;
    nested.forEach((n) => { at = this.after(at, n); });
    if (rest.length) { const tail = list.cloneNode(false); tail.removeAttribute('id'); rest.forEach((r) => { markMoved(r); tail.append(r); }); this.after(at, tail); }
    if (!list.children.length) list.remove();
    return p;
  }
  convert(e, type) {
    if (!e || !this.typeOf(e) || this.typeOf(e) === type) return e;
    const offset = this.range && e.contains(this.range.startContainer) ? this.before(e).length : 0;
    const isList = /^(ul|ol|todo)$/.test(type);
    let out;
    if (e.nodeName === 'LI' && isList) {
      const box = e.querySelector(':scope > input[type=checkbox]');
      const list = e.parentElement, was = this.typeOf(e);
      if (type === 'todo') [...list.children].forEach((li) => { if (!li.querySelector(':scope > input[type=checkbox]')) li.prepend(el1(this.doc, '<input type="checkbox"> ')); });
      else if (box) list.querySelectorAll(':scope > li > input[type=checkbox]').forEach((b) => b.remove());
      const l2 = rename(list, type === 'ol' ? 'ol' : 'ul');
      if (type === 'todo') { l2.style.listStyle = 'none'; l2.style.paddingLeft = '4px'; } else if (was === 'todo') { l2.style.listStyle = ''; l2.style.paddingLeft = ''; }
      out = e;
    } else {
      if (e.nodeName === 'LI') e = this.lift(e);
      if (e.nodeName === 'PRE') { const t = e.textContent.replace(/\n$/, ''); e.replaceChildren(...t.split('\n').flatMap((l, i) => i ? [this.doc.createElement('br'), l] : [l])); if (!t) e.append(this.doc.createElement('br')); }
      if (isList) {
        const li = this.make('li', type === 'todo' ? '<input type="checkbox"> ' : '');
        li.append(...e.childNodes);
        const prev = e.previousElementSibling, tag = type === 'ol' ? 'OL' : 'UL';
        const joins = prev?.nodeName === tag && prev.lastElementChild && this.typeOf(prev.lastElementChild) === type;
        if (joins) { prev.append(li); e.remove(); } else {
          const list = this.doc.createElement(tag); list.append(li);
          if (type === 'todo') list.setAttribute('style', 'list-style: none; padding-left: 4px');
          e.replaceWith(list); markMoved(list);
        }
        out = li;
      } else if (type === 'details') {
        out = this.make('details', '<summary></summary><p><br></p>'); out.open = true;
        out.firstChild.append(...e.childNodes); e.replaceWith(out); this.caret(out.firstChild, offset); return out;
      } else if (type === 'callout') {
        const box = el1(this.doc, '<aside style="display: flex; gap: 12px; padding: 4px 16px; border-radius: 8px; background: #e8f2f8; color: #17262e"><p>💡</p><div style="flex: 1"><p></p></div></aside>').firstChild;
        out = box.querySelector('div p'); out.append(...e.childNodes); e.replaceWith(box);
      } else if (type === 'pre') {
        const text = e.innerText.replace(/\n$/, '');
        out = this.make('pre', '<code></code>'); out.firstChild.textContent = text; if (!text) out.firstChild.append(this.doc.createElement('br')); e.replaceWith(out);
      } else out = rename(e, type);
    }
    if (offset || !this.selected) this.caret(out, offset); else this.select(out);
    return out;
  }
  turnInto(type) {
    const list = this.selected ? [this.selected] : this.blocksInRange();
    let last;
    list.filter((b) => TURNABLE.test(b.nodeName)).forEach((b) => { last = this.convert(b, type); });
    if (last && this.selected) { this.selected = null; if (list.length === 1) this.caret(last.querySelector('summary') || last, 'end'); }
    this.commit();
  }

  // ---------- inline formatting ----------
  format(cmd, value) {
    this.focus();
    this.doc.execCommand('styleWithCSS', false, /color/i.test(cmd));
    this.doc.execCommand(cmd, false, value);
    this.commit(); this.showBubble();
  }
  inlineCode() {
    const r = this.range; if (!r) return;
    const inside = (r.commonAncestorContainer.nodeType === 1 ? r.commonAncestorContainer : r.commonAncestorContainer.parentElement).closest('code');
    if (inside && inside.parentElement.nodeName !== 'PRE') { const kids = [...inside.childNodes]; unwrap(inside); if (kids.length) this.sel.setBaseAndExtent(kids[0], 0, kids.at(-1), kids.at(-1).nodeType === 3 ? kids.at(-1).length : 0); } else if (!r.collapsed) {
      const c = this.doc.createElement('code'); c.append(r.extractContents()); r.insertNode(c); this.sel.selectAllChildren(c);
    }
    this.commit(); this.showBubble();
  }
  dropStyle(prop) {
    const r = this.range; if (!r) return;
    this.body.querySelectorAll('[style]').forEach((e) => {
      if (r.intersectsNode(e) && e.style[prop] && !this.isBlock(e)) { e.style[prop] = ''; if (e.nodeName === 'SPAN' && !e.getAttribute('style')) unwrap(e); }
    });
    this.commit();
  }
  align(v) {
    if (this.selected?.nodeName === 'IMG') {
      Object.assign(this.selected.style, { display: 'block', marginLeft: v === 'left' ? '0' : 'auto', marginRight: v === 'right' ? '0' : 'auto' });
    } else (this.selected ? [this.selected] : this.blocksInRange()).forEach((b) => { b.style.textAlign = v; });
    this.commit(); if (this.selected?.nodeName === 'IMG') this.imageBar(this.selected);
  }
  linkAtCaret() { const n = this.range?.startContainer; return (n?.nodeType === 1 ? n : n?.parentElement)?.closest('a[href]'); }
  /** Follow a link the way editors do: sections scroll into view, web addresses open in a new tab. */
  follow(a) {
    const href = hrefOf(a);
    if (href.startsWith('#')) return this.goTo(href.slice(1));
    if (!/^([a-z][a-z\d+.-]*:|\/\/)/i.test(href) && !/^https?:/i.test(this.head.querySelector('base[href]')?.getAttribute('href') || '')) return toast(`“${href}” is another file next to this page, so it can’t be opened from here.`);
    let url; try { url = new URL(href, this.doc.baseURI); } catch { return toast('This link’s address is not valid.'); }
    if (/^(https?|mailto|tel):$/.test(url.protocol)) window.open(url.href, '_blank', 'noopener'); else toast('This kind of link can’t be opened from the editor.');
  }
  goTo(hash) {
    let id = hash; try { id = decodeURIComponent(hash); } catch { /* use it as written */ }
    const named = (v) => [...this.body.querySelectorAll('[id],[name],[data-htmled-id]')].find((e) => e.id === v || e.getAttribute('data-htmled-id') === v) || [...this.body.querySelectorAll('a[name]')].find((e) => e.getAttribute('name') === v);
    const target = id && (named(hash) || named(id));
    this.bubble.hidden = true; this.linkBarFor = null;
    if (!target) { if (!id || id.toLowerCase() === 'top') return this.win.scrollTo({ top: 0, behavior: 'smooth' }); return toast(`This page has no section with the ID “${id}”`); }
    for (let d = target.closest('details'); d; d = d.parentElement.closest('details')) if (!d.open) setShown(d, 'open', ''); // opened for viewing only
    this.caret(target); this.selected = null;
    const far = Math.abs(target.getBoundingClientRect().top) > 2 * this.win.innerHeight;
    target.scrollIntoView({ block: 'start', behavior: far || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    this.flash = this.isLeaf(target) ? target : target.querySelector('h1,h2,h3,h4,h5,h6') || target; clearTimeout(this.flashTimer); this.flashTimer = setTimeout(() => { this.flash = null; this.position(); }, 1600); this.position();
  }
  /** The small bar under a clicked link. */
  linkBar(a) {
    const href = hrefOf(a), section = href.startsWith('#');
    this.bubble.replaceChildren(
      h('button', { type: 'button', class: 'bubble-type bubble-link', title: `${href}\n${keys('Mod')}-click follows a link directly`, onclick: () => this.follow(a) }, icon(section ? 'down' : 'open', 16), h('span', {}, section ? `Go to ${href}` : href)),
      h('button', { type: 'button', class: 'bubble-type', onclick: () => this.linkPopover() }, 'Edit link'),
      iconButton('unlink', 'Remove link', () => { this.linkBarFor = null; this.bubble.hidden = true; const at = this.capture(); unwrap(a); this.restore(at); this.commit(); }));
    this.bubble.hidden = false;
    const all = [...a.getClientRects()], r = all.at(-1) || a.getBoundingClientRect();
    place(this.bubble, this.toPage(r), { gap: 6 });
  }
  linkPopover() {
    const img = this.selected?.nodeName === 'IMG' ? this.selected : null;
    const a = img ? img.closest('a') : this.linkAtCaret();
    if (!a && !img && (!this.range || this.range.collapsed)) return;
    const saved = this.capture();
    const rect = this.toPage((img || a || this.range).getBoundingClientRect());
    this.bubble.hidden = true;
    const url = h('input', { type: 'text', value: a?.getAttribute('href') || '', placeholder: 'Paste a link, or #section', 'aria-label': 'Link address' });
    const tab = h('input', { type: 'checkbox', checked: a?.target === '_blank' });
    const apply = () => {
      let href = url.value.trim(); closePopover(); this.focus();
      if (!img) this.restore(saved);
      if (href && /^[\w-]+(\.[\w-]+)+([/?#]|$)/.test(href) && !/\.html?$/i.test(href)) href = 'https://' + href;
      let link = a;
      if (!href) { if (a) unwrap(a); link = null; } else if (a) a.setAttribute('href', href);
      else if (img) { link = this.doc.createElement('a'); link.href = href; link.setAttribute('href', href); img.replaceWith(link); link.append(img); } else {
        const seen = new Set(this.body.querySelectorAll('a'));
        this.doc.execCommand('createLink', false, href);
        link = [...this.body.querySelectorAll('a')].filter((x) => !seen.has(x));
      }
      [link].flat().filter(Boolean).forEach((l) => { if (tab.checked) { l.target = '_blank'; l.rel = 'noopener'; } else if (l.target) { l.removeAttribute('target'); } });
      this.commit();
    };
    popover(h('form', { class: 'link-form', onsubmit: (e) => { e.preventDefault(); apply(); } }, url,
      h('label', { class: 'check' }, tab, 'Open in new tab'),
      h('div', { class: 'row' }, h('button', { class: 'btn primary' }, a ? 'Update link' : 'Add link'),
        a && h('button', { type: 'button', class: 'btn', onclick: () => { url.value = ''; apply(); } }, 'Remove'),
        a && h('button', { type: 'button', class: 'btn', onclick: () => { closePopover(); this.follow(a); } }, 'Open'))), rect);
    url.focus(); url.select();
  }
  colorPopover(anchor) {
    const saved = this.capture(), block = this.selected;
    const put = (prop, v) => {
      closePopover(); this.focus();
      if (block) { block.style[prop === 'color' ? 'color' : 'backgroundColor'] = v || ''; this.commit(); return; }
      this.restore(saved);
      if (v) { this.format(prop === 'color' ? 'foreColor' : 'hiliteColor', v); remember(v); } else this.dropStyle(prop === 'color' ? 'color' : 'backgroundColor');
    };
    const recent = JSON.parse(localStorage.getItem('galley-colors') || '[]');
    const remember = (v) => { if (![...COLORS, ...HIGHLIGHTS].includes(v)) localStorage.setItem('galley-colors', JSON.stringify([v, ...recent.filter((c) => c !== v)].slice(0, 9))); };
    const rowOf = (title, prop, list) => [h('div', { class: 'menu-group' }, title), h('div', { class: 'swatches' },
      h('button', { class: 'swatch none', title: 'Default', 'aria-label': `${title}: default`, onclick: () => put(prop, null) }, icon('close', 14)),
      list.map((c) => h('button', { class: 'swatch', title: c, 'aria-label': `${title} ${c}`, style: prop === 'color' ? `color:${c}` : `background:${c}`, onclick: () => put(prop, c) }, prop === 'color' ? 'A' : '')),
      h('label', { class: 'swatch custom', title: 'Custom color' }, icon('plus', 14), h('input', { type: 'color', 'aria-label': `Custom ${title.toLowerCase()}`, onchange: (e) => put(prop, e.target.value) })))];
    popover(h('div', { class: 'colors' }, rowOf('Text color', 'color', COLORS), rowOf('Background', 'background', HIGHLIGHTS),
      recent.length ? rowOf('Your recent colors', 'color', recent) : null), anchor, { keepFocus: true });
  }

  // ---------- fonts and sizes ----------
  leaves(e) { return this.isLeaf(e) ? [e] : [...e.querySelectorAll('*')].filter((x) => this.isBlock(x) && this.isLeaf(x) && !ATOM.test(x.nodeName) && x.textContent.trim()); }
  /** Set or clear one text style on the selected block, or on the selected words. */
  setText(prop, value, target = null) {
    const clear = (e) => { if (e.style?.[prop]) { e.style[prop] = ''; if (!e.getAttribute('style')) { e.removeAttribute('style'); if (e.nodeName === 'SPAN' && !e.attributes.length) unwrap(e); } } };
    const whole = (b) => { b.querySelectorAll('[style]').forEach(clear); clear(b); if (value) b.style[prop] = value; };
    if (target) { this.leaves(target).forEach(whole); return this.commit(); }
    const r = this.range; if (!r) return;
    if (r.collapsed) { const b = this.caretBlock(); if (b) whole(b); return this.commit(); }
    const at = this.capture(), clip = (n) => { // the selected part of a node
      const x = this.doc.createRange(); x.selectNodeContents(n);
      if (r.compareBoundaryPoints(0, x) > 0) x.setStart(r.startContainer, r.startOffset);
      if (r.compareBoundaryPoints(2, x) < 0) x.setEnd(r.endContainer, r.endOffset);
      return x;
    };
    const full = this.blocksInRange().filter((b) => b.nodeName !== 'TABLE' && b.textContent.trim() && clip(b).toString().trim() === b.textContent.trim());
    const w = this.doc.createTreeWalker(this.body, 4), parts = [];
    while (w.nextNode()) {
      const n = w.currentNode;
      if (!r.intersectsNode(n) || full.some((b) => b.contains(n)) || n.parentElement.closest(`script,style,svg,[${SHOWN}]`)) continue;
      const x = clip(n); if (x.toString().trim()) parts.push([n, x.startOffset, x.endOffset]);
    }
    full.forEach(whole);
    for (let [n, a, b] of parts) {
      if (!value) { for (let e = n.parentElement; e && !this.isBlock(e) && e !== this.body;) { const up = e.parentElement; clear(e); e = up; } continue; }
      if (b < n.length) splitText(n, b);
      if (a) n = splitText(n, a);
      const p = n.parentElement;
      if (p.nodeName === 'SPAN' && p.childNodes.length === 1) p.style[prop] = value;
      else { const span = this.doc.createElement('span'); span.style[prop] = value; n.replaceWith(span); span.append(n); }
    }
    this.sel.setBaseAndExtent(...this.pointAt(this.body, at.a.chars, true), ...this.pointAt(this.body, at.b.chars));
    this.commit(); this.showBubble();
  }
  setFont(font, target) {
    if (font?.google && !hasFont(this.prefix, font.name)) { loadFont(this.doc, this.head, font.name); this.prefix = withFont(this.prefix, font); }
    this.setText('fontFamily', font?.stack || '', target);
    const lean = withoutUnused(this.prefix, serialize(this.body).html + this.suffix);
    if (lean !== this.prefix) { this.prefix = lean; this.commit(); }
  }
  fontAt(e) { return e ? firstFamily(this.win.getComputedStyle(e).fontFamily) : ''; }
  textElement() { const n = this.range?.startContainer; return this.selected || (n?.nodeType === 3 ? n.parentElement : n); }
  /** A searchable list of fonts. `pick` receives a font, or null for the page's default. */
  fontList(rect, current, pick) {
    loadSamples();
    const used = new Map();
    for (const e of [...this.body.querySelectorAll('h1,h2,h3,p,li,a,button,td,span')].slice(0, 400)) { const { fontFamily } = this.win.getComputedStyle(e); if (!used.has(firstFamily(fontFamily))) used.set(firstFamily(fontFamily), fontFamily); }
    const listed = new Set(FONTS.map((f) => f.name));
    const item = (f, group) => ({ label: f.name, group, style: `font-family: ${f.stack}`, checked: f.name === current, run: () => pick(f) });
    menu([{ label: 'Default font', icon: 'clear', words: 'reset remove', run: () => pick(null) },
      ...[...used].filter(([n]) => n && !listed.has(n)).map(([name, stack]) => item({ name, stack }, 'In this page')), ...FONTS.map((f) => item(f, f.group))],
    rect, { filter: true, placeholder: 'Search, or type any Google Font', onclose: () => this.focus(),
      fallback: (typed) => typed.length > 1 && { label: `Find “${typed}” on Google Fonts`, icon: 'find', run: async () => {
        let f; try { f = await lookUp(typed); } catch { return toast('Google Fonts could not be loaded. Check your connection.'); }
        if (f) pick(f); else toast(`Google Fonts has no font called “${typed}”`);
      } } });
  }
  fontMenu(rect, target = this.selected, done) {
    const saved = this.capture(); this.bubble.hidden = true;
    this.fontList(rect, this.fontAt(target || this.textElement()), (f) => { this.focus(); if (!target) this.restore(saved); this.setFont(f, target); if (target?.isConnected) this.select(target); done?.(); });
  }
  sizeMenu(rect, target = this.selected) {
    const saved = this.capture(), now = Math.round(parseFloat(this.win.getComputedStyle(target || this.textElement()).fontSize));
    const put = (v) => { this.focus(); if (!target) this.restore(saved); this.setText('fontSize', v, target); if (target?.isConnected) this.select(target); };
    this.bubble.hidden = true;
    menu([{ label: 'Default size', icon: 'clear', run: () => put('') }, ...SIZES.map((n) => ({ label: `${n} px`, checked: n === now, run: () => put(`${n}px`) }))], rect, { filter: true, placeholder: 'Pick or type a size', onclose: () => this.focus(),
      fallback: (t) => /^\d{1,3}(\.\d+)?(px|em|rem|%)?$/.test(t) && !SIZES.includes(+t) && { label: `Use ${/\d$/.test(t) ? t + ' px' : t}`, icon: 'size', run: () => put(/\d$/.test(t) ? t + 'px' : t) } });
  }
  pageFontMenu(rect) {
    this.flush();
    const now = pageFonts(this.prefix), row = (which, label, ic) => ({ label, icon: ic, hint: now[which] ? firstFamily(now[which]) : 'Default', run: () => this.fontList(rect, now[which] && firstFamily(now[which]), (f) => {
      const { html } = serialize(this.body), next = withoutUnused(setPageFont(this.prefix, which, f), html + this.suffix);
      this.hooks.replace(serialize(this.body, next, this.suffix).html);
    }) });
    menu([row('text', 'Page text font', 'font'), row('headings', 'Page headings font', 'h1')], rect);
  }

  // ---------- floating toolbar ----------
  showBubble() {
    const r = this.range, link = r?.collapsed && !this.selected && !this.hiddenPane() && this.linkAtCaret();
    if (link && link === this.linkBarFor) return this.linkBar(link);
    this.linkBarFor = null;
    if (!r || r.collapsed || this.selected || !r.toString().trim() || this.mouseDown || this.hiddenPane()) { if (!this.selected) this.bubble.hidden = true; return; }
    const on = (c) => { try { return this.doc.queryCommandState(c); } catch { return false; } };
    const block = this.caretBlock(), type = TYPES.find((t) => t.type === this.typeOf(block));
    const b = (name, label, run, active) => iconButton(name, label, run, { 'aria-pressed': String(!!active) });
    this.bubble.replaceChildren(
      block && TURNABLE.test(block.nodeName) && h('button', { type: 'button', class: 'bubble-type', title: 'Turn into', onclick: (e) => this.typeMenu(e.currentTarget.getBoundingClientRect()) }, type?.label || 'Block', icon('down2', 14)) || '',
      h('button', { type: 'button', class: 'bubble-type bubble-font', title: 'Font', 'aria-label': 'Font', onclick: (e) => this.fontMenu(e.currentTarget.getBoundingClientRect()) }, h('span', {}, this.fontAt(this.textElement())), icon('down2', 14)),
      h('button', { type: 'button', class: 'bubble-type', title: 'Text size', 'aria-label': 'Text size', onclick: (e) => this.sizeMenu(e.currentTarget.getBoundingClientRect()) }, String(Math.round(parseFloat(this.win.getComputedStyle(this.textElement()).fontSize))), icon('down2', 14)),
      b('bold', `Bold ${keys('Mod+B')}`, () => this.format('bold'), on('bold')), b('italic', `Italic ${keys('Mod+I')}`, () => this.format('italic'), on('italic')),
      b('underline', `Underline ${keys('Mod+U')}`, () => this.format('underline'), on('underline')), b('strike', 'Strikethrough', () => this.format('strikeThrough'), on('strikeThrough')),
      b('code', `Code ${keys('Mod+E')}`, () => this.inlineCode()), b('link', `Link ${keys('Mod+K')}`, () => this.linkPopover(), this.linkAtCaret()),
      b('color', 'Color', (e) => this.colorPopover(e.currentTarget.getBoundingClientRect())),
      b('alignleft', 'Align left', () => this.align('left')), b('aligncenter', 'Align center', () => this.align('center')), b('alignright', 'Align right', () => this.align('right')),
      b('clear', 'Clear formatting', () => { this.doc.execCommand('removeFormat'); this.commit(); }));
    this.bubble.hidden = false;
    place(this.bubble, this.toPage(r.getBoundingClientRect()), { above: true, center: true, gap: 8 });
  }
  imageBar(img) {
    const b = (name, label, run) => iconButton(name, label, run);
    this.bubble.replaceChildren(
      b('replace', 'Replace image', () => this.askImage(img)),
      h('button', { type: 'button', class: 'bubble-type', onclick: () => this.altPopover(img) }, img.alt ? 'Edit alt text' : 'Add alt text'),
      b('link', 'Link', () => this.linkPopover()), b('alignleft', 'Align left', () => this.align('left')), b('aligncenter', 'Center', () => this.align('center')),
      b('alignright', 'Align right', () => this.align('right')), b('trash', 'Delete image', () => { this.bubble.hidden = true; this.removeBlock(img); }));
    this.bubble.hidden = false;
    place(this.bubble, this.toPage(img.getBoundingClientRect()), { above: true, center: true, gap: 8 });
  }
  altPopover(img) {
    const t = h('input', { type: 'text', value: img.alt, placeholder: 'Describe the image', 'aria-label': 'Alt text' });
    popover(h('form', { class: 'link-form', onsubmit: (e) => { e.preventDefault(); img.setAttribute('alt', t.value); closePopover(); this.commit(); this.select(img); } }, t, h('button', { class: 'btn primary' }, 'Save alt text')), this.toPage(img.getBoundingClientRect()), { above: true });
    t.focus();
  }
  typeMenu(rect) {
    const cur = this.typeOf(this.selected || this.caretBlock());
    menu(TYPES.map((t) => ({ ...t, checked: t.type === cur, hint: null, run: () => this.turnInto(t.type) })), rect, { external: true });
  }

  // ---------- block menu ----------
  blockMenu(e, rect) {
    this.select(e);
    const cell = this.lastCell && e.contains(this.lastCell) ? this.lastCell : null;
    const t = (label, op, ic, extra) => ({ label, icon: ic, group: 'Table', run: () => this.tableOp(op, e, cell), ...extra });
    const items = [
      ...(TURNABLE.test(e.nodeName) && this.isLeaf(e) ? [{ label: 'Turn into', icon: 'turn', words: 'convert type', run: () => this.typeMenu(rect) }] : []),
      ...(e.nodeName === 'TABLE' ? [
        ...(cell ? [t('Insert row above', 'row-before', 'up'), t('Insert row below', 'row-after', 'down'), t('Insert column left', 'col-before', 'left'), t('Insert column right', 'col-after', 'right'), t('Delete row', 'row-del', 'trash', { danger: true }), t('Delete column', 'col-del', 'trash', { danger: true })]
          : [t('Add row', 'row-end', 'plus'), t('Add column', 'col-end', 'plus')]), t('Header row', 'header', 'table')] : []),
      ...(e.textContent.trim() ? [{ label: 'Font', icon: 'font', words: 'typeface family', run: () => this.fontMenu(rect, e) }, { label: 'Text size', icon: 'size', words: 'font size', run: () => this.sizeMenu(rect, e) }] : []),
      { label: 'Color', icon: 'color', run: () => this.colorPopover(rect) },
      { label: 'Style and attributes', icon: 'style', words: 'inspect css class id padding', run: () => this.hooks.inspect() },
      { label: 'Edit HTML', icon: 'html', words: 'source code', run: () => this.editHTML(e) },
      { label: 'Copy HTML', icon: 'copy', group: ' ', run: () => { navigator.clipboard.writeText(this.htmlOf(e)); toast('HTML copied'); } },
      { label: 'Duplicate', icon: 'duplicate', hint: keys('Mod+D'), group: ' ', run: () => this.duplicate(e) },
      { label: 'Move up', icon: 'up', hint: keys('Mod+Shift+↑'), group: ' ', run: () => this.shift(e, -1) },
      { label: 'Move down', icon: 'down', hint: keys('Mod+Shift+↓'), group: ' ', run: () => this.shift(e, 1) },
      ...(e.parentElement !== this.body ? [{ label: 'Select parent', icon: 'parent', group: ' ', words: 'container section', run: () => { const p = this.blockOf(e.parentElement); if (p) this.blockMenu(p, this.toPage(p.getBoundingClientRect())); } }] : []),
      { label: 'Delete', icon: 'trash', hint: 'Del', danger: true, group: '  ', run: () => this.removeBlock(e) },
    ];
    menu(items, rect, { filter: true, placeholder: 'Search actions', onclose: () => this.focus() });
  }
  htmlOf(e) { this.flush(); const r = serialize(this.body, this.prefix, this.suffix); const [a, b] = r.ranges.get(e); return r.html.slice(a, b); }
  editHTML(e) {
    this.flush();
    const { html, ranges } = serialize(this.body, this.prefix, this.suffix);
    const [a, b] = ranges.get(e);
    const box = h('div', { class: 'html-box' });
    let ed;
    dialog(`Edit <${e.localName}>`, box, [{ label: 'Cancel', run() {} }, { label: 'Apply changes', primary: true, run: () => this.hooks.replace(html.slice(0, a) + ed.value + html.slice(b)) }]);
    ed = codeEditor(box, { doc: html.slice(a, b) });
    ed.view.focus();
  }

  // ---------- slash menu ----------
  openSlash(block, from, start) { // `from`: where to delete from; `start`: where the query begins
    const r = this.range; let rect = r?.getBoundingClientRect();
    if (!rect || (!rect.height && !rect.top)) rect = block.getBoundingClientRect();
    const run = (fn) => () => {
      this.slash = null;
      const end = this.before(block).length, d = this.doc.createRange();
      if (end > from) { d.setStart(...this.pointAt(block, from)); d.setEnd(...this.pointAt(block, end)); d.deleteContents(); }
      if (!block.textContent && !block.querySelector('br,img,input')) block.append(this.doc.createElement('br'));
      fn();
    };
    const items = [
      ...TYPES.map((t) => ({ ...t, group: 'Text', hint: t.hint?.startsWith('Mod') ? null : t.hint, run: run(() => {
        let b = block;
        if (!this.isEmpty(b) || !TURNABLE.test(b.nodeName)) { b = this.after(b.nodeName === 'LI' ? b.parentElement : b, this.make('p')); this.caret(b); }
        const out = this.convert(b, t.type);
        this.caret(out.querySelector?.('summary') || out, 'end'); this.commit();
      }) })),
      ...INSERTS.map((i) => ({ ...i, group: i.icon === 'lorem' ? 'Placeholder' : 'Insert', run: run(() => {
        let b = block;
        if (b.nodeName === 'LI') { b = this.isEmpty(b) ? this.lift(b) : b.parentElement; }
        if (i.ask) this.ask(i.ask, b); else this.insertHTML(i.html, b);
      }) })),
    ];
    this.slash = { block, start, menu: menu(items, this.toPage(rect), { external: true, onclose: () => { this.slash = null; } }) };
  }
  updateSlash() {
    const s = this.slash; if (!s) return;
    const text = this.before(s.block);
    if (this.caretBlock() !== s.block || text.length < s.start || (!s.menu.query(text.slice(s.start)) && text.length - s.start > 2)) closePopover();
  }
  ask(kind, ref) {
    if (kind === 'image') return this.askImage(null, ref);
    if (kind === 'html') {
      const box = h('div', { class: 'html-box' }); let ed;
      dialog('Insert HTML', box, [{ label: 'Cancel', run() {} }, { label: 'Insert', primary: true, run: () => { this.insertHTML(ed.value, ref); } }]);
      ed = codeEditor(box); ed.view.focus(); return;
    }
    const url = h('input', { type: 'url', placeholder: 'YouTube, Vimeo, .mp4 or any page address', 'aria-label': 'Address' });
    const go = () => {
      const u = url.value.trim(); if (!/^https?:\/\//.test(u)) { toast('Enter a full address starting with https://'); return false; }
      const yt = u.match(/(?:youtu\.be\/|v=|shorts\/|embed\/)([\w-]{11})/), vm = u.match(/vimeo\.com\/(\d+)/);
      const q = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
      const frame = (src) => `<iframe src="${q(src)}" style="width: 100%; aspect-ratio: 16 / 9; border: 0" allowfullscreen loading="lazy"></iframe>`;
      this.insertHTML(/\.(mp4|webm|mov)(\?|$)/i.test(u) ? `<video src="${q(u)}" controls style="width: 100%"></video>` : frame(yt ? `https://www.youtube-nocookie.com/embed/${yt[1]}` : vm ? `https://player.vimeo.com/video/${vm[1]}` : u), ref);
    };
    const d = dialog('Embed a video or page', url, [{ label: 'Embed', primary: true, run: go }]);
    url.addEventListener('keydown', (e) => { if (e.key === 'Enter' && go() !== false) d.close(); });
    url.focus();
  }
  askImage(img, ref) {
    const url = h('input', { type: 'text', value: img && !img.src.startsWith('data:') ? img.getAttribute('src') : '', placeholder: 'https://… or images/photo.jpg', 'aria-label': 'Image address' });
    const put = (src) => {
      if (!src) return;
      if (img) { if (isSetByScript(img, 'src')) toast('The page’s own script sets this picture, so it will put its picture back. Change it in the Code view.'); img.setAttribute('src', src); img.removeAttribute('srcset'); this.commit(); this.select(img); } else { this.insertHTML('<p><img src="" alt="" style="max-width: 100%"></p>'.replace('src=""', () => `src="${src.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`), ref); }
    };
    const d = dialog(img ? 'Replace image' : 'Add an image', [
      h('button', { type: 'button', class: 'btn wide', onclick: async () => { const f = await pickFile('image/*'); if (f) { d.close(); put(await this.imageData(f)); } } }, 'Choose from computer'),
      h('p', { class: 'note' }, 'Uploaded images are stored inside the HTML file. Or use an address:'), url], [{ label: 'Use address', primary: true, run: () => put(url.value.trim()) }]);
  }
  async imageData(file) {
    if (file.size > 1.5e6 && /jpe?g|png|webp/.test(file.type)) {
      const bmp = await createImageBitmap(file), k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
      const c = h('canvas', { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      const out = c.toDataURL('image/webp', 0.86);
      if (out.length < file.size * 1.37) { toast('Image was compressed to keep the file small'); return out; }
    }
    return new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(file); });
  }

  // ---------- tables ----------
  tableOp(op, table, cell) {
    if (!table) return;
    const rows = [...table.rows]; if (!rows.length) return;
    const row = cell?.parentElement || rows.at(-1);
    const col = cell ? cell.cellIndex : -1;
    const blank = (c) => { const n = c.cloneNode(false); ['colspan', 'rowspan', 'id'].forEach((a) => n.removeAttribute(a)); n.append(this.doc.createElement('br')); return n; };
    const newRow = () => { const r = row.cloneNode(false); r.removeAttribute('id'); [...row.cells].forEach((c) => { const n = blank(c); r.append(op !== 'row-before' && row.parentElement.nodeName === 'THEAD' && n.nodeName === 'TH' ? rename2(n) : n); }); return r; };
    const rename2 = (n) => { const w = this.doc.createElement('tr'); w.append(n); return rename(n, 'td'); };
    let focus = cell;
    if (op === 'row-end' || op === 'row-after') {
      const r = newRow(), body = table.tBodies[0];
      if (row.parentElement.nodeName === 'THEAD' && body) { body.prepend(r); markMoved(r); } else this.after(row, r);
      focus = r.cells[Math.max(col, 0)];
    } else if (op === 'row-before') { const r = newRow(); row.before(r); markMoved(r); markMoved(row); focus = r.cells[col]; } else if (op.startsWith('col-') && op !== 'col-del') {
      rows.forEach((r) => { const c = r.cells[op === 'col-end' ? r.cells.length - 1 : Math.min(col, r.cells.length - 1)]; if (!c) return; const n = blank(c); if (op === 'col-before') { c.before(n); markMoved(n); } else this.after(c, n); });
      focus = row.cells[op === 'col-before' ? col : op === 'col-end' ? row.cells.length - 1 : col + 1];
    } else if (op === 'row-del') { row.remove(); focus = null; } else if (op === 'col-del') { rows.forEach((r) => r.cells[col]?.remove()); focus = null; } else if (op === 'header') {
      const f = rows[0], head = f.parentElement.nodeName === 'THEAD' || f.cells[0]?.nodeName === 'TH';
      [...f.cells].forEach((c) => rename(c, head ? 'td' : 'th'));
      if (head && f.parentElement.nodeName === 'THEAD') { const th = f.parentElement; (table.tBodies[0] || table.createTBody()).prepend(f); if (!th.rows.length) th.remove(); } else if (!head) table.createTHead().append(f);
      focus = f.cells[0];
    }
    if (!table.rows.length || !table.rows[0].cells.length) { this.removeBlock(table); return; }
    this.selected = null;
    if (focus?.isConnected) this.caret(focus); else this.sel.removeAllRanges();
    this.commit();
  }

  // ---------- typing ----------
  lineBreak() {
    const r = this.range; r.deleteContents();
    const br = this.doc.createElement('br'); r.insertNode(br);
    const b = this.blockOf(br) || this.body, rest = this.doc.createRange();
    rest.selectNodeContents(b); rest.setStartAfter(br);
    if (!rest.toString() && !rest.cloneContents().querySelector('br,img,input')) br.after(this.doc.createElement('br'));
    const c = this.doc.createRange(); c.setStartAfter(br); c.collapse(true); this.sel.removeAllRanges(); this.sel.addRange(c);
    this.commit();
  }
  enter() {
    if (!this.range.collapsed) this.doc.execCommand('delete');
    const r = this.range, node = r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement;
    const cell = node.closest('td,th,caption,button,label,figcaption');
    const sum = node.closest('summary');
    const pre = node.closest('pre');
    let b = this.caretBlock();
    if (pre) {
      this.insertText('\n', pre); this.commit('typing'); return;
    }
    if (sum) { const d = sum.parentElement; d.open = true; const n = sum.nextElementSibling || this.after(sum, this.make('p')); this.caret(n); this.commit(); return; }
    if (!b) { // loose text directly in the body
      this.doc.execCommand('formatBlock', false, 'p'); b = this.caretBlock(); if (!b) return this.lineBreak();
    }
    if (cell && b.contains(cell)) return this.lineBreak();
    const plainDiv = b.nodeName === 'DIV' && !b.attributes.length && this.isLeaf(b);
    if (!SPLITS.test(b.nodeName) && !plainDiv) {
      if (b.nodeName === 'BLOCKQUOTE' && this.atEnd(b)) { const p = this.after(b, this.make('p')); this.caret(p); return this.commit(); }
      return this.lineBreak();
    }
    if (this.isEmpty(b) || (b.nodeName === 'LI' && !b.textContent.trim())) {
      if (b.nodeName === 'LI') { const p = this.outdent(b) || this.lift(b); this.caret(p); return this.commit(); }
      const box = b.parentElement;
      if (/^(BLOCKQUOTE|ASIDE|DETAILS)$/.test(box.nodeName) && b === box.lastElementChild && box.children.length > 1) { this.after(box, b); this.caret(b); return this.commit(); }
    }
    const heading = /^H/.test(b.nodeName), todo = this.typeOf(b) === 'todo';
    if (heading && !this.before(b) && !this.atEnd(b)) { const p = this.make('p'); b.before(p); markMoved(p); markMoved(b); return this.commit(); }
    if (r.startContainer.nodeType === 3 && r.startOffset && r.startOffset < r.startContainer.length) splitText(r.startContainer, r.startOffset);
    const tail = this.doc.createRange(); tail.selectNodeContents(b); tail.setStart(r.startContainer, r.startOffset);
    const isHeadEnd = heading && this.atEnd(b);
    const n = isHeadEnd ? this.doc.createElement('p') : b.cloneNode(false);
    n.removeAttribute('id'); n.removeAttribute('data-htmled-empty');
    n.append(tail.extractContents());
    for (const x of [b, n]) {
      x.querySelectorAll('strong,em,b,i,u,s,a,span,code').forEach((i) => { if (!i.textContent && !i.children.length && !(x === b && isOriginal(i))) i.remove(); });
      if (!x.textContent && !x.querySelector('img,input,br,video,iframe')) x.append(this.doc.createElement('br'));
    }
    if (todo) n.prepend(el1(this.doc, '<input type="checkbox"> '));
    this.after(b, n);
    this.caret(n, todo ? 1 : 0);
    n.scrollIntoView({ block: 'nearest' });
    this.commit();
  }
  insertText(s, inPre) {
    const r = this.range; r.deleteContents();
    if (inPre && s === '\n' && this.atEnd(inPre) && !inPre.textContent.endsWith('\n')) { // a trailing newline is not rendered, so add one more
      inPre.querySelectorAll('br').forEach((x) => x.remove());
      const t = this.doc.createTextNode('\n\n'); (inPre.querySelector('code') || inPre).append(t); this.sel.collapse(t, 1); return;
    }
    if (inPre && !inPre.textContent) inPre.querySelectorAll('br').forEach((x) => x.remove());
    const at = r.startContainer;
    if (at.nodeType === 3) { const o = r.startOffset; at.insertData(o, s); this.sel.collapse(at, o + s.length); return; }
    const t = this.doc.createTextNode(s); r.insertNode(t); this.sel.collapse(t, t.length);
  }
  outdent(li) {
    const list = li.parentElement, outer = list.parentElement;
    if (outer?.nodeName !== 'LI') return null;
    const rest = [...list.children].slice([...list.children].indexOf(li) + 1);
    if (rest.length) { const sub = list.cloneNode(false); sub.append(...rest); li.append(sub); }
    this.after(outer, li); if (!list.children.length) list.remove();
    return li;
  }
  tab(back) {
    const n = this.range.startContainer, node = n.nodeType === 1 ? n : n.parentElement, cell = node.closest('td,th');
    if (node.closest('pre')) { if (!back) { this.insertText('  ', node.closest('pre')); this.commit('typing'); } return; }
    if (cell) {
      const table = cell.closest('table'), cells = [...table.querySelectorAll('td,th')], to = cells[cells.indexOf(cell) + (back ? -1 : 1)];
      if (to) this.caret(to, 'end'); else if (!back) { this.tableOp('row-end', table); }
      return;
    }
    const li = node.closest('li'); if (!li) return;
    const at = this.before(li).length;
    if (back) this.outdent(li); else {
      const prev = li.previousElementSibling; if (!prev) return;
      let sub = [...prev.children].find((c) => /^(UL|OL)$/.test(c.nodeName));
      if (!sub) { sub = li.parentElement.cloneNode(false); sub.removeAttribute('id'); prev.append(sub); }
      if (li.previousSibling?.nodeType === 3 && !li.previousSibling.data.trim()) li.previousSibling.remove();
      sub.append(li); markMoved(li);
    }
    this.caret(li, at); this.commit();
  }
  backspace() { // returns true when handled
    const r = this.range; if (!r?.collapsed) return false;
    const b = this.caretBlock();
    if (!b || this.before(b).trim() || !this.isLeaf(b) && b.nodeName !== 'LI') return false;
    if (b.nodeName === 'LI') {
      if (r.startContainer !== b && this.blockOf(r.startContainer) !== b) return false;
      const p = this.outdent(b) || this.lift(b); this.caret(p); this.commit(); return true;
    }
    if (/^(H[1-6]|BLOCKQUOTE)$/.test(b.nodeName) || (b.nodeName === 'PRE' && !b.textContent.trim())) { this.caret(this.convert(b, 'p')); this.commit(); return true; }
    const prev = b.previousElementSibling;
    if (prev && (ATOM.test(prev.nodeName) || prev.nodeName === 'TABLE')) { if (this.isEmpty(b)) b.remove(); this.select(prev); this.commit(); return true; }
    if (b.nodeName === 'P' && this.isEmpty(b) && prev && this.isBlock(prev)) {
      if (b.previousSibling?.nodeType === 3) b.previousSibling.remove();
      b.remove();
      let t = prev; while (!this.isLeaf(t)) t = this.childBlocks(t).at(-1);
      this.caret(t, 'end'); this.commit(); return true;
    }
    return this.join(prev, b);
  }
  /** Merge two neighbouring text blocks without the browser's styled spans. */
  join(a, b) {
    const ok = (e) => e && (/^(P|H[1-6]|BLOCKQUOTE)$/.test(e.nodeName) || (e.nodeName === 'DIV' && !e.attributes.length)) && this.isBlock(e) && this.isLeaf(e);
    if (!ok(a) || !ok(b)) return false;
    if (a.lastChild?.nodeName === 'BR') a.lastChild.remove();
    const at = textLen(a);
    a.append(...b.childNodes);
    if (b.previousSibling?.nodeType === 3 && !b.previousSibling.data.trim()) b.previousSibling.remove();
    b.remove();
    if (!a.childNodes.length) a.append(this.doc.createElement('br'));
    this.caret(a, at); this.commit(); return true;
  }
  /** Markdown-style shortcuts. Returns true when one applied. */
  markdown(ch) {
    const b = this.caretBlock(), r = this.range; if (!b || !r.collapsed || r.startContainer.nodeType !== 3) return false;
    if (r.startContainer.parentElement.closest('pre,code')) return false;
    const text = this.before(b).replace(/\u00a0/g, ' ');
    const strip = (n) => { const d = this.doc.createRange(); d.setStart(...this.pointAt(b, 0)); d.setEnd(...this.pointAt(b, n)); d.deleteContents(); if (!b.textContent) b.append(this.doc.createElement('br')); };
    if (b.nodeName === 'P' || (b.nodeName === 'DIV' && this.isLeaf(b) && !b.attributes.length)) {
      const map = { '# ': 'h1', '## ': 'h2', '### ': 'h3', '#### ': 'h4', '- ': 'ul', '* ': 'ul', '1. ': 'ol', '[] ': 'todo', '[ ] ': 'todo', '> ': 'blockquote', '```': 'pre' };
      if (map[text]) { strip(text.length); this.caret(b); const out = this.convert(b, map[text]); this.caret(out, map[text] === 'todo' ? 1 : 0); this.commit(); return true; }
      if (text === '---' && b.textContent === '---') { strip(3); this.insertHTML('<hr>', b); return true; }
    }
    const marks = { '`': [/`([^`]+)`$/, 'code'], '*': [/(?:\*\*([^*]+)\*\*|(?<!\*)\*([^*\s][^*]*)\*)$/, null], '~': [/~~([^~]+)~~$/, 's'] };
    if (!marks[ch]) return false;
    const node = r.startContainer, m = node.data.slice(0, r.startOffset).match(marks[ch][0]);
    if (!m) return false;
    const mark = this.doc.createElement(marks[ch][1] || (m[1] ? 'strong' : 'em')); mark.textContent = m[1] || m[2];
    const d = this.doc.createRange(); d.setStart(node, m.index); d.setEnd(node, r.startOffset); d.deleteContents(); d.insertNode(mark);
    const after = this.doc.createTextNode('\u200b'); mark.after(after); this.sel.collapse(after, 1);
    this.zero = after; markHelper(after); this.commit(); return true;
  }

  key(e) {
    if (this.slash && this.slash.menu.key(e)) return;
    if (this.hooks.shortcut(e)) return;
    const mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase(), cur = this.current;
    const stop = (fn) => { e.preventDefault(); fn(); };
    if (this.selected) {
      const s = this.selected;
      if (e.key === 'Escape') { const p = this.blockOf(s.parentElement); return stop(() => this.select(p)); }
      if (e.key === 'Backspace' || e.key === 'Delete') return stop(() => { this.bubble.hidden = true; this.removeBlock(s); });
      if (e.key === 'Enter') return stop(() => { if (ATOM.test(s.nodeName)) return this.addBelow(this.blockOf(s)); this.selected = null; this.caret(s, 'end'); this.position(); });
      if (!mod && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) return stop(() => {
        const all = [...this.body.querySelectorAll('*')].filter((x) => this.isBlock(x) && (this.isLeaf(x) || x === s));
        const to = all[all.indexOf(s) + (e.key === 'ArrowDown' ? 1 : -1)];
        if (to) { this.select(to); to.scrollIntoView({ block: 'nearest' }); }
      });
      if (mod && (k === 'c' || k === 'x')) return stop(() => { const html = this.htmlOf(s); navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([CLIP + html], { type: 'text/html' }), 'text/plain': new Blob([s.innerText || html], { type: 'text/plain' }) })]); if (k === 'x') this.removeBlock(s); });
    } else if (e.key === 'Escape' && cur) return stop(() => this.select(cur));
    if (mod && !e.altKey) {
      if (!e.shiftKey && k === 'b') return stop(() => this.format('bold'));
      if (!e.shiftKey && k === 'i') return stop(() => this.format('italic'));
      if (!e.shiftKey && k === 'u') return stop(() => this.format('underline'));
      if (!e.shiftKey && k === 'e') return stop(() => this.inlineCode());
      if (e.shiftKey && k === 'x') return stop(() => this.format('strikeThrough'));
      if (k === 'd' && cur) return stop(() => this.duplicate(cur));
      if (k === '/' && cur) return stop(() => this.blockMenu(cur, this.toPage(cur.getBoundingClientRect())));
      if (e.shiftKey && cur && k === 'arrowup') return stop(() => this.shift(cur, -1));
      if (e.shiftKey && cur && k === 'arrowdown') return stop(() => this.shift(cur, 1));
    }
    if (e.altKey && !mod && e.key === 'Enter' && this.linkAtCaret()) return stop(() => this.follow(this.linkAtCaret()));
    if (mod && e.altKey && /^Digit\d$/.test(e.code)) { const t = ['p', 'h1', 'h2', 'h3', 'todo', 'ul', 'ol', 'details', 'pre', 'blockquote'][+e.code[5]]; return stop(() => this.turnInto(t)); }
    if (!this.range || e.isComposing) return;
    const node = this.range.startContainer, inPre = (node.nodeType === 1 ? node : node.parentElement).closest('pre');
    if (e.key === 'Enter') return stop(() => {
      if (inPre && mod) { const p = this.after(inPre, this.make('p')); this.caret(p); return this.commit(); }
      if (e.shiftKey && !inPre) this.lineBreak(); else this.enter();
    });
    if (e.key === 'Tab') return stop(() => this.tab(e.shiftKey));
    if (e.key === 'Backspace' && !mod && !e.altKey && this.backspace()) e.preventDefault();
    if (e.key === 'Delete' && !mod && !e.altKey && this.range.collapsed && cur && this.atEnd(cur) && this.join(cur, next(cur))) e.preventDefault();
    if (e.key === 'ArrowDown' && inPre && !next(inPre) && this.atEnd(inPre)) stop(() => { this.caret(this.after(inPre, this.make('p'))); this.commit(); });
  }
  /** Browsers delete spaces that are not displayed, such as before a block image, when you type next to them. */
  keepGap() {
    const g = this.gap; this.gap = null;
    if (!g?.n.isConnected || !g.n.data.startsWith(g.want)) return;
    const left = g.n.data.slice(g.want.length);
    if (left !== g.space && g.space.startsWith(left)) g.n.appendData(g.space.slice(left.length));
  }
  input(e) {
    if (this.composing) return;
    this.keepGap();
    if (this.linkBarFor) { this.linkBarFor = null; this.bubble.hidden = true; }
    if (/^delete/.test(e.inputType || '')) { // browsers add styled spans when they join blocks
      const at = this.capture();
      const junk = [...this.body.querySelectorAll('span[style],font')].filter((s) => !this.known.has(s) && !isOriginal(s));
      junk.forEach(unwrap); if (junk.length) { joinText(this.body); }
      if (junk.length && at) { try { this.sel.collapse(...this.pointAt(this.body, at.a.chars)); } catch { /* nothing left to select */ } }
    }
    if (!this.body.firstElementChild && !this.body.textContent.trim()) { this.body.replaceChildren(this.make('p')); this.caret(this.body.firstChild); }
    if (this.zero && this.zero.data !== '\u200b') { // drop the caret helper left after an inline shortcut
      const z = this.zero, off = this.range?.startContainer === z ? this.range.startOffset : -1, i = z.data.indexOf('\u200b');
      if (i >= 0) z.deleteData(i, 1);
      if (off > 0) this.sel.collapse(z, Math.max(0, off - (i >= 0 ? 1 : 0)));
      this.zero = null;
    }
    if (e.inputType === 'insertText' && e.data) {
      if (/[ `*~-]$/.test(e.data) && this.markdown(e.data.at(-1))) return;
      const b = this.caretBlock(), t = b && this.before(b);
      if (e.data.endsWith('/') && !this.slash && b && !this.range.startContainer.parentElement?.closest('pre,code') && /(^|\s)\/$/.test(t)) this.openSlash(b, t.length - 1, t.length);
    }
    this.updateSlash(); this.later(); this.updateCurrent(); this.position();
  }
  async paste(e) {
    const c = e.clipboardData, files = [...c.files].filter((f) => f.type.startsWith('image/'));
    const html = c.getData('text/html'), text = c.getData('text/plain');
    e.preventDefault();
    if (files.length && !html.replace(/<meta[^>]*>|<img[^>]*>/g, '').trim()) {
      const ref = this.current;
      for (const f of files) { const src = await this.imageData(f); this.insertHTML(`<p><img src="${src}" alt="" style="max-width: 100%"></p>`, ref?.isConnected ? ref : this.current); }
      return;
    }
    if (this.selected) { const b = cleanPasted(html || text.split(/\n{2,}/).map((p) => { const x = h('p'); x.textContent = p; return x.outerHTML; }).join(''), html.includes(CLIP)); this.insertHTML(b.innerHTML, this.selected); return; }
    if (!this.range) return;
    const node = this.range.startContainer, holder = node.nodeType === 1 ? node : node.parentElement;
    if (holder.closest('pre')) { this.insertText(text.replace(/\r\n?/g, '\n'), holder.closest('pre')); return this.commit(); }
    if (/^https?:\/\/\S+$/.test(text.trim()) && !this.range.collapsed) { this.doc.execCommand('createLink', false, text.trim()); return this.commit(); }
    let src;
    if (html) src = cleanPasted(html, html.includes(CLIP));
    else { src = h('div'); const parts = text.replace(/\r\n?/g, '\n').split(/\n{2,}/); const fill = (x, s) => { s.split('\n').forEach((l, i) => x.append(...(i ? [h('br'), l] : [l]))); return x; }; if (parts.length > 1) parts.forEach((s) => src.append(fill(h('p'), s))); else fill(src, parts[0]); }
    this.insertFragment(src, holder.closest('td,th,summary,button,label,figcaption'));
  }
  insertFragment(src, inlineOnly) {
    if (!this.range.collapsed) this.doc.execCommand('delete');
    const BLOCK = /^(P|H[1-6]|UL|OL|DL|TABLE|PRE|BLOCKQUOTE|DIV|SECTION|ARTICLE|ASIDE|HEADER|FOOTER|NAV|MAIN|FIGURE|DETAILS|HR|FORM|LI)$/;
    let kids = [...src.childNodes].filter((n) => n.nodeType === 1 || n.data?.trim() || !src.querySelector('p,div,ul,ol,table,h1,h2,h3,h4,pre'));
    if (kids.length === 1 && kids[0].nodeName === 'P') kids = [...kids[0].childNodes];
    const r = this.range, b = this.caretBlock();
    if (inlineOnly || !kids.some((n) => BLOCK.test(n.nodeName))) {
      const f = this.doc.createDocumentFragment();
      kids.forEach((n) => f.append(inlineOnly && BLOCK.test(n.nodeName) ? n.textContent + ' ' : this.doc.importNode(n, true)));
      const last = f.lastChild; if (!last) return;
      if (b && this.isEmpty(b)) b.querySelectorAll('br').forEach((x) => x.remove());
      this.range.insertNode(f);
      const c = this.doc.createRange(); c.setStartAfter(last); c.collapse(true); this.sel.removeAllRanges(); this.sel.addRange(c);
      return this.commit();
    }
    const nodes = kids.map((n) => { const x = this.doc.importNode(n, true); if (BLOCK.test(x.nodeName)) return x; const p = this.doc.createElement('p'); p.append(x); return p; });
    const outer = b?.nodeName === 'LI' && !nodes.every((n) => n.nodeName === 'LI') ? b.parentElement : b;
    let tail = null;
    if (b && outer === b && !this.isEmpty(b) && !this.atEnd(b) && SPLITS.test(b.nodeName)) {
      const t = this.doc.createRange(); t.selectNodeContents(b); t.setStart(r.startContainer, r.startOffset);
      tail = b.cloneNode(false); tail.removeAttribute('id'); tail.append(t.extractContents());
    }
    let at = outer;
    for (const n of nodes) { if (at) at = this.after(at, n); else { this.body.append(n); at = n; } }
    if (tail) this.after(at, tail);
    if (b && outer === b && this.isEmpty(b)) b.remove();
    this.caret(at, 'end'); this.commit();
  }

  // ---------- events ----------
  hit(x, y) { // element under a canvas point, including embeds that ignore the pointer
    const t = this.doc.elementFromPoint(x, y); if (!t) return null;
    for (const f of t.querySelectorAll('iframe,embed,object')) { const r = f.getBoundingClientRect(); if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return f; }
    return t;
  }
  hoverAt(x, y) { // the block whose buttons to show
    let b = this.blockOf(this.hit(x, y)); const now = this.hover;
    if (now?.isConnected && now !== b && (!b || b.contains(now))) { // on the way to the buttons, the pointer crosses the container
      const r = now.getBoundingClientRect();
      if (x <= r.left + 1 && x >= r.left - HANDLE - markerOf(now) && y >= r.top - 6 && y <= r.bottom + 6) return now;
    }
    while (b && /^(UL|OL|MENU|DL)$/.test(b.nodeName)) { // beside or between items: the nearest item, not the whole list
      const far = (c) => { const r = c.getBoundingClientRect(); return Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom)); };
      const items = this.childBlocks(b); if (!items.length) break;
      b = items.reduce((p, c) => (far(c) < far(p) ? c : p));
    }
    return b;
  }
  bindDoc(doc) {
    const on = (t, fn, opt) => doc.addEventListener(t, fn, opt);
    on('keydown', (e) => this.key(e));
    on('keyup', (e) => { if (e.key === ' ' && this.range && (this.range.startContainer.parentElement || this.body).closest('summary')) e.preventDefault(); });
    on('input', (e) => { if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.nodeName)) return; this.input(e); });
    on('beforeinput', (e) => {
      if (e.inputType === 'historyUndo' || e.inputType === 'historyRedo') { e.preventDefault(); this.hooks.history(e.inputType === 'historyUndo'); }
      this.gap = null;
      if (e.inputType === 'insertText' && /\S$/.test(e.data || '') && this.range?.collapsed && this.range.startContainer.nodeType === 3) { // see keepGap
        const n = this.range.startContainer, o = this.range.startOffset, space = n.data.slice(o).match(/^[ \t\n\r\f]+$/)?.[0];
        if (space) this.gap = { n, space, want: n.data.slice(0, o) + e.data };
      }
      if (e.inputType === 'insertText' && e.data && !this.composing && this.range) { // engines disagree about typing in <pre>
        const n = this.range.startContainer, pre = (n.nodeType === 1 ? n : n.parentElement).closest('pre');
        if (pre) { e.preventDefault(); this.insertText(e.data, pre); this.later(); this.updateCurrent(); this.position(); }
      }
      if (e.inputType === 'insertParagraph' && !e.defaultPrevented && this.range) { e.preventDefault(); this.enter(); }
    });
    on('compositionstart', () => { this.composing = true; });
    on('compositionend', () => { this.composing = false; this.later(); });
    on('selectionchange', () => { if (this.selected && this.range) { this.selected = null; this.position(); } if (!this.selected) this.showBubble(); this.updateCurrent(); });
    on('mousedown', (e) => {
      closePopover(); document.dispatchEvent(new Event('canvasdown')); this.mouseDown = true; this.bubble.hidden = true;
      const t = this.hit(e.clientX, e.clientY);
      if (t && ATOM.test(t.nodeName) && t.nodeName !== 'VIDEO' && t.nodeName !== 'AUDIO') { e.preventDefault(); this.mouseDown = false; this.select(t); } else if (this.selected) { this.selected = null; this.position(); }
    });
    const up = (e) => { if (this.mouseDown) { this.mouseDown = false; setTimeout(() => { if (!e.metaKey && !e.ctrlKey && e.button === 0) this.linkBarFor = this.linkAtCaret(); this.showBubble(); }); } };
    on('mouseup', up); addEventListener('mouseup', up);
    on('click', (e) => {
      const t = e.target, a = t.closest?.('a');
      if (a) { e.preventDefault(); if (e.metaKey || e.ctrlKey) this.follow(a); }
      if (t.closest?.('summary') && e.offsetX > 22) e.preventDefault(); else if (t.closest?.('summary')) setTimeout(() => this.commit());
      if (t.nodeName === 'INPUT' && t.type === 'checkbox') { t.toggleAttribute('checked', t.checked); this.commit(); }
      if (t === this.body || t === doc.documentElement) { // clicking the empty area below the content
        const last = this.childBlocks(this.body).at(-1);
        if (last && e.clientY > last.getBoundingClientRect().bottom + 4) {
          if (last.nodeName === 'P') this.caret(last, 'end'); else { this.caret(this.after(last, this.make('p'))); this.commit(); }
        }
      }
    });
    on('auxclick', (e) => { const a = e.button === 1 && e.target.closest?.('a'); if (a) { e.preventDefault(); this.follow(a); } });
    const armed = (e) => this.doc.documentElement.toggleAttribute('data-htmled-follow', !!(e.metaKey || e.ctrlKey)); // links show a hand while the key is down
    for (const t of ['keydown', 'keyup', 'mousemove']) on(t, armed);
    this.win.addEventListener('blur', () => armed({}));
    on('submit', (e) => e.preventDefault());
    on('mousemove', (e) => { if (e.buttons) return; const b = this.hoverAt(e.clientX, e.clientY); if (b && b !== this.hover) { this.hover = b; this.position(); } });
    on('focusin', () => this.updateCurrent());
    on('copy', (e) => this.copy(e)); on('cut', (e) => { if (this.copy(e)) { this.doc.execCommand('delete'); this.commit(); } });
    on('paste', (e) => { if (!/^(INPUT|TEXTAREA)$/.test(e.target.nodeName)) this.paste(e); });
    on('dragstart', (e) => e.preventDefault());
    on('dragover', (e) => { e.preventDefault(); const t = this.dropTarget(e.clientX, e.clientY); this.showDrop(t); });
    on('dragleave', () => this.showDrop(null));
    on('drop', async (e) => {
      e.preventDefault(); this.showDrop(null);
      const t = this.dropTarget(e.clientX, e.clientY), files = [...e.dataTransfer.files], img = files.filter((f) => f.type.startsWith('image/'));
      if (!img.length) return this.hooks.files(files);
      for (const f of img) { const p = el1(this.doc, `<p><img src="${await this.imageData(f)}" alt="" style="max-width: 100%"></p>`).firstChild; if (!t) this.body.append(p); else if (t.after) t.el.after(p); else t.el.before(p); markMoved(p); }
      this.commit();
    });
    on('scroll', () => { this.position(); if (!this.bubble.hidden) { if (this.selected?.nodeName === 'IMG') this.imageBar(this.selected); else this.showBubble(); } }, { capture: true, passive: true });
    on('load', () => this.position(), true);
  }
  copy(e) {
    const r = this.range; if (!r || r.collapsed) return false;
    e.preventDefault();
    // Built in an inert document: page content must never become live in the editor's own document.
    const inert = document.implementation.createHTMLDocument(''), d = inert.createElement('div');
    d.append(inert.importNode(r.cloneContents(), true));
    d.querySelectorAll(`[${SHOWN}]`).forEach((x) => x.remove());
    d.querySelectorAll('*').forEach((x) => { for (const a of [...x.attributes]) if (/^on|^data-htmled-/i.test(a.name)) x.removeAttribute(a.name); });
    e.clipboardData.setData('text/html', CLIP + d.innerHTML); e.clipboardData.setData('text/plain', this.sel.toString());
    return true;
  }

  // ---------- overlay ----------
  hiddenPane() { return !this.stage.offsetWidth; }
  toPage(r) { const f = this.frame.getBoundingClientRect(); return { left: r.left + f.left, right: r.right + f.left, top: r.top + f.top, bottom: r.bottom + f.top }; }
  position() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => { this.raf = 0; this.paint(); });
  }
  paint() {
    if (!this.frame || !this.body) return;
    const u = this.ui, s = this.stage.getBoundingClientRect(), f = this.frame.getBoundingClientRect(), dx = f.left - s.left, dy = f.top - s.top;
    const box = (el, x, y, w, ht) => { el.style.display = el === u.handle ? 'flex' : 'block'; el.style.transform = `translate(${x}px, ${y}px)`; if (w != null) { el.style.width = w + 'px'; el.style.height = ht + 'px'; } };
    const hide = (...a) => a.forEach((x) => { x.style.display = 'none'; });
    if (this.selected && !this.selected.isConnected) this.selected = null;
    if (this.hover && !this.hover.isConnected) this.hover = null;
    if (this.selected) { const r = this.selected.getBoundingClientRect(); box(u.outline, r.left + dx - 3, r.top + dy - 3, r.width + 6, r.height + 6); } else hide(u.outline);
    if (this.selected?.nodeName === 'IMG') { const r = this.selected.getBoundingClientRect(); box(u.grip, r.right + dx - 7, r.bottom + dy - 7); } else hide(u.grip);
    if (this.flash?.isConnected) { const r = this.flash.getBoundingClientRect(); box(u.hover, r.left + dx - 5, r.top + dy - 4, r.width + 10, r.height + 8); } else hide(u.hover);
    const hv = this.hover;
    if (!hv || this.dragging) { hide(u.addRow, u.addCol, u.handle); return; }
    const r = hv.getBoundingClientRect(), cs = this.win.getComputedStyle(hv);
    const lh = Math.min(parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.3, 80);
    const y = r.top + dy + (this.isLeaf(hv) && !ATOM.test(hv.nodeName) ? parseFloat(cs.paddingTop) + lh / 2 - 13 : 2);
    if (r.bottom < 0 || r.top > f.height) hide(u.handle); else box(u.handle, Math.max(2, r.left + dx - HANDLE - markerOf(hv)), Math.max(2, y));
    if (hv.nodeName === 'TABLE') { box(u.addRow, r.left + dx, r.bottom + dy + 3, r.width, 16); box(u.addCol, r.right + dx + 3, r.top + dy, 16, r.height); } else hide(u.addRow, u.addCol);
  }
  hideFloating() { this.bubble.hidden = true; if (this.slash) closePopover(); }

  dropTarget(x, y, drag) {
    let t = this.blockOf(this.hit(x, y)) || this.body;
    for (let guard = 0; guard < 30; guard++) {
      const r = t.getBoundingClientRect();
      const inner = this.childBlocks(t).filter((c) => c !== drag);
      const contains = drag && t.contains(drag);
      if (t === drag) return null;
      if (inner.length && (t === this.body || contains || (y > r.top + 8 && y < r.bottom - 8)) && !(t.nodeName === 'LI' && !contains)) {
        const near = inner.map((c) => { const b = c.getBoundingClientRect(); return [Math.hypot(Math.max(b.left - x, 0, x - b.right), Math.max(b.top - y, 0, y - b.bottom)), c]; }).sort((a, b) => a[0] - b[0])[0][1];
        t = near; const n = near.getBoundingClientRect();
        if (this.isLeaf(near) || !(x >= n.left && x <= n.right && y >= n.top && y <= n.bottom)) break;
      } else break;
    }
    if (t === this.body || (drag && drag.contains(t))) return null;
    const r = t.getBoundingClientRect(), sib = next(t) || t.previousElementSibling, sr = sib?.getBoundingClientRect();
    const across = !!sr && sr.width > 0 && sr.top < r.bottom - 4 && sr.bottom > r.top + 4 && (sr.left >= r.right - 4 || sr.right <= r.left + 4);
    return { el: t, across, after: across ? x > (r.left + r.right) / 2 : y > (r.top + r.bottom) / 2 };
  }
  showDrop(t) {
    const d = this.ui.drop; if (!t) { d.style.display = 'none'; return; }
    const s = this.stage.getBoundingClientRect(), r = this.toPage(t.el.getBoundingClientRect());
    d.style.display = 'block';
    const x = (t.across ? (t.after ? r.right + 2 : r.left - 5) : r.left) - s.left, y = (t.across ? r.top : t.after ? r.bottom + 1 : r.top - 4) - s.top;
    d.style.transform = `translate(${x}px, ${y}px)`; d.style.width = (t.across ? 3 : r.right - r.left) + 'px'; d.style.height = (t.across ? r.bottom - r.top : 3) + 'px';
  }
  bindHandle() {
    const grab = this.ui.handle.querySelector('.grab');
    grab.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.blockMenu(this.hover, grab.getBoundingClientRect()); } });
    grab.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      e.preventDefault(); grab.setPointerCapture(e.pointerId);
      const block = this.hover, x0 = e.clientX, y0 = e.clientY; let target = null, ghost = null, speed = 0, timer;
      const move = (ev) => {
        if (!this.dragging && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
        if (!this.dragging) {
          this.flush(); this.dragging = true; this.bubble.hidden = true; closePopover(); this.select(block);
          ghost = h('div', { class: 'ghost' }, (block.innerText || `<${block.localName}>`).trim().slice(0, 80) || `<${block.localName}>`); document.body.append(ghost);
          timer = setInterval(() => { if (speed) this.win.scrollBy(0, speed); }, 16);
        }
        const f = this.frame.getBoundingClientRect(), x = Math.max(4, Math.min(f.width - 4, ev.clientX - f.left)), y = ev.clientY - f.top;
        speed = y < 50 ? -12 : y > f.height - 50 ? 12 : 0;
        ghost.style.transform = `translate(${ev.clientX + 12}px, ${ev.clientY + 8}px)`;
        target = this.dropTarget(x, Math.max(1, Math.min(f.height - 1, y)), block); this.showDrop(target);
      };
      const end = (ev) => {
        grab.removeEventListener('pointermove', move); grab.removeEventListener('pointerup', end); grab.removeEventListener('pointercancel', end); removeEventListener('keydown', esc, true);
        clearInterval(timer); ghost?.remove(); this.showDrop(null);
        const was = this.dragging; this.dragging = false;
        if (!was) { if (ev?.type === 'pointerup') this.blockMenu(block, grab.getBoundingClientRect()); return; }
        if (target && ev?.type === 'pointerup') { this.moveTo(block, target.el, target.after); this.commit(); }
        this.select(block.isConnected ? block : null);
      };
      const esc = (ev) => { if (ev.key === 'Escape') { target = null; end(); } };
      grab.addEventListener('pointermove', move); grab.addEventListener('pointerup', end); grab.addEventListener('pointercancel', end); addEventListener('keydown', esc, true);
    });
  }
  bindGrip() {
    const g = this.ui.grip;
    g.addEventListener('pointerdown', (e) => {
      e.preventDefault(); g.setPointerCapture(e.pointerId);
      const img = this.selected, w0 = img.getBoundingClientRect().width, max = (this.blockOf(img) || img).parentElement.clientWidth || w0;
      const move = (ev) => { img.style.width = Math.max(4, Math.min(100, Math.round((w0 + ev.clientX - e.clientX) / max * 100))) + '%'; img.style.height = 'auto'; this.position(); };
      const up = () => { g.removeEventListener('pointermove', move); g.removeEventListener('pointerup', up); this.commit(); this.select(img); };
      g.addEventListener('pointermove', move); g.addEventListener('pointerup', up);
    });
  }
}
