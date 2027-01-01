import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../shared/settings';
import {
  FOCUS_LOCK_MAX_RULES,
  createInactiveFocusLockSnapshot,
  type FocusLockEarlyExitEntry,
  type FocusLockSnapshot,
} from '../../shared/focusLockTypes';
import type { AppSettings, AppSettingsPatch } from '../../types';
import { FocusLockSettingsGroup } from './FocusLockSettingsGroup';
import type { SettingsSearchMatchState } from './settingsSearch';

const alwaysMatchSearch: SettingsSearchMatchState = {
  query: '',
  isSearching: false,
  matchedItemIds: new Set(),
  matchedGroups: new Set(),
  matchedSections: new Set(['focus']),
  totalMatches: 0,
  matchesSection: () => true,
  matchesGroup: () => true,
  matchesItem: () => true,
};

const buildSettings = (lockOverrides: Partial<NonNullable<AppSettings['focus']['lock']>> = {}): AppSettings => ({
  ...DEFAULT_SETTINGS,
  focus: {
    ...DEFAULT_SETTINGS.focus,
    lock: {
      ...DEFAULT_SETTINGS.focus.lock!,
      ...lockOverrides,
    },
  },
});

describe('FocusLockSettingsGroup', () => {
  const originalElectronAPI = (window as { electronAPI?: Window['electronAPI'] }).electronAPI;

  afterEach(() => {
    if (originalElectronAPI === undefined) {
      delete (window as { electronAPI?: Window['electronAPI'] }).electronAPI;
    } else {
      (window as { electronAPI?: Window['electronAPI'] }).electronAPI = originalElectronAPI;
    }
    vi.restoreAllMocks();
  });

  it('支持黑/白名单、保留学习例外路径大小写、仅提交变更子字段并拒绝系统关键进程', () => {
    const committed: AppSettingsPatch[] = [];
    const onCommit = vi.fn((patch: AppSettingsPatch | null) => {
      if (patch) committed.push(patch);
    });

    const { rerender } = render(
      <FocusLockSettingsGroup
        settings={buildSettings()}
        search={alwaysMatchSearch}
        onCommit={onCommit}
      />,
    );

    // 1. 黑名单模式下添加系统关键进程 explorer.exe -> 拒绝并提示不允许拦截
    fireEvent.change(screen.getByTestId('focus-lock-app-input'), {
      target: { value: 'explorer.exe' },
    });
    fireEvent.click(screen.getByTestId('focus-lock-app-add-btn'));
    expect(screen.getByTestId('focus-lock-feedback').textContent).toContain('不允许拦截');
    expect(onCommit).not.toHaveBeenCalled();

    // 2. 添加普通软件规则 WeChat.exe -> 仅提交 appRules 子字段
    fireEvent.change(screen.getByTestId('focus-lock-app-input'), {
      target: { value: 'WeChat.exe' },
    });
    fireEvent.click(screen.getByTestId('focus-lock-app-add-btn'));
    expect(committed.at(-1)?.focus?.lock).toEqual({
      appRules: [expect.objectContaining({ name: 'WeChat.exe', enabled: true })],
    });

    // 3. 添加网站规则与学习例外路径（对齐 #18：保留路径大小写 BV1xx）
    fireEvent.change(screen.getByTestId('focus-lock-site-input'), {
      target: { value: 'https://www.bilibili.com/' },
    });
    fireEvent.click(screen.getByTestId('focus-lock-site-add-btn'));
    expect(committed.at(-1)?.focus?.lock).toEqual({
      siteRules: [expect.objectContaining({ pattern: 'bilibili.com', enabled: true })],
    });

    fireEvent.change(screen.getByTestId('focus-lock-exception-input'), {
      target: { value: 'bilibili.com/video/BV1xx' },
    });
    fireEvent.click(screen.getByTestId('focus-lock-exception-add-btn'));
    expect(committed.at(-1)?.focus?.lock).toEqual({
      siteAllowExceptions: [
        expect.objectContaining({ pattern: 'bilibili.com/video/BV1xx', enabled: true }),
      ],
    });

    // 4. 切换紧急解锁方式到轻门槛（长按 5s）-> 仅提交 emergencyUnlockMode
    fireEvent.click(screen.getByText('轻门槛（长按 5s）'));
    expect(committed.at(-1)?.focus?.lock).toEqual({ emergencyUnlockMode: 'hold_5s' });

    // 5. 切换桌面软件名单模式为白名单
    fireEvent.click(screen.getAllByText('白名单（仅放行以下）')[0]);
    expect(committed.at(-1)?.focus?.lock).toEqual({ appListMode: 'whitelist' });

    // 6. 渲染已有规则后验证预设“已添加”态与删除
    rerender(
      <FocusLockSettingsGroup
        settings={buildSettings({
          cooldownSeconds: 90,
          holdSeconds: 8,
          appRules: [{ id: 'app:wechat', name: 'WeChat.exe', label: '微信（旧版）', enabled: true }],
          siteRules: [{ id: 'site:bilibili.com', pattern: 'bilibili.com', label: 'B 站', enabled: true }],
        })}
        search={alwaysMatchSearch}
        onCommit={onCommit}
      />,
    );

    // 单选文案动态跟随自定义秒数
    expect(screen.getByText('严格冷静（90s + 原因）')).toBeInTheDocument();
    expect(screen.getByText('轻门槛（长按 8s）')).toBeInTheDocument();
    // 预设按钮展示已添加态
    expect(screen.getByRole('button', { name: '微信（旧版） · 已添加' })).toBeDisabled();

    fireEvent.click(screen.getByLabelText('删除软件规则 微信（旧版）'));
    expect(committed.at(-1)?.focus?.lock).toEqual({ appRules: [] });
  });

  it('展示配对码明文切换与本地端口、最近提前解锁记录，并在空白名单与 200 条上限时明确提示', async () => {
    const onCommit = vi.fn();
    let lockListener: ((snap: FocusLockSnapshot) => void) | null = null;

    const sampleLogs: FocusLockEarlyExitEntry[] = [
      {
        id: 'exit-1',
        exitedAtIso: '2026-12-27T09:30:00.000Z',
        mode: 'offscreen',
        method: 'cooldown_reason',
        reason: '临时接到导师电话讨论论文修改进度',
        focusedSeconds: 1260,
        selectionLabel: '完成毕业论文初稿',
      },
    ];

    (window as { electronAPI?: unknown }).electronAPI = {
      focusLockGetExtensionPairing: vi.fn(async () => ({
        token: 'LM-PAIR-9876543210',
        port: 47831,
        preferredPorts: [47831, 47832],
        connected: false,
        extensionStatus: {
          connected: false,
          lastHeartbeatAtMs: null,
          bridgePort: 47831,
        },
      })),
      focusLockSubscribe: vi.fn((cb: (snap: FocusLockSnapshot) => void) => {
        lockListener = cb;
        return () => {
          lockListener = null;
        };
      }),
      focusLockGetEarlyExitLogs: vi.fn(async () => sampleLogs),
    };

    const { rerender } = render(
      <FocusLockSettingsGroup
        settings={buildSettings({
          appListMode: 'whitelist',
          appRules: [],
          siteListMode: 'whitelist',
          siteRules: [],
        })}
        search={alwaysMatchSearch}
        onCommit={onCommit}
      />,
    );

    // 1. 空白名单提示条
    expect(screen.getByTestId('focus-lock-app-empty-whitelist-hint')).toHaveTextContent('当前名单为空，暂不拦截');
    expect(screen.getByTestId('focus-lock-site-empty-whitelist-hint')).toHaveTextContent('当前名单为空，暂不拦截');

    // 白名单模式下系统进程使用中性放行提示
    fireEvent.change(screen.getByTestId('focus-lock-app-input'), {
      target: { value: 'explorer.exe' },
    });
    fireEvent.click(screen.getByTestId('focus-lock-app-add-btn'));
    expect(screen.getByTestId('focus-lock-feedback').textContent).toContain('自动永久放行');

    // 2. 配对码明文切换与端口展示
    await waitFor(() => {
      expect(screen.getByTestId('focus-lock-bridge-port')).toHaveTextContent('127.0.0.1:47831');
    });
    const tokenInput = screen.getByTestId('focus-lock-token-input') as HTMLInputElement;
    expect(tokenInput.value).not.toContain('LM-PAIR-9876543210');

    fireEvent.click(screen.getByTestId('focus-lock-toggle-token-btn'));
    expect(tokenInput.value).toBe('LM-PAIR-9876543210');

    // 订阅推送连接状态更新
    act(() => {
      lockListener?.({
        ...createInactiveFocusLockSnapshot(),
        extensionStatus: {
          connected: true,
          lastHeartbeatAtMs: Date.now(),
          extensionVersion: '1.2.0',
          incognitoAllowed: false,
          bridgePort: 47831,
        },
        seq: 2,
      });
    });
    expect(screen.getByText(/已连接 · v1\.2\.0/)).toBeInTheDocument();

    // 3. 最近提前解锁记录展示（蓝图体验 1）
    const exitSection = screen.getByTestId('focus-lock-early-exit-section');
    expect(exitSection.textContent).toContain('最近提前解锁记录（1 / 50 条）');
    expect(screen.getByTestId('focus-lock-early-exit-list').textContent).toContain('临时接到导师电话讨论论文修改进度');
    expect(screen.getByTestId('focus-lock-early-exit-list').textContent).toContain('已专注 21 分钟');

    // 4. 达到 200 条上限时明确提示并拒绝静默截断
    const fullAppRules = Array.from({ length: FOCUS_LOCK_MAX_RULES }, (_, i) => ({
      id: `app:tool-${i}`,
      name: `tool-${i}.exe`,
      enabled: true,
    }));
    rerender(
      <FocusLockSettingsGroup
        settings={buildSettings({ appRules: fullAppRules })}
        search={alwaysMatchSearch}
        onCommit={onCommit}
      />,
    );

    fireEvent.change(screen.getByTestId('focus-lock-app-input'), {
      target: { value: 'overflow-app.exe' },
    });
    fireEvent.click(screen.getByTestId('focus-lock-app-add-btn'));
    expect(screen.getByTestId('focus-lock-feedback').textContent).toContain(`最多 ${FOCUS_LOCK_MAX_RULES} 条`);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('LM-063: rejects unparseable URLs and overlong app/site rules, and counts only valid rules for empty whitelist warning', () => {
    const onCommit = vi.fn();
    render(
      <FocusLockSettingsGroup
        settings={buildSettings({
          siteListMode: 'whitelist',
          siteRules: [
            { id: 'site:bad', pattern: 'user:pass@bilibili.com', enabled: true },
          ],
        })}
        search={alwaysMatchSearch}
        onCommit={onCommit}
      />,
    );

    expect(screen.getByTestId('focus-lock-site-empty-whitelist-hint')).toBeInTheDocument();

    for (const invalid of ['http://user:pass@bilibili.com', 'bilibili.com.', 'bilibili.com:99999', `https://example.com/${'a'.repeat(260)}`]) {
      fireEvent.change(screen.getByTestId('focus-lock-site-input'), { target: { value: invalid } });
      fireEvent.click(screen.getByTestId('focus-lock-site-add-btn'));
      expect(onCommit).not.toHaveBeenCalled();
    }

    fireEvent.change(screen.getByTestId('focus-lock-app-input'), { target: { value: `${'a'.repeat(129)}.exe` } });
    fireEvent.click(screen.getByTestId('focus-lock-app-add-btn'));
    expect(screen.getByTestId('focus-lock-feedback').textContent).toContain('128');
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('ignores Enter during IME composition on rule inputs and falls back safely when copying pairing token', async () => {
    const onCommit = vi.fn();
    const originalClipboardDesc = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const originalExecCommandDesc = Object.getOwnPropertyDescriptor(document, 'execCommand');
    const execCommandSpy = vi.fn(() => true);

    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: vi.fn(async () => {
          throw new Error('clipboard denied');
        }),
      },
    });
    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      value: execCommandSpy,
    });
    (window as { electronAPI?: unknown }).electronAPI = {
      focusLockGetExtensionPairing: vi.fn(async () => ({
        token: 'LM-PAIR-FALLBACK-TOKEN',
        port: 47831,
        preferredPorts: [47831],
        connected: false,
        extensionStatus: {
          connected: false,
          lastHeartbeatAtMs: null,
          bridgePort: 47831,
        },
      })),
    };

    try {
      render(
        <FocusLockSettingsGroup
          settings={buildSettings()}
          search={alwaysMatchSearch}
          onCommit={onCommit}
        />,
      );

      const appInput = screen.getByTestId('focus-lock-app-input');
      const siteInput = screen.getByTestId('focus-lock-site-input');
      const exceptionInput = screen.getByTestId('focus-lock-exception-input');

      fireEvent.change(appInput, { target: { value: 'WeChat.exe' } });
      fireEvent.keyDown(appInput, { key: 'Enter', keyCode: 229 });
      fireEvent.change(siteInput, { target: { value: 'bilibili.com' } });
      fireEvent.keyDown(siteInput, { key: 'Enter', keyCode: 229 });
      fireEvent.change(exceptionInput, { target: { value: 'bilibili.com/video/BV1xx' } });
      fireEvent.keyDown(exceptionInput, { key: 'Enter', keyCode: 229 });

      expect(onCommit).not.toHaveBeenCalled();

      // Normal Enter submits cleanly
      fireEvent.keyDown(appInput, { key: 'Enter', keyCode: 13 });
      expect(onCommit).toHaveBeenCalledTimes(1);

      // Copy token falls back to execCommand via copyTextSafely when navigator.clipboard rejects
      const copyBtn = await screen.findByTestId('focus-lock-copy-token-btn');
      await waitFor(() => expect(copyBtn).not.toBeDisabled());
      fireEvent.click(copyBtn);

      await waitFor(() => {
        expect(execCommandSpy).toHaveBeenCalledWith('copy');
        expect(screen.getByTestId('focus-lock-feedback').textContent).toContain('已复制浏览器伴侣插件配对码');
      });
    } finally {
      if (originalClipboardDesc) {
        Object.defineProperty(navigator, 'clipboard', originalClipboardDesc);
      } else {
        delete (navigator as unknown as { clipboard?: unknown }).clipboard;
      }
      if (originalExecCommandDesc) {
        Object.defineProperty(document, 'execCommand', originalExecCommandDesc);
      } else {
        delete (document as unknown as { execCommand?: unknown }).execCommand;
      }
    }
  });

  it('guards handleRotateToken against concurrent double-clicks while rotation is in-flight', async () => {
    let resolveRotate!: (info: import('../../shared/focusLockTypes').FocusLockExtensionPairingInfo) => void;
    const rotateMock = vi.fn(
      () => new Promise<import('../../shared/focusLockTypes').FocusLockExtensionPairingInfo>((resolve) => {
        resolveRotate = resolve;
      }),
    );

    (window as { electronAPI?: unknown }).electronAPI = {
      focusLockGetExtensionPairing: vi.fn(async () => ({
        token: 'LM-PAIR-OLD',
        port: 47831,
        preferredPorts: [47831],
        connected: false,
        extensionStatus: {
          connected: false,
          lastHeartbeatAtMs: null,
          bridgePort: 47831,
        },
      })),
      focusLockRotateExtensionToken: rotateMock,
    };

    render(
      <FocusLockSettingsGroup
        settings={buildSettings()}
        search={alwaysMatchSearch}
        onCommit={vi.fn()}
      />,
    );

    const rotateBtn = await screen.findByTestId('focus-lock-rotate-token-btn');
    fireEvent.click(rotateBtn);
    fireEvent.click(rotateBtn);
    expect(rotateMock).toHaveBeenCalledTimes(1);
    expect(rotateBtn).toBeDisabled();

    await act(async () => {
      resolveRotate({
        token: 'LM-PAIR-NEW',
        port: 47831,
        preferredPorts: [47831],
        connected: false,
        extensionStatus: {
          connected: false,
          lastHeartbeatAtMs: null,
          bridgePort: 47831,
        },
      });
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(rotateBtn).not.toBeDisabled();
      expect(screen.getByTestId('focus-lock-feedback')).toHaveTextContent('已重置配对码');
    });
  });

  it('guards pairing rotation against stale initial getPairing, deduplicates extension export clicks, and resets transient state on resetSessionToken change', async () => {
    let resolveInitialPairing!: (info: {
      token: string;
      port: number;
      preferredPorts: number[];
      connected: boolean;
      extensionStatus: { connected: boolean; lastHeartbeatAtMs: number | null; bridgePort: number };
    }) => void;
    let resolveExport!: (res: { ok: boolean; exportedDir?: string }) => void;

    const exportMock = vi.fn(
      () => new Promise<{ ok: boolean; exportedDir?: string }>((resolve) => {
        resolveExport = resolve;
      }),
    );

    window.electronAPI = {
      focusLockGetExtensionPairing: vi.fn(
        () => new Promise<{
          token: string;
          port: number;
          preferredPorts: number[];
          connected: boolean;
          extensionStatus: { connected: boolean; lastHeartbeatAtMs: number | null; bridgePort: number };
        }>((resolve) => {
          resolveInitialPairing = resolve;
        }),
      ),
      focusLockRotateExtensionToken: vi.fn(async () => ({
        token: 'LM-PAIR-ROTATED',
        port: 47831,
        preferredPorts: [47831],
        connected: false,
        extensionStatus: {
          connected: false,
          lastHeartbeatAtMs: null,
          bridgePort: 47831,
        },
      })),
      focusLockExportExtension: exportMock,
    } as unknown as typeof window.electronAPI;

    const { rerender } = render(
      <FocusLockSettingsGroup
        settings={buildSettings()}
        search={alwaysMatchSearch}
        resetSessionToken={1}
        onCommit={vi.fn()}
      />,
    );

    // Rotate before initial pairing resolves
    fireEvent.click(screen.getByTestId('focus-lock-rotate-token-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('focus-lock-feedback')).toHaveTextContent('已重置配对码');
    });

    // Reveal token -> should be the rotated token and expose aria-pressed state
    const toggleTokenBtn = screen.getByTestId('focus-lock-toggle-token-btn');
    expect(toggleTokenBtn).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(toggleTokenBtn);
    expect(toggleTokenBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('focus-lock-token-input')).toHaveValue('LM-PAIR-ROTATED');

    // Now resolve the slower initial pairing -> must NOT overwrite rotated token
    await act(async () => {
      resolveInitialPairing({
        token: 'LM-PAIR-STALE',
        port: 47831,
        preferredPorts: [47831],
        connected: false,
        extensionStatus: {
          connected: false,
          lastHeartbeatAtMs: null,
          bridgePort: 47831,
        },
      });
      await Promise.resolve();
    });
    expect(screen.getByTestId('focus-lock-token-input')).toHaveValue('LM-PAIR-ROTATED');

    // Double-clicking export button only invokes IPC once and disables the button while exporting
    const exportBtn = screen.getByTestId('focus-lock-export-ext-btn');
    fireEvent.click(exportBtn);
    fireEvent.click(exportBtn);
    expect(exportMock).toHaveBeenCalledTimes(1);
    expect(exportBtn).toBeDisabled();

    await act(async () => {
      resolveExport({ ok: true, exportedDir: 'D:\\Ext' });
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(exportBtn).not.toBeDisabled();
    });

    // Incrementing resetSessionToken hides plaintext token and clears draft inputs & feedback
    fireEvent.change(screen.getByTestId('focus-lock-app-input'), { target: { value: 'Discord.exe' } });
    rerender(
      <FocusLockSettingsGroup
        settings={buildSettings()}
        search={alwaysMatchSearch}
        resetSessionToken={2}
        onCommit={vi.fn()}
      />,
    );
    expect(screen.getByTestId('focus-lock-token-input')).toHaveValue('••••••••••••••••');
    expect(screen.getByTestId('focus-lock-app-input')).toHaveValue('');
    expect(screen.queryByTestId('focus-lock-feedback')).toBeNull();
  });
});
