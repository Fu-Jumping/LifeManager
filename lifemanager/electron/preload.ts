// electron/preload.ts
import { contextBridge, ipcRenderer, webUtils } from 'electron';

contextBridge.exposeInMainWorld('electronAPI', {
  dbRead: () => ipcRenderer.invoke('db:read'),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  dbWrite: (data: any) => ipcRenderer.invoke('db:write', data),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  dbUpdate: (key: string, value: any) => ipcRenderer.invoke('db:update', key, value),
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
  onZoomChanged: (callback: (payload: { factor: number; percent: number }) => void) => {
    const listener = (_event: unknown, payload: { factor: number; percent: number }) => callback(payload);
    ipcRenderer.on('lifemanager:zoom-changed', listener);
    return () => ipcRenderer.removeListener('lifemanager:zoom-changed', listener);
  },
});
