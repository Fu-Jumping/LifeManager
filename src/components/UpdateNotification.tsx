import React, { useCallback, useEffect, useRef, useState } from 'react';
import { App } from 'antd';
import { DSButton, DSGhostButton, FigmaIcon } from './design-system';
import { UPDATES_ENABLED } from '../constants/features';
import type { ElectronUpdateInfo, QuitAndInstallResult } from '../types/electronApi';

export interface UpdateNotificationProps {
    isFocusFullscreen?: boolean;
}

type UpdatePhase = 'idle' | 'downloading' | 'ready' | 'error';

const UPDATE_AVAILABLE_NOTIFICATION_KEY = 'lm-update-available';
const UPDATE_READY_NOTIFICATION_KEY = 'lm-update-ready';
const UPDATE_ERROR_NOTIFICATION_KEY = 'lm-update-error';

const normalizeVersionString = (version?: string): string => {
    if (typeof version !== 'string') return '';
    return version.trim().replace(/^v/i, '');
};

const describeUpdateError = (err: unknown): string => {
    const raw = typeof err === 'string' ? err : (err instanceof Error ? err.message : '');
    const lower = raw.toLowerCase();
    if (/403|rate[\s-]?limit|quota|too many requests/.test(lower)) {
        return '检查或下载更新过于频繁（服务器限流），请稍后重试。';
    }
    if (/404|latest(?:-mac)?\.yml|enoent|no published versions/.test(lower)) {
        return '未找到可用的更新清单文件，可能尚未发布新版本。';
    }
    if (/signature|codesign|checksum|sha512|certificate|not signed|squirrel/.test(lower)) {
        return '更新包签名或校验失败，请前往 GitHub Releases 手动下载安装。';
    }
    if (/timeout|etimedout|econnaborted/.test(lower)) {
        return '连接更新服务器超时，请稍后重试。';
    }
    if (/500|502|503|504|bad gateway|service unavailable/.test(lower)) {
        return '更新服务器暂时不可用，请稍后重试。';
    }
    if (/enotfound|econnrefused|econnreset|ehostunreach|err_internet|err_network|offline|network/.test(lower)) {
        return '请检查网络连接后稍后重试。';
    }
    if (/invalid url|not configured/.test(lower)) {
        return '更新源配置异常，请前往 GitHub Releases 手动查看。';
    }
    return raw.trim()
        ? `更新异常：${raw.trim().slice(0, 120)}`
        : '检查或下载更新失败，请稍后重试。';
};

const describeQuitAndInstallFailure = (res: QuitAndInstallResult): { title: string; description: string } => {
    if (res.reason === 'manualDownloadRequired' || res.manualDownloadRequired) {
        return {
            title: '请前往 Releases 手动下载更新',
            description: res.downloadUrl
                ? `当前 macOS 版本未配置签名，请打开 ${res.downloadUrl} 手动下载安装。`
                : (res.error || '当前 macOS 版本未配置签名，请前往 GitHub Releases 手动下载安装。'),
        };
    }
    if (res.reason === 'blockedByFocusLock' || res.blockedByFocusLock) {
        return {
            title: '暂时无法重启更新',
            description: res.error || '当前处于专注锁定中，请先解锁后再重启更新。',
        };
    }
    if (res.reason === 'blockedByBackup' || res.blockedByBackup) {
        return {
            title: '暂时无法重启更新',
            description: res.error || '正在执行备份或恢复，请等待完成后再重启更新。',
        };
    }
    if (res.reason === 'notDownloaded' || res.notDownloaded) {
        return {
            title: '更新尚未下载完成',
            description: res.error || '请等待新版本下载完成后再重启安装。',
        };
    }
    if (res.reason === 'disabled' || res.disabled) {
        return {
            title: '在线更新已关闭',
            description: res.error || '当前版本未开启在线更新。',
        };
    }
    return {
        title: '重启更新未启动',
        description: res.error || '请确认当前没有阻塞退出的弹窗后再试。',
    };
};

const UpdateNotification: React.FC<UpdateNotificationProps> = ({
    isFocusFullscreen = false,
}) => {
    const { notification } = App.useApp();
    const [phase, setPhase] = useState<UpdatePhase>('idle');
    const phaseRef = useRef<UpdatePhase>('idle');
    const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
    const [versionInfo, setVersionInfo] = useState<ElectronUpdateInfo | null>(null);
    const [dismissed, setDismissed] = useState(false);
    const [restarting, setRestarting] = useState(false);
    const restartingRef = useRef(false);
    const restartResetTimerRef = useRef<number | null>(null);
    const mountedRef = useRef(true);
    const isFocusFullscreenRef = useRef(isFocusFullscreen);
    const prevFullscreenRef = useRef(isFocusFullscreen);
    const prevRestartingRef = useRef(restarting);
    const readyNotificationOpenRef = useRef(false);
    const readyNotificationSuppressedByFullscreenRef = useRef(false);

    const setUpdatePhase = useCallback((nextPhase: UpdatePhase) => {
        phaseRef.current = nextPhase;
        setPhase(nextPhase);
    }, []);

    useEffect(() => {
        isFocusFullscreenRef.current = isFocusFullscreen;
    }, [isFocusFullscreen]);

    const clearRestartResetTimer = useCallback(() => {
        if (restartResetTimerRef.current !== null) {
            window.clearTimeout(restartResetTimerRef.current);
            restartResetTimerRef.current = null;
        }
    }, []);

    const resetRestartLock = useCallback(() => {
        clearRestartResetTimer();
        restartingRef.current = false;
        if (mountedRef.current) {
            setRestarting(false);
        }
    }, [clearRestartResetTimer]);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            clearRestartResetTimer();
        };
    }, [clearRestartResetTimer]);

    const handleRestart = useCallback(async () => {
        if (restartingRef.current) return;
        const quitAndInstall = window.electronAPI?.quitAndInstall;
        if (!quitAndInstall) {
            notification.error({
                key: UPDATE_ERROR_NOTIFICATION_KEY,
                title: '暂时无法重启更新',
                description: '未检测到桌面端更新入口，请稍后重试或手动重启软件。',
                placement: 'bottomRight',
                duration: 4.5,
            });
            return;
        }
        restartingRef.current = true;
        setRestarting(true);
        clearRestartResetTimer();
        restartResetTimerRef.current = window.setTimeout(() => {
            resetRestartLock();
        }, 5500);
        try {
            const res = await Promise.resolve(quitAndInstall());
            if (res && res.ok === false) {
                resetRestartLock();
                if (mountedRef.current) {
                    const detail = describeQuitAndInstallFailure(res);
                    notification.error({
                        key: UPDATE_ERROR_NOTIFICATION_KEY,
                        title: detail.title,
                        description: detail.description,
                        placement: 'bottomRight',
                        duration: 5.5,
                    });
                }
            }
        } catch (error) {
            console.error('quitAndInstall failed:', error);
            resetRestartLock();
            if (mountedRef.current) {
                notification.error({
                    key: UPDATE_ERROR_NOTIFICATION_KEY,
                    title: '重启更新失败',
                    description: '请稍后重试，或手动关闭后重新打开软件。',
                    placement: 'bottomRight',
                    duration: 4.5,
                });
            }
        }
    }, [clearRestartResetTimer, notification, resetRestartLock]);

    const showOrUpdateReadyNotification = useCallback((isRestarting: boolean) => {
        if (isFocusFullscreenRef.current) {
            readyNotificationSuppressedByFullscreenRef.current = true;
            return;
        }
        readyNotificationSuppressedByFullscreenRef.current = false;
        readyNotificationOpenRef.current = true;
        notification.success({
            key: UPDATE_READY_NOTIFICATION_KEY,
            title: '更新已就绪',
            description: '新版本已下载完成，重启软件即可安装。',
            placement: 'bottomRight',
            duration: 0,
            onClose: () => {
                readyNotificationOpenRef.current = false;
                if (!isFocusFullscreenRef.current) {
                    readyNotificationSuppressedByFullscreenRef.current = false;
                }
            },
            actions: (
                <DSButton
                    intent="themed"
                    mode="primary"
                    size="sm"
                    disabled={isRestarting}
                    loading={isRestarting}
                    onClick={handleRestart}
                    icon="refresh"
                >
                    立即重启更新
                </DSButton>
            ),
        });
    }, [handleRestart, notification]);

    useEffect(() => {
        const wasFullscreen = prevFullscreenRef.current;
        prevFullscreenRef.current = isFocusFullscreen;
        const prevRestarting = prevRestartingRef.current;
        prevRestartingRef.current = restarting;

        if (!UPDATES_ENABLED) return;
        if (isFocusFullscreen) {
            if (readyNotificationOpenRef.current) {
                readyNotificationSuppressedByFullscreenRef.current = true;
            }
            readyNotificationOpenRef.current = false;
            notification.destroy?.(UPDATE_AVAILABLE_NOTIFICATION_KEY);
            notification.destroy?.(UPDATE_READY_NOTIFICATION_KEY);
            return;
        }
        const exitedFullscreen = wasFullscreen && !isFocusFullscreen;
        if (
            exitedFullscreen
            && phaseRef.current === 'ready'
            && readyNotificationSuppressedByFullscreenRef.current
        ) {
            readyNotificationSuppressedByFullscreenRef.current = false;
            showOrUpdateReadyNotification(restarting);
            return;
        }
        if (
            prevRestarting !== restarting
            && phaseRef.current === 'ready'
            && readyNotificationOpenRef.current
        ) {
            showOrUpdateReadyNotification(restarting);
        }
    }, [isFocusFullscreen, notification, restarting, showOrUpdateReadyNotification]);

    useEffect(() => {
        if (!UPDATES_ENABLED) return;

        const api = window.electronAPI;
        if (!api) return;

        const cleanupAvailable = api.onUpdateAvailable?.((info: ElectronUpdateInfo) => {
            const requiresManual = Boolean(info?.manualDownloadRequired);
            setUpdatePhase(requiresManual ? 'idle' : 'downloading');
            setDownloadProgress(requiresManual ? null : 0);
            setVersionInfo(info ?? null);
            setDismissed(false);
            readyNotificationOpenRef.current = false;
            readyNotificationSuppressedByFullscreenRef.current = false;
            notification.destroy?.(UPDATE_READY_NOTIFICATION_KEY);
            if (!isFocusFullscreenRef.current) {
                const cleanVersion = normalizeVersionString(info?.version);
                const versionLabel = cleanVersion ? ` v${cleanVersion}` : '';
                notification.info({
                    key: UPDATE_AVAILABLE_NOTIFICATION_KEY,
                    title: '发现新版本',
                    description: requiresManual
                        ? (info?.downloadUrl
                            ? `发现新版本${versionLabel}，当前 macOS 版本请前往 ${info.downloadUrl} 手动下载安装。`
                            : `发现新版本${versionLabel}，当前 macOS 版本请前往 GitHub Releases 手动下载安装。`)
                        : (cleanVersion
                            ? `发现新版本 v${cleanVersion}，正在后台下载...`
                            : '发现新版本，正在后台下载...'),
                    placement: 'bottomRight',
                    duration: requiresManual ? 8 : 4.5,
                });
            }
        });

        const cleanupProgress = api.onDownloadProgress?.((progress) => {
            if (phaseRef.current !== 'downloading') return;
            if (typeof progress?.percent !== 'number' || !Number.isFinite(progress.percent)) return;
            const normalizedPercent = Math.max(0, Math.min(100, Math.round(progress.percent)));
            setDownloadProgress(normalizedPercent);
        });

        const cleanupDownloaded = api.onUpdateDownloaded?.((info: ElectronUpdateInfo) => {
            setUpdatePhase('ready');
            setDownloadProgress(100);
            setVersionInfo(info ?? null);
            setDismissed(false);
            readyNotificationSuppressedByFullscreenRef.current = false;
            showOrUpdateReadyNotification(restartingRef.current);
        });

        const cleanupError = api.onUpdateError?.((err) => {
            console.error('Update error:', err);
            resetRestartLock();
            setUpdatePhase('error');
            setDownloadProgress(null);
            setVersionInfo(null);
            readyNotificationOpenRef.current = false;
            readyNotificationSuppressedByFullscreenRef.current = false;
            notification.destroy?.(UPDATE_READY_NOTIFICATION_KEY);
            if (!isFocusFullscreenRef.current) {
                notification.error({
                    key: UPDATE_ERROR_NOTIFICATION_KEY,
                    title: '检查或下载更新失败',
                    description: describeUpdateError(err),
                    placement: 'bottomRight',
                    duration: 4.5,
                });
            }
        });

        return () => {
            cleanupAvailable?.();
            cleanupProgress?.();
            cleanupDownloaded?.();
            cleanupError?.();
        };
    }, [notification, resetRestartLock, setUpdatePhase, showOrUpdateReadyNotification]);

    if (!UPDATES_ENABLED || dismissed || isFocusFullscreen) return null;
    if (phase !== 'ready' && !(phase === 'downloading' && downloadProgress !== null)) return null;

    const cleanVersion = normalizeVersionString(versionInfo?.version);
    const versionText = cleanVersion ? ` v${cleanVersion}` : '';
    const isReady = phase === 'ready';

    return (
        <div
            data-testid="update-notification-pill"
            style={{
                position: 'fixed',
                bottom: 24,
                left: 'calc(var(--lm-sidebar-width, 232px) + 24px)',
                maxWidth: 'min(420px, calc(100dvw - var(--lm-sidebar-width, 232px) - 116px))',
                boxSizing: 'border-box',
                flexWrap: 'wrap',
                zIndex: 1150,
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '8px 12px 8px 16px',
                background: 'var(--lm-paper-surface-elevated)',
                color: 'var(--lm-paper-text)',
                border: '1px solid var(--lm-paper-accent-line)',
                borderRadius: 24,
                boxShadow: 'var(--lm-paper-shadow-float)',
            }}
        >
            <FigmaIcon name="cloud-download" size={18} style={{ color: 'var(--lm-paper-accent-strong)', flexShrink: 0 }} />
            <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, flex: '1 1 120px' }}>
                <span style={{ fontWeight: 500, fontSize: 13, color: 'var(--lm-paper-text)' }}>
                    {isReady ? `新版本${versionText} 已就绪` : `正在下载新版本${versionText}`}
                </span>
                <span style={{ fontSize: 11, color: 'var(--lm-paper-text-secondary)' }}>
                    {isReady ? '重启以完成更新' : `下载进度 ${downloadProgress ?? 0}%`}
                </span>
            </div>
            {isReady ? (
                <DSButton
                    intent="themed"
                    mode="primary"
                    shape="rounded"
                    size="sm"
                    loading={restarting}
                    disabled={restarting}
                    onClick={handleRestart}
                    style={{ marginLeft: 8 }}
                >
                    立即重启
                </DSButton>
            ) : null}
            <DSGhostButton
                size="sm"
                shape="rounded"
                iconOnly
                icon="close"
                aria-label="关闭更新提示"
                onClick={() => setDismissed(true)}
            />
        </div>
    );
};

export default UpdateNotification;
