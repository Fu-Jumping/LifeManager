import '@testing-library/jest-dom';
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { notesEditorTranslation } from '../components/Editor/notesEditorTranslation';
import { NotesUndoRedo } from '../components/Editor/NotesUndoRedo';
import { NotesHistoryStateProvider } from '../components/Editor/NotesUndoRedoContext';

const testState = vi.hoisted(() => ({
  activeEditorSignal: Symbol('activeEditor'),
  iconComponentForSignal: Symbol('iconComponentFor'),
  readOnlySignal: Symbol('readOnly'),
  readOnly: false,
  CAN_UNDO_COMMAND: Symbol('CAN_UNDO_COMMAND'),
  CAN_REDO_COMMAND: Symbol('CAN_REDO_COMMAND'),
  UNDO_COMMAND: Symbol('UNDO_COMMAND'),
  REDO_COMMAND: Symbol('REDO_COMMAND'),
  handlers: new Map<symbol, (payload: boolean) => boolean>(),
  iconComponentFor: vi.fn((name: string) =>
    React.createElement('span', { 'data-testid': `icon-${name}` }, name),
  ),
  activeEditor: null as {
    dispatchCommand: ReturnType<typeof vi.fn>;
    registerCommand: ReturnType<typeof vi.fn>;
  } | null,
}));

vi.mock('@mdxeditor/editor', () => ({
  activeEditor$: testState.activeEditorSignal,
  iconComponentFor$: testState.iconComponentForSignal,
  readOnly$: testState.readOnlySignal,
  useTranslation: () => notesEditorTranslation,
}));

vi.mock('@mdxeditor/gurx', () => ({
  useCellValue: (signal: unknown) => {
    if (signal === testState.iconComponentForSignal) return testState.iconComponentFor;
    if (signal === testState.readOnlySignal) return testState.readOnly;
    return testState.activeEditor;
  },
  useCellValues: (...cells: unknown[]) =>
    cells.map((cell) => {
      if (cell === testState.iconComponentForSignal) return testState.iconComponentFor;
      if (cell === testState.readOnlySignal) return testState.readOnly;
      return testState.activeEditor;
    }),
}));

vi.mock('@lexical/utils', () => ({
  mergeRegister: (...cleanupFns: Array<() => void>) => () => {
    cleanupFns.forEach((cleanup) => cleanup());
  },
}));

vi.mock('lexical', () => ({
  CAN_UNDO_COMMAND: testState.CAN_UNDO_COMMAND,
  CAN_REDO_COMMAND: testState.CAN_REDO_COMMAND,
  COMMAND_PRIORITY_CRITICAL: 4,
  UNDO_COMMAND: testState.UNDO_COMMAND,
  REDO_COMMAND: testState.REDO_COMMAND,
}));

describe('NotesUndoRedo', () => {
  beforeEach(() => {
    testState.readOnly = false;
    testState.handlers.clear();
    testState.iconComponentFor.mockClear();

    testState.activeEditor = {
      dispatchCommand: vi.fn(),
      registerCommand: vi.fn((command: symbol, handler: (payload: boolean) => boolean) => {
        testState.handlers.set(command, handler);
        return () => {
          testState.handlers.delete(command);
        };
      }),
    };
  });

  it('disables undo and redo until the editor reports available history steps', () => {
    render(<NotesUndoRedo />);

    const undoButton = screen.getByRole('button', { name: /撤回/ });
    const redoButton = screen.getByRole('button', { name: /重做/ });

    expect(undoButton).toBeDisabled();
    expect(redoButton).toBeDisabled();
    expect(undoButton).not.toHaveAttribute('data-state');
    expect(redoButton).not.toHaveAttribute('data-state');

    act(() => {
      testState.handlers.get(testState.CAN_UNDO_COMMAND)?.(true);
      testState.handlers.get(testState.CAN_REDO_COMMAND)?.(false);
    });

    expect(undoButton).not.toBeDisabled();
    expect(redoButton).toBeDisabled();

    act(() => {
      testState.handlers.get(testState.CAN_REDO_COMMAND)?.(true);
    });

    expect(redoButton).not.toBeDisabled();
  });

  it('dispatches undo and redo commands when the buttons are enabled', () => {
    render(<NotesUndoRedo />);

    const undoButton = screen.getByRole('button', { name: /撤回/ });
    const redoButton = screen.getByRole('button', { name: /重做/ });

    act(() => {
      testState.handlers.get(testState.CAN_UNDO_COMMAND)?.(true);
      testState.handlers.get(testState.CAN_REDO_COMMAND)?.(true);
    });

    fireEvent.click(undoButton);
    fireEvent.click(redoButton);

    expect(testState.activeEditor?.dispatchCommand).toHaveBeenCalledWith(testState.UNDO_COMMAND, undefined);
    expect(testState.activeEditor?.dispatchCommand).toHaveBeenCalledWith(testState.REDO_COMMAND, undefined);
    expect(undoButton).toHaveAttribute('aria-disabled', 'false');
    expect(redoButton).toHaveAttribute('aria-disabled', 'false');
  });

  it('preserves canUndo and canRedo across ConditionalContents remounts inside NotesHistoryStateProvider', () => {
    const { rerender } = render(
      <NotesHistoryStateProvider>
        <div key="paragraph">
          <NotesUndoRedo />
        </div>
      </NotesHistoryStateProvider>,
    );

    act(() => {
      testState.handlers.get(testState.CAN_UNDO_COMMAND)?.(true);
      testState.handlers.get(testState.CAN_REDO_COMMAND)?.(true);
    });

    expect(screen.getByRole('button', { name: /撤回/ })).not.toBeDisabled();
    expect(screen.getByRole('button', { name: /重做/ })).not.toBeDisabled();

    // Simulate ConditionalContents unmounting paragraph toolbar and mounting codeblock toolbar
    rerender(
      <NotesHistoryStateProvider>
        <div key="codeblock">
          <NotesUndoRedo />
        </div>
      </NotesHistoryStateProvider>,
    );

    expect(screen.getByRole('button', { name: /撤回/ })).not.toBeDisabled();
    expect(screen.getByRole('button', { name: /重做/ })).not.toBeDisabled();
  });

  it('disables undo and redo and blocks command dispatch when editor is read-only', () => {
    testState.readOnly = true;
    render(<NotesUndoRedo />);

    const undoButton = screen.getByRole('button', { name: /撤回/ });
    const redoButton = screen.getByRole('button', { name: /重做/ });

    act(() => {
      testState.handlers.get(testState.CAN_UNDO_COMMAND)?.(true);
      testState.handlers.get(testState.CAN_REDO_COMMAND)?.(true);
    });

    expect(undoButton).toBeDisabled();
    expect(redoButton).toBeDisabled();
    expect(undoButton).toHaveAttribute('aria-disabled', 'true');
    expect(redoButton).toHaveAttribute('aria-disabled', 'true');

    fireEvent.click(undoButton);
    fireEvent.click(redoButton);
    expect(testState.activeEditor?.dispatchCommand).not.toHaveBeenCalled();
  });
});
