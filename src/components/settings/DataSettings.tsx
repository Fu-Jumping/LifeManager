import React from 'react';
import { Button, Upload, Space, Divider, Typography, Modal, message, Select, Input } from 'antd';
import { DownloadOutlined, UploadOutlined, DeleteOutlined } from '@ant-design/icons';
import type { UploadProps } from 'antd';
import dayjs from 'dayjs';
import { clearAllData, getDB, replaceAllData } from '../../services/db';
import type { DBData } from '../../types';
import {
    greenhouseModalCompatClassNames,
    greenhouseModalFloatingPanelClassNames,
} from '../greenhouse-modal';

const { Title, Paragraph } = Typography;
const { Option } = Select;

const DataSettings: React.FC = () => {
    const [exportFormat, setExportFormat] = React.useState<'json'>('json'); // Future support for csv/xlsx

    const handleExport = async () => {
        try {
            const data = await getDB();
            const json = JSON.stringify(data, null, 2);
            const blob = new Blob([json], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `lifemanager-backup-${dayjs().format('YYYYMMDD-HHmmss')}.json`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
            message.success('数据导出成功');
        } catch (error) {
            message.error('数据导出失败');
        }
    };

    const handleImport: UploadProps['beforeUpload'] = (file) => {
        const reader = new FileReader();
        reader.onload = async (e) => {
            try {
                const content = e.target?.result as string;
                const data = JSON.parse(content) as DBData;
                
                if (!Array.isArray(data.tasks) || !Array.isArray(data.habits)) {
                    throw new Error('Invalid data format');
                }

                Modal.confirm({
                    title: '确认导入数据？',
                    content: '这将覆盖当前的所有数据，且无法撤销。建议先备份当前数据。',
                    okText: '确认导入',
                    cancelText: '取消',
                    okType: 'danger',
                    rootClassName: greenhouseModalCompatClassNames.root,
                    className: greenhouseModalCompatClassNames.confirm,
                    onOk: async () => {
                        await replaceAllData(data);
                        
                        message.success('数据导入成功，页面将刷新');
                        setTimeout(() => window.location.reload(), 1500);
                    }
                });
            } catch (error) {
                message.error('文件解析失败，请检查是否为有效的备份文件');
            }
        };
        reader.readAsText(file);
        return false;
    };

    const handleClearData = () => {
        let confirmText = '';
        const confirmModal = Modal.confirm({
            title: '危险操作：清除所有数据',
            content: (
                <div>
                    <div>此操作将永久删除所有任务、习惯、专注记录等数据。</div>
                    <div style={{ marginTop: 8 }}>请输入“删除”确认。</div>
                    <Input
                        autoFocus
                        placeholder="删除"
                        onChange={(e) => {
                            confirmText = e.target.value;
                            confirmModal.update({ okButtonProps: { disabled: confirmText.trim() !== '删除' } });
                        }}
                        onPressEnter={() => {
                            confirmModal.update({ okButtonProps: { disabled: confirmText.trim() !== '删除' } });
                        }}
                        style={{ marginTop: 12 }}
                    />
                </div>
            ),
            okText: '清除数据',
            okType: 'danger',
            cancelText: '取消',
            rootClassName: greenhouseModalCompatClassNames.root,
            className: greenhouseModalCompatClassNames.confirm,
            onOk: async () => {
                if (confirmText.trim() !== '删除') {
                    message.error('请输入“删除”确认');
                    throw new Error('删除确认必填');
                }
                await clearAllData({ keepSettings: true });
                // 同时清除专注时钟的背景图和背景音素材库（不删除原始文件）
                localStorage.removeItem('customBackgrounds');
                localStorage.removeItem('customNoises');
                localStorage.removeItem('focusSettings');
                
                message.success('所有数据已清除');
                setTimeout(() => window.location.reload(), 1000);
            }
        });
        confirmModal.update({ okButtonProps: { disabled: true } });
    };

    return (
        <div style={{ padding: '0 16px', flex: 1, minHeight: 0, overflowY: 'auto' }}>
            <Title level={5}>数据备份与恢复</Title>
            <Paragraph type="secondary">
                定期备份您的数据是一个好习惯。您可以将所有数据导出为 JSON 文件，并在需要时恢复。
            </Paragraph>
            
            <Space orientation="vertical" style={{ width: '100%' }} size="large">
                <div style={{ background: 'var(--color-bg-subtle)', padding: 16, borderRadius: 8, border: '1px solid var(--color-border)' }}>
                    <Space align="center" style={{ width: '100%', justifyContent: 'space-between' }}>
                        <div>
                            <div style={{ fontWeight: 500, color: 'var(--color-text-main)' }}>导出数据</div>
                            <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>下载当前所有数据的备份文件</div>
                        </div>
                        <div style={{ display: 'flex', gap: 8 }}>
                            <Select
                                value={exportFormat}
                                onChange={setExportFormat}
                                style={{ width: 100 }}
                                disabled
                                classNames={{ popup: { root: greenhouseModalFloatingPanelClassNames.select } }}
                            >
                                <Option value="json">JSON</Option>
                                <Option value="csv">CSV</Option>
                                <Option value="xlsx">Excel</Option>
                            </Select>
                            <Button icon={<DownloadOutlined />} onClick={handleExport}>
                                立即导出
                            </Button>
                        </div>
                    </Space>
                </div>

                <div style={{ background: 'var(--color-bg-subtle)', padding: 16, borderRadius: 8, border: '1px solid var(--color-border)' }}>
                    <Space align="center" style={{ width: '100%', justifyContent: 'space-between' }}>
                        <div>
                            <div style={{ fontWeight: 500, color: 'var(--color-text-main)' }}>导入数据</div>
                            <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>从备份文件恢复数据 (将覆盖现有数据)</div>
                        </div>
                        <Upload beforeUpload={handleImport} showUploadList={false} accept=".json">
                            <Button icon={<UploadOutlined />}>
                                选择文件
                            </Button>
                        </Upload>
                    </Space>
                </div>

                <Divider />
                
                <div style={{ background: 'var(--color-bg-danger-subtle)', padding: 16, borderRadius: 8, border: '1px solid var(--color-border-danger)' }}>
                    <Space align="center" style={{ width: '100%', justifyContent: 'space-between' }}>
                        <div>
                            <div style={{ fontWeight: 500, color: '#DC2626' }}>危险区域</div>
                            <div style={{ fontSize: 12, color: '#EF4444' }}>清除所有本地数据，操作不可逆</div>
                        </div>
                        <Button danger icon={<DeleteOutlined />} onClick={handleClearData}>
                            清除所有数据
                        </Button>
                    </Space>
                </div>
            </Space>
        </div>
    );
};

export default DataSettings;
