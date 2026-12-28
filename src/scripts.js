// Shows what a page's own scripts add, without letting them near the editor.
//
// Scripts run in a separate sandboxed copy of the page that has no access to the editor or its storage. The copy
// reports, as plain data, which images, elements and styles its scripts produced. The editor shows those as
// display-only content: they carry private marks and are never written to the file.
import { parse } from 'parse5';
import { keysOf, liveKeys, maskNames, setShown, clearShown, SHOWN } from './doc.js';

const MARK = 'data-htmled-n';
export const hasScripts = (source) => /<script\b|\son[a-z]+\s*=/i.test(source);

/** Runs inside the sandboxed copy, before the page's scripts. It must not refer to anything outside itself. */
function reporter(token, mark) {
  const changed = new Map(), lost = new Set(), errors = []; let settled = false;
  // Some browsers hide the message, so repeated messages are told apart by number.
  const fail = (m) => { if (!settled) errors.push(`${m}\n${errors.filter((e) => e.startsWith(`${m}\n`)).length}`); };
  const id = (n) => (n && n.nodeType === 1 ? n.getAttribute(mark) : null);
  const all = (css) => Document.prototype.querySelectorAll.call(document, css); // a form named querySelectorAll hides the method
  addEventListener('error', (e) => { if (e.message) fail(e.message); });
  addEventListener('unhandledrejection', (e) => fail(String((e.reason && e.reason.message) || e.reason)));
  new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'attributes') {
        if (id(m.target) === null || !/^(src|srcset|poster|data-(?!htmled).*)$/.test(m.attributeName)) continue;
        if (!changed.has(m.target)) changed.set(m.target, new Set());
        changed.get(m.target).add(m.attributeName);
      } else for (const n of m.removedNodes) if (id(n) !== null) lost.add(m.target);
    }
  }).observe(document, { subtree: true, childList: true, attributes: true });

  const inline = async (url) => { // addresses made by the page only work inside it
    if (!/^blob:/.test(url)) return url;
    try {
      const blob = await (await fetch(url)).blob();
      return await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => ok(''); r.readAsDataURL(blob); });
    } catch { return ''; }
  };
  const send = async (final) => {
    settled = true;
    const attrs = [], added = [], styles = [], canvases = [], first = new Set();
    for (const [el, names] of changed) if (el.isConnected) for (const name of names) {
      const value = el.getAttribute(name);
      if (value !== null) attrs.push([id(el), name, await inline(value)]);
    }
    for (const el of all(`[${mark}]`)) {
      if (first.has(id(el))) { el.removeAttribute(mark); continue; } // a copy the script made
      first.add(id(el));
      if (el.localName === 'canvas' && el.width && el.height) try { canvases.push([id(el), el.width, el.height, el.toDataURL(), el.getAttribute('style') || '']); } catch { /* drawn from another site */ }
    }
    const skip = /^(script|noscript|template|link|style|meta|title|base)$/;
    for (const parent of document.body ? [document.body, ...document.body.querySelectorAll(`[${mark}]`)] : []) {
      if (lost.has(parent) || skip.test(parent.localName) || parent.localName === 'textarea') continue;
      let after = null;
      for (const n of parent.childNodes) {
        if (id(n) !== null) { after = id(n); continue; }
        if (n.nodeType === 1 && !skip.test(n.localName) && !n.querySelector(`[${mark}]`)) added.push([parent === document.body ? '' : id(parent), after, n.outerHTML, false]);
        else if (n.nodeType === 3 && n.data.trim()) added.push([parent === document.body ? '' : id(parent), after, n.data, true]);
      }
    }
    for (const n of all('style, link[rel~=stylesheet]')) {
      if (id(n) !== null) continue;
      let css = n.textContent;
      if (n.localName === 'style' && !css.trim()) try { css = [...n.sheet.cssRules].map((r) => r.cssText).join('\n'); } catch { /* unreadable */ }
      styles.push(n.localName === 'link' ? { href: n.href } : { css });
    }
    parent.postMessage({ token, final, attrs, added, styles, canvases, errors }, '*');
  };
  let sent = false;
  const start = () => { if (sent) return; sent = true; setTimeout(send, 150, false); setTimeout(send, 1600, true); };
  addEventListener('load', start); setTimeout(start, 4000);
}

/**
 * Wraps a page for a sandboxed frame. Chrome gives such a frame its own process, and starts the page before the
 * frame has a size, so scripts that measure text or boxes get zero. This waits for a size, then writes the page.
 */
function whenSized(html) {
  const wait = (page) => {
    let done = false;
    const go = () => { if (done) return; done = true; document.open(); document.write(page); document.close(); };
    const look = () => { if (innerWidth && innerHeight) requestAnimationFrame(() => requestAnimationFrame(go)); else setTimeout(look, 10); };
    look(); setTimeout(go, 1500);
  };
  return `<!DOCTYPE html><script>(${wait})(${JSON.stringify(html).replace(/</g, '\\u003c')})</script>`;
}

/** Where a script can go so that it runs before the page's own. */
function headSpot(tree) {
  const html = tree.childNodes.find((n) => n.tagName === 'html'), head = html.childNodes.find((n) => n.tagName === 'head');
  const doctype = tree.childNodes.find((n) => n.nodeName === '#documentType');
  return head?.sourceCodeLocation?.startTag?.endOffset ?? html.sourceCodeLocation?.startTag?.endOffset ?? doctype?.sourceCodeLocation?.endOffset ?? 0;
}

/** The page as shown in Preview. In an embedded page, "#section" links would load the editor's address, so they are handled here. */
export function previewSource(source) {
  const jump = () => {
    document.currentScript.remove();
    addEventListener('click', (e) => {
      const a = e.target.closest && e.target.closest('a[href]'), href = a && a.getAttribute('href').trim();
      if (!href || href[0] !== '#' || e.defaultPrevented) return;
      e.preventDefault();
      const before = location.hash;
      location.hash = href;
      if (location.hash !== before) return;
      let id = href.slice(1); try { id = decodeURIComponent(id); } catch { /* use it as written */ }
      const target = document.getElementById(id) || document.getElementsByName(id)[0]; // the same link again
      if (target) target.scrollIntoView(); else if (!id) scrollTo(0, 0);
    });
  };
  const at = headSpot(parse(source, { sourceCodeLocationInfo: true }));
  return whenSized(`${source.slice(0, at)}<script>(${jump})()</script>${source.slice(at)}`);
}

/** The page with every element numbered and the reporter in front of its scripts. */
function instrument(source, token) {
  const tree = parse(source, { sourceCodeLocationInfo: true });
  const html = tree.childNodes.find((n) => n.tagName === 'html'), head = html.childNodes.find((n) => n.tagName === 'head'), body = html.childNodes.find((n) => n.tagName === 'body');
  const inserts = new Map(), keys = [];
  const tag = (n, key) => {
    const at = n.sourceCodeLocation?.startTag?.startOffset;
    if (at === undefined || inserts.has(at + 1 + n.tagName.length)) return;
    inserts.set(at + 1 + n.tagName.length, ` ${MARK}="${keys.push(key) - 1}"`);
  };
  for (const n of head?.childNodes || []) if (n.tagName) tag(n, null);
  for (const [key, n] of keysOf(body, source)) tag(n, key);
  const at = headSpot(tree);
  inserts.set(at, `<script ${MARK}="x">(${reporter})(${JSON.stringify(token)}, ${JSON.stringify(MARK)})</script>${inserts.get(at) || ''}`);
  let out = '', from = 0;
  for (const [pos, text] of [...inserts].sort((a, b) => a[0] - b[0])) { out += source.slice(from, pos) + text; from = pos; }
  return { html: out + source.slice(from), keys };
}

/** Runs the page's scripts in a sealed copy of the same size. Calls `done` with each report. Returns a stop function. */
export function runScripts(source, stage, canvas, done) {
  const token = crypto.randomUUID(), { html, keys } = instrument(source, token);
  const frame = document.createElement('iframe');
  frame.className = 'probe'; frame.sandbox = 'allow-scripts'; frame.inert = true; frame.tabIndex = -1; frame.setAttribute('aria-hidden', 'true');
  Object.assign(frame.style, { width: `${canvas.offsetWidth}px`, height: `${canvas.offsetHeight}px` });
  const stop = () => { removeEventListener('message', hear); clearTimeout(timer); frame.remove(); };
  const hear = (e) => {
    if (e.source !== frame.contentWindow || e.data?.token !== token) return;
    const { attrs = [], added = [], styles = [], canvases = [], errors = [], final } = e.data;
    if (final) stop();
    const key = (n) => (n === '' ? '' : keys[n]);
    done({
      attrs: attrs.map(([n, ...r]) => [key(n), ...r]), canvases: canvases.map(([n, ...r]) => [key(n), ...r]),
      added: added.map(([p, a, ...r]) => [key(p), a === null ? null : key(a), ...r]), styles, errors: errors.map(String),
    }, !!final);
  };
  const timer = setTimeout(stop, 12000);
  addEventListener('message', hear);
  frame.srcdoc = whenSized(html);
  stage.prepend(frame);
  return stop;
}

/** Put a report on display. Everything here comes from the page, so it is treated as untrusted. */
export function show(report, { doc, head, body }) {
  clearShown(body); clearShown(head);
  if (!report) return;
  const live = liveKeys(body);
  for (const { css, href } of report.styles) {
    if (href ? !/^https?:/i.test(href) : !css) continue;
    const el = doc.createElement(href ? 'link' : 'style');
    if (href) { el.rel = 'stylesheet'; el.href = href; } else el.textContent = css;
    el.setAttribute(SHOWN, ''); head.append(el);
  }
  for (const [key, name, value] of report.attrs) {
    const el = live.get(key);
    if (el && /^(src|srcset|poster|data-(?!htmled)[\w.-]+)$/.test(name)) setShown(el, name, String(value));
  }
  for (const [key, w, height, data, style] of report.canvases) {
    const el = live.get(key);
    if (el?.localName !== 'canvas' || !/^data:image\//.test(data)) continue;
    setShown(el, 'width', String(+w)); setShown(el, 'height', String(+height)); if (style) setShown(el, 'style', String(style));
    const img = doc.createElement('img'); img.onload = () => el.getContext('2d')?.drawImage(img, 0, 0); img.src = data;
  }
  const last = new Map();
  for (const [parentKey, afterKey, html, isText] of report.added) {
    const parent = parentKey === '' ? body : live.get(parentKey);
    if (!parent || (isText && parent !== body && [...parent.childNodes].some((n) => (n.nodeType === 1 ? !n.hasAttribute(SHOWN) : n.data?.trim())))) continue;
    if (isText && parent === body) continue;
    let el;
    if (isText) { el = doc.createElement('span'); el.textContent = html; } else {
      const t = doc.createElement('template'); t.innerHTML = String(html);
      t.content.querySelectorAll('script, meta, base, link').forEach((n) => n.remove());
      for (const n of maskNames(t.content).querySelectorAll('*')) for (const a of [...n.attributes]) if (/^on/i.test(a.name) || a.name === MARK) n.removeAttribute(a.name);
      el = t.content.firstElementChild && doc.importNode(t.content.firstElementChild, true);
    }
    if (!el) continue;
    el.setAttribute(SHOWN, ''); el.setAttribute('contenteditable', 'false');
    const after = afterKey === null ? null : live.get(afterKey), spot = `${parentKey}\n${afterKey}`, prev = last.get(spot);
    if (prev) prev.after(el); else if (after?.parentNode === parent) after.after(el); else if (afterKey === null) parent.prepend(el); else parent.append(el);
    last.set(spot, el);
  }
}
