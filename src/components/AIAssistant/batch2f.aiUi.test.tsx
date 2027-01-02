import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AIChatMessage } from '../../types/ai';
import type { AgentPendingRunSummary } from '../../types/aiAgent';
import type { AgentMemoryCenterSnapshot } from '../../types/aiMemory';

const markdownMocks = vi.hoisted(() => ({
  renderChatMarkdownStreaming: vi.fn(),
}));

vi.mock('./chatMarkdown', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./chatMarkdown')>();
  markdownMocks.renderChatMarkdownStreaming.mockImplementation(actual.renderChatMarkdownStreaming);
  return {
    ...actual,
    renderChatMarkdownStreaming: markdownMocks.renderChatMarkdownStreaming,
  };
});

import { AgentPendingApprovalCard } from './AgentPendingApprovalCard';
import { ChatMessageList } from './ChatMessageList';
import { ChatShell } from './ChatShell';
import { ProfileAndMemoryPanel } from './ProfileAndMemoryPanel';

const fs = process.getBuiltinModule('fs');
const path = process.getBuiltinModule('path');

const buildStreamingAssistantMessage = (text: string): AIChatMessage => ({
  id: 'msg-stream-1',
  sessionId: 'session-1',
  role: 'assistant',
  text,
  blocks: [{ kind: 'text', text }],
  createdAt: '2026-05-10T10:00:00.000Z',
  status: 'streaming',
});

const buildMemorySnapshot = (memoryCount: number, commitmentCount: number): AgentMemoryCenterSnapshot => ({
  generatedAt: '2026-05-10T10:00:00.000Z',
  profileFields: [],
  pendingProposals: [],
  memories: Array.from({ length: memoryCount }, (_, idx) => ({
    id: `mem-${idx + 1}`,
    memoryType: 'semantic',
    domain: 'work',
    title: `记忆标题 ${idx + 1}`,
    content: `记忆内容详情 ${idx + 1}`,
    segmentedText: `记忆 标题 ${idx + 1}`,
    tags: ['标签'],
    validFrom: '2026-05-01',
    validTo: null,
    createdAt: '2026-05-01T10:00:00.000Z',
    invalidAt: null,
    supersededBy: null,
    status: 'active',
    importance: 5,
    confidence: 0.8,
    evidenceCount: 1,
    lastAccessedAt: null,
    lastConfirmedAt: '2026-05-01T10:00:00.000Z',
    pinned: false,
    authority: 'ai_inferred',
    privacyLevel: 'standard',
    provenance: [],
  })),
  softCommitments: Array.from({ length: commitmentCount }, (_, idx) => ({
    memoryId: `commit-${idx + 1}`,
    title: `温和约定 ${idx + 1}`,
    content: `约定内容 ${idx + 1}`,
    statusLabel: 'active',
    followUpHint: '本周提醒',
    validFrom: '2026-05-01',
    validTo: null,
    dueDate: '2026-05-15',
    tags: [],
  })),
});

const buildPendingRun = (expiresAt: string, status: AgentPendingRunSummary['status'] = 'awaiting_approval'): AgentPendingRunSummary => ({
  runId: 'run-expire-1',
  sessionId: 'session-1',
  assistantMessageId: 'msg-1',
  status,
  pendingActions: [
    {
      toolCallId: 'tc-1',
      toolName: 'task.create',
      riskTier: 'tier_b',
      label: '创建任务',
      summary: '创建任务「整理桌面」',
      args: { title: '整理桌面' },
      expectedVersions: [],
      idempotencyKey: 'idem-1',
    },
  ],
  expiresAt,
  createdAt: '2026-05-10T09:00:00.000Z',
  updatedAt: '2026-05-10T09:00:00.000Z',
});

describe('Batch 2F AI UI acceptance tests (AUD-118, AUD-119, AUD-148, AUD-182)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('AUD-118: AssistantMarkdownBlock commits once per streaming frame without double synchronous render', () => {
    const baseProps = {
      executions: [],
      runtimeMode: 'standard' as const,
      onInspect: vi.fn(),
      onUndoExecution: vi.fn(),
      onAnswerClarification: vi.fn(),
    };

    const { rerender } = render(
      <ChatMessageList {...baseProps} messages={[buildStreamingAssistantMessage('第一句')]} />,
    );
    expect(markdownMocks.renderChatMarkdownStreaming).toHaveBeenCalledTimes(1);

    rerender(
      <ChatMessageList {...baseProps} messages={[buildStreamingAssistantMessage('第一句，第二句')]} />,
    );
    expect(markdownMocks.renderChatMarkdownStreaming).toHaveBeenCalledTimes(2);

    rerender(
      <ChatMessageList {...baseProps} messages={[buildStreamingAssistantMessage('第一句，第二句，第三句')]} />,
    );
    expect(markdownMocks.renderChatMarkdownStreaming).toHaveBeenCalledTimes(3);
  });

  it('AUD-119: ProfileAndMemoryPanel paginates memories (40 per page) and shows true softCommitments total with expand toggle', () => {
    const snapshot = buildMemorySnapshot(120, 5);
    render(<ProfileAndMemoryPanel snapshot={snapshot} />);

    // Soft commitments tab badge shows true total 5 (not 3).
    const commitmentsTab = screen.getByTestId('ai-memory-tab-commitments');
    expect(commitmentsTab).toHaveTextContent('5');

    // Memories tab initially renders 40 items + load more button.
    fireEvent.click(screen.getByTestId('ai-memory-tab-memories'));
    expect(screen.getAllByText(/^记忆标题 \d+$/)).toHaveLength(40);
    const loadMoreBtn = screen.getByTestId('ai-memory-load-more');
    expect(loadMoreBtn).toHaveTextContent('80');

    fireEvent.click(loadMoreBtn);
    expect(screen.getAllByText(/^记忆标题 \d+$/)).toHaveLength(80);

    // Commitments tab initially shows 3 items + toggle button to expand to 5.
    fireEvent.click(commitmentsTab);
    expect(screen.getAllByTestId(/^ai-soft-commitment-/)).toHaveLength(3);
    const toggleAllBtn = screen.getByTestId('ai-commitments-toggle-all');
    expect(toggleAllBtn).toHaveTextContent('5');

    fireEvent.click(toggleAllBtn);
    expect(screen.getAllByTestId(/^ai-soft-commitment-/)).toHaveLength(5);

    fireEvent.click(screen.getByTestId('ai-commitments-toggle-all'));
    expect(screen.getAllByTestId(/^ai-soft-commitment-/)).toHaveLength(3);
  });

  it('AUD-148: AgentPendingApprovalCard detects expired runs, disables approve/workbench/inputs, and exposes 移除 action', () => {
    const onApprove = vi.fn();
    const onReject = vi.fn();
    const onOpenInInspector = vi.fn();

    render(
      <AgentPendingApprovalCard
        pendingRun={buildPendingRun('2020-01-01T00:00:00.000Z')}
        presentation="inline-summary"
        onOpenInInspector={onOpenInInspector}
        onApprove={onApprove}
        onReject={onReject}
      />,
    );

    const expiredAlert = screen.getByTestId('ai-agent-expired-run-expire-1');
    expect(expiredAlert).toHaveAttribute('role', 'alert');
    expect(expiredAlert).toHaveTextContent('该确认操作已过期，请重新发起');

    const receipt = screen.getByTestId('ai-agent-pending-approval-run-expire-1');
    expect(receipt).toHaveAttribute('data-card-state', 'expired');
    expect(screen.getByTestId('ai-agent-expired-run-expire-1')).toHaveTextContent('该确认操作已过期');
    expect(screen.queryByRole('button', { name: /确认执行/ })).toBeNull();
    expect(screen.queryByTestId('ai-agent-open-inspector-run-expire-1')).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();

    const dismissBtn = screen.getByRole('button', { name: /移除/ });
    fireEvent.click(dismissBtn);
    expect(onReject).toHaveBeenCalledWith('run-expire-1');
    expect(onApprove).not.toHaveBeenCalled();
  });

  it('AUD-182: ChatShell derives data-overlay-mode="both" at 728px/886px and "inspector" at 920px with responsive CSS rules', () => {
    let mockedBodyWidth = 728;
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        const w = this.classList.contains('aiwb-workbench-body') ? mockedBodyWidth : 300;
        return {
          width: w,
          height: 600,
          top: 0,
          left: 0,
          right: w,
          bottom: 600,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        } as DOMRect;
      });

    try {
      const { container, rerender } = render(
        <ChatShell
          header={<div>header</div>}
          sidebar={<div>sidebar</div>}
          sidebarOpen
          inspector={<div>inspector</div>}
          inspectorOpen
          stream={<div>stream</div>}
          composer={<div>composer</div>}
          notices={null}
        />,
      );

      const workspace = container.querySelector('.aiwb-workspace');
      expect(workspace).toHaveAttribute('data-overlay-mode', 'both');

      mockedBodyWidth = 886;
      fireEvent(window, new Event('resize'));
      rerender(
        <ChatShell
          header={<div>header</div>}
          sidebar={<div>sidebar</div>}
          sidebarOpen
          inspector={<div>inspector</div>}
          inspectorOpen
          stream={<div>stream</div>}
          composer={<div>composer</div>}
          notices={null}
        />,
      );
      expect(workspace).toHaveAttribute('data-overlay-mode', 'both');

      mockedBodyWidth = 920;
      fireEvent(window, new Event('resize'));
      rerender(
        <ChatShell
          header={<div>header</div>}
          sidebar={<div>sidebar</div>}
          sidebarOpen
          inspector={<div>inspector</div>}
          inspectorOpen
          stream={<div>stream</div>}
          composer={<div>composer</div>}
          notices={null}
        />,
      );
      expect(workspace).toHaveAttribute('data-overlay-mode', 'inspector');

      mockedBodyWidth = 1200;
      fireEvent(window, new Event('resize'));
      expect(workspace).toHaveAttribute('data-overlay-mode', 'none');
    } finally {
      rectSpy.mockRestore();
    }

    expect(fs).toBeDefined();
    expect(path).toBeDefined();
    const cssPath = path!.resolve(process.cwd(), 'src/pages/AIAssistant/index.css');
    const cssSource = fs!.readFileSync(cssPath, 'utf8');
    expect(cssSource).toContain('[data-overlay-mode="both"]');
    expect(cssSource).toContain('[data-overlay-mode="inspector"]');
    expect(cssSource).toMatch(/@container\s*\(\s*max-width:\s*400px\s*\)/);
  });
});
