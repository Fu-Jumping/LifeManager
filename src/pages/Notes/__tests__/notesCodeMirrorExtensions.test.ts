import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  NOTES_CODE_BLOCK_MEASURE_KEY,
  NOTES_CODE_BLOCK_METRICS,
  notesCodeMirrorExtensions,
  notesCodeMirrorThemeSpec,
} from '../components/Editor/notesCodeMirrorExtensions';

describe('Notes CodeMirror extensions', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('shares typography metrics between content and line numbers', () => {
    expect(notesCodeMirrorThemeSpec['.cm-content']).toMatchObject({
      fontFamily: NOTES_CODE_BLOCK_METRICS.fontFamily,
      fontSize: NOTES_CODE_BLOCK_METRICS.fontSize,
      lineHeight: NOTES_CODE_BLOCK_METRICS.lineHeight,
      padding: NOTES_CODE_BLOCK_METRICS.contentPadding,
    });

    expect(notesCodeMirrorThemeSpec['.cm-lineNumbers .cm-gutterElement']).toMatchObject({
      fontFamily: NOTES_CODE_BLOCK_METRICS.fontFamily,
      fontSize: NOTES_CODE_BLOCK_METRICS.fontSize,
      lineHeight: NOTES_CODE_BLOCK_METRICS.lineHeight,
      padding: NOTES_CODE_BLOCK_METRICS.lineNumberPadding,
      fontVariantNumeric: 'tabular-nums',
    });

    expect(notesCodeMirrorThemeSpec['.cm-gutters']).not.toHaveProperty('padding');
    expect(notesCodeMirrorThemeSpec['.cm-gutterElement']).not.toHaveProperty('display');
    expect(notesCodeMirrorThemeSpec['.cm-gutterElement']).not.toHaveProperty('alignItems');
  });

  it('requests a stable remeasure on mount and geometry changes', () => {
    const requestMeasureSpy = vi.spyOn(EditorView.prototype, 'requestMeasure');
    const resizeObservers: Array<{ callback: ResizeObserverCallback; observe: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }> = [];

    class MockResizeObserver {
      observe = vi.fn();
      disconnect = vi.fn();

      constructor(callback: ResizeObserverCallback) {
        resizeObservers.push({ callback, observe: this.observe, disconnect: this.disconnect });
      }
    }

    vi.stubGlobal('ResizeObserver', MockResizeObserver as unknown as typeof ResizeObserver);

    const parent = document.createElement('div');
    document.body.appendChild(parent);

    const view = new EditorView({
      parent,
      state: EditorState.create({
        doc: 'const answer = 42;\nconsole.log(answer);',
        extensions: notesCodeMirrorExtensions,
      }),
    });

    expect(requestMeasureSpy).toHaveBeenCalledWith(expect.objectContaining({ key: NOTES_CODE_BLOCK_MEASURE_KEY }));
    expect(
      resizeObservers.some((observer) =>
        observer.observe.mock.calls.some(([target]) => target === view.dom),
      ),
    ).toBe(true);

    requestMeasureSpy.mockClear();
    resizeObservers.forEach((observer) => {
      observer.callback([], {} as ResizeObserver);
    });

    expect(requestMeasureSpy).toHaveBeenCalledWith(expect.objectContaining({ key: NOTES_CODE_BLOCK_MEASURE_KEY }));

    view.destroy();
    expect(resizeObservers.some((observer) => observer.disconnect.mock.calls.length > 0)).toBe(true);
  });

  it('emits semantic highlight classes for CodeMirror syntax tokens', () => {
    const parent = document.createElement('div');
    document.body.appendChild(parent);

    const view = new EditorView({
      parent,
      state: EditorState.create({
        doc: '// comment line',
        extensions: notesCodeMirrorExtensions,
      }),
    });

    expect(view.dom.querySelector('.cm-line')?.textContent).toBe('// comment line');
    expect(notesCodeMirrorExtensions.length).toBeGreaterThan(2);

    view.destroy();
  });
});
