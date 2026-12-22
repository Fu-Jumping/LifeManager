import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type Database from 'better-sqlite3';
import type { DBData, DailyJournal } from '../../../src/types';
import type { AgentRunInput } from '../../../src/types/aiAgent';
import { mergeSettings } from '../../../src/shared/settings';
import { normalizeStoredDBSnapshot } from '../../db';
import { syncJournalMirror } from '../../journalLibrary';
import {
  createAgentMemoryRepository,
  type AgentMemoryRepository,
} from '../../storage/agentMemoryRepository';
import {
  createAgentPendingRunRepository,
  type AgentPendingRunRepository,
} from '../../storage/agentPendingRunRepository';
import {
  getSharedFtsIndexRepository,
  type FtsIndexRepository,
} from '../../storage/ftsIndexRepository';
import { SqliteStore } from '../../storage/sqliteStore';
import type { AgentStepRequest, AgentStepSuccess } from '../agentToolTypes';
import type { AIProviderAdapter, AIProviderRegistry } from '../providerRegistry';
import {
  createAIAgentService,
  type AIAgentService,
  type CreateAIAgentServiceDeps,
} from '../agentIpc';
import { resetAIRunCancellationForTests } from '../runCancellation';

export const ANCHOR_DATE = '2026-12-22';
export const ANCHOR_NOW_ISO = '2026-12-22T10:00:00.000Z';

export const FTS_SYNCED_COLLECTION_KEYS = new Set<keyof DBData>([
  'journals',
  'tasks',
  'weeklyReviews',
  'reflectionLetters',
]);

export const createEmptyDBData = (overrides: Partial<DBData> = {}): DBData => ({
  tasks: [],
  taskOccurrences: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  sleepRecords: [],
  dietRecords: [],
  dietFavorites: [],
  waterRecords: [],
  countdowns: [],
  courses: [],
  semesters: [],
  courseExceptions: [],
  progressRecords: [],
  weeklyReviews: [],
  reflectionLetters: [],
  dailyStats: [],
  journals: {},
  settings: mergeSettings({
    ai: {
      allowWellnessWrites: true,
      enableStreaming: false,
      replyLength: 'balanced',
    },
    schedule: {
      dayStartHour: 0,
      startOfWeek: 1,
    },
  }),
  ...overrides,
});

export interface IsolatedTestContext {
  rootDir: string;
  dbPath: string;
  notesRoot: string;
  journalRoot: string;
  store: SqliteStore;
  sqliteDb: Database.Database;
  ftsRepo: FtsIndexRepository;
  memoryRepo: AgentMemoryRepository;
  pendingRunRepo: AgentPendingRunRepository;
  mutateDB: <T>(
    mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
  ) => Promise<T>;
  createService: (
    overrides?: Partial<CreateAIAgentServiceDeps>,
  ) => AIAgentService;
  restartPersistence: (
    overrides?: Partial<CreateAIAgentServiceDeps>,
  ) => {
    store: SqliteStore;
    sqliteDb: Database.Database;
    ftsRepo: FtsIndexRepository;
    memoryRepo: AgentMemoryRepository;
    pendingRunRepo: AgentPendingRunRepository;
    service: AIAgentService;
  };
  cleanup: () => void;
}

export const createIsolatedWorkspace = (
  initialData: DBData = createEmptyDBData(),
  options: { nowIso?: string } = {},
): IsolatedTestContext => {
  const rootDir = mkdtempSync(path.join(tmpdir(), 'lm-eval-ws-'));
  const dbPath = path.join(rootDir, 'lifemanager.db');
  const notesRoot = path.join(rootDir, 'notes');
  const journalRoot = path.join(rootDir, 'journals');
  mkdirSync(notesRoot, { recursive: true });
  mkdirSync(journalRoot, { recursive: true });

  const currentNowIso = options.nowIso ?? ANCHOR_NOW_ISO;
  let store = SqliteStore.open(dbPath);
  store.data = normalizeStoredDBSnapshot(structuredClone(initialData));
  let writeQueue: Promise<unknown> = Promise.resolve();

  const initRepos = (activeStore: SqliteStore) => {
    const sqliteDb = activeStore.getDatabase();
    const ftsRepo = getSharedFtsIndexRepository(sqliteDb);
    const memoryRepo = createAgentMemoryRepository(sqliteDb);
    const pendingRunRepo = createAgentPendingRunRepository(sqliteDb);
    ftsRepo.syncRecordsFromSnapshot(activeStore.data);
    return { sqliteDb, ftsRepo, memoryRepo, pendingRunRepo };
  };

  let repos = initRepos(store);

  // SqliteStore.write() executes its SQLite transaction synchronously inside the async wrapper.
  const persistInitial = async () => {
    await store.write();
    repos.ftsRepo.syncRecordsFromSnapshot(store.data);
  };
  void persistInitial();

  const enqueueWrite = <T>(task: () => Promise<T>): Promise<T> => {
    const run = writeQueue.then(task, task);
    writeQueue = run.catch(() => undefined);
    return run;
  };

  const mutateDB = async <T>(
    mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
  ): Promise<T> =>
    enqueueWrite(async () => {
      const draft = structuredClone(store.data);
      const { changedKeys, result } = mutator(draft);
      const normalized = normalizeStoredDBSnapshot(draft);
      const prev = store.data;
      store.data = normalized;
      try {
        await store.write();
      } catch (err) {
        store.data = prev;
        throw err;
      }
      const uniqueKeys = [...new Set(changedKeys)];
      if (uniqueKeys.some((key) => FTS_SYNCED_COLLECTION_KEYS.has(key))) {
        repos.ftsRepo.syncRecordsFromSnapshot(store.data);
      }
      return result;
    });

  const syncMirror = async (date: string, entry: DailyJournal | undefined) => {
    await syncJournalMirror(journalRoot, date, entry?.lifeLog ?? '', {
      showInLibrary: entry?.showInLibrary,
    });
  };

  const createService = (overrides: Partial<CreateAIAgentServiceDeps> = {}): AIAgentService =>
    createAIAgentService({
      getSnapshot: () => store.data,
      mutateDB,
      getSqliteDatabase: () => repos.sqliteDb,
      getNotesRoot: () => notesRoot,
      getApiKey: () => 'sk-test-isolated-key-0000000000000000',
      webSearch: null,
      now: () => currentNowIso,
      onJournalMutated: syncMirror,
      syncJournalMirror: syncMirror,
      ...overrides,
    });

  const restartPersistence = (overrides: Partial<CreateAIAgentServiceDeps> = {}) => {
    store.close();
    store = SqliteStore.open(dbPath);
    repos = initRepos(store);
    const service = createService(overrides);
    return {
      store,
      sqliteDb: repos.sqliteDb,
      ftsRepo: repos.ftsRepo,
      memoryRepo: repos.memoryRepo,
      pendingRunRepo: repos.pendingRunRepo,
      service,
    };
  };

  const cleanup = () => {
    resetAIRunCancellationForTests();
    try {
      store.close();
    } catch {
      // ignore
    }
    try {
      rmSync(rootDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  };

  return {
    rootDir,
    dbPath,
    notesRoot,
    journalRoot,
    get store() {
      return store;
    },
    get sqliteDb() {
      return repos.sqliteDb;
    },
    get ftsRepo() {
      return repos.ftsRepo;
    },
    get memoryRepo() {
      return repos.memoryRepo;
    },
    get pendingRunRepo() {
      return repos.pendingRunRepo;
    },
    mutateDB,
    createService,
    restartPersistence,
    cleanup,
  };
};

export type ScriptedStepResponse = Omit<AgentStepSuccess, 'message'> & {
  message?: string;
};

export type ScriptedStepHandler = (
  request: AgentStepRequest,
  callIndex: number,
) => Promise<ScriptedStepResponse>;

export const createScriptedRegistry = (
  handler: ScriptedStepHandler,
): {
  registry: AIProviderRegistry;
  requests: Array<Pick<AgentStepRequest, 'model' | 'messages' | 'tools'>>;
} => {
  const requests: Array<Pick<AgentStepRequest, 'model' | 'messages' | 'tools'>> = [];
  let callIndex = 0;

  const adapter: AIProviderAdapter = {
    kind: 'openai-compatible',
    validateConnection: async () => ({
      surface: 'chat-completions',
      message: 'ok',
    }),
    listModels: async () => [{ id: 'test-model', label: 'test-model' }],
    parseInput: async () => ({
      surface: 'chat-completions',
      message: 'ok',
      rawResult: { items: [], assistantReply: '' },
    }),
    runChat: async () => ({
      surface: 'chat-completions',
      message: 'ok',
      text: 'ok',
    }),
    runAgentStep: async (request) => {
      requests.push({
        model: request.model,
        messages: structuredClone(request.messages),
        ...(request.tools ? { tools: structuredClone(request.tools) } : {}),
      });
      const idx = callIndex;
      callIndex += 1;
      const step = await handler(request, idx);
      return {
        message: 'ok',
        ...step,
      };
    },
  };

  const registry: AIProviderRegistry = {
    get: () => adapter,
  };

  return { registry, requests };
};

export const buildBaseRunInput = (
  overrides: Partial<AgentRunInput> = {},
): AgentRunInput => ({
  sessionId: 'session-eval-isolated',
  assistantMessageId: 'msg-eval-isolated-1',
  input: '请处理我的待办',
  providerPreset: 'deepseek',
  baseUrl: 'https://api.deepseek.com/v1',
  model: 'deepseek-chat',
  nowIso: ANCHOR_NOW_ISO,
  ...overrides,
});
