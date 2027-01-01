import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import type {
  AgentMemoryCenterSnapshot,
  AgentPendingRunSummary,
  AgentRunResult,
  AgentUndoResult,
  AIActionExecution,
  AIActionProposal,
  AIChatMessage,
  AIChatSession,
  AIChatStreamEvent,
  AIMemoryCard,
  AIProviderPreset,
  AIReplyLength,
  AISecretStatus,
  AppSettings,
  AppSettingsPatch,
  Countdown,
  Course,
  CourseException,
  DailyJournal,
  DailyWater,
  DBData,
  DietFavorite,
  DietRecord,
  FocusLog,
  Habit,
  HabitRecord,
  MemoryStatus,
  ProfileFieldUpsertRequest,
  ProgressRecord,
  ReflectionLetter,
  Semester,
  SleepRecord,
  Task,
  TaskOccurrenceRecord,
  UserProfileFieldView,
  WeeklyReview,
} from '@/shared/desktopCore';
import { createTrackAPlatformAdapter } from '@/tracks/trackA/adapterBootstrap';
import { createMockPlatformAdapter } from './MockPlatformAdapter';

/** 自动化测试与免密钥演示沙盒统一锚定基准日期（GUARDRAILS 2.9）。 */
export const MOBILE_ANCHOR_DATE = '2027-01-01';

export interface MobileArrayCollectionMap {
  tasks: Task;
  taskOccurrences: TaskOccurrenceRecord;
  habits: Habit;
  habitRecords: HabitRecord;
  focusLogs: FocusLog;
  progressRecords: ProgressRecord;
  countdowns: Countdown;
  courses: Course;
  courseExceptions: CourseException;
  semesters: Semester;
  weeklyReviews: WeeklyReview;
  sleepRecords: SleepRecord;
  dietRecords: DietRecord;
  dietFavorites: DietFavorite;
  waterRecords: DailyWater;
  reflectionLetters: ReflectionLetter;
  aiMemoryCards: AIMemoryCard;
  aiChatSessions: AIChatSession;
  aiChatMessages: AIChatMessage;
  aiActionProposals: AIActionProposal;
  aiActionExecutions: AIActionExecution;
}

export type MobileArrayCollectionKey = keyof MobileArrayCollectionMap;

export interface PlatformDbChangeEvent {
  collection: MobileArrayCollectionKey | 'journals' | 'settings' | 'notes' | 'memory' | 'all';
  entityId?: string;
  at: string;
}

export interface MobileNoteNode {
  path: string;
  name: string;
  type: 'file' | 'directory';
  updatedAt?: string;
  children?: MobileNoteNode[];
}

export interface MobileNoteDocument {
  path: string;
  title: string;
  content: string;
  sha256: string;
  updatedAt: string;
}

export interface MobileNoteSearchHit {
  path: string;
  title: string;
  excerpt: string;
  matchType: 'title' | 'content';
}

export interface MobileNoteMeta {
  tags: string[];
  starred?: boolean;
}

export interface MobileAgentTurnInput {
  sessionId: string;
  input: string;
  activeDate?: string;
  explicitSkill?: string;
  replyLength?: AIReplyLength;
  providerPreset?: AIProviderPreset;
  baseUrl?: string;
  model?: string;
  demoMode?: boolean;
  incognito?: boolean;
}

export interface MobileAgentResumeInput {
  runId: string;
  approvedToolCallIds: string[];
  modifiedArgsByToolCallId?: Record<string, Record<string, unknown>>;
}

export interface MobileCorrelationMetric {
  id: string;
  title: string;
  sampleDays: number;
  summary: string;
  direction: 'positive' | 'negative' | 'neutral';
  evidenceDates: string[];
}

export interface MobileCorrelationReport {
  anchorDate: string;
  lookbackDays: number;
  validSampleDays: number;
  minRequiredDays: 5;
  eligible: boolean;
  notice?: string;
  metrics: MobileCorrelationMetric[];
}

export interface MobileEnergyBudget {
  date: string;
  sleepHours: number | null;
  courseMinutes: number;
  peakWindowLabel: string;
  availableFocusMinutes: number;
  recommendedDeepBlocks: number;
  rationale: string;
}

export interface MobileSyncPeerInfo {
  deviceId: string;
  deviceName: string;
  hostUrl: string;
  pairedAt: string;
  lastSyncedAt?: string;
}

export interface MobileSyncStatus {
  paired: boolean;
  peer: MobileSyncPeerInfo | null;
  syncing: boolean;
  lastResult?: {
    ok: boolean;
    at: string;
    pulledCount: number;
    pushedCount: number;
    notesSynced: number;
    message: string;
  };
}

export interface MobileLanSyncResult {
  ok: boolean;
  at: string;
  pulledCount: number;
  pushedCount: number;
  notesSynced: number;
  apiKeyImported: boolean;
  message: string;
  error?: string;
}

export interface MobileZipBackupExportResult {
  ok: boolean;
  fileUri?: string;
  fileName?: string;
  bytes?: number;
  secretsExcluded: true;
  message: string;
  error?: string;
}

export interface MobileZipBackupImportResult {
  ok: boolean;
  restoredCounts?: Record<string, number>;
  secretsExcluded: true;
  message: string;
  error?: string;
}

export interface MobilePosterSaveResult {
  ok: boolean;
  assetUri?: string;
  message: string;
}

/**
 * 冻结的移动端平台适配层唯一契约（M0 锁定）。
 * - Track B（UI 层）只依赖本接口读写业务数据与调用 AI/同步/相册能力；
 * - Track A（数据/AI/同步层）通过 `createTrackAPlatformAdapter()` 无缝替换实现。
 */
export interface MobilePlatformAdapter {
  readonly mode: 'mock' | 'sqlite';
  readonly isDemoSandbox: boolean;
  readonly anchorDate: string;

  db: {
    getSnapshot: () => Promise<DBData>;
    upsertEntity: <K extends MobileArrayCollectionKey>(
      collection: K,
      item: MobileArrayCollectionMap[K],
    ) => Promise<MobileArrayCollectionMap[K]>;
    softDeleteEntity: (
      collection: MobileArrayCollectionKey,
      id: string,
      deletedAt?: string,
    ) => Promise<boolean>;
    restoreEntity: (
      collection: MobileArrayCollectionKey,
      id: string,
    ) => Promise<boolean>;
    upsertJournal: (
      date: string,
      patch: Partial<DailyJournal> & { lifeLog: string },
    ) => Promise<DailyJournal>;
    updateSettings: (patch: AppSettingsPatch) => Promise<AppSettings>;
    resetDemoSandbox: () => Promise<DBData>;
    subscribe: (listener: (event: PlatformDbChangeEvent) => void) => () => void;
  };

  notes: {
    listTree: () => Promise<MobileNoteNode[]>;
    readNote: (relativePath: string) => Promise<MobileNoteDocument | null>;
    writeNote: (relativePath: string, content: string) => Promise<MobileNoteDocument>;
    deleteNote: (relativePath: string) => Promise<boolean>;
    searchNotes: (query: string) => Promise<MobileNoteSearchHit[]>;
    readMeta: () => Promise<Record<string, MobileNoteMeta>>;
    writeMeta: (relativePath: string, meta: MobileNoteMeta | null) => Promise<void>;
  };

  ai: {
    runTurn: (
      input: MobileAgentTurnInput,
      onStream?: (event: AIChatStreamEvent) => void,
    ) => Promise<AgentRunResult>;
    resumePending: (
      input: MobileAgentResumeInput,
      onStream?: (event: AIChatStreamEvent) => void,
    ) => Promise<AgentRunResult>;
    rejectPending: (runId: string, reason?: string) => Promise<{ ok: boolean; message: string }>;
    undoAction: (undoToken: string, force?: boolean) => Promise<AgentUndoResult>;
    listPendingRuns: (sessionId?: string) => Promise<AgentPendingRunSummary[]>;
    getMemoryCenterSnapshot: (query?: string) => Promise<AgentMemoryCenterSnapshot>;
    upsertProfileField: (
      req: ProfileFieldUpsertRequest,
    ) => Promise<{ ok: boolean; field?: UserProfileFieldView }>;
    setProfileFieldLock: (fieldKey: string, locked: boolean) => Promise<{ ok: boolean }>;
    resolveProfileProposal: (
      proposalId: string,
      decision: 'accepted' | 'rejected',
      editedValue?: string,
    ) => Promise<{ ok: boolean }>;
    updateMemoryItem: (
      id: string,
      patch: { title?: string; content?: string; pinned?: boolean; status?: MemoryStatus },
    ) => Promise<{ ok: boolean }>;
    forgetMemoryItem: (id: string) => Promise<{ ok: boolean }>;
    correlatePatterns: (days?: number) => Promise<MobileCorrelationReport>;
    getEnergyBudget: (date: string) => Promise<MobileEnergyBudget>;
  };

  secrets: {
    getApiKeyStatus: () => Promise<AISecretStatus>;
    saveApiKey: (apiKey: string) => Promise<AISecretStatus>;
    clearApiKey: () => Promise<AISecretStatus>;
    getMaskedApiKeyPreview: () => Promise<string | null>;
  };

  sync: {
    getStatus: () => Promise<MobileSyncStatus>;
    pairWithQrPayload: (
      qrPayload: string,
      options?: { syncApiKey?: boolean },
    ) => Promise<MobileLanSyncResult>;
    pairWithCode: (
      hostUrl: string,
      pairingCode: string,
      options?: { syncApiKey?: boolean },
    ) => Promise<MobileLanSyncResult>;
    syncNow: () => Promise<MobileLanSyncResult>;
    exportBackupZip: () => Promise<MobileZipBackupExportResult>;
    importBackupZip: (fileUri: string) => Promise<MobileZipBackupImportResult>;
  };

  media: {
    savePosterToAlbum: (uri: string, fileName: string) => Promise<MobilePosterSaveResult>;
    shareFile: (uri: string, title?: string) => Promise<{ ok: boolean; message: string }>;
  };
}

const PlatformAdapterContext = createContext<MobilePlatformAdapter | null>(null);

export function createActivePlatformAdapter(): MobilePlatformAdapter {
  const realAdapter = createTrackAPlatformAdapter();
  return realAdapter ?? createMockPlatformAdapter();
}

export interface PlatformAdapterProviderProps {
  adapter?: MobilePlatformAdapter;
  children: React.ReactNode;
}

export const PlatformAdapterProvider: React.FC<PlatformAdapterProviderProps> = ({
  adapter,
  children,
}) => {
  const resolved = useMemo(() => adapter ?? createActivePlatformAdapter(), [adapter]);
  return React.createElement(
    PlatformAdapterContext.Provider,
    { value: resolved },
    children,
  );
};

export function usePlatformAdapter(): MobilePlatformAdapter {
  const ctx = useContext(PlatformAdapterContext);
  if (!ctx) {
    throw new Error('usePlatformAdapter 必须在 PlatformAdapterProvider 内调用');
  }
  return ctx;
}

export function usePlatformSnapshot(): {
  data: DBData | null;
  loading: boolean;
  refresh: () => Promise<void>;
} {
  const adapter = usePlatformAdapter();
  const [data, setData] = useState<DBData | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    const snap = await adapter.db.getSnapshot();
    setData(snap);
    setLoading(false);
  }, [adapter]);

  useEffect(() => {
    let active = true;
    void adapter.db.getSnapshot().then((snap) => {
      if (active) {
        setData(snap);
        setLoading(false);
      }
    });
    const unsubscribe = adapter.db.subscribe(() => {
      void adapter.db.getSnapshot().then((snap) => {
        if (active) {
          setData(snap);
        }
      });
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [adapter]);

  return { data, loading, refresh };
}
