import type { FileNode } from '../../../global';
import { safeLocalStorageRemoveItem, safeLocalStorageSetItem } from '../../../utils/storage';
import { isSamePath } from './path';

export const WORKSPACE_SIDEBAR_MIN_WIDTH = 248;
export const WORKSPACE_SIDEBAR_MAX_WIDTH = 420;
export const WORKSPACE_SIDEBAR_DEFAULT_WIDTH = 248;
export const WORKSPACE_SIDEBAR_KEYBOARD_STEP = 20;
export const WORKSPACE_OUTLINE_WIDTH = 220;
export const WORKSPACE_CENTER_MIN_WIDTH = 520;

export const SHARED_WORKSPACE_KEYS = {
  sidebarWidth: 'notesWorkspaceSidebarWidth',
  sidebarCollapsed: 'notesWorkspaceSidebarCollapsed',
  outlineOpen: 'notesWorkspaceOutlineOpen',
  fontFamily: 'notesWorkspaceFontFamily',
  fontSize: 'notesWorkspaceFontSize',
  notesLastActiveFile: 'notesWorkspaceLastActiveFile',
  journalLastActiveFile: 'journalWorkspaceLastActiveFile',
} as const;

const LEGACY_KEYS = {
  sidebarWidth: ['notesSidebarWidth', 'journalSidebarWidth'],
  sidebarCollapsed: ['notesSidebarCollapsed', 'journalSidebarCollapsed'],
  outlineOpen: ['notesOutlineOpen', 'journalOutlineOpen'],
  fontFamily: ['notesFontFamily', 'journalFontFamily'],
  fontSize: ['notesFontSize', 'journalFontSize'],
} as const;

export type WorkspaceFontFamily = 'sans' | 'serif';
export type WorkspaceFontSize = 'sm' | 'md' | 'lg';
export type WorkspaceDocumentScope = 'notes' | 'journals';

export const clampWorkspaceSidebarWidth = (value: number): number => {
  if (!Number.isFinite(value)) return WORKSPACE_SIDEBAR_DEFAULT_WIDTH;
  return Math.min(WORKSPACE_SIDEBAR_MAX_WIDTH, Math.max(WORKSPACE_SIDEBAR_MIN_WIDTH, value));
};

export const computeEffectiveWorkspaceSidebarMaxWidth = (
  shellWidth: number,
  outlineOpen: boolean,
): number => {
  if (!Number.isFinite(shellWidth) || shellWidth <= 0) {
    return WORKSPACE_SIDEBAR_MAX_WIDTH;
  }
  const reservedOutline = outlineOpen ? WORKSPACE_OUTLINE_WIDTH : 0;
  return Math.min(
    WORKSPACE_SIDEBAR_MAX_WIDTH,
    Math.max(WORKSPACE_SIDEBAR_MIN_WIDTH, Math.floor(shellWidth - reservedOutline - WORKSPACE_CENTER_MIN_WIDTH)),
  );
};

const readWithMigration = (
  canonicalKey: string,
  legacyKeys: readonly string[],
): string | null => {
  const existing = localStorage.getItem(canonicalKey);
  if (existing !== null) {
    return existing;
  }

  for (const legacyKey of legacyKeys) {
    const legacyValue = localStorage.getItem(legacyKey);
    if (legacyValue !== null) {
      safeLocalStorageSetItem(canonicalKey, legacyValue);
      return legacyValue;
    }
  }

  return null;
};

export const readSharedSidebarWidth = (): number => {
  const raw = readWithMigration(SHARED_WORKSPACE_KEYS.sidebarWidth, LEGACY_KEYS.sidebarWidth);
  if (raw === null) return WORKSPACE_SIDEBAR_DEFAULT_WIDTH;
  const clamped = clampWorkspaceSidebarWidth(Number(raw));
  if (String(clamped) !== raw) {
    safeLocalStorageSetItem(SHARED_WORKSPACE_KEYS.sidebarWidth, String(clamped));
  }
  return clamped;
};

export const writeSharedSidebarWidth = (width: number): number => {
  const clamped = clampWorkspaceSidebarWidth(width);
  safeLocalStorageSetItem(SHARED_WORKSPACE_KEYS.sidebarWidth, String(clamped));
  return clamped;
};

export const readSharedSidebarCollapsed = (): boolean =>
  readWithMigration(SHARED_WORKSPACE_KEYS.sidebarCollapsed, LEGACY_KEYS.sidebarCollapsed) === 'true';

export const writeSharedSidebarCollapsed = (collapsed: boolean): void => {
  safeLocalStorageSetItem(SHARED_WORKSPACE_KEYS.sidebarCollapsed, String(collapsed));
};

export const readSharedOutlineOpen = (): boolean =>
  readWithMigration(SHARED_WORKSPACE_KEYS.outlineOpen, LEGACY_KEYS.outlineOpen) === 'true';

export const writeSharedOutlineOpen = (open: boolean): void => {
  safeLocalStorageSetItem(SHARED_WORKSPACE_KEYS.outlineOpen, String(open));
};

export const readSharedFontFamily = (): WorkspaceFontFamily =>
  readWithMigration(SHARED_WORKSPACE_KEYS.fontFamily, LEGACY_KEYS.fontFamily) === 'serif'
    ? 'serif'
    : 'sans';

export const writeSharedFontFamily = (fontFamily: WorkspaceFontFamily): void => {
  safeLocalStorageSetItem(SHARED_WORKSPACE_KEYS.fontFamily, fontFamily);
};

export const readSharedFontSize = (): WorkspaceFontSize => {
  const raw = readWithMigration(SHARED_WORKSPACE_KEYS.fontSize, LEGACY_KEYS.fontSize);
  return raw === 'sm' || raw === 'lg' ? raw : 'md';
};

export const writeSharedFontSize = (fontSize: WorkspaceFontSize): void => {
  safeLocalStorageSetItem(SHARED_WORKSPACE_KEYS.fontSize, fontSize);
};

const getLastActiveFileKey = (scope: WorkspaceDocumentScope): string =>
  scope === 'journals'
    ? SHARED_WORKSPACE_KEYS.journalLastActiveFile
    : SHARED_WORKSPACE_KEYS.notesLastActiveFile;

export const readLastActiveFile = (scope: WorkspaceDocumentScope): string | null => {
  const raw = localStorage.getItem(getLastActiveFileKey(scope));
  return raw && raw.trim().length > 0 ? raw : null;
};

export const writeLastActiveFile = (scope: WorkspaceDocumentScope, filePath: string | null): void => {
  const key = getLastActiveFileKey(scope);
  if (!filePath || !filePath.trim()) {
    safeLocalStorageRemoveItem(key);
    return;
  }
  safeLocalStorageSetItem(key, filePath);
};

export const findMatchingLeafPath = (nodes: FileNode[], targetPath: string | null): string | null => {
  if (!targetPath) return null;
  for (const node of nodes) {
    if (node.isLeaf && isSamePath(node.key, targetPath)) {
      return node.key;
    }
    if (node.children?.length) {
      const matched = findMatchingLeafPath(node.children, targetPath);
      if (matched) return matched;
    }
  }
  return null;
};
