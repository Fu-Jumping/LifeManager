export type NotesEditorDisplayMode = 'narrow' | 'wide';

export const NOTES_EDITOR_DISPLAY_MODE_KEY = 'notesEditorDisplayMode';

export const readStoredDisplayMode = (): NotesEditorDisplayMode => {
  const storedValue = localStorage.getItem(NOTES_EDITOR_DISPLAY_MODE_KEY);
  return storedValue === 'wide' ? 'wide' : 'narrow';
};

export const getDisplayModeLabel = (displayMode: NotesEditorDisplayMode) => {
  return displayMode === 'narrow' ? '标准宽度' : '全宽布局';
};
