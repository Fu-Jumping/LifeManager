import React from 'react';
import { mergeRegister } from '@lexical/utils';
import * as gurx from '@mdxeditor/gurx';
import * as mdxEditor from '@mdxeditor/editor';
import {
  CAN_REDO_COMMAND,
  CAN_UNDO_COMMAND,
  COMMAND_PRIORITY_CRITICAL,
  type LexicalEditor,
} from 'lexical';
import { NotesHistoryStateContext, type NotesHistoryState } from './NotesUndoRedoStore';

const resolveActiveEditorHook = (): (() => LexicalEditor | null) => {
  let useCellValueFn: ((signal: unknown) => unknown) | undefined;
  let activeEditorSignal: unknown;

  try {
    useCellValueFn = (gurx as { useCellValue?: (signal: unknown) => unknown }).useCellValue;
  } catch {
    useCellValueFn = undefined;
  }

  try {
    activeEditorSignal = (mdxEditor as { activeEditor$?: unknown }).activeEditor$;
  } catch {
    activeEditorSignal = undefined;
  }

  if (typeof useCellValueFn === 'function' && activeEditorSignal) {
    const resolvedUseCellValue = useCellValueFn;
    const resolvedSignal = activeEditorSignal;
    return () => (resolvedUseCellValue(resolvedSignal) as LexicalEditor | null) ?? null;
  }

  return () => null;
};

const useResolvedActiveEditor = resolveActiveEditorHook();

export const NotesHistoryStateProvider: React.FC<{
  children: React.ReactNode;
  activeEditorRef?: React.MutableRefObject<LexicalEditor | null>;
}> = ({ children, activeEditorRef }) => {
  const activeEditor = useResolvedActiveEditor();
  const historyByEditorRef = React.useRef<WeakMap<object, { canUndo: boolean; canRedo: boolean }>>(new WeakMap());
  const [historyState, setHistoryState] = React.useState<{ canUndo: boolean; canRedo: boolean }>({
    canUndo: false,
    canRedo: false,
  });

  React.useEffect(() => {
    if (activeEditorRef) {
      activeEditorRef.current = activeEditor;
    }
  }, [activeEditor, activeEditorRef]);

  React.useEffect(() => {
    if (!activeEditor) {
      setHistoryState({ canUndo: false, canRedo: false });
      return;
    }

    const cached = historyByEditorRef.current.get(activeEditor) ?? { canUndo: false, canRedo: false };
    setHistoryState(cached);

    if (typeof activeEditor.registerCommand !== 'function') {
      return;
    }

    return mergeRegister(
      activeEditor.registerCommand(
        CAN_UNDO_COMMAND,
        (payload: boolean) => {
          const prev = historyByEditorRef.current.get(activeEditor) ?? { canUndo: false, canRedo: false };
          const next = { ...prev, canUndo: payload };
          historyByEditorRef.current.set(activeEditor, next);
          setHistoryState(next);
          return false;
        },
        COMMAND_PRIORITY_CRITICAL,
      ),
      activeEditor.registerCommand(
        CAN_REDO_COMMAND,
        (payload: boolean) => {
          const prev = historyByEditorRef.current.get(activeEditor) ?? { canUndo: false, canRedo: false };
          const next = { ...prev, canRedo: payload };
          historyByEditorRef.current.set(activeEditor, next);
          setHistoryState(next);
          return false;
        },
        COMMAND_PRIORITY_CRITICAL,
      ),
    );
  }, [activeEditor]);

  const contextValue = React.useMemo<NotesHistoryState>(() => ({
    canUndo: historyState.canUndo,
    canRedo: historyState.canRedo,
    activeEditor,
  }), [activeEditor, historyState.canRedo, historyState.canUndo]);

  return (
    <NotesHistoryStateContext.Provider value={contextValue}>
      {children}
    </NotesHistoryStateContext.Provider>
  );
};
