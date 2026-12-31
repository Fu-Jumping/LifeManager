import '@testing-library/jest-dom';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  BatchUndoRecord,
  BridgeClientPolicy,
  ExternalAgentLeaseState,
  ExternalBridgeStatusSnapshot,
  ExternalClientId,
  GeneratedClientConfigSnippet,
} from '../../shared/externalAgentTypes';
import { ExternalAgentHubModal } from './ExternalAgentHubModal';
import { ExternalAgentStatusPanel } from './ExternalAgentStatusPanel';
import { EXTERNAL_AGENT_BATCH_UNDONE_EVENT } from '../SpectatorModeBanner';

const createLeaseState = (
  overrides: Partial<ExternalAgentLeaseState> = {},
): ExternalAgentLeaseState => ({
  mode: 'idle',
  leaseId: null,
  batchId: null,
  clientId: null,
  clientDisplayName: null,
  currentActionSummary: null,
  startedAt: null,
  lastHeartbeatAt: null,
  expiresAt: null,
  readCountActive: 0,
  deferredFocusCount: 0,
  deferredFocusItems: [],
  dirtySourceIds: [],
  lastError: null,
  ...overrides,
});

const createPolicies = (): Record<ExternalClientId, BridgeClientPolicy> => ({
  antigravity: {
    clientId: 'antigravity',
    enabled: true,
    scope: 'write_r2_trusted_snapshot',
    updatedAt: '2026-12-18T08:00:00.000Z',
  },
  codex: {
    clientId: 'codex',
    enabled: true,
    scope: 'write_r1',
    updatedAt: '2026-12-18T08:00:00.000Z',
  },
  claude: {
    clientId: 'claude',
    enabled: true,
    scope: 'read',
    updatedAt: '2026-12-18T08:00:00.000Z',
  },
  workbuddy: {
    clientId: 'workbuddy',
    enabled: false,
    scope: 'write_r1',
    updatedAt: '2026-12-18T08:00:00.000Z',
  },
  zcode: {
    clientId: 'zcode',
    enabled: true,
    scope: 'write_r2_trusted_snapshot',
    updatedAt: '2026-12-18T08:00:00.000Z',
  },
});

const createBatches = (): BatchUndoRecord[] => [
  {
    batchId: 'batch-001',
    clientId: 'antigravity',
    scope: 'write_r2_trusted_snapshot',
    status: 'committed',
    startedAt: '2026-12-18T09:10:00.000Z',
    committedAt: '2026-12-18T09:10:15.000Z',
    undoneAt: null,
    summary: '批量整理任务与今日日记',
    hasFullSnapshot: true,
    entries: [
      {
        seq: 1,
        toolName: 'task.create',
        riskLevel: 'R1',
        summary: '创建任务',
        executedAt: '2026-12-18T09:10:05.000Z',
      },
      {
        seq: 2,
        toolName: 'journal.replaceDay',
        riskLevel: 'R2',
        summary: '更新日记',
        executedAt: '2026-12-18T09:10:12.000Z',
      },
    ],
    affectedCollections: ['tasks', 'journals'],
    affectedPaths: ['Notes/plan.md'],
    undoAvailable: true,
  },
  {
    batchId: 'batch-002',
    clientId: 'codex',
    scope: 'write_r1',
    status: 'undone',
    startedAt: '2026-12-18T08:30:00.000Z',
    committedAt: '2026-12-18T08:30:08.000Z',
    undoneAt: '2026-12-18T08:32:00.000Z',
    summary: '新增习惯记录',
    hasFullSnapshot: false,
    entries: [
      {
        seq: 1,
        toolName: 'habit.checkIn',
        riskLevel: 'R1',
        summary: '习惯打卡',
        executedAt: '2026-12-18T08:30:05.000Z',
      },
    ],
    affectedCollections: ['habits'],
    affectedPaths: [],
    undoAvailable: false,
  },
];

const createStatus = (
  overrides: Partial<ExternalBridgeStatusSnapshot> = {},
): ExternalBridgeStatusSnapshot => ({
  running: true,
  mode: 'gui',
  host: '127.0.0.1',
  port: 43120,
  protocolVersion: '2025-11-25',
  startedAt: '2026-12-18T08:00:00.000Z',
  idleTimeoutMs: 300_000,
  leaseState: createLeaseState(),
  clientPolicies: createPolicies(),
  recentBatches: createBatches(),
  recentAuditEntries: [],
  ...overrides,
});

describe('ExternalAgentHubModal', () => {
  const originalElectronAPI = window.electronAPI;
  const originalClipboard = navigator.clipboard;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      writable: true,
      value: originalElectronAPI,
    });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      writable: true,
      value: originalClipboard,
    });
  });

  it('mounts inside PaperModal shell with wide detail layout and fixed footer', async () => {
    const onClose = vi.fn();
    render(
      <ExternalAgentHubModal
        open
        onClose={onClose}
        initialStatus={createStatus()}
        initialBatches={createBatches()}
      />,
    );

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveAccessibleName('外部桌面 AI 协同中心');
    const modal = dialog.closest('.ant-modal');
    expect(modal).toHaveClass(
      'paper-modal',
      'paper-modal--detail',
      'paper-modal--wide',
      'paper-modal--stack-top',
    );
    expect(screen.getByTestId('external-agent-hub-modal')).toBeInTheDocument();
    expect(dialog.textContent).not.toContain('\uFFFD');

    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it('supports client enable toggle, scope switching, and config generation/copy in 客户端权限 tab', async () => {
    const updatePolicyMock = vi.fn(
      async (
        clientId: ExternalClientId,
        patch: Partial<Pick<BridgeClientPolicy, 'enabled' | 'scope'>>,
      ): Promise<BridgeClientPolicy> => ({
        ...createPolicies()[clientId],
        ...patch,
        updatedAt: '2026-12-18T10:00:00.000Z',
      }),
    );
    const generateConfigMock = vi.fn(
      async ({ clientId, scopePreset }): Promise<GeneratedClientConfigSnippet> => ({
        clientId,
        displayName: clientId,
        scope: scopePreset ?? 'read',
        group: 'all',
        format: clientId === 'codex' ? 'toml' : 'json',
        fileName: 'config.json',
        targetPathHint: '~/.config/mcp.json',
        content: `{"client":"${clientId}","scope":"${scopePreset}"}`,
      }),
    );
    const writeTextMock = vi.fn(async () => undefined);

    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    });
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        externalAgentGetStatus: vi.fn(async () => createStatus()),
        externalAgentListAuditBatches: vi.fn(async () => createBatches()),
        externalAgentUpdateClientPolicy: updatePolicyMock,
        externalAgentGenerateClientConfig: generateConfigMock,
      },
    });

    render(<ExternalAgentHubModal open onClose={vi.fn()} />);

    await screen.findByText('Google Antigravity');
    expect(screen.getByText('OpenAI Codex')).toBeInTheDocument();
    expect(screen.getByText('Claude (Desktop / Code / Cowork)')).toBeInTheDocument();
    expect(screen.getByText('腾讯 WorkBuddy')).toBeInTheDocument();
    expect(screen.getByText('智谱 Z Code')).toBeInTheDocument();

    const workbuddySwitch = screen.getByRole('switch', { name: 'WorkBuddy 启用开关' });
    expect(workbuddySwitch).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(workbuddySwitch);
    await waitFor(() => {
      expect(updatePolicyMock).toHaveBeenCalledWith('workbuddy', { enabled: true });
    });

    const claudeScopeList = screen.getByRole('tablist', { name: 'Claude 写入权限' });
    fireEvent.click(within(claudeScopeList).getByRole('tab', { name: '可信快照写' }));
    await waitFor(() => {
      expect(updatePolicyMock).toHaveBeenCalledWith('claude', {
        scope: 'write_r2_trusted_snapshot',
      });
    });

    fireEvent.click(screen.getByRole('button', { name: 'Codex 生成并复制配置' }));
    await waitFor(() => {
      expect(generateConfigMock).toHaveBeenCalledWith(
        expect.objectContaining({ clientId: 'codex', scopePreset: 'write_r1' }),
      );
      expect(writeTextMock).toHaveBeenCalledWith('{"client":"codex","scope":"write_r1"}');
    });

    expect(screen.getByRole('textbox', { name: '已生成客户端配置' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '收起配置片段' }));
    expect(screen.queryByRole('textbox', { name: '已生成客户端配置' })).not.toBeInTheDocument();
  });

  it('displays spectator lease state and pending tray controls in 实时观战 tab', async () => {
    const approveDeferredMock = vi.fn(async () => ({
      ok: true,
      batchId: 'batch-defer',
      leaseState: createLeaseState({
        mode: 'active_write_lease',
        clientId: 'claude',
        clientDisplayName: 'Claude',
        deferredFocusCount: 2,
      }),
    }));
    const flushTrayMock = vi.fn(async () => ({
      flushedCount: 2,
      failedCount: 0,
      remainingItems: [],
      errors: [],
    }));
    const forceAbortMock = vi.fn(async () => ({
      ok: true,
      restored: true,
      batchId: 'batch-defer',
    }));

    const deferredStatus = createStatus({
      leaseState: createLeaseState({
        mode: 'deferred_focus_active',
        clientId: 'claude',
        clientDisplayName: 'Claude',
        currentActionSummary: '等待放行写入任务清单',
        deferredFocusCount: 2,
        deferredFocusItems: [
          {
            id: 'focus-1',
            enqueuedAt: '2026-12-18T09:05:00.000Z',
            summary: '深度阅读 25 分钟',
            focusLog: {
              date: '2026-12-18',
              duration: 1500,
              startTime: '2026-12-18T08:40:00.000Z',
              endTime: '2026-12-18T09:05:00.000Z',
              tag: '深度阅读',
            },
          },
        ],
      }),
    });

    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        externalAgentGetStatus: vi.fn(async () => deferredStatus),
        externalAgentListAuditBatches: vi.fn(async () => createBatches()),
        externalAgentApproveDeferredWrite: approveDeferredMock,
        externalAgentFlushFocusTray: flushTrayMock,
        externalAgentForceAbortLease: forceAbortMock,
      },
    });

    render(<ExternalAgentHubModal open onClose={vi.fn()} />);

    fireEvent.click(await screen.findByRole('tab', { name: '实时观战' }));

    const spectatorPanel = await screen.findByRole('tabpanel', { name: '实时观战' });
    expect(await within(spectatorPanel).findByText('等待放行延后写入')).toBeInTheDocument();
    expect(within(spectatorPanel).getByText('等待放行写入任务清单')).toBeInTheDocument();
    expect(within(spectatorPanel).getByText('2 条')).toBeInTheDocument();
    expect(within(spectatorPanel).getByText('深度阅读 25 分钟')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '放行延后写入' }));
    await waitFor(() => {
      expect(approveDeferredMock).toHaveBeenCalledWith(true);
    });

    fireEvent.click(screen.getByRole('button', { name: '强制收回并还原' }));
    const forceAbortModal = await screen.findByTestId('external-agent-force-abort-modal');
    expect(forceAbortMock).not.toHaveBeenCalled();
    fireEvent.click(within(forceAbortModal).getByTestId('external-agent-force-abort-confirm'));
    await waitFor(() => {
      expect(forceAbortMock).toHaveBeenCalledTimes(1);
    });

    // 切到延后写入状态验证暂缓写入按钮
    const deferMock = vi.fn(async () => ({
      ok: true,
      batchId: 'batch-defer',
      leaseState: createLeaseState({ mode: 'idle' }),
    }));
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        externalAgentGetStatus: vi.fn(async () => deferredStatus),
        externalAgentListAuditBatches: vi.fn(async () => createBatches()),
        externalAgentApproveDeferredWrite: deferMock,
        externalAgentFlushFocusTray: flushTrayMock,
        externalAgentForceAbortLease: forceAbortMock,
      },
    });
    render(
      <ExternalAgentHubModal
        open
        onClose={vi.fn()}
        initialTab="spectator"
        initialStatus={deferredStatus}
      />,
    );
    const deferButtons = screen.getAllByRole('button', { name: '暂缓写入' });
    fireEvent.click(deferButtons[deferButtons.length - 1]);
    await waitFor(() => {
      expect(deferMock).toHaveBeenCalledWith(false);
    });

    // 切回有待入库专注条数且租约空闲的状态，验证立即入库按钮
    const idleWithTrayStatus = createStatus({
      leaseState: createLeaseState({
        mode: 'idle',
        deferredFocusCount: 1,
      }),
    });
    render(
      <ExternalAgentHubModal
        open
        onClose={vi.fn()}
        initialTab="spectator"
        initialStatus={idleWithTrayStatus}
      />,
    );
    const flushButtons = screen.getAllByRole('button', { name: '立即入库待处理专注' });
    fireEvent.click(flushButtons[flushButtons.length - 1]);
    await waitFor(() => {
      expect(flushTrayMock).toHaveBeenCalledTimes(1);
    });
  });

  it('lists audit batches and executes 一键整批撤销 in 审计与撤销 tab', async () => {
    const undoBatchMock = vi.fn(async (batchId: string) => ({
      ok: true,
      batchId,
      record: {
        ...createBatches()[0],
        status: 'undone' as const,
        undoAvailable: false,
        undoneAt: '2026-12-18T09:15:00.000Z',
      },
    }));

    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        externalAgentGetStatus: vi.fn(async () => createStatus()),
        externalAgentListAuditBatches: vi.fn(async () => createBatches()),
        externalAgentUndoBatch: undoBatchMock,
      },
    });

    render(<ExternalAgentHubModal open onClose={vi.fn()} />);

    fireEvent.click(await screen.findByRole('tab', { name: '审计与撤销' }));

    expect(await screen.findByText('批量整理任务与今日日记')).toBeInTheDocument();
    expect(screen.getByText('2 项变更')).toBeInTheDocument();
    expect(screen.getByText('已提交')).toBeInTheDocument();
    expect(screen.getByText('已撤销')).toBeInTheDocument();

    const undoButtons = screen.getAllByRole('button', { name: /一键整批撤销/ });
    expect(undoButtons).toHaveLength(2);
    expect(undoButtons[0]).toBeEnabled();
    expect(undoButtons[1]).toBeDisabled();

    fireEvent.click(undoButtons[0]);
    await waitFor(() => {
      expect(undoBatchMock).toHaveBeenCalledWith('batch-001');
    });
  });

  it('rolls back client policy on failure, surfaces partial tray flush errors, and locks controls during rolling_back', async () => {
    const toggleHolder: { reject: ((err: Error) => void) | null } = { reject: null };
    const updatePolicyMock = vi.fn(
      () =>
        new Promise<BridgeClientPolicy>((_resolve, reject) => {
          toggleHolder.reject = reject;
        }),
    );
    const flushTrayMock = vi.fn(async () => ({
      flushedCount: 1,
      failedCount: 1,
      remainingItems: [],
      errors: [{ id: 'f-2', error: 'SQLITE_BUSY' }],
    }));

    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        externalAgentGetStatus: vi.fn(async () =>
          createStatus({
            leaseState: createLeaseState({ mode: 'idle', deferredFocusCount: 2 }),
          }),
        ),
        externalAgentListAuditBatches: vi.fn(async () => []),
        externalAgentUpdateClientPolicy: updatePolicyMock,
        externalAgentFlushFocusTray: flushTrayMock,
      },
    });

    const { rerender } = render(<ExternalAgentHubModal open onClose={vi.fn()} />);
    const claudeSwitch = await screen.findByRole('switch', { name: 'Claude 启用开关' });
    expect(claudeSwitch).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(claudeSwitch);
    const claudeScopeList = screen.getByRole('tablist', { name: 'Claude 写入权限' });
    expect(claudeSwitch).toBeDisabled();
    expect(within(claudeScopeList).getByRole('tab', { name: '只读' })).toBeDisabled();

    toggleHolder.reject?.(new Error('External agent bridge is not initialized'));
    await waitFor(() => {
      expect(claudeSwitch).toHaveAttribute('aria-checked', 'true');
      expect(screen.getByRole('alert')).toHaveTextContent('外部协作桥接服务尚未就绪');
    });

    // 关闭弹窗后再次打开，旧反馈应清空
    rerender(<ExternalAgentHubModal open={false} onClose={vi.fn()} />);
    rerender(<ExternalAgentHubModal open onClose={vi.fn()} initialTab="spectator" />);

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    const flushBtn = await screen.findByRole('button', { name: '立即入库待处理专注' });
    fireEvent.click(flushBtn);
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('本地数据正在保存中，请稍后再试。');
    });

    // rolling_back 状态下禁止入库与强退
    rerender(
      <ExternalAgentHubModal
        open
        onClose={vi.fn()}
        initialTab="spectator"
        initialStatus={createStatus({
          leaseState: createLeaseState({ mode: 'rolling_back', deferredFocusCount: 1 }),
        })}
      />,
    );
    expect(screen.getByRole('button', { name: '立即入库待处理专注' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '强制收回并还原' })).toBeDisabled();
  });

  it('renders Chinese domain labels for all collections and disables historical undo during active write lease', async () => {
    const batches: BatchUndoRecord[] = [
      {
        batchId: 'hist-1',
        clientId: 'workbuddy',
        scope: 'write_r2_trusted_snapshot',
        status: 'committed',
        startedAt: '2026-12-19T04:00:00.000Z',
        committedAt: '2026-12-19T04:00:05.000Z',
        undoneAt: null,
        summary: '综合更新生活记录',
        hasFullSnapshot: true,
        entries: [
          {
            seq: 1,
            toolName: 'water.setAmount',
            riskLevel: 'R1',
            summary: '更新饮水',
            executedAt: '2026-12-19T04:00:03.000Z',
          },
        ],
        affectedCollections: ['waterRecords', 'weeklyReviews', 'courses', 'countdowns'],
        affectedPaths: [],
        undoAvailable: true,
      },
    ];

    render(
      <ExternalAgentHubModal
        open
        onClose={vi.fn()}
        initialTab="audit"
        initialStatus={createStatus({
          leaseState: createLeaseState({
            mode: 'active_write_lease',
            batchId: 'other-active-batch',
            clientId: 'codex',
          }),
          recentBatches: batches,
        })}
        initialBatches={batches}
      />,
    );

    const panel = screen.getByRole('tabpanel');
    expect(panel).toHaveTextContent('饮水');
    expect(panel).toHaveTextContent('周复盘');
    expect(panel).toHaveTextContent('课程');
    expect(panel).toHaveTextContent('倒数日');
    expect(panel).not.toHaveTextContent('waterRecords');
    expect(panel).not.toHaveTextContent('weeklyReviews');
    expect(panel).not.toHaveTextContent('courses');
    expect(panel).not.toHaveTextContent('countdowns');
    expect(screen.getByRole('button', { name: '一键整批撤销' })).toBeDisabled();
  });

  it('renders taskOccurrences/progressRecords/dietFavorites in Chinese, disables undo during deferred_focus_active, and warns when copying config for disabled client', async () => {
    const batches: BatchUndoRecord[] = [
      {
        batchId: 'hist-2',
        clientId: 'claude',
        scope: 'write_r2_trusted_snapshot',
        status: 'committed',
        startedAt: '2026-12-19T05:00:00.000Z',
        committedAt: '2026-12-19T05:00:05.000Z',
        undoneAt: null,
        summary: '补充记录',
        hasFullSnapshot: true,
        entries: [],
        affectedCollections: ['taskOccurrences', 'progressRecords', 'dietFavorites'],
        affectedPaths: [],
        undoAvailable: true,
      },
    ];

    const { unmount } = render(
      <ExternalAgentHubModal
        open
        onClose={vi.fn()}
        initialTab="audit"
        initialStatus={createStatus({
          leaseState: createLeaseState({ mode: 'deferred_focus_active' }),
          recentBatches: batches,
        })}
        initialBatches={batches}
      />,
    );

    const panel = screen.getByRole('tabpanel');
    expect(panel).toHaveTextContent('重复任务记录');
    expect(panel).toHaveTextContent('进度记录');
    expect(panel).toHaveTextContent('常用饮食');
    expect(panel).not.toHaveTextContent('taskOccurrences');
    expect(panel).not.toHaveTextContent('progressRecords');
    expect(panel).not.toHaveTextContent('dietFavorites');
    expect(screen.getByRole('button', { name: '一键整批撤销' })).toBeDisabled();
    unmount();

    const generateConfigMock = vi.fn(async () => ({
      clientId: 'codex' as const,
      displayName: 'OpenAI Codex',
      scope: 'write_r1' as const,
      group: 'all' as const,
      format: 'toml' as const,
      fileName: 'config.toml',
      targetPathHint: '~/.codex/config.toml',
      content: '[mcp_servers.lifemanager]',
      commandPreview: 'node bin/lm.mjs',
      notes: [],
    }));
    const writeTextMock = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    });
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        externalAgentGenerateClientConfig: generateConfigMock,
      },
    });

    const baseStatus = createStatus();
    render(
      <ExternalAgentHubModal
        open
        onClose={vi.fn()}
        initialTab="clients"
        initialStatus={{
          ...baseStatus,
          clientPolicies: {
            ...baseStatus.clientPolicies,
            codex: {
              ...baseStatus.clientPolicies.codex,
              enabled: false,
            },
          },
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Codex 生成并复制配置' }));
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('已停用');
    });
  });

  it('queues hub-updated refresh while initial load is in flight and refreshes once settled (N-3)', async () => {
    let hubListener: (() => void) | undefined;
    let resolveFirstStatus: ((value: ExternalBridgeStatusSnapshot) => void) | undefined;
    let resolveFirstBatches: ((value: BatchUndoRecord[]) => void) | undefined;

    const getStatusMock = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<ExternalBridgeStatusSnapshot>((resolve) => {
            resolveFirstStatus = resolve;
          }),
      )
      .mockResolvedValueOnce(
        createStatus({
          mode: 'headless',
          port: 43199,
        }),
      );
    const listBatchesMock = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<BatchUndoRecord[]>((resolve) => {
            resolveFirstBatches = resolve;
          }),
      )
      .mockResolvedValueOnce([
        {
          batchId: 'batch-queued-2',
          clientId: 'workbuddy',
          scope: 'write_r2_trusted_snapshot',
          status: 'committed',
          startedAt: '2026-12-19T08:00:00.000Z',
          committedAt: '2026-12-19T08:01:00.000Z',
          undoneAt: null,
          summary: '排队刷新后的最新批次',
          snapshotDir: null,
          hasFullSnapshot: true,
          entries: [],
          affectedCollections: ['tasks'],
          affectedPaths: [],
          undoAvailable: true,
        },
      ]);

    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        externalAgentGetStatus: getStatusMock,
        externalAgentListAuditBatches: listBatchesMock,
        externalAgentSubscribeHubUpdated: vi.fn((cb: () => void) => {
          hubListener = cb;
          return () => {
            hubListener = undefined;
          };
        }),
      },
    });

    render(<ExternalAgentHubModal open onClose={vi.fn()} initialTab="audit" />);

    expect(getStatusMock).toHaveBeenCalledTimes(1);
    act(() => {
      hubListener?.();
    });

    await act(async () => {
      resolveFirstStatus?.(createStatus());
      resolveFirstBatches?.([]);
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(getStatusMock).toHaveBeenCalledTimes(2);
      expect(screen.getByText('排队刷新后的最新批次')).toBeInTheDocument();
    });
  });

  it('ignores late loadHubData rejection after modal closes and avoids stale error when reopened (N-3)', async () => {
    let rejectFirstStatus: ((reason?: unknown) => void) | undefined;
    const getStatusMock = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<ExternalBridgeStatusSnapshot>((_resolve, reject) => {
            rejectFirstStatus = reject;
          }),
      )
      .mockResolvedValueOnce(createStatus());
    const listBatchesMock = vi.fn().mockResolvedValue([]);

    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        externalAgentGetStatus: getStatusMock,
        externalAgentListAuditBatches: listBatchesMock,
      },
    });

    const { rerender } = render(<ExternalAgentHubModal open onClose={vi.fn()} />);
    rerender(<ExternalAgentHubModal open={false} onClose={vi.fn()} />);

    await act(async () => {
      rejectFirstStatus?.(new Error('late failure after close'));
      await Promise.resolve();
    });

    rerender(<ExternalAgentHubModal open onClose={vi.fn()} />);
    await screen.findByText('Google Antigravity');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('EXT-4 & EXT-16: opens PaperModal force-undo confirmation without raw force: true text on POST_BATCH_CONFLICT and renders Chinese labels for memoryItems/focusSession/profile collections', async () => {
    const extBatch: BatchUndoRecord = {
      batchId: 'batch-ext4-16',
      clientId: 'codex',
      scope: 'write_r2_trusted_snapshot',
      status: 'committed',
      startedAt: '2026-12-20T09:00:00.000Z',
      committedAt: '2026-12-20T09:00:10.000Z',
      undoneAt: null,
      summary: '记忆与专注同步',
      hasFullSnapshot: true,
      entries: [
        {
          seq: 1,
          toolName: 'memory.save_fact',
          riskLevel: 'R1',
          summary: '保存记忆',
          executedAt: '2026-12-20T09:00:05.000Z',
        },
      ],
      affectedCollections: ['memoryItems', 'userProfileFields', 'profileRevisionProposals', 'focusSession'],
      affectedPaths: ['Notes/a.md', 'Notes/b.md'],
      undoAvailable: true,
    };

    const undoBatchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        batchId: 'batch-ext4-16',
        conflict: true,
        errorCode: 'POST_BATCH_CONFLICT',
        errorMessage: '检测到后续修改，如确认覆盖，请传入 force: true 重试。',
      })
      .mockResolvedValueOnce({
        ok: true,
        batchId: 'batch-ext4-16',
        record: {
          ...extBatch,
          status: 'undone' as const,
          undoAvailable: false,
          undoneAt: '2026-12-20T09:05:00.000Z',
        },
      });

    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        externalAgentGetStatus: vi.fn(async () => createStatus({ recentBatches: [extBatch] })),
        externalAgentListAuditBatches: vi.fn(async () => [extBatch]),
        externalAgentUndoBatch: undoBatchMock,
      },
    });

    render(
      <ExternalAgentHubModal
        open
        onClose={vi.fn()}
        initialTab="audit"
        initialStatus={createStatus({ recentBatches: [extBatch] })}
        initialBatches={[extBatch]}
      />,
    );

    const panel = screen.getByRole('tabpanel');
    // EXT-16: Chinese labels for memoryItems, userProfileFields, profileRevisionProposals, focusSession
    expect(panel).toHaveTextContent('记忆');
    expect(panel).toHaveTextContent('个人画像');
    expect(panel).toHaveTextContent('画像建议');
    expect(panel).toHaveTextContent('实时专注');
    expect(panel).not.toHaveTextContent('memoryItems');
    expect(panel).not.toHaveTextContent('focusSession');
    expect(panel).not.toHaveTextContent('userProfileFields');
    expect(panel).not.toHaveTextContent('profileRevisionProposals');

    // EXT-4: first undo hits POST_BATCH_CONFLICT -> PaperModal opens, no raw `force: true` text shown
    fireEvent.click(screen.getByRole('button', { name: '一键整批撤销' }));
    const confirmModal = await screen.findByTestId('external-agent-force-undo-modal');
    expect(confirmModal).toHaveTextContent('检测到后续新修改');
    expect(document.body.textContent).not.toContain('force: true');
    expect(undoBatchMock).toHaveBeenCalledWith('batch-ext4-16');

    // Confirm triggers force: true retry and updates batch to undone
    const undoneEvents: string[] = [];
    const onBatchUndone = (event: Event) => {
      const id = (event as CustomEvent<{ batchId?: string } | undefined>).detail?.batchId;
      if (id) {
        undoneEvents.push(id);
      }
    };
    window.addEventListener(EXTERNAL_AGENT_BATCH_UNDONE_EVENT, onBatchUndone as EventListener);
    try {
      fireEvent.click(screen.getByTestId('external-agent-force-undo-confirm'));
      await waitFor(() => {
        expect(undoBatchMock).toHaveBeenCalledWith('batch-ext4-16', { force: true });
        expect(screen.queryByTestId('external-agent-force-undo-modal')).not.toBeInTheDocument();
        expect(panel).toHaveTextContent('已撤销');
      });
      expect(undoneEvents).toEqual(['batch-ext4-16']);
    } finally {
      window.removeEventListener(EXTERNAL_AGENT_BATCH_UNDONE_EVENT, onBatchUndone as EventListener);
    }
  });

  it('AUD-064: runs PaperModal closing animation and restores focus when cancelling force-undo conflict modal', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const extBatch = createBatches()[0];
      const undoBatchMock = vi.fn().mockResolvedValueOnce({
        ok: false,
        batchId: extBatch.batchId,
        conflict: true,
        errorCode: 'POST_BATCH_CONFLICT',
      });

      Object.defineProperty(window, 'electronAPI', {
        configurable: true,
        value: {
          externalAgentGetStatus: vi.fn(async () => createStatus({ recentBatches: [extBatch] })),
          externalAgentListAuditBatches: vi.fn(async () => [extBatch]),
          externalAgentUndoBatch: undoBatchMock,
        },
      });

      render(
        <ExternalAgentHubModal
          open
          onClose={vi.fn()}
          initialTab="audit"
          initialStatus={createStatus({ recentBatches: [extBatch] })}
          initialBatches={[extBatch]}
        />,
      );

      const undoBtn = screen.getByRole('button', { name: '一键整批撤销' });
      undoBtn.focus();
      fireEvent.click(undoBtn);

      const confirmModal = await screen.findByTestId('external-agent-force-undo-modal');
      expect(confirmModal).toBeInTheDocument();

      fireEvent.click(within(confirmModal).getByRole('button', { name: '取消' }));
      expect(confirmModal).toHaveClass('paper-modal__shell--closing');

      await act(async () => {
        await vi.advanceTimersByTimeAsync(600);
      });
      expect(screen.queryByTestId('external-agent-force-undo-modal')).toBeNull();
      expect(document.activeElement).toBe(undoBtn);
    } finally {
      vi.useRealTimers();
    }
  });

  it('AI-135 & AI-136: avoids fake elevated defaults when policies missing, buffers early leaseState, skips stale batchId event, and refreshes batches after deferred approval', async () => {
    let leaseListener: ((state: ExternalAgentLeaseState) => void) | undefined;
    let resolveStatus: ((value: ExternalBridgeStatusSnapshot) => void) | undefined;
    const listBatchesMock = vi.fn(async () => createBatches());
    const approveDeferredMock = vi.fn(async () => ({
      ok: true,
      batchId: 'batch-defer',
      leaseState: createLeaseState({ mode: 'idle' }),
    }));
    const forceAbortMock = vi.fn(async () => ({
      ok: true,
      restored: true,
      // 刻意不返回 batchId，验证不得回退派发旧 leaseState.batchId
    }));

    const partialStatus = createStatus({
      leaseState: createLeaseState({
        mode: 'active_write_lease',
        batchId: 'stale-lease-batch',
        clientId: 'claude',
      }),
      clientPolicies: {
        antigravity: createPolicies().antigravity,
      } as Record<ExternalClientId, BridgeClientPolicy>,
    });

    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        externalAgentGetStatus: vi.fn(
          () => new Promise<ExternalBridgeStatusSnapshot>((resolve) => {
            resolveStatus = resolve;
          }),
        ),
        externalAgentListAuditBatches: listBatchesMock,
        externalAgentSubscribeLeaseState: vi.fn((cb: (state: ExternalAgentLeaseState) => void) => {
          leaseListener = cb;
          return () => {
            leaseListener = undefined;
          };
        }),
        externalAgentApproveDeferredWrite: approveDeferredMock,
        externalAgentForceAbortLease: forceAbortMock,
      },
    });

    const undoneEvents: string[] = [];
    const onUndone = (event: Event) => {
      const id = (event as CustomEvent<{ batchId?: string } | undefined>).detail?.batchId;
      if (id) undoneEvents.push(id);
    };
    window.addEventListener(EXTERNAL_AGENT_BATCH_UNDONE_EVENT, onUndone as EventListener);
    try {
      render(<ExternalAgentHubModal open onClose={vi.fn()} />);

      // 初始化快照返回前先推送 leaseState（应被暂存并在快照到达后保留）
      act(() => {
        leaseListener?.(
          createLeaseState({
            mode: 'deferred_focus_active',
            batchId: 'early-batch',
            clientId: 'claude',
            clientDisplayName: 'Claude',
          }),
        );
      });
      await act(async () => {
        resolveStatus?.(partialStatus);
        await Promise.resolve();
      });

      // 缺失策略的客户端禁用开关与权限，不伪造 enabled=true / write_r2_trusted_snapshot
      const codexSwitch = await screen.findByRole('switch', { name: 'Codex 启用开关' });
      expect(codexSwitch).toBeDisabled();
      expect(codexSwitch).toHaveAttribute('aria-checked', 'false');
      expect(screen.getAllByText('状态未知，暂不可用').length).toBeGreaterThanOrEqual(1);

      // 缺 externalAgentUpdateClientPolicy 时不乐观更新已有客户端开关
      const antigravitySwitch = screen.getByRole('switch', { name: 'Antigravity 启用开关' });
      expect(antigravitySwitch).toHaveAttribute('aria-checked', 'true');
      fireEvent.click(antigravitySwitch);
      expect(antigravitySwitch).toHaveAttribute('aria-checked', 'true');
      expect(await screen.findByRole('alert')).toHaveTextContent('暂不可用');

      // 切到实时观战，确认暂存的 deferred_focus_active 已生效
      fireEvent.click(screen.getByRole('tab', { name: '实时观战' }));
      const spectatorPanel = await screen.findByRole('tabpanel', { name: '实时观战' });
      expect(await within(spectatorPanel).findByText('等待放行延后写入')).toBeInTheDocument();

      const batchesCallsBeforeApprove = listBatchesMock.mock.calls.length;
      fireEvent.click(screen.getByRole('button', { name: '放行延后写入' }));
      await waitFor(() => {
        expect(approveDeferredMock).toHaveBeenCalledWith(true);
        expect(listBatchesMock.mock.calls.length).toBeGreaterThan(batchesCallsBeforeApprove);
      });

      // 再次推送可强退态，确认强制收回无 batchId 时不误发 stale batchId
      act(() => {
        leaseListener?.(
          createLeaseState({
            mode: 'active_write_lease',
            batchId: 'stale-lease-batch',
            clientId: 'claude',
          }),
        );
      });
      fireEvent.click(screen.getByRole('button', { name: '强制收回并还原' }));
      const confirmModal = await screen.findByTestId('external-agent-force-abort-modal');
      fireEvent.click(within(confirmModal).getByTestId('external-agent-force-abort-confirm'));
      await waitFor(() => {
        expect(forceAbortMock).toHaveBeenCalledTimes(1);
      });
      expect(undoneEvents).toEqual([]);
    } finally {
      window.removeEventListener(EXTERNAL_AGENT_BATCH_UNDONE_EVENT, onUndone as EventListener);
    }
  });

  it('guards config generation busy state across close/reopen and closes force-abort confirm modal when forceAbortLease rejects', async () => {
    let resolveFirstGenerate!: (snippet: GeneratedClientConfigSnippet) => void;
    let resolveSecondGenerate!: (snippet: GeneratedClientConfigSnippet) => void;
    const generateConfigMock = vi
      .fn()
      .mockImplementationOnce(
        () => new Promise<GeneratedClientConfigSnippet>((resolve) => {
          resolveFirstGenerate = resolve;
        }),
      )
      .mockImplementationOnce(
        () => new Promise<GeneratedClientConfigSnippet>((resolve) => {
          resolveSecondGenerate = resolve;
        }),
      );
    const forceAbortMock = vi.fn().mockRejectedValueOnce(new Error('abort failed'));
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn(async () => undefined) },
    });
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        externalAgentGenerateClientConfig: generateConfigMock,
        externalAgentForceAbortLease: forceAbortMock,
      },
    });

    const initialStatus = createStatus({
      leaseState: createLeaseState({
        mode: 'active_write_lease',
        batchId: 'b-active',
        clientId: 'claude',
        clientDisplayName: 'Claude',
      }),
    });

    const { rerender } = render(
      <ExternalAgentHubModal open onClose={vi.fn()} initialTab="clients" initialStatus={initialStatus} />,
    );

    const claudeGenBtn = screen.getByRole('button', { name: 'Claude 生成并复制配置' });
    fireEvent.click(claudeGenBtn);
    expect(claudeGenBtn).toBeDisabled();

    // Close and immediately reopen while first generate is still pending
    rerender(
      <ExternalAgentHubModal open={false} onClose={vi.fn()} initialTab="clients" initialStatus={initialStatus} />,
    );
    rerender(
      <ExternalAgentHubModal open onClose={vi.fn()} initialTab="clients" initialStatus={initialStatus} />,
    );

    const claudeGenBtn2 = screen.getByRole('button', { name: 'Claude 生成并复制配置' });
    expect(claudeGenBtn2).not.toBeDisabled();
    fireEvent.click(claudeGenBtn2);
    expect(claudeGenBtn2).toBeDisabled();

    // Resolving the stale first request must NOT clear the active second request's busy flag
    await act(async () => {
      resolveFirstGenerate({
        clientId: 'claude',
        displayName: 'Claude Desktop',
        scope: 'write_r2_trusted_snapshot',
        group: 'all',
        format: 'json',
        fileName: 'claude_desktop_config.json',
        targetPathHint: '~/claude_desktop_config.json',
        content: '{"stale":true}',
        commandPreview: 'node bin/lm.mjs',
        notes: [],
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(claudeGenBtn2).toBeDisabled();
    expect(screen.queryByText('{"stale":true}')).toBeNull();

    // Resolving the second request finishes cleanly
    await act(async () => {
      resolveSecondGenerate({
        clientId: 'claude',
        displayName: 'Claude Desktop',
        scope: 'write_r2_trusted_snapshot',
        group: 'all',
        format: 'json',
        fileName: 'claude_desktop_config.json',
        targetPathHint: '~/claude_desktop_config.json',
        content: '{"fresh":true}',
        commandPreview: 'node bin/lm.mjs',
        notes: [],
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(claudeGenBtn2).not.toBeDisabled();
    });

    // Switch to spectator tab and trigger force-abort rejection -> confirm modal closes and shows error alert
    fireEvent.click(screen.getByRole('tab', { name: '实时观战' }));
    fireEvent.click(await screen.findByRole('button', { name: '强制收回并还原' }));
    const confirmModal = await screen.findByTestId('external-agent-force-abort-modal');
    fireEvent.click(within(confirmModal).getByTestId('external-agent-force-abort-confirm'));
    await waitFor(() => {
      expect(screen.queryByTestId('external-agent-force-abort-modal')).toBeNull();
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });
  });

  it('toggles per-client allowExport switch via DSSwitch, persists allowExport, and rolls back on failure', async () => {
    const updatePolicyMock = vi
      .fn()
      .mockResolvedValueOnce({
        ...createPolicies().claude,
        allowExport: true,
        updatedAt: '2026-12-25T10:00:00.000Z',
      })
      .mockRejectedValueOnce(new Error('保存失败'));

    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        externalAgentGetStatus: vi.fn(async () => createStatus()),
        externalAgentListAuditBatches: vi.fn(async () => createBatches()),
        externalAgentUpdateClientPolicy: updatePolicyMock,
      },
    });

    render(<ExternalAgentHubModal open onClose={vi.fn()} />);

    const claudeExportSwitch = await screen.findByRole('switch', {
      name: 'Claude 允许导出总结图开关',
    });
    const workbuddyExportSwitch = screen.getByRole('switch', {
      name: 'WorkBuddy 允许导出总结图开关',
    });

    // Default off, and disabled client disables export switch too
    expect(claudeExportSwitch).toHaveAttribute('aria-checked', 'false');
    expect(workbuddyExportSwitch).toBeDisabled();
    expect(screen.getAllByText('仅写入受管导出目录，不锁定桌面端').length).toBeGreaterThanOrEqual(1);

    // Toggle on -> calls updatePolicy with { allowExport: true }
    fireEvent.click(claudeExportSwitch);
    await waitFor(() => {
      expect(updatePolicyMock).toHaveBeenCalledWith('claude', { allowExport: true });
      expect(claudeExportSwitch).toHaveAttribute('aria-checked', 'true');
    });

    // Toggle off fails -> rolls back to true and shows alert
    fireEvent.click(claudeExportSwitch);
    await waitFor(() => {
      expect(updatePolicyMock).toHaveBeenCalledWith('claude', { allowExport: false });
      expect(claudeExportSwitch).toHaveAttribute('aria-checked', 'true');
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });
  });

  it('UI-03 & UI-06: prevents stale status fetch from clobbering newer live lease push in HubModal/StatusPanel and renders Chinese dirty source labels', async () => {
    let hubLeaseListener: ((state: ExternalAgentLeaseState) => void) | undefined;
    let hubUpdatedListener: (() => void) | undefined;
    let resolveRefreshStatus!: (value: ExternalBridgeStatusSnapshot) => void;

    const getStatusMock = vi
      .fn()
      .mockResolvedValueOnce(createStatus())
      .mockImplementationOnce(
        () =>
          new Promise<ExternalBridgeStatusSnapshot>((resolve) => {
            resolveRefreshStatus = resolve;
          }),
      );

    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        externalAgentGetStatus: getStatusMock,
        externalAgentListAuditBatches: vi.fn(async () => []),
        externalAgentSubscribeLeaseState: vi.fn((cb: (state: ExternalAgentLeaseState) => void) => {
          hubLeaseListener = cb;
          return () => undefined;
        }),
        externalAgentSubscribeHubUpdated: vi.fn((cb: () => void) => {
          hubUpdatedListener = cb;
          return () => undefined;
        }),
      },
    });

    const { unmount } = render(<ExternalAgentHubModal open onClose={vi.fn()} initialTab="spectator" />);
    const panel = await screen.findByRole('tabpanel', { name: '实时观战' });
    expect(await within(panel).findByText('空闲就绪')).toBeInTheDocument();

    // Start a hub refresh while prev status is already non-null, push newer active_write_lease mid-flight
    act(() => {
      hubUpdatedListener?.();
    });
    act(() => {
      hubLeaseListener?.(
        createLeaseState({
          mode: 'active_write_lease',
          clientId: 'codex',
          clientDisplayName: 'OpenAI Codex',
          dirtySourceIds: ['notes-editor', 'settings-center'],
        }),
      );
    });
    await act(async () => {
      resolveRefreshStatus(createStatus({ leaseState: createLeaseState({ mode: 'idle' }) }));
      await Promise.resolve();
    });

    expect(within(panel).getByText('只读观战中')).toBeInTheDocument();
    expect(within(panel).getByText('本地笔记、设置中心')).toBeInTheDocument();
    expect(within(panel).queryByText('notes-editor')).not.toBeInTheDocument();
    unmount();

    // StatusPanel: same monotonic push sequence check during refresh
    let panelLeaseListener: ((state: ExternalAgentLeaseState) => void) | undefined;
    let panelHubListener: (() => void) | undefined;
    let resolvePanelRefresh!: (value: ExternalBridgeStatusSnapshot) => void;
    const panelGetStatus = vi
      .fn()
      .mockResolvedValueOnce(createStatus())
      .mockImplementationOnce(
        () =>
          new Promise<ExternalBridgeStatusSnapshot>((resolve) => {
            resolvePanelRefresh = resolve;
          }),
      );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        externalAgentGetStatus: panelGetStatus,
        externalAgentSubscribeLeaseState: vi.fn((cb: (state: ExternalAgentLeaseState) => void) => {
          panelLeaseListener = cb;
          return () => undefined;
        }),
        externalAgentSubscribeHubUpdated: vi.fn((cb: () => void) => {
          panelHubListener = cb;
          return () => undefined;
        }),
      },
    });
    render(<ExternalAgentStatusPanel />);
    await waitFor(() => expect(panelGetStatus).toHaveBeenCalledTimes(1));

    act(() => {
      panelHubListener?.();
    });
    act(() => {
      panelLeaseListener?.(createLeaseState({ mode: 'active_write_lease', clientId: 'claude' }));
    });
    await act(async () => {
      resolvePanelRefresh(createStatus({ leaseState: createLeaseState({ mode: 'idle' }) }));
      await Promise.resolve();
    });
    expect(screen.getByText('只读观战中')).toBeInTheDocument();
  });

  it('UI-07: closes force-abort modal on thrown error and rolls back optimistic policy updates even when modal closed mid-flight', async () => {
    const forceAbortMock = vi.fn().mockRejectedValueOnce(new Error('强制收回超时'));
    let rejectToggle!: (err: Error) => void;
    const updatePolicyMock = vi.fn(
      () =>
        new Promise<BridgeClientPolicy>((_resolve, reject) => {
          rejectToggle = reject;
        }),
    );
    let resolveReopenStatus!: (value: ExternalBridgeStatusSnapshot) => void;
    const getStatusMock = vi
      .fn()
      .mockResolvedValueOnce(
        createStatus({
          leaseState: createLeaseState({ mode: 'active_write_lease', batchId: 'b-abort', clientId: 'codex' }),
        }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<ExternalBridgeStatusSnapshot>((resolve) => {
            resolveReopenStatus = resolve;
          }),
      );

    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        externalAgentGetStatus: getStatusMock,
        externalAgentListAuditBatches: vi.fn(async () => []),
        externalAgentForceAbortLease: forceAbortMock,
        externalAgentUpdateClientPolicy: updatePolicyMock,
      },
    });

    const { rerender } = render(<ExternalAgentHubModal open onClose={vi.fn()} initialTab="spectator" />);
    fireEvent.click(await screen.findByRole('button', { name: '强制收回并还原' }));
    const abortModal = await screen.findByTestId('external-agent-force-abort-modal');
    fireEvent.click(within(abortModal).getByTestId('external-agent-force-abort-confirm'));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('强制收回超时');
      const closedOrClosing = screen.queryByTestId('external-agent-force-abort-modal');
      expect(!closedOrClosing || closedOrClosing.classList.contains('paper-modal__shell--closing')).toBe(true);
    });

    // Toggle client policy, close modal before reject, reject while closed, reopen while reload still pending
    fireEvent.click(screen.getByRole('tab', { name: '客户端权限' }));
    const claudeSwitch = await screen.findByRole('switch', { name: 'Claude 启用开关' });
    expect(claudeSwitch).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(claudeSwitch);
    expect(claudeSwitch).toHaveAttribute('aria-checked', 'false');

    rerender(<ExternalAgentHubModal open={false} onClose={vi.fn()} initialTab="clients" />);
    await act(async () => {
      rejectToggle(new Error('网络失败'));
      await Promise.resolve();
      await Promise.resolve();
    });

    rerender(<ExternalAgentHubModal open onClose={vi.fn()} initialTab="clients" />);
    // While reopen getStatus is still pending, rolled-back policy state MUST already be true (not stale false)
    const reopenedClaudeSwitch = await screen.findByRole('switch', { name: 'Claude 启用开关' });
    expect(reopenedClaudeSwitch).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await act(async () => {
      resolveReopenStatus(createStatus());
      await Promise.resolve();
    });
  });

  it('omits allowExport=false for default stdio generation while still surfacing scope ceiling and explicit legacy export ceilings', async () => {
    const policies = createPolicies();
    policies.claude = { ...policies.claude, enabled: true, scope: 'read', allowExport: false };
    policies.antigravity = {
      ...policies.antigravity,
      enabled: true,
      scope: 'write_r2_trusted_snapshot',
      allowExport: true,
    };

    const generateConfigMock = vi.fn(
      async ({ clientId, scopePreset, allowExport }): Promise<GeneratedClientConfigSnippet> => ({
        clientId,
        displayName: clientId,
        scope: scopePreset ?? 'read',
        ...(allowExport !== undefined ? { allowExport } : {}),
        group: 'all',
        format: 'json',
        fileName: 'config.json',
        targetPathHint: '~/.config/mcp.json',
        content: `{"client":"${clientId}","scope":"${scopePreset}"}`,
        terminalCommand: clientId === 'claude' ? 'claude mcp add lifemanager -- node bin/lm.mjs' : undefined,
      }),
    );

    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn(async () => undefined) },
    });
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        externalAgentGetStatus: vi.fn(async () => createStatus({ clientPolicies: policies })),
        externalAgentListAuditBatches: vi.fn(async () => []),
        externalAgentGenerateClientConfig: generateConfigMock,
      },
    });

    render(<ExternalAgentHubModal open onClose={vi.fn()} initialTab="clients" />);
    await screen.findByText('Claude (Desktop / Code / Cowork)');

    fireEvent.click(screen.getByRole('button', { name: 'Claude 生成并复制配置' }));
    await waitFor(() => {
      expect(generateConfigMock).toHaveBeenCalledWith(
        expect.objectContaining({ clientId: 'claude', scopePreset: 'read', transport: 'stdio' }),
      );
    });
    expect(generateConfigMock.mock.calls[0]?.[0]).not.toHaveProperty('allowExport');
    expect(screen.getByText('权限上限提示：此配置已将写入上限固定为「只读」，导图权限未在配置中写死，可在上方实时开关；调高写入权限需重新生成并替换配置。')).toBeInTheDocument();
    expect(screen.getByText('导图开关实时生效')).toBeInTheDocument();
    expect(screen.getByText('claude mcp add lifemanager -- node bin/lm.mjs')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Antigravity 生成并复制配置' }));
    await waitFor(() => {
      expect(generateConfigMock).toHaveBeenCalledWith(
        expect.objectContaining({
          clientId: 'antigravity',
          scopePreset: 'write_r2_trusted_snapshot',
          transport: 'stdio',
        }),
      );
    });
    expect(screen.getByText('权限上限提示：写入范围已放开为可信快照写，导图权限未在配置中写死，后续可直接在上方实时开关权限，无需重新生成配置。')).toBeInTheDocument();
  });

  it('supports client detection, preview confirmation install modal, and one-click diagnostics panel', async () => {
    const detectClientsMock = vi.fn(async () => [
      {
        targetId: 'claude_code' as const,
        clientId: 'claude' as const,
        displayName: 'Claude Code',
        shortName: 'Claude Code',
        format: 'json' as const,
        configPath: 'C:\\mock\\.claude.json',
        configDir: 'C:\\mock',
        configExists: true,
        dirExists: true,
        installed: true,
        status: 'not_configured' as const,
        statusLabel: '未配置',
        statusDetail: '已找到配置文件，但尚未写入青竹接入配置',
      },
      {
        targetId: 'claude_desktop' as const,
        clientId: 'claude' as const,
        displayName: 'Claude Desktop',
        shortName: 'Claude Desktop',
        format: 'json' as const,
        configPath: 'C:\\mock\\AppData\\Roaming\\Claude\\claude_desktop_config.json',
        configDir: 'C:\\mock\\AppData\\Roaming\\Claude',
        configExists: false,
        dirExists: false,
        installed: false,
        status: 'not_installed' as const,
        statusLabel: '未检测到',
        statusDetail: '暂未检测到客户端',
      },
    ]);
    const previewInstallMock = vi.fn(async () => ({
      targetId: 'claude_code' as const,
      clientId: 'claude' as const,
      displayName: 'Claude Code',
      shortName: 'Claude Code',
      format: 'json' as const,
      configPath: 'C:\\mock\\.claude.json',
      configDir: 'C:\\mock',
      configExists: true,
      action: 'merge' as const,
      actionSummary: '保留现有配置并安全合并写入青竹接入项',
      backupHint: '写入前会自动将原文件备份为 .claude.json.bak-时间戳',
      scope: 'write_r2_trusted_snapshot' as const,
      runtimeMode: 'electron_node' as const,
      runtimeDetail: '使用青竹自带运行时，无需另外安装 Node.js',
      snippetContent: '{"mcpServers":{"lifemanager":{}}}',
      mergedPreview: '{"mcpServers":{"lifemanager":{}}}',
      commandPreview: 'Qingzhu.exe lm.mjs mcp-stdio',
      willAutoEnableClient: false,
      notes: [],
      canApply: true,
    }));
    const installConfigMock = vi.fn(async () => ({
      ok: true,
      targetId: 'claude_code' as const,
      clientId: 'claude' as const,
      configPath: 'C:\\mock\\.claude.json',
      backupPath: 'C:\\mock\\.claude.json.bak-20261230-150000',
      action: 'merge' as const,
      enabledClient: false,
      message: '已成功写入 Claude Code 配置',
    }));
    const runDiagnosticsMock = vi.fn(async () => ({
      checkedAt: '2026-12-30T15:00:00.000Z',
      ok: true,
      overallStatus: 'pass' as const,
      checks: [
        { id: 'runtime' as const, label: '运行环境', status: 'pass' as const, summary: '青竹自带运行时就绪' },
        { id: 'cli_bundle' as const, label: '命令行入口', status: 'pass' as const, summary: '入口文件存在' },
        { id: 'bridge_health' as const, label: '本地桥接服务', status: 'pass' as const, summary: '在线（127.0.0.1:43120）' },
        { id: 'mcp_handshake' as const, label: '外部连接握手', status: 'pass' as const, summary: '握手正常，共可用 20 个只读/受控工具' },
        { id: 'client_configs' as const, label: '客户端配置', status: 'pass' as const, summary: '已就绪 1 个客户端配置' },
      ],
      runtime: {
        mode: 'electron_node' as const,
        command: 'Qingzhu.exe',
        env: { ELECTRON_RUN_AS_NODE: '1' },
        cliEntryPath: 'bin/lm.mjs',
        cliEntryExists: true,
        executableExists: true,
        detail: 'ok',
      },
      targets: [],
    }));

    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        externalAgentGetStatus: vi.fn(async () => createStatus()),
        externalAgentListAuditBatches: vi.fn(async () => []),
        externalAgentDetectClients: detectClientsMock,
        externalAgentPreviewClientInstall: previewInstallMock,
        externalAgentInstallClientConfig: installConfigMock,
        externalAgentRunDiagnostics: runDiagnosticsMock,
      },
    });

    render(<ExternalAgentHubModal open onClose={vi.fn()} initialTab="clients" />);
    expect(await screen.findByTestId('external-agent-target-claude_code')).toBeInTheDocument();
    expect(screen.getByTestId('external-agent-target-claude_desktop')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('external-agent-install-btn-claude_code'));
    const confirmModal = await screen.findByTestId('external-agent-install-confirm-modal');
    expect(confirmModal).toHaveTextContent('C:\\mock\\.claude.json');
    expect(confirmModal).toHaveTextContent('使用青竹自带运行时');
    expect(installConfigMock).not.toHaveBeenCalled();

    fireEvent.click(within(confirmModal).getByTestId('external-agent-install-confirm-btn'));
    await waitFor(() => {
      expect(installConfigMock).toHaveBeenCalledWith('claude_code', {
        scopePreset: 'write_r2_trusted_snapshot',
      });
    });

    fireEvent.click(screen.getByTestId('external-agent-run-diagnostics-btn'));
    const diagPanel = await screen.findByTestId('external-agent-diagnostics-panel');
    expect(diagPanel).toHaveTextContent('外部连接握手');
    expect(diagPanel).toHaveTextContent('握手正常，共可用 20 个只读/受控工具');
  });

  it('syncs dirty state before Hub audit undo and shows server conflict reason in modal', async () => {
    const reportDirtySpy = vi.fn(async () => undefined);
    const undoBatchSpy = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        batchId: 'batch-001',
        conflict: true,
        errorCode: 'POST_BATCH_CONFLICT',
        errorMessage: '检测到「本地笔记」存在尚未保存的本地修改，继续撤销将覆盖未保存草稿。',
      })
      .mockResolvedValueOnce({
        ok: true,
        batchId: 'batch-001',
      });

    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        externalAgentGetStatus: vi.fn(async () => createStatus()),
        externalAgentListAuditBatches: vi.fn(async () => createBatches()),
        externalAgentReportDirtyState: reportDirtySpy,
        externalAgentUndoBatch: undoBatchSpy,
      },
    });

    render(<ExternalAgentHubModal open onClose={vi.fn()} initialTab="audit" />);
    const undoButtons = await screen.findAllByRole('button', { name: '一键整批撤销' });
    fireEvent.click(undoButtons[0]);

    const modal = await screen.findByTestId('external-agent-force-undo-modal');
    expect(reportDirtySpy).toHaveBeenCalledTimes(1);
    expect(modal).toHaveTextContent('检测到「本地笔记」存在尚未保存的本地修改');

    fireEvent.click(within(modal).getByTestId('external-agent-force-undo-confirm'));
    await waitFor(() => {
      expect(undoBatchSpy).toHaveBeenLastCalledWith('batch-001', { force: true });
    });
  });
});
