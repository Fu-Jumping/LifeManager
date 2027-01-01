import { memo, useDeferredValue, useEffect, useMemo, useRef, useState, type SelectHTMLAttributes } from 'react';
import { DSButton, DSCheckbox, DSInput, DSSwitch, DSTextarea, FigmaIcon } from '../design-system';
import { ChevronDownIcon, CloseIcon, PenLineIcon, PinIcon, PinOffIcon, ShieldIcon, UndoIcon, UserIcon } from './aiWorkbenchIcons';
import {
  formatProfileCategoryLabel,
  formatProfileFieldLabel,
  PROFILE_FIELD_LABELS,
} from '../../shared/ai/userFacingCopy';
import { formatLocalDateFromIso } from '../../utils/logicalDate';
import { stripMarkdownToPlainText } from '../../utils/markdownPlainText';
import type {
  AgentMemoryCenterSnapshot,
  MemoryForgetResult,
  MemoryItemForgetRequest,
  MemoryItemRestoreRequest,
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
  /** 一天开始时刻（0-12），用于按逻辑日换算凌晨记忆与出处日期。 */
  dayStartHour?: number;
  onRefresh?: () => void | Promise<void>;
  onConsolidate?: () => void | Promise<void>;
  consolidating?: boolean;
  onResolveProposal?: (req: ProfileResolveProposalRequest) => boolean | void | Promise<boolean | void>;
  onUpsertProfile?: (req: ProfileFieldUpsertRequest) => boolean | void | Promise<boolean | void>;
  onSetProfileLock?: (req: ProfileSetLockRequest) => boolean | void | Promise<boolean | void>;
  onUpdateMemory?: (req: MemoryItemUpdateRequest) => boolean | void | Promise<boolean | void>;
  onForgetMemory?: (req: MemoryItemForgetRequest) => boolean | MemoryForgetResult | void | Promise<boolean | MemoryForgetResult | void>;
  onRestoreMemory?: (req: MemoryItemRestoreRequest) => boolean | void | Promise<boolean | void>;
}

interface EditingMemoryDraft {
  id: string;
  title: string;
  content: string;
}

const MAX_FORGOTTEN_UNDO_STACK = 5;

interface ForgottenMemoryUndoState {
  id: string;
  title: string;
  deletedAt?: string;
  previousStatus?: MemoryStatus;
  previousInvalidAt?: string | null;
}

type MemoryPanelTab = 'profile' | 'memories' | 'commitments';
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

const AUTHORITY_LABELS: Record<ProfileAuthority, string> = {
  user_locked: '已锁定 · 仅你可改',
  user_edited: '你已编辑',
  ai_inferred: 'AI 自动整理',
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
  { label: string; tone: 'neutral' | 'accent' | 'warn' }
> = {
  active: { label: '进行中', tone: 'neutral' },
  recently_met: { label: '近期已达成', tone: 'accent' },
  gentle_nudge: { label: '温和提醒', tone: 'warn' },
  due_soon: { label: '临近目标期', tone: 'warn' },
};

const MEMORY_STATUS_LABELS: Record<MemoryStatus, { label: string; tone: 'accent' | 'neutral' | 'danger' }> = {
  active: { label: '活跃', tone: 'accent' },
  archived: { label: '已归档', tone: 'neutral' },
  invalidated: { label: '已失效', tone: 'danger' },
};

const MEMORY_FILTER_OPTIONS: ReadonlyArray<{ value: MemoryStatusFilter; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'active', label: '活跃' },
  { value: 'archived', label: '已归档' },
];

const MEMORIES_PAGE_SIZE = 40;

const formatDisplayDate = (isoOrDate: string, dayStartHour?: number): string => {
  const trimmed = isoOrDate.trim();
  const localDate = formatLocalDateFromIso(trimmed, dayStartHour);
  if (localDate) {
    return localDate;
  }
  return trimmed;
};

const isReservedProfileFieldKey = (key: string): boolean =>
  Object.prototype.hasOwnProperty.call(PROFILE_FIELD_LABELS, key);

const buildProfileFieldKey = (
  category: string,
  label: string,
  existingFields: readonly UserProfileFieldView[],
): string => {
  const existingKeys = new Set(existingFields.map((item) => item.fieldKey));
  const trimmedLabel = label.trim();
  const isPureAsciiLabel = /^[\x20-\x7e]+$/.test(trimmedLabel);
  const asciiSlug = isPureAsciiLabel
    ? trimmedLabel
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
    : '';

  let baseKey = asciiSlug && !isReservedProfileFieldKey(asciiSlug) ? asciiSlug : '';
  if (!baseKey) {
    let hash = 2166136261;
    const raw = `${category}:${trimmedLabel}`;
    for (let i = 0; i < raw.length; i += 1) {
      hash ^= raw.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    baseKey = `custom_${category}_${(hash >>> 0).toString(16)}`;
  }

  let candidate = baseKey;
  let suffix = 2;
  while (existingKeys.has(candidate) || isReservedProfileFieldKey(candidate)) {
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

interface MemorySelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  compact?: boolean;
  subtle?: boolean;
  'data-testid'?: string;
}

const MemorySelect = ({
  compact = false,
  subtle = false,
  className,
  children,
  ...rest
}: MemorySelectProps) => (
  <span
    className={[
      'aiwb-mem-select-wrap',
      compact ? 'aiwb-mem-select-wrap--compact' : '',
      subtle ? 'aiwb-mem-select-wrap--subtle' : '',
    ]
      .filter(Boolean)
      .join(' ')}
  >
    <select
      {...rest}
      className={`aiwb-mem-select${className ? ` ${className}` : ''}`}
    >
      {children}
    </select>
    <span className="aiwb-mem-select-chevron" aria-hidden="true">
      <ChevronDownIcon size={12} strokeWidth={2} />
    </span>
  </span>
);

export const ProfileAndMemoryPanel = memo(function ProfileAndMemoryPanel({
  snapshot,
  loading = false,
  incognito = false,
  dayStartHour,
  onRefresh,
  onConsolidate,
  consolidating = false,
  onResolveProposal,
  onUpsertProfile,
  onSetProfileLock,
  onUpdateMemory,
  onForgetMemory,
  onRestoreMemory,
}: ProfileAndMemoryPanelProps) {
  const [activeTab, setActiveTab] = useState<MemoryPanelTab>('profile');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const busyKeyRef = useRef<string | null>(null);
  const [proposalDrafts, setProposalDrafts] = useState<Record<string, string>>({});
  const [editingField, setEditingField] = useState<EditingProfileDraft | null>(null);
  const [isAddFormOpen, setIsAddFormOpen] = useState(false);
  const [newProfileDraft, setNewProfileDraft] = useState<NewProfileDraft>(DEFAULT_NEW_PROFILE_DRAFT);
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [statusFilter, setStatusFilter] = useState<MemoryStatusFilter>('all');
  const [showDisabled, setShowDisabled] = useState(true);
  const [visibleMemoryLimit, setVisibleMemoryLimit] = useState(MEMORIES_PAGE_SIZE);
  const [showAllCommitments, setShowAllCommitments] = useState(false);
  const [editingMemory, setEditingMemory] = useState<EditingMemoryDraft | null>(null);
  const [confirmingForgetId, setConfirmingForgetId] = useState<string | null>(null);
  const [confirmingReenableId, setConfirmingReenableId] = useState<string | null>(null);
  const [forgottenUndoStack, setForgottenUndoStack] = useState<ForgottenMemoryUndoState[]>([]);

  useEffect(() => {
    setVisibleMemoryLimit(MEMORIES_PAGE_SIZE);
  }, [deferredSearchQuery, showDisabled, statusFilter]);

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

  const profileFields = useMemo(
    () => snapshot?.profileFields ?? [],
    [snapshot?.profileFields],
  );

  const profileFieldByKey = useMemo(() => {
    const map = new Map<string, UserProfileFieldView>();
    for (const field of profileFields) {
      map.set(field.fieldKey, field);
    }
    return map;
  }, [profileFields]);

  const allSoftCommitments = useMemo(
    () => snapshot?.softCommitments ?? [],
    [snapshot?.softCommitments],
  );

  const visibleSoftCommitments = useMemo(
    () => (showAllCommitments ? allSoftCommitments : allSoftCommitments.slice(0, 3)),
    [allSoftCommitments, showAllCommitments],
  );

  const allMemoriesCount = snapshot?.memories?.length ?? 0;

  const filteredMemories = useMemo(() => {
    const items = (snapshot?.memories ?? []).filter((item) => {
      if (!showDisabled && statusFilter === 'all' && item.status !== 'active') {
        return false;
      }
      return matchesMemoryFilter(item, deferredSearchQuery, statusFilter);
    });
    return [...items].sort((left, right) => Number(right.pinned) - Number(left.pinned));
  }, [snapshot?.memories, deferredSearchQuery, showDisabled, statusFilter]);

  const visibleMemories = useMemo(
    () => filteredMemories.slice(0, visibleMemoryLimit),
    [filteredMemories, visibleMemoryLimit],
  );
  const remainingMemories = Math.max(0, filteredMemories.length - visibleMemories.length);

  const handleResolveProposal = (
    proposal: ProfileRevisionProposalView,
    decision: 'accepted' | 'rejected',
    mode: 'accept' | 'edit' | 'reject',
  ): void => {
    if (!onResolveProposal || isActionBlocked()) {
      return;
    }

    const editedText = (proposalDrafts[proposal.id] ?? proposal.proposedValue).trim();
    const hasDraftEdit = proposal.id in proposalDrafts
      && editedText !== proposal.proposedValue.trim();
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
        : mode === 'edit' || (mode === 'accept' && hasDraftEdit && Boolean(editedText))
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
          label: formatProfileFieldLabel(field.fieldKey, field.label),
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

  const renderTopBar = (showTabs: boolean) => (
    <div className="aiwb-mem-bar" data-testid="ai-memory-header-controls">
      {showTabs ? (
        <div className="aiwb-mem-tabs" role="tablist" aria-label="记忆与画像分区">
          <button
            type="button"
            role="tab"
            id="ai-memory-tab-profile"
            aria-selected={activeTab === 'profile'}
            data-testid="ai-memory-tab-profile"
            className={`aiwb-mem-tab${activeTab === 'profile' ? ' is-active' : ''}`}
            onClick={() => setActiveTab('profile')}
          >
            <span>个人画像</span>
            {profileFields.length > 0 ? (
              <span className="aiwb-mem-tab__count">{profileFields.length}</span>
            ) : null}
            {pendingProposals.length > 0 ? (
              <span
                className="aiwb-mem-tab__dot"
                title={`有 ${pendingProposals.length} 条待确认更新`}
                aria-hidden="true"
              />
            ) : null}
          </button>

          <button
            type="button"
            role="tab"
            id="ai-memory-tab-memories"
            aria-selected={activeTab === 'memories'}
            data-testid="ai-memory-tab-memories"
            className={`aiwb-mem-tab${activeTab === 'memories' ? ' is-active' : ''}`}
            onClick={() => setActiveTab('memories')}
          >
            <span>记忆库</span>
            {allMemoriesCount > 0 ? (
              <span className="aiwb-mem-tab__count">{allMemoriesCount}</span>
            ) : null}
          </button>

          <button
            type="button"
            role="tab"
            id="ai-memory-tab-commitments"
            aria-selected={activeTab === 'commitments'}
            data-testid="ai-memory-tab-commitments"
            className={`aiwb-mem-tab${activeTab === 'commitments' ? ' is-active' : ''}`}
            onClick={() => setActiveTab('commitments')}
          >
            <span>温和约定</span>
            {allSoftCommitments.length > 0 ? (
              <span className="aiwb-mem-tab__count">{allSoftCommitments.length}</span>
            ) : null}
          </button>
        </div>
      ) : (
        <div className="aiwb-mem-bar__spacer" />
      )}

      <div className="aiwb-mem-bar__actions">
        {incognito ? (
          <span
            className="aiwb-mem-incognito-pill"
            data-testid="ai-memory-incognito-badge"
          >
            <FigmaIcon name="eye-off" size={12} />
            <span>无痕模式</span>
          </span>
        ) : null}
        {onRefresh ? (
          <DSButton
            size="sm"
            intent="solid"
            mode="secondary"
            className="aiwb-mem-btn aiwb-mem-btn--ghost"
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
            mode="secondary"
            className="aiwb-mem-btn aiwb-mem-btn--soft-accent"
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
        className="aiwb-mem-notice"
        role="status"
        data-testid="ai-memory-incognito-banner"
      >
        <FigmaIcon name="eye-off" size={14} className="aiwb-mem-notice__icon" />
        <span className="aiwb-mem-notice__text">
          当前处于无痕对话模式，本轮对话不会沉淀或修改你的长期记忆与个人画像。
        </span>
      </div>
    ) : null;

  if (loading && !snapshot) {
    return (
      <div className="aiwb-memory-panel" data-testid="ai-profile-memory-panel">
        {renderTopBar(false)}
        {renderIncognitoNotice()}
        <div className="aiwb-mem-empty" role="status" data-testid="ai-memory-loading">
          <FigmaIcon name="loader" size={18} spin />
          <span className="aiwb-mem-empty__title">正在加载个人画像与记忆…</span>
        </div>
      </div>
    );
  }

  if (!snapshot) {
    return (
      <div className="aiwb-memory-panel" data-testid="ai-profile-memory-panel">
        {renderTopBar(false)}
        {renderIncognitoNotice()}
        <div className="aiwb-mem-empty" data-testid="ai-memory-empty">
          <span className="aiwb-mem-empty__icon" aria-hidden="true">
            <UserIcon size={22} strokeWidth={1.6} />
          </span>
          <p className="aiwb-mem-empty__title">暂无个人画像与记忆</p>
        </div>
      </div>
    );
  }

  const showMemoriesToolbar =
    allMemoriesCount > 0 || searchQuery.trim().length > 0 || statusFilter !== 'all';

  return (
    <div className="aiwb-memory-panel" data-testid="ai-profile-memory-panel">
      {renderTopBar(true)}
      {renderIncognitoNotice()}

      <div className="aiwb-mem-stage">
        {/* Tab 1: 个人画像（含待确认更新建议） */}
        {activeTab === 'profile' ? (
          <div role="tabpanel" aria-labelledby="ai-memory-tab-profile" className="aiwb-mem-pane">
            {pendingProposals.length > 0 ? (
              <section
                className="aiwb-mem-proposals"
                aria-label="待确认的画像更新建议"
                data-testid="ai-memory-section-proposals"
              >
                <div className="aiwb-mem-proposals__head">
                  <span className="aiwb-mem-proposals__label">
                    {`待确认更新 · ${pendingProposals.length}`}
                  </span>
                </div>
                <div className="aiwb-mem-proposals__list">
                  {pendingProposals.map((proposal) => {
                    const existingField = profileFieldByKey.get(proposal.fieldKey);
                    const fieldDisplayLabel = formatProfileFieldLabel(
                      proposal.fieldKey,
                      existingField?.label,
                    );
                    const draftValue = proposalDrafts[proposal.id] ?? proposal.proposedValue;

                    return (
                      <div
                        key={proposal.id}
                        className="aiwb-mem-proposal"
                        role="group"
                        aria-label={`更新建议 ${fieldDisplayLabel}`}
                        data-field-key={proposal.fieldKey}
                        data-testid={`ai-profile-proposal-${proposal.id}`}
                      >
                        <div className="aiwb-mem-proposal__top">
                          <span className="aiwb-mem-proposal__title">{fieldDisplayLabel}</span>
                          <span className="aiwb-mem-meta-plain">
                            {`依据 ${proposal.evidenceRefs.length} 条`}
                          </span>
                        </div>

                        <div className="aiwb-mem-diff">
                          <span className="aiwb-mem-diff__from">
                            {proposal.currentValue ?? '未设置'}
                          </span>
                          <span className="aiwb-mem-diff__arrow" aria-hidden="true">→</span>
                          <span className="aiwb-mem-diff__to">{proposal.proposedValue}</span>
                        </div>

                        <p className="aiwb-mem-proposal__rationale">{proposal.rationale}</p>

                        <DSInput
                          size="sm"
                          aria-label={`修改建议值 ${fieldDisplayLabel}`}
                          data-testid={`ai-proposal-input-${proposal.id}`}
                          wrapperClassName="aiwb-mem-input"
                          value={draftValue}
                          disabled={controlsBusy}
                          onChange={(event) =>
                            setProposalDrafts((prev) => ({
                              ...prev,
                              [proposal.id]: event.target.value,
                            }))
                          }
                        />

                        <div className="aiwb-mem-proposal__actions">
                          <DSButton
                            size="sm"
                            intent="themed"
                            mode="primary"
                            className="aiwb-mem-btn aiwb-mem-btn--primary"
                            icon={<FigmaIcon name="check" size={12} />}
                            disabled={controlsBusy || !onResolveProposal}
                            onClick={() => handleResolveProposal(proposal, 'accepted', 'accept')}
                          >
                            采纳
                          </DSButton>
                          <DSButton
                            size="sm"
                            intent="solid"
                            mode="secondary"
                            className="aiwb-mem-btn aiwb-mem-btn--surface"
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
                            className="aiwb-mem-btn aiwb-mem-btn--ghost aiwb-mem-btn--push-right"
                            icon={<FigmaIcon name="clock" size={12} />}
                            disabled={controlsBusy || !onResolveProposal}
                            onClick={() => handleResolveProposal(proposal, 'rejected', 'reject')}
                          >
                            暂不修改（14天内不再提示）
                          </DSButton>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ) : null}

            <section
              className="aiwb-mem-list-section"
              aria-label="长期个人画像"
              data-testid="ai-memory-section-profile"
            >
              {profileFields.length > 0 || isAddFormOpen ? (
                <div className="aiwb-mem-subbar">
                  <DSButton
                    size="sm"
                    intent="themed"
                    mode="secondary"
                    className="aiwb-mem-btn aiwb-mem-btn--soft-accent"
                    icon={<FigmaIcon name="plus" size={12} />}
                    disabled={controlsBusy || !onUpsertProfile}
                    data-testid="ai-profile-add-toggle"
                    onClick={() => setIsAddFormOpen((open) => !open)}
                  >
                    新增个人偏好
                  </DSButton>
                </div>
              ) : null}

              {isAddFormOpen ? (
                <div
                  className="aiwb-mem-editor-card"
                  role="group"
                  aria-label="新增个人偏好表单"
                  data-testid="ai-profile-add-form"
                >
                  <div className="aiwb-mem-form-grid">
                    <MemorySelect
                      aria-label="偏好分类"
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
                    </MemorySelect>
                    <MemorySelect
                      aria-label="隐私范围"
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
                    </MemorySelect>
                  </div>
                  <div className="aiwb-mem-form-grid">
                    <DSInput
                      size="sm"
                      aria-label="偏好名称"
                      placeholder="偏好名称，如：午休偏好"
                      wrapperClassName="aiwb-mem-input"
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
                      wrapperClassName="aiwb-mem-input"
                      value={newProfileDraft.valueText}
                      disabled={controlsBusy}
                      onChange={(event) =>
                        setNewProfileDraft((prev) => ({ ...prev, valueText: event.target.value }))
                      }
                    />
                  </div>
                  <div className="aiwb-mem-form-foot">
                    <DSCheckbox
                      checked={newProfileDraft.lock}
                      disabled={controlsBusy}
                      onChange={(checked) =>
                        setNewProfileDraft((prev) => ({ ...prev, lock: checked }))
                      }
                    >
                      <span>锁定</span>
                    </DSCheckbox>
                    <div className="aiwb-mem-actions">
                      <DSButton
                        size="sm"
                        intent="solid"
                        mode="secondary"
                        className="aiwb-mem-btn aiwb-mem-btn--ghost"
                        icon={<FigmaIcon name="close" size={12} />}
                        disabled={controlsBusy}
                        onClick={() => {
                          setIsAddFormOpen(false);
                          setNewProfileDraft(DEFAULT_NEW_PROFILE_DRAFT);
                        }}
                      >
                        取消
                      </DSButton>
                      <DSButton
                        size="sm"
                        intent="themed"
                        mode="primary"
                        className="aiwb-mem-btn aiwb-mem-btn--primary"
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
                    </div>
                  </div>
                </div>
              ) : null}

              {profileFields.length === 0 ? (
                !isAddFormOpen ? (
                  <div className="aiwb-mem-empty">
                    <span className="aiwb-mem-empty__icon" aria-hidden="true">
                      <UserIcon size={22} strokeWidth={1.6} />
                    </span>
                    <p className="aiwb-mem-empty__title">暂无长期个人画像</p>
                    <DSButton
                      size="sm"
                      intent="themed"
                      mode="secondary"
                      className="aiwb-mem-btn aiwb-mem-btn--soft-accent"
                      icon={<FigmaIcon name="plus" size={12} />}
                      disabled={controlsBusy || !onUpsertProfile}
                      data-testid="ai-profile-add-toggle"
                      onClick={() => setIsAddFormOpen(true)}
                    >
                      新增个人偏好
                    </DSButton>
                  </div>
                ) : null
              ) : (
                <div className="aiwb-mem-rows">
                  {profileFields.map((field) => {
                    const isLocked = field.authority === 'user_locked';
                    const isEditing = editingField?.fieldKey === field.fieldKey;
                    const categoryLabel = formatProfileCategoryLabel(field.category);
                    const fieldDisplayLabel = formatProfileFieldLabel(field.fieldKey, field.label);

                    return (
                      <div
                        key={field.fieldKey}
                        className={`aiwb-mem-row${isEditing ? ' aiwb-mem-row--editing' : ''}`}
                        role="group"
                        aria-label={fieldDisplayLabel}
                        data-testid={`ai-profile-field-${field.fieldKey}`}
                      >
                        {isEditing ? (
                          <div className="aiwb-mem-edit-stack">
                            <div className="aiwb-mem-row__head">
                              <span className="aiwb-mem-row__title">{fieldDisplayLabel}</span>
                              {categoryLabel !== fieldDisplayLabel ? (
                                <>
                                  <span className="aiwb-mem-meta-sep" aria-hidden="true">·</span>
                                  <span className="aiwb-mem-meta-plain">{categoryLabel}</span>
                                </>
                              ) : null}
                            </div>
                            <DSInput
                              size="sm"
                              aria-label={`编辑偏好内容 ${fieldDisplayLabel}`}
                              data-testid={`ai-profile-edit-input-${field.fieldKey}`}
                              wrapperClassName="aiwb-mem-input"
                              value={editingField.valueText}
                              disabled={controlsBusy}
                              onChange={(event) =>
                                setEditingField((prev) =>
                                  prev ? { ...prev, valueText: event.target.value } : prev,
                                )
                              }
                            />
                            <div className="aiwb-mem-form-foot">
                              <MemorySelect
                                compact
                                aria-label={`隐私等级 ${fieldDisplayLabel}`}
                                data-testid={`ai-profile-edit-privacy-${field.fieldKey}`}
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
                              </MemorySelect>
                              <div className="aiwb-mem-actions">
                                <DSButton
                                  size="sm"
                                  intent="solid"
                                  mode="secondary"
                                  className="aiwb-mem-btn aiwb-mem-btn--ghost"
                                  icon={<FigmaIcon name="close" size={12} />}
                                  disabled={controlsBusy}
                                  onClick={() => setEditingField(null)}
                                >
                                  取消
                                </DSButton>
                                <DSButton
                                  size="sm"
                                  intent="themed"
                                  mode="primary"
                                  className="aiwb-mem-btn aiwb-mem-btn--primary"
                                  icon={<FigmaIcon name="check" size={12} />}
                                  disabled={
                                    controlsBusy || !onUpsertProfile || !editingField.valueText.trim()
                                  }
                                  onClick={() => handleSaveFieldEdit(field)}
                                >
                                  保存
                                </DSButton>
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div className="aiwb-mem-row__split">
                            <div className="aiwb-mem-row__main">
                              <div className="aiwb-mem-row__head">
                                <span className="aiwb-mem-row__title">{fieldDisplayLabel}</span>
                                {categoryLabel !== fieldDisplayLabel ? (
                                  <>
                                    <span className="aiwb-mem-meta-sep" aria-hidden="true">·</span>
                                    <span className="aiwb-mem-meta-plain">{categoryLabel}</span>
                                  </>
                                ) : null}
                                <span className="aiwb-mem-meta-sep" aria-hidden="true">·</span>
                                <span
                                  className={`aiwb-mem-meta-plain${isLocked ? ' aiwb-mem-meta-plain--accent' : ''}`}
                                >
                                  {AUTHORITY_LABELS[field.authority]}
                                </span>
                                {field.privacyLevel !== 'standard' ? (
                                  <>
                                    <span className="aiwb-mem-meta-sep" aria-hidden="true">·</span>
                                    <span
                                      className={`aiwb-mem-meta-plain${
                                        field.privacyLevel === 'excluded_from_ai'
                                          ? ' aiwb-mem-meta-plain--danger'
                                          : ' aiwb-mem-meta-plain--warn'
                                      }`}
                                    >
                                      {PRIVACY_LABELS[field.privacyLevel]}
                                    </span>
                                  </>
                                ) : null}
                              </div>
                              <p className="aiwb-mem-row__body">{field.valueText}</p>
                            </div>
                            <div className="aiwb-mem-row__actions">
                              <DSButton
                                size="sm"
                                intent="solid"
                                mode="secondary"
                                className="aiwb-mem-btn aiwb-mem-btn--ghost"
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
                                mode="secondary"
                                className="aiwb-mem-btn aiwb-mem-btn--ghost"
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
                  })}
                </div>
              )}
            </section>
          </div>
        ) : null}

        {/* Tab 2: 记忆库 */}
        {activeTab === 'memories' ? (
          <section
            role="tabpanel"
            aria-labelledby="ai-memory-tab-memories"
            className="aiwb-mem-pane"
            aria-label="记忆库"
            data-testid="ai-memory-section-memories"
          >
            {showMemoriesToolbar ? (
              <div className="aiwb-mem-toolbar">
                <DSInput
                  size="sm"
                  allowClear
                  aria-label="按标题、内容或标签筛选"
                  placeholder="搜索记忆或标签"
                  prefix={<FigmaIcon name="search" size={13} />}
                  wrapperClassName="aiwb-mem-search"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  onClear={() => setSearchQuery('')}
                />

                <div className="aiwb-mem-seg" role="group" aria-label="记忆状态筛选">
                  {MEMORY_FILTER_OPTIONS.map((option) => {
                    const selected = statusFilter === option.value;
                    return (
                      <DSButton
                        key={option.value}
                        size="sm"
                        shape="rounded"
                        intent="solid"
                        mode="secondary"
                        className={`aiwb-mem-seg__btn${selected ? ' is-active' : ''}`}
                        aria-pressed={selected}
                        onClick={() => setStatusFilter(option.value)}
                      >
                        {option.label}
                      </DSButton>
                    );
                  })}
                </div>
                {statusFilter === 'all' ? (
                  <div className="aiwb-mem-disabled-toggle">
                    <span className="aiwb-mem-disabled-toggle__label">显示已停用</span>
                    <DSSwitch
                      checked={showDisabled}
                      aria-label="显示已停用记忆"
                      data-testid="ai-memory-show-disabled-switch"
                      onChange={setShowDisabled}
                    />
                  </div>
                ) : null}
              </div>
            ) : null}

            {filteredMemories.length === 0 ? (
              <div className="aiwb-mem-empty">
                <span className="aiwb-mem-empty__icon" aria-hidden="true">
                  <FigmaIcon name="memory-stack" size={22} />
                </span>
                <p className="aiwb-mem-empty__title">
                  {allMemoriesCount === 0 ? '暂无长期记忆' : '没有匹配的长期记忆'}
                </p>
              </div>
            ) : (
              <div className="aiwb-mem-rows">
                {visibleMemories.map((memory) => {
                  const statusMeta = MEMORY_STATUS_LABELS[memory.status];
                  const provenanceExcerpts = memory.provenance.filter(
                    (item) => typeof item.sourceExcerpt === 'string' && item.sourceExcerpt.trim().length > 0,
                  );
                  const isConfirmingForget = confirmingForgetId === memory.id;
                  const isConfirmingReenable = confirmingReenableId === memory.id;
                  const isEditingThisMemory = editingMemory?.id === memory.id;
                  const isMemoryEnabled = memory.status === 'active';

                  return (
                    <div
                      key={memory.id}
                      className={`aiwb-mem-row${isMemoryEnabled ? '' : ' is-disabled'}`}
                      role="group"
                      aria-label={memory.title}
                      data-testid={`ai-memory-item-${memory.id}`}
                    >
                      <div className="aiwb-mem-row__top">
                        <div className="aiwb-mem-row__head">
                          {memory.pinned ? (
                            <span className="aiwb-mem-pin-mark" title="已置顶">
                              <PinIcon size={12} />
                              <span>已置顶</span>
                            </span>
                          ) : null}
                          <span className="aiwb-mem-row__title">{stripMarkdownToPlainText(memory.title) || memory.title}</span>
                        </div>
                        <div className="aiwb-mem-row__right-meta">
                          <span className="aiwb-mem-enable-toggle">
                            <DSSwitch
                              checked={isMemoryEnabled}
                              disabled={controlsBusy || !onUpdateMemory}
                              aria-label={`${isMemoryEnabled ? '停用' : '启用'}记忆 ${memory.title}`}
                              data-testid={`ai-memory-enable-${memory.id}`}
                              onChange={(checked) => {
                                if (checked && memory.status === 'invalidated') {
                                  setConfirmingReenableId(memory.id);
                                  return;
                                }
                                setConfirmingReenableId((current) =>
                                  current === memory.id ? null : current,
                                );
                                runAction(`status:${memory.id}`, () =>
                                  onUpdateMemory?.({
                                    id: memory.id,
                                    status: checked ? 'active' : 'archived',
                                  }),
                                );
                              }}
                            />
                          </span>
                          <span className="aiwb-mem-status">
                            <span
                              className={`aiwb-mem-status__dot aiwb-mem-status__dot--${statusMeta.tone}`}
                              aria-hidden="true"
                            />
                            <span>{statusMeta.label}</span>
                          </span>
                          <span className="aiwb-mem-meta-sep" aria-hidden="true">·</span>
                          <span className="aiwb-mem-date">
                            {formatDisplayDate(memory.validFrom, dayStartHour)}
                          </span>
                        </div>
                      </div>

                      {isEditingThisMemory && editingMemory ? (
                        <div className="aiwb-mem-edit-form" data-testid={`ai-memory-edit-form-${memory.id}`}>
                          <DSInput
                            size="sm"
                            aria-label="记忆标题"
                            placeholder="记忆标题"
                            value={editingMemory.title}
                            disabled={controlsBusy}
                            onChange={(event) =>
                              setEditingMemory((prev) =>
                                prev ? { ...prev, title: event.target.value } : prev,
                              )
                            }
                          />
                          <DSTextarea
                            size="sm"
                            rows={2}
                            aria-label="记忆正文"
                            placeholder="记忆正文"
                            value={editingMemory.content}
                            disabled={controlsBusy}
                            onChange={(event) =>
                              setEditingMemory((prev) =>
                                prev ? { ...prev, content: event.target.value } : prev,
                              )
                            }
                          />
                          <div className="aiwb-mem-actions">
                            <DSButton
                              size="sm"
                              intent="solid"
                              mode="secondary"
                              className="aiwb-mem-btn aiwb-mem-btn--ghost"
                              disabled={controlsBusy}
                              onClick={() => setEditingMemory(null)}
                            >
                              取消
                            </DSButton>
                            <DSButton
                              size="sm"
                              intent="themed"
                              mode="primary"
                              className="aiwb-mem-btn"
                              disabled={
                                controlsBusy
                                || !editingMemory.title.trim()
                                || !editingMemory.content.trim()
                              }
                              onClick={() => {
                                const nextTitle = editingMemory.title.trim();
                                const nextContent = editingMemory.content.trim();
                                if (!nextTitle || !nextContent) return;
                                runAction(
                                  `edit:${memory.id}`,
                                  () =>
                                    onUpdateMemory?.({
                                      id: memory.id,
                                      title: nextTitle,
                                      content: nextContent,
                                    }),
                                  () => setEditingMemory(null),
                                );
                              }}
                            >
                              保存
                            </DSButton>
                          </div>
                        </div>
                      ) : (
                        <p className="aiwb-mem-row__body">{stripMarkdownToPlainText(memory.content) || memory.content}</p>
                      )}

                      {memory.tags.length > 0 ? (
                        <div className="aiwb-mem-tags">
                          {memory.tags.map((tag) => (
                            <span key={tag} className="aiwb-mem-tag">
                              {tag}
                            </span>
                          ))}
                        </div>
                      ) : null}

                      {provenanceExcerpts.length > 0 ? (
                        <div className="aiwb-mem-provenance">
                          {provenanceExcerpts.map((prov) => (
                            <p key={prov.id} className="aiwb-mem-provenance__line">
                              {`出处${prov.sourceDate ? `（${formatDisplayDate(prov.sourceDate, dayStartHour)}）` : ''}：${stripMarkdownToPlainText(prov.sourceExcerpt) || prov.sourceExcerpt}`}
                            </p>
                          ))}
                        </div>
                      ) : null}

                      <div className="aiwb-mem-row__foot">
                        <div className="aiwb-mem-row__foot-left">
                          <DSButton
                            size="sm"
                            intent="solid"
                            mode="secondary"
                            className={`aiwb-mem-btn aiwb-mem-btn--ghost${memory.pinned ? ' aiwb-mem-btn--active-text' : ''}`}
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

                          <DSButton
                            size="sm"
                            intent="solid"
                            mode="secondary"
                            className="aiwb-mem-btn aiwb-mem-btn--ghost"
                            icon={<PenLineIcon size={12} />}
                            aria-label={`编辑记忆 ${memory.title}`}
                            data-testid={`ai-memory-edit-btn-${memory.id}`}
                            disabled={controlsBusy || !onUpdateMemory}
                            onClick={() => {
                              setConfirmingForgetId(null);
                              setEditingMemory({
                                id: memory.id,
                                title: memory.title,
                                content: memory.content,
                              });
                            }}
                          >
                            编辑
                          </DSButton>

                          <div className="aiwb-mem-privacy">
                            <ShieldIcon size={12} className="aiwb-mem-privacy__icon" />
                            <MemorySelect
                              compact
                              subtle
                              aria-label={`记忆隐私 ${memory.title}`}
                              data-testid={`ai-memory-privacy-${memory.id}`}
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
                            </MemorySelect>
                          </div>
                        </div>

                        {!isConfirmingForget ? (
                          <DSButton
                            size="sm"
                            intent="danger"
                            mode="secondary"
                            className="aiwb-mem-btn aiwb-mem-btn--ghost-danger"
                            icon={<FigmaIcon name="trash" size={12} />}
                            disabled={controlsBusy || !onForgetMemory}
                            onClick={() => setConfirmingForgetId(memory.id)}
                          >
                            遗忘
                          </DSButton>
                        ) : null}
                      </div>

                      {isConfirmingReenable ? (
                        <div
                          className="aiwb-mem-confirm-bar"
                          data-testid={`ai-memory-reenable-confirm-${memory.id}`}
                        >
                          <span className="aiwb-mem-confirm-bar__hint">
                            这条记忆已失效，确认重新启用？
                          </span>
                          <div className="aiwb-mem-actions">
                            <DSButton
                              size="sm"
                              intent="solid"
                              mode="secondary"
                              className="aiwb-mem-btn aiwb-mem-btn--ghost"
                              icon={<FigmaIcon name="close" size={12} />}
                              disabled={controlsBusy}
                              onClick={() => setConfirmingReenableId(null)}
                            >
                              取消
                            </DSButton>
                            <DSButton
                              size="sm"
                              intent="themed"
                              mode="primary"
                              className="aiwb-mem-btn aiwb-mem-btn--primary"
                              icon={<FigmaIcon name="check" size={12} />}
                              disabled={controlsBusy || !onUpdateMemory}
                              data-testid={`ai-memory-reenable-confirm-btn-${memory.id}`}
                              onClick={() => {
                                setConfirmingReenableId(null);
                                runAction(`status:${memory.id}`, () =>
                                  onUpdateMemory?.({
                                    id: memory.id,
                                    status: 'active',
                                  }),
                                );
                              }}
                            >
                              确认启用
                            </DSButton>
                          </div>
                        </div>
                      ) : null}

                      {isConfirmingForget ? (
                        <div
                          className="aiwb-mem-confirm-bar"
                          data-testid={`ai-memory-forget-confirm-${memory.id}`}
                        >
                          <span className="aiwb-mem-confirm-bar__hint">
                            {onRestoreMemory ? '遗忘后可在下方撤销恢复' : '确认后将移除这条记忆'}
                          </span>
                          <div className="aiwb-mem-actions">
                            <DSButton
                              size="sm"
                              intent="solid"
                              mode="secondary"
                              className="aiwb-mem-btn aiwb-mem-btn--ghost"
                              icon={<FigmaIcon name="close" size={12} />}
                              disabled={controlsBusy}
                              onClick={() => setConfirmingForgetId(null)}
                            >
                              取消
                            </DSButton>
                            <DSButton
                              size="sm"
                              intent="danger"
                              mode="primary"
                              className="aiwb-mem-btn"
                              icon={<FigmaIcon name="trash" size={12} />}
                              disabled={controlsBusy || !onForgetMemory}
                              onClick={() => {
                                if (!onForgetMemory || isActionBlocked()) {
                                  return;
                                }
                                const actionKey = `forget:${memory.id}`;
                                busyKeyRef.current = actionKey;
                                const handleForgetResult = (
                                  res: boolean | MemoryForgetResult | void,
                                ) => {
                                  if (res === false) {
                                    return;
                                  }
                                  if (typeof res === 'object' && res !== null && (!res.ok || !res.forgotten)) {
                                    return;
                                  }
                                  setConfirmingForgetId(null);
                                  if (onRestoreMemory) {
                                    const entry: ForgottenMemoryUndoState = {
                                      id: memory.id,
                                      title: memory.title,
                                      ...(typeof res === 'object' && res !== null
                                        ? {
                                            deletedAt: res.deletedAt,
                                            previousStatus: res.previousStatus,
                                            previousInvalidAt: res.previousInvalidAt,
                                          }
                                        : {}),
                                    };
                                    setForgottenUndoStack((prev) => [
                                      entry,
                                      ...prev.filter((item) => item.id !== entry.id),
                                    ].slice(0, MAX_FORGOTTEN_UNDO_STACK));
                                  }
                                };
                                let result: boolean | MemoryForgetResult | void | Promise<boolean | MemoryForgetResult | void>;
                                try {
                                  result = onForgetMemory({ id: memory.id, soft: true });
                                } catch (error) {
                                  busyKeyRef.current = null;
                                  throw error;
                                }
                                if (isThenable(result)) {
                                  setBusyKey(actionKey);
                                  void result
                                    .then((resolved) => handleForgetResult(resolved))
                                    .catch(() => undefined)
                                    .finally(() => {
                                      if (busyKeyRef.current === actionKey) {
                                        busyKeyRef.current = null;
                                      }
                                      setBusyKey((current) => (current === actionKey ? null : current));
                                    });
                                } else {
                                  busyKeyRef.current = null;
                                  handleForgetResult(result);
                                }
                              }}
                            >
                              确认遗忘
                            </DSButton>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
                {remainingMemories > 0 ? (
                  <div className="aiwb-mem-actions">
                    <DSButton
                      size="sm"
                      intent="solid"
                      mode="secondary"
                      className="aiwb-mem-btn aiwb-mem-btn--surface"
                      data-testid="ai-memory-load-more"
                      onClick={() => setVisibleMemoryLimit((prev) => prev + MEMORIES_PAGE_SIZE)}
                    >
                      {`显示更多（还有 ${remainingMemories} 条）`}
                    </DSButton>
                  </div>
                ) : null}
              </div>
            )}
            {forgottenUndoStack.length > 0 && onRestoreMemory ? (
              <div
                id="memory-undo-bar"
                className="aiwb-mem-undo-bar"
                data-testid="memory-undo-bar"
                role="status"
                aria-live="polite"
              >
                <span className="aiwb-mem-undo-bar__text">
                  {forgottenUndoStack.length > 1
                    ? `已遗忘「${forgottenUndoStack[0].title}」（另有 ${forgottenUndoStack.length - 1} 条可撤销）`
                    : `已遗忘「${forgottenUndoStack[0].title}」`}
                </span>
                <div className="aiwb-mem-actions">
                  <DSButton
                    size="sm"
                    intent="themed"
                    mode="secondary"
                    className="aiwb-mem-btn aiwb-mem-btn--soft-accent"
                    data-testid="memory-undo-bar-restore"
                    icon={<UndoIcon size={12} />}
                    disabled={controlsBusy}
                    onClick={() => {
                      const target = forgottenUndoStack[0];
                      runAction(
                        `restore:${target.id}`,
                        () =>
                          onRestoreMemory({
                            id: target.id,
                            ...(target.deletedAt ? { expectedDeletedAt: target.deletedAt } : {}),
                            previousStatus: target.previousStatus,
                            previousInvalidAt: target.previousInvalidAt ?? null,
                          }),
                        () =>
                          setForgottenUndoStack((prev) =>
                            prev.filter((item) => item.id !== target.id),
                          ),
                      );
                    }}
                  >
                    撤销
                  </DSButton>
                  <button
                    type="button"
                    className="aiwb-mem-undo-bar__close"
                    aria-label="关闭撤销提示"
                    onClick={() => setForgottenUndoStack([])}
                  >
                    <CloseIcon size={12} />
                  </button>
                </div>
              </div>
            ) : null}
          </section>
        ) : null}

        {/* Tab 3: 温和约定 */}
        {activeTab === 'commitments' ? (
          <section
            role="tabpanel"
            aria-labelledby="ai-memory-tab-commitments"
            className="aiwb-mem-pane"
            aria-label="温和约定"
            data-testid="ai-memory-section-commitments"
          >
            {allSoftCommitments.length === 0 ? (
              <div className="aiwb-mem-empty">
                <span className="aiwb-mem-empty__icon" aria-hidden="true">
                  <FigmaIcon name="check-circle" size={22} />
                </span>
                <p className="aiwb-mem-empty__title">暂无进行中的温和约定</p>
              </div>
            ) : (
              <div className="aiwb-mem-rows">
                {visibleSoftCommitments.map((commitment) => {
                  const statusMeta = SOFT_COMMITMENT_STATUS_META[commitment.statusLabel];

                  return (
                    <div
                      key={commitment.memoryId}
                      className="aiwb-mem-row"
                      role="group"
                      aria-label={commitment.title}
                      data-testid={`ai-soft-commitment-${commitment.memoryId}`}
                    >
                      <div className="aiwb-mem-row__top">
                        <span className="aiwb-mem-row__title">{commitment.title}</span>
                        <span className="aiwb-mem-status">
                          <span
                            className={`aiwb-mem-status__dot aiwb-mem-status__dot--${statusMeta.tone}`}
                            aria-hidden="true"
                          />
                          <span>{statusMeta.label}</span>
                        </span>
                      </div>

                      {commitment.content && commitment.content !== commitment.title ? (
                        <p className="aiwb-mem-row__body">{commitment.content}</p>
                      ) : null}

                      <div className="aiwb-mem-row__foot">
                        <span className="aiwb-mem-meta-plain">{commitment.followUpHint}</span>
                        <DSButton
                          size="sm"
                          intent="themed"
                          mode="secondary"
                          className="aiwb-mem-btn aiwb-mem-btn--soft-accent"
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
                })}
                {allSoftCommitments.length > 3 ? (
                  <div className="aiwb-mem-actions">
                    <DSButton
                      size="sm"
                      intent="solid"
                      mode="secondary"
                      className="aiwb-mem-btn aiwb-mem-btn--surface"
                      data-testid="ai-commitments-toggle-all"
                      onClick={() => setShowAllCommitments((prev) => !prev)}
                    >
                      {showAllCommitments ? '收起' : `展开全部 ${allSoftCommitments.length} 条`}
                    </DSButton>
                  </div>
                ) : null}
              </div>
            )}
          </section>
        ) : null}
      </div>
    </div>
  );
});
