// electron/preload.ts
import * as electron from 'electron';
import type { AuthSessionInput } from '../src/types/auth';
import type { SyncStatePatch } from '../src/types/sync';

const { contextBridge, ipcRenderer, webUtils } = electron;

contextBridge.exposeInMainWorld('electronAPI', {
  dbRead: () => ipcRenderer.invoke('db:read'),
  dbWrite: (data: any) => ipcRenderer.invoke('db:write', data),
  dbUpdate: (key: string, value: any) => ipcRenderer.invoke('db:update', key, value),
  dbReplaceAll: (snapshot: any) => ipcRenderer.invoke('db:replace-all', snapshot),
  dbClearAll: (opts?: { keepSettings?: boolean }) => ipcRenderer.invoke('db:clear-all', opts),
  authSessionRead: () => ipcRenderer.invoke('auth-session:read'),
  authSessionSave: (session: AuthSessionInput) =>
    ipcRenderer.invoke('auth-session:save', session),
  authSessionClear: () => ipcRenderer.invoke('auth-session:clear'),
  syncStateRead: () => ipcRenderer.invoke('sync-state:read'),
  syncStateUpdate: (patch: SyncStatePatch) =>
    ipcRenderer.invoke('sync-state:update', patch),
  getAppVersion: () => ipcRenderer.invoke('app:get-version'),
  selectMedia: (opts: { kind?: 'background' | 'audio'; mode?: 'files' | 'folder'; defaultPath?: string }) => ipcRenderer.invoke('media:select', opts),
  authorizeMediaPaths: (filePaths: string[]) => ipcRenderer.invoke('media:authorize-paths', filePaths),
  saveImage: (data: string, fileName: string, defaultPath?: string) => ipcRenderer.invoke('dialog:save-image', { data, fileName, defaultPath }),
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
  minimize: () => ipcRenderer.send('window-control:minimize'),
  toggleMaximize: () => ipcRenderer.send('window-control:toggle-maximize'),
  close: () => ipcRenderer.send('window-control:close'),
  syncFocusReminderState: (payload: {
    enabled: boolean;
    intervalMinutes: number;
    isRunning: boolean;
    startedAtMs: number | null;
    elapsedMs: number;
    pageVisible: boolean;
  }) => ipcRenderer.send('lifemanager:focus-reminder-sync', payload),
  onMaximizedChange: (callback: (isMaximized: boolean) => void) => {
    const listener = (_event: unknown, isMaximized: boolean) => callback(isMaximized);
    ipcRenderer.on('window-maximized-state', listener);
    return () => ipcRenderer.removeListener('window-maximized-state', listener);
  },
  onZoomChanged: (callback: (payload: { factor: number; percent: number }) => void) => {
    const listener = (_event: unknown, payload: { factor: number; percent: number }) => callback(payload);
    ipcRenderer.on('lifemanager:zoom-changed', listener);
    return () => ipcRenderer.removeListener('lifemanager:zoom-changed', listener);
  },
  onOpenPage: (callback: (page: 'daily-summary' | 'focus-timer') => void) => {
    const listener = (_event: unknown, page: 'daily-summary' | 'focus-timer') => callback(page);
    ipcRenderer.on('lifemanager:open-page', listener);
    return () => ipcRenderer.removeListener('lifemanager:open-page', listener);
  },
  // Auto Updater
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  quitAndInstall: () => ipcRenderer.invoke('update:quit-and-install'),
  onUpdateAvailable: (callback: (info: any) => void) => {
    const listener = (_event: unknown, info: any) => callback(info);
    ipcRenderer.on('update-available', listener);
    return () => ipcRenderer.removeListener('update-available', listener);
  },
  onUpdateDownloaded: (callback: (info: any) => void) => {
    const listener = (_event: unknown, info: any) => callback(info);
    ipcRenderer.on('update-downloaded', listener);
    return () => ipcRenderer.removeListener('update-downloaded', listener);
  },
  onUpdateError: (callback: (err: string) => void) => {
    const listener = (_event: unknown, err: string) => callback(err);
    ipcRenderer.on('update-error', listener);
    return () => ipcRenderer.removeListener('update-error', listener);
  },
  onDownloadProgress: (callback: (progress: { percent: number; bytesPerSecond: number; total: number; transferred: number }) => void) => {
    const listener = (_event: unknown, progress: { percent: number; bytesPerSecond: number; total: number; transferred: number }) => callback(progress);
    ipcRenderer.on('download-progress', listener);
    return () => ipcRenderer.removeListener('download-progress', listener);
  },
  onUpdateNotAvailable: (callback: (info: any) => void) => {
    const listener = (_event: unknown, info: any) => callback(info);
    ipcRenderer.on('update-not-available', listener);
    return () => ipcRenderer.removeListener('update-not-available', listener);
  },
});

contextBridge.exposeInMainWorld('notesAPI', {
  readDir: () => ipcRenderer.invoke('notes:read-dir'),
  readFile: (path: string) => ipcRenderer.invoke('notes:read-file', path),
  writeFile: (path: string, content: string) => ipcRenderer.invoke('notes:write-file', path, content),
  create: (path: string, type: 'file' | 'directory') => ipcRenderer.invoke('notes:create', path, type),
  rename: (oldPath: string, newPath: string) => ipcRenderer.invoke('notes:rename', oldPath, newPath),
  delete: (path: string) => ipcRenderer.invoke('notes:delete', path),
  move: (sourcePath: string, targetPath: string) => ipcRenderer.invoke('notes:move', sourcePath, targetPath),
  reveal: (path: string) => ipcRenderer.invoke('notes:reveal', path),
  openPath: (path: string) => ipcRenderer.invoke('notes:open-path', path),
  importMarkdown: (sourcePath: string, targetDir?: string) => ipcRenderer.invoke('notes:import', sourcePath, targetDir),
  getRoot: () => ipcRenderer.invoke('notes:get-root'),
  setRoot: (path: string) => ipcRenderer.invoke('notes:set-root', path),
  exportPDF: (options: { filePath: string }) => ipcRenderer.invoke('notes:export-pdf', options),
  search: (query: string, options?: { limit?: number }) => ipcRenderer.invoke('notes:search', query, options),
});

contextBridge.exposeInMainWorld('journalLibraryAPI', {
  readDir: () => ipcRenderer.invoke('journal-library:read-dir'),
  readFile: (path: string) => ipcRenderer.invoke('journal-library:read-file', path),
  writeFile: (path: string, content: string) => ipcRenderer.invoke('journal-library:write-file', path, content),
  search: (query: string, options?: { limit?: number }) => ipcRenderer.invoke('journal-library:search', query, options),
  getRoot: () => ipcRenderer.invoke('journal-library:get-root'),
  openRoot: () => ipcRenderer.invoke('journal-library:open-root'),
  openPath: (path: string) => ipcRenderer.invoke('journal-library:open-path', path),
  reveal: (path: string) => ipcRenderer.invoke('journal-library:reveal', path),
  upsertEntry: (payload: { date: string; lifeLog: string; tomorrowPlan?: string; showInLibrary?: boolean }) =>
    ipcRenderer.invoke('journal-library:upsert-entry', payload),
});

if (new URLSearchParams(window.location.search).get('notes-export') === '1') {
  contextBridge.exposeInMainWorld('notesExportInternal', {
    notifyReady: () => ipcRenderer.send('notes:export-view-ready'),
  });
}
