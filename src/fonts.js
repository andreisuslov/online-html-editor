import { addToHead } from './doc.js';

const google = (group, tail, names) => names.map((name) => ({ name, group, stack: `${/^[A-Za-z ]+$/.test(name) && !name.includes(' ') ? name : `"${name}"`}, ${tail}`, google: true }));
export const FONTS = [
  { name: 'System default', group: 'Built in', stack: 'system-ui, sans-serif' },
  { name: 'Arial', group: 'Built in', stack: 'Arial, Helvetica, sans-serif' },
  { name: 'Verdana', group: 'Built in', stack: 'Verdana, Geneva, sans-serif' },
  { name: 'Trebuchet MS', group: 'Built in', stack: '"Trebuchet MS", sans-serif' },
  { name: 'Georgia', group: 'Built in', stack: 'Georgia, serif' },
  { name: 'Times New Roman', group: 'Built in', stack: '"Times New Roman", Times, serif' },
  { name: 'Courier New', group: 'Built in', stack: '"Courier New", Courier, monospace' },
  ...google('Sans serif', 'sans-serif', ['Inter', 'Roboto', 'Open Sans', 'Lato', 'Montserrat', 'Poppins', 'Nunito', 'Work Sans', 'DM Sans', 'Source Sans 3', 'Raleway', 'Space Grotesk']),
  ...google('Serif', 'serif', ['Merriweather', 'Lora', 'Playfair Display', 'EB Garamond', 'Source Serif 4', 'Libre Baskerville', 'Bitter']),
  ...google('Display', 'sans-serif', ['Oswald', 'Bebas Neue', 'Archivo Black', 'Abril Fatface']),
  ...google('Handwriting', 'cursive', ['Caveat', 'Dancing Script', 'Pacifico']),
  ...google('Monospace', 'monospace', ['JetBrains Mono', 'Fira Code', 'Roboto Mono']),
];
export const SIZES = [12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 64, 80];

export const firstFamily = (stack) => {
  const name = (stack || '').split(',')[0].trim().replace(/^["']|["']$/g, '');
  return /^(system-ui|-apple-system|BlinkMacSystemFont)$/.test(name) ? 'System default' : name;
};

// This older address skips weights a font doesn't have, where the newer one rejects the whole request.
const address = (name) => `https://fonts.googleapis.com/css?family=${name.replace(/ /g, '+')}:400,400i,700,700i&display=swap`;
const linkTag = (name) => `<link rel="stylesheet" href="${address(name).replace(/&/g, '&amp;')}">`;
const OURS = /[ \t]*<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com\/css\?family=([\w+-]+):400,400i,700,700i&amp;display=swap">\n?/g;

/** Any Google Font by name, or null when there is no such font. */
export async function lookUp(typed) {
  const name = typed.replace(/[^\w -]/g, '').trim().replace(/ +/g, ' ');
  const title = name.replace(/\b[a-z]/g, (c) => c.toUpperCase()); // Google's lookup is case-sensitive
  for (const n of new Set([name, title, title.replace(/^\w+/, (w) => w.toUpperCase())])) {
    // Google's "no such font" reply can't be read across sites, so it looks like a failed request.
    const reply = n && await fetch(address(n)).catch(() => null);
    if (!reply?.ok) continue;
    const real = (await reply.text()).match(/font-family: '([\w -]+)'/)?.[1] || n; // Google's own spelling
    return { name: real, stack: `"${real}", sans-serif`, google: true };
  }
  await fetch(address('Inter')); // throws when it is the connection that failed
  return null;
}
export const hasFont = (prefix, name) => new RegExp(`fonts\\.googleapis\\.com/css2?\\?[^"'>]*family=${name.replace(/ /g, '(?:\\+|%20)')}(?![\\w+%])`).test(prefix);
export function loadFont(doc, head, name) {
  const l = doc.createElement('link'); l.rel = 'stylesheet'; l.href = address(name); head.append(l);
}
export const withFont = (prefix, font) => font?.google && !hasFont(prefix, font.name) ? addToHead(prefix, linkTag(font.name)) : prefix;
/** Drop links this editor added for fonts the page no longer uses. */
export function withoutUnused(prefix, body) {
  const rest = prefix.replace(OURS, '') + body;
  return prefix.replace(OURS, (tag, name) => rest.includes(name.replace(/\+/g, ' ')) ? tag : '');
}

/** Small samples of every listed font, so the menu can show each name in its own style. */
let sampled = false;
export function loadSamples() {
  if (sampled) return; sampled = true;
  const list = FONTS.filter((f) => f.google), letters = [...new Set(list.map((f) => f.name).join(''))].join('');
  loadFontHref(`https://fonts.googleapis.com/css?family=${list.map((f) => f.name.replace(/ /g, '+')).join('|')}&text=${encodeURIComponent(letters)}`);
}
const loadFontHref = (href) => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = href; document.head.append(l); };

// ---------- fonts for the whole page: one small style element in the head ----------
const PAGE = /[ \t]*<style id="page-fonts">([^]*?)<\/style>\n?/;
// The #page-fonts part gives these rules the weight of an ID, so they win over the page's own classes
// while a font picked for one block or a few words still wins over them.
const SELECTORS = {
  text: ':is(body, div, section, article, main, p, li, dt, dd, td, th, blockquote, figcaption, label, button, input, select, textarea, #page-fonts)',
  headings: ':is(h1, h2, h3, h4, h5, h6, #page-fonts)',
};
export function pageFonts(prefix) {
  const css = prefix.match(PAGE)?.[1] || '', out = {};
  for (const k of ['text', 'headings']) out[k] = css.split('\n').find((l) => l.includes(SELECTORS[k]))?.match(/font-family: ([^}]*?);? }/)?.[1] || null;
  return out;
}
export function setPageFont(prefix, which, font) {
  const now = { ...pageFonts(prefix), [which]: font ? font.stack.replace(/[<>{};]/g, '') : null };
  let next = prefix.replace(PAGE, '');
  next = withFont(next, font);
  const rules = ['text', 'headings'].filter((k) => now[k]).map((k) => `${SELECTORS[k]} { font-family: ${now[k]}; }`);
  return rules.length ? addToHead(next, `<style id="page-fonts">\n${rules.join('\n')}\n</style>`) : next;
}
