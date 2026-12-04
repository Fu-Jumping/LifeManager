import { fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InspectorPanel } from './InspectorPanel';
import { aiAssistantRenderCounters } from './useAIChatController';
import { createEmptyAIAssistantParsePayload } from '../../shared/ai/schemas';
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

describe('InspectorPanel 依据页签通用证据与历史文案（侧边栏#2/#5/#7）', () => {
  const webCitation = {
    evidenceId: 'https://example.com/sleep',
    label: 'Sleep Guide',
    sourceType: 'web' as const,
    sourceId: 'https://example.com/sleep',
    excerpt: '固定起床时间有帮助。',
  };

  it('renders a citation detail when citationId misses letters but hits the citations source', () => {
    render(
      <InspectorPanel
        open
        selection={{ tab: 'evidence', citationId: 'https://example.com/sleep' }}
        proposals={[]}
        executions={[]}
        citations={[webCitation]}
        evidenceContent={<p>不应渲染的页面注入内容</p>}
        onConfirmProposal={vi.fn()}
        onRejectProposal={vi.fn()}
        onUndoExecution={vi.fn()}
      />,
    );

    expect(screen.getByTestId('ai-inspector-citation-https://example.com/sleep')).toBeInTheDocument();
    expect(screen.getByText('Sleep Guide')).toBeInTheDocument();
    expect(screen.getByText('固定起床时间有帮助。')).toBeInTheDocument();
    expect(screen.getByText(/来源类型：网页来源/)).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'https://example.com/sleep' });
    expect(link).toHaveAttribute('href', 'https://example.com/sleep');
    expect(screen.queryByText('不应渲染的页面注入内容')).toBeNull();
  });

  it('falls back to evidenceContent when citationId hits neither letters nor citations', () => {
    render(
      <InspectorPanel
        open
        selection={{ tab: 'evidence', citationId: 'unknown-id' }}
        proposals={[]}
        executions={[]}
        citations={[webCitation]}
        evidenceContent={<p>本地证据面板</p>}
        onConfirmProposal={vi.fn()}
        onRejectProposal={vi.fn()}
        onUndoExecution={vi.fn()}
      />,
    );

    expect(screen.getByText('本地证据面板')).toBeInTheDocument();
  });

  it('passes selectedProposalId to action cards to restore the expanded badge (#5)', () => {
    render(
      <InspectorPanel
        open
        selection={{ tab: 'actions', proposalId: 'proposal-1' }}
        proposals={[proposal]}
        executions={[]}
        onConfirmProposal={vi.fn()}
        onRejectProposal={vi.fn()}
        onUndoExecution={vi.fn()}
      />,
    );

    expect(screen.getByText('已在右侧展开')).toBeInTheDocument();
  });

  it('uses the execution-record empty copy for the history tab (#7)', () => {
    render(
      <InspectorPanel
        open
        selection={{ tab: 'history' }}
        proposals={[]}
        executions={[]}
        onConfirmProposal={vi.fn()}
        onRejectProposal={vi.fn()}
        onUndoExecution={vi.fn()}
      />,
    );

    expect(screen.getByText('暂无执行记录')).toBeInTheDocument();
    expect(screen.queryByText(/条消息/)).toBeNull();
  });
});

describe('InspectorPanel', () => {
  it('renders tabs and selected action details', () => {
    render(
      <InspectorPanel
        open
        selection={{
          tab: 'actions',
          proposalId: 'proposal-1',
        }}
        proposals={[proposal]}
        executions={[]}
        onConfirmProposal={vi.fn()}
        onRejectProposal={vi.fn()}
        onUndoExecution={vi.fn()}
      />,
    );

    // 页签名同时出现在图标轨与面板标题中，用复数断言确认两类节点都可达。
    expect(screen.getAllByText('候选').length).toBeGreaterThan(0);
    expect(screen.getAllByText('动作').length).toBeGreaterThan(0);
    expect(screen.getAllByText('依据').length).toBeGreaterThan(0);
    expect(screen.queryByText('工具')).toBeNull();
    expect(screen.getAllByText('历史').length).toBeGreaterThan(0);
    expect(screen.getAllByRole('tab')).toHaveLength(4);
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

  it('falls back to the full proposal list when the selected proposal no longer exists', () => {
    render(
      <InspectorPanel
        open
        selection={{ tab: 'actions', proposalId: 'stale-proposal' }}
        proposals={[proposal]}
        executions={[]}
        onConfirmProposal={vi.fn()}
        onRejectProposal={vi.fn()}
        onUndoExecution={vi.fn()}
      />,
    );

    expect(screen.getByText('调整任务日期')).toBeInTheDocument();
    expect(screen.queryByText('暂无动作提案')).toBeNull();
  });
});

describe('InspectorPanel 候选页签按 blockId 定位（侧边栏#2）', () => {
  const snapshotPayload = createEmptyAIAssistantParsePayload();
  snapshotPayload.tasks.push({ title: '写周报', isDailyPlan: false });

  it('renders the read-only candidate snapshot for the selected message block', () => {
    render(
      <InspectorPanel
        open
        selection={{ tab: 'candidates', blockId: 'message-candidate-1' }}
        candidateSnapshots={[
          { blockId: 'message-candidate-1', payload: snapshotPayload },
        ]}
        candidatesContent={<p>不应渲染的页面级候选编辑器</p>}
        proposals={[]}
        executions={[]}
        onConfirmProposal={vi.fn()}
        onRejectProposal={vi.fn()}
        onUndoExecution={vi.fn()}
      />,
    );

    expect(screen.getByTestId('ai-inspector-candidate-snapshot-note')).toHaveTextContent(
      '历史候选，编辑请以最新一轮为准',
    );
    expect(screen.getByText('写周报')).toBeInTheDocument();
    expect(screen.queryByText('不应渲染的页面级候选编辑器')).toBeNull();
    // 只读快照不提供写入动作入口。
    expect(screen.queryByRole('button', { name: '确认全部' })).toBeNull();
    expect(screen.queryByRole('button', { name: '忽略' })).toBeNull();
  });

  it('does not label the latest candidate round as a historical read-only snapshot', () => {
    render(
      <InspectorPanel
        open
        selection={{ tab: 'candidates', blockId: 'message-candidate-1' }}
        candidateSnapshots={[
          { blockId: 'message-candidate-1', payload: snapshotPayload },
        ]}
        latestCandidateBlockId="message-candidate-1"
        proposals={[]}
        executions={[]}
        onConfirmProposal={vi.fn()}
        onRejectProposal={vi.fn()}
        onUndoExecution={vi.fn()}
      />,
    );

    expect(screen.queryByTestId('ai-inspector-candidate-snapshot-note')).toBeNull();
    expect(screen.getByText('写周报')).toBeInTheDocument();
  });

  it('falls back to the page-injected candidates content when blockId misses', () => {
    render(
      <InspectorPanel
        open
        selection={{ tab: 'candidates', blockId: 'message-missing' }}
        candidateSnapshots={[
          { blockId: 'message-candidate-1', payload: snapshotPayload },
        ]}
        candidatesContent={<p>页面级候选编辑器</p>}
        proposals={[]}
        executions={[]}
        onConfirmProposal={vi.fn()}
        onRejectProposal={vi.fn()}
        onUndoExecution={vi.fn()}
      />,
    );

    expect(screen.getByText('页面级候选编辑器')).toBeInTheDocument();
  });

  it('falls back to the page-injected candidates content when no blockId is given', () => {
    render(
      <InspectorPanel
        open
        selection={{ tab: 'candidates' }}
        candidateSnapshots={[
          { blockId: 'message-candidate-1', payload: snapshotPayload },
        ]}
        candidatesContent={<p>页面级候选编辑器</p>}
        proposals={[]}
        executions={[]}
        onConfirmProposal={vi.fn()}
        onRejectProposal={vi.fn()}
        onUndoExecution={vi.fn()}
      />,
    );

    expect(screen.getByText('页面级候选编辑器')).toBeInTheDocument();
  });
});

describe('InspectorPanel memo（流式#2 右栏隔离）', () => {
  afterEach(() => {
    aiAssistantRenderCounters.inspectorPanel = 0;
  });

  const stableProps = {
    open: true,
    selection: { tab: 'history' as const },
    proposals: [],
    executions: [],
    onConfirmProposal: vi.fn(),
    onRejectProposal: vi.fn(),
    onUndoExecution: vi.fn(),
  };

  it('skips re-rendering when streaming flushes keep all inspector props reference-stable', () => {
    aiAssistantRenderCounters.inspectorPanel = 0;
    const { rerender } = render(<InspectorPanel {...stableProps} />);
    expect(aiAssistantRenderCounters.inspectorPanel).toBe(1);
    aiAssistantRenderCounters.inspectorPanel = 0;

    // 模拟流式 flush：消息数组变化不再进入 InspectorPanel props（已由
    // candidateSnapshots/citations 引用缓存替代），props 引用全部不变 → memo 命中。
    rerender(<InspectorPanel {...stableProps} />);
    rerender(<InspectorPanel {...stableProps} />);

    expect(aiAssistantRenderCounters.inspectorPanel).toBe(0);
  });

  it('re-renders when the selection actually changes', () => {
    const { rerender } = render(<InspectorPanel {...stableProps} />);
    aiAssistantRenderCounters.inspectorPanel = 0;

    rerender(
      <InspectorPanel
        {...stableProps}
        selection={{ tab: 'actions', proposalId: proposal.id }}
        proposals={[proposal]}
      />,
    );

    expect(aiAssistantRenderCounters.inspectorPanel).toBe(1);
    expect(screen.getByText('调整任务日期')).toBeInTheDocument();
  });
});

describe('InspectorPanel 头部页签与展开/折叠开关', () => {
  const baseProps = {
    selection: { tab: 'candidates' as const },
    proposals: [],
    executions: [],
    onConfirmProposal: vi.fn(),
    onRejectProposal: vi.fn(),
    onUndoExecution: vi.fn(),
  };

  it('places all 4 tabs inside the top header and replaces close with collapse toggle', () => {
    const onToggleInspector = vi.fn();
    render(
      <InspectorPanel
        {...baseProps}
        open
        onToggleInspector={onToggleInspector}
      />,
    );

    const header = document.querySelector('.aiwb-panel__head') as HTMLElement;
    expect(header).not.toBeNull();
    expect(within(header).getAllByRole('tab')).toHaveLength(4);
    expect(screen.queryByRole('button', { name: '收起详情' })).toBeNull();
    expect(screen.queryByTestId('ai-inspector-expand-toggle')).toBeNull();

    const collapseBtn = screen.getByTestId('ai-inspector-collapse-toggle');
    expect(collapseBtn).toHaveAttribute('aria-label', '折叠右侧边栏');
    expect(collapseBtn).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(collapseBtn);
    expect(onToggleInspector).toHaveBeenCalledTimes(1);
  });

  it('renders expand toggle when collapsed and delegates click to onToggleInspector', () => {
    const onToggleInspector = vi.fn();
    render(
      <InspectorPanel
        {...baseProps}
        open={false}
        onToggleInspector={onToggleInspector}
      />,
    );

    const expandBtn = screen.getByTestId('ai-inspector-expand-toggle');
    expect(expandBtn).toHaveAttribute('aria-label', '展开右侧边栏');
    expect(expandBtn).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(expandBtn);
    expect(onToggleInspector).toHaveBeenCalledTimes(1);
  });
});
