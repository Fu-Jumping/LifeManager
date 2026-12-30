import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../services/db';
import type {
  ExternalAgentLeaseState,
  ExternalBridgeStatusSnapshot,
  ExternalClientId,
  ExternalWriteReceipt,
} from '../../shared/externalAgentTypes';
import type { DBData } from '../../types';
import { ExternalAgentHubModal } from '../settings/ExternalAgentHubModal';
import { ExternalAgentStatusPanel } from '../settings/ExternalAgentStatusPanel';
import { computeSettingsSearchState } from '../settings/settingsSearch';
import UserOptionsDataTab from '../settings/UserOptionsDataTab';
import { SpectatorModeBanner } from '../SpectatorModeBanner';
import UserOptionsModalContent from '../UserOptionsModalContent';

const createIdleLeaseState = (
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

const createMinimalDbData = (overrides: Partial<DBData> = {}): DBData => ({
  tasks: [],
  taskOccurrences: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [],
  countdowns: [],
  journals: {},
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  dietFavorites: [],
  waterRecords: [],
  reflectionLetters: [],
  aiMemoryCards: [],
  aiChatSessions: [],
  aiChatMessages: [],
  aiActionProposals: [],
  aiActionExecutions: [],
  aiAssistantProfiles: [],
  aiExternalToolConfigs: [],
  ...overrides,
});

describe('Wave 3 Batch 3A — Settings & Spectator UI Components', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    delete (window as { electronAPI?: unknown }).electronAPI;
  });

  describe('AUD-213: UserOptionsDataTab copy & UserOptionsModalContent journal count consistency', () => {
    it('renders zip copy only when useNativeImport is true and json-only copy when false', () => {
      const baseProps = {
        settings: DEFAULT_SETTINGS,
        dataCounts: { tasks: 1, habits: 2, journals: 3, focusLogs: 4 },
        search: computeSettingsSearchState(''),
        onSelectExportPath: vi.fn(),
        onResetExportPath: vi.fn(),
        onExport: vi.fn(),
        onPickAndImport: vi.fn(),
        onImport: vi.fn(),
        onClearData: vi.fn(),
      };

      const { rerender } = render(<UserOptionsDataTab {...baseProps} useNativeImport />);
      expect(
        screen.getByText(
          '支持完整备份包（.zip）或 JSON 文件；恢复前会自动保留一份本机应急备份',
        ),
      ).toBeInTheDocument();

      rerender(<UserOptionsDataTab {...baseProps} useNativeImport={false} />);
      expect(
        screen.getByText('仅支持 JSON 备份文件；导入会直接覆盖当前数据，建议先导出备份'),
      ).toBeInTheDocument();
      expect(
        screen.queryByText(
          '支持完整备份包（.zip）或 JSON 文件；恢复前会自动保留一份本机应急备份',
        ),
      ).toBeNull();
    });

    it('counts visible journals matching countVisibleJournals (non-empty or showInLibrary === true)', async () => {
      const snapshot = createMinimalDbData({
        journals: {
          '2026-06-10': { date: '2026-06-10', lifeLog: '有内容的日记', showInLibrary: false },
          '2026-06-11': { date: '2026-06-11', lifeLog: '   ', showInLibrary: true },
          '2026-06-12': { date: '2026-06-12', lifeLog: '   ', showInLibrary: false },
          '2026-06-13': { date: '2026-06-13', lifeLog: '' },
        },
      });

      (window as { electronAPI?: unknown }).electronAPI = {
        dbRead: vi.fn().mockResolvedValue(snapshot),
        getAppVersion: vi.fn().mockResolvedValue('2.3.0'),
      };

      render(
        <AntdApp>
          <UserOptionsModalContent
            visible
            onClose={vi.fn()}
            initialTab="data"
          />
        </AntdApp>,
      );

      await waitFor(() => {
        expect(
          screen.getByText('任务 0 项 · 习惯 0 项 · 日记 2 篇 · 专注 0 条'),
        ).toBeInTheDocument();
      });
    });
  });

  describe('AUD-217: ExternalAgentStatusPanel, ExternalAgentHubModal & SpectatorModeBanner', () => {
    it('displays fallback absolute-path warning in ExternalAgentStatusPanel when config generator IPC is absent', () => {
      render(<ExternalAgentStatusPanel forceExpand />);
      expect(
        screen.getByText(
          '桌面端配置生成接口不可用，当前展示为参考模板（使用前请将 bin/lm.mjs 替换为实际绝对路径）',
        ),
      ).toBeInTheDocument();
    });

    it('computes deferredCount using deferredFocusItems length and displays dirtySourceIds in ExternalAgentHubModal spectator tab', () => {
      const clientPolicies = (
        ['antigravity', 'codex', 'claude', 'workbuddy', 'zcode'] as ExternalClientId[]
      ).reduce(
        (acc, clientId) => {
          acc[clientId] = {
            clientId,
            enabled: true,
            scope: 'write_r2_trusted_snapshot',
            updatedAt: '2026-06-14T00:00:00.000Z',
          };
          return acc;
        },
        {} as ExternalBridgeStatusSnapshot['clientPolicies'],
      );

      const status: ExternalBridgeStatusSnapshot = {
        running: true,
        mode: 'gui',
        host: '127.0.0.1',
        port: 43120,
        protocolVersion: '2025-11-25',
        startedAt: '2026-06-14T00:00:00.000Z',
        idleTimeoutMs: 300_000,
        clientPolicies,
        recentBatches: [],
        leaseState: createIdleLeaseState({
          deferredFocusCount: 0,
          deferredFocusItems: [
            {
              id: 'df-1',
              enqueuedAt: '2026-06-14T10:00:00.000Z',
              focusLog: {
                date: '2026-06-14',
                duration: 25,
                startTime: '09:35',
                endTime: '10:00',
                tag: '阅读',
              },
              summary: '阅读延后专注',
            },
          ],
          dirtySourceIds: ['journal-editor', 'task-form'],
        }),
      };

      render(
        <ExternalAgentHubModal
          open
          onClose={vi.fn()}
          initialTab="spectator"
          initialStatus={status}
          initialBatches={[]}
        />,
      );

      expect(screen.getByText('待入库专注 1 条')).toBeInTheDocument();
      expect(screen.getByText('1 条')).toBeInTheDocument();
      expect(screen.getByText('阻塞写入的未保存草稿')).toBeInTheDocument();
      expect(screen.getByText('journal-editor、task-form')).toBeInTheDocument();
    });

    it('clears pendingForceUndoBatchId when lease leaves idle and dismisses banner when direct undo succeeds without callback', async () => {
      const receipt: ExternalWriteReceipt = {
        batchId: 'batch-1',
        clientId: 'codex',
        clientDisplayName: 'OpenAI Codex',
        actionSummary: '写入测试任务',
        mutatedCount: 1,
        completedAt: '2026-06-14T10:00:00.000Z',
      };

      const externalAgentUndoBatch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          batchId: 'batch-1',
          conflict: true,
          errorCode: 'POST_BATCH_CONFLICT',
        })
        .mockResolvedValueOnce({
          ok: true,
          batchId: 'batch-1',
        });

      (window as { electronAPI?: unknown }).electronAPI = {
        externalAgentUndoBatch,
      };

      const { rerender } = render(
        <SpectatorModeBanner
          leaseState={createIdleLeaseState()}
          recentReceipt={receipt}
        />,
      );

      // 1. Trigger POST_BATCH_CONFLICT -> force-undo modal opens
      fireEvent.click(screen.getByTestId('spectator-banner-undo-receipt'));
      await waitFor(() => {
        expect(screen.getByTestId('spectator-banner-force-undo-modal')).toBeInTheDocument();
      });

      // 2. Lease leaves idle -> pendingForceUndoBatchId resets; returning to idle keeps modal closed
      rerender(
        <SpectatorModeBanner
          leaseState={createIdleLeaseState({
            mode: 'active_write_lease',
            leaseId: 'lease-2',
            batchId: 'batch-2',
            clientId: 'codex',
          })}
          recentReceipt={receipt}
        />,
      );
      rerender(
        <SpectatorModeBanner
          leaseState={createIdleLeaseState()}
          recentReceipt={receipt}
        />,
      );
      // UI-01: PaperModal now plays its exit animation cleanly instead of abruptly unmounting mid-close
      await waitFor(() => {
        expect(screen.queryByTestId('spectator-banner-force-undo-modal')).toBeNull();
      });

      // 3. Direct undo succeeds without onDismissRecentReceipt -> banner dismisses itself
      fireEvent.click(screen.getByTestId('spectator-banner-undo-receipt'));
      await waitFor(() => {
        expect(screen.queryByTestId('spectator-mode-banner')).toBeNull();
      });
    });
  });
});
