import { fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import { ProfileAndMemoryPanel } from './ProfileAndMemoryPanel';
import type { AgentMemoryCenterSnapshot } from '../../types/aiMemory';

const createMockSnapshot = (
  overrides?: Partial<AgentMemoryCenterSnapshot>,
): AgentMemoryCenterSnapshot => ({
  generatedAt: '2026-12-11T04:00:00.000Z',
  pendingProposals: [
    {
      id: 'prop-1',
      fieldKey: 'sleep_target',
      currentValue: '23:30 入睡',
      proposedValue: '23:00 前入睡',
      rationale: '近两周日记多次提到早睡后次日专注更稳',
      evidenceRefs: [
        { sourceType: 'journal', sourceId: 'j-1', date: '2026-12-09' },
        { sourceType: 'journal', sourceId: 'j-2', date: '2026-12-10' },
      ],
      confidence: 0.86,
      status: 'pending',
      cooldownUntil: null,
      createdAt: '2026-12-11T03:00:00.000Z',
      resolvedAt: null,
    },
  ],
  profileFields: [
    {
      fieldKey: 'sleep_target',
      category: 'wellness',
      label: '作息目标',
      valueText: '23:30 入睡',
      authority: 'user_locked',
      confidence: 1,
      evidenceCount: 3,
      evidenceRefs: [],
      privacyLevel: 'standard',
      updatedBy: 'user',
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    },
    {
      fieldKey: 'study_peak_hours',
      category: 'study',
      label: '高效学习时段',
      valueText: '上午 09:00 - 11:30',
      authority: 'ai_inferred',
      confidence: 0.8,
      evidenceCount: 4,
      evidenceRefs: [],
      privacyLevel: 'local_only',
      updatedBy: 'ai',
      createdAt: '2026-11-10T00:00:00.000Z',
      updatedAt: '2026-12-02T00:00:00.000Z',
    },
    {
      fieldKey: 'writing_style',
      category: 'personal',
      label: '总结语气偏好',
      valueText: '简洁直接',
      authority: 'user_edited',
      confidence: 0.95,
      evidenceCount: 1,
      evidenceRefs: [],
      privacyLevel: 'excluded_from_ai',
      updatedBy: 'user',
      createdAt: '2026-11-12T00:00:00.000Z',
      updatedAt: '2026-12-03T00:00:00.000Z',
    },
  ],
  softCommitments: [
    {
      memoryId: 'sc-1',
      title: '每周跑三次步',
      content: '周二、四、六晚间各慢跑 30 分钟',
      statusLabel: 'gentle_nudge',
      followUpHint: '本周已完成 1 次，今晚适合轻松慢跑',
      validFrom: '2026-12-01',
      validTo: null,
      dueDate: '2026-12-14',
      tags: ['运动'],
    },
    {
      memoryId: 'sc-2',
      title: '英语听力每天 15 分钟',
      content: '晚饭后散步时听一篇播客',
      statusLabel: 'recently_met',
      followUpHint: '连续 3 天已打卡',
      validFrom: '2026-12-02',
      validTo: null,
      tags: ['英语'],
    },
    {
      memoryId: 'sc-3',
      title: '周日整理错题本',
      content: '每周日复盘高数错题',
      statusLabel: 'due_soon',
      followUpHint: '本周日可预留 40 分钟',
      validFrom: '2026-12-03',
      validTo: null,
      tags: ['高数'],
    },
    {
      memoryId: 'sc-4',
      title: '第四条超出上限不应显示',
      content: '仅展示前 3 条活跃软承诺',
      statusLabel: 'active',
      followUpHint: '不应该展示',
      validFrom: '2026-12-04',
      validTo: null,
      tags: [],
    },
  ],
  memories: [
    {
      id: 'mem-1',
      memoryType: 'semantic',
      domain: 'study',
      title: '高数错题复盘法',
      content: '先遮住答案重做一遍，再标出卡壳定理。',
      segmentedText: '高数 错题 复盘',
      tags: ['高数', '学习方法'],
      validFrom: '2026-12-05T08:30:00.000Z',
      validTo: null,
      createdAt: '2026-12-05T08:30:00.000Z',
      invalidAt: null,
      supersededBy: null,
      status: 'active',
      importance: 8,
      confidence: 0.9,
      evidenceCount: 2,
      lastAccessedAt: null,
      lastConfirmedAt: '2026-12-05T08:30:00.000Z',
      pinned: false,
      authority: 'user_explicit',
      privacyLevel: 'standard',
      provenance: [
        {
          id: 1,
          memoryId: 'mem-1',
          sourceType: 'journal',
          sourceId: 'j-10',
          sourceDate: '2026-12-05',
          sourceExcerpt: '把错题遮住答案重做一遍效果最好',
          createdAt: '2026-12-05T08:30:00.000Z',
        },
      ],
    },
    {
      id: 'mem-2',
      memoryType: 'episodic',
      domain: 'wellness',
      title: '咖啡敏感时段',
      content: '下午三点后喝美式容易影响夜间入睡。',
      segmentedText: '咖啡 睡眠',
      tags: ['咖啡', '睡眠'],
      validFrom: '2026-12-08',
      validTo: null,
      createdAt: '2026-12-08T10:00:00.000Z',
      invalidAt: null,
      supersededBy: null,
      status: 'active',
      importance: 7,
      confidence: 0.85,
      evidenceCount: 1,
      lastAccessedAt: null,
      lastConfirmedAt: '2026-12-08T10:00:00.000Z',
      pinned: true,
      authority: 'ai_inferred',
      privacyLevel: 'local_only',
      provenance: [],
    },
    {
      id: 'mem-3',
      memoryType: 'semantic',
      domain: 'work',
      title: '旧版早起模板',
      content: '以前在寒假使用过五点半早起作息。',
      segmentedText: '早起 作息',
      tags: ['作息'],
      validFrom: '2026-01-15',
      validTo: '2026-03-01',
      createdAt: '2026-01-15T06:00:00.000Z',
      invalidAt: null,
      supersededBy: null,
      status: 'archived',
      importance: 4,
      confidence: 0.7,
      evidenceCount: 1,
      lastAccessedAt: null,
      lastConfirmedAt: '2026-01-15T06:00:00.000Z',
      pinned: false,
      authority: 'log_derived',
      privacyLevel: 'excluded_from_ai',
      provenance: [],
    },
  ],
  ...overrides,
});

describe('ProfileAndMemoryPanel', () => {
  it('renders loading, empty, and incognito header states and dispatches refresh/consolidate', () => {
    const onRefresh = vi.fn();
    const onConsolidate = vi.fn();

    const { rerender } = render(
      <ProfileAndMemoryPanel
        snapshot={null}
        loading
        incognito
        onRefresh={onRefresh}
        onConsolidate={onConsolidate}
      />,
    );

    expect(screen.getByTestId('ai-memory-incognito-badge')).toHaveTextContent('无痕模式');
    expect(screen.getByTestId('ai-memory-incognito-banner')).toHaveTextContent(
      '当前处于无痕对话模式',
    );
    expect(screen.getByTestId('ai-memory-loading')).toBeInTheDocument();

    rerender(
      <ProfileAndMemoryPanel
        snapshot={null}
        loading={false}
        onRefresh={onRefresh}
        onConsolidate={onConsolidate}
      />,
    );

    expect(screen.getByTestId('ai-memory-empty')).toHaveTextContent('暂无个人画像与记忆');
    fireEvent.click(screen.getByRole('button', { name: '刷新' }));
    fireEvent.click(screen.getByRole('button', { name: '整理沉淀' }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(onConsolidate).toHaveBeenCalledTimes(1);

    rerender(
      <ProfileAndMemoryPanel
        snapshot={createMockSnapshot()}
        consolidating
        onRefresh={onRefresh}
        onConsolidate={onConsolidate}
      />,
    );
    expect(screen.getByRole('button', { name: /整理中/ })).toBeDisabled();
  });

  it('handles proposal accept, edited accept, and 14-day cooldown reject', () => {
    const onResolveProposal = vi.fn();
    render(
      <ProfileAndMemoryPanel
        snapshot={createMockSnapshot()}
        onResolveProposal={onResolveProposal}
      />,
    );

    const proposalGroup = screen.getByTestId('ai-profile-proposal-prop-1');
    expect(proposalGroup).toHaveAttribute('data-field-key', 'sleep_target');
    expect(within(proposalGroup).getByText('作息目标')).toBeInTheDocument();
    expect(within(proposalGroup).queryByText('sleep_target')).toBeNull();
    expect(within(proposalGroup).getByText('23:30 入睡')).toBeInTheDocument();
    expect(within(proposalGroup).getByText('23:00 前入睡')).toBeInTheDocument();
    expect(within(proposalGroup).getByText('依据 2 条')).toBeInTheDocument();
    expect(
      within(proposalGroup).getByText('近两周日记多次提到早睡后次日专注更稳'),
    ).toBeInTheDocument();

    // 1) 直接采纳
    fireEvent.click(within(proposalGroup).getByRole('button', { name: '采纳' }));
    expect(onResolveProposal).toHaveBeenLastCalledWith({
      proposalId: 'prop-1',
      decision: 'accepted',
    });

    // 2) 修改后采纳
    const editInput = within(proposalGroup).getByTestId('ai-proposal-input-prop-1');
    fireEvent.change(editInput, { target: { value: '22:45 前上床' } });
    fireEvent.click(within(proposalGroup).getByRole('button', { name: '修改后采纳' }));
    expect(onResolveProposal).toHaveBeenLastCalledWith({
      proposalId: 'prop-1',
      decision: 'accepted',
      editedValueText: '22:45 前上床',
    });

    // 3) 暂不修改（14天内不再提示）
    fireEvent.click(
      within(proposalGroup).getByRole('button', { name: '暂不修改（14天内不再提示）' }),
    );
    expect(onResolveProposal).toHaveBeenLastCalledWith({
      proposalId: 'prop-1',
      decision: 'rejected',
      cooldownDays: 14,
    });
  });

  it('supports profile lock toggle, inline value/privacy edit, and compact add form', () => {
    const onSetProfileLock = vi.fn();
    const onUpsertProfile = vi.fn();

    render(
      <ProfileAndMemoryPanel
        snapshot={createMockSnapshot()}
        onSetProfileLock={onSetProfileLock}
        onUpsertProfile={onUpsertProfile}
      />,
    );

    const lockedField = screen.getByTestId('ai-profile-field-sleep_target');
    expect(within(lockedField).getByText('已锁定 · 仅你可改')).toBeInTheDocument();
    expect(within(lockedField).getByText('作息目标')).toBeInTheDocument();
    expect(within(lockedField).getByText('作息与健康')).toBeInTheDocument();

    fireEvent.click(within(lockedField).getByRole('button', { name: '解锁' }));
    expect(onSetProfileLock).toHaveBeenCalledWith({
      fieldKey: 'sleep_target',
      locked: false,
    });

    const inferredField = screen.getByTestId('ai-profile-field-study_peak_hours');
    expect(within(inferredField).getByText('AI 自动整理')).toBeInTheDocument();
    expect(within(inferredField).getByText('仅本地展示')).toBeInTheDocument();

    fireEvent.click(within(inferredField).getByRole('button', { name: '锁定' }));
    expect(onSetProfileLock).toHaveBeenCalledWith({
      fieldKey: 'study_peak_hours',
      locked: true,
    });

    const editedField = screen.getByTestId('ai-profile-field-writing_style');
    expect(within(editedField).getByText('你已编辑')).toBeInTheDocument();
    expect(within(editedField).getByText('对 AI 完全隐藏')).toBeInTheDocument();

    // 行内编辑 + 修改隐私级别
    fireEvent.click(within(editedField).getByRole('button', { name: '编辑' }));
    fireEvent.change(within(editedField).getByTestId('ai-profile-edit-input-writing_style'), {
      target: { value: '温柔且有条理' },
    });
    fireEvent.change(within(editedField).getByTestId('ai-profile-edit-privacy-writing_style'), {
      target: { value: 'standard' },
    });
    fireEvent.click(within(editedField).getByRole('button', { name: '保存' }));

    expect(onUpsertProfile).toHaveBeenCalledWith({
      fieldKey: 'writing_style',
      category: 'personal',
      label: '总结语气偏好',
      valueText: '温柔且有条理',
      privacyLevel: 'standard',
      lock: false,
    });

    // 新增偏好字段表单
    fireEvent.click(screen.getByTestId('ai-profile-add-toggle'));
    const addForm = screen.getByTestId('ai-profile-add-form');
    fireEvent.change(within(addForm).getByLabelText('偏好分类'), {
      target: { value: 'focus' },
    });
    fireEvent.change(within(addForm).getByLabelText('隐私范围'), {
      target: { value: 'local_only' },
    });
    fireEvent.change(within(addForm).getByLabelText('偏好名称'), {
      target: { value: '番茄钟节奏' },
    });
    fireEvent.change(within(addForm).getByLabelText('偏好内容'), {
      target: { value: '45分钟专注 + 10分钟休息' },
    });
    fireEvent.click(within(addForm).getByRole('checkbox'));
    fireEvent.click(within(addForm).getByRole('button', { name: '保存偏好' }));

    expect(onUpsertProfile).toHaveBeenLastCalledWith({
      fieldKey: expect.stringMatching(/^custom_focus_/),
      category: 'focus',
      label: '番茄钟节奏',
      valueText: '45分钟专注 + 10分钟休息',
      privacyLevel: 'local_only',
      lock: true,
    });
  });

  it('caps soft commitments at 3 active items and archives on click', () => {
    const onUpdateMemory = vi.fn();
    render(
      <ProfileAndMemoryPanel
        snapshot={createMockSnapshot()}
        onUpdateMemory={onUpdateMemory}
      />,
    );

    fireEvent.click(screen.getByTestId('ai-memory-tab-commitments'));

    const commitmentsSection = screen.getByTestId('ai-memory-section-commitments');
    expect(within(commitmentsSection).getByText('每周跑三次步')).toBeInTheDocument();
    expect(within(commitmentsSection).getByText('温和提醒')).toBeInTheDocument();
    expect(within(commitmentsSection).getByText('近期已达成')).toBeInTheDocument();
    expect(within(commitmentsSection).getByText('临近目标期')).toBeInTheDocument();
    expect(within(commitmentsSection).queryByText('第四条超出上限不应显示')).toBeNull();

    const firstCommitment = screen.getByTestId('ai-soft-commitment-sc-1');
    fireEvent.click(within(firstCommitment).getByRole('button', { name: /归档|已完成/ }));
    expect(onUpdateMemory).toHaveBeenCalledWith({
      id: 'sc-1',
      status: 'archived',
    });
  });

  it('filters memories by search and status, changes pin/privacy, and requires two-step forget', () => {
    const onUpdateMemory = vi.fn();
    const onForgetMemory = vi.fn();

    render(
      <ProfileAndMemoryPanel
        snapshot={createMockSnapshot()}
        onUpdateMemory={onUpdateMemory}
        onForgetMemory={onForgetMemory}
        onRestoreMemory={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('ai-memory-tab-memories'));

    // 置顶项排在最前，且展示 provenance 出处与 validFrom 日期
    const memoryItems = screen.getAllByTestId(/^ai-memory-item-/);
    expect(memoryItems.map((el) => el.getAttribute('data-testid'))).toEqual([
      'ai-memory-item-mem-2',
      'ai-memory-item-mem-1',
      'ai-memory-item-mem-3',
    ]);

    const mem1 = screen.getByTestId('ai-memory-item-mem-1');
    expect(within(mem1).getByText('2026-12-05')).toBeInTheDocument();
    expect(within(mem1).getByText(/把错题遮住答案重做一遍效果最好/)).toBeInTheDocument();
    expect(within(mem1).getByText('学习方法')).toBeInTheDocument();

    // 置顶 / 取消置顶
    fireEvent.click(within(mem1).getByRole('button', { name: '置顶' }));
    expect(onUpdateMemory).toHaveBeenLastCalledWith({ id: 'mem-1', pinned: true });

    const mem2 = screen.getByTestId('ai-memory-item-mem-2');
    fireEvent.click(within(mem2).getByRole('button', { name: '取消置顶' }));
    expect(onUpdateMemory).toHaveBeenLastCalledWith({ id: 'mem-2', pinned: false });

    // 三级隐私权限切换
    const privacySelect = screen.getByTestId('ai-memory-privacy-mem-1');
    fireEvent.change(privacySelect, { target: { value: 'local_only' } });
    expect(onUpdateMemory).toHaveBeenLastCalledWith({
      id: 'mem-1',
      privacyLevel: 'local_only',
    });
    fireEvent.change(privacySelect, { target: { value: 'excluded_from_ai' } });
    expect(onUpdateMemory).toHaveBeenLastCalledWith({
      id: 'mem-1',
      privacyLevel: 'excluded_from_ai',
    });

    // 状态筛选 pills
    fireEvent.click(screen.getByRole('button', { name: '已归档' }));
    expect(screen.queryByTestId('ai-memory-item-mem-1')).toBeNull();
    expect(screen.getByTestId('ai-memory-item-mem-3')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '活跃' }));
    expect(screen.getByTestId('ai-memory-item-mem-1')).toBeInTheDocument();
    expect(screen.queryByTestId('ai-memory-item-mem-3')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '全部' }));
    expect(screen.getAllByTestId(/^ai-memory-item-/)).toHaveLength(3);

    // 按标题/内容/标签筛选
    const searchInput = screen.getByLabelText('按标题、内容或标签筛选');
    fireEvent.change(searchInput, { target: { value: '学习方法' } });
    expect(screen.getByTestId('ai-memory-item-mem-1')).toBeInTheDocument();
    expect(screen.queryByTestId('ai-memory-item-mem-2')).toBeNull();

    fireEvent.change(searchInput, { target: { value: '' } });

    // 两步内联遗忘确认
    const targetMem = screen.getByTestId('ai-memory-item-mem-1');
    fireEvent.click(within(targetMem).getByRole('button', { name: '遗忘' }));
    expect(onForgetMemory).not.toHaveBeenCalled();

    const confirmBar = screen.getByTestId('ai-memory-forget-confirm-mem-1');
    fireEvent.click(within(confirmBar).getByRole('button', { name: '取消' }));
    expect(screen.queryByTestId('ai-memory-forget-confirm-mem-1')).toBeNull();
    expect(onForgetMemory).not.toHaveBeenCalled();

    fireEvent.click(within(targetMem).getByRole('button', { name: '遗忘' }));
    expect(screen.getByText('遗忘后可在下方撤销恢复')).toBeInTheDocument();
    fireEvent.click(
      within(screen.getByTestId('ai-memory-forget-confirm-mem-1')).getByRole('button', {
        name: '确认遗忘',
      }),
    );
    expect(onForgetMemory).toHaveBeenCalledWith({ id: 'mem-1', soft: true });
  });

  it('blocks same-frame double-clicks on async actions via ref lock (A-07)', async () => {
    let resolveConsolidate: () => void = () => {};
    const onConsolidate = vi.fn(
      () => new Promise<void>((resolve) => {
        resolveConsolidate = resolve;
      }),
    );

    render(
      <ProfileAndMemoryPanel
        snapshot={createMockSnapshot()}
        onConsolidate={onConsolidate}
      />,
    );

    const consolidateBtn = screen.getByRole('button', { name: '整理沉淀' });
    fireEvent.click(consolidateBtn);
    fireEvent.click(consolidateBtn);
    expect(onConsolidate).toHaveBeenCalledTimes(1);

    resolveConsolidate?.();
    await Promise.resolve();
  });

  it('switches top tabs cleanly, omits empty proposals section, and hides memory toolbar when empty', () => {
    render(
      <ProfileAndMemoryPanel
        snapshot={{
          generatedAt: '2026-12-21T10:00:00.000Z',
          pendingProposals: [],
          profileFields: [],
          softCommitments: [],
          memories: [],
        }}
      />,
    );

    expect(screen.getByTestId('ai-memory-tab-profile')).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByTestId('ai-memory-section-proposals')).toBeNull();
    expect(screen.getByText('暂无长期个人画像')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('ai-memory-tab-memories'));
    expect(screen.getByTestId('ai-memory-tab-memories')).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByLabelText('按标题、内容或标签筛选')).toBeNull();
    expect(screen.getByText('暂无长期记忆')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('ai-memory-tab-commitments'));
    expect(screen.getByTestId('ai-memory-tab-commitments')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('暂无进行中的温和约定')).toBeInTheDocument();
  });

  it('renders raw English profile keys like study_preference as Chinese labels and submits Chinese label on edit (RC-6)', () => {
    const onUpsertProfile = vi.fn();
    render(
      <ProfileAndMemoryPanel
        snapshot={createMockSnapshot({
          profileFields: [
            {
              fieldKey: 'study_preference',
              category: 'study',
              label: 'study_preference',
              valueText: '番茄钟配合先易后难',
              authority: 'ai_inferred',
              confidence: 0.9,
              evidenceCount: 2,
              evidenceRefs: [],
              privacyLevel: 'standard',
              updatedBy: 'ai',
              createdAt: '2026-12-20T00:00:00.000Z',
              updatedAt: '2026-12-20T00:00:00.000Z',
            },
            {
              fieldKey: 'custom_unknown_metric',
              category: 'personal',
              label: 'custom_unknown_metric',
              valueText: '喜欢安静环境',
              authority: 'ai_inferred',
              confidence: 0.7,
              evidenceCount: 1,
              evidenceRefs: [],
              privacyLevel: 'standard',
              updatedBy: 'ai',
              createdAt: '2026-12-20T00:00:00.000Z',
              updatedAt: '2026-12-20T00:00:00.000Z',
            },
          ],
        })}
        onUpsertProfile={onUpsertProfile}
      />,
    );

    const studyField = screen.getByTestId('ai-profile-field-study_preference');
    expect(studyField).toHaveAttribute('aria-label', '学习偏好');
    expect(within(studyField).getByText('学习偏好')).toBeInTheDocument();
    expect(within(studyField).queryByText('study_preference')).toBeNull();

    const unknownField = screen.getByTestId('ai-profile-field-custom_unknown_metric');
    expect(unknownField).toHaveAttribute('aria-label', '个人偏好');
    expect(within(unknownField).queryByText('custom_unknown_metric')).toBeNull();

    fireEvent.click(within(studyField).getByRole('button', { name: '编辑' }));
    expect(within(studyField).getByLabelText('编辑偏好内容 学习偏好')).toBeInTheDocument();
    expect(within(studyField).getByLabelText('隐私等级 学习偏好')).toBeInTheDocument();
    fireEvent.change(within(studyField).getByTestId('ai-profile-edit-input-study_preference'), {
      target: { value: '上午专注攻克难题' },
    });
    fireEvent.click(within(studyField).getByRole('button', { name: '保存' }));

    expect(onUpsertProfile).toHaveBeenCalledWith({
      fieldKey: 'study_preference',
      category: 'study',
      label: '学习偏好',
      valueText: '上午专注攻克难题',
      privacyLevel: 'standard',
      lock: false,
    });
  });

  it('AI-046 & AI-137: adapts forget hint without restore handler, submits edited proposal on primary accept, stacks undo entries, and confirms re-enabling invalidated memory', () => {
    const onForgetWithoutRestore = vi.fn();
    const { unmount } = render(
      <ProfileAndMemoryPanel
        snapshot={createMockSnapshot()}
        onForgetMemory={onForgetWithoutRestore}
      />,
    );
    fireEvent.click(screen.getByTestId('ai-memory-tab-memories'));
    const mem1NoRestore = screen.getByTestId('ai-memory-item-mem-1');
    fireEvent.click(within(mem1NoRestore).getByRole('button', { name: '遗忘' }));
    expect(screen.getByText('确认后将移除这条记忆')).toBeInTheDocument();
    expect(screen.queryByText('遗忘后可在下方撤销恢复')).not.toBeInTheDocument();
    unmount();

    const onResolveProposal = vi.fn();
    const onUpdateMemory = vi.fn();
    const onForgetMemory = vi.fn((req: { id: string }) => ({
      ok: true,
      forgotten: true,
      deletedAt: `2026-12-27T00:00:0${req.id === 'mem-1' ? '1' : '2'}.000Z`,
      previousStatus: 'active' as const,
      previousInvalidAt: null,
    }));
    const onRestoreMemory = vi.fn();

    render(
      <ProfileAndMemoryPanel
        snapshot={createMockSnapshot({
          memories: [
            ...createMockSnapshot().memories,
            {
              ...createMockSnapshot().memories[2],
              id: 'mem-invalid',
              title: '已失效作息记忆',
              status: 'invalidated',
            },
          ],
        })}
        onResolveProposal={onResolveProposal}
        onUpdateMemory={onUpdateMemory}
        onForgetMemory={onForgetMemory}
        onRestoreMemory={onRestoreMemory}
      />,
    );

    // 1) AI-137: 修改草稿后点主按钮「采纳」直接提交改写值
    const proposalGroup = screen.getByTestId('ai-profile-proposal-prop-1');
    fireEvent.change(within(proposalGroup).getByTestId('ai-proposal-input-prop-1'), {
      target: { value: '22:30 前准备休息' },
    });
    fireEvent.click(within(proposalGroup).getByRole('button', { name: '采纳' }));
    expect(onResolveProposal).toHaveBeenCalledWith({
      proposalId: 'prop-1',
      decision: 'accepted',
      editedValueText: '22:30 前准备休息',
    });

    // 2) AI-137: 连续遗忘保留撤销栈（按后进先出撤销）
    fireEvent.click(screen.getByTestId('ai-memory-tab-memories'));
    const mem1 = screen.getByTestId('ai-memory-item-mem-1');
    fireEvent.click(within(mem1).getByRole('button', { name: '遗忘' }));
    fireEvent.click(within(screen.getByTestId('ai-memory-forget-confirm-mem-1')).getByRole('button', { name: '确认遗忘' }));
    const mem2 = screen.getByTestId('ai-memory-item-mem-2');
    fireEvent.click(within(mem2).getByRole('button', { name: '遗忘' }));
    fireEvent.click(within(screen.getByTestId('ai-memory-forget-confirm-mem-2')).getByRole('button', { name: '确认遗忘' }));

    const undoBar = screen.getByTestId('memory-undo-bar');
    expect(undoBar).toHaveTextContent('咖啡敏感时段');
    expect(undoBar).toHaveTextContent('另有 1 条可撤销');

    fireEvent.click(screen.getByTestId('memory-undo-bar-restore'));
    expect(onRestoreMemory).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'mem-2' }));
    expect(screen.getByTestId('memory-undo-bar')).toHaveTextContent('高数错题复盘法');

    fireEvent.click(screen.getByTestId('memory-undo-bar-restore'));
    expect(onRestoreMemory).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'mem-1' }));

    // 3) AI-137: 已失效记忆重新启用需先确认
    const invalidSwitch = screen.getByTestId('ai-memory-enable-mem-invalid');
    fireEvent.click(invalidSwitch);
    expect(onUpdateMemory).not.toHaveBeenCalled();
    const reenableBar = screen.getByTestId('ai-memory-reenable-confirm-mem-invalid');
    expect(reenableBar).toHaveTextContent('这条记忆已失效，确认重新启用？');
    fireEvent.click(within(reenableBar).getByTestId('ai-memory-reenable-confirm-btn-mem-invalid'));
    expect(onUpdateMemory).toHaveBeenCalledWith({
      id: 'mem-invalid',
      status: 'active',
    });
  });

  it('TM-59: formats early-morning memory validFrom and provenance sourceDate using dayStartHour', () => {
    const earlyMorningIso = new Date(2026, 11, 23, 2, 30, 0).toISOString();
    const snapshot = createMockSnapshot({
      memories: [
        {
          ...createMockSnapshot().memories[0]!,
          id: 'mem-early',
          title: '凌晨复盘记忆',
          validFrom: earlyMorningIso,
          provenance: [
            {
              id: 901,
              memoryId: 'mem-early',
              sourceType: 'chat',
              sourceId: 'msg-early',
              sourceDate: earlyMorningIso,
              sourceExcerpt: '凌晨两点半记录的想法',
              createdAt: earlyMorningIso,
            },
          ],
        },
      ],
    });

    const { rerender } = render(<ProfileAndMemoryPanel snapshot={snapshot} dayStartHour={4} />);
    fireEvent.click(screen.getByTestId('ai-memory-tab-memories'));
    const row = screen.getByTestId('ai-memory-item-mem-early');
    expect(row).toHaveTextContent('2026-12-22');
    expect(row).toHaveTextContent('出处（2026-12-22）');

    rerender(<ProfileAndMemoryPanel snapshot={snapshot} dayStartHour={0} />);
    expect(screen.getByTestId('ai-memory-item-mem-early')).toHaveTextContent('2026-12-23');
    expect(screen.getByTestId('ai-memory-item-mem-early')).toHaveTextContent('出处（2026-12-23）');
  });

  it('prevents custom profile labels from hijacking reserved keys or colliding across CJK+ASCII labels, and omits undefined expectedDeletedAt on restore', () => {
    const onUpsertProfile = vi.fn();
    const onForgetMemory = vi.fn(() => ({
      ok: true,
      forgotten: true,
      previousStatus: 'active' as const,
      previousInvalidAt: null,
    }));
    const onRestoreMemory = vi.fn();

    render(
      <ProfileAndMemoryPanel
        snapshot={createMockSnapshot()}
        onUpsertProfile={onUpsertProfile}
        onForgetMemory={onForgetMemory}
        onRestoreMemory={onRestoreMemory}
      />,
    );

    // 1. Adding a custom profile with reserved label "nickname" must NOT overwrite reserved fieldKey "nickname"
    fireEvent.click(screen.getByTestId('ai-profile-add-toggle'));
    fireEvent.change(screen.getByLabelText('偏好名称'), { target: { value: 'nickname' } });
    fireEvent.change(screen.getByLabelText('偏好内容'), { target: { value: '仅限自定义展示' } });
    fireEvent.click(screen.getByRole('button', { name: '保存偏好' }));

    expect(onUpsertProfile).toHaveBeenCalledTimes(1);
    const reservedCall = onUpsertProfile.mock.calls[0]![0] as { fieldKey: string };
    expect(reservedCall.fieldKey).not.toBe('nickname');
    expect(reservedCall.fieldKey).toMatch(/^custom_/);

    // 2. Two distinct mixed CJK + ASCII labels ("英语 A" vs "数学 A") must produce distinct keys
    fireEvent.click(screen.getByTestId('ai-profile-add-toggle'));
    fireEvent.change(screen.getByLabelText('偏好名称'), { target: { value: '英语 A' } });
    fireEvent.change(screen.getByLabelText('偏好内容'), { target: { value: '上午背词汇' } });
    fireEvent.click(screen.getByRole('button', { name: '保存偏好' }));

    fireEvent.click(screen.getByTestId('ai-profile-add-toggle'));
    fireEvent.change(screen.getByLabelText('偏好名称'), { target: { value: '数学 A' } });
    fireEvent.change(screen.getByLabelText('偏好内容'), { target: { value: '下午刷真题' } });
    fireEvent.click(screen.getByRole('button', { name: '保存偏好' }));

    const keyEn = (onUpsertProfile.mock.calls[1]![0] as { fieldKey: string }).fieldKey;
    const keyMath = (onUpsertProfile.mock.calls[2]![0] as { fieldKey: string }).fieldKey;
    expect(keyEn).not.toBe('a');
    expect(keyMath).not.toBe('a');
    expect(keyEn).not.toBe(keyMath);

    // 3. Restoring when forget returned no deletedAt must omit expectedDeletedAt rather than passing null
    fireEvent.click(screen.getByTestId('ai-memory-tab-memories'));
    const mem1 = screen.getByTestId('ai-memory-item-mem-1');
    fireEvent.click(within(mem1).getByRole('button', { name: '遗忘' }));
    fireEvent.click(within(screen.getByTestId('ai-memory-forget-confirm-mem-1')).getByRole('button', { name: '确认遗忘' }));
    fireEvent.click(screen.getByTestId('memory-undo-bar-restore'));

    expect(onRestoreMemory).toHaveBeenCalledTimes(1);
    const restoreReq = onRestoreMemory.mock.calls[0]![0] as Record<string, unknown>;
    expect(restoreReq.id).toBe('mem-1');
    expect('expectedDeletedAt' in restoreReq).toBe(false);
  });
});
