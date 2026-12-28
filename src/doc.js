// Source-preserving HTML document model.
//
// parse5 tells us where each node came from. We build the live DOM from that tree and remember the
// original text of every tag and text run. When serializing, anything the user has not changed is
// written back exactly as it was, so an edit to one paragraph only changes that paragraph.
import { parse } from 'parse5';
import { readLiteral } from './literal.js';

const HTML = 'http://www.w3.org/1999/xhtml';
const VOID = new Set('area base br col embed hr img input link meta param source track wbr'.split(' '));
const RAW = new Set('script style xmp iframe noembed noframes noscript plaintext'.split(' '));
const IMPLIED = new Set('html head body tbody tr colgroup'.split(' '));
const BLOCKISH = new Set(('address article aside blockquote center dd details dialog div dl dt fieldset figcaption figure footer form ' +
  'h1 h2 h3 h4 h5 h6 header hr li main nav ol p pre section summary table tbody td tfoot th thead tr ul video iframe').split(' '));
const OPTIONAL_END = new Set('li p dt dd tr td th thead tbody tfoot option optgroup rt rp colgroup'.split(' '));
const PRIVATE = 'data-htmled-'; // attributes the editor adds for itself; never written out

const records = new WeakMap(); // live node -> original source text
const moved = new WeakSet();   // nodes that need fresh indentation
const helpers = new WeakSet(); // text nodes holding a zero-width caret helper, which is never written out
export const markHelper = (n) => helpers.add(n);
export const markMoved = (n) => moved.add(n);
export const isOriginal = (n) => records.has(n);

const isWs = (s) => !/[^ \t\n\r\f]/.test(s);
const escAttr = (s) => s.replace(/&/g, '&amp;').replace(/\u00a0/g, '&nbsp;').replace(/"/g, '&quot;');
export const escText = (s) => s.replace(/&/g, '&amp;').replace(/\u00a0/g, '&nbsp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// An element named "body" or "attributes" replaces that property on its document or form. Such names are
// kept under a private attribute while editing and written back under their own.
const NAMED = /^(button|embed|fieldset|form|iframe|img|input|object|output|select|textarea)$/;
const shadows = (el, name, value) => (name === 'name' || name === 'id') && NAMED.test(el.localName) &&
  (value in HTMLFormElement.prototype || value in HTMLDocument.prototype);
const MASKED = { [PRIVATE + 'name']: 'name', [PRIVATE + 'id']: 'id' };
export function maskNames(root) {
  for (const el of root.querySelectorAll('[name],[id]')) for (const k of ['name', 'id']) {
    const v = Element.prototype.getAttribute.call(el, k);
    if (v !== null && shadows(el, k, v)) { Element.prototype.removeAttribute.call(el, k); Element.prototype.setAttribute.call(el, PRIVATE + k, v); }
  }
  return root;
}

// ---------- display-only content, produced by the page's own scripts ----------
export const SHOWN = PRIVATE + 'shown'; // on elements a script added
const AS = PRIVATE + 'as';              // on elements a script changed: { name: [value in the file, print of the value shown] }
export const isShown = (n) => n.nodeType === 1 && n.hasAttribute(SHOWN);
const print = (v) => `${v.length}:${v.slice(0, 48)}${v.slice(v.length >> 1, (v.length >> 1) + 48)}${v.slice(-48)}`;
const shownAttrs = (el) => { try { return JSON.parse(el.getAttribute(AS)) || {}; } catch { return {}; } };
export function setShown(el, name, value) {
  const all = shownAttrs(el), now = el.getAttribute(name);
  all[name] = [all[name] && now !== null && print(now) === all[name][1] ? all[name][0] : now, print(value)];
  el.setAttribute(name, value); el.setAttribute(AS, JSON.stringify(all));
}
/** True when a script, not the file, supplies this attribute. */
export const isSetByScript = (el, name) => { const s = shownAttrs(el)[name], v = el.getAttribute(name); return !!s && v !== null && print(v) === s[1]; };
/** Keep a script's value as a real one, for copies the script won't find. */
export function adoptShown(root) { for (const el of [root, ...root.querySelectorAll(`[${AS}]`)]) if (el.localName === 'img') el.removeAttribute(AS); }
export function clearShown(root) {
  root.querySelectorAll(`[${SHOWN}]`).forEach((e) => e.remove());
  for (const el of root.querySelectorAll(`[${AS}]`)) {
    for (const [name, [original]] of Object.entries(shownAttrs(el))) if (isSetByScript(el, name)) { if (original === null) el.removeAttribute(name); else el.setAttribute(name, original); }
    el.removeAttribute(AS);
  }
}

/** Attributes as they belong in the file. */
export function attrsOf(el) {
  const shown = el.hasAttribute(AS) ? shownAttrs(el) : null, out = [];
  for (const a of el.attributes) {
    if (a.name.startsWith(PRIVATE) && !MASKED[a.name]) continue;
    const s = shown?.[a.name];
    if (s && print(a.value) === s[1]) { if (s[0] !== null) out.push({ name: a.name, value: s[0] }); } else out.push({ name: MASKED[a.name] || a.name, value: a.value });
  }
  return out;
}
const signature = (el) => JSON.stringify(attrsOf(el).map((a) => [a.name, a.value]));

export function parseSource(source) {
  const tree = parse(source, { sourceCodeLocationInfo: true });
  const html = tree.childNodes.find((n) => n.tagName === 'html');
  const body = html.childNodes.find((n) => n.tagName === 'body');
  if (!body) return { source, unsupported: true };

  // Where the body's content begins and ends in the source.
  let lastStart = 0, lastClose = 0, first = Infinity;
  const scan = (parent, top) => {
    for (const c of (parent.content || parent).childNodes) {
      const l = c.sourceCodeLocation;
      if (l) {
        if (top) first = Math.min(first, l.startOffset);
        if (c.nodeName !== '#text' || !isWs(c.value)) lastStart = Math.max(lastStart, l.startOffset);
        if (l.endTag) lastClose = Math.max(lastClose, l.endTag.endOffset);
        if (c.nodeName === '#comment') lastClose = Math.max(lastClose, l.endOffset);
      }
      if (c.childNodes) scan(c, false);
    }
  };
  scan(body, true);
  const loc = body.sourceCodeLocation;
  const start = loc?.startTag ? loc.startTag.endOffset : Math.min(first, source.length);
  const from = Math.max(start, lastStart, lastClose);
  let end = loc?.endTag?.startOffset ?? -1;
  if (end < from) {
    const at = source.slice(from).search(/<\/(body|html)\s*>/i);
    end = at < 0 ? source.length : from + at;
  }
  const head = html.childNodes.find((n) => n.tagName === 'head');
  const quirks = tree.mode === 'quirks' && /<(html|body|head)\b/i.test(source);
  return { source, html, head, body, quirks, prefix: source.slice(0, start), suffix: source.slice(end), end };
}

/** Insert markup at the end of the head, creating no other changes. Works on fragments without a head too. */
export function addToHead(prefix, markup) {
  const tree = parse(prefix, { sourceCodeLocationInfo: true });
  const html = tree.childNodes.find((n) => n.tagName === 'html'), head = html.childNodes.find((n) => n.tagName === 'head');
  const l = head.sourceCodeLocation, doctype = tree.childNodes.find((n) => n.nodeName === '#documentType');
  const at = l?.endTag?.startOffset ?? l?.startTag?.endOffset ?? html.sourceCodeLocation?.startTag?.endOffset ?? doctype?.sourceCodeLocation?.endOffset ?? 0;
  const before = prefix.slice(0, at), after = prefix.slice(at);
  const indent = before.match(/\n([ \t]*)$/)?.[1];
  if (l?.endTag && indent !== undefined) {
    const pad = before.match(/\n([ \t]*)<[^\n]*\n[ \t]*$/)?.[1] ?? indent;
    return before.slice(0, before.length - indent.length) + markup.replace(/^/gm, pad) + '\n' + indent + after;
  }
  return before + (at ? '\n' + markup : markup + '\n') + after;
}

function setAttr(doc, el, a) {
  if (a.namespace) return void el.setAttributeNS(a.namespace, a.prefix ? `${a.prefix}:${a.name}` : a.name, a.value);
  try { el.setAttribute(shadows(el, a.name, a.value) ? PRIVATE + a.name : a.name, a.value); } catch {
    // Names such as @click are legal in source but rejected by some DOM implementations.
    const t = doc.createElement('template');
    t.innerHTML = `<i ${a.name}=""></i>`;
    const made = t.content.firstChild?.attributes[0];
    if (made) { const copy = made.cloneNode(); copy.value = a.value; el.setAttributeNode(copy); }
  }
}

function makeElement(doc, n) {
  if (n.namespaceURI !== HTML) return doc.createElementNS(n.namespaceURI, n.tagName);
  try { return doc.createElement(n.tagName); } catch {
    const t = doc.createElement('template');
    t.innerHTML = `<${n.tagName}></${n.tagName}>`;
    return t.content.firstChild || doc.createElement('span');
  }
}

/** Remember what followed each element whose end tag was left out, so it can stay left out. */
function noteSiblings(parent) {
  for (const c of parent.childNodes) {
    const rec = records.get(c);
    if (rec?.open && !rec.close && OPTIONAL_END.has(c.localName)) rec.next = c.nextSibling;
  }
}

export function buildBody({ source, end, body }, doc) {
  const build = (n) => {
    const l = n.sourceCodeLocation;
    if (n.nodeName === '#text') {
      if (l && l.startOffset >= end) return null;
      let { value } = n;
      let raw = l ? source.slice(l.startOffset, l.endOffset) : null;
      if (l && l.endOffset > end) { // the run continues past </body>
        raw = source.slice(l.startOffset, end);
        value = isWs(raw) ? raw : value.trimEnd() + raw.slice(raw.trimEnd().length);
      }
      const t = doc.createTextNode(value);
      if (raw !== null) records.set(t, { value, raw });
      return t;
    }
    if (n.nodeName === '#comment') {
      const c = doc.createComment(n.data);
      if (l) records.set(c, { value: n.data, raw: source.slice(l.startOffset, l.endOffset) });
      return c;
    }
    if (!n.tagName) return null;
    const el = makeElement(doc, n);
    // A refresh in the body would navigate the editor away. Its source text is still kept in the record.
    for (const a of n.attrs) if (n.tagName !== 'meta' || a.name !== 'http-equiv') setAttr(doc, el, a);
    const children = (n.content || n).childNodes;
    const target = n.content && el.content ? el.content : el;
    for (const c of children) { const b = build(c); if (b) target.append(b); }
    noteSiblings(target);
    if (l?.startTag) {
      const after = l.startTag.endOffset;
      let open = source.slice(l.startTag.startOffset, after);
      if (open.toLowerCase().startsWith('<' + n.tagName.toLowerCase())) {
        // The parser drops a newline right after <pre>; keep it.
        if (/^(pre|textarea|listing)$/.test(n.tagName) && source[after] === '\n' && children[0]?.sourceCodeLocation?.startOffset !== after) open += '\n';
        records.set(el, { open, sig: signature(el), empty: !children.length, close: l.endTag ? source.slice(l.endTag.startOffset, l.endTag.endOffset) : null });
      }
    } else if (!l && IMPLIED.has(n.tagName)) records.set(el, { implied: true });
    return el;
  };
  const out = doc.createDocumentFragment();
  for (const c of body.childNodes) { const b = build(c); if (b) out.append(b); }
  noteSiblings(out);
  return out;
}

/** Browsers type non-breaking spaces into editable text. Turn single ones back wherever a normal space looks the same. */
function plainSpaces(node, run, at) {
  if (run !== '\u00a0' || node.parentNode?.closest?.('pre,textarea')) return run;
  const s = node.data, prev = node.previousSibling, next = node.nextSibling;
  if (at === 0 && !(prev?.textContent && /\S$/.test(prev.textContent) && !BLOCKISH.has(prev.localName))) return run;
  if (at === s.length - 1 && !(next?.textContent && /^\S/.test(next.textContent) && !BLOCKISH.has(next.localName))) return run;
  return ' ';
}

const decoder = document.createElement('textarea');
const decode = (s) => { decoder.innerHTML = s.replace(/^\n/, '\n\n'); return decoder.value; };
/** Split source text into comparable units: whitespace runs, entities and characters. */
function units(raw) {
  return (raw.match(/(?:[ \t\n\r\f\u00a0]|&nbsp;)+|&#?\w+;?|[^]/g) || []).map((r) => {
    if (/^(?:[ \t\n\r\f\u00a0]|&nbsp;)+$/.test(r)) { const v = r.replace(/&nbsp;/g, '\u00a0'); return { raw: r, space: v.length, hard: v.includes('\u00a0') }; }
    return { raw: r, char: r.length > 1 ? decode(r) : r };
  });
}
const sameUnit = (old, now) => old.space ? now.space && (now.space === old.space || (now.space === 1 && !old.hard)) : old.char === now.char;

function textSource(node) {
  const rec = records.get(node), raw = RAW.has(node.parentNode?.localName);
  if (rec?.value === node.data) return rec.raw;
  if (raw) return node.data;
  const now = (node.data.match(/[ \t\n\r\f\u00a0]+|[^]/g) || []);
  let at = 0;
  const fresh = now.map((r) => {
    const u = /[ \t\n\r\f\u00a0]/.test(r[0]) ? { raw: escText(plainSpaces(node, r, at)), space: r.length } : { raw: helpers.has(node) && r === '\u200b' ? '' : escText(r), char: r };
    at += r.length;
    return u;
  });
  if (!rec) return fresh.map((u) => u.raw).join('');
  // Splice the edit into the original text, so entities and spacing around it stay as written.
  const old = units(rec.raw), max = Math.min(old.length, fresh.length);
  let a = 0, b = 0;
  while (a < max && sameUnit(old[a], fresh[a])) a++;
  while (b < max - a && sameUnit(old[old.length - 1 - b], fresh[fresh.length - 1 - b])) b++;
  const join = (list) => list.map((u) => u.raw).join('');
  return join(old.slice(0, a)) + join(fresh.slice(a, fresh.length - b)) + join(old.slice(old.length - b));
}

/** Split a text node and its source text at the same place. Returns the second half. */
export function splitText(node, offset) {
  const rec = records.get(node), whole = rec?.value === node.data ? rec : null;
  const tail = node.splitText(offset);
  if (!whole) return tail;
  let seen = 0, at = 0;
  for (const u of units(whole.raw)) {
    const size = u.space || u.char.length;
    if (seen + size > offset) { if (u.space === u.raw.length) at += offset - seen; else if (seen !== offset) return tail; seen = offset; break; }
    seen += size; at += u.raw.length;
  }
  if (seen !== offset) return tail;
  records.set(node, { value: node.data, raw: whole.raw.slice(0, at) });
  records.set(tail, { value: tail.data, raw: whole.raw.slice(at) });
  return tail;
}
/** Like Node.normalize(), but joins the source text of the pieces as well. */
export function joinText(root) {
  const w = root.ownerDocument.createTreeWalker(root, 4), first = [];
  while (w.nextNode()) if (w.currentNode.nextSibling?.nodeType === 3 && w.currentNode.previousSibling?.nodeType !== 3) first.push(w.currentNode);
  const joined = first.map((n) => {
    let raw = '', value = '', known = false;
    for (let t = n; t?.nodeType === 3; t = t.nextSibling) { known ||= records.has(t); raw += textSource(t); value += t.data; if (helpers.has(t)) helpers.add(n); }
    return known && n.data ? [n, { value, raw }] : null;
  });
  root.normalize();
  for (const j of joined) if (j) records.set(...j);
}

/** Overrides how a text node is written, without changing what is displayed. */
export const setRaw = (node, raw) => records.set(node, { value: node.data, raw });

function openTag(el) {
  const attrs = attrsOf(el).filter((a) => a.value !== '' || !/^(style|class)$/.test(a.name))
    .map((a) => ` ${a.name}` + (a.value === '' && !/^(alt|href|src|value)$/.test(a.name) ? '' : a.value.includes('"') && !a.value.includes("'") ? `='${escAttr(a.value).replace(/&quot;/g, '"')}'` : `="${escAttr(a.value)}"`));
  return `<${el.namespaceURI === HTML ? el.localName : el.tagName}${attrs.join('')}>`;
}

const openOf = (el) => { const rec = records.get(el); return rec?.open && rec.sig === signature(el) ? rec.open : openTag(el); };
const counted = () => { const seen = new Map(); return (open) => { const n = (seen.get(open) || 0) + 1; seen.set(open, n); return `${n} ${open}`; }; };
/** Names every element by its start tag and how many equal tags came before it, in the parsed source... */
export function keysOf(body, source) {
  const key = counted(), out = [];
  const walk = (parent) => { for (const n of parent.childNodes) { if (!n.tagName) continue; const l = n.sourceCodeLocation?.startTag; if (l) out.push([key(source.slice(l.startOffset, l.endOffset)), n]); walk(n); } };
  walk(body);
  return out;
}
/** ...and in the live page, so results for one find their place in the other. */
export function liveKeys(root) {
  const key = counted(), out = new Map();
  const walk = (parent) => { for (const n of parent.children) { if (isShown(n)) continue; if (!records.get(n)?.implied || attrsOf(n).length) out.set(key(openOf(n).replace(/(<(?:pre|textarea|listing)\b[^]*>)\n$/i, '$1')), n); walk(n); } };
  walk(root);
  return out;
}
const nextReal = (n) => { let x = n.nextSibling; while (x && isShown(x)) x = x.nextSibling; return x; };

function indentFor(node) {
  if (!node.parentNode) return '\n';
  for (const s of node.parentNode.childNodes) {
    if (s.nodeType === 3 && isWs(s.data) && s.data.includes('\n') && s.nextSibling) return '\n' + s.data.slice(s.data.lastIndexOf('\n') + 1);
  }
  return node.parentNode.localName === 'body' ? '\n' : indentFor(node.parentNode) + '  ';
}

/** Returns the HTML and the source range of every live node. */
export function serialize(root, prefix = '', suffix = '') {
  const ranges = new Map();
  const parts = [prefix];
  let len = prefix.length;
  const put = (s) => { parts.push(s); len += s.length; };
  const walk = (node, inPre) => {
    const rec = records.get(node);
    if (node.nodeType === 8) return put(rec?.value === node.data ? rec.raw : `<!--${node.data}-->`);
    if ((node.nodeType !== 1 && node.nodeType !== 3) || isShown(node)) return;
    const name = node.localName;
    if (!inPre && BLOCKISH.has(name) && (!rec || moved.has(node)) && node.parentNode &&
      (!node.previousSibling || node.previousSibling.nodeType === 1)) put(indentFor(node));
    const at = len;
    if (node.nodeType === 3) put(textSource(node));
    else {
      const implied = rec?.implied && !attrsOf(node).length;
      const same = rec?.open && rec.sig === signature(node);
      const children = (name === 'template' && node.content ? node.content : node).childNodes;
      if (!implied) put(same ? rec.open : openTag(node));
      const pre = inPre || name === 'pre' || name === 'textarea';
      // Firefox puts a line break into empty cells by itself.
      const filler = rec?.empty && children.length === 1 && children[0].nodeName === 'BR' && !records.has(children[0]);
      if (!filler) for (const c of children) walk(c, pre);
      const foreign = node.namespaceURI !== HTML;
      const noClose = foreign ? same && rec.open.endsWith('/>') && !children.length : VOID.has(name);
      const omitted = rec?.next !== undefined && !moved.has(node) && nextReal(node) === rec.next && (!rec.next || records.has(rec.next));
      if (!rec && !pre && BLOCKISH.has(node.lastChild?.localName)) put(indentFor(node));
      if (!implied && !noClose && !omitted) put(rec?.close ?? `</${foreign ? node.tagName : name}>`);
    }
    ranges.set(node, [at, len]);
  };
  for (const c of root.childNodes) walk(c, false);
  put(suffix);
  return { html: parts.join(''), ranges };
}

const TAILWIND = /^https:\/\/(cdn\.tailwindcss\.com\/?[\w.-]*(\?plugins=[\w,@.-]*)?|cdn\.jsdelivr\.net\/npm\/@tailwindcss\/browser(@[\w.-]+)?(\/[\w./-]*)?)$/;
const attr = (n, name) => n.attrs.find((a) => a.name === name)?.value ?? '';

/**
 * Prepares an empty frame for editing. The frame starts from a fixed document whose policy blocks scripts, and
 * page parts are then added one by one from parsed data, so page markup is never parsed before the policy applies.
 * The one script allowed is Tailwind's CDN build, because without it such pages have no CSS at all.
 */
export async function prepareCanvas({ html, head, body, quirks }, doc, win) {
  const nonce = crypto.randomUUID().replaceAll('-', '');
  const parts = (head?.childNodes || []).filter((n) => n.tagName);
  const sources = parts.filter((n) => n.tagName === 'script').map((n) => { try { return new URL(attr(n, 'src'), 'https://none.invalid/').href; } catch { return ''; } }).filter((u) => TAILWIND.test(u));
  const policy = `script-src ${sources.length ? `'nonce-${nonce}' 'unsafe-eval'` : "'none'"}; object-src 'none'`;
  doc.open();
  doc.write(`${quirks ? '' : '<!DOCTYPE html>'}<html><head><meta http-equiv="Content-Security-Policy" content="${policy}"></head><body></body></html>`);
  doc.close();
  const root = doc.documentElement, [liveHead, liveBody] = root.children;
  const copy = (n, el) => { for (const a of n.attrs) if (!/^on/i.test(a.name)) setAttr(doc, el, a); return el; };
  copy(html, root); copy(body, liveBody);
  let styled = sources.length > 0, config = null;
  for (const n of parts) {
    const text = n.childNodes.map((c) => c.value || '').join('');
    if (n.tagName === 'style' || (n.tagName === 'link' && /\bstylesheet\b/i.test(attr(n, 'rel')))) styled ||= attr(n, 'id') !== 'page-fonts' && !attr(n, 'href').startsWith('https://fonts.googleapis.com/');
    else if (n.tagName === 'script') { // never run: Tailwind settings are read as data
      const m = text.match(/^\s*(?:window\.)?tailwind\.config\s*=([^]*)$/);
      if (m) config = readLiteral(m[1]) || config;
      continue;
    } else if (n.tagName !== 'base' && !(n.tagName === 'meta' && !attr(n, 'http-equiv'))) continue;
    const el = copy(n, doc.createElement(n.tagName));
    if (n.tagName === 'style') el.textContent = text;
    liveHead.append(el);
  }
  await Promise.race([new Promise((r) => setTimeout(r, 5000)), Promise.all(sources.map((src) => new Promise((done) => {
    const s = doc.createElement('script');
    s.onload = s.onerror = done; s.nonce = nonce; s.src = src; s.async = false;
    liveHead.append(s);
  })))]);
  if (config && win.tailwind) win.tailwind.config = win.JSON.parse(JSON.stringify(config));
  return { styled, body: liveBody, head: liveHead };
}
