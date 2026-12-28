import { EditorState, Transaction, Annotation } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, highlightSpecialChars } from '@codemirror/view';
import { defaultKeymap, indentWithTab } from '@codemirror/commands';
import { html, autoCloseTags } from '@codemirror/lang-html';
import { syntaxHighlighting, HighlightStyle, foldGutter, foldKeymap, bracketMatching, indentOnInput } from '@codemirror/language';
import { search, searchKeymap, highlightSelectionMatches, openSearchPanel } from '@codemirror/search';
import { autocompletion, completionKeymap, closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { tags as t } from '@lezer/highlight';

const external = Annotation.define();
const colors = HighlightStyle.define([
  { tag: [t.tagName, t.keyword], color: 'var(--syn-tag)' },
  { tag: [t.attributeName, t.propertyName], color: 'var(--syn-attr)' },
  { tag: [t.string, t.attributeValue, t.number, t.color], color: 'var(--syn-str)' },
  { tag: [t.comment, t.processingInstruction, t.documentMeta], color: 'var(--muted)' },
  { tag: [t.angleBracket, t.punctuation, t.operator], color: 'var(--syn-punct)' },
]);

export function codeEditor(parent, { doc = '', onchange, oncursor, undo, redo, save } = {}) {
  const app = undo ? [
    { key: 'Mod-z', run: () => (undo(), true), preventDefault: true },
    { key: 'Mod-Shift-z', run: () => (redo(), true), preventDefault: true },
    { key: 'Mod-y', run: () => (redo(), true), preventDefault: true },
    { key: 'Mod-s', run: () => (save(), true), preventDefault: true },
  ] : [];
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc,
      extensions: [
        keymap.of([...app, ...closeBracketsKeymap, ...searchKeymap, ...completionKeymap, ...foldKeymap, ...defaultKeymap, indentWithTab]),
        lineNumbers(), foldGutter(), highlightSpecialChars(), drawSelection(), indentOnInput(), bracketMatching(), closeBrackets(),
        autocompletion(), highlightActiveLine(), highlightActiveLineGutter(), highlightSelectionMatches(), search({ top: true }),
        html(), autoCloseTags, syntaxHighlighting(colors), EditorView.lineWrapping,
        EditorView.contentAttributes.of({ 'aria-label': 'HTML source' }),
        EditorView.updateListener.of((u) => {
          if (u.transactions.some((x) => x.annotation(external))) return;
          if (u.docChanged) onchange?.(u.state.doc.toString());
          else if (u.selectionSet && u.view.hasFocus) oncursor?.(u.state.selection.main.head);
        }),
      ],
    }),
  });
  return {
    view,
    get value() { return view.state.doc.toString(); },
    set(next) { // smallest single change, so scroll and cursor survive
      const cur = view.state.doc.toString();
      if (cur === next) return;
      let a = 0; const max = Math.min(cur.length, next.length);
      while (a < max && cur[a] === next[a]) a++;
      let b = 0;
      while (b < max - a && cur[cur.length - 1 - b] === next[next.length - 1 - b]) b++;
      view.dispatch({ changes: { from: a, to: cur.length - b, insert: next.slice(a, next.length - b) }, annotations: [external.of(true), Transaction.addToHistory.of(false)] });
    },
    reveal([from, to]) {
      if (view.hasFocus || to > view.state.doc.length) return;
      view.dispatch({ selection: { anchor: from, head: Math.min(to, view.state.doc.length) }, effects: EditorView.scrollIntoView(from, { y: 'center' }), annotations: external.of(true) });
    },
    find: () => openSearchPanel(view),
  };
}
