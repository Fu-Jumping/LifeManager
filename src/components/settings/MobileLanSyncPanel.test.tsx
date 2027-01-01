import '@testing-library/jest-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import dayjs from 'dayjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ElectronAPI,
  MobileLanSyncStatusSnapshot,
} from '../../types/electronApi';
import { MobileLanSyncPanel } from './MobileLanSyncPanel';
import {
  computeSettingsSearchState,
  normalizeUserOptionsTab,
} from './settingsSearch';

vi.mock('./clipboardUtils', () => ({
  copyTextSafely: vi.fn(async () => undefined),
  tryCopyTextSafely: vi.fn(async () => true),
}));

import { copyTextSafely } from './clipboardUtils';

const PAIR_QR_PAYLOAD =
  'qingzhu-sync://pair?host=http%3A%2F%2F192.168.1.24%3A54321&code=482910&deviceId=desktop-1234&deviceName=%E9%9D%92%E7%AB%B9%E7%94%B5%E8%84%91&v=1';

const createStoppedStatus = (
  overrides: Partial<MobileLanSyncStatusSnapshot> = {},
): MobileLanSyncStatusSnapshot => ({
  running: false,
  host: null,
  port: null,
  hostUrl: null,
  deviceId: 'desktop-1234',
  deviceName: '青竹电脑',
  allowApiKeyTransfer: false,
  hasDesktopAiApiKey: true,
  pairing: null,
  pairedDevices: [],
  lastReceipt: null,
  error: null,
  ...overrides,
});

const createRunningStatus = (
  overrides: Partial<MobileLanSyncStatusSnapshot> = {},
): MobileLanSyncStatusSnapshot => ({
  running: true,
  host: '192.168.1.24',
  port: 54321,
  hostUrl: 'http://192.168.1.24:54321',
  deviceId: 'desktop-1234',
  deviceName: '青竹电脑',
  allowApiKeyTransfer: false,
  hasDesktopAiApiKey: true,
  pairing: {
    hostUrl: 'http://192.168.1.24:54321',
    pairingCode: '482910',
    qrPayload: PAIR_QR_PAYLOAD,
    deviceId: 'desktop-1234',
    deviceName: '青竹电脑',
    createdAt: new Date(Date.now() - 10_000).toISOString(),
    expiresAt: new Date(Date.now() + 270_000).toISOString(),
    allowApiKeyTransfer: false,
    apiKeyTransferred: false,
    failedAttempts: 0,
    locked: false,
  },
  pairedDevices: [],
  lastReceipt: null,
  error: null,
  ...overrides,
});

describe('MobileLanSyncPanel', () => {
  const originalElectronAPI = window.electronAPI;
  const allSearch = computeSettingsSearchState('');

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    window.electronAPI = originalElectronAPI;
  });

  const setupMockApi = (overrides: Partial<ElectronAPI> = {}) => {
    let statusListener: ((status: MobileLanSyncStatusSnapshot) => void) | null = null;
    const unsubscribe = vi.fn();

    const api = {
      mobileSyncGetStatus: vi.fn(async () => createStoppedStatus()),
      mobileSyncStart: vi.fn(async () => createRunningStatus()),
      mobileSyncStop: vi.fn(async () => createStoppedStatus()),
      mobileSyncRefreshPairing: vi.fn(async () =>
        createRunningStatus({
          pairing: {
            ...createRunningStatus().pairing!,
            pairingCode: '915204',
            qrPayload: PAIR_QR_PAYLOAD.replace('482910', '915204'),
          },
        }),
      ),
      mobileSyncSetAllowApiKey: vi.fn(async (allow: boolean) =>
        createStoppedStatus({ allowApiKeyTransfer: allow }),
      ),
      mobileSyncRevokeSessions: vi.fn(async () =>
        createRunningStatus({ pairedDevices: [], lastReceipt: null }),
      ),
      mobileSyncSubscribeStatus: vi.fn((listener) => {
        statusListener = listener;
        return unsubscribe;
      }),
      ...overrides,
    };

    window.electronAPI = api as unknown as ElectronAPI;

    return {
      api,
      unsubscribe,
      emitStatus: (next: MobileLanSyncStatusSnapshot) => {
        act(() => {
          statusListener?.(next);
        });
      },
    };
  };

  it('renders stopped state, starts sync, renders vector SVG QR, pairing code, and LAN URL, and stops cleanly', async () => {
    const { api } = setupMockApi();

    render(<MobileLanSyncPanel search={allSearch} />);

    await waitFor(() => {
      expect(api.mobileSyncGetStatus).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByText('未开启')).toBeInTheDocument();
    expect(screen.queryByTestId('mobile-sync-pairing-panel')).not.toBeInTheDocument();

    const toggle = screen.getByTestId('mobile-sync-toggle-switch');
    expect(toggle).toHaveAttribute('aria-checked', 'false');

    fireEvent.click(toggle);

    await waitFor(() => {
      expect(api.mobileSyncStart).toHaveBeenCalledWith({ allowApiKeyTransfer: false });
      expect(screen.getByText('运行中')).toBeInTheDocument();
    });

    const qrSvg = screen.getByRole('img', { name: '手机同步配对二维码' });
    expect(qrSvg.tagName.toLowerCase()).toBe('svg');
    const pathEl = qrSvg.querySelector('path');
    expect(pathEl).not.toBeNull();
    expect(pathEl?.getAttribute('d')).toMatch(/^M\d+/);
    expect(pathEl?.getAttribute('fill')).toBe('#1B1C1A');
    const bgRect = qrSvg.querySelector('rect');
    expect(bgRect?.getAttribute('fill')).toBe('#FFFFFF');

    expect(screen.getByTestId('mobile-sync-pairing-code')).toHaveTextContent('482 910');
    expect(screen.getByTestId('mobile-sync-host-url')).toHaveTextContent('http://192.168.1.24:54321');
    expect(screen.getByTestId('mobile-sync-pairing-expiry')).toHaveTextContent(/后过期/);

    fireEvent.click(toggle);
    await waitFor(() => {
      expect(api.mobileSyncStop).toHaveBeenCalledTimes(1);
      expect(screen.getByText('未开启')).toBeInTheDocument();
    });
    expect(screen.queryByTestId('mobile-sync-pairing-panel')).not.toBeInTheDocument();
  });

  it('copies pairing code and LAN URL, clears copy badge on pairing refresh, and refreshes code', async () => {
    const { api } = setupMockApi();

    render(
      <MobileLanSyncPanel
        search={allSearch}
        initialStatus={createRunningStatus()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '复制配对码' }));
    await waitFor(() => {
      expect(copyTextSafely).toHaveBeenCalledWith('482910');
      expect(screen.getByRole('button', { name: '已复制' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '刷新配对码' }));
    await waitFor(() => {
      expect(api.mobileSyncRefreshPairing).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('mobile-sync-pairing-code')).toHaveTextContent('915 204');
    });
    // 刷新配对码后旧“已复制”提示应立即重置
    expect(screen.getByRole('button', { name: '复制配对码' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '复制地址' }));
    await waitFor(() => {
      expect(copyTextSafely).toHaveBeenCalledWith('http://192.168.1.24:54321');
    });
  });

  it('toggles allow desktop AI API key (defaults false) and shows hint when desktop key missing', async () => {
    const { api } = setupMockApi({
      mobileSyncSetAllowApiKey: vi.fn(async (allow: boolean) =>
        createStoppedStatus({
          allowApiKeyTransfer: allow,
          hasDesktopAiApiKey: false,
        }),
      ),
    });

    render(
      <MobileLanSyncPanel
        search={allSearch}
        initialStatus={createStoppedStatus({ hasDesktopAiApiKey: false })}
      />,
    );

    expect(screen.getByText(/桌面端尚未保存 AI 密钥/)).toBeInTheDocument();
    const apiKeySwitch = screen.getByTestId('mobile-sync-allow-apikey-switch');
    expect(apiKeySwitch).toHaveAttribute('aria-checked', 'false');

    fireEvent.click(apiKeySwitch);
    await waitFor(() => {
      expect(api.mobileSyncSetAllowApiKey).toHaveBeenCalledWith(true);
      expect(apiKeySwitch).toHaveAttribute('aria-checked', 'true');
    });
  });

  it('reacts to live status push updates (paired devices, delta/notes receipts), clears stale actionError, and revokes sessions', async () => {
    const { api, emitStatus } = setupMockApi({
      mobileSyncRefreshPairing: vi.fn(async () => {
        throw new Error('ECONNRESET');
      }),
    });
    const deltaAt = '2026-12-28T06:22:00.000Z';
    const notesAt = '2026-12-28T06:25:00.000Z';

    render(
      <MobileLanSyncPanel
        search={allSearch}
        initialStatus={createRunningStatus()}
      />,
    );

    expect(screen.queryByTestId('mobile-sync-devices-row')).not.toBeInTheDocument();

    // 先制造一次操作错误，验证实时推送会清除陈旧 actionError
    fireEvent.click(screen.getByRole('button', { name: '刷新配对码' }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });

    emitStatus(
      createRunningStatus({
        pairedDevices: [
          {
            mobileDeviceId: 'ios-1',
            mobileDeviceName: 'iPhone 15',
            pairedAt: deltaAt,
            lastUsedAt: deltaAt,
            expiresAt: '2027-01-28T06:22:00.000Z',
          },
        ],
        lastReceipt: {
          kind: 'delta',
          mobileDeviceId: 'ios-1',
          mobileDeviceName: 'iPhone 15',
          at: deltaAt,
          appliedCount: 3,
          pulledCount: 5,
        },
      }),
    );

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('已配对设备（1）')).toBeInTheDocument();
    expect(screen.getByText('iPhone 15')).toBeInTheDocument();
    expect(screen.getByTestId('mobile-sync-last-receipt')).toHaveTextContent(
      `最近同步：iPhone 15 · 写入 3 条，拉取 5 条 · ${dayjs(deltaAt).format('HH:mm')}`,
    );

    emitStatus(
      createRunningStatus({
        pairedDevices: [
          {
            mobileDeviceId: 'android-1',
            mobileDeviceName: 'Android',
            pairedAt: notesAt,
            lastUsedAt: notesAt,
            expiresAt: '2027-01-28T06:25:00.000Z',
          },
        ],
        lastReceipt: {
          kind: 'notes',
          mobileDeviceId: 'android-1',
          mobileDeviceName: 'Android',
          at: notesAt,
          notesSynced: 2,
        },
      }),
    );

    expect(screen.getByTestId('mobile-sync-last-receipt')).toHaveTextContent(
      `最近同步：Android · 笔记 2 篇 · ${dayjs(notesAt).format('HH:mm')}`,
    );

    fireEvent.click(screen.getByRole('button', { name: '断开设备' }));
    await waitFor(() => {
      expect(api.mobileSyncRevokeSessions).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByTestId('mobile-sync-devices-row')).not.toBeInTheDocument();
  });

  it('shows single locked/expired status readout with dimmed inactive digits and handles running-without-pairing fallback', async () => {
    const { api } = setupMockApi();

    const lockedStatus = createRunningStatus({
      pairing: {
        ...createRunningStatus().pairing!,
        locked: true,
        failedAttempts: 5,
      },
      error: '当前未连接到可用局域网',
    });

    const { rerender } = render(
      <MobileLanSyncPanel search={allSearch} initialStatus={lockedStatus} />,
    );

    expect(screen.getAllByText('尝试次数过多已锁定')).toHaveLength(1);
    expect(screen.getByTestId('mobile-sync-pairing-code')).toHaveClass('is-inactive');
    expect(screen.getByRole('button', { name: '复制配对码' })).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('当前未连接到可用局域网');

    // 已过期态（单一状态读数 + 置灰配对码）
    const expiredStatus = createRunningStatus({
      pairing: {
        ...createRunningStatus().pairing!,
        expiresAt: new Date(Date.now() - 5_000).toISOString(),
      },
    });
    rerender(<MobileLanSyncPanel search={allSearch} initialStatus={expiredStatus} />);

    expect(screen.getAllByText('已过期')).toHaveLength(1);
    expect(screen.getByTestId('mobile-sync-pairing-code')).toHaveClass('is-inactive');
    expect(screen.getByRole('button', { name: '复制配对码' })).toBeDisabled();

    // 超 287 字节（长中文设备名编码）自动回退到 ECC L 仍可渲染二维码
    const longPayload = `${PAIR_QR_PAYLOAD}&note=${'a'.repeat(180)}`;
    expect(new TextEncoder().encode(longPayload).length).toBeGreaterThan(287);
    rerender(
      <MobileLanSyncPanel
        search={allSearch}
        initialStatus={createRunningStatus({
          pairing: {
            ...createRunningStatus().pairing!,
            qrPayload: longPayload,
          },
        })}
      />,
    );
    expect(screen.getByRole('img', { name: '手机同步配对二维码' })).toBeInTheDocument();

    // 运行中但 pairing 为 null 时展示地址与“生成配对码”恢复入口
    rerender(
      <MobileLanSyncPanel
        search={allSearch}
        initialStatus={createRunningStatus({ pairing: null })}
      />,
    );
    expect(screen.getByTestId('mobile-sync-pairing-empty')).toBeInTheDocument();
    expect(screen.getByTestId('mobile-sync-host-url')).toHaveTextContent('http://192.168.1.24:54321');
    fireEvent.click(screen.getByRole('button', { name: '生成配对码' }));
    await waitFor(() => {
      expect(api.mobileSyncRefreshPairing).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('mobile-sync-pairing-code')).toHaveTextContent('915 204');
    });
  });

  it('integrates with settingsSearch (including wifi without hyphen) under data section', () => {
    for (const query of ['手机', 'Wi-Fi', 'wifi', '配对码', '二维码', '已配对']) {
      const state = computeSettingsSearchState(query);
      expect(state.matchesSection('data')).toBe(true);
      expect(state.matchesGroup('data-mobile-sync')).toBe(true);
      expect(state.matchesItem('data-mobile-sync-toggle')).toBe(true);
    }

    const keySearch = computeSettingsSearchState('AI 密钥 手机');
    expect(keySearch.matchesGroup('data-mobile-sync')).toBe(true);
    expect(keySearch.matchesItem('data-mobile-sync-apikey')).toBe(true);

    expect(normalizeUserOptionsTab('data')).toBe('data');
  });

  it('re-fetches mobileSyncGetStatus on statusRefreshKey change and visible false -> true transitions to refresh hasDesktopAiApiKey', async () => {
    const mobileSyncGetStatus = vi
      .fn<() => Promise<MobileLanSyncStatusSnapshot>>()
      .mockResolvedValueOnce(createStoppedStatus({ hasDesktopAiApiKey: false }))
      .mockResolvedValueOnce(createStoppedStatus({ hasDesktopAiApiKey: true }))
      .mockResolvedValueOnce(createStoppedStatus({ hasDesktopAiApiKey: false }));

    setupMockApi({ mobileSyncGetStatus });

    const { rerender } = render(
      <MobileLanSyncPanel
        search={allSearch}
        visible
        statusRefreshKey="false:0:openai"
      />,
    );

    await waitFor(() => {
      expect(mobileSyncGetStatus).toHaveBeenCalledTimes(1);
      expect(screen.getByText(/桌面端尚未保存 AI 密钥/)).toBeInTheDocument();
    });

    // AI tab saves a key -> statusRefreshKey changes -> re-fetches and removes missing-key notice
    rerender(
      <MobileLanSyncPanel
        search={allSearch}
        visible
        statusRefreshKey="true:1:openai"
      />,
    );

    await waitFor(() => {
      expect(mobileSyncGetStatus).toHaveBeenCalledTimes(2);
      expect(screen.queryByText(/桌面端尚未保存 AI 密钥/)).not.toBeInTheDocument();
    });

    // Modal hidden -> refreshKey changes while hidden must not trigger fetch
    rerender(
      <MobileLanSyncPanel
        search={allSearch}
        visible={false}
        statusRefreshKey="false:2:anthropic"
      />,
    );
    expect(mobileSyncGetStatus).toHaveBeenCalledTimes(2);

    // Modal reopened (visible false -> true) -> re-fetches and restores missing-key notice
    rerender(
      <MobileLanSyncPanel
        search={allSearch}
        visible
        statusRefreshKey="false:2:anthropic"
      />,
    );

    await waitFor(() => {
      expect(mobileSyncGetStatus).toHaveBeenCalledTimes(3);
      expect(screen.getByText(/桌面端尚未保存 AI 密钥/)).toBeInTheDocument();
    });
  });

  it('stops countdown interval at expiry and skips scheduling for invalid expiresAt or hidden modal', () => {
    vi.useFakeTimers();
    const setIntervalSpy = vi.spyOn(window, 'setInterval');
    try {
      const baseNow = new Date('2026-12-28T10:00:00.000Z').getTime();
      vi.setSystemTime(baseNow);
      setupMockApi();

      const expiringStatus = createRunningStatus({
        pairing: {
          ...createRunningStatus().pairing!,
          createdAt: new Date(baseNow - 10_000).toISOString(),
          expiresAt: new Date(baseNow + 2_000).toISOString(),
        },
      });

      const { rerender } = render(
        <MobileLanSyncPanel
          search={allSearch}
          visible
          initialStatus={expiringStatus}
        />,
      );

      expect(screen.getByTestId('mobile-sync-pairing-expiry')).toHaveTextContent('2 秒后过期');
      expect(vi.getTimerCount()).toBe(1);
      expect(setIntervalSpy).toHaveBeenCalledTimes(1);

      act(() => {
        vi.advanceTimersByTime(1_000);
      });
      expect(screen.getByTestId('mobile-sync-pairing-expiry')).toHaveTextContent('1 秒后过期');
      expect(vi.getTimerCount()).toBe(1);

      act(() => {
        vi.advanceTimersByTime(1_000);
      });
      expect(screen.getByTestId('mobile-sync-pairing-expiry')).toHaveTextContent('已过期');
      expect(vi.getTimerCount()).toBe(0);

      // Advancing further after expiry keeps timer count at 0
      act(() => {
        vi.advanceTimersByTime(5_000);
      });
      expect(vi.getTimerCount()).toBe(0);
      expect(setIntervalSpy).toHaveBeenCalledTimes(1);

      // Invalid expiresAt must not schedule an interval
      const invalidExpiryStatus = createRunningStatus({
        pairing: {
          ...createRunningStatus().pairing!,
          expiresAt: 'not-a-valid-date',
        },
      });
      rerender(
        <MobileLanSyncPanel
          search={allSearch}
          visible
          initialStatus={invalidExpiryStatus}
        />,
      );
      expect(screen.getByTestId('mobile-sync-pairing-expiry')).toHaveTextContent('已过期');
      expect(vi.getTimerCount()).toBe(0);
      expect(setIntervalSpy).toHaveBeenCalledTimes(1);

      // Hidden modal (visible={false}) must not schedule an interval even with valid future expiresAt
      const futureStatus = createRunningStatus({
        pairing: {
          ...createRunningStatus().pairing!,
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        },
      });
      rerender(
        <MobileLanSyncPanel
          search={allSearch}
          visible={false}
          initialStatus={futureStatus}
        />,
      );
      expect(vi.getTimerCount()).toBe(0);
      expect(setIntervalSpy).toHaveBeenCalledTimes(1);

      // Showing modal starts countdown; hiding modal cleans it up
      rerender(
        <MobileLanSyncPanel
          search={allSearch}
          visible
          initialStatus={futureStatus}
        />,
      );
      expect(vi.getTimerCount()).toBe(1);
      expect(setIntervalSpy).toHaveBeenCalledTimes(2);

      rerender(
        <MobileLanSyncPanel
          search={allSearch}
          visible={false}
          initialStatus={futureStatus}
        />,
      );
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      setIntervalSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it('does not swallow mutation error banner when a background status push arrives while refresh fails', async () => {
    let rejectRefresh!: (error: Error) => void;
    const refreshPromise = new Promise<MobileLanSyncStatusSnapshot>((_resolve, reject) => {
      rejectRefresh = reject;
    });

    const { emitStatus } = setupMockApi({
      mobileSyncRefreshPairing: vi.fn(() => refreshPromise),
    });

    render(
      <MobileLanSyncPanel
        search={allSearch}
        initialStatus={createRunningStatus()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '刷新配对码' }));

    // Background status push arrives before refresh rejects
    emitStatus(
      createRunningStatus({
        pairedDevices: [
          {
            mobileDeviceId: 'ios-2',
            mobileDeviceName: 'iPhone 16',
            pairedAt: '2026-12-28T08:00:00.000Z',
            lastUsedAt: '2026-12-28T08:00:00.000Z',
            expiresAt: '2027-01-28T08:00:00.000Z',
          },
        ],
      }),
    );
    expect(screen.getByText('已配对设备（1）')).toBeInTheDocument();

    act(() => {
      rejectRefresh(new Error('刷新配对码请求超时'));
    });

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });
    expect(screen.getByRole('alert')).toHaveTextContent('刷新配对码请求超时');
  });

  it('calls mobileSyncStart(undefined) when toggling ON before initial mobileSyncGetStatus resolves', async () => {
    let resolveInitialStatus!: (snapshot: MobileLanSyncStatusSnapshot) => void;
    const pendingInitialStatus = new Promise<MobileLanSyncStatusSnapshot>((resolve) => {
      resolveInitialStatus = resolve;
    });

    const { api } = setupMockApi({
      mobileSyncGetStatus: vi.fn(() => pendingInitialStatus),
      mobileSyncStart: vi.fn(async () => createRunningStatus({ allowApiKeyTransfer: true })),
    });

    render(<MobileLanSyncPanel search={allSearch} />);

    expect(api.mobileSyncGetStatus).toHaveBeenCalledTimes(1);

    const toggle = screen.getByTestId('mobile-sync-toggle-switch');
    fireEvent.click(toggle);

    await waitFor(() => {
      expect(api.mobileSyncStart).toHaveBeenCalledTimes(1);
      expect(api.mobileSyncStart).toHaveBeenCalledWith(undefined);
      expect(screen.getByText('运行中')).toBeInTheDocument();
    });

    // Late resolution of initial status must not overwrite newer start snapshot
    act(() => {
      resolveInitialStatus(createStoppedStatus({ allowApiKeyTransfer: false }));
    });
    await waitFor(() => {
      expect(screen.getByText('运行中')).toBeInTheDocument();
      expect(screen.getByTestId('mobile-sync-allow-apikey-switch')).toHaveAttribute('aria-checked', 'true');
    });
  });

  it('defers statusRefreshKey fetch while a mutation is in flight, executes immediately after settlement, and preserves mutation actionError', async () => {
    let rejectRefresh!: (error: Error) => void;
    const refreshPromise = new Promise<MobileLanSyncStatusSnapshot>((_resolve, reject) => {
      rejectRefresh = reject;
    });
    let resolveToggleApiKey!: (snapshot: MobileLanSyncStatusSnapshot) => void;
    const toggleApiKeyPromise = new Promise<MobileLanSyncStatusSnapshot>((resolve) => {
      resolveToggleApiKey = resolve;
    });

    const mobileSyncGetStatus = vi
      .fn<() => Promise<MobileLanSyncStatusSnapshot>>()
      .mockResolvedValueOnce(createRunningStatus({ hasDesktopAiApiKey: true }))
      .mockResolvedValueOnce(createRunningStatus({ hasDesktopAiApiKey: false }))
      .mockResolvedValueOnce(
        createRunningStatus({ allowApiKeyTransfer: true, hasDesktopAiApiKey: true }),
      );

    setupMockApi({
      mobileSyncGetStatus,
      mobileSyncRefreshPairing: vi.fn(() => refreshPromise),
      mobileSyncSetAllowApiKey: vi.fn(() => toggleApiKeyPromise),
    });

    const { rerender } = render(
      <MobileLanSyncPanel
        search={allSearch}
        visible
        statusRefreshKey="true:0:openai"
      />,
    );

    await waitFor(() => {
      expect(mobileSyncGetStatus).toHaveBeenCalledTimes(1);
      expect(screen.getByText('运行中')).toBeInTheDocument();
    });
    expect(screen.queryByText(/桌面端尚未保存 AI 密钥/)).not.toBeInTheDocument();

    // Start mutation, then trigger statusRefreshKey change while mutation is in flight
    fireEvent.click(screen.getByRole('button', { name: '刷新配对码' }));
    rerender(
      <MobileLanSyncPanel
        search={allSearch}
        visible
        statusRefreshKey="false:1:openai"
      />,
    );
    expect(mobileSyncGetStatus).toHaveBeenCalledTimes(1);

    // Reject mutation -> deferred fetch must run immediately AND must not clear mutation actionError
    act(() => {
      rejectRefresh(new Error('刷新配对码请求超时'));
    });

    await waitFor(() => {
      expect(mobileSyncGetStatus).toHaveBeenCalledTimes(2);
      expect(screen.getByText(/桌面端尚未保存 AI 密钥/)).toBeInTheDocument();
    });
    expect(screen.getByRole('alert')).toHaveTextContent('刷新配对码请求超时');

    // Start a succeeding mutation -> clears prior actionError; statusRefreshKey change during it also defers & runs on resolve
    fireEvent.click(screen.getByTestId('mobile-sync-allow-apikey-switch'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    rerender(
      <MobileLanSyncPanel
        search={allSearch}
        visible
        statusRefreshKey="true:2:openai"
      />,
    );
    expect(mobileSyncGetStatus).toHaveBeenCalledTimes(2);

    act(() => {
      resolveToggleApiKey(createRunningStatus({ allowApiKeyTransfer: true, hasDesktopAiApiKey: false }));
    });

    await waitFor(() => {
      expect(mobileSyncGetStatus).toHaveBeenCalledTimes(3);
      expect(screen.queryByText(/桌面端尚未保存 AI 密钥/)).not.toBeInTheDocument();
    });
    expect(screen.getByTestId('mobile-sync-allow-apikey-switch')).toHaveAttribute('aria-checked', 'true');
  });

  it('keeps existing failed-action alert when a background statusRefreshKey fetch succeeds, while fetchError clears on recovery', async () => {
    const mobileSyncGetStatus = vi
      .fn<() => Promise<MobileLanSyncStatusSnapshot>>()
      .mockRejectedValueOnce(new Error('读取状态超时'))
      .mockResolvedValueOnce(createRunningStatus({ hasDesktopAiApiKey: true }))
      .mockResolvedValueOnce(createRunningStatus({ hasDesktopAiApiKey: false }));

    setupMockApi({
      mobileSyncGetStatus,
      mobileSyncRefreshPairing: vi.fn(async () => {
        throw new Error('配对服务繁忙，请稍后重试');
      }),
    });

    const { rerender } = render(
      <MobileLanSyncPanel
        search={allSearch}
        visible
        statusRefreshKey="k1"
      />,
    );

    // Initial fetch failure surfaces fetchError alert
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('读取状态超时');
    });

    // Subsequent statusRefreshKey fetch success clears fetchError
    rerender(
      <MobileLanSyncPanel
        search={allSearch}
        visible
        statusRefreshKey="k2"
      />,
    );
    await waitFor(() => {
      expect(mobileSyncGetStatus).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    // Trigger an action failure -> role="alert" displays actionError
    fireEvent.click(screen.getByRole('button', { name: '刷新配对码' }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('配对服务繁忙，请稍后重试');
    });

    // Background statusRefreshKey fetch succeeds -> updates status without wiping actionError
    rerender(
      <MobileLanSyncPanel
        search={allSearch}
        visible
        statusRefreshKey="k3"
      />,
    );
    await waitFor(() => {
      expect(mobileSyncGetStatus).toHaveBeenCalledTimes(3);
      expect(screen.getByText(/桌面端尚未保存 AI 密钥/)).toBeInTheDocument();
    });
    expect(screen.getByRole('alert')).toHaveTextContent('配对服务繁忙，请稍后重试');
  });

  it('clears stale actionError, copy feedback, timers, and late copy updates on hide, and immediately shows 已过期 on reopen', async () => {
    vi.useFakeTimers();
    const copyMock = vi.mocked(copyTextSafely);
    try {
      const baseNow = new Date('2026-12-28T10:00:00.000Z').getTime();
      vi.setSystemTime(baseNow);

      setupMockApi({
        mobileSyncRefreshPairing: vi.fn(async () => {
          throw new Error('刷新失败测试错误');
        }),
      });

      const expiringStatus = createRunningStatus({
        pairing: {
          ...createRunningStatus().pairing!,
          createdAt: new Date(baseNow - 10_000).toISOString(),
          expiresAt: new Date(baseNow + 5_000).toISOString(),
        },
      });

      const { rerender } = render(
        <MobileLanSyncPanel
          search={allSearch}
          visible
          initialStatus={expiringStatus}
        />,
      );

      expect(screen.getByTestId('mobile-sync-pairing-expiry')).toHaveTextContent('5 秒后过期');

      // Copy host URL -> shows 已复制 + schedules copy feedback timer
      fireEvent.click(screen.getByRole('button', { name: '复制地址' }));
      await act(async () => {
        await Promise.resolve();
      });
      expect(screen.getByRole('button', { name: '已复制' })).toBeInTheDocument();

      // Trigger actionError while 已复制 is active
      fireEvent.click(screen.getByRole('button', { name: '刷新配对码' }));
      await act(async () => {
        await Promise.resolve();
      });
      expect(screen.getByRole('alert')).toHaveTextContent('刷新失败测试错误');
      expect(screen.getByRole('button', { name: '已复制' })).toBeInTheDocument();
      // 1 countdown interval + 1 copy feedback timer
      expect(vi.getTimerCount()).toBe(2);

      // Hide panel (visible: true -> false) -> resets transient error, copy badge, and cancels all timers
      rerender(
        <MobileLanSyncPanel
          search={allSearch}
          visible={false}
          initialStatus={expiringStatus}
        />,
      );
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '已复制' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: '复制地址' })).toBeInTheDocument();
      expect(vi.getTimerCount()).toBe(0);

      // Advance time while hidden so pairing expires
      act(() => {
        vi.advanceTimersByTime(10_000);
      });
      expect(vi.getTimerCount()).toBe(0);

      // Reopen panel (visible: false -> true) -> useLayoutEffect syncs nowMs synchronously so 已过期 renders immediately
      rerender(
        <MobileLanSyncPanel
          search={allSearch}
          visible
          initialStatus={expiringStatus}
        />,
      );
      expect(screen.getByTestId('mobile-sync-pairing-expiry')).toHaveTextContent('已过期');
      expect(screen.getByTestId('mobile-sync-pairing-code')).toHaveClass('is-inactive');
      expect(screen.getByRole('button', { name: '复制配对码' })).toBeDisabled();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '已复制' })).not.toBeInTheDocument();
      expect(vi.getTimerCount()).toBe(0);

      // Late copyTextSafely resolution after hide must not resurrect 已复制 or copy timer
      let resolveLateCopy!: () => void;
      copyMock.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveLateCopy = resolve;
          }),
      );
      fireEvent.click(screen.getByRole('button', { name: '复制地址' }));
      rerender(
        <MobileLanSyncPanel
          search={allSearch}
          visible={false}
          initialStatus={expiringStatus}
        />,
      );
      await act(async () => {
        resolveLateCopy();
        await Promise.resolve();
      });
      expect(screen.queryByRole('button', { name: '已复制' })).not.toBeInTheDocument();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      copyMock.mockReset();
      copyMock.mockImplementation(async () => undefined);
      vi.useRealTimers();
    }
  });

  it('does not resurrect stale mutation actionError across modal close and reopen, clears busy state, and runs deferred status refresh cleanly', async () => {
    let rejectFirstRefresh!: (error: Error) => void;
    const firstRefreshPromise = new Promise<MobileLanSyncStatusSnapshot>((_resolve, reject) => {
      rejectFirstRefresh = reject;
    });

    const refreshedAfterReopen = createRunningStatus({
      hasDesktopAiApiKey: false,
      pairing: {
        ...createRunningStatus().pairing!,
        pairingCode: '734821',
        qrPayload: PAIR_QR_PAYLOAD.replace('482910', '734821'),
      },
    });
    const secondRefreshResult = createRunningStatus({
      hasDesktopAiApiKey: false,
      pairing: {
        ...createRunningStatus().pairing!,
        pairingCode: '915204',
        qrPayload: PAIR_QR_PAYLOAD.replace('482910', '915204'),
      },
    });

    const mobileSyncGetStatus = vi
      .fn<() => Promise<MobileLanSyncStatusSnapshot>>()
      .mockResolvedValueOnce(createRunningStatus({ hasDesktopAiApiKey: true }))
      .mockResolvedValueOnce(refreshedAfterReopen);

    const mobileSyncRefreshPairing = vi
      .fn<() => Promise<MobileLanSyncStatusSnapshot>>()
      .mockReturnValueOnce(firstRefreshPromise)
      .mockResolvedValueOnce(secondRefreshResult);

    setupMockApi({
      mobileSyncGetStatus,
      mobileSyncRefreshPairing,
    });

    const { rerender } = render(
      <MobileLanSyncPanel search={allSearch} visible />,
    );

    await waitFor(() => {
      expect(mobileSyncGetStatus).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('mobile-sync-pairing-code')).toHaveTextContent('482 910');
    });

    // Start refresh mutation (pending), then close and reopen Settings modal before it settles
    fireEvent.click(screen.getByRole('button', { name: '刷新配对码' }));
    expect(mobileSyncRefreshPairing).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: '刷新配对码' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '刷新配对码' })).toHaveAttribute('aria-busy', 'true');

    rerender(<MobileLanSyncPanel search={allSearch} visible={false} />);
    expect(mobileSyncGetStatus).toHaveBeenCalledTimes(1);

    rerender(<MobileLanSyncPanel search={allSearch} visible />);
    // Reopen fetch is deferred until the in-flight mutation settles
    expect(mobileSyncGetStatus).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    // Reject the pre-close mutation after modal has reopened
    act(() => {
      rejectFirstRefresh(new Error('关闭前发起的刷新配对码失败'));
    });

    // Deferred status refresh executes and resolves cleanly
    await waitFor(() => {
      expect(mobileSyncGetStatus).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('mobile-sync-pairing-code')).toHaveTextContent('734 821');
      expect(screen.getByText(/桌面端尚未保存 AI 密钥/)).toBeInTheDocument();
    });

    // Zero stale alert banner and busy/loading state is fully cleared
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    const refreshButton = screen.getByRole('button', { name: '刷新配对码' });
    expect(refreshButton).not.toBeDisabled();
    expect(refreshButton).not.toHaveAttribute('aria-busy');
    expect(screen.getByTestId('mobile-sync-toggle-switch')).not.toBeDisabled();
    expect(screen.getByTestId('mobile-sync-allow-apikey-switch')).not.toBeDisabled();

    // Subsequent mutation after reopen still works normally
    fireEvent.click(refreshButton);
    await waitFor(() => {
      expect(mobileSyncRefreshPairing).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('mobile-sync-pairing-code')).toHaveTextContent('915 204');
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('preserves authoritative mutation success snapshot across modal hide/reopen before deferred status fetch resolves and even when deferred fetch rejects', async () => {
    let resolveFirstRefresh!: (snapshot: MobileLanSyncStatusSnapshot) => void;
    const firstRefreshPromise = new Promise<MobileLanSyncStatusSnapshot>((resolve) => {
      resolveFirstRefresh = resolve;
    });
    let rejectDeferredFetch!: (error: Error) => void;
    const deferredFetchRejectPromise = new Promise<MobileLanSyncStatusSnapshot>((_resolve, reject) => {
      rejectDeferredFetch = reject;
    });

    let resolveSecondRefresh!: (snapshot: MobileLanSyncStatusSnapshot) => void;
    const secondRefreshPromise = new Promise<MobileLanSyncStatusSnapshot>((resolve) => {
      resolveSecondRefresh = resolve;
    });
    let resolveDeferredFetchSuccess!: (snapshot: MobileLanSyncStatusSnapshot) => void;
    const deferredFetchSuccessPromise = new Promise<MobileLanSyncStatusSnapshot>((resolve) => {
      resolveDeferredFetchSuccess = resolve;
    });

    const firstMutationSnapshot = createRunningStatus({
      hasDesktopAiApiKey: true,
      pairing: {
        ...createRunningStatus().pairing!,
        pairingCode: '654321',
        qrPayload: PAIR_QR_PAYLOAD.replace('482910', '654321'),
      },
    });
    const secondMutationSnapshot = createRunningStatus({
      hasDesktopAiApiKey: true,
      pairing: {
        ...createRunningStatus().pairing!,
        pairingCode: '888999',
        qrPayload: PAIR_QR_PAYLOAD.replace('482910', '888999'),
      },
    });
    const outOfBandRefreshedSnapshot = createRunningStatus({
      hasDesktopAiApiKey: false,
      pairing: {
        ...createRunningStatus().pairing!,
        pairingCode: '888999',
        qrPayload: PAIR_QR_PAYLOAD.replace('482910', '888999'),
      },
    });

    const mobileSyncGetStatus = vi
      .fn<() => Promise<MobileLanSyncStatusSnapshot>>()
      .mockResolvedValueOnce(createRunningStatus({ hasDesktopAiApiKey: true }))
      .mockReturnValueOnce(deferredFetchRejectPromise)
      .mockReturnValueOnce(deferredFetchSuccessPromise);

    const mobileSyncRefreshPairing = vi
      .fn<() => Promise<MobileLanSyncStatusSnapshot>>()
      .mockReturnValueOnce(firstRefreshPromise)
      .mockReturnValueOnce(secondRefreshPromise);

    setupMockApi({
      mobileSyncGetStatus,
      mobileSyncRefreshPairing,
    });

    const { rerender } = render(
      <MobileLanSyncPanel search={allSearch} visible />,
    );

    await waitFor(() => {
      expect(mobileSyncGetStatus).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('mobile-sync-pairing-code')).toHaveTextContent('482 910');
    });

    // 1. Start refresh mutation -> hide modal -> reopen modal before mutation resolves
    fireEvent.click(screen.getByRole('button', { name: '刷新配对码' }));
    expect(mobileSyncRefreshPairing).toHaveBeenCalledTimes(1);

    rerender(<MobileLanSyncPanel search={allSearch} visible={false} />);
    rerender(<MobileLanSyncPanel search={allSearch} visible />);
    expect(mobileSyncGetStatus).toHaveBeenCalledTimes(1);

    // Resolve mutation while deferred mobileSyncGetStatus is still pending
    await act(async () => {
      resolveFirstRefresh(firstMutationSnapshot);
      await Promise.resolve();
    });

    // Authoritative mutation result renders immediately BEFORE deferred fetch settles
    await waitFor(() => {
      expect(screen.getByTestId('mobile-sync-pairing-code')).toHaveTextContent('654 321');
      expect(mobileSyncGetStatus).toHaveBeenCalledTimes(2);
    });
    expect(screen.getByRole('button', { name: '刷新配对码' })).not.toBeDisabled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    // Deferred status fetch rejects -> authoritative mutation snapshot survives intact
    await act(async () => {
      rejectDeferredFetch(new Error('重开刷新状态失败'));
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('重开刷新状态失败');
    });
    expect(screen.getByTestId('mobile-sync-pairing-code')).toHaveTextContent('654 321');

    // 2. Second hide/reopen mutation success -> renders immediately, then deferred fetch updates out-of-band hasDesktopAiApiKey
    fireEvent.click(screen.getByRole('button', { name: '刷新配对码' }));
    rerender(<MobileLanSyncPanel search={allSearch} visible={false} />);
    rerender(<MobileLanSyncPanel search={allSearch} visible />);

    await act(async () => {
      resolveSecondRefresh(secondMutationSnapshot);
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(screen.getByTestId('mobile-sync-pairing-code')).toHaveTextContent('888 999');
      expect(mobileSyncGetStatus).toHaveBeenCalledTimes(3);
    });
    expect(screen.queryByText(/桌面端尚未保存 AI 密钥/)).not.toBeInTheDocument();

    await act(async () => {
      resolveDeferredFetchSuccess(outOfBandRefreshedSnapshot);
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(screen.getByText(/桌面端尚未保存 AI 密钥/)).toBeInTheDocument();
    });
    expect(screen.getByTestId('mobile-sync-pairing-code')).toHaveTextContent('888 999');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('discards pre-hide read fetches across modal hide and reopen via visibilityEpoch even without a newer fetch bumping statusSeq', async () => {
    let resolvePreHideFetch!: (snapshot: MobileLanSyncStatusSnapshot) => void;
    const preHideResolvePromise = new Promise<MobileLanSyncStatusSnapshot>((resolve) => {
      resolvePreHideFetch = resolve;
    });
    let rejectPreHideFetch!: (error: Error) => void;
    const preHideRejectPromise = new Promise<MobileLanSyncStatusSnapshot>((_resolve, reject) => {
      rejectPreHideFetch = reject;
    });

    const mobileSyncGetStatus = vi
      .fn<() => Promise<MobileLanSyncStatusSnapshot>>()
      .mockResolvedValueOnce(createStoppedStatus({ hasDesktopAiApiKey: true }))
      .mockReturnValueOnce(preHideResolvePromise)
      .mockReturnValueOnce(preHideRejectPromise);

    setupMockApi({ mobileSyncGetStatus });

    const { rerender } = render(
      <MobileLanSyncPanel search={allSearch} visible statusRefreshKey="k1" />,
    );

    await waitFor(() => {
      expect(mobileSyncGetStatus).toHaveBeenCalledTimes(1);
      expect(screen.getByText('未开启')).toBeInTheDocument();
    });

    // Trigger read fetch #2, hide modal, temporarily remove getStatus so reopen does NOT bump statusSeqRef
    rerender(<MobileLanSyncPanel search={allSearch} visible statusRefreshKey="k2" />);
    expect(mobileSyncGetStatus).toHaveBeenCalledTimes(2);

    rerender(<MobileLanSyncPanel search={allSearch} visible={false} statusRefreshKey="k2" />);
    const savedGetStatus = window.electronAPI!.mobileSyncGetStatus;
    window.electronAPI = {
      ...window.electronAPI!,
      mobileSyncGetStatus: undefined,
    };
    rerender(<MobileLanSyncPanel search={allSearch} visible statusRefreshKey="k2" />);

    // Pre-hide fetch #2 resolves after reopen -> must be discarded by visibilityEpoch
    await act(async () => {
      resolvePreHideFetch(createRunningStatus());
      await Promise.resolve();
    });
    expect(screen.getByText('未开启')).toBeInTheDocument();
    expect(screen.queryByTestId('mobile-sync-pairing-panel')).not.toBeInTheDocument();

    // Restore getStatus, trigger read fetch #3, hide & reopen without bumping statusSeqRef, then reject #3
    window.electronAPI = {
      ...window.electronAPI!,
      mobileSyncGetStatus: savedGetStatus,
    };
    rerender(<MobileLanSyncPanel search={allSearch} visible statusRefreshKey="k3" />);
    expect(mobileSyncGetStatus).toHaveBeenCalledTimes(3);

    rerender(<MobileLanSyncPanel search={allSearch} visible={false} statusRefreshKey="k3" />);
    window.electronAPI = {
      ...window.electronAPI!,
      mobileSyncGetStatus: undefined,
    };
    rerender(<MobileLanSyncPanel search={allSearch} visible statusRefreshKey="k3" />);

    await act(async () => {
      rejectPreHideFetch(new Error('隐藏前发起的读取失败'));
      await Promise.resolve();
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('degrades gracefully without crashing when qrPayload exceeds 367 UTF-8 bytes while keeping pairing code visible', () => {
    setupMockApi();

    const oversizedPayload = `${PAIR_QR_PAYLOAD}&extra=${'x'.repeat(300)}`;
    expect(new TextEncoder().encode(oversizedPayload).length).toBeGreaterThan(367);

    render(
      <MobileLanSyncPanel
        search={allSearch}
        initialStatus={createRunningStatus({
          pairing: {
            ...createRunningStatus().pairing!,
            qrPayload: oversizedPayload,
          },
        })}
      />,
    );

    expect(screen.queryByRole('img', { name: '手机同步配对二维码' })).not.toBeInTheDocument();
    const panel = screen.getByTestId('mobile-sync-pairing-panel');
    expect(panel.querySelector('.mobile-sync-panel__grid--no-qr')).not.toBeNull();
    expect(screen.getByTestId('mobile-sync-pairing-code')).toHaveTextContent('482 910');
    expect(screen.getByTestId('mobile-sync-host-url')).toHaveTextContent('http://192.168.1.24:54321');
    expect(screen.getByRole('button', { name: '复制配对码' })).not.toBeDisabled();
  });
});
