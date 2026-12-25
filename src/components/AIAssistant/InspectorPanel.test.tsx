import { fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InspectorPanel } from './InspectorPanel';
import { ReflectionLetterSummaryCard } from './chatCards';
import { aiAssistantRenderCounters } from './useAIChatController';
import type { ReflectionLetter } from '../../types';
import type { AgentPendingRunSummary } from '../../types/aiAgent';
import type { AgentMemoryCenterSnapshot } from '../../types/aiMemory';

describe('InspectorPanel 依据页签通用证据与历史文案（侧边栏#2/#7）', () => {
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
        citations={[webCitation]}
        evidenceContent={<p>不应渲染的页面注入内容</p>}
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
        citations={[webCitation]}
        evidenceContent={<p>本地证据面板</p>}
      />,
    );

    expect(screen.getByText('本地证据面板')).toBeInTheDocument();
  });

  it('uses the execution-record empty copy for the history tab (#7)', () => {
    render(
      <InspectorPanel
        open
        selection={{ tab: 'history' }}
      />,
    );

    expect(screen.getByText('暂无执行记录')).toBeInTheDocument();
    expect(screen.queryByText(/条消息/)).toBeNull();
  });
});

describe('InspectorPanel', () => {
  it('renders 3 streamlined tabs (待确认 / 依据 / 历史) and normalizes legacy candidates selection to actions', () => {
    render(
      <InspectorPanel
        open
        selection={{ tab: 'candidates' }}
        candidatesContent={<p>页面级候选草稿</p>}
      />,
    );

    expect(screen.queryByRole('tab', { name: '候选' })).toBeNull();
    expect(screen.getByRole('tab', { name: '待确认' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '依据' })).toBeInTheDocument();
    expect(screen.queryByText('工具')).toBeNull();
    expect(screen.getByRole('tab', { name: '历史' })).toBeInTheDocument();
    expect(screen.getAllByRole('tab')).toHaveLength(3);
    expect(screen.getByText('暂无待确认操作')).toBeInTheDocument();
  });
});

describe('InspectorPanel memo（流式#2 右栏隔离）', () => {
  afterEach(() => {
    aiAssistantRenderCounters.inspectorPanel = 0;
  });

  const stableProps = {
    open: true,
    selection: { tab: 'history' as const },
  };

  it('skips re-rendering when streaming flushes keep all inspector props reference-stable', () => {
    aiAssistantRenderCounters.inspectorPanel = 0;
    const { rerender } = render(<InspectorPanel {...stableProps} />);
    expect(aiAssistantRenderCounters.inspectorPanel).toBe(1);
    aiAssistantRenderCounters.inspectorPanel = 0;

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
        selection={{ tab: 'actions' }}
      />,
    );

    expect(aiAssistantRenderCounters.inspectorPanel).toBe(1);
    expect(screen.getByText('暂无待确认操作')).toBeInTheDocument();
  });
});

describe('InspectorPanel 头部页签与展开/折叠开关', () => {
  const baseProps = {
    selection: { tab: 'actions' as const },
  };

  it('places all 3 tabs inside the top header without duplicate collapse or back buttons', () => {
    render(
      <InspectorPanel
        {...baseProps}
        open
        onToggleInspector={vi.fn()}
      />,
    );

    const header = document.querySelector('.aiwb-panel__head') as HTMLElement;
    expect(header).not.toBeNull();
    expect(within(header).getAllByRole('tab')).toHaveLength(3);
    expect(screen.queryByRole('button', { name: '收起详情' })).toBeNull();
    expect(screen.queryByTestId('ai-inspector-expand-toggle')).toBeNull();
    expect(screen.queryByTestId('ai-inspector-collapse-toggle')).toBeNull();
    expect(screen.queryByTestId('ai-inspector-drawer-back')).toBeNull();
  });

  it('keeps duplicate controls removed in both collapsed and drawer modes', () => {
    const { rerender } = render(
      <InspectorPanel
        {...baseProps}
        open={false}
        onToggleInspector={vi.fn()}
      />,
    );

    expect(screen.queryByTestId('ai-inspector-expand-toggle')).toBeNull();
    expect(screen.queryByTestId('ai-inspector-collapse-toggle')).toBeNull();

    rerender(
      <InspectorPanel
        {...baseProps}
        open
        surfaceMode="drawer"
        onToggleInspector={vi.fn()}
      />,
    );

    expect(screen.queryByTestId('ai-inspector-drawer-back')).toBeNull();
    expect(screen.queryByTestId('ai-inspector-collapse-toggle')).toBeNull();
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

  it('renders pendingAgentRuns in actions tab without showing empty hint when proposals are empty', async () => {
    const onApproveAgentRun = vi.fn();
    const onRejectAgentRun = vi.fn();

    render(
      <InspectorPanel
        open
        selection={{ tab: 'actions' }}
        pendingAgentRuns={[awaitingRun]}
        onApproveAgentRun={onApproveAgentRun}
        onRejectAgentRun={onRejectAgentRun}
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

    await Promise.resolve();

    fireEvent.click(screen.getByRole('button', { name: '取消操作' }));
    expect(onRejectAgentRun).toHaveBeenCalledWith('run-insp-1');
  });

  it('skips re-rendering when agent approval props remain reference-stable', () => {
    const stableProps = {
      open: true,
      selection: { tab: 'actions' as const },
      pendingAgentRuns: [awaitingRun],
      onApproveAgentRun: vi.fn(),
      onRejectAgentRun: vi.fn(),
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
        evidenceContent={<p>传统本地证据</p>}
      />,
    );

    expect(screen.queryByTestId('ai-inspector-evidence-switcher')).toBeNull();
    expect(screen.getByText('传统本地证据')).toBeInTheDocument();
  });

  it('keeps the evidence tab focused on round evidence without a duplicated memory switcher', () => {
    const webCitation = {
      evidenceId: 'cit-1',
      label: '作息研究摘要',
      sourceType: 'web' as const,
      sourceId: 'https://example.com/circadian',
      excerpt: '固定睡眠窗口有助于恢复。',
    };

    const legacyMemoryProps: Record<string, unknown> = { memorySnapshot };

    const { rerender } = render(
      <InspectorPanel
        open
        selection={{ tab: 'evidence' }}
        evidenceContent={<p>本轮备用证据</p>}
        {...legacyMemoryProps}
      />,
    );

    expect(screen.queryByTestId('ai-inspector-evidence-switcher')).toBeNull();
    expect(screen.queryByTestId('ai-inspector-evidence-view-memory')).toBeNull();
    expect(screen.queryByTestId('ai-profile-memory-panel')).toBeNull();
    expect(screen.getByText('本轮备用证据')).toBeInTheDocument();

    rerender(
      <InspectorPanel
        open
        selection={{ tab: 'evidence', citationId: 'cit-1' }}
        citations={[webCitation]}
        {...legacyMemoryProps}
      />,
    );

    expect(screen.getByTestId('ai-inspector-citation-cit-1')).toBeInTheDocument();
  });

  it('preserves memo skip-render when memorySnapshot and callbacks remain reference-stable', () => {
    const stableProps = {
      open: true,
      selection: { tab: 'evidence' as const },
      memorySnapshot,
      onRefreshMemory: vi.fn(),
      onConsolidateMemory: vi.fn(),
      onResolveProfileProposal: vi.fn(),
      onUpsertProfileField: vi.fn(),
      onSetProfileLock: vi.fn(),
      onUpdateMemoryItem: vi.fn(),
      onForgetMemoryItem: vi.fn(),
    };

    const { rerender } = render(<InspectorPanel {...stableProps} />);
    aiAssistantRenderCounters.inspectorPanel = 0;

    rerender(<InspectorPanel {...stableProps} />);
    rerender(<InspectorPanel {...stableProps} />);

    expect(aiAssistantRenderCounters.inspectorPanel).toBe(0);
  });

  it('disables pending approval buttons when IDs are busy in inspector actions tab (AI-07)', () => {
    render(
      <InspectorPanel
        open
        selection={{ tab: 'actions' }}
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
        onApproveAgentRun={vi.fn()}
        onRejectAgentRun={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: '确认执行' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '取消操作' })).toBeDisabled();
  });

  it('marks collapsed panel inert and removes inert when reopened', () => {
    const { container, rerender } = render(
      <InspectorPanel
        open={false}
        selection={{ tab: 'candidates' }}
      />,
    );

    const panel = container.querySelector('.aiwb-panel');
    expect(panel).toHaveAttribute('inert');

    rerender(
      <InspectorPanel
        open
        selection={{ tab: 'candidates' }}
      />,
    );
    expect(panel).not.toHaveAttribute('inert');
  });

  it('applies anywhere wrapping on long unbroken citation labels, excerpts, and links (#69 #16)', () => {
    const longUrl = 'https://example.com/very/long/unbroken/path/without/any/spaces/at/all/1234567890';
    render(
      <InspectorPanel
        open
        selection={{ tab: 'evidence', citationId: 'cit-long' }}
        citations={[
          {
            evidenceId: 'cit-long',
            label: 'UnbrokenLongCitationTitleWithoutSpaces1234567890',
            sourceType: 'web',
            sourceId: longUrl,
            excerpt: 'UnbrokenExcerptTokenWithoutSpacesABCDEFGHIJKLMNOPQRSTUVWXYZ',
          },
        ]}
      />,
    );

    const title = screen.getByText('UnbrokenLongCitationTitleWithoutSpaces1234567890');
    const excerpt = screen.getByText('UnbrokenExcerptTokenWithoutSpacesABCDEFGHIJKLMNOPQRSTUVWXYZ');
    const link = screen.getByRole('link', { name: longUrl });

    expect(title.style.overflowWrap).toBe('anywhere');
    expect(title.style.minWidth).toBe('0px');
    expect(excerpt.style.overflowWrap).toBe('anywhere');
    expect(excerpt.style.minWidth).toBe('0px');
    expect(link.style.overflowWrap).toBe('anywhere');
  });
});

describe('T14-11 Reflection letter suggestedAction.status in summary card and InspectorPanel', () => {
  const buildLetter = (
    status: ReflectionLetter['suggestedAction']['status'],
    rewrittenTitle?: string,
  ): ReflectionLetter => ({
    id: `letter-${status}`,
    weekStart: '2026-12-14',
    weekEnd: '2026-12-20',
    generatedAt: '2026-12-20T10:00:00.000Z',
    observations: [
      {
        dimension: 'task',
        text: '本周推进稳定。',
        dataStatus: 'sufficient',
        evidence: ['完成 4 项任务'],
      },
    ],
    suggestedAction: {
      title: '每天 23:00 放下手机',
      note: '保持固定睡前节奏',
      status,
      ...(rewrittenTitle ? { rewrittenTitle } : {}),
    },
    encouragement: '下周继续加油。',
    privacyLevel: 'S1-local',
    derivedFrom: ['tasks'],
    createdAt: '2026-12-20T10:00:00.000Z',
    updatedAt: '2026-12-20T10:00:00.000Z',
    deletedAt: null,
  });

  it('displays status badge and action title across all statuses in ReflectionLetterSummaryCard and InspectorPanel', () => {
    const cases: Array<{
      status: ReflectionLetter['suggestedAction']['status'];
      expectedLabel: string;
      rewrittenTitle?: string;
      expectedTitle: string;
    }> = [
      { status: 'suggested', expectedLabel: '待确认', expectedTitle: '每天 23:00 放下手机' },
      { status: 'confirmed', expectedLabel: '已写入任务', expectedTitle: '每天 23:00 放下手机' },
      {
        status: 'rewritten',
        expectedLabel: '已改写写入',
        rewrittenTitle: '23:15 准时准备休息',
        expectedTitle: '23:15 准时准备休息',
      },
      { status: 'rejected', expectedLabel: '本周先不做', expectedTitle: '每天 23:00 放下手机' },
    ];

    for (const item of cases) {
      const letter = buildLetter(item.status, item.rewrittenTitle);
      const { unmount } = render(
        <>
          <ReflectionLetterSummaryCard letter={letter} onInspect={vi.fn()} />
          <InspectorPanel
            open
            selection={{ tab: 'evidence', citationId: letter.id }}
            reflectionLetters={[letter]}
          />
        </>,
      );

      expect(screen.getByTestId(`ai-chat-reflection-status-${letter.id}`)).toHaveTextContent(
        item.expectedLabel,
      );
      expect(screen.getByTestId(`ai-chat-reflection-action-${letter.id}`)).toHaveTextContent(
        item.expectedTitle,
      );
      expect(screen.getByTestId(`ai-inspector-reflection-action-status-${letter.id}`)).toHaveTextContent(
        item.expectedLabel,
      );
      expect(screen.getByTestId(`ai-inspector-reflection-action-${letter.id}`)).toHaveTextContent(
        item.expectedTitle,
      );
      unmount();
    }
  });
});
