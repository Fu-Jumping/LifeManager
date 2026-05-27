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
    expect(screen.getByText('2026-05-24 -> 2026-05-25')).toBeInTheDocument();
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
});
