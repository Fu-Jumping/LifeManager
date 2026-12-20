import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  EXTERNAL_CLIENT_IDS,
  EXTERNAL_CLIENT_META,
  type BridgeScope,
  type ExternalAgentLeaseState,
  type ExternalBridgeStatusSnapshot,
  type ExternalClientId,
  type GeneratedClientConfigSnippet,
} from '../../shared/externalAgentTypes';
import { toAppUserFriendlyError } from '../../shared/userFacingErrors';
import { DSButton, DSSegmented, DSTag, DSTextarea, FigmaIcon } from '../design-system';
import { copyTextSafely } from './clipboardUtils';
import './ExternalAgentHubModal.css';

export interface ExternalAgentStatusPanelProps {
  onOpenHub?: () => void;
  status?: ExternalBridgeStatusSnapshot | null;
  configSnippets?: Partial<Record<ExternalClientId, GeneratedClientConfigSnippet>>;
  onCopyConfig?: (content: string, clientId: ExternalClientId) => void | Promise<void>;
}

const SCOPE_LABELS: Record<BridgeScope, string> = {
  read: '只读',
  write_r1: '安全写',
  write_r2_trusted_snapshot: '可信快照写',
};

const getRuntimeTagProps = (
  status: ExternalBridgeStatusSnapshot | null,
): { color: 'green' | 'blue' | 'grey'; label: string; icon: 'check-circle-filled' | 'sync' | 'clock-circle'; detail: string } => {
  if (!status || !status.running) {
    return {
      color: 'grey',
      label: '未启动',
      icon: 'clock-circle',
      detail: '按需后台服务待命',
    };
  }
  const address = status.port ? `${status.host}:${status.port}` : status.host;
  if (status.mode === 'headless') {
    return {
      color: 'blue',
      label: '后台服务',
      icon: 'sync',
      detail: `后台协同服务 · ${address}`,
    };
  }
  return {
    color: 'green',
    label: '在线',
    icon: 'check-circle-filled',
    detail: `桌面端协同 · ${address}`,
  };
};

const getLeaseBadge = (
  leaseState?: ExternalAgentLeaseState | null,
): { color: 'yellow' | 'purple' | 'red'; label: string } | null => {
  if (!leaseState || leaseState.mode === 'idle') return null;
  if (leaseState.mode === 'active_write_lease') {
    return { color: 'yellow', label: '只读观战中' };
  }
  if (leaseState.mode === 'deferred_focus_active') {
    return { color: 'purple', label: '待放行写入' };
  }
  return { color: 'red', label: '正在还原' };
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
}) => {
  const [loadedStatus, setLoadedStatus] = useState<ExternalBridgeStatusSnapshot | null>(
    injectedStatus ?? null,
  );
  const [selectedClient, setSelectedClient] = useState<ExternalClientId>('antigravity');
  const [snippet, setSnippet] = useState<GeneratedClientConfigSnippet | null>(null);
  const [generatingSnippet, setGeneratingSnippet] = useState(false);
  const [snippetFallbackWarning, setSnippetFallbackWarning] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [copyWarning, setCopyWarning] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const effectiveStatus = injectedStatus !== undefined ? injectedStatus : loadedStatus;

  const refreshStatus = useCallback(async () => {
    const api = window.electronAPI;
    if (!api?.externalAgentGetStatus) return;
    try {
      const next = await api.externalAgentGetStatus();
      if (mountedRef.current) {
        setLoadedStatus(next);
      }
    } catch {
      // 未初始化或测试环境缺省时保持当前态
    }
  }, []);

  useEffect(() => {
    if (injectedStatus !== undefined) {
      setLoadedStatus(injectedStatus);
      return;
    }

    let cancelled = false;
    const api = window.electronAPI;
    if (api?.externalAgentGetStatus) {
      void api.externalAgentGetStatus()
        .then((next) => {
          if (!cancelled) setLoadedStatus(next);
        })
        .catch(() => undefined);
    }

    const unsubscribeLease = api?.externalAgentSubscribeLeaseState?.((leaseState) => {
      setLoadedStatus((prev) => (prev ? { ...prev, leaseState } : prev));
    });
    const unsubscribeHub = api?.externalAgentSubscribeHubUpdated?.(() => {
      void refreshStatus();
    });

    return () => {
      cancelled = true;
      unsubscribeLease?.();
      unsubscribeHub?.();
    };
  }, [injectedStatus, refreshStatus]);

  const currentPolicy = effectiveStatus?.clientPolicies?.[selectedClient];
  const currentScope: BridgeScope = currentPolicy?.scope ?? 'write_r2_trusted_snapshot';

  useEffect(() => {
    setCopied(false);
    setCopyError(null);
    setCopyWarning(null);
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, [selectedClient]);

  useEffect(() => {
    if (currentPolicy?.enabled !== false) {
      setCopyWarning(null);
    }
  }, [currentPolicy?.enabled]);

  useEffect(() => {
    const injectedSnippet = configSnippets?.[selectedClient];
    if (injectedSnippet) {
      setSnippet(injectedSnippet);
      setGeneratingSnippet(false);
      setSnippetFallbackWarning(null);
      return;
    }

    const generate = window.electronAPI?.externalAgentGenerateClientConfig;
    if (!generate) {
      setSnippet(null);
      setGeneratingSnippet(false);
      setSnippetFallbackWarning(null);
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
          setSnippet(result);
          setSnippetFallbackWarning(null);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setSnippet(null);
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
  }, [selectedClient, currentScope, configSnippets]);

  useEffect(() => () => {
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, []);

  const runtimeTag = getRuntimeTagProps(effectiveStatus);
  const leaseBadge = getLeaseBadge(effectiveStatus?.leaseState);
  const clientMeta = EXTERNAL_CLIENT_META[selectedClient];

  const previewContent = useMemo(
    () => snippet?.content ?? buildFallbackConfig(selectedClient, currentScope),
    [snippet?.content, selectedClient, currentScope],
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
    copyingRef.current = true;
    setCopyError(null);
    try {
      if (onCopyConfig) {
        await onCopyConfig(previewContent, selectedClient);
      } else {
        await copyTextSafely(previewContent);
      }
      if (!mountedRef.current) return;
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
      if (!mountedRef.current) return;
      setCopied(false);
      setCopyWarning(null);
      setCopyError(toAppUserFriendlyError(error, '自动复制失败，请手动复制上方配置'));
    } finally {
      copyingRef.current = false;
    }
  };

  return (
    <section
      className="user-options-paper__section-card external-agent-panel"
      data-testid="external-agent-status-panel"
    >
      <div className="external-agent-panel__header">
        <div className="external-agent-panel__title-row">
          <FigmaIcon name="assistant" size={16} />
          <h5 className="external-agent-panel__title">外部桌面 AI 协同</h5>
          <DSTag color={runtimeTag.color} size="sm" icon={runtimeTag.icon}>
            {runtimeTag.label}
          </DSTag>
          <span className="external-agent-panel__endpoint">{runtimeTag.detail}</span>
          {leaseBadge ? (
            <DSTag color={leaseBadge.color} size="sm">
              {leaseBadge.label}
            </DSTag>
          ) : null}
        </div>
        <DSButton
          intent="themed"
          mode="secondary"
          size="sm"
          icon="settings"
          onClick={onOpenHub}
        >
          打开协同中心
        </DSButton>
      </div>

      <div className="external-agent-panel__controls">
        <DSSegmented
          size="sm"
          aria-label="桌面客户端切换"
          value={selectedClient}
          onChange={setSelectedClient}
          options={clientOptions}
        />
        <div className="external-agent-panel__meta-row">
          <DSTag color="grey" size="sm">
            {SCOPE_LABELS[currentScope]}
          </DSTag>
          {currentPolicy?.enabled === false ? (
            <DSTag color="red" size="sm">
              已停用
            </DSTag>
          ) : null}
          <span className="external-agent-panel__hint">
            {snippet?.targetPathHint ?? clientMeta.targetPathHint}
          </span>
        </div>
      </div>

      <div className="external-agent-panel__preview-wrap">
        <DSTextarea
          readOnly
          size="sm"
          rows={4}
          resizable={false}
          aria-label="客户端配置预览"
          wrapperClassName="external-agent-panel__code-wrap"
          className="external-agent-panel__preview-input"
          value={previewContent}
        />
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
        <div className="external-agent-panel__actions">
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
    </section>
  );
};

export default ExternalAgentStatusPanel;
