/**
 * AI 助手双层用户画像、双时间轴离散记忆与软承诺前端共享契约（浏览器安全，无 Node 依赖）。
 * 字段与语义严格对齐 `electron/storage/agentMemoryRepository.ts` 与 SQLite v2 schema。
 */

export type ProfileAuthority = 'user_locked' | 'user_edited' | 'ai_inferred';
export type MemoryAuthority = 'user_explicit' | 'user_edited' | 'ai_inferred' | 'log_derived';
export type PrivacyLevel = 'standard' | 'local_only' | 'excluded_from_ai';
export type ProfileActor = 'user' | 'ai';
export type ProposalStatus = 'pending' | 'accepted' | 'rejected' | 'expired';
export type MemoryType = 'episodic' | 'semantic' | 'procedural';
export type MemoryStatus = 'active' | 'archived' | 'invalidated';

export interface MemoryEvidenceRef {
  sourceType: string;
  sourceId: string;
  date?: string;
  excerpt?: string;
  label?: string;
}

export interface UserProfileFieldView {
  fieldKey: string;
  category: string;
  label: string;
  valueText: string;
  authority: ProfileAuthority;
  confidence: number;
  evidenceCount: number;
  evidenceRefs: MemoryEvidenceRef[];
  privacyLevel: PrivacyLevel;
  updatedBy: ProfileActor;
  createdAt: string;
  updatedAt: string;
}

export interface ProfileRevisionProposalView {
  id: string;
  fieldKey: string;
  currentValue: string | null;
  proposedValue: string;
  rationale: string;
  evidenceRefs: MemoryEvidenceRef[];
  confidence: number;
  status: ProposalStatus;
  cooldownUntil: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface MemoryProvenanceView {
  id: number;
  memoryId: string;
  sourceType: string;
  sourceId: string;
  sourceDate: string;
  sourceExcerpt: string | null;
  createdAt: string;
}

export interface MemoryItemView {
  id: string;
  memoryType: MemoryType;
  domain: string;
  title: string;
  content: string;
  segmentedText: string;
  tags: string[];
  validFrom: string;
  validTo: string | null;
  createdAt: string;
  invalidAt: string | null;
  supersededBy: string | null;
  status: MemoryStatus;
  importance: number;
  confidence: number;
  evidenceCount: number;
  lastAccessedAt: string | null;
  lastConfirmedAt: string;
  pinned: boolean;
  authority: MemoryAuthority;
  privacyLevel: PrivacyLevel;
  provenance: MemoryProvenanceView[];
}

export type SoftCommitmentFollowUpState = 'active' | 'recently_met' | 'gentle_nudge' | 'due_soon';

export interface SoftCommitmentSummary {
  memoryId: string;
  title: string;
  content: string;
  statusLabel: SoftCommitmentFollowUpState;
  followUpHint: string;
  validFrom: string;
  validTo: string | null;
  dueDate?: string | null;
  tags: string[];
}

export interface AgentMemoryCenterSnapshot {
  generatedAt: string;
  profileFields: UserProfileFieldView[];
  pendingProposals: ProfileRevisionProposalView[];
  memories: MemoryItemView[];
  softCommitments: SoftCommitmentSummary[];
}

export interface MemorySnapshotQueryInput {
  query?: string;
  domains?: string[];
  memoryTypes?: MemoryType[];
  includeArchived?: boolean;
  includeExcluded?: boolean;
  limit?: number;
}

export interface ProfileFieldUpsertRequest {
  fieldKey: string;
  category: string;
  label: string;
  valueText: string;
  privacyLevel?: PrivacyLevel;
  lock?: boolean;
}

export interface ProfileSetLockRequest {
  fieldKey: string;
  locked: boolean;
}

export interface ProfileResolveProposalRequest {
  proposalId: string;
  decision: 'accepted' | 'rejected';
  editedValueText?: string;
  cooldownDays?: number;
  category?: string;
  label?: string;
}

export interface MemoryItemUpdateRequest {
  id: string;
  title?: string;
  content?: string;
  privacyLevel?: PrivacyLevel;
  pinned?: boolean;
  status?: MemoryStatus;
  tags?: string[];
}

export interface MemoryItemForgetRequest {
  id: string;
  reason?: string;
  soft?: boolean;
}

export interface MemoryItemRestoreRequest {
  id: string;
  reason?: string;
  expectedDeletedAt?: string | null;
  previousStatus?: MemoryStatus;
  previousInvalidAt?: string | null;
  force?: boolean;
}

export interface MemoryConsolidateRequest {
  lookbackDays?: number;
  decayAfterDays?: number;
  nowIso?: string;
}

export interface MemoryConsolidationResult {
  scannedJournals: number;
  scannedReviews: number;
  extractedFacts: number;
  promotedSemantic: number;
  proposedProfileUpdates: number;
  archivedByDecay: number;
  skippedExcluded: number;
  ranAt: string;
  skipped?: boolean;
  reason?: 'busy' | 'unavailable' | 'error';
}

export interface ProfileFieldMutationResult {
  ok: boolean;
  error?: string;
  field?: UserProfileFieldView | null;
}

export interface ProfileProposalResolveResultView {
  ok: boolean;
  reason?: string;
  error?: string;
  proposal: ProfileRevisionProposalView | null;
  field: UserProfileFieldView | null;
}

export interface MemoryItemMutationResult {
  ok: boolean;
  error?: string;
  memory?: MemoryItemView | null;
}

export interface MemoryForgetResult {
  ok: boolean;
  forgotten: boolean;
  error?: string;
  deletedAt?: string;
  previousStatus?: MemoryStatus;
  previousInvalidAt?: string | null;
}

export interface MemoryRestoreResult {
  ok: boolean;
  restored: boolean;
  memory?: MemoryItemView | null;
  conflict?: boolean;
  error?: string;
}
