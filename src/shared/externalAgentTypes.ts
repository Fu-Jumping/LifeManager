import type { FocusLog } from '../types';

export const EXTERNAL_CLIENT_IDS = [
  'antigravity',
  'codex',
  'claude',
  'workbuddy',
  'zcode',
] as const;

export type ExternalClientId = (typeof EXTERNAL_CLIENT_IDS)[number];

export type BridgeScope = 'read' | 'write_r1' | 'write_r2_trusted_snapshot';

export type ExternalBridgeMode = 'gui' | 'headless';

export type ExternalAgentLeaseMode =
  | 'idle'
  | 'active_write_lease'
  | 'deferred_focus_active'
  | 'rolling_back';

export type ExternalRiskLevel = 'R0' | 'R1' | 'R2' | 'R3';

export type McpToolDomainGroup =
  | 'all'
  | 'core'
  | 'notes'
  | 'wellness'
  | 'focus'
  | 'memory'
  | 'system';

export interface ExternalClientMeta {
  id: ExternalClientId;
  displayName: string;
  shortName: string;
  configFormat: 'json' | 'toml';
  fileName: string;
  targetPathHint: string;
}

export const EXTERNAL_CLIENT_META: Record<ExternalClientId, ExternalClientMeta> = {
  antigravity: {
    id: 'antigravity',
    displayName: 'Google Antigravity',
    shortName: 'Antigravity',
    configFormat: 'json',
    fileName: 'mcp_config.json',
    targetPathHint: '~/.gemini/config/mcp_config.json',
  },
  codex: {
    id: 'codex',
    displayName: 'OpenAI Codex',
    shortName: 'Codex',
    configFormat: 'toml',
    fileName: 'config.toml',
    targetPathHint: '~/.codex/config.toml',
  },
  claude: {
    id: 'claude',
    displayName: 'Claude (Desktop / Code / Cowork)',
    shortName: 'Claude',
    configFormat: 'json',
    fileName: 'claude_desktop_config.json',
    targetPathHint:
      'Claude Code：~/.claude.json；Claude Desktop：%APPDATA%\\Claude\\claude_desktop_config.json（macOS：~/Library/Application Support/Claude/claude_desktop_config.json）',
  },
  workbuddy: {
    id: 'workbuddy',
    displayName: '腾讯 WorkBuddy',
    shortName: 'WorkBuddy',
    configFormat: 'json',
    fileName: 'mcp.json',
    targetPathHint: '~/.workbuddy/mcp.json',
  },
  zcode: {
    id: 'zcode',
    displayName: '智谱 Z Code',
    shortName: 'Z Code',
    configFormat: 'json',
    fileName: 'config.json',
    targetPathHint: '~/.zcode/cli/config.json',
  },
};

export interface FocusDeferralItem {
  id: string;
  enqueuedAt: string;
  focusLog: Omit<FocusLog, 'id'>;
  summary?: string;
}

export interface ExternalAgentLeaseState {
  mode: ExternalAgentLeaseMode;
  leaseId: string | null;
  batchId: string | null;
  clientId: ExternalClientId | string | null;
  clientDisplayName?: string | null;
  currentActionSummary?: string | null;
  startedAt?: string | null;
  lastHeartbeatAt?: string | null;
  expiresAt?: string | null;
  readCountActive: number;
  deferredFocusCount: number;
  deferredFocusItems?: FocusDeferralItem[];
  dirtySourceIds?: string[];
  lastError?: string | null;
}

export interface BridgeDiscoveryRecord {
  pid: number;
  port: number;
  host: string;
  mode: ExternalBridgeMode;
  token: string;
  protocolVersion: string;
  startedAt: string;
  userDataDir?: string;
}

export interface BridgeClientPolicy {
  clientId: ExternalClientId;
  enabled: boolean;
  scope: BridgeScope;
  /** 独立导图权限（export scope）：正交于 DB 写权限，默认 false，需在协同中心显式开启。 */
  allowExport?: boolean;
  allowedGroups?: McpToolDomainGroup[];
  tokenId?: string;
  updatedAt: string;
}

export interface BatchMutationEntry {
  seq: number;
  toolName: string;
  riskLevel: ExternalRiskLevel;
  summary: string;
  undoToken?: string;
  mutatedCollections?: string[];
  affectedPaths?: string[];
  executedAt: string;
}

export interface BatchUndoRecord {
  batchId: string;
  clientId: ExternalClientId | string;
  scope: BridgeScope;
  status: 'open' | 'committed' | 'undone' | 'rolled_back';
  startedAt: string;
  committedAt?: string | null;
  undoneAt?: string | null;
  summary: string;
  snapshotDir?: string | null;
  hasFullSnapshot: boolean;
  entries: BatchMutationEntry[];
  affectedCollections: string[];
  affectedPaths: string[];
  undoAvailable: boolean;
}

export interface ExternalAuditEntry {
  id: string;
  timestamp: string;
  clientId: ExternalClientId | string;
  toolName: string;
  riskLevel: ExternalRiskLevel;
  scope: BridgeScope;
  batchId?: string | null;
  outcome: 'ok' | 'blocked' | 'failed' | 'dry_run';
  summary: string;
  durationMs: number;
  errorCode?: string;
  meta?: {
    template?: 'daily' | 'weekly' | 'monthly' | 'range';
    dateRange?: string;
    resolvedOutputPath?: string;
    byteSize?: number;
    sha256?: string;
    degraded?: boolean;
  };
}

export interface ExternalBridgeStatusSnapshot {
  running: boolean;
  mode: ExternalBridgeMode;
  host: string;
  port: number | null;
  protocolVersion: string;
  startedAt: string | null;
  idleTimeoutMs: number;
  leaseState: ExternalAgentLeaseState;
  clientPolicies: Record<ExternalClientId, BridgeClientPolicy>;
  recentBatches: BatchUndoRecord[];
  recentAuditEntries?: ExternalAuditEntry[];
}

export type ExternalRuntimeMode = 'electron_node' | 'system_node' | 'missing';

export interface ExternalRuntimeEnvironmentInfo {
  mode: ExternalRuntimeMode;
  command: string;
  env: Record<string, string>;
  cliEntryPath: string;
  cliEntryExists: boolean;
  executableExists: boolean;
  nodeVersion?: string | null;
  detail: string;
}

export const EXTERNAL_CLIENT_CONFIG_TARGET_IDS = [
  'antigravity',
  'codex',
  'claude_code',
  'claude_desktop',
  'workbuddy',
  'zcode',
] as const;

export type ExternalClientConfigTargetId = (typeof EXTERNAL_CLIENT_CONFIG_TARGET_IDS)[number];

export type ExternalClientInstallStatus =
  | 'configured'
  | 'stale_path'
  | 'not_configured'
  | 'not_installed'
  | 'parse_error';

export interface ExternalClientDetectedTarget {
  targetId: ExternalClientConfigTargetId;
  clientId: ExternalClientId;
  displayName: string;
  shortName: string;
  format: 'json' | 'toml';
  configPath: string;
  configDir: string;
  configExists: boolean;
  dirExists: boolean;
  installed: boolean;
  status: ExternalClientInstallStatus;
  statusLabel: string;
  statusDetail: string;
  detectedEntryPath?: string | null;
  detectedCommand?: string | null;
  usesLegacyNode?: boolean;
  alternatePaths?: string[];
}

export interface ExternalClientInstallPlan {
  targetId: ExternalClientConfigTargetId;
  clientId: ExternalClientId;
  displayName: string;
  shortName: string;
  format: 'json' | 'toml';
  configPath: string;
  configDir: string;
  configExists: boolean;
  action: 'create' | 'merge' | 'update' | 'repair';
  actionSummary: string;
  backupHint: string | null;
  scope: BridgeScope;
  runtimeMode: ExternalRuntimeMode;
  runtimeDetail: string;
  snippetContent: string;
  mergedPreview: string;
  commandPreview: string;
  terminalCommand?: string;
  willAutoEnableClient: boolean;
  notes: string[];
  canApply: boolean;
  blockedReason?: string;
}

export interface ExternalClientInstallResult {
  ok: boolean;
  targetId: ExternalClientConfigTargetId;
  clientId: ExternalClientId;
  configPath: string;
  backupPath?: string | null;
  action: 'create' | 'merge' | 'update' | 'repair';
  enabledClient: boolean;
  errorMessage?: string;
  message: string;
}

export type ExternalDiagnosticStatus = 'pass' | 'warn' | 'fail';

export interface ExternalAgentDiagnosticCheckItem {
  id: 'runtime' | 'cli_bundle' | 'bridge_health' | 'mcp_handshake' | 'client_configs';
  label: string;
  status: ExternalDiagnosticStatus;
  summary: string;
  detail?: string;
}

export interface ExternalAgentDiagnosticsResult {
  checkedAt: string;
  ok: boolean;
  overallStatus: ExternalDiagnosticStatus;
  checks: ExternalAgentDiagnosticCheckItem[];
  runtime: ExternalRuntimeEnvironmentInfo;
  targets: ExternalClientDetectedTarget[];
}

export interface GeneratedClientConfigSnippet {
  clientId: ExternalClientId;
  displayName: string;
  scope: BridgeScope;
  allowExport?: boolean;
  group: McpToolDomainGroup;
  format: 'json' | 'toml';
  fileName: string;
  targetPathHint: string;
  content: string;
  commandPreview?: string;
  runtimeMode?: ExternalRuntimeMode;
  terminalCommand?: string;
  notes?: string[];
}

export interface DryRunFieldDiff {
  target: string;
  collection?: string;
  entityId?: string;
  path?: string;
  field?: string;
  changeType: 'added' | 'modified' | 'removed';
  before: unknown;
  after: unknown;
}

export interface DryRunDiffSummary {
  dryRun: true;
  toolName: string;
  riskLevel: ExternalRiskLevel;
  willRequireLease: boolean;
  affectedCollections: string[];
  affectedPaths: string[];
  summary: string;
  diffs: DryRunFieldDiff[];
  warnings?: string[];
}

export interface DirtyRendererStateReport {
  dirtySourceIds: string[];
  isDirty: boolean;
  updatedAt: string;
}

export interface ExternalWriteReceipt {
  batchId: string;
  clientId: ExternalClientId | string | null;
  clientDisplayName?: string | null;
  actionSummary?: string | null;
  mutatedCount: number;
  completedAt: string;
}
