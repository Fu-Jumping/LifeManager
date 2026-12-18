import React, { useEffect, useState } from 'react';
import { App } from 'antd';
import { DSButton, FigmaIcon } from './design-system';
import { UPDATES_ENABLED } from '../constants/features';

interface UpdateVersionInfo {
    version?: string;
}

const UpdateNotification: React.FC = () => {
    const { notification } = App.useApp();
    const [updateAvailable, setUpdateAvailable] = useState(false);
    const [updateDownloaded, setUpdateDownloaded] = useState(false);
    const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
    const [versionInfo, setVersionInfo] = useState<UpdateVersionInfo | null>(null);

    useEffect(() => {
        if (!UPDATES_ENABLED) return;

        const api = window.electronAPI;
        if (!api) return;

        const cleanupAvailable = api.onUpdateAvailable((info: UpdateVersionInfo) => {
            setUpdateAvailable(true);
            setUpdateDownloaded(false);
            setDownloadProgress(0);
            setVersionInfo(info ?? null);
            notification.info({
                message: '发现新版本',
                description: `发现新版本 v${info?.version ?? ''}，正在后台下载...`,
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
            notification.success({
                message: '更新已就绪',
                description: '新版本已下载完成，重启软件即可安装。',
                placement: 'bottomRight',
                duration: 0,
                btn: (
                    <DSButton
                        intent="themed"
                        mode="primary"
                        size="sm"
                        onClick={() => api.quitAndInstall()}
                        icon="refresh"
                    >
                        立即重启更新
                    </DSButton>
                ),
            });
        });

        const cleanupError = api.onUpdateError((err) => {
            console.error('Update error:', err);
            setDownloadProgress(null);
            setUpdateAvailable(false);
        });

        return () => {
            cleanupAvailable?.();
            cleanupProgress?.();
            cleanupDownloaded?.();
            cleanupError?.();
        };
    }, [notification]);

    const handleRestart = () => {
        window.electronAPI?.quitAndInstall();
    };

    if (!UPDATES_ENABLED) return null;
    if (!updateDownloaded && !(updateAvailable && downloadProgress !== null)) return null;

    const versionText = versionInfo?.version ? ` v${versionInfo.version}` : '';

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
                padding: '8px 16px',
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
                    onClick={handleRestart}
                    style={{ marginLeft: 8 }}
                >
                    立即重启
                </DSButton>
            ) : null}
        </div>
    );
};

export default UpdateNotification;
