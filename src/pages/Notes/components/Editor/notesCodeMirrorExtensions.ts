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

export const notesCodeMirrorExtensions: Extension[] = [
  notesCodeMirrorThemeExtension,
  notesCodeMirrorRemeasureExtension,
  syntaxHighlighting(classHighlighter),
];
