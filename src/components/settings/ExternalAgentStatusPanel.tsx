import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  EXTERNAL_CLIENT_IDS,
  EXTERNAL_CLIENT_META,
  type BridgeScope,
  type ExternalAgentLeaseState,
  type ExternalBridgeStatusSnapshot,
  type ExternalClientConfigTargetId,
  type ExternalClientDetectedTarget,
  type ExternalClientId,
  type GeneratedClientConfigSnippet,
} from '../../shared/externalAgentTypes';
import { toAppUserFriendlyError } from '../../shared/userFacingErrors';
import { DSButton, DSSegmented, FigmaIcon } from '../design-system';
import { copyTextSafely } from './clipboardUtils';
import './ExternalAgentHubModal.css';

export interface ExternalAgentStatusPanelProps {
  onOpenHub?: (targetId?: ExternalClientConfigTargetId) => void;
  status?: ExternalBridgeStatusSnapshot | null;
  configSnippets?: Partial<Record<ExternalClientId, GeneratedClientConfigSnippet>>;
  onCopyConfig?: (content: string, clientId: ExternalClientId) => void | Promise<void>;
  forceExpand?: boolean;
  hidden?: boolean;
}

const SCOPE_LABELS: Record<BridgeScope, string> = {
  read: '只读',
  write_r1: '安全写',
  write_r2_trusted_snapshot: '可信快照写',
};

const getRuntimeStatusMeta = (
  status: ExternalBridgeStatusSnapshot | null,
  statusLoadFailed: boolean,
): { tone: 'success' | 'info' | 'muted' | 'warn'; label: string; detail: string } => {
  if (!status) {
    return {
      tone: 'muted',
      label: '状态未知',
      detail: statusLoadFailed ? '暂无法读取协同服务状态' : '正在读取协同服务状态',
    };
  }
  if (!status.running) {
    return {
      tone: 'muted',
      label: '未启动',
      detail: '按需后台服务待命',
    };
  }
  const address = status.port ? `${status.host}:${status.port}` : status.host;
  if (status.mode === 'headless') {
    return {
      tone: 'info',
      label: '后台服务',
      detail: `后台协同服务 · ${address}`,
    };
  }
  return {
    tone: 'success',
    label: '在线',
    detail: `桌面端协同 · ${address}`,
  };
};

const getLeaseLabel = (leaseState?: ExternalAgentLeaseState | null): string | null => {
  if (!leaseState || leaseState.mode === 'idle') return null;
  if (leaseState.mode === 'active_write_lease') return '只读观战中';
  if (leaseState.mode === 'deferred_focus_active') return '待放行写入';
  return '正在还原';
};

const buildFallbackConfig = (
  clientId: ExternalClientId,
  scope: BridgeScope,
): string => {
  if (clientId === 'codex') {
    return [
      '[mcp_servers.lifemanager]',
      'command = "node"',
      `args = ["bin/lm.mjs", "mcp-stdio", "--client", "${clientId}", "--scope", "${scope}"]`,
    ].join('\n');
  }
  const entry = {
    command: 'node',
    args: ['bin/lm.mjs', 'mcp-stdio', '--client', clientId, '--scope', scope],
  };
  if (clientId === 'zcode') {
    return JSON.stringify({ mcp: { servers: { lifemanager: entry } } }, null, 2);
  }
  return JSON.stringify({ mcpServers: { lifemanager: entry } }, null, 2);
};

export const ExternalAgentStatusPanel: React.FC<ExternalAgentStatusPanelProps> = ({
  onOpenHub,
  status: injectedStatus,
  configSnippets,
  onCopyConfig,
  forceExpand = false,
  hidden = false,
}) => {
  const [loadedStatus, setLoadedStatus] = useState<ExternalBridgeStatusSnapshot | null>(
    injectedStatus ?? null,
  );
  const [statusLoadFailed, setStatusLoadFailed] = useState(false);
  const [statusSettled, setStatusSettled] = useState(injectedStatus !== undefined);
  const [selectedClient, setSelectedClient] = useState<ExternalClientId>('antigravity');
  const [detectedTargets, setDetectedTargets] = useState<ExternalClientDetectedTarget[]>([]);
  const [snippetState, setSnippetState] = useState<{
    clientId: ExternalClientId;
    requestedScope: BridgeScope;
    snippet: GeneratedClientConfigSnippet;
  } | null>(null);
  const [generatingSnippet, setGeneratingSnippet] = useState(false);
  const [snippetFallbackWarning, setSnippetFallbackWarning] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [copyWarning, setCopyWarning] = useState<string | null>(null);
  const [userExpanded, setUserExpanded] = useState(false);
  const [expandedDuringSearch, setExpandedDuringSearch] = useState(true);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const leasePushSeqRef = useRef(0);
  const latestPushedLeaseRef = useRef<ExternalAgentLeaseState | null>(null);
  const mountedRef = useRef(true);
  const refreshSeqRef = useRef(0);
  const hasManuallySelectedRef = useRef(false);
  const selectedClientRef = useRef<ExternalClientId>(selectedClient);
  selectedClientRef.current = selectedClient;

  useEffect(() => {
    if (forceExpand) {
      setExpandedDuringSearch(true);
    }
  }, [forceExpand]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const effectiveStatus = injectedStatus !== undefined ? injectedStatus : loadedStatus;

  const refreshStatus = useCallback(async () => {
    const api = window.electronAPI;
    if (!api?.externalAgentGetStatus) {
      if (mountedRef.current) {
        setStatusLoadFailed(true);
        setStatusSettled(true);
      }
      return;
    }
    const seq = ++refreshSeqRef.current;
    const leaseSeqAtStart = leasePushSeqRef.current;
    try {
      const next = await api.externalAgentGetStatus();
      if (mountedRef.current && seq === refreshSeqRef.current) {
        const hasNewerLeasePush =
          leasePushSeqRef.current !== leaseSeqAtStart && latestPushedLeaseRef.current !== null;
        setStatusLoadFailed(false);
        setStatusSettled(true);
        setLoadedStatus(
          hasNewerLeasePush
            ? { ...next, leaseState: latestPushedLeaseRef.current! }
            : next,
        );
      }
    } catch {
      if (mountedRef.current && seq === refreshSeqRef.current) {
        setStatusLoadFailed(true);
        setStatusSettled(true);
      }
    }
  }, []);

  useEffect(() => {
    if (injectedStatus !== undefined) {
      setStatusLoadFailed(false);
      setStatusSettled(true);
      setLoadedStatus(injectedStatus);
      return;
    }

    let cancelled = false;
    const api = window.electronAPI;
    const seq = ++refreshSeqRef.current;
    const leaseSeqAtStart = leasePushSeqRef.current;
    if (api?.externalAgentGetStatus) {
      setStatusSettled(false);
      void api.externalAgentGetStatus()
        .then((next) => {
          if (!cancelled && seq === refreshSeqRef.current) {
            const hasNewerLeasePush =
              leasePushSeqRef.current !== leaseSeqAtStart && latestPushedLeaseRef.current !== null;
            setStatusLoadFailed(false);
            setStatusSettled(true);
            setLoadedStatus(
              hasNewerLeasePush
                ? { ...next, leaseState: latestPushedLeaseRef.current! }
                : next,
            );
          }
        })
        .catch(() => {
          if (!cancelled && seq === refreshSeqRef.current) {
            setStatusLoadFailed(true);
            setStatusSettled(true);
          }
        });
    } else {
      setStatusLoadFailed(true);
      setStatusSettled(true);
    }

    const unsubscribeLease = api?.externalAgentSubscribeLeaseState?.((leaseState) => {
      if (cancelled) return;
      leasePushSeqRef.current += 1;
      latestPushedLeaseRef.current = leaseState;
      setLoadedStatus((prev) => (prev ? { ...prev, leaseState } : prev));
    });
    const unsubscribeHub = api?.externalAgentSubscribeHubUpdated?.(() => {
      if (cancelled) return;
      void refreshStatus();
    });

    return () => {
      cancelled = true;
      unsubscribeLease?.();
      unsubscribeHub?.();
    };
  }, [injectedStatus, refreshStatus]);

  useEffect(() => {
    const detect = window.electronAPI?.externalAgentDetectClients;
    if (!detect) return;
    let cancelled = false;
    void detect()
      .then((targets) => {
        if (cancelled || !Array.isArray(targets)) return;
        setDetectedTargets(targets);
        if (!hasManuallySelectedRef.current) {
          const preferred =
            targets.find((item) => item.status === 'stale_path' || item.status === 'not_configured')
            ?? targets.find((item) => item.installed);
          if (preferred) {
            setSelectedClient(preferred.clientId);
          }
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const currentPolicy = effectiveStatus?.clientPolicies?.[selectedClient];
  const hasKnownPolicy = Boolean(currentPolicy);
  const currentScope: BridgeScope = currentPolicy?.scope ?? 'read';
  const currentScopeRef = useRef<BridgeScope>(currentScope);
  currentScopeRef.current = currentScope;
  const currentAllowExport = currentPolicy?.allowExport === true;
  const currentPermissionLabel = hasKnownPolicy
    ? `${SCOPE_LABELS[currentScope]}${currentAllowExport ? ' · 可导出图' : ''}`
    : '状态未知';
  const selectedClientTargets = useMemo(
    () => detectedTargets.filter((item) => item.clientId === selectedClient),
    [detectedTargets, selectedClient],
  );
  const primaryDetectedTarget = useMemo(
    () =>
      selectedClientTargets.find((item) => item.installed)
      ?? selectedClientTargets[0]
      ?? null,
    [selectedClientTargets],
  );

  useEffect(() => {
    setCopied(false);
    setCopyError(null);
    setCopyWarning(null);
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, [selectedClient, currentScope]);

  useEffect(() => {
    if (currentPolicy?.enabled !== false) {
      setCopyWarning(null);
    }
  }, [currentPolicy?.enabled]);

  useEffect(() => {
    const injectedSnippet = configSnippets?.[selectedClient];
    if (injectedSnippet) {
      setSnippetState({
        clientId: selectedClient,
        requestedScope: currentScope,
        snippet: injectedSnippet,
      });
      setGeneratingSnippet(false);
      setSnippetFallbackWarning(null);
      return;
    }

    const generate = window.electronAPI?.externalAgentGenerateClientConfig;
    if (!generate) {
      setSnippetState(null);
      setGeneratingSnippet(false);
      setSnippetFallbackWarning(
        '桌面端配置生成接口不可用，当前展示为参考模板（使用前请将 bin/lm.mjs 替换为实际绝对路径）',
      );
      return;
    }

    if (!statusSettled) {
      return;
    }

    let cancelled = false;
    setGeneratingSnippet(true);
    setSnippetFallbackWarning(null);
    void generate({
      clientId: selectedClient,
      transport: 'stdio',
      scopePreset: currentScope,
      group: 'all',
    })
      .then((result) => {
        if (!cancelled) {
          setSnippetState({
            clientId: selectedClient,
            requestedScope: currentScope,
            snippet: result,
          });
          setSnippetFallbackWarning(null);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setSnippetState(null);
          setSnippetFallbackWarning(
            toAppUserFriendlyError(error, '实时配置生成失败，当前展示为参考模板'),
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setGeneratingSnippet(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [selectedClient, currentScope, currentAllowExport, hasKnownPolicy, configSnippets, statusSettled]);

  useEffect(() => () => {
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, []);

  const runtimeMeta = getRuntimeStatusMeta(effectiveStatus, statusLoadFailed);
  const leaseLabel = getLeaseLabel(effectiveStatus?.leaseState);
  const clientMeta = EXTERNAL_CLIENT_META[selectedClient];

  const activeSnippet =
    snippetState
    && snippetState.clientId === selectedClient
    && snippetState.requestedScope === currentScope
      ? snippetState.snippet
      : null;

  const previewContent = useMemo(
    () => activeSnippet?.content ?? buildFallbackConfig(selectedClient, currentScope),
    [activeSnippet?.content, selectedClient, currentScope],
  );

  const clientOptions = useMemo(
    () =>
      EXTERNAL_CLIENT_IDS.map((clientId) => ({
        value: clientId,
        label: EXTERNAL_CLIENT_META[clientId].shortName,
      })),
    [],
  );

  const copyingRef = useRef(false);

  const handleCopy = async () => {
    if (generatingSnippet || copyingRef.current) return;
    const copiedClient = selectedClient;
    const copiedScope = currentScope;
    copyingRef.current = true;
    setCopyError(null);
    try {
      if (onCopyConfig) {
        await onCopyConfig(previewContent, copiedClient);
      } else {
        await copyTextSafely(previewContent);
      }
      if (
        !mountedRef.current
        || selectedClientRef.current !== copiedClient
        || currentScopeRef.current !== copiedScope
      ) return;
      setCopied(true);
      setCopyWarning(
        currentPolicy?.enabled === false
          ? '已复制配置，但当前客户端已停用，请先在协同中心启用'
          : null,
      );
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 1800);
    } catch (error) {
      if (
        !mountedRef.current
        || selectedClientRef.current !== copiedClient
        || currentScopeRef.current !== copiedScope
      ) return;
      setCopied(false);
      setCopyWarning(null);
      setCopyError(toAppUserFriendlyError(error, '自动复制失败，请手动复制上方配置'));
    } finally {
      copyingRef.current = false;
    }
  };

  const isExpanded = forceExpand ? expandedDuringSearch : userExpanded;

  return (
    <div
      className="set-group"
      data-testid="external-agent-status-panel"
      hidden={hidden}
    >
      <div className="set-group__head">
        <div className="set-group__title-row">
          <h3 className="set-group__title">外部桌面 AI 协同</h3>
          <span className={`inline-state inline-state--${runtimeMeta.tone}`}>
            <span className="inline-state__dot" aria-hidden="true" />
            <span>{runtimeMeta.label}</span>
          </span>
          <span className="set-group__meta set-group__meta--tabular">{runtimeMeta.detail}</span>
          {leaseLabel ? (
            <span className="plain-status plain-status--warn">{leaseLabel}</span>
          ) : null}
        </div>
        <div className="set-group__actions">
          <DSButton
            intent="solid"
            mode="outlined"
            size="sm"
            icon="external-link"
            onClick={() => onOpenHub?.()}
          >
            打开协同中心
          </DSButton>
        </div>
      </div>

      <div className="set-card">
        <details
          className="set-disclosure"
          open={isExpanded}
          onToggle={(event) => {
            const nextOpen = (event.currentTarget as HTMLDetailsElement).open;
            if (forceExpand) {
              setExpandedDuringSearch(nextOpen);
            } else {
              setUserExpanded(nextOpen);
            }
          }}
        >
          <summary className="set-disclosure__summary">
            <FigmaIcon name="chevron-right" size={14} className="set-disclosure__chevron" />
            <span className="set-disclosure__title">查看客户端连接配置</span>
          </summary>

          <div className="set-disclosure__body">
            <p className="disclosure-desc">
              选择外部 AI 客户端并复制下方配置，授权后可读写本机数据。
            </p>
            <div className="external-agent-panel__controls">
              <DSSegmented
                size="sm"
                aria-label="桌面客户端切换"
                value={selectedClient}
                onChange={(nextClient) => {
                  hasManuallySelectedRef.current = true;
                  setSelectedClient(nextClient);
                }}
                options={clientOptions}
              />
            </div>

            <div className="code-preview-meta">
              <span className="meta-text">
                {`权限：${currentPermissionLabel}`}
              </span>
              {primaryDetectedTarget ? (
                <span
                  className={`plain-status plain-status--${
                    primaryDetectedTarget.status === 'configured'
                      ? 'success'
                      : primaryDetectedTarget.status === 'stale_path' || primaryDetectedTarget.status === 'parse_error'
                        ? 'danger'
                        : 'muted'
                  }`}
                >
                  {primaryDetectedTarget.statusLabel}
                </span>
              ) : null}
              {currentPolicy?.enabled === false ? (
                <span className="plain-status plain-status--danger">已停用</span>
              ) : null}
              <code className="path-hint">
                {primaryDetectedTarget?.configPath ?? activeSnippet?.targetPathHint ?? clientMeta.targetPathHint}
              </code>
            </div>

            <pre
              className="code-preview"
              tabIndex={0}
              aria-label="客户端配置预览"
            >
              <code>{previewContent}</code>
            </pre>

            {hasKnownPolicy && currentScope !== 'write_r2_trusted_snapshot' ? (
              <div className="external-agent-panel__status-text">
                此配置会将写入权限上限固定为当前设置，后续调高写入权限需重新复制并替换配置；导图开关可实时生效。
              </div>
            ) : null}

            {copyError ? (
              <div role="alert" className="external-agent-panel__status-text external-agent-panel__status-text--error">
                {copyError}
              </div>
            ) : copyWarning ? (
              <div role="status" className="external-agent-panel__status-text external-agent-panel__status-text--warn">
                {copyWarning}
              </div>
            ) : snippetFallbackWarning ? (
              <div role="status" className="external-agent-panel__status-text external-agent-panel__status-text--warn">
                {snippetFallbackWarning}
              </div>
            ) : null}

            <div className="code-preview-actions">
              {primaryDetectedTarget ? (
                <>
                  <DSButton
                    intent="themed"
                    mode="primary"
                    size="sm"
                    icon="settings"
                    onClick={() => onOpenHub?.(primaryDetectedTarget.targetId)}
                  >
                    {primaryDetectedTarget.status === 'stale_path' ? '一键修复' : '一键配置'}
                  </DSButton>
                  <DSButton
                    intent="solid"
                    mode="outlined"
                    size="sm"
                    icon="folder"
                    onClick={() => {
                      const openDir = window.electronAPI?.externalAgentOpenClientConfigDir;
                      if (!openDir) return;
                      void openDir(primaryDetectedTarget.targetId).then((res) => {
                        if (!res.ok && mountedRef.current) {
                          setCopyError(toAppUserFriendlyError(res.errorMessage, '打开配置目录失败'));
                        }
                      }).catch((error) => {
                        if (mountedRef.current) {
                          setCopyError(toAppUserFriendlyError(error, '打开配置目录失败'));
                        }
                      });
                    }}
                  >
                    打开目录
                  </DSButton>
                </>
              ) : null}
              <DSButton
                intent="solid"
                mode="outlined"
                size="sm"
                icon={copied ? 'check-circle-filled' : 'copy'}
                loading={generatingSnippet}
                disabled={generatingSnippet}
                onClick={() => void handleCopy()}
              >
                {generatingSnippet ? '生成中...' : copied ? '已复制' : '复制配置'}
              </DSButton>
            </div>
          </div>
        </details>
      </div>
    </div>
  );
};

export default ExternalAgentStatusPanel;
