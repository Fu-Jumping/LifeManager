import React, { useCallback, useEffect, useRef, useState } from 'react';
import { App } from 'antd';
import { DSButton, DSGhostButton, FigmaIcon } from './design-system';
import { UPDATES_ENABLED } from '../constants/features';

interface UpdateVersionInfo {
    version?: string;
}

const normalizeVersionString = (version?: string): string => {
    if (typeof version !== 'string') return '';
    return version.trim().replace(/^v/i, '');
};

const UpdateNotification: React.FC = () => {
    const { notification } = App.useApp();
    const [updateAvailable, setUpdateAvailable] = useState(false);
    const [updateDownloaded, setUpdateDownloaded] = useState(false);
    const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
    const [versionInfo, setVersionInfo] = useState<UpdateVersionInfo | null>(null);
    const [dismissed, setDismissed] = useState(false);
    const [restarting, setRestarting] = useState(false);
    const restartingRef = useRef(false);
    const restartResetTimerRef = useRef<number | null>(null);
    const mountedRef = useRef(true);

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
            const res = await Promise.resolve(quitAndInstall()) as { ok?: boolean } | undefined;
            if (res && res.ok === false) {
                resetRestartLock();
                if (mountedRef.current) {
                    notification.error({
                        title: '重启更新未启动',
                        description: '请确认当前没有阻塞退出的弹窗后再试。',
                        placement: 'bottomRight',
                        duration: 4.5,
                    });
                }
            }
        } catch (error) {
            console.error('quitAndInstall failed:', error);
            resetRestartLock();
            if (mountedRef.current) {
                notification.error({
                    title: '重启更新失败',
                    description: '请稍后重试，或手动关闭后重新打开软件。',
                    placement: 'bottomRight',
                    duration: 4.5,
                });
            }
        }
    }, [clearRestartResetTimer, notification, resetRestartLock]);

    useEffect(() => {
        if (!UPDATES_ENABLED) return;

        const api = window.electronAPI;
        if (!api) return;

        const cleanupAvailable = api.onUpdateAvailable((info: UpdateVersionInfo) => {
            setUpdateAvailable(true);
            setUpdateDownloaded(false);
            setDownloadProgress(0);
            setVersionInfo(info ?? null);
            setDismissed(false);
            const cleanVersion = normalizeVersionString(info?.version);
            notification.info({
                title: '发现新版本',
                description: cleanVersion
                    ? `发现新版本 v${cleanVersion}，正在后台下载...`
                    : '发现新版本，正在后台下载...',
                placement: 'bottomRight',
                duration: 4.5,
            });
        });

        const cleanupProgress = api.onDownloadProgress?.((progress) => {
            const rawPercent = typeof progress?.percent === 'number' ? progress.percent : 0;
            const normalizedPercent = Math.max(0, Math.min(100, Math.round(rawPercent)));
            setUpdateAvailable(true);
            setDownloadProgress(normalizedPercent);
        });

        const cleanupDownloaded = api.onUpdateDownloaded((info: UpdateVersionInfo) => {
            setUpdateDownloaded(true);
            setDownloadProgress(100);
            setVersionInfo(info ?? null);
            setDismissed(false);
            notification.success({
                title: '更新已就绪',
                description: '新版本已下载完成，重启软件即可安装。',
                placement: 'bottomRight',
                duration: 0,
                actions: (
                    <DSButton
                        intent="themed"
                        mode="primary"
                        size="sm"
                        disabled={restarting}
                        loading={restarting}
                        onClick={handleRestart}
                        icon="refresh"
                    >
                        立即重启更新
                    </DSButton>
                ),
            });
        });

        const cleanupError = api.onUpdateError((err) => {
            console.error('Update error:', err);
            resetRestartLock();
            setDownloadProgress(null);
            setUpdateAvailable(false);
            notification.error({
                title: '检查或下载更新失败',
                description: '请检查网络连接后稍后重试。',
                placement: 'bottomRight',
                duration: 4.5,
            });
        });

        return () => {
            cleanupAvailable?.();
            cleanupProgress?.();
            cleanupDownloaded?.();
            cleanupError?.();
        };
    }, [handleRestart, notification, resetRestartLock]);

    if (!UPDATES_ENABLED || dismissed) return null;
    if (!updateDownloaded && !(updateAvailable && downloadProgress !== null)) return null;

    const cleanVersion = normalizeVersionString(versionInfo?.version);
    const versionText = cleanVersion ? ` v${cleanVersion}` : '';

    return (
        <div
            data-testid="update-notification-pill"
            style={{
                position: 'fixed',
                bottom: 88,
                right: 32,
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
            <FigmaIcon name="cloud-download" size={18} style={{ color: 'var(--lm-paper-accent)' }} />
            <div style={{ display: 'flex', flexDirection: 'column' }}>
                <span style={{ fontWeight: 500, fontSize: 13, color: 'var(--lm-paper-text)' }}>
                    {updateDownloaded ? `新版本${versionText} 已就绪` : `正在下载新版本${versionText}`}
                </span>
                <span style={{ fontSize: 11, color: 'var(--lm-paper-text-secondary)' }}>
                    {updateDownloaded ? '重启以完成更新' : `下载进度 ${downloadProgress ?? 0}%`}
                </span>
            </div>
            {updateDownloaded ? (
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
