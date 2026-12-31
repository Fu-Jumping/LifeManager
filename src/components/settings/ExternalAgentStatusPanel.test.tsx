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

  it('renders external heading and plain-text runtime status across gui, headless, and stopped states without DSTag pills', () => {
    const onOpenHub = vi.fn();
    const { container, rerender } = render(
      <ExternalAgentStatusPanel
        status={createStatus({ running: true, mode: 'gui', port: 43120 })}
        onOpenHub={onOpenHub}
      />,
    );

    expect(container.querySelector('.set-group__head')).toHaveTextContent('外部桌面 AI 协同');
    expect(container.querySelector('.lm-ds-tag')).toBeNull();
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

  it('expands disclosure, switches across all 5 desktop clients, updates code preview, copies config, and opens hub', async () => {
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

    fireEvent.click(screen.getByText('查看客户端连接配置'));

    await waitFor(() => {
      expect(generateMock).toHaveBeenCalledWith(
        expect.objectContaining({ clientId: 'antigravity' }),
      );
    });

    const previewBox = screen.getByLabelText('客户端配置预览');
    expect(previewBox.textContent).toContain('antigravity');

    for (const label of ['Antigravity', 'Codex', 'Claude', 'WorkBuddy', 'Z Code']) {
      expect(screen.getByRole('tab', { name: label })).toBeInTheDocument();
    }

    fireEvent.click(screen.getByRole('tab', { name: 'Codex' }));
    await waitFor(() => {
      expect(previewBox.textContent).toContain('[mcp_servers.lifemanager]');
    });

    fireEvent.click(screen.getByRole('tab', { name: 'Z Code' }));
    await waitFor(() => {
      expect(previewBox.textContent).toContain('zcode');
    });

    vi.useFakeTimers();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '复制配置' }));
    });
    expect(writeTextMock).toHaveBeenCalledWith(previewBox.textContent);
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

  it('shows disabled state, clears copied state on switch, and handles copy/IPC errors without false positives', async () => {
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

    render(<ExternalAgentStatusPanel forceExpand />);

    await waitFor(() => {
      expect(generateMock).toHaveBeenCalledWith(
        expect.objectContaining({ clientId: 'antigravity' }),
      );
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '复制配置' }));
    });
    expect(screen.getByRole('button', { name: /已复制/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Z Code' }));
    await waitFor(() => {
      expect(screen.getByText('已停用')).toBeInTheDocument();
      expect(generateMock).toHaveBeenCalledWith(expect.objectContaining({ clientId: 'zcode' }));
    });
    expect(screen.queryByRole('button', { name: /已复制/ })).not.toBeInTheDocument();

    const zcodeCopyBtn = await screen.findByRole('button', { name: '复制配置' });
    await act(async () => {
      fireEvent.click(zcodeCopyBtn);
    });
    expect(screen.queryByRole('button', { name: /已复制/ })).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Codex' }));
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('外部协作桥接服务尚未就绪');
    });
  });

  it('ignores late refreshStatus resolution after unmount', async () => {
    let hubListener: (() => void) | undefined;
    let resolveLateStatus: ((status: ExternalBridgeStatusSnapshot) => void) | undefined;
    const getStatusMock = vi
      .fn()
      .mockResolvedValueOnce(createStatus())
      .mockImplementationOnce(
        () => new Promise<ExternalBridgeStatusSnapshot>((resolve) => {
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

  it('AI-135: shows unknown status and least-privilege label when status fails, and buffers early leaseState', async () => {
    let leaseListener: ((state: ExternalAgentLeaseState) => void) | undefined;
    let resolveStatus: ((status: ExternalBridgeStatusSnapshot) => void) | undefined;

    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        externalAgentGetStatus: vi.fn(
          () => new Promise<ExternalBridgeStatusSnapshot>((resolve) => {
            resolveStatus = resolve;
          }),
        ),
        externalAgentSubscribeLeaseState: vi.fn((cb: (state: ExternalAgentLeaseState) => void) => {
          leaseListener = cb;
          return () => {
            leaseListener = undefined;
          };
        }),
      },
    });

    render(<ExternalAgentStatusPanel forceExpand />);
    expect(screen.getByText('状态未知')).toBeInTheDocument();
    expect(screen.getByText('权限：状态未知')).toBeInTheDocument();

    act(() => {
      leaseListener?.(
        createLeaseState({
          mode: 'active_write_lease',
          clientId: 'claude',
          clientDisplayName: 'Claude',
        }),
      );
    });
    await act(async () => {
      resolveStatus?.(createStatus({
        clientPolicies: {} as Record<ExternalClientId, BridgeClientPolicy>,
      }));
      await Promise.resolve();
    });

    expect(await screen.findByText('只读观战中')).toBeInTheDocument();
    expect(screen.getByText('权限：状态未知')).toBeInTheDocument();
  });

  it('does not display the previous client snippet or path hint while the newly selected client snippet is still generating', async () => {
    let resolveCodex!: (snippet: GeneratedClientConfigSnippet) => void;
    const generateMock = vi
      .fn()
      .mockResolvedValueOnce(createSnippet('antigravity'))
      .mockImplementationOnce(
        () => new Promise<GeneratedClientConfigSnippet>((resolve) => {
          resolveCodex = resolve;
        }),
      );

    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        externalAgentGetStatus: vi.fn(async () => createStatus()),
        externalAgentGenerateClientConfig: generateMock,
      },
    });

    render(<ExternalAgentStatusPanel forceExpand />);
    await waitFor(() => {
      expect(screen.getByLabelText('客户端配置预览')).toHaveTextContent('"--client", "antigravity"');
    });

    // Switch to Codex while Codex snippet generation is still pending
    fireEvent.click(screen.getByRole('tab', { name: 'Codex' }));

    expect(screen.getByLabelText('客户端配置预览')).not.toHaveTextContent('"--client", "antigravity"');
    expect(screen.getByText(/config\.toml/i)).toBeInTheDocument();

    await act(async () => {
      resolveCodex(createSnippet('codex'));
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(screen.getByLabelText('客户端配置预览')).toHaveTextContent('"--client", "codex"');
    });
  });

  it('R4-05: does not show stale previous-scope snippet or copied badge when same client scope changes while regenerating', async () => {
    let resolveUpdatedScope!: (snippet: GeneratedClientConfigSnippet) => void;
    const generateMock = vi
      .fn()
      .mockResolvedValueOnce({
        ...createSnippet('antigravity'),
        scope: 'read',
        content: '{"scope":"old-read-snippet"}',
      })
      .mockImplementationOnce(
        () => new Promise<GeneratedClientConfigSnippet>((resolve) => {
          resolveUpdatedScope = resolve;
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
        externalAgentGenerateClientConfig: generateMock,
      },
    });

    const initialPolicies = createClientPolicies();
    initialPolicies.antigravity = { ...initialPolicies.antigravity, scope: 'read' };
    const updatedPolicies = createClientPolicies();
    updatedPolicies.antigravity = { ...updatedPolicies.antigravity, scope: 'write_r2_trusted_snapshot' };

    const { rerender } = render(
      <ExternalAgentStatusPanel
        forceExpand
        status={createStatus({ clientPolicies: initialPolicies })}
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('客户端配置预览')).toHaveTextContent('old-read-snippet');
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '复制配置' }));
    });
    expect(screen.getByRole('button', { name: /已复制/ })).toBeInTheDocument();

    // Same client's scope updates while new snippet generation is still pending
    rerender(
      <ExternalAgentStatusPanel
        forceExpand
        status={createStatus({ clientPolicies: updatedPolicies })}
      />,
    );

    expect(screen.getByLabelText('客户端配置预览')).not.toHaveTextContent('old-read-snippet');
    expect(screen.queryByRole('button', { name: /已复制/ })).not.toBeInTheDocument();

    await act(async () => {
      resolveUpdatedScope({
        ...createSnippet('antigravity'),
        scope: 'write_r2_trusted_snapshot',
        content: '{"scope":"fresh-write-snippet"}',
      });
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(screen.getByLabelText('客户端配置预览')).toHaveTextContent('fresh-write-snippet');
    });
  });

  it('ignores stale copy completion or error when the same client scope changes while copy is in flight', async () => {
    const generateMock = vi.fn(async ({ clientId, scopePreset }: { clientId: ExternalClientId; scopePreset?: string }) => ({
      ...createSnippet(clientId),
      scope: (scopePreset ?? 'read') as GeneratedClientConfigSnippet['scope'],
      content: `{"scope":"${scopePreset ?? 'read'}"}`,
    }));

    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        externalAgentGenerateClientConfig: generateMock,
      },
    });

    let resolveCopy!: () => void;
    let rejectCopy!: (error: Error) => void;
    const onCopyConfig = vi
      .fn()
      .mockImplementationOnce(() => new Promise<void>((resolve) => { resolveCopy = resolve; }))
      .mockImplementationOnce(() => new Promise<void>((_resolve, reject) => { rejectCopy = reject; }));

    const readPolicies = createClientPolicies();
    readPolicies.antigravity = { ...readPolicies.antigravity, scope: 'read' };
    const writePolicies = createClientPolicies();
    writePolicies.antigravity = { ...writePolicies.antigravity, scope: 'write_r2_trusted_snapshot' };
    const r1Policies = createClientPolicies();
    r1Policies.antigravity = { ...r1Policies.antigravity, scope: 'write_r1' };

    const { rerender } = render(
      <ExternalAgentStatusPanel
        forceExpand
        status={createStatus({ clientPolicies: readPolicies })}
        onCopyConfig={onCopyConfig}
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('客户端配置预览')).toHaveTextContent('"scope":"read"');
    });

    // 1. Start copying read snippet, then change same client's scope before copy resolves
    fireEvent.click(screen.getByRole('button', { name: '复制配置' }));
    rerender(
      <ExternalAgentStatusPanel
        forceExpand
        status={createStatus({ clientPolicies: writePolicies })}
        onCopyConfig={onCopyConfig}
      />,
    );
    await waitFor(() => {
      expect(screen.getByLabelText('客户端配置预览')).toHaveTextContent('"scope":"write_r2_trusted_snapshot"');
    });

    await act(async () => {
      resolveCopy();
      await Promise.resolve();
    });
    expect(screen.queryByRole('button', { name: /已复制/ })).not.toBeInTheDocument();

    // 2. Start copying write_r2 snippet, then change scope before copy rejects -> no stale error alert
    fireEvent.click(screen.getByRole('button', { name: '复制配置' }));
    rerender(
      <ExternalAgentStatusPanel
        forceExpand
        status={createStatus({ clientPolicies: r1Policies })}
        onCopyConfig={onCopyConfig}
      />,
    );
    await waitFor(() => {
      expect(screen.getByLabelText('客户端配置预览')).toHaveTextContent('"scope":"write_r1"');
    });

    await act(async () => {
      rejectCopy(new Error('Clipboard blocked'));
      await Promise.resolve();
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('displays 可导出图 alongside scope in permission summary when allowExport is enabled without DSTag pills', async () => {
    const policies = createClientPolicies();
    policies.claude = { ...policies.claude, scope: 'read', allowExport: true };
    policies.antigravity = { ...policies.antigravity, scope: 'write_r2_trusted_snapshot', allowExport: false };

    const { container } = render(
      <ExternalAgentStatusPanel
        forceExpand
        status={createStatus({ clientPolicies: policies })}
        configSnippets={{
          antigravity: createSnippet('antigravity'),
          claude: createSnippet('claude'),
        }}
      />,
    );

    expect(container.querySelector('.lm-ds-tag')).toBeNull();
    expect(screen.getByText('权限：可信快照写')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Claude' }));
    await waitFor(() => {
      expect(screen.getByText('权限：只读 · 可导出图')).toBeInTheDocument();
    });
  });

  it('omits forced allowExport=false for stdio preview, auto-selects first detected installed client, and shows scope ceiling note without DSTag pills', async () => {
    const policies = createClientPolicies();
    policies.antigravity = { ...policies.antigravity, scope: 'read', allowExport: false };
    policies.codex = { ...policies.codex, scope: 'read', allowExport: false };
    const generateMock = vi.fn(async ({ clientId }: { clientId: ExternalClientId }) =>
      createSnippet(clientId),
    );
    const detectMock = vi.fn(async () => [
      {
        targetId: 'codex' as const,
        clientId: 'codex' as const,
        displayName: 'OpenAI Codex',
        shortName: 'Codex',
        format: 'toml' as const,
        configPath: 'C:\\mock\\.codex\\config.toml',
        configDir: 'C:\\mock\\.codex',
        configExists: true,
        dirExists: true,
        installed: true,
        status: 'stale_path' as const,
        statusLabel: '需修复',
        statusDetail: '旧路径已失效',
      },
    ]);
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        externalAgentGetStatus: vi.fn(async () => createStatus({ clientPolicies: policies })),
        externalAgentGenerateClientConfig: generateMock,
        externalAgentDetectClients: detectMock,
      },
    });

    const onOpenHub = vi.fn();
    const { container, rerender } = render(
      <ExternalAgentStatusPanel
        forceExpand
        onOpenHub={onOpenHub}
        status={createStatus({ clientPolicies: policies })}
      />,
    );

    await waitFor(() => {
      expect(generateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          clientId: 'codex',
          scopePreset: 'read',
          transport: 'stdio',
        }),
      );
    });
    expect(generateMock.mock.calls.at(-1)?.[0]).not.toHaveProperty('allowExport');
    expect(container.querySelector('.lm-ds-tag')).toBeNull();
    expect(screen.getByText(/此配置会将写入权限上限固定为当前设置/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '一键修复' }));
    expect(onOpenHub).toHaveBeenCalledWith('codex');

    const updatedPolicies = createClientPolicies();
    updatedPolicies.codex = {
      ...updatedPolicies.codex,
      scope: 'write_r2_trusted_snapshot',
      allowExport: true,
    };
    rerender(
      <ExternalAgentStatusPanel
        forceExpand
        onOpenHub={onOpenHub}
        status={createStatus({ clientPolicies: updatedPolicies })}
      />,
    );

    await waitFor(() => {
      expect(generateMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          clientId: 'codex',
          scopePreset: 'write_r2_trusted_snapshot',
          transport: 'stdio',
        }),
      );
    });
    expect(screen.queryByText(/此配置会将写入权限上限固定为当前设置/)).not.toBeInTheDocument();
  });
});
