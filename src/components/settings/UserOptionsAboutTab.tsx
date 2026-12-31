import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { UPDATES_ENABLED } from '../../constants/features';
import {
  APP_BRAND_NAME,
  APP_GITHUB_REPO_URL,
  APP_OFFICIAL_WEBSITE_URL,
} from '../../shared/brand';
import { DSButton, FigmaIcon } from '../design-system';
import type { CheckForUpdatesResult, UpdateCheckErrorCode } from '../../types/electronApi';
import { SettingsGroup, SettingsRow, SettingsSection } from './SettingsControls';
import type { SettingsSearchMatchState } from './settingsSearch';

interface UserOptionsAboutTabProps {
  appIconUrl: string;
  appVersion: string;
  coreSpirit: string;
  search: SettingsSearchMatchState;
  sectionRef?: (node: HTMLElement | null) => void;
  onResetDefaults?: () => void;
}

interface UpdateCheckFeedback {
  tone: 'info' | 'success' | 'danger';
  text: string;
}

const GITHUB_AUTHOR_NAME = 'Fu-Jumping';

const normalizeVersion = (version?: string): string =>
  typeof version === 'string' ? version.trim().replace(/^v/i, '') : '';

const formatUpdateCheckErrorMessage = (errorCode?: UpdateCheckErrorCode, rawError?: unknown): string => {
  const raw = typeof rawError === 'string' ? rawError : (rawError instanceof Error ? rawError.message : '');
  const lower = raw.toLowerCase();
  const resolvedCode: UpdateCheckErrorCode = errorCode ?? (
    /403|rate[\s-]?limit|quota|too many requests/.test(lower)
      ? 'rate-limit'
      : /404|latest(?:-mac)?\.yml|enoent|no published versions/.test(lower)
        ? 'not-found'
        : /signature|codesign|checksum|sha512|certificate|not signed|squirrel/.test(lower)
          ? 'signature'
          : /timeout|etimedout|econnaborted/.test(lower)
            ? 'timeout'
            : /500|502|503|504|bad gateway|service unavailable/.test(lower)
              ? 'server'
              : /enotfound|econnrefused|econnreset|ehostunreach|err_internet|err_network|offline|network/.test(lower)
                ? 'network'
                : /invalid url|not configured/.test(lower)
                  ? 'config'
                  : 'unknown'
  );
  switch (resolvedCode) {
    case 'disabled':
      return '当前版本未开启在线更新';
    case 'rate-limit':
      return '检查更新过于频繁（服务器限流），请稍后重试';
    case 'not-found':
      return '未找到可用的更新清单文件，可能尚未发布新版本';
    case 'signature':
      return '更新包签名或校验失败，请前往 GitHub Releases 手动下载';
    case 'timeout':
      return '检查更新超时，请稍后重试';
    case 'network':
      return '检查更新失败，请检查网络连接后重试';
    case 'server':
      return '更新服务器暂时不可用，请稍后重试';
    case 'config':
      return '更新源配置异常，请前往 GitHub Releases 查看最新版';
    default:
      return raw.trim()
        ? `检查更新失败：${raw.trim().slice(0, 100)}`
        : '检查更新失败，请稍后重试';
  }
};

const detectMacPlatform = (): boolean => {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const platform = nav.userAgentData?.platform || navigator.platform || navigator.userAgent || '';
  return /Mac|iPhone|iPad|iPod/i.test(platform);
};

const getShortcutItems = (isMac: boolean): ReadonlyArray<{ action: string; keys: string[] }> => {
  const modKey = isMac ? 'Cmd' : 'Ctrl';
  return [
    { action: '打开设置中心', keys: [modKey, ','] },
    { action: '搜索设置项（设置内）', keys: ['/'] },
    { action: '放大 / 缩小界面', keys: [modKey, '+', '-'] },
    { action: '恢复默认缩放（110%）', keys: [modKey, '0'] },
    { action: '搜索笔记或日记（笔记 / 日记库）', keys: [modKey, 'F'] },
    { action: '搜索历史对话（AI 助手）', keys: [modKey, 'K'] },
    { action: '新建对话（AI 助手）', keys: [modKey, 'Shift', 'N'] },
    { action: '开始 / 暂停专注（专注页面）', keys: ['Space'] },
    { action: '关闭当前弹窗', keys: ['Esc'] },
  ];
};

const UserOptionsAboutTab: React.FC<UserOptionsAboutTabProps> = ({
  appIconUrl,
  appVersion,
  coreSpirit,
  search,
  sectionRef,
  onResetDefaults,
}) => {
  const [shortcutsExpanded, setShortcutsExpanded] = useState(false);
  const [expandedDuringSearch, setExpandedDuringSearch] = useState(true);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [updateFeedback, setUpdateFeedback] = useState<UpdateCheckFeedback | null>(null);
  const isMountedRef = useRef(true);
  const checkingUpdatesRef = useRef(false);
  const checkSeqRef = useRef(0);
  const eventResolvedRef = useRef(false);
  const downloadingVersionRef = useRef<string | null>(null);
  const isForceExpanded = search.isSearching && search.matchesItem('about-shortcuts');
  const shortcutItems = useMemo(() => getShortcutItems(detectMacPlatform()), []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (isForceExpanded) {
      setExpandedDuringSearch(true);
    }
  }, [isForceExpanded]);

  useEffect(() => {
    if (!UPDATES_ENABLED) return;
    const api = window.electronAPI;
    if (!api) return;

    const cleanupAvailable = api.onUpdateAvailable?.((info) => {
      if (!isMountedRef.current) return;
      eventResolvedRef.current = true;
      checkingUpdatesRef.current = false;
      setCheckingUpdates(false);
      const cleanVersion = normalizeVersion(info?.version);
      downloadingVersionRef.current = info?.manualDownloadRequired ? null : (cleanVersion || null);
      setUpdateFeedback({
        tone: 'info',
        text: info?.manualDownloadRequired
          ? (cleanVersion
              ? `发现新版本 v${cleanVersion}，请前往 GitHub Releases 手动下载安装`
              : '发现新版本，请前往 GitHub Releases 手动下载安装')
          : (cleanVersion
              ? `发现新版本 v${cleanVersion}，正在后台下载...`
              : '发现新版本，正在后台下载...'),
      });
    });

    const cleanupDownloadProgress = api.onDownloadProgress?.((progress) => {
      if (!isMountedRef.current) return;
      const rawPercent = typeof progress?.percent === 'number' && Number.isFinite(progress.percent)
        ? Math.min(100, Math.max(0, Math.round(progress.percent)))
        : null;
      if (rawPercent === null) return;
      eventResolvedRef.current = true;
      checkingUpdatesRef.current = false;
      setCheckingUpdates(false);
      const ver = downloadingVersionRef.current;
      setUpdateFeedback({
        tone: 'info',
        text: ver
          ? `发现新版本 v${ver}，正在后台下载（${rawPercent}%）...`
          : `正在后台下载更新（${rawPercent}%）...`,
      });
    });

    const cleanupNotAvailable = api.onUpdateNotAvailable?.(() => {
      if (!isMountedRef.current) return;
      eventResolvedRef.current = true;
      checkingUpdatesRef.current = false;
      downloadingVersionRef.current = null;
      setCheckingUpdates(false);
      setUpdateFeedback({
        tone: 'success',
        text: '当前已是最新版本',
      });
    });

    const cleanupDownloaded = api.onUpdateDownloaded?.((info) => {
      if (!isMountedRef.current) return;
      eventResolvedRef.current = true;
      checkingUpdatesRef.current = false;
      downloadingVersionRef.current = null;
      setCheckingUpdates(false);
      const cleanVersion = normalizeVersion(info?.version);
      setUpdateFeedback({
        tone: 'success',
        text: cleanVersion ? `新版本 v${cleanVersion} 已就绪，请重启更新` : '新版本已就绪，请重启更新',
      });
    });

    const cleanupError = api.onUpdateError?.((err) => {
      if (!isMountedRef.current) return;
      eventResolvedRef.current = true;
      checkingUpdatesRef.current = false;
      downloadingVersionRef.current = null;
      setCheckingUpdates(false);
      setUpdateFeedback({
        tone: 'danger',
        text: formatUpdateCheckErrorMessage(undefined, err),
      });
    });

    return () => {
      cleanupAvailable?.();
      cleanupDownloadProgress?.();
      cleanupNotAvailable?.();
      cleanupDownloaded?.();
      cleanupError?.();
    };
  }, []);

  const handleCheckUpdates = useCallback(async () => {
    if (checkingUpdatesRef.current) return;
    const checkForUpdates = window.electronAPI?.checkForUpdates;
    if (!checkForUpdates) {
      setUpdateFeedback({
        tone: 'info',
        text: '当前环境暂不支持在线检查更新',
      });
      return;
    }

    const seq = ++checkSeqRef.current;
    checkingUpdatesRef.current = true;
    eventResolvedRef.current = false;
    setCheckingUpdates(true);
    setUpdateFeedback({
      tone: 'info',
      text: '正在检查更新...',
    });

    try {
      const result: CheckForUpdatesResult | null | undefined = await checkForUpdates();
      if (!isMountedRef.current || seq !== checkSeqRef.current) return;
      if (result && result.disabled) {
        setUpdateFeedback({
          tone: 'info',
          text: '当前版本未开启在线更新',
        });
        return;
      }
      if (result && result.ok === false) {
        setUpdateFeedback({
          tone: 'danger',
          text: formatUpdateCheckErrorMessage(result.errorCode, result.error),
        });
        return;
      }
      if (result && result.manualDownloadRequired) {
        const remoteVersion = normalizeVersion(result.updateInfo?.version);
        setUpdateFeedback({
          tone: 'info',
          text: remoteVersion
            ? `发现新版本 v${remoteVersion}，当前 macOS 版本请前往 GitHub Releases 手动下载安装`
            : '发现新版本，当前 macOS 版本请前往 GitHub Releases 手动下载安装',
        });
        return;
      }
      if (!eventResolvedRef.current) {
        const remoteVersion = normalizeVersion(result?.updateInfo?.version);
        const currentVersion = normalizeVersion(appVersion);
        if (remoteVersion && currentVersion && remoteVersion !== currentVersion) {
          downloadingVersionRef.current = remoteVersion;
          setUpdateFeedback({
            tone: 'info',
            text: `发现新版本 v${remoteVersion}，正在准备下载...`,
          });
        } else {
          setUpdateFeedback({
            tone: 'success',
            text: '当前已是最新版本',
          });
        }
      }
    } catch (error) {
      if (!isMountedRef.current || seq !== checkSeqRef.current) return;
      if (!eventResolvedRef.current) {
        setUpdateFeedback({
          tone: 'danger',
          text: formatUpdateCheckErrorMessage(undefined, error),
        });
      }
    } finally {
      if (seq === checkSeqRef.current) {
        checkingUpdatesRef.current = false;
        if (isMountedRef.current) {
          setCheckingUpdates(false);
        }
      }
    }
  }, [appVersion]);

  const feedbackColor = updateFeedback?.tone === 'danger'
    ? 'var(--lm-paper-danger)'
    : updateFeedback?.tone === 'success'
      ? 'var(--settings-success, var(--lm-paper-accent-strong))'
      : 'var(--lm-paper-text-secondary)';

  return (
    <SettingsSection
      id="about"
      title="关于"
      hidden={!search.matchesSection('about')}
      sectionRef={sectionRef}
    >
      <SettingsGroup title="应用信息" hidden={!search.matchesGroup('about-info')}>
        <div className="about-card">
          <div className="about-brand">
            <img src={appIconUrl} alt={`${APP_BRAND_NAME} 应用图标`} className="about-brand__logo" />
            <div>
              <div className="about-brand__name">{APP_BRAND_NAME}</div>
              <div className="about-brand__version">
                版本 v{appVersion} · 个人成长与日常管理桌面应用
              </div>
            </div>
          </div>

          <blockquote className="about-quote">“{coreSpirit}”</blockquote>

          <div className="about-footer">
            <div className="about-footer__meta">
              <span>陪伴你的个人成长与日常记录 · © 2026 {GITHUB_AUTHOR_NAME}</span>
              <a
                className="about-repo-link"
                href={APP_OFFICIAL_WEBSITE_URL}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`前往${APP_BRAND_NAME}官方网站（qingzhuapp.cn）`}
                data-testid="about-official-website-link"
              >
                <FigmaIcon name="external-link" size={13} aria-hidden={true} />
                <span>官方网站</span>
              </a>
              <a
                className="about-repo-link"
                href={APP_GITHUB_REPO_URL}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="前往 GitHub 仓库（Fu-Jumping/LifeManager）"
                data-testid="about-github-repo-link"
              >
                <FigmaIcon name="external-link" size={13} aria-hidden={true} />
                <span>GitHub 仓库</span>
              </a>
            </div>
            {UPDATES_ENABLED ? (
              <div className="about-footer__actions">
                {updateFeedback ? (
                  <span
                    role="status"
                    aria-live="polite"
                    data-testid="about-update-feedback"
                    style={{ fontSize: 12, fontWeight: 500, color: feedbackColor }}
                  >
                    {updateFeedback.text}
                  </span>
                ) : null}
                <DSButton
                  intent="solid"
                  mode="outlined"
                  size="sm"
                  icon="refresh"
                  loading={checkingUpdates}
                  disabled={checkingUpdates}
                  onClick={() => void handleCheckUpdates()}
                  data-testid="about-check-updates-btn"
                >
                  检查更新
                </DSButton>
              </div>
            ) : null}
          </div>
        </div>
      </SettingsGroup>

      <SettingsGroup title="常用快捷键" hidden={!search.matchesGroup('about-shortcuts')}>
        <details
          className="set-disclosure"
          open={isForceExpanded ? expandedDuringSearch : shortcutsExpanded}
          onToggle={(event) => {
            const nextOpen = (event.currentTarget as HTMLDetailsElement).open;
            if (isForceExpanded) {
              setExpandedDuringSearch(nextOpen);
            } else {
              setShortcutsExpanded(nextOpen);
            }
          }}
        >
          <summary className="set-disclosure__summary">
            <FigmaIcon name="chevron-right" size={14} className="set-disclosure__chevron" />
            <span className="set-disclosure__title">查看全部常用快捷键</span>
          </summary>
          <div className="set-disclosure__body">
            <dl className="shortcut-list">
              {shortcutItems.map((item) => (
                <div key={item.action} className="shortcut-row">
                  <dt>{item.action}</dt>
                  <dd>
                    {item.keys.map((keyLabel, idx) => (
                      <React.Fragment key={`${item.action}-${keyLabel}-${idx}`}>
                        {idx > 0 ? (
                          <span>{keyLabel === '-' ? '/' : '+'}</span>
                        ) : null}
                        <kbd>{keyLabel}</kbd>
                      </React.Fragment>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </details>
      </SettingsGroup>

      {onResetDefaults ? (
        <SettingsGroup title="偏好重置" hidden={!search.matchesGroup('about-reset')}>
          <SettingsRow
            name="恢复默认设置"
            description="仅重置界面、外观、日程、专注与提醒偏好，不会删除业务数据与 API 密钥"
            hidden={!search.matchesItem('about-reset-defaults')}
            control={(
              <DSButton
                intent="danger"
                mode="outlined"
                icon="refresh"
                data-testid="options-reset-btn"
                onClick={onResetDefaults}
              >
                恢复默认设置
              </DSButton>
            )}
          />
        </SettingsGroup>
      ) : null}
    </SettingsSection>
  );
};

export default UserOptionsAboutTab;
