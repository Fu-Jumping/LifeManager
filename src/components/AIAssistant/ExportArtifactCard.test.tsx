import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentExportArtifact, AgentPendingRunSummary, AgentRunResult } from '../../types/aiAgent';
import type { AIChatMessage } from '../../types/ai';
import { mapAgentRunResultToChatTurn } from '../../services/aiAgentBridge';
import { formatToolDisplayName } from '../../shared/ai/userFacingCopy';
import { AgentPendingApprovalCard } from './AgentPendingApprovalCard';
import { ChatMessageList } from './ChatMessageList';
import { ExportArtifactCard } from './ExportArtifactCard';

const VALID_THUMB_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const makeArtifact = (overrides: Partial<AgentExportArtifact> = {}): AgentExportArtifact => ({
  artifactId: 'exp_test_1',
  template: 'daily',
  templateLabel: '每日总结',
  rangeLabel: '2026-12-25',
  fileName: '青竹_每日总结_2026-12-25.png',
  filePath: 'C:\\Users\\demo\\Documents\\青竹\\Exports\\青竹_每日总结_2026-12-25.png',
  dirDisplayPath: 'C:\\Users\\demo\\Documents\\青竹\\Exports',
  width: 1080,
  height: 2160,
  byteSize: 245_760,
  thumbnailDataUrl: VALID_THUMB_DATA_URL,
  createdAt: '2026-12-25T19:00:00.000Z',
  ...overrides,
});

describe('Wave 3A: ExportArtifactCard, ChatMessageList, AgentPendingApprovalCard & aiAgentBridge', () => {
  const originalElectronApi = window.electronAPI;

  beforeEach(() => {
    window.electronAPI = {
      ...(originalElectronApi ?? {}),
      aiOpenExportArtifact: vi.fn(async () => ({ ok: true })),
      aiRevealExportArtifact: vi.fn(async () => ({ ok: true })),
    } as typeof window.electronAPI;
  });

  afterEach(() => {
    window.electronAPI = originalElectronApi;
    vi.restoreAllMocks();
  });

  it('renders ExportArtifactCard details and invokes whitelist IPCs by artifactId only', async () => {
    const artifact = makeArtifact();
    render(<ExportArtifactCard artifact={artifact} />);

    expect(screen.getByTestId('ai-export-artifact-card-exp_test_1')).toBeInTheDocument();
    expect(screen.getByText('每日总结')).toBeInTheDocument();
    expect(screen.getByText('2026-12-25')).toBeInTheDocument();
    expect(screen.getByText('青竹_每日总结_2026-12-25.png')).toBeInTheDocument();
    expect(screen.getByText('C:\\Users\\demo\\Documents\\青竹\\Exports')).toBeInTheDocument();
    expect(screen.getByText('1080 × 2160 px')).toBeInTheDocument();
    expect(screen.getByText('240 KB')).toBeInTheDocument();

    const openBtn = screen.getByTestId('ai-export-artifact-open');
    const revealBtn = screen.getByTestId('ai-export-artifact-reveal');
    expect(openBtn.querySelector('svg')).not.toBeNull();
    expect(revealBtn.querySelector('svg')).not.toBeNull();

    fireEvent.click(openBtn);
    await waitFor(() => {
      expect(window.electronAPI.aiOpenExportArtifact).toHaveBeenCalledWith('exp_test_1');
    });

    fireEvent.click(revealBtn);
    await waitFor(() => {
      expect(window.electronAPI.aiRevealExportArtifact).toHaveBeenCalledWith('exp_test_1');
    });

    fireEvent.click(screen.getByTestId('ai-export-artifact-thumb'));
    await waitFor(() => {
      expect(window.electronAPI.aiOpenExportArtifact).toHaveBeenCalledTimes(2);
    });
  });

  it('shows gentle inline feedback when focus-locked or artifact file is missing/tampered', async () => {
    const openMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        errorCode: 'FOCUS_LOCKED',
        errorMessage: '当前处于专注锁定期间，暂无法打开外部图片或文件夹',
      })
      .mockResolvedValueOnce({
        ok: false,
        errorCode: 'FILE_MISSING',
        errorMessage: 'missing',
      })
      .mockResolvedValueOnce({
        ok: false,
        errorCode: 'HASH_MISMATCH',
        errorMessage: 'tampered',
      });
    window.electronAPI = {
      ...(window.electronAPI ?? {}),
      aiOpenExportArtifact: openMock,
      aiRevealExportArtifact: vi.fn(async () => ({ ok: true })),
    } as typeof window.electronAPI;

    render(<ExportArtifactCard artifact={makeArtifact({ thumbnailDataUrl: '' })} />);

    const openBtn = screen.getByTestId('ai-export-artifact-open');
    fireEvent.click(openBtn);
    expect(await screen.findByTestId('ai-export-artifact-feedback')).toHaveTextContent('专注锁定');

    fireEvent.click(openBtn);
    expect(await screen.findByTestId('ai-export-artifact-feedback')).toHaveTextContent('移动、删除或撤销');

    fireEvent.click(openBtn);
    expect(await screen.findByTestId('ai-export-artifact-feedback')).toHaveTextContent('已被修改');
  });

  it('renders export-artifact block inside ChatMessageList assistant messages', () => {
    const artifact = makeArtifact({ artifactId: 'exp_chat_msg_1', templateLabel: '每周总结' });
    const messages: AIChatMessage[] = [
      {
        id: 'msg-assist-1',
        sessionId: 'sess-1',
        role: 'assistant',
        createdAt: '2026-12-25T19:00:00.000Z',
        text: '已经为你导出本周总结图。',
        status: 'complete',
        blocks: [
          { kind: 'text', text: '已经为你导出本周总结图。' },
          { kind: 'export-artifact', artifact },
        ],
      },
    ];

    render(
      <ChatMessageList
        messages={messages}
        executions={[]}
        runtimeMode="standard"
        onInspect={vi.fn()}
        onUndoExecution={vi.fn()}
        onAnswerClarification={vi.fn()}
      />,
    );

    expect(screen.getByText('已经为你导出本周总结图。')).toBeInTheDocument();
    expect(screen.getByTestId('ai-export-artifact-card-exp_chat_msg_1')).toBeInTheDocument();
    expect(screen.getByText('每周总结')).toBeInTheDocument();
  });

  it('renders summary.export_image Tier B approval preview with zero arbitrary path inputs in both inline and full modes', () => {
    const onApprove = vi.fn();
    const pendingRun: AgentPendingRunSummary = {
      runId: 'run-export-approve-1',
      sessionId: 'sess-1',
      assistantMessageId: 'msg-1',
      status: 'awaiting_approval',
      createdAt: '2026-12-25T19:00:00.000Z',
      updatedAt: '2026-12-25T19:00:00.000Z',
      expiresAt: '2099-12-26T19:00:00.000Z',
      pendingActions: [
        {
          toolCallId: 'tc-export-1',
          toolName: 'summary.export_image',
          riskTier: 'tier_b',
          label: '导出每日总结',
          summary: '准备导出每日总结',
          args: { template: 'daily', date: '2026-12-25' },
          expectedVersions: [],
          idempotencyKey: 'idem-export-1',
          exportPreview: {
            template: 'daily',
            templateLabel: '每日总结',
            rangeLabel: '2026-12-25',
            targetDir: 'C:\\Users\\demo\\Documents\\青竹\\Exports',
            expectedFileName: '每日总结_2026-12-25.png',
            reason: '尚未配置默认导出目录，将保存到受管默认目录并需确认',
          },
        },
      ],
    };

    const { container } = render(
      <AgentPendingApprovalCard
        pendingRun={pendingRun}
        presentation="full"
        onApprove={onApprove}
        onReject={vi.fn()}
      />,
    );

    const preview = screen.getByTestId('ai-agent-export-preview-tc-export-1');
    expect(preview).toHaveTextContent('每日总结');
    expect(preview).toHaveTextContent('2026-12-25');
    expect(preview).toHaveTextContent('每日总结_2026-12-25.png');
    expect(preview).toHaveTextContent('C:\\Users\\demo\\Documents\\青竹\\Exports');
    expect(preview).toHaveTextContent('受管默认目录');

    // No text/number inputs or textareas for arbitrary paths/dates
    expect(container.querySelectorAll('input[type="text"], textarea')).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: '确认执行' }));
    expect(onApprove).toHaveBeenCalledWith({
      runId: 'run-export-approve-1',
      approvedToolCallIds: ['tc-export-1'],
      modifiedArgsByToolCallId: {},
    });
  });

  it('maps succeeded exportArtifact traces into export-artifact blocks in aiAgentBridge and formats tool labels cleanly', () => {
    const artifact = makeArtifact({ artifactId: 'exp_bridge_1' });
    const runResult: AgentRunResult = {
      ok: true,
      status: 'completed',
      runId: 'run-bridge-1',
      sessionId: 'sess-1',
      assistantMessageId: 'msg-assist-bridge-1',
      route: 'agent_loop',
      emotionLevel: 'neutral',
      circadianWindow: 'evening',
      replyText: '已导出今日总结图。',
      toolTrace: [
        {
          toolCallId: 'tc-1',
          toolName: 'summary.export_image',
          step: 1,
          riskTier: 'tier_a',
          status: 'succeeded',
          durationMs: 1200,
          argumentSummary: 'template=daily date=2026-12-25',
          resultSummary: '已导出每日总结图',
          exportArtifact: artifact,
        },
        {
          toolCallId: 'tc-dup',
          toolName: 'summary.export_image',
          step: 1,
          riskTier: 'tier_a',
          status: 'succeeded',
          durationMs: 10,
          argumentSummary: 'template=daily date=2026-12-25',
          exportArtifact: artifact, // duplicate artifactId should be deduped
        },
        {
          toolCallId: 'tc-failed',
          toolName: 'summary.export_image',
          step: 2,
          riskTier: 'tier_a',
          status: 'failed',
          durationMs: 10,
          argumentSummary: 'template=daily date=2026-12-25',
          exportArtifact: makeArtifact({ artifactId: 'exp_should_ignore' }),
        },
      ],
      usageSummary: {
        promptTokens: 50,
        completionTokens: 20,
        cachedInputTokens: 0,
        steps: 2,
        durationMs: 1500,
      },
    };

    const mapped = mapAgentRunResultToChatTurn({
      sessionId: 'sess-1',
      userMessageId: 'msg-user-1',
      assistantMessageId: 'msg-assist-bridge-1',
      userText: '导出今天的总结图',
      createdAt: '2026-12-25T19:00:00.000Z',
      result: runResult,
    });

    const artifactBlocks = mapped.assistantMessage.blocks.filter(
      (block) => block.kind === 'export-artifact',
    );
    expect(artifactBlocks).toHaveLength(1);
    expect(artifactBlocks[0]).toEqual({ kind: 'export-artifact', artifact });

    expect(formatToolDisplayName('summary.get_export_payload')).toBe('整理总结数据');
    expect(formatToolDisplayName('summary.export_image')).toBe('导出总结图片');
  });

  it('retries thumbnail display when artifact.thumbnailDataUrl updates after a prior load error', () => {
    const brokenUrl = `${VALID_THUMB_DATA_URL}A`;
    const refreshedUrl = `${VALID_THUMB_DATA_URL}B`;
    const { rerender } = render(
      <ExportArtifactCard artifact={makeArtifact({ thumbnailDataUrl: brokenUrl })} />,
    );

    const thumbImg = screen.getByAltText('每日总结 2026-12-25');
    fireEvent.error(thumbImg);
    expect(screen.queryByAltText('每日总结 2026-12-25')).not.toBeInTheDocument();

    rerender(
      <ExportArtifactCard artifact={makeArtifact({ thumbnailDataUrl: refreshedUrl })} />,
    );
    const nextImg = screen.getByAltText('每日总结 2026-12-25');
    expect(nextImg).toHaveAttribute('src', refreshedUrl);
  });
});
