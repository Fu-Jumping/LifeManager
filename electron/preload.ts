// electron/preload.ts
import { contextBridge, ipcRenderer, webUtils } from 'electron';

contextBridge.exposeInMainWorld('electronAPI', {
  dbRead: () => ipcRenderer.invoke('db:read'),
  dbWrite: (data: any) => ipcRenderer.invoke('db:write', data),
  dbUpdate: (key: string, value: any) => ipcRenderer.invoke('db:update', key, value),
  dbClearAll: (opts?: { keepSettings?: boolean }) => ipcRenderer.invoke('db:clear-all', opts),
  selectMedia: (opts: { kind?: 'background' | 'audio'; mode?: 'files' | 'folder'; defaultPath?: string }) => ipcRenderer.invoke('media:select', opts),
  saveImage: (data: string, fileName: string) => ipcRenderer.invoke('dialog:save-image', { data, fileName }),
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
  minimize: () => ipcRenderer.send('window-control:minimize'),
  toggleMaximize: () => ipcRenderer.send('window-control:toggle-maximize'),
  close: () => ipcRenderer.send('window-control:close'),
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
});
