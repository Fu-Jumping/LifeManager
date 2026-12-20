import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import { ActionProposalCards } from './ActionProposalCards';
import type { AIActionExecution, AIActionProposal } from '../../types/ai';

const proposal: AIActionProposal = {
  id: 'proposal-1',
  sessionId: 'session-1',
  messageId: 'message-1',
  toolName: 'task.updateFields',
  title: '调整任务日期',
  summary: '改到明天',
  arguments: {},
  preview: {
    targetLabel: '统计页导出',
    fieldChanges: [
      {
        field: 'planDate',
        label: '计划日期',
        before: '2026-05-24',
        after: '2026-05-25',
      },
    ],
  },
  riskLevel: 'low',
  executionMode: 'confirm',
  confidence: 0.9,
  targetRefs: [],
  createdAt: '2026-05-24T09:00:00.000Z',
  status: 'pending',
};

const execution: AIActionExecution = {
  id: 'execution-1',
  proposalId: proposal.id,
  executedAt: '2026-05-24T09:00:00.000Z',
  executor: 'auto',
  commandName: proposal.toolName,
  resultSummary: '已执行',
  undoAvailable: true,
};

describe('ActionProposalCards 失败自动提案可确认（侧边栏#1 UI 半边）', () => {
  const autoProposal: AIActionProposal = {
    id: 'proposal-auto',
    sessionId: 'session-1',
    messageId: 'message-1',
    toolName: 'task.create',
    title: '自动写入任务',
    summary: '低风险自动执行',
    arguments: {},
    riskLevel: 'low',
    executionMode: 'auto',
    confidence: 0.95,
    targetRefs: [],
    createdAt: '2026-05-24T09:00:00.000Z',
    status: 'pending',
  };

  it('shows the confirm button for an auto proposal whose execution failed (no execution record)', () => {
    const onConfirm = vi.fn();
    render(
      <ActionProposalCards
        proposals={[autoProposal]}
        executions={[]}
        onConfirm={onConfirm}
        onReject={vi.fn()}
        onUndo={vi.fn()}
        onInspect={vi.fn()}
      />,
    );

    const confirmButton = screen.getByRole('button', { name: '确认' });
    fireEvent.click(confirmButton);
    expect(onConfirm).toHaveBeenCalledWith('proposal-auto');
  });

  it('keeps executed auto proposals without a confirm button', () => {
    render(
      <ActionProposalCards
        proposals={[{ ...autoProposal, status: 'executed' }]}
        executions={[{ ...execution, id: 'execution-auto', proposalId: autoProposal.id }]}
        onConfirm={vi.fn()}
        onReject={vi.fn()}
        onUndo={vi.fn()}
        onInspect={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: '确认' })).toBeNull();
  });
});

describe('ActionProposalCards', () => {
  it('renders diff summary and confirm/reject actions', () => {
    const onConfirm = vi.fn();
    const onReject = vi.fn();
    const onInspect = vi.fn();
    render(
      <ActionProposalCards
        proposals={[proposal]}
        executions={[]}
        onConfirm={onConfirm}
        onReject={onReject}
        onUndo={vi.fn()}
        onInspect={onInspect}
      />,
    );

    expect(screen.getByText('调整任务日期')).toBeInTheDocument();
    expect(screen.getByText('2026-05-24 → 2026-05-25')).toBeInTheDocument();
    expect(screen.getByText('需确认')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    fireEvent.click(screen.getByRole('button', { name: '拒绝' }));
    fireEvent.click(screen.getByText('调整任务日期'));

    expect(onConfirm).toHaveBeenCalledWith('proposal-1');
    expect(onReject).toHaveBeenCalledWith('proposal-1');
    expect(onInspect).toHaveBeenCalledWith('proposal-1');
  });

  it('renders undo for executed proposals and hides confirm on blocked proposals', () => {
    const onUndo = vi.fn();
    render(
      <ActionProposalCards
        proposals={[
          { ...proposal, status: 'executed', executionMode: 'auto' },
          {
            ...proposal,
            id: 'proposal-blocked',
            title: '删除任务',
            riskLevel: 'blocked',
            executionMode: 'blocked',
            status: 'blocked',
          },
        ]}
        executions={[execution]}
        onConfirm={vi.fn()}
        onReject={vi.fn()}
        onUndo={onUndo}
        onInspect={vi.fn()}
      />,
    );

    expect(screen.getByText('可撤销')).toBeInTheDocument();
    expect(screen.getByText('已阻止')).toBeInTheDocument();
    expect(screen.queryAllByRole('button', { name: '确认' })).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: '撤销' }));

    expect(onUndo).toHaveBeenCalledWith('execution-1');
  });

  it('disables confirm/reject and undo buttons when IDs are busy (AI-07)', () => {
    render(
      <ActionProposalCards
        proposals={[
          proposal,
          {
            ...proposal,
            id: 'proposal-executed',
            title: '已执行提案',
            status: 'executed',
            executionMode: 'auto',
          },
        ]}
        executions={[
          {
            ...execution,
            id: 'exec-busy',
            proposalId: 'proposal-executed',
          },
        ]}
        busyProposalIds={new Set(['proposal-1'])}
        busyExecutionIds={new Set(['exec-busy'])}
        onConfirm={vi.fn()}
        onReject={vi.fn()}
        onUndo={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: '确认' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '拒绝' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '撤销' })).toBeDisabled();
  });

  it('hides confirm/reject for rejected/undone/executed terminal proposals, styles high-risk with warn, and renders preview without summary', () => {
    render(
      <ActionProposalCards
        proposals={[
          {
            ...proposal,
            id: 'proposal-rejected',
            title: '被拒绝的提案',
            status: 'rejected',
            summary: '',
            preview: {
              targetLabel: '目标任务',
              fieldChanges: [{ field: 'title', label: '标题', before: 'A', after: 'B' }],
            },
          },
          {
            ...proposal,
            id: 'proposal-undone',
            title: '已撤销的提案',
            status: 'undone',
          },
          {
            ...proposal,
            id: 'proposal-high-risk',
            title: '高风险变更',
            riskLevel: 'high',
            status: 'pending',
          },
        ]}
        executions={[]}
        onConfirm={vi.fn()}
        onReject={vi.fn()}
        onUndo={vi.fn()}
      />,
    );

    expect(screen.getByText('已拒绝')).toBeInTheDocument();
    expect(screen.getByText('已撤销')).toBeInTheDocument();
    const warnTag = screen.getByText('高风险');
    expect(warnTag).toHaveClass('aiwb-btn--warn');
    expect(screen.getByText('A → B')).toBeInTheDocument();
    // 只有高风险 pending 提案保留确认/拒绝按钮。
    expect(screen.getAllByRole('button', { name: '确认' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: '拒绝' })).toHaveLength(1);
  });
});
