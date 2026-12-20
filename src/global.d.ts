// src/global.d.ts
import type {
  DBData,
  DailyJournal,
  FocusFloatingDebugSnapshot,
  FocusFloatingDisplaySettings,
  FocusFloatingWindowDelta,
  FocusFloatingWindowResizeDelta,
} from './types';
import type {
  BackupExportResult,
  BackupInspectionResult,
  BackupRendererPrefs,
  BackupRestoreResult,
} from './types/backup';
import type {
  AIModelDiscoveryInput,
  AIModelDiscoveryResult,
  AIConnectionValidationInput,
  AIConnectionValidationResult,
  AISecretStatus,
  AISecretValueSnapshot,
} from './shared/ai/providerTypes';
import type {
  AIAssistantCitation,
  AIAssistantCoachInput,
  AIAssistantCoachResponse,
  AIAssistantParseErrorCode,
  AIAssistantParseInput,
  AIAssistantParseResult,
  AIFreeformChatInput,
  AIRecallAnswerInput,
  AIRecallAnswerResponse,
  AIFreeformChatResponse,
  AIReflectionLetterInput,
  AIReflectionLetterResponse,
} from './types/ai';
import type { StartupSnapshot, StartupThemeSnapshot } from './types';
import type {
  FocusSessionMode,
  FocusSessionSelection,
  FocusSessionSnapshot,
  FocusSessionStartInput,
  FocusSessionStopOptions,
} from './shared/focusSessionTypes';
import type {
  ChatCollectionMutateResult,
  ChatCollectionMutation,
  ChatCollectionReadRequest,
  ChatCollectionReadResult,
} from './shared/ai/chatCollections';
import type {
  BatchUndoRecord,
  BridgeClientPolicy,
  BridgeScope,
  DirtyRendererStateReport,
  ExternalAgentLeaseState,
  ExternalBridgeStatusSnapshot,
  ExternalClientId,
  FocusDeferralItem,
  GeneratedClientConfigSnippet,
  McpToolDomainGroup,
} from './shared/externalAgentTypes';

export {};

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

export interface FileNode {
  key: string;
  title: string;
  isLeaf: boolean;
  children?: FileNode[];
  type: 'file' | 'directory';
  mtimeMs?: number;
}

export interface NoteSearchResult {
  path: string;
  title: string;
  relativePath: string;
  matchType: 'title' | 'content';
  excerpt: string;
}

export interface NoteMetaEntry {
  tags: string[];
  starred?: boolean;
}

export interface NotesLibraryMeta {
  version: 1;
  docs: Record<string, NoteMetaEntry>;
}

export interface NotesAPI {
  readDir: () => Promise<{ success: boolean; rootPath?: string; data?: FileNode[]; error?: string; code?: string }>;
  readFile: (path: string) => Promise<{ success: boolean; content?: string; error?: string; code?: string }>;
  writeFile: (path: string, content: string) => Promise<{ success: boolean; error?: string; code?: string }>;
  create: (path: string, type: 'file' | 'directory') => Promise<{ success: boolean; error?: string; code?: string }>;
  rename: (oldPath: string, newPath: string) => Promise<{ success: boolean; error?: string; code?: string }>;
  delete: (path: string) => Promise<{ success: boolean; error?: string; code?: string }>;
  move: (sourcePath: string, targetPath: string) => Promise<{ success: boolean; error?: string; code?: string }>;
  reveal: (path: string) => Promise<{ success: boolean; error?: string; code?: string }>;
  openPath: (path: string) => Promise<{ success: boolean; error?: string; code?: string }>;
  importMarkdown: (sourcePath: string, targetDir?: string) => Promise<{ success: boolean; importedPath?: string; error?: string; code?: string }>;
  getRoot: () => Promise<string>;
  setRoot: (path: string) => Promise<{ success: boolean; rootPath?: string; error?: string; code?: string }>;
  exportPDF: (options: { filePath: string }) => Promise<{ success: boolean; canceled?: boolean; filePath?: string; error?: string; code?: string }>;
  search: (query: string, options?: { limit?: number }) => Promise<{ success: boolean; results?: NoteSearchResult[]; error?: string; code?: string }>;
  readMeta: () => Promise<{ success: boolean; meta?: NotesLibraryMeta; error?: string; code?: string }>;
  writeMeta: (meta: NotesLibraryMeta) => Promise<{ success: boolean; error?: string; code?: string }>;
  onChanged?: (callback: () => void) => (() => void);
}

export interface FocusSessionIdlePreview {
  mode?: FocusSessionMode;
  customMinutes?: number;
  initialTimeSeconds?: number;
  remainingSeconds?: number;
  selection?: FocusSessionSelection;
}

export interface JournalUpsertPayload {
  date: string;
  lifeLog: string;
  showInLibrary?: boolean;
  mood?: string;
  starred?: boolean;
  createIfMissing?: boolean;
}

export interface JournalMetaEntry {
  mood?: string;
  starred?: boolean;
  updatedAt?: string;
}

export interface JournalLibraryAPI {
  readDir: () => Promise<{ success: boolean; rootPath?: string; data?: FileNode[]; todayDate?: string; error?: string; code?: string }>;
  readFile: (path: string) => Promise<{ success: boolean; content?: string; error?: string; code?: string }>;
  writeFile: (path: string, content: string) => Promise<{ success: boolean; updatedAt?: string; error?: string; code?: string }>;
  search: (query: string, options?: { limit?: number }) => Promise<{ success: boolean; results?: NoteSearchResult[]; error?: string; code?: string }>;
  getRoot: () => Promise<string>;
  openRoot: () => Promise<{ success: boolean; error?: string; code?: string }>;
  openPath: (path: string) => Promise<{ success: boolean; error?: string; code?: string }>;
  reveal: (path: string) => Promise<{ success: boolean; error?: string; code?: string }>;
  upsertEntry: (payload: JournalUpsertPayload) => Promise<{
    success: boolean;
    journal?: DailyJournal;
    filePath?: string;
    journals?: Record<string, DailyJournal>;
    error?: string;
    code?: string;
  }>;
  getMeta: () => Promise<{ success: boolean; meta?: Record<string, JournalMetaEntry>; error?: string; code?: string }>;
  updateMeta: (payload: { date: string; mood?: string; starred?: boolean }) => Promise<{ success: boolean; journal?: DailyJournal; updatedAt?: string; error?: string; code?: string }>;
  onChanged?: (callback: () => void) => (() => void);
}

export interface ExternalAgentClientConfigOptions {
  clientId: ExternalClientId;
  transport?: 'stdio' | 'http';
  scopePreset?: BridgeScope;
  group?: McpToolDomainGroup;
  bridgeUrl?: string;
  bearerToken?: string;
}

export interface ExternalAgentForceAbortResult {
  ok: boolean;
  restored: boolean;
  batchId?: string | null;
  errorMessage?: string;
}

export interface ExternalAgentBatchOperationResult {
  ok: boolean;
  batchId: string;
  record?: BatchUndoRecord;
  errorCode?: string;
  errorMessage?: string;
}

export interface ExternalAgentApproveDeferredWriteResult extends ExternalAgentBatchOperationResult {
  leaseState?: ExternalAgentLeaseState;
}

export interface ExternalAgentFlushFocusTrayResult {
  flushedCount: number;
  failedCount: number;
  remainingItems: FocusDeferralItem[];
  errors: Array<{ itemId: string; error: string }>;
}

declare global {
  interface Window {
    electronAPI: {
      dbRead: () => Promise<DBData>;
      dbWrite: (data: Partial<DBData>) => Promise<DBData>;
      dbUpdate: (key: keyof DBData, value: any) => Promise<DBData>;
      dbChatRead?: <T extends ChatCollectionReadRequest>(
        request: T,
      ) => Promise<ChatCollectionReadResult<T>>;
      dbChatMutate?: (
        mutation: ChatCollectionMutation,
      ) => Promise<ChatCollectionMutateResult>;
      dbSubscribeUpdated?: (
        callback: <K extends keyof DBData>(payload: { key: K; value: DBData[K] }) => void,
      ) => (() => void);
      onPowerResume?: (callback: () => void) => (() => void);
      dbReplaceAll?: (snapshot: Partial<DBData>) => Promise<DBData>;
      dbClearAll?: (opts?: { keepSettings?: boolean }) => Promise<DBData>;
      backupExportPackage?: (options?: {
        defaultDir?: string;
        rendererPrefs?: BackupRendererPrefs;
      }) => Promise<BackupExportResult>;
      backupExportJson?: (options?: { defaultDir?: string }) => Promise<BackupExportResult>;
      backupPickAndInspect?: () => Promise<BackupInspectionResult | null>;
      backupRestorePackage?: (payload: { filePath: string }) => Promise<BackupRestoreResult>;
      aiSecretReadStatus?: () => Promise<AISecretStatus>;
      aiSecretRead?: () => Promise<AISecretValueSnapshot>;
      aiSecretSave?: (apiKey: string) => Promise<AISecretStatus>;
      aiSecretClear?: () => Promise<AISecretStatus>;
      aiValidateConnection?: (
        input: AIConnectionValidationInput,
      ) => Promise<AIConnectionValidationResult>;
      aiListModels?: (
        input: AIModelDiscoveryInput,
      ) => Promise<AIModelDiscoveryResult>;
      aiParseInput?: (
        input: AIAssistantParseInput,
        runId?: string,
      ) => Promise<AIAssistantParseResult>;
      aiCoach?: (
        input: AIAssistantCoachInput,
        runId?: string,
      ) => Promise<AIAssistantCoachResponse>;
      aiFreeformChat?: (
        input: AIFreeformChatInput,
        runId?: string,
      ) => Promise<AIFreeformChatResponse>;
      aiRecallAnswer?: (
        input: AIRecallAnswerInput,
        runId?: string,
      ) => Promise<AIRecallAnswerResponse>;
      aiGenerateReflectionLetter?: (
        input: AIReflectionLetterInput,
        runId?: string,
      ) => Promise<AIReflectionLetterResponse>;
      aiCancelRun?: (runId: string) => Promise<boolean>;
      aiWebSearch?: (
        input: { query: string; runId?: string },
        runId?: string,
      ) => Promise<{
        ok: boolean;
        status: 'searched' | 'disabled' | 'unavailable' | 'error' | 'cancelled';
        message?: string;
        answer: string;
        citations: AIAssistantCitation[];
        error?: {
          code: AIAssistantParseErrorCode;
          retryable: boolean;
          message: string;
        } | null;
      }>;
      getStartupThemeSnapshot?: () => StartupThemeSnapshot | null;
      getStartupSnapshot?: () => StartupSnapshot | null;
      getAppVersion?: () => Promise<string>;
      selectDirectory?: (opts?: { defaultPath?: string; title?: string }) => Promise<{ canceled: boolean; dirPath: string | null; filePaths: string[]; baseDir: string | null }>;
      selectMedia?: (opts: { kind?: 'background' | 'audio'; mode?: 'files' | 'folder'; defaultPath?: string }) => Promise<{ canceled: boolean; filePaths: string[]; baseDir: string | null }>;
      authorizeMediaPaths?: (filePaths: string[]) => Promise<string[]>;
      saveImage?: (data: string, fileName: string, defaultPath?: string) => Promise<{ canceled: boolean; filePath?: string; error?: string; normalizedDir?: string }>;
      getPathForFile: (file: File) => string;
      // Window controls
      minimize: () => void;
      toggleMaximize: () => void;
      setWindowFullscreen?: (enabled: boolean) => Promise<boolean>;
      close: () => void;
      focusSessionGetSnapshot?: () => Promise<FocusSessionSnapshot | null>;
      focusSessionSetIdlePreview?: (preview: FocusSessionIdlePreview) => Promise<FocusSessionSnapshot | null>;
      focusSessionSubscribe?: (callback: (snapshot: FocusSessionSnapshot) => void) => (() => void);
      focusSessionOnCompleted?: (callback: (snapshot: FocusSessionSnapshot) => void) => (() => void);
      focusSessionOnPhaseChanged?: (callback: (snapshot: FocusSessionSnapshot) => void) => (() => void);
      focusSessionStart?: (input: FocusSessionStartInput) => Promise<FocusSessionSnapshot>;
      focusSessionPause?: () => Promise<FocusSessionSnapshot>;
      focusSessionResume?: () => Promise<FocusSessionSnapshot>;
      focusSessionStop?: (options: FocusSessionStopOptions) => Promise<FocusSessionSnapshot>;
      focusFloatingShow?: () => Promise<boolean>;
      focusFloatingHide?: () => Promise<boolean>;
      focusFloatingToggle?: () => Promise<boolean>;
      focusFloatingRevealMain?: () => Promise<boolean>;
      focusFloatingGetDisplaySettings?: () => Promise<FocusFloatingDisplaySettings>;
      focusFloatingGetDebugSnapshot?: () => Promise<FocusFloatingDebugSnapshot>;
      focusFloatingUpdateDisplaySettings?: (
        patch: Partial<FocusFloatingDisplaySettings>,
      ) => Promise<FocusFloatingDisplaySettings>;
      focusFloatingMoveByDelta?: (
        delta: FocusFloatingWindowDelta,
      ) => Promise<boolean>;
      focusFloatingResizeByDelta?: (
        delta: FocusFloatingWindowResizeDelta,
      ) => Promise<boolean>;
      focusFloatingSubscribeDisplaySettings?: (
        callback: (settings: FocusFloatingDisplaySettings) => void,
      ) => (() => void);
      syncFocusReminderState?: (payload: {
        enabled: boolean;
        intervalMinutes: number;
        isRunning: boolean;
        startedAtMs: number | null;
        elapsedMs: number;
        pageVisible: boolean;
      }) => void;
      onMaximizedChange: (callback: (isMaximized: boolean) => void) => (() => void);
      getZoomFactor?: () => Promise<number>;
      setZoomFactor?: (factor: number, options?: { silent?: boolean }) => Promise<number>;
      onZoomChanged?: (callback: (payload: { factor: number; percent: number; silent?: boolean }) => void) => (() => void) | void;
      onOpenPage?: (callback: (page: 'daily-summary' | 'focus-timer') => void) => (() => void) | void;
      externalAgentGetStatus?: () => Promise<ExternalBridgeStatusSnapshot>;
      externalAgentGetLeaseState?: () => Promise<ExternalAgentLeaseState>;
      externalAgentForceAbortLease?: () => Promise<ExternalAgentForceAbortResult>;
      externalAgentReportDirtyState?: (report: DirtyRendererStateReport) => Promise<void>;
      externalAgentApproveDeferredWrite?: (
        approve: boolean,
      ) => Promise<ExternalAgentApproveDeferredWriteResult>;
      externalAgentGenerateClientConfig?: (
        options: ExternalAgentClientConfigOptions,
      ) => Promise<GeneratedClientConfigSnippet>;
      externalAgentListAuditBatches?: (limit?: number) => Promise<BatchUndoRecord[]>;
      externalAgentUndoBatch?: (batchId: string) => Promise<ExternalAgentBatchOperationResult>;
      externalAgentUpdateClientPolicy?: (
        clientId: ExternalClientId,
        patch: Partial<Pick<BridgeClientPolicy, 'enabled' | 'scope' | 'allowedGroups'>>,
      ) => Promise<BridgeClientPolicy>;
      externalAgentFlushFocusTray?: () => Promise<ExternalAgentFlushFocusTrayResult>;
      externalAgentSubscribeLeaseState?: (
        listener: (state: ExternalAgentLeaseState) => void,
      ) => (() => void);
      externalAgentSubscribeHubUpdated?: (listener: () => void) => (() => void);
      // Auto Update
      checkForUpdates: () => Promise<any>;
      quitAndInstall: () => Promise<void>;
      onUpdateAvailable: (callback: (info: any) => void) => (() => void);
      onUpdateNotAvailable?: (callback: (info: any) => void) => (() => void);
      onUpdateDownloaded: (callback: (info: any) => void) => (() => void);
      onUpdateError: (callback: (err: string) => void) => (() => void);
      onDownloadProgress?: (callback: (progress: { percent: number; bytesPerSecond: number; total: number; transferred: number }) => void) => (() => void);
    };
    notesAPI: NotesAPI;
    journalLibraryAPI?: JournalLibraryAPI;
    notesExportInternal?: {
      notifyReady: () => void;
      notifyError?: (message?: string) => void;
    };
    __lmRawDbSnapshotPromise?: Promise<DBData>;
    __LM_STARTUP_TRACE__?: boolean;
  }
}
