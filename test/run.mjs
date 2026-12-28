// Drives the built editor in real browsers. Usage: node test/run.mjs [chromium|webkit|firefox ...] [--only=words from a test title]
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import * as pw from 'playwright';

const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', woff2: 'font/woff2' };
const server = createServer(async (q, r) => {
  try { const p = q.url === '/' ? '/index.html' : q.url.split('?')[0]; r.setHeader('content-type', types[p.split('.').pop()] || 'text/plain'); r.end(await readFile(new URL('../docs' + p, import.meta.url))); } catch { r.statusCode = 404; r.end(); }
}).listen(0);
const url = `http://localhost:${server.address().port}/`;

export const PAGE = `<!doctype html>
<HTML lang='en' class=no-js>
<head>
<meta charset=utf-8><title>Caf&eacute; &amp; Bar</title>
<style>.card{padding:20px} .grid{display:grid;grid-template-columns:1fr 1fr;gap:20px}</style>
<script>document.documentElement.className = 'js'; window.HACKED = 1; parent.HACKED = 1;</script>
</head>
<body class="home"   data-x='1'>
  <!-- header -->
  <header><nav><a href=/a>One</a> <a href="/b" >Two</a></nav></header>
  <h1 id=top>Hello&nbsp;&mdash; <em>world</em></h1>
  <p class='lead'>First   paragraph &copy; 2024<br/>second line</p>
  <div class="grid">
    <div class="card" @click="open = !open" x-data='{"a":1}'><h3>Card A</h3><p>Text A</p></div>
    <div class="card"><h3>Card B</h3><p>Text B</p></div>
  </div>
  <ul>
    <li>one
    <li>two
  </ul>
  <table><tr><td>a<td>b</table>
  <svg viewBox="0 0 10 10" width=20><linearGradient id="g"/><path d="M0 0L10 10"/></svg>
  <img src=x.png onerror="parent.HACKED=2" alt="">
  <pre>
  keep   this
</pre>
  <input disabled value=hi>
  <script>if (1 < 2 && 3) { parent.HACKED = 3 }</script>
</body>
</HTML>
`;
const wrap = (b) => `<!DOCTYPE html>\n<html>\n<head><title>t</title><style>p{margin:1em 0}</style></head>\n<body>\n${b}\n</body>\n</html>\n`;

const tests = {
  async 'untouched pages survive one edit byte for byte'(t) {
    await t.open(PAGE); await t.caret('.lead', 5); await t.type('X');
    assert.equal(await t.src(), PAGE.replace('First   paragraph', 'FirstX   paragraph'));
    assert.equal(await t.page.evaluate(() => window.HACKED), undefined, 'page scripts must not run');
  },
  async 'odd documents round-trip'(t) {
    for (const s of ['<h1>Fragment</h1>\n<p>No <b>head</b></p>', '<p>a<p>b<p>c', '<div><p>unclosed\n</body>\n</html>', 'just text', '<table><tr><td>x</table>', '<body><p>é&hellip;😀</p></body>\n<!-- end -->\n', '<title>x</title><p>y', '<ul><li>a<ul><li>b</ul></ul>',
      '<template><p>t</p></template><p>z</p>', '<textarea>\n\nx</textarea><p>q</p>', '<x-card foo><o:p>hi</o:p></x-card>', '<select><option>a<option selected>b</select>']) {
      await t.open(s);
      const added = await t.page.evaluate(async () => { const { visual: v, app } = window.__editor; const m = v.doc.createComment('M'); v.body.append(m); v.commit(); const out = app.doc.source; m.remove(); v.commit(); return [out, app.doc.source]; });
      assert.ok(added[0].includes('<!--M-->'), s);
      const norm = (x) => t.page.evaluate((h) => { const d = new DOMParser().parseFromString(h, 'text/html'); return d.body.innerHTML.replace(/\s+/g, ' ').trim() + d.title; }, x);
      assert.equal(await norm(added[1]), await norm(s), s);
      if (!s.includes('unclosed')) assert.equal(added[1], s);
    }
  },
  async 'enter, heading, markdown and undo'(t) {
    await t.open(wrap('  <h1>Title</h1>\n  <p class="x">Hello world</p>'));
    await t.caret('h1', 5); await t.key('Enter'); await t.type('## Sub'); 
    assert.match(await t.src(), /<h1>Title<\/h1>\n {2}<h2>Sub<\/h2>\n {2}<p class="x">/);
    await t.key('Enter'); await t.type('- one'); await t.key('Enter'); await t.type('two'); await t.key('Tab'); await t.key('Enter'); await t.key('Enter'); await t.key('Enter'); await t.type('after');
    assert.match(await t.src(), /<ul>\s*<li>one\s*<ul>\s*<li>two<\/li>\s*<\/ul>\s*<\/li>\s*<\/ul>\s*<p>after<\/p>/);
    await t.key('Enter'); await t.type('Some **bold** and `code` ok');
    assert.match(await t.src(), /<p>Some <strong>bold<\/strong> and <code>code<\/code> ok<\/p>/);
    assert.ok(!(await t.src()).includes('\u200b'));
    for (let i = 0; i < 40; i++) await t.key('Mod+z');
    assert.equal(await t.src(), wrap('  <h1>Title</h1>\n  <p class="x">Hello world</p>'));
    await t.key('Mod+Shift+z'); assert.notEqual(await t.src(), wrap('  <h1>Title</h1>\n  <p class="x">Hello world</p>'));
  },
  async 'split and join paragraphs'(t) {
    const s = wrap('<p class="x">Hello world</p>\n<p>Next</p>'); await t.open(s);
    await t.caret('.x', 5); await t.key('Enter');
    assert.match(await t.src(), /<p class="x">Hello<\/p>\n<p class="x"> world<\/p>/);
    await t.key('Backspace');
    assert.match(await t.src(), /<p class="x">Hello world<\/p>\n<p>Next<\/p>/);
    assert.ok(!/<span/.test(await t.src()));
  },
  async 'splitting text keeps entities on both sides'(t) {
    await t.open(wrap('<p>a &mdash; b   c &copy; d</p>')); await t.caret('p', 5); await t.key('Enter');
    assert.ok((await t.src()).includes('<p>a &mdash; b</p>\n<p>   c &copy; d</p>'), await t.src());
  },
  async 'slash menu inserts blocks'(t) {
    await t.open(wrap('<p>Hello</p>'));
    await t.caret('p', 5); await t.key('Enter'); await t.type('/tab'); assert.ok(await t.page.locator('.menu-item').first().isVisible());
    await t.key('Enter'); await t.type('cell'); await t.key('Tab'); await t.type('two');
    assert.match(await t.src(), /<p>Hello<\/p>\n<table[\s\S]*<th[^>]*>cell<\/th>\s*<th[^>]*>two<\/th>/);
    assert.ok(!(await t.src()).includes('>/tab'));
    await t.caret('p', 5); await t.key('Enter'); await t.type('/callout'); await t.key('Enter'); await t.type('Note');
    assert.match(await t.src(), /<aside[^>]*>[\s\S]*Note/);
    await t.caret('p', 5); await t.key('Enter'); await t.type('/code'); await t.key('Enter'); await t.type('a < b'); await t.key('Enter'); await t.type('c');
    assert.match(await t.src(), /<pre><code>a &lt; b\nc\n?<\/code><\/pre>/);
  },
  async 'formatting toolbar'(t) {
    await t.open(wrap('<p>Hello world</p>'));
    await t.select('p', 0, 5); await t.page.waitForSelector('.bubble:not([hidden])');
    await t.page.click('.bubble [aria-label^=Bold]'); assert.match(await t.src(), /<p><strong>Hello<\/strong> world<\/p>/);
    await t.page.click('.bubble [aria-label^=Bold]'); assert.match(await t.src(), /<p>Hello world<\/p>/);
    await t.page.click('.bubble [aria-label^=Link]'); await t.page.keyboard.type('example.com'); await t.page.keyboard.press('Enter');
    assert.match(await t.src(), /<a href="https:\/\/example.com">Hello<\/a> world/);
    await t.select('p', 6, 11); await t.page.click('.bubble [aria-label=Color]'); await t.page.click('.swatch[title="#b3261e"]');
    assert.match(await t.src(), /<span style="color: ?(rgb\(179, 38, 30\)|#b3261e);?">world<\/span>/);
    await t.select('p', 0, 5); await t.page.click('.bubble-type'); await t.page.click('.menu-item:has-text("Heading 2")');
    assert.match(await t.src(), /<h2><a/);
  },
  async 'drag a block, across columns and down the page'(t) {
    await t.open(PAGE);
    await t.drag('.card:nth-child(1)', '.card:nth-child(2)', 0.9, 0.5, true);
    let s = await t.src(); assert.ok(s.indexOf('Card B') < s.indexOf('Card A')); assert.ok(s.includes(`@click="open = !open" x-data='{"a":1}'`));
    await t.open(wrap('<p id="a">A</p>\n<p id="b">B</p>\n<p id="c">C</p>'));
    await t.drag('#a', '#c', 0.5, 0.9);
    assert.equal(await t.src(), wrap('<p id="b">B</p>\n<p id="c">C</p>\n<p id="a">A</p>'));
  },
  async 'the buttons stay with their block on the way to them'(t) {
    const { page } = t, src = wrap('<p id="p">Intro</p>\n<ul id="u">\n<li id="a">First</li>\n<li id="b">Second<br>line two<br>line three\n<ul><li id="n">Nested</li></ul></li>\n<li id="c">Third</li>\n</ul>\n<div id="card" style="padding:30px"><p id="k">In a card</p></div>');
    const go = async (sel, button, dy = 8) => { // moves like a hand, over everything between the text and the button
      const b = await t.canvas().locator(sel).boundingBox(); await page.mouse.move(b.x + 60, b.y + dy); await page.mouse.move(b.x + 20, b.y + dy, { steps: 4 }); await page.waitForTimeout(60);
      const g = await page.locator(button).boundingBox(); await page.mouse.move(g.x + 10, g.y + 13, { steps: 25 }); await page.waitForTimeout(60);
      assert.equal(await page.evaluate(() => window.__editor.visual.hover.id), sel.slice(1)); assert.deepEqual(await page.locator(button).boundingBox(), g, `the button of ${sel} moved away`);
    };
    await t.open(src);
    for (const [sel, dy] of [['#a'], ['#b'], ['#b', 45], ['#n'], ['#c'], ['#k'], ['#p']]) for (const button of ['.grab', '.handle button:first-child']) await go(sel, button, dy);
    const at = await t.canvas().locator('#a').boundingBox(), c = await t.canvas().locator('#c').boundingBox(); // down the bullets: always an item, never the list
    await page.mouse.move(at.x - 14, at.y + 4);
    for (let y = at.y + 4; y < c.y + c.height - 2; y += 3) { await page.mouse.move(at.x - 14, y); assert.match(await page.evaluate(() => window.__editor.visual.hover.id), /^[abcn]$/); }
    await go('#a', '.handle button:first-child'); await page.mouse.down(); await page.mouse.up(); await page.keyboard.press('Escape'); await t.type('New');
    assert.match(await t.src(), /First<\/li>\s*<li>\/?New<\/li>\s*<li id="b">/);
    await t.open(src); await go('#c', '.grab'); const a = await t.canvas().locator('#a').boundingBox();
    await page.mouse.down(); await page.mouse.move(a.x + 30, a.y + 2, { steps: 12 }); await page.mouse.up(); await page.waitForTimeout(60);
    assert.match(await t.src(), /<ul id="u">\s*<li id="c">Third<\/li>\s*<li id="a">/);
  },
  async 'a page script report keeps pending bold, and typing keeps hidden spaces'(t) {
    const src = wrap('<style>img { display: block }</style><p>Hi <img alt="x"> there</p>\n<script>1</script>');
    const plain = wrap('<p>Hi</p>\n<script>1</script>');
    await t.open(plain); await t.page.waitForFunction(() => window.__editor.visual.report);
    await t.caret('p', 2); await t.key('Mod+b'); await t.page.evaluate(() => { const v = window.__editor.visual; v.display(v.report); }); await t.type('!');
    assert.equal(await t.src(), plain.replace('Hi', 'Hi<strong>!</strong>'));
    await t.open(src); await t.caret('p', 2); await t.type('!?'); assert.equal(await t.src(), src.replace('Hi', 'Hi!?'));
  },
  async 'block menu and block selection keys'(t) {
    await t.open(wrap('<p id="a">A</p>\n<p id="b">B</p>'));
    await t.hover('#a'); await t.page.click('.grab'); await t.page.click('.menu-item:has-text("Duplicate")');
    assert.match(await t.src(), /<p id="a">A<\/p>\n<p>A<\/p>\n<p id="b">/);
    await t.key('Backspace'); assert.equal(await t.src(), wrap('<p id="a">A</p>\n<p id="b">B</p>'));
    await t.caret('#a', 1); await t.key('Mod+Shift+ArrowDown'); assert.equal(await t.src(), wrap('<p id="b">B</p>\n<p id="a">A</p>'));
  },
  async 'paste cleans rich text and splits blocks'(t) {
    await t.open(wrap('<p>Hello world</p>')); await t.caret('p', 5);
    await t.paste('<meta><p class="MsoNormal" style="margin:0"><span style="font-weight:700">Bold</span> text<o:p></o:p></p><ul><li style="x">item</li></ul>');
    assert.match(await t.src(), /<p>Hello<\/p>\n<p><strong>Bold<\/strong> text<\/p>\n<ul>\s*<li>item<\/li>\s*<\/ul>\n<p> world<\/p>/);
  },
  async 'code and visual stay in sync'(t) {
    await t.open(wrap('<p>One</p>')); await t.page.click('[data-mode=split]');
    await t.page.click('.cm-content'); await t.page.keyboard.press('ControlOrMeta+a'); await t.page.keyboard.insertText('<p>Fresh <b>start</b></p>');
    await t.page.waitForFunction(() => window.__editor.visual.body.textContent.includes('Fresh start'));
    await t.caret('p', 5); await t.type('er');
    assert.equal(await t.src(), '<p>Fresher <b>start</b></p>');
    assert.equal(await t.page.evaluate(() => window.__editor.code.value), '<p>Fresher <b>start</b></p>');
  },
  async 'page code never runs in the editor'(t) {
    await t.page.route('https://cdn.tailwindcss.com/**', (r) => r.fulfill({ contentType: 'text/javascript', body: 'window.tailwind = {}; window.TW = 1;' }));
    const cfg = (c) => `<html><head><script src="https://cdn.tailwindcss.com"></script><script>tailwind.config = ${c}</script></head><body>
<meta http-equiv="refresh" content="0;url=/icon.svg"><p>Hi <img src=nope.png onerror="top.HACKED=1"> there</p><a href="javascript:top.HACKED=1">x</a></body></html>`;
    const state = () => t.page.evaluate(() => { const w = window.__editor.visual.win; return [window.HACKED, w.TW, JSON.stringify(w.tailwind?.config), w.location.href]; });
    const good = cfg("{ theme: { extend: { colors: { 'brand': '#f00', }, }, }, /* note */ }");
    await t.open(good);
    let s = await state(); assert.equal(s[1], 1); assert.equal(s[2], '{"theme":{"extend":{"colors":{"brand":"#f00"}}}}');
    const copied = await t.page.evaluate(() => { const v = window.__editor.visual, out = {}; v.sel.selectAllChildren(v.doc.querySelector('p')); v.copy({ preventDefault() {}, clipboardData: { setData: (k, x) => { out[k] = x; } } }); return out['text/html']; });
    assert.match(copied, /<img/); assert.ok(!/onerror/.test(copied));
    await t.page.waitForTimeout(500); s = await state(); assert.equal(s[0], undefined); assert.ok(!s[3].includes('icon.svg'));
    await t.caret('p', 2); await t.type('!'); assert.equal(await t.src(), good.replace('<p>Hi', '<p>Hi!'));
    const hidden = '<html><head><noscript><link title="&lt;/noscript&gt;&lt;meta http-equiv=refresh content=0;url=/icon.svg&gt;"></noscript><style>p{color:red}</style></head><body><p>Hi</p></body></html>';
    await t.open(hidden); await t.page.waitForTimeout(500); assert.ok(!(await state())[3].includes('icon.svg'), 'hidden redirect fired');
    assert.equal(await t.page.evaluate(() => window.__editor.visual.doc.querySelectorAll('meta[http-equiv=refresh]').length), 0, 'hidden redirect present');
    await t.caret('p', 2); await t.type('!'); assert.equal(await t.src(), hidden.replace('Hi', 'Hi!'));
    const root = '<html onclick="top.HACKED=1" onmousemove="top.HACKED=1"><head onclick="top.HACKED=1"><title>t</title></head><body onclick="top.HACKED=1" onkeydown="top.HACKED=1"><p onclick="top.HACKED=1">Hi</p></body></html>';
    await t.open(root); await t.canvas().locator('p').click(); await t.caret('p', 2); await t.type('!');
    assert.equal((await state())[0], undefined, 'root event handler ran'); assert.equal(await t.src(), root.replace('Hi', 'Hi!'));
    const named = '<html><head><noscript><img name=head></noscript><title>t</title></head><body><p onclick="top.HACKED=1">Hi</p></body></html>';
    await t.open(named); await t.canvas().locator('p').click(); assert.equal((await state())[0], undefined, 'name=head removed the policy');
    // Names that shadow document and form properties
    const evil = '<html onclick="top.HACKED=1"><head><noscript><img name=head><img name=documentElement></noscript><title>t</title></head>\n<body><p>Hi</p><img name=body onerror="top.HACKED=1" src=no.png><img name=createElement><img name=getSelection>\n<form name=querySelectorAll><input name=attributes><input name=childNodes><input name=id><input id=parentNode><input name=email></form></body></html>';
    await t.open(evil); await t.canvas().locator('p').click(); await t.caret('p', 2); await t.key('Mod+b'); await t.type('!');
    assert.equal((await state())[0], undefined, 'shadowed name let code run'); assert.equal(await t.src(), evil.replace('Hi', 'Hi<strong>!</strong>'));
    await t.page.evaluate(() => { const v = window.__editor.visual; v.duplicate(v.body.querySelector('form')); });
    assert.match(await t.src(), /<form name="querySelectorAll"><input name="attributes"><input name="childNodes"><input name="id"><input><input name="email"><\/form>/);
    for (const bad of ['{}; top.HACKED = 1', '{ a: (top.HACKED = 1) }', '{ a: `${top.HACKED = 1}` }']) { await t.open(cfg(bad)); await t.page.waitForTimeout(100); s = await state(); assert.equal(s[0], undefined, bad); assert.equal(s[2], undefined, bad); }
  },
  async 'fonts for words, blocks and the whole page'(t) {
    const { page } = t;
    await page.route('https://fonts.googleapis.com/**', (r) => { // like Google: case-sensitive, and errors carry no CORS header
      const u = r.request().url(), bad = /family=[a-z]|Nope|NOPE|Ibm/.test(u);
      return r.fulfill({ status: bad ? 400 : 200, contentType: 'text/css', headers: bad ? {} : { 'access-control-allow-origin': '*' }, body: '' });
    });
    const s0 = wrap('<h1 class="a">Title</h1>\n<p>Hello &mdash; world</p>\n<div class="c"><p>In</p></div>').replace('</style>', '</style>\n<style>.a{font-family:Impact}</style>\n');
    const link = (n) => `<link rel="stylesheet" href="https://fonts.googleapis.com/css?family=${n}:400,400i,700,700i&amp;display=swap">`;
    const pick = async (name) => { await page.fill('.menu-filter', name); await page.keyboard.press('Enter'); await page.waitForTimeout(120); };
    const fam = (sel) => page.evaluate((x) => { const v = window.__editor.visual; return v.fontAt(v.body.querySelector(x)); }, sel);
    await t.open(s0);
    await t.select('p', 0, 5); await page.click('.bubble [aria-label=Font]'); await pick('Open Sans');
    let s = await t.src(); assert.match(s, /<p><span style=['"]font-family: "?Open Sans"?, sans-serif;?['"]>Hello<\/span> &mdash; world<\/p>/);
    assert.ok(s.includes(link('Open+Sans') + '\n</head>'), s); assert.equal(await page.evaluate(() => window.__editor.visual.sel.toString()), 'Hello');
    await page.click('.bubble [aria-label=Font]'); await pick('Lora'); s = await t.src(); // unused link goes, span is reused
    assert.ok(s.includes(link('Lora')) && !s.includes('Open') && (s.match(/<span/g) || []).length === 1, s);
    await page.click('.bubble [aria-label="Text size"]'); await pick('22'); assert.match(await t.src(), /<span style="font-family: Lora, serif; font-size: 22px;?">Hello/);
    await page.click('.bubble [aria-label=Font]'); await pick('Default font'); await page.click('.bubble [aria-label="Text size"]'); await pick('Default size');
    assert.equal(await t.src(), s0, 'back to the default leaves no trace');
    await t.select('p', 0, 13); await page.click('.bubble [aria-label=Font]'); await pick('Georgia'); assert.match(await t.src(), /<p style="font-family: Georgia, serif;?">Hello &mdash; world<\/p>/);
    await page.click('[aria-label="Page fonts"]'); await page.click('.menu-item:has-text("headings")'); await pick('Oswald');
    await page.waitForFunction(() => window.__editor.visual.prefix.includes('Oswald') && window.__editor.visual.frame.style.visibility === '');
    await page.click('[aria-label="Page fonts"]'); await page.click('.menu-item:has-text("Page text")'); await pick('Verdana'); await page.waitForTimeout(300);
    assert.deepEqual([await fam('h1'), await fam('.c p'), await fam('p')], ['Oswald', 'Verdana', 'Georgia']);
    await t.key('Mod+z'); await page.waitForTimeout(300); assert.notEqual(await fam('.c p'), 'Verdana'); assert.equal(await fam('h1'), 'Oswald');
    await t.hover('.c'); await t.hover('.c p'); await page.click('.grab'); await page.click('.menu-item:has-text("Font")'); await page.fill('.menu-filter', 'nope xyz'); await page.keyboard.press('Enter'); await page.waitForSelector('.toast:has-text("no font called")');
    await page.click('.grab'); await page.click('.menu-item:has-text("Font")'); await pick('comic neue'); await page.waitForTimeout(200); assert.equal(await fam('.c p'), 'Comic Neue');
    await page.click('.grab'); await page.click('.menu-item:has-text("Font")'); await pick('ibm plex sans'); await page.waitForTimeout(200); assert.equal(await fam('.c p'), 'IBM Plex Sans');
    await t.open('<p>Bare</p>'); await t.select('p', 0, 4); await page.click('.bubble [aria-label=Font]'); await pick('Inter');
    assert.match(await t.src(), new RegExp(`^${link('Inter').replace(/[?+.]/g, '\\$&')}\n<p style="font-family: Inter, sans-serif;?">Bare</p>$`));
  },
  async 'content added by page scripts is shown but never saved'(t) {
    const { page } = t, gif = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
    const src = `<!DOCTYPE html>
<html><head><title>t</title></head>
<body>
<p id="intro">Hello</p>
<div id="a"><img width=90 alt="A"></div>
<div id="b"><img width=90 alt="B"></div>
<ul id="u"><li>one<li>two</ul>
<table><tr><th></th><th>x</th></tr></table>
<canvas id=c width=20 height=20></canvas><b id="n"></b>
<script>
for (const id of ['a', 'b']) { document.querySelector('#' + id + ' img').src = '${gif}'; }
const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 9 9'); s.setAttribute('onload', 'try { top.HACKED=1 } catch {}'); s.innerHTML = '<text>Note</text>'; document.getElementById('a').append(s);
u.append(document.createElement('li')); u.lastChild.textContent = 'three'; n.textContent = '42';
const css = document.createElement('style'); css.textContent = '#intro { color: rgb(1, 2, 3) }'; document.head.append(css);
c.getContext('2d').fillRect(0, 0, 20, 20);
try { parent.HACKED = 1; } catch {} try { localStorage.x = 1; } catch {}
</script>
</body></html>
`;
    await t.open(src); const c = t.canvas(), ready = () => page.waitForFunction(() => { const b = window.__editor.visual.body; return [...b.querySelectorAll('img')].every((i) => i.naturalWidth === 1) && b.querySelector('#a svg'); });
    await ready();
    assert.equal(await c.locator('#u li').count(), 3); assert.equal(await c.locator('#n').textContent(), '42');
    assert.equal(await page.evaluate(() => { const v = window.__editor.visual; return v.win.getComputedStyle(v.body.querySelector('#intro')).color; }), 'rgb(1, 2, 3)');
    await page.waitForFunction(() => window.__editor.visual.body.querySelector('canvas').getContext('2d').getImageData(5, 5, 1, 1).data[3] === 255);
    assert.equal(await page.evaluate(() => window.HACKED), undefined);
    await t.caret('#intro', 5); await t.type('!'); assert.equal(await t.src(), src.replace('>Hello', '>Hello!'));
    await t.key('Mod+z'); assert.equal(await t.src(), src); await ready();
    await t.drag('#b', '#intro', 0.5, 0.1); assert.ok(!(await t.src()).includes('<svg') && !(await t.src()).includes('src="data')); await ready();
    await t.key('Mod+z'); await page.waitForTimeout(1900); // let the sealed copy finish once, to learn which errors are old
    await page.click('[aria-label=Tools]'); await page.click('.menu-item:has-text("Clean up")'); await page.click('dialog .primary'); await page.waitForTimeout(100);
    assert.ok(!/<svg|src="data|htmled/.test(await t.src())); await t.key('Mod+z');
    await page.waitForFunction(() => window.__editor.visual.errors);
    await page.evaluate(() => { const v = window.__editor.visual; v.removeBlock(v.body.querySelector('#a')); });
    await page.waitForSelector('.toast:has-text("script now fails")'); await page.click('.toast button'); assert.equal(await t.src(), src); await ready();
    await page.click('[aria-label=Tools]'); await page.click('.menu-item:has-text("page scripts add")'); assert.equal(await c.locator('#a svg').count(), 0); assert.equal(await t.src(), src);
  },
  async 'following links'(t) {
    const { page } = t, fill = '<p>text</p>\n'.repeat(60);
    const src = wrap(`<p id="i"><a href="#caf%C3%A9">Section</a> and <a class="d" href="#deep">Deep</a> and <a class="w" href="https://example.com/x">Web</a> and <a class="r" href="other.html">File</a> and <a class="m" href="#nope">Gone</a></p>\n${fill}<h2 id="café">Target</h2>\n${fill}<details><summary>More</summary><p id="deep">Inside</p></details>\n${fill}`);
    await page.context().route('https://example.com/**', (r) => r.fulfill({ body: 'ok' }));
    await t.open(src); const c = t.canvas(), mod = process.platform === 'darwin' ? 'Meta' : 'Control';
    const seen = (sel) => page.waitForFunction((x) => { const v = window.__editor.visual, r = v.body.querySelector(x).getBoundingClientRect(); return r.top > -5 && r.top < v.win.innerHeight - 20; }, sel);
    const top = () => page.evaluate(() => window.__editor.visual.win.scrollTo(0, 0));
    const click = (sel) => c.locator(sel).first().click({ modifiers: [mod] }); let tabs = 0; page.context().on('page', () => { tabs++; });
    await click('#i a'); await seen('h2'); assert.equal(await page.evaluate(() => window.__editor.visual.current.localName), 'h2');
    await top(); await page.waitForTimeout(100); await click('.d'); await seen('#deep'); assert.equal(tabs, 0);
    await top(); await page.waitForTimeout(700); await click('.m'); await page.waitForSelector('.toast:has-text("no section")'); await click('.r'); await page.waitForSelector('.toast:has-text("another file")'); assert.equal(tabs, 0);
    const [tab] = await Promise.all([page.context().waitForEvent('page'), click('.w')]); assert.equal(tab.url().replace('about:blank', 'https://example.com/x'), 'https://example.com/x'); await tab.close();
    await c.locator('#i a').first().click(); await page.click('.bubble-link'); await seen('h2'); // a plain click shows the bar
    await top(); await page.waitForTimeout(700); await t.caret('#i a', 2); await t.key('Alt+Enter'); await seen('h2');
    assert.equal(await t.src(), src, 'following links changes nothing');
    await page.click('[data-mode=preview]'); const pv = page.frameLocator('.preview iframe'); await pv.locator('#i a').first().click(); await page.waitForTimeout(500);
    const y = (await pv.locator('h2').boundingBox())?.y; assert.ok(y > 0 && y < 800, `preview section link, y=${y}`);
    await pv.locator('#i a').first().evaluate(() => window.scrollTo(0, 0)); await pv.locator('#i a').first().click(); await page.waitForTimeout(400); assert.ok((await pv.locator('h2').boundingBox()).y < 800, 'the same link works twice');
  },
  async 'page scripts can measure text'(t) {
    const { page } = t, src = wrap('<div id="d"></div><script>const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"), x = document.createElementNS(s.namespaceURI, "text"); s.setAttribute("viewBox", "0 0 400 40"); x.textContent = "Some words to measure"; s.append(x); d.append(s); d.dataset.wide = Math.round(x.getComputedTextLength()) + "/" + (innerWidth > 300);</script>');
    await t.open(src); await page.waitForFunction(() => window.__editor.visual.body.querySelector('#d').dataset.wide);
    const [wide, sized] = (await page.evaluate(() => window.__editor.visual.body.querySelector('#d').dataset.wide)).split('/'); assert.ok(+wide > 50 && sized === 'true', `${wide} ${sized}`);
    await page.click('[data-mode=preview]'); const d = page.frameLocator('.preview iframe').locator('#d[data-wide]'); assert.ok(parseInt(await d.getAttribute('data-wide')) > 50, 'in Preview');
  },
  async 'tools: replace, clean, format, table, preview, drafts'(t) {
    await t.open(wrap('<p style="color:red">foo <span>bar</span> foo</p>\n<table><thead><tr><th>h</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table>'));
    await t.page.click('[aria-label=Tools]'); await t.page.click('.menu-item:has-text("Find and replace")');
    await t.page.fill('[aria-label=Find]', 'FOO'); await t.page.fill('[aria-label="Replace with"]', 'x$&'); await t.page.click('dialog .primary');
    assert.match(await t.src(), /x\$&amp; <span>bar<\/span> x\$&amp;/);
    await t.page.click('[aria-label=Tools]'); await t.page.click('.menu-item:has-text("Clean up")'); await t.page.check('[name=styles]'); await t.page.check('[name=spans]'); await t.page.click('dialog .primary');
    await t.page.waitForTimeout(100); assert.match(await t.src(), /<p>x\$&amp; bar x\$&amp;<\/p>/);
    await t.hover('table'); await t.page.click('.add-edge[title="Add row"]'); await t.page.click('.add-edge[title="Add column"]');
    assert.equal(await t.canvas().locator('tr').count(), 3); assert.equal(await t.canvas().locator('td').count(), 4);
    await t.page.click('[aria-label=Tools]'); await t.page.click('.menu-item:has-text("Format code")'); assert.match(await t.src(), /\n +<tr>/);
    await t.page.click('[data-mode=preview]'); assert.ok(await t.page.locator('.preview iframe').isVisible());
    await t.page.waitForTimeout(600); await t.page.reload(); await t.page.click('.recent .doc-row button');
    await t.page.waitForFunction(() => window.__editor?.visual.doc?.body?.querySelector('table'));
  },
};

// Saving in place exists only in Chromium browsers. The picker is replaced; the file handle is a real one.
const chromiumOnly = {
  async 'save writes back to the opened file'(t) {
    const { page } = t, html = '<!DOCTYPE html>\r\n<p class=a>Hello</p>\r\n';
    await page.addInitScript(() => {
      const get = async (n, o) => (await navigator.storage.getDirectory()).getFileHandle(n, o);
      window.disk = { read: async (n) => (await (await get(n)).getFile()).text(), write: async (n, x) => { const w = await (await get(n, { create: true })).createWritable(); await w.write(x); await w.close(); } };
      window.saveAs = 0; window.showOpenFilePicker = async () => [await get('page.html')]; window.showSaveFilePicker = async () => { window.saveAs++; return get('copy.html', { create: true }); };
    });
    const read = (n = 'page.html') => page.evaluate((x) => window.disk.read(x), n), status = (s) => page.waitForFunction((x) => document.querySelector('.saved')?.textContent === x, s);
    await page.goto(url); await page.evaluate((x) => window.disk.write('page.html', x), html);
    await page.click('text=Open a file'); await status('Saved to file');
    await t.caret('p', 5); await t.type(' you'); await status('File not updated yet'); assert.equal(await read(), html);
    await t.key('Mod+s'); await status('Saved to file'); assert.equal(await read(), html.replace('Hello', 'Hello you'));
    await page.reload(); await page.click('.recent .doc-row button'); await status('Saved to file'); // still linked after a reload
    await t.caret('p', 9); await t.type('!'); await page.click('.save .primary'); await status('Saved to file'); assert.equal(await read(), html.replace('Hello', 'Hello you!'));
    assert.equal(await page.evaluate(() => window.saveAs), 0, 'no save dialog for an opened file');
    await page.waitForTimeout(20); await page.evaluate(() => window.disk.write('page.html', 'other')); await t.caret('p', 0); await t.type('A'); await t.key('Mod+s');
    await page.waitForSelector('dialog:has-text("changed outside")'); assert.equal(await read(), 'other');
    await page.click('dialog >> text=Replace the file'); await status('Saved to file'); assert.equal(await read(), html.replace('Hello', 'AHello you!'));
    await page.click('[aria-label="More ways to export"]'); await page.click('.menu-item:has-text("Save as")'); await page.waitForFunction(() => document.querySelector('.title').value === 'copy.html'); assert.equal(await read('copy.html'), await read());
  },
};

const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7) || '';
async function run(name) {
  const browser = await pw[name].launch(name === 'chromium' ? { args: ['--site-per-process', '--enable-features=IsolateSandboxedIframes'] } : {}); // isolated frames, as in real Chrome
  let failed = 0;
  await Promise.all(Object.entries({ ...tests, ...(name === 'chromium' ? chromiumOnly : {}) }).filter(([title]) => title.includes(only)).map(async ([title, fn]) => {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage(); page.setDefaultTimeout(8000);
    const errors = []; page.on('pageerror', (e) => { if (!/ResizeObserver|cross-origin/.test(e.message) && !/about:srcdoc/.test(e.stack)) errors.push(e.stack || e.message); });
    const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
    const point = (sel, a, b) => page.evaluate(([sel, a, b]) => { const v = window.__editor.visual, e = v.doc.querySelector(sel); v.selected = null; v.focus(); v.sel.setBaseAndExtent(...v.pointAt(e, a), ...v.pointAt(e, b)); v.updateCurrent(); }, [sel, a, b]);
    const box = async (sel) => { const l = t.canvas().locator(sel).first(); await l.scrollIntoViewIfNeeded(); return l.boundingBox(); };
    const t = {
      page, canvas: () => page.frameLocator('.canvas'),
      async open(html) { await page.goto(url); await page.fill('.sheet textarea', html); await page.click('text=Edit this HTML'); await page.waitForFunction(() => window.__editor?.visual.ranges.size && window.__editor.visual.frame.style.visibility === ''); },
      src: () => page.evaluate(() => { window.__editor.visual.flush(); return window.__editor.app.doc.source; }),
      caret: (s, n) => point(s, n, n), select: point, type: (s) => page.keyboard.type(s), key: (k) => page.keyboard.press(k.replace('Mod', mod)),
      async hover(sel) { const b = await box(sel); await page.mouse.move(b.x + 6, b.y + Math.min(6, b.height / 2)); await page.mouse.move(b.x + 8, b.y + Math.min(8, b.height / 2)); await page.waitForTimeout(80); },
      async drag(from, to, fx, fy) { await t.hover(from); const g = await page.locator('.grab').boundingBox(), b = await box(to); await page.mouse.move(g.x + 8, g.y + 8); await page.mouse.down(); await page.mouse.move(g.x + 30, g.y + 30, { steps: 3 }); await page.mouse.move(b.x + b.width * fx, b.y + b.height * fy, { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(60); },
      paste: (html) => page.evaluate((html) => { const v = window.__editor.visual; return v.paste({ clipboardData: { files: [], getData: (k) => k === 'text/html' ? html : '' }, preventDefault() {} }); }, html),
    };
    try { await fn(t); assert.deepEqual(errors, []); console.log(`ok   ${name}: ${title}`); } catch (e) { failed++; console.log(`FAIL ${name}: ${title}\n     ${String(e.message).slice(0, 1200)}\n${errors.join('\n').slice(0, 600)}`); }
  }));
  await browser.close(); return failed;
}
const picked = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const failures = await Promise.all((picked.length ? picked : ['chromium', 'webkit', 'firefox']).map(run));
server.close();
process.exit(failures.some(Boolean) ? 1 : 0);
