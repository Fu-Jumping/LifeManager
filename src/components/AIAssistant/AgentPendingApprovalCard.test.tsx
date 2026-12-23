import { fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import { AgentPendingApprovalCard } from './AgentPendingApprovalCard';
import type { AgentPendingRunSummary } from '../../types/aiAgent';

const makePendingRun = (overrides?: Partial<AgentPendingRunSummary>): AgentPendingRunSummary => ({
  runId: 'run-pending-1',
  sessionId: 'session-1',
  assistantMessageId: 'msg-assistant-1',
  status: 'awaiting_approval',
  expiresAt: '2026-12-11T12:00:00.000Z',
  createdAt: '2026-12-11T10:00:00.000Z',
  updatedAt: '2026-12-11T10:00:00.000Z',
  pendingActions: [
    {
      toolCallId: 'tc-task-1',
      toolName: 'task.create',
      riskTier: 'tier_b',
      label: '新建复习任务',
      summary: '创建任务「整理高数错题」并排入明天计划',
      args: {
        title: '整理高数错题',
        planDate: '2026-12-12',
      },
      expectedVersions: [],
      idempotencyKey: 'idem-1',
    },
    {
      toolCallId: 'tc-note-2',
      toolName: 'notes.create_note',
      riskTier: 'tier_b',
      label: '创建复盘笔记',
      summary: '在「学习/复盘.md」写入本周总结',
      args: {
        relativePath: '学习/复盘.md',
        content: '本周完成了 3 份真题练习。',
      },
      expectedVersions: [],
      idempotencyKey: 'idem-2',
    },
  ],
  ...overrides,
});

describe('AgentPendingApprovalCard', () => {
  it('selects all actions by default and emits approvedToolCallIds on approve', () => {
    const onApprove = vi.fn();
    const onReject = vi.fn();

    render(
      <AgentPendingApprovalCard
        pendingRun={makePendingRun()}
        onApprove={onApprove}
        onReject={onReject}
      />,
    );

    expect(screen.getByText('待确认执行')).toBeInTheDocument();
    expect(screen.getByTestId('ai-agent-pending-count-run-pending-1')).toHaveTextContent('已选 2/2 项');
    const firstCheckbox = screen.getByRole('checkbox', { name: '新建复习任务' });
    const secondCheckbox = screen.getByRole('checkbox', { name: '创建复盘笔记' });
    expect(firstCheckbox).toBeChecked();
    expect(secondCheckbox).toBeChecked();
    expect(screen.getByText('创建任务「整理高数错题」并排入明天计划')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '确认执行' }));

    expect(onApprove).toHaveBeenCalledWith({
      runId: 'run-pending-1',
      approvedToolCallIds: ['tc-task-1', 'tc-note-2'],
      modifiedArgsByToolCallId: {},
    });
    expect(onReject).not.toHaveBeenCalled();
  });

  it('tracks inline edits for title, planDate, and content and excludes unchecked actions', () => {
    const onApprove = vi.fn();

    render(
      <AgentPendingApprovalCard
        pendingRun={makePendingRun()}
        onApprove={onApprove}
        onReject={vi.fn()}
      />,
    );

    const taskGroup = screen.getByRole('group', { name: '新建复习任务' });
    fireEvent.change(within(taskGroup).getByLabelText('标题'), {
      target: { value: '整理高数极限错题' },
    });
    fireEvent.change(within(taskGroup).getByLabelText('计划日期'), {
      target: { value: '2026-12-14' },
    });

    const noteGroup = screen.getByRole('group', { name: '创建复盘笔记' });
    fireEvent.change(within(noteGroup).getByLabelText('内容'), {
      target: { value: '补充后的复盘内容' },
    });

    // 取消勾选第二项后，仅第一项进入审批和修改映射，且未勾选项置灰提示
    const secondRow = screen.getByTestId('ai-agent-pending-action-tc-note-2');
    fireEvent.click(screen.getByRole('checkbox', { name: '创建复盘笔记' }));
    expect(secondRow).toHaveClass('aiwb-fieldcard--dimmed');
    expect(screen.getByTestId('ai-agent-pending-count-run-pending-1')).toHaveTextContent('已选 1/2 项');
    fireEvent.click(screen.getByRole('button', { name: '确认执行' }));

    expect(onApprove).toHaveBeenCalledWith({
      runId: 'run-pending-1',
      approvedToolCallIds: ['tc-task-1'],
      modifiedArgsByToolCallId: {
        'tc-task-1': {
          title: '整理高数极限错题',
          planDate: '2026-12-14',
        },
      },
    });
  });

  it('disables approve button when zero actions are checked or busy is true', () => {
    const { rerender } = render(
      <AgentPendingApprovalCard
        pendingRun={makePendingRun()}
        onApprove={vi.fn()}
        onReject={vi.fn()}
      />,
    );

    const approveBtn = screen.getByRole('button', { name: '确认执行' });
    expect(approveBtn).toBeEnabled();

    fireEvent.click(screen.getByRole('checkbox', { name: '新建复习任务' }));
    fireEvent.click(screen.getByRole('checkbox', { name: '创建复盘笔记' }));
    expect(approveBtn).toBeDisabled();

    rerender(
      <AgentPendingApprovalCard
        pendingRun={makePendingRun()}
        busy
        onApprove={vi.fn()}
        onReject={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: '确认执行' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '取消操作' })).toBeDisabled();
  });

  it('invokes onReject when clicking cancel button', () => {
    const onReject = vi.fn();

    render(
      <AgentPendingApprovalCard
        pendingRun={makePendingRun()}
        onApprove={vi.fn()}
        onReject={onReject}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '取消操作' }));
    expect(onReject).toHaveBeenCalledWith('run-pending-1');
  });

  it('renders conflict alert banner and refresh button when conflictMessage is provided', () => {
    const onRefreshOnConflict = vi.fn();

    render(
      <AgentPendingApprovalCard
        pendingRun={makePendingRun()}
        conflictMessage="目标任务已被其他操作修改，请刷新后重试。"
        onApprove={vi.fn()}
        onReject={vi.fn()}
        onRefreshOnConflict={onRefreshOnConflict}
      />,
    );

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('目标任务已被其他操作修改，请刷新后重试。');

    fireEvent.click(screen.getByRole('button', { name: '刷新最新数据' }));
    expect(onRefreshOnConflict).toHaveBeenCalledWith('run-pending-1');
  });

  describe('inline-summary presentation', () => {
    const makeMultiTaskInlineRun = (): AgentPendingRunSummary => makePendingRun({
      runId: 'run-inline-tasks',
      pendingActions: [
        {
          toolCallId: 'tc-inline-1',
          toolName: 'task.create',
          riskTier: 'tier_b',
          label: '新建待办：整理高数错题',
          summary: '新建任务「整理高数错题」（2026-12-23）',
          args: {
            title: '整理高数错题',
            planDate: '2026-12-23',
            requireConfirmation: true,
          },
          expectedVersions: [],
          idempotencyKey: 'idem-inline-1',
        },
        {
          toolCallId: 'tc-inline-2',
          toolName: 'task.create',
          riskTier: 'tier_b',
          label: '新建待办：背 50 个英语单词',
          summary: '新建任务「背 50 个英语单词」（2026-12-23）',
          args: {
            title: '背 50 个英语单词',
            planDate: '2026-12-23',
            requireConfirmation: true,
          },
          expectedVersions: [],
          idempotencyKey: 'idem-inline-2',
        },
        {
          toolCallId: 'tc-inline-3',
          toolName: 'task.create',
          riskTier: 'tier_b',
          label: '新建待办：完成实验报告',
          summary: '新建任务「完成实验报告」（2026-12-23）',
          args: {
            title: '完成实验报告',
            planDate: '2026-12-23',
            requireConfirmation: true,
          },
          expectedVersions: [],
          idempotencyKey: 'idem-inline-3',
        },
      ],
    });

    it('renders inline checkboxes for editable task.create drafts without text inputs and approves checked subset', () => {
      const onApprove = vi.fn();
      const onReject = vi.fn();
      const onOpenInInspector = vi.fn();

      render(
        <AgentPendingApprovalCard
          pendingRun={makeMultiTaskInlineRun()}
          presentation="inline-summary"
          onOpenInInspector={onOpenInInspector}
          onApprove={onApprove}
          onReject={onReject}
        />,
      );

      // 流内摘要保持紧凑：展示逐项复选框与摘要，但不平铺表单输入框
      expect(screen.queryByRole('textbox')).toBeNull();
      expect(screen.getByTestId('ai-agent-pending-count-run-inline-tasks')).toHaveTextContent('已选 3/3 项');

      const firstCheckbox = screen.getByRole('checkbox', { name: '新建待办：整理高数错题' });
      const secondCheckbox = screen.getByRole('checkbox', { name: '新建待办：背 50 个英语单词' });
      const thirdCheckbox = screen.getByRole('checkbox', { name: '新建待办：完成实验报告' });
      expect(firstCheckbox).toBeChecked();
      expect(secondCheckbox).toBeChecked();
      expect(thirdCheckbox).toBeChecked();
      expect(screen.getByText('新建任务「整理高数错题」（2026-12-23）')).toBeInTheDocument();

      // 取消勾选第 2 项后，计数徽标与主按钮文案同步更新并置灰该行
      fireEvent.click(secondCheckbox);
      expect(screen.getByTestId('ai-agent-pending-action-tc-inline-2')).toHaveClass('aiwb-fieldcard--dimmed');
      expect(screen.getByTestId('ai-agent-pending-action-tc-inline-2')).toHaveAttribute('data-selected', 'false');
      expect(screen.getByTestId('ai-agent-pending-count-run-inline-tasks')).toHaveTextContent('已选 2/3 项');

      const approveBtn = screen.getByRole('button', { name: '确认执行（已选 2/3 项）' });
      expect(approveBtn).toBeEnabled();
      fireEvent.click(approveBtn);

      expect(onApprove).toHaveBeenCalledWith({
        runId: 'run-inline-tasks',
        approvedToolCallIds: ['tc-inline-1', 'tc-inline-3'],
        modifiedArgsByToolCallId: {},
      });
      expect(onReject).not.toHaveBeenCalled();
    });

    it('disables inline approve when zero drafts are selected and wires inspector/cancel actions', () => {
      const onApprove = vi.fn();
      const onReject = vi.fn();
      const onOpenInInspector = vi.fn();

      render(
        <AgentPendingApprovalCard
          pendingRun={makeMultiTaskInlineRun()}
          presentation="inline-summary"
          onOpenInInspector={onOpenInInspector}
          onApprove={onApprove}
          onReject={onReject}
        />,
      );

      fireEvent.click(screen.getByRole('checkbox', { name: '新建待办：整理高数错题' }));
      fireEvent.click(screen.getByRole('checkbox', { name: '新建待办：背 50 个英语单词' }));
      fireEvent.click(screen.getByRole('checkbox', { name: '新建待办：完成实验报告' }));

      expect(screen.getByTestId('ai-agent-pending-count-run-inline-tasks')).toHaveTextContent('已选 0/3 项');
      expect(screen.getByRole('button', { name: '确认执行（已选 0/3 项）' })).toBeDisabled();

      const openInspectorBtn = screen.getByRole('button', { name: '在工作台细调' });
      expect(openInspectorBtn).toHaveAttribute('data-testid', 'ai-agent-open-inspector-run-inline-tasks');
      fireEvent.click(openInspectorBtn);
      expect(onOpenInInspector).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByRole('button', { name: '取消操作' }));
      expect(onReject).toHaveBeenCalledWith('run-inline-tasks');
      expect(onApprove).not.toHaveBeenCalled();
    });

    it('uses concise primary label for single-item inline cards and disables all controls when busy', () => {
      const singleRun = makePendingRun({
        runId: 'run-inline-single',
        pendingActions: [makeMultiTaskInlineRun().pendingActions[0]!],
      });

      const { rerender } = render(
        <AgentPendingApprovalCard
          pendingRun={singleRun}
          presentation="inline-summary"
          onOpenInInspector={vi.fn()}
          onApprove={vi.fn()}
          onReject={vi.fn()}
        />,
      );

      expect(screen.getByRole('button', { name: '确认执行' })).toBeEnabled();
      expect(screen.getByRole('button', { name: '在工作台细调' })).toBeEnabled();

      rerender(
        <AgentPendingApprovalCard
          pendingRun={singleRun}
          presentation="inline-summary"
          busy
          onOpenInInspector={vi.fn()}
          onApprove={vi.fn()}
          onReject={vi.fn()}
        />,
      );

      expect(screen.getByRole('checkbox', { name: '新建待办：整理高数错题' })).toBeDisabled();
      expect(screen.getByRole('button', { name: '确认执行' })).toBeDisabled();
      expect(screen.getByRole('button', { name: '在工作台细调' })).toBeDisabled();
      expect(screen.getByRole('button', { name: '取消操作' })).toBeDisabled();
    });
  });
});
