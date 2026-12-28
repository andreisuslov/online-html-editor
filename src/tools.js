import { h, dialog, toast, iconButton } from './ui.js';
import { CLEANERS } from './clean.js';

const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };

export function cleanDialog(apply) {
  const on = new Set(load('galley-clean', CLEANERS.filter((c) => c[2]).map((c) => c[0])));
  const boxes = CLEANERS.map(([id, label]) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name: id, checked: on.has(id) }), label));
  const d = dialog('Clean up HTML', [h('p', { class: 'note' }, 'Applies to the page body. You can undo it.'), ...boxes], [
    { label: 'Reset choices', run: () => { d.querySelectorAll('input').forEach((i) => { i.checked = CLEANERS.find((c) => c[0] === i.name)[2]; }); return false; } },
    { label: 'Clean up', primary: true, run: () => {
      const ids = [...d.querySelectorAll('input:checked')].map((i) => i.name);
      localStorage.setItem('galley-clean', JSON.stringify(ids));
      apply(CLEANERS.filter((c) => ids.includes(c[0])).map((c) => c[3]));
    } },
  ]);
}

export function replaceDialog(run) {
  const rules = h('div', { style: 'display:grid;gap:8px' });
  const add = () => {
    const r = h('div', { class: 'rule' }, h('input', { type: 'text', placeholder: 'Find', 'aria-label': 'Find' }), h('input', { type: 'text', placeholder: 'Replace with', 'aria-label': 'Replace with' }),
      iconButton('close', 'Remove rule', () => { if (rules.children.length > 1) r.remove(); }));
    rules.append(r); r.firstChild.focus();
  };
  const scope = h('select', { 'aria-label': 'Where' }, h('option', { value: 'text' }, 'In the page text'), h('option', { value: 'source' }, 'In the HTML source, tags included'));
  const cs = h('input', { type: 'checkbox' }), rx = h('input', { type: 'checkbox' });
  dialog('Find and replace', [rules, h('div', {}, h('button', { type: 'button', class: 'btn', onclick: add }, 'Add another rule')), scope,
    h('label', { class: 'check' }, cs, 'Match case'), h('label', { class: 'check' }, rx, 'Use regular expressions')], [
    { label: 'Replace all', primary: true, run: () => {
      const list = [];
      for (const r of rules.children) {
        const [f, t] = [...r.querySelectorAll('input')].map((i) => i.value); if (!f) continue;
        try { list.push([new RegExp(rx.checked ? f : f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), cs.checked ? 'gu' : 'giu'), rx.checked ? t : t.replace(/\$/g, '$$$$')]); } catch { toast(`“${f}” is not a valid regular expression`); return false; }
      }
      if (!list.length) { toast('Enter something to find'); return false; }
      const n = run(list, scope.value);
      toast(n ? `Replaced ${n} match${n === 1 ? '' : 'es'}` : 'No matches found');
      return n > 0;
    } },
  ]);
  add();
}

/** Panel for the current element: common styles, then raw attributes. */
export function inspector(root, el, { win, commit, close, pickFont, fontName }) {
  const field = (label, control) => h('label', { class: 'field' }, h('span', {}, label), control);
  if (!el) { root.replaceChildren(h('header', {}, h('h2', {}, 'Style'), iconButton('close', 'Close panel', close)), h('p', { class: 'note' }, 'Click a block in the page to change its style.')); return; }
  const cs = win.getComputedStyle(el);
  const set = (prop, v) => { el.style.setProperty(prop, /^-?\d+(\.\d+)?$/.test(v.trim()) && !/weight|line-height|opacity/.test(prop) ? v.trim() + 'px' : v.trim()); if (!el.getAttribute('style')) el.removeAttribute('style'); commit(); };
  const text = (label, prop) => field(label, h('input', { type: 'text', value: el.style.getPropertyValue(prop), placeholder: cs.getPropertyValue(prop), onchange: (e) => set(prop, e.target.value) }));
  const choose = (label, prop, opts) => field(label, h('select', { onchange: (e) => set(prop, e.target.value) }, [['', 'Default'], ...opts].map(([v, l]) => h('option', { value: v, selected: el.style.getPropertyValue(prop) === v }, l || v))));
  const hex = (c) => { const m = c.match(/[\d.]+/g); return m && !(m[3] === '0') ? '#' + m.slice(0, 3).map((n) => Math.round(+n).toString(16).padStart(2, '0')).join('') : '#ffffff'; };
  const color = (label, prop) => {
    const t = h('input', { type: 'text', value: el.style.getPropertyValue(prop), placeholder: 'Default', 'aria-label': `${label} value`, onchange: (e) => set(prop, e.target.value) });
    return h('div', { class: 'field' }, h('span', {}, label), h('div', { class: 'color-field' }, h('input', { type: 'color', 'aria-label': label, value: hex(cs.getPropertyValue(prop)), onchange: (e) => { t.value = e.target.value; set(prop, e.target.value); } }), t));
  };
  const attrRow = (name = '', value = '') => {
    const n = h('input', { type: 'text', value: name, placeholder: 'Name', 'aria-label': 'Attribute name' }), v = h('input', { type: 'text', value, placeholder: 'Value', 'aria-label': 'Attribute value' });
    let old = name;
    const save = () => { try { if (old && old !== n.value) el.removeAttribute(old); if (n.value.trim()) el.setAttribute(n.value.trim(), v.value); old = n.value.trim(); commit(); } catch { toast(`“${n.value}” is not a valid attribute name`); } };
    n.addEventListener('change', save); v.addEventListener('change', save);
    const r = h('div', { class: 'attr' }, n, v, iconButton('close', 'Remove attribute', () => { if (old) el.removeAttribute(old); r.remove(); commit(); }));
    return r;
  };
  const attrs = h('div', {}, [...el.attributes].filter((a) => !a.name.startsWith('data-htmled-') && a.name !== 'style').map((a) => attrRow(a.name, a.value)));
  root.replaceChildren(
    h('header', {}, h('h2', {}, `<${el.localName}>`), iconButton('close', 'Close panel', close)),
    h('h3', {}, 'Text'), text('Size', 'font-size'), choose('Weight', 'font-weight', [['300', 'Light'], ['400', 'Regular'], ['500', 'Medium'], ['600', 'Semibold'], ['700', 'Bold'], ['800', 'Extra bold']]),
    field('Font', h('button', { type: 'button', class: 'btn pick', onclick: (e) => pickFont(e.currentTarget.getBoundingClientRect()) }, fontName)), text('Line height', 'line-height'), choose('Align', 'text-align', [['left', 'Left'], ['center', 'Center'], ['right', 'Right'], ['justify', 'Justify']]), color('Color', 'color'),
    h('h3', {}, 'Box'), color('Background', 'background-color'), text('Padding', 'padding'), text('Margin', 'margin'), text('Width', 'width'), text('Max width', 'max-width'), text('Height', 'height'), text('Border', 'border'), text('Corners', 'border-radius'), text('Opacity', 'opacity'),
    ...(/flex|grid/.test(cs.display) ? [text('Gap', 'gap')] : []),
    h('h3', {}, 'Attributes'), attrs, h('button', { class: 'btn', onclick: () => { const r = attrRow(); attrs.append(r); r.firstChild.focus(); } }, 'Add attribute'));
}
