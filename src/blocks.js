// Blocks the slash menu can insert. Styles are inline so blocks look right on any page.
const LOREM = ('Lorem ipsum dolor sit amet, consectetur adipiscing elit. Integer nec odio praesent libero, sed cursus ante dapibus diam. ' +
  'Sed nisi nulla quis sem at nibh elementum imperdiet. Duis sagittis ipsum praesent mauris fusce nec tellus sed augue semper porta. ' +
  'Mauris massa vestibulum lacinia arcu eget nulla class aptent taciti sociosqu ad litora. Curabitur sodales ligula in libero sed dignissim lacinia nunc. ' +
  'Nulla metus metus ullamcorper vel tincidunt sed euismod in nibh. Quisque volutpat condimentum velit nam nec ante sed lacinia urna non tincidunt mattis. ' +
  'Tortor neque adipiscing diam a cursus ipsum ante quis turpis. Nulla facilisi ut fringilla suspendisse potenti nunc feugiat mi a tellus consequat imperdiet.').split('. ');
export const lorem = (n) => Array.from({ length: n }, (_, i) =>
  `<p>${Array.from({ length: 4 }, (_, k) => LOREM[(i * 3 + k * 2) % LOREM.length].replace(/\.$/, '')).join('. ')}.</p>`).join('');

const cell = 'style="border: 1px solid #c9d3da; padding: 8px 12px; text-align: left"';
const row = (t) => `<tr>${`<${t} ${cell}><br></${t}>`.repeat(3)}</tr>`;
const columns = (n) => `<div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(${n > 2 ? 180 : 240}px, 1fr)); gap: 24px">${'<div><p><br></p></div>'.repeat(n)}</div>`;

export const TYPES = [
  { type: 'p', label: 'Text', icon: 'text', words: 'paragraph plain', hint: 'Mod+Alt+0' },
  { type: 'h1', label: 'Heading 1', icon: 'h1', words: 'title h1', hint: '#' },
  { type: 'h2', label: 'Heading 2', icon: 'h2', words: 'h2', hint: '##' },
  { type: 'h3', label: 'Heading 3', icon: 'h3', words: 'h3', hint: '###' },
  { type: 'h4', label: 'Heading 4', icon: 'h4', words: 'h4', hint: '####' },
  { type: 'ul', label: 'Bulleted list', icon: 'ul', words: 'unordered bullet', hint: '-' },
  { type: 'ol', label: 'Numbered list', icon: 'ol', words: 'ordered', hint: '1.' },
  { type: 'todo', label: 'To-do list', icon: 'todo', words: 'checkbox task', hint: '[]' },
  { type: 'details', label: 'Toggle', icon: 'toggle', words: 'details collapse accordion' },
  { type: 'blockquote', label: 'Quote', icon: 'quote', words: 'blockquote', hint: '>' },
  { type: 'callout', label: 'Callout', icon: 'callout', words: 'note info aside' },
  { type: 'pre', label: 'Code block', icon: 'codeblock', words: 'pre snippet', hint: '```' },
];
export const INSERTS = [
  { label: 'Divider', icon: 'hr', words: 'hr line rule', hint: '---', html: '<hr>' },
  { label: 'Table', icon: 'table', words: 'grid rows', html: `<table style="border-collapse: collapse; width: 100%"><thead>${row('th')}</thead><tbody>${row('td').repeat(2)}</tbody></table>` },
  { label: '2 columns', icon: 'columns2', words: 'layout grid', html: columns(2) },
  { label: '3 columns', icon: 'columns3', words: 'layout grid', html: columns(3) },
  { label: 'Image', icon: 'image', words: 'photo picture upload', ask: 'image' },
  { label: 'Video or embed', icon: 'video', words: 'youtube vimeo iframe', ask: 'embed' },
  { label: 'Button', icon: 'button', words: 'link cta', html: '<p><a href="#" style="display: inline-block; padding: 10px 18px; border-radius: 6px; background: #1477b5; color: #fff; text-decoration: none">Button</a></p>' },
  { label: 'Custom HTML', icon: 'html', words: 'code raw embed', ask: 'html' },
  ...[1, 2, 5, 10].map((n) => ({ label: `Placeholder text, ${n} paragraph${n > 1 ? 's' : ''}`, icon: 'lorem', words: 'lorem ipsum gibberish', html: lorem(n) })),
];
export const COLORS = ['#17262e', '#6b7c86', '#b3261e', '#c2570c', '#a16207', '#2e7d32', '#0f766e', '#1477b5', '#5b4bc4', '#b0347e'];
export const HIGHLIGHTS = ['#fff3a3', '#ffd9b8', '#ffd0d0', '#f8d3ea', '#e0d9fb', '#cfe6fa', '#c9f0ea', '#d5efcf', '#e6ebee'];
