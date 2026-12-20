import { memo, useMemo, useRef, useState } from 'react';
import { DSButton, DSCheckbox, DSInput, DSTag, FigmaIcon, type DSTagColor } from '../design-system';
import { PinIcon, PinOffIcon, ShieldIcon } from './aiWorkbenchIcons';
import {
  formatProfileCategoryLabel,
  formatProfileFieldLabel,
} from '../../shared/ai/userFacingCopy';
import { formatLocalDateFromIso } from '../../utils/logicalDate';
import type {
  AgentMemoryCenterSnapshot,
  MemoryItemForgetRequest,
  MemoryItemUpdateRequest,
  MemoryItemView,
  MemoryStatus,
  PrivacyLevel,
  ProfileAuthority,
  ProfileFieldUpsertRequest,
  ProfileResolveProposalRequest,
  ProfileRevisionProposalView,
  ProfileSetLockRequest,
  SoftCommitmentFollowUpState,
  UserProfileFieldView,
} from '../../types/aiMemory';

export interface ProfileAndMemoryPanelProps {
  snapshot: AgentMemoryCenterSnapshot | null;
  loading?: boolean;
  incognito?: boolean;
  onRefresh?: () => void | Promise<void>;
  onConsolidate?: () => void | Promise<void>;
  consolidating?: boolean;
  onResolveProposal?: (req: ProfileResolveProposalRequest) => boolean | void | Promise<boolean | void>;
  onUpsertProfile?: (req: ProfileFieldUpsertRequest) => boolean | void | Promise<boolean | void>;
  onSetProfileLock?: (req: ProfileSetLockRequest) => boolean | void | Promise<boolean | void>;
  onUpdateMemory?: (req: MemoryItemUpdateRequest) => boolean | void | Promise<boolean | void>;
  onForgetMemory?: (req: MemoryItemForgetRequest) => boolean | void | Promise<boolean | void>;
}

type MemoryStatusFilter = 'all' | 'active' | 'archived';

interface EditingProfileDraft {
  fieldKey: string;
  valueText: string;
  privacyLevel: PrivacyLevel;
}

interface NewProfileDraft {
  category: string;
  label: string;
  valueText: string;
  privacyLevel: PrivacyLevel;
  lock: boolean;
}

const DEFAULT_NEW_PROFILE_DRAFT: NewProfileDraft = {
  category: 'personal',
  label: '',
  valueText: '',
  privacyLevel: 'standard',
  lock: false,
};

const PROFILE_CATEGORY_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'wellness', label: '作息与健康' },
  { value: 'sleep', label: '作息睡眠' },
  { value: 'rhythm', label: '节奏作息' },
  { value: 'study', label: '学习节奏' },
  { value: 'focus', label: '专注习惯' },
  { value: 'work', label: '工作风格' },
  { value: 'habit', label: '日常习惯' },
  { value: 'diet', label: '饮食偏好' },
  { value: 'personal', label: '个人偏好' },
  { value: 'goals', label: '阶段目标' },
  { value: 'communication', label: '沟通偏好' },
  { value: 'identity', label: '基础信息' },
  { value: 'constraints', label: '固定限制' },
  { value: 'general', label: '通用' },
];

const AUTHORITY_META: Record<ProfileAuthority, { label: string; color: DSTagColor }> = {
  user_locked: { label: '已锁定 · 仅你可改', color: 'green' },
  user_edited: { label: '你已编辑', color: 'blue' },
  ai_inferred: { label: 'AI 自动整理', color: 'grey' },
};

const PRIVACY_LABELS: Record<PrivacyLevel, string> = {
  standard: 'AI 可见',
  local_only: '仅本地展示',
  excluded_from_ai: '对 AI 完全隐藏',
};

const PRIVACY_OPTIONS: ReadonlyArray<{ value: PrivacyLevel; label: string }> = [
  { value: 'standard', label: 'AI 可见' },
  { value: 'local_only', label: '仅本地展示' },
  { value: 'excluded_from_ai', label: '对 AI 完全隐藏' },
];

const SOFT_COMMITMENT_STATUS_META: Record<
  SoftCommitmentFollowUpState,
  { label: string; color: DSTagColor }
> = {
  active: { label: '进行中', color: 'blue' },
  recently_met: { label: '近期已达成', color: 'green' },
  gentle_nudge: { label: '温和提醒', color: 'yellow' },
  due_soon: { label: '临近目标期', color: 'yellow' },
};

const MEMORY_STATUS_LABELS: Record<MemoryStatus, { label: string; color: DSTagColor }> = {
  active: { label: '活跃', color: 'green' },
  archived: { label: '已归档', color: 'grey' },
  invalidated: { label: '已失效', color: 'red' },
};

const MEMORY_FILTER_OPTIONS: ReadonlyArray<{ value: MemoryStatusFilter; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'active', label: '活跃' },
  { value: 'archived', label: '已归档' },
];

const formatDisplayDate = (isoOrDate: string): string => {
  const trimmed = isoOrDate.trim();
  const localDate = formatLocalDateFromIso(trimmed);
  if (localDate) {
    return localDate;
  }
  return trimmed;
};

const buildProfileFieldKey = (
  category: string,
  label: string,
  existingFields: readonly UserProfileFieldView[],
): string => {
  const existingKeys = new Set(existingFields.map((item) => item.fieldKey));
  const asciiSlug = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

  let baseKey = asciiSlug;
  if (!baseKey) {
    let hash = 2166136261;
    const raw = `${category}:${label.trim()}`;
    for (let i = 0; i < raw.length; i += 1) {
      hash ^= raw.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    baseKey = `${category}_${(hash >>> 0).toString(16)}`;
  }

  let candidate = baseKey;
  let suffix = 2;
  while (existingKeys.has(candidate)) {
    candidate = `${baseKey}_${suffix}`;
    suffix += 1;
  }
  return candidate;
};

const matchesMemoryFilter = (
  item: MemoryItemView,
  query: string,
  statusFilter: MemoryStatusFilter,
): boolean => {
  if (statusFilter === 'active' && item.status !== 'active') {
    return false;
  }
  if (statusFilter === 'archived' && item.status !== 'archived') {
    return false;
  }

  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) {
    return true;
  }

  if (item.title.toLowerCase().includes(normalizedQuery)) {
    return true;
  }
  if (item.content.toLowerCase().includes(normalizedQuery)) {
    return true;
  }
  return item.tags.some((tag) => tag.toLowerCase().includes(normalizedQuery));
};

const isThenable = (value: unknown): value is Promise<unknown> =>
  Boolean(value) && typeof (value as Promise<unknown>).then === 'function';

export const ProfileAndMemoryPanel = memo(function ProfileAndMemoryPanel({
  snapshot,
  loading = false,
  incognito = false,
  onRefresh,
  onConsolidate,
  consolidating = false,
  onResolveProposal,
  onUpsertProfile,
  onSetProfileLock,
  onUpdateMemory,
  onForgetMemory,
}: ProfileAndMemoryPanelProps) {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const busyKeyRef = useRef<string | null>(null);
  const [proposalDrafts, setProposalDrafts] = useState<Record<string, string>>({});
  const [editingField, setEditingField] = useState<EditingProfileDraft | null>(null);
  const [isAddFormOpen, setIsAddFormOpen] = useState(false);
  const [newProfileDraft, setNewProfileDraft] = useState<NewProfileDraft>(DEFAULT_NEW_PROFILE_DRAFT);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<MemoryStatusFilter>('all');
  const [confirmingForgetId, setConfirmingForgetId] = useState<string | null>(null);

  const controlsBusy = loading || consolidating || busyKey !== null;

  const isActionBlocked = (): boolean => loading || consolidating || busyKeyRef.current !== null;

  const runAction = (
    actionKey: string,
    task: (() => boolean | void | Promise<boolean | void>) | undefined,
    onSuccess?: () => void,
  ): boolean => {
    if (!task || isActionBlocked()) {
      return false;
    }
    busyKeyRef.current = actionKey;
    let result: boolean | void | Promise<boolean | void>;
    try {
      result = task();
    } catch (error) {
      busyKeyRef.current = null;
      throw error;
    }
    if (isThenable(result)) {
      setBusyKey(actionKey);
      void result
        .then((resolved) => {
          if (resolved !== false) {
            onSuccess?.();
          }
        })
        .catch(() => undefined)
        .finally(() => {
          if (busyKeyRef.current === actionKey) {
            busyKeyRef.current = null;
          }
          setBusyKey((current) => (current === actionKey ? null : current));
        });
    } else {
      busyKeyRef.current = null;
      if (result !== false) {
        onSuccess?.();
      }
    }
    return true;
  };

  const pendingProposals = useMemo(
    () => (snapshot?.pendingProposals ?? []).filter((item) => item.status === 'pending'),
    [snapshot?.pendingProposals],
  );

  const profileFields = snapshot?.profileFields ?? [];

  const profileFieldByKey = useMemo(() => {
    const map = new Map<string, UserProfileFieldView>();
    for (const field of profileFields) {
      map.set(field.fieldKey, field);
    }
    return map;
  }, [profileFields]);

  const softCommitments = useMemo(
    () => (snapshot?.softCommitments ?? []).slice(0, 3),
    [snapshot?.softCommitments],
  );

  const filteredMemories = useMemo(() => {
    const items = (snapshot?.memories ?? []).filter((item) =>
      matchesMemoryFilter(item, searchQuery, statusFilter),
    );
    return [...items].sort((left, right) => Number(right.pinned) - Number(left.pinned));
  }, [snapshot?.memories, searchQuery, statusFilter]);

  const handleResolveProposal = (
    proposal: ProfileRevisionProposalView,
    decision: 'accepted' | 'rejected',
    mode: 'accept' | 'edit' | 'reject',
  ): void => {
    if (!onResolveProposal || isActionBlocked()) {
      return;
    }

    const editedText = (proposalDrafts[proposal.id] ?? proposal.proposedValue).trim();
    if (mode === 'edit' && !editedText) {
      return;
    }

    const request: ProfileResolveProposalRequest =
      mode === 'reject'
        ? {
            proposalId: proposal.id,
            decision: 'rejected',
            cooldownDays: 14,
          }
        : mode === 'edit'
          ? {
              proposalId: proposal.id,
              decision: 'accepted',
              editedValueText: editedText,
            }
          : {
              proposalId: proposal.id,
              decision,
            };

    runAction(`proposal:${proposal.id}`, () => onResolveProposal(request), () => {
      setProposalDrafts((prev) => {
        if (!(proposal.id in prev)) {
          return prev;
        }
        const next = { ...prev };
        delete next[proposal.id];
        return next;
      });
    });
  };

  const handleSaveFieldEdit = (field: UserProfileFieldView): void => {
    if (!editingField || !onUpsertProfile || isActionBlocked()) {
      return;
    }
    const nextValue = editingField.valueText.trim();
    if (!nextValue) {
      return;
    }

    const nextPrivacy = editingField.privacyLevel;
    runAction(
      `profile:${field.fieldKey}`,
      () =>
        onUpsertProfile({
          fieldKey: field.fieldKey,
          category: field.category,
          label: field.label,
          valueText: nextValue,
          privacyLevel: nextPrivacy,
          lock: field.authority === 'user_locked',
        }),
      () => setEditingField(null),
    );
  };

  const handleAddFieldSubmit = (): void => {
    if (!onUpsertProfile || isActionBlocked()) {
      return;
    }
    const label = newProfileDraft.label.trim();
    const valueText = newProfileDraft.valueText.trim();
    if (!label || !valueText) {
      return;
    }

    const fieldKey = buildProfileFieldKey(newProfileDraft.category, label, profileFields);
    const request: ProfileFieldUpsertRequest = {
      fieldKey,
      category: newProfileDraft.category,
      label,
      valueText,
      privacyLevel: newProfileDraft.privacyLevel,
      lock: newProfileDraft.lock,
    };

    runAction(
      `profile:add:${fieldKey}`,
      () => onUpsertProfile(request),
      () => {
        setNewProfileDraft(DEFAULT_NEW_PROFILE_DRAFT);
        setIsAddFormOpen(false);
      },
    );
  };

  const renderHeaderControls = () => (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        flexWrap: 'wrap',
      }}
      data-testid="ai-memory-header-controls"
    >
      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        {incognito ? (
          <DSTag
            color="yellow"
            size="md"
            icon={<FigmaIcon name="eye-off" size={12} />}
            data-testid="ai-memory-incognito-badge"
          >
            无痕模式
          </DSTag>
        ) : null}
      </div>
      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        {onRefresh ? (
          <DSButton
            size="sm"
            intent="solid"
            mode="outlined"
            icon={<FigmaIcon name="refresh" size={13} />}
            disabled={controlsBusy}
            onClick={() => runAction('refresh', onRefresh)}
          >
            刷新
          </DSButton>
        ) : null}
        {onConsolidate ? (
          <DSButton
            size="sm"
            intent="themed"
            mode="outlined"
            loading={consolidating}
            icon={<FigmaIcon name="sparkle" size={13} />}
            disabled={controlsBusy}
            onClick={() => runAction('consolidate', onConsolidate)}
          >
            {consolidating ? '整理中' : '整理沉淀'}
          </DSButton>
        ) : null}
      </div>
    </div>
  );

  const renderIncognitoNotice = () =>
    incognito ? (
      <div
        className="aiwb-candidate-alert aiwb-candidate-alert--warning"
        role="status"
        data-testid="ai-memory-incognito-banner"
        style={{ marginBottom: 0 }}
      >
        <FigmaIcon name="eye-off" size={15} style={{ flexShrink: 0, marginTop: 2 }} />
        <div className="aiwb-candidate-alert__text">
          <span className="aiwb-candidate-alert__title">当前处于无痕对话模式</span>
          <div className="aiwb-candidate-alert__desc">本轮对话不会沉淀或修改你的长期记忆与个人画像。</div>
        </div>
      </div>
    ) : null;

  if (loading && !snapshot) {
    return (
      <div className="aiwb-card-stack" data-testid="ai-profile-memory-panel">
        {renderHeaderControls()}
        {renderIncognitoNotice()}
        <div
          className="aiwb-fieldcard"
          role="status"
          data-testid="ai-memory-loading"
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: 20 }}
        >
          <FigmaIcon name="loader" size={15} spin />
          <span>正在加载个人画像与记忆...</span>
        </div>
      </div>
    );
  }

  if (!snapshot) {
    return (
      <div className="aiwb-card-stack" data-testid="ai-profile-memory-panel">
        {renderHeaderControls()}
        {renderIncognitoNotice()}
        <p className="aiwb-empty" data-testid="ai-memory-empty">
          暂无个人画像与记忆
        </p>
      </div>
    );
  }

  return (
    <div className="aiwb-card-stack" data-testid="ai-profile-memory-panel">
      {renderHeaderControls()}
      {renderIncognitoNotice()}

      {/* Section 1: 待确认的画像更新建议 */}
      <section
        className="aiwb-candidate-section"
        aria-label="待确认的画像更新建议"
        data-testid="ai-memory-section-proposals"
        style={{ marginBottom: 0 }}
      >
        <header className="aiwb-candidate-section__head">
          <span>待确认的画像更新建议</span>
          <span className="aiwb-candidate-section__extra">
            <DSTag color={pendingProposals.length > 0 ? 'yellow' : 'grey'} size="sm">
              {pendingProposals.length}
            </DSTag>
          </span>
        </header>
        <div
          className="aiwb-candidate-section__body"
          style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
        >
          {pendingProposals.length === 0 ? (
            <p className="aiwb-ds-text--secondary" style={{ margin: 0, fontSize: 12.5 }}>
              暂无待确认的画像更新建议
            </p>
          ) : (
            pendingProposals.map((proposal) => {
              const existingField = profileFieldByKey.get(proposal.fieldKey);
              const fieldDisplayLabel = formatProfileFieldLabel(
                proposal.fieldKey,
                existingField?.label,
              );
              const draftValue = proposalDrafts[proposal.id] ?? proposal.proposedValue;

              return (
                <div
                  key={proposal.id}
                  className="aiwb-fieldcard aiwb-fieldcard--highlight"
                  role="group"
                  aria-label={`更新建议 ${fieldDisplayLabel}`}
                  data-field-key={proposal.fieldKey}
                  data-testid={`ai-profile-proposal-${proposal.id}`}
                  style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 11 }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 6,
                      flexWrap: 'wrap',
                    }}
                  >
                    <span style={{ fontWeight: 700, color: 'var(--awb-text-title)' }}>
                      {fieldDisplayLabel}
                    </span>
                    <DSTag size="sm" color="grey">
                      {`依据 ${proposal.evidenceRefs.length} 条`}
                    </DSTag>
                  </div>

                  <div className="aiwb-diff" style={{ fontSize: 12.5 }}>
                    <span className="aiwb-diff__value">{proposal.currentValue ?? '未设置'}</span>
                    <span aria-hidden="true">→</span>
                    <span className="aiwb-diff__value aiwb-diff__value--target">
                      {proposal.proposedValue}
                    </span>
                  </div>

                  <p style={{ margin: 0, fontSize: 12.5, lineHeight: '18px', color: 'var(--awb-text)' }}>
                    {proposal.rationale}
                  </p>

                  <DSInput
                    size="sm"
                    aria-label={`修改建议值 ${fieldDisplayLabel}`}
                    data-testid={`ai-proposal-input-${proposal.id}`}
                    value={draftValue}
                    disabled={controlsBusy}
                    onChange={(event) =>
                      setProposalDrafts((prev) => ({
                        ...prev,
                        [proposal.id]: event.target.value,
                      }))
                    }
                  />

                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <DSButton
                      size="sm"
                      intent="themed"
                      mode="primary"
                      icon={<FigmaIcon name="check" size={12} />}
                      disabled={controlsBusy || !onResolveProposal}
                      onClick={() => handleResolveProposal(proposal, 'accepted', 'accept')}
                    >
                      采纳
                    </DSButton>
                    <DSButton
                      size="sm"
                      intent="themed"
                      mode="outlined"
                      icon={<FigmaIcon name="edit" size={12} />}
                      disabled={controlsBusy || !onResolveProposal || !draftValue.trim()}
                      onClick={() => handleResolveProposal(proposal, 'accepted', 'edit')}
                    >
                      修改后采纳
                    </DSButton>
                    <DSButton
                      size="sm"
                      intent="solid"
                      mode="secondary"
                      icon={<FigmaIcon name="clock" size={12} />}
                      disabled={controlsBusy || !onResolveProposal}
                      onClick={() => handleResolveProposal(proposal, 'rejected', 'reject')}
                    >
                      暂不修改（14天内不再提示）
                    </DSButton>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Section 2: 长期个人画像 */}
      <section
        className="aiwb-candidate-section"
        aria-label="长期个人画像"
        data-testid="ai-memory-section-profile"
        style={{ marginBottom: 0 }}
      >
        <header className="aiwb-candidate-section__head">
          <span>长期个人画像</span>
          <span className="aiwb-candidate-section__extra">
            <DSButton
              size="sm"
              intent="themed"
              mode="outlined"
              icon={<FigmaIcon name="plus" size={12} />}
              disabled={controlsBusy || !onUpsertProfile}
              data-testid="ai-profile-add-toggle"
              onClick={() => setIsAddFormOpen((open) => !open)}
            >
              新增个人偏好
            </DSButton>
          </span>
        </header>
        <div
          className="aiwb-candidate-section__body"
          style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
        >
          {isAddFormOpen ? (
            <div
              className="aiwb-fieldcard"
              role="group"
              aria-label="新增个人偏好表单"
              data-testid="ai-profile-add-form"
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                background: 'var(--awb-surface)',
              }}
            >
              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 6 }}>
                <select
                  aria-label="偏好分类"
                  className="aiwb-select"
                  value={newProfileDraft.category}
                  disabled={controlsBusy}
                  onChange={(event) =>
                    setNewProfileDraft((prev) => ({ ...prev, category: event.target.value }))
                  }
                >
                  {PROFILE_CATEGORY_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="隐私范围"
                  className="aiwb-select"
                  value={newProfileDraft.privacyLevel}
                  disabled={controlsBusy}
                  onChange={(event) =>
                    setNewProfileDraft((prev) => ({
                      ...prev,
                      privacyLevel: event.target.value as PrivacyLevel,
                    }))
                  }
                >
                  {PRIVACY_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
              <DSInput
                size="sm"
                aria-label="偏好名称"
                placeholder="偏好名称，如：午休偏好"
                value={newProfileDraft.label}
                disabled={controlsBusy}
                onChange={(event) =>
                  setNewProfileDraft((prev) => ({ ...prev, label: event.target.value }))
                }
              />
              <DSInput
                size="sm"
                aria-label="偏好内容"
                placeholder="偏好内容，如：午饭后休息 20 分钟"
                value={newProfileDraft.valueText}
                disabled={controlsBusy}
                onChange={(event) =>
                  setNewProfileDraft((prev) => ({ ...prev, valueText: event.target.value }))
                }
              />
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  flexWrap: 'wrap',
                }}
              >
                <DSCheckbox
                  checked={newProfileDraft.lock}
                  disabled={controlsBusy}
                  onChange={(checked) =>
                    setNewProfileDraft((prev) => ({ ...prev, lock: checked }))
                  }
                >
                  <span>锁定</span>
                </DSCheckbox>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <DSButton
                    size="sm"
                    intent="themed"
                    mode="primary"
                    icon={<FigmaIcon name="check" size={12} />}
                    disabled={
                      controlsBusy
                      || !newProfileDraft.label.trim()
                      || !newProfileDraft.valueText.trim()
                    }
                    onClick={handleAddFieldSubmit}
                  >
                    保存偏好
                  </DSButton>
                  <DSButton
                    size="sm"
                    intent="solid"
                    mode="secondary"
                    icon={<FigmaIcon name="close" size={12} />}
                    disabled={controlsBusy}
                    onClick={() => {
                      setIsAddFormOpen(false);
                      setNewProfileDraft(DEFAULT_NEW_PROFILE_DRAFT);
                    }}
                  >
                    取消
                  </DSButton>
                </div>
              </div>
            </div>
          ) : null}

          {profileFields.length === 0 ? (
            <p className="aiwb-ds-text--secondary" style={{ margin: 0, fontSize: 12.5 }}>
              暂无长期个人画像
            </p>
          ) : (
            profileFields.map((field) => {
              const isLocked = field.authority === 'user_locked';
              const isEditing = editingField?.fieldKey === field.fieldKey;
              const authorityMeta = AUTHORITY_META[field.authority];
              const categoryLabel = formatProfileCategoryLabel(field.category);

              return (
                <div
                  key={field.fieldKey}
                  className="aiwb-fieldcard"
                  role="group"
                  aria-label={field.label}
                  data-testid={`ai-profile-field-${field.fieldKey}`}
                  style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 6,
                      flexWrap: 'wrap',
                    }}
                  >
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span className="aiwb-summary-row__group">{categoryLabel}</span>
                      <span style={{ fontWeight: 600, color: 'var(--awb-text-title)' }}>
                        {field.label}
                      </span>
                    </div>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                      <DSTag size="sm" color={authorityMeta.color}>
                        {authorityMeta.label}
                      </DSTag>
                      {field.privacyLevel !== 'standard' ? (
                        <DSTag
                          size="sm"
                          color={field.privacyLevel === 'excluded_from_ai' ? 'red' : 'yellow'}
                        >
                          {PRIVACY_LABELS[field.privacyLevel]}
                        </DSTag>
                      ) : null}
                    </div>
                  </div>

                  {isEditing ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <DSInput
                        size="sm"
                        aria-label={`编辑偏好内容 ${field.label}`}
                        data-testid={`ai-profile-edit-input-${field.fieldKey}`}
                        value={editingField.valueText}
                        disabled={controlsBusy}
                        onChange={(event) =>
                          setEditingField((prev) =>
                            prev ? { ...prev, valueText: event.target.value } : prev,
                          )
                        }
                      />
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 6,
                          flexWrap: 'wrap',
                        }}
                      >
                        <select
                          aria-label={`隐私等级 ${field.label}`}
                          data-testid={`ai-profile-edit-privacy-${field.fieldKey}`}
                          className="aiwb-select"
                          value={editingField.privacyLevel}
                          disabled={controlsBusy}
                          onChange={(event) =>
                            setEditingField((prev) =>
                              prev
                                ? { ...prev, privacyLevel: event.target.value as PrivacyLevel }
                                : prev,
                            )
                          }
                        >
                          {PRIVACY_OPTIONS.map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <DSButton
                            size="sm"
                            intent="themed"
                            mode="primary"
                            icon={<FigmaIcon name="check" size={12} />}
                            disabled={
                              controlsBusy || !onUpsertProfile || !editingField.valueText.trim()
                            }
                            onClick={() => handleSaveFieldEdit(field)}
                          >
                            保存
                          </DSButton>
                          <DSButton
                            size="sm"
                            intent="solid"
                            mode="secondary"
                            icon={<FigmaIcon name="close" size={12} />}
                            disabled={controlsBusy}
                            onClick={() => setEditingField(null)}
                          >
                            取消
                          </DSButton>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        flexWrap: 'wrap',
                      }}
                    >
                      <span
                        style={{
                          flex: '1 1 auto',
                          minWidth: 0,
                          wordBreak: 'break-word',
                          color: 'var(--awb-text)',
                        }}
                      >
                        {field.valueText}
                      </span>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                        <DSButton
                          size="sm"
                          intent={isLocked ? 'themed' : 'solid'}
                          mode={isLocked ? 'secondary' : 'outlined'}
                          icon={
                            isLocked ? (
                              <FigmaIcon name="unlock" size={12} />
                            ) : (
                              <FigmaIcon name="lock" size={12} />
                            )
                          }
                          disabled={controlsBusy || !onSetProfileLock}
                          onClick={() =>
                            runAction(`lock:${field.fieldKey}`, () =>
                              onSetProfileLock?.({
                                fieldKey: field.fieldKey,
                                locked: !isLocked,
                              }),
                            )
                          }
                        >
                          {isLocked ? '解锁' : '锁定'}
                        </DSButton>
                        <DSButton
                          size="sm"
                          intent="solid"
                          mode="outlined"
                          icon={<FigmaIcon name="edit" size={12} />}
                          disabled={controlsBusy || !onUpsertProfile}
                          onClick={() =>
                            setEditingField({
                              fieldKey: field.fieldKey,
                              valueText: field.valueText,
                              privacyLevel: field.privacyLevel,
                            })
                          }
                        >
                          编辑
                        </DSButton>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Section 3: 温和约定 */}
      <section
        className="aiwb-candidate-section"
        aria-label="温和约定"
        data-testid="ai-memory-section-commitments"
        style={{ marginBottom: 0 }}
      >
        <header className="aiwb-candidate-section__head">
          <span>温和约定</span>
          <span className="aiwb-candidate-section__extra">
            <DSTag color="grey" size="sm">
              {softCommitments.length}
            </DSTag>
          </span>
        </header>
        <div
          className="aiwb-candidate-section__body"
          style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
        >
          {softCommitments.length === 0 ? (
            <p className="aiwb-ds-text--secondary" style={{ margin: 0, fontSize: 12.5 }}>
              暂无进行中的温和约定
            </p>
          ) : (
            softCommitments.map((commitment) => {
              const statusMeta = SOFT_COMMITMENT_STATUS_META[commitment.statusLabel];

              return (
                <div
                  key={commitment.memoryId}
                  className="aiwb-fieldcard"
                  role="group"
                  aria-label={commitment.title}
                  data-testid={`ai-soft-commitment-${commitment.memoryId}`}
                  style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 6,
                      flexWrap: 'wrap',
                    }}
                  >
                    <span style={{ fontWeight: 600, color: 'var(--awb-text-title)' }}>
                      {commitment.title}
                    </span>
                    <DSTag size="sm" color={statusMeta.color}>
                      {statusMeta.label}
                    </DSTag>
                  </div>

                  {commitment.content && commitment.content !== commitment.title ? (
                    <p style={{ margin: 0, fontSize: 12.5, lineHeight: '18px', color: 'var(--awb-text)' }}>
                      {commitment.content}
                    </p>
                  ) : null}

                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      flexWrap: 'wrap',
                    }}
                  >
                    <span style={{ fontSize: 12, color: 'var(--awb-text-muted)' }}>
                      {commitment.followUpHint}
                    </span>
                    <DSButton
                      size="sm"
                      intent="themed"
                      mode="secondary"
                      icon={<FigmaIcon name="check-circle" size={12} />}
                      disabled={controlsBusy || !onUpdateMemory}
                      onClick={() =>
                        runAction(`commitment:${commitment.memoryId}`, () =>
                          onUpdateMemory?.({
                            id: commitment.memoryId,
                            status: 'archived',
                          }),
                        )
                      }
                    >
                      已完成 · 归档
                    </DSButton>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Section 4: 记忆库 */}
      <section
        className="aiwb-candidate-section"
        aria-label="记忆库"
        data-testid="ai-memory-section-memories"
        style={{ marginBottom: 0 }}
      >
        <header className="aiwb-candidate-section__head">
          <span>记忆库</span>
          <span className="aiwb-candidate-section__extra">
            <DSTag color="grey" size="sm">
              {filteredMemories.length}
            </DSTag>
          </span>
        </header>
        <div
          className="aiwb-candidate-section__body"
          style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
        >
          <DSInput
            size="sm"
            allowClear
            aria-label="按标题、内容或标签筛选"
            placeholder="按标题、内容或标签筛选"
            prefix={<FigmaIcon name="search" size={13} />}
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            onClear={() => setSearchQuery('')}
          />

          <div
            role="group"
            aria-label="记忆状态筛选"
            style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}
          >
            {MEMORY_FILTER_OPTIONS.map((option) => {
              const selected = statusFilter === option.value;
              return (
                <DSButton
                  key={option.value}
                  size="sm"
                  shape="rounded"
                  intent={selected ? 'themed' : 'solid'}
                  mode={selected ? 'secondary' : 'outlined'}
                  aria-pressed={selected}
                  icon={
                    option.value === 'all' ? (
                      <FigmaIcon name="memory-stack" size={12} />
                    ) : option.value === 'active' ? (
                      <FigmaIcon name="check-circle" size={12} />
                    ) : (
                      <FigmaIcon name="inbox" size={12} />
                    )
                  }
                  onClick={() => setStatusFilter(option.value)}
                >
                  {option.label}
                </DSButton>
              );
            })}
          </div>

          {filteredMemories.length === 0 ? (
            <p className="aiwb-ds-text--secondary" style={{ margin: 0, fontSize: 12.5 }}>
              没有匹配的长期记忆
            </p>
          ) : (
            filteredMemories.map((memory) => {
              const statusMeta = MEMORY_STATUS_LABELS[memory.status];
              const provenanceExcerpts = memory.provenance.filter(
                (item) => typeof item.sourceExcerpt === 'string' && item.sourceExcerpt.trim().length > 0,
              );
              const isConfirmingForget = confirmingForgetId === memory.id;

              return (
                <div
                  key={memory.id}
                  className="aiwb-fieldcard"
                  role="group"
                  aria-label={memory.title}
                  data-testid={`ai-memory-item-${memory.id}`}
                  style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 6,
                      flexWrap: 'wrap',
                    }}
                  >
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      {memory.pinned ? (
                        <DSTag size="sm" color="purple" icon={<PinIcon size={12} />}>
                          已置顶
                        </DSTag>
                      ) : null}
                      <span style={{ fontWeight: 600, color: 'var(--awb-text-title)' }}>
                        {memory.title}
                      </span>
                    </div>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                      <DSTag size="sm" color={statusMeta.color}>
                        {statusMeta.label}
                      </DSTag>
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 3,
                          fontSize: 12,
                          fontVariantNumeric: 'tabular-nums',
                          color: 'var(--awb-text-faint)',
                        }}
                      >
                        <FigmaIcon name="calendar" size={12} />
                        <span>{formatDisplayDate(memory.validFrom)}</span>
                      </span>
                    </div>
                  </div>

                  <p
                    style={{
                      margin: 0,
                      fontSize: 13,
                      lineHeight: '19px',
                      color: 'var(--awb-text)',
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                    }}
                  >
                    {memory.content}
                  </p>

                  {memory.tags.length > 0 ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                      {memory.tags.map((tag) => (
                        <DSTag key={tag} size="sm" color="grey">
                          {tag}
                        </DSTag>
                      ))}
                    </div>
                  ) : null}

                  {provenanceExcerpts.length > 0 ? (
                    <div
                      style={{
                        borderLeft: '2px solid var(--awb-border-strong)',
                        paddingLeft: 8,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 4,
                      }}
                    >
                      {provenanceExcerpts.map((prov) => (
                        <p
                          key={prov.id}
                          style={{
                            margin: 0,
                            fontSize: 12,
                            lineHeight: '17px',
                            color: 'var(--awb-text-muted)',
                            whiteSpace: 'pre-wrap',
                          }}
                        >
                          {`出处${prov.sourceDate ? `（${formatDisplayDate(prov.sourceDate)}）` : ''}：${prov.sourceExcerpt}`}
                        </p>
                      ))}
                    </div>
                  ) : null}

                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 6,
                      flexWrap: 'wrap',
                    }}
                  >
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <DSButton
                        size="sm"
                        intent={memory.pinned ? 'themed' : 'solid'}
                        mode={memory.pinned ? 'secondary' : 'outlined'}
                        icon={
                          memory.pinned ? (
                            <PinOffIcon size={12} />
                          ) : (
                            <PinIcon size={12} />
                          )
                        }
                        disabled={controlsBusy || !onUpdateMemory}
                        onClick={() =>
                          runAction(`pin:${memory.id}`, () =>
                            onUpdateMemory?.({
                              id: memory.id,
                              pinned: !memory.pinned,
                            }),
                          )
                        }
                      >
                        {memory.pinned ? '取消置顶' : '置顶'}
                      </DSButton>

                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <ShieldIcon size={12} style={{ color: 'var(--awb-text-muted)' }} />
                        <select
                          aria-label={`记忆隐私 ${memory.title}`}
                          data-testid={`ai-memory-privacy-${memory.id}`}
                          className="aiwb-select"
                          value={memory.privacyLevel}
                          disabled={controlsBusy || !onUpdateMemory}
                          onChange={(event) => {
                            const nextLevel = event.target.value as PrivacyLevel;
                            runAction(`privacy:${memory.id}`, () =>
                              onUpdateMemory?.({
                                id: memory.id,
                                privacyLevel: nextLevel,
                              }),
                            );
                          }}
                        >
                          {PRIVACY_OPTIONS.map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {!isConfirmingForget ? (
                      <DSButton
                        size="sm"
                        intent="danger"
                        mode="outlined"
                        icon={<FigmaIcon name="trash" size={12} />}
                        disabled={controlsBusy || !onForgetMemory}
                        onClick={() => setConfirmingForgetId(memory.id)}
                      >
                        遗忘
                      </DSButton>
                    ) : null}
                  </div>

                  {isConfirmingForget ? (
                    <div
                      data-testid={`ai-memory-forget-confirm-${memory.id}`}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'flex-end',
                        gap: 6,
                        flexWrap: 'wrap',
                        paddingTop: 4,
                        borderTop: '1px solid var(--awb-divider)',
                      }}
                    >
                      <DSButton
                        size="sm"
                        intent="danger"
                        mode="primary"
                        icon={<FigmaIcon name="trash" size={12} />}
                        disabled={controlsBusy || !onForgetMemory}
                        onClick={() => {
                          runAction(
                            `forget:${memory.id}`,
                            () => onForgetMemory?.({ id: memory.id }),
                            () => setConfirmingForgetId(null),
                          );
                        }}
                      >
                        确认彻底遗忘
                      </DSButton>
                      <DSButton
                        size="sm"
                        intent="solid"
                        mode="secondary"
                        icon={<FigmaIcon name="close" size={12} />}
                        disabled={controlsBusy}
                        onClick={() => setConfirmingForgetId(null)}
                      >
                        取消
                      </DSButton>
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
});
