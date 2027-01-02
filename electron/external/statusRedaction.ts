import os from 'node:os';
import type {
  BatchMutationEntry,
  BatchUndoRecord,
  BridgeClientPolicy,
  BridgeScope,
  ExternalAgentLeaseState,
  ExternalAuditEntry,
  ExternalBridgeStatusSnapshot,
  McpToolDomainGroup,
} from '../../src/shared/externalAgentTypes';
import { isToolAllowedByGroups } from './bridgeContract';

export interface RedactBridgeStatusOptions {
  clientId?: string | null;
  effectiveScope: BridgeScope;
  allowExport?: boolean;
  allowedGroups?: readonly McpToolDomainGroup[];
}

const redactHomeDirPrefix = (filePath: string): string => {
  const home = os.homedir();
  if (!home) {
    return filePath;
  }
  const normalizedHome = home.replace(/[\\/]+$/, '');
  if (!normalizedHome) {
    return filePath;
  }
  const lowerHome = normalizedHome.toLowerCase();
  const lowerTarget = filePath.toLowerCase();
  if (lowerTarget === lowerHome) {
    return '~';
  }
  if (
    lowerTarget.startsWith(`${lowerHome}/`)
    || lowerTarget.startsWith(`${lowerHome}\\`)
  ) {
    return `~${filePath.slice(normalizedHome.length)}`;
  }
  return filePath;
};

const redactAuditEntry = (
  entry: ExternalAuditEntry,
  activeScope: BridgeScope,
  allowExport: boolean,
): ExternalAuditEntry => {
  if (!entry.meta || typeof entry.meta !== 'object') {
    return { ...entry };
  }
  const nextMeta = { ...entry.meta };
  if ('resolvedOutputPath' in nextMeta && nextMeta.resolvedOutputPath !== undefined) {
    if (activeScope === 'read' || !allowExport) {
      delete nextMeta.resolvedOutputPath;
    } else if (typeof nextMeta.resolvedOutputPath === 'string') {
      nextMeta.resolvedOutputPath = redactHomeDirPrefix(nextMeta.resolvedOutputPath);
    }
  }
  return {
    ...entry,
    meta: nextMeta,
  };
};

export type RedactedBridgeClientPolicy = Omit<BridgeClientPolicy, 'tokenId'>;

export interface RedactedBridgeLeaseState {
  mode: ExternalAgentLeaseState['mode'];
  leaseId: string | null;
  batchId: string | null;
  clientId: ExternalAgentLeaseState['clientId'];
  readCountActive: number;
  deferredFocusCount: number;
  expiresAt?: string;
}

export interface RedactedBatchMutationEntry {
  seq: BatchMutationEntry['seq'];
  toolName: BatchMutationEntry['toolName'];
  riskLevel: BatchMutationEntry['riskLevel'];
  summary: BatchMutationEntry['summary'];
  executedAt: BatchMutationEntry['executedAt'];
  mutatedCollections?: BatchMutationEntry['mutatedCollections'];
}

export interface RedactedBatchUndoRecord {
  batchId: BatchUndoRecord['batchId'];
  clientId: BatchUndoRecord['clientId'];
  scope: BatchUndoRecord['scope'];
  status: BatchUndoRecord['status'];
  startedAt: BatchUndoRecord['startedAt'];
  committedAt?: BatchUndoRecord['committedAt'];
  undoneAt?: BatchUndoRecord['undoneAt'];
  summary: BatchUndoRecord['summary'];
  hasFullSnapshot: BatchUndoRecord['hasFullSnapshot'];
  entries: RedactedBatchMutationEntry[];
  affectedCollections: BatchUndoRecord['affectedCollections'];
  affectedPaths: BatchUndoRecord['affectedPaths'];
  undoAvailable: BatchUndoRecord['undoAvailable'];
}

export interface RedactedBridgeStatusSnapshot {
  running: ExternalBridgeStatusSnapshot['running'];
  mode: ExternalBridgeStatusSnapshot['mode'];
  host: ExternalBridgeStatusSnapshot['host'];
  port: ExternalBridgeStatusSnapshot['port'];
  protocolVersion: ExternalBridgeStatusSnapshot['protocolVersion'];
  startedAt: ExternalBridgeStatusSnapshot['startedAt'];
  idleTimeoutMs: ExternalBridgeStatusSnapshot['idleTimeoutMs'];
  leaseState: RedactedBridgeLeaseState;
  clientPolicies: Record<string, RedactedBridgeClientPolicy>;
  recentBatches: RedactedBatchUndoRecord[];
  recentAuditEntries: ExternalAuditEntry[];
}

/**
 * Redacts bridge status snapshots for scoped or narrowed callers so they only see
 * their own policy (without `tokenId`), lease ownership metadata, batches (without
 * `snapshotDir`/`undoToken`), and audit entries allowed by their effective groups.
 */
export function redactBridgeStatusSnapshot(
  status: ExternalBridgeStatusSnapshot,
  options: RedactBridgeStatusOptions,
): RedactedBridgeStatusSnapshot {
  const activeClientId = options.clientId?.trim() || null;
  const activeScope = options.effectiveScope;
  const groupAllowed = (toolName: string): boolean =>
    isToolAllowedByGroups(toolName, options.allowedGroups);
  const sameClient = (ownerClientId?: string | null): boolean =>
    Boolean(activeClientId && ownerClientId === activeClientId);

  const callerPolicy =
    activeClientId
    && status.clientPolicies
    && typeof status.clientPolicies === 'object'
    && Object.prototype.hasOwnProperty.call(status.clientPolicies, activeClientId)
      ? status.clientPolicies[activeClientId as keyof typeof status.clientPolicies]
      : undefined;

  const redactedPolicies: Record<string, RedactedBridgeClientPolicy> =
    callerPolicy && activeClientId
      ? {
          [activeClientId]: {
            clientId: callerPolicy.clientId,
            enabled: callerPolicy.enabled,
            scope: callerPolicy.scope,
            allowExport: callerPolicy.allowExport === true,
            ...(callerPolicy.allowedGroups ? { allowedGroups: callerPolicy.allowedGroups } : {}),
            updatedAt: callerPolicy.updatedAt,
          },
        }
      : {};

  const rawLease = status.leaseState;
  const isLeaseOwner = sameClient(rawLease.clientId);
  const redactedLease: RedactedBridgeLeaseState = {
    mode: rawLease.mode,
    leaseId: isLeaseOwner ? rawLease.leaseId : null,
    batchId: isLeaseOwner ? rawLease.batchId : null,
    clientId: isLeaseOwner ? rawLease.clientId : null,
    readCountActive: rawLease.readCountActive,
    deferredFocusCount: rawLease.deferredFocusCount,
    ...(rawLease.expiresAt ? { expiresAt: rawLease.expiresAt } : {}),
  };

  const redactedBatches: RedactedBatchUndoRecord[] = (
    Array.isArray(status.recentBatches) ? status.recentBatches : []
  )
    .filter((batch) => sameClient(batch.clientId))
    .map((batch) => {
      const rawEntries = Array.isArray(batch.entries) ? batch.entries : [];
      const safeEntries: RedactedBatchMutationEntry[] = rawEntries
        .filter((entry) => groupAllowed(entry.toolName))
        .map((entry) => ({
          seq: entry.seq,
          toolName: entry.toolName,
          riskLevel: entry.riskLevel,
          summary: entry.summary,
          executedAt: entry.executedAt,
          ...(activeScope !== 'read' && entry.mutatedCollections
            ? { mutatedCollections: entry.mutatedCollections }
            : {}),
        }));
      const wasGroupFiltered = safeEntries.length < rawEntries.length;
      const derivedCollections = wasGroupFiltered
        ? Array.from(
            new Set(
              safeEntries.flatMap((entry) =>
                Array.isArray(entry.mutatedCollections) ? entry.mutatedCollections : [],
              ),
            ),
          )
        : batch.affectedCollections;
      const derivedSummary = wasGroupFiltered
        ? (safeEntries.length === 0
            ? '当前权限组无可见操作记录'
            : `已过滤为 ${safeEntries.length} 项当前权限组可见操作`)
        : batch.summary;
      return {
        batchId: batch.batchId,
        clientId: batch.clientId,
        scope: batch.scope,
        status: batch.status,
        startedAt: batch.startedAt,
        ...(batch.committedAt !== undefined ? { committedAt: batch.committedAt } : {}),
        ...(batch.undoneAt !== undefined ? { undoneAt: batch.undoneAt } : {}),
        summary: derivedSummary,
        hasFullSnapshot: batch.hasFullSnapshot,
        entries: safeEntries,
        affectedCollections: activeScope === 'read' ? [] : derivedCollections,
        affectedPaths: activeScope === 'read' || wasGroupFiltered ? [] : batch.affectedPaths,
        undoAvailable: batch.undoAvailable,
      };
    });

  const canViewExportPaths = options.allowExport === true;
  const redactedAuditEntries = (
    Array.isArray(status.recentAuditEntries) ? status.recentAuditEntries : []
  )
    .filter((entry) => sameClient(entry.clientId) && groupAllowed(entry.toolName))
    .map((entry) => redactAuditEntry(entry, activeScope, canViewExportPaths));

  return {
    running: status.running,
    mode: status.mode,
    host: status.host,
    port: status.port,
    protocolVersion: status.protocolVersion,
    startedAt: status.startedAt,
    idleTimeoutMs: status.idleTimeoutMs,
    leaseState: redactedLease,
    clientPolicies: redactedPolicies,
    recentBatches: redactedBatches,
    recentAuditEntries: redactedAuditEntries,
  };
}
