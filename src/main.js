import './style.css';
import beautify from 'js-beautify';
import { Visual } from './visual.js';
import { codeEditor } from './code.js';
import { previewSource } from './scripts.js';
import * as store from './store.js';
import { cleanPasted } from './clean.js';
import { h, icon, iconButton, menu, dialog, toast, pickFile, keys, closePopover } from './ui.js';
import { cleanDialog, replaceDialog, inspector } from './tools.js';

const root = document.getElementById('app');
const BLANK = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Untitled</title>
  <style>
    body { max-width: 720px; margin: 0 auto; padding: 56px 32px 120px; font: 17px/1.6 system-ui, sans-serif; color: #17262e; }
    h1, h2, h3 { line-height: 1.25; }
    img { max-width: 100%; }
    blockquote { margin: 1em 0; padding-left: 1em; border-left: 3px solid; }
    pre { padding: 16px; border-radius: 6px; background: #f1f5f7; overflow: auto; }
    hr { border: 0; border-top: 1px solid #c9d3da; margin: 2em 0; }
  </style>
</head>
<body>
  <h1>Untitled</h1>
  <p></p>
</body>
</html>
`;
const app = { doc: null, mode: 'visual', hist: [], at: -1 };
let ui = {}, visual, code, saveTimer, codeTimer;

// ---------- theme ----------
const theme = () => document.documentElement.dataset.theme;
const setTheme = (t) => { document.documentElement.dataset.theme = t; };
setTheme(localStorage.getItem('galley-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
const toggleTheme = () => { setTheme(theme() === 'dark' ? 'light' : 'dark'); localStorage.setItem('galley-theme', theme()); };

// ---------- history: one timeline shared by both editors ----------
function record(source, kind) {
  const now = Date.now(), last = app.hist[app.at], entry = { source, kind, time: now, sel: visual?.capture?.() };
  app.hist.length = app.at + 1;
  if (last && kind === last.kind && kind !== 'edit' && now - last.time < 900 && app.at > 0) app.hist[app.at] = entry; else { app.hist.push(entry); app.at++; }
  let size = app.hist.reduce((n, e) => n + e.source.length, 0);
  while (app.hist.length > 2 && (app.hist.length > 400 || size > 6e7)) { size -= app.hist.shift().source.length; app.at--; }
  changed(source);
}
function changed(source) {
  app.doc.source = source; app.doc.unsaved = true; app.doc.updated = Date.now(); app.dirty = true; if (app.doc.handle) showStatus();
  clearTimeout(saveTimer); saveTimer = setTimeout(persist, 400);
  ui.undo.disabled = app.at <= 0; ui.redo.disabled = app.at >= app.hist.length - 1;
  clearTimeout(app.metaTimer); app.metaTimer = setTimeout(refreshMeta, 250);
}
async function travel(back) {
  flush();
  const to = app.at + (back ? -1 : 1);
  if (to < 0 || to >= app.hist.length) return;
  app.at = to; const e = app.hist[to];
  code.set(e.source); changed(e.source);
  if (app.mode !== 'code' && app.mode !== 'preview') await visual.render(e.source, e.sel); else app.stale = true;
  if (app.mode === 'preview') showPreview();
}
function flush() {
  visual.flush();
  if (codeTimer) { clearTimeout(codeTimer); codeTimer = null; applyCode(code.value); }
}
async function persist() {
  clearTimeout(saveTimer); saveTimer = null;
  if (!app.doc) return;
  try { await store.put({ ...app.doc }); app.dirty = false; showStatus(); } catch (e) {
    if (ui.saved) ui.saved.textContent = 'Not saved in this browser';
    if (!app.warned) { app.warned = true; toast('This browser blocked local storage. Download your file to keep changes.'); }
  }
}
addEventListener('pagehide', () => { if (app.doc) { flush(); if (app.dirty) persist(); } });
document.addEventListener('visibilitychange', () => { if (document.hidden && app.doc) { flush(); if (app.dirty) persist(); } });
addEventListener('beforeunload', (e) => { if (app.doc) { flush(); if (app.dirty) { persist(); e.preventDefault(); } } });

/** Replace the whole document, from a tool or dialog. */
async function replace(source) {
  if (source === app.doc.source) return;
  record(source, 'edit'); code.set(source);
  if (app.mode === 'visual' || app.mode === 'split') await visual.render(source); else app.stale = true;
  if (app.mode === 'preview') showPreview();
}
function applyCode(source) {
  if (source === app.doc.source) return;
  record(source, 'code');
  if (app.mode === 'split') visual.render(source).then((ok) => { if (!ok && visual.unsupported) toast('Framesets can only be edited as code.'); }); else app.stale = true;
}

// ---------- files ----------
async function readFile(file) {
  const buf = await file.arrayBuffer();
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch {
    const head = new TextDecoder('latin1').decode(buf.slice(0, 2048)), cs = head.match(/charset=["']?([\w-]+)/i)?.[1];
    let dec; try { dec = new TextDecoder(cs && !/utf-?8/i.test(cs) ? cs : 'windows-1252'); } catch { dec = new TextDecoder('windows-1252'); }
    text = dec.decode(buf).replace(/(<meta[^>]*charset=["']?)[\w-]+/i, '$1utf-8');
    toast('This file used an older text encoding. It will be saved as UTF-8.');
  }
  return text;
}
async function openFile(file, handle) {
  if (!file) return;
  if (!/\.(html?|xhtml|svg|txt|php|md|vue|ejs|hbs|njk|liquid|tpl)$/i.test(file.name) && !/^text\//.test(file.type)) { toast(`${file.name} is not an HTML file`); return; }
  await openDoc({ name: file.name, text: await readFile(file), handle, fileTime: file.lastModified });
}
async function browse() {
  if (window.showOpenFilePicker) {
    try { const [hd] = await showOpenFilePicker({ types: [{ description: 'HTML', accept: { 'text/html': ['.html', '.htm'] } }] }); await openFile(await hd.getFile(), hd); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  openFile(await pickFile('.html,.htm,.xhtml,.txt,text/html'));
}
const titleOf = (s) => s.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1].trim();
async function openDoc({ name, text, handle, fileTime }) {
  if (app.doc) { flush(); await persist(); }
  const crlf = /\r\n/.test(text);
  const source = text.replace(/\r\n?/g, '\n');
  if (!name) { const t = h('textarea'); t.innerHTML = titleOf(source) || 'Untitled'; name = `${t.value.replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 60) || 'Untitled'}.html`; }
  await show({ id: crypto.randomUUID(), name, source, crlf, handle: handle || null, fileTime: handle ? fileTime : null, updated: Date.now() });
  persist();
}
const output = () => { flush(); return app.doc.crlf ? app.doc.source.replace(/\n/g, '\r\n') : app.doc.source; };
function download() {
  const text = output(), url = URL.createObjectURL(new Blob([text], { type: 'text/html;charset=utf-8' }));
  h('a', { href: url, download: /\.\w+$/.test(app.doc.name) ? app.doc.name : app.doc.name + '.html' }).click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  toast(`Downloaded ${app.doc.name}`);
}
/** Writes to the opened file where the browser allows it (Chrome and Edge); otherwise downloads. */
async function save(as = false, overwrite = false) {
  if (!window.showSaveFilePicker) return download();
  const text = output(), doc = app.doc, { source } = doc;
  try {
    const fresh = as || !doc.handle;
    const handle = fresh ? await showSaveFilePicker({ suggestedName: doc.name, types: [{ description: 'HTML', accept: { 'text/html': ['.html', '.htm'] } }] }) : doc.handle;
    if (await handle.requestPermission?.({ mode: 'readwrite' }) === 'denied') return toast(`The browser was not allowed to write to ${handle.name}.`, { label: 'Download instead', run: download });
    if (!fresh && !overwrite && doc.fileTime && (await handle.getFile()).lastModified !== doc.fileTime) {
      return void dialog(`${handle.name} changed outside this editor`, h('p', {}, 'Another program changed this file after you opened it. Saving now replaces those changes with your version.'), [
        { label: 'Save as a new file', run: () => { save(true); } }, { label: 'Replace the file', primary: true, run: () => { save(false, true); } }]);
    }
    const w = await handle.createWritable(); await w.write(text); await w.close();
    Object.assign(doc, { handle, name: handle.name, fileTime: (await handle.getFile()).lastModified, unsaved: doc.source !== source });
    if (app.doc === doc) { ui.title.value = doc.name; persist(); } else store.put({ ...doc }).catch(() => {});
    toast(`Saved to ${doc.name}`);
  } catch (e) {
    if (e.name === 'AbortError') return;
    toast(e.name === 'NotFoundError' ? `${doc.name} was moved or deleted.` : `Could not write to ${doc.name}.`, { label: 'Save as', run: () => save(true) });
  }
}
function showStatus() {
  if (!ui.saved || !app.doc) return;
  const { handle, unsaved } = app.doc;
  ui.saved.textContent = !handle ? 'Saved in this browser' : unsaved ? 'File not updated yet' : 'Saved to file';
  ui.saved.title = handle ? `${unsaved ? 'Your edits are kept in this browser. Press Save to write them to' : 'Up to date with'} ${handle.name}` : 'Press Save to put this on your computer';
}

// ---------- start screen ----------
const ago = (t) => { const s = (Date.now() - t) / 1000, f = new Intl.RelativeTimeFormat('en', { numeric: 'auto' }); return s < 60 ? 'just now' : s < 3600 ? f.format(-Math.round(s / 60), 'minute') : s < 86400 ? f.format(-Math.round(s / 3600), 'hour') : f.format(-Math.round(s / 86400), 'day'); };
async function docList(current, after) {
  let docs = []; try { docs = await store.all(); } catch { /* storage is blocked */ }
  return docs.map((d) => h('div', { class: 'doc-row' + (d.id === current ? ' on' : '') },
    h('button', { onclick: async () => { if (d.id === current) return; if (app.doc) { flush(); await persist(); } show((await store.all()).find((x) => x.id === d.id) || d); } }, icon('file', 17), h('span', { class: 'name' }, d.name), current ? null : h('time', {}, ago(d.updated))),
    d.id === current ? null : iconButton('trash', `Delete ${d.name}`, async () => { await store.remove(d.id); after(); toast(`Deleted ${d.name}`, { label: 'Undo', run: async () => { await store.put(d); after(); } }); })));
}
async function home() {
  if (app.doc) { flush(); await persist(); }
  app.doc = null; closePopover(); ui = {}; if (visual) { visual.destroy(); visual = null; }
  document.title = 'Free Online HTML Editor and Preview Tool';
  const area = h('textarea', { placeholder: '<!DOCTYPE html>\nPaste your HTML here', 'aria-label': 'Paste HTML', spellcheck: false });
  const start = () => { if (area.value.trim()) openDoc({ text: area.value }); else { toast('Paste some HTML first'); area.focus(); } };
  const recent = h('section', { class: 'recent' });
  const fill = async () => { const rows = await docList(null, fill); recent.replaceChildren(...(rows.length ? [h('h2', {}, 'Your documents'), ...rows] : [])); };
  area.addEventListener('paste', (e) => {
    const text = e.clipboardData.getData('text/plain'), rich = e.clipboardData.getData('text/html');
    if (area.value.trim() || e.clipboardData.files.length) return;
    const looksHtml = /<[a-z!][^>]*>/i.test(text);
    if (looksHtml || rich) { e.preventDefault(); openDoc({ text: looksHtml ? text : BLANK.replace(/<h1>[\s\S]*<p><\/p>/, () => cleanPasted(rich).innerHTML) }); }
  });
  root.replaceChildren(h('div', { class: 'home' }, h('div', { class: 'home-in' },
    h('h1', {}, 'Free Online HTML Editor and Preview Tool'),
    h('p', { class: 'lede' }, 'Paste or open an HTML page, then click into it and type. The parts you don’t touch keep their original code. Files stay in this browser.'),
    h('div', { class: 'sheet' }, area, h('div', { class: 'row' },
      h('button', { class: 'btn primary', onclick: start }, 'Edit this HTML'), h('button', { class: 'btn', onclick: browse }, 'Open a file'), h('button', { class: 'btn', onclick: () => openDoc({ name: 'Untitled.html', text: BLANK }) }, 'Start a blank page'))),
    recent)));
  area.focus(); fill();
}
const isFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
document.addEventListener('dragover', (e) => { if (isFiles(e)) { e.preventDefault(); root.classList.add('dropping'); } });
document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) root.classList.remove('dropping'); });
document.addEventListener('drop', async (e) => {
  root.classList.remove('dropping'); if (!isFiles(e)) return;
  e.preventDefault(); const item = e.dataTransfer.items[0], file = e.dataTransfer.files[0];
  const hd = await item?.getAsFileSystemHandle?.().catch(() => null);
  openFile(file, hd?.kind === 'file' ? hd : null);
});

// ---------- editor ----------
const button = (name, label, run) => iconButton(name, label, run);
async function show(doc) {
  closePopover(); visual?.destroy();
  app.doc = doc; app.hist = [{ source: doc.source, kind: 'edit', time: 0 }]; app.at = 0; app.stale = false; app.dirty = false;
  const modes = { visual: 'Visual', split: 'Split', code: 'Code', preview: 'Preview' };
  ui = {
    title: h('input', { class: 'title', type: 'text', value: doc.name, 'aria-label': 'File name', onchange: (e) => { doc.name = e.target.value.trim() || 'Untitled.html'; e.target.value = doc.name; persist().then(sidebar); } }),
    saved: h('span', { class: 'saved' }), undo: button('undo', `Undo ${keys('Mod+Z')}`, () => travel(true)), redo: button('redo', `Redo ${keys('Mod+Shift+Z')}`, () => travel(false)),
    modes: h('div', { class: 'modes', role: 'group', 'aria-label': 'View' }, Object.entries(modes).map(([m, l]) => h('button', { 'data-mode': m, onclick: () => setMode(m) }, l))),
    side: h('nav', { class: 'side', 'aria-label': 'Documents and outline', hidden: innerWidth < 1000 || localStorage.getItem('galley-side') === 'off' }),
    insp: h('aside', { class: 'insp', 'aria-label': 'Style', hidden: true }),
    stage: h('div', { class: 'stage' }), code: h('div', { class: 'code' }), preview: h('div', { class: 'preview' }),
    path: h('div', { class: 'path' }), count: h('span', { class: 'count' }),
  };
  const drop = (e, items) => menu(items, e.currentTarget.getBoundingClientRect());
  ui.device = button('desktop', 'Page width', (e) => drop(e, [['desktop', 'Full width'], ['tablet', 'Tablet, 768 px'], ['phone', 'Phone, 390 px']].map(([d, label]) => ({ label, icon: d, checked: (app.device || 'desktop') === d, run: () => { app.device = d; ui.stage.dataset.device = ui.preview.dataset.device = d; ui.device.replaceChildren(icon(d)); visual.position(); } }))));
  ui.device.classList.add('device');
  ui.undo.disabled = ui.redo.disabled = true;
  ui.panes = h('div', { class: 'panes' }, ui.stage, ui.code, ui.preview);
  root.replaceChildren(h('div', { class: 'shell' },
    h('header', { class: 'bar' },
      h('div', { class: 'group' }, button('sidebar', 'Documents and outline', () => { ui.side.hidden = !ui.side.hidden; localStorage.setItem('galley-side', ui.side.hidden ? 'off' : 'on'); }), ui.title, ui.saved),
      ui.modes,
      h('div', { class: 'group' }, ui.undo, ui.redo, button('font', 'Page fonts', (e) => pageFonts(e.currentTarget.getBoundingClientRect())), ui.device, button('style', 'Style panel', () => toggleInspector()), button('tools', 'Tools', (e) => drop(e, tools())), button('theme', 'Light or dark', toggleTheme),
        h('div', { class: 'save' }, h('button', { class: 'btn primary', title: keys('Mod+S'), onclick: () => save() }, window.showSaveFilePicker ? 'Save' : 'Download'), h('button', { class: 'btn primary', 'aria-label': 'More ways to export', onclick: (e) => drop(e, exports()) }, icon('down2', 16))))),
    ui.side, h('main', { class: 'main' }, ui.panes, h('footer', { class: 'foot' }, ui.path, ui.count)), ui.insp));
  visual = new Visual(ui.stage, {
    change: (source, kind) => { record(source, kind); code.set(source); },
    current: (el) => currentChanged(el), shortcut, files: (f) => openFile(f[0]), replace, history: travel, inspect: () => toggleInspector(true),
  });
  visual.scriptsOff = localStorage.getItem('galley-scripts') === 'off';
  code = codeEditor(ui.code, {
    doc: doc.source, undo: () => travel(true), redo: () => travel(false), save: () => save(),
    onchange: () => { clearTimeout(codeTimer); codeTimer = setTimeout(() => { codeTimer = null; applyCode(code.value); }, 350); },
    oncursor: (pos) => { if (app.mode === 'split') revealInPage(pos); },
  });
  if (location.hostname === 'localhost') window.__editor = { app, visual, code };
  app.mode = 'visual'; setMode(['visual', 'split'].includes(localStorage.getItem('galley-mode')) ? localStorage.getItem('galley-mode') : 'visual', true);
  const ok = await visual.render(doc.source);
  if (!ok && visual.unsupported) { setMode('code'); toast('This file uses a frameset, which can only be edited as code.'); }
  refreshMeta(); showStatus();
}
async function setMode(m, first) {
  if (!first) flush();
  closePopover(); app.mode = m; if (m !== 'preview') localStorage.setItem('galley-mode', m);
  ui.stage.hidden = m === 'code' || m === 'preview'; ui.code.hidden = m === 'visual' || m === 'preview'; ui.preview.hidden = m !== 'preview';
  ui.panes.classList.toggle('split', m === 'split');
  ui.modes.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === m)));
  if (m === 'preview') showPreview(); else ui.preview.replaceChildren();
  if (!ui.stage.hidden && app.stale) {
    app.stale = false;
    if (!await visual.render(app.doc.source) && visual.unsupported) { toast('Framesets can only be edited as code.'); return setMode('code'); }
  }
  if (m === 'code') { visual.bubble.hidden = true; code.view.focus(); code.view.requestMeasure(); }
  visual.position(); if (!ui.stage.hidden && visual.baseline) visual.probe(visual.baseline, 300);
}
// The preview runs the page's scripts in a sandbox that cannot see the editor or its saved documents.
function showPreview() { visual.bubble.hidden = true; ui.preview.replaceChildren(h('iframe', { title: 'Preview', sandbox: 'allow-scripts allow-forms allow-popups allow-modals', srcdoc: previewSource(app.doc.source) })); }

let shownFor;
function currentChanged(el) {
  if (!ui.path) return;
  if (el === shownFor && ui.path.childElementCount) return;
  shownFor = el;
  const chain = []; for (let e = el; e && e !== visual.body; e = visual.blockOf(e.parentElement)) chain.unshift(e);
  ui.path.replaceChildren(...chain.map((e) => h('button', { onclick: () => { visual.select(e); e.scrollIntoView({ block: 'nearest' }); } }, e.localName + (e.id ? `#${e.id}` : e.classList[0] ? `.${e.classList[0]}` : ''))));
  if (!ui.insp.hidden && !ui.insp.contains(document.activeElement)) drawInspector();
  if (app.mode === 'split' && el && visual.ranges.has(el) && !visual.timer) code.reveal(visual.ranges.get(el));
}
function revealInPage(pos) {
  let best = null, size = Infinity;
  for (const [n, [a, b]] of visual.ranges) if (n.nodeType === 1 && a <= pos && pos <= b && b - a < size) { best = n; size = b - a; }
  best?.isConnected && best.scrollIntoView({ block: 'nearest' });
}
function drawInspector() { inspector(ui.insp, visual.current, { win: visual.win, commit: () => visual.commit(), fontName: visual.fontAt(visual.current), pickFont: (r) => visual.fontMenu(r, visual.current, drawInspector), close: () => toggleInspector(false) }); }
function toggleInspector(on = ui.insp.hidden) { ui.insp.hidden = !on; if (on) drawInspector(); }
async function sidebar() {
  if (!ui.side) return;
  const heads = visual.body ? [...visual.body.querySelectorAll('h1,h2,h3')].filter((x) => x.textContent.trim()) : [];
  const docs = await docList(app.doc?.id, sidebar); if (!ui.side) return;
  ui.side.replaceChildren(
    h('button', { class: 'link', onclick: home }, icon('newfile', 17), 'Paste or start new'), h('button', { class: 'link', onclick: browse }, icon('folder', 17), 'Open a file'),
    h('h2', {}, 'On this page'), ...(heads.length ? heads.map((x) => h('button', { class: 'outline-item', style: `padding-left:${8 + (x.nodeName[1] - 1) * 13}px`, onclick: () => { if (ui.stage.hidden) setMode('visual'); if (x.isConnected) { x.scrollIntoView({ behavior: 'smooth', block: 'start' }); visual.caret(x); } } }, x.textContent.trim())) : [h('p', { class: 'note', style: 'padding:0 8px' }, 'Headings appear here.')]),
    h('h2', {}, 'Your documents'), ...docs);
}
function refreshMeta() {
  if (!app.doc || !visual?.body) return;
  const words = (visual.body.innerText.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length;
  ui.count.textContent = `${words.toLocaleString()} words, ${(new Blob([app.doc.source]).size / 1024).toFixed(1)} KB`;
  document.title = `${app.doc.name} | HTML Editor`; sidebar();
}

// ---------- tools ----------
async function needVisual() { flush(); if (app.stale) { app.stale = false; await visual.render(app.doc.source); } }
const pageFonts = async (rect) => { if (ui.stage.hidden) await setMode('visual'); visual.pageFontMenu(rect); };
const cleanUp = () => cleanDialog(async (fns) => { await needVisual(); const before = app.doc.source.length; visual.bare((body) => fns.forEach((f) => f(body))); visual.updateCurrent(); const n = before - app.doc.source.length; toast(n > 0 ? `Cleaned up ${n.toLocaleString()} characters` : app.doc.source.length === before ? 'Nothing to clean up' : 'Cleaned up'); });
const findReplace = () => replaceDialog((rules, scope) => {
  flush(); let n = 0;
  const swap = (s) => { for (const [re, to] of rules) { n += (s.match(re) || []).length; s = s.replace(re, to); } return s; };
  if (scope === 'source') { replace(swap(app.doc.source)); return n; }
  if (app.stale) { toast('Open the Visual view first'); return 0; }
  const w = visual.doc.createTreeWalker(visual.body, 4), all = []; while (w.nextNode()) if (!w.currentNode.parentNode.closest('script,style,[data-htmled-shown]')) all.push(w.currentNode);
  all.forEach((t) => { const s = swap(t.data); if (s !== t.data) t.data = s; });
  visual.commit(); return n;
});
const format = () => { flush(); const out = beautify.html(app.doc.source, { indent_size: 2, wrap_line_length: 0, preserve_newlines: true, max_preserve_newlines: 1, end_with_newline: true, extra_liners: [] }); if (out === app.doc.source) toast('Already formatted'); else { replace(out); toast('Code formatted'); } };
const copyText = async (text, what) => { try { await navigator.clipboard.writeText(text); toast(`${what} copied`); } catch { toast('The browser blocked the clipboard. Use Download instead.'); } };
const tools = () => [
  { label: 'Clean up HTML', icon: 'clean', words: 'strip remove styles spans tags', run: cleanUp }, { label: 'Find and replace', icon: 'find', hint: keys('Mod+Shift+H'), run: findReplace },
  { label: 'Format code', icon: 'format', words: 'indent beautify tree', run: format },
  { label: 'Show hidden elements', icon: 'eye', group: 'While editing', words: 'reveal opacity animation', checked: visual.reveal, run: () => visual.setReveal(!visual.reveal) },
  { label: 'Show what page scripts add', icon: 'image', group: 'While editing', words: 'javascript pictures charts', checked: !visual.scriptsOff, run: () => { visual.setScripts(!!visual.scriptsOff); localStorage.setItem('galley-scripts', visual.scriptsOff ? 'off' : 'on'); } },
  ...(visual.styled ? [] : [{ label: 'Reading style for unstyled pages', icon: 'text', group: 'While editing', checked: !visual.plain, run: () => visual.setPlain(!visual.plain) }]),
  { label: 'Keyboard shortcuts', icon: 'keyboard', group: ' ', run: help },
];
const exports = () => [
  ...(window.showSaveFilePicker ? [{ label: 'Save as', icon: 'save', run: () => save(true) }] : []), { label: 'Download file', icon: 'download', run: download },
  { label: 'Copy all HTML', icon: 'copy', run: () => copyText(output(), 'HTML') },
  { label: 'Copy body only', icon: 'code', run: async () => { await needVisual(); copyText(app.doc.source.slice(visual.prefix.length, app.doc.source.length - visual.suffix.length).trim(), 'Body HTML'); } },
];
const help = () => dialog('Keyboard shortcuts', h('div', { class: 'short' }, [
  ['Insert a block', '/'], ['Select the current block, then its parent', 'Esc'], ['Block options', keys('Mod+/')], ['Move block', keys('Mod+Shift+↑') + ' ' + keys('Mod+Shift+↓')], ['Duplicate block', keys('Mod+D')],
  ['Text, headings 1 to 3', keys('Mod+Alt+0') + ' to 3'], ['Bold, italic, underline', keys('Mod+B') + ' ' + keys('Mod+I') + ' ' + keys('Mod+U')], ['Inline code', keys('Mod+E')], ['Link selected text', keys('Mod+K')], ['Follow a link', mod() + '-click'], ['Follow the link at the cursor', keys('Alt+Enter')],
  ['Command list (nothing selected)', keys('Mod+K')], ['Find and replace', keys('Mod+Shift+H')], ['Line break', 'Shift Enter'], ['Leave a code block', keys('Mod+Enter')], ['Save', keys('Mod+S')], ['Undo, redo', keys('Mod+Z') + ' ' + keys('Mod+Shift+Z')],
].flatMap(([a, b]) => [h('span', {}, a), h('kbd', {}, b)])));
const mod = () => keys('Mod');
const palette = () => menu([...tools().map((t) => ({ ...t, group: null })), ...exports(), { label: 'Undo', icon: 'undo', run: () => travel(true) }, { label: 'Redo', icon: 'redo', run: () => travel(false) },
  ...['visual', 'split', 'code', 'preview'].map((m) => ({ label: `${m[0].toUpperCase()}${m.slice(1)} view`, icon: m === 'code' ? 'code' : 'eye', run: () => setMode(m) })),
  { label: 'Page fonts', icon: 'font', words: 'typeface family', run: () => pageFonts({ left: innerWidth / 2 - 134, right: innerWidth / 2 + 134, top: 90, bottom: 90 }) }, { label: 'Style panel', icon: 'style', run: () => toggleInspector() }, { label: 'Light or dark', icon: 'theme', run: toggleTheme }, { label: 'Open a file', icon: 'folder', run: browse }, { label: 'Paste or start new', icon: 'newfile', run: home }],
{ left: innerWidth / 2 - 134, right: innerWidth / 2 + 134, top: 90, bottom: 90 }, { filter: true, placeholder: 'Search commands', onclose: () => { if (!ui.stage?.hidden) visual?.focus(); } });

function shortcut(e) {
  if (!app.doc || !(e.metaKey || e.ctrlKey) || e.altKey) return false;
  const k = e.key.toLowerCase(); let run;
  if (k === 's') run = () => save(e.shiftKey); else if (k === 'z') run = () => travel(!e.shiftKey); else if (k === 'y' && !e.shiftKey) run = () => travel(false); else if (k === 'h' && e.shiftKey) run = findReplace;
  else if (k === 'k' && !e.shiftKey) run = () => { const v = !ui.stage.hidden && visual.doc?.hasFocus() && ((visual.range && !visual.range.collapsed) || visual.linkAtCaret() || visual.selected?.nodeName === 'IMG'); if (v) visual.linkPopover(); else palette(); };
  if (!run) return false;
  e.preventDefault(); run(); return true;
}
document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || document.querySelector('dialog[open]')) return;
  if (/^(INPUT|TEXTAREA)$/.test(e.target.tagName) && /^[zyk]$/i.test(e.key)) return;
  shortcut(e);
});

home();
