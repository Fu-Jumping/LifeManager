import React from 'react';
import type { LexicalEditor } from 'lexical';

export type NotesHistoryState = {
  canUndo: boolean;
  canRedo: boolean;
  activeEditor: LexicalEditor | null;
};

export const NotesHistoryStateContext = React.createContext<NotesHistoryState | null>(null);

export const useNotesHistoryState = (): NotesHistoryState | null => (
  React.useContext(NotesHistoryStateContext)
);
