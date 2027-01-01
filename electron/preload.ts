// electron/preload.ts
import * as electron from 'electron';
import type {
  AIModelDiscoveryInput,
  AIModelDiscoveryResult,
  AIConnectionValidationInput,
  AIConnectionValidationResult,
  AISecretEndpointBinding,
} from '../src/shared/ai/providerTypes';
import type {
  BackupExportResult,
  BackupInspectionResult,
  BackupRendererPrefs,
  BackupRestoreResult,
} from '../src/types/backup';
import type {
  DBData,
  FocusFloatingDebugSnapshot,
  FocusFloatingDisplaySettings,
  FocusFloatingWindowDelta,
  FocusFloatingWindowResizeDelta,
  StartupSnapshot,
  StartupThemeSnapshot,
} from '../src/types';
import type {
  FocusSessionMode,
  FocusSessionSelection,
  FocusSessionSnapshot,
  FocusSessionStartInput,
  FocusSessionStopOptions,
} from '../src/shared/focusSessionTypes';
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
} from '../src/shared/focusLockTypes';
import type { AIChatStreamEvent, AIWebSearchSettingsConfig } from '../src/types/aiStream';
import type {
  DBUpdateOptions,
  DBWriteOptions,
  ElectronAPI,
  ElectronUpdateInfo,
  ExportArtifactActionResult,
  ExternalAgentApproveDeferredWriteResult,
  ExternalAgentBatchOperationResult,
  ExternalAgentClientConfigOptions,
  ExternalAgentRotateClientTokenResult,
  FocusFloatingElectronAPI,
  FocusLockOverlayElectronAPI,
  FocusLogMutateRequest,
  FocusLogMutateResult,
  FocusPersistErrorPayload,
  JournalLibraryAPI,
  JournalUpsertPayload,
  JournalWriteOptions,
  MediaGrantsSnapshot,
  MobileLanSyncStartOptions,
  MobileLanSyncStatusSnapshot,
  NoteWriteOptions,
  NotesAPI,
  NotesExportElectronAPI,
  NotesLibraryMeta,
  NotesLibraryMetaWritePayload,
  SaveManagedMediaBytesInput,
  SaveManagedMediaFileInput,
  SaveManagedMediaFileResult,
  SummaryExportInternalAPI,
  TempColorModeOverridePayload,
} from '../src/types/electronApi';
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
} from '../src/types/aiAgent';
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
} from '../src/types/aiMemory';
import type {
  ChatCollectionMutateResult,
  ChatCollectionMutation,
  ChatCollectionReadRequest,
  ChatCollectionReadResult,
} from '../src/shared/ai/chatCollections';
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
} from '../src/shared/externalAgentTypes';

const { contextBridge, ipcRenderer, webUtils } = electron;

const preloadSearchParams = new URLSearchParams(
  typeof window !== 'undefined' && window.location ? window.location.search : '',
);
const notesExportParams = preloadSearchParams.getAll('notes-export');
const summaryExportParams = preloadSearchParams.getAll('summary-export');
const focusFloatingParams = preloadSearchParams.getAll('focusFloating');
const focusLockOverlayParams = preloadSearchParams.getAll('focusLockOverlay');
const hasAnyAuxParam =
  notesExportParams.length > 0
  || summaryExportParams.length > 0
  || focusFloatingParams.length > 0
  || focusLockOverlayParams.length > 0;
const isNotesExportPreload =
  notesExportParams.length === 1
  && notesExportParams[0] === '1'
  && summaryExportParams.length === 0
  && focusFloatingParams.length === 0
  && focusLockOverlayParams.length === 0;
const isSummaryExportPreload =
  summaryExportParams.length === 1
  && summaryExportParams[0] === '1'
  && notesExportParams.length === 0
  && focusFloatingParams.length === 0
  && focusLockOverlayParams.length === 0;
const isFocusFloatingPreload =
  focusFloatingParams.length === 1
  && focusFloatingParams[0] === '1'
  && notesExportParams.length === 0
  && summaryExportParams.length === 0
  && focusLockOverlayParams.length === 0;
const isFocusLockOverlayPreload =
  focusLockOverlayParams.length === 1
  && focusLockOverlayParams[0] === '1'
  && notesExportParams.length === 0
  && summaryExportParams.length === 0
  && focusFloatingParams.length === 0;
const isTamperedAuxPreload =
  hasAnyAuxParam
  && !isNotesExportPreload
  && !isSummaryExportPreload
  && !isFocusFloatingPreload
  && !isFocusLockOverlayPreload;
const isFocusDebugExposed =
  typeof process !== 'undefined'
  && (process.env?.LM_ENABLE_FOCUS_DEBUG === '1'
    || Boolean(process.env?.VITEST)
    || (typeof window !== 'undefined'
      && (window.location?.protocol === 'http:' || window.location?.protocol === 'https:')
      && (window.location?.hostname === 'localhost'
        || window.location?.hostname === '127.0.0.1'
        || window.location?.hostname === '[::1]')
      && Boolean(process.env?.VITE_DEV_SERVER_URL)));

if (isTamperedAuxPreload) {
  // 辅助窗口查询参数异常时拒绝暴露任何特权桥接接口。
} else if (isNotesExportPreload) {
  const notesExportElectronAPI: NotesExportElectronAPI = {
    authorizeMediaPaths: (filePaths: string[]) => ipcRenderer.invoke('media:authorize-paths', filePaths),
  };
  const notesExportNotesAPI: Pick<NotesAPI, 'readFile'> = {
    readFile: (path: string) => ipcRenderer.invoke('notes:read-file', path),
  };
  const notesExportInternalAPI: NonNullable<Window['notesExportInternal']> = {
    notifyReady: () => ipcRenderer.send('notes:export-view-ready'),
    notifyError: (message?: string) => ipcRenderer.send('notes:export-view-error', message),
  };
  contextBridge.exposeInMainWorld('electronAPI', notesExportElectronAPI);
  contextBridge.exposeInMainWorld('notesAPI', notesExportNotesAPI);
  contextBridge.exposeInMainWorld('notesExportInternal', notesExportInternalAPI);
} else if (isSummaryExportPreload) {
  const summaryExportInternalAPI: SummaryExportInternalAPI = {
    getJobPayload: (jobId: string) =>
      ipcRenderer.invoke('summary-export:get-job-payload', jobId),
    submitResult: (payload: {
      jobId: string;
      dataUrl: string;
      width: number;
      height: number;
      thumbnailDataUrl?: string;
    }) => ipcRenderer.send('summary-export:result', payload),
    submitError: (payload: {
      jobId: string;
      errorCode: string;
      errorMessage: string;
    }) => ipcRenderer.send('summary-export:error', payload),
  };
  contextBridge.exposeInMainWorld('summaryExportInternal', summaryExportInternalAPI);
} else if (isFocusLockOverlayPreload) {
  const overlayElectronAPI: FocusLockOverlayElectronAPI = {
    getStartupThemeSnapshot: (): StartupThemeSnapshot | null => {
      const snapshot = ipcRenderer.sendSync('app:get-startup-theme-snapshot') as StartupThemeSnapshot | null;
      return snapshot && typeof snapshot === 'object' ? snapshot : null;
    },
    subscribeStartupThemeSnapshot: (callback: (snapshot: StartupThemeSnapshot) => void) => {
      const listener = (_event: unknown, snapshot: StartupThemeSnapshot) => {
        if (snapshot && typeof snapshot === 'object') {
          callback(snapshot);
        }
      };
      ipcRenderer.on('focus-lock-overlay:theme-changed', listener);
      return () => ipcRenderer.removeListener('focus-lock-overlay:theme-changed', listener);
    },
    focusSessionGetSnapshot: (): Promise<FocusSessionSnapshot | null> =>
      ipcRenderer.invoke('focus-session:get-snapshot'),
    focusSessionSubscribe: (callback: (snapshot: FocusSessionSnapshot) => void) => {
      const listener = (_event: unknown, snapshot: FocusSessionSnapshot) => callback(snapshot);
      ipcRenderer.on('focus-session:snapshot', listener);
      return () => ipcRenderer.removeListener('focus-session:snapshot', listener);
    },
    focusLockGetSnapshot: (): Promise<FocusLockSnapshot | null> =>
      ipcRenderer.invoke('focus-lock:get-snapshot'),
    focusLockSubscribe: (callback: (snapshot: FocusLockSnapshot) => void) => {
      const listener = (_event: unknown, snapshot: FocusLockSnapshot) => callback(snapshot);
      ipcRenderer.on('focus-lock:snapshot', listener);
      return () => ipcRenderer.removeListener('focus-lock:snapshot', listener);
    },
    focusLockDismissBlockedPrompt: (): Promise<FocusLockSnapshot | null> =>
      ipcRenderer.invoke('focus-lock:dismiss-blocked-prompt'),
    focusLockRevealMain: (options?: { openUnlockModal?: boolean }): Promise<boolean> =>
      ipcRenderer.invoke('focus-lock:reveal-main', options),
  };
  contextBridge.exposeInMainWorld('electronAPI', overlayElectronAPI);
} else if (isFocusFloatingPreload) {
  const focusFloatingElectronAPI: FocusFloatingElectronAPI = {
    getStartupThemeSnapshot: (): StartupThemeSnapshot | null => {
      const snapshot = ipcRenderer.sendSync('app:get-startup-theme-snapshot') as StartupThemeSnapshot | null;
      if (!snapshot || typeof snapshot !== 'object') {
        return null;
      }
      return {
        userTheme: snapshot.userTheme,
        theme: snapshot.theme,
        backgroundColor: snapshot.backgroundColor,
        colorScheme: snapshot.colorScheme,
        colorMode: snapshot.colorMode,
        ...(snapshot.colorModePref !== undefined ? { colorModePref: snapshot.colorModePref } : {}),
        ...(snapshot.themePref !== undefined ? { themePref: snapshot.themePref } : {}),
      };
    },
    getTempColorModeOverride: (): TempColorModeOverridePayload =>
      ipcRenderer.sendSync('appearance:temp-override-get'),
    subscribeTempColorModeOverride: (
      callback: (override: TempColorModeOverridePayload) => void,
    ) => {
      const listener = (_event: unknown, override: TempColorModeOverridePayload) => callback(override);
      ipcRenderer.on('appearance:temp-override-changed', listener);
      return () => ipcRenderer.removeListener('appearance:temp-override-changed', listener);
    },
    dbRead: () => ipcRenderer.invoke('db:read'),
    dbSubscribeUpdated: (
      callback: <K extends keyof DBData>(payload: { key: K; value: DBData[K] }) => void,
    ) => {
      const listener = (
        _event: unknown,
        payload: { key: keyof DBData; value: DBData[keyof DBData] },
      ) => callback(payload);
      ipcRenderer.on('db:updated', listener);
      return () => ipcRenderer.removeListener('db:updated', listener);
    },
    focusSessionGetSnapshot: (): Promise<FocusSessionSnapshot | null> =>
      ipcRenderer.invoke('focus-session:get-snapshot'),
    focusSessionSubscribe: (callback: (snapshot: FocusSessionSnapshot) => void) => {
      const listener = (_event: unknown, snapshot: FocusSessionSnapshot) => callback(snapshot);
      ipcRenderer.on('focus-session:snapshot', listener);
      return () => ipcRenderer.removeListener('focus-session:snapshot', listener);
    },
    focusSessionOnCompleted: (callback: (snapshot: FocusSessionSnapshot) => void) => {
      const listener = (_event: unknown, snapshot: FocusSessionSnapshot) => callback(snapshot);
      ipcRenderer.on('focus-session:completed', listener);
      return () => ipcRenderer.removeListener('focus-session:completed', listener);
    },
    focusSessionOnPhaseChanged: (callback: (snapshot: FocusSessionSnapshot) => void) => {
      const listener = (_event: unknown, snapshot: FocusSessionSnapshot) => callback(snapshot);
      ipcRenderer.on('focus-session:phase-changed', listener);
      return () => ipcRenderer.removeListener('focus-session:phase-changed', listener);
    },
    onFocusPersistError: (callback: (payload: FocusPersistErrorPayload) => void) => {
      const listener = (_event: unknown, payload: FocusPersistErrorPayload) => callback(payload);
      ipcRenderer.on('lifemanager:focus-persist-error', listener);
      return () => ipcRenderer.removeListener('lifemanager:focus-persist-error', listener);
    },
    focusSessionPause: (): Promise<FocusSessionSnapshot> =>
      ipcRenderer.invoke('focus-session:pause'),
    focusSessionResume: (): Promise<FocusSessionSnapshot> =>
      ipcRenderer.invoke('focus-session:resume'),
    focusSessionSkipBreak: (): Promise<FocusSessionSnapshot> =>
      ipcRenderer.invoke('focus-session:skip-break'),
    focusSessionStop: (options: FocusSessionStopOptions): Promise<FocusSessionSnapshot> =>
      ipcRenderer.invoke('focus-session:stop', options),
    focusFloatingShow: (): Promise<boolean> => ipcRenderer.invoke('focus-floating:show'),
    focusFloatingHide: (): Promise<boolean> => ipcRenderer.invoke('focus-floating:hide'),
    focusFloatingToggle: (): Promise<boolean> => ipcRenderer.invoke('focus-floating:toggle'),
    focusFloatingRevealMain: (): Promise<boolean> => ipcRenderer.invoke('focus-floating:reveal-main'),
    focusFloatingGetDisplaySettings: (): Promise<FocusFloatingDisplaySettings> =>
      ipcRenderer.invoke('focus-floating:get-display-settings'),
    ...(isFocusDebugExposed
      ? {
          focusFloatingGetDebugSnapshot: (): Promise<FocusFloatingDebugSnapshot> =>
            ipcRenderer.invoke('focus-floating:get-debug-snapshot'),
        }
      : {}),
    focusFloatingUpdateDisplaySettings: (
      patch: Partial<FocusFloatingDisplaySettings>,
    ): Promise<FocusFloatingDisplaySettings> =>
      ipcRenderer.invoke('focus-floating:update-display-settings', patch),
    focusFloatingMoveByDelta: (
      delta: FocusFloatingWindowDelta,
    ): Promise<boolean> =>
      ipcRenderer.invoke('focus-floating:move-by-delta', delta),
    focusFloatingResizeByDelta: (
      delta: FocusFloatingWindowResizeDelta,
    ): Promise<boolean> =>
      ipcRenderer.invoke('focus-floating:resize-by-delta', delta),
    focusFloatingSubscribeDisplaySettings: (
      callback: (settings: FocusFloatingDisplaySettings) => void,
    ) => {
      const listener = (_event: unknown, settings: FocusFloatingDisplaySettings) => callback(settings);
      ipcRenderer.on('focus-floating:display-settings', listener);
      return () => ipcRenderer.removeListener('focus-floating:display-settings', listener);
    },
    focusLockGetSnapshot: (): Promise<FocusLockSnapshot | null> =>
      ipcRenderer.invoke('focus-lock:get-snapshot'),
    focusLockSubscribe: (callback: (snapshot: FocusLockSnapshot) => void) => {
      const listener = (_event: unknown, snapshot: FocusLockSnapshot) => callback(snapshot);
      ipcRenderer.on('focus-lock:snapshot', listener);
      return () => ipcRenderer.removeListener('focus-lock:snapshot', listener);
    },
    focusLockRevealMain: (options?: { openUnlockModal?: boolean }): Promise<boolean> =>
      ipcRenderer.invoke('focus-lock:reveal-main', options),
  };
  contextBridge.exposeInMainWorld('electronAPI', focusFloatingElectronAPI);
} else {

const beforeQuitFlushHandlers = new Set<() => Promise<void> | void>();
let beforeQuitFlushIpcListenerAttached = false;

const ensureBeforeQuitFlushIpcListener = () => {
  if (beforeQuitFlushIpcListenerAttached) {
    return;
  }
  beforeQuitFlushIpcListenerAttached = true;
  ipcRenderer.on('app:before-quit-flush-request', (_event: unknown, requestId: string) => {
    const handlers = Array.from(beforeQuitFlushHandlers);
    void Promise.allSettled(
      handlers.map((fn) => Promise.resolve().then(() => fn())),
    ).finally(() => {
      ipcRenderer.send('app:before-quit-flush-done', requestId);
    });
  });
};

const mainElectronAPI: ElectronAPI = {
  getStartupThemeSnapshot: (): StartupThemeSnapshot | null =>
    ipcRenderer.sendSync('app:get-startup-theme-snapshot'),
  getStartupSnapshot: (): StartupSnapshot | null =>
    ipcRenderer.sendSync('app:get-startup-snapshot'),
  syncTempColorModeOverride: (override: TempColorModeOverridePayload) =>
    ipcRenderer.send('appearance:temp-override-sync', override),
  getTempColorModeOverride: (): TempColorModeOverridePayload =>
    ipcRenderer.sendSync('appearance:temp-override-get'),
  subscribeTempColorModeOverride: (
    callback: (override: TempColorModeOverridePayload) => void,
  ) => {
    const listener = (_event: unknown, override: TempColorModeOverridePayload) => callback(override);
    ipcRenderer.on('appearance:temp-override-changed', listener);
    return () => ipcRenderer.removeListener('appearance:temp-override-changed', listener);
  },
  dbRead: () => ipcRenderer.invoke('db:read'),
  dbWrite: (data: Partial<DBData>, options?: DBWriteOptions) =>
    ipcRenderer.invoke('db:write', data, options),
  dbUpdate: (key: keyof DBData, value: unknown, options?: DBUpdateOptions) =>
    ipcRenderer.invoke('db:update', key, value, options),
  dbGetGenerations: () => ipcRenderer.invoke('db:get-generations'),
  dbChatRead: <T extends ChatCollectionReadRequest>(
    request: T,
  ): Promise<ChatCollectionReadResult<T>> =>
    ipcRenderer.invoke('db:chat-read', request),
  dbChatMutate: (
    mutation: ChatCollectionMutation,
  ): Promise<ChatCollectionMutateResult> =>
    ipcRenderer.invoke('db:chat-mutate', mutation),
  dbSubscribeUpdated: (
    callback: <K extends keyof DBData>(payload: { key: K; value: DBData[K] }) => void,
  ) => {
    const listener = (
      _event: unknown,
      payload: { key: keyof DBData; value: DBData[keyof DBData] },
    ) => callback(payload);
    ipcRenderer.on('db:updated', listener);
    return () => ipcRenderer.removeListener('db:updated', listener);
  },
  onPowerResume: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on('power:resume', listener);
    return () => ipcRenderer.removeListener('power:resume', listener);
  },
  onBeforeQuitFlush: (callback: () => Promise<void> | void) => {
    ensureBeforeQuitFlushIpcListener();
    const wasEmpty = beforeQuitFlushHandlers.size === 0;
    beforeQuitFlushHandlers.add(callback);
    if (wasEmpty) {
      ipcRenderer.send('app:before-quit-flush-subscription', true);
    }
    return () => {
      const removed = beforeQuitFlushHandlers.delete(callback);
      if (removed && beforeQuitFlushHandlers.size === 0) {
        ipcRenderer.send('app:before-quit-flush-subscription', false);
      }
    };
  },
  dbReplaceAll: (snapshot: Partial<DBData>) => ipcRenderer.invoke('db:replace-all', snapshot),
  dbClearAll: (opts?: { keepSettings?: boolean }) => ipcRenderer.invoke('db:clear-all', opts),
  backupExportPackage: (options?: {
    defaultDir?: string;
    rendererPrefs?: BackupRendererPrefs;
  }): Promise<BackupExportResult> =>
    ipcRenderer.invoke('backup:export-package', options),
  backupExportJson: (options?: { defaultDir?: string }): Promise<BackupExportResult> =>
    ipcRenderer.invoke('backup:export-json', options),
  backupPickAndInspect: (): Promise<BackupInspectionResult | null> =>
    ipcRenderer.invoke('backup:pick-and-inspect'),
  backupRestorePackage: (payload: {
    filePath: string;
    rendererPrefs?: BackupRendererPrefs;
  }): Promise<BackupRestoreResult> =>
    ipcRenderer.invoke('backup:restore-package', payload),
  aiSecretReadStatus: (providerPreset?: string) => (
    providerPreset !== undefined
      ? ipcRenderer.invoke('ai-secret:status', providerPreset)
      : ipcRenderer.invoke('ai-secret:status')
  ),
  aiSecretSave: (
    apiKey: string,
    binding?: AISecretEndpointBinding | null,
  ) => (
    binding !== undefined
      ? ipcRenderer.invoke('ai-secret:save', apiKey, binding)
      : ipcRenderer.invoke('ai-secret:save', apiKey)
  ),
  aiSecretClear: (providerPreset?: string) => (
    providerPreset !== undefined
      ? ipcRenderer.invoke('ai-secret:clear', providerPreset)
      : ipcRenderer.invoke('ai-secret:clear')
  ),
  // 联网搜索服务的独立密钥槽（与主 API key 同一加密机制）。
  aiSearchSecretReadStatus: () => ipcRenderer.invoke('ai-search-secret:status'),
  aiSearchSecretSave: (apiKey: string) => ipcRenderer.invoke('ai-search-secret:save', apiKey),
  aiSearchSecretClear: () => ipcRenderer.invoke('ai-search-secret:clear'),
  aiValidateConnection: (
    input: AIConnectionValidationInput,
  ): Promise<AIConnectionValidationResult> =>
    ipcRenderer.invoke('ai:validate-connection', input),
  aiListModels: (
    input: AIModelDiscoveryInput,
  ): Promise<AIModelDiscoveryResult> =>
    ipcRenderer.invoke('ai:list-models', input),
  aiAgentRun: (input: AgentRunInput): Promise<AgentRunResult> =>
    ipcRenderer.invoke('ai:agent-run', input),
  aiAgentResume: (input: AgentResumeInput): Promise<AgentRunResult> =>
    ipcRenderer.invoke('ai:agent-resume', input),
  aiAgentReject: (input: AgentRejectInput): Promise<AgentRejectResult> =>
    ipcRenderer.invoke('ai:agent-reject', input),
  aiAgentRefreshPending: (
    input: AgentRefreshPendingInput,
  ): Promise<AgentRefreshPendingResult> =>
    ipcRenderer.invoke('ai:agent-refresh-pending', input),
  aiAgentListPending: (
    sessionId?: string,
    options?: AgentListPendingOptions,
  ): Promise<AgentPendingRunSummary[]> => (
    options !== undefined
      ? ipcRenderer.invoke('ai:agent-pending-list', sessionId, options)
      : ipcRenderer.invoke('ai:agent-pending-list', sessionId)
  ),
  aiAgentUndo: (input: AgentUndoInput): Promise<AgentUndoResult> =>
    ipcRenderer.invoke('ai:agent-undo', input),
  aiOpenExportArtifact: (artifactId: string): Promise<ExportArtifactActionResult> =>
    ipcRenderer.invoke('ai:open-export-artifact', artifactId),
  aiRevealExportArtifact: (artifactId: string): Promise<ExportArtifactActionResult> =>
    ipcRenderer.invoke('ai:reveal-export-artifact', artifactId),
  aiMemoryGetSnapshot: (query?: MemorySnapshotQueryInput): Promise<AgentMemoryCenterSnapshot> =>
    ipcRenderer.invoke('ai:memory-snapshot', query),
  aiProfileUpsert: (req: ProfileFieldUpsertRequest): Promise<ProfileFieldMutationResult> =>
    ipcRenderer.invoke('ai:profile-upsert', req),
  aiProfileSetLock: (req: ProfileSetLockRequest): Promise<ProfileFieldMutationResult> =>
    ipcRenderer.invoke('ai:profile-set-lock', req),
  aiProfileResolveProposal: (
    req: ProfileResolveProposalRequest,
  ): Promise<ProfileProposalResolveResultView> =>
    ipcRenderer.invoke('ai:profile-resolve-proposal', req),
  aiMemoryUpdate: (req: MemoryItemUpdateRequest): Promise<MemoryItemMutationResult> =>
    ipcRenderer.invoke('ai:memory-update', req),
  aiMemoryForget: (req: MemoryItemForgetRequest): Promise<MemoryForgetResult> =>
    ipcRenderer.invoke('ai:memory-forget', req),
  aiMemoryRestore: (req: MemoryItemRestoreRequest): Promise<MemoryRestoreResult> =>
    ipcRenderer.invoke('ai:memory-restore', req),
  aiMemoryConsolidate: (req?: MemoryConsolidateRequest): Promise<MemoryConsolidationResult> =>
    ipcRenderer.invoke('ai:memory-consolidate', req),
  aiCancelRun: (runId: string): Promise<boolean> =>
    ipcRenderer.invoke('ai:cancel-run', runId),
  // 流式 delta 订阅（runId 关联）：返回退订函数，模式对齐 focusSessionSubscribe。
  aiStreamSubscribe: (runId: string, callback: (event: AIChatStreamEvent) => void) => {
    const listener = (_event: unknown, streamEvent: AIChatStreamEvent) => {
      if (streamEvent && streamEvent.runId === runId) {
        callback(streamEvent);
      }
    };
    ipcRenderer.on('ai:stream-delta', listener);
    return () => ipcRenderer.removeListener('ai:stream-delta', listener);
  },
  aiWebSearchReadConfig: (): Promise<AIWebSearchSettingsConfig | null> =>
    ipcRenderer.invoke('ai:web-search-config:read'),
  aiWebSearchSaveConfig: (config: AIWebSearchSettingsConfig): Promise<AIWebSearchSettingsConfig | null> =>
    ipcRenderer.invoke('ai:web-search-config:save', config),
  getAppVersion: () => ipcRenderer.invoke('app:get-version'),
  // Media selection and file authorization expose local desktop capabilities only.
  selectDirectory: (opts?: { defaultPath?: string; title?: string }) => ipcRenderer.invoke('dialog:select-directory', opts),
  selectMedia: (opts: { kind?: 'background' | 'audio'; mode?: 'files' | 'folder'; defaultPath?: string }) => ipcRenderer.invoke('media:select', opts),
  authorizeMediaPaths: (filePaths: string[]) => ipcRenderer.invoke('media:authorize-paths', filePaths),
  listMediaGrants: (): Promise<MediaGrantsSnapshot> => ipcRenderer.invoke('media:list-grants'),
  revokeMediaGrant: (targetPath: string): Promise<MediaGrantsSnapshot> =>
    ipcRenderer.invoke('media:revoke-grant', targetPath),
  saveManagedMediaFile: (input: SaveManagedMediaFileInput): Promise<SaveManagedMediaFileResult> =>
    ipcRenderer.invoke('media:save-managed-file', input),
  saveManagedMediaBytes: (input: SaveManagedMediaBytesInput): Promise<SaveManagedMediaFileResult> =>
    ipcRenderer.invoke('media:save-managed-bytes', input),
  saveImage: (data: string, fileName: string, defaultPath?: string) => ipcRenderer.invoke('dialog:save-image', { data, fileName, defaultPath }),
  validateExportDir: (dirPath: string) => ipcRenderer.invoke('dialog:validate-export-dir', dirPath),
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
  minimize: () => ipcRenderer.send('window-control:minimize'),
  toggleMaximize: () => ipcRenderer.send('window-control:toggle-maximize'),
  isMaximized: (): Promise<boolean> => ipcRenderer.invoke('window-control:is-maximized'),
  setWindowFullscreen: (enabled: boolean): Promise<boolean> =>
    ipcRenderer.invoke('window-control:set-fullscreen', enabled),
  close: () => ipcRenderer.send('window-control:close'),
  focusSessionGetSnapshot: (): Promise<FocusSessionSnapshot | null> =>
    ipcRenderer.invoke('focus-session:get-snapshot'),
  focusSessionSetIdlePreview: (
    preview: {
      mode?: FocusSessionMode;
      customMinutes?: number;
      initialTimeSeconds?: number;
      remainingSeconds?: number;
      selection?: FocusSessionSelection;
    },
  ): Promise<FocusSessionSnapshot | null> =>
    ipcRenderer.invoke('focus-session:set-idle-preview', preview),
  focusSessionSubscribe: (callback: (snapshot: FocusSessionSnapshot) => void) => {
    const listener = (_event: unknown, snapshot: FocusSessionSnapshot) => callback(snapshot);
    ipcRenderer.on('focus-session:snapshot', listener);
    return () => ipcRenderer.removeListener('focus-session:snapshot', listener);
  },
  focusSessionOnCompleted: (callback: (snapshot: FocusSessionSnapshot) => void) => {
    const listener = (_event: unknown, snapshot: FocusSessionSnapshot) => callback(snapshot);
    ipcRenderer.on('focus-session:completed', listener);
    return () => ipcRenderer.removeListener('focus-session:completed', listener);
  },
  focusSessionOnPhaseChanged: (callback: (snapshot: FocusSessionSnapshot) => void) => {
    const listener = (_event: unknown, snapshot: FocusSessionSnapshot) => callback(snapshot);
    ipcRenderer.on('focus-session:phase-changed', listener);
    return () => ipcRenderer.removeListener('focus-session:phase-changed', listener);
  },
  onFocusPersistError: (callback: (payload: FocusPersistErrorPayload) => void) => {
    const listener = (_event: unknown, payload: FocusPersistErrorPayload) => callback(payload);
    ipcRenderer.on('lifemanager:focus-persist-error', listener);
    return () => ipcRenderer.removeListener('lifemanager:focus-persist-error', listener);
  },
  focusSessionStart: (input: FocusSessionStartInput): Promise<FocusSessionSnapshot> =>
    ipcRenderer.invoke('focus-session:start', input),
  focusSessionPause: (): Promise<FocusSessionSnapshot> =>
    ipcRenderer.invoke('focus-session:pause'),
  focusSessionResume: (): Promise<FocusSessionSnapshot> =>
    ipcRenderer.invoke('focus-session:resume'),
  focusSessionSkipBreak: (): Promise<FocusSessionSnapshot> =>
    ipcRenderer.invoke('focus-session:skip-break'),
  focusSessionStop: (options: FocusSessionStopOptions): Promise<FocusSessionSnapshot> =>
    ipcRenderer.invoke('focus-session:stop', options),
  focusLogMutate: (request: FocusLogMutateRequest): Promise<FocusLogMutateResult> =>
    ipcRenderer.invoke('focus-log:mutate', request),
  focusFloatingShow: (): Promise<boolean> => ipcRenderer.invoke('focus-floating:show'),
  focusFloatingHide: (): Promise<boolean> => ipcRenderer.invoke('focus-floating:hide'),
  focusFloatingToggle: (): Promise<boolean> => ipcRenderer.invoke('focus-floating:toggle'),
  focusFloatingRevealMain: (): Promise<boolean> => ipcRenderer.invoke('focus-floating:reveal-main'),
  focusFloatingGetDisplaySettings: (): Promise<FocusFloatingDisplaySettings> =>
    ipcRenderer.invoke('focus-floating:get-display-settings'),
  ...(isFocusDebugExposed
    ? {
        focusFloatingGetDebugSnapshot: (): Promise<FocusFloatingDebugSnapshot> =>
          ipcRenderer.invoke('focus-floating:get-debug-snapshot'),
      }
    : {}),
  focusFloatingUpdateDisplaySettings: (
    patch: Partial<FocusFloatingDisplaySettings>,
  ): Promise<FocusFloatingDisplaySettings> =>
    ipcRenderer.invoke('focus-floating:update-display-settings', patch),
  focusFloatingMoveByDelta: (
    delta: FocusFloatingWindowDelta,
  ): Promise<boolean> =>
    ipcRenderer.invoke('focus-floating:move-by-delta', delta),
  focusFloatingResizeByDelta: (
    delta: FocusFloatingWindowResizeDelta,
  ): Promise<boolean> =>
    ipcRenderer.invoke('focus-floating:resize-by-delta', delta),
  focusFloatingSubscribeDisplaySettings: (
    callback: (settings: FocusFloatingDisplaySettings) => void,
  ) => {
    const listener = (_event: unknown, settings: FocusFloatingDisplaySettings) => callback(settings);
    ipcRenderer.on('focus-floating:display-settings', listener);
    return () => ipcRenderer.removeListener('focus-floating:display-settings', listener);
  },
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
  onFullscreenChange: (callback: (isFullscreen: boolean) => void) => {
    const listener = (_event: unknown, isFullscreen: boolean) => callback(isFullscreen);
    ipcRenderer.on('window-fullscreen-state', listener);
    return () => ipcRenderer.removeListener('window-fullscreen-state', listener);
  },
  getZoomFactor: () => ipcRenderer.invoke('app:get-zoom-factor') as Promise<number>,
  setZoomFactor: (factor: number, options?: { silent?: boolean }) =>
    ipcRenderer.invoke('app:set-zoom-factor', factor, options) as Promise<number>,
  onZoomChanged: (
    callback: (payload: {
      factor: number;
      percent: number;
      silent?: boolean;
      viewportCompressed?: boolean;
    }) => void,
  ) => {
    const listener = (
      _event: unknown,
      payload: {
        factor: number;
        percent: number;
        silent?: boolean;
        viewportCompressed?: boolean;
      },
    ) => callback(payload);
    ipcRenderer.on('lifemanager:zoom-changed', listener);
    return () => ipcRenderer.removeListener('lifemanager:zoom-changed', listener);
  },
  onOpenPage: (callback: (page: 'daily-summary' | 'focus-timer') => void) => {
    const listener = (_event: unknown, page: 'daily-summary' | 'focus-timer') => callback(page);
    ipcRenderer.on('lifemanager:open-page', listener);
    return () => ipcRenderer.removeListener('lifemanager:open-page', listener);
  },
  consumePendingOpenPage: (): Promise<string | null> =>
    ipcRenderer.invoke('app:consume-pending-open-page'),
  externalAgentGetStatus: (): Promise<ExternalBridgeStatusSnapshot> =>
    ipcRenderer.invoke('external-agent:get-status'),
  externalAgentGetLeaseState: (): Promise<ExternalAgentLeaseState> =>
    ipcRenderer.invoke('external-agent:get-lease-state'),
  externalAgentForceAbortLease: (): Promise<{
    ok: boolean;
    restored: boolean;
    batchId?: string | null;
    errorMessage?: string;
  }> =>
    ipcRenderer.invoke('external-agent:force-abort-lease'),
  externalAgentReportDirtyState: (report: DirtyRendererStateReport): Promise<void> =>
    ipcRenderer.invoke('external-agent:report-dirty-state', report),
  externalAgentApproveDeferredWrite: (
    approve: boolean,
  ): Promise<ExternalAgentApproveDeferredWriteResult> =>
    ipcRenderer.invoke('external-agent:approve-deferred-write', approve),
  externalAgentGenerateClientConfig: (
    options: ExternalAgentClientConfigOptions,
  ): Promise<GeneratedClientConfigSnippet> =>
    ipcRenderer.invoke('external-agent:generate-client-config', options),
  externalAgentDetectClients: (): Promise<ExternalClientDetectedTarget[]> =>
    ipcRenderer.invoke('external-agent:detect-clients'),
  externalAgentPreviewClientInstall: (
    targetId: ExternalClientConfigTargetId,
    options?: { scopePreset?: BridgeScope },
  ): Promise<ExternalClientInstallPlan> =>
    ipcRenderer.invoke('external-agent:preview-client-install', targetId, options),
  externalAgentInstallClientConfig: (
    targetId: ExternalClientConfigTargetId,
    options?: { scopePreset?: BridgeScope },
  ): Promise<ExternalClientInstallResult> =>
    ipcRenderer.invoke('external-agent:install-client-config', targetId, options),
  externalAgentOpenClientConfigDir: (
    targetId: ExternalClientConfigTargetId,
  ): Promise<{ ok: boolean; path?: string; errorMessage?: string }> =>
    ipcRenderer.invoke('external-agent:open-client-config-dir', targetId),
  externalAgentRunDiagnostics: (): Promise<ExternalAgentDiagnosticsResult> =>
    ipcRenderer.invoke('external-agent:run-diagnostics'),
  externalAgentListAuditBatches: (limit?: number): Promise<BatchUndoRecord[]> =>
    ipcRenderer.invoke('external-agent:list-audit-batches', limit),
  externalAgentUndoBatch: (
    batchId: string,
    options?: { force?: boolean },
  ): Promise<ExternalAgentBatchOperationResult> =>
    options !== undefined
      ? ipcRenderer.invoke('external-agent:undo-batch', batchId, options)
      : ipcRenderer.invoke('external-agent:undo-batch', batchId),
  externalAgentUpdateClientPolicy: (
    clientId: ExternalClientId,
    patch: Partial<Pick<BridgeClientPolicy, 'enabled' | 'scope' | 'allowExport' | 'allowedGroups'>>,
  ): Promise<BridgeClientPolicy> =>
    ipcRenderer.invoke('external-agent:update-client-policy', clientId, patch),
  externalAgentRevokeClientToken: (
    clientIdOrTokenId: ExternalClientId | string,
  ): Promise<boolean> =>
    ipcRenderer.invoke('external-agent:revoke-client-token', clientIdOrTokenId),
  externalAgentRotateClientToken: (
    clientId: ExternalClientId,
    options?: { scope?: BridgeScope; allowExport?: boolean; allowedGroups?: McpToolDomainGroup[] },
  ): Promise<ExternalAgentRotateClientTokenResult> =>
    ipcRenderer.invoke('external-agent:rotate-client-token', clientId, options),
  externalAgentFlushFocusTray: (): Promise<{
    flushedCount: number;
    failedCount: number;
    remainingItems: FocusDeferralItem[];
    errors: Array<{ itemId: string; error: string }>;
  }> =>
    ipcRenderer.invoke('external-agent:flush-focus-tray'),
  externalAgentSubscribeLeaseState: (
    listener: (state: ExternalAgentLeaseState) => void,
  ) => {
    const handler = (_event: unknown, state: ExternalAgentLeaseState) => listener(state);
    ipcRenderer.on('external-agent:lease-changed', handler);
    return () => ipcRenderer.removeListener('external-agent:lease-changed', handler);
  },
  externalAgentSubscribeHubUpdated: (listener: () => void) => {
    const handler = () => listener();
    ipcRenderer.on('external-agent:hub-updated', handler);
    return () => ipcRenderer.removeListener('external-agent:hub-updated', handler);
  },
  mobileSyncGetStatus: (): Promise<MobileLanSyncStatusSnapshot> =>
    ipcRenderer.invoke('mobile-sync:get-status'),
  mobileSyncStart: (
    options?: MobileLanSyncStartOptions,
  ): Promise<MobileLanSyncStatusSnapshot> =>
    options !== undefined
      ? ipcRenderer.invoke('mobile-sync:start', options)
      : ipcRenderer.invoke('mobile-sync:start'),
  mobileSyncStop: (): Promise<MobileLanSyncStatusSnapshot> =>
    ipcRenderer.invoke('mobile-sync:stop'),
  mobileSyncRefreshPairing: (): Promise<MobileLanSyncStatusSnapshot> =>
    ipcRenderer.invoke('mobile-sync:refresh-pairing'),
  mobileSyncSetAllowApiKey: (allow: boolean): Promise<MobileLanSyncStatusSnapshot> =>
    ipcRenderer.invoke('mobile-sync:set-allow-api-key', allow),
  mobileSyncRevokeSessions: (): Promise<MobileLanSyncStatusSnapshot> =>
    ipcRenderer.invoke('mobile-sync:revoke-sessions'),
  mobileSyncSubscribeStatus: (
    listener: (status: MobileLanSyncStatusSnapshot) => void,
  ) => {
    const handler = (_event: unknown, status: MobileLanSyncStatusSnapshot) => listener(status);
    ipcRenderer.on('mobile-sync:status-changed', handler);
    return () => ipcRenderer.removeListener('mobile-sync:status-changed', handler);
  },
  // Auto Updater
  focusLockGetSnapshot: (): Promise<FocusLockSnapshot | null> =>
    ipcRenderer.invoke('focus-lock:get-snapshot'),
  focusLockSubscribe: (callback: (snapshot: FocusLockSnapshot) => void) => {
    const listener = (_event: unknown, snapshot: FocusLockSnapshot) => callback(snapshot);
    ipcRenderer.on('focus-lock:snapshot', listener);
    return () => ipcRenderer.removeListener('focus-lock:snapshot', listener);
  },
  focusLockArm: (mode: Exclude<FocusLockMode, 'off'>): Promise<FocusLockSnapshot> =>
    ipcRenderer.invoke('focus-lock:arm', mode),
  focusLockBeginUnlockChallenge: (
    method: 'grace' | FocusLockEmergencyUnlockMode,
  ): Promise<FocusLockUnlockChallenge | null> =>
    ipcRenderer.invoke('focus-lock:begin-unlock-challenge', method),
  focusLockCancelUnlockChallenge: (challengeId?: string): Promise<boolean> =>
    ipcRenderer.invoke('focus-lock:cancel-unlock-challenge', challengeId),
  focusLockRequestUnlock: (request: FocusLockUnlockRequest): Promise<FocusLockUnlockResult> =>
    ipcRenderer.invoke('focus-lock:request-unlock', request),
  focusLockDismissBlockedPrompt: (): Promise<FocusLockSnapshot | null> =>
    ipcRenderer.invoke('focus-lock:dismiss-blocked-prompt'),
  focusLockRevealMain: (options?: { openUnlockModal?: boolean }): Promise<boolean> =>
    ipcRenderer.invoke('focus-lock:reveal-main', options),
  focusLockOnOpenUnlockModal: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on('focus-lock:open-unlock-modal', listener);
    return () => ipcRenderer.removeListener('focus-lock:open-unlock-modal', listener);
  },
  focusLockConsumeRecoveryNotice: (): Promise<FocusLockRecoveryNotice | null> =>
    ipcRenderer.invoke('focus-lock:consume-recovery-notice'),
  focusLockGetEarlyExitLogs: (): Promise<FocusLockEarlyExitEntry[]> =>
    ipcRenderer.invoke('focus-lock:get-early-exit-logs'),
  focusLockGetExtensionPairing: (): Promise<FocusLockExtensionPairingInfo> =>
    ipcRenderer.invoke('focus-lock:get-extension-pairing'),
  focusLockRotateExtensionToken: (): Promise<FocusLockExtensionPairingInfo> =>
    ipcRenderer.invoke('focus-lock:rotate-extension-token'),
  focusLockExportExtension: (): Promise<FocusLockExtensionExportResult> =>
    ipcRenderer.invoke('focus-lock:export-extension'),
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  quitAndInstall: () => ipcRenderer.invoke('update:quit-and-install'),
  onUpdateAvailable: (callback: (info: ElectronUpdateInfo) => void) => {
    const listener = (_event: unknown, info: ElectronUpdateInfo) => callback(info);
    ipcRenderer.on('update-available', listener);
    return () => ipcRenderer.removeListener('update-available', listener);
  },
  onUpdateDownloaded: (callback: (info: ElectronUpdateInfo) => void) => {
    const listener = (_event: unknown, info: ElectronUpdateInfo) => callback(info);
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
  onUpdateNotAvailable: (callback: (info: ElectronUpdateInfo) => void) => {
    const listener = (_event: unknown, info: ElectronUpdateInfo) => callback(info);
    ipcRenderer.on('update-not-available', listener);
    return () => ipcRenderer.removeListener('update-not-available', listener);
  },
};

contextBridge.exposeInMainWorld('electronAPI', mainElectronAPI);

// Notes lives in a local filesystem workspace and is intentionally outside the sync contract.
const mainNotesAPI: NotesAPI = {
  readDir: () => ipcRenderer.invoke('notes:read-dir'),
  readFile: (path: string) => ipcRenderer.invoke('notes:read-file', path),
  writeFile: (path: string, content: string, options?: NoteWriteOptions) =>
    ipcRenderer.invoke('notes:write-file', path, content, options),
  create: (path: string, type: 'file' | 'directory') => ipcRenderer.invoke('notes:create', path, type),
  rename: (oldPath: string, newPath: string) => ipcRenderer.invoke('notes:rename', oldPath, newPath),
  delete: (path: string) => ipcRenderer.invoke('notes:delete', path),
  undoDelete: (undoToken: string) => ipcRenderer.invoke('notes:undo-delete', undoToken),
  deleteFolderKeepNotes: (folderPath: string) => ipcRenderer.invoke('notes:delete-folder-keep-notes', folderPath),
  duplicate: (filePath: string) => ipcRenderer.invoke('notes:duplicate', filePath),
  exportMarkdown: (filePath: string, defaultFileName?: string) => ipcRenderer.invoke('notes:export-markdown', filePath, defaultFileName),
  importFolder: (sourceDir: string, targetDir?: string) => ipcRenderer.invoke('notes:import-folder', sourceDir, targetDir),
  move: (sourcePath: string, targetPath: string) => ipcRenderer.invoke('notes:move', sourcePath, targetPath),
  reveal: (path: string) => ipcRenderer.invoke('notes:reveal', path),
  openPath: (path: string) => ipcRenderer.invoke('notes:open-path', path),
  importMarkdown: (sourcePath: string, targetDir?: string) => ipcRenderer.invoke('notes:import', sourcePath, targetDir),
  getRoot: () => ipcRenderer.invoke('notes:get-root'),
  setRoot: (path: string) => ipcRenderer.invoke('notes:set-root', path),
  exportPDF: (options: { filePath: string }) => ipcRenderer.invoke('notes:export-pdf', options),
  saveImageAsset: (payload: { noteFilePath: string; bytes: Uint8Array | ArrayBuffer }) =>
    ipcRenderer.invoke('notes:save-image-asset', payload),
  search: (query: string, options?: { limit?: number }) => ipcRenderer.invoke('notes:search', query, options),
  readMeta: () => ipcRenderer.invoke('notes:read-meta'),
  writeMeta: (meta: NotesLibraryMeta | NotesLibraryMetaWritePayload, expectedRootPath?: string) =>
    ipcRenderer.invoke('notes:write-meta', meta, expectedRootPath),
  onChanged: (callback: (payload?: { forceReload?: boolean; reason?: string }) => void) => {
    const listener = (_event: unknown, payload?: { forceReload?: boolean; reason?: string }) => callback(payload);
    ipcRenderer.on('notes:changed', listener);
    return () => ipcRenderer.removeListener('notes:changed', listener);
  },
};

contextBridge.exposeInMainWorld('notesAPI', mainNotesAPI);

// JournalLibrary is a local mirror bridge around lowdb journals, not a separate sync source.
const mainJournalLibraryAPI: JournalLibraryAPI = {
  readDir: () => ipcRenderer.invoke('journal-library:read-dir'),
  readFile: (path: string) => ipcRenderer.invoke('journal-library:read-file', path),
  writeFile: (path: string, content: string, options?: JournalWriteOptions) =>
    ipcRenderer.invoke('journal-library:write-file', path, content, options),
  search: (query: string, options?: { limit?: number }) => ipcRenderer.invoke('journal-library:search', query, options),
  getRoot: () => ipcRenderer.invoke('journal-library:get-root'),
  openRoot: () => ipcRenderer.invoke('journal-library:open-root'),
  openPath: (path: string) => ipcRenderer.invoke('journal-library:open-path', path),
  reveal: (path: string) => ipcRenderer.invoke('journal-library:reveal', path),
  upsertEntry: (payload: JournalUpsertPayload) =>
    ipcRenderer.invoke('journal-library:upsert-entry', payload),
  saveConflictBackup: (payload: { date: string; content: string; label?: string }) =>
    ipcRenderer.invoke('journal-library:save-conflict-backup', payload),
  getMeta: () => ipcRenderer.invoke('journal-library:get-meta'),
  updateMeta: (payload: { date: string; mood?: string; starred?: boolean }) =>
    ipcRenderer.invoke('journal-library:update-meta', payload),
  onChanged: (callback: (payload?: { forceReload?: boolean; reason?: string }) => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      payload?: { forceReload?: boolean; reason?: string },
    ) => callback(payload);
    ipcRenderer.on('journal-library:changed', listener);
    return () => ipcRenderer.removeListener('journal-library:changed', listener);
  },
  onMirrorConflicts: (callback: (conflicts: unknown[]) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, conflicts: unknown[]) => {
      if (Array.isArray(conflicts)) {
        callback(conflicts);
      }
    };
    ipcRenderer.on('journal-library:mirror-conflicts', listener);
    return () => ipcRenderer.removeListener('journal-library:mirror-conflicts', listener);
  },
};

contextBridge.exposeInMainWorld('journalLibraryAPI', mainJournalLibraryAPI);

}
