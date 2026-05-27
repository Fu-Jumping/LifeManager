import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import { InspectorPanel } from './InspectorPanel';
import type { AIActionProposal } from '../../types/ai';

const proposal: AIActionProposal = {
  id: 'proposal-1',
  sessionId: 'session-1',
  messageId: 'message-1',
  toolName: 'task.updateFields',
  title: '调整任务日期',
  summary: '改到明天',
  arguments: {},
  riskLevel: 'low',
  executionMode: 'confirm',
  confidence: 0.9,
  targetRefs: [],
  createdAt: '2026-05-24T09:00:00.000Z',
  status: 'pending',
};

describe('InspectorPanel', () => {
  it('renders tabs and selected action details', () => {
    render(
      <InspectorPanel
        open
        selection={{
          tab: 'actions',
          proposalId: 'proposal-1',
        }}
        messages={[]}
        proposals={[proposal]}
        executions={[]}
        onConfirmProposal={vi.fn()}
        onRejectProposal={vi.fn()}
        onUndoExecution={vi.fn()}
      />,
    );

    expect(screen.getByText('候选')).toBeInTheDocument();
    expect(screen.getByText('动作')).toBeInTheDocument();
    expect(screen.getByText('依据')).toBeInTheDocument();
    expect(screen.getByText('工具')).toBeInTheDocument();
    expect(screen.getByText('历史')).toBeInTheDocument();
    expect(screen.getByText('调整任务日期')).toBeInTheDocument();
  });

  it('routes action callbacks from inspector details', () => {
    const onConfirmProposal = vi.fn();
    render(
      <InspectorPanel
        open
        selection={{
          tab: 'actions',
          proposalId: 'proposal-1',
        }}
        messages={[]}
        proposals={[proposal]}
        executions={[]}
        onConfirmProposal={onConfirmProposal}
        onRejectProposal={vi.fn()}
        onUndoExecution={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '确认' }));

    expect(onConfirmProposal).toHaveBeenCalledWith('proposal-1');
  });
});
