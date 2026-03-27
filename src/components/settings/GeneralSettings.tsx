import React from 'react';
import { Form, Input, Select, Upload, Avatar, Divider, message, Button } from 'antd';
import { UserOutlined, SettingOutlined, FolderOpenOutlined } from '@ant-design/icons';
import type { UploadProps } from 'antd';
import type { AppSettings } from '../../types';
import { DEFAULT_AVATAR } from '../../constants/assets';
import { getSelectedDirFromMediaSelect } from '../../utils/exportPath';

interface GeneralSettingsProps {
    form: any;
    avatarUrl?: string;
    onAvatarChange: (url: string) => void;
}

const GeneralSettings: React.FC<GeneralSettingsProps> = ({ form, avatarUrl, onAvatarChange }) => {
    const handleAvatarUpload: UploadProps['beforeUpload'] = (file) => {
        const reader = new FileReader();
        reader.readAsDataURL(file);
        reader.onload = () => {
            const base64 = reader.result as string;
            onAvatarChange(base64);
        };
        return false; // Prevent actual upload
    };

    const handleSelectExportPath = async () => {
        if (!window.electronAPI?.selectMedia) {
            message.warning('此功能仅在桌面端可用');
            return;
        }

        try {
            const result = await window.electronAPI.selectMedia({ mode: 'folder' });
            const dir = getSelectedDirFromMediaSelect(result);
            if (dir) {
                form.setFieldValue(['general', 'exportPath'], dir);
                message.success('已选择导出路径');
            }
        } catch (error) {
            console.error('Failed to select folder:', error);
            message.error('选择文件夹失败');
        }
    };

    return (
        <div style={{ padding: '0 16px', flex: 1, minHeight: 0, overflowY: 'auto' }}>
            <Divider titlePlacement="left">个人资料</Divider>
            <div style={{ display: 'flex', alignItems: 'center', marginBottom: 24 }}>
                <Upload
                    name="avatar"
                    showUploadList={false}
                    beforeUpload={handleAvatarUpload}
                    accept="image/*"
                >
                    <div style={{ position: 'relative', cursor: 'pointer' }}>
                        <Avatar 
                            size={64} 
                            src={avatarUrl || DEFAULT_AVATAR}
                            style={{ backgroundColor: '#10B981', marginRight: 24 }} 
                        />
                        <div style={{
                            position: 'absolute',
                            bottom: 0,
                            right: 24,
                            background: '#fff',
                            borderRadius: '50%',
                            padding: 4,
                            boxShadow: '0 2px 8px rgba(0,0,0,0.15)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            width: 24,
                            height: 24
                        }}>
                            <SettingOutlined style={{ fontSize: 12, color: '#666' }} />
                        </div>
                    </div>
                </Upload>
                <div style={{ flex: 1 }}>
                    <Form.Item name={['general', 'username']} label="昵称" style={{ marginBottom: 12 }}>
                        <Input placeholder="请输入昵称" maxLength={20} />
                    </Form.Item>
                    <Form.Item name={['general', 'signature']} label="个性签名" style={{ marginBottom: 0 }}>
                        <Input.TextArea 
                            placeholder="写一句鼓励自己的话..." 
                            maxLength={200} 
                            autoSize={{ minRows: 1, maxRows: 3 }}
                        />
                    </Form.Item>
                </div>
            </div>

            <Divider titlePlacement="left">智能问候语</Divider>
            <Form.Item name={['general', 'greetings', 'morning']} label="早晨 (06:00 - 12:00)">
                <Input placeholder="早上好，开启元气满满的一天" />
            </Form.Item>
            <Form.Item name={['general', 'greetings', 'afternoon']} label="下午 (12:00 - 18:00)">
                <Input placeholder="下午好，继续加油" />
            </Form.Item>
            <Form.Item name={['general', 'greetings', 'evening']} label="晚上 (18:00 - 06:00)">
                <Input placeholder="晚上好，享受静谧时光" />
            </Form.Item>

            <Divider titlePlacement="left">界面偏好</Divider>
            <Form.Item name={['general', 'theme']} label="主题模式">
                <Select>
                    <Select.Option value="light">浅色模式 (Light)</Select.Option>
                    <Select.Option value="dark" disabled>深色模式 (Dark - Coming Soon)</Select.Option>
                    <Select.Option value="system" disabled>跟随系统 (System)</Select.Option>
                </Select>
            </Form.Item>
            
            <Divider titlePlacement="left">导出设置</Divider>
            <Form.Item label="默认图片导出路径" extra="每日总结图片将默认保存到此文件夹，不再弹出选择框。">
                <div style={{ display: 'flex', gap: 8 }}>
                    <Form.Item name={['general', 'exportPath']} noStyle>
                        <Input readOnly placeholder="未设置 (每次导出时询问)" />
                    </Form.Item>
                    <Button icon={<FolderOpenOutlined />} onClick={handleSelectExportPath}>
                        选择
                    </Button>
                </div>
            </Form.Item>
        </div>
    );
};

export default GeneralSettings;
