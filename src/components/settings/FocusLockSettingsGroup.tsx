import React from 'react';
import dayjs from 'dayjs';
import {
  DEFAULT_FOCUS_LOCK_SETTINGS,
  FOCUS_LOCK_APP_PRESETS,
  FOCUS_LOCK_MAX_EARLY_EXIT_LOGS,
  FOCUS_LOCK_MAX_RULES,
  FOCUS_LOCK_SITE_PRESETS,
  normalizeFocusLockSettings,
  normalizeProcessIdentifier,
  normalizeSitePattern,
  isSystemExemptProcess,
  type FocusLockEarlyExitEntry,
  type FocusLockEmergencyUnlockMode,
  type FocusLockExtensionPairingInfo,
  type FocusLockExtensionStatus,
  type FocusLockListMode,
  type FocusLockMode,
  type FocusLockSettings,
} from '../../shared/focusLockTypes';
import { parseSitePattern } from '../../shared/focusLockUrlMatch';
import type { AppSettings, AppSettingsPatch } from '../../types';
import { DSButton, DSInput, DSSwitch, FigmaIcon } from '../design-system';
import {
  SettingsGroup,
  SettingsRow,
  SettingsSegmentedRadio,
  SettingsStepper,
} from './SettingsControls';
import { copyTextSafely } from './clipboardUtils';
import type { SettingsSearchMatchState } from './settingsSearch';
import type { CommitSettingsOptions } from './useSettingsAutosave';

interface FocusLockSettingsGroupProps {
  settings: AppSettings;
  search: SettingsSearchMatchState;
  resetSessionToken?: number;
  onCommit: (patch: AppSettingsPatch | null, options?: CommitSettingsOptions) => void;
}

const DEFAULT_LOCK_MODE_OPTIONS = [
  { value: 'off', label: '关闭' },
  { value: 'offscreen', label: '离屏锁屏' },
  { value: 'work-focus', label: '工作防分心' },
] as const;

const LIST_MODE_OPTIONS = [
  { value: 'blacklist', label: '黑名单（仅拦截以下）' },
  { value: 'whitelist', label: '白名单（仅放行以下）' },
] as const;

const EARLY_EXIT_MODE_LABELS: Record<FocusLockEarlyExitEntry['mode'], string> = {
  offscreen: '离屏锁屏',
  'work-focus': '工作防分心',
};

const EARLY_EXIT_METHOD_LABELS: Record<FocusLockEarlyExitEntry['method'], string> = {
  grace: '反悔期取消',
  cooldown_reason: '冷静解锁',
  hold_5s: '长按解锁',
};

const formatEarlyExitTime = (iso: string): string => {
  const parsed = dayjs(iso);
  return parsed.isValid() ? parsed.format('YYYY-MM-DD HH:mm') : iso;
};

const formatFocusedDuration = (seconds: number): string => {
  const safeSeconds = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0));
  if (safeSeconds < 60) {
    return `${safeSeconds} 秒`;
  }
  const totalMinutes = Math.floor(safeSeconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0) {
    return minutes > 0 ? `${hours} 小时 ${minutes} 分钟` : `${hours} 小时`;
  }
  return `${totalMinutes} 分钟`;
};

export const FocusLockSettingsGroup: React.FC<FocusLockSettingsGroupProps> = ({
  settings,
  search,
  resetSessionToken,
  onCommit,
}) => {
  const lock = normalizeFocusLockSettings(settings.focus?.lock, DEFAULT_FOCUS_LOCK_SETTINGS);
  const [appInput, setAppInput] = React.useState('');
  const [siteInput, setSiteInput] = React.useState('');
  const [exceptionInput, setExceptionInput] = React.useState('');
  const [feedback, setFeedback] = React.useState<string | null>(null);
  const [pairing, setPairing] = React.useState<FocusLockExtensionPairingInfo | null>(null);
  const [showToken, setShowToken] = React.useState(false);
  const [exporting, setExporting] = React.useState(false);
  const [rotatingToken, setRotatingToken] = React.useState(false);
  const [earlyExitLogs, setEarlyExitLogs] = React.useState<FocusLockEarlyExitEntry[]>([]);
  const mountedRef = React.useRef(true);
  const exportingRef = React.useRef(false);
  const rotatingTokenRef = React.useRef(false);
  const pairingSeqRef = React.useRef(0);
  const earlyExitLogsSeqRef = React.useRef(0);
  const prevResetSessionTokenRef = React.useRef(resetSessionToken);
  const latestLiveExtStatusRef = React.useRef<FocusLockExtensionStatus | null>(null);
  const lastLockActiveRef = React.useRef(false);

  React.useEffect(() => {
    if (
      resetSessionToken !== undefined
      && resetSessionToken !== prevResetSessionTokenRef.current
    ) {
      prevResetSessionTokenRef.current = resetSessionToken;
      setShowToken(false);
      setAppInput('');
      setSiteInput('');
      setExceptionInput('');
      setFeedback(null);
    }
  }, [resetSessionToken]);

  const commitLock = React.useCallback((patch: Partial<FocusLockSettings>, immediate = true) => {
    onCommit({
      focus: {
        lock: patch,
      },
    }, { immediate });
  }, [onCommit]);

  const loadEarlyExitLogs = React.useCallback(async () => {
    const seq = ++earlyExitLogsSeqRef.current;
    try {
      const logs = await window.electronAPI?.focusLockGetEarlyExitLogs?.();
      if (mountedRef.current && seq === earlyExitLogsSeqRef.current && Array.isArray(logs)) {
        setEarlyExitLogs(logs.slice(0, FOCUS_LOCK_MAX_EARLY_EXIT_LOGS));
      }
    } catch {
      // 浏览器测试环境忽略
    }
  }, []);

  React.useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;
    latestLiveExtStatusRef.current = null;

    const refreshPairing = async () => {
      const seq = ++pairingSeqRef.current;
      try {
        const info = await window.electronAPI?.focusLockGetExtensionPairing?.();
        if (cancelled || seq !== pairingSeqRef.current || !info) return;
        const liveStatus = latestLiveExtStatusRef.current;
        setPairing(
          liveStatus
            ? {
                ...info,
                connected: liveStatus.connected,
                port: liveStatus.bridgePort ?? info.port,
                extensionStatus: liveStatus,
              }
            : info,
        );
      } catch {
        // 浏览器测试环境忽略
      }
    };

    void refreshPairing();
    void loadEarlyExitLogs();

    const unsub = window.electronAPI?.focusLockSubscribe?.((snap) => {
      if (cancelled) return;
      latestLiveExtStatusRef.current = snap.extensionStatus;
      setPairing((prev) => prev
        ? {
            ...prev,
            connected: snap.extensionStatus.connected,
            port: snap.extensionStatus.bridgePort ?? prev.port,
            extensionStatus: snap.extensionStatus,
          }
        : prev);
      if (lastLockActiveRef.current && !snap.active) {
        void loadEarlyExitLogs();
      }
      lastLockActiveRef.current = Boolean(snap.active);
    });
    return () => {
      cancelled = true;
      mountedRef.current = false;
      unsub?.();
    };
  }, [loadEarlyExitLogs]);

  const unlockModeOptions = React.useMemo(() => ([
    { value: 'cooldown_reason', label: `严格冷静（${lock.cooldownSeconds}s + 原因）` },
    { value: 'hold_5s', label: `轻门槛（长按 ${lock.holdSeconds}s）` },
  ] as const), [lock.cooldownSeconds, lock.holdSeconds]);

  const addedAppKeys = React.useMemo(
    () => new Set(lock.appRules.map((item) => normalizeProcessIdentifier(item.name))),
    [lock.appRules],
  );

  const addedSitePatterns = React.useMemo(
    () => new Set(lock.siteRules.map((item) => normalizeSitePattern(item.pattern))),
    [lock.siteRules],
  );

  const hasEnabledAppRules = lock.appRules.some((item) => item.enabled);
  const hasEnabledSiteRules = lock.siteRules.some(
    (item) => item.enabled && parseSitePattern(item.pattern) !== null,
  );

  const addAppRule = (rawName: string, label?: string) => {
    const trimmed = rawName.trim();
    if (trimmed.length > 128) {
      setFeedback('软件名称或路径过长（最多 128 个字符），请缩短后再添加。');
      return;
    }
    const key = normalizeProcessIdentifier(trimmed);
    if (!key) return;
    if (isSystemExemptProcess(trimmed)) {
      setFeedback(
        lock.appListMode === 'whitelist'
          ? `「${trimmed}」属于系统基础或本软件进程，已自动永久放行，无需加入白名单。`
          : `「${trimmed}」属于系统基础或本软件进程，为防锁死不允许拦截。`,
      );
      return;
    }
    if (lock.appRules.some((item) => normalizeProcessIdentifier(item.name) === key)) {
      setFeedback(`「${label || trimmed}」已在软件规则名单中。`);
      return;
    }
    if (lock.appRules.length >= FOCUS_LOCK_MAX_RULES) {
      setFeedback(`桌面软件规则已达上限（最多 ${FOCUS_LOCK_MAX_RULES} 条），请先删除不用的规则再添加。`);
      return;
    }
    setFeedback(null);
    commitLock({
      appRules: [
        ...lock.appRules,
        { id: `app:${key}`, name: trimmed, ...(label ? { label } : {}), enabled: true },
      ],
    });
    setAppInput('');
  };

  const toggleAppRule = (id: string, enabled: boolean) => {
    commitLock({
      appRules: lock.appRules.map((item) => (item.id === id ? { ...item, enabled } : item)),
    });
  };

  const removeAppRule = (id: string) => {
    commitLock({
      appRules: lock.appRules.filter((item) => item.id !== id),
    });
  };

  const addSiteRule = (rawPattern: string, label?: string) => {
    const trimmed = rawPattern.trim();
    if (!trimmed) return;
    if (trimmed.length > 256) {
      setFeedback('网站规则过长（最多 256 个字符），请缩短后再添加。');
      return;
    }
    const normalized = normalizeSitePattern(trimmed);
    if (!normalized || !parseSitePattern(normalized)) {
      setFeedback('网站规则格式无效，请勿包含空格、*、|、^ 等特殊字符或非法端口/账号信息。');
      return;
    }
    if (normalized.length > 256) {
      setFeedback('网站规则过长（最多 256 个字符），请缩短后再添加。');
      return;
    }
    if (lock.siteRules.some((item) => item.pattern === normalized)) {
      setFeedback(`「${label || normalized}」已在网站规则名单中。`);
      return;
    }
    if (lock.siteRules.length >= FOCUS_LOCK_MAX_RULES) {
      setFeedback(`网站规则已达上限（最多 ${FOCUS_LOCK_MAX_RULES} 条），请先删除不用的规则再添加。`);
      return;
    }
    setFeedback(null);
    commitLock({
      siteRules: [
        ...lock.siteRules,
        { id: `site:${normalized}`, pattern: normalized, ...(label ? { label } : {}), enabled: true },
      ],
    });
    setSiteInput('');
  };

  const toggleSiteRule = (id: string, enabled: boolean) => {
    commitLock({
      siteRules: lock.siteRules.map((item) => (item.id === id ? { ...item, enabled } : item)),
    });
  };

  const removeSiteRule = (id: string) => {
    commitLock({
      siteRules: lock.siteRules.filter((item) => item.id !== id),
    });
  };

  const addExceptionRule = (rawPattern: string) => {
    const trimmed = rawPattern.trim();
    if (!trimmed) return;
    if (trimmed.length > 256) {
      setFeedback('学习例外路径过长（最多 256 个字符），请缩短后再添加。');
      return;
    }
    const normalized = normalizeSitePattern(trimmed);
    if (!normalized || !parseSitePattern(normalized)) {
      setFeedback('学习例外路径格式无效，请勿包含空格、*、|、^ 等特殊字符或非法端口/账号信息。');
      return;
    }
    if (normalized.length > 256) {
      setFeedback('学习例外路径过长（最多 256 个字符），请缩短后再添加。');
      return;
    }
    if (lock.siteAllowExceptions.some((item) => item.pattern === normalized)) {
      setFeedback(`「${normalized}」已在学习例外路径中。`);
      return;
    }
    if (lock.siteAllowExceptions.length >= FOCUS_LOCK_MAX_RULES) {
      setFeedback(`学习例外路径已达上限（最多 ${FOCUS_LOCK_MAX_RULES} 条），请先删除不用的路径再添加。`);
      return;
    }
    setFeedback(null);
    commitLock({
      siteAllowExceptions: [
        ...lock.siteAllowExceptions,
        { id: `allow:${normalized}`, pattern: normalized, enabled: true },
      ],
    });
    setExceptionInput('');
  };

  const removeExceptionRule = (id: string) => {
    commitLock({
      siteAllowExceptions: lock.siteAllowExceptions.filter((item) => item.id !== id),
    });
  };

  const handleCopyToken = async () => {
    if (!pairing?.token) return;
    try {
      await copyTextSafely(pairing.token);
      if (mountedRef.current) {
        setFeedback('已复制浏览器伴侣插件配对码，请粘贴到插件弹窗中完成连接。');
      }
    } catch {
      if (mountedRef.current) {
        setShowToken(true);
        setFeedback('复制失败，请手动选中下方配对码复制。');
      }
    }
  };

  const handleRotateToken = async () => {
    if (rotatingTokenRef.current) return;
    rotatingTokenRef.current = true;
    const seq = ++pairingSeqRef.current;
    setRotatingToken(true);
    try {
      const next = await window.electronAPI?.focusLockRotateExtensionToken?.();
      if (next && mountedRef.current && seq === pairingSeqRef.current) {
        setPairing(next);
        setFeedback('已重置配对码，旧插件需填入新配对码重新连接。');
      }
    } catch {
      if (mountedRef.current) {
        setFeedback('重置配对码失败，请重试。');
      }
    } finally {
      rotatingTokenRef.current = false;
      if (mountedRef.current) {
        setRotatingToken(false);
      }
    }
  };

  const handleExportExtension = async () => {
    if (exportingRef.current) return;
    exportingRef.current = true;
    setExporting(true);
    try {
      const result = await window.electronAPI?.focusLockExportExtension?.();
      if (!mountedRef.current) return;
      if (result?.ok && result.exportedDir) {
        setFeedback(`插件文件夹已导出到：${result.exportedDir}`);
      } else if (!result?.canceled) {
        setFeedback(result?.error ?? '导出插件文件夹失败，请重试。');
      }
    } catch {
      if (mountedRef.current) {
        setFeedback('导出插件文件夹失败，请重试。');
      }
    } finally {
      exportingRef.current = false;
      if (mountedRef.current) {
        setExporting(false);
      }
    }
  };

  const isCooldownMode = lock.emergencyUnlockMode === 'cooldown_reason';

  return (
    <SettingsGroup title="专注锁定" hidden={!search.matchesGroup('focus-lock')}>
      <SettingsRow
        name="默认锁定模式"
        description="开启专注时默认选中的锁定方式，仍可在专注页随时切换"
        stackNarrow
        hidden={!search.matchesItem('focus-lock-mode')}
        control={(
          <SettingsSegmentedRadio
            name="lm-opt-focus-lock-mode"
            ariaLabel="默认专注锁定模式"
            testId="settings-focus-lock-mode"
            options={DEFAULT_LOCK_MODE_OPTIONS}
            value={lock.defaultMode}
            onChange={(next) => commitLock({ defaultMode: next as FocusLockMode })}
          />
        )}
      />

      <div className="set-row-group" hidden={!search.matchesItem('focus-lock-unlock')}>
        <SettingsRow
          name="紧急解锁方式"
          description="均保留首分钟无责反悔期，且程序崩溃或重启后不自动死锁"
          stackNarrow
          control={(
            <SettingsSegmentedRadio
              name="lm-opt-focus-lock-unlock"
              ariaLabel="紧急解锁方式"
              testId="settings-focus-lock-unlock-mode"
              options={unlockModeOptions}
              value={lock.emergencyUnlockMode}
              onChange={(next) => commitLock({ emergencyUnlockMode: next as FocusLockEmergencyUnlockMode })}
            />
          )}
        />
        <div className="sub-row sub-row--wrap">
          {isCooldownMode ? (
            <>
              <span className="sub-row__label">冷静等待</span>
              <SettingsStepper
                id="settings-lock-cooldown"
                value={lock.cooldownSeconds}
                min={15}
                max={300}
                step={15}
                unit="秒"
                ariaLabel="冷静倒计时秒数"
                decreaseLabel="减少冷静倒计时秒数"
                increaseLabel="增加冷静倒计时秒数"
                onCommit={(next, immediate) => commitLock({ cooldownSeconds: next }, immediate)}
              />
              <span className="sub-row__label">最少字数</span>
              <SettingsStepper
                id="settings-lock-reason-len"
                value={lock.minReasonLength}
                min={6}
                max={120}
                step={2}
                unit="字"
                ariaLabel="放弃原因最少字数"
                decreaseLabel="减少放弃原因最少字数"
                increaseLabel="增加放弃原因最少字数"
                onCommit={(next, immediate) => commitLock({ minReasonLength: next }, immediate)}
              />
            </>
          ) : (
            <>
              <span className="sub-row__label">长按时长</span>
              <SettingsStepper
                id="settings-lock-hold-sec"
                value={lock.holdSeconds}
                min={3}
                max={15}
                step={1}
                unit="秒"
                ariaLabel="长按解锁秒数"
                decreaseLabel="减少长按解锁秒数"
                increaseLabel="增加长按解锁秒数"
                onCommit={(next, immediate) => commitLock({ holdSeconds: next }, immediate)}
              />
            </>
          )}
        </div>
      </div>

      <SettingsRow
        name="番茄钟休息时段自动暂时解锁"
        description="进入短休或长休时暂放软件与网站限制，下一轮专注自动重新上锁"
        htmlFor="settings-sw-lock-break"
        hidden={!search.matchesItem('focus-lock-break')}
        control={(
          <DSSwitch
            id="settings-sw-lock-break"
            aria-label="番茄钟休息时段自动暂时解锁"
            checked={lock.pauseDuringBreak}
            onChange={(checked) => commitLock({ pauseDuringBreak: checked })}
          />
        )}
      />

      <div className="focus-lock-rules-block" hidden={!search.matchesItem('focus-lock-apps')}>
        <SettingsRow
          name="桌面软件拦截规则"
          description={
            lock.appListMode === 'whitelist'
              ? '仅在工作防分心模式下生效；系统基础进程与本软件自动永久放行'
              : '仅在工作防分心模式下生效；系统外壳与本软件永久免拦'
          }
          stackNarrow
          control={(
            <SettingsSegmentedRadio
              name="lm-opt-focus-lock-app-list-mode"
              ariaLabel="桌面软件名单模式"
              testId="settings-focus-lock-app-list-mode"
              options={LIST_MODE_OPTIONS}
              value={lock.appListMode}
              onChange={(next) => commitLock({ appListMode: next as FocusLockListMode })}
            />
          )}
        />

        {lock.appListMode === 'whitelist' && !hasEnabledAppRules ? (
          <div className="focus-lock-warning-banner" role="status" data-testid="focus-lock-app-empty-whitelist-hint">
            <FigmaIcon name="warning" size={14} aria-hidden={true} />
            <span>当前名单为空，暂不拦截任何桌面软件；请至少添加并启用 1 条允许使用的软件规则。</span>
          </div>
        ) : null}

        <SettingsRow
          name="挡住同时顺手最小化退回任务栏"
          description="不强杀程序，避免对方未保存的文档或草稿丢失"
          htmlFor="settings-sw-lock-minimize-app"
          inner
          control={(
            <DSSwitch
              id="settings-sw-lock-minimize-app"
              aria-label="挡住同时顺手最小化退回任务栏"
              checked={lock.minimizeBlockedApp}
              onChange={(checked) => commitLock({ minimizeBlockedApp: checked })}
            />
          )}
        />

        <div className="focus-lock-presets">
          {FOCUS_LOCK_APP_PRESETS.map((preset) => {
            const added = addedAppKeys.has(normalizeProcessIdentifier(preset.name));
            return (
              <DSButton
                key={preset.name}
                intent={added ? 'themed' : 'solid'}
                mode={added ? 'secondary' : 'outlined'}
                size="sm"
                icon={added ? 'check' : 'plus'}
                disabled={added}
                aria-pressed={added}
                onClick={() => addAppRule(preset.name, preset.label)}
              >
                {added ? `${preset.label} · 已添加` : preset.label}
              </DSButton>
            );
          })}
        </div>

        <div className="focus-lock-add-row">
          <DSInput
            aria-label="添加桌面软件进程名"
            placeholder="输入进程名（如 WeChat.exe 或 com.tencent.xinWeChat）"
            value={appInput}
            data-testid="focus-lock-app-input"
            onChange={(event) => setAppInput(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key === 'Enter'
                && !event.nativeEvent.isComposing
                && event.nativeEvent.keyCode !== 229
                && event.keyCode !== 229
              ) {
                event.preventDefault();
                addAppRule(appInput);
              }
            }}
          />
          <DSButton
            intent="themed"
            mode="secondary"
            size="sm"
            icon="plus"
            data-testid="focus-lock-app-add-btn"
            onClick={() => addAppRule(appInput)}
          >
            添加软件
          </DSButton>
        </div>

        {lock.appRules.length > 0 ? (
          <ul className="focus-lock-rule-list" data-testid="focus-lock-app-list">
            {lock.appRules.map((rule) => (
              <li key={rule.id} className="focus-lock-rule-item">
                <div className="focus-lock-rule-item__info">
                  <span className="focus-lock-rule-item__title">{rule.label || rule.name}</span>
                  {rule.label ? <span className="focus-lock-rule-item__sub">{rule.name}</span> : null}
                </div>
                <div className="focus-lock-rule-item__ops">
                  <DSSwitch
                    aria-label={`启用软件规则 ${rule.label || rule.name}`}
                    checked={rule.enabled}
                    onChange={(checked) => toggleAppRule(rule.id, checked)}
                  />
                  <DSButton
                    intent="danger"
                    mode="outlined"
                    size="sm"
                    icon="trash"
                    iconOnly
                    aria-label={`删除软件规则 ${rule.label || rule.name}`}
                    onClick={() => removeAppRule(rule.id)}
                  />
                </div>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      <div className="focus-lock-rules-block" hidden={!search.matchesItem('focus-lock-sites')}>
        <SettingsRow
          name="网站拦截规则（配套浏览器小插件）"
          description="主软件退出或失联超过 45 秒后小插件自动恢复上网"
          stackNarrow
          control={(
            <SettingsSegmentedRadio
              name="lm-opt-focus-lock-site-list-mode"
              ariaLabel="网站名单模式"
              testId="settings-focus-lock-site-list-mode"
              options={LIST_MODE_OPTIONS}
              value={lock.siteListMode}
              onChange={(next) => commitLock({ siteListMode: next as FocusLockListMode })}
            />
          )}
        />

        {lock.siteListMode === 'whitelist' && !hasEnabledSiteRules ? (
          <div className="focus-lock-warning-banner" role="status" data-testid="focus-lock-site-empty-whitelist-hint">
            <FigmaIcon name="warning" size={14} aria-hidden={true} />
            <span>当前名单为空，暂不拦截任何网站；请至少添加并启用 1 条允许访问的网站规则。</span>
          </div>
        ) : null}

        <div className="focus-lock-presets">
          {FOCUS_LOCK_SITE_PRESETS.map((preset) => {
            const added = addedSitePatterns.has(normalizeSitePattern(preset.pattern));
            return (
              <DSButton
                key={preset.pattern}
                intent={added ? 'themed' : 'solid'}
                mode={added ? 'secondary' : 'outlined'}
                size="sm"
                icon={added ? 'check' : 'plus'}
                disabled={added}
                aria-pressed={added}
                onClick={() => addSiteRule(preset.pattern, preset.label)}
              >
                {added ? `${preset.label} · 已添加` : preset.label}
              </DSButton>
            );
          })}
        </div>

        <div className="focus-lock-add-row">
          <DSInput
            aria-label="添加网站域名或路径"
            placeholder="输入域名或路径（如 bilibili.com、weibo.com）"
            value={siteInput}
            data-testid="focus-lock-site-input"
            onChange={(event) => setSiteInput(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key === 'Enter'
                && !event.nativeEvent.isComposing
                && event.nativeEvent.keyCode !== 229
                && event.keyCode !== 229
              ) {
                event.preventDefault();
                addSiteRule(siteInput);
              }
            }}
          />
          <DSButton
            intent="themed"
            mode="secondary"
            size="sm"
            icon="plus"
            data-testid="focus-lock-site-add-btn"
            onClick={() => addSiteRule(siteInput)}
          >
            添加网站
          </DSButton>
        </div>

        {lock.siteRules.length > 0 ? (
          <ul className="focus-lock-rule-list" data-testid="focus-lock-site-list">
            {lock.siteRules.map((rule) => (
              <li key={rule.id} className="focus-lock-rule-item">
                <div className="focus-lock-rule-item__info">
                  <span className="focus-lock-rule-item__title">{rule.label || rule.pattern}</span>
                  {rule.label ? <span className="focus-lock-rule-item__sub">{rule.pattern}</span> : null}
                </div>
                <div className="focus-lock-rule-item__ops">
                  <DSSwitch
                    aria-label={`启用网站规则 ${rule.label || rule.pattern}`}
                    checked={rule.enabled}
                    onChange={(checked) => toggleSiteRule(rule.id, checked)}
                  />
                  <DSButton
                    intent="danger"
                    mode="outlined"
                    size="sm"
                    icon="trash"
                    iconOnly
                    aria-label={`删除网站规则 ${rule.label || rule.pattern}`}
                    onClick={() => removeSiteRule(rule.id)}
                  />
                </div>
              </li>
            ))}
          </ul>
        ) : null}

        <div className="focus-lock-exceptions">
          <div className="focus-lock-exceptions__head">
            <span className="focus-lock-exceptions__title">学习例外放行路径</span>
          </div>
          <div className="focus-lock-add-row">
            <DSInput
              aria-label="添加学习例外路径"
              placeholder="例如 bilibili.com/video/BV1xx（拦截首页但放行该课程页）"
              value={exceptionInput}
              data-testid="focus-lock-exception-input"
              onChange={(event) => setExceptionInput(event.target.value)}
              onKeyDown={(event) => {
                if (
                  event.key === 'Enter'
                  && !event.nativeEvent.isComposing
                  && event.nativeEvent.keyCode !== 229
                  && event.keyCode !== 229
                ) {
                  event.preventDefault();
                  addExceptionRule(exceptionInput);
                }
              }}
            />
            <DSButton
              intent="solid"
              mode="outlined"
              size="sm"
              icon="plus"
              data-testid="focus-lock-exception-add-btn"
              onClick={() => addExceptionRule(exceptionInput)}
            >
              添加例外
            </DSButton>
          </div>
          {lock.siteAllowExceptions.length > 0 ? (
            <ul className="focus-lock-rule-list" data-testid="focus-lock-exception-list">
              {lock.siteAllowExceptions.map((item) => (
                <li key={item.id} className="focus-lock-rule-item">
                  <span className="focus-lock-rule-item__title">{item.pattern}</span>
                  <DSButton
                    intent="danger"
                    mode="outlined"
                    size="sm"
                    icon="trash"
                    iconOnly
                    aria-label={`删除学习例外 ${item.pattern}`}
                    onClick={() => removeExceptionRule(item.id)}
                  />
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>

      <div className="focus-lock-extension-box" hidden={!search.matchesItem('focus-lock-extension')}>
        <div className="focus-lock-extension-box__top">
          <div className="focus-lock-extension-box__status">
            <span
              className={`focus-lock-status-dot${pairing?.connected ? ' is-online' : ''}`}
              aria-hidden="true"
            />
            <span>
              浏览器伴侣小插件（Chrome / Edge）：
              {pairing?.connected
                ? `已连接${pairing.extensionStatus.extensionVersion ? ` · v${pairing.extensionStatus.extensionVersion}` : ''}`
                : '未连接'}
            </span>
          </div>
          <div className="focus-lock-extension-box__actions">
            <DSButton
              intent="themed"
              mode="secondary"
              size="sm"
              icon="folder-open"
              loading={exporting}
              disabled={exporting}
              data-testid="focus-lock-export-ext-btn"
              onClick={() => void handleExportExtension()}
            >
              一键导出插件文件夹
            </DSButton>
            <DSButton
              intent="solid"
              mode="outlined"
              size="sm"
              icon="copy"
              disabled={!pairing?.token}
              data-testid="focus-lock-copy-token-btn"
              onClick={() => void handleCopyToken()}
            >
              复制配对码
            </DSButton>
            <DSButton
              intent="solid"
              mode="outlined"
              size="sm"
              icon="refresh"
              loading={rotatingToken}
              disabled={rotatingToken}
              data-testid="focus-lock-rotate-token-btn"
              onClick={() => void handleRotateToken()}
            >
              重置配对码
            </DSButton>
          </div>
        </div>

        {pairing ? (
          <div className="focus-lock-pairing-details">
            <div className="focus-lock-bridge-meta" data-testid="focus-lock-bridge-port">
              <span>本地连接端口：</span>
              <code>{pairing.port ? `127.0.0.1:${pairing.port}` : '暂未就绪'}</code>
            </div>
            {pairing.token ? (
              <div className="focus-lock-token-row">
                <span className="focus-lock-token-row__label">配对码</span>
                <DSInput
                  readOnly
                  aria-label="浏览器伴侣插件配对码"
                  data-testid="focus-lock-token-input"
                  className="focus-lock-token-row__input"
                  value={showToken ? pairing.token : '••••••••••••••••'}
                  onFocus={(event) => {
                    if (showToken) event.currentTarget.select();
                  }}
                  onClick={(event) => {
                    if (showToken) event.currentTarget.select();
                  }}
                />
                <DSButton
                  intent="solid"
                  mode="outlined"
                  size="sm"
                  icon={showToken ? 'eye-off' : 'eye'}
                  aria-pressed={showToken}
                  data-testid="focus-lock-toggle-token-btn"
                  onClick={() => setShowToken((prev) => !prev)}
                >
                  {showToken ? '隐藏' : '显示'}
                </DSButton>
              </div>
            ) : null}
          </div>
        ) : null}

        {pairing?.connected && pairing.extensionStatus.incognitoAllowed === false ? (
          <div className="focus-lock-extension-box__warn">
            <FigmaIcon name="warning" size={14} aria-hidden={true} />
            <span>尚未在浏览器中勾选「在无痕模式下启用」，无痕窗口将不受网站锁定规则约束。</span>
          </div>
        ) : null}

        <details className="set-disclosure">
          <summary className="set-disclosure__summary">
            <FigmaIcon name="chevron-right" size={14} className="set-disclosure__chevron" />
            <span className="set-disclosure__title">查看 3 步安装与配对向导</span>
          </summary>
          <div className="set-disclosure__body">
            <ol className="focus-lock-guide-list">
              <li>点击上方「一键导出插件文件夹」，选一个长期保留的本地文件夹保存。</li>
              <li>打开 Chrome（chrome://extensions）或 Edge（edge://extensions），打开右上角「开发者模式」，点击「加载已解压的扩展程序」并选中刚导出的文件夹。</li>
              <li>点击浏览器右上角的 青竹 插件图标，粘贴此处复制的配对码即可自动连上（建议同时在插件详情里开启「在无痕模式下启用」）。</li>
            </ol>
          </div>
        </details>
      </div>

      <div
        className="focus-lock-early-exit-section"
        hidden={search.isSearching && !search.matchesItem('focus-lock-unlock')}
      >
        <details
          className="set-disclosure"
          data-testid="focus-lock-early-exit-section"
          onToggle={(event) => {
            if (event.currentTarget.open) {
              void loadEarlyExitLogs();
            }
          }}
        >
          <summary className="set-disclosure__summary">
            <FigmaIcon name="chevron-right" size={14} className="set-disclosure__chevron" />
            <span className="set-disclosure__title">
              最近提前解锁记录（{earlyExitLogs.length} / {FOCUS_LOCK_MAX_EARLY_EXIT_LOGS} 条）
            </span>
          </summary>
          <div className="set-disclosure__body">
            {earlyExitLogs.length === 0 ? (
              <div className="focus-lock-empty-hint" data-testid="focus-lock-early-exit-empty">
                暂无提前解锁记录，继续保持专注节奏。
              </div>
            ) : (
              <ul className="focus-lock-early-exit-list" data-testid="focus-lock-early-exit-list">
                {earlyExitLogs.map((entry) => (
                  <li key={entry.id} className="focus-lock-early-exit-item">
                    <div className="focus-lock-early-exit-item__meta">
                      <span className="focus-lock-early-exit-item__time">
                        {formatEarlyExitTime(entry.exitedAtIso)}
                      </span>
                      <span className="focus-lock-early-exit-item__badge">
                        {EARLY_EXIT_MODE_LABELS[entry.mode] ?? entry.mode}
                      </span>
                      <span className="focus-lock-early-exit-item__badge">
                        {EARLY_EXIT_METHOD_LABELS[entry.method] ?? entry.method}
                      </span>
                      <span className="focus-lock-early-exit-item__duration">
                        已专注 {formatFocusedDuration(entry.focusedSeconds)}
                      </span>
                      {entry.selectionLabel ? (
                        <span className="focus-lock-early-exit-item__target">
                          {entry.selectionLabel}
                        </span>
                      ) : null}
                    </div>
                    <div className="focus-lock-early-exit-item__reason">
                      {entry.reason?.trim() || '未填写原因'}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </details>
      </div>

      {feedback ? (
        <div className="focus-lock-feedback" role="status" aria-live="polite" data-testid="focus-lock-feedback">
          {feedback}
        </div>
      ) : null}
    </SettingsGroup>
  );
};
