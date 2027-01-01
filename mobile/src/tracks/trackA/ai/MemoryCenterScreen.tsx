import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import {
  PaperBadge,
  PaperButton,
  PaperCard,
  PaperIcon,
  PaperSurface,
} from '@/components/paper';
import { usePlatformAdapter } from '@/contracts/MobilePlatformAdapter';
import type {
  AgentMemoryCenterSnapshot,
  MemoryItemView,
  ProfileRevisionProposalView,
  UserProfileFieldView,
} from '@/shared/desktopCore';
import { usePaperTheme } from '@/theme';
import { PaperFieldInput } from '../components/PaperFieldInput';

const FOLLOW_UP_LABELS: Readonly<Record<string, string>> = {
  active: '进行中',
  recently_met: '近期已达成',
  gentle_nudge: '温和跟进',
  due_soon: '即将到期',
};

const MEMORY_TYPE_LABELS: Readonly<Record<MemoryItemView['memoryType'], string>> = {
  episodic: '片段记忆',
  semantic: '稳定事实',
  procedural: '习惯方法',
};

const KNOWN_PROFILE_LABELS: Readonly<Record<string, string>> = {
  chronotype_peak: '高效专注黄金时段',
  diet_preference: '日常饮食偏好',
  sleep_target: '目标入睡时间',
  focus_preference: '专注节奏偏好',
  energy_pattern: '精力起伏规律',
  study_goal: '学习目标',
  work_schedule: '作息与日程',
  water_goal: '饮水目标',
  exercise_habit: '运动习惯',
  communication_style: '沟通风格偏好',
  tone_preference: '回复语气偏好',
};

function formatProfileLabel(field: UserProfileFieldView): string {
  const trimmedLabel = field.label.trim();
  if (!trimmedLabel || trimmedLabel === field.fieldKey) {
    return KNOWN_PROFILE_LABELS[field.fieldKey] ?? '个人偏好';
  }
  return trimmedLabel;
}

function resolveProfileFieldLabel(
  fieldKey: string,
  profileFields: readonly UserProfileFieldView[],
): string {
  const existing = profileFields.find((item) => item.fieldKey === fieldKey);
  const trimmedLabel = existing?.label?.trim();
  if (trimmedLabel && trimmedLabel !== existing?.fieldKey) {
    return trimmedLabel;
  }
  return KNOWN_PROFILE_LABELS[fieldKey] ?? '个人偏好';
}

/**
 * 记忆中心（双层画像、待确认更新建议、长期离散记忆检索与跟进约定）。
 * 严守暖白纸面 / 深色暖炭规范：单层细分隔线、无箱套框、无装饰性小标签与表情符号。
 */
export const MemoryCenterScreen: React.FC = () => {
  const { tokens } = usePaperTheme();
  const adapter = usePlatformAdapter();
  const router = useRouter();

  const isMountedRef = useRef(true);
  const busyActionRef = useRef(false);
  const loadSeqRef = useRef(0);
  const appliedQueryRef = useRef('');
  const dbEpochRef = useRef(0);

  const [snapshot, setSnapshot] = useState<AgentMemoryCenterSnapshot | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'info' | 'warn'; text: string } | null>(null);

  const [proposalDrafts, setProposalDrafts] = useState<Record<string, string>>({});
  const [editingFieldKey, setEditingFieldKey] = useState<string | null>(null);
  const [editingFieldValue, setEditingFieldValue] = useState('');

  const [showAddForm, setShowAddForm] = useState(false);
  const [newCategory, setNewCategory] = useState('作息与精力');
  const [newLabel, setNewLabel] = useState('');
  const [newValue, setNewValue] = useState('');

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const loadSnapshot = useCallback(
    async (query: string) => {
      const seq = loadSeqRef.current + 1;
      loadSeqRef.current = seq;
      try {
        const next = await adapter.ai.getMemoryCenterSnapshot(query.trim() || undefined);
        if (!isMountedRef.current || seq !== loadSeqRef.current) {
          return;
        }
        setSnapshot(next);
        setProposalDrafts((prev) => {
          const activeIds = new Set(next.pendingProposals.map((proposal) => proposal.id));
          const pruned: Record<string, string> = {};
          for (const [id, value] of Object.entries(prev)) {
            if (activeIds.has(id)) {
              pruned[id] = value;
            }
          }
          for (const proposal of next.pendingProposals) {
            if (pruned[proposal.id] === undefined) {
              pruned[proposal.id] = proposal.proposedValue;
            }
          }
          return pruned;
        });
      } catch {
        if (isMountedRef.current && seq === loadSeqRef.current) {
          setFeedback({ tone: 'warn', text: '读取记忆中心失败，请稍后重试' });
        }
      } finally {
        if (isMountedRef.current && seq === loadSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [adapter],
  );

  useEffect(() => {
    void loadSnapshot(appliedQuery);
    const unsubscribe = adapter.db.subscribe((event) => {
      if (event.collection === 'all') {
        dbEpochRef.current += 1;
        busyActionRef.current = false;
        setBusyAction(false);
        appliedQueryRef.current = '';
        setProposalDrafts({});
        setEditingFieldKey(null);
        setEditingFieldValue('');
        setShowAddForm(false);
        setNewCategory('作息与精力');
        setNewLabel('');
        setNewValue('');
        setSearchQuery('');
        setAppliedQuery('');
        setFeedback(null);
        void loadSnapshot('');
      } else if (event.collection === 'memory') {
        void loadSnapshot(appliedQueryRef.current);
      }
    });
    return unsubscribe;
  }, [adapter, appliedQuery, loadSnapshot]);

  const handleResolveProposal = async (
    proposal: ProfileRevisionProposalView,
    decision: 'accepted' | 'rejected',
    useEditedValue: boolean,
  ) => {
    if (busyActionRef.current) {
      return;
    }
    const draft = proposalDrafts[proposal.id];
    const hasDraftEdit =
      decision === 'accepted' && draft !== undefined && draft !== proposal.proposedValue;
    const shouldUseDraft = decision === 'accepted' && (useEditedValue || hasDraftEdit);
    const editedValue = shouldUseDraft
      ? (draft ?? proposal.proposedValue).trim()
      : undefined;
    if (shouldUseDraft && !editedValue) {
      setFeedback({ tone: 'warn', text: '请先填写修改后的画像内容再采纳' });
      return;
    }
    const epoch = dbEpochRef.current;
    busyActionRef.current = true;
    setBusyAction(true);
    try {
      const res = await adapter.ai.resolveProfileProposal(proposal.id, decision, editedValue);
      if (!isMountedRef.current || epoch !== dbEpochRef.current) {
        return;
      }
      if (!res.ok) {
        setFeedback({ tone: 'warn', text: '未能更新该条建议，请刷新后重试' });
        return;
      }
      setFeedback({
        tone: 'info',
        text: decision === 'accepted' ? '已更新至个人画像' : '已忽略该条画像建议',
      });
      await loadSnapshot(appliedQueryRef.current);
    } catch {
      if (isMountedRef.current && epoch === dbEpochRef.current) {
        setFeedback({ tone: 'warn', text: '处理画像建议失败，请稍后重试' });
      }
    } finally {
      if (epoch === dbEpochRef.current) {
        busyActionRef.current = false;
        if (isMountedRef.current) {
          setBusyAction(false);
        }
      }
    }
  };

  const handleToggleFieldLock = async (field: UserProfileFieldView) => {
    if (busyActionRef.current) {
      return;
    }
    const nextLocked = field.authority !== 'user_locked';
    const epoch = dbEpochRef.current;
    busyActionRef.current = true;
    setBusyAction(true);
    try {
      const res = await adapter.ai.setProfileFieldLock(field.fieldKey, nextLocked);
      if (!isMountedRef.current || epoch !== dbEpochRef.current) {
        return;
      }
      if (res.ok) {
        const displayLabel = formatProfileLabel(field);
        setFeedback({
          tone: 'info',
          text: nextLocked ? `已锁定「${displayLabel}」` : `已解除锁定「${displayLabel}」`,
        });
        await loadSnapshot(appliedQueryRef.current);
      } else {
        setFeedback({ tone: 'warn', text: '未能切换锁定状态，请稍后重试' });
      }
    } catch {
      if (isMountedRef.current && epoch === dbEpochRef.current) {
        setFeedback({ tone: 'warn', text: '更新锁定状态失败，请稍后重试' });
      }
    } finally {
      if (epoch === dbEpochRef.current) {
        busyActionRef.current = false;
        if (isMountedRef.current) {
          setBusyAction(false);
        }
      }
    }
  };

  const handleStartEditField = (field: UserProfileFieldView) => {
    setShowAddForm(false);
    setEditingFieldKey(field.fieldKey);
    setEditingFieldValue(field.valueText);
  };

  const handleSaveFieldEdit = async (field: UserProfileFieldView) => {
    if (busyActionRef.current) {
      return;
    }
    const trimmed = editingFieldValue.trim();
    if (!trimmed) {
      setFeedback({ tone: 'warn', text: '画像内容不能为空' });
      return;
    }
    const epoch = dbEpochRef.current;
    busyActionRef.current = true;
    setBusyAction(true);
    try {
      const res = await adapter.ai.upsertProfileField({
        fieldKey: field.fieldKey,
        category: field.category,
        label: field.label,
        valueText: trimmed,
        privacyLevel: field.privacyLevel,
        lock: field.authority === 'user_locked',
      });
      if (!isMountedRef.current || epoch !== dbEpochRef.current) {
        return;
      }
      if (res.ok) {
        setEditingFieldKey(null);
        setEditingFieldValue('');
        setFeedback({ tone: 'info', text: `已保存「${formatProfileLabel(field)}」` });
        await loadSnapshot(appliedQueryRef.current);
      } else {
        setFeedback({ tone: 'warn', text: '保存画像内容失败，请稍后重试' });
      }
    } catch {
      if (isMountedRef.current && epoch === dbEpochRef.current) {
        setFeedback({ tone: 'warn', text: '保存画像内容失败，请稍后重试' });
      }
    } finally {
      if (epoch === dbEpochRef.current) {
        busyActionRef.current = false;
        if (isMountedRef.current) {
          setBusyAction(false);
        }
      }
    }
  };

  const handleAddProfileField = async () => {
    if (busyActionRef.current) {
      return;
    }
    const label = newLabel.trim();
    const valueText = newValue.trim();
    if (!label || !valueText) {
      setFeedback({ tone: 'warn', text: '请填写画像名称和内容' });
      return;
    }
    const fieldKey = `custom_${label.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '_')}_${Date.now().toString(36)}`;
    const epoch = dbEpochRef.current;
    busyActionRef.current = true;
    setBusyAction(true);
    try {
      const res = await adapter.ai.upsertProfileField({
        fieldKey,
        category: newCategory.trim() || '生活偏好',
        label,
        valueText,
        lock: false,
      });
      if (!isMountedRef.current || epoch !== dbEpochRef.current) {
        return;
      }
      if (res.ok) {
        setNewLabel('');
        setNewValue('');
        setShowAddForm(false);
        setFeedback({ tone: 'info', text: `已新增画像「${label}」` });
        await loadSnapshot(appliedQueryRef.current);
      } else {
        setFeedback({ tone: 'warn', text: '新增画像失败，请稍后重试' });
      }
    } catch {
      if (isMountedRef.current && epoch === dbEpochRef.current) {
        setFeedback({ tone: 'warn', text: '新增画像失败，请稍后重试' });
      }
    } finally {
      if (epoch === dbEpochRef.current) {
        busyActionRef.current = false;
        if (isMountedRef.current) {
          setBusyAction(false);
        }
      }
    }
  };

  const handleSearch = () => {
    const trimmed = searchQuery.trim();
    appliedQueryRef.current = trimmed;
    setAppliedQuery(trimmed);
  };

  const handleClearSearch = () => {
    appliedQueryRef.current = '';
    setSearchQuery('');
    setAppliedQuery('');
  };

  const handleTogglePin = async (item: MemoryItemView) => {
    if (busyActionRef.current) {
      return;
    }
    const epoch = dbEpochRef.current;
    busyActionRef.current = true;
    setBusyAction(true);
    try {
      const res = await adapter.ai.updateMemoryItem(item.id, { pinned: !item.pinned });
      if (!isMountedRef.current || epoch !== dbEpochRef.current) {
        return;
      }
      if (res.ok) {
        await loadSnapshot(appliedQueryRef.current);
      } else {
        setFeedback({ tone: 'warn', text: '更新置顶状态失败，请稍后重试' });
      }
    } catch {
      if (isMountedRef.current && epoch === dbEpochRef.current) {
        setFeedback({ tone: 'warn', text: '更新置顶状态失败，请稍后重试' });
      }
    } finally {
      if (epoch === dbEpochRef.current) {
        busyActionRef.current = false;
        if (isMountedRef.current) {
          setBusyAction(false);
        }
      }
    }
  };

  const handleToggleArchive = async (item: MemoryItemView) => {
    if (busyActionRef.current) {
      return;
    }
    const nextStatus = item.status === 'archived' ? 'active' : 'archived';
    const epoch = dbEpochRef.current;
    busyActionRef.current = true;
    setBusyAction(true);
    try {
      const res = await adapter.ai.updateMemoryItem(item.id, { status: nextStatus });
      if (!isMountedRef.current || epoch !== dbEpochRef.current) {
        return;
      }
      if (res.ok) {
        setFeedback({
          tone: 'info',
          text: nextStatus === 'archived' ? '已归档该条记忆' : '已恢复该条记忆',
        });
        await loadSnapshot(appliedQueryRef.current);
      } else {
        setFeedback({ tone: 'warn', text: '更新归档状态失败，请稍后重试' });
      }
    } catch {
      if (isMountedRef.current && epoch === dbEpochRef.current) {
        setFeedback({ tone: 'warn', text: '更新归档状态失败，请稍后重试' });
      }
    } finally {
      if (epoch === dbEpochRef.current) {
        busyActionRef.current = false;
        if (isMountedRef.current) {
          setBusyAction(false);
        }
      }
    }
  };

  const handleForgetMemory = async (item: MemoryItemView) => {
    if (busyActionRef.current) {
      return;
    }
    const epoch = dbEpochRef.current;
    busyActionRef.current = true;
    setBusyAction(true);
    try {
      const res = await adapter.ai.forgetMemoryItem(item.id);
      if (!isMountedRef.current || epoch !== dbEpochRef.current) {
        return;
      }
      if (res.ok) {
        setFeedback({ tone: 'info', text: `已遗忘「${item.title}」` });
        await loadSnapshot(appliedQueryRef.current);
      } else {
        setFeedback({ tone: 'warn', text: '遗忘该条记忆失败，请稍后重试' });
      }
    } catch {
      if (isMountedRef.current && epoch === dbEpochRef.current) {
        setFeedback({ tone: 'warn', text: '遗忘该条记忆失败，请稍后重试' });
      }
    } finally {
      if (epoch === dbEpochRef.current) {
        busyActionRef.current = false;
        if (isMountedRef.current) {
          setBusyAction(false);
        }
      }
    }
  };

  const pendingProposals = snapshot?.pendingProposals ?? [];
  const profileFields = snapshot?.profileFields ?? [];
  const softCommitments = snapshot?.softCommitments ?? [];
  const memories = snapshot?.memories ?? [];

  const hasFormPrimary = showAddForm || editingFieldKey !== null;

  return (
    <PaperSurface testID="track-a-memory-center-screen">
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          contentContainerStyle={styles.container}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.headerRow}>
            <PaperButton
              label="返回"
              icon="arrow-left"
              variant="outline"
              onPress={() => router.back()}
              testID="memory-back-btn"
            />
            <Text style={[styles.pageTitle, { color: tokens.text }]}>记忆中心</Text>
          </View>

          {feedback ? (
            <View
              testID="memory-feedback-banner"
              style={[
                styles.feedbackBanner,
                {
                  backgroundColor: feedback.tone === 'warn' ? tokens.warnSoft : tokens.surfaceSubtle,
                  borderColor: feedback.tone === 'warn' ? tokens.warn : tokens.line,
                  borderRadius: tokens.radiusMd,
                },
              ]}
            >
              <PaperIcon
                name={feedback.tone === 'warn' ? 'warning' : 'info'}
                size={16}
                color={feedback.tone === 'warn' ? tokens.warnStrong : tokens.textSecondary}
              />
              <Text
                style={[
                  styles.feedbackText,
                  { color: feedback.tone === 'warn' ? tokens.warnStrong : tokens.text },
                ]}
              >
                {feedback.text}
              </Text>
            </View>
          ) : null}

          {pendingProposals.length > 0 ? (
            <PaperCard testID="memory-proposals-section" style={styles.sectionCard}>
              <View style={styles.sectionHeader}>
                <Text style={[styles.sectionTitle, { color: tokens.text }]}>待确认画像更新</Text>
                <PaperBadge label={`${pendingProposals.length} 条`} tone="warn" />
              </View>
              {pendingProposals.map((proposal, index) => (
                <View
                  key={proposal.id}
                  testID={`memory-proposal-${proposal.id}`}
                  style={[
                    styles.itemBlock,
                    index > 0
                      ? { borderTopWidth: 1, borderTopColor: tokens.line, paddingTop: 14 }
                      : null,
                  ]}
                >
                  <Text style={[styles.itemTitle, { color: tokens.text }]}>
                    {resolveProfileFieldLabel(proposal.fieldKey, profileFields)}
                  </Text>
                  <Text style={[styles.itemBody, { color: tokens.textSecondary }]}>
                    {proposal.rationale}
                  </Text>
                  {proposal.currentValue ? (
                    <Text style={[styles.itemMeta, { color: tokens.textTertiary }]}>
                      当前：{proposal.currentValue}
                    </Text>
                  ) : null}
                  <PaperFieldInput
                    label="建议内容"
                    value={proposalDrafts[proposal.id] ?? proposal.proposedValue}
                    onChangeText={(text) =>
                      setProposalDrafts((prev) => ({ ...prev, [proposal.id]: text }))
                    }
                    multiline
                    editable={!busyAction}
                    testID={`proposal-edit-${proposal.id}`}
                  />
                  <View style={styles.actionRow}>
                    <PaperButton
                      label="采纳"
                      icon="check"
                      variant={!hasFormPrimary && index === 0 ? 'primary' : 'secondary'}
                      disabled={busyAction}
                      onPress={() => void handleResolveProposal(proposal, 'accepted', false)}
                      testID={`proposal-accept-${proposal.id}`}
                    />
                    <PaperButton
                      label="按修改采纳"
                      icon="edit"
                      variant="outline"
                      disabled={busyAction}
                      onPress={() => void handleResolveProposal(proposal, 'accepted', true)}
                      testID={`proposal-edit-accept-${proposal.id}`}
                    />
                    <PaperButton
                      label="忽略"
                      icon="close"
                      variant="outline"
                      disabled={busyAction}
                      onPress={() => void handleResolveProposal(proposal, 'rejected', false)}
                      testID={`proposal-reject-${proposal.id}`}
                    />
                  </View>
                </View>
              ))}
            </PaperCard>
          ) : null}

          <PaperCard testID="memory-profile-section" style={styles.sectionCard}>
            <View style={styles.sectionHeader}>
              <Text style={[styles.sectionTitle, { color: tokens.text }]}>个人画像</Text>
              <PaperButton
                label={showAddForm ? '收起' : '新增画像'}
                icon={showAddForm ? 'close' : 'plus'}
                variant="outline"
                disabled={busyAction}
                onPress={() => {
                  setEditingFieldKey(null);
                  setShowAddForm((prev) => !prev);
                }}
                testID="memory-toggle-add-profile-btn"
              />
            </View>

            {showAddForm ? (
              <View
                style={[
                  styles.addForm,
                  { borderBottomWidth: 1, borderBottomColor: tokens.line, paddingBottom: 14 },
                ]}
              >
                <PaperFieldInput
                  label="分类"
                  value={newCategory}
                  onChangeText={setNewCategory}
                  placeholder="例如 作息与精力"
                  editable={!busyAction}
                  testID="profile-new-category-input"
                />
                <PaperFieldInput
                  label="名称"
                  value={newLabel}
                  onChangeText={setNewLabel}
                  placeholder="例如 晚间阅读习惯"
                  editable={!busyAction}
                  testID="profile-new-label-input"
                />
                <PaperFieldInput
                  label="内容"
                  value={newValue}
                  onChangeText={setNewValue}
                  placeholder="描述希望助手记住的偏好"
                  multiline
                  editable={!busyAction}
                  testID="profile-new-value-input"
                />
                <View style={styles.actionRow}>
                  <PaperButton
                    label="保存画像"
                    icon="check"
                    variant="primary"
                    disabled={busyAction}
                    onPress={() => void handleAddProfileField()}
                    testID="profile-new-save-btn"
                  />
                </View>
              </View>
            ) : null}

            {profileFields.length === 0 ? (
              <Text style={[styles.emptyText, { color: tokens.textTertiary }]}>
                {loading ? '正在加载画像' : '暂无个人画像条目'}
              </Text>
            ) : (
              profileFields.map((field, index) => {
                const isLocked = field.authority === 'user_locked';
                const isEditing = editingFieldKey === field.fieldKey;
                return (
                  <View
                    key={field.fieldKey}
                    testID={`profile-field-${field.fieldKey}`}
                    style={[
                      styles.itemBlock,
                      index > 0
                        ? { borderTopWidth: 1, borderTopColor: tokens.line, paddingTop: 14 }
                        : null,
                    ]}
                  >
                    <View style={styles.itemTitleRow}>
                      <Text style={[styles.itemTitle, { color: tokens.text }]}>
                        {formatProfileLabel(field)}
                      </Text>
                      {isLocked ? (
                        <PaperBadge
                          label="已锁定"
                          tone="accent"
                          testID={`profile-locked-badge-${field.fieldKey}`}
                        />
                      ) : null}
                    </View>
                    <Text style={[styles.itemMeta, { color: tokens.textTertiary }]}>
                      {field.category} · 依据 {field.evidenceCount} 条
                    </Text>

                    {isEditing ? (
                      <>
                        <PaperFieldInput
                          label="画像内容"
                          value={editingFieldValue}
                          onChangeText={setEditingFieldValue}
                          multiline
                          editable={!busyAction}
                          testID={`profile-edit-input-${field.fieldKey}`}
                        />
                        <View style={styles.actionRow}>
                          <PaperButton
                            label="保存"
                            icon="check"
                            variant={showAddForm ? 'secondary' : 'primary'}
                            disabled={busyAction}
                            onPress={() => void handleSaveFieldEdit(field)}
                            testID={`profile-save-${field.fieldKey}`}
                          />
                          <PaperButton
                            label="取消"
                            icon="close"
                            variant="outline"
                            disabled={busyAction}
                            onPress={() => {
                              setEditingFieldKey(null);
                              setEditingFieldValue('');
                            }}
                          />
                        </View>
                      </>
                    ) : (
                      <>
                        <Text style={[styles.itemBody, { color: tokens.textSecondary }]}>
                          {field.valueText}
                        </Text>
                        <View style={styles.actionRow}>
                          <PaperButton
                            label={isLocked ? '解除锁定' : '锁定'}
                            icon={isLocked ? 'unlock' : 'lock'}
                            variant={isLocked ? 'secondary' : 'outline'}
                            disabled={busyAction}
                            onPress={() => void handleToggleFieldLock(field)}
                            testID={`profile-lock-${field.fieldKey}`}
                          />
                          <PaperButton
                            label="编辑"
                            icon="edit"
                            variant="outline"
                            disabled={busyAction}
                            onPress={() => handleStartEditField(field)}
                            testID={`profile-edit-${field.fieldKey}`}
                          />
                        </View>
                      </>
                    )}
                  </View>
                );
              })
            )}
          </PaperCard>

          {softCommitments.length > 0 ? (
            <PaperCard testID="memory-commitments-section" style={styles.sectionCard}>
              <Text style={[styles.sectionTitle, { color: tokens.text }]}>跟进约定</Text>
              {softCommitments.map((commitment, index) => (
                <View
                  key={commitment.memoryId}
                  style={[
                    styles.itemBlock,
                    index > 0
                      ? { borderTopWidth: 1, borderTopColor: tokens.line, paddingTop: 14 }
                      : null,
                  ]}
                >
                  <View style={styles.itemTitleRow}>
                    <Text style={[styles.itemTitle, { color: tokens.text }]}>
                      {commitment.title}
                    </Text>
                    <Text style={[styles.itemMeta, { color: tokens.accentStrong }]}>
                      {FOLLOW_UP_LABELS[commitment.statusLabel] ?? '跟进中'}
                    </Text>
                  </View>
                  <Text style={[styles.itemBody, { color: tokens.textSecondary }]}>
                    {commitment.content}
                  </Text>
                  <Text style={[styles.itemMeta, { color: tokens.textTertiary }]}>
                    {commitment.followUpHint}
                    {commitment.dueDate ? ` · 截止 ${commitment.dueDate}` : ''}
                  </Text>
                </View>
              ))}
            </PaperCard>
          ) : null}

          <PaperCard testID="memory-items-section" style={styles.sectionCard}>
            <Text style={[styles.sectionTitle, { color: tokens.text }]}>长期记忆</Text>
            <View style={styles.searchRow}>
              <PaperFieldInput
                label="检索记忆"
                value={searchQuery}
                onChangeText={setSearchQuery}
                placeholder="输入标题、正文或标签"
                testID="memory-search-input"
              />
              <View style={styles.searchButtons}>
                <PaperButton
                  label="搜索"
                  icon="search"
                  variant="outline"
                  onPress={handleSearch}
                  testID="memory-search-btn"
                />
                {appliedQuery ? (
                  <PaperButton
                    label="清除"
                    icon="close"
                    variant="secondary"
                    onPress={handleClearSearch}
                    testID="memory-search-clear-btn"
                  />
                ) : null}
              </View>
            </View>

            {memories.length === 0 ? (
              <Text style={[styles.emptyText, { color: tokens.textTertiary }]}>
                {loading ? '正在加载记忆' : appliedQuery ? '未找到匹配的记忆' : '暂无长期记忆'}
              </Text>
            ) : (
              memories.map((item, index) => (
                <View
                  key={item.id}
                  testID={`memory-item-${item.id}`}
                  style={[
                    styles.itemBlock,
                    index > 0
                      ? { borderTopWidth: 1, borderTopColor: tokens.line, paddingTop: 14 }
                      : null,
                  ]}
                >
                  <View style={styles.itemTitleRow}>
                    <Text style={[styles.itemTitle, { color: tokens.text }]}>{item.title}</Text>
                    <View style={styles.inlineBadges}>
                      {item.pinned ? <PaperBadge label="已置顶" tone="accent" /> : null}
                      {item.status === 'archived' ? <PaperBadge label="已归档" tone="neutral" /> : null}
                    </View>
                  </View>
                  <Text style={[styles.itemBody, { color: tokens.textSecondary }]}>
                    {item.content}
                  </Text>
                  <Text style={[styles.itemMeta, { color: tokens.textTertiary }]}>
                    {MEMORY_TYPE_LABELS[item.memoryType]} · {item.validFrom}
                    {item.validTo ? ` 至 ${item.validTo}` : ''}
                    {item.tags.length > 0 ? ` · ${item.tags.join(' · ')}` : ''}
                  </Text>
                  <View style={styles.actionRow}>
                    <PaperButton
                      label={item.pinned ? '取消置顶' : '置顶'}
                      icon="star"
                      variant={item.pinned ? 'secondary' : 'outline'}
                      disabled={busyAction}
                      onPress={() => void handleTogglePin(item)}
                      testID={`memory-pin-${item.id}`}
                    />
                    <PaperButton
                      label={item.status === 'archived' ? '恢复' : '归档'}
                      icon="history"
                      variant="outline"
                      disabled={busyAction}
                      onPress={() => void handleToggleArchive(item)}
                      testID={`memory-archive-${item.id}`}
                    />
                    <PaperButton
                      label="遗忘"
                      icon="trash"
                      variant="danger"
                      disabled={busyAction}
                      onPress={() => void handleForgetMemory(item)}
                      testID={`memory-forget-${item.id}`}
                    />
                  </View>
                </View>
              ))
            )}
          </PaperCard>
        </ScrollView>
      </KeyboardAvoidingView>
    </PaperSurface>
  );
};

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  container: {
    padding: 16,
    gap: 20,
    paddingBottom: 32,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  pageTitle: {
    fontSize: 22,
    fontWeight: '700',
    flex: 1,
  },
  feedbackBanner: {
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  feedbackText: {
    fontSize: 13,
    lineHeight: 18,
    flex: 1,
  },
  sectionCard: {
    gap: 10,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 2,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '600',
  },
  addForm: {
    gap: 10,
    marginBottom: 4,
  },
  itemBlock: {
    gap: 8,
    paddingVertical: 8,
  },
  itemTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  inlineBadges: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  itemTitle: {
    fontSize: 15,
    fontWeight: '600',
    flexShrink: 1,
  },
  itemBody: {
    fontSize: 14,
    lineHeight: 20,
  },
  itemMeta: {
    fontSize: 12,
    lineHeight: 18,
    fontVariant: ['tabular-nums'],
  },
  actionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingTop: 4,
  },
  searchRow: {
    gap: 8,
    marginBottom: 4,
  },
  searchButtons: {
    flexDirection: 'row',
    gap: 8,
  },
  emptyText: {
    fontSize: 13,
    paddingVertical: 8,
  },
});
