import { setRaw, maskNames } from './doc.js';

export const unwrap = (el) => el.replaceWith(...el.childNodes);
export function rename(el, tag) {
  const n = el.ownerDocument.createElement(tag);
  for (const a of [...el.attributes]) n.setAttributeNode(a.cloneNode());
  n.append(...el.childNodes);
  el.replaceWith(n);
  return n;
}
const texts = (root) => {
  const w = root.ownerDocument.createTreeWalker(root, 4), out = [];
  while (w.nextNode()) out.push(w.currentNode);
  return out;
};
const each = (root, sel, fn) => [...root.querySelectorAll(sel)].reverse().forEach(fn);
const MEDIA = 'img,video,audio,iframe,svg,canvas,input,hr,embed,object,button,select,textarea,picture,script,style,link,br';

// [id, label, on by default, action]
export const CLEANERS = [
  ['styles', 'Remove inline styles', false, (b) => each(b, '[style]', (e) => e.removeAttribute('style'))],
  ['classes', 'Remove classes and IDs', false, (b) => each(b, '[class],[id],[data-galley-id]', (e) => { e.removeAttribute('class'); e.removeAttribute('data-galley-id'); e.removeAttribute('id'); })],
  ['attrs', 'Remove all attributes except links and media sources', false, (b) => each(b, '*', (e) => {
    if (e.closest('svg')) return;
    for (const a of [...e.attributes]) if (!/^(href|src|srcset|alt|colspan|rowspan|type|open|checked)$/.test(a.name)) e.removeAttribute(a.name);
  })],
  ['comments', 'Remove comments', true, (b) => {
    const w = b.ownerDocument.createTreeWalker(b, 128), all = [];
    while (w.nextNode()) all.push(w.currentNode);
    all.forEach((c) => c.remove());
  }],
  ['spans', 'Unwrap span and font tags', false, (b) => each(b, 'span,font', unwrap)],
  ['semantic', 'Use strong and em instead of b and i', true, (b) => { each(b, 'b', (e) => rename(e, 'strong')); each(b, 'i', (e) => { if (e.textContent.trim()) rename(e, 'em'); }); }],
  ['brs', 'Collapse repeated line breaks', true, (b) => each(b, 'br', (e) => {
    let p = e.previousSibling;
    while (p?.nodeType === 3 && !p.data.trim()) p = p.previousSibling;
    if (p?.nodeName === 'BR') e.remove();
  })],
  ['nbsp', 'Turn non-breaking spaces into normal spaces', false, (b) => texts(b).forEach((t) => { if (t.data.includes('\u00a0')) t.data = t.data.replace(/\u00a0/g, ' '); })],
  ['empty', 'Remove empty tags without a class, ID or style', true, (b) => each(b, '*', (e) => {
    if (!e.matches('[class],[id],[style]') && !e.closest('svg,td,th,textarea,template') && !e.matches(MEDIA) && !e.textContent.trim() && !e.querySelector(MEDIA.replace(',br', ''))) e.remove();
  })],
  ['encode', 'Encode special characters as entities', false, (b) => texts(b).forEach((t) => {
    if (/[^\x00-\x7f]/.test(t.data) && !t.parentNode.closest('script,style')) {
      setRaw(t, t.data.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[^\x00-\x7f]/gu, (c) => `&#${c.codePointAt(0)};`));
    }
  })],
  ['links', 'Remove links, keep their text', false, (b) => each(b, 'a', unwrap)],
  ['images', 'Remove images', false, (b) => each(b, 'picture,img', (e) => e.remove())],
  ['tables2div', 'Turn tables into divs', false, (b) => {
    each(b, 'table,thead,tbody,tfoot,tr,td,th,caption', (e) => { const d = rename(e, 'div'); if (e.nodeName !== 'TABLE') return; d.removeAttribute('border'); });
  }],
  ['tables', 'Remove tables', false, (b) => each(b, 'table', (e) => e.remove())],
  ['tags', 'Remove every tag, keep the text', false, (b) => {
    each(b, 'script,style', (e) => e.remove());
    const lines = b.innerText.split(/\n{2,}/).map((l) => l.trim()).filter(Boolean);
    b.replaceChildren(...lines.flatMap((l, i) => i ? ['\n\n', l] : [l]));
  }],
];

/** Pasted HTML from Word, Docs, Notion or a web page: keep structure, drop the junk. */
export function cleanPasted(html, internal) {
  const t = document.createElement('template'); // inert: nothing loads or runs
  t.innerHTML = html;
  const d = t.content.ownerDocument, b = d.createElement('div');
  b.append(maskNames(t.content));
  each(b, 'script,style,meta,link,title,noscript,xml', (e) => e.remove());
  const w = d.createTreeWalker(b, 128), comments = [];
  while (w.nextNode()) comments.push(w.currentNode);
  comments.forEach((c) => c.remove());
  each(b, '*', (e) => { for (const a of [...e.attributes]) if (/^on/i.test(a.name)) e.removeAttribute(a.name); });
  if (internal) return b;
  each(b, 'span,font', (e) => { // Google Docs and Word express bold and italic as styled spans
    const s = e.style, wrap = [];
    if (parseInt(s.fontWeight) >= 600 || s.fontWeight === 'bold') wrap.push('strong');
    if (s.fontStyle === 'italic') wrap.push('em');
    if (/line-through/.test(s.textDecoration)) wrap.push('s');
    if (e.textContent.trim() && !e.closest('h1,h2,h3,h4,h5,h6')) for (const t of wrap) { const x = d.createElement(t); x.append(...e.childNodes); e.append(x); }
    unwrap(e);
  });
  each(b, 'b', (e) => /normal|400/.test(e.style.fontWeight) ? unwrap(e) : rename(e, 'strong'));
  each(b, '*', (e) => {
    if (e.localName.includes(':')) return unwrap(e);
    if (e.closest('svg')) return;
    for (const a of [...e.attributes]) if (!/^(href|src|srcset|alt|colspan|rowspan|type|checked|open|target|width|height)$/.test(a.name)) e.removeAttribute(a.name);
    if (/^(DIV|SECTION|ARTICLE|MAIN)$/.test(e.nodeName)) { if (e.querySelector('p,div,ul,ol,table,h1,h2,h3,h4,pre,blockquote,section,article,img')) unwrap(e); else rename(e, 'p'); }
  });
  each(b, 'li > p:only-child', unwrap);
  each(b, 'p,h1,h2,h3,h4,h5,h6', (e) => { if (!e.textContent.trim() && !e.querySelector('img,video,iframe')) e.remove(); });
  return b;
}
