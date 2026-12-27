export type NotesEditorDisplayMode = 'narrow' | 'wide';

export const NOTES_EDITOR_DISPLAY_MODE_KEY = 'notesEditorDisplayMode';
export const NOTES_DOC_WIDTH_STORAGE_KEY = 'lm-notes-doc-width';
export const NOTES_DOC_WIDTH_DEFAULT = 720;
export const NOTES_DOC_WIDTH_MIN = 440;
export const NOTES_DOC_WIDTH_MAX = 1600;

export const clampNotesDocWidth = (value: number): number => {
  if (!Number.isFinite(value)) return NOTES_DOC_WIDTH_DEFAULT;
  return Math.min(NOTES_DOC_WIDTH_MAX, Math.max(NOTES_DOC_WIDTH_MIN, Math.round(value)));
};

export const readStoredDisplayMode = (): NotesEditorDisplayMode => {
  try {
    const storedValue = localStorage.getItem(NOTES_EDITOR_DISPLAY_MODE_KEY);
    return storedValue === 'wide' ? 'wide' : 'narrow';
  } catch {
    return 'narrow';
  }
};

export const readStoredDocWidth = (): number => {
  try {
    const raw = localStorage.getItem(NOTES_DOC_WIDTH_STORAGE_KEY);
    if (raw === null || raw.trim() === '') return NOTES_DOC_WIDTH_DEFAULT;
    return clampNotesDocWidth(Number(raw));
  } catch {
    return NOTES_DOC_WIDTH_DEFAULT;
  }
};

export const writeStoredDocWidth = (width: number): number => {
  const clamped = clampNotesDocWidth(width);
  try {
    localStorage.setItem(NOTES_DOC_WIDTH_STORAGE_KEY, String(clamped));
  } catch {
    // 忽略禁用或已满的 localStorage 异常
  }
  return clamped;
};

export const getDisplayModeLabel = (displayMode: NotesEditorDisplayMode) => {
  return displayMode === 'narrow' ? '标准宽度' : '全宽布局';
};
