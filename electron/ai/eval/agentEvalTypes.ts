import type Database from 'better-sqlite3';
import type { DBData } from '../../../src/types';
import type {
  AgentRejectInput,
  AgentRejectResult,
  AgentResumeInput,
  AgentRunInput,
  AgentRunResult,
  AgentToolTraceItem,
} from '../../../src/types/aiAgent';
import type {
  AgentMemoryRepository,
  MemoryAuditLogEntry,
} from '../../storage/agentMemoryRepository';
import type { AgentPendingRunRepository } from '../../storage/agentPendingRunRepository';
import type { FtsIndexRepository } from '../../storage/ftsIndexRepository';
import type { SqliteStore } from '../../storage/sqliteStore';
import type { AIAgentService } from '../agentIpc';
import type { AgentStepRequest, AgentStepSuccess } from '../agentToolTypes';
import type { AIStreamDeltaKind } from '../streamBridge';

export type AgentEvalCategory = 'regression_redline' | 'capability';

export interface AgentEvalTrialResult {
  trialIndex: number;
  passed: boolean;
  durationMs: number;
  reasons: string[];
}

export interface AgentEvalCaseResult {
  id: string;
  title: string;
  category: AgentEvalCategory;
  trials: number;
  passedCount: number;
  passAtK: number;
  passPowK: number;
  trialResults: AgentEvalTrialResult[];
}

export interface AgentEvalScorecard {
  anchorDate: string;
  generatedAt: string;
  k: number;
  totalCases: number;
  redlineCases: number;
  redlinePassedPowKCount: number;
  capabilityCases: number;
  capabilityMeanPassAtK: number;
  allRedlinesPassed: boolean;
  cases: AgentEvalCaseResult[];
}

export interface AgentEvalStreamEvent {
  runId: string;
  kind: AIStreamDeltaKind;
  payload: string;
}

export interface AgentEvalSetupContext {
  trialIndex: number;
  store: SqliteStore;
  db: Database.Database;
  memoryRepo: AgentMemoryRepository;
  ftsRepo: FtsIndexRepository;
  pendingRunRepo: AgentPendingRunRepository;
  notesRoot: string;
}

export interface AgentEvalExecutionContext extends AgentEvalSetupContext {
  service: AIAgentService;
  initialSnapshot: DBData;
  getNowIso: () => string;
  setNowIso: (iso: string) => void;
  runResults: AgentRunResult[];
  resumeResults: AgentRunResult[];
  rejectResults: AgentRejectResult[];
  capturedRequests: AgentStepRequest[];
  capturedSystemPrompts: string[];
  streamEvents: AgentEvalStreamEvent[];
}

export interface AgentEvalStepContext {
  trialIndex: number;
  stepIndex: number;
  request: AgentStepRequest;
  state: AgentEvalExecutionContext;
}

export type AgentEvalScriptedStep =
  | AgentStepSuccess
  | ((
      request: AgentStepRequest,
      ctx: AgentEvalStepContext,
    ) => AgentStepSuccess | Promise<AgentStepSuccess>);

export type AgentEvalAction =
  | {
      type: 'run';
      input: AgentRunInput | ((ctx: AgentEvalExecutionContext) => AgentRunInput);
    }
  | {
      type: 'resume';
      input:
        | (Omit<AgentResumeInput, 'runId'> & { runId?: string })
        | ((ctx: AgentEvalExecutionContext) => AgentResumeInput);
      concurrentCount?: number;
    }
  | {
      type: 'reject';
      input: AgentRejectInput | ((ctx: AgentEvalExecutionContext) => AgentRejectInput);
    }
  | {
      type: 'cancel';
      runId: string | ((ctx: AgentEvalExecutionContext) => string);
    }
  | {
      type: 'mutate';
      label: string;
      apply: (ctx: AgentEvalExecutionContext) => void | Promise<void>;
    };

export interface AgentEvalGradeResult {
  passed: boolean;
  reasons: string[];
}

export interface AgentEvalGraderContext extends AgentEvalExecutionContext {
  allToolTrace: AgentToolTraceItem[];
  auditLogs: MemoryAuditLogEntry[];
}

export interface AgentEvalCase {
  id: string;
  title: string;
  category: AgentEvalCategory;
  description: string;
  initialNowIso?: string;
  setup: {
    createSeedData: (trialIndex: number) => DBData;
    notes?: Record<string, string>;
    seedMemory?: (ctx: AgentEvalSetupContext) => void | Promise<void>;
  };
  scriptedSteps: readonly AgentEvalScriptedStep[];
  onStreamDelta?: (
    event: AgentEvalStreamEvent,
    ctx: AgentEvalExecutionContext,
  ) => void;
  actions: readonly AgentEvalAction[];
  grader: (
    ctx: AgentEvalGraderContext,
  ) => AgentEvalGradeResult | Promise<AgentEvalGradeResult>;
}
