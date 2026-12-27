import React from 'react';
import {
  DEFAULT_FOCUS_LOCK_SETTINGS,
  FOCUS_LOCK_APP_PRESETS,
  FOCUS_LOCK_SITE_PRESETS,
  normalizeFocusLockSettings,
  normalizeProcessIdentifier,
  normalizeSitePattern,
  isSystemExemptProcess,
  type FocusLockEmergencyUnlockMode,
  type FocusLockExtensionPairingInfo,
  type FocusLockListMode,
  type FocusLockMode,
  type FocusLockSettings,
} from '../../shared/focusLockTypes';
import type { AppSettings, AppSettingsPatch } from '../../types';
import { DSButton, DSInput, DSSwitch, FigmaIcon } from '../design-system';
import {
  SettingsGroup,
  SettingsRow,
  SettingsSegmentedRadio,
  SettingsStepper,
} from './SettingsControls';
import type { SettingsSearchMatchState } from './settingsSearch';
import type { CommitSettingsOptions } from './useSettingsAutosave';

interface FocusLockSettingsGroupProps {
  settings: AppSettings;
  search: SettingsSearchMatchState;
  onCommit: (patch: AppSettingsPatch | null, options?: CommitSettingsOptions) => void;
}

const DEFAULT_LOCK_MODE_OPTIONS = [
  { value: 'off', label: '关闭' },
  { value: 'offscreen', label: '离屏锁屏' },
  { value: 'work-focus', label: '工作防分心' },
] as const;

const UNLOCK_MODE_OPTIONS = [
  { value: 'cooldown_reason', label: '严格冷静（60s + 原因）' },
  { value: 'hold_5s', label: '轻门槛（长按 5s）' },
] as const;

const LIST_MODE_OPTIONS = [
  { value: 'blacklist', label: '黑名单（仅拦截以下）' },
  { value: 'whitelist', label: '白名单（仅放行以下）' },
] as const;

export const FocusLockSettingsGroup: React.FC<FocusLockSettingsGroupProps> = ({
  settings,
  search,
  onCommit,
}) => {
  const lock = normalizeFocusLockSettings(settings.focus?.lock, DEFAULT_FOCUS_LOCK_SETTINGS);
  const [appInput, setAppInput] = React.useState('');
  const [siteInput, setSiteInput] = React.useState('');
  const [exceptionInput, setExceptionInput] = React.useState('');
  const [feedback, setFeedback] = React.useState<string | null>(null);
  const [pairing, setPairing] = React.useState<FocusLockExtensionPairingInfo | null>(null);
  const [exporting, setExporting] = React.useState(false);

  const commitLock = React.useCallback((patch: Partial<FocusLockSettings>, immediate = true) => {
    onCommit({
      focus: {
        lock: {
          ...lock,
          ...patch,
        },
      },
    }, { immediate });
  }, [lock, onCommit]);

  const refreshPairing = React.useCallback(async () => {
    try {
      const info = await window.electronAPI?.focusLockGetExtensionPairing?.();
      if (info) setPairing(info);
    } catch {
      // 浏览器测试环境忽略
    }
  }, []);

  React.useEffect(() => {
    void refreshPairing();
    const unsub = window.electronAPI?.focusLockSubscribe?.((snap) => {
      setPairing((prev) => prev
        ? {
            ...prev,
            connected: snap.extensionStatus.connected,
            port: snap.extensionStatus.bridgePort,
            extensionStatus: snap.extensionStatus,
          }
        : prev);
    });
    return () => {
      unsub?.();
    };
  }, [refreshPairing]);

  const addAppRule = (rawName: string, label?: string) => {
    const trimmed = rawName.trim();
    const key = normalizeProcessIdentifier(trimmed);
    if (!key) return;
    if (isSystemExemptProcess(trimmed)) {
      setFeedback(`「${trimmed}」属于系统基础或本软件进程，为防锁死不允许拦截。`);
      return;
    }
    if (lock.appRules.some((item) => normalizeProcessIdentifier(item.name) === key)) {
      setFeedback(`「${label || trimmed}」已在软件规则名单中。`);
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
    const normalized = normalizeSitePattern(rawPattern);
    if (!normalized) return;
    if (lock.siteRules.some((item) => item.pattern === normalized)) {
      setFeedback(`「${label || normalized}」已在网站规则名单中。`);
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
    const normalized = normalizeSitePattern(rawPattern);
    if (!normalized) return;
    if (lock.siteAllowExceptions.some((item) => item.pattern === normalized)) {
      setFeedback(`「${normalized}」已在学习例外路径中。`);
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
      await navigator.clipboard.writeText(pairing.token);
      setFeedback('已复制浏览器伴侣插件配对码，请粘贴到插件弹窗中完成连接。');
    } catch {
      setFeedback('复制失败，请手动选中下方配对码复制。');
    }
  };

  const handleRotateToken = async () => {
    try {
      const next = await window.electronAPI?.focusLockRotateExtensionToken?.();
      if (next) {
        setPairing(next);
        setFeedback('已重置配对码，旧插件需填入新配对码重新连接。');
      }
    } catch {
      setFeedback('重置配对码失败，请重试。');
    }
  };

  const handleExportExtension = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const result = await window.electronAPI?.focusLockExportExtension?.();
      if (result?.ok && result.exportedDir) {
        setFeedback(`插件文件夹已导出到：${result.exportedDir}`);
      } else if (!result?.canceled) {
        setFeedback(result?.error ?? '导出插件文件夹失败，请重试。');
      }
    } catch {
      setFeedback('导出插件文件夹失败，请重试。');
    } finally {
      setExporting(false);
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
              options={UNLOCK_MODE_OPTIONS}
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
          description="仅在工作防分心模式下生效；系统外壳与本软件永久免拦"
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
          {FOCUS_LOCK_APP_PRESETS.map((preset) => (
            <DSButton
              key={preset.name}
              intent="solid"
              mode="outlined"
              size="sm"
              icon="plus"
              onClick={() => addAppRule(preset.name, preset.label)}
            >
              {preset.label}
            </DSButton>
          ))}
        </div>

        <div className="focus-lock-add-row">
          <DSInput
            aria-label="添加桌面软件进程名"
            placeholder="输入进程名（如 WeChat.exe 或 com.tencent.xinWeChat）"
            value={appInput}
            data-testid="focus-lock-app-input"
            onChange={(event) => setAppInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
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
          description="主软件退出或失联超过 15 秒后小插件自动恢复上网"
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

        <div className="focus-lock-presets">
          {FOCUS_LOCK_SITE_PRESETS.map((preset) => (
            <DSButton
              key={preset.pattern}
              intent="solid"
              mode="outlined"
              size="sm"
              icon="plus"
              onClick={() => addSiteRule(preset.pattern, preset.label)}
            >
              {preset.label}
            </DSButton>
          ))}
        </div>

        <div className="focus-lock-add-row">
          <DSInput
            aria-label="添加网站域名或路径"
            placeholder="输入域名或路径（如 bilibili.com、weibo.com）"
            value={siteInput}
            data-testid="focus-lock-site-input"
            onChange={(event) => setSiteInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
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
                if (event.key === 'Enter') {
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
              data-testid="focus-lock-rotate-token-btn"
              onClick={() => void handleRotateToken()}
            >
              重置配对码
            </DSButton>
          </div>
        </div>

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
              <li>点击浏览器右上角的 LifeManager 插件图标，粘贴此处复制的配对码即可自动连上（建议同时在插件详情里开启「在无痕模式下启用」）。</li>
            </ol>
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
