# Galley

A visual editor for HTML files. Paste code or open a file, click into the page, and type.

**Use it here: https://andreisuslov.github.io/galley/**

Most visual editors convert your page into their own format and rewrite it on the way out. Galley edits the page itself. It remembers the original text of every tag, so whatever you leave alone is saved exactly as it was written: indentation, quotes, entities, comments, scripts and unusual attributes included.

## What it does

- **Blocks.** Press `/` to insert headings, lists, to-dos, toggles, callouts, code, tables, columns, images, embeds, buttons, custom HTML or placeholder text. Drag the handle to move a block, or click it for more actions.
- **Text.** Select text for the formatting toolbar. Markdown shortcuts work while you type (`#`, `-`, `1.`, `[]`, `>`, `**bold**`).
- **Code.** The Split view keeps the page and its source in sync. Undo covers both.
- **Style panel.** Edit size, color, spacing, borders and any attribute of the selected element.
- **Preview.** Runs the page with its scripts, at desktop, tablet or phone width.
- **Tools.** Clean up HTML, find and replace with several rules, and format code.
- **Saving.** Chrome and Edge can save back to the file you opened. Other browsers download it. Drafts are kept in your browser.

Nothing is uploaded. There is no server.

## Limits

- Page scripts don't run while you edit, so content created by JavaScript only appears in Preview. Tailwind's CDN build is allowed because it supplies the page's CSS.
- Images and stylesheets with relative addresses (`images/photo.jpg`) don't load in the editor, because the browser only has the one file. Their addresses are saved unchanged.
- Framesets can only be edited as code.

## Development

```sh
npm install
npm run dev     # http://localhost:4173
npx playwright install && npm test
```

Source is in `src/`. `npm run build` writes the site to `docs/`, which GitHub Pages serves.
