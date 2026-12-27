import { syntaxHighlighting } from '@codemirror/language';
import type { Extension } from '@codemirror/state';
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { classHighlighter } from '@lezer/highlight';

export const NOTES_CODE_BLOCK_METRICS = {
  fontFamily: "'JetBrains Mono', 'Fira Code', Consolas, 'Courier New', monospace",
  fontSize: '14px',
  lineHeight: '1.6',
  contentPadding: '12px 0 14px',
  linePadding: '0 16px',
  lineNumberPadding: '0 12px 0 10px',
} as const;

export const NOTES_CODE_BLOCK_MEASURE_KEY = 'notes-code-block-geometry';

export const notesCodeMirrorThemeSpec = {
  '&': {
    fontFamily: NOTES_CODE_BLOCK_METRICS.fontFamily,
    fontSize: NOTES_CODE_BLOCK_METRICS.fontSize,
    lineHeight: NOTES_CODE_BLOCK_METRICS.lineHeight,
  },
  '.cm-scroller': {
    fontFamily: NOTES_CODE_BLOCK_METRICS.fontFamily,
    fontSize: NOTES_CODE_BLOCK_METRICS.fontSize,
    lineHeight: NOTES_CODE_BLOCK_METRICS.lineHeight,
  },
  '.cm-content': {
    fontFamily: NOTES_CODE_BLOCK_METRICS.fontFamily,
    fontSize: NOTES_CODE_BLOCK_METRICS.fontSize,
    lineHeight: NOTES_CODE_BLOCK_METRICS.lineHeight,
    padding: NOTES_CODE_BLOCK_METRICS.contentPadding,
  },
  '.cm-line': {
    padding: NOTES_CODE_BLOCK_METRICS.linePadding,
    lineHeight: NOTES_CODE_BLOCK_METRICS.lineHeight,
  },
  '.cm-gutters': {
    fontFamily: NOTES_CODE_BLOCK_METRICS.fontFamily,
    fontSize: NOTES_CODE_BLOCK_METRICS.fontSize,
    lineHeight: NOTES_CODE_BLOCK_METRICS.lineHeight,
  },
  '.cm-gutter': {
    lineHeight: NOTES_CODE_BLOCK_METRICS.lineHeight,
  },
  '.cm-gutterElement': {
    boxSizing: 'border-box',
    lineHeight: NOTES_CODE_BLOCK_METRICS.lineHeight,
  },
  '.cm-lineNumbers .cm-gutterElement': {
    fontFamily: NOTES_CODE_BLOCK_METRICS.fontFamily,
    fontSize: NOTES_CODE_BLOCK_METRICS.fontSize,
    lineHeight: NOTES_CODE_BLOCK_METRICS.lineHeight,
    padding: NOTES_CODE_BLOCK_METRICS.lineNumberPadding,
    fontVariantNumeric: 'tabular-nums',
    fontFeatureSettings: '"tnum" 1',
  },
} as const;

export const notesCodeMirrorThemeExtension = EditorView.theme(notesCodeMirrorThemeSpec);

const requestNotesCodeBlockMeasure = (view: EditorView) => {
  view.requestMeasure({
    key: NOTES_CODE_BLOCK_MEASURE_KEY,
    read: () => null,
  });
};

class NotesCodeBlockRemeasurePlugin {
  private readonly view: EditorView;
  private resizeObserver: ResizeObserver | null = null;

  constructor(view: EditorView) {
    this.view = view;
    requestNotesCodeBlockMeasure(view);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        requestNotesCodeBlockMeasure(this.view);
      });
      this.resizeObserver.observe(view.dom);
    }
  }

  update(update: ViewUpdate) {
    if (update.geometryChanged || update.heightChanged || update.viewportChanged) {
      requestNotesCodeBlockMeasure(update.view);
    }
  }

  destroy() {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
  }
}

export const notesCodeMirrorRemeasureExtension = ViewPlugin.fromClass(NotesCodeBlockRemeasurePlugin);

export const notesCodeMirrorHighlightTheme = EditorView.baseTheme({
  '.tok-comment, .cm-comment': { color: '#5c6670', fontStyle: 'italic' },
  '.tok-keyword, .tok-operatorKeyword': { color: '#7c3aed', fontWeight: '500' },
  '.tok-string, .tok-string2': { color: '#1a7f37' },
  '.tok-number, .tok-integer, .tok-float': { color: '#9a3412' },
  '.tok-bool, .tok-atom, .tok-null': { color: '#b45309' },
  '.tok-typeName, .tok-className, .tok-namespace': { color: '#0f766e' },
  '.tok-variableName, .tok-propertyName': { color: '#1f2937' },
  '.tok-variableName.tok-definition, .tok-function': { color: '#1d4ed8' },
  '.tok-operator, .tok-punctuation': { color: '#475569' },
  '.tok-tagName': { color: '#116329' },
  '.tok-attributeName': { color: '#0550ae' },
  '.tok-meta, .tok-regexp': { color: '#b42318' },
  '.tok-heading': { color: '#1d4ed8', fontWeight: '600' },
  '.tok-emphasis': { fontStyle: 'italic' },
  '.tok-strong': { fontWeight: '600' },
  '.tok-link': { color: '#0969da', textDecoration: 'underline' },
  '.tok-invalid': { color: '#dc2626', textDecoration: 'underline wavy #dc2626' },
});

export const notesCodeMirrorExtensions: Extension[] = [
  notesCodeMirrorThemeExtension,
  notesCodeMirrorRemeasureExtension,
  notesCodeMirrorHighlightTheme,
  syntaxHighlighting(classHighlighter),
];
