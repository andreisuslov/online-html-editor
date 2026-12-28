import * as L from 'lucide';

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k in el && k !== 'list' && k !== 'style') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat().filter((c) => c != null && c !== false));
  return el;
}

const ICONS = {
  text: L.Type, h1: L.Heading1, h2: L.Heading2, h3: L.Heading3, h4: L.Heading4, ul: L.List, ol: L.ListOrdered, todo: L.ListTodo,
  toggle: L.ListCollapse, quote: L.Quote, callout: L.Lightbulb, code: L.Code, codeblock: L.SquareCode, hr: L.Minus, table: L.Table,
  image: L.Image, video: L.Video, button: L.MousePointerClick, columns2: L.Columns2, columns3: L.Columns3, html: L.CodeXml,
  lorem: L.TextInitial || L.Text, plus: L.Plus, grip: L.GripVertical, trash: L.Trash2, copy: L.Copy, duplicate: L.CopyPlus, up: L.ArrowUp,
  down: L.ArrowDown, left: L.ArrowLeft, right: L.ArrowRight, parent: L.CornerLeftUp, style: L.SlidersHorizontal, bold: L.Bold, italic: L.Italic,
  underline: L.Underline, strike: L.Strikethrough, link: L.Link, unlink: L.Unlink, open: L.ExternalLink, color: L.Baseline,
  alignleft: L.AlignLeft || L.TextAlignStart, aligncenter: L.AlignCenter || L.TextAlignCenter, alignright: L.AlignRight || L.TextAlignEnd,
  clear: L.RemoveFormatting, undo: L.Undo2, redo: L.Redo2, sidebar: L.PanelLeft, desktop: L.Monitor, tablet: L.Tablet, phone: L.Smartphone,
  tools: L.Wrench, clean: L.Eraser, find: L.Search, format: L.WandSparkles, theme: L.SunMoon, more: L.Ellipsis, download: L.Download,
  save: L.Save, file: L.FileCode, folder: L.FolderOpen, newfile: L.FilePlus, close: L.X, eye: L.Eye, down2: L.ChevronDown, check: L.Check,
  turn: L.RefreshCw, keyboard: L.Keyboard, replace: L.ImageUp, font: L.CaseSensitive, size: L.ALargeSmall,
};
export function icon(name, size = 18) {
  const el = L.createElement(ICONS[name] || L.Square);
  el.setAttribute('width', size); el.setAttribute('height', size); el.setAttribute('stroke-width', '1.75'); el.setAttribute('aria-hidden', 'true');
  return el;
}
export const iconButton = (name, label, onclick, extra = {}) =>
  h('button', { type: 'button', class: 'icon-btn', title: label, 'aria-label': label, onclick, ...extra }, icon(name));

const mac = /Mac|iP/.test(navigator.platform);
export const keys = (s) => mac ? s.replace('Mod', '⌘').replace('Shift', '⇧').replace('Alt', '⌥').replaceAll('+', '') : s.replace('Mod', 'Ctrl');

export function toast(message, action) {
  const box = document.getElementById('toasts');
  const el = h('div', { class: 'toast', role: 'status' }, h('span', {}, message),
    action && h('button', { onclick: () => { el.remove(); action.run(); } }, action.label));
  box.replaceChildren(el);
  setTimeout(() => el.remove(), action ? 9000 : 3500);
}

/** Position a floating element near an anchor rect, staying on screen. */
export function place(el, r, { above = false, center = false, gap = 6 } = {}) {
  const w = el.offsetWidth, ht = el.offsetHeight;
  let x = center ? r.left + (r.right - r.left) / 2 - w / 2 : r.left;
  let y = above ? r.top - ht - gap : r.bottom + gap;
  if (above && y < 56) y = r.bottom + gap;
  if (!above && y + ht > innerHeight - 8) y = r.top - ht - gap >= 8 ? r.top - ht - gap : innerHeight - ht - 8;
  el.style.left = Math.max(8, Math.min(x, innerWidth - w - 8)) + 'px';
  el.style.top = Math.max(8, y) + 'px';
}

let current = null;
export const closePopover = () => { const c = current; current = null; if (c) { c.el.remove(); c.onclose?.(); } };
export const popoverOpen = () => !!current;
export function popover(content, rect, { onclose, keepFocus, ...opts } = {}) {
  closePopover();
  const el = h('div', { class: 'pop' }, content);
  if (keepFocus) el.addEventListener('mousedown', (e) => { if (!/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) e.preventDefault(); });
  document.body.append(el);
  place(el, rect, opts);
  current = { el, onclose };
  return el;
}
document.addEventListener('mousedown', (e) => { if (current && !current.el.contains(e.target)) closePopover(); }, true);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && current) { e.stopPropagation(); closePopover(); } }, true);

/**
 * A filterable menu. Items: { label, icon, hint, group, words, danger, checked, run }.
 * `keyboard: 'external'` leaves focus where it is; the caller forwards keys to menu.key().
 */
export function menu(items, rect, { filter = false, placeholder = 'Search', external = false, onclose, fallback, ...opts } = {}) {
  const list = h('div', { class: 'menu-list', role: 'menu' });
  let shown = [], index = 0;
  const input = filter && h('input', { class: 'menu-filter', placeholder, 'aria-label': placeholder, oninput: () => api.query(input.value) });
  const mark = (scroll) => shown.forEach((s, i) => {
    s.el.classList.toggle('active', i === index);
    if (scroll && i === index) s.el.scrollIntoView({ block: 'nearest' });
  });
  const pick = (item) => { closePopover(); item.run(); };
  const api = {
    query(q) {
      const typed = q.trim(); q = typed.toLowerCase();
      const hits = items.filter((i) => !q || i.label.toLowerCase().includes(q) || (i.words || '').includes(q));
      if (q) hits.sort((a, b) => b.label.toLowerCase().startsWith(q) - a.label.toLowerCase().startsWith(q));
      if (q && fallback && !hits.some((i) => i.label.toLowerCase() === q)) { const extra = fallback(typed); if (extra) hits.push(extra); }
      list.replaceChildren(); shown = []; index = 0;
      let group;
      for (const item of hits) {
        if (!q && item.group !== group) { group = item.group; if (group) list.append(h('div', { class: 'menu-group' }, group)); else if (shown.length) list.append(h('hr')); }
        const i = shown.length;
        const el = h('button', {
          type: 'button', role: 'menuitem', class: 'menu-item' + (item.danger ? ' danger' : ''),
          onmousemove: () => { if (index !== i) { index = i; mark(); } }, onclick: () => pick(item),
        }, item.swatch ? h('span', { class: 'swatch', style: item.swatch }, 'A') : item.icon ? icon(item.icon) : h('span', { class: 'no-icon' }),
        h('span', { class: 'menu-label', style: item.style }, item.label), item.checked ? icon('check', 16) : item.hint && h('kbd', {}, item.hint));
        shown.push({ item, el }); list.append(el);
      }
      if (!shown.length) list.append(h('div', { class: 'menu-empty' }, 'No matches'));
      mark();
      return shown.length;
    },
    key(e) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (shown.length) index = (index + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length;
        mark(true);
      } else if (e.key === 'Enter' || (e.key === 'Tab' && external)) { if (shown[index]) pick(shown[index].item); } else if (e.key === 'Escape') closePopover();
      else return false;
      e.preventDefault(); e.stopPropagation();
      return true;
    },
  };
  api.query('');
  const wrap = h('div', { class: 'menu', tabIndex: -1, onkeydown: (e) => api.key(e) }, input, list);
  popover(wrap, rect, { keepFocus: external, onclose, ...opts });
  if (!external) (input || wrap).focus();
  return api;
}

export function dialog(title, content, actions = []) {
  const d = h('dialog', { class: 'dialog', onclose: () => d.remove(), onclick: (e) => { if (e.target === d) d.close(); } },
    h('form', { method: 'dialog', class: 'dialog-in', onsubmit: (e) => e.preventDefault() },
      h('header', {}, h('h2', {}, title), iconButton('close', 'Close', () => d.close())),
      h('div', { class: 'dialog-body' }, content),
      actions.length ? h('footer', {}, actions.map((a) => h('button', { type: 'button', class: 'btn' + (a.primary ? ' primary' : ''), onclick: () => { if (a.run() !== false) d.close(); } }, a.label))) : null));
  document.body.append(d);
  d.showModal();
  return d;
}

export const pickFile = (accept) => new Promise((ok) => {
  const i = h('input', { type: 'file', accept, onchange: () => ok(i.files[0]) });
  i.click();
});
