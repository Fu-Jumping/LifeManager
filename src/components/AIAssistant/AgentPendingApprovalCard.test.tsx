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
});
