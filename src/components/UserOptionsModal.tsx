// src/components/UserOptionsModal.tsx
import React, { useEffect, useState, useRef } from 'react';
import { 
    Modal, Tabs, Form, Input, Select, Switch, Button, 
    Upload, Avatar, Space, Typography, Divider,
    Popconfirm, Alert, App
} from 'antd';
import { 
    UserOutlined, CalendarOutlined, DatabaseOutlined, 
    InfoCircleOutlined, UploadOutlined, DownloadOutlined,
    DeleteOutlined, SettingOutlined, ClockCircleOutlined,
    BellOutlined, LayoutOutlined
} from '@ant-design/icons';
import type { UploadProps } from 'antd';
import dayjs from 'dayjs';
import { TimePicker, Slider, Radio, InputNumber } from 'antd';
import { clearAllData, getDB, updateDB } from '../services/db';
import type { DBData, AppSettings } from '../types';
import appIconUrl from '../assets/logo.ico';
import { useCoreSpirit } from '../hooks/useAphorism';
import { DEFAULT_AVATAR } from '../utils/constants';
import { getSelectedDirFromMediaSelect, normalizeExportDir } from '../utils/exportPath';

const { Title, Text, Paragraph } = Typography;
const { Option } = Select;

interface UserOptionsModalProps {
    visible: boolean;
    onClose: () => void;
    initialTab?: string;
}

const UserOptionsModal: React.FC<UserOptionsModalProps> = ({ visible, onClose, initialTab = 'general' }) => {
    const { message, modal } = App.useApp();
    const [activeTab, setActiveTab] = useState(initialTab);
    const [settings, setSettings] = useState<AppSettings | null>(null);
    const [loading, setLoading] = useState(false);
    const [form] = Form.useForm();
    const coreSpirit = useCoreSpirit();
    const [avatarUrl, setAvatarUrl] = useState<string | undefined>(undefined);
    const [appVersion, setAppVersion] = useState<string>('2.1.2');

    // Fetch settings when modal opens
    useEffect(() => {
        if (visible) {
            setActiveTab(initialTab);
            fetchSettings();
            void (async () => {
                try {
                    const v = await window.electronAPI?.getAppVersion?.();
                    if (v) setAppVersion(v);
                } catch {
                    // Ignore version fetch errors
                }
            })();
        } else {
            form.resetFields();
            setAvatarUrl(undefined);
            setSettings(null);
        }
    }, [visible, initialTab]);

    const fetchSettings = async () => {
        try {
            setLoading(true);
            const dbData = await getDB();
            if (dbData.settings) {
                setSettings(dbData.settings);
                setAvatarUrl(dbData.settings.general.avatar);
                
                // Parse time for TimePicker
                const dailySummaryTime = dbData.settings.notifications?.dailySummary?.time 
                    ? dayjs(dbData.settings.notifications.dailySummary.time, 'HH:mm') 
                    : undefined;

                form.setFieldsValue({
                    // General
                    ...dbData.settings.general,
                    exportPath: normalizeExportDir(dbData.settings.general.exportPath),
                    greetingMorning: dbData.settings.general.greetings?.morning,
                    greetingAfternoon: dbData.settings.general.greetings?.afternoon,
                    greetingEvening: dbData.settings.general.greetings?.evening,
                    
                    // Schedule
                    ...dbData.settings.schedule,
                    dateSeparator: dbData.settings.schedule?.dateSeparator || '-',
                    
                    // Focus
                    defaultFocusDuration: dbData.settings.focus?.defaultDuration,
                    allowManualFocusEntry: dbData.settings.focus?.allowManualEntry,
                    soundVolume: dbData.settings.focus?.sounds?.volume,
                    focusSfxEnabled: dbData.settings.focus?.sounds?.enabled ?? true,
                    
                    // Notifications
                    notifyDailySummary: dbData.settings.notifications?.dailySummary?.enabled,
                    notifyDailySummaryTime: dailySummaryTime,
                    notifyFocusReminder: dbData.settings.notifications?.focusReminder?.enabled,
                    notifyFocusReminderInterval: dbData.settings.notifications?.focusReminder?.interval,
                    
                    // Interface
                    showSplashScreen: dbData.settings.interface?.showSplashScreen,
                    buttonSfxEnabled: dbData.settings.interface?.buttonSfxEnabled ?? true,
                });
            }
        } catch (error) {
            console.error('Failed to load settings', error);
            message.error('Failed to load settings');
        } finally {
            setLoading(false);
        }
    };

    const handleSave = async (): Promise<boolean> => {
        try {
            const values = await form.validateFields();
            if (!settings) {
                message.warning('设置加载中，请稍后重试');
                return false;
            }

            const newSettings: AppSettings = {
                general: {
                    username: values.username,
                    avatar: avatarUrl, // Use state for avatar
                    theme: values.theme,
                    signature: values.signature,
                    exportPath: values.exportPath,
                    greetings: {
                        morning: values.greetingMorning,
                        afternoon: values.greetingAfternoon,
                        evening: values.greetingEvening,
                    }
                },
                schedule: {
                    startHour: values.startHour,
                    endHour: values.endHour,
                    startOfWeek: values.startOfWeek,
                    dayStartHour: values.dayStartHour,
                    timeFormat: values.timeFormat,
                    dateFormat: values.dateFormat,
                    dateSeparator: values.dateSeparator,
                },
                focus: {
                    defaultDuration: values.defaultFocusDuration,
                    allowManualEntry: values.allowManualFocusEntry,
                    sounds: {
                            enabled: values.focusSfxEnabled,
                        volume: values.soundVolume,
                    }
                },
                notifications: {
                    dailySummary: {
                        enabled: values.notifyDailySummary,
                        time: values.notifyDailySummaryTime?.format('HH:mm') || '21:00',
                    },
                    focusReminder: {
                        enabled: values.notifyFocusReminder,
                        interval: values.notifyFocusReminderInterval,
                    }
                },
                interface: {
                        showSplashScreen: values.showSplashScreen,
                        buttonSfxEnabled: values.buttonSfxEnabled
                },
                diet: {
                    dailyWaterGoal: settings.diet?.dailyWaterGoal ?? 2000
                }
            };

            await updateDB('settings', newSettings);
            setSettings(newSettings);
            message.success('设置已保存');
            onClose();
            return true;
        } catch (error) {
            console.error('Save failed', error);
            message.error('保存失败，请检查输入');
            return false;
        }
    };

    const handleRequestClose = () => {
        if (!form.isFieldsTouched(true)) {
            onClose();
            return;
        }
        modal.confirm({
            title: '未保存更改',
            content: '是否保存本次修改？',
            okText: '保存并关闭',
            cancelText: '不保存关闭',
            closable: true,
            maskClosable: true,
            onOk: async () => {
                const ok = await handleSave();
                if (!ok) return Promise.reject();
                return undefined;
            },
            onCancel: () => onClose(),
        });
    };

    const handleAvatarUpload: UploadProps['beforeUpload'] = (file) => {
        const reader = new FileReader();
        reader.readAsDataURL(file);
        reader.onload = () => {
            const base64 = reader.result as string;
            setAvatarUrl(base64);
        };
        return false; // Prevent actual upload
    };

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
                
                // Basic validation
                if (!Array.isArray(data.tasks) || !Array.isArray(data.habits)) {
                    throw new Error('Invalid data format');
                }

                modal.confirm({
                    title: '确认导入数据？',
                    content: '这将覆盖当前的所有数据，且无法撤销。建议先备份当前数据。',
                    okText: '确认导入',
                    cancelText: '取消',
                    okType: 'danger',
                    onOk: async () => {
                        // Import all collections
                        // Note: Ideally we should update the whole DB file at once if using file-based DB
                        // But here we rely on updateDB key by key or we need a bulk update method
                        // Since updateDB mimics key-value updates, let's update major keys
                        // For Electron file-based, it writes to specific files.
                        
                        // We iterate over known keys
                        const keys: (keyof DBData)[] = [
                            'tasks', 'habits', 'habitRecords', 'focusLogs', 
                            'countdowns', 'journals', 'dailyStats', 
                            'courses', 'courseExceptions', 'semesters', 
                            'weeklyReviews', 'sleepRecords', 'settings'
                        ];

                        for (const key of keys) {
                            if (data[key]) {
                                await updateDB(key, data[key]);
                            }
                        }
                        
                        message.success('数据导入成功，页面将刷新');
                        setTimeout(() => window.location.reload(), 1500);
                    }
                });
            } catch (error) {
                message.error('文件解析失败，请检查是否为有效的备份文件');
            }
        };
        reader.readAsText(file);
        return false; // Prevent upload
    };

    const handleClearData = () => {
        let confirmText = '';
        const confirmModal = modal.confirm({
            title: '危险操作：清除所有数据',
            content: (
                <div>
                    <div>此操作将永久删除所有任务、习惯、专注记录等数据。</div>
                    <div style={{ marginTop: 8 }}>请输入 "DELETE" 确认。</div>
                    <Input
                        autoFocus
                        placeholder="DELETE"
                        onChange={(e) => {
                            confirmText = e.target.value;
                            confirmModal.update({ okButtonProps: { disabled: confirmText.trim() !== 'DELETE' } });
                        }}
                        onPressEnter={() => {
                            confirmModal.update({ okButtonProps: { disabled: confirmText.trim() !== 'DELETE' } });
                        }}
                        style={{ marginTop: 12 }}
                    />
                </div>
            ),
            okText: '清除数据',
            okType: 'danger',
            cancelText: '取消',
            onOk: async () => {
                if (confirmText.trim() !== 'DELETE') {
                    message.error('请输入 "DELETE" 确认');
                    throw new Error('DELETE confirmation required');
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

    const items = [
        {
            key: 'general',
            label: (
                <span>
                    <UserOutlined />
                    基础设置
                </span>
            ),
            children: (
                <div style={{ padding: '0 16px', flex: 1, minHeight: 0, overflowY: 'auto' }}>
                    <Form form={form} layout="vertical">
                        <Title level={4} style={{ color: 'var(--color-text-main)', marginTop: 0, marginBottom: 16 }}>个人资料</Title>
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
                                        style={{ backgroundColor: 'var(--color-primary)', marginRight: 24 }} 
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
                            <Form.Item name="username" label="昵称" style={{ flex: 1, margin: 0 }}>
                                <Input placeholder="请输入昵称" maxLength={20} />
                            </Form.Item>
                        </div>

                        <Divider style={{ margin: '16px 0' }} />
                        <Title level={4} style={{ color: 'var(--color-text-main)', marginTop: 24, marginBottom: 16 }}>界面偏好</Title>
                        <Form.Item name="theme" label="主题模式">
                            <Select>
                                <Option value="emerald">🌿 翠叶 (Day)</Option>
                                <Option value="soil">🟤 深壤 (Night)</Option>
                                <Option value="mist">🌫️ 晨雾 (Mist)</Option>
                                <Option value="sunrise">🌅 朝阳 (Morning)</Option>
                                <Option value="sky">🌌 晴空 (Clear Sky)</Option>
                                <Option value="sunset">🌇 暮光 (Evening)</Option>
                                <Option value="auto">⏰ 自动跟随时间 (Auto)</Option>
                            </Select>
                        </Form.Item>
                        <Form.Item shouldUpdate={(prev, curr) => prev.theme !== curr.theme} noStyle>
                            {({ getFieldValue }) => 
                                getFieldValue('theme') === 'auto' ? (
                                    <Alert 
                                        message="自动模式时间表" 
                                        description="05:00-08:00 晨雾 | 08:00-11:00 朝阳 | 11:00-14:00 翠叶 | 14:00-16:00 晴空 | 16:00-19:00 暮光 | 19:00-05:00 深壤" 
                                        type="info" 
                                        showIcon 
                                        style={{ marginBottom: 24 }} 
                                    />
                                ) : null
                            }
                        </Form.Item>
                        <Form.Item name="showSplashScreen" label="显示开屏动画" valuePropName="checked">
                            <Switch />
                        </Form.Item>

                        <Divider style={{ margin: '16px 0' }} />
                        <Title level={4} style={{ color: 'var(--color-text-main)', marginTop: 24, marginBottom: 16 }}>个性化内容</Title>
                        <Form.Item name="signature" label="个性签名 / 座右铭">
                            <Input placeholder="写下一句激励自己的话..." maxLength={20} showCount />
                        </Form.Item>

                        <Form.Item label="每日总结图片导出路径">
                            <Space style={{ width: '100%' }}>
                                <Form.Item shouldUpdate={(prev, curr) => prev.exportPath !== curr.exportPath} noStyle>
                                     {({ getFieldValue }) => (
                                         <Input 
                                             readOnly 
                                             placeholder="未设置（默认弹出选择框）" 
                                             style={{ width: 280 }}
                                             value={getFieldValue('exportPath') || undefined}
                                         />
                                     )}
                                 </Form.Item>
                                <Button 
                                    onClick={async () => {
                                        if (window.electronAPI?.selectMedia) {
                                            const res = await window.electronAPI.selectMedia({ mode: 'folder' });
                                            const dir = getSelectedDirFromMediaSelect(res);
                                            if (dir) form.setFieldsValue({ exportPath: dir });
                                        }
                                    }}
                                >
                                    更改
                                </Button>
                                <Button 
                                    danger
                                    type="text"
                                    onClick={() => {
                                        form.setFieldsValue({ exportPath: undefined });
                                    }}
                                >
                                    清除
                                </Button>
                            </Space>
                            <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 4 }}>
                                设置后，导出图片将自动保存到此文件夹，不再弹出选择框。
                            </div>
                        </Form.Item>
                        
                        <Form.Item label="自定义问候语">
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                                <Form.Item name="greetingMorning" noStyle>
                                    <Input prefix="早安" placeholder="默认：开启元气满满的一天" />
                                </Form.Item>
                                <Form.Item name="greetingAfternoon" noStyle>
                                    <Input prefix="午安" placeholder="默认：继续加油" />
                                </Form.Item>
                                <Form.Item name="greetingEvening" noStyle>
                                    <Input prefix="晚安" placeholder="默认：享受静谧时光" />
                                </Form.Item>
                            </div>
                        </Form.Item>
                    </Form>
                </div>
            )
        },
        {
            key: 'schedule',
            label: (
                <span>
                    <CalendarOutlined />
                    日程设置
                </span>
            ),
            children: (
                <div style={{ padding: '0 16px', flex: 1, minHeight: 0, overflowY: 'auto' }}>
                    <Form form={form} layout="vertical">
                        <Title level={4} style={{ color: 'var(--color-text-main)', marginTop: 0, marginBottom: 16 }}>日程视图设置</Title>
                        <Alert 
                            description="自定义日历和周视图的显示时间范围，以适应您的作息习惯。"
                            type="info"
                            showIcon
                            style={{ marginBottom: 24 }}
                        />
                        
                        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                            <Form.Item name="startHour" label="每日开始时间" style={{ flex: 1, minWidth: 220 }}>
                                <Select>
                                    {Array.from({ length: 12 }, (_, i) => (
                                        <Option key={i} value={i}>{i.toString().padStart(2, '0')}:00</Option>
                                    ))}
                                </Select>
                            </Form.Item>
                            <Form.Item name="endHour" label="每日结束时间" style={{ flex: 1, minWidth: 220 }}>
                                <Select>
                                    {Array.from({ length: 13 }, (_, i) => (
                                        <Option key={i + 12} value={i + 12}>{(i + 12).toString().padStart(2, '0')}:00</Option>
                                    ))}
                                </Select>
                            </Form.Item>
                        </div>
                        
                        <Form.Item name="startOfWeek" label="周起始日">
                            <Select>
                                <Option value={1}>周一 (Monday)</Option>
                                <Option value={0}>周日 (Sunday)</Option>
                            </Select>
                        </Form.Item>

                        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                            <Form.Item name="timeFormat" label="时间格式" style={{ flex: 1, minWidth: 220 }}>
                                <Select>
                                    <Option value="24h">24小时制 (14:30)</Option>
                                    <Option value="12h">12小时制 (02:30 PM)</Option>
                                </Select>
                            </Form.Item>
                            <Form.Item name="dateFormat" label="日期格式" style={{ flex: 1, minWidth: 260 }}>
                                <Select>
                                    <Option value="YYYY-MM-DD">YYYY-MM-DD (2024-03-15)</Option>
                                    <Option value="YYYY年MM月DD日">YYYY年MM月DD日 (2024年3月15日)</Option>
                                    <Option value="MM/DD/YYYY">MM/DD/YYYY (03/15/2024)</Option>
                                    <Option value="DD.MM.YYYY">DD.MM.YYYY (15.03.2024)</Option>
                                </Select>
                            </Form.Item>
                            <Form.Item name="dateSeparator" label="日期分隔符" style={{ width: 140, minWidth: 140 }}>
                                <Select>
                                    <Option value="-">- (横线)</Option>
                                    <Option value="/">/ (斜线)</Option>
                                    <Option value=".">. (点)</Option>
                                </Select>
                            </Form.Item>
                        </div>

                        <Divider style={{ margin: '16px 0' }} />
                        <Title level={4} style={{ color: 'var(--color-text-main)', marginTop: 24, marginBottom: 16 }}>每日总结逻辑</Title>
                        <Title level={5} style={{ margin: '8px 0', fontWeight: 700, color: 'var(--color-text-main)' }}>每日开始时间</Title>
                        <Alert 
                            description="设定每日总结的默认视图切换时间点：在该时间点之前打开每日总结，默认显示“昨日”；到达时间点后默认显示“今日”。如果您习惯熬夜，可将其设置为凌晨（例如 4:00）。"
                            type="warning"
                            showIcon
                            style={{ marginBottom: 24 }}
                        />
                        <Form.Item name="dayStartHour" label="新的一天开始于 (针对每日总结)">
                            <Select>
                                {Array.from({ length: 13 }, (_, i) => (
                                    <Option key={i} value={i}>{i.toString().padStart(2, '0')}:00</Option>
                                ))}
                            </Select>
                        </Form.Item>
                    </Form>
                </div>
            )
        },
        {
            key: 'focus',
            label: (
                <span>
                    <ClockCircleOutlined />
                    专注设置
                </span>
            ),
            children: (
                <div style={{ padding: '0 16px', flex: 1, minHeight: 0, overflowY: 'auto' }}>
                    <Form form={form} layout="vertical">
                        <Title level={4} style={{ color: 'var(--color-text-main)', marginTop: 0, marginBottom: 16 }}>专注模式配置</Title>
                        <Alert 
                            description="自定义您的专注体验，包括时长、声音和补录规则。"
                            type="info"
                            showIcon
                            style={{ marginBottom: 24 }}
                        />

                        <Form.Item name="defaultFocusDuration" label="默认自定义专注时长 (分钟)">
                            <Radio.Group buttonStyle="solid">
                                <Radio.Button value={25}>25</Radio.Button>
                                <Radio.Button value={45}>45</Radio.Button>
                                <Radio.Button value={60}>60</Radio.Button>
                                <Radio.Button value={90}>90</Radio.Button>
                            </Radio.Group>
                        </Form.Item>

                        <Form.Item name="allowManualFocusEntry" label="允许手动补录专注记录" valuePropName="checked">
                            <Switch />
                        </Form.Item>

                        <Divider style={{ margin: '16px 0' }} />
                        <Title level={4} style={{ color: 'var(--color-text-main)', marginTop: 24, marginBottom: 16 }}>声音设置</Title>
                        <Form.Item name="soundVolume" label="提示音音量">
                            <Slider min={0} max={100} />
                        </Form.Item>
                        <Form.Item name="focusSfxEnabled" label="专注计时提示音" valuePropName="checked">
                            <Switch checkedChildren="开启" unCheckedChildren="关闭" />
                        </Form.Item>
                        <Form.Item name="buttonSfxEnabled" label="按钮提示音" valuePropName="checked">
                            <Switch checkedChildren="开启" unCheckedChildren="关闭" />
                        </Form.Item>
                    </Form>
                </div>
            )
        },
        {
            key: 'notifications',
            label: (
                <span>
                    <BellOutlined />
                    通知提醒
                </span>
            ),
            children: (
                <div style={{ padding: '0 16px', flex: 1, minHeight: 0, overflowY: 'auto' }}>
                    <Form form={form} layout="vertical">
                        <Title level={4} style={{ color: 'var(--color-text-main)', marginTop: 0, marginBottom: 16 }}>每日总结提醒</Title>
                        <Form.Item name="notifyDailySummary" valuePropName="checked">
                            <Switch checkedChildren="开启" unCheckedChildren="关闭" />
                        </Form.Item>
                        <Form.Item name="notifyDailySummaryTime" label="提醒时间">
                            <TimePicker format="HH:mm" style={{ width: '100%' }} />
                        </Form.Item>

                        <Divider style={{ margin: '16px 0' }} />
                        <Title level={4} style={{ color: 'var(--color-text-main)', marginTop: 24, marginBottom: 16 }}>专注提醒</Title>
                        <Form.Item name="notifyFocusReminder" label="专注时间过长提醒休息" valuePropName="checked">
                            <Switch checkedChildren="开启" unCheckedChildren="关闭" />
                        </Form.Item>
                        <Form.Item name="notifyFocusReminderInterval" label="提醒间隔 (分钟)">
                            <InputNumber min={60} step={30} style={{ width: '100%' }} />
                        </Form.Item>
                    </Form>
                </div>
            )
        },
        {
            key: 'data',
            label: (
                <span>
                    <DatabaseOutlined />
                    数据管理
                </span>
            ),
            children: (
                <div style={{ padding: '0 16px', flex: 1, minHeight: 0, overflowY: 'auto' }}>
                    <Title level={4} style={{ color: 'var(--color-text-main)', marginTop: 0, marginBottom: 16 }}>数据备份与恢复</Title>
                    <Paragraph type="secondary">
                        定期备份您的数据是一个好习惯。您可以将所有数据导出为 JSON 文件，并在需要时恢复。
                    </Paragraph>
                    
                    <Space orientation="vertical" style={{ width: '100%' }} size="large">
                        <div style={{ background: 'var(--color-bg-subtle)', padding: 16, borderRadius: 8, border: '1px solid var(--color-border-light)' }}>
                            <Space align="center" style={{ width: '100%', justifyContent: 'space-between' }}>
                                <div>
                                    <div style={{ fontWeight: 500, color: 'var(--color-text-main)' }}>导出数据</div>
                                    <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>下载当前所有数据的备份文件</div>
                                </div>
                                <Button icon={<DownloadOutlined />} onClick={handleExport}>
                                    立即导出
                                </Button>
                            </Space>
                        </div>

                        <div style={{ background: 'var(--color-bg-subtle)', padding: 16, borderRadius: 8, border: '1px solid var(--color-border-light)' }}>
                            <Space align="center" style={{ width: '100%', justifyContent: 'space-between' }}>
                                <div>
                                    <div style={{ fontWeight: 500, color: 'var(--color-text-main)' }}>导入数据</div>
                                    <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>从备份文件恢复数据 (将覆盖现有数据)</div>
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
            )
        },
        {
            key: 'about',
            label: (
                <span>
                    <InfoCircleOutlined />
                    关于软件
                </span>
            ),
            children: (
                <div style={{ padding: '0 16px', flex: 1, minHeight: 0, overflowY: 'auto' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '24px 0' }}>
                    <img 
                        src={appIconUrl} 
                        alt="Logo" 
                        style={{ width: 80, height: 80, borderRadius: 20, marginBottom: 16, boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }} 
                    />
                    <Title level={3} style={{ margin: 0, color: 'var(--color-primary)' }}>LifeManager</Title>
                    <Text type="secondary" style={{ marginBottom: 24 }}>v{appVersion}</Text>

                    <div style={{  
                        background: 'var(--color-bg-layout)', 
                        padding: '24px', 
                        borderRadius: 16, 
                        width: '100%', 
                        maxWidth: 420,
                        textAlign: 'center',
                        marginBottom: 24,
                        border: '1px solid var(--color-border)'
                    }}>
                        <Paragraph style={{ 
                            margin: 0, 
                            color: 'var(--color-primary)', 
                            fontFamily: '"Noto Serif SC", serif', 
                            fontWeight: 600,
                            fontSize: 18,
                            fontStyle: 'italic'
                        }}>
                            "{coreSpirit}"
                        </Paragraph>
                    </div>

                    <Space orientation="vertical" align="center" size={4}>
                        <Text type="secondary" style={{ fontSize: 12 }}>Designed for Personal Growth</Text>
                        <Text type="secondary" style={{ fontSize: 12 }}>© 2026 付jumping</Text>
                    </Space>
                </div>
                </div>
            )
        }
    ];

    return (
        <Modal
            title="用户选项"
            open={visible}
            onCancel={handleRequestClose}
            width={720}
            footer={[
                <Button key="close" onClick={handleRequestClose}>
                    关闭
                </Button>,
                <Button
                    key="save"
                    type="primary"
                    onClick={() => void handleSave()}
                    disabled={loading || !settings}
                >
                    保存设置
                </Button>
            ]}
            maskClosable={false}
            styles={{ body: { height: 500, padding: 0, overflow: 'hidden', display: 'flex' } }}
        >
            <Form form={form} component={false} />
            <Tabs 
                activeKey={activeTab}
                onChange={setActiveTab}
                items={items} 
                tabPosition="left"
                className="user-options-tabs"
                style={{ height: '100%', flex: 1, minWidth: 0 }}
                tabBarStyle={{ margin: 0, padding: '16px 0' }}
            />
        </Modal>
    );
};

export default UserOptionsModal;
