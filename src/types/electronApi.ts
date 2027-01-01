// src/types/electronApi.ts
// 桌面端 Electron 预加载桥接与渲染进程全局声明的唯一类型真源。
// 注意：严禁从 electron/* 导入任何类型，确保渲染进程与主进程双向编译干净解耦。

import type {
  DBData,
  DailyJournal,
  FocusFloatingDebugSnapshot,
  FocusFloatingDisplaySettings,
  FocusFloatingWindowDelta,
  FocusFloatingWindowResizeDelta,
  FocusLog,
  ResolvedColorMode,
  ResolvedThemeMode,
  StartupSnapshot,
  StartupThemeSnapshot,
} from './index';
import type {
  SummaryExportPayload,
  SummaryExportTemplate,
} from '../shared/summaryAggregation';

export type TempColorModeOverridePayload = {
  colorMode: ResolvedColorMode;
  pref: 'schedule' | 'system';
} | null;
import type {
  BackupExportResult,
  BackupInspectionResult,
  BackupRendererPrefs,
  BackupRestoreResult,
} from './backup';
import type {
  AIModelDiscoveryInput,
  AIModelDiscoveryResult,
  AIConnectionValidationInput,
  AIConnectionValidationResult,
  AISecretEndpointBinding,
  AISecretStatus,
} from '../shared/ai/providerTypes';
import type {
  AgentListPendingOptions,
  AgentPendingRunSummary,
  AgentRefreshPendingInput,
  AgentRefreshPendingResult,
  AgentRejectInput,
  AgentRejectResult,
  AgentResumeInput,
  AgentRunInput,
  AgentRunResult,
  AgentUndoInput,
  AgentUndoResult,
} from './aiAgent';
import type {
  AgentMemoryCenterSnapshot,
  MemoryConsolidateRequest,
  MemoryConsolidationResult,
  MemoryForgetResult,
  MemoryItemForgetRequest,
  MemoryItemMutationResult,
  MemoryItemRestoreRequest,
  MemoryItemUpdateRequest,
  MemoryRestoreResult,
  MemorySnapshotQueryInput,
  ProfileFieldMutationResult,
  ProfileFieldUpsertRequest,
  ProfileProposalResolveResultView,
  ProfileResolveProposalRequest,
  ProfileSetLockRequest,
} from './aiMemory';
import type {
  AIChatStreamEvent,
  AIWebSearchSettingsConfig,
} from './aiStream';
import type {
  FocusActiveSegment,
  FocusSessionMode,
  FocusSessionSelection,
  FocusSessionSnapshot,
  FocusSessionStartInput,
  FocusSessionStopOptions,
} from '../shared/focusSessionTypes';
import type {
  FocusLockEarlyExitEntry,
  FocusLockEmergencyUnlockMode,
  FocusLockExtensionExportResult,
  FocusLockExtensionPairingInfo,
  FocusLockMode,
  FocusLockRecoveryNotice,
  FocusLockSnapshot,
  FocusLockUnlockChallenge,
  FocusLockUnlockRequest,
  FocusLockUnlockResult,
} from '../shared/focusLockTypes';
import type {
  ChatCollectionMutateResult,
  ChatCollectionMutation,
  ChatCollectionReadRequest,
  ChatCollectionReadResult,
} from '../shared/ai/chatCollections';
import type {
  BatchUndoRecord,
  BridgeClientPolicy,
  BridgeScope,
  DirtyRendererStateReport,
  ExternalAgentDiagnosticsResult,
  ExternalAgentLeaseState,
  ExternalBridgeStatusSnapshot,
  ExternalClientConfigTargetId,
  ExternalClientDetectedTarget,
  ExternalClientId,
  ExternalClientInstallPlan,
  ExternalClientInstallResult,
  FocusDeferralItem,
  GeneratedClientConfigSnippet,
  McpToolDomainGroup,
} from '../shared/externalAgentTypes';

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
  expectedRootPath?: string;
  merge?: boolean;
}

export interface NotesLibraryMetaWritePayload {
  version: 1;
  docs: Record<string, NoteMetaEntry | null>;
  expectedRootPath?: string;
  merge?: boolean;
}

export interface NoteWriteConflict {
  kind: 'external-modified';
  filePath: string;
  backupPath?: string;
  diskContent: string;
  diskSha256: string;
  diskMtimeMs?: number;
  detectedAt: string;
}

export interface NotesChangedEventPayload {
  forceReload?: boolean;
  reason?: string;
}

export interface NoteWriteOptions {
  expectedSha256?: string;
  expectedMtimeMs?: number;
  forceOverwrite?: boolean;
}

export interface NotesAPI {
  readDir: () => Promise<{ success: boolean; rootPath?: string; data?: FileNode[]; error?: string; code?: string }>;
  readFile: (path: string) => Promise<{ success: boolean; content?: string; mtimeMs?: number; sha256?: string; rootPath?: string; error?: string; code?: string }>;
  writeFile: (path: string, content: string, options?: NoteWriteOptions) => Promise<{ success: boolean; mtimeMs?: number; sha256?: string; conflict?: NoteWriteConflict; error?: string; code?: string }>;
  create: (path: string, type: 'file' | 'directory') => Promise<{ success: boolean; error?: string; code?: string }>;
  rename: (oldPath: string, newPath: string) => Promise<{ success: boolean; warning?: string; error?: string; code?: string }>;
  delete: (path: string) => Promise<{ success: boolean; undoToken?: string; error?: string; code?: string }>;
  undoDelete: (undoToken: string) => Promise<{ success: boolean; restoredPath?: string; restoredCount?: number; warning?: string; error?: string; code?: string }>;
  deleteFolderKeepNotes: (folderPath: string) => Promise<{ success: boolean; movedCount?: number; undoToken?: string; warning?: string; error?: string; code?: string }>;
  duplicate: (filePath: string) => Promise<{ success: boolean; duplicatedPath?: string; error?: string; code?: string }>;
  exportMarkdown: (filePath: string, defaultFileName?: string) => Promise<{ success: boolean; savedPath?: string; canceled?: boolean; error?: string; code?: string }>;
  importFolder: (sourceDir: string, targetDir?: string) => Promise<{ success: boolean; importedCount?: number; skippedCount?: number; importedPaths?: string[]; error?: string; code?: string }>;
  move: (sourcePath: string, targetPath: string) => Promise<{ success: boolean; warning?: string; error?: string; code?: string }>;
  reveal: (path: string) => Promise<{ success: boolean; error?: string; code?: string }>;
  openPath: (path: string) => Promise<{ success: boolean; error?: string; code?: string }>;
  importMarkdown: (sourcePath: string, targetDir?: string) => Promise<{ success: boolean; importedPath?: string; error?: string; code?: string }>;
  getRoot: () => Promise<string>;
  setRoot: (path: string) => Promise<{ success: boolean; rootPath?: string; error?: string; code?: string }>;
  exportPDF: (options: { filePath: string }) => Promise<{ success: boolean; canceled?: boolean; filePath?: string; error?: string; code?: string }>;
  saveImageAsset?: (payload: { noteFilePath: string; bytes: Uint8Array | ArrayBuffer }) => Promise<{ success: boolean; relativePath?: string; filePath?: string; error?: string; code?: string }>;
  search: (query: string, options?: { limit?: number }) => Promise<{ success: boolean; results?: NoteSearchResult[]; error?: string; code?: string }>;
  readMeta: () => Promise<{ success: boolean; meta?: NotesLibraryMeta; warning?: string; corruptBackupPath?: string; error?: string; code?: string }>;
  writeMeta: (meta: NotesLibraryMeta | NotesLibraryMetaWritePayload, expectedRootPath?: string) => Promise<{ success: boolean; error?: string; code?: string }>;
  onChanged?: (callback: (payload?: NotesChangedEventPayload) => void) => (() => void);
}

export interface FocusSessionIdlePreview {
  mode?: FocusSessionMode;
  customMinutes?: number;
  initialTimeSeconds?: number;
  remainingSeconds?: number;
  selection?: FocusSessionSelection;
}

export interface JournalWriteConflict {
  kind: 'concurrent-edit';
  date: string;
  filePath?: string;
  backupPath?: string;
  latestContent: string;
  latestUpdatedAt?: string;
  latestSha256: string;
  detectedAt: string;
}

export interface JournalWriteOptions {
  expectedUpdatedAt?: string;
  expectedSha256?: string;
  expectedBaseLifeLog?: string;
  forceOverwrite?: boolean;
}

export interface JournalUpsertPayload {
  date: string;
  lifeLog: string;
  showInLibrary?: boolean;
  mood?: string;
  starred?: boolean;
  createIfMissing?: boolean;
  expectedUpdatedAt?: string;
  expectedSha256?: string;
  expectedBaseLifeLog?: string;
  forceOverwrite?: boolean;
}

export interface JournalMetaEntry {
  mood?: string;
  starred?: boolean;
  updatedAt?: string;
}

export interface JournalLibraryAPI {
  readDir: () => Promise<{ success: boolean; rootPath?: string; data?: FileNode[]; todayDate?: string; conflicts?: unknown[]; error?: string; code?: string }>;
  readFile: (path: string) => Promise<{ success: boolean; content?: string; updatedAt?: string; sha256?: string; conflict?: unknown; error?: string; code?: string }>;
  writeFile: (path: string, content: string, options?: JournalWriteOptions) => Promise<{
    success: boolean;
    updatedAt?: string;
    sha256?: string;
    conflict?: unknown;
    writeConflict?: JournalWriteConflict;
    error?: string;
    code?: string;
  }>;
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
    sha256?: string;
    conflict?: unknown;
    writeConflict?: JournalWriteConflict;
    error?: string;
    code?: string;
  }>;
  saveConflictBackup?: (payload: { date: string; content: string; label?: string }) => Promise<{
    success: boolean;
    backupPath?: string;
    error?: string;
    code?: string;
  }>;
  getMeta: () => Promise<{ success: boolean; meta?: Record<string, JournalMetaEntry>; error?: string; code?: string }>;
  updateMeta: (payload: { date: string; mood?: string; starred?: boolean }) => Promise<{ success: boolean; journal?: DailyJournal; updatedAt?: string; error?: string; code?: string }>;
  onChanged?: (callback: (payload?: NotesChangedEventPayload) => void) => (() => void);
  onMirrorConflicts?: (callback: (conflicts: unknown[]) => void) => (() => void);
}

export interface ExternalAgentClientConfigOptions {
  clientId: ExternalClientId;
  transport?: 'stdio' | 'http';
  scopePreset?: BridgeScope;
  allowExport?: boolean;
  group?: McpToolDomainGroup;
  bridgeUrl?: string;
  bearerToken?: string;
}

export interface ExportArtifactActionResult {
  ok: boolean;
  errorCode?: string;
  errorMessage?: string;
}

export interface SummaryExportRenderJob {
  jobId: string;
  template: SummaryExportTemplate;
  payload: SummaryExportPayload;
  theme: ResolvedThemeMode;
  colorMode: ResolvedColorMode;
  localOnly: boolean;
}

export interface SummaryExportInternalAPI {
  getJobPayload: (jobId: string) => Promise<SummaryExportRenderJob>;
  submitResult: (payload: {
    jobId: string;
    dataUrl: string;
    width: number;
    height: number;
    thumbnailDataUrl?: string;
  }) => void;
  submitError: (payload: {
    jobId: string;
    errorCode: string;
    errorMessage: string;
  }) => void;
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
  conflict?: boolean;
  errorCode?: string;
  errorMessage?: string;
  warnings?: string[];
}

export interface ExternalAgentRotateClientTokenResult {
  token: string;
  tokenId: string;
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

export interface ElectronUpdateInfo {
  version?: string;
  manualDownloadRequired?: boolean;
  downloadUrl?: string;
  [key: string]: unknown;
}

export type UpdateCheckErrorCode =
  | 'disabled'
  | 'network'
  | 'rate-limit'
  | 'not-found'
  | 'signature'
  | 'timeout'
  | 'server'
  | 'config'
  | 'unknown';

export interface CheckForUpdatesResult {
  ok: boolean;
  disabled?: boolean;
  manualDownloadRequired?: boolean;
  downloadUrl?: string;
  updateInfo?: ElectronUpdateInfo | null;
  errorCode?: UpdateCheckErrorCode;
  error?: string;
}

export type QuitAndInstallReason =
  | 'disabled'
  | 'blockedByFocusLock'
  | 'blockedByBackup'
  | 'notDownloaded'
  | 'manualDownloadRequired'
  | 'error';

export interface QuitAndInstallResult {
  ok: boolean;
  pending?: boolean;
  disabled?: boolean;
  blockedByFocusLock?: boolean;
  blockedByBackup?: boolean;
  notDownloaded?: boolean;
  manualDownloadRequired?: boolean;
  downloadUrl?: string;
  reason?: QuitAndInstallReason;
  error?: string;
}

export type DBWriteConflictMode = 'reject' | 'merge-by-id';

export interface DBUpdateOptions {
  expectedGeneration?: number;
  conflictMode?: DBWriteConflictMode;
}

export interface DBWriteOptions {
  expectedGenerations?: Partial<Record<keyof DBData, number>>;
  conflictMode?: DBWriteConflictMode;
}

export interface DBGenerationSnapshot {
  mainDBGeneration: number;
  collectionGenerations: Partial<Record<keyof DBData, number>>;
}

export interface FocusLogWriteOptions {
  dateKind?: 'physical' | 'logical';
  startAtMs?: number;
  endAtMs?: number;
}

export type FocusLogMutateRequest =
  | {
      action: 'add';
      log: Omit<FocusLog, 'id'> & { segments?: FocusActiveSegment[] };
      options?: FocusLogWriteOptions;
    }
  | {
      action: 'replace';
      recordId: string;
      log: Omit<FocusLog, 'id'>;
      options?: FocusLogWriteOptions;
    }
  | {
      action: 'delete';
      recordId: string;
      scope?: 'single' | 'session';
    }
  | {
      action: 'restore';
      logs: FocusLog[];
    };

export type FocusLogMutateResult =
  | { action: 'add'; ok: true }
  | { action: 'replace'; ok: true; changed: boolean }
  | { action: 'delete'; ok: true }
  | { action: 'restore'; ok: true };

export interface FocusPersistErrorPayload {
  message: string;
  snapshot: FocusSessionSnapshot;
  timestamp: string;
}

export interface SaveManagedMediaFileInput {
  sourcePath: string;
  category: 'diet';
  maxDimension?: number;
  quality?: number;
}

export interface SaveManagedMediaBytesInput {
  bytes: Uint8Array | ArrayBuffer;
  category: 'journal';
}

export interface SaveManagedMediaFileResult {
  filePath: string;
  url?: string;
}

export interface MediaGrantEntry {
  path: string;
  allowSvg?: boolean;
}

export interface MediaGrantsSnapshot {
  version: 2;
  roots: MediaGrantEntry[];
  files: MediaGrantEntry[];
}

export interface NotesExportElectronAPI {
  authorizeMediaPaths: (filePaths: string[]) => Promise<string[]>;
}

export interface FocusLockOverlayElectronAPI {
  getStartupThemeSnapshot: () => StartupThemeSnapshot | null;
  subscribeStartupThemeSnapshot: (
    callback: (snapshot: StartupThemeSnapshot) => void,
  ) => (() => void);
  focusSessionGetSnapshot: () => Promise<FocusSessionSnapshot | null>;
  focusSessionSubscribe: (
    callback: (snapshot: FocusSessionSnapshot) => void,
  ) => (() => void);
  focusLockGetSnapshot: () => Promise<FocusLockSnapshot | null>;
  focusLockSubscribe: (
    callback: (snapshot: FocusLockSnapshot) => void,
  ) => (() => void);
  focusLockDismissBlockedPrompt: () => Promise<FocusLockSnapshot | null>;
  focusLockRevealMain: (options?: { openUnlockModal?: boolean }) => Promise<boolean>;
}

export interface FocusFloatingElectronAPI {
  getStartupThemeSnapshot: () => StartupThemeSnapshot | null;
  getTempColorModeOverride?: () => TempColorModeOverridePayload;
  subscribeTempColorModeOverride?: (
    callback: (override: TempColorModeOverridePayload) => void,
  ) => (() => void);
  dbRead: () => Promise<Pick<DBData, 'settings'>>;
  dbSubscribeUpdated: (
    callback: <K extends keyof DBData>(payload: { key: K; value: DBData[K] }) => void,
  ) => (() => void);
  focusSessionGetSnapshot: () => Promise<FocusSessionSnapshot | null>;
  focusSessionSubscribe: (callback: (snapshot: FocusSessionSnapshot) => void) => (() => void);
  focusSessionOnCompleted: (callback: (snapshot: FocusSessionSnapshot) => void) => (() => void);
  focusSessionOnPhaseChanged: (callback: (snapshot: FocusSessionSnapshot) => void) => (() => void);
  onFocusPersistError: (callback: (payload: FocusPersistErrorPayload) => void) => (() => void);
  focusSessionPause: () => Promise<FocusSessionSnapshot>;
  focusSessionResume: () => Promise<FocusSessionSnapshot>;
  focusSessionSkipBreak: () => Promise<FocusSessionSnapshot>;
  focusSessionStop: (options: FocusSessionStopOptions) => Promise<FocusSessionSnapshot>;
  focusFloatingShow: () => Promise<boolean>;
  focusFloatingHide: () => Promise<boolean>;
  focusFloatingToggle: () => Promise<boolean>;
  focusFloatingRevealMain: () => Promise<boolean>;
  focusFloatingGetDisplaySettings: () => Promise<FocusFloatingDisplaySettings>;
  focusFloatingGetDebugSnapshot?: () => Promise<FocusFloatingDebugSnapshot>;
  focusFloatingUpdateDisplaySettings: (
    patch: Partial<FocusFloatingDisplaySettings>,
  ) => Promise<FocusFloatingDisplaySettings>;
  focusFloatingMoveByDelta: (delta: FocusFloatingWindowDelta) => Promise<boolean>;
  focusFloatingResizeByDelta: (delta: FocusFloatingWindowResizeDelta) => Promise<boolean>;
  focusFloatingSubscribeDisplaySettings: (
    callback: (settings: FocusFloatingDisplaySettings) => void,
  ) => (() => void);
  focusLockGetSnapshot?: () => Promise<FocusLockSnapshot | null>;
  focusLockSubscribe?: (callback: (snapshot: FocusLockSnapshot) => void) => (() => void);
  focusLockRevealMain?: (options?: { openUnlockModal?: boolean }) => Promise<boolean>;
}

export interface MobileLanSyncPairedDevice {
  mobileDeviceId: string;
  mobileDeviceName: string;
  pairedAt: string;
  lastUsedAt: string;
  expiresAt: string;
}

export interface MobileLanSyncReceipt {
  kind: 'pair' | 'delta' | 'notes';
  mobileDeviceId: string;
  mobileDeviceName: string;
  at: string;
  appliedCount?: number;
  pulledCount?: number;
  notesSynced?: number;
  apiKeyTransferred?: boolean;
}

export interface MobileLanSyncPairingView {
  hostUrl: string;
  pairingCode: string;
  qrPayload: string;
  deviceId: string;
  deviceName: string;
  createdAt: string;
  expiresAt: string;
  allowApiKeyTransfer: boolean;
  apiKeyTransferred: boolean;
  failedAttempts: number;
  locked: boolean;
}

export interface MobileLanSyncStatusSnapshot {
  running: boolean;
  host: string | null;
  port: number | null;
  hostUrl: string | null;
  deviceId: string;
  deviceName: string;
  allowApiKeyTransfer: boolean;
  hasDesktopAiApiKey: boolean;
  pairing: MobileLanSyncPairingView | null;
  pairedDevices: MobileLanSyncPairedDevice[];
  lastReceipt: MobileLanSyncReceipt | null;
  error?: string | null;
}

export interface MobileLanSyncStartOptions {
  allowApiKeyTransfer?: boolean;
}

/**
 * 主窗口暴露的完整 `window.electronAPI` 强类型契约（唯一真源）。
 */
export interface ElectronAPI {
  dbRead: () => Promise<DBData>;
  dbWrite: (data: Partial<DBData>, options?: DBWriteOptions) => Promise<DBData>;
  dbUpdate: (key: keyof DBData, value: unknown, options?: DBUpdateOptions) => Promise<DBData>;
  dbGetGenerations?: () => Promise<DBGenerationSnapshot>;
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
  onBeforeQuitFlush?: (callback: () => Promise<void> | void) => (() => void);
  dbReplaceAll?: (snapshot: Partial<DBData>) => Promise<DBData>;
  dbClearAll?: (opts?: { keepSettings?: boolean }) => Promise<DBData>;
  backupExportPackage?: (options?: {
    defaultDir?: string;
    rendererPrefs?: BackupRendererPrefs;
  }) => Promise<BackupExportResult>;
  backupExportJson?: (options?: { defaultDir?: string }) => Promise<BackupExportResult>;
  backupPickAndInspect?: () => Promise<BackupInspectionResult | null>;
  backupRestorePackage?: (payload: {
    filePath: string;
    rendererPrefs?: BackupRendererPrefs;
  }) => Promise<BackupRestoreResult>;

  // AI 密钥与模型连接
  aiSecretReadStatus?: (providerPreset?: string) => Promise<AISecretStatus>;
  aiSecretSave?: (
    apiKey: string,
    binding?: AISecretEndpointBinding | null,
  ) => Promise<AISecretStatus>;
  aiSecretClear?: (providerPreset?: string) => Promise<AISecretStatus>;
  aiSearchSecretReadStatus?: () => Promise<AISecretStatus>;
  aiSearchSecretSave?: (apiKey: string) => Promise<AISecretStatus>;
  aiSearchSecretClear?: () => Promise<AISecretStatus>;
  aiValidateConnection?: (
    input: AIConnectionValidationInput,
  ) => Promise<AIConnectionValidationResult>;
  aiListModels?: (
    input: AIModelDiscoveryInput,
  ) => Promise<AIModelDiscoveryResult>;

  // 现代 AI Agent 运行时、流式与记忆中心通道
  aiAgentRun?: (input: AgentRunInput) => Promise<AgentRunResult>;
  aiAgentResume?: (input: AgentResumeInput) => Promise<AgentRunResult>;
  aiAgentReject?: (input: AgentRejectInput) => Promise<AgentRejectResult>;
  aiAgentRefreshPending?: (input: AgentRefreshPendingInput) => Promise<AgentRefreshPendingResult>;
  aiAgentListPending?: (
    sessionId?: string,
    options?: AgentListPendingOptions,
  ) => Promise<AgentPendingRunSummary[]>;
  aiAgentUndo?: (input: AgentUndoInput) => Promise<AgentUndoResult>;
  aiOpenExportArtifact?: (artifactId: string) => Promise<ExportArtifactActionResult>;
  aiRevealExportArtifact?: (artifactId: string) => Promise<ExportArtifactActionResult>;
  aiMemoryGetSnapshot?: (query?: MemorySnapshotQueryInput) => Promise<AgentMemoryCenterSnapshot>;
  aiProfileUpsert?: (req: ProfileFieldUpsertRequest) => Promise<ProfileFieldMutationResult>;
  aiProfileSetLock?: (req: ProfileSetLockRequest) => Promise<ProfileFieldMutationResult>;
  aiProfileResolveProposal?: (
    req: ProfileResolveProposalRequest,
  ) => Promise<ProfileProposalResolveResultView>;
  aiMemoryUpdate?: (req: MemoryItemUpdateRequest) => Promise<MemoryItemMutationResult>;
  aiMemoryForget?: (req: MemoryItemForgetRequest) => Promise<MemoryForgetResult>;
  aiMemoryRestore?: (req: MemoryItemRestoreRequest) => Promise<MemoryRestoreResult>;
  aiMemoryConsolidate?: (req?: MemoryConsolidateRequest) => Promise<MemoryConsolidationResult>;
  aiCancelRun?: (runId: string) => Promise<boolean>;
  aiStreamSubscribe?: (
    runId: string,
    callback: (event: AIChatStreamEvent) => void,
  ) => (() => void);
  aiWebSearchReadConfig?: () => Promise<AIWebSearchSettingsConfig | null>;
  aiWebSearchSaveConfig?: (
    config: AIWebSearchSettingsConfig,
  ) => Promise<AIWebSearchSettingsConfig | null>;

  // 应用启动与系统能力
  getStartupThemeSnapshot?: () => StartupThemeSnapshot | null;
  getStartupSnapshot?: () => StartupSnapshot | null;
  syncTempColorModeOverride?: (override: TempColorModeOverridePayload) => void;
  getTempColorModeOverride?: () => TempColorModeOverridePayload;
  subscribeTempColorModeOverride?: (
    callback: (override: TempColorModeOverridePayload) => void,
  ) => (() => void);
  getAppVersion?: () => Promise<string>;
  selectDirectory?: (opts?: { defaultPath?: string; title?: string }) => Promise<{
    canceled: boolean;
    dirPath: string | null;
    filePaths: string[];
    baseDir: string | null;
  }>;
  selectMedia?: (opts: {
    kind?: 'background' | 'audio';
    mode?: 'files' | 'folder';
    defaultPath?: string;
  }) => Promise<{ canceled: boolean; filePaths: string[]; baseDir: string | null }>;
  authorizeMediaPaths?: (filePaths: string[]) => Promise<string[]>;
  listMediaGrants?: () => Promise<MediaGrantsSnapshot>;
  revokeMediaGrant?: (targetPath: string) => Promise<MediaGrantsSnapshot>;
  saveManagedMediaFile?: (input: SaveManagedMediaFileInput) => Promise<SaveManagedMediaFileResult>;
  saveManagedMediaBytes?: (input: SaveManagedMediaBytesInput) => Promise<SaveManagedMediaFileResult>;
  saveImage?: (
    data: string,
    fileName: string,
    defaultPath?: string,
  ) => Promise<{
    canceled: boolean;
    success?: boolean;
    filePath?: string;
    error?: string;
    errorCode?: string;
    errorMessage?: string;
    normalizedDir?: string;
  }>;
  validateExportDir?: (dirPath: string) => Promise<{
    valid: boolean;
    normalizedPath?: string;
    errorCode?: string;
    errorMessage?: string;
  }>;
  getPathForFile: (file: File) => string;

  // 窗口控制
  minimize: () => void;
  toggleMaximize: () => void;
  isMaximized?: () => Promise<boolean>;
  setWindowFullscreen?: (enabled: boolean) => Promise<boolean>;
  close: () => void;

  // 专注会话与悬浮窗
  focusSessionGetSnapshot?: () => Promise<FocusSessionSnapshot | null>;
  focusSessionSetIdlePreview?: (preview: FocusSessionIdlePreview) => Promise<FocusSessionSnapshot | null>;
  focusSessionSubscribe?: (callback: (snapshot: FocusSessionSnapshot) => void) => (() => void);
  focusSessionOnCompleted?: (callback: (snapshot: FocusSessionSnapshot) => void) => (() => void);
  focusSessionOnPhaseChanged?: (callback: (snapshot: FocusSessionSnapshot) => void) => (() => void);
  onFocusPersistError?: (callback: (payload: FocusPersistErrorPayload) => void) => (() => void);
  focusSessionStart?: (input: FocusSessionStartInput) => Promise<FocusSessionSnapshot>;
  focusSessionPause?: () => Promise<FocusSessionSnapshot>;
  focusSessionResume?: () => Promise<FocusSessionSnapshot>;
  focusSessionSkipBreak?: () => Promise<FocusSessionSnapshot>;
  focusSessionStop?: (options: FocusSessionStopOptions) => Promise<FocusSessionSnapshot>;
  focusLogMutate?: (request: FocusLogMutateRequest) => Promise<FocusLogMutateResult>;
  focusFloatingShow?: () => Promise<boolean>;
  focusFloatingHide?: () => Promise<boolean>;
  focusFloatingToggle?: () => Promise<boolean>;
  focusFloatingRevealMain?: () => Promise<boolean>;
  focusFloatingGetDisplaySettings?: () => Promise<FocusFloatingDisplaySettings>;
  focusFloatingGetDebugSnapshot?: () => Promise<FocusFloatingDebugSnapshot>;
  focusFloatingUpdateDisplaySettings?: (
    patch: Partial<FocusFloatingDisplaySettings>,
  ) => Promise<FocusFloatingDisplaySettings>;
  focusFloatingMoveByDelta?: (delta: FocusFloatingWindowDelta) => Promise<boolean>;
  focusFloatingResizeByDelta?: (delta: FocusFloatingWindowResizeDelta) => Promise<boolean>;
  focusFloatingSubscribeDisplaySettings?: (
    callback: (settings: FocusFloatingDisplaySettings) => void,
  ) => (() => void);
  // 专注锁定
  focusLockGetSnapshot?: () => Promise<FocusLockSnapshot | null>;
  focusLockSubscribe?: (callback: (snapshot: FocusLockSnapshot) => void) => (() => void);
  /** 仅允许在非锁定态单向上锁（禁止传入 'off' 撤锁，亦禁止重入刷新反悔期） */
  focusLockArm?: (mode: Exclude<FocusLockMode, 'off'>) => Promise<FocusLockSnapshot>;
  focusLockBeginUnlockChallenge?: (
    method: 'grace' | FocusLockEmergencyUnlockMode,
  ) => Promise<FocusLockUnlockChallenge | null>;
  focusLockCancelUnlockChallenge?: (challengeId?: string) => Promise<boolean>;
  focusLockRequestUnlock?: (request: FocusLockUnlockRequest) => Promise<FocusLockUnlockResult>;
  focusLockDismissBlockedPrompt?: () => Promise<FocusLockSnapshot | null>;
  focusLockRevealMain?: (options?: { openUnlockModal?: boolean }) => Promise<boolean>;
  focusLockOnOpenUnlockModal?: (callback: () => void) => () => void;
  focusLockConsumeRecoveryNotice?: () => Promise<FocusLockRecoveryNotice | null>;
  focusLockGetEarlyExitLogs?: () => Promise<FocusLockEarlyExitEntry[]>;
  focusLockGetExtensionPairing?: () => Promise<FocusLockExtensionPairingInfo>;
  focusLockRotateExtensionToken?: () => Promise<FocusLockExtensionPairingInfo>;
  focusLockExportExtension?: () => Promise<FocusLockExtensionExportResult>;
  syncFocusReminderState?: (payload: {
    enabled: boolean;
    intervalMinutes: number;
    isRunning: boolean;
    startedAtMs: number | null;
    elapsedMs: number;
    pageVisible: boolean;
  }) => void;
  onMaximizedChange: (callback: (isMaximized: boolean) => void) => (() => void);
  onFullscreenChange?: (callback: (isFullscreen: boolean) => void) => (() => void);
  getZoomFactor?: () => Promise<number>;
  setZoomFactor?: (factor: number, options?: { silent?: boolean }) => Promise<number>;
  onZoomChanged?: (
    callback: (payload: {
      factor: number;
      percent: number;
      silent?: boolean;
      viewportCompressed?: boolean;
    }) => void,
  ) => (() => void) | void;
  onOpenPage?: (callback: (page: 'daily-summary' | 'focus-timer') => void) => (() => void) | void;
  consumePendingOpenPage?: () => Promise<string | null>;

  // 外部代理桥接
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
  externalAgentDetectClients?: () => Promise<ExternalClientDetectedTarget[]>;
  externalAgentPreviewClientInstall?: (
    targetId: ExternalClientConfigTargetId,
    options?: { scopePreset?: BridgeScope },
  ) => Promise<ExternalClientInstallPlan>;
  externalAgentInstallClientConfig?: (
    targetId: ExternalClientConfigTargetId,
    options?: { scopePreset?: BridgeScope },
  ) => Promise<ExternalClientInstallResult>;
  externalAgentOpenClientConfigDir?: (
    targetId: ExternalClientConfigTargetId,
  ) => Promise<{ ok: boolean; path?: string; errorMessage?: string }>;
  externalAgentRunDiagnostics?: () => Promise<ExternalAgentDiagnosticsResult>;
  externalAgentListAuditBatches?: (limit?: number) => Promise<BatchUndoRecord[]>;
  externalAgentUndoBatch?: (
    batchId: string,
    options?: { force?: boolean },
  ) => Promise<ExternalAgentBatchOperationResult>;
  externalAgentUpdateClientPolicy?: (
    clientId: ExternalClientId,
    patch: Partial<Pick<BridgeClientPolicy, 'enabled' | 'scope' | 'allowExport' | 'allowedGroups'>>,
  ) => Promise<BridgeClientPolicy>;
  externalAgentRevokeClientToken?: (
    clientIdOrTokenId: ExternalClientId | string,
  ) => Promise<boolean>;
  externalAgentRotateClientToken?: (
    clientId: ExternalClientId,
    options?: { scope?: BridgeScope; allowExport?: boolean; allowedGroups?: McpToolDomainGroup[] },
  ) => Promise<ExternalAgentRotateClientTokenResult>;
  externalAgentFlushFocusTray?: () => Promise<ExternalAgentFlushFocusTrayResult>;
  externalAgentSubscribeLeaseState?: (
    listener: (state: ExternalAgentLeaseState) => void,
  ) => (() => void);
  externalAgentSubscribeHubUpdated?: (listener: () => void) => (() => void);

  // 手机同 Wi-Fi 无线同步
  mobileSyncGetStatus?: () => Promise<MobileLanSyncStatusSnapshot>;
  mobileSyncStart?: (
    options?: MobileLanSyncStartOptions,
  ) => Promise<MobileLanSyncStatusSnapshot>;
  mobileSyncStop?: () => Promise<MobileLanSyncStatusSnapshot>;
  mobileSyncRefreshPairing?: () => Promise<MobileLanSyncStatusSnapshot>;
  mobileSyncSetAllowApiKey?: (allow: boolean) => Promise<MobileLanSyncStatusSnapshot>;
  mobileSyncRevokeSessions?: () => Promise<MobileLanSyncStatusSnapshot>;
  mobileSyncSubscribeStatus?: (
    listener: (status: MobileLanSyncStatusSnapshot) => void,
  ) => (() => void);

  // 自动更新
  checkForUpdates: () => Promise<CheckForUpdatesResult>;
  quitAndInstall: () => Promise<QuitAndInstallResult>;
  onUpdateAvailable: (callback: (info: ElectronUpdateInfo) => void) => (() => void);
  onUpdateNotAvailable?: (callback: (info: ElectronUpdateInfo) => void) => (() => void);
  onUpdateDownloaded: (callback: (info: ElectronUpdateInfo) => void) => (() => void);
  onUpdateError: (callback: (err: string) => void) => (() => void);
  onDownloadProgress?: (
    callback: (progress: {
      percent: number;
      bytesPerSecond: number;
      total: number;
      transferred: number;
    }) => void,
  ) => (() => void);
}
