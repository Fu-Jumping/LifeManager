import '@testing-library/jest-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  BridgeClientPolicy,
  ExternalAgentLeaseState,
  ExternalBridgeStatusSnapshot,
  ExternalClientId,
  GeneratedClientConfigSnippet,
} from '../../shared/externalAgentTypes';
import { ExternalAgentStatusPanel } from './ExternalAgentStatusPanel';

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

const createClientPolicies = (): Record<ExternalClientId, BridgeClientPolicy> => ({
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
    enabled: true,
    scope: 'write_r2_trusted_snapshot',
    updatedAt: '2026-12-18T08:00:00.000Z',
  },
  zcode: {
    clientId: 'zcode',
    enabled: false,
    scope: 'read',
    updatedAt: '2026-12-18T08:00:00.000Z',
  },
});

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
  clientPolicies: createClientPolicies(),
  recentBatches: [],
  recentAuditEntries: [],
  ...overrides,
});

const createSnippet = (clientId: ExternalClientId): GeneratedClientConfigSnippet => {
  if (clientId === 'codex') {
    return {
      clientId,
      displayName: 'OpenAI Codex',
      scope: 'write_r1',
      group: 'all',
      format: 'toml',
      fileName: 'config.toml',
      targetPathHint: '~/.codex/config.toml',
      content: '[mcp_servers.lifemanager]\ncommand = "node"\nargs = ["bin/lm.mjs", "mcp-stdio", "--client", "codex"]',
    };
  }
  return {
    clientId,
    displayName: clientId,
    scope: 'write_r2_trusted_snapshot',
    group: 'all',
    format: 'json',
    fileName: `${clientId}.json`,
    targetPathHint: `~/.config/${clientId}.json`,
    content: JSON.stringify(
      {
        mcpServers: {
          lifemanager: {
            command: 'node',
            args: ['bin/lm.mjs', 'mcp-stdio', '--client', clientId],
          },
        },
      },
      null,
      2,
    ),
  };
};

describe('ExternalAgentStatusPanel', () => {
  const originalElectronAPI = window.electronAPI;
  const originalClipboard = navigator.clipboard;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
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

  it('renders paper card with runtime badges across gui, headless, and stopped states without garbled Chinese', () => {
    const onOpenHub = vi.fn();
    const { container, rerender } = render(
      <ExternalAgentStatusPanel
        status={createStatus({ running: true, mode: 'gui', port: 43120 })}
        onOpenHub={onOpenHub}
      />,
    );

    const card = container.querySelector('.user-options-paper__section-card');
    expect(card).toBeInTheDocument();
    expect(screen.getByText('在线')).toBeInTheDocument();
    expect(screen.getByText(/127\.0\.0\.1:43120/)).toBeInTheDocument();
    expect(container.textContent).not.toContain('\uFFFD');

    rerender(
      <ExternalAgentStatusPanel
        status={createStatus({ running: true, mode: 'headless', port: 43121 })}
        onOpenHub={onOpenHub}
      />,
    );
    expect(screen.getByText('后台服务')).toBeInTheDocument();
    expect(screen.getByText(/127\.0\.0\.1:43121/)).toBeInTheDocument();

    rerender(
      <ExternalAgentStatusPanel
        status={createStatus({ running: false, port: null })}
        onOpenHub={onOpenHub}
      />,
    );
    expect(screen.getByText('未启动')).toBeInTheDocument();
  });

  it('switches across all 5 desktop clients, updates config preview, copies config with feedback, and opens hub', async () => {
    const generateMock = vi.fn(async ({ clientId }: { clientId: ExternalClientId }) =>
      createSnippet(clientId),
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
        externalAgentGenerateClientConfig: generateMock,
      },
    });

    const onOpenHub = vi.fn();
    render(<ExternalAgentStatusPanel onOpenHub={onOpenHub} />);

    await waitFor(() => {
      expect(generateMock).toHaveBeenCalledWith(
        expect.objectContaining({ clientId: 'antigravity' }),
      );
    });

    const previewBox = screen.getByRole('textbox', {
      name: '客户端配置预览',
    }) as HTMLTextAreaElement;
    expect(previewBox.value).toContain('antigravity');

    const expectedTabs = ['Antigravity', 'Codex', 'Claude', 'WorkBuddy', 'Z Code'];
    for (const label of expectedTabs) {
      expect(screen.getByRole('tab', { name: label })).toBeInTheDocument();
    }

    fireEvent.click(screen.getByRole('tab', { name: 'Codex' }));
    await waitFor(() => {
      expect(previewBox.value).toContain('[mcp_servers.lifemanager]');
    });

    fireEvent.click(screen.getByRole('tab', { name: 'Z Code' }));
    await waitFor(() => {
      expect(previewBox.value).toContain('zcode');
    });

    vi.useFakeTimers();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '复制配置' }));
    });
    expect(writeTextMock).toHaveBeenCalledWith(previewBox.value);
    expect(screen.getByRole('button', { name: /已复制/ })).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByRole('button', { name: '复制配置' })).toBeInTheDocument();
    vi.useRealTimers();

    fireEvent.click(screen.getByRole('button', { name: '打开协同中心' }));
    expect(onOpenHub).toHaveBeenCalledTimes(1);
  });

  it('subscribes to lease and hub updates when mounted without injected status', async () => {
    let leaseListener: ((state: ExternalAgentLeaseState) => void) | undefined;
    let hubListener: (() => void) | undefined;
    const getStatusMock = vi
      .fn()
      .mockResolvedValueOnce(createStatus({ running: true, mode: 'gui', port: 43120 }))
      .mockResolvedValueOnce(createStatus({ running: true, mode: 'headless', port: 43199 }));

    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        externalAgentGetStatus: getStatusMock,
        externalAgentGenerateClientConfig: vi.fn(async ({ clientId }: { clientId: ExternalClientId }) =>
          createSnippet(clientId),
        ),
        externalAgentSubscribeLeaseState: vi.fn((cb: (state: ExternalAgentLeaseState) => void) => {
          leaseListener = cb;
          return () => {
            leaseListener = undefined;
          };
        }),
        externalAgentSubscribeHubUpdated: vi.fn((cb: () => void) => {
          hubListener = cb;
          return () => {
            hubListener = undefined;
          };
        }),
      },
    });

    const { unmount } = render(<ExternalAgentStatusPanel />);

    await waitFor(() => {
      expect(screen.getByText('在线')).toBeInTheDocument();
    });

    act(() => {
      leaseListener?.(
        createLeaseState({
          mode: 'active_write_lease',
          clientId: 'claude',
          clientDisplayName: 'Claude',
        }),
      );
    });
    expect(screen.getByText('只读观战中')).toBeInTheDocument();

    await act(async () => {
      hubListener?.();
    });
    await waitFor(() => {
      expect(screen.getByText('后台服务')).toBeInTheDocument();
    });

    unmount();
    expect(leaseListener).toBeUndefined();
    expect(hubListener).toBeUndefined();
  });

  it('shows disabled badge for disabled clients, clears copied state on client switch, and handles copy/IPC errors without false positives', async () => {
    const generateMock = vi.fn(async ({ clientId }: { clientId: ExternalClientId }) => {
      if (clientId === 'codex') {
        throw new Error('External agent bridge is not initialized');
      }
      return createSnippet(clientId);
    });
    const writeTextMock = vi.fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('Clipboard blocked'));

    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    });
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        externalAgentGetStatus: vi.fn(async () => createStatus()),
        externalAgentGenerateClientConfig: generateMock,
      },
    });

    render(<ExternalAgentStatusPanel />);

    await waitFor(() => {
      expect(generateMock).toHaveBeenCalledWith(
        expect.objectContaining({ clientId: 'antigravity' }),
      );
    });

    // 复制成功显示已复制
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '复制配置' }));
    });
    expect(screen.getByRole('button', { name: /已复制/ })).toBeInTheDocument();

    // 切换客户端立即清除已复制状态；zcode 在 fixture 中为 enabled: false
    fireEvent.click(screen.getByRole('tab', { name: 'Z Code' }));
    await waitFor(() => {
      expect(screen.getByText('已停用')).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /已复制/ })).not.toBeInTheDocument();

    // 复制失败时不显示已复制且提示错误
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '复制配置' }));
    });
    expect(screen.queryByRole('button', { name: /已复制/ })).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toBeInTheDocument();

    // IPC 生成失败时显示兜底提示
    fireEvent.click(screen.getByRole('tab', { name: 'Codex' }));
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('外部协作桥接服务尚未就绪');
    });
  });

  it('warns after copying config for a disabled client and clears warning when switching client', async () => {
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    });
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        externalAgentGetStatus: vi.fn(async () => createStatus()),
        externalAgentGenerateClientConfig: vi.fn(async ({ clientId }: { clientId: ExternalClientId }) =>
          createSnippet(clientId),
        ),
      },
    });

    render(<ExternalAgentStatusPanel />);

    fireEvent.click(screen.getByRole('tab', { name: 'Z Code' }));
    await waitFor(() => {
      expect(screen.getByText('已停用')).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '复制配置' }));
    });
    expect(writeTextMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status')).toHaveTextContent('已停用');
    expect(screen.getByRole('status')).toHaveTextContent('协同中心');

    fireEvent.click(screen.getByRole('tab', { name: 'Antigravity' }));
    await waitFor(() => {
      expect(screen.queryByText(/当前客户端已停用/)).not.toBeInTheDocument();
    });
  });

  it('ignores late refreshStatus resolution after unmount', async () => {
    let hubListener: (() => void) | undefined;
    let resolveLateStatus: ((status: ExternalBridgeStatusSnapshot) => void) | undefined;
    const getStatusMock = vi
      .fn()
      .mockResolvedValueOnce(createStatus())
      .mockImplementationOnce(
        () =>
          new Promise<ExternalBridgeStatusSnapshot>((resolve) => {
            resolveLateStatus = resolve;
          }),
      );

    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        externalAgentGetStatus: getStatusMock,
        externalAgentGenerateClientConfig: vi.fn(async ({ clientId }: { clientId: ExternalClientId }) =>
          createSnippet(clientId),
        ),
        externalAgentSubscribeHubUpdated: vi.fn((cb: () => void) => {
          hubListener = cb;
          return () => {
            hubListener = undefined;
          };
        }),
      },
    });

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { unmount } = render(<ExternalAgentStatusPanel />);
      await waitFor(() => {
        expect(screen.getByText('在线')).toBeInTheDocument();
      });

      act(() => {
        hubListener?.();
      });
      unmount();

      await act(async () => {
        resolveLateStatus?.(createStatus({ mode: 'headless', port: 43199 }));
        await Promise.resolve();
      });

      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });
});
