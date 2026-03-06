// src/global.d.ts
import { DBData } from './types';

export {};

declare module '*.ico' {
  const src: string;
  export default src;
}

declare global {
  interface Window {
    electronAPI: {
      dbRead: () => Promise<DBData>;
      dbWrite: (data: Partial<DBData>) => Promise<DBData>;
      dbUpdate: (key: keyof DBData, value: any) => Promise<DBData>;
      dbClearAll?: (opts?: { keepSettings?: boolean }) => Promise<DBData>;
      getAppVersion?: () => Promise<string>;
      selectMedia?: (opts: { kind?: 'background' | 'audio'; mode?: 'files' | 'folder'; defaultPath?: string }) => Promise<{ canceled: boolean; filePaths: string[]; baseDir: string | null }>;
      saveImage?: (data: string, fileName: string, defaultPath?: string) => Promise<{ canceled: boolean; filePath?: string; error?: string; normalizedDir?: string }>;
      getPathForFile: (file: File) => string;
      // Window controls
      minimize: () => void;
      toggleMaximize: () => void;
      close: () => void;
      onMaximizedChange: (callback: (isMaximized: boolean) => void) => (() => void);
      onZoomChanged?: (callback: (payload: { factor: number; percent: number }) => void) => (() => void) | void;
      // Auto Update
      checkForUpdates: () => Promise<any>;
      quitAndInstall: () => Promise<void>;
      onUpdateAvailable: (callback: (info: any) => void) => (() => void);
      onUpdateNotAvailable?: (callback: (info: any) => void) => (() => void);
      onUpdateDownloaded: (callback: (info: any) => void) => (() => void);
      onUpdateError: (callback: (err: string) => void) => (() => void);
      onDownloadProgress?: (callback: (progress: { percent: number; bytesPerSecond: number; total: number; transferred: number }) => void) => (() => void);
    };
  }
}
