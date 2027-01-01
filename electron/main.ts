// electron/main.ts
import * as electron from 'electron';
import type { BrowserWindow as ElectronBrowserWindow } from 'electron';
import type { DBData, ResolvedColorMode, ResolvedThemeMode } from '../src/types';
import dayjs from 'dayjs';
import { autoUpdater } from 'electron-updater';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'path';
import { fileURLToPath } from 'url';
import { resolveTrustedDevServerOrigin, resolveTrustedDevServerUrl } from './shared/devServerUrl';
import { getAiSecretStore, setupAiSecretStore } from './ai/secretStore';
import {
  cancelAIRun,
  cancelAllAIRuns,
  clearAIRunCancellationTombstone,
  setupAIRunCancellation,
} from './ai/runCancellation';
import { setupAIStreamBridge } from './ai/streamBridge';
import { setupAIWebSearch } from './ai/webSearch';
import { normalizeWebSearchConfig } from './ai/webSearchConfig';
import { generateReflectionLetterWithAI } from './ai/reflection';
import type { AIReflectionLetterInput } from '../src/types/aiReflection';
import type {
  CheckForUpdatesResult,
  ElectronUpdateInfo,
  ExportArtifactActionResult,
  QuitAndInstallResult,
  UpdateCheckErrorCode,
} from '../src/types/electronApi';
import {
  getSharedAIAgentService,
  setExternalWriteLeaseGuard as setAIAgentExternalWriteLeaseGuard,
  setupAIAgent,
  type AIAgentService,
} from './ai/agentIpc';
import {
  resetSharedAIMemoryCache,
  setExternalWriteLeaseGuard as setAIMemoryExternalWriteLeaseGuard,
  setupAIMemory,
} from './ai/memoryIpc';
import { setupAIModelDiscovery } from './ai/modelDiscovery';
import { setupAIProviderValidation } from './ai/providerValidation';
import { createBackupService } from './backup/backupService';
import {
  assertNoBackupInFlight,
  broadcastAllDBCollections,
  clearV2Tables,
  consumeStartupRecoveryNotice,
  getMainDB,
  getMainDBGeneration,
  getMainSqliteDatabase,
  isBackupOperationInFlight,
  mutateMainDB,
  normalizeImportedDBSnapshot,
  purgeExpiredDeletedTasksInMainDB,
  replaceAllDBData,
  runWithMainDBWriteLock,
  setBackupOperationInFlight,
  setDbLifecycleHooks,
  setExternalWriteLeaseGuard as setDBExternalWriteLeaseGuard,
  setupDB,
  swapMainSqliteFile,
  updateMainDBUiZoomFactor,
} from './db';
import {
  drainJournalMirrorQueue,
  getJournalRoot,
  reconcileJournalLibraryMirror,
  setExternalWriteLeaseGuard as setJournalExternalWriteLeaseGuard,
  setupJournalLibraryHandlers,
  syncJournalMirror,
} from './journalLibrary';
import {
  cleanupAllExportWindows,
  cleanupNotesWatcher,
  drainNotesRootQueue,
  getNotesRoot,
  resetNotesFtsInitialized,
  resolveAuthorizedExportNoteMediaPaths,
  setExternalWriteLeaseGuard as setNotesExternalWriteLeaseGuard,
  setupNotesHandlers,
  syncAllNotesFtsBestEffort,
} from './notes';
import {
  createExportArtifactRegistry,
  type ExportArtifactRegistry,
} from './export/exportArtifactRegistry';
import {
  cleanupAllExportWindows as cleanupAllSummaryExportWindows,
  createSummaryExportService,
  type SummaryExportService,
} from './export/summaryExportService';
import { getSharedFtsIndexRepository } from './storage/ftsIndexRepository';
import { createAgentMemoryRepository } from './storage/agentMemoryRepository';
import { consolidateOfflineMemories } from './ai/memory/sleepTimeConsolidator';
import { mergeSettings, mergeSettingsPatch } from '../src/shared/settings';
import { createExternalAuditStore } from './external/auditStore';
import { atomicWriteFileSafe } from './external/atomicFile';
import { createBatchUndoManager } from './external/batchUndoManager';
import {
  createBridgeAuthManager,
  intersectAllowedGroups,
  verifyBearerToken,
  type BridgeAuthManager,
  type PersistedScopedTokenRecord,
} from './external/bridgeAuth';
import {
  createExternalBridgeServer,
  defaultClassifyToolRisk,
  type ExternalBridgeServer,
} from './external/bridgeServer';
import { classifyExternalRisk } from './external/riskEngine';
import {
  generateClientConfig,
  type GenerateClientConfigOptions,
} from './external/clientConfigs';
import {
  applyExternalClientInstall,
  detectExternalClientTargets,
  planExternalClientInstall,
  resolveClientConfigTargetPath,
  resolveClientIdForTarget,
  resolveExternalCliRuntime,
  runExternalAgentDiagnostics,
  type ExternalClientInstallerEnvOptions,
} from './external/clientInstaller';
import { BRIDGE_PROTOCOL_VERSION } from './external/discovery';
import { executeDryRunPreview } from './external/dryRunPlanner';
import { resolveInternalToolName } from './external/toolNaming';
import {
  createFocusDeferralTray,
  type FocusDeferralTray,
} from './external/focusDeferralTray';
import {
  createHeadlessBridgeLifecycle,
  HEADLESS_BRIDGE_FLAG,
  hasHeadlessBridgeFlag,
  type HeadlessBridgeLifecycle,
} from './external/headlessLifecycle';
import {
  createExternalAgentLeaseManager,
  type ExternalAgentLeaseManager,
  type FocusDeferralPolicy,
} from './external/leaseManager';
import { attachWindowNavigationGuards } from './windowNavigationGuard';
import {
  assertMainWindowSender,
  assertTrustedMainOrFloatingSender,
  assertTrustedMainOrFocusAuxiliarySender,
  registerMainWindowSender,
  resolveWindowSenderRole,
  unregisterMainWindowSender,
  type RendererWindowRole,
} from './ipcSenderGuard';
import { getSharedConfigStore } from './safeStore';
import { createMcpHttpHandler, type McpHttpHandler } from './external/mcpServer';
import {
  MOBILE_LAN_SYNC_IPC_CHANNELS,
  type MobileLanSyncStartOptions,
  type MobileLanSyncStatusSnapshot,
} from './external/mobileLanSyncContract';
import {
  createMobileLanSyncMainController,
  type MobileLanSyncMainController,
} from './external/mobileLanSyncMainBridge';
import { createExternalSnapshotService } from './external/snapshotService';
import { FOCUS_FLOATING_WINDOW_DISPLAY_KEY } from './focusFloatingWindow';
import type { BackupRendererPrefs, BackupSafeStorePrefs } from '../src/types/backup';
import { UPDATES_ENABLED } from './features';
import {
  DEFAULT_ZOOM_FACTOR,
  MAX_ZOOM_FACTOR,
  MIN_ZOOM_FACTOR,
  getZoomAction,
  nextZoomFactor,
  normalizeZoomFactor,
} from './zoom';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import fs from 'fs';
import { Readable } from 'stream';
import {
  addAuthorizedMediaGrants,
  authorizeMediaFilesForSession,
  authorizeMediaFilesForSessionAsync,
  type AuthorizedMediaGrant,
  clampThumbnailSize,
  clearAuthorizedMediaGrants,
  clearSessionAuthorizedMediaFiles,
  clearSessionAuthorizedMediaFilesWithinDir,
  collectAuthorizedMediaGrants,
  createMediaThumbnailCacheKey,
  detectImageFormatFromBuffer,
  extractNotesExportFilePathFromUrl,
  getFixedMediaRoots,
  isMediaRequestAuthorized,
  isNotesExportSenderUrl,
  isSensitiveMediaPath,
  isSupportedMediaFilePath,
  isTrustedMediaSender,
  isUncOrNetworkPath,
  listMediaFilesRecursive,
  MAX_AUTHORIZE_MEDIA_PATHS_BATCH,
  MAX_MEDIA_PATH_LENGTH,
  MEDIA_THUMBNAIL_FAILURE_TTL_MS,
  parseHttpByteRange,
  type PersistedMediaGrantsV2,
  pruneMissingAuthorizedMediaGrants,
  readAuthorizedMediaGrants,
  resolveLifemanagerRequestPath,
  revokeAuthorizedMediaGrant,
  revokeAuthorizedMediaGrantsWithinDir,
  revokeSessionAuthorizedMediaPath,
} from './mediaAccess';
import { filePathToCanonicalLifeManagerUrl } from '../src/utils/urlUtils';
import {
  APP_BRAND_NAME,
  APP_GITHUB_REPO_URL,
  APP_PERSISTED_USER_DATA_DIR_NAME,
  APP_USER_MODEL_ID,
  buildBackupExportBaseName,
} from '../src/shared/brand';
import { cleanupOrphanedDietMediaFiles } from './dietMediaCleanup';
import {
  MAX_SAVE_IMAGE_BASE64_LENGTH,
  saveImageToDefaultPath,
  saveImageToDialogPath,
  validateExportDirectory,
} from './saveImage';
import { createNotificationManager, type FocusReminderStatePayload } from './notifications';
import { createTrayManager, type CloseAction } from './trayManager';
import {
  installSafeMainProcessLogging,
  sanitizeErrorTextForRenderer,
  sanitizePathForLog,
  sanitizeUrlForLog,
} from './safeMainProcessLogging';
import {
  MAIN_WINDOW_BASE_MIN_HEIGHT,
  MAIN_WINDOW_BASE_MIN_WIDTH,
  computeConstrainedMainWindowMinSize,
  reconcileMainWindowDisplayBounds,
} from './mainWindowBounds';
import { registerSingleInstanceGuard } from './singleInstance';
import {
  createFocusSessionRuntime,
  createStoreBackedRecoveryDraftStore,
  FOCUS_SESSION_RECOVERY_DRAFT_KEY,
  type FocusSessionIdlePreviewInput,
  type FocusSessionRuntime,
} from './focusSessionRuntime';
import {
  createMainProcessFocusSessionCommands,
  executeFocusLogMutate,
  type FocusLogMutateRequest,
} from './focusSessionCommandAdapter';
import {
  createFocusLockCoordinator,
  createStoreBackedEarlyExitStore,
  FOCUS_LOCK_EARLY_EXIT_STORE_KEY,
  type FocusLockCoordinator,
} from './focusLockdown/coordinator';
import {
  createActiveAppMonitor,
  type ActiveAppMonitor,
} from './focusLockdown/activeAppMonitor';
import {
  createOverlayWindowManager,
  type OverlayWindowManager,
} from './focusLockdown/overlayWindowManager';
import { registerFocusLockIpc } from './focusLockdown/focusLockIpc';
import { exportFocusLockExtensionBundle } from './focusLockdown/extensionBundleService';
import {
  FOCUS_LOCK_PREFERRED_BRIDGE_PORTS,
  normalizeFocusLockSettings,
  type FocusLockExtensionExportResult,
  type FocusLockExtensionPairingInfo,
  type FocusLockMode,
  type FocusLockRecoveryNotice,
  type FocusLockSnapshot,
} from '../src/shared/focusLockTypes';
import {
  createFocusFloatingWindowManager,
  type FocusFloatingWindowManager,
} from './focusFloatingWindow';
import { DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS } from '../src/focus-floating/focusFloatingDisplaySettings';
import {
  DARK_PAPER_BACKGROUND,
  LIGHT_PAPER_BACKGROUND,
  resolveStartupAppearance,
} from '../src/shared/startupTheme';
import type { TempColorModeOverridePayload } from '../src/types/electronApi';
import {
  buildWeeklyReflectionPack,
  detectReflectionExcludedDomains,
} from '../src/services/weeklyReflectionPack';
import { formatLogicalDate, isValidCalendarDate, normalizeDayStartHour } from '../src/utils/logicalDate';
import {
  EXTERNAL_CLIENT_CONFIG_TARGET_IDS,
  type BridgeClientPolicy,
  type BridgeScope,
  type DirtyRendererStateReport,
  type ExternalAgentLeaseState,
  type ExternalClientConfigTargetId,
  type ExternalClientId,
  type McpToolDomainGroup,
} from '../src/shared/externalAgentTypes';
import type { StartupSnapshot, StartupThemeSnapshot } from '../src/types';
import type {
  FocusSessionSnapshot,
  FocusSessionStartInput,
  FocusSessionStopOptions,
} from '../src/shared/focusSessionTypes';
import type {
  FocusFloatingDisplaySettings,
  FocusFloatingWindowDelta,
  FocusFloatingWindowResizeDelta,
} from '../src/types';

const { app, BrowserWindow, ipcMain, protocol, nativeImage, dialog, screen, powerMonitor, session } = electron;

export interface AppUserDataPathTarget {
  getPath: (name: 'appData' | 'userData' | 'documents') => string;
  setPath: (name: 'userData' | 'documents', value: string) => void;
}

export interface ConfigureAppUserDataPathOptions {
  isolatedDir?: string;
  forcePin?: boolean;
}

/**
 * 隔离验收/自动化场景：在 app ready 之前把 userData 与 documents 重定向到临时目录；
 * 正式运行（开发态与打包版）显式锚定 userData 到 <appData>/lifemanager，
 * 确保 productName 改为「青竹」后既有本地 SQLite 主库与加密 AI 密钥零搬家、零断层。
 */
export const configureAppUserDataPath = (
  targetApp: AppUserDataPathTarget,
  options: ConfigureAppUserDataPathOptions = {},
): string | null => {
  const trimmedIsolated = options.isolatedDir?.trim();
  if (trimmedIsolated) {
    targetApp.setPath('userData', trimmedIsolated);
    targetApp.setPath('documents', path.join(trimmedIsolated, 'Documents'));
    return trimmedIsolated;
  }

  if (options.forcePin === false) {
    return null;
  }

  const appDataDir = typeof targetApp.getPath === 'function'
    ? String(targetApp.getPath('appData') || '').trim()
    : '';
  if (!appDataDir) {
    return null;
  }

  const pinnedUserDataDir = path.join(appDataDir, APP_PERSISTED_USER_DATA_DIR_NAME);
  targetApp.setPath('userData', pinnedUserDataDir);
  return pinnedUserDataDir;
};

const isolatedUserDataDir = process.env.LM_USER_DATA_DIR?.trim();
configureAppUserDataPath(app, {
  isolatedDir: isolatedUserDataDir,
  forcePin: !process.env.VITEST,
});

installSafeMainProcessLogging();

const isMainStartupTraceEnabled = process.env.LM_STARTUP_TRACE === '1';
const markMainStartupTrace = (mark: string, detail?: string) => {
  if (!isMainStartupTraceEnabled) return;

  const timestamp = performance.now();
  console.log(`[startup-trace] ${mark}`, Math.round(timestamp * 10) / 10, detail ?? '');
  try {
    performance.mark(mark);
  } catch {
    // Performance marks are best-effort telemetry only.
  }
};

const isHeadlessBridgeMode = hasHeadlessBridgeFlag(process.argv);
const EXTERNAL_CLIENT_POLICIES_STORE_KEY = 'externalAgent.clientPolicies';
const EXTERNAL_SCOPED_TOKENS_STORE_KEY = 'externalAgent.scopedTokens';
const EXTERNAL_FOCUS_DEFERRAL_POLICY_STORE_KEY = 'externalAgent.focusDeferralPolicy';
const FOCUS_LOCK_EXTENSION_TOKEN_STORE_KEY = 'focusLock.extensionToken';
const LAST_MEMORY_CONSOLIDATED_DATE_KEY = 'ai.lastMemoryConsolidatedDate';
const LAST_DAILY_SUMMARY_REMINDER_KEY = 'notifications.lastDailySummaryReminderKey';
const RECYCLE_BIN_PURGE_INTERVAL_MS = 24 * 60 * 60 * 1000;
const PENDING_UI_ZOOM_FACTOR_STORE_KEY = 'interface.pendingUiZoomFactor';
const BRIDGE_STARTING_FILENAME = 'bridge-starting.json';
const MEMORY_CONSOLIDATION_IDLE_DELAY_MS = 90_000;
const MEMORY_CONSOLIDATION_BUSY_RETRY_DELAY_MS = 5 * 60_000;
const MEMORY_CONSOLIDATION_CROSS_DAY_CHECK_MS = 60 * 60_000;
const STARTUP_FOCUS_TRAY_RETRY_DELAY_MS = 10_000;
const STARTUP_FOCUS_TRAY_MAX_AUTO_RETRIES = 3;
const BACKUP_QUIT_WAIT_TIMEOUT_MS = 30_000;
const RENDERER_QUIT_FLUSH_TIMEOUT_MS = 2_000;
const ZOOM_QUIT_FLUSH_TIMEOUT_MS = 3_000;
const FINAL_QUIT_DRAIN_TIMEOUT_MS = 2_500;

let windowIpcRegistered = false;
let focusIpcRegistered = false;
let focusLockIpcRegistered = false;
let backupIpcRegistered = false;
let externalAgentIpcRegistered = false;
let mobileLanSyncIpcRegistered = false;
let guiShellInitialized = false;
let appReadyCompleted = false;
let isAppQuitting = false;
let isSystemShuttingDown = false;
let isQuitPipelineInFlight = false;
let isInstallingUpdate = false;
let pendingFocusLockRecoveryNotice: FocusLockRecoveryNotice | null = null;
let focusRecoveryStartupPromise: Promise<void> | null = null;
let pendingPromoteToGuiFromSecondInstance = false;
let pendingRevealGuiFromSecondInstance = false;
let pendingGuiRelaunchOnQuit = false;
let hasPromotedHeadlessToGui = false;
let mainWindow: ElectronBrowserWindow | null = null;
let notificationManager: ReturnType<typeof createNotificationManager> | null = null;
let trayManager: ReturnType<typeof createTrayManager> | null = null;
let focusSessionRuntime: FocusSessionRuntime | null = null;
let focusFloatingWindowManager: FocusFloatingWindowManager | null = null;
let focusLockCoordinator: FocusLockCoordinator | null = null;
let focusLockOverlayManager: OverlayWindowManager | null = null;
let focusLockActiveAppMonitor: ActiveAppMonitor | null = null;
let agentService: AIAgentService | null = null;
let exportArtifactRegistry: ExportArtifactRegistry | null = null;
let summaryExportService: SummaryExportService | null = null;
let bridgeAuthManager: BridgeAuthManager | null = null;
let externalAuditStore: ReturnType<typeof createExternalAuditStore> | null = null;
let focusDeferralTray: FocusDeferralTray | null = null;
let leaseManager: ExternalAgentLeaseManager | null = null;
let mcpHttpHandler: McpHttpHandler | null = null;
let externalBridgeServer: ExternalBridgeServer | null = null;
let mobileLanSyncController: MobileLanSyncMainController | null = null;
let headlessLifecycle: HeadlessBridgeLifecycle | null = null;
let bridgeStartedAt: string | null = null;

const isEffectivelyHeadlessMode = (): boolean =>
  headlessLifecycle
    ? headlessLifecycle.isHeadless()
    : (isHeadlessBridgeMode && !hasPromotedHeadlessToGui);

// T02-03: 必须先拿到单实例锁再初始化 electron-store 读取 config.json，防止第二个实例与主实例并发读写破坏配置。
const acquiredSingleInstanceLock = registerSingleInstanceGuard(app, (commandLine, workingDirectory) => {
  const safeCommandLine = Array.isArray(commandLine) ? commandLine : [];
  if (isAppQuitting || isQuitPipelineInFlight) {
    if (
      !hasHeadlessBridgeFlag(safeCommandLine)
      && (isEffectivelyHeadlessMode() || headlessLifecycle?.isIdleExitTriggered())
    ) {
      pendingGuiRelaunchOnQuit = true;
    }
    return;
  }
  if (!appReadyCompleted) {
    if (!hasHeadlessBridgeFlag(safeCommandLine)) {
      pendingPromoteToGuiFromSecondInstance = true;
      pendingRevealGuiFromSecondInstance = true;
    }
    return;
  }
  if (headlessLifecycle) {
    void headlessLifecycle.handleSecondInstance(safeCommandLine, workingDirectory).catch((error) => {
      console.error('[ExternalBridge] Failed to handle second-instance:', error);
    });
    return;
  }
  if (!hasHeadlessBridgeFlag(safeCommandLine)) {
    pendingPromoteToGuiFromSecondInstance = true;
    if (!isHeadlessBridgeMode) {
      revealMainWindow();
    }
  }
});

const bridgeStartupStartedAt = new Date().toISOString();

const getBridgeStartingFilePath = (): string =>
  path.join(app.getPath('userData'), BRIDGE_STARTING_FILENAME);

const writeBridgeStartingPhase = (phase: 'db-init' | 'bridge-init' | 'promoted-gui'): void => {
  if (!acquiredSingleInstanceLock) {
    return;
  }
  try {
    const startingPath = getBridgeStartingFilePath();
    const payload = {
      pid: process.pid,
      phase,
      startedAt: bridgeStartupStartedAt,
      updatedAt: new Date().toISOString(),
    };
    fs.mkdirSync(path.dirname(startingPath), { recursive: true });
    fs.writeFileSync(startingPath, JSON.stringify(payload, null, 2), 'utf8');
  } catch (error) {
    console.warn('[ExternalBridge] Failed to write bridge-starting.json:', error);
  }
};

const removeBridgeStartingFile = (): void => {
  if (!acquiredSingleInstanceLock) {
    return;
  }
  try {
    const startingPath = getBridgeStartingFilePath();
    if (!fs.existsSync(startingPath)) {
      return;
    }
    const raw = fs.readFileSync(startingPath, 'utf8');
    const parsed = JSON.parse(raw) as { pid?: unknown } | null;
    if (parsed && typeof parsed.pid === 'number' && parsed.pid !== process.pid) {
      return;
    }
    fs.rmSync(startingPath, { force: true });
  } catch {
    try {
      fs.rmSync(getBridgeStartingFilePath(), { force: true });
    } catch {
      // ignore cleanup failure
    }
  }
};

const store = acquiredSingleInstanceLock
  ? getSharedConfigStore('lifemanager')
  : (null as unknown as ReturnType<typeof getSharedConfigStore>);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const APP_GITHUB_RELEASES_URL = `${APP_GITHUB_REPO_URL}/releases/latest`;
let cachedMacUnsignedRuntime: boolean | null = null;
let updateDownloaded = false;
let lastAvailableUpdateInfo: ElectronUpdateInfo | null = null;
const registeredAutoUpdaterHandlers: Array<[string, (...args: unknown[]) => void]> = [];

const normalizeVersionForCompare = (version: unknown): string =>
  typeof version === 'string' ? version.trim().replace(/^v/i, '') : '';

const parseSemverParts = (
  raw: string,
): { core: [number, number, number]; prerelease: string[] } | null => {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(raw);
  if (!match) {
    return null;
  }
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    prerelease: match[4] ? match[4].split('.') : [],
  };
};

export const compareUpdateSemver = (remote: string, current: string): number | null => {
  const a = parseSemverParts(normalizeVersionForCompare(remote));
  const b = parseSemverParts(normalizeVersionForCompare(current));
  if (!a || !b) {
    return null;
  }
  for (let i = 0; i < 3; i += 1) {
    if (a.core[i]! !== b.core[i]!) {
      return a.core[i]! > b.core[i]! ? 1 : -1;
    }
  }
  if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0;
  if (a.prerelease.length === 0) return 1;
  if (b.prerelease.length === 0) return -1;
  const maxLen = Math.max(a.prerelease.length, b.prerelease.length);
  for (let i = 0; i < maxLen; i += 1) {
    const segA = a.prerelease[i];
    const segB = b.prerelease[i];
    if (segA === undefined) return -1;
    if (segB === undefined) return 1;
    const numA = /^\d+$/.test(segA) ? Number(segA) : null;
    const numB = /^\d+$/.test(segB) ? Number(segB) : null;
    if (numA !== null && numB !== null) {
      if (numA !== numB) return numA > numB ? 1 : -1;
    } else if (numA !== null) {
      return -1;
    } else if (numB !== null) {
      return 1;
    } else if (segA !== segB) {
      return segA > segB ? 1 : -1;
    }
  }
  return 0;
};

const ensureAutoUpdaterListenersRegistered = () => {
  if (!UPDATES_ENABLED || registeredAutoUpdaterHandlers.length > 0) {
    return;
  }
  const onUpdateAvailable = (info: unknown) => {
    updateDownloaded = false;
    const baseInfo = info && typeof info === 'object' ? (info as ElectronUpdateInfo) : {};
    lastAvailableUpdateInfo = baseInfo;
    const payload: ElectronUpdateInfo = isMacUnsignedAutoUpdateRuntime()
      ? {
          ...baseInfo,
          manualDownloadRequired: true,
          downloadUrl: APP_GITHUB_RELEASES_URL,
        }
      : baseInfo;
    safeWebContentsSend(mainWindow, 'update-available', payload);
  };
  const onUpdateNotAvailable = (info: unknown) => {
    updateDownloaded = false;
    lastAvailableUpdateInfo = null;
    safeWebContentsSend(mainWindow, 'update-not-available', info);
  };
  const onUpdateError = (err: unknown) => {
    const { message } = classifyUpdateError(err);
    safeWebContentsSend(mainWindow, 'update-error', message);
  };
  const onDownloadProgress = (progressObj: unknown) => {
    safeWebContentsSend(mainWindow, 'download-progress', progressObj);
  };
  const onUpdateDownloaded = (info: unknown) => {
    updateDownloaded = true;
    safeWebContentsSend(mainWindow, 'update-downloaded', info);
  };
  registeredAutoUpdaterHandlers.push(
    ['update-available', onUpdateAvailable],
    ['update-not-available', onUpdateNotAvailable],
    ['error', onUpdateError],
    ['download-progress', onDownloadProgress],
    ['update-downloaded', onUpdateDownloaded],
  );
  for (const [eventName, listener] of registeredAutoUpdaterHandlers) {
    autoUpdater.on(eventName as Parameters<typeof autoUpdater.on>[0], listener);
  }
};

const cleanupAutoUpdaterListeners = () => {
  if (registeredAutoUpdaterHandlers.length === 0) {
    return;
  }
  for (const [eventName, listener] of registeredAutoUpdaterHandlers) {
    autoUpdater.removeListener?.(
      eventName as Parameters<typeof autoUpdater.removeListener>[0],
      listener,
    );
  }
  registeredAutoUpdaterHandlers.length = 0;
};

const isMacUnsignedAutoUpdateRuntime = (): boolean => {
  if (process.platform !== 'darwin') {
    return false;
  }
  if (process.env.LM_MAC_SIGNED_UPDATES === 'true') {
    return false;
  }
  if (cachedMacUnsignedRuntime !== null) {
    return cachedMacUnsignedRuntime;
  }
  if (app.isPackaged !== true) {
    return true;
  }
  try {
    const exePath = typeof app.getPath === 'function' ? app.getPath('exe') : process.execPath;
    const bundlePath = path.resolve(exePath, '..', '..', '..');
    const output = execFileSync('/usr/bin/codesign', ['-dv', '--verbose=2', bundlePath], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 2000,
    });
    const combined = String(output ?? '');
    cachedMacUnsignedRuntime = /Signature=adhoc/i.test(combined) || !/Authority=/i.test(combined);
    return cachedMacUnsignedRuntime;
  } catch (error) {
    const errObj = error as { stdout?: unknown; stderr?: unknown } | null;
    const combined = `${String(errObj?.stdout ?? '')}\n${String(errObj?.stderr ?? '')}`;
    if (/Authority=/i.test(combined) && !/Signature=adhoc/i.test(combined)) {
      cachedMacUnsignedRuntime = false;
      return false;
    }
    cachedMacUnsignedRuntime = true;
    return true;
  }
};

const classifyUpdateError = (error: unknown): { errorCode: UpdateCheckErrorCode; message: string } => {
  const message = sanitizeErrorTextForRenderer(error, '检查更新失败，请稍后重试');
  const lower = message.toLowerCase();
  if (/403|rate[\s-]?limit|quota|too many requests/.test(lower)) {
    return { errorCode: 'rate-limit', message };
  }
  if (/404|latest(?:-mac)?\.yml|enoent|no published versions/.test(lower)) {
    return { errorCode: 'not-found', message };
  }
  if (/signature|codesign|checksum|sha512|certificate|not signed|squirrel/.test(lower)) {
    return { errorCode: 'signature', message };
  }
  if (/timeout|etimedout|econnaborted/.test(lower)) {
    return { errorCode: 'timeout', message };
  }
  if (/500|502|503|504|bad gateway|service unavailable/.test(lower)) {
    return { errorCode: 'server', message };
  }
  if (/enotfound|econnrefused|econnreset|ehostunreach|err_internet|err_network|offline|network/.test(lower)) {
    return { errorCode: 'network', message };
  }
  if (/invalid url|not configured/.test(lower)) {
    return { errorCode: 'config', message };
  }
  return { errorCode: 'unknown', message };
};

if (UPDATES_ENABLED) {
  const disableAutoInstallOnMac =
    process.platform === 'darwin' && process.env.LM_MAC_SIGNED_UPDATES !== 'true';
  autoUpdater.autoDownload = !disableAutoInstallOnMac;
  autoUpdater.autoInstallOnAppQuit = !disableAutoInstallOnMac;
}
let activeBackupOpPromise: Promise<unknown> | null = null;
let activeBackupOpKind: 'export' | 'restore' | 'inspect' | null = null;
let backupShutdownDrained = false;
let backupShutdownDrainInFlight = false;
let rendererShutdownFlushed = false;
let rendererShutdownFlushInFlight = false;
const rendererFlushSubscriberWebContents = new Set<electron.WebContents>();
const pendingRendererFlushResolvers = new Map<
  string,
  { sender: electron.WebContents; resolve: () => void }
>();
let zoomShutdownFlushed = false;
let zoomShutdownFlushInFlight = false;
let activeZoomFlushPromise: Promise<void> | null = null;
let pendingCloseActionPreference: Exclude<CloseAction, 'ask'> | null = null;
let closeActionShutdownDrained = false;
let closeActionShutdownDrainInFlight = false;
let focusQuitConfirmInFlight = false;
let focusQuitConfirmed = false;
let focusPendingPersistenceDrained = false;
let focusPendingPersistenceDrainInFlight = false;
let externalShutdownDrained = false;
let externalShutdownDrainInFlight = false;
let isQuitPipelineClosingExternal = false;
let externalShutdownRecheckedBeforeDispose = false;
let finalTeardownDrained = false;
let finalTeardownDrainInFlight = false;
let pendingOpenPage: 'daily-summary' | 'focus-timer' | null = null;
let lastFocusCompletionNotificationKey: string | null = null;
let lastFocusPhaseChangedNotificationKey: string | null = null;
let powerResumeListenerRegistered = false;
let memoryConsolidationTimer: ReturnType<typeof setTimeout> | null = null;
let scheduleMemoryConsolidationRef: ((delayMs: number) => void) | null = null;
let lastRecycleBinPurgeAtMs = Date.now();
let startupFocusTrayRetryTimer: ReturnType<typeof setTimeout> | null = null;
let dietMediaCleanupTimer: ReturnType<typeof setTimeout> | null = null;
let dietMediaCleanupInFlight: Promise<void> | null = null;
const DIET_MEDIA_CLEANUP_DEBOUNCE_MS = 5_000;
const DIET_MEDIA_STARTUP_CLEANUP_DELAY_MS = 3_000;
const pendingThumbnailBuffers = new Map<string, Promise<Buffer | null>>();

const safeWebContentsSend = (
  win: ElectronBrowserWindow | null | undefined,
  channel: string,
  ...args: unknown[]
) => {
  if (!win || win.isDestroyed() || win.webContents?.isDestroyed?.()) {
    return;
  }
  try {
    win.webContents.send(channel, ...args);
  } catch {
    // 窗口关闭竞态下忽略已销毁 webContents 发送异常。
  }
};

const showMessageBoxForMain = (options: Electron.MessageBoxOptions) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    const isMinimized = typeof mainWindow.isMinimized === 'function' && mainWindow.isMinimized();
    if (!mainWindow.isVisible() || isMinimized) {
      return dialog.showMessageBox(options);
    }
    return dialog.showMessageBox(mainWindow, options);
  }
  return dialog.showMessageBox(options);
};

const handlePowerSuspend = () => {
  focusSessionRuntime?.onPowerSuspend();
};

const handlePowerShutdown = (event?: { preventDefault?: () => void }) => {
  isSystemShuttingDown = true;
  releaseFocusLockFailOpen('system-shutdown');
  const runtime = focusSessionRuntime;
  if (!runtime) {
    return;
  }
  const snap = runtime.getSnapshot();
  const needsFlush =
    snap.status === 'running'
    || snap.status === 'paused'
    || runtime.getPendingPersistenceCount() > 0;
  if (!needsFlush) {
    return;
  }
  isQuitPipelineInFlight = true;
  event?.preventDefault?.();
  void runtime.flushForShutdown()
    .catch((error) => {
      console.error('[powerMonitor:shutdown] Failed to flush focus session:', error);
    })
    .finally(() => {
      focusQuitConfirmed = true;
      app.quit();
    });
};

const handlePowerResume = () => {
  focusSessionRuntime?.onPowerResume();
  if (
    focusSessionRuntime
    && focusSessionRuntime.getPendingPersistenceCount() > 0
    && !leaseManager?.isWriteLeaseActive()
    && !isBackupInFlightSafe()
  ) {
    void focusSessionRuntime.flushPendingPersistence().catch((error) => {
      console.error('[powerMonitor:resume] Failed to flush pending focus persistence:', error);
    });
  }
  notificationManager?.tickDailySummaryReminder();
  if (!process.env.VITEST && !isHeadlessBridgeMode && scheduleMemoryConsolidationRef) {
    try {
      const snapshot = getMainDB().data;
      const dayStartHour = normalizeDayStartHour(snapshot?.settings?.schedule?.dayStartHour);
      const logicalToday = formatLogicalDate(new Date(), dayStartHour);
      const lastDate = store?.get?.(LAST_MEMORY_CONSOLIDATED_DATE_KEY);
      const purgeDue = Date.now() - lastRecycleBinPurgeAtMs >= RECYCLE_BIN_PURGE_INTERVAL_MS;
      if ((typeof lastDate !== 'string' || lastDate !== logicalToday) || purgeDue) {
        scheduleMemoryConsolidationRef(MEMORY_CONSOLIDATION_IDLE_DELAY_MS);
      }
    } catch {
      // 唤醒检查失败不阻断其他恢复动作。
    }
  }
  sendToRendererRoles(['main', 'focus-floating'], 'power:resume');
};

const sendToRendererRoles = (
  allowedRoles: ReadonlyArray<RendererWindowRole>,
  channel: string,
  ...args: unknown[]
) => {
  const allowedSet = new Set<RendererWindowRole>(allowedRoles);
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win || win.isDestroyed() || win.webContents?.isDestroyed?.()) {
      continue;
    }
    const role = resolveWindowSenderRole(win.webContents);
    if (!allowedSet.has(role)) {
      continue;
    }
    safeWebContentsSend(win, channel, ...args);
  }
};

const sendToMainRendererWindows = (channel: string, ...args: unknown[]) => {
  sendToRendererRoles(['main'], channel, ...args);
};

const broadcastNotesChanged = (payload?: { forceReload?: boolean; reason?: string }) => {
  if (payload !== undefined) {
    sendToMainRendererWindows('notes:changed', payload);
  } else {
    sendToMainRendererWindows('notes:changed');
  }
};

const broadcastJournalLibraryChanged = (payload?: { forceReload?: boolean; reason?: string }) => {
  if (payload !== undefined) {
    sendToMainRendererWindows('journal-library:changed', payload);
  } else {
    sendToMainRendererWindows('journal-library:changed');
  }
};

const broadcastJournalMirrorConflicts = (conflicts: unknown[] | undefined) => {
  if (!Array.isArray(conflicts) || conflicts.length === 0) return;
  console.warn(`[journal-library] reconcile detected ${conflicts.length} mirror conflict(s) backed up to .conflicts.`);
  sendToMainRendererWindows('journal-library:mirror-conflicts', conflicts);
};

const broadcastAllRefresh = async (options?: {
  forceNotesReload?: boolean;
  forceJournalReload?: boolean;
  reason?: string;
}) => {
  broadcastAllDBCollections(null);
  broadcastNotesChanged(
    options?.forceNotesReload || options?.reason
      ? {
          ...(options.forceNotesReload ? { forceReload: true } : {}),
          ...(options.reason ? { reason: options.reason } : {}),
        }
      : undefined,
  );
  broadcastJournalLibraryChanged(
    options?.forceJournalReload || options?.reason
      ? {
          ...(options.forceJournalReload ? { forceReload: true } : {}),
          ...(options.reason ? { reason: options.reason } : {}),
        }
      : undefined,
  );
};

const buildExternalAgentTrayNotice = (state: ExternalAgentLeaseState): string | null => {
  const parts: string[] = [];
  if (state.mode === 'active_write_lease') {
    parts.push('AI 正在协同整理记录');
  } else if (state.mode === 'deferred_focus_active') {
    parts.push('AI 协同写入等待确认');
  } else if (state.mode === 'rolling_back') {
    parts.push('正在撤销并还原协同记录');
  }
  if (state.deferredFocusCount > 0) {
    parts.push('专注完成已暂存待入库');
  }
  return parts.length > 0 ? parts.join(' · ') : null;
};

const broadcastExternalAgentLeaseChanged = (state: ExternalAgentLeaseState) => {
  sendToMainRendererWindows('external-agent:lease-changed', state);
  trayManager?.setExternalAgentNotice(buildExternalAgentTrayNotice(state));
};

const emitExternalAgentHubUpdated = () => {
  sendToMainRendererWindows('external-agent:hub-updated');
};

type RestoreMainWindowResult = {
  window: ElectronBrowserWindow | null;
  recreated: boolean;
};

const restoreMainWindow = (): RestoreMainWindowResult => {
  let wasRecreated = false;

  if (!mainWindow || mainWindow.isDestroyed()) {
    mainWindow = createWindow();
    wasRecreated = true;
  }

  if (!mainWindow || mainWindow.isDestroyed()) {
    return { window: null, recreated: wasRecreated };
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  reconcileMainWindowDisplayBounds(mainWindow, screen, {
    baseMinWidth: MAIN_WINDOW_BASE_MIN_WIDTH,
    baseMinHeight: MAIN_WINDOW_BASE_MIN_HEIGHT,
  });
  if (wasRecreated || !mainWindow.isVisible()) {
    mainWindow.show();
  }
  mainWindow.focus();
  return { window: mainWindow, recreated: wasRecreated };
};

const revealMainWindow = (): RestoreMainWindowResult => {
  if (trayManager) {
    const result = trayManager.showMainWindow() as RestoreMainWindowResult | undefined;
    return result ?? restoreMainWindow();
  }

  return restoreMainWindow();
};

type NotificationTargetPage = 'daily-summary' | 'focus-timer';

const revealPageInMainWindow = (page: NotificationTargetPage) => {
  if (isAppQuitting || isQuitPipelineInFlight) return;
  const { window: targetWindow, recreated } = revealMainWindow();
  if (!targetWindow || targetWindow.isDestroyed()) return;

  const openPage = () => {
    safeWebContentsSend(targetWindow, 'lifemanager:open-page', page);
  };

  const isLoading =
    Boolean(targetWindow.webContents?.isLoadingMainFrame?.())
    || Boolean(targetWindow.webContents?.isLoading?.());

  if (recreated || isLoading) {
    // T01-04: 主窗体重建或尚未加载完渲染层监听时暂存目标页，供渲染层挂载后主动消费；
    // 同时保留 did-finish-load 推送以兼容已提前挂载监听的窗口。
    pendingOpenPage = page;
    targetWindow.webContents.once('did-finish-load', openPage);
    return;
  }

  pendingOpenPage = null;
  openPage();
};

const revealFocusTimerInMainWindow = (options?: { openUnlockModal?: boolean }) => {
  if (isAppQuitting || isQuitPipelineInFlight) return;
  const openUnlockModal = options?.openUnlockModal === true;
  if (!openUnlockModal) {
    revealPageInMainWindow('focus-timer');
    return;
  }
  const { window: targetWindow, recreated } = revealMainWindow();
  if (!targetWindow || targetWindow.isDestroyed()) return;

  const openPageAndUnlockModal = () => {
    safeWebContentsSend(targetWindow, 'lifemanager:open-page', 'focus-timer');
    safeWebContentsSend(targetWindow, 'focus-lock:open-unlock-modal');
  };

  const isLoading =
    Boolean(targetWindow.webContents?.isLoadingMainFrame?.())
    || Boolean(targetWindow.webContents?.isLoading?.());

  if (recreated || isLoading) {
    pendingOpenPage = 'focus-timer';
    targetWindow.webContents.once('did-finish-load', openPageAndUnlockModal);
    return;
  }

  pendingOpenPage = null;
  openPageAndUnlockModal();
};

const getAppIconPath = (kind: 'window' | 'tray' = 'window') => {
  if (process.platform === 'darwin') {
    const fileName = kind === 'tray' ? 'tray-mac.png' : 'icon.png';
    return app.isPackaged
      ? path.join(process.resourcesPath, fileName)
      : path.join(__dirname, '..', 'build', fileName);
  }
  return app.isPackaged
    ? path.join(process.resourcesPath, 'icon.ico')
    : path.join(__dirname, '..', 'build', 'icon.ico');
};

const createJpegThumbnailBuffer = async (filePath: string, thumbSize: number) => {
  if ((process.platform === 'win32' || process.platform === 'darwin') && typeof nativeImage.createThumbnailFromPath === 'function') {
    try {
      const thumbnail = await nativeImage.createThumbnailFromPath(filePath, { width: thumbSize, height: thumbSize });
      if (!thumbnail.isEmpty()) {
        return thumbnail.toJPEG(75);
      }
    } catch {
      // Fall back to the legacy synchronous path only on thumbnail API failure.
    }
  }

  try {
    const image = nativeImage.createFromPath(filePath);
    if (image.isEmpty()) {
      return null;
    }

    const size = image.getSize();
    const scale = Math.min(thumbSize / size.width, thumbSize / size.height, 1);
    const resized = image.resize({
      width: Math.max(1, Math.round(size.width * scale)),
      height: Math.max(1, Math.round(size.height * scale)),
      quality: 'good',
    });
    return resized.toJPEG(75);
  } catch {
    return null;
  }
};

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'lifemanager-file',
    privileges: {
      standard: true,
      secure: true,
      corsEnabled: true,
      supportFetchAPI: true,
      stream: true,
    },
  },
]);

function registerWindowIpc () {
  if (windowIpcRegistered) return;
  windowIpcRegistered = true;

  ipcMain.on('window-control:minimize', (event) => {
    try {
      assertMainWindowSender(event, 'window-control:minimize');
    } catch {
      return;
    }
    if (focusLockCoordinator && !focusLockCoordinator.getGateDecision('window-minimize').allowed) {
      return;
    }
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window || window.isDestroyed()) return;
    window.minimize();
  });

  ipcMain.on('window-control:toggle-maximize', (event) => {
    try {
      assertMainWindowSender(event, 'window-control:toggle-maximize');
    } catch {
      return;
    }
    if (isOffscreenLockEnforcing()) {
      return;
    }
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window || window.isDestroyed()) return;
    if (
      window.isFullScreen?.()
      && focusLockCoordinator
      && !focusLockCoordinator.getGateDecision('exit-fullscreen', { mainWindowFullscreen: true }).allowed
    ) {
      return;
    }
    if (window.isMaximized()) {
      window.unmaximize();
    } else {
      window.maximize();
    }
  });

  ipcMain.handle('window-control:is-maximized', (event) => {
    assertMainWindowSender(event, 'window-control:is-maximized');
    const win = BrowserWindow.fromWebContents(event.sender);
    return Boolean(win && !win.isDestroyed() && win.isMaximized());
  });

  ipcMain.on('window-control:close', (event) => {
    try {
      assertMainWindowSender(event, 'window-control:close');
    } catch {
      return;
    }
    if (focusLockCoordinator && !focusLockCoordinator.getGateDecision('window-close').allowed) {
      return;
    }
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window || window.isDestroyed()) return;
    window.close();
  });

  ipcMain.handle('window-control:set-fullscreen', (event, enabled?: boolean) => {
    assertMainWindowSender(event, 'window-control:set-fullscreen');
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window || window.isDestroyed()) {
      return false;
    }

    const nextFullscreen = enabled === true;
    if (
      !nextFullscreen
      && focusLockCoordinator
      && !focusLockCoordinator.getGateDecision('exit-fullscreen', { mainWindowFullscreen: window.isFullScreen() }).allowed
    ) {
      return window.isFullScreen();
    }
    window.setFullScreen(nextFullscreen);
    const actualFullscreen = window.isFullScreen();
    if (
      mainWindow
      && !mainWindow.isDestroyed()
      && window.id === mainWindow.id
      && actualFullscreen === nextFullscreen
    ) {
      focusFloatingWindowManager?.setMainFullscreen(actualFullscreen);
    }
    return actualFullscreen;
  });

  ipcMain.handle('app:consume-pending-open-page', (event) => {
    assertMainWindowSender(event, 'app:consume-pending-open-page');
    const page = pendingOpenPage;
    pendingOpenPage = null;
    return page;
  });

  ipcMain.on('app:before-quit-flush-subscription', (event, subscribed: unknown) => {
    try {
      if (event.senderFrame?.parent) {
        return;
      }
      assertMainWindowSender(event, 'app:before-quit-flush-subscription');
    } catch {
      return;
    }
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
      return;
    }
    if (subscribed === true) {
      rendererFlushSubscriberWebContents.add(event.sender);
      rendererShutdownFlushed = false;
    } else {
      rendererFlushSubscriberWebContents.delete(event.sender);
    }
  });

  ipcMain.on('app:before-quit-flush-done', (event, requestId: unknown) => {
    try {
      if (event.senderFrame?.parent) {
        return;
      }
      assertMainWindowSender(event, 'app:before-quit-flush-done');
    } catch {
      return;
    }
    if (typeof requestId !== 'string' || !requestId) {
      return;
    }
    const pending = pendingRendererFlushResolvers.get(requestId);
    if (!pending || pending.sender !== event.sender) {
      return;
    }
    pendingRendererFlushResolvers.delete(requestId);
    pending.resolve();
  });
}

const flushRendererBeforeQuit = (
  targetWin: ElectronBrowserWindow,
  timeoutMs = RENDERER_QUIT_FLUSH_TIMEOUT_MS,
): Promise<void> => {
  if (targetWin.isDestroyed() || targetWin.webContents?.isDestroyed?.()) {
    return Promise.resolve();
  }
  const targetWebContents = targetWin.webContents;
  const requestId = randomUUID();

  return new Promise<void>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const finish = () => {
      if (settled) return;
      settled = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      pendingRendererFlushResolvers.delete(requestId);
      if (!targetWin.isDestroyed()) {
        targetWin.removeListener?.('closed', finish);
      }
      if (!targetWebContents.isDestroyed?.()) {
        targetWebContents.removeListener?.('destroyed', finish);
        targetWebContents.removeListener?.('render-process-gone', finish);
      }
      resolve();
    };

    pendingRendererFlushResolvers.set(requestId, {
      sender: targetWebContents,
      resolve: finish,
    });

    targetWin.once?.('closed', finish);
    targetWebContents.once?.('destroyed', finish);
    targetWebContents.once?.('render-process-gone', finish);

    timer = setTimeout(finish, timeoutMs);
    timer.unref?.();

    try {
      targetWebContents.send('app:before-quit-flush-request', requestId);
    } catch {
      finish();
    }
  });
};

const broadcastFocusLockSnapshot = (snapshot: FocusLockSnapshot) => {
  const targets = [
    mainWindow,
    focusFloatingWindowManager?.getWindow() ?? null,
  ];
  const sentWindowIds = new Set<number>();

  targets.forEach((targetWindow) => {
    if (!targetWindow || targetWindow.isDestroyed() || sentWindowIds.has(targetWindow.id)) {
      return;
    }
    sentWindowIds.add(targetWindow.id);
    safeWebContentsSend(targetWindow, 'focus-lock:snapshot', snapshot);
  });

  focusLockOverlayManager?.broadcastLockSnapshot(snapshot);
};

const broadcastFocusSessionSnapshot = (snapshot: FocusSessionSnapshot) => {
  const targets = [
    mainWindow,
    focusFloatingWindowManager?.getWindow() ?? null,
  ];
  const sentWindowIds = new Set<number>();

  targets.forEach((targetWindow) => {
    if (!targetWindow || targetWindow.isDestroyed() || sentWindowIds.has(targetWindow.id)) {
      return;
    }

    sentWindowIds.add(targetWindow.id);
    safeWebContentsSend(targetWindow, 'focus-session:snapshot', snapshot);
  });

  focusLockOverlayManager?.broadcastFocusSnapshot(snapshot);
  focusLockCoordinator?.syncFocusSessionSnapshot(snapshot);
  notificationManager?.syncFocusSessionSnapshot(snapshot);
  notifyFocusSessionCompleted(snapshot);
};

const notifyFocusPhaseChanged = (snapshot: FocusSessionSnapshot) => {
  const cycle = snapshot.cycle;
  const eventKey = [
    snapshot.startedAtMs ?? 'phase',
    cycle?.phase ?? '',
    cycle?.setIndex ?? 0,
    cycle?.roundInSet ?? 0,
  ].join(':');
  if (lastFocusPhaseChangedNotificationKey === eventKey) return;
  lastFocusPhaseChangedNotificationKey = eventKey;

  const targetWindow = getFocusCompletionNotificationTarget();
  safeWebContentsSend(targetWindow, 'focus-session:phase-changed', snapshot);
};

const isWindowVisiblyShowing = (
  win: ElectronBrowserWindow | null | undefined,
): boolean => {
  if (!win || win.isDestroyed()) {
    return false;
  }
  const minimized = typeof win.isMinimized === 'function' ? win.isMinimized() : false;
  return win.isVisible() && !minimized;
};

const getFocusCompletionNotificationTarget = (): ElectronBrowserWindow | null => {
  if (mainWindow && isWindowVisiblyShowing(mainWindow)) {
    return mainWindow;
  }

  const floatingWindow = focusFloatingWindowManager?.getWindow() ?? null;
  if (floatingWindow && isWindowVisiblyShowing(floatingWindow)) {
    return floatingWindow;
  }

  if (mainWindow && !mainWindow.isDestroyed()) {
    return mainWindow;
  }

  return null;
};

const notifyFocusSessionCompleted = (snapshot: FocusSessionSnapshot) => {
  if (snapshot.status !== 'completed' || snapshot.lastEvent !== 'completed') return;

  const eventKey = `${snapshot.startedAtMs ?? 'unknown'}:${snapshot.completedAtMs ?? 'completed'}`;
  if (lastFocusCompletionNotificationKey === eventKey) return;
  lastFocusCompletionNotificationKey = eventKey;

  const targetWindow = getFocusCompletionNotificationTarget();
  safeWebContentsSend(targetWindow, 'focus-session:completed', snapshot);
};

const broadcastFocusFloatingDisplaySettings = (
  settings: FocusFloatingDisplaySettings,
) => {
  const targets = [
    mainWindow,
    focusFloatingWindowManager?.getWindow() ?? null,
  ];
  const sentWindowIds = new Set<number>();

  targets.forEach((targetWindow) => {
    if (!targetWindow || targetWindow.isDestroyed() || sentWindowIds.has(targetWindow.id)) {
      return;
    }

    sentWindowIds.add(targetWindow.id);
    safeWebContentsSend(targetWindow, 'focus-floating:display-settings', settings);
  });
};

export const loadRendererWindowUrl = async (
  targetWindow: ElectronBrowserWindow,
  params: Record<string, string>,
) => {
  const trustedDevUrl = resolveTrustedDevServerUrl(process.env.VITE_DEV_SERVER_URL, app.isPackaged === true);
  if (trustedDevUrl) {
    const url = new URL(trustedDevUrl);
    Object.entries(params).forEach(([key, value]) => {
      url.searchParams.set(key, value);
    });
    await targetWindow.loadURL(url.toString());
    return;
  }

  await targetWindow.loadFile('dist/index.html', { query: params });
};

const isBackupInFlightSafe = (): boolean =>
  typeof isBackupOperationInFlight === 'function' ? Boolean(isBackupOperationInFlight()) : false;

const getActiveSharedAgentService = (): AIAgentService | null =>
  (typeof getSharedAIAgentService === 'function' ? getSharedAIAgentService() : null) ?? agentService;

const resetDailyMemoryConsolidationGuard = () => {
  try {
    const deletableStore = store as unknown as {
      delete?: (key: string) => void;
      set: (key: string, value: unknown) => void;
    };
    if (typeof deletableStore.delete === 'function') {
      deletableStore.delete(LAST_MEMORY_CONSOLIDATED_DATE_KEY);
    } else {
      deletableStore.set(LAST_MEMORY_CONSOLIDATED_DATE_KEY, '');
    }
  } catch {
    // Ignore store reset failure in test/mock environments.
  }
};

const clearStartupFocusTrayRetryTimer = () => {
  if (startupFocusTrayRetryTimer) {
    clearTimeout(startupFocusTrayRetryTimer);
    startupFocusTrayRetryTimer = null;
  }
};

const clearDietMediaCleanupTimer = () => {
  if (dietMediaCleanupTimer) {
    clearTimeout(dietMediaCleanupTimer);
    dietMediaCleanupTimer = null;
  }
};

const runDietMediaCleanupNow = async (): Promise<void> => {
  if (dietMediaCleanupInFlight) {
    return dietMediaCleanupInFlight;
  }
  if (isAppQuitting || isBackupInFlightSafe() || leaseManager?.isWriteLeaseActive()) {
    return;
  }
  let dietRecords: DBData['dietRecords'];
  try {
    dietRecords = getMainDB().data.dietRecords;
  } catch {
    return;
  }
  const userDataDir = app.getPath('userData');
  const task = cleanupOrphanedDietMediaFiles({
    userDataDir,
    dietRecords,
  })
    .then(() => undefined)
    .catch((error) => {
      console.warn('[DietMediaCleanup] Failed to clean orphaned diet media:', error);
    })
    .finally(() => {
      if (dietMediaCleanupInFlight === task) {
        dietMediaCleanupInFlight = null;
      }
    });
  dietMediaCleanupInFlight = task;
  return task;
};

const scheduleDietMediaCleanup = (delayMs = DIET_MEDIA_CLEANUP_DEBOUNCE_MS) => {
  if (isAppQuitting) {
    return;
  }
  clearDietMediaCleanupTimer();
  dietMediaCleanupTimer = setTimeout(() => {
    dietMediaCleanupTimer = null;
    void runDietMediaCleanupNow();
  }, delayMs);
  dietMediaCleanupTimer.unref?.();
};

const flushStartupDeferredFocusTray = async (
  activeTray: FocusDeferralTray,
  attempt = 0,
): Promise<void> => {
  clearStartupFocusTrayRetryTimer();
  if (
    isAppQuitting
    || focusDeferralTray !== activeTray
    || activeTray.getPendingCount() === 0
  ) {
    return;
  }

  const scheduleRetryIfAllowed = () => {
    if (isAppQuitting || focusDeferralTray !== activeTray || activeTray.getPendingCount() === 0) {
      return;
    }
    if (attempt >= STARTUP_FOCUS_TRAY_MAX_AUTO_RETRIES) {
      return;
    }
    startupFocusTrayRetryTimer = setTimeout(() => {
      startupFocusTrayRetryTimer = null;
      void flushStartupDeferredFocusTray(activeTray, attempt + 1);
    }, STARTUP_FOCUS_TRAY_RETRY_DELAY_MS);
    startupFocusTrayRetryTimer.unref?.();
  };

  if (leaseManager?.isWriteLeaseActive() || isBackupInFlightSafe()) {
    if (leaseManager) {
      broadcastExternalAgentLeaseChanged(leaseManager.getLeaseState());
    }
    emitExternalAgentHubUpdated();
    scheduleRetryIfAllowed();
    return;
  }

  try {
    const result = await activeTray.flushPendingFocusCompletions();
    if (isAppQuitting || focusDeferralTray !== activeTray) {
      return;
    }
    if (leaseManager) {
      broadcastExternalAgentLeaseChanged(leaseManager.getLeaseState());
    }
    emitExternalAgentHubUpdated();

    if (result.failedCount > 0 || result.remainingItems.length > 0) {
      console.error(
        '[ExternalBridge] Failed to auto-flush persisted deferred focus items on startup:',
        result.errors,
      );
      scheduleRetryIfAllowed();
    }
  } catch (error) {
    if (isAppQuitting || focusDeferralTray !== activeTray) {
      return;
    }
    console.error(
      '[ExternalBridge] Unexpected error while auto-flushing persisted deferred focus items on startup:',
      error,
    );
    if (leaseManager) {
      broadcastExternalAgentLeaseChanged(leaseManager.getLeaseState());
    }
    emitExternalAgentHubUpdated();
    scheduleRetryIfAllowed();
  }
};

const clearFocusDeferralTrayCompletely = async (): Promise<void> => {
  clearStartupFocusTrayRetryTimer();
  focusDeferralTray?.clear();
  const trayFilePath = path.join(app.getPath('userData'), 'focus-deferral-tray.json');
  await fs.promises.rm(trayFilePath, { force: true }).catch(() => undefined);
};

const purgeExternalUndoHistoryCompletely = async (): Promise<void> => {
  const undoRoot = path.join(app.getPath('userData'), 'bridge-undo');
  await fs.promises.rm(undoRoot, { recursive: true, force: true }).catch(() => undefined);
  await externalAuditStore?.clearAll();
  emitExternalAgentHubUpdated();
};

const cancelAndDrainActiveAIRuns = async (timeoutMs = 2_000): Promise<void> => {
  cancelAllAIRuns();
  const sharedAgent = getActiveSharedAgentService();
  if (!sharedAgent?.hasActiveRun()) {
    return;
  }
  const deadline = Date.now() + timeoutMs;
  while (sharedAgent.hasActiveRun() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  if (sharedAgent.hasActiveRun()) {
    throw new Error('AI 助手仍有任务正在收尾，请稍等几秒后再执行此操作');
  }
};

const resetStateAfterDatabaseChange = () => {
  if (typeof resetNotesFtsInitialized === 'function') {
    resetNotesFtsInitialized();
  }
  if (typeof resetSharedAIMemoryCache === 'function') {
    resetSharedAIMemoryCache();
  }
  resetDailyMemoryConsolidationGuard();
  getActiveSharedAgentService()?.resetAfterDatabaseChange();
};

const setupFocusSessionRuntime = () => {
  const focusCommands = createMainProcessFocusSessionCommands({
    deferFocusPersistence: () =>
      (leaseManager?.isWriteLeaseActive() ?? false) || isBackupInFlightSafe(),
    onDeferFocusSession: async (log) => {
      if (!focusDeferralTray) {
        throw new Error('专注延后暂存通道不可用');
      }
      const item = focusDeferralTray.enqueueFocusCompletion(log, log.tag || '专注完成');
      const persisted = focusDeferralTray.waitForPersistence
        ? await focusDeferralTray.waitForPersistence()
        : true;
      if (!persisted) {
        focusDeferralTray.removeDeferredItem?.(item.id);
        throw new Error('专注延后暂存盘写入失败');
      }
    },
  });
  const directExternalBatchFocusCommands = createMainProcessFocusSessionCommands({
    bypassExternalWriteLeaseGuard: true,
  });
  focusSessionRuntime = createFocusSessionRuntime({
    addFocusSession: async (log, writeOptions) => {
      if (
        writeOptions?.externalBatchId
        && !isBackupInFlightSafe()
        && leaseManager?.isActiveExternalBatch(writeOptions.externalBatchId)
      ) {
        return directExternalBatchFocusCommands.addFocusSession(log, writeOptions);
      }
      return focusCommands.addFocusSession(log, writeOptions);
    },
    recoveryDraftStore: createStoreBackedRecoveryDraftStore(store),
    getDayStartHour: () => {
      try {
        return getMainDB().data.settings?.schedule?.dayStartHour ?? 0;
      } catch {
        return 0;
      }
    },
    onPersistFailed: async (log) => {
      if (!focusDeferralTray) {
        return false;
      }
      const item = focusDeferralTray.enqueueFocusCompletion(log, log.tag || '专注完成');
      const persisted = focusDeferralTray.waitForPersistence
        ? await focusDeferralTray.waitForPersistence()
        : true;
      if (!persisted) {
        focusDeferralTray.removeDeferredItem?.(item.id);
        return false;
      }
      return true;
    },
    onPersistError: (error, snapshot) => {
      const message = error instanceof Error ? error.message : String(error);
      console.error('[focusSessionRuntime] Focus session persistence failed:', error);
      const payload = {
        message,
        snapshot,
        timestamp: new Date().toISOString(),
      };
      const targets = [
        mainWindow,
        focusFloatingWindowManager?.getWindow() ?? null,
      ];
      const sentWindowIds = new Set<number>();
      targets.forEach((targetWindow) => {
        if (!targetWindow || targetWindow.isDestroyed() || sentWindowIds.has(targetWindow.id)) {
          return;
        }
        sentWindowIds.add(targetWindow.id);
        safeWebContentsSend(targetWindow, 'lifemanager:focus-persist-error', payload);
      });
    },
    emitSnapshot: broadcastFocusSessionSnapshot,
    onPhaseChanged: notifyFocusPhaseChanged,
  });
};

let cachedFocusLockExtensionToken: string | null = null;

const FOCUS_LOCK_TOKEN_ENCRYPTED_PREFIX = 'enc:safeStorage:';

const encodeFocusLockTokenForStore = (token: string): string => {
  try {
    if (electron.safeStorage?.isEncryptionAvailable?.()) {
      return `${FOCUS_LOCK_TOKEN_ENCRYPTED_PREFIX}${electron.safeStorage.encryptString(token).toString('base64')}`;
    }
  } catch (err) {
    console.warn('[focusLock] safeStorage encrypt failed, storing raw fallback:', err);
  }
  return token;
};

const decodeFocusLockTokenFromStore = (raw: unknown): { token: string | null; needsMigration: boolean } => {
  if (typeof raw !== 'string') return { token: null, needsMigration: false };
  const trimmed = raw.trim();
  if (!trimmed) return { token: null, needsMigration: false };
  if (trimmed.startsWith(FOCUS_LOCK_TOKEN_ENCRYPTED_PREFIX)) {
    const b64 = trimmed.slice(FOCUS_LOCK_TOKEN_ENCRYPTED_PREFIX.length);
    try {
      if (electron.safeStorage?.isEncryptionAvailable?.()) {
        const decrypted = electron.safeStorage.decryptString(Buffer.from(b64, 'base64')).trim();
        return { token: decrypted.length >= 32 ? decrypted : null, needsMigration: false };
      }
    } catch {
      return { token: null, needsMigration: false };
    }
    return { token: null, needsMigration: false };
  }
  if (trimmed.length >= 32) {
    return {
      token: trimmed,
      needsMigration: Boolean(electron.safeStorage?.isEncryptionAvailable?.()),
    };
  }
  return { token: null, needsMigration: false };
};

const getOrCreateFocusLockExtensionToken = (): string => {
  if (cachedFocusLockExtensionToken && cachedFocusLockExtensionToken.length >= 32) {
    return cachedFocusLockExtensionToken;
  }
  const existing = store?.get?.(FOCUS_LOCK_EXTENSION_TOKEN_STORE_KEY);
  const decoded = decodeFocusLockTokenFromStore(existing);
  if (decoded.token) {
    cachedFocusLockExtensionToken = decoded.token;
    if (decoded.needsMigration) {
      try {
        store?.set?.(FOCUS_LOCK_EXTENSION_TOKEN_STORE_KEY, encodeFocusLockTokenForStore(decoded.token));
      } catch {
        // ignore migration write failure
      }
    }
    return cachedFocusLockExtensionToken;
  }
  const generated = `lmfg_${randomBytes(24).toString('hex')}`;
  cachedFocusLockExtensionToken = generated;
  try {
    store?.set?.(FOCUS_LOCK_EXTENSION_TOKEN_STORE_KEY, encodeFocusLockTokenForStore(generated));
  } catch (err) {
    console.warn('[focusLock] Failed to persist extension token:', err);
  }
  return generated;
};

const rotateFocusLockExtensionToken = (): FocusLockExtensionPairingInfo => {
  const generated = `lmfg_${randomBytes(24).toString('hex')}`;
  cachedFocusLockExtensionToken = generated;
  try {
    store?.set?.(FOCUS_LOCK_EXTENSION_TOKEN_STORE_KEY, encodeFocusLockTokenForStore(generated));
  } catch (err) {
    console.warn('[focusLock] Failed to rotate extension token:', err);
  }
  focusLockCoordinator?.resetExtensionHeartbeat();
  return getFocusLockPairingInfo();
};

const getFocusLockPairingInfo = (): FocusLockExtensionPairingInfo => {
  const status = focusLockCoordinator?.getExtensionStatus() ?? {
    connected: false,
    lastHeartbeatAtMs: null,
    incognitoAllowed: null,
    activeRuleCount: 0,
    bridgePort: externalBridgeServer?.getPort() ?? null,
  };
  return {
    token: getOrCreateFocusLockExtensionToken(),
    port: externalBridgeServer?.getPort() ?? null,
    preferredPorts: FOCUS_LOCK_PREFERRED_BRIDGE_PORTS,
    connected: status.connected,
    extensionStatus: status,
  };
};

let mainWindowLockedOffscreen = false;
let mainWindowAutoFullscreenByLock = false;
let savedApplicationMenuBeforeLock: electron.Menu | null = null;
let applicationMenuSuppressedByLock = false;
let isEnforcingOffscreenMainWindow = false;

const VALID_FOCUS_LOCK_MODES = new Set<FocusLockMode>(['off', 'offscreen', 'work-focus']);

const getElectronMenu = (): typeof electron.Menu | null => {
  try {
    return electron.Menu ?? null;
  } catch {
    return null;
  }
};

const suppressApplicationMenuForLock = (): void => {
  if (applicationMenuSuppressedByLock) return;
  const menuApi = getElectronMenu();
  if (!menuApi || typeof menuApi.setApplicationMenu !== 'function') {
    return;
  }
  try {
    savedApplicationMenuBeforeLock = typeof menuApi.getApplicationMenu === 'function'
      ? menuApi.getApplicationMenu()
      : null;
    menuApi.setApplicationMenu(null);
    applicationMenuSuppressedByLock = true;
  } catch (err) {
    console.warn('[focusLock] Failed to suppress application menu:', err);
  }
};

const restoreApplicationMenuAfterLock = (): void => {
  if (!applicationMenuSuppressedByLock) return;
  const menuApi = getElectronMenu();
  const menuToRestore = savedApplicationMenuBeforeLock;
  savedApplicationMenuBeforeLock = null;
  applicationMenuSuppressedByLock = false;
  if (!menuApi || typeof menuApi.setApplicationMenu !== 'function') {
    return;
  }
  try {
    menuApi.setApplicationMenu(menuToRestore);
  } catch (err) {
    console.warn('[focusLock] Failed to restore application menu:', err);
  }
};

const isOffscreenLockEnforcing = (): boolean => {
  const snap = focusLockCoordinator?.getSnapshot();
  return Boolean(snap && snap.enforcing && snap.mode === 'offscreen');
};

const assertExternalDialogAllowed = (): void => {
  const decision = focusLockCoordinator?.getGateDecision('open-external');
  if (decision && !decision.allowed) {
    throw new Error(decision.reason ?? '当前处于离屏锁屏模式，暂不允许打开系统文件或外部程序。');
  }
};

export interface HandleExportArtifactActionDeps {
  action: 'open' | 'reveal';
  artifactId: unknown;
  checkFocusLockAllowed: () => { allowed: boolean; reason?: string };
  registry: Pick<ExportArtifactRegistry, 'verifyFileMatchesArtifact'>;
  getUserDataDir: () => string;
  openPath: (targetPath: string) => Promise<string>;
  showItemInFolder: (targetPath: string) => void;
}

export const handleExportArtifactIpcAction = async (
  deps: HandleExportArtifactActionDeps,
): Promise<ExportArtifactActionResult> => {
  const gate = deps.checkFocusLockAllowed();
  if (!gate.allowed) {
    return {
      ok: false,
      errorCode: 'FOCUS_LOCKED',
      errorMessage: gate.reason ?? '当前处于专注锁定期间，暂无法打开外部图片或文件夹',
    };
  }
  if (
    typeof deps.artifactId !== 'string'
    || deps.artifactId.trim().length === 0
    || deps.artifactId.length > 128
  ) {
    return {
      ok: false,
      errorCode: 'INVALID_ARTIFACT_ID',
      errorMessage: '导出图片标识无效',
    };
  }
  const verified = await deps.registry.verifyFileMatchesArtifact(deps.artifactId.trim(), {
    userDataDir: deps.getUserDataDir(),
  });
  if (!verified.ok) {
    return {
      ok: false,
      errorCode: verified.errorCode,
      errorMessage: verified.errorMessage,
    };
  }
  if (deps.action === 'open') {
    const openErr = await deps.openPath(verified.realPath);
    if (typeof openErr === 'string' && openErr.trim().length > 0) {
      return {
        ok: false,
        errorCode: 'OPEN_FAILED',
        errorMessage: '打开导出图片失败，请检查系统默认图片查看器',
      };
    }
    return { ok: true };
  }
  deps.showItemInFolder(verified.realPath);
  return { ok: true };
};

const enforceMainWindowOffscreenState = (targetWin: ElectronBrowserWindow | null): void => {
  if (!targetWin || targetWin.isDestroyed() || !isOffscreenLockEnforcing() || isEnforcingOffscreenMainWindow) {
    return;
  }
  isEnforcingOffscreenMainWindow = true;
  try {
    if (targetWin.isMinimized?.()) {
      targetWin.restore?.();
    }
    if (!targetWin.isVisible?.()) {
      targetWin.show?.();
    }
    targetWin.setAlwaysOnTop?.(true, 'screen-saver');
    targetWin.setClosable?.(false);
    targetWin.setMinimizable?.(false);
    if (process.platform === 'darwin') {
      if (!targetWin.isKiosk?.()) {
        targetWin.setKiosk?.(true);
      }
    } else if (!targetWin.isFullScreen?.()) {
      mainWindowAutoFullscreenByLock = true;
      targetWin.setFullScreen?.(true);
    }
    targetWin.focus?.();
  } finally {
    isEnforcingOffscreenMainWindow = false;
  }
};

const applyMainWindowFocusLockVisuals = (enforcing: boolean, mode: FocusLockMode): void => {
  const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
  if (enforcing && mode === 'offscreen') {
    mainWindowLockedOffscreen = true;
    focusFloatingWindowManager?.hide();
    suppressApplicationMenuForLock();
    trayManager?.setFocusLockNotice?.('离屏锁屏中');
    if (win) {
      if (win.isMinimized?.()) {
        win.restore?.();
      }
      if (!win.isVisible?.()) {
        win.show?.();
      }
      win.setAlwaysOnTop?.(true, 'screen-saver');
      win.setClosable?.(false);
      win.setMinimizable?.(false);
      if (process.platform === 'darwin') {
        win.setKiosk?.(true);
      } else if (!win.isFullScreen?.()) {
        mainWindowAutoFullscreenByLock = true;
        win.setFullScreen?.(true);
      }
      win.focus?.();
    }
    void focusLockOverlayManager?.syncSecondaryOffscreenOverlays(true);
    return;
  }

  const wasLockedOffscreen = mainWindowLockedOffscreen;
  const shouldExitAutoFullscreen = mainWindowAutoFullscreenByLock;
  mainWindowLockedOffscreen = false;
  mainWindowAutoFullscreenByLock = false;
  restoreApplicationMenuAfterLock();

  if (wasLockedOffscreen && win) {
    if (process.platform === 'darwin' && win.isKiosk?.()) {
      win.setKiosk?.(false);
    } else if (process.platform !== 'darwin' && shouldExitAutoFullscreen && win.isFullScreen?.()) {
      win.setFullScreen?.(false);
    }
    win.setAlwaysOnTop?.(false);
    win.setClosable?.(true);
    win.setMinimizable?.(true);
  }
  void focusLockOverlayManager?.syncSecondaryOffscreenOverlays(false);

  if (enforcing && mode === 'work-focus') {
    trayManager?.setFocusLockNotice?.('工作防分心锁定中');
  } else {
    trayManager?.setFocusLockNotice?.(null);
    focusLockOverlayManager?.hideAll();
  }
};

const releaseFocusLockFailOpen = (reason: string): void => {
  if (focusLockCoordinator?.getSnapshot().active) {
    console.warn(`[focusLock] Releasing focus lock fail-open (${reason})`);
    focusLockCoordinator.disarmLock();
  }
  focusLockActiveAppMonitor?.stop();
  focusLockOverlayManager?.hideAll();
  applyMainWindowFocusLockVisuals(false, 'off');
};

const setupFocusLockOverlayManager = () => {
  if (focusLockOverlayManager) return;
  focusLockOverlayManager = createOverlayWindowManager({
    BrowserWindowCtor: BrowserWindow,
    screen,
    getMainWindow: () => mainWindow,
    loadWindowUrl: loadRendererWindowUrl,
    getBackgroundColor: () => {
      try {
        const snapshot = getStartupThemeSnapshot();
        return snapshot.colorMode === 'dark' || snapshot.colorScheme === 'dark'
          ? DARK_PAPER_BACKGROUND
          : LIGHT_PAPER_BACKGROUND;
      } catch {
        return DARK_PAPER_BACKGROUND;
      }
    },
    iconPath: getAppIconPath(),
    preloadPath: path.join(__dirname, 'preload.mjs'),
    onOverlayProcessAbnormal: ({ kind }) => {
      if (kind !== 'nudge') return;
      focusLockCoordinator?.dismissBlockedAppPrompt();
      const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
      if (win) {
        if (win.isMinimized?.()) {
          win.restore?.();
        }
        if (!win.isVisible?.()) {
          win.show?.();
        }
        win.focus?.();
      }
    },
  });
};

const setupFocusLockdown = () => {
  if (focusLockCoordinator) return;
  focusLockActiveAppMonitor = createActiveAppMonitor({
    getSettings: () =>
      focusLockCoordinator?.getActiveSettings()
      ?? normalizeFocusLockSettings(getMainDB().data.settings?.focus?.lock),
    onBlockedAppDetected: (event) => {
      focusLockCoordinator?.reportBlockedApp(event);
    },
    onError: (err) => {
      console.warn('[focusLock:activeAppMonitor] Probe warning:', err);
    },
  });
  focusLockCoordinator = createFocusLockCoordinator({
    getSettings: () => getMainDB().data.settings?.focus?.lock,
    getFocusSnapshot: () => focusSessionRuntime?.getSnapshot() ?? null,
    stopFocusSession: async ({ save }) => {
      await focusSessionRuntime?.stop({ save });
    },
    getBridgePort: () => externalBridgeServer?.getPort() ?? null,
    earlyExitStore: createStoreBackedEarlyExitStore(store),
    onSnapshotChanged: broadcastFocusLockSnapshot,
    onEnforcingChanged: ({ enforcing, mode }) => {
      applyMainWindowFocusLockVisuals(enforcing, mode);
      if (enforcing && mode === 'work-focus') {
        focusLockActiveAppMonitor?.start();
      } else {
        focusLockActiveAppMonitor?.stop();
      }
    },
    onBlockedAppPromptChanged: (prompt) => {
      if (prompt) {
        void focusLockOverlayManager?.showBlockedAppOverlay(prompt);
      } else {
        focusLockOverlayManager?.hideBlockedAppOverlay();
      }
    },
  });
};

const exportFocusLockExtension = async (): Promise<FocusLockExtensionExportResult> =>
  exportFocusLockExtensionBundle({
    dialog,
    shell: electron.shell,
    getParentWindow: () => mainWindow,
    resourcesPath: process.resourcesPath,
    appRootPath: process.env.APP_ROOT || path.join(__dirname, '..'),
  });

function registerFocusLockdownIpcHandlers () {
  if (focusLockIpcRegistered) return;
  focusLockIpcRegistered = true;
  registerFocusLockIpc({
    getCoordinator: () => focusLockCoordinator,
    getFocusStatus: () => focusSessionRuntime?.getSnapshot().status ?? null,
    getPairingInfo: getFocusLockPairingInfo,
    rotateExtensionToken: rotateFocusLockExtensionToken,
    exportExtensionBundle: exportFocusLockExtension,
    revealMainFocusWindow: revealFocusTimerInMainWindow,
    consumeRecoveryNotice: async () => {
      if (focusRecoveryStartupPromise) {
        await focusRecoveryStartupPromise;
      }
      const notice = pendingFocusLockRecoveryNotice;
      pendingFocusLockRecoveryNotice = null;
      return notice;
    },
  });
}

const setupFocusFloatingWindowManager = () => {
  focusFloatingWindowManager = createFocusFloatingWindowManager({
    BrowserWindowCtor: BrowserWindow,
    screen,
    store,
    loadWindowUrl: loadRendererWindowUrl,
    revealMainWindow: revealFocusTimerInMainWindow,
    onDisplaySettingsChanged: broadcastFocusFloatingDisplaySettings,
    getBackgroundColor: () => {
      try {
        const snapshot = getStartupThemeSnapshot();
        return snapshot.colorMode === 'dark' || snapshot.colorScheme === 'dark'
          ? DARK_PAPER_BACKGROUND
          : LIGHT_PAPER_BACKGROUND;
      } catch {
        return LIGHT_PAPER_BACKGROUND;
      }
    },
    iconPath: getAppIconPath(),
    preloadPath: path.join(__dirname, 'preload.mjs'),
  });
};

const isFocusFloatingDebugEnabled = (): boolean =>
  !app.isPackaged
  || process.env.LM_ENABLE_FOCUS_DEBUG === '1'
  || Boolean(process.env.VITEST);

function registerFocusIpc () {
  if (focusIpcRegistered) return;
  focusIpcRegistered = true;

  ipcMain.handle('focus-session:get-snapshot', (event) => {
    assertTrustedMainOrFocusAuxiliarySender(event, 'focus-session:get-snapshot');
    return focusSessionRuntime?.getSnapshot() ?? null;
  });
  ipcMain.handle('focus-session:set-idle-preview', (event, preview: FocusSessionIdlePreviewInput) => {
    assertMainWindowSender(event, 'focus-session:set-idle-preview');
    return focusSessionRuntime?.setIdlePreview(preview) ?? null;
  });
  const assertNoBackupRestoreInFlight = (): void => {
    if (activeBackupOpKind === 'restore') {
      throw new Error('正在恢复备份包，请等待恢复完成后再操作专注计时');
    }
  };

  ipcMain.handle('focus-session:start', async (event, input: FocusSessionStartInput) => {
    assertMainWindowSender(event, 'focus-session:start');
    // LIFE-01: 备份恢复（破坏性换库）或外部写租约期间禁止启动新专注或重新布防锁定；只读导出期间允许专注完成延后暂存（STOR-4）。
    assertNoBackupRestoreInFlight();
    leaseManager?.assertCanHumanEdit('focus-session:start');
    const rawLockMode = input?.lockMode;
    if (
      rawLockMode !== undefined
      && (typeof rawLockMode !== 'string' || !VALID_FOCUS_LOCK_MODES.has(rawLockMode as FocusLockMode))
    ) {
      throw new Error('专注锁定模式参数无效');
    }
    const startResult = await focusSessionRuntime?.startDetailed(input);
    const snapshot = startResult?.snapshot ?? null;
    if (startResult?.didStartNewSession && snapshot && snapshot.status === 'running') {
      const requestedMode: FocusLockMode = (rawLockMode as FocusLockMode | undefined) ?? 'off';
      if (requestedMode !== 'off') {
        try {
          focusLockCoordinator?.armLock(requestedMode);
        } catch (lockError) {
          await focusSessionRuntime?.stop({ save: false }).catch((stopError) => {
            console.warn('[focusLock] Failed to rollback unlocked session after armLock error:', stopError);
          });
          throw lockError;
        }
      } else if (!focusLockCoordinator?.getSnapshot().active) {
        focusLockCoordinator?.disarmLock();
      }
    }
    return snapshot;
  });
  ipcMain.handle('focus-session:pause', (event) => {
    assertTrustedMainOrFloatingSender(event, 'focus-session:pause');
    assertNoBackupRestoreInFlight();
    const decision = focusLockCoordinator?.getGateDecision('focus-pause');
    if (decision && !decision.allowed) {
      throw new Error(decision.reason ?? '当前处于专注锁定中，无法暂停');
    }
    return focusSessionRuntime?.pause();
  });
  ipcMain.handle('focus-session:resume', (event) => {
    assertTrustedMainOrFloatingSender(event, 'focus-session:resume');
    assertNoBackupRestoreInFlight();
    return focusSessionRuntime?.resume();
  });
  ipcMain.handle('focus-session:skip-break', (event) => {
    assertTrustedMainOrFloatingSender(event, 'focus-session:skip-break');
    assertNoBackupRestoreInFlight();
    return focusSessionRuntime?.skipBreak();
  });
  ipcMain.handle('focus-session:stop', async (event, options: FocusSessionStopOptions) => {
    assertTrustedMainOrFloatingSender(event, 'focus-session:stop');
    assertNoBackupRestoreInFlight();
    const decision = focusLockCoordinator?.getGateDecision('focus-stop');
    if (decision && !decision.allowed) {
      throw new Error(decision.reason ?? '当前处于专注锁定中，请先使用紧急解锁');
    }
    return focusSessionRuntime?.stop(options);
  });
  ipcMain.handle('focus-log:mutate', async (event, payload: FocusLogMutateRequest) => {
    assertMainWindowSender(event, 'focus-log:mutate');
    assertNoBackupInFlight();
    return executeFocusLogMutate(payload, {
      assertCanMutate: (channel) => {
        leaseManager?.assertCanHumanEdit(channel);
      },
    });
  });
  ipcMain.handle('focus-floating:show', async (event) => {
    assertTrustedMainOrFloatingSender(event, 'focus-floating:show');
    if (isOffscreenLockEnforcing()) {
      return false;
    }
    await focusFloatingWindowManager?.show();
    return focusFloatingWindowManager?.isVisible() ?? false;
  });
  ipcMain.handle('focus-floating:hide', (event) => {
    assertTrustedMainOrFloatingSender(event, 'focus-floating:hide');
    focusFloatingWindowManager?.hide();
    return false;
  });
  ipcMain.handle('focus-floating:toggle', async (event) => {
    assertTrustedMainOrFloatingSender(event, 'focus-floating:toggle');
    if (isOffscreenLockEnforcing()) {
      return false;
    }
    return focusFloatingWindowManager?.toggle() ?? false;
  });
  ipcMain.handle('focus-floating:reveal-main', (event) => {
    assertTrustedMainOrFloatingSender(event, 'focus-floating:reveal-main');
    focusFloatingWindowManager?.revealMainWindow();
    return true;
  });
  ipcMain.handle('focus-floating:get-display-settings', (event) => {
    assertTrustedMainOrFloatingSender(event, 'focus-floating:get-display-settings');
    return focusFloatingWindowManager?.getDisplaySettings() ?? DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS;
  });
  ipcMain.removeHandler?.('focus-floating:get-debug-snapshot');
  if (isFocusFloatingDebugEnabled()) {
    ipcMain.handle('focus-floating:get-debug-snapshot', (event) => {
      assertTrustedMainOrFloatingSender(event, 'focus-floating:get-debug-snapshot');
      return focusFloatingWindowManager?.getDebugSnapshot() ?? {
        displaySettings: DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS,
        windowBounds: null,
        contentBounds: null,
        visible: false,
        destroyed: true,
        pendingProgrammaticResize: null,
        url: null,
      };
    });
  }
  ipcMain.handle('focus-floating:update-display-settings', (event, patch: Partial<FocusFloatingDisplaySettings>) => {
    assertTrustedMainOrFloatingSender(event, 'focus-floating:update-display-settings');
    const settings = focusFloatingWindowManager?.updateDisplaySettings(patch) ?? DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS;
    return settings;
  });
  ipcMain.handle('focus-floating:move-by-delta', (
    event,
    delta: FocusFloatingWindowDelta,
  ) => {
    assertTrustedMainOrFloatingSender(event, 'focus-floating:move-by-delta');
    return focusFloatingWindowManager?.moveByDelta(delta) ?? false;
  });
  ipcMain.handle('focus-floating:resize-by-delta', (
    event,
    delta: FocusFloatingWindowResizeDelta,
  ) => {
    assertTrustedMainOrFloatingSender(event, 'focus-floating:resize-by-delta');
    return focusFloatingWindowManager?.resizeByDelta(delta) ?? false;
  });
}

let currentTempColorModeOverride: TempColorModeOverridePayload = null;
let nativeThemeUpdatedListenerRegistered = false;

const sanitizeTempColorModeOverride = (raw: unknown): TempColorModeOverridePayload => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const candidate = raw as { colorMode?: unknown; pref?: unknown };
  if (
    (candidate.colorMode === 'light' || candidate.colorMode === 'dark')
    && (candidate.pref === 'schedule' || candidate.pref === 'system')
  ) {
    return {
      colorMode: candidate.colorMode,
      pref: candidate.pref,
    };
  }
  return null;
};

const isSameTempColorModeOverride = (
  left: TempColorModeOverridePayload,
  right: TempColorModeOverridePayload,
): boolean => (
  left === right
  || (Boolean(left) && Boolean(right) && left!.colorMode === right!.colorMode && left!.pref === right!.pref)
);

const broadcastTempColorModeOverride = (override: TempColorModeOverridePayload) => {
  sendToRendererRoles(['main', 'focus-floating'], 'appearance:temp-override-changed', override);
};

const getStartupThemeSnapshot = (): StartupThemeSnapshot => {
  const settings = getMainDB().data.settings;
  const base = resolveStartupAppearance(
    settings,
    new Date(),
    Boolean(electron.nativeTheme?.shouldUseDarkColors),
  );
  if (
    currentTempColorModeOverride
    && currentTempColorModeOverride.pref === base.colorModePref
  ) {
    const effectiveColorMode = currentTempColorModeOverride.colorMode;
    return {
      ...base,
      colorMode: effectiveColorMode,
      colorScheme: effectiveColorMode,
      backgroundColor: effectiveColorMode === 'dark' ? DARK_PAPER_BACKGROUND : LIGHT_PAPER_BACKGROUND,
    };
  }
  return base;
};

const syncAppearanceBackgroundColors = () => {
  try {
    const snapshot = getStartupThemeSnapshot();
    const bg = snapshot.colorMode === 'dark' || snapshot.colorScheme === 'dark'
      ? DARK_PAPER_BACKGROUND
      : LIGHT_PAPER_BACKGROUND;
    if (mainWindow && !mainWindow.isDestroyed() && typeof mainWindow.setBackgroundColor === 'function') {
      mainWindow.setBackgroundColor(bg);
    }
    focusFloatingWindowManager?.syncBackgroundColor();
    focusLockOverlayManager?.syncThemeSnapshot?.({
      ...snapshot,
      backgroundColor: bg,
    });
  } catch {
    // Ignore background sync failures if DB is not initialized or window is closing.
  }
};

const reconcileTempColorModeOverride = (options?: { broadcastIfCleared?: boolean }): boolean => {
  if (!currentTempColorModeOverride) {
    return false;
  }
  let currentPref: string | undefined;
  try {
    const settings = getMainDB().data.settings;
    currentPref = resolveStartupAppearance(
      settings,
      new Date(),
      Boolean(electron.nativeTheme?.shouldUseDarkColors),
    ).colorModePref;
  } catch {
    return false;
  }
  if (currentTempColorModeOverride.pref !== currentPref) {
    currentTempColorModeOverride = null;
    if (options?.broadcastIfCleared !== false) {
      broadcastTempColorModeOverride(null);
    }
    return true;
  }
  return false;
};

const handleNativeThemeUpdated = () => {
  if (isAppQuitting) {
    return;
  }
  reconcileTempColorModeOverride({ broadcastIfCleared: true });
  syncAppearanceBackgroundColors();
};

const getStartupSnapshot = (): StartupSnapshot => {
  const dbData = getMainDB().data;
  return {
    ...getStartupThemeSnapshot(),
    showSplashScreen: dbData.settings?.interface?.showSplashScreen !== false,
  };
};

function registerStartupSnapshotIpc () {
  if (
    !nativeThemeUpdatedListenerRegistered
    && electron.nativeTheme
    && typeof electron.nativeTheme.on === 'function'
  ) {
    nativeThemeUpdatedListenerRegistered = true;
    electron.nativeTheme.on('updated', handleNativeThemeUpdated);
  }

  ipcMain.on('app:get-startup-theme-snapshot', (event) => {
    try {
      assertTrustedMainOrFocusAuxiliarySender(event, 'app:get-startup-theme-snapshot');
      reconcileTempColorModeOverride({ broadcastIfCleared: true });
      event.returnValue = getStartupThemeSnapshot();
    } catch {
      event.returnValue = null;
    }
  });

  ipcMain.on('app:get-startup-snapshot', (event) => {
    try {
      assertMainWindowSender(event, 'app:get-startup-snapshot');
      reconcileTempColorModeOverride({ broadcastIfCleared: true });
      event.returnValue = getStartupSnapshot();
    } catch {
      event.returnValue = null;
    }
  });

  ipcMain.on('appearance:temp-override-sync', (event, rawOverride: unknown) => {
    try {
      assertMainWindowSender(event, 'appearance:temp-override-sync');
    } catch {
      return;
    }
    let nextOverride = sanitizeTempColorModeOverride(rawOverride);
    if (nextOverride) {
      try {
        const currentPref = resolveStartupAppearance(
          getMainDB().data.settings,
          new Date(),
          Boolean(electron.nativeTheme?.shouldUseDarkColors),
        ).colorModePref;
        if (nextOverride.pref !== currentPref) {
          nextOverride = null;
        }
      } catch {
        nextOverride = null;
      }
    }
    const changed = !isSameTempColorModeOverride(currentTempColorModeOverride, nextOverride);
    currentTempColorModeOverride = nextOverride;
    if (changed) {
      broadcastTempColorModeOverride(nextOverride);
    }
    syncAppearanceBackgroundColors();
  });

  ipcMain.on('appearance:temp-override-get', (event) => {
    try {
      assertTrustedMainOrFloatingSender(event, 'appearance:temp-override-get');
      reconcileTempColorModeOverride({ broadcastIfCleared: true });
      event.returnValue = currentTempColorModeOverride;
    } catch {
      event.returnValue = null;
    }
  });
}

const getPersistedUiZoomFactor = (): number => {
  if (pendingUiZoomFactor !== null) {
    return pendingUiZoomFactor;
  }
  if (activeZoomFlushFactor !== null) {
    return activeZoomFlushFactor;
  }
  if (pendingZoomFallbackOverride !== null) {
    return pendingZoomFallbackOverride;
  }
  try {
    return normalizeZoomFactor(getMainDB().data.settings?.interface?.uiZoomFactor);
  } catch {
    return DEFAULT_ZOOM_FACTOR;
  }
};

const applyMainWindowZoomFactor = (
  targetWindow: ElectronBrowserWindow | null,
  factor: number,
  options?: { notify?: boolean; silent?: boolean },
): number => {
  const normalized = normalizeZoomFactor(factor);
  if (targetWindow && !targetWindow.isDestroyed()) {
    targetWindow.webContents.setZoomFactor(normalized);
    if (options?.notify) {
      const bounds = typeof targetWindow.getBounds === 'function' ? targetWindow.getBounds() : null;
      const windowWidth =
        bounds && typeof bounds.width === 'number' && Number.isFinite(bounds.width) && bounds.width > 0
          ? bounds.width
          : null;
      const effectiveCssWidth = windowWidth !== null ? windowWidth / normalized : null;
      const viewportCompressed =
        effectiveCssWidth !== null && effectiveCssWidth < 780 && normalized > DEFAULT_ZOOM_FACTOR;
      targetWindow.webContents.send('lifemanager:zoom-changed', {
        factor: normalized,
        percent: Math.round(normalized * 100),
        ...(options.silent ? { silent: true } : {}),
        ...(viewportCompressed ? { viewportCompressed: true } : {}),
      });
    }
  }
  return normalized;
};

let uiZoomPersistTimer: ReturnType<typeof setTimeout> | null = null;
let pendingUiZoomFactor: number | null = null;
let activeZoomFlushFactor: number | null = null;
let pendingZoomFallbackOverride: number | null = null;

const flushUiZoomFactorPersist = async (): Promise<boolean> => {
  if (pendingUiZoomFactor === null) return true;
  if (leaseManager?.isWriteLeaseActive() || isBackupInFlightSafe()) {
    return false;
  }
  const factorToPersist = pendingUiZoomFactor;
  pendingUiZoomFactor = null;
  activeZoomFlushFactor = factorToPersist;
  try {
    const persisted = await updateMainDBUiZoomFactor(factorToPersist);
    if (persisted === null) {
      if (pendingUiZoomFactor === null) {
        pendingUiZoomFactor = factorToPersist;
      }
      return false;
    }
    pendingZoomFallbackOverride = null;
    return true;
  } finally {
    if (activeZoomFlushFactor === factorToPersist) {
      activeZoomFlushFactor = null;
    }
  }
};

const flushPendingZoomSave = async (): Promise<void> => {
  if (uiZoomPersistTimer) {
    clearTimeout(uiZoomPersistTimer);
    uiZoomPersistTimer = null;
  }
  if (activeZoomFlushPromise) {
    await activeZoomFlushPromise.catch(() => undefined);
  }
  while (pendingUiZoomFactor !== null) {
    if (leaseManager?.isWriteLeaseActive() || isBackupInFlightSafe()) {
      return;
    }
    const flushTask = flushUiZoomFactorPersist();
    const wrapperPromise = flushTask.then(() => undefined);
    activeZoomFlushPromise = wrapperPromise;
    let persisted = false;
    try {
      persisted = await flushTask;
    } finally {
      if (activeZoomFlushPromise === wrapperPromise) {
        activeZoomFlushPromise = null;
      }
    }
    if (!persisted) {
      return;
    }
  }
};

const flushPendingZoomSaveWithTimeoutAndFallback = async (
  timeoutMs = ZOOM_QUIT_FLUSH_TIMEOUT_MS,
): Promise<void> => {
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<void>((resolve) => {
    timeoutId = setTimeout(resolve, timeoutMs);
    timeoutId.unref?.();
  });
  try {
    await Promise.race([
      flushPendingZoomSave().catch((error) => {
        console.error('Failed to flush pending uiZoomFactor on quit:', error);
      }),
      timeoutPromise,
    ]);
  } finally {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
    }
  }

  if (pendingUiZoomFactor !== null || activeZoomFlushPromise !== null) {
    const fallbackZoom = pendingUiZoomFactor ?? activeZoomFlushFactor;
    if (fallbackZoom !== null && store) {
      try {
        store.set(PENDING_UI_ZOOM_FACTOR_STORE_KEY, fallbackZoom);
      } catch (storeError) {
        console.error('[ZoomQuitFlush] Failed to persist pending uiZoomFactor fallback:', storeError);
      }
    }
    if (uiZoomPersistTimer) {
      clearTimeout(uiZoomPersistTimer);
      uiZoomPersistTimer = null;
    }
    pendingUiZoomFactor = null;
  }
};

const prepareForDestructiveDatabaseChange = async (): Promise<void> => {
  await cancelAndDrainActiveAIRuns(2_000);
  if (leaseManager?.getLeaseState().mode === 'deferred_focus_active') {
    await leaseManager.rejectDeferredWrite();
  }
  if (focusSessionRuntime) {
    await focusSessionRuntime.abortForDatabaseChange();
  }
  if (uiZoomPersistTimer) {
    clearTimeout(uiZoomPersistTimer);
    uiZoomPersistTimer = null;
  }
  pendingUiZoomFactor = null;
  pendingZoomFallbackOverride = null;
  pendingCloseActionPreference = null;
  closeActionShutdownDrained = false;
  try {
    store?.delete?.(PENDING_UI_ZOOM_FACTOR_STORE_KEY);
  } catch {
    // Ignore store cleanup failure.
  }
};

const persistUiZoomFactor = async (
  targetWindow: ElectronBrowserWindow | null,
  factor: number,
  options?: { silent?: boolean; debounceMs?: number },
): Promise<number> => {
  const current = targetWindow && !targetWindow.isDestroyed()
    ? normalizeZoomFactor(targetWindow.webContents.getZoomFactor())
    : getPersistedUiZoomFactor();
  const normalized = applyMainWindowZoomFactor(targetWindow, factor, {
    notify: true,
    silent: options?.silent,
  });
  if (normalized === current && normalized === getPersistedUiZoomFactor()) {
    return normalized;
  }
  if (leaseManager?.isWriteLeaseActive() || isBackupInFlightSafe()) {
    if (uiZoomPersistTimer) {
      clearTimeout(uiZoomPersistTimer);
      uiZoomPersistTimer = null;
    }
    pendingUiZoomFactor = normalized;
    zoomShutdownFlushed = false;
    return normalized;
  }
  const debounceMs = options?.debounceMs ?? 0;
  if (debounceMs > 0) {
    pendingUiZoomFactor = normalized;
    zoomShutdownFlushed = false;
    if (uiZoomPersistTimer) {
      clearTimeout(uiZoomPersistTimer);
    }
    uiZoomPersistTimer = setTimeout(() => {
      uiZoomPersistTimer = null;
      void flushPendingZoomSave().catch((error) => {
        console.error('Failed to persist debounced uiZoomFactor:', error);
      });
    }, debounceMs);
    return normalized;
  }
  if (uiZoomPersistTimer) {
    clearTimeout(uiZoomPersistTimer);
    uiZoomPersistTimer = null;
  }
  pendingUiZoomFactor = null;
  const persisted = await updateMainDBUiZoomFactor(normalized);
  if (persisted !== null) {
    pendingZoomFallbackOverride = null;
  } else if (pendingUiZoomFactor === null) {
    pendingUiZoomFactor = normalized;
    zoomShutdownFlushed = false;
  }
  return normalized;
};

function createWindow () {
  const icon = getAppIconPath();
  const startupThemeSnapshot = getStartupThemeSnapshot();

  // Disable security warnings in development (optional, to reduce noise)
  if (process.env.NODE_ENV === 'development') {
    process.env['ELECTRON_DISABLE_SECURITY_WARNINGS'] = 'true';
  }

  const DEFAULT_MAIN_WIDTH = 1200;
  const DEFAULT_MAIN_HEIGHT = 800;
  const primaryDisplay = typeof screen?.getPrimaryDisplay === 'function'
    ? screen.getPrimaryDisplay()
    : null;
  const rawWorkAreaSize =
    (primaryDisplay as { workAreaSize?: { width?: number; height?: number } } | null)?.workAreaSize
    ?? primaryDisplay?.workArea
    ?? null;
  const hasValidWorkArea = Boolean(
    rawWorkAreaSize
    && typeof rawWorkAreaSize.width === 'number'
    && Number.isFinite(rawWorkAreaSize.width)
    && rawWorkAreaSize.width > 0
    && typeof rawWorkAreaSize.height === 'number'
    && Number.isFinite(rawWorkAreaSize.height)
    && rawWorkAreaSize.height > 0,
  );
  const maxWorkWidth = hasValidWorkArea
    ? Math.max(1, Math.floor(rawWorkAreaSize!.width!))
    : DEFAULT_MAIN_WIDTH;
  const maxWorkHeight = hasValidWorkArea
    ? Math.max(1, Math.floor(rawWorkAreaSize!.height!))
    : DEFAULT_MAIN_HEIGHT;
  const initialWidth = Math.min(DEFAULT_MAIN_WIDTH, maxWorkWidth);
  const initialHeight = Math.min(DEFAULT_MAIN_HEIGHT, maxWorkHeight);
  const { minWidth, minHeight } = computeConstrainedMainWindowMinSize(
    hasValidWorkArea
      ? {
          x: primaryDisplay?.workArea?.x ?? 0,
          y: primaryDisplay?.workArea?.y ?? 0,
          width: maxWorkWidth,
          height: maxWorkHeight,
        }
      : null,
    MAIN_WINDOW_BASE_MIN_WIDTH,
    MAIN_WINDOW_BASE_MIN_HEIGHT,
  );

  const win = new BrowserWindow({
    width: initialWidth,
    height: initialHeight,
    minWidth,
    minHeight,
    show: false,
    backgroundColor: startupThemeSnapshot.backgroundColor,
    hasShadow: true,
    roundedCorners: true,
    thickFrame: true,
    frame: false,
    titleBarStyle: 'hidden',
    ...(process.platform === 'darwin' ? { trafficLightPosition: { x: 14, y: 12 } } : {}),
    autoHideMenuBar: true,
    icon,
    webPreferences: {
      preload: path.join(__dirname, 'preload.mjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    }
  });

  const winWebContents = win.webContents;
  win.setMenuBarVisibility(false);
  attachWindowNavigationGuards(win, {
    allowExternalOpen: true,
    rejectAuxiliaryQueryParams: true,
    canOpenExternalUrl: () => focusLockCoordinator?.getGateDecision('open-external').allowed !== false,
  });

  const handleDisplayTopologyChange = () => {
    reconcileMainWindowDisplayBounds(win, screen, {
      baseMinWidth: MAIN_WINDOW_BASE_MIN_WIDTH,
      baseMinHeight: MAIN_WINDOW_BASE_MIN_HEIGHT,
    });
  };
  if (screen && typeof screen.on === 'function') {
    screen.on('display-removed', handleDisplayTopologyChange);
    screen.on('display-metrics-changed', handleDisplayTopologyChange);
  }

  const fallbackShowTimer = setTimeout(() => {
    if (!win.isDestroyed() && !win.isVisible()) {
      win.show();
    }
  }, 3000);
  (fallbackShowTimer as unknown as { unref?: () => void }).unref?.();

  win.once('ready-to-show', () => {
    markMainStartupTrace('lm:main:ready-to-show');
    clearTimeout(fallbackShowTimer);
    if (!win.isDestroyed()) {
      win.show();
    }
  });

  win.on('hide', () => {
    clearTimeout(fallbackShowTimer);
    if (isOffscreenLockEnforcing() && !isAppQuitting && !isSystemShuttingDown) {
      enforceMainWindowOffscreenState(win);
    }
  });

  win.on('minimize', () => {
    if (isOffscreenLockEnforcing()) {
      enforceMainWindowOffscreenState(win);
    }
  });

  win.on('moved', () => {
    if (isOffscreenLockEnforcing()) {
      void focusLockOverlayManager?.syncSecondaryOffscreenOverlays(true);
    }
  });

  win.on('maximize', () => {
    safeWebContentsSend(win, 'window-maximized-state', true);
  });

  win.on('unmaximize', () => {
    safeWebContentsSend(win, 'window-maximized-state', false);
  });

  const ZOOM_STEP = 0.1;

  const applyPersistedZoom = () => {
    applyMainWindowZoomFactor(win, getPersistedUiZoomFactor());
  };

  applyPersistedZoom();

  win.webContents.on('did-finish-load', () => {
    markMainStartupTrace('lm:main:did-finish-load');
    applyPersistedZoom();
    safeWebContentsSend(win, 'window-maximized-state', Boolean(!win.isDestroyed() && win.isMaximized()));
  });

  win.webContents.on('did-navigate', () => {
    applyPersistedZoom();
  });

  win.webContents.on('did-navigate-in-page', () => {
    applyPersistedZoom();
  });

  win.webContents.on('before-input-event', (event, input) => {
    const lockSnap = focusLockCoordinator?.getSnapshot();
    if (lockSnap?.enforcing) {
      const keyLower = typeof input.key === 'string' ? input.key.toLowerCase() : '';
      const ctrlOrMeta = Boolean(input.control || input.meta);
      const isCloseOrExitCombo =
        (input.alt && keyLower === 'f4')
        || keyLower === 'f5'
        || keyLower === 'f11'
        || keyLower === 'f12'
        || (ctrlOrMeta && (keyLower === 'r' || keyLower === 'w' || keyLower === 'q'))
        || (ctrlOrMeta && input.shift && keyLower === 'i')
        || (input.meta && input.alt && keyLower === 'i')
        || (input.control && input.meta && keyLower === 'f')
        || (lockSnap.mode === 'offscreen'
          && ((input.meta && (keyLower === 'h' || keyLower === 'm'))
            || (input.alt && (keyLower === ' ' || keyLower === 'space' || keyLower === 'spacebar'))));
      if (isCloseOrExitCombo) {
        event.preventDefault();
        return;
      }
    }

    const action = getZoomAction({
      type: input.type,
      key: input.key,
      code: (input as unknown as { code?: string }).code,
      control: input.control,
      meta: input.meta,
      shift: input.shift,
      alt: input.alt,
    });

    if (!action) return;
    if (action === 'reset' && input.isAutoRepeat) {
      event.preventDefault();
      return;
    }

    event.preventDefault();
    const current = win.webContents.getZoomFactor();
    const next = nextZoomFactor(current, action, ZOOM_STEP, MIN_ZOOM_FACTOR, MAX_ZOOM_FACTOR);
    if (normalizeZoomFactor(next) === normalizeZoomFactor(current)) {
      return;
    }
    void persistUiZoomFactor(win, next, { debounceMs: 300 }).catch((error) => {
      console.error('Failed to persist uiZoomFactor after shortcut:', error);
    });
  });

  ensureAutoUpdaterListenersRegistered();

  markMainStartupTrace('lm:main:renderer-load-start');

  const winDevUrl = resolveTrustedDevServerUrl(process.env.VITE_DEV_SERVER_URL, app.isPackaged === true);
  if (winDevUrl) {
    void win.loadURL(winDevUrl).catch((e) => {
      console.error('Failed to load VITE_DEV_SERVER_URL', e);
    });
    // Open the DevTools.
    win.webContents.openDevTools()
  } else {
    void win.loadFile('dist/index.html').catch((e) => {
      console.error('Failed to load dist/index.html', e);
    });
  }

  win.webContents.on('render-process-gone', (_event, details) => {
    if (focusLockCoordinator?.getSnapshot().active || mainWindowLockedOffscreen) {
      releaseFocusLockFailOpen(`render-process-gone:${details?.reason ?? 'unknown'}`);
    }
  });

  win.on('enter-full-screen', () => {
    focusFloatingWindowManager?.setMainFullscreen(true);
    safeWebContentsSend(win, 'window-fullscreen-state', true);
  });
  win.on('leave-full-screen', () => {
    if (isOffscreenLockEnforcing()) {
      enforceMainWindowOffscreenState(win);
      return;
    }
    focusFloatingWindowManager?.setMainFullscreen(false);
    safeWebContentsSend(win, 'window-fullscreen-state', false);
  });
  win.on('closed', () => {
    if (focusLockCoordinator?.getSnapshot().active || mainWindowLockedOffscreen) {
      releaseFocusLockFailOpen('main-window-closed');
    }
    focusFloatingWindowManager?.setMainFullscreen(false);
    unregisterMainWindowSender(winWebContents);
    rendererFlushSubscriberWebContents.delete(winWebContents);
    for (const [reqId, pending] of Array.from(pendingRendererFlushResolvers.entries())) {
      if (pending.sender === winWebContents) {
        pendingRendererFlushResolvers.delete(reqId);
        pending.resolve();
      }
    }
    cancelAllAIRuns();
    clearTimeout(fallbackShowTimer);
    if (screen) {
      if (typeof screen.off === 'function') {
        screen.off('display-removed', handleDisplayTopologyChange);
        screen.off('display-metrics-changed', handleDisplayTopologyChange);
      } else if (typeof screen.removeListener === 'function') {
        screen.removeListener('display-removed', handleDisplayTopologyChange);
        screen.removeListener('display-metrics-changed', handleDisplayTopologyChange);
      }
    }
    if (mainWindow === win) {
      mainWindow = null;
      pendingOpenPage = null;
    }
  });

  trayManager?.attachWindow(win);
  win.on('close', (event) => {
    void trayManager?.handleWindowClose(event, win);
  });

  registerMainWindowSender(winWebContents);
  mainWindow = win;
  return win;
}

const getDefaultManagedExportDir = (): string =>
  path.join(app.getPath('documents'), APP_BRAND_NAME, 'Exports');

const getResolvedThemeAndColorMode = (): {
  theme: ResolvedThemeMode;
  colorMode: ResolvedColorMode;
} => {
  const snapshot = getStartupThemeSnapshot();
  return {
    theme: snapshot.theme,
    colorMode: snapshot.colorMode ?? snapshot.colorScheme,
  };
};

const ensureSummaryExportServices = (): {
  registry: ExportArtifactRegistry;
  service: SummaryExportService;
} => {
  if (!exportArtifactRegistry) {
    exportArtifactRegistry = createExportArtifactRegistry({
      getUserDataDir: () => app.getPath('userData'),
    });
  }
  if (!summaryExportService) {
    summaryExportService = createSummaryExportService({
      getDBData: () => getMainDB().data,
      getUserDataDir: () => app.getPath('userData'),
      getResolvedThemeAndColorMode,
      artifactRegistry: exportArtifactRegistry,
      preloadPath: path.join(__dirname, 'preload.mjs'),
      indexHtmlPath: path.join(
        typeof app.getAppPath === 'function' ? app.getAppPath() : path.join(__dirname, '..'),
        'dist',
        'index.html',
      ),
    });
  }
  return {
    registry: exportArtifactRegistry,
    service: summaryExportService,
  };
};

const buildAIAgentService = (): AIAgentService | null => {
  const { registry: artifactRegistry, service: exportSvc } = ensureSummaryExportServices();
  const syncJournalsFtsBestEffort = (): void => {
    const sqliteDb = getMainSqliteDatabase();
    if (!sqliteDb || !sqliteDb.open) {
      return;
    }
    try {
      getSharedFtsIndexRepository(sqliteDb).syncRecordsFromSnapshot(getMainDB().data, {
        collections: new Set<keyof DBData>(['journals']),
      });
    } catch (error) {
      console.warn('[AgentIPC FTS Sync] Failed to refresh journals FTS after journal mutation:', error);
    }
  };

  const service = setupAIAgent({
    getLiveFocusSnapshot: () => focusSessionRuntime?.getSnapshot() ?? null,
    focusRuntime: focusSessionRuntime,
    getFocusFloatingManager: () => focusFloatingWindowManager,
    isActiveExternalBatch: (batchId) => leaseManager?.isActiveExternalBatch(batchId) === true,
    summaryExportService: exportSvc,
    exportArtifactRegistry: artifactRegistry,
    getUserDataDir: () => app.getPath('userData'),
    getDefaultManagedExportDir,
    getResolvedThemeAndColorMode,
    isHeadlessMode: () => isEffectivelyHeadlessMode(),
    checkFocusLockGate: (action) => {
      const decision = focusLockCoordinator?.getGateDecision(action) ?? { allowed: true };
      const snap = focusLockCoordinator?.getSnapshot();
      return {
        ...decision,
        ...(snap ? { mode: snap.mode } : {}),
      };
    },
    onNotesMutated: broadcastNotesChanged,
    onJournalMutated: async (date, entry) => {
      syncJournalsFtsBestEffort();
      await syncJournalMirror(getJournalRoot(), date, entry?.lifeLog ?? '', {
        showInLibrary: entry?.showInLibrary,
      });
      broadcastJournalLibraryChanged();
    },
    syncJournalMirror: async (date, entry) => {
      syncJournalsFtsBestEffort();
      await syncJournalMirror(getJournalRoot(), date, entry?.lifeLog ?? '', {
        showInLibrary: entry?.showInLibrary,
      });
      broadcastJournalLibraryChanged();
    },
    generateReflectionLetter: async (input) => {
      const {
        weekStart,
        weekEnd,
        userRequest,
        excludedDomains,
        signal,
        runId,
        reasoningEffort,
        enableStreaming,
      } = input as typeof input & {
        reasoningEffort?: AIReflectionLetterInput['reasoningEffort'];
        enableStreaming?: boolean;
      };
      if (signal?.aborted) {
        throw new Error('已手动停止生成。');
      }
      const snapshot = getMainDB().data;
      const dayStartHour = normalizeDayStartHour(snapshot.settings?.schedule?.dayStartHour);
      const currentDate = formatLogicalDate(new Date(), dayStartHour);
      const resolvedWeekEnd = weekEnd ?? currentDate;
      const resolvedWeekStart =
        weekStart ?? dayjs(resolvedWeekEnd).subtract(6, 'day').format('YYYY-MM-DD');
      if (!isValidCalendarDate(resolvedWeekStart) || !isValidCalendarDate(resolvedWeekEnd) || resolvedWeekStart > resolvedWeekEnd) {
        throw new Error('回顾信日期范围无效');
      }
      const normalizedUserRequest = typeof userRequest === 'string' && userRequest.trim().length > 0
        ? userRequest.trim()
        : undefined;
      const effectiveExcludedDomains = Array.isArray(excludedDomains)
        ? excludedDomains
        : normalizedUserRequest
          ? detectReflectionExcludedDomains(normalizedUserRequest)
          : [];
      const weekPack = buildWeeklyReflectionPack(snapshot, {
        weekStart: resolvedWeekStart,
        weekEnd: resolvedWeekEnd,
        excludedDomains: effectiveExcludedDomains,
      });
      const aiSettings = snapshot.settings?.ai;
      const apiKey = getAiSecretStore().readApiKey(aiSettings?.providerPreset ?? 'openai');
      const trimmedRunId = typeof runId === 'string' && runId.trim().length > 0 ? runId.trim() : '';
      const usesSyntheticRunId = Boolean(signal && !trimmedRunId);
      const effectiveRunId = trimmedRunId || (signal ? `reflection-${randomUUID()}` : undefined);
      const onAbort = signal && effectiveRunId
        ? () => {
            cancelAIRun(effectiveRunId);
          }
        : null;
      if (signal && onAbort) {
        signal.addEventListener('abort', onAbort, { once: true });
      }
      try {
        const result = await generateReflectionLetterWithAI(
          {
            providerPreset: aiSettings?.providerPreset ?? 'openai',
            baseUrl: aiSettings?.baseUrl,
            model: aiSettings?.model,
            ...(reasoningEffort !== undefined ? { reasoningEffort } : {}),
            ...(enableStreaming !== undefined ? { enableStreaming } : {}),
            currentDate,
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai',
            weekPack,
            ...(normalizedUserRequest ? { userRequest: normalizedUserRequest } : {}),
          },
          {
            apiKey,
            ...(effectiveRunId ? { runId: effectiveRunId } : {}),
            ...(signal ? { signal } : {}),
          },
        );
        if (!result.ok) {
          if (result.error?.code === 'busy') {
            return { busy: true };
          }
          throw new Error(result.error?.message || result.message || '回顾信生成失败');
        }
        return {
          ...result.letter,
          providerModel: result.normalizedModel,
        };
      } finally {
        if (signal && onAbort) {
          signal.removeEventListener('abort', onAbort);
        }
        if (usesSyntheticRunId && effectiveRunId) {
          clearAIRunCancellationTombstone(effectiveRunId);
        }
      }
    },
  });
  return service ?? null;
};

const flushPendingCloseActionPreference = async (): Promise<void> => {
  if (
    pendingCloseActionPreference === null
    || leaseManager?.isWriteLeaseActive()
    || isBackupInFlightSafe()
  ) {
    return;
  }
  const actionToSave = pendingCloseActionPreference;
  await mutateMainDB((draft) => {
    draft.settings = mergeSettingsPatch(draft.settings ?? mergeSettings(), {
      interface: { closeAction: actionToSave },
    });
    return { changedKeys: ['settings'], result: undefined };
  });
  if (pendingCloseActionPreference === actionToSave) {
    pendingCloseActionPreference = null;
  }
};

const ensureGuiShellInitialized = () => {
  if (guiShellInitialized) {
    return;
  }
  guiShellInitialized = true;

  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    markMainStartupTrace('lm:main:window-created');
  }

  if (!notificationManager) {
    notificationManager = createNotificationManager({
      getSettings: () => getMainDB().data.settings,
      openPage: revealPageInMainWindow,
      getPersistedDailySummaryKey: () => {
        const value = store?.get?.(LAST_DAILY_SUMMARY_REMINDER_KEY);
        return typeof value === 'string' && value.length > 0 ? value : null;
      },
      setPersistedDailySummaryKey: (key: string) => {
        store?.set?.(LAST_DAILY_SUMMARY_REMINDER_KEY, key);
      },
    });
    notificationManager.startDailySummaryScheduler();
  }

  if (!powerResumeListenerRegistered && powerMonitor && typeof powerMonitor.on === 'function') {
    powerMonitor.on('suspend', handlePowerSuspend);
    powerMonitor.on('resume', handlePowerResume);
    powerMonitor.on('shutdown', handlePowerShutdown);
    powerResumeListenerRegistered = true;
  }

  if (!trayManager) {
    trayManager = createTrayManager({
      getCloseAction: () => getMainDB().data.settings?.interface?.closeAction ?? 'ask',
      saveCloseAction: async (action: Exclude<CloseAction, 'ask'>) => {
        if (leaseManager?.isWriteLeaseActive() || isBackupInFlightSafe()) {
          pendingCloseActionPreference = action;
          closeActionShutdownDrained = false;
          console.warn('[trayManager] Deferring closeAction preference save while write lease or backup is active');
          return false;
        }
        pendingCloseActionPreference = null;
        await mutateMainDB((draft) => {
          draft.settings = mergeSettingsPatch(draft.settings ?? mergeSettings(), {
            interface: { closeAction: action },
          });
          return { changedKeys: ['settings'], result: undefined };
        });
        return true;
      },
      confirmCloseAction: async () => {
        const result = await showMessageBoxForMain({
          type: 'question',
          buttons: ['退出程序', '隐藏到系统托盘并继续提醒', '取消'],
          defaultId: 1,
          cancelId: 2,
          title: `关闭 ${APP_BRAND_NAME}`,
          message: `关闭窗口后，你希望${APP_BRAND_NAME}如何处理？`,
          detail: '选择“隐藏到系统托盘并继续提醒”后，应用会继续在后台运行，并保留系统提醒。',
          checkboxLabel: '记住我的选择，可在用户选项中修改',
          noLink: true,
        });

        if (result.response !== 0 && result.response !== 1) {
          return null;
        }

        return {
          action: result.response === 0 ? 'quit' : 'tray',
          remember: result.checkboxChecked,
        };
      },
      quitApp: () => app.quit(),
      restoreMainWindow,
      iconPath: getAppIconPath('tray'),
      isQuitBlocked: () => focusLockCoordinator?.getGateDecision('quit').allowed === false,
      isWindowCloseBlocked: () => focusLockCoordinator?.getGateDecision('window-close').allowed === false,
    });
  }

  if (mainWindow && !mainWindow.isDestroyed()) {
    trayManager.attachWindow(mainWindow);
  }
  if (leaseManager) {
    trayManager.setExternalAgentNotice(buildExternalAgentTrayNotice(leaseManager.getLeaseState()));
  }

  if (!focusFloatingWindowManager) {
    setupFocusFloatingWindowManager();
  }
  setupFocusLockOverlayManager();
};

function registerExternalAgentIpc () {
  if (externalAgentIpcRegistered) return;
  externalAgentIpcRegistered = true;

  const registerExternalHandle = (
    channel: string,
    handler: Parameters<typeof ipcMain.handle>[1],
  ) => {
    ipcMain.removeHandler?.(channel);
    ipcMain.handle(channel, (event, ...args) => {
      assertMainWindowSender(event, channel);
      return handler(event, ...args);
    });
  };

  registerExternalHandle('external-agent:get-status', async () => {
    if (!leaseManager) {
      throw new Error('External agent bridge is not initialized');
    }
    return leaseManager.getStatus();
  });

  registerExternalHandle('external-agent:get-lease-state', () => {
    if (!leaseManager) {
      throw new Error('External agent bridge is not initialized');
    }
    return leaseManager.getLeaseState();
  });

  registerExternalHandle('external-agent:force-abort-lease', async () => {
    if (!leaseManager) {
      throw new Error('External agent bridge is not initialized');
    }
    return leaseManager.forceAbortAndRestore();
  });

  registerExternalHandle(
    'external-agent:report-dirty-state',
    (_event, report: unknown) => {
      if (!report || typeof report !== 'object' || Array.isArray(report)) {
        throw new Error('脏状态上报参数无效：report 必须为对象');
      }
      const rawReport = report as Record<string, unknown>;
      if (typeof rawReport.isDirty !== 'boolean') {
        throw new Error('脏状态上报参数无效：isDirty 必须为布尔值');
      }
      if (!Array.isArray(rawReport.dirtySourceIds)) {
        throw new Error('脏状态上报参数无效：dirtySourceIds 必须为字符串数组');
      }
      const dirtySourceIds = rawReport.dirtySourceIds
        .filter((item): item is string => typeof item === 'string' && item.length <= 128)
        .slice(0, 64);
      const updatedAt =
        typeof rawReport.updatedAt === 'string'
        && rawReport.updatedAt.trim()
        && rawReport.updatedAt.length <= 64
          ? rawReport.updatedAt.trim()
          : new Date().toISOString();
      const sanitizedReport: DirtyRendererStateReport = {
        isDirty: rawReport.isDirty,
        dirtySourceIds,
        updatedAt,
      };
      if (sanitizedReport.isDirty) {
        rendererShutdownFlushed = false;
      }
      leaseManager?.reportDirtyState(sanitizedReport);
    },
  );

  registerExternalHandle(
    'external-agent:approve-deferred-write',
    async (_event, approve: unknown) => {
      if (typeof approve !== 'boolean') {
        throw new Error('参数 approve 必须为布尔值');
      }
      if (!leaseManager) {
        throw new Error('External agent bridge is not initialized');
      }
      if (approve) {
        const res = await leaseManager.approveDeferredWrite();
        return {
          ...res,
          leaseState: leaseManager.getLeaseState(),
        };
      }
      const nextState = await leaseManager.rejectDeferredWrite();
      return {
        ok: true,
        batchId: '',
        leaseState: nextState,
      };
    },
  );

  const resolveDefaultCliEntryPath = (): string => {
    if (app.isPackaged) {
      const unpackedFromResources =
        typeof process.resourcesPath === 'string' && process.resourcesPath
          ? path.join(process.resourcesPath, 'app.asar.unpacked', 'bin', 'lm.mjs')
          : '';
      if (unpackedFromResources) {
        return unpackedFromResources;
      }
      return path.resolve(__dirname, '..', 'bin', 'lm.mjs').replace(/app\.asar([\\/])/i, 'app.asar.unpacked$1');
    }
    return path.resolve(__dirname, '..', 'bin', 'lm.mjs');
  };

  const buildInstallerEnvOptions = (): ExternalClientInstallerEnvOptions => ({
    isPackaged: app.isPackaged,
    execPath: process.execPath,
    cliEntryPath: resolveDefaultCliEntryPath(),
    userDataDir: isolatedUserDataDir || undefined,
    platform: process.platform,
  });

  const validateClientTargetId = (rawTargetId: unknown): ExternalClientConfigTargetId => {
    if (
      typeof rawTargetId !== 'string'
      || !(EXTERNAL_CLIENT_CONFIG_TARGET_IDS as readonly string[]).includes(rawTargetId)
    ) {
      throw new Error('不支持的外部客户端配置目标');
    }
    return rawTargetId as ExternalClientConfigTargetId;
  };

  const validateOptionalInstallScope = (rawOptions: unknown): BridgeScope | undefined => {
    if (rawOptions === undefined || rawOptions === null) {
      return undefined;
    }
    if (typeof rawOptions !== 'object' || Array.isArray(rawOptions)) {
      throw new Error('安装配置参数无效');
    }
    const scopePreset = (rawOptions as { scopePreset?: unknown }).scopePreset;
    if (scopePreset === undefined) {
      return undefined;
    }
    if (
      scopePreset !== 'read'
      && scopePreset !== 'write_r1'
      && scopePreset !== 'write_r2_trusted_snapshot'
    ) {
      throw new Error('权限预设参数无效');
    }
    return scopePreset;
  };

  registerExternalHandle(
    'external-agent:generate-client-config',
    (_event, options: unknown) => {
      if (!options || typeof options !== 'object' || Array.isArray(options)) {
        throw new Error('生成客户端配置参数无效');
      }
      const rawOptions = options as Record<string, unknown>;
      if (
        typeof rawOptions.clientId !== 'string'
        || !rawOptions.clientId.trim()
        || rawOptions.clientId.length > 64
      ) {
        throw new Error('客户端标识无效');
      }
      const clientId = rawOptions.clientId as ExternalClientId;
      if (bridgeAuthManager && typeof bridgeAuthManager.getClientPolicies === 'function') {
        const knownPolicies = bridgeAuthManager.getClientPolicies();
        if (
          knownPolicies
          && typeof knownPolicies === 'object'
          && !Object.prototype.hasOwnProperty.call(knownPolicies, clientId)
        ) {
          throw new Error('不支持的外部客户端标识');
        }
      }
      if (Object.prototype.hasOwnProperty.call(rawOptions, 'cliEntryPath') && rawOptions.cliEntryPath !== undefined) {
        if (typeof rawOptions.cliEntryPath !== 'string' || rawOptions.cliEntryPath.trim().length > 0) {
          throw new Error('不允许从渲染进程覆盖 cliEntryPath');
        }
      }
      if (Object.prototype.hasOwnProperty.call(rawOptions, 'userDataDir') && rawOptions.userDataDir !== undefined) {
        if (typeof rawOptions.userDataDir !== 'string' || rawOptions.userDataDir.trim().length > 0) {
          throw new Error('不允许从渲染进程覆盖 userDataDir');
        }
      }
      if (
        rawOptions.transport !== undefined
        && rawOptions.transport !== 'stdio'
        && rawOptions.transport !== 'http'
      ) {
        throw new Error('传输方式参数无效');
      }
      if (
        rawOptions.scopePreset !== undefined
        && (typeof rawOptions.scopePreset !== 'string' || !rawOptions.scopePreset.trim() || rawOptions.scopePreset.length > 64)
      ) {
        throw new Error('权限预设参数无效');
      }
      if (rawOptions.allowExport !== undefined && typeof rawOptions.allowExport !== 'boolean') {
        throw new Error('导图权限参数无效');
      }
      if (
        rawOptions.group !== undefined
        && (typeof rawOptions.group !== 'string' || !rawOptions.group.trim() || rawOptions.group.length > 64)
      ) {
        throw new Error('工具分组参数无效');
      }
      if (
        rawOptions.bridgeUrl !== undefined
        && (typeof rawOptions.bridgeUrl !== 'string' || rawOptions.bridgeUrl.length > 512 || rawOptions.bridgeUrl.includes('\0'))
      ) {
        throw new Error('桥接地址参数无效');
      }
      if (
        rawOptions.bearerToken !== undefined
        && (typeof rawOptions.bearerToken !== 'string' || rawOptions.bearerToken.length > 512 || rawOptions.bearerToken.includes('\0'))
      ) {
        throw new Error('访问令牌参数无效');
      }

      const validatedOptions = rawOptions as unknown as GenerateClientConfigOptions;
      const port = externalBridgeServer?.getPort() ?? null;
      const policy = bridgeAuthManager?.getClientPolicy(clientId);
      const cliEntryPath = resolveDefaultCliEntryPath();
      const transport = validatedOptions.transport ?? 'stdio';
      const resolvedScope = validatedOptions.scopePreset ?? policy?.scope;
      // stdio 首次生成默认不把 policy.allowExport=false 写死进客户端配置，保证协同中心开关可实时切换；
      // 服务端默认策略仍为 allowExport=false，不会扩大默认权限。
      const resolvedAllowExport =
        transport === 'stdio'
          ? validatedOptions.allowExport
          : (validatedOptions.allowExport ?? policy?.allowExport);
      const runtime =
        transport === 'stdio'
          ? resolveExternalCliRuntime(buildInstallerEnvOptions())
          : null;
      const resolvedBridgeUrl =
        validatedOptions.bridgeUrl?.trim()
        || (port !== null ? `http://127.0.0.1:${port}/mcp` : undefined);
      const baseConfigArgs: GenerateClientConfigOptions = {
        clientId,
        transport,
        scopePreset: resolvedScope,
        ...(resolvedAllowExport !== undefined ? { allowExport: resolvedAllowExport } : {}),
        ...(validatedOptions.group !== undefined ? { group: validatedOptions.group } : {}),
        ...(runtime && runtime.mode !== 'missing'
          ? {
              command: runtime.command,
              env: runtime.env,
              runtimeMode: runtime.mode,
              platform: process.platform,
            }
          : { platform: process.platform }),
        cliEntryPath,
        bridgeUrl: resolvedBridgeUrl,
        userDataDir: isolatedUserDataDir || undefined,
      };
      let resolvedBearerToken = validatedOptions.bearerToken?.trim() || undefined;
      if (transport === 'http' && !resolvedBearerToken && bridgeAuthManager) {
        // 先用占位令牌校验 bridgeUrl、scopePreset、group，防止校验失败却签发/吊销令牌。
        generateClientConfig({
          ...baseConfigArgs,
          bearerToken: '<VALIDATION_PLACEHOLDER>',
        });
        const requestedGroups =
          validatedOptions.group && validatedOptions.group !== 'all'
            ? [validatedOptions.group]
            : undefined;
        const effectiveAllowedGroups = intersectAllowedGroups(
          policy?.allowedGroups,
          requestedGroups,
        );
        if (effectiveAllowedGroups !== undefined && effectiveAllowedGroups.length === 0) {
          throw new Error(
            `请求的工具分组「${validatedOptions.group}」与该客户端已授权分组（${policy?.allowedGroups?.join('、') ?? '无'}）无交集`,
          );
        }
        const issued = bridgeAuthManager.issueClientToken(clientId, {
          scope: resolvedScope,
          ...(resolvedAllowExport !== undefined ? { allowExport: resolvedAllowExport } : {}),
          allowedGroups: effectiveAllowedGroups,
        });
        resolvedBearerToken = issued.token;
        store.set(EXTERNAL_CLIENT_POLICIES_STORE_KEY, bridgeAuthManager.getClientPolicies());
        emitExternalAgentHubUpdated();
      }

      return generateClientConfig({
        ...baseConfigArgs,
        bearerToken: resolvedBearerToken,
      });
    },
  );

  registerExternalHandle('external-agent:detect-clients', () =>
    detectExternalClientTargets(buildInstallerEnvOptions()),
  );

  registerExternalHandle(
    'external-agent:preview-client-install',
    (_event, targetId: unknown, options?: unknown) => {
      const validatedTargetId = validateClientTargetId(targetId);
      const scopePreset = validateOptionalInstallScope(options);
      const envOptions = buildInstallerEnvOptions();
      const clientId = resolveClientIdForTarget(validatedTargetId);
      const currentPolicy = bridgeAuthManager?.getClientPolicy(clientId) ?? null;
      return planExternalClientInstall(validatedTargetId, {
        ...envOptions,
        scopePreset,
        currentPolicy,
      });
    },
  );

  registerExternalHandle(
    'external-agent:install-client-config',
    async (_event, targetId: unknown, options?: unknown) => {
      const validatedTargetId = validateClientTargetId(targetId);
      const scopePreset = validateOptionalInstallScope(options);
      const envOptions = buildInstallerEnvOptions();
      const clientId = resolveClientIdForTarget(validatedTargetId);
      const currentPolicy = bridgeAuthManager?.getClientPolicy(clientId) ?? null;
      const result = await applyExternalClientInstall(validatedTargetId, {
        ...envOptions,
        scopePreset,
        currentPolicy,
        onEnableClient: (cid) => {
          if (!bridgeAuthManager) return;
          const latestPolicy = bridgeAuthManager.getClientPolicy(cid);
          if (latestPolicy && !latestPolicy.enabled) {
            // 一键写入仅按需启用客户端开关，严禁自动调高写入范围或开启导图权限。
            bridgeAuthManager.updateClientPolicy(cid, { enabled: true });
            store.set(EXTERNAL_CLIENT_POLICIES_STORE_KEY, bridgeAuthManager.getClientPolicies());
            emitExternalAgentHubUpdated();
          }
        },
      });
      return result;
    },
  );

  registerExternalHandle(
    'external-agent:open-client-config-dir',
    async (_event, targetId: unknown) => {
      const gate = focusLockCoordinator?.getGateDecision('open-external') ?? { allowed: true };
      if (!gate.allowed) {
        return {
          ok: false,
          errorMessage: gate.reason ?? '当前处于专注锁定期间，暂不允许打开外部目录',
        };
      }
      const validatedTargetId = validateClientTargetId(targetId);
      const { configPath, configDir } = resolveClientConfigTargetPath(
        validatedTargetId,
        buildInstallerEnvOptions(),
      );
      if (fs.existsSync(configPath)) {
        electron.shell.showItemInFolder(configPath);
        return { ok: true, path: configPath };
      }
      let dirToOpen = configDir;
      for (let i = 0; i < 6; i += 1) {
        if (fs.existsSync(dirToOpen)) {
          const openErr = await electron.shell.openPath(dirToOpen);
          if (openErr) {
            return { ok: false, path: dirToOpen, errorMessage: openErr };
          }
          return { ok: true, path: dirToOpen };
        }
        const parent = path.dirname(dirToOpen);
        if (parent === dirToOpen) break;
        dirToOpen = parent;
      }
      return { ok: false, path: configDir, errorMessage: '目标目录尚未创建' };
    },
  );

  registerExternalHandle('external-agent:run-diagnostics', async () =>
    runExternalAgentDiagnostics({
      ...buildInstallerEnvOptions(),
      bridgePort: externalBridgeServer?.getPort() ?? null,
      bridgeHost: '127.0.0.1',
      bridgeToken: bridgeAuthManager?.getMasterToken() ?? null,
      bridgeRunning: Boolean(externalBridgeServer?.getPort()),
    }),
  );

  registerExternalHandle(
    'external-agent:list-audit-batches',
    async (_event, limit?: unknown) => {
      if (limit !== undefined) {
        if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 500) {
          throw new Error('参数 limit 必须为 1 到 500 之间的整数');
        }
      }
      if (!leaseManager) {
        return [];
      }
      return leaseManager.listBatches(limit);
    },
  );

  registerExternalHandle(
    'external-agent:undo-batch',
    async (_event, batchId: unknown, options?: unknown) => {
      if (typeof batchId !== 'string' || batchId.trim().length === 0 || batchId.length > 128) {
        throw new Error('参数 batchId 无效');
      }
      if (!leaseManager) {
        throw new Error('External agent bridge is not initialized');
      }
      const sanitizedOptions =
        options && typeof options === 'object' && !Array.isArray(options) && (options as { force?: unknown }).force === true
          ? { force: true }
          : undefined;
      return sanitizedOptions
        ? leaseManager.undoBatch(batchId.trim(), sanitizedOptions)
        : leaseManager.undoBatch(batchId.trim());
    },
  );

  registerExternalHandle(
    'external-agent:update-client-policy',
    (
      _event,
      clientId: unknown,
      patch: unknown,
    ) => {
      if (typeof clientId !== 'string' || clientId.trim().length === 0 || clientId.length > 64) {
        throw new Error('客户端标识无效');
      }
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
        throw new Error('策略更新参数无效');
      }
      if (!bridgeAuthManager) {
        throw new Error('External agent auth manager is not initialized');
      }
      const rawPatch = patch as Record<string, unknown>;
      const sanitizedPatch: Partial<
        Pick<BridgeClientPolicy, 'enabled' | 'scope' | 'allowExport' | 'allowedGroups'>
      > = {};
      if (Object.prototype.hasOwnProperty.call(rawPatch, 'enabled') && rawPatch.enabled !== undefined) {
        if (typeof rawPatch.enabled !== 'boolean') {
          throw new Error('策略 enabled 必须为布尔值');
        }
        sanitizedPatch.enabled = rawPatch.enabled;
      }
      if (Object.prototype.hasOwnProperty.call(rawPatch, 'scope') && rawPatch.scope !== undefined) {
        if (typeof rawPatch.scope !== 'string' || !rawPatch.scope.trim() || rawPatch.scope.length > 64) {
          throw new Error('策略 scope 参数无效');
        }
        sanitizedPatch.scope = rawPatch.scope as BridgeScope;
      }
      if (Object.prototype.hasOwnProperty.call(rawPatch, 'allowExport') && rawPatch.allowExport !== undefined) {
        if (typeof rawPatch.allowExport !== 'boolean') {
          throw new Error('策略 allowExport 必须为布尔值');
        }
        sanitizedPatch.allowExport = rawPatch.allowExport;
      }
      if (Object.prototype.hasOwnProperty.call(rawPatch, 'allowedGroups') && rawPatch.allowedGroups !== undefined) {
        if (
          !Array.isArray(rawPatch.allowedGroups)
          || rawPatch.allowedGroups.length > 32
          || !rawPatch.allowedGroups.every((item) => typeof item === 'string' && item.trim().length > 0 && item.length <= 64)
        ) {
          throw new Error('策略 allowedGroups 参数无效');
        }
        sanitizedPatch.allowedGroups = [...rawPatch.allowedGroups] as McpToolDomainGroup[];
      }
      const trimmedClientId = clientId.trim();
      if (!trimmedClientId) {
        throw new Error('客户端标识无效');
      }
      const updated = bridgeAuthManager.updateClientPolicy(trimmedClientId as ExternalClientId, sanitizedPatch);
      store.set(EXTERNAL_CLIENT_POLICIES_STORE_KEY, bridgeAuthManager.getClientPolicies());
      emitExternalAgentHubUpdated();
      return updated;
    },
  );

  registerExternalHandle(
    'external-agent:revoke-client-token',
    (_event, clientIdOrTokenId: unknown) => {
      if (!bridgeAuthManager) {
        throw new Error('External agent auth manager is not initialized');
      }
      if (typeof clientIdOrTokenId !== 'string') {
        throw new Error('无效的客户端或令牌标识');
      }
      const trimmedTarget = clientIdOrTokenId.trim();
      if (!trimmedTarget || trimmedTarget.length > 128) {
        throw new Error('无效的客户端或令牌标识');
      }
      const revoked = bridgeAuthManager.revokeClientToken(trimmedTarget);
      store.set(EXTERNAL_CLIENT_POLICIES_STORE_KEY, bridgeAuthManager.getClientPolicies());
      emitExternalAgentHubUpdated();
      return revoked;
    },
  );

  registerExternalHandle(
    'external-agent:rotate-client-token',
    (
      _event,
      clientId: unknown,
      options?: unknown,
    ) => {
      if (!bridgeAuthManager) {
        throw new Error('External agent auth manager is not initialized');
      }
      if (typeof clientId !== 'string') {
        throw new Error('客户端标识无效');
      }
      const trimmedClientId = clientId.trim();
      if (!trimmedClientId || trimmedClientId.length > 64) {
        throw new Error('客户端标识无效');
      }
      let sanitizedOptions: {
        scope?: BridgeScope;
        allowExport?: boolean;
        allowedGroups?: McpToolDomainGroup[];
      } | undefined;
      if (options !== undefined) {
        if (!options || typeof options !== 'object' || Array.isArray(options)) {
          throw new Error('令牌轮换参数无效');
        }
        const rawOptions = options as Record<string, unknown>;
        sanitizedOptions = {};
        if (Object.prototype.hasOwnProperty.call(rawOptions, 'scope') && rawOptions.scope !== undefined) {
          if (typeof rawOptions.scope !== 'string' || !rawOptions.scope.trim() || rawOptions.scope.length > 64) {
            throw new Error('令牌 scope 参数无效');
          }
          sanitizedOptions.scope = rawOptions.scope as BridgeScope;
        }
        if (Object.prototype.hasOwnProperty.call(rawOptions, 'allowExport') && rawOptions.allowExport !== undefined) {
          if (typeof rawOptions.allowExport !== 'boolean') {
            throw new Error('令牌 allowExport 必须为布尔值');
          }
          sanitizedOptions.allowExport = rawOptions.allowExport;
        }
        if (Object.prototype.hasOwnProperty.call(rawOptions, 'allowedGroups') && rawOptions.allowedGroups !== undefined) {
          if (
            !Array.isArray(rawOptions.allowedGroups)
            || rawOptions.allowedGroups.length > 32
            || !rawOptions.allowedGroups.every((item) => typeof item === 'string' && item.trim().length > 0 && item.length <= 64)
          ) {
            throw new Error('令牌 allowedGroups 参数无效');
          }
          sanitizedOptions.allowedGroups = [...rawOptions.allowedGroups] as McpToolDomainGroup[];
        }
      }
      const rotated = bridgeAuthManager.rotateClientToken(trimmedClientId as ExternalClientId, sanitizedOptions);
      store.set(EXTERNAL_CLIENT_POLICIES_STORE_KEY, bridgeAuthManager.getClientPolicies());
      emitExternalAgentHubUpdated();
      return rotated;
    },
  );

  registerExternalHandle('external-agent:flush-focus-tray', async () => {
    if (!focusDeferralTray) {
      throw new Error('Focus deferral tray is not initialized');
    }
    if (leaseManager?.isWriteLeaseActive() || isBackupInFlightSafe()) {
      return {
        flushedCount: 0,
        failedCount: 0,
        remainingItems: focusDeferralTray.getPendingItems(),
        errors: [
          {
            itemId: '',
            error: isBackupInFlightSafe()
              ? '正在执行备份或恢复操作，请等待完成后再入库'
              : '外部 AI 写租约尚未结束，请先完成或强制收回后再入库',
          },
        ],
      };
    }
    const result = await focusDeferralTray.flushPendingFocusCompletions();
    if (result.remainingItems.length === 0) {
      clearStartupFocusTrayRetryTimer();
    }
    if (leaseManager) {
      broadcastExternalAgentLeaseChanged(leaseManager.getLeaseState());
    }
    emitExternalAgentHubUpdated();
    return result;
  });
}

const MOBILE_LAN_SYNC_DEVICE_ID_KEY = 'mobileLanSync.deviceId';

const readDesktopAiApiKeyForMobileSync = (): string | null => {
  if (typeof getAiSecretStore !== 'function') {
    return null;
  }
  try {
    const secretStore = getAiSecretStore();
    const providerPreset = getMainDB()?.data?.settings?.ai?.providerPreset ?? 'openai';
    const directKey = secretStore.readApiKey(providerPreset);
    return typeof directKey === 'string' && directKey.trim() ? directKey.trim() : null;
  } catch {
    return null;
  }
};

const buildStoppedMobileLanSyncStatus = (): MobileLanSyncStatusSnapshot => {
  let deviceId = '';
  try {
    const stored = store?.get?.(MOBILE_LAN_SYNC_DEVICE_ID_KEY);
    if (typeof stored === 'string' && stored.trim()) {
      deviceId = stored.trim();
    }
  } catch {
    // Ignore store read errors during shutdown
  }
  let deviceName = '青竹桌面端';
  try {
    const hostName = os.hostname().trim();
    if (hostName) {
      deviceName = hostName;
    }
  } catch {
    // Ignore hostname lookup errors during shutdown
  }
  return {
    running: false,
    host: null,
    port: null,
    hostUrl: null,
    deviceId,
    deviceName,
    allowApiKeyTransfer: false,
    hasDesktopAiApiKey: Boolean(readDesktopAiApiKeyForMobileSync()),
    pairing: null,
    pairedDevices: [],
    lastReceipt: null,
  };
};

const ensureMobileLanSyncController = (): MobileLanSyncMainController => {
  if (mobileLanSyncController) {
    return mobileLanSyncController;
  }
  mobileLanSyncController = createMobileLanSyncMainController({
    readStoredDeviceId: () => {
      try {
        const stored = store?.get?.(MOBILE_LAN_SYNC_DEVICE_ID_KEY);
        return typeof stored === 'string' && stored.trim() ? stored.trim() : null;
      } catch {
        return null;
      }
    },
    writeStoredDeviceId: (deviceId) => {
      try {
        store?.set?.(MOBILE_LAN_SYNC_DEVICE_ID_KEY, deviceId);
      } catch {
        // Ignore store persistence errors when running in restricted mode
      }
    },
    getSnapshot: () => getMainDB().data,
    replaceAllSnapshot: async (snapshot) => {
      await replaceAllDBData(getMainDB(), snapshot);
    },
    withDBLock: runWithMainDBWriteLock,
    isShuttingDown: () => isAppQuitting || isQuitPipelineClosingExternal,
    isBackupInFlight: () => isBackupInFlightSafe(),
    isExternalWriteLeaseActive: () => Boolean(leaseManager?.isWriteLeaseActive()),
    isInternalAgentRunActive: () => Boolean(agentService?.hasActiveRun()),
    onCollectionsSynced: (changedCollections) => {
      if (changedCollections.includes('dietRecords')) {
        scheduleDietMediaCleanup();
      }
      if (changedCollections.includes('settings')) {
        reconcileTempColorModeOverride({ broadcastIfCleared: true });
        syncAppearanceBackgroundColors();
        notificationManager?.tickDailySummaryReminder?.();
      }
    },
    syncFtsRecords: () => {
      const sqliteDb = getMainSqliteDatabase();
      if (!sqliteDb || !sqliteDb.open) {
        return;
      }
      getSharedFtsIndexRepository(sqliteDb).syncRecordsFromSnapshot(getMainDB().data);
    },
    reconcileJournalMirror: async () => {
      const result = await reconcileJournalLibraryMirror(
        getJournalRoot(),
        getMainDB().data.journals || {},
      );
      broadcastJournalMirrorConflicts(result?.conflicts);
    },
    broadcastJournalLibraryChanged: () => {
      broadcastJournalLibraryChanged({ forceReload: true, reason: 'mobile-lan-sync' });
    },
    broadcastAllDBCollections: () => {
      broadcastAllDBCollections(null);
    },
    getNotesRoot,
    drainNotesRootQueue: () => (
      typeof drainNotesRootQueue === 'function' ? drainNotesRootQueue() : undefined
    ),
    syncNotesFtsBestEffort: () => syncAllNotesFtsBestEffort(getNotesRoot()),
    broadcastNotesChanged: () => {
      broadcastNotesChanged({ forceReload: true, reason: 'mobile-lan-sync' });
    },
    getSqliteDatabase: getMainSqliteDatabase,
    onAiMemoryChanged: () => {
      if (typeof resetSharedAIMemoryCache === 'function') {
        resetSharedAIMemoryCache();
      }
    },
    getApiKey: () => readDesktopAiApiKeyForMobileSync(),
    hasDesktopAiApiKey: () => Boolean(readDesktopAiApiKeyForMobileSync()),
    onStatusChanged: (status) => {
      if (isAppQuitting) {
        return;
      }
      sendToMainRendererWindows(MOBILE_LAN_SYNC_IPC_CHANNELS.statusChanged, status);
    },
  });
  return mobileLanSyncController;
};

const stopMobileLanSyncWithTimeout = async (
  timeoutMs: number,
  logContext: string,
): Promise<void> => {
  const current = mobileLanSyncController;
  if (!current || typeof current.stop !== 'function') {
    return;
  }
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  const stopPromise = Promise.resolve()
    .then(() => current.stop())
    .then(() => {
      if (
        mobileLanSyncController === current
        && (isAppQuitting || isQuitPipelineClosingExternal)
        && !current.isNotesSyncActive?.()
      ) {
        mobileLanSyncController = null;
      }
    })
    .catch((error) => {
      console.error(`[${logContext}] Failed to stop mobile LAN sync:`, error);
      if (
        mobileLanSyncController === current
        && (isAppQuitting || isQuitPipelineClosingExternal)
        && !current.isNotesSyncActive?.()
      ) {
        mobileLanSyncController = null;
      }
    });
  await Promise.race([
    stopPromise,
    new Promise<void>((resolve) => {
      timeoutId = setTimeout(resolve, timeoutMs);
      timeoutId.unref?.();
    }),
  ]).finally(() => {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
    }
  });
};

function registerMobileLanSyncIpc () {
  if (mobileLanSyncIpcRegistered) return;
  mobileLanSyncIpcRegistered = true;

  const registerMobileSyncHandle = (
    channel: string,
    handler: Parameters<typeof ipcMain.handle>[1],
  ) => {
    ipcMain.removeHandler?.(channel);
    ipcMain.handle(channel, (event, ...args) => {
      assertMainWindowSender(event, channel);
      return handler(event, ...args);
    });
  };

  registerMobileSyncHandle(MOBILE_LAN_SYNC_IPC_CHANNELS.getStatus, async () => {
    if (!mobileLanSyncController && (isAppQuitting || isQuitPipelineInFlight)) {
      return buildStoppedMobileLanSyncStatus();
    }
    return ensureMobileLanSyncController().getStatus();
  });

  registerMobileSyncHandle(
    MOBILE_LAN_SYNC_IPC_CHANNELS.start,
    async (_event, rawOptions?: unknown) => {
      if (isAppQuitting || isQuitPipelineInFlight) {
        throw new Error('应用正在退出，无法执行同 Wi-Fi 同步操作');
      }
      let options: MobileLanSyncStartOptions | undefined;
      if (rawOptions !== undefined && rawOptions !== null) {
        if (typeof rawOptions !== 'object' || Array.isArray(rawOptions)) {
          throw new Error('同 Wi-Fi 同步启动参数无效：options 必须为对象');
        }
        const record = rawOptions as Record<string, unknown>;
        if (
          record.allowApiKeyTransfer !== undefined
          && typeof record.allowApiKeyTransfer !== 'boolean'
        ) {
          throw new Error('同 Wi-Fi 同步启动参数无效：allowApiKeyTransfer 必须为布尔值');
        }
        options = {
          ...(record.allowApiKeyTransfer !== undefined
            ? { allowApiKeyTransfer: record.allowApiKeyTransfer }
            : {}),
        };
      }
      return ensureMobileLanSyncController().start(options);
    },
  );

  registerMobileSyncHandle(MOBILE_LAN_SYNC_IPC_CHANNELS.stop, async () => {
    if (mobileLanSyncController) {
      return mobileLanSyncController.stop();
    }
    if (isAppQuitting || isQuitPipelineInFlight) {
      return buildStoppedMobileLanSyncStatus();
    }
    return ensureMobileLanSyncController().stop();
  });

  registerMobileSyncHandle(MOBILE_LAN_SYNC_IPC_CHANNELS.refreshPairing, async () => {
    if (isAppQuitting || isQuitPipelineInFlight) {
      throw new Error('应用正在退出，无法执行同 Wi-Fi 同步操作');
    }
    return ensureMobileLanSyncController().refreshPairing();
  });

  registerMobileSyncHandle(
    MOBILE_LAN_SYNC_IPC_CHANNELS.setAllowApiKey,
    async (_event, allow: unknown) => {
      if (isAppQuitting || isQuitPipelineInFlight) {
        throw new Error('应用正在退出，无法执行同 Wi-Fi 同步操作');
      }
      if (typeof allow !== 'boolean') {
        throw new Error('参数 allow 必须为布尔值');
      }
      return ensureMobileLanSyncController().setAllowApiKeyTransfer(allow);
    },
  );

  registerMobileSyncHandle(MOBILE_LAN_SYNC_IPC_CHANNELS.revokeSessions, async () => {
    if (isAppQuitting || isQuitPipelineInFlight) {
      throw new Error('应用正在退出，无法执行同 Wi-Fi 同步操作');
    }
    return ensureMobileLanSyncController().revokeSessions();
  });
}

const setupExternalAgentRuntime = () => {
  const userDataDir = app.getPath('userData');
  let cachedSqliteDb: ReturnType<typeof getMainSqliteDatabase> = null;
  let cachedFtsRepo: ReturnType<typeof getSharedFtsIndexRepository> | null = null;
  const getLiveFtsRepo = () => {
    const sqlite = getMainSqliteDatabase();
    if (!sqlite || !sqlite.open) {
      cachedSqliteDb = null;
      cachedFtsRepo = null;
      return null;
    }
    if (cachedSqliteDb !== sqlite || !cachedFtsRepo) {
      cachedSqliteDb = sqlite;
      cachedFtsRepo = getSharedFtsIndexRepository(sqlite);
    }
    return cachedFtsRepo;
  };

  const auditStore = createExternalAuditStore({
    getUserDataDir: () => app.getPath('userData'),
  });
  externalAuditStore = auditStore;

  const snapshotService = createExternalSnapshotService({
    getUserDataDir: () => app.getPath('userData'),
    getSqliteDatabase: getMainSqliteDatabase,
    getDBData: () => getMainDB().data,
    setDBData: async (next) => {
      await runWithMainDBWriteLock(async () => {
        await replaceAllDBData(getMainDB(), next);
        broadcastAllDBCollections(null);
      });
    },
    withDBLock: runWithMainDBWriteLock,
    swapMainSqliteFile: (
      sourceDbPath: string,
      options?: { allowDuringFocusLock?: boolean },
    ) => swapMainSqliteFile(sourceDbPath, options),
    getNotesRoot,
    getJournalRoot,
    reconcileJournalMirror: reconcileJournalLibraryMirror,
    getFtsRepo: getLiveFtsRepo,
    onSnapshotsPruned: async (prunedBatchIds) => {
      for (const prunedBatchId of prunedBatchIds) {
        const update = (record: Awaited<ReturnType<typeof auditStore.getBatchRecord>>) => {
          if (
            !record
            || !record.hasFullSnapshot
            || record.status === 'undone'
            || record.status === 'rolled_back'
          ) {
            return record;
          }
          const nextUndoAvailable =
            record.entries.length > 0 && record.entries.every((entry) => Boolean(entry.undoToken));
          return {
            ...record,
            hasFullSnapshot: false,
            undoAvailable: nextUndoAvailable,
          };
        };
        if (auditStore.updateBatchRecord) {
          await auditStore.updateBatchRecord(prunedBatchId, update);
        } else {
          const record = await auditStore.getBatchRecord(prunedBatchId);
          const next = update(record);
          if (next && next !== record) {
            await auditStore.upsertBatchRecord(next);
          }
        }
      }
    },
  });

  setDbLifecycleHooks({
    prepareForDestructiveChange: async () => {
      await prepareForDestructiveDatabaseChange();
    },
    isFocusLockActive: () => Boolean(focusLockCoordinator?.getSnapshot().active),
    getFocusLockBlockedReason: () =>
      focusLockCoordinator?.getGateDecision('backup-restore').reason
      ?? '当前处于专注锁定中，请先解锁并结束专注后再执行此操作。',
    reconcileJournalMirror: async (journals) => {
      const result = await reconcileJournalLibraryMirror(getJournalRoot(), journals || {});
      broadcastJournalMirrorConflicts(result?.conflicts);
    },
    purgeExternalUndoHistory: purgeExternalUndoHistoryCompletely,
    clearFocusDeferralTray: clearFocusDeferralTrayCompletely,
    clearManagedMediaDir: async (options) => {
      const mediaDir = path.join(app.getPath('userData'), 'media');
      const mediaRootsPath = path.join(app.getPath('userData'), 'media-roots.json');
      const keepSettings = options?.keepSettings === true;
      if (keepSettings) {
        if (typeof clearSessionAuthorizedMediaFilesWithinDir === 'function') {
          clearSessionAuthorizedMediaFilesWithinDir(mediaDir);
        }
        if (typeof revokeAuthorizedMediaGrantsWithinDir === 'function') {
          revokeAuthorizedMediaGrantsWithinDir(mediaRootsPath, mediaDir);
        }
      } else {
        if (typeof clearSessionAuthorizedMediaFiles === 'function') {
          clearSessionAuthorizedMediaFiles();
        }
        if (typeof clearAuthorizedMediaGrants === 'function') {
          clearAuthorizedMediaGrants(mediaRootsPath);
        }
      }
      if (!fs.existsSync(mediaDir)) {
        return;
      }
      const entries = await fs.promises.readdir(mediaDir, { withFileTypes: true });
      await Promise.all(
        entries.map((entry) =>
          fs.promises.rm(path.join(mediaDir, entry.name), { recursive: true, force: true }),
        ),
      );
    },
    onDbCollectionsWritten: (changedKeys) => {
      if (changedKeys.includes('dietRecords')) {
        scheduleDietMediaCleanup();
      }
      if (changedKeys.includes('settings')) {
        reconcileTempColorModeOverride({ broadcastIfCleared: true });
        syncAppearanceBackgroundColors();
        notificationManager?.tickDailySummaryReminder?.();
        mobileLanSyncController?.notifyStatusChanged();
      }
    },
    onSqliteSwapped: () => {
      cachedSqliteDb = null;
      cachedFtsRepo = null;
      resetStateAfterDatabaseChange();
      reconcileTempColorModeOverride({ broadcastIfCleared: true });
      syncAppearanceBackgroundColors();
    },
    onSqliteReopened: () => {
      cachedSqliteDb = null;
      cachedFtsRepo = null;
    },
    onDatabaseCleared: () => {
      clearDietMediaCleanupTimer();
      cachedSqliteDb = null;
      cachedFtsRepo = null;
      resetStateAfterDatabaseChange();
      reconcileTempColorModeOverride({ broadcastIfCleared: true });
      syncAppearanceBackgroundColors();
    },
  });

  const mutateMainDBForExternalBridge: typeof mutateMainDB = (mutator) =>
    mutateMainDB(mutator, {
      channel: 'external-bridge:mutate-db',
      bypassExternalWriteLeaseGuard: true,
    });

  const batchUndoManager = createBatchUndoManager({
    auditStore,
    snapshotService,
    mutateDB: mutateMainDBForExternalBridge,
    getDBData: () => getMainDB().data,
    getNotesRoot,
    getJournalRoot,
    reconcileJournalMirror: reconcileJournalLibraryMirror,
    getSqliteDatabase: getMainSqliteDatabase,
    getFtsRepo: getLiveFtsRepo,
    onRestored: async () => {
      await broadcastAllRefresh({
        forceNotesReload: true,
        forceJournalReload: true,
        reason: 'external-undo',
      });
    },
  });

  const directFocusCommands = createMainProcessFocusSessionCommands({
    bypassExternalWriteLeaseGuard: true,
  });
  focusDeferralTray = createFocusDeferralTray({
    persistFocusSession: async (log) => {
      await directFocusCommands.addFocusSession(log);
    },
    persistPath: path.join(userDataDir, 'focus-deferral-tray.json'),
    onChange: () => {
      if (leaseManager) {
        const state = leaseManager.getLeaseState();
        broadcastExternalAgentLeaseChanged(state);
        emitExternalAgentHubUpdated();
      }
    },
  });

  const savedPolicies = store.get(EXTERNAL_CLIENT_POLICIES_STORE_KEY) as
    | Partial<Record<ExternalClientId, Partial<BridgeClientPolicy>>>
    | undefined;
  const savedScopedTokens = store.get(EXTERNAL_SCOPED_TOKENS_STORE_KEY) as
    | PersistedScopedTokenRecord[]
    | undefined;
  bridgeAuthManager = createBridgeAuthManager({
    initialPolicies: savedPolicies,
    initialScopedTokens: Array.isArray(savedScopedTokens) ? savedScopedTokens : undefined,
    onScopedTokensChanged: (tokens) => {
      try {
        store.set(EXTERNAL_SCOPED_TOKENS_STORE_KEY, tokens);
      } catch (error) {
        console.error('[ExternalBridge] Failed to persist scoped tokens:', error);
      }
    },
  });

  const resolveExternalFocusDeferralPolicy = (): FocusDeferralPolicy => {
    try {
      const configured =
        store.get(EXTERNAL_FOCUS_DEFERRAL_POLICY_STORE_KEY)
        ?? store.get('externalFocusDeferralPolicy')
        ?? (
          getMainDB().data.settings?.ai as Record<string, unknown> | undefined
        )?.externalFocusDeferralPolicy;
      if (configured === 'auto' || configured === 'prompt' || configured === 'confirm') {
        return configured;
      }
    } catch {
      // Fall back to default policy when config store or DB is unavailable.
    }
    return 'auto';
  };

  leaseManager = createExternalAgentLeaseManager({
    auditStore,
    snapshotService,
    batchUndoManager,
    focusDeferralTray,
    assertNoBackupInFlight: () => {
      if (typeof assertNoBackupInFlight === 'function') {
        assertNoBackupInFlight();
      } else if (isBackupInFlightSafe()) {
        throw new Error('正在执行备份或恢复操作，请等待完成后再试');
      }
      if (mobileLanSyncController?.isNotesSyncActive()) {
        throw new Error('正在执行手机同 Wi-Fi 笔记同步，请稍候片刻再试');
      }
    },
    executeToolCall: async (call, ctx) => {
      const toolBus = agentService?.getToolBus();
      if (!toolBus) {
        return {
          kind: 'blocked',
          code: 'error',
          message: 'AI 工具总线尚未初始化',
          recoverable: true,
        };
      }
      return toolBus.executeToolCall(call, ctx);
    },
    getToolMeta: (toolName) => {
      const tool = agentService?.getToolBus().getTool(toolName);
      if (!tool) {
        return undefined;
      }
      return {
        readOnly: tool.readOnly || tool.riskTier === 'read',
        riskTier: tool.riskTier,
        internalOnly: tool.internalOnly === true,
      };
    },
    executeDryRun: (request) =>
      executeDryRunPreview({
        toolName: request.toolName,
        args: request.args,
        getSnapshot: () => getMainDB().data,
        getNotesRoot,
        getSqliteDatabase: getMainSqliteDatabase,
        getLiveFocusSnapshot: () => focusSessionRuntime?.getSnapshot() ?? null,
        checkFocusLockGate: (action) => {
          const decision = focusLockCoordinator?.getGateDecision(action) ?? { allowed: true };
          const snap = focusLockCoordinator?.getSnapshot();
          return {
            ...decision,
            ...(snap ? { mode: snap.mode } : {}),
          };
        },
        nowIso: request.context.nowIso,
        activeViewContext: request.context.activeViewContext,
      }),
    mutateDB: mutateMainDBForExternalBridge,
    getDBData: () => getMainDB().data,
    getUserDataDir: () => app.getPath('userData'),
    getDefaultManagedExportDir,
    getJournalRoot,
    reconcileJournalMirror: reconcileJournalLibraryMirror,
    getSqliteDatabase: getMainSqliteDatabase,
    getFtsRepo: getLiveFtsRepo,
    getFocusSnapshot: () => ({
      status: focusSessionRuntime?.getSnapshot()?.status ?? 'idle',
    }),
    checkFocusLockGate: () => {
      if (isQuitPipelineClosingExternal) {
        return {
          allowed: false,
          reason: '应用正在退出，已停止接受新的外部写入请求',
        };
      }
      const snap = focusLockCoordinator?.getSnapshot();
      if (snap && snap.enforcing && snap.mode === 'offscreen') {
        const decision = focusLockCoordinator?.getGateDecision('open-external');
        return {
          allowed: false,
          mode: snap.mode,
          reason: decision?.reason ?? '当前处于严格离屏专注锁定期间，已暂停外部常规写入',
        };
      }
      return { allowed: true };
    },
    checkDestructiveFocusLockGate: () => {
      if (isQuitPipelineClosingExternal) {
        return {
          allowed: false,
          reason: '应用正在退出，已停止接受新的外部撤销请求',
        };
      }
      const snap = focusLockCoordinator?.getSnapshot();
      if (snap && snap.active) {
        const decision = focusLockCoordinator?.getGateDecision('backup-restore');
        return {
          allowed: false,
          mode: snap.mode,
          reason: decision?.reason ?? '当前处于专注锁定期间，已禁止撤销历史外部写入批次',
        };
      }
      return { allowed: true };
    },
    hasActiveInternalAgentRun: () => agentService?.hasActiveRun() ?? false,
    getFocusDeferralPolicy: resolveExternalFocusDeferralPolicy,
    cleanSlateSettleMs: 1_000,
    getBridgeRuntimeInfo: () => ({
      running: typeof externalBridgeServer?.getPort() === 'number',
      mode: headlessLifecycle?.getMode() ?? (isHeadlessBridgeMode ? 'headless' : 'gui'),
      host: '127.0.0.1',
      port: externalBridgeServer?.getPort() ?? null,
      protocolVersion: BRIDGE_PROTOCOL_VERSION,
      startedAt: bridgeStartedAt,
      idleTimeoutMs: headlessLifecycle?.getIdleTimeoutMs() ?? 300_000,
      clientPolicies: bridgeAuthManager?.getClientPolicies(),
    }),
    broadcastAllRefresh,
    onLeaseChanged: (state) => {
      broadcastExternalAgentLeaseChanged(state);
      if (!leaseManager?.isWriteLeaseActive() && !isAppQuitting) {
        void flushPendingCloseActionPreference().catch((error) => {
          console.error('[trayManager] Failed to flush deferred closeAction after lease release:', error);
        });
        if (!isBackupInFlightSafe() && pendingUiZoomFactor !== null) {
          void flushPendingZoomSave().catch((error) => {
            console.error('[Zoom] Failed to flush deferred uiZoomFactor after lease release:', error);
          });
        }
      }
    },
    onHubUpdated: () => {
      emitExternalAgentHubUpdated();
      broadcastNotesChanged();
      broadcastJournalLibraryChanged();
    },
  });

  const humanEditGuard = (channel: string) => {
    leaseManager?.assertCanHumanEdit(channel);
  };
  const notesAndAgentGuard = (channel: string) => {
    humanEditGuard(channel);
    if (mobileLanSyncController?.isNotesSyncActive()) {
      throw new Error('正在执行手机同 Wi-Fi 笔记同步，请稍候片刻再操作');
    }
  };
  setDBExternalWriteLeaseGuard(humanEditGuard);
  setNotesExternalWriteLeaseGuard(notesAndAgentGuard);
  setJournalExternalWriteLeaseGuard(humanEditGuard);
  setAIMemoryExternalWriteLeaseGuard(humanEditGuard);
  setAIAgentExternalWriteLeaseGuard(notesAndAgentGuard);

  mcpHttpHandler = createMcpHttpHandler({
    executor: leaseManager,
    listToolDefinitions: () => agentService?.getToolBus().listDefinitions() ?? [],
    getTool: (name) => agentService?.getToolBus().getTool(name),
    resolveClientPolicy: (clientId) => bridgeAuthManager?.getClientPolicy(clientId),
  });

  headlessLifecycle = createHeadlessBridgeLifecycle({
    initialMode: isHeadlessBridgeMode ? 'headless' : 'gui',
    argv: process.argv,
    isBusy: () => {
      const focusStatus = focusSessionRuntime?.getSnapshot()?.status;
      const focusBusy = focusStatus === 'running' || focusStatus === 'paused';
      const leaseBusy = leaseManager?.isWriteLeaseActive() ?? false;
      const readBusy = (leaseManager?.getLeaseState().readCountActive ?? 0) > 0;
      const internalAgentBusy = agentService?.hasActiveRun() ?? false;
      const exportBusy = summaryExportService?.hasActiveJob() ?? false;
      return focusBusy || leaseBusy || readBusy || internalAgentBusy || exportBusy;
    },
    onPromoteToGui: () => {
      writeBridgeStartingPhase('promoted-gui');
      ensureGuiShellInitialized();
      if (!agentService) {
        agentService = buildAIAgentService();
      }
      const previousMode = externalBridgeServer?.getMode() ?? 'headless';
      externalBridgeServer?.setMode('gui');
      try {
        const restored = restoreMainWindow();
        if (!restored.window || restored.window.isDestroyed?.()) {
          throw new Error('无法创建或恢复主窗口');
        }
        hasPromotedHeadlessToGui = true;
      } catch (error) {
        if (previousMode === 'headless') {
          externalBridgeServer?.setMode('headless');
        }
        throw error;
      }
      emitExternalAgentHubUpdated();
    },
    onRevealGui: () => {
      revealMainWindow();
    },
    onIdleExit: () => {
      app.quit();
    },
  });

  const bridgeServer = createExternalBridgeServer({
    userDataDir,
    preferredPorts: FOCUS_LOCK_PREFERRED_BRIDGE_PORTS,
    mode: isHeadlessBridgeMode ? 'headless' : 'gui',
    authManager: bridgeAuthManager,
    executor: leaseManager,
    focusLockBridge: {
      validateToken: (token) => verifyBearerToken(token, getOrCreateFocusLockExtensionToken()),
      getState: () =>
        focusLockCoordinator?.getBridgeStatePayload() ?? {
          active: false,
          enforcing: false,
          phase: 'inactive',
          mode: 'off',
          focusLabel: '专注进行中',
          displayTime: '00:00',
          remainingSeconds: 0,
          focusMode: 'pomodoro',
          focusStatus: 'idle',
          siteListMode: 'blacklist',
          siteRules: [],
          siteAllowExceptions: [],
          serverTimeMs: Date.now(),
        },
      recordHeartbeat: (input) =>
        focusLockCoordinator?.recordExtensionHeartbeat(input) ?? {
          connected: false,
          lastHeartbeatAtMs: null,
          incognitoAllowed: null,
          activeRuleCount: 0,
          bridgePort: externalBridgeServer?.getPort() ?? null,
        },
    },
    resolveToolName: (rawName) =>
      resolveInternalToolName(
        rawName,
        agentService?.getToolBus().listDefinitions().map((def) => def.name),
      ),
    isInternalOnlyTool: (toolName) =>
      agentService?.getToolBus().getTool(toolName)?.internalOnly === true,
    classifyToolRisk: (toolName, args) => {
      const tool = agentService?.getToolBus().getTool(toolName);
      if (tool) {
        return classifyExternalRisk({
          toolName,
          args,
          readOnly: tool.readOnly || tool.riskTier === 'read',
          riskTier: tool.riskTier,
        });
      }
      return defaultClassifyToolRisk(toolName, args);
    },
    mcpHandler: (req, res, ctx) =>
      mcpHttpHandler!.handleHttpRequest(req, res, {
        clientId: ctx.clientId,
        scope: ctx.scope,
        allowExport: ctx.allowExport,
        allowedGroups: ctx.allowedGroups,
        tokenType: ctx.tokenType,
      }),
    onActivity: () => {
      headlessLifecycle?.recordActivity();
    },
  });
  externalBridgeServer = bridgeServer;

  if (pendingPromoteToGuiFromSecondInstance && headlessLifecycle.isHeadless()) {
    pendingPromoteToGuiFromSecondInstance = false;
    pendingRevealGuiFromSecondInstance = false;
    void headlessLifecycle.promoteHeadlessToGui().catch((error) => {
      console.error('[ExternalBridge] Failed to promote headless instance to GUI:', error);
    });
  }

  if (focusDeferralTray.getPendingCount() > 0) {
    trayManager?.setExternalAgentNotice(buildExternalAgentTrayNotice(leaseManager.getLeaseState()));
    void flushStartupDeferredFocusTray(focusDeferralTray, 0);
  }

  void bridgeServer.start().then((started) => {
    bridgeStartedAt = started.startedAt;
    removeBridgeStartingFile();
    if (isAppQuitting) {
      void bridgeServer.stop();
      return;
    }
    headlessLifecycle?.start();
    emitExternalAgentHubUpdated();
  }).catch((error) => {
    removeBridgeStartingFile();
    if (isAppQuitting) {
      return;
    }
    console.error('[ExternalBridge] Failed to start loopback bridge server:', error);
    if (isHeadlessBridgeMode && headlessLifecycle?.isHeadless()) {
      app.quit();
    }
  });
};

if (acquiredSingleInstanceLock) {
  app.whenReady().then(async () => {
  markMainStartupTrace('lm:main:app-ready');
  writeBridgeStartingPhase('db-init');
  // T03-01: 当已有数据库因占用/只读/权限异常无法打开时，严禁静默降级创建空白 db.json；
  // 通过弹窗引导用户重试、打开数据目录排查或退出。
  while (true) {
    try {
      await setupDB();
      break;
    } catch (error) {
      console.error('[Startup] Fatal database initialization error:', error);
      if (isHeadlessBridgeMode) {
        removeBridgeStartingFile();
        app.quit();
        return;
      }
      const userDataPath = app.getPath('userData');
      const errorDetail = error instanceof Error ? error.message : String(error);
      let actionResponse: number | undefined;
      try {
        const res = await dialog.showMessageBox({
          type: 'error',
          title: '数据库初始化失败',
          message: '应用数据库当前无法正常打开，为避免数据分叉或丢失，已暂停启动。',
          detail:
            `可能原因：数据库文件被其他程序占用、处于只读状态、权限不足或已损坏。\n`
            + `数据目录：${userDataPath}\n`
            + `如先前发生过数据损坏，可在关闭应用后尝试用该目录下最新的 db.json.pre-sqlite-* 备份文件恢复。\n\n`
            + `错误详情：${errorDetail}`,
          buttons: ['重试', '打开数据目录并退出', '退出'],
          defaultId: 0,
          cancelId: 2,
          noLink: true,
        });
        actionResponse = res?.response;
      } catch {
        try {
          dialog.showErrorBox?.(
            '数据库初始化失败',
            `应用数据库无法打开，已停止启动以避免数据丢失。\n数据目录：${userDataPath}\n详情：${errorDetail}`,
          );
        } catch {
          // 忽略测试或无界面环境下对话框报错
        }
      }

      if (actionResponse === 0) {
        continue;
      }
      if (actionResponse === 1) {
        try {
          await electron.shell?.openPath?.(userDataPath);
        } catch {
          // 忽略打开目录失败
        }
      }
      removeBridgeStartingFile();
      app.quit();
      return;
    }
  }
  markMainStartupTrace('lm:main:db-ready');
  const recoveryNotice =
    typeof consumeStartupRecoveryNotice === 'function' ? consumeStartupRecoveryNotice() : null;
  if (recoveryNotice && !isHeadlessBridgeMode && !process.env.VITEST) {
    const reasonText =
      recoveryNotice.reason === 'zero-byte-sqlite'
        ? '检测到本地数据库文件（lifemanager.db）为空文件（0 字节）'
        : '检测到本地数据库文件（lifemanager.db）已损坏，无法打开';
    const backupHint = recoveryNotice.latestPreSqliteBackupPath
      ? `已在该目录找到迁移前备份：${recoveryNotice.latestPreSqliteBackupPath}\n`
        + '如需恢复历史数据，请先关闭应用，将该备份文件重命名为 db.json，并删除当前新建的 lifemanager.db 后重新启动。'
      : `数据目录：${recoveryNotice.userDataPath}\n`
        + '若该目录下存在 db.json.pre-sqlite-* 备份文件或你曾导出过本地备份，可关闭应用后恢复。';
    try {
      const res = await dialog.showMessageBox({
        type: 'warning',
        title: '数据库已自动重建为新库',
        message: `${reasonText}，应用已将其归档并初始化了新的空数据库。`,
        detail:
          `已归档的异常数据库：${recoveryNotice.archivedPath}\n\n`
          + `${backupHint}`,
        buttons: ['继续使用当前新库', '打开数据目录'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      });
      if (res?.response === 1) {
        await electron.shell?.openPath?.(recoveryNotice.userDataPath).catch(() => undefined);
      }
    } catch (noticeError) {
      console.error('[Startup] Failed to display database recovery notice dialog:', noticeError);
    }
  }
  writeBridgeStartingPhase('bridge-init');

  const rawPendingZoom = store.get(PENDING_UI_ZOOM_FACTOR_STORE_KEY);
  if (typeof rawPendingZoom === 'number' && Number.isFinite(rawPendingZoom)) {
    const restoredZoom = normalizeZoomFactor(rawPendingZoom);
    try {
      const persisted = await updateMainDBUiZoomFactor(restoredZoom);
      if (persisted === null) {
        pendingZoomFallbackOverride = restoredZoom;
      }
    } catch (zoomRestoreError) {
      console.error('[Startup] Failed to restore pending uiZoomFactor to DB:', zoomRestoreError);
      pendingZoomFallbackOverride = restoredZoom;
    }
    try {
      store.delete(PENDING_UI_ZOOM_FACTOR_STORE_KEY);
    } catch {
      // Ignore store cleanup failure.
    }
  }

  const mediaRootsPath = path.join(app.getPath('userData'), 'media-roots.json');
  try {
    pruneMissingAuthorizedMediaGrants(mediaRootsPath);
  } catch (pruneErr) {
    console.warn('[Startup] Failed to prune missing media grants:', pruneErr);
  }
  const readGrants = () => readAuthorizedMediaGrants(mediaRootsPath);
  const addGrants = (grants: Parameters<typeof addAuthorizedMediaGrants>[1]) =>
    addAuthorizedMediaGrants(mediaRootsPath, grants);

  // 运行时主文档响应头 CSP 唯一权威来源；index.html 仅保留生产主窗静态兜底（由 scripts/verify-startup-build.mjs 校验），
  // vite.config.ts 仅在开发服务器下为 HMR 动态放宽 script-src / ws connect-src。
  const buildDocumentCspPolicy = (requestUrl: string): string | null => {
    let parsed: URL;
    try {
      parsed = new URL(requestUrl);
    } catch {
      return null;
    }

    const devServerOrigin = resolveTrustedDevServerOrigin(
      process.env.VITE_DEV_SERVER_URL,
      app.isPackaged === true,
    );
    const isDevServerDocument = Boolean(devServerOrigin && parsed.origin === devServerOrigin);
    if (!isDevServerDocument && parsed.protocol !== 'file:') {
      return null;
    }

    const isNotesExport =
      parsed.searchParams.getAll('notes-export').length === 1
      && parsed.searchParams.get('notes-export') === '1'
      && !parsed.searchParams.has('focusFloating')
      && !parsed.searchParams.has('focusLockOverlay');
    const isFocusFloating =
      parsed.searchParams.getAll('focusFloating').length === 1
      && parsed.searchParams.get('focusFloating') === '1'
      && !parsed.searchParams.has('notes-export')
      && !parsed.searchParams.has('focusLockOverlay');
    const isFocusLockOverlay =
      parsed.searchParams.getAll('focusLockOverlay').length === 1
      && parsed.searchParams.get('focusLockOverlay') === '1'
      && !parsed.searchParams.has('notes-export')
      && !parsed.searchParams.has('focusFloating');

    const scriptSrc = isDevServerDocument ? "script-src 'self' 'unsafe-inline'" : "script-src 'self'";
    const wsConnect = isDevServerDocument ? ' ws://127.0.0.1:* ws://localhost:*' : '';

    if (isFocusLockOverlay) {
      return (
        `default-src 'self'; ${scriptSrc}; object-src 'none'; frame-src 'none'; base-uri 'self'; form-action 'none'; `
        + `style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; `
        + `connect-src 'self'${wsConnect}`
      );
    }

    if (isNotesExport) {
      // 保留 img-src https: http: 以兼容笔记 Markdown 外链图片；生产导出页收紧 connect-src 'none' 阻断脚本网络请求外带。
      const exportConnectSrc = isDevServerDocument ? `connect-src 'self'${wsConnect}` : "connect-src 'none'";
      return (
        `default-src 'self'; ${scriptSrc}; object-src 'none'; frame-src 'none'; base-uri 'self'; form-action 'none'; `
        + `style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: file: lifemanager-file: https: http:; font-src 'self' data:; `
        + exportConnectSrc
      );
    }

    if (isFocusFloating) {
      return (
        `default-src 'self'; ${scriptSrc}; object-src 'none'; frame-src 'none'; base-uri 'self'; form-action 'none'; `
        + `style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: file: lifemanager-file:; font-src 'self' data:; `
        + `connect-src 'self' file: lifemanager-file: data:${wsConnect}`
      );
    }

    // AI-039 兼容注记：聊天消息里的外部图片已在渲染层 chatMarkdown.tsx 默认拦截为“点击后再加载”；
    // 此处保留 img-src https: http: 以兼容笔记图片、用户主动点击放行的外部图片与导出窗口。
    return (
      `default-src 'self'; ${scriptSrc}; object-src 'none'; frame-src 'none'; base-uri 'self'; form-action 'none'; `
      + `img-src 'self' file: lifemanager-file: data: blob: https: http:; media-src 'self' file: lifemanager-file: data: blob:; `
      + `connect-src 'self' file: lifemanager-file: data:${wsConnect}; style-src 'self' 'unsafe-inline'; font-src 'self' data:`
    );
  };

  registerStartupSnapshotIpc();
  setupLifemanagerFileProtocol(readGrants);
  if (typeof session?.defaultSession?.webRequest?.onHeadersReceived === 'function') {
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      if (details.resourceType !== 'mainFrame') {
        callback({ responseHeaders: details.responseHeaders });
        return;
      }
      const csp = buildDocumentCspPolicy(details.url);
      if (!csp) {
        callback({ responseHeaders: details.responseHeaders });
        return;
      }
      const responseHeaders: Record<string, string | string[]> = { ...(details.responseHeaders ?? {}) };
      for (const existingKey of Object.keys(responseHeaders)) {
        if (existingKey.toLowerCase() === 'content-security-policy') {
          delete responseHeaders[existingKey];
        }
      }
      responseHeaders['Content-Security-Policy'] = [csp];
      callback({ responseHeaders });
    });
  }
  if (typeof session?.defaultSession?.setPermissionRequestHandler === 'function') {
    session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
      callback(false);
    });
  }
  if (typeof session?.defaultSession?.setPermissionCheckHandler === 'function') {
    session.defaultSession.setPermissionCheckHandler((_webContents, permission) => (
      permission === 'clipboard-sanitized-write'
    ));
  }
  registerWindowIpc();
  registerFocusIpc();
  registerFocusLockdownIpcHandlers();
  registerBackupIpc();
  registerExternalAgentIpc();
  registerMobileLanSyncIpc();

  if (!isHeadlessBridgeMode) {
    ensureGuiShellInitialized();
  }

  setupAiSecretStore();
  setupAIRunCancellation();
  setupAIStreamBridge({ getWindow: () => mainWindow });
  setupAIWebSearch();
  setupAIModelDiscovery();
  setupAIProviderValidation();
  setupAIMemory();
  app.setAppUserModelId(APP_USER_MODEL_ID);

  const checkExternalOpenGate = () =>
    focusLockCoordinator?.getGateDecision('open-external') ?? { allowed: true };
  setupJournalLibraryHandlers({ checkExternalOpenGate });
  setupNotesHandlers({ checkExternalOpenGate });
  void syncAllNotesFtsBestEffort(getNotesRoot());
  setupFocusSessionRuntime();
  setupFocusLockdown();
  agentService = buildAIAgentService();
  setupExternalAgentRuntime();
  if (!process.env.VITEST) {
    scheduleDietMediaCleanup(DIET_MEDIA_STARTUP_CLEANUP_DELAY_MS);
  }
  focusRecoveryStartupPromise = focusSessionRuntime
    ? focusSessionRuntime.restoreOrFlushRecoveryOnStartup()
        .then((outcome) => {
          if (outcome?.recovered && outcome.draft && outcome.draft.hasActiveSession !== false) {
            const activeOutcome = outcome.activeOutcome;
            if (activeOutcome === 'none') {
              return;
            }
            const clampedElapsedMs = outcome.draft.mode !== 'stopwatch' && outcome.draft.initialTimeSeconds > 0
              ? Math.min(outcome.draft.elapsedMs, outcome.draft.initialTimeSeconds * 1000)
              : outcome.draft.elapsedMs;
            const elapsedSeconds = Math.max(
              0,
              Math.floor(Math.max(0, Number.isFinite(clampedElapsedMs) ? clampedElapsedMs : 0) / 1000),
            );
            const focusedMinutes = activeOutcome === 'below-threshold'
              ? 0
              : Math.max(0, Math.floor(elapsedSeconds / 60));
            const status = activeOutcome === 'failed'
              ? 'failed'
              : activeOutcome === 'deferred'
                ? 'deferred'
                : activeOutcome === 'persisted'
                  ? 'persisted'
                  : undefined;
            if (activeOutcome !== 'below-threshold' && !status && !outcome.persisted && !outcome.deferred) {
              return;
            }
            pendingFocusLockRecoveryNotice = {
              ...(outcome.draft.selection?.label ? { selectionLabel: outcome.draft.selection.label } : {}),
              focusedMinutes,
              recoveredAtIso: new Date().toISOString(),
              ...(status ? { status } : {}),
            };
          }
        })
        .catch((error) => {
          console.error('[FocusRecovery] Failed to restore or flush recovery draft on startup:', error);
        })
    : null;

  let dialogInFlight = false;
  const runExclusiveDialog = async <T>(
    senderWebContents: electron.WebContents | null | undefined,
    task: (parentWindow: ElectronBrowserWindow | undefined) => Promise<T>,
    busyFallback: T,
  ): Promise<T> => {
    if (dialogInFlight) {
      return busyFallback;
    }
    dialogInFlight = true;
    const senderWindow = senderWebContents ? BrowserWindow.fromWebContents(senderWebContents) : null;
    const parentWindow = senderWindow && !senderWindow.isDestroyed()
      ? senderWindow
      : mainWindow && !mainWindow.isDestroyed()
        ? mainWindow
        : undefined;
    try {
      return await task(parentWindow);
    } finally {
      dialogInFlight = false;
    }
  };

  const sanitizeOptionalDialogDefaultPath = (rawDefaultPath: unknown): string | undefined => {
    if (rawDefaultPath === undefined || rawDefaultPath === null) {
      return undefined;
    }
    if (typeof rawDefaultPath !== 'string') {
      throw new Error('默认路径参数无效');
    }
    if (rawDefaultPath.includes('\0')) {
      throw new Error('默认路径包含非法字符');
    }
    const trimmed = rawDefaultPath.trim();
    if (!trimmed) {
      return undefined;
    }
    if (trimmed.length > MAX_MEDIA_PATH_LENGTH) {
      throw new Error('默认路径长度超出限制');
    }
    if (isUncOrNetworkPath(trimmed)) {
      throw new Error('不允许使用 UNC 或网络路径');
    }
    return trimmed;
  };

  const MAX_DIALOG_TITLE_LENGTH = 120;
  const sanitizeOptionalDialogTitle = (rawTitle: unknown): string | undefined => {
    if (rawTitle === undefined || rawTitle === null) {
      return undefined;
    }
    if (typeof rawTitle !== 'string') {
      throw new Error('对话框标题参数无效');
    }
    if (rawTitle.length > MAX_DIALOG_TITLE_LENGTH) {
      throw new Error('对话框标题长度超出限制');
    }
    if (Array.from(rawTitle).some((char) => {
      const code = char.charCodeAt(0);
      return code <= 0x1f || code === 0x7f;
    })) {
      throw new Error('对话框标题包含非法控制字符');
    }
    return rawTitle.length > 0 ? rawTitle : undefined;
  };

  ipcMain.handle('dialog:select-directory', async (event, opts?: { defaultPath?: string; title?: string }) => {
    const isMainFrame = Boolean(event.senderFrame && !event.senderFrame.parent);
    if (!isMainFrame) {
      throw new Error('Unauthorized directory selection subframe sender');
    }
    const senderWindow = BrowserWindow.fromWebContents(event.sender);
    const senderUrl = typeof event.sender?.getURL === 'function' ? event.sender.getURL() : '';
    if (!isTrustedMediaSender(senderWindow?.id, mainWindow?.id, {
      senderUrl,
      isMainFrame,
      appPath: typeof app.getAppPath === 'function' ? app.getAppPath() : undefined,
      isPackaged: app.isPackaged === true,
    })) {
      throw new Error('Unauthorized directory selection sender');
    }
    assertExternalDialogAllowed();

    const defaultPath = sanitizeOptionalDialogDefaultPath(opts?.defaultPath);
    const title = sanitizeOptionalDialogTitle(opts?.title);
    const res = await runExclusiveDialog(
      event.sender,
      (parent) =>
        parent
          ? dialog.showOpenDialog(parent, { properties: ['openDirectory'], defaultPath, title })
          : dialog.showOpenDialog({ properties: ['openDirectory'], defaultPath, title }),
      { canceled: true, filePaths: [] as string[] },
    );
    if (res.canceled || res.filePaths.length === 0) {
      return { canceled: true, dirPath: null as string | null, filePaths: [] as string[], baseDir: null as string | null };
    }
    const dirPath = res.filePaths[0];
    return { canceled: false, dirPath, filePaths: [dirPath], baseDir: dirPath };
  });

  ipcMain.handle('media:select', async (event, opts?: { kind?: 'background' | 'audio'; mode?: 'files' | 'folder'; defaultPath?: string }) => {
    const isMainFrame = Boolean(event.senderFrame && !event.senderFrame.parent);
    if (!isMainFrame) {
      throw new Error('Unauthorized media selection subframe sender');
    }
    const senderWindow = BrowserWindow.fromWebContents(event.sender);
    const senderUrl = typeof event.sender?.getURL === 'function' ? event.sender.getURL() : '';
    if (!isTrustedMediaSender(senderWindow?.id, mainWindow?.id, {
      senderUrl,
      isMainFrame,
      appPath: typeof app.getAppPath === 'function' ? app.getAppPath() : undefined,
      isPackaged: app.isPackaged === true,
    })) {
      throw new Error('Unauthorized media selection sender');
    }
    assertExternalDialogAllowed();

    const kind = opts?.kind === 'audio' ? 'audio' : 'background';
    const mode = opts?.mode === 'folder' ? 'folder' : 'files';
    const defaultPath = sanitizeOptionalDialogDefaultPath(opts?.defaultPath);

    if (mode === 'folder') {
      const res = await runExclusiveDialog(
        event.sender,
        (parent) =>
          parent
            ? dialog.showOpenDialog(parent, { properties: ['openDirectory'], defaultPath })
            : dialog.showOpenDialog({ properties: ['openDirectory'], defaultPath }),
        { canceled: true, filePaths: [] as string[] },
      );
      if (res.canceled || res.filePaths.length === 0) {
        return { canceled: true, filePaths: [], baseDir: null as string | null };
      }
      const baseDir = res.filePaths[0];
      const filePaths = await listMediaFilesRecursive(baseDir, kind);
      addGrants(
        collectAuthorizedMediaGrants(
          { filePaths, baseDir },
          { userDataDir: app.getPath('userData'), allowSvg: false },
        ),
      );
      return { canceled: false, filePaths, baseDir };
    }

    const filters = kind === 'audio'
      ? [
          { name: '音频文件', extensions: ['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac'] },
          { name: '所有文件', extensions: ['*'] },
        ]
      : [
          { name: '图片文件', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] },
          { name: '所有文件', extensions: ['*'] },
        ];

    const res = await runExclusiveDialog(
      event.sender,
      (parent) =>
        parent
          ? dialog.showOpenDialog(parent, { properties: ['openFile', 'multiSelections'], filters, defaultPath })
          : dialog.showOpenDialog({ properties: ['openFile', 'multiSelections'], filters, defaultPath }),
      { canceled: true, filePaths: [] as string[] },
    );
    if (res.canceled || res.filePaths.length === 0) {
      return { canceled: true, filePaths: [], baseDir: null as string | null };
    }
    const userDataDir = app.getPath('userData');
    addGrants(
      collectAuthorizedMediaGrants(
        { filePaths: res.filePaths, baseDir: null },
        { userDataDir, allowSvg: false },
      ),
    );
    authorizeMediaFilesForSession(res.filePaths, { userDataDir, allowSvg: false });
    return { canceled: false, filePaths: res.filePaths, baseDir: null as string | null };
  });

  ipcMain.handle('media:list-grants', (event) => {
    assertMainWindowSender(event, 'media:list-grants');
    return readAuthorizedMediaGrants(mediaRootsPath);
  });

  ipcMain.handle('media:revoke-grant', (event, targetPath: unknown) => {
    assertMainWindowSender(event, 'media:revoke-grant');
    if (
      typeof targetPath !== 'string'
      || targetPath.trim().length === 0
      || targetPath.length > MAX_MEDIA_PATH_LENGTH
      || targetPath.includes('\0')
    ) {
      throw new Error('无效的媒体授权路径');
    }
    revokeSessionAuthorizedMediaPath(targetPath);
    return revokeAuthorizedMediaGrant(mediaRootsPath, targetPath);
  });

  ipcMain.handle('media:authorize-paths', async (event, filePaths?: string[]) => {
    const senderWindow = BrowserWindow.fromWebContents(event.sender);
    const senderUrl = typeof event.sender?.getURL === 'function' ? event.sender.getURL() : '';
    if (!isTrustedMediaSender(senderWindow?.id, mainWindow?.id, {
      allowNotesExport: true,
      senderUrl,
      isMainFrame: Boolean(event.senderFrame && !event.senderFrame.parent),
      appPath: typeof app.getAppPath === 'function' ? app.getAppPath() : undefined,
      isPackaged: app.isPackaged === true,
    })) {
      throw new Error('Unauthorized media authorization sender');
    }

    if (!Array.isArray(filePaths)) {
      return [];
    }
    if (filePaths.length > MAX_AUTHORIZE_MEDIA_PATHS_BATCH) {
      throw new Error(`单次最多授权 ${MAX_AUTHORIZE_MEDIA_PATHS_BATCH} 个媒体路径`);
    }

    const paths: string[] = [];
    for (const filePath of filePaths) {
      if (typeof filePath !== 'string') continue;
      if (filePath.trim().length === 0) continue;
      if (filePath.length > MAX_MEDIA_PATH_LENGTH || filePath.includes('\0')) {
        console.warn('[media:authorize-paths] Skipping overlong or NUL-containing media path');
        continue;
      }
      if (isUncOrNetworkPath(filePath)) {
        console.warn('[media:authorize-paths] Skipping UNC/network media path:', sanitizePathForLog(filePath));
        continue;
      }
      paths.push(filePath);
    }

    if (paths.length === 0) {
      return [];
    }

    const isMainWindowSender =
      typeof senderWindow?.id === 'number'
      && typeof mainWindow?.id === 'number'
      && senderWindow.id === mainWindow.id;
    if (!isMainWindowSender || isNotesExportSenderUrl(senderUrl)) {
      const noteFilePath = extractNotesExportFilePathFromUrl(senderUrl);
      if (!noteFilePath) {
        throw new Error('Unauthorized media authorization export context');
      }
      const filteredPaths = resolveAuthorizedExportNoteMediaPaths(noteFilePath, paths);
      if (filteredPaths.length === 0) {
        return [];
      }
      return authorizeMediaFilesForSessionAsync(filteredPaths, {
        userDataDir: app.getPath('userData'),
        allowSvg: false,
      });
    }

    return authorizeMediaFilesForSessionAsync(paths, {
      userDataDir: app.getPath('userData'),
      allowSvg: false,
    });
  });

  const MAX_MANAGED_MEDIA_FILE_BYTES = 20 * 1024 * 1024;
  const assertCanSaveManagedMedia = () => {
    if (typeof assertNoBackupInFlight === 'function') {
      assertNoBackupInFlight();
    } else if (isBackupInFlightSafe()) {
      throw new Error('正在执行备份或恢复操作，请等待完成后再试');
    }
    leaseManager?.assertCanHumanEdit('media:save-managed-file');
  };
  ipcMain.handle(
    'media:save-managed-file',
    async (
      event,
      input: { sourcePath?: unknown; category?: unknown; maxDimension?: unknown; quality?: unknown } | undefined,
    ) => {
      assertMainWindowSender(event, 'media:save-managed-file');
      assertCanSaveManagedMedia();
      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        throw new Error('保存托管图片参数无效');
      }
      if (input.category !== 'diet') {
        throw new Error('不支持的托管媒体分类');
      }
      const rawSourcePath = typeof input.sourcePath === 'string' ? input.sourcePath.trim() : '';
      if (!rawSourcePath || rawSourcePath.length > MAX_MEDIA_PATH_LENGTH || rawSourcePath.includes('\0')) {
        throw new Error('无效的图片路径');
      }

      const userDataDir = app.getPath('userData');
      if (isUncOrNetworkPath(rawSourcePath)) {
        throw new Error('不允许从网络路径导入图片');
      }
      const normalizedSource = path.resolve(rawSourcePath);
      if (isSensitiveMediaPath(normalizedSource, { userDataDir })) {
        throw new Error('不允许从受保护或系统敏感目录导入图片');
      }
      if (!isSupportedMediaFilePath(normalizedSource, 'background')) {
        throw new Error('仅支持 PNG/JPG/WEBP/GIF/BMP/AVIF 格式图片');
      }

      let lstat: fs.Stats;
      try {
        lstat = await fs.promises.lstat(normalizedSource);
      } catch {
        throw new Error('图片文件不存在或无法访问');
      }
      if (lstat.isSymbolicLink() || !lstat.isFile()) {
        throw new Error('图片路径必须是有效的本地文件');
      }
      if (lstat.size <= 0 || lstat.size > MAX_MANAGED_MEDIA_FILE_BYTES) {
        throw new Error('图片体积无效或超过 20 MB 上限');
      }

      let realSource: string;
      let realStat: fs.Stats;
      try {
        realSource = await fs.promises.realpath(normalizedSource);
        realStat = await fs.promises.stat(realSource);
      } catch {
        throw new Error('无法解析图片真实路径');
      }
      if (!realStat.isFile() || realStat.size <= 0 || realStat.size > MAX_MANAGED_MEDIA_FILE_BYTES) {
        throw new Error('图片体积无效或超过 20 MB 上限');
      }
      if (!isSupportedMediaFilePath(realSource, 'background')) {
        throw new Error('仅支持 PNG/JPG/WEBP/GIF/BMP/AVIF 格式图片');
      }
      if (isSensitiveMediaPath(realSource, { userDataDir })) {
        throw new Error('不允许从受保护或系统敏感目录导入图片');
      }

      const buffer = await fs.promises.readFile(realSource);
      if (buffer.byteLength <= 0 || buffer.byteLength > MAX_MANAGED_MEDIA_FILE_BYTES) {
        throw new Error('图片体积无效或超过 20 MB 上限');
      }

      const detectedExt = detectImageFormatFromBuffer(buffer);
      if (!detectedExt) {
        throw new Error('图片文件内容无效或与受支持的图像格式不符');
      }

      const decodedImage = nativeImage.createFromBuffer(buffer);
      if (!decodedImage || decodedImage.isEmpty()) {
        throw new Error('无法解码该图片文件');
      }

      const hasMaxDimension =
        typeof input.maxDimension === 'number'
        && Number.isFinite(input.maxDimension)
        && input.maxDimension > 0;
      const normalizedMaxDimension = hasMaxDimension
        ? Math.max(64, Math.min(4096, Math.round(input.maxDimension as number)))
        : null;

      const hasQuality =
        typeof input.quality === 'number'
        && Number.isFinite(input.quality)
        && input.quality > 0;
      let normalizedQuality = 85;
      if (hasQuality) {
        const rawQuality = input.quality as number;
        const scaled = rawQuality <= 1 ? rawQuality * 100 : rawQuality;
        normalizedQuality = Math.max(1, Math.min(100, Math.round(scaled)));
      }

      let workingImage = decodedImage;
      let didResize = false;
      if (normalizedMaxDimension !== null) {
        const size = workingImage.getSize();
        const maxSide = Math.max(size.width, size.height);
        if (maxSide > normalizedMaxDimension && size.width > 0 && size.height > 0) {
          const scale = normalizedMaxDimension / maxSide;
          const targetWidth = Math.max(1, Math.round(size.width * scale));
          const targetHeight = Math.max(1, Math.round(size.height * scale));
          workingImage = workingImage.resize({
            width: targetWidth,
            height: targetHeight,
            quality: 'good',
          });
          didResize = true;
        }
      }

      let outputBuffer: Buffer;
      let outputExt: string;
      const shouldReencode =
        didResize
        || hasMaxDimension
        || hasQuality
        || (detectedExt !== '.gif' && detectedExt !== '.webp');

      if (shouldReencode) {
        if (detectedExt === '.png') {
          outputBuffer = workingImage.toPNG();
          outputExt = '.png';
        } else {
          outputBuffer = workingImage.toJPEG(normalizedQuality);
          outputExt = '.jpg';
        }
      } else {
        outputBuffer = buffer;
        outputExt = detectedExt;
      }

      if (outputBuffer.byteLength <= 0 || outputBuffer.byteLength > MAX_MANAGED_MEDIA_FILE_BYTES) {
        throw new Error('处理后图片体积无效或超过 20 MB 上限');
      }

      const hash = createHash('sha256').update(outputBuffer).digest('hex').slice(0, 24);
      const destDir = path.join(userDataDir, 'media', 'diet');
      const destPath = path.join(destDir, `${hash}${outputExt}`);

      assertCanSaveManagedMedia();
      await atomicWriteFileSafe(destPath, outputBuffer);
      authorizeMediaFilesForSession([destPath], { userDataDir, allowSvg: false });

      return {
        filePath: destPath,
        url: filePathToCanonicalLifeManagerUrl(destPath),
      };
    },
  );

  ipcMain.handle(
    'media:save-managed-bytes',
    async (
      event,
      input: { bytes?: unknown; category?: unknown } | undefined,
    ) => {
      assertMainWindowSender(event, 'media:save-managed-bytes');
      assertCanSaveManagedMedia();
      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        throw new Error('保存托管图片参数无效');
      }
      if (input.category !== 'journal') {
        throw new Error('不支持的托管媒体分类');
      }
      const rawBytes = input.bytes;
      let buffer: Buffer;
      if (Buffer.isBuffer(rawBytes)) {
        buffer = rawBytes;
      } else if (rawBytes instanceof Uint8Array) {
        buffer = Buffer.from(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength);
      } else if (rawBytes instanceof ArrayBuffer) {
        buffer = Buffer.from(rawBytes);
      } else if (ArrayBuffer.isView(rawBytes)) {
        buffer = Buffer.from(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength);
      } else {
        throw new Error('图片字节数据无效');
      }
      if (buffer.byteLength <= 0 || buffer.byteLength > MAX_MANAGED_MEDIA_FILE_BYTES) {
        throw new Error('图片体积无效或超过 20 MB 上限');
      }
      const detectedExt = detectImageFormatFromBuffer(buffer);
      if (!detectedExt) {
        throw new Error('仅支持 PNG/JPG/WEBP/GIF/BMP/AVIF 图片格式');
      }
      const userDataDir = app.getPath('userData');
      const hash = createHash('sha256').update(buffer).digest('hex').slice(0, 24);
      const destDir = path.join(userDataDir, 'media', 'journal');
      const destPath = path.join(destDir, `${hash}${detectedExt}`);

      assertCanSaveManagedMedia();
      await atomicWriteFileSafe(destPath, buffer);
      authorizeMediaFilesForSession([destPath], { userDataDir, allowSvg: false });

      return {
        filePath: destPath,
        url: filePathToCanonicalLifeManagerUrl(destPath),
      };
    },
  );

  ipcMain.handle('dialog:validate-export-dir', async (event, dirPath: unknown) => {
    assertMainWindowSender(event, 'dialog:validate-export-dir');
    if (typeof dirPath !== 'string') {
      return {
        valid: false,
        errorCode: 'INVALID_EXPORT_DIR',
        errorMessage: '请选择一个有效的导出文件夹路径',
      };
    }
    const result = await validateExportDirectory(dirPath, {
      userDataDir: app.getPath('userData'),
      checkWritable: true,
    });
    if (result.ok) {
      return {
        valid: true,
        normalizedPath: result.normalizedDir,
      };
    }
    return {
      valid: false,
      errorCode: result.errorCode,
      errorMessage: result.errorMessage,
    };
  });

  ipcMain.handle('dialog:save-image', async (event, payload: { data?: unknown; fileName?: unknown; defaultPath?: unknown } | undefined) => {
    try {
      assertMainWindowSender(event, 'dialog:save-image');
      const lockDecision = focusLockCoordinator?.getGateDecision('open-external');
      if (lockDecision && !lockDecision.allowed) {
        const message = lockDecision.reason ?? '当前处于离屏锁屏模式，暂不允许打开系统文件或保存导出图片。';
        return {
          canceled: true,
          success: false,
          errorCode: 'FOCUS_LOCKED',
          error: message,
          errorMessage: message,
        };
      }
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new Error('保存图片参数无效');
      }
      const { data, fileName: rawFileName, defaultPath: explicitDefaultPath } = payload;
      const fileName = typeof rawFileName === 'string' && rawFileName.trim() ? rawFileName.trim() : '';
      if (!fileName) {
        throw new Error('保存图片文件名无效');
      }
      if (typeof data !== 'string' || data.length > MAX_SAVE_IMAGE_BASE64_LENGTH) {
        const message = '导出图片数据过大，无法保存';
        return {
          canceled: true,
          success: false,
          errorCode: 'PAYLOAD_TOO_LARGE',
          error: message,
          errorMessage: message,
        };
      }

      if (explicitDefaultPath && typeof explicitDefaultPath === 'string' && explicitDefaultPath.length > 0) {
        return await saveImageToDefaultPath({
          data,
          fileName,
          defaultPath: explicitDefaultPath,
          userDataDir: app.getPath('userData'),
        });
      }

      const lastPath = store.get('lastExportPath');
      const defaultDialogPath = lastPath ? path.join(lastPath as string, fileName) : fileName;

      const { canceled, filePath: dialogPath } = await runExclusiveDialog(
        event.sender,
        (parent) =>
          parent
            ? dialog.showSaveDialog(parent, {
                defaultPath: defaultDialogPath,
                filters: [
                  { name: '图片文件', extensions: ['png'] },
                  { name: '所有文件', extensions: ['*'] },
                ],
              })
            : dialog.showSaveDialog({
                defaultPath: defaultDialogPath,
                filters: [
                  { name: '图片文件', extensions: ['png'] },
                  { name: '所有文件', extensions: ['*'] },
                ],
              }),
        { canceled: true, filePath: '' },
      );

      if (canceled || !dialogPath) {
        return { canceled: true };
      }

      const result = await saveImageToDialogPath({
        data,
        filePath: dialogPath,
      });
      if (!result.canceled && result.filePath) {
        store.set('lastExportPath', path.dirname(result.filePath));
      }
      return result;
    } catch (error) {
      console.error('Failed to save image:', error);
      throw new Error(sanitizeErrorTextForRenderer(error, '保存图片失败，请稍后重试'));
    }
  });

  ipcMain.handle('ai:open-export-artifact', async (event, artifactId: unknown) => {
    assertMainWindowSender(event, 'ai:open-export-artifact');
    const { registry } = ensureSummaryExportServices();
    return handleExportArtifactIpcAction({
      action: 'open',
      artifactId,
      checkFocusLockAllowed: () => {
        try {
          assertExternalDialogAllowed();
          return { allowed: true };
        } catch (error) {
          return {
            allowed: false,
            reason: error instanceof Error ? error.message : '当前处于专注锁定期间，暂无法打开外部图片或文件夹',
          };
        }
      },
      registry,
      getUserDataDir: () => app.getPath('userData'),
      openPath: (targetPath) => electron.shell.openPath(targetPath),
      showItemInFolder: (targetPath) => electron.shell.showItemInFolder(targetPath),
    });
  });

  ipcMain.handle('ai:reveal-export-artifact', async (event, artifactId: unknown) => {
    assertMainWindowSender(event, 'ai:reveal-export-artifact');
    const { registry } = ensureSummaryExportServices();
    return handleExportArtifactIpcAction({
      action: 'reveal',
      artifactId,
      checkFocusLockAllowed: () => {
        try {
          assertExternalDialogAllowed();
          return { allowed: true };
        } catch (error) {
          return {
            allowed: false,
            reason: error instanceof Error ? error.message : '当前处于专注锁定期间，暂无法打开外部图片或文件夹',
          };
        }
      },
      registry,
      getUserDataDir: () => app.getPath('userData'),
      openPath: (targetPath) => electron.shell.openPath(targetPath),
      showItemInFolder: (targetPath) => electron.shell.showItemInFolder(targetPath),
    });
  });

  ipcMain.handle('app:get-version', (event) => {
    assertMainWindowSender(event, 'app:get-version');
    return app.getVersion();
  });

  ipcMain.handle('app:get-zoom-factor', (event) => {
    assertMainWindowSender(event, 'app:get-zoom-factor');
    return getPersistedUiZoomFactor();
  });

  ipcMain.handle(
    'app:set-zoom-factor',
    async (event, factor: unknown, options?: unknown) => {
      assertMainWindowSender(event, 'app:set-zoom-factor');
      if (typeof factor !== 'number' || !Number.isFinite(factor)) {
        throw new Error('缩放比例参数无效');
      }
      const silent = Boolean(
        options
        && typeof options === 'object'
        && !Array.isArray(options)
        && (options as { silent?: unknown }).silent === true,
      );
      return persistUiZoomFactor(mainWindow, factor, { silent });
    },
  );

  // Auto Update IPC
  let updateCheckInFlight: Promise<CheckForUpdatesResult> | null = null;
  let quitAndInstallInFlight = false;

  ipcMain.handle('update:check', async (event): Promise<CheckForUpdatesResult> => {
    assertMainWindowSender(event, 'update:check');
    if (!UPDATES_ENABLED) {
      return {
        ok: false,
        disabled: true,
        errorCode: 'disabled',
        error: '当前版本未开启在线更新',
      };
    }
    const macUnsigned = isMacUnsignedAutoUpdateRuntime();
    if (macUnsigned) {
      autoUpdater.autoDownload = false;
      autoUpdater.autoInstallOnAppQuit = false;
    }
    if (!updateCheckInFlight) {
      updateCheckInFlight = (async (): Promise<CheckForUpdatesResult> => {
        try {
          lastAvailableUpdateInfo = null;
          const rawResult = await Promise.resolve(autoUpdater.checkForUpdates());
          const rawUpdateInfo = rawResult && typeof rawResult === 'object' && 'updateInfo' in rawResult
            ? (rawResult as unknown as { updateInfo?: ElectronUpdateInfo | null }).updateInfo ?? null
            : null;
          const resolvedUpdateInfo = rawUpdateInfo ?? lastAvailableUpdateInfo;
          const remoteVersion = normalizeVersionForCompare(resolvedUpdateInfo?.version);
          const currentVersion = normalizeVersionForCompare(app.getVersion());
          const semverCmp =
            remoteVersion && currentVersion
              ? compareUpdateSemver(remoteVersion, currentVersion)
              : null;
          const hasNewerVersion = Boolean(
            lastAvailableUpdateInfo
            || (semverCmp !== null && semverCmp > 0),
          );
          if (macUnsigned && hasNewerVersion) {
            return {
              ok: true,
              manualDownloadRequired: true,
              downloadUrl: APP_GITHUB_RELEASES_URL,
              updateInfo: resolvedUpdateInfo,
            };
          }
          return {
            ok: true,
            updateInfo: rawUpdateInfo,
          };
        } catch (error) {
          const { errorCode, message } = classifyUpdateError(error);
          return {
            ok: false,
            errorCode,
            error: message,
          };
        }
      })().finally(() => {
        updateCheckInFlight = null;
      });
    }
    return updateCheckInFlight;
  });

  ipcMain.handle('update:quit-and-install', async (event): Promise<QuitAndInstallResult> => {
    assertMainWindowSender(event, 'update:quit-and-install');
    if (!UPDATES_ENABLED) {
      return {
        ok: false,
        disabled: true,
        reason: 'disabled',
        error: '当前版本未开启在线更新',
      };
    }
    if (isMacUnsignedAutoUpdateRuntime()) {
      return {
        ok: false,
        manualDownloadRequired: true,
        reason: 'manualDownloadRequired',
        downloadUrl: APP_GITHUB_RELEASES_URL,
        error: '当前 macOS 版本未配置代码签名，请前往 Releases 页面手动下载安装。',
      };
    }
    const lockUpdateDecision = focusLockCoordinator?.getGateDecision('update-install');
    if (lockUpdateDecision && !lockUpdateDecision.allowed) {
      return {
        ok: false,
        blockedByFocusLock: true,
        reason: 'blockedByFocusLock',
        error: lockUpdateDecision.reason || '当前处于专注锁定中，请先解锁后再安装更新',
      };
    }
    if (!updateDownloaded) {
      return {
        ok: false,
        notDownloaded: true,
        reason: 'notDownloaded',
        error: '更新包尚未下载完成，请等待下载完成后再重启安装。',
      };
    }
    if (quitAndInstallInFlight) return { ok: true, pending: true };
    quitAndInstallInFlight = true;
    isInstallingUpdate = true;
    isQuitPipelineInFlight = true;

    try {
      if (activeBackupOpPromise && !backupShutdownDrained) {
        let timeoutId: ReturnType<typeof setTimeout> | null = null;
        const raceResult = await Promise.race([
          activeBackupOpPromise.then(() => 'settled' as const, () => 'settled' as const),
          new Promise<'timed-out'>((resolve) => {
            timeoutId = setTimeout(() => resolve('timed-out'), BACKUP_QUIT_WAIT_TIMEOUT_MS);
            timeoutId.unref?.();
          }),
        ]).finally(() => {
          if (timeoutId !== null) clearTimeout(timeoutId);
        });
        if (raceResult === 'timed-out' && activeBackupOpPromise !== null) {
          isInstallingUpdate = false;
          quitAndInstallInFlight = false;
          isQuitPipelineInFlight = false;
          trayManager?.cancelQuit();
          await showMessageBoxForMain({
            type: 'warning',
            buttons: ['确定'],
            defaultId: 0,
            title: '无法安装更新',
            message: '正在执行备份或恢复，请等待完成后再安装更新。',
            noLink: true,
          }).catch(() => undefined);
          return {
            ok: false,
            blockedByBackup: true,
            reason: 'blockedByBackup',
            error: '正在执行备份或恢复，请等待完成后再安装更新。',
          };
        }
        backupShutdownDrained = true;
      }

      if (focusSessionRuntime) {
        const snap = focusSessionRuntime.getSnapshot();
        if (snap.status === 'running' || snap.status === 'paused' || focusSessionRuntime.getPendingPersistenceCount() > 0) {
          await focusSessionRuntime.flushForShutdown().catch((error) => {
            console.error('[update:quit-and-install] Failed to flush focus session:', error);
          });
        }
      }
      focusQuitConfirmed = true;
      isQuitPipelineClosingExternal = true;

      await stopMobileLanSyncWithTimeout(FINAL_QUIT_DRAIN_TIMEOUT_MS, 'update:quit-and-install');

      if (leaseManager?.isWriteLeaseActive()) {
        await leaseManager.forceAbortAndRestore('应用即将安装更新并重启，自动收回未提交外部写入并还原快照').catch((error) => {
          console.error('[update:quit-and-install] Failed to abort write lease:', error);
        });
      }
      if ((focusDeferralTray?.getPendingCount() ?? 0) > 0) {
        await focusDeferralTray?.flushPendingFocusCompletions().catch((error) => {
          console.error('[update:quit-and-install] Failed to flush focus deferral tray:', error);
        });
      }
      if ((focusSessionRuntime?.getPendingPersistenceCount() ?? 0) > 0) {
        await focusSessionRuntime?.flushPendingPersistence().catch((error) => {
          console.error('[update:quit-and-install] Failed to flush pending focus persistence:', error);
        });
      }
      focusPendingPersistenceDrained = true;
      externalShutdownDrained = true;

      const mainWinForFlush =
        mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents?.isDestroyed?.()
          ? mainWindow
          : null;
      if (!rendererShutdownFlushed && mainWinForFlush) {
        await flushRendererBeforeQuit(mainWinForFlush, RENDERER_QUIT_FLUSH_TIMEOUT_MS).catch((error) => {
          console.error('[update:quit-and-install] Failed to flush renderer drafts:', error);
        });
        rendererShutdownFlushed = true;
      }

      if (!zoomShutdownFlushed) {
        await flushPendingZoomSaveWithTimeoutAndFallback(ZOOM_QUIT_FLUSH_TIMEOUT_MS);
        zoomShutdownFlushed = true;
      }

      if (!closeActionShutdownDrained && pendingCloseActionPreference !== null) {
        let closeActionTimeoutId: ReturnType<typeof setTimeout> | null = null;
        await Promise.race([
          flushPendingCloseActionPreference().catch((error) => {
            console.error('[update:quit-and-install] Failed to flush pending closeAction preference:', error);
          }),
          new Promise<void>((resolve) => {
            closeActionTimeoutId = setTimeout(resolve, RENDERER_QUIT_FLUSH_TIMEOUT_MS);
            closeActionTimeoutId.unref?.();
          }),
        ]).finally(() => {
          if (closeActionTimeoutId !== null) {
            clearTimeout(closeActionTimeoutId);
          }
        });
        closeActionShutdownDrained = true;
      }

      if (!finalTeardownDrained) {
        const ctrl = mobileLanSyncController;
        const drainTasks: Array<Promise<unknown>> = [];
        const invokeDrainTask = (fn: () => unknown) => {
          try {
            drainTasks.push(Promise.resolve(fn()));
          } catch (err) {
            drainTasks.push(Promise.reject(err));
          }
        };
        const invokeQueueDrains = (): Array<Promise<unknown>> => {
          const queueTasks: Array<Promise<unknown>> = [];
          const pushTask = (fn: () => unknown) => {
            try {
              queueTasks.push(Promise.resolve(fn()));
            } catch (err) {
              queueTasks.push(Promise.reject(err));
            }
          };
          if (typeof drainNotesRootQueue === 'function') {
            pushTask(() => drainNotesRootQueue());
          }
          if (typeof drainJournalMirrorQueue === 'function') {
            pushTask(() => drainJournalMirrorQueue());
          }
          return queueTasks;
        };
        if (ctrl && typeof ctrl.stop === 'function') {
          invokeDrainTask(async () => {
            await Promise.resolve()
              .then(() => ctrl.stop())
              .catch(() => undefined)
              .finally(() => {
                if (
                  mobileLanSyncController === ctrl
                  && (isAppQuitting || isQuitPipelineClosingExternal)
                  && !ctrl.isNotesSyncActive?.()
                ) {
                  mobileLanSyncController = null;
                }
              });
            const queueTasks = invokeQueueDrains();
            if (queueTasks.length > 0) {
              await Promise.allSettled(queueTasks);
            }
          });
        } else {
          for (const task of invokeQueueDrains()) {
            drainTasks.push(task);
          }
        }
        if (drainTasks.length > 0) {
          let teardownTimeoutId: ReturnType<typeof setTimeout> | null = null;
          await Promise.race([
            Promise.allSettled(drainTasks).then(() => undefined),
            new Promise<void>((resolve) => {
              teardownTimeoutId = setTimeout(resolve, FINAL_QUIT_DRAIN_TIMEOUT_MS);
              teardownTimeoutId.unref?.();
            }),
          ]).finally(() => {
            if (teardownTimeoutId !== null) {
              clearTimeout(teardownTimeoutId);
            }
          });
        }
        finalTeardownDrained = true;
      }

      trayManager?.markQuitting();
      autoUpdater.quitAndInstall();
      return { ok: true };
    } catch (error) {
      isInstallingUpdate = false;
      quitAndInstallInFlight = false;
      isQuitPipelineInFlight = false;
      pendingGuiRelaunchOnQuit = false;
      isQuitPipelineClosingExternal = false;
      externalShutdownRecheckedBeforeDispose = false;
      backupShutdownDrained = false;
      focusQuitConfirmed = false;
      focusPendingPersistenceDrained = false;
      externalShutdownDrained = false;
      rendererShutdownFlushed = false;
      zoomShutdownFlushed = false;
      closeActionShutdownDrained = false;
      finalTeardownDrained = false;
      trayManager?.cancelQuit();
      return {
        ok: false,
        reason: 'error',
        error: sanitizeErrorTextForRenderer(error, '重启更新失败，请稍后重试'),
      };
    }
  });

  ipcMain.on('lifemanager:focus-reminder-sync', (event, payload: FocusReminderStatePayload) => {
    try {
      assertMainWindowSender(event, 'lifemanager:focus-reminder-sync');
    } catch {
      return;
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return;
    }
    const authoritativeSnapshot = focusSessionRuntime?.getSnapshot() ?? null;
    if (
      authoritativeSnapshot
      && (
        authoritativeSnapshot.status === 'running'
        || authoritativeSnapshot.status === 'paused'
        || authoritativeSnapshot.status === 'completed'
      )
    ) {
      notificationManager?.syncFocusSessionSnapshot(authoritativeSnapshot);
      return;
    }
    notificationManager?.syncFocusReminderState(payload);
  });

  function registerBackupIpc() {
    if (backupIpcRegistered) return;
    backupIpcRegistered = true;

    const WEB_SEARCH_CONFIG_KEY = 'ai.webSearch.config';
    let pendingBackupRestoreWarnings: string[] = [];

    const sanitizeWebSearchConfigForStore = (
      rawValue: unknown,
      collectWarning: boolean,
    ): unknown => {
      if (rawValue === undefined) {
        return undefined;
      }
      const rawEndpoint =
        rawValue && typeof rawValue === 'object' && !Array.isArray(rawValue)
          ? (rawValue as { endpoint?: unknown }).endpoint
          : undefined;
      const hadRawEndpoint = typeof rawEndpoint === 'string' && rawEndpoint.trim().length > 0;
      const normalized = normalizeWebSearchConfig(rawValue);
      if (collectWarning && hadRawEndpoint && !normalized.endpoint) {
        const warningText = '备份中的自定义联网搜索接口地址不符合安全要求，已自动重置为默认地址。';
        console.warn('[Backup]', warningText);
        if (!pendingBackupRestoreWarnings.includes(warningText)) {
          pendingBackupRestoreWarnings.push(warningText);
        }
      }
      return {
        enabled: normalized.enabled,
        provider: normalized.provider,
        ...(normalized.endpoint ? { endpoint: normalized.endpoint } : {}),
      };
    };

    const formatBackupTimestamp = (date: Date = new Date()): string => {
      const pad = (value: number) => String(value).padStart(2, '0');
      return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
    };

    const backupService = createBackupService({
      getUserDataDir: () => app.getPath('userData'),
      getNotesRoot,
      getAppVersion: () => app.getVersion(),
      getSqliteDatabase: getMainSqliteDatabase,
      getLegacySnapshot: () => getMainDB().data,
      normalizeSnapshot: (raw) =>
        normalizeImportedDBSnapshot(
          (raw && typeof raw === 'object' ? raw : {}) as Partial<DBData>,
        ),
      swapMainSqliteFile: (sourceDbPath, options) => swapMainSqliteFile(sourceDbPath, options),
      withDBLock: runWithMainDBWriteLock,
      replaceAllLegacySnapshot: async (snapshot) => {
        const warnings: string[] = [];
        await runWithMainDBWriteLock(async () => {
          await replaceAllDBData(getMainDB(), snapshot);
          const sqliteDb = getMainSqliteDatabase();
          if (sqliteDb && sqliteDb.open) {
            try {
              clearV2Tables(sqliteDb);
            } catch (clearError) {
              console.error('[Backup Restore] Failed to clear v2 tables:', clearError);
              warnings.push('部分 AI 记忆或画像旧数据未能清理，请在 AI 记忆中心核对。');
            }
          }
          resetStateAfterDatabaseChange();
          broadcastAllDBCollections(null);
        });
        return warnings.length > 0 ? { warnings } : undefined;
      },
      reconcileJournalMirror: async () => {
        const result = await reconcileJournalLibraryMirror(getJournalRoot(), getMainDB().data.journals || {});
        broadcastJournalMirrorConflicts(result?.conflicts);
      },
      syncFtsAfterRestore: async () => {
        const sqliteDb = getMainSqliteDatabase();
        if (!sqliteDb) return;
        const ftsRepo = getSharedFtsIndexRepository(sqliteDb);
        ftsRepo.syncRecordsFromSnapshot(getMainDB().data);
        await syncAllNotesFtsBestEffort(getNotesRoot());
      },
      readSafeStorePrefs: () => ({
        aiWebSearchConfig: store.get(WEB_SEARCH_CONFIG_KEY),
        focusFloatingWindowDisplay: store.get(FOCUS_FLOATING_WINDOW_DISPLAY_KEY),
      }),
      writeSafeStorePrefs: (prefs: BackupSafeStorePrefs) => {
        const prevWebSearch = store.get(WEB_SEARCH_CONFIG_KEY);
        const prevFloatingDisplay = store.get(FOCUS_FLOATING_WINDOW_DISPLAY_KEY);
        const applyStoreKey = (key: string, value: unknown) => {
          if (value !== undefined) {
            store.set(key, value);
          } else {
            store.delete(key);
          }
        };
        try {
          applyStoreKey(
            WEB_SEARCH_CONFIG_KEY,
            sanitizeWebSearchConfigForStore(prefs.aiWebSearchConfig, true),
          );
          applyStoreKey(FOCUS_FLOATING_WINDOW_DISPLAY_KEY, prefs.focusFloatingWindowDisplay);
          focusFloatingWindowManager?.reloadDisplaySettingsFromStore();
        } catch (error) {
          try {
            applyStoreKey(
              WEB_SEARCH_CONFIG_KEY,
              sanitizeWebSearchConfigForStore(prevWebSearch, false),
            );
            applyStoreKey(FOCUS_FLOATING_WINDOW_DISPLAY_KEY, prevFloatingDisplay);
            focusFloatingWindowManager?.reloadDisplaySettingsFromStore();
          } catch (rollbackError) {
            console.error('[Backup] Failed to rollback safe store prefs:', rollbackError);
          }
          throw error;
        }
      },
    });

    let backupOperationInFlight = false;
    const runExclusiveBackupOp = async <T>(
      task: () => Promise<T>,
      options: {
        flushDeferredFocusOnFinish?: boolean;
        kind?: 'export' | 'restore' | 'inspect';
      } = { flushDeferredFocusOnFinish: true },
    ): Promise<T> => {
      if (backupOperationInFlight) {
        throw new Error('已有备份或恢复任务正在进行，请稍候再试');
      }
      backupOperationInFlight = true;
      activeBackupOpKind = options.kind ?? null;
      backupShutdownDrained = false;
      // LIFE-08: 只读检查（inspect）仅占用并发备份互斥，不冻结主库与笔记日常写入。
      const freezesWrites = options.kind !== 'inspect';
      if (freezesWrites) {
        setBackupOperationInFlight(true);
      }
      const opPromise = (async () => {
        try {
          return await task();
        } finally {
          backupOperationInFlight = false;
          activeBackupOpKind = null;
          if (freezesWrites) {
            setBackupOperationInFlight(false);
          }
        }
      })();
      activeBackupOpPromise = opPromise;
      try {
        return await opPromise;
      } finally {
        if (activeBackupOpPromise === opPromise) {
          activeBackupOpPromise = null;
        }
        if (
          options.flushDeferredFocusOnFinish !== false
          && !isAppQuitting
          && !leaseManager?.isWriteLeaseActive()
          && (focusDeferralTray?.getPendingCount() ?? 0) > 0
        ) {
          void focusDeferralTray?.flushPendingFocusCompletions().catch((flushErr) => {
            console.error('[Backup] Failed to flush deferred focus completions after backup:', flushErr);
          });
        }
        if (
          !isAppQuitting
          && !leaseManager?.isWriteLeaseActive()
          && !isBackupInFlightSafe()
          && pendingCloseActionPreference !== null
        ) {
          void flushPendingCloseActionPreference().catch((flushErr) => {
            console.error('[Backup] Failed to flush deferred closeAction preference after backup:', flushErr);
          });
        }
        if (
          !isAppQuitting
          && !leaseManager?.isWriteLeaseActive()
          && !isBackupInFlightSafe()
          && pendingUiZoomFactor !== null
        ) {
          void flushPendingZoomSave().catch((flushErr) => {
            console.error('[Backup] Failed to flush deferred uiZoomFactor after backup:', flushErr);
          });
        }
      }
    };

    const MAX_INSPECTED_BACKUP_PATHS = 64;
    const inspectedBackupPaths = new Set<string>();
    const rememberInspectedBackupPath = (key: string): void => {
      if (inspectedBackupPaths.has(key)) {
        inspectedBackupPaths.delete(key);
      }
      inspectedBackupPaths.add(key);
      while (inspectedBackupPaths.size > MAX_INSPECTED_BACKUP_PATHS) {
        const oldest = inspectedBackupPaths.values().next().value;
        if (oldest === undefined) break;
        inspectedBackupPaths.delete(oldest);
      }
    };
    const normalizeBackupPathKey = (filePath: string): string => {
      const resolved = path.resolve(filePath);
      return process.platform === 'win32' || process.platform === 'darwin'
        ? resolved.toLowerCase()
        : resolved;
    };

    const resolveAvailableBackupFilePath = (dir: string, baseName: string, extension: 'zip' | 'json'): string => {
      const MAX_COLLISION_ATTEMPTS = 1000;
      for (let index = 1; index <= MAX_COLLISION_ATTEMPTS; index += 1) {
        const suffix = index === 1 ? '' : `-${index}`;
        const candidate = path.join(dir, `${baseName}${suffix}.${extension}`);
        if (!fs.existsSync(candidate)) {
          return candidate;
        }
      }
      return path.join(dir, `${baseName}-${randomUUID().slice(0, 8)}.${extension}`);
    };

    const validateBackupExportDir = async (
      dirPath: string,
    ): Promise<{ valid: true; resolvedDir: string } | { valid: false; resolvedDir: string; reason: string }> => {
      const resolvedDir = path.resolve(dirPath);
      let stat: fs.Stats;
      try {
        stat = await fs.promises.stat(resolvedDir);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException)?.code;
        return {
          valid: false,
          resolvedDir,
          reason: code === 'ENOENT' ? '默认导出目录不存在（可能已被删除或移动）。' : '默认导出目录当前不可访问。',
        };
      }
      if (!stat.isDirectory()) {
        return {
          valid: false,
          resolvedDir,
          reason: '配置的默认导出路径不是文件夹。',
        };
      }

      // Windows 下 fs.constants.W_OK 对 NTFS ACL 不可靠，通过实际创建并清理临时探测文件验证可写性。
      const probePath = path.join(resolvedDir, `.lm-write-probe-${process.pid}-${randomUUID()}.tmp`);
      let handle: fs.promises.FileHandle | null = null;
      try {
        handle = await fs.promises.open(probePath, 'wx');
        await handle.close();
        handle = null;
        return { valid: true, resolvedDir };
      } catch (error) {
        const code = (error as NodeJS.ErrnoException)?.code;
        const reason =
          code === 'EACCES' || code === 'EPERM' || code === 'EROFS'
            ? '默认导出目录没有写入权限（或位于受保护/只读位置）。'
            : '无法向默认导出目录写入文件。';
        return { valid: false, resolvedDir, reason };
      } finally {
        if (handle) {
          await handle.close().catch(() => undefined);
        }
        await fs.promises.unlink(probePath).catch(() => undefined);
      }
    };

    const resolveTargetBackupPath = async (
      senderWebContents: electron.WebContents | null | undefined,
      defaultDir: string | undefined,
      extension: 'zip' | 'json',
    ): Promise<string | null> => {
      const baseName = buildBackupExportBaseName(formatBackupTimestamp());
      const fileName = `${baseName}.${extension}`;
      const normalizedDefaultDir = typeof defaultDir === 'string' ? defaultDir.trim() : '';
      let invalidDefaultDir: string | null = null;

      if (normalizedDefaultDir) {
        const check = await validateBackupExportDir(normalizedDefaultDir);
        if (check.valid) {
          return resolveAvailableBackupFilePath(check.resolvedDir, baseName, extension);
        }

        invalidDefaultDir = check.resolvedDir;
        const promptResult = await showMessageBoxForMain({
          type: 'warning',
          buttons: ['另存为', '取消'],
          defaultId: 0,
          cancelId: 1,
          title: '默认导出目录不可用',
          message: '设置的默认导出目录当前不可用，无法直接保存备份。',
          detail: `${check.reason}\n\n目录路径：${check.resolvedDir}\n\n你可以改用“另存为”手动选择保存位置。`,
          noLink: true,
        }).catch(() => undefined);

        if (promptResult && promptResult.response !== 0) {
          return null;
        }
      }

      const lastPath = store.get('lastExportPath');
      const normalizedLastPath =
        typeof lastPath === 'string' && lastPath.trim()
          ? path.resolve(lastPath.trim())
          : '';
      const canUseLastPath =
        Boolean(normalizedLastPath)
        && (!invalidDefaultDir || normalizeBackupPathKey(normalizedLastPath) !== normalizeBackupPathKey(invalidDefaultDir));
      const defaultDialogPath = canUseLastPath
        ? path.join(normalizedLastPath, fileName)
        : fileName;
      const filterName = extension === 'zip' ? `${APP_BRAND_NAME} 完整备份包` : 'JSON 备份文件';
      const { canceled, filePath: dialogPath } = await runExclusiveDialog(
        senderWebContents,
        (parent) =>
          parent
            ? dialog.showSaveDialog(parent, {
                defaultPath: defaultDialogPath,
                filters: [
                  { name: filterName, extensions: [extension] },
                  { name: '所有文件', extensions: ['*'] },
                ],
              })
            : dialog.showSaveDialog({
                defaultPath: defaultDialogPath,
                filters: [
                  { name: filterName, extensions: [extension] },
                  { name: '所有文件', extensions: ['*'] },
                ],
              }),
        { canceled: true, filePath: '' },
      );
      if (canceled || !dialogPath) {
        return null;
      }

      const expectedSuffix = `.${extension}`;
      const resolvedPath = dialogPath.toLowerCase().endsWith(expectedSuffix)
        ? dialogPath
        : `${dialogPath}${expectedSuffix}`;
      store.set('lastExportPath', path.dirname(resolvedPath));
      return resolvedPath;
    };

    ipcMain.handle(
      'backup:export-package',
      async (
        event,
        options?: { defaultDir?: string; rendererPrefs?: BackupRendererPrefs },
      ) => {
        assertMainWindowSender(event, 'backup:export-package');
        if (backupOperationInFlight) {
          throw new Error('已有备份或恢复任务正在进行，请稍候再试');
        }
        leaseManager?.assertCanHumanEdit('backup:export-package');
        // STOR-4: 文件保存对话框打开期间不占用备份互斥锁，避免阻塞专注落库与常规写入。
        const targetPath = await resolveTargetBackupPath(event.sender, options?.defaultDir, 'zip');
        if (!targetPath) {
          return { canceled: true, secretsExcluded: true as const };
        }
        return runExclusiveBackupOp(async () => {
          leaseManager?.assertCanHumanEdit('backup:export-package');
          if (typeof drainNotesRootQueue === 'function') {
            await drainNotesRootQueue();
          }
          await mobileLanSyncController?.waitForNotesSyncIdle();
          if (typeof drainJournalMirrorQueue === 'function') {
            await drainJournalMirrorQueue();
          }
          return backupService.exportBackupPackage({
            targetPath,
            rendererPrefs: options?.rendererPrefs,
          });
        }, { kind: 'export' });
      },
    );

    ipcMain.handle(
      'backup:export-json',
      async (event, options?: { defaultDir?: string }) => {
        assertMainWindowSender(event, 'backup:export-json');
        if (backupOperationInFlight) {
          throw new Error('已有备份或恢复任务正在进行，请稍候再试');
        }
        leaseManager?.assertCanHumanEdit('backup:export-json');
        const targetPath = await resolveTargetBackupPath(event.sender, options?.defaultDir, 'json');
        if (!targetPath) {
          return { canceled: true, secretsExcluded: true as const };
        }
        return runExclusiveBackupOp(async () => {
          leaseManager?.assertCanHumanEdit('backup:export-json');
          return backupService.exportJsonSnapshot({ targetPath });
        }, { kind: 'export' });
      },
    );

    ipcMain.handle('backup:pick-and-inspect', async (event) => {
      assertMainWindowSender(event, 'backup:pick-and-inspect');
      if (backupOperationInFlight) {
        throw new Error('已有备份或恢复任务正在进行，请稍候再试');
      }
      const { canceled, filePaths } = await runExclusiveDialog(
        event.sender,
        (parent) =>
          parent
            ? dialog.showOpenDialog(parent, {
                properties: ['openFile'],
                filters: [
                  { name: `${APP_BRAND_NAME} 备份文件`, extensions: ['zip', 'json'] },
                  { name: '所有文件', extensions: ['*'] },
                ],
              })
            : dialog.showOpenDialog({
                properties: ['openFile'],
                filters: [
                  { name: `${APP_BRAND_NAME} 备份文件`, extensions: ['zip', 'json'] },
                  { name: '所有文件', extensions: ['*'] },
                ],
              }),
        { canceled: true, filePaths: [] as string[] },
      );
      if (canceled || !Array.isArray(filePaths) || filePaths.length === 0) {
        return null;
      }
      return runExclusiveBackupOp(async () => {
        const inspected = await backupService.inspectBackupFile(filePaths[0]);
        if (inspected?.valid) {
          rememberInspectedBackupPath(normalizeBackupPathKey(filePaths[0]));
        }
        return inspected;
      }, { kind: 'inspect' });
    });

    ipcMain.handle(
      'backup:restore-package',
      async (event, payload: { filePath: string; rendererPrefs?: BackupRendererPrefs }) => {
        assertMainWindowSender(event, 'backup:restore-package');
        const lockRestoreDecision = focusLockCoordinator?.getGateDecision('backup-restore');
        if (lockRestoreDecision && !lockRestoreDecision.allowed) {
          throw new Error(lockRestoreDecision.reason ?? '当前处于专注锁定中，请先解锁再恢复备份');
        }
        const filePath = typeof payload?.filePath === 'string' ? payload.filePath.trim() : '';
        if (!filePath) {
          throw new Error('请选择有效的备份文件路径');
        }
        leaseManager?.assertCanHumanEdit('backup:restore-package');
        const key = normalizeBackupPathKey(filePath);
        if (!inspectedBackupPaths.has(key)) {
          throw new Error('请先通过文件选择器检查并确认该备份包后再执行恢复');
        }
        return runExclusiveBackupOp(async () => {
          leaseManager?.assertCanHumanEdit('backup:restore-package');
          if (typeof drainNotesRootQueue === 'function') {
            await drainNotesRootQueue();
          }
          await mobileLanSyncController?.waitForNotesSyncIdle();
          if (typeof drainJournalMirrorQueue === 'function') {
            await drainJournalMirrorQueue();
          }
          pendingBackupRestoreWarnings = [];
          // LIFE-03: 仅在预检/解压/可写性校验与回滚快照均成功后，由 onBeforeDestructiveApply 中止活跃专注与清理运行态。
          const result = await backupService.restoreBackupFile(filePath, {
            ...(payload?.rendererPrefs !== undefined ? { rendererPrefs: payload.rendererPrefs } : {}),
            onBeforeDestructiveApply: async () => {
              await prepareForDestructiveDatabaseChange();
            },
          });
          if (pendingBackupRestoreWarnings.length > 0) {
            const existing = Array.isArray(result.warnings) ? result.warnings : [];
            for (const warning of pendingBackupRestoreWarnings) {
              if (!existing.includes(warning)) {
                existing.push(warning);
              }
            }
            result.warnings = existing;
            pendingBackupRestoreWarnings = [];
          }
          if (typeof store?.delete === 'function') {
            store.delete(FOCUS_SESSION_RECOVERY_DRAFT_KEY);
            store.delete(FOCUS_LOCK_EARLY_EXIT_STORE_KEY);
          }
          await purgeExternalUndoHistoryCompletely();
          await clearFocusDeferralTrayCompletely();
          resetStateAfterDatabaseChange();
          await broadcastAllRefresh({
            forceNotesReload: Boolean(result.notesRestored),
            forceJournalReload: true,
            reason: 'backup-restore',
          });
          return result;
        }, { kind: 'restore', flushDeferredFocusOnFinish: false });
      },
    );
  }

  function setupLifemanagerFileProtocol (readGrantsForProtocol: () => PersistedMediaGrantsV2) {
  protocol.handle('lifemanager-file', async (request) => {
    const getProtocolErrorCode = (error: unknown): string => {
      if (error && typeof error === 'object' && 'code' in error) {
        const code = (error as { code?: unknown }).code;
        if (typeof code === 'string' && code) {
          return code;
        }
      }
      return 'UNKNOWN';
    };

    try {
      const contentTypeForExt = (ext: string) => {
        const e = ext.toLowerCase();
        return e === '.png' ? 'image/png'
          : (e === '.jpg' || e === '.jpeg') ? 'image/jpeg'
          : e === '.webp' ? 'image/webp'
          : e === '.gif' ? 'image/gif'
          : e === '.bmp' ? 'image/bmp'
          : e === '.avif' ? 'image/avif'
          : e === '.svg' ? 'image/svg+xml'
          : e === '.mp3' ? 'audio/mpeg'
          : e === '.wav' ? 'audio/wav'
          : e === '.ogg' ? 'audio/ogg'
          : e === '.m4a' ? 'audio/mp4'
          : e === '.flac' ? 'audio/x-flac'
          : e === '.aac' ? 'audio/aac'
          : 'application/octet-stream';
      };

      const devServerOrigin = resolveTrustedDevServerOrigin(
        process.env.VITE_DEV_SERVER_URL,
        app.isPackaged === true,
      );

      // Export pipeline (html2canvas) reloads local media with crossOrigin='anonymous',
      // so CORS-mode responses must carry an Access-Control-Allow-Origin header.
      // Only echo the app's own origins: packaged file:// pages send 'null' or 'file://'
      // (observed on Electron 40), and the Vite dev server is matched by exact VITE_DEV_SERVER_URL
      // origin in unpackaged mode. Never use '*' and never allow localhost/127.0.0.1 in packaged
      // mode or on error/SVG responses.
      const isAllowedCorsOrigin = (origin: string | null): boolean => {
        if (!origin) {
          return false;
        }
        if (origin === 'null' || origin === 'file://') {
          return true;
        }
        if (app.isPackaged === true) {
          return false;
        }
        return devServerOrigin !== null && origin === devServerOrigin;
      };

      const withCorsHeaders = (
        headers: Record<string, string>,
        options?: { allowCors?: boolean },
      ) => {
        const origin = request.headers.get('origin');
        // T04-01: 始终返回 Vary: Origin，避免无 Origin 预览响应被强缓存后污染后续带 Origin 的 CORS 导出请求。
        headers['Vary'] = 'Origin';
        headers['X-Content-Type-Options'] = 'nosniff';
        const isSvg = headers['Content-Type'] === 'image/svg+xml';
        if (isSvg) {
          headers['Content-Security-Policy'] = 'sandbox';
        }
        const allowCors =
          options?.allowCors !== false
          && !(app.isPackaged === true && isSvg);
        if (allowCors && isAllowedCorsOrigin(origin)) {
          headers['Access-Control-Allow-Origin'] = origin as string;
        }
        return headers;
      };

      const u = new URL(request.url);
      const resolved = resolveLifemanagerRequestPath(request.url);
      
      const userDataDir = app.getPath('userData');
      const fixedMediaRoots = getFixedMediaRoots({ userData: userDataDir });
      const grants = readGrantsForProtocol();

      if (
        !isMediaRequestAuthorized(resolved, {
          roots: fixedMediaRoots,
          grants,
          userDataDir,
          allowSvgFromRoots: false,
        })
      ) {
        console.error('[Protocol] Access denied:', sanitizePathForLog(resolved));
        return new Response('Access Denied', { status: 403, headers: withCorsHeaders({}, { allowCors: false }) });
      }

      const thumb = u.searchParams.get('thumb');
      const thumbSize = clampThumbnailSize(parseInt(u.searchParams.get('size') || '128', 10));

      let realResolved: string;
      try {
        realResolved = await fs.promises.realpath(resolved);
      } catch (e) {
        console.error('[Protocol] File realpath failed:', sanitizePathForLog(resolved), getProtocolErrorCode(e));
        return new Response('Not Found', { status: 404, headers: withCorsHeaders({}, { allowCors: false }) });
      }

      const resolveRealGrantList = async (entries: readonly AuthorizedMediaGrant[]) =>
        Promise.all(
          entries.map(async (entry) => {
            try {
              return {
                path: await fs.promises.realpath(entry.path),
                allowSvg: entry.allowSvg === true,
              };
            } catch {
              return entry;
            }
          }),
        );

      const [realUserDataDir, realFixedRoots, realGrantRoots, realGrantFiles] = await Promise.all([
        fs.promises.realpath(userDataDir).catch(() => userDataDir),
        Promise.all(
          fixedMediaRoots.map(async (root) => {
            try {
              return await fs.promises.realpath(root);
            } catch {
              return root;
            }
          }),
        ),
        resolveRealGrantList(grants.roots),
        resolveRealGrantList(grants.files),
      ]);
      if (
        !isMediaRequestAuthorized(realResolved, {
          roots: realFixedRoots,
          grants: { roots: realGrantRoots, files: realGrantFiles },
          userDataDir: realUserDataDir,
          allowSvgFromRoots: false,
        })
      ) {
        console.error('[Protocol] Access denied after realpath check:', sanitizePathForLog(realResolved));
        return new Response('Access Denied', { status: 403, headers: withCorsHeaders({}, { allowCors: false }) });
      }

      let fileHandle: fs.promises.FileHandle;
      try {
        fileHandle = await fs.promises.open(realResolved, 'r');
      } catch (e) {
        console.error('[Protocol] File open failed:', sanitizePathForLog(realResolved), getProtocolErrorCode(e));
        return new Response('Not Found', { status: 404, headers: withCorsHeaders({}, { allowCors: false }) });
      }

      let streamTransferred = false;
      try {
        const stat = await fileHandle.stat();
        if (!stat.isFile()) {
          return new Response('Not Found', { status: 404, headers: withCorsHeaders({}, { allowCors: false }) });
        }

        const ext = path.extname(realResolved).toLowerCase();
        const contentType = contentTypeForExt(ext);
        const isRasterImage = contentType.startsWith('image/') && ext !== '.svg';

        // Generate real thumbnail using nativeImage for raster images only
        if (thumb === '1' && isRasterImage) {
          try {
            const cacheDir = path.join(app.getPath('userData'), 'thumb-cache');
            await fs.promises.mkdir(cacheDir, { recursive: true });

            const cacheKey = createMediaThumbnailCacheKey({
              filePath: realResolved,
              size: thumbSize,
              mtimeMs: stat.mtimeMs,
              fileSize: stat.size,
            });
            const cachePath = path.join(cacheDir, `${cacheKey}.jpg`);
            const failurePath = path.join(cacheDir, `${cacheKey}.failed.json`);

            try {
              const cached = await fs.promises.readFile(cachePath);
              return new Response(cached, {
                status: 200,
                headers: withCorsHeaders({
                  'Content-Type': 'image/jpeg',
                  'Content-Length': String(cached.byteLength),
                  'Cache-Control': 'public, max-age=31536000, immutable',
                }),
              });
            } catch {
              // Cache miss, continue.
            }

            let shouldAttemptThumbnail = true;
            try {
              const failure = JSON.parse(await fs.promises.readFile(failurePath, 'utf-8')) as { failedAt?: number };
              if (typeof failure.failedAt === 'number' && Date.now() - failure.failedAt < MEDIA_THUMBNAIL_FAILURE_TTL_MS) {
                shouldAttemptThumbnail = false;
              } else {
                await fs.promises.rm(failurePath, { force: true });
              }
            } catch {
              // No recent failure marker.
            }

            if (shouldAttemptThumbnail) {
              let thumbnailPromise = pendingThumbnailBuffers.get(cachePath);
              if (!thumbnailPromise) {
                thumbnailPromise = (async () => {
                  const jpegBuf = await createJpegThumbnailBuffer(realResolved, thumbSize);
                  if (jpegBuf) {
                    await atomicWriteFileSafe(cachePath, jpegBuf);
                    await fs.promises.rm(failurePath, { force: true });
                    return jpegBuf;
                  }

                  await atomicWriteFileSafe(failurePath, JSON.stringify({ failedAt: Date.now() }));
                  return null;
                })().finally(() => {
                  pendingThumbnailBuffers.delete(cachePath);
                });
                pendingThumbnailBuffers.set(cachePath, thumbnailPromise);
              }

              const jpegBuf = await thumbnailPromise;
              if (jpegBuf) {
                return new Response(new Uint8Array(jpegBuf), {
                  status: 200,
                  headers: withCorsHeaders({
                    'Content-Type': 'image/jpeg',
                    'Content-Length': String(jpegBuf.byteLength),
                    'Cache-Control': 'public, max-age=31536000, immutable',
                  }),
                });
              }
            }
            // If nativeImage failed, fall through to serve original
          } catch {
            // Fall through to serve original file
          }
        }

        // Universal Range Support (essential for audio/video)
        const size = stat.size;
        const range = request.headers.get('range');

        if (range) {
          const parsedRange = parseHttpByteRange(range, size);
          if (!parsedRange) {
            return new Response('Range Not Satisfiable', {
              status: 416,
              headers: withCorsHeaders({
                'Content-Range': `bytes */${size}`,
                'Accept-Ranges': 'bytes',
              }, { allowCors: false }),
            });
          }
          const { start, end } = parsedRange;
          const chunksize = (end - start) + 1;
          const stream = fileHandle.createReadStream({ start, end, autoClose: true });
          let webStream: BodyInit;
          try {
            webStream = Readable.toWeb(stream) as unknown as BodyInit;
          } catch (streamErr) {
            stream.destroy?.();
            throw streamErr;
          }
          streamTransferred = true;

          return new Response(webStream, {
            status: 206,
            headers: withCorsHeaders({
              'Content-Range': `bytes ${start}-${end}/${size}`,
              'Accept-Ranges': 'bytes',
              'Content-Length': String(chunksize),
              'Content-Type': contentType,
              'Cache-Control': 'no-cache', // Media often works better without aggressive caching during dev/debug
            }),
          });
        } else {
          const stream = fileHandle.createReadStream({ start: 0, autoClose: true });
          let webStream: BodyInit;
          try {
            webStream = Readable.toWeb(stream) as unknown as BodyInit;
          } catch (streamErr) {
            stream.destroy?.();
            throw streamErr;
          }
          streamTransferred = true;

          const isImage = contentType.startsWith('image/');
          return new Response(webStream, {
            status: 200,
            headers: withCorsHeaders({
              'Content-Length': String(size),
              'Content-Type': contentType,
              'Accept-Ranges': 'bytes',
              'Cache-Control': isImage ? 'public, max-age=86400' : 'public, max-age=3600',
            }),
          });
        }
      } finally {
        if (!streamTransferred) {
          await fileHandle.close().catch(() => undefined);
        }
      }
    } catch (e) {
      console.error(
        '[Protocol] Handler error:',
        sanitizeUrlForLog(request.url),
        getProtocolErrorCode(e),
        sanitizeErrorTextForRenderer(e, 'Protocol error'),
      );
      return new Response('Internal Server Error', {
        status: 500,
        headers: { 'X-Content-Type-Options': 'nosniff' },
      });
    }
  });
  }

  app.on('activate', () => {
    if (isAppQuitting || isQuitPipelineInFlight) {
      return;
    }
    if (headlessLifecycle?.isHeadless()) {
      void headlessLifecycle.promoteHeadlessToGui().catch((error) => {
        console.error('[ExternalBridge] Failed to promote headless instance on activate:', error);
      });
      return;
    }
    if (!mainWindow || mainWindow.isDestroyed()) {
      createWindow();
    } else {
      revealMainWindow();
    }
  });

  appReadyCompleted = true;
  if (
    pendingRevealGuiFromSecondInstance
    && !isAppQuitting
    && !isQuitPipelineInFlight
    && !headlessLifecycle?.isHeadless()
    && !isHeadlessBridgeMode
  ) {
    pendingRevealGuiFromSecondInstance = false;
    pendingPromoteToGuiFromSecondInstance = false;
    revealMainWindow();
  }

  // 每日空闲记忆沉淀调度器（按逻辑日节流，忙碌时退避重试，完成后按跨日周期重新调度）
  if (!process.env.VITEST && !isHeadlessBridgeMode) {
    const scheduleMemoryConsolidation = (delayMs: number) => {
      if (isAppQuitting) {
        return;
      }
      if (memoryConsolidationTimer) {
        clearTimeout(memoryConsolidationTimer);
      }
      memoryConsolidationTimer = setTimeout(() => {
        memoryConsolidationTimer = null;
        if (isAppQuitting) {
          return;
        }
        if (
          isBackupInFlightSafe()
          || leaseManager?.isWriteLeaseActive()
          || agentService?.hasActiveRun()
        ) {
          scheduleMemoryConsolidation(MEMORY_CONSOLIDATION_BUSY_RETRY_DELAY_MS);
          return;
        }
        let busyOrAborted = false;
        const maybePurgeExpiredTasks = async () => {
          if (Date.now() - lastRecycleBinPurgeAtMs < RECYCLE_BIN_PURGE_INTERVAL_MS) {
            return;
          }
          if (typeof purgeExpiredDeletedTasksInMainDB !== 'function') {
            return;
          }
          try {
            const purgedCount = await purgeExpiredDeletedTasksInMainDB();
            lastRecycleBinPurgeAtMs = Date.now();
            if (purgedCount > 0) {
              console.log(`[RecycleBin] Purged ${purgedCount} expired deleted task(s).`);
            }
          } catch (err) {
            console.warn('[RecycleBin] Periodic purge skipped:', err);
          }
        };
        void maybePurgeExpiredTasks()
          .then(() => runWithMainDBWriteLock(async () => {
          if (
            isAppQuitting
            || isBackupInFlightSafe()
            || leaseManager?.isWriteLeaseActive()
            || agentService?.hasActiveRun()
          ) {
            busyOrAborted = true;
            return;
          }
          const sqliteDb = getMainSqliteDatabase();
          if (!sqliteDb || !sqliteDb.open) {
            busyOrAborted = true;
            return;
          }
          const generationAtStart = typeof getMainDBGeneration === 'function' ? getMainDBGeneration() : 0;
          const snapshot = getMainDB().data;
          const dayStartHour = normalizeDayStartHour(snapshot.settings?.schedule?.dayStartHour);
          const nowIso = new Date().toISOString();
          const logicalToday = formatLogicalDate(new Date(nowIso), dayStartHour);
          const lastDate = store.get(LAST_MEMORY_CONSOLIDATED_DATE_KEY);
          if (typeof lastDate === 'string' && lastDate === logicalToday) {
            return;
          }
          const shouldAbort = () =>
            isAppQuitting
            || isBackupInFlightSafe()
            || Boolean(leaseManager?.isWriteLeaseActive())
            || Boolean(agentService?.hasActiveRun())
            || !sqliteDb.open
            || getMainSqliteDatabase() !== sqliteDb
            || (typeof getMainDBGeneration === 'function' && getMainDBGeneration() !== generationAtStart);
          if (shouldAbort()) {
            busyOrAborted = true;
            return;
          }
          const memoryRepo = createAgentMemoryRepository(sqliteDb);
          consolidateOfflineMemories({
            dbData: snapshot,
            memoryRepo,
            nowIso,
            shouldAbort,
          });
          if (!shouldAbort()) {
            store.set(LAST_MEMORY_CONSOLIDATED_DATE_KEY, logicalToday);
          } else {
            busyOrAborted = true;
          }
        }))
          .catch((err) => {
            busyOrAborted = true;
            console.warn('[MemoryConsolidation] Idle daily consolidation skipped:', err);
          })
          .finally(() => {
            if (!isAppQuitting) {
              scheduleMemoryConsolidation(
                busyOrAborted
                  ? MEMORY_CONSOLIDATION_BUSY_RETRY_DELAY_MS
                  : MEMORY_CONSOLIDATION_CROSS_DAY_CHECK_MS,
              );
            }
          });
      }, delayMs);
      memoryConsolidationTimer.unref?.();
    };
    scheduleMemoryConsolidationRef = scheduleMemoryConsolidation;
    scheduleMemoryConsolidation(MEMORY_CONSOLIDATION_IDLE_DELAY_MS);
  }

  // Check for updates on startup (skip unsigned/ad-hoc macOS builds to avoid Squirrel/ShipIt signature crash).
  if (app.isPackaged && UPDATES_ENABLED && process.platform !== 'darwin') {
    autoUpdater.checkForUpdatesAndNotify({
      title: '青竹有新版本可用',
      body: '版本 {version} 已下载完成，重启青竹即可应用更新。',
    }).catch((err) => {
      console.error('Failed to check for updates:', err);
    });
  }
  });

  app.on('window-all-closed', () => {
    if (
      isEffectivelyHeadlessMode()
      || summaryExportService?.hasActiveJob() === true
    ) {
      return;
    }
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('before-quit', (event) => {
    if (isSystemShuttingDown) {
      releaseFocusLockFailOpen('before-quit-shutdown');
    }
    if (
      !isInstallingUpdate
      && !isSystemShuttingDown
      && focusLockCoordinator
      && !focusLockCoordinator.getGateDecision('quit').allowed
    ) {
      event?.preventDefault?.();
      isQuitPipelineInFlight = false;
      pendingGuiRelaunchOnQuit = false;
      isQuitPipelineClosingExternal = false;
      externalShutdownRecheckedBeforeDispose = false;
      trayManager?.cancelQuit();
      revealMainWindow();
      return;
    }
    isQuitPipelineInFlight = true;
    // SHELL-5: 正在执行备份或恢复时阻止提前强杀进程，等待备份/恢复（或自动回滚）完成后再退出。
    if (activeBackupOpPromise && !backupShutdownDrained) {
      event?.preventDefault?.();
      if (backupShutdownDrainInFlight) return;
      backupShutdownDrainInFlight = true;
      const pendingBackup = activeBackupOpPromise;
      const opKindAtWaitStart = activeBackupOpKind;
      let timeoutId: ReturnType<typeof setTimeout> | null = null;
      const timeoutPromise = new Promise<'timed-out'>((resolve) => {
        timeoutId = setTimeout(() => resolve('timed-out'), BACKUP_QUIT_WAIT_TIMEOUT_MS);
        timeoutId.unref?.();
      });
      void Promise.race([
        pendingBackup.then(() => 'settled' as const, () => 'settled' as const),
        timeoutPromise,
      ]).then(async (raceResult) => {
        if (timeoutId !== null) {
          clearTimeout(timeoutId);
          timeoutId = null;
        }
        if (raceResult === 'settled' || activeBackupOpPromise === null) {
          backupShutdownDrained = true;
          backupShutdownDrainInFlight = false;
          app.quit();
          return;
        }

        // LIFE-04: 系统关机期间豁免交互弹窗，静默等待/落盘退出避免卡死被系统强杀。
        if (isEffectivelyHeadlessMode() || isInstallingUpdate || isSystemShuttingDown) {
          await pendingBackup.then(() => undefined, () => undefined);
          backupShutdownDrained = true;
          backupShutdownDrainInFlight = false;
          app.quit();
          return;
        }

        const effectiveKind = activeBackupOpKind ?? opKindAtWaitStart;
        const result = await showMessageBoxForMain({
          type: 'warning',
          buttons: ['继续等待', '强制退出（有损坏风险）'],
          defaultId: 0,
          cancelId: 0,
          title: '备份或恢复正在进行',
          message: effectiveKind === 'restore'
            ? '当前正在恢复本地备份，中断可能导致数据或笔记处于半替换状态。'
            : '当前正在执行备份操作，建议等待完成。',
          noLink: true,
        });

        if (result.response === 1) {
          backupShutdownDrained = true;
          backupShutdownDrainInFlight = false;
          app.quit();
          return;
        }

        if (activeBackupOpPromise === null) {
          backupShutdownDrained = true;
          backupShutdownDrainInFlight = false;
          app.quit();
          return;
        }

        isQuitPipelineInFlight = false;
        pendingGuiRelaunchOnQuit = false;
        isQuitPipelineClosingExternal = false;
        externalShutdownRecheckedBeforeDispose = false;
        backupShutdownDrained = false;
        trayManager?.cancelQuit();
      }).catch((error) => {
        console.error('[before-quit] Backup quit confirmation failed:', error);
        isQuitPipelineInFlight = false;
        pendingGuiRelaunchOnQuit = false;
        isQuitPipelineClosingExternal = false;
        externalShutdownRecheckedBeforeDispose = false;
        backupShutdownDrained = false;
        trayManager?.cancelQuit();
      }).finally(() => {
        if (timeoutId !== null) {
          clearTimeout(timeoutId);
        }
        backupShutdownDrainInFlight = false;
      });
      return;
    }

    const focusSnapshot = focusSessionRuntime?.getSnapshot();
    const hasRunningFocusSession = focusSnapshot?.status === 'running' || focusSnapshot?.status === 'paused';

    if (hasRunningFocusSession && !focusQuitConfirmed) {
      if (isEffectivelyHeadlessMode() || isInstallingUpdate || isSystemShuttingDown) {
        event.preventDefault();
        if (focusQuitConfirmInFlight) return;
        focusQuitConfirmInFlight = true;
        void focusSessionRuntime?.stop({ save: true })
          .catch((error) => {
            console.error('[before-quit] Failed to save focus session without interactive prompt:', error);
          })
          .finally(() => {
            focusQuitConfirmed = true;
            focusQuitConfirmInFlight = false;
            app.quit();
          });
        return;
      }

      event.preventDefault();
      if (focusQuitConfirmInFlight) return;

      focusQuitConfirmInFlight = true;
      void showMessageBoxForMain({
        type: 'question',
        buttons: ['退出并结束专注', '取消'],
        defaultId: 1,
        cancelId: 1,
        title: `退出 ${APP_BRAND_NAME}`,
        message: '当前有进行中的专注计时，确定要退出吗？',
        detail: '退出会结束当前这次专注；选择取消可继续计时。',
        noLink: true,
      }).then(async (result) => {
        if (result.response !== 0) {
          isQuitPipelineInFlight = false;
          pendingGuiRelaunchOnQuit = false;
          isQuitPipelineClosingExternal = false;
          externalShutdownRecheckedBeforeDispose = false;
          backupShutdownDrained = false;
          externalShutdownDrained = false;
          focusPendingPersistenceDrained = false;
          rendererShutdownFlushed = false;
          zoomShutdownFlushed = false;
          closeActionShutdownDrained = false;
          trayManager?.cancelQuit();
          return;
        }

        try {
          await focusSessionRuntime?.stop({ save: true });
        } catch (error) {
          console.error('[before-quit] Failed to save focus session before quitting:', error);
          const retryResult = await showMessageBoxForMain({
            type: 'warning',
            buttons: ['仍要退出', '取消退出'],
            defaultId: 1,
            cancelId: 1,
            title: '保存专注记录失败',
            message: '当前专注记录暂时未能写入数据库，是否仍要退出？',
            detail: error instanceof Error ? error.message : String(error),
            noLink: true,
          }).catch(() => ({ response: 1 }));
          if (retryResult.response !== 0) {
            isQuitPipelineInFlight = false;
            pendingGuiRelaunchOnQuit = false;
            isQuitPipelineClosingExternal = false;
            externalShutdownRecheckedBeforeDispose = false;
            backupShutdownDrained = false;
            externalShutdownDrained = false;
            focusPendingPersistenceDrained = false;
            rendererShutdownFlushed = false;
            zoomShutdownFlushed = false;
            closeActionShutdownDrained = false;
            trayManager?.cancelQuit();
            return;
          }
        }
        focusQuitConfirmed = true;
        app.quit();
      }).catch((error) => {
        console.error('[before-quit] Focus quit confirmation failed:', error);
        isQuitPipelineInFlight = false;
        pendingGuiRelaunchOnQuit = false;
        isQuitPipelineClosingExternal = false;
        externalShutdownRecheckedBeforeDispose = false;
        backupShutdownDrained = false;
        externalShutdownDrained = false;
        focusPendingPersistenceDrained = false;
        rendererShutdownFlushed = false;
        zoomShutdownFlushed = false;
        closeActionShutdownDrained = false;
        trayManager?.cancelQuit();
      }).finally(() => {
        focusQuitConfirmInFlight = false;
      });
      return;
    }

    isQuitPipelineClosingExternal = true;

    const hasPendingExternalCleanup =
      !externalShutdownDrained
      && (
        externalShutdownDrainInFlight
        || Boolean(leaseManager?.isWriteLeaseActive())
        || (focusDeferralTray?.getPendingCount() ?? 0) > 0
        || Boolean(mobileLanSyncController)
      );
    if (hasPendingExternalCleanup) {
      event?.preventDefault?.();
      if (externalShutdownDrainInFlight) return;

      externalShutdownDrainInFlight = true;
      const serverForDrain = externalBridgeServer;
      const drainPromise = (async () => {
        await stopMobileLanSyncWithTimeout(FINAL_QUIT_DRAIN_TIMEOUT_MS, 'MobileLanSync');
        if (serverForDrain && typeof serverForDrain.stop === 'function') {
          await serverForDrain.stop().catch((stopError) => {
            console.error('[ExternalBridge] Failed to stop bridge server before quit drain:', stopError);
          });
        }
        if (leaseManager?.isWriteLeaseActive()) {
          try {
            await leaseManager.forceAbortAndRestore('应用退出，自动收回未提交外部写入并还原快照');
          } catch (abortError) {
            console.error('[ExternalBridge] Failed to abort write lease on quit:', abortError);
          }
        }
        if ((focusDeferralTray?.getPendingCount() ?? 0) > 0) {
          await focusDeferralTray?.flushPendingFocusCompletions();
        }
      })();
      let timeoutId: ReturnType<typeof setTimeout> | null = null;
      const timeoutPromise = new Promise<void>((resolve) => {
        timeoutId = setTimeout(resolve, 5_000);
        timeoutId.unref?.();
      });

      void Promise.race([drainPromise, timeoutPromise])
        .catch(() => undefined)
        .finally(() => {
          if (timeoutId !== null) {
            clearTimeout(timeoutId);
          }
          externalShutdownDrained = true;
          externalShutdownDrainInFlight = false;
          app.quit();
        });
      return;
    }

    const hasPendingFocusPersistence =
      !focusPendingPersistenceDrained
      && (focusSessionRuntime?.getPendingPersistenceCount() ?? 0) > 0;
    if (hasPendingFocusPersistence) {
      event?.preventDefault?.();
      if (focusPendingPersistenceDrainInFlight) return;
      focusPendingPersistenceDrainInFlight = true;
      let timeoutId: ReturnType<typeof setTimeout> | null = null;
      const timeoutPromise = new Promise<void>((resolve) => {
        timeoutId = setTimeout(resolve, 5_000);
        timeoutId.unref?.();
      });
      void Promise.race([
        (focusSessionRuntime?.flushPendingPersistence() ?? Promise.resolve(0)).then(() => undefined, (err) => {
          console.error('[before-quit] Failed to flush pending focus persistence:', err);
        }),
        timeoutPromise,
      ]).finally(() => {
        if (timeoutId !== null) {
          clearTimeout(timeoutId);
        }
        focusPendingPersistenceDrained = true;
        focusPendingPersistenceDrainInFlight = false;
        app.quit();
      });
      return;
    }

    // NOTES-2: 退出前给主窗口渲染层一次短超时（2s）刷盘握手，确保笔记、日记库与每日总结最后 320-400ms 防抖草稿完整落盘。
    const mainWinForFlush =
      mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents?.isDestroyed?.()
        ? mainWindow
        : null;
    const hasPendingRendererFlush =
      !rendererShutdownFlushed
      && Boolean(mainWinForFlush)
      && (
        rendererFlushSubscriberWebContents.has(mainWinForFlush!.webContents)
        || (leaseManager?.getLeaseState().dirtySourceIds?.length ?? 0) > 0
      );
    if (hasPendingRendererFlush && mainWinForFlush) {
      event?.preventDefault?.();
      if (rendererShutdownFlushInFlight) return;
      rendererShutdownFlushInFlight = true;
      void flushRendererBeforeQuit(mainWinForFlush, RENDERER_QUIT_FLUSH_TIMEOUT_MS)
        .catch((error) => {
          console.error('[before-quit] Failed to flush renderer edits before quitting:', error);
        })
        .finally(() => {
          rendererShutdownFlushed = true;
          rendererShutdownFlushInFlight = false;
          app.quit();
        });
      return;
    }

    // SHELL-5: 退出前显式等待未落盘的防抖缩放持久化完成，避免退出丢失最近缩放调整。
    const hasPendingZoomSave =
      !zoomShutdownFlushed
      && (uiZoomPersistTimer !== null || pendingUiZoomFactor !== null || activeZoomFlushPromise !== null);
    if (hasPendingZoomSave) {
      event?.preventDefault?.();
      if (zoomShutdownFlushInFlight) return;
      zoomShutdownFlushInFlight = true;
      void flushPendingZoomSaveWithTimeoutAndFallback(ZOOM_QUIT_FLUSH_TIMEOUT_MS).finally(() => {
        zoomShutdownFlushed = true;
        zoomShutdownFlushInFlight = false;
        app.quit();
      });
      return;
    }

    const hasPendingCloseActionFlush =
      !closeActionShutdownDrained && pendingCloseActionPreference !== null;
    if (hasPendingCloseActionFlush) {
      event?.preventDefault?.();
      if (closeActionShutdownDrainInFlight) return;
      closeActionShutdownDrainInFlight = true;
      let timeoutId: ReturnType<typeof setTimeout> | null = null;
      const timeoutPromise = new Promise<void>((resolve) => {
        timeoutId = setTimeout(resolve, RENDERER_QUIT_FLUSH_TIMEOUT_MS);
        timeoutId.unref?.();
      });
      void Promise.race([
        flushPendingCloseActionPreference().catch((error) => {
          console.error('[before-quit] Failed to flush pending closeAction preference:', error);
        }),
        timeoutPromise,
      ]).finally(() => {
        if (timeoutId !== null) {
          clearTimeout(timeoutId);
        }
        closeActionShutdownDrained = true;
        closeActionShutdownDrainInFlight = false;
        app.quit();
      });
      return;
    }

    if (
      !externalShutdownRecheckedBeforeDispose
      && (Boolean(leaseManager?.isWriteLeaseActive()) || (focusDeferralTray?.getPendingCount() ?? 0) > 0)
    ) {
      externalShutdownRecheckedBeforeDispose = true;
      externalShutdownDrained = false;
      event?.preventDefault?.();
      if (!externalShutdownDrainInFlight) {
        externalShutdownDrainInFlight = true;
        const serverForRecheck = externalBridgeServer;
        const drainPromise = (async () => {
          if (serverForRecheck && typeof serverForRecheck.stop === 'function') {
            await serverForRecheck.stop().catch(() => undefined);
          }
          if (leaseManager?.isWriteLeaseActive()) {
            await leaseManager.forceAbortAndRestore('应用退出前二次检查，收回未提交外部写入').catch((abortError) => {
              console.error('[ExternalBridge] Failed to abort write lease on final quit check:', abortError);
            });
          }
          if ((focusDeferralTray?.getPendingCount() ?? 0) > 0) {
            await focusDeferralTray?.flushPendingFocusCompletions();
          }
        })();
        const timeoutPromise = new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 5_000);
          timer.unref?.();
        });
        void Promise.race([drainPromise, timeoutPromise])
          .catch(() => undefined)
          .finally(() => {
            externalShutdownDrained = true;
            externalShutdownDrainInFlight = false;
            app.quit();
          });
      }
      return;
    }

    isAppQuitting = true;
    cleanupAutoUpdaterListeners();
    removeBridgeStartingFile();
    if (typeof cleanupAllExportWindows === 'function') {
      cleanupAllExportWindows();
    }
    summaryExportService?.cleanupAll();
    if (typeof cleanupAllSummaryExportWindows === 'function') {
      cleanupAllSummaryExportWindows();
    }
    summaryExportService = null;
    if (typeof cleanupNotesWatcher === 'function') {
      cleanupNotesWatcher();
    }
    rendererFlushSubscriberWebContents.clear();
    for (const [reqId, pending] of Array.from(pendingRendererFlushResolvers.entries())) {
      pendingRendererFlushResolvers.delete(reqId);
      pending.resolve();
    }
    scheduleMemoryConsolidationRef = null;
    if (memoryConsolidationTimer) {
      clearTimeout(memoryConsolidationTimer);
      memoryConsolidationTimer = null;
    }
    clearDietMediaCleanupTimer();
    clearStartupFocusTrayRetryTimer();
    cancelAllAIRuns();
    if (uiZoomPersistTimer) {
      clearTimeout(uiZoomPersistTimer);
      uiZoomPersistTimer = null;
    }
    if (!zoomShutdownFlushed) {
      void flushPendingZoomSave().catch((error) => {
        console.error('Failed to flush pending uiZoomFactor on quit:', error);
      });
    }
    setDBExternalWriteLeaseGuard(null);
    setJournalExternalWriteLeaseGuard(null);
    setAIMemoryExternalWriteLeaseGuard(null);
    if (headlessLifecycle?.consumePendingGuiRelaunch?.()) {
      pendingGuiRelaunchOnQuit = true;
    }
    headlessLifecycle?.dispose();
    headlessLifecycle = null;
    leaseManager?.dispose();
    leaseManager = null;
    externalAuditStore = null;
    focusDeferralTray = null;
    mcpHttpHandler?.close();
    mcpHttpHandler = null;
    const serverToStop = externalBridgeServer;
    externalBridgeServer = null;
    const mobileLanSyncToStop = mobileLanSyncController;
    bridgeAuthManager = null;
    agentService = null;

    trayManager?.markQuitting();
    if (powerResumeListenerRegistered && powerMonitor) {
      if (typeof powerMonitor.off === 'function') {
        powerMonitor.off('suspend', handlePowerSuspend);
        powerMonitor.off('resume', handlePowerResume);
        powerMonitor.off('shutdown', handlePowerShutdown);
      } else if (typeof powerMonitor.removeListener === 'function') {
        powerMonitor.removeListener('suspend', handlePowerSuspend);
        powerMonitor.removeListener('resume', handlePowerResume);
        powerMonitor.removeListener('shutdown', handlePowerShutdown);
      }
      powerResumeListenerRegistered = false;
    }
    if (nativeThemeUpdatedListenerRegistered && electron.nativeTheme) {
      if (typeof electron.nativeTheme.off === 'function') {
        electron.nativeTheme.off('updated', handleNativeThemeUpdated);
      } else if (typeof electron.nativeTheme.removeListener === 'function') {
        electron.nativeTheme.removeListener('updated', handleNativeThemeUpdated);
      }
      nativeThemeUpdatedListenerRegistered = false;
    }
    currentTempColorModeOverride = null;
    notificationManager?.dispose();
    notificationManager = null;
    focusSessionRuntime?.dispose();
    focusSessionRuntime = null;
    restoreApplicationMenuAfterLock();
    focusLockActiveAppMonitor?.stop();
    focusLockActiveAppMonitor = null;
    focusLockOverlayManager?.dispose();
    focusLockOverlayManager = null;
    focusLockCoordinator?.dispose();
    focusLockCoordinator = null;
    focusFloatingWindowManager?.dispose();
    focusFloatingWindowManager = null;
    if (typeof trayManager?.destroyTray === 'function') {
      trayManager.destroyTray();
    } else {
      trayManager?.dispose();
    }
    trayManager = null;

    const clearMobileNotesTeardownGuards = () => {
      setNotesExternalWriteLeaseGuard(null);
      setAIAgentExternalWriteLeaseGuard(null);
    };

    if (!finalTeardownDrained) {
      if (finalTeardownDrainInFlight) {
        event?.preventDefault?.();
        return;
      }
      const drainTasks: Array<Promise<unknown>> = [];
      const invokeDrainTask = (fn: () => unknown) => {
        try {
          drainTasks.push(Promise.resolve(fn()));
        } catch (err) {
          drainTasks.push(Promise.reject(err));
        }
      };
      const invokeQueueDrains = (): Array<Promise<unknown>> => {
        const queueTasks: Array<Promise<unknown>> = [];
        const pushTask = (fn: () => unknown) => {
          try {
            queueTasks.push(Promise.resolve(fn()));
          } catch (err) {
            queueTasks.push(Promise.reject(err));
          }
        };
        if (typeof drainNotesRootQueue === 'function') {
          pushTask(() => drainNotesRootQueue());
        }
        if (typeof drainJournalMirrorQueue === 'function') {
          pushTask(() => drainJournalMirrorQueue());
        }
        return queueTasks;
      };
      if (serverToStop && typeof serverToStop.stop === 'function') {
        invokeDrainTask(() => serverToStop.stop());
      }
      if (mobileLanSyncToStop) {
        const teardownMobileNotesGuard = () => {
          if (mobileLanSyncToStop.isNotesSyncActive?.()) {
            throw new Error('正在执行手机同 Wi-Fi 笔记同步，请稍候片刻再操作');
          }
        };
        setNotesExternalWriteLeaseGuard(teardownMobileNotesGuard);
        setAIAgentExternalWriteLeaseGuard(teardownMobileNotesGuard);
      }
      if (mobileLanSyncToStop && typeof mobileLanSyncToStop.stop === 'function') {
        invokeDrainTask(async () => {
          await Promise.resolve()
            .then(() => mobileLanSyncToStop.stop())
            .catch(() => undefined)
            .finally(() => {
              if (
                mobileLanSyncController === mobileLanSyncToStop
                && (isAppQuitting || isQuitPipelineClosingExternal)
                && !mobileLanSyncToStop.isNotesSyncActive?.()
              ) {
                mobileLanSyncController = null;
              }
            });
          const queueTasks = invokeQueueDrains();
          if (queueTasks.length > 0) {
            await Promise.allSettled(queueTasks);
          }
        });
      } else {
        for (const task of invokeQueueDrains()) {
          drainTasks.push(task);
        }
      }
      if (drainTasks.length > 0 && event && typeof event.preventDefault === 'function') {
        event.preventDefault();
        finalTeardownDrainInFlight = true;
        let timeoutId: ReturnType<typeof setTimeout> | null = null;
        const timeoutPromise = new Promise<void>((resolve) => {
          timeoutId = setTimeout(resolve, FINAL_QUIT_DRAIN_TIMEOUT_MS);
          timeoutId.unref?.();
        });
        void Promise.race([
          Promise.allSettled(drainTasks).then(() => undefined),
          timeoutPromise,
        ]).finally(() => {
          if (timeoutId !== null) {
            clearTimeout(timeoutId);
          }
          clearMobileNotesTeardownGuards();
          finalTeardownDrained = true;
          finalTeardownDrainInFlight = false;
          app.quit();
        });
        return;
      }
      if (drainTasks.length > 0) {
        void Promise.allSettled(drainTasks);
      }
      clearMobileNotesTeardownGuards();
      finalTeardownDrained = true;
    } else {
      clearMobileNotesTeardownGuards();
      if (serverToStop && typeof serverToStop.stop === 'function') {
        void Promise.resolve(serverToStop.stop()).catch(() => undefined);
      }
      if (mobileLanSyncToStop && typeof mobileLanSyncToStop.stop === 'function') {
        void Promise.resolve()
          .then(() => mobileLanSyncToStop.stop())
          .catch(() => undefined)
          .finally(() => {
            if (
              mobileLanSyncController === mobileLanSyncToStop
              && (isAppQuitting || isQuitPipelineClosingExternal)
              && !mobileLanSyncToStop.isNotesSyncActive?.()
            ) {
              mobileLanSyncController = null;
            }
          });
      }
    }
  });

  app.on('will-quit', () => {
    isAppQuitting = true;
    setNotesExternalWriteLeaseGuard(null);
    setAIAgentExternalWriteLeaseGuard(null);
    if (mobileLanSyncController) {
      const ctrl = mobileLanSyncController;
      mobileLanSyncController = null;
      void Promise.resolve()
        .then(() => ctrl.stop())
        .catch(() => undefined);
    }
    cleanupAutoUpdaterListeners();
    isQuitPipelineInFlight = false;
    isQuitPipelineClosingExternal = false;
    externalShutdownRecheckedBeforeDispose = false;
    removeBridgeStartingFile();
    if (typeof cleanupAllExportWindows === 'function') {
      cleanupAllExportWindows();
    }
    summaryExportService?.cleanupAll();
    if (typeof cleanupAllSummaryExportWindows === 'function') {
      cleanupAllSummaryExportWindows();
    }
    summaryExportService = null;
    if (typeof cleanupNotesWatcher === 'function') {
      cleanupNotesWatcher();
    }
    if (typeof trayManager?.destroyTray === 'function') {
      trayManager.destroyTray();
    } else {
      trayManager?.dispose();
    }
    trayManager = null;
    if (pendingGuiRelaunchOnQuit && !isInstallingUpdate) {
      pendingGuiRelaunchOnQuit = false;
      try {
        app.relaunch({
          args: process.argv.slice(1).filter((arg) => arg !== HEADLESS_BRIDGE_FLAG),
        });
      } catch (relaunchError) {
        console.error('[ExternalBridge] Failed to relaunch GUI on quit:', relaunchError);
      }
    }
  });
}
