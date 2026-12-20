import { fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InspectorPanel } from './InspectorPanel';
import { aiAssistantRenderCounters } from './useAIChatController';
import { createEmptyAIAssistantParsePayload } from '../../shared/ai/schemas';
import type { AIActionProposal } from '../../types/ai';
import type { AgentPendingRunSummary } from '../../types/aiAgent';
import type { AgentMemoryCenterSnapshot } from '../../types/aiMemory';
import type { AgentWorkbenchStateSnapshot } from '../../types/aiWorkbench';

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

describe('InspectorPanel Agent 待审批操作与工作台双向同步', () => {
  afterEach(() => {
    aiAssistantRenderCounters.inspectorPanel = 0;
  });

  const awaitingRun: AgentPendingRunSummary = {
    runId: 'run-insp-1',
    sessionId: 'session-1',
    assistantMessageId: 'msg-1',
    status: 'awaiting_approval',
    expiresAt: '2026-12-11T12:00:00.000Z',
    createdAt: '2026-12-11T10:00:00.000Z',
    updatedAt: '2026-12-11T10:00:00.000Z',
    pendingActions: [
      {
        toolCallId: 'tc-insp-1',
        toolName: 'notes.create_note',
        riskTier: 'tier_b',
        label: '写入学习笔记',
        summary: '创建笔记「学习/高数笔记.md」',
        args: { relativePath: '学习/高数笔记.md', content: '初始内容' },
        expectedVersions: [],
        idempotencyKey: 'idem-insp-1',
      },
    ],
  };

  it('renders pendingAgentRuns in actions tab without showing empty hint when proposals are empty', () => {
    const onApproveAgentRun = vi.fn();
    const onRejectAgentRun = vi.fn();

    render(
      <InspectorPanel
        open
        selection={{ tab: 'actions' }}
        proposals={[]}
        executions={[]}
        pendingAgentRuns={[awaitingRun]}
        onApproveAgentRun={onApproveAgentRun}
        onRejectAgentRun={onRejectAgentRun}
        onConfirmProposal={vi.fn()}
        onRejectProposal={vi.fn()}
        onUndoExecution={vi.fn()}
      />,
    );

    expect(screen.queryByText('暂无动作提案')).toBeNull();
    expect(screen.getByTestId('ai-agent-pending-approval-run-insp-1')).toBeInTheDocument();
    expect(screen.getByText('写入学习笔记')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '确认执行' }));
    expect(onApproveAgentRun).toHaveBeenCalledWith({
      runId: 'run-insp-1',
      approvedToolCallIds: ['tc-insp-1'],
      modifiedArgsByToolCallId: {},
    });

    fireEvent.click(screen.getByRole('button', { name: '取消操作' }));
    expect(onRejectAgentRun).toHaveBeenCalledWith('run-insp-1');
  });

  it('renders interactive note-draft, triage, and schedule workbench editors in candidates tab', () => {
    const onWorkbenchEdit = vi.fn();
    const noteState: AgentWorkbenchStateSnapshot = {
      revision: 1,
      updatedAt: '2026-12-11T10:00:00.000Z',
      dirtyByUser: false,
      artifact: {
        kind: 'note-draft',
        id: 'art-note-1',
        title: '高数错题复盘',
        relativePath: '学习/错题.md',
        content: '拉格朗日中值定理易错点',
      },
    };

    const { rerender } = render(
      <InspectorPanel
        open
        selection={{ tab: 'candidates' }}
        proposals={[]}
        executions={[]}
        workbenchState={noteState}
        onWorkbenchEdit={onWorkbenchEdit}
        onConfirmProposal={vi.fn()}
        onRejectProposal={vi.fn()}
        onUndoExecution={vi.fn()}
      />,
    );

    expect(screen.getByTestId('ai-inspector-workbench-note-draft')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('笔记正文'), {
      target: { value: '更新后的错题笔记' },
    });
    expect(onWorkbenchEdit).toHaveBeenCalledTimes(1);
    expect(onWorkbenchEdit.mock.calls[0][0].changes).toEqual({ content: '更新后的错题笔记' });
    expect(onWorkbenchEdit.mock.calls[0][1].dirtyByUser).toBe(true);

    onWorkbenchEdit.mockClear();
    const triageState: AgentWorkbenchStateSnapshot = {
      revision: 2,
      updatedAt: '2026-12-11T10:05:00.000Z',
      dirtyByUser: false,
      artifact: {
        kind: 'brain-dump-triage',
        id: 'art-triage-1',
        title: '灵感整理',
        items: [
          { id: 'item-1', domain: 'task', title: '预约体检', date: '2026-12-15', selected: true },
        ],
      },
    };
    rerender(
      <InspectorPanel
        open
        selection={{ tab: 'candidates' }}
        proposals={[]}
        executions={[]}
        workbenchState={triageState}
        onWorkbenchEdit={onWorkbenchEdit}
        onConfirmProposal={vi.fn()}
        onRejectProposal={vi.fn()}
        onUndoExecution={vi.fn()}
      />,
    );

    expect(screen.getByTestId('ai-inspector-workbench-triage')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: '选择 预约体检' }));
    expect(onWorkbenchEdit.mock.calls[0][0].changes).toEqual({
      itemId: 'item-1',
      selected: false,
      title: '预约体检',
    });

    onWorkbenchEdit.mockClear();
    const scheduleState: AgentWorkbenchStateSnapshot = {
      revision: 3,
      updatedAt: '2026-12-11T10:10:00.000Z',
      dirtyByUser: false,
      artifact: {
        kind: 'energy-schedule',
        id: 'art-sched-1',
        title: '今日精力日程',
        dateRangeLabel: '12月11日',
        slots: [
          { id: 'slot-1', title: '深度编程', planDate: '2026-12-11', startTime: '09:30', endTime: '11:30' },
        ],
      },
    };
    rerender(
      <InspectorPanel
        open
        selection={{ tab: 'candidates' }}
        proposals={[]}
        executions={[]}
        workbenchState={scheduleState}
        onWorkbenchEdit={onWorkbenchEdit}
        onConfirmProposal={vi.fn()}
        onRejectProposal={vi.fn()}
        onUndoExecution={vi.fn()}
      />,
    );

    expect(screen.getByTestId('ai-inspector-workbench-schedule')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('深度编程 计划日期'), {
      target: { value: '2026-12-12' },
    });
    expect(onWorkbenchEdit.mock.calls[0][0].changes).toEqual({
      slotId: 'slot-1',
      planDate: '2026-12-12',
    });
  });

  it('renders pattern-chart and source-comparison artifacts cleanly in evidence tab', () => {
    const chartState: AgentWorkbenchStateSnapshot = {
      revision: 1,
      updatedAt: '2026-12-11T10:00:00.000Z',
      dirtyByUser: false,
      artifact: {
        kind: 'pattern-chart',
        id: 'art-chart-1',
        title: '睡眠与专注相关性',
        conclusion: '睡眠大于 7.5 小时时，次日专注时长平均提升 32 分钟。',
        chart: {
          title: '近 7 天睡眠与专注对比',
          kind: 'line',
          xKey: 'date',
          sampleDays: 7,
          series: [
            { key: 'sleepHours', label: '睡眠', unit: 'h' },
            { key: 'focusMinutes', label: '专注', unit: 'min' },
          ],
          data: [
            { date: '12-09', sleepHours: 7.5, focusMinutes: 140 },
            { date: '12-10', sleepHours: 6.2, focusMinutes: 90 },
          ],
        },
      },
    };

    const { rerender } = render(
      <InspectorPanel
        open
        selection={{ tab: 'evidence' }}
        proposals={[]}
        executions={[]}
        workbenchState={chartState}
        onConfirmProposal={vi.fn()}
        onRejectProposal={vi.fn()}
        onUndoExecution={vi.fn()}
      />,
    );

    const chartCard = screen.getByTestId('ai-inspector-workbench-pattern-chart');
    expect(chartCard).toBeInTheDocument();
    expect(within(chartCard).getByText('近 7 天睡眠与专注对比')).toBeInTheDocument();
    expect(within(chartCard).getByText('样本 7 天')).toBeInTheDocument();
    expect(within(chartCard).getByText(/睡眠大于 7\.5 小时/)).toBeInTheDocument();
    expect(within(chartCard).getByText('140')).toBeInTheDocument();

    const compareState: AgentWorkbenchStateSnapshot = {
      revision: 2,
      updatedAt: '2026-12-11T10:05:00.000Z',
      dirtyByUser: false,
      artifact: {
        kind: 'source-comparison',
        id: 'art-cmp-1',
        title: '计划与实际对照',
        leftLabel: '原计划',
        leftContent: '上午完成两套模拟卷',
        rightLabel: '实际记录',
        rightContent: '完成一套并复盘错题',
      },
    };

    rerender(
      <InspectorPanel
        open
        selection={{ tab: 'evidence' }}
        proposals={[]}
        executions={[]}
        workbenchState={compareState}
        onConfirmProposal={vi.fn()}
        onRejectProposal={vi.fn()}
        onUndoExecution={vi.fn()}
      />,
    );

    const cmpCard = screen.getByTestId('ai-inspector-workbench-comparison');
    expect(cmpCard).toBeInTheDocument();
    expect(within(cmpCard).getByText('原计划')).toBeInTheDocument();
    expect(within(cmpCard).getByText('实际记录')).toBeInTheDocument();
    expect(within(cmpCard).getByText('上午完成两套模拟卷')).toBeInTheDocument();
  });

  it('skips re-rendering when new workbench and agent props remain reference-stable', () => {
    const stableWorkbench: AgentWorkbenchStateSnapshot = {
      revision: 1,
      updatedAt: '2026-12-11T10:00:00.000Z',
      dirtyByUser: false,
      artifact: {
        kind: 'note-draft',
        id: 'art-memo-1',
        title: '稳定笔记',
        content: '稳定内容',
      },
    };
    const stableProps = {
      open: true,
      selection: { tab: 'candidates' as const },
      proposals: [],
      executions: [],
      pendingAgentRuns: [awaitingRun],
      workbenchState: stableWorkbench,
      onWorkbenchEdit: vi.fn(),
      onApproveAgentRun: vi.fn(),
      onRejectAgentRun: vi.fn(),
      onConfirmProposal: vi.fn(),
      onRejectProposal: vi.fn(),
      onUndoExecution: vi.fn(),
    };

    const { rerender } = render(<InspectorPanel {...stableProps} />);
    aiAssistantRenderCounters.inspectorPanel = 0;

    rerender(<InspectorPanel {...stableProps} />);
    rerender(<InspectorPanel {...stableProps} />);

    expect(aiAssistantRenderCounters.inspectorPanel).toBe(0);
  });
});

describe('InspectorPanel 依据页签视图切换与画像记忆集成（Phase D）', () => {
  afterEach(() => {
    aiAssistantRenderCounters.inspectorPanel = 0;
  });

  const memorySnapshot: AgentMemoryCenterSnapshot = {
    generatedAt: '2026-12-11T04:00:00.000Z',
    pendingProposals: [
      {
        id: 'prop-insp-1',
        fieldKey: 'sleep_target',
        currentValue: '23:30 入睡',
        proposedValue: '23:00 前入睡',
        rationale: '连续作息变化',
        evidenceRefs: [{ sourceType: 'journal', sourceId: 'j-1' }],
        confidence: 0.9,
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
        evidenceCount: 2,
        evidenceRefs: [],
        privacyLevel: 'standard',
        updatedBy: 'user',
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    ],
    softCommitments: [],
    memories: [],
  };

  it('keeps legacy evidence tab untouched when memorySnapshot is omitted', () => {
    render(
      <InspectorPanel
        open
        selection={{ tab: 'evidence' }}
        proposals={[]}
        executions={[]}
        evidenceContent={<p>传统本地证据</p>}
        onConfirmProposal={vi.fn()}
        onRejectProposal={vi.fn()}
        onUndoExecution={vi.fn()}
      />,
    );

    expect(screen.queryByTestId('ai-inspector-evidence-switcher')).toBeNull();
    expect(screen.getByText('传统本地证据')).toBeInTheDocument();
  });

  it('auto-selects memory view when no citation or reflection is active and shows proposal badge', () => {
    const onResolveProfileProposal = vi.fn();
    render(
      <InspectorPanel
        open
        selection={{ tab: 'evidence' }}
        proposals={[]}
        executions={[]}
        evidenceContent={<p>本轮备用证据</p>}
        memorySnapshot={memorySnapshot}
        incognito
        onResolveProfileProposal={onResolveProfileProposal}
        onConfirmProposal={vi.fn()}
        onRejectProposal={vi.fn()}
        onUndoExecution={vi.fn()}
      />,
    );

    expect(screen.getByTestId('ai-inspector-evidence-switcher')).toBeInTheDocument();
    expect(screen.getByTestId('ai-inspector-evidence-view-memory')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByTestId('ai-inspector-memory-proposal-badge')).toHaveTextContent('1');
    expect(screen.getByTestId('ai-profile-memory-panel')).toBeInTheDocument();
    expect(screen.getByTestId('ai-memory-incognito-banner')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '采纳' }));
    expect(onResolveProfileProposal).toHaveBeenCalledWith({
      proposalId: 'prop-insp-1',
      decision: 'accepted',
    });

    // 手动切换至「本轮依据」并切回
    fireEvent.click(screen.getByTestId('ai-inspector-evidence-view-evidence'));
    expect(screen.getByText('本轮备用证据')).toBeInTheDocument();
    expect(screen.queryByTestId('ai-profile-memory-panel')).toBeNull();

    fireEvent.click(screen.getByTestId('ai-inspector-evidence-view-memory'));
    expect(screen.getByTestId('ai-profile-memory-panel')).toBeInTheDocument();
  });

  it('defaults to evidence view when citations exist or citationId changes while allowing toggle', () => {
    const webCitation = {
      evidenceId: 'cit-1',
      label: '作息研究摘要',
      sourceType: 'web' as const,
      sourceId: 'https://example.com/circadian',
      excerpt: '固定睡眠窗口有助于恢复。',
    };
    const secondCitation = {
      evidenceId: 'cit-2',
      label: '另一条依据',
      sourceType: 'journal' as const,
      sourceId: 'journal-2',
      excerpt: '早睡一天后精力明显提升。',
    };

    const { rerender } = render(
      <InspectorPanel
        open
        selection={{ tab: 'evidence', citationId: 'cit-1' }}
        proposals={[]}
        executions={[]}
        citations={[webCitation, secondCitation]}
        memorySnapshot={memorySnapshot}
        onConfirmProposal={vi.fn()}
        onRejectProposal={vi.fn()}
        onUndoExecution={vi.fn()}
      />,
    );

    expect(screen.getByTestId('ai-inspector-citation-cit-1')).toBeInTheDocument();
    expect(screen.getByTestId('ai-inspector-evidence-view-evidence')).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // 用户手动切到画像与记忆
    fireEvent.click(screen.getByTestId('ai-inspector-evidence-view-memory'));
    expect(screen.getByTestId('ai-profile-memory-panel')).toBeInTheDocument();

    // 当点击新 citationId 时自动恢复显示新依据详情
    rerender(
      <InspectorPanel
        open
        selection={{ tab: 'evidence', citationId: 'cit-2' }}
        proposals={[]}
        executions={[]}
        citations={[webCitation, secondCitation]}
        memorySnapshot={memorySnapshot}
        onConfirmProposal={vi.fn()}
        onRejectProposal={vi.fn()}
        onUndoExecution={vi.fn()}
      />,
    );

    expect(screen.getByTestId('ai-inspector-citation-cit-2')).toBeInTheDocument();
    expect(screen.getByTestId('ai-inspector-evidence-view-evidence')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('preserves memo skip-render when memorySnapshot and callbacks remain reference-stable', () => {
    const stableProps = {
      open: true,
      selection: { tab: 'evidence' as const },
      proposals: [],
      executions: [],
      memorySnapshot,
      onRefreshMemory: vi.fn(),
      onConsolidateMemory: vi.fn(),
      onResolveProfileProposal: vi.fn(),
      onUpsertProfileField: vi.fn(),
      onSetProfileLock: vi.fn(),
      onUpdateMemoryItem: vi.fn(),
      onForgetMemoryItem: vi.fn(),
      onConfirmProposal: vi.fn(),
      onRejectProposal: vi.fn(),
      onUndoExecution: vi.fn(),
    };

    const { rerender } = render(<InspectorPanel {...stableProps} />);
    aiAssistantRenderCounters.inspectorPanel = 0;

    rerender(<InspectorPanel {...stableProps} />);
    rerender(<InspectorPanel {...stableProps} />);

    expect(aiAssistantRenderCounters.inspectorPanel).toBe(0);
  });

  it('disables pending approval and proposal buttons when IDs are busy in inspector actions tab (AI-07)', () => {
    render(
      <InspectorPanel
        open
        selection={{ tab: 'actions' }}
        proposals={[
          {
            id: 'prop-busy-1',
            sessionId: 'session-1',
            messageId: 'msg-1',
            toolName: 'task.updateFields',
            title: '修改任务',
            summary: '改日期',
            arguments: {},
            riskLevel: 'low',
            executionMode: 'confirm',
            confidence: 0.9,
            targetRefs: [],
            createdAt: '2026-12-17T09:00:00.000Z',
            status: 'pending',
          },
        ]}
        executions={[]}
        pendingAgentRuns={[
          {
            runId: 'run-insp-busy',
            sessionId: 'session-1',
            assistantMessageId: 'msg-1',
            status: 'awaiting_approval',
            expiresAt: '2026-12-17T12:00:00.000Z',
            createdAt: '2026-12-17T10:00:00.000Z',
            updatedAt: '2026-12-17T10:00:00.000Z',
            pendingActions: [
              {
                toolCallId: 'tc-insp-1',
                toolName: 'task.create',
                riskTier: 'tier_b',
                label: '新建待办',
                summary: '创建任务',
                args: { title: '测试' },
                expectedVersions: [],
                idempotencyKey: 'idem-insp-1',
              },
            ],
          },
        ]}
        busyAgentRunIds={new Set(['run-insp-busy'])}
        busyProposalIds={new Set(['prop-busy-1'])}
        onApproveAgentRun={vi.fn()}
        onRejectAgentRun={vi.fn()}
        onConfirmProposal={vi.fn()}
        onRejectProposal={vi.fn()}
        onUndoExecution={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: '确认执行' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '取消操作' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '确认' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '拒绝' })).toBeDisabled();
  });

  it('marks collapsed panel inert and removes inert when reopened', () => {
    const { container, rerender } = render(
      <InspectorPanel
        open={false}
        selection={{ tab: 'candidates' }}
        proposals={[]}
        executions={[]}
        onConfirmProposal={vi.fn()}
        onRejectProposal={vi.fn()}
        onUndoExecution={vi.fn()}
      />,
    );

    const panel = container.querySelector('.aiwb-panel');
    expect(panel).toHaveAttribute('inert');

    rerender(
      <InspectorPanel
        open
        selection={{ tab: 'candidates' }}
        proposals={[]}
        executions={[]}
        onConfirmProposal={vi.fn()}
        onRejectProposal={vi.fn()}
        onUndoExecution={vi.fn()}
      />,
    );
    expect(panel).not.toHaveAttribute('inert');
  });
});
