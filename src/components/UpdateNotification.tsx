import React, { useEffect, useState } from 'react';
import { Button, Modal, message, notification } from 'antd';
import { CloudDownloadOutlined, ReloadOutlined } from '@ant-design/icons';
import { UPDATES_ENABLED } from '../constants/features';

const UpdateNotification: React.FC = () => {
    const [updateAvailable, setUpdateAvailable] = useState(false);
    const [updateDownloaded, setUpdateDownloaded] = useState(false);
    const [versionInfo, setVersionInfo] = useState<any>(null);

    useEffect(() => {
        if (!UPDATES_ENABLED) return;

        const api = window.electronAPI;
        if (!api) return;

        // Listen for update available
        const cleanupAvailable = api.onUpdateAvailable((info) => {
            console.log('Update available:', info);
            setUpdateAvailable(true);
            setVersionInfo(info);
            notification.info({
                message: '发现新版本',
                description: `发现新版本 v${info.version}，正在后台下载...`,
                placement: 'bottomRight',
                duration: 4.5,
            });
        });

        // Listen for update downloaded
        const cleanupDownloaded = api.onUpdateDownloaded((info) => {
            console.log('Update downloaded:', info);
            setUpdateDownloaded(true);
            setVersionInfo(info);
            notification.success({
                message: '更新已就绪',
                description: '新版本已下载完成，重启软件即可安装。',
                placement: 'bottomRight',
                duration: 0, // Persistent
                btn: (
                    <Button 
                        type="primary" 
                        size="small" 
                        onClick={() => api.quitAndInstall()}
                        icon={<ReloadOutlined />}
                    >
                        立即重启更新
                    </Button>
                ),
            });
        });

        // Listen for errors
        const cleanupError = api.onUpdateError((err) => {
            console.error('Update error:', err);
            // Optionally show error to user, but maybe too intrusive
        });

        return () => {
            if (cleanupAvailable) cleanupAvailable();
            if (cleanupDownloaded) cleanupDownloaded();
            if (cleanupError) cleanupError();
        };
    }, []);

    const handleRestart = () => {
        window.electronAPI?.quitAndInstall();
    };

    if (!UPDATES_ENABLED) return null;
    if (!updateDownloaded) return null;

    // Persistent floating button for update
    return (
        <div style={{
            position: 'fixed',
            bottom: 24,
            right: 24,
            zIndex: 9999,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '8px 16px',
            background: 'var(--color-bg-elevated)',
            border: '1px solid var(--color-primary)',
            borderRadius: 24,
            boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
            animation: 'fadeIn 0.3s ease-in-out'
        }}>
            <CloudDownloadOutlined style={{ color: 'var(--color-primary)', fontSize: 18 }} />
            <div style={{ display: 'flex', flexDirection: 'column' }}>
                <span style={{ fontWeight: 500, fontSize: 13 }}>新版本 v{versionInfo?.version} 已就绪</span>
                <span style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>重启以完成更新</span>
            </div>
            <Button 
                type="primary" 
                shape="round" 
                size="small" 
                onClick={handleRestart}
                style={{ marginLeft: 8 }}
            >
                立即重启
            </Button>
        </div>
    );
};

export default UpdateNotification;
