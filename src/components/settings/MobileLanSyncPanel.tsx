import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import dayjs from 'dayjs';
import type {
  MobileLanSyncReceipt,
  MobileLanSyncStatusSnapshot,
} from '../../types/electronApi';
import { toAppUserFriendlyError } from '../../shared/userFacingErrors';
import { DSButton, DSSwitch, FigmaIcon } from '../design-system';
import { SettingsGroup, SettingsRow } from './SettingsControls';
import { copyTextSafely } from './clipboardUtils';
import { buildQrSvgPath, encodeQrMatrix } from './qrSvgEncoder';
import type { SettingsSearchMatchState } from './settingsSearch';

export interface MobileLanSyncPanelProps {
  search: SettingsSearchMatchState;
  disabled?: boolean;
  initialStatus?: MobileLanSyncStatusSnapshot | null;
  visible?: boolean;
  statusRefreshKey?: string | number;
}

const COPY_FEEDBACK_MS = 1800;

const formatPairingCode = (code: string): string => {
  const digits = code.replace(/\s+/g, '');
  if (digits.length === 6) {
    return `${digits.slice(0, 3)} ${digits.slice(3)}`;
  }
  return code;
};

const computeRemainingSeconds = (expiresAt: string, nowMs: number): number => {
  const targetMs = Date.parse(expiresAt);
  if (!Number.isFinite(targetMs)) return 0;
  return Math.max(0, Math.ceil((targetMs - nowMs) / 1000));
};

const formatRemainingTime = (seconds: number): string => {
  if (seconds <= 0) return '已过期';
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  if (mins > 0 && secs > 0) {
    return `${mins} 分 ${secs} 秒后过期`;
  }
  if (mins > 0) {
    return `${mins} 分钟后过期`;
  }
  return `${secs} 秒后过期`;
};

const formatReceiptText = (receipt: MobileLanSyncReceipt): string => {
  const parsed = dayjs(receipt.at);
  const timeText = parsed.isValid() ? parsed.format('HH:mm') : '';
  const timeSuffix = timeText ? ` · ${timeText}` : '';
  const deviceLabel = receipt.mobileDeviceName || '手机设备';

  if (receipt.kind === 'notes') {
    const count = receipt.notesSynced ?? 0;
    return `最近同步：${deviceLabel} · 笔记 ${count} 篇${timeSuffix}`;
  }
  if (receipt.kind === 'pair') {
    const keyNote = receipt.apiKeyTransferred ? '（已同步 AI 密钥）' : '';
    return `最近配对：${deviceLabel}${keyNote}${timeSuffix}`;
  }
  const applied = receipt.appliedCount ?? 0;
  const pulled = receipt.pulledCount ?? 0;
  return `最近同步：${deviceLabel} · 写入 ${applied} 条，拉取 ${pulled} 条${timeSuffix}`;
};

export const MobileLanSyncPanel: React.FC<MobileLanSyncPanelProps> = ({
  search,
  disabled = false,
  initialStatus,
  visible = true,
  statusRefreshKey,
}) => {
  const [status, setStatus] = useState<MobileLanSyncStatusSnapshot | null>(
    initialStatus ?? null,
  );
  const [toggling, setToggling] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [togglingApiKey, setTogglingApiKey] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const mountedRef = useRef(true);
  const statusSeqRef = useRef(0);
  const mutationSeqRef = useRef(0);
  const mutationInFlightRef = useRef(false);
  const pendingStatusRefreshRef = useRef(false);
  const visibilityEpochRef = useRef(0);
  const codeCopyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const urlCopyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevInitialStatusRef = useRef(initialStatus);

  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const initialStatusRef = useRef(initialStatus);
  initialStatusRef.current = initialStatus;

  const isRunning = Boolean(status?.running);
  const pairing = isRunning ? status?.pairing ?? null : null;
  const pairingCode = pairing?.pairingCode ?? null;
  const hostUrl = pairing?.hostUrl ?? (isRunning ? status?.hostUrl ?? null : null);
  const expiresAtMs = pairing?.expiresAt ? Date.parse(pairing.expiresAt) : Number.NaN;

  const currentPairingCodeRef = useRef<string | null>(pairingCode);
  currentPairingCodeRef.current = pairingCode;
  const currentHostUrlRef = useRef<string | null>(hostUrl);
  currentHostUrlRef.current = hostUrl;

  const runStatusFetch = useCallback(() => {
    if (
      !mountedRef.current ||
      !visibleRef.current ||
      initialStatusRef.current !== undefined
    ) {
      return;
    }
    const getStatus = window.electronAPI?.mobileSyncGetStatus;
    if (!getStatus) return;

    const fetchSeq = ++statusSeqRef.current;
    const visibilityEpoch = visibilityEpochRef.current;
    void getStatus()
      .then((snapshot) => {
        if (
          mountedRef.current &&
          visibleRef.current &&
          initialStatusRef.current === undefined &&
          visibilityEpoch === visibilityEpochRef.current &&
          fetchSeq === statusSeqRef.current
        ) {
          setStatus(snapshot);
          setFetchError(null);
          setNowMs(Date.now());
        }
      })
      .catch((error) => {
        if (
          mountedRef.current &&
          visibleRef.current &&
          initialStatusRef.current === undefined &&
          visibilityEpoch === visibilityEpochRef.current &&
          fetchSeq === statusSeqRef.current
        ) {
          setFetchError(toAppUserFriendlyError(error, '读取手机同步状态失败'));
        }
      });
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (codeCopyTimerRef.current) clearTimeout(codeCopyTimerRef.current);
      if (urlCopyTimerRef.current) clearTimeout(urlCopyTimerRef.current);
    };
  }, []);

  // 面板隐藏时清理瞬态反馈与复制定时器，并作废在途状态拉取与变更错误反馈
  useEffect(() => {
    if (!visible) {
      visibilityEpochRef.current += 1;
      setCopiedCode(false);
      setCopiedUrl(false);
      setActionError(null);
      setFetchError(null);
      if (codeCopyTimerRef.current) {
        clearTimeout(codeCopyTimerRef.current);
        codeCopyTimerRef.current = null;
      }
      if (urlCopyTimerRef.current) {
        clearTimeout(urlCopyTimerRef.current);
        urlCopyTimerRef.current = null;
      }
      pendingStatusRefreshRef.current = false;
      mutationSeqRef.current += 1;
    }
  }, [visible]);

  useEffect(() => {
    if (initialStatus !== undefined && initialStatus !== prevInitialStatusRef.current) {
      prevInitialStatusRef.current = initialStatus;
      statusSeqRef.current += 1;
      setStatus(initialStatus);
      setNowMs(Date.now());
    }
  }, [initialStatus]);

  // 挂载时订阅主进程实时状态推送（不随 initialStatus 变动重复拆装）
  useEffect(() => {
    let cancelled = false;
    const unsubscribe = window.electronAPI?.mobileSyncSubscribeStatus?.((nextStatus) => {
      if (cancelled || !mountedRef.current) return;
      statusSeqRef.current += 1;
      setStatus(nextStatus);
      setActionError(null);
      setFetchError(null);
      setNowMs(Date.now());
    });
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, []);

  // 未注入 initialStatus 且可见时拉取同步状态（初始挂载、关闭重开、AI 密钥或服务商切换时刷新）
  useEffect(() => {
    if (initialStatus !== undefined || !visible) {
      pendingStatusRefreshRef.current = false;
      return;
    }
    if (mutationInFlightRef.current) {
      pendingStatusRefreshRef.current = true;
      return;
    }
    pendingStatusRefreshRef.current = false;
    runStatusFetch();
  }, [initialStatus, visible, statusRefreshKey, runStatusFetch]);

  // 配对码或地址变更 / 停止时立即清除旧的“已复制”提示
  useEffect(() => {
    setCopiedCode(false);
    if (codeCopyTimerRef.current) {
      clearTimeout(codeCopyTimerRef.current);
      codeCopyTimerRef.current = null;
    }
  }, [pairingCode]);

  useEffect(() => {
    setCopiedUrl(false);
    if (urlCopyTimerRef.current) {
      clearTimeout(urlCopyTimerRef.current);
      urlCopyTimerRef.current = null;
    }
  }, [hostUrl]);

  useLayoutEffect(() => {
    if (!visible || !isRunning || pairing?.locked || !Number.isFinite(expiresAtMs)) {
      return undefined;
    }
    const now = Date.now();
    setNowMs(now);
    if (now >= expiresAtMs) {
      return undefined;
    }
    const timer = window.setInterval(() => {
      const nextNow = Date.now();
      setNowMs(nextNow);
      if (nextNow >= expiresAtMs) {
        window.clearInterval(timer);
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [visible, isRunning, pairing?.locked, expiresAtMs]);

  const remainingSeconds = pairing ? computeRemainingSeconds(pairing.expiresAt, nowMs) : 0;
  const isExpired = Boolean(pairing && !pairing.locked && remainingSeconds <= 0);
  const isPairingInactive = Boolean(pairing && (pairing.locked || isExpired));

  const qrSvg = useMemo(() => {
    if (!pairing?.qrPayload) return null;
    try {
      const matrix = encodeQrMatrix(pairing.qrPayload, 'M');
      return buildQrSvgPath(matrix.modules, 4);
    } catch {
      try {
        const matrix = encodeQrMatrix(pairing.qrPayload, 'L');
        return buildQrSvgPath(matrix.modules, 4);
      } catch {
        return null;
      }
    }
  }, [pairing?.qrPayload]);

  const isBusy = toggling || refreshing || togglingApiKey || revoking;

  const runSerializedMutation = async (
    setPending: React.Dispatch<React.SetStateAction<boolean>>,
    fallbackError: string,
    executor: () => Promise<MobileLanSyncStatusSnapshot>,
  ): Promise<void> => {
    if (disabled || mutationInFlightRef.current) return;
    mutationInFlightRef.current = true;
    setActionError(null);
    setFetchError(null);
    setPending(true);
    const reqSeq = ++statusSeqRef.current;
    const mutSeq = ++mutationSeqRef.current;
    const visibilityEpoch = visibilityEpochRef.current;
    try {
      const next = await executor();
      if (mountedRef.current && reqSeq === statusSeqRef.current) {
        setStatus(next);
        setNowMs(Date.now());
      }
    } catch (error) {
      if (
        mountedRef.current &&
        visibleRef.current &&
        visibilityEpoch === visibilityEpochRef.current &&
        mutSeq === mutationSeqRef.current
      ) {
        setActionError(toAppUserFriendlyError(error, fallbackError));
      }
    } finally {
      mutationInFlightRef.current = false;
      if (mountedRef.current) {
        setPending(false);
      }
      if (
        pendingStatusRefreshRef.current &&
        mountedRef.current &&
        visibleRef.current &&
        initialStatusRef.current === undefined
      ) {
        pendingStatusRefreshRef.current = false;
        runStatusFetch();
      }
    }
  };

  const handleToggleRunning = (nextChecked: boolean) =>
    runSerializedMutation(
      setToggling,
      nextChecked ? '开启同 Wi-Fi 同步失败，请稍后重试' : '关闭同 Wi-Fi 同步失败',
      async () => {
        const api = window.electronAPI;
        if (nextChecked) {
          if (!api?.mobileSyncStart) {
            throw new Error('当前环境暂不支持同 Wi-Fi 同步');
          }
          return api.mobileSyncStart(
            status ? { allowApiKeyTransfer: Boolean(status.allowApiKeyTransfer) } : undefined,
          );
        }
        if (!api?.mobileSyncStop) {
          throw new Error('当前环境暂不支持关闭同 Wi-Fi 同步');
        }
        return api.mobileSyncStop();
      },
    );

  const handleRefreshPairing = () =>
    runSerializedMutation(
      setRefreshing,
      '刷新配对码失败，请稍后重试',
      async () => {
        const api = window.electronAPI;
        if (!api?.mobileSyncRefreshPairing) {
          throw new Error('当前环境暂不支持刷新配对码');
        }
        return api.mobileSyncRefreshPairing();
      },
    );

  const handleToggleAllowApiKey = (nextChecked: boolean) =>
    runSerializedMutation(
      setTogglingApiKey,
      '更新 AI 密钥同步开关失败',
      async () => {
        const api = window.electronAPI;
        if (!api?.mobileSyncSetAllowApiKey) {
          throw new Error('当前环境暂不支持切换 AI 密钥同步');
        }
        return api.mobileSyncSetAllowApiKey(nextChecked);
      },
    );

  const handleRevokeSessions = () =>
    runSerializedMutation(
      setRevoking,
      '断开已配对设备失败，请重试',
      async () => {
        const api = window.electronAPI;
        if (!api?.mobileSyncRevokeSessions) {
          throw new Error('当前环境暂不支持断开手机连接');
        }
        return api.mobileSyncRevokeSessions();
      },
    );

  const handleCopyPairingCode = async () => {
    const codeToCopy = currentPairingCodeRef.current;
    if (!codeToCopy) return;
    const visibilityEpoch = visibilityEpochRef.current;
    setActionError(null);
    setFetchError(null);
    try {
      await copyTextSafely(codeToCopy);
      if (
        !mountedRef.current ||
        !visibleRef.current ||
        visibilityEpoch !== visibilityEpochRef.current ||
        currentPairingCodeRef.current !== codeToCopy
      ) {
        return;
      }
      setCopiedCode(true);
      if (codeCopyTimerRef.current) clearTimeout(codeCopyTimerRef.current);
      codeCopyTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setCopiedCode(false);
        codeCopyTimerRef.current = null;
      }, COPY_FEEDBACK_MS);
    } catch (error) {
      if (
        mountedRef.current &&
        visibleRef.current &&
        visibilityEpoch === visibilityEpochRef.current &&
        currentPairingCodeRef.current === codeToCopy
      ) {
        setActionError(toAppUserFriendlyError(error, '复制配对码失败，请手动输入'));
      }
    }
  };

  const handleCopyHostUrl = async () => {
    const urlToCopy = currentHostUrlRef.current;
    if (!urlToCopy) return;
    const visibilityEpoch = visibilityEpochRef.current;
    setActionError(null);
    setFetchError(null);
    try {
      await copyTextSafely(urlToCopy);
      if (
        !mountedRef.current ||
        !visibleRef.current ||
        visibilityEpoch !== visibilityEpochRef.current ||
        currentHostUrlRef.current !== urlToCopy
      ) {
        return;
      }
      setCopiedUrl(true);
      if (urlCopyTimerRef.current) clearTimeout(urlCopyTimerRef.current);
      urlCopyTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setCopiedUrl(false);
        urlCopyTimerRef.current = null;
      }, COPY_FEEDBACK_MS);
    } catch (error) {
      if (
        mountedRef.current &&
        visibleRef.current &&
        visibilityEpoch === visibilityEpochRef.current &&
        currentHostUrlRef.current === urlToCopy
      ) {
        setActionError(toAppUserFriendlyError(error, '复制地址失败，请手动输入'));
      }
    }
  };

  const pairedDevices = status?.pairedDevices ?? [];
  const lastReceipt = status?.lastReceipt ?? null;
  const showDevicesRow = pairedDevices.length > 0 || lastReceipt !== null;
  const displayError = actionError ?? fetchError ?? (status?.error ? status.error : null);
  const toggleMatched = search.matchesItem('data-mobile-sync-toggle');
  const apiKeyMatched = search.matchesItem('data-mobile-sync-apikey');

  const deviceNamesText = pairedDevices
    .map((item) => item.mobileDeviceName || item.mobileDeviceId)
    .join('、');

  return (
    <SettingsGroup
      title="手机同 Wi-Fi 同步"
      hidden={!search.matchesGroup('data-mobile-sync')}
      testId="mobile-lan-sync-group"
      titleExtra={(
        <span className={`inline-state${isRunning ? '' : ' inline-state--muted'}`}>
          <span className="inline-state__dot" aria-hidden="true" />
          <span>{isRunning ? '运行中' : '未开启'}</span>
        </span>
      )}
    >
      <SettingsRow
        name="开启同 Wi-Fi 同步"
        htmlFor="mobile-sync-toggle-switch"
        description="电脑与手机连同一 Wi-Fi 后扫码或输入配对码，双向同步记录与笔记"
        hidden={!toggleMatched}
        testId="mobile-sync-toggle-row"
        control={(
          <DSSwitch
            id="mobile-sync-toggle-switch"
            data-testid="mobile-sync-toggle-switch"
            aria-label="开启同 Wi-Fi 同步"
            checked={isRunning}
            disabled={disabled || isBusy}
            onChange={(checked) => void handleToggleRunning(checked)}
          />
        )}
      />

      {isRunning && toggleMatched ? (
        pairing ? (
          <div className="sub-panel mobile-sync-panel" data-testid="mobile-sync-pairing-panel">
            <div
              className={`mobile-sync-panel__grid${qrSvg ? '' : ' mobile-sync-panel__grid--no-qr'}`}
            >
              {qrSvg ? (
                <div className="mobile-sync-qr-col">
                  <div
                    className={`mobile-sync-qr-frame${isPairingInactive ? ' is-inactive' : ''}`}
                  >
                    <svg
                      role="img"
                      aria-label="手机同步配对二维码"
                      viewBox={`0 0 ${qrSvg.viewBoxSize} ${qrSvg.viewBoxSize}`}
                      width={148}
                      height={148}
                      className="mobile-sync-qr-svg"
                      shapeRendering="crispEdges"
                    >
                      <rect width={qrSvg.viewBoxSize} height={qrSvg.viewBoxSize} fill="#FFFFFF" />
                      <path d={qrSvg.pathData} fill="#1B1C1A" />
                    </svg>
                  </div>
                </div>
              ) : null}

              <div className="mobile-sync-info-col">
                <div className="mobile-sync-code-block">
                  <div className="mobile-sync-code-head">
                    <span className="mobile-sync-label">配对码</span>
                    <span
                      data-testid="mobile-sync-pairing-expiry"
                      className={
                        pairing.locked
                          ? 'plain-status plain-status--danger'
                          : isExpired
                            ? 'plain-status plain-status--warn'
                            : 'meta-text mobile-sync-countdown'
                      }
                    >
                      {pairing.locked
                        ? '尝试次数过多已锁定'
                        : formatRemainingTime(remainingSeconds)}
                    </span>
                  </div>
                  <div
                    className={`mobile-sync-code-digits${isPairingInactive ? ' is-inactive' : ''}`}
                    data-testid="mobile-sync-pairing-code"
                  >
                    {formatPairingCode(pairing.pairingCode)}
                  </div>
                </div>

                <div className="mobile-sync-actions btn-group">
                  <DSButton
                    intent="solid"
                    mode="outlined"
                    size="sm"
                    icon={copiedCode ? 'check-circle-filled' : 'copy'}
                    disabled={disabled || isBusy || isPairingInactive}
                    onClick={() => void handleCopyPairingCode()}
                  >
                    {copiedCode ? '已复制' : '复制配对码'}
                  </DSButton>
                  <DSButton
                    intent="solid"
                    mode="outlined"
                    size="sm"
                    icon="refresh"
                    loading={refreshing}
                    disabled={disabled || isBusy}
                    onClick={() => void handleRefreshPairing()}
                  >
                    刷新配对码
                  </DSButton>
                </div>

                {hostUrl ? (
                  <div className="mobile-sync-address-row">
                    <div className="mobile-sync-address-copy">
                      <span className="mobile-sync-label">局域网地址</span>
                      <code
                        className="path-display mobile-sync-host-url"
                        data-testid="mobile-sync-host-url"
                      >
                        {hostUrl}
                      </code>
                    </div>
                    <DSButton
                      intent="solid"
                      mode="outlined"
                      size="sm"
                      icon={copiedUrl ? 'check-circle-filled' : 'copy'}
                      disabled={disabled || isBusy}
                      onClick={() => void handleCopyHostUrl()}
                    >
                      {copiedUrl ? '已复制' : '复制地址'}
                    </DSButton>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        ) : (
          <div className="sub-panel mobile-sync-panel" data-testid="mobile-sync-pairing-empty">
            <div className="mobile-sync-empty-row">
              <div className="mobile-sync-address-copy">
                <span className="mobile-sync-label">
                  {hostUrl ? '局域网地址' : '配对码待生成'}
                </span>
                {hostUrl ? (
                  <code
                    className="path-display mobile-sync-host-url"
                    data-testid="mobile-sync-host-url"
                  >
                    {hostUrl}
                  </code>
                ) : (
                  <span className="meta-text">当前尚未生成配对码，重新生成后即可扫码连接</span>
                )}
              </div>
              <div className="mobile-sync-actions btn-group">
                {hostUrl ? (
                  <DSButton
                    intent="solid"
                    mode="outlined"
                    size="sm"
                    icon={copiedUrl ? 'check-circle-filled' : 'copy'}
                    disabled={disabled || isBusy}
                    onClick={() => void handleCopyHostUrl()}
                  >
                    {copiedUrl ? '已复制' : '复制地址'}
                  </DSButton>
                ) : null}
                <DSButton
                  intent="solid"
                  mode="outlined"
                  size="sm"
                  icon="refresh"
                  loading={refreshing}
                  disabled={disabled || isBusy}
                  onClick={() => void handleRefreshPairing()}
                >
                  生成配对码
                </DSButton>
              </div>
            </div>
          </div>
        )
      ) : null}

      <SettingsRow
        name="同步桌面 AI 密钥"
        htmlFor="mobile-sync-allow-apikey-switch"
        description={(
          <>
            默认关闭；开启后仅在本次配对时加密传输当前 AI 密钥，不写入本地备份
            {status && !status.hasDesktopAiApiKey ? (
              <span className="mobile-sync-inline-note"> · 桌面端尚未保存 AI 密钥</span>
            ) : null}
          </>
        )}
        hidden={!apiKeyMatched}
        testId="mobile-sync-apikey-row"
        control={(
          <DSSwitch
            id="mobile-sync-allow-apikey-switch"
            data-testid="mobile-sync-allow-apikey-switch"
            aria-label="同步桌面 AI 密钥"
            checked={Boolean(status?.allowApiKeyTransfer)}
            disabled={disabled || isBusy}
            onChange={(checked) => void handleToggleAllowApiKey(checked)}
          />
        )}
      />

      {showDevicesRow ? (
        <SettingsRow
          name={pairedDevices.length > 0 ? `已配对设备（${pairedDevices.length}）` : '最近同步记录'}
          description={(
            <span className="mobile-sync-devices-meta">
              {pairedDevices.length > 0 ? (
                <span className="mobile-sync-device-names">{deviceNamesText}</span>
              ) : null}
              {lastReceipt ? (
                <span className="mobile-sync-receipt" data-testid="mobile-sync-last-receipt">
                  {formatReceiptText(lastReceipt)}
                </span>
              ) : null}
            </span>
          )}
          stackNarrow
          hidden={!toggleMatched}
          testId="mobile-sync-devices-row"
          control={pairedDevices.length > 0 ? (
            <DSButton
              intent="solid"
              mode="outlined"
              size="sm"
              icon="close"
              loading={revoking}
              disabled={disabled || isBusy}
              onClick={() => void handleRevokeSessions()}
            >
              断开设备
            </DSButton>
          ) : null}
        />
      ) : null}

      {displayError ? (
        <div role="alert" className="mobile-sync-error" data-testid="mobile-sync-error">
          <FigmaIcon name="warning" size={14} className="mobile-sync-error__icon" />
          <span>{displayError}</span>
        </div>
      ) : null}
    </SettingsGroup>
  );
};

export default MobileLanSyncPanel;
