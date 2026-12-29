// src/global.d.ts
// 渲染进程全局桥接声明：统一从 src/types/electronApi.ts 单一类型真源消费。
import type { DBData } from './types';
import type {
  CheckForUpdatesResult,
  DBGenerationSnapshot,
  DBUpdateOptions,
  DBWriteConflictMode,
  DBWriteOptions,
  ElectronAPI,
  ElectronUpdateInfo,
  ExportArtifactActionResult,
  ExternalAgentApproveDeferredWriteResult,
  ExternalAgentBatchOperationResult,
  ExternalAgentClientConfigOptions,
  ExternalAgentFlushFocusTrayResult,
  ExternalAgentForceAbortResult,
  ExternalAgentRotateClientTokenResult,
  FileNode,
  FocusFloatingElectronAPI,
  FocusLockOverlayElectronAPI,
  FocusLogMutateRequest,
  FocusLogMutateResult,
  FocusLogWriteOptions,
  FocusPersistErrorPayload,
  FocusSessionIdlePreview,
  JournalLibraryAPI,
  JournalMetaEntry,
  JournalUpsertPayload,
  JournalWriteConflict,
  JournalWriteOptions,
  MediaGrantEntry,
  MediaGrantsSnapshot,
  NoteMetaEntry,
  NoteSearchResult,
  NoteWriteConflict,
  NoteWriteOptions,
  NotesAPI,
  NotesExportElectronAPI,
  NotesLibraryMeta,
  NotesLibraryMetaWritePayload,
  QuitAndInstallReason,
  QuitAndInstallResult,
  SaveManagedMediaFileInput,
  SaveManagedMediaFileResult,
  SummaryExportInternalAPI,
  SummaryExportRenderJob,
  UpdateCheckErrorCode,
} from './types/electronApi';

export type {
  CheckForUpdatesResult,
  DBGenerationSnapshot,
  DBUpdateOptions,
  DBWriteConflictMode,
  DBWriteOptions,
  ElectronAPI,
  ElectronUpdateInfo,
  ExportArtifactActionResult,
  ExternalAgentApproveDeferredWriteResult,
  ExternalAgentBatchOperationResult,
  ExternalAgentClientConfigOptions,
  ExternalAgentFlushFocusTrayResult,
  ExternalAgentForceAbortResult,
  ExternalAgentRotateClientTokenResult,
  FileNode,
  FocusFloatingElectronAPI,
  FocusLockOverlayElectronAPI,
  FocusLogMutateRequest,
  FocusLogMutateResult,
  FocusLogWriteOptions,
  FocusPersistErrorPayload,
  FocusSessionIdlePreview,
  JournalLibraryAPI,
  JournalMetaEntry,
  JournalUpsertPayload,
  JournalWriteConflict,
  JournalWriteOptions,
  MediaGrantEntry,
  MediaGrantsSnapshot,
  NoteMetaEntry,
  NoteSearchResult,
  NoteWriteConflict,
  NoteWriteOptions,
  NotesAPI,
  NotesExportElectronAPI,
  NotesLibraryMeta,
  NotesLibraryMetaWritePayload,
  QuitAndInstallReason,
  QuitAndInstallResult,
  SaveManagedMediaFileInput,
  SaveManagedMediaFileResult,
  SummaryExportInternalAPI,
  SummaryExportRenderJob,
  UpdateCheckErrorCode,
};

declare module '*.ico' {
  const src: string;
  export default src;
}

declare module '*.png' {
  const src: string;
  export default src;
}

declare module '*.svg' {
  const src: string;
  export default src;
}

declare module '*.webp' {
  const src: string;
  export default src;
}

declare module '*.css?raw' {
  const source: string;
  export default source;
}

declare module '*.tsx?raw' {
  const source: string;
  export default source;
}

declare global {
  interface Window {
    electronAPI: ElectronAPI;
    notesAPI: NotesAPI;
    journalLibraryAPI?: JournalLibraryAPI;
    notesExportInternal?: {
      notifyReady: () => void;
      notifyError?: (message?: string) => void;
    };
    summaryExportInternal?: SummaryExportInternalAPI;
    __lmRawDbSnapshotPromise?: Promise<DBData>;
    __LM_STARTUP_TRACE__?: boolean;
  }
}
