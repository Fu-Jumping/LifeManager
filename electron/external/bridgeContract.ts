import type {
  BatchUndoRecord,
  BridgeScope,
  DryRunDiffSummary,
  ExternalAgentLeaseState,
  ExternalBridgeStatusSnapshot,
  ExternalClientId,
  ExternalRiskLevel,
  McpToolDomainGroup,
} from '../../src/shared/externalAgentTypes';
import type { AgentActiveViewContext } from '../../src/types/aiAgent';
import type { AgentToolExecutionOutcome } from '../ai/tools/toolContract';

export type ExternalWriteLeaseGuard = (channel: string) => void;

export interface PreOpSnapshotHookInput {
  batchId: string;
  clientId: ExternalClientId | string;
  toolName: string;
  riskLevel: ExternalRiskLevel;
  affectedCollections?: readonly string[];
  affectedPaths?: readonly string[];
}

export interface PreOpSnapshotResult {
  snapshotDir?: string | null;
  capturedAt: string;
  hasFullSnapshot: boolean;
}

export type PreOpSnapshotHook = (
  input: PreOpSnapshotHookInput,
) => Promise<PreOpSnapshotResult>;

export interface BridgeToolExecutionContext {
  clientId: ExternalClientId | string;
  scope: BridgeScope;
  /** 独立导图权限（export scope，正交于 DB 写权限，默认 false）。 */
  allowExport?: boolean;
  batchId?: string;
  dryRun?: boolean;
  group?: McpToolDomainGroup;
  allowedGroups?: readonly McpToolDomainGroup[];
  requestId?: string;
  nowIso?: string;
  bypassHitlWithSnapshot?: boolean;
  activeViewContext?: AgentActiveViewContext;
}

export interface BridgeExecuteToolRequest {
  toolName: string;
  args: Record<string, unknown>;
  context: BridgeToolExecutionContext;
}

export interface BridgeExecuteToolResponse {
  ok: boolean;
  toolName: string;
  riskLevel: ExternalRiskLevel;
  outcome?: AgentToolExecutionOutcome;
  dryRunSummary?: DryRunDiffSummary;
  batchId?: string;
  undoToken?: string;
  undoAvailable: boolean;
  errorCode?: string;
  errorMessage?: string;
}

export interface BridgeBeginBatchRequest {
  clientId: ExternalClientId | string;
  scope: BridgeScope;
  summary?: string;
}

export interface BridgeCommitBatchOptions {
  clientId?: ExternalClientId | string;
}

export interface BridgeUndoBatchOptions {
  force?: boolean;
  clientId?: ExternalClientId | string;
  scope?: BridgeScope;
}

export interface BridgeBatchOperationResult {
  ok: boolean;
  batchId: string;
  record?: BatchUndoRecord;
  conflict?: boolean;
  warnings?: string[];
  errorCode?: string;
  errorMessage?: string;
}

export interface ExternalBridgeExecutor {
  /** 为 true 时表示执行器已在 executeTool 内原子封装单步写入租约与批次，上层无需重复 begin/commit。 */
  readonly handlesAutoBatch?: boolean;
  executeTool: (request: BridgeExecuteToolRequest) => Promise<BridgeExecuteToolResponse>;
  beginBatch: (request: BridgeBeginBatchRequest) => Promise<BridgeBatchOperationResult>;
  commitBatch: (
    batchId: string,
    options?: BridgeCommitBatchOptions,
  ) => Promise<BridgeBatchOperationResult>;
  undoBatch: (
    batchId: string,
    options?: BridgeUndoBatchOptions,
  ) => Promise<BridgeBatchOperationResult>;
  getStatus: () => Promise<ExternalBridgeStatusSnapshot> | ExternalBridgeStatusSnapshot;
  getLeaseState: () => Promise<ExternalAgentLeaseState> | ExternalAgentLeaseState;
}

export const isAllowedByBridgeScope = (
  riskLevel: ExternalRiskLevel,
  scope: BridgeScope,
): boolean => {
  if (riskLevel === 'R3') {
    return false;
  }
  if (riskLevel === 'R0') {
    return true;
  }
  if (riskLevel === 'R1') {
    return scope === 'write_r1' || scope === 'write_r2_trusted_snapshot';
  }
  return scope === 'write_r2_trusted_snapshot';
};

const CORE_DOMAIN_PREFIXES = [
  'records.',
  'context.',
  'task.',
  'tasks.',
  'taskOccurrence.',
  'taskOccurrences.',
  'taskProgress.',
  'progress.',
  'habit.',
  'habitRecord.',
  'journal.',
  'weeklyReview.',
  'reflectionLetter.',
  'reflectionLetters.',
  'course.',
  'courseException.',
  'semester.',
  'countdown.',
  'planning.',
  'patterns.',
  'summary.',
] as const;

const NOTES_DOMAIN_PREFIXES = ['notes.'] as const;
const WELLNESS_DOMAIN_PREFIXES = ['sleep.', 'diet.', 'dietFavorite.', 'dietFavorites.', 'water.'] as const;
const FOCUS_DOMAIN_PREFIXES = ['focus.', 'focusLog.'] as const;
const MEMORY_DOMAIN_PREFIXES = ['memory.', 'profile.'] as const;
const SYSTEM_DOMAIN_PREFIXES = ['settings.', 'skills.', 'tools.', 'web.', 'chat.', 'system.', 'db.'] as const;

const matchesAnyPrefix = (toolName: string, prefixes: readonly string[]): boolean =>
  prefixes.some((prefix) => toolName.startsWith(prefix));

export const matchToolDomainGroup = (
  toolName: string,
  group: McpToolDomainGroup,
): boolean => {
  if (group === 'all') {
    return true;
  }

  const normalized = toolName.trim();
  if (!normalized) {
    return false;
  }

  switch (group) {
    case 'core':
      return matchesAnyPrefix(normalized, CORE_DOMAIN_PREFIXES);
    case 'notes':
      return matchesAnyPrefix(normalized, NOTES_DOMAIN_PREFIXES);
    case 'wellness':
      return matchesAnyPrefix(normalized, WELLNESS_DOMAIN_PREFIXES);
    case 'focus':
      return matchesAnyPrefix(normalized, FOCUS_DOMAIN_PREFIXES);
    case 'memory':
      return matchesAnyPrefix(normalized, MEMORY_DOMAIN_PREFIXES);
    case 'system':
      return matchesAnyPrefix(normalized, SYSTEM_DOMAIN_PREFIXES);
    default:
      return false;
  }
};

export const isToolAllowedByGroups = (
  toolName: string,
  allowedGroups?: readonly McpToolDomainGroup[],
): boolean => {
  if (allowedGroups === undefined || allowedGroups.includes('all')) {
    return true;
  }
  if (allowedGroups.length === 0) {
    return false;
  }
  return allowedGroups.some((group) => matchToolDomainGroup(toolName, group));
};
