import React, { useEffect, useState } from 'react';
import {
    Modal,
    Tabs,
    Form,
    Input,
    Select,
    Switch,
    Button,
    Upload,
    Avatar,
    Space,
    Typography,
    Divider,
    Alert,
    App,
    TimePicker,
    Slider,
    Radio,
    InputNumber,
} from 'antd';
import {
    UserOutlined,
    CalendarOutlined,
    DatabaseOutlined,
    InfoCircleOutlined,
    UploadOutlined,
    DownloadOutlined,
    DeleteOutlined,
    SettingOutlined,
    ClockCircleOutlined,
    BellOutlined,
    HeartOutlined,
    BgColorsOutlined,
    FolderOpenOutlined,
    CloudSyncOutlined,
} from '@ant-design/icons';
import type { UploadProps } from 'antd';
import dayjs from 'dayjs';
import { clearAllData, DEFAULT_SETTINGS, getDB, normalizeSettings, replaceAllData } from '../services/db';
import { saveSettings } from '../commands/settings';
import type { DBData, AppSettings } from '../types';
import appIconUrl from '../assets/logo.ico';
import { useCoreSpirit } from '../hooks/useAphorism';
import { syncManager } from '../services/syncManager';
import { DEFAULT_AVATAR } from '../utils/constants';
import { getSelectedDirFromMediaSelect, normalizeExportDir } from '../utils/exportPath';
import { getGreetingMessage } from '../utils/timeUtils';

const { Title, Text, Paragraph } = Typography;
const { Option } = Select;

interface UserOptionsModalProps {
    visible: boolean;
    onClose: () => void;
    initialTab?: string;
}

const tabContentStyle: React.CSSProperties = {
    padding: '0 20px 8px',
    flex: 1,
    minHeight: 0,
    overflowY: 'auto',
};

const previewCardStyle: React.CSSProperties = {
    background: 'var(--color-bg-subtle)',
    borderRadius: 14,
    border: '1px solid var(--color-border-light)',
    padding: 16,
    minHeight: 148,
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
};

const sectionTitleStyle: React.CSSProperties = {
    color: 'var(--color-text-main)',
    marginTop: 0,
    marginBottom: 16,
};

const formatSyncTime = (value?: string | null): string =>
    value ? dayjs(value).format('YYYY-MM-DD HH:mm') : '从未';

const UserOptionsModalContent: React.FC<UserOptionsModalProps> = ({ visible, onClose, initialTab = 'profile' }) => {
    const { message, modal } = App.useApp();
    const [activeTab, setActiveTab] = useState(initialTab);
    const [settings, setSettings] = useState<AppSettings | null>(null);
    const [loading, setLoading] = useState(false);
    const [form] = Form.useForm();
    const coreSpirit = useCoreSpirit();
    const [avatarUrl, setAvatarUrl] = useState<string | undefined>(undefined);
    const [appVersion, setAppVersion] = useState<string>('2.2.0');
    const [syncShellState, setSyncShellState] = useState<Awaited<ReturnType<typeof syncManager.getShellState>> | null>(null);
    const [syncing, setSyncing] = useState(false);

    useEffect(() => {
        if (visible) {
            setActiveTab(initialTab);
            void fetchSettings();
            void fetchSyncShellState();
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
            setSyncShellState(null);
        }
    }, [visible, initialTab, form]);

    const fetchSettings = async () => {
        try {
            setLoading(true);
            const dbData = await getDB();
            if (dbData.settings) {
                const currentSettings = normalizeSettings(dbData.settings).settings satisfies AppSettings;

                setSettings(currentSettings);
                setAvatarUrl(currentSettings.general.avatar);

                form.setFieldsValue({
                    username: currentSettings.general.username,
                    signature: currentSettings.general.signature,
                    theme: currentSettings.general.theme,
                    exportPath: normalizeExportDir(currentSettings.general.exportPath),
                    companionUseCustomName: currentSettings.companion.useCustomName,
                    companionCustomName: currentSettings.companion.customName,
                    companionTone: currentSettings.companion.tone,
                    companionNameUsage: currentSettings.companion.nameUsage,
                    companionLateNightCare: currentSettings.companion.lateNightCare,
                    companionFocusCare: currentSettings.companion.focusCare,
                    startHour: currentSettings.schedule.startHour,
                    endHour: currentSettings.schedule.endHour,
                    startOfWeek: currentSettings.schedule.startOfWeek,
                    dayStartHour: currentSettings.schedule.dayStartHour,
                    timeFormat: currentSettings.schedule.timeFormat,
                    dateFormat: currentSettings.schedule.dateFormat,
                    dateSeparator: currentSettings.schedule.dateSeparator,
                    defaultFocusDuration: currentSettings.focus.defaultDuration,
                    allowManualFocusEntry: currentSettings.focus.allowManualEntry,
                    soundVolume: currentSettings.focus.sounds.volume,
                    focusSfxEnabled: currentSettings.focus.sounds.enabled ?? true,
                    notifyDailySummary: currentSettings.notifications.dailySummary.enabled,
                    notifyDailySummaryTime: dayjs(currentSettings.notifications.dailySummary.time, 'HH:mm'),
                    notifyFocusReminder: currentSettings.notifications.focusReminder.enabled,
                    notifyFocusReminderInterval: currentSettings.notifications.focusReminder.interval,
                    showSplashScreen: currentSettings.interface.showSplashScreen,
                    buttonSfxEnabled: currentSettings.interface.buttonSfxEnabled ?? true,
                    closeAction: currentSettings.interface.closeAction ?? 'ask',
                    syncServerBaseUrl: currentSettings.sync.serverBaseUrl,
                });
            }
        } catch (error) {
            console.error('Failed to load settings', error);
            message.error('设置加载失败');
        } finally {
            setLoading(false);
        }
    };

    const fetchSyncShellState = async () => {
        try {
            const nextState = await syncManager.getShellState();
            setSyncShellState(nextState);
        } catch (error) {
            console.error('Failed to load sync shell state', error);
            setSyncShellState(null);
        }
    };

    const buildSettingsFromValues = (values: Record<string, any>): AppSettings => {
        const base = settings ?? DEFAULT_SETTINGS;
        return {
            general: {
                ...base.general,
                username: values.username ?? base.general.username,
                avatar: avatarUrl,
                theme: values.theme ?? base.general.theme,
                signature: values.signature ?? base.general.signature,
                exportPath: normalizeExportDir(values.exportPath ?? base.general.exportPath),
            },
            companion: {
                ...base.companion,
                useCustomName: values.companionUseCustomName ?? base.companion.useCustomName,
                customName: values.companionCustomName ?? base.companion.customName,
                tone: values.companionTone ?? base.companion.tone,
                nameUsage: values.companionNameUsage ?? base.companion.nameUsage,
                lateNightCare: values.companionLateNightCare ?? base.companion.lateNightCare,
                focusCare: values.companionFocusCare ?? base.companion.focusCare,
            },
            schedule: {
                ...base.schedule,
                startHour: values.startHour ?? base.schedule.startHour,
                endHour: values.endHour ?? base.schedule.endHour,
                startOfWeek: values.startOfWeek ?? base.schedule.startOfWeek,
                dayStartHour: values.dayStartHour ?? base.schedule.dayStartHour,
                timeFormat: values.timeFormat ?? base.schedule.timeFormat,
                dateFormat: values.dateFormat ?? base.schedule.dateFormat,
                dateSeparator: values.dateSeparator ?? base.schedule.dateSeparator,
            },
            focus: {
                ...base.focus,
                defaultDuration: values.defaultFocusDuration ?? base.focus.defaultDuration,
                allowManualEntry: values.allowManualFocusEntry ?? base.focus.allowManualEntry,
                sounds: {
                    ...base.focus.sounds,
                    enabled: values.focusSfxEnabled ?? base.focus.sounds.enabled ?? true,
                    volume: values.soundVolume ?? base.focus.sounds.volume,
                },
            },
            notifications: {
                ...base.notifications,
                dailySummary: {
                    ...base.notifications.dailySummary,
                    enabled: values.notifyDailySummary ?? base.notifications.dailySummary.enabled,
                    time: (values.notifyDailySummaryTime as dayjs.Dayjs | undefined)?.format('HH:mm')
                        || base.notifications.dailySummary.time,
                },
                focusReminder: {
                    ...base.notifications.focusReminder,
                    enabled: values.notifyFocusReminder ?? base.notifications.focusReminder.enabled,
                    interval: values.notifyFocusReminderInterval ?? base.notifications.focusReminder.interval,
                },
            },
            interface: {
                ...base.interface,
                showSplashScreen: values.showSplashScreen ?? base.interface.showSplashScreen,
                buttonSfxEnabled: values.buttonSfxEnabled ?? base.interface.buttonSfxEnabled ?? true,
                closeAction: values.closeAction ?? base.interface.closeAction ?? 'ask',
            },
            diet: {
                ...base.diet,
            },
            sync: {
                ...base.sync,
                serverBaseUrl: values.syncServerBaseUrl ?? base.sync.serverBaseUrl,
            },
        };
    };

    const handleSave = async (): Promise<boolean> => {
        try {
            const values = await form.validateFields();
            if (!settings) {
                message.warning('设置加载中，请稍后重试');
                return false;
            }

            const newSettings = buildSettingsFromValues(values);
            const result = await saveSettings(newSettings);
            setSettings(result.settings);
            form.setFieldValue('syncServerBaseUrl', result.settings.sync.serverBaseUrl);
            await fetchSyncShellState();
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
            title: '尚未保存修改',
            content: '要先保存这次修改再关闭吗？',
            okText: '保存并关闭',
            cancelText: '直接关闭',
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
        return false;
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

                if (!Array.isArray(data.tasks) || !Array.isArray(data.habits)) {
                    throw new Error('Invalid data format');
                }

                modal.confirm({
                    title: '确认导入数据？',
                    content: '导入会覆盖当前已有数据，建议先导出一次备份。',
                    okText: '确认导入',
                    cancelText: '取消',
                    okType: 'danger',
                    onOk: async () => {
                        await replaceAllData(data);
                        message.success('数据导入成功，页面即将刷新');
                        setTimeout(() => window.location.reload(), 1500);
                    },
                });
            } catch (error) {
                message.error('文件解析失败，请确认这是有效的备份文件');
            }
        };
        reader.readAsText(file);
        return false;
    };

    const handleClearData = () => {
        let confirmText = '';
        const confirmModal = modal.confirm({
            title: '危险操作：清除所有数据',
            content: (
                <div>
                    <div>这会永久删除任务、习惯、专注记录、总结内容等本地数据。</div>
                    <div style={{ marginTop: 8 }}>请输入 “DELETE” 以继续，设置会被保留。</div>
                    <Input
                        autoFocus
                        placeholder="DELETE"
                        onChange={(e) => {
                            confirmText = e.target.value;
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
                    message.error('请输入 “DELETE” 确认');
                    throw new Error('DELETE confirmation required');
                }
                await clearAllData({ keepSettings: true });
                localStorage.removeItem('customBackgrounds');
                localStorage.removeItem('customNoises');
                localStorage.removeItem('focusSettings');

                message.success('所有本地数据已清除');
                setTimeout(() => window.location.reload(), 1000);
            },
        });
        confirmModal.update({ okButtonProps: { disabled: true } });
    };

    const handleToggleSyncEnabled = async (checked: boolean) => {
        try {
            await syncManager.setSyncEnabled(checked);
            await fetchSyncShellState();
            message.success(checked ? '已开启同步开关' : '已关闭同步开关');
        } catch (error) {
            console.error('Failed to update sync switch', error);
            message.error('同步开关更新失败');
        }
    };

    const handleManualSync = () => {
        if (syncing) {
            return;
        }

        void (async () => {
            try {
                setSyncing(true);
                const result = await syncManager.syncNow();
                await fetchSyncShellState();
                message.success(
                    `同步完成：推送 ${result.pushedCount} 条，拉取 ${result.pulledCount} 条，应用 ${result.appliedCount} 条`,
                );
            } catch (error) {
                console.error('Manual sync failed', error);
                const errorMessage =
                    error instanceof Error && error.message.trim()
                        ? error.message
                        : '手动同步失败';
                message.error(errorMessage);
            } finally {
                setSyncing(false);
            }
        })();
    };

    const renderPreviewCards = () => (
        <Form.Item shouldUpdate noStyle>
            {({ getFieldsValue }) => {
                const draftSettings = buildSettingsFromValues(getFieldsValue(true));
                const previewItems = [
                    {
                        title: '清晨打开',
                        context: { now: new Date('2026-03-20T08:30:00'), plannedCount: 2, focusMinutes: 0 },
                    },
                    {
                        title: '晚上收尾',
                        context: { now: new Date('2026-03-20T19:30:00'), plannedCount: 3, focusMinutes: 60 },
                    },
                    {
                        title: '深夜使用',
                        context: { now: new Date('2026-03-20T23:20:00'), plannedCount: 5, focusMinutes: 90 },
                    },
                ] as const;

                return (
                    <div style={{ marginTop: 24 }}>
                        <Title level={5} style={{ marginTop: 0, marginBottom: 12 }}>效果预览</Title>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
                            {previewItems.map((item) => {
                                const greeting = getGreetingMessage(draftSettings.general.username, draftSettings, item.context);
                                return (
                                    <div key={item.title} style={previewCardStyle}>
                                        <Text type="secondary" style={{ fontSize: 12 }}>{item.title}</Text>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                            <span style={{ fontSize: 26 }}>{greeting.icon}</span>
                                            <Text strong style={{ color: 'var(--color-text-main)' }}>{greeting.greeting}</Text>
                                        </div>
                                        <Text type="secondary" style={{ lineHeight: 1.7 }}>{greeting.supportingText}</Text>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                );
            }}
        </Form.Item>
    );

    const items = [
        {
            key: 'profile',
            label: (
                <span>
                    <UserOutlined />
                    个人资料
                </span>
            ),
            children: (
                <div style={tabContentStyle}>
                    <Form form={form} layout="vertical">
                        <Title level={4} style={sectionTitleStyle}>个人资料</Title>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 20, marginBottom: 24, flexWrap: 'wrap' }}>
                            <Upload
                                name="avatar"
                                showUploadList={false}
                                beforeUpload={handleAvatarUpload}
                                accept="image/*"
                            >
                                <div style={{ position: 'relative', cursor: 'pointer' }}>
                                    <Avatar
                                        size={72}
                                        src={avatarUrl || DEFAULT_AVATAR}
                                        style={{ backgroundColor: 'var(--color-primary)' }}
                                    />
                                    <div style={{
                                        position: 'absolute',
                                        bottom: -2,
                                        right: -2,
                                        background: '#fff',
                                        borderRadius: '50%',
                                        padding: 4,
                                        boxShadow: '0 2px 8px rgba(0,0,0,0.15)',
                                        width: 24,
                                        height: 24,
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                    }}>
                                        <SettingOutlined style={{ fontSize: 12, color: '#666' }} />
                                    </div>
                                </div>
                            </Upload>
                            <div style={{ flex: 1, minWidth: 260 }}>
                                <Form.Item name="username" label="用户名" style={{ marginBottom: 12 }}>
                                    <Input placeholder="输入你希望被称呼的名字" maxLength={20} />
                                </Form.Item>
                                <Form.Item name="signature" label="个性签名" style={{ marginBottom: 0 }}>
                                    <Input placeholder="写下一句你想留在侧边栏的小句子" maxLength={40} showCount />
                                </Form.Item>
                            </div>
                        </div>
                    </Form>
                </div>
            ),
        },
        {
            key: 'companion',
            label: (
                <span>
                    <HeartOutlined />
                    陪伴与欢迎
                </span>
            ),
            children: (
                <div style={tabContentStyle}>
                    <Form form={form} layout="vertical">
                        <Title level={4} style={sectionTitleStyle}>陪伴与欢迎</Title>
                        <Alert
                            title="系统会根据时间、当天安排和专注状态自动生成欢迎语"
                            description="这里不需要自己写早安午安晚安。你只需要告诉我，你更喜欢被怎样称呼，以及整体彩度和温度。"
                            type="info"
                            showIcon
                            style={{ marginBottom: 20 }}
                        />

                        <Form.Item name="companionUseCustomName" label="使用自定义称呼" valuePropName="checked">
                            <Switch checkedChildren="开启" unCheckedChildren="关闭" />
                        </Form.Item>
                        <Form.Item shouldUpdate={(prev, curr) => prev.companionUseCustomName !== curr.companionUseCustomName} noStyle>
                            {({ getFieldValue }) => getFieldValue('companionUseCustomName') ? (
                                <Form.Item name="companionCustomName" label="自定义称呼">
                                    <Input placeholder="比如：阿满、小满同学、小朋友" maxLength={20} />
                                </Form.Item>
                            ) : null}
                        </Form.Item>

                        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                            <Form.Item name="companionTone" label="陪伴风格" style={{ flex: '1 1 260px' }}>
                                <Select>
                                    <Option value="gentle">温柔陪伴</Option>
                                    <Option value="calm">安静克制</Option>
                                    <Option value="light">轻松明亮</Option>
                                </Select>
                            </Form.Item>
                            <Form.Item name="companionNameUsage" label="名字出现方式" style={{ flex: '1 1 260px' }}>
                                <Select>
                                    <Option value="balanced">自然出现（推荐）</Option>
                                    <Option value="always">每次都带上称呼</Option>
                                    <Option value="minimal">尽量少直接点名</Option>
                                </Select>
                            </Form.Item>
                        </div>

                        <Form.Item name="companionLateNightCare" label="深夜时更温柔地提醒我" valuePropName="checked">
                            <Switch checkedChildren="开启" unCheckedChildren="关闭" />
                        </Form.Item>
                        <Form.Item name="companionFocusCare" label="当天已有专注时，优先给我一点肯定和松弛感" valuePropName="checked">
                            <Switch checkedChildren="开启" unCheckedChildren="关闭" />
                        </Form.Item>

                        {renderPreviewCards()}
                    </Form>
                </div>
            ),
        },
        {
            key: 'appearance',
            label: (
                <span>
                    <BgColorsOutlined />
                    主题与界面
                </span>
            ),
            children: (
                <div style={tabContentStyle}>
                    <Form form={form} layout="vertical">
                        <Title level={4} style={sectionTitleStyle}>主题与界面</Title>
                        <Form.Item name="theme" label="主题模式">
                            <Select>
                                <Option value="emerald">翠叶</Option>
                                <Option value="soil">深壤</Option>
                                <Option value="mist">晨雾</Option>
                                <Option value="sunrise">朝阳</Option>
                                <Option value="sky">晴空</Option>
                                <Option value="sunset">暮光</Option>
                                <Option value="auto">跟随时间自动切换</Option>
                            </Select>
                        </Form.Item>
                        <Form.Item shouldUpdate={(prev, curr) => prev.theme !== curr.theme} noStyle>
                            {({ getFieldValue }) => getFieldValue('theme') === 'auto' ? (
                                <Alert
                                    title="自动切换时间表"
                                    description="05:00-08:00 晨雾，08:00-11:00 朝阳，11:00-14:00 翠叶，14:00-16:00 晴空，16:00-19:00 暮光，19:00-05:00 深壤。"
                                    type="info"
                                    showIcon
                                    style={{ marginBottom: 20 }}
                                />
                            ) : null}
                        </Form.Item>
                        <Form.Item name="showSplashScreen" label="显示开屏动画" valuePropName="checked">
                            <Switch checkedChildren="开启" unCheckedChildren="关闭" />
                        </Form.Item>
                        <Form.Item name="closeAction" label="关闭窗口时">
                            <Select>
                                <Option value="ask">每次询问</Option>
                                <Option value="quit">直接退出</Option>
                                <Option value="tray">隐藏到系统托盘</Option>
                            </Select>
                        </Form.Item>
                    </Form>
                </div>
            ),
        },
        {
            key: 'schedule',
            label: (
                <span>
                    <CalendarOutlined />
                    日程与时间
                </span>
            ),
            children: (
                <div style={tabContentStyle}>
                    <Form form={form} layout="vertical">
                        <Title level={4} style={sectionTitleStyle}>日程与时间</Title>
                        <Alert
                            description="你可以在这里定义日历视图的时间范围、周起始日，以及 Daily Summary 里“新的一天”从什么时候开始。"
                            type="info"
                            showIcon
                            style={{ marginBottom: 20 }}
                        />

                        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                            <Form.Item name="startHour" label="每日开始时间" style={{ flex: '1 1 220px' }}>
                                <Select>
                                    {Array.from({ length: 12 }, (_, i) => (
                                        <Option key={i} value={i}>{i.toString().padStart(2, '0')}:00</Option>
                                    ))}
                                </Select>
                            </Form.Item>
                            <Form.Item name="endHour" label="每日结束时间" style={{ flex: '1 1 220px' }}>
                                <Select>
                                    {Array.from({ length: 13 }, (_, i) => (
                                        <Option key={i + 12} value={i + 12}>{(i + 12).toString().padStart(2, '0')}:00</Option>
                                    ))}
                                </Select>
                            </Form.Item>
                        </div>

                        <Form.Item name="startOfWeek" label="每周从哪一天开始">
                            <Select>
                                <Option value={1}>周一</Option>
                                <Option value={0}>周日</Option>
                            </Select>
                        </Form.Item>

                        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                            <Form.Item name="timeFormat" label="时间格式" style={{ flex: '1 1 220px' }}>
                                <Select>
                                    <Option value="24h">24 小时制</Option>
                                    <Option value="12h">12 小时制</Option>
                                </Select>
                            </Form.Item>
                            <Form.Item name="dateFormat" label="日期格式" style={{ flex: '1 1 260px' }}>
                                <Select>
                                    <Option value="YYYY-MM-DD">YYYY-MM-DD</Option>
                                    <Option value="YYYY年MM月DD日">YYYY年MM月DD日</Option>
                                    <Option value="MM/DD/YYYY">MM/DD/YYYY</Option>
                                    <Option value="DD.MM.YYYY">DD.MM.YYYY</Option>
                                </Select>
                            </Form.Item>
                            <Form.Item name="dateSeparator" label="日期分隔符" style={{ width: 140 }}>
                                <Select>
                                    <Option value="-">-</Option>
                                    <Option value="/">/</Option>
                                    <Option value=".">.</Option>
                                </Select>
                            </Form.Item>
                        </div>

                        <Divider style={{ margin: '12px 0 16px' }} />
                        <Title level={5} style={{ marginTop: 0 }}>Daily Summary 的一天从何时开始</Title>
                        <Paragraph type="secondary">
                            如果你习惯熬夜，可以把“新的一天开始于”调到凌晨 3 点或 4 点，这样深夜写总结时，系统不会太早把你推到下一天。
                        </Paragraph>
                        <Form.Item name="dayStartHour" label="新的一天开始于">
                            <Select>
                                {Array.from({ length: 13 }, (_, i) => (
                                    <Option key={i} value={i}>{i.toString().padStart(2, '0')}:00</Option>
                                ))}
                            </Select>
                        </Form.Item>
                    </Form>
                </div>
            ),
        },
        {
            key: 'focus',
            label: (
                <span>
                    <ClockCircleOutlined />
                    专注与声音
                </span>
            ),
            children: (
                <div style={tabContentStyle}>
                    <Form form={form} layout="vertical">
                        <Title level={4} style={sectionTitleStyle}>专注与声音</Title>
                        <Form.Item name="defaultFocusDuration" label="默认专注时长（分钟）">
                            <Radio.Group buttonStyle="solid">
                                <Radio.Button value={25}>25</Radio.Button>
                                <Radio.Button value={45}>45</Radio.Button>
                                <Radio.Button value={60}>60</Radio.Button>
                                <Radio.Button value={90}>90</Radio.Button>
                            </Radio.Group>
                        </Form.Item>

                        <Form.Item name="allowManualFocusEntry" label="允许手动补录专注记录" valuePropName="checked">
                            <Switch checkedChildren="开启" unCheckedChildren="关闭" />
                        </Form.Item>

                        <Divider style={{ margin: '12px 0 16px' }} />
                        <Title level={5} style={{ marginTop: 0 }}>声音反馈</Title>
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
            ),
        },
        {
            key: 'notifications',
            label: (
                <span>
                    <BellOutlined />
                    提醒与通知
                </span>
            ),
            children: (
                <div style={tabContentStyle}>
                    <Form form={form} layout="vertical">
                        <Title level={4} style={sectionTitleStyle}>提醒与通知</Title>
                        <Alert
                            description="这些提醒仍然以轻量为主，避免打断感太强。"
                            type="info"
                            showIcon
                            style={{ marginBottom: 20 }}
                        />

                        <Title level={5} style={{ marginTop: 0, marginBottom: 12 }}>每日总结提醒</Title>
                        <Form.Item name="notifyDailySummary" label="开启每日总结提醒" valuePropName="checked">
                            <Switch checkedChildren="开启" unCheckedChildren="关闭" />
                        </Form.Item>
                        <Form.Item shouldUpdate={(prev, curr) => prev.notifyDailySummary !== curr.notifyDailySummary} noStyle>
                            {({ getFieldValue }) => getFieldValue('notifyDailySummary') ? (
                                <Form.Item name="notifyDailySummaryTime" label="提醒时间">
                                    <TimePicker format="HH:mm" style={{ width: '100%' }} />
                                </Form.Item>
                            ) : null}
                        </Form.Item>

                        <Divider style={{ margin: '12px 0 16px' }} />
                        <Title level={5} style={{ marginTop: 0, marginBottom: 12 }}>长时间专注提醒</Title>
                        <Form.Item name="notifyFocusReminder" label="专注太久时提醒我休息" valuePropName="checked">
                            <Switch checkedChildren="开启" unCheckedChildren="关闭" />
                        </Form.Item>
                        <Form.Item shouldUpdate={(prev, curr) => prev.notifyFocusReminder !== curr.notifyFocusReminder} noStyle>
                            {({ getFieldValue }) => getFieldValue('notifyFocusReminder') ? (
                                <Form.Item name="notifyFocusReminderInterval" label="提醒间隔（分钟）">
                                    <InputNumber min={60} step={30} style={{ width: '100%' }} />
                                </Form.Item>
                            ) : null}
                        </Form.Item>
                    </Form>
                </div>
            ),
        },
        {
            key: 'sync',
            label: (
                <span>
                    <CloudSyncOutlined />
                    同步与账号
                </span>
            ),
            children: (
                <div style={tabContentStyle}>
                    <Space orientation="vertical" size="large" style={{ width: '100%' }}>
                        <Alert
                            type="info"
                            showIcon
                            title="这里已经接入设备注册、push、pull 与本地 apply 的第一条同步闭环。"
                            description="同步服务地址属于当前设备本地配置。首次手动同步时，如果设备尚未注册，会在同一次同步流程里自动完成注册。"
                        />

                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
                            <div style={previewCardStyle}>
                                <Text type="secondary" style={{ fontSize: 12 }}>账号状态</Text>
                                <Text strong>{syncShellState?.authPhase === 'empty' ? '未登录' : '已登录'}</Text>
                                <Text type="secondary">当前认证阶段：{syncShellState?.authPhase ?? 'unknown'}</Text>
                            </div>
                            <div style={previewCardStyle}>
                                <Text type="secondary" style={{ fontSize: 12 }}>设备状态</Text>
                                <Text strong>
                                    {syncShellState?.devicePhase === 'registered'
                                        ? '已注册'
                                        : syncShellState?.devicePhase === 'needs-registration'
                                            ? '待注册'
                                            : '未登录'}
                                </Text>
                                <Text type="secondary">{syncShellState?.deviceId ?? '设备 ID 加载中'}</Text>
                            </div>
                            <div style={previewCardStyle}>
                                <Text type="secondary" style={{ fontSize: 12 }}>最近同步</Text>
                                <Text strong>{formatSyncTime(syncShellState?.lastSuccessfulSyncAt)}</Text>
                                <Text type="secondary">待推记录估计：{syncShellState?.pendingOutboxCount ?? 0}</Text>
                            </div>
                        </div>

                        <Form form={form} layout="vertical">
                            <Form.Item
                                name="syncServerBaseUrl"
                                label="同步服务地址"
                                extra="例如 http://127.0.0.1:3100/api，当前仅保存在本机，不参与跨设备同步。"
                            >
                                <Input placeholder="输入同步服务地址" />
                            </Form.Item>
                            <Form.Item label="开启云同步">
                                <Switch
                                    checked={syncShellState?.syncEnabled ?? false}
                                    checkedChildren="开启"
                                    unCheckedChildren="关闭"
                                    onChange={(checked) => {
                                        void handleToggleSyncEnabled(checked);
                                    }}
                                />
                            </Form.Item>
                        </Form>

                        <div style={{ background: 'var(--color-bg-subtle)', padding: 16, borderRadius: 12, border: '1px solid var(--color-border-light)' }}>
                            <Space align="center" style={{ width: '100%', justifyContent: 'space-between' }}>
                                <div>
                                    <div style={{ fontWeight: 600, color: 'var(--color-text-main)' }}>手动同步</div>
                                    <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
                                        最近拉取：{formatSyncTime(syncShellState?.lastPullAt)}，最近推送：{formatSyncTime(syncShellState?.lastPushAt)}
                                    </div>
                                </div>
                                <Button
                                    type="primary"
                                    onClick={handleManualSync}
                                    disabled={!syncShellState?.canSync || syncing}
                                    loading={syncing}
                                >
                                    手动同步
                                </Button>
                            </Space>
                        </div>

                        {!syncShellState?.canSync ? (
                            <Alert
                                type="warning"
                                showIcon
                                title="暂不可同步"
                                description={
                                    syncShellState?.authPhase === 'empty'
                                        ? '需要先建立登录态。'
                                        : !syncShellState?.serverConfigured
                                            ? '请先保存同步服务地址。'
                                            : '请先开启同步开关。'
                                }
                            />
                        ) : null}

                        {syncShellState?.devicePhase === 'needs-registration' && syncShellState.canSync ? (
                            <Alert
                                type="success"
                                showIcon
                                title="首次同步会自动注册当前设备"
                                description="不需要单独执行设备注册；点击“手动同步”后会在同一链路里完成注册与首轮 push/pull。"
                            />
                        ) : null}
                    </Space>
                </div>
            ),
        },
        {
            key: 'data',
            label: (
                <span>
                    <DatabaseOutlined />
                    数据与备份
                </span>
            ),
            children: (
                <div style={tabContentStyle}>
                    <Form form={form} layout="vertical">
                        <Title level={4} style={sectionTitleStyle}>导出与备份</Title>
                        <Form.Item label="默认图片导出路径">
                            <Space.Compact style={{ width: '100%' }}>
                                <Form.Item shouldUpdate={(prev, curr) => prev.exportPath !== curr.exportPath} noStyle>
                                    {({ getFieldValue }) => (
                                        <Input
                                            readOnly
                                            placeholder="未设置（导出时再选择）"
                                            value={getFieldValue('exportPath') || undefined}
                                        />
                                    )}
                                </Form.Item>
                                <Button
                                    icon={<FolderOpenOutlined />}
                                    onClick={async () => {
                                        if (window.electronAPI?.selectMedia) {
                                            const res = await window.electronAPI.selectMedia({ mode: 'folder' });
                                            const dir = getSelectedDirFromMediaSelect(res);
                                            if (dir) form.setFieldsValue({ exportPath: dir });
                                        }
                                    }}
                                >
                                    选择
                                </Button>
                                <Button
                                    danger
                                    onClick={() => form.setFieldsValue({ exportPath: undefined })}
                                >
                                    清除
                                </Button>
                            </Space.Compact>
                            <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 6 }}>
                                设置后，每日总结导出会默认保存到这个文件夹，不再反复弹窗。
                            </div>
                        </Form.Item>
                    </Form>

                    <Space orientation="vertical" style={{ width: '100%' }} size="large">
                        <div style={{ background: 'var(--color-bg-subtle)', padding: 16, borderRadius: 12, border: '1px solid var(--color-border-light)' }}>
                            <Space align="center" style={{ width: '100%', justifyContent: 'space-between' }}>
                                <div>
                                    <div style={{ fontWeight: 600, color: 'var(--color-text-main)' }}>导出备份</div>
                                    <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>把当前全部数据保存成 JSON 备份文件。</div>
                                </div>
                                <Button icon={<DownloadOutlined />} onClick={handleExport}>立即导出</Button>
                            </Space>
                        </div>

                        <div style={{ background: 'var(--color-bg-subtle)', padding: 16, borderRadius: 12, border: '1px solid var(--color-border-light)' }}>
                            <Space align="center" style={{ width: '100%', justifyContent: 'space-between' }}>
                                <div>
                                    <div style={{ fontWeight: 600, color: 'var(--color-text-main)' }}>导入备份</div>
                                    <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>从备份文件恢复数据，会覆盖当前内容。</div>
                                </div>
                                <Upload beforeUpload={handleImport} showUploadList={false} accept=".json">
                                    <Button icon={<UploadOutlined />}>选择文件</Button>
                                </Upload>
                            </Space>
                        </div>

                        <Divider style={{ margin: 0 }} />

                        <div style={{ background: 'var(--color-bg-danger-subtle)', padding: 16, borderRadius: 12, border: '1px solid var(--color-border-danger)' }}>
                            <Space align="center" style={{ width: '100%', justifyContent: 'space-between' }}>
                                <div>
                                    <div style={{ fontWeight: 600, color: '#DC2626' }}>危险区域</div>
                                    <div style={{ fontSize: 12, color: '#EF4444' }}>清除所有本地数据，但保留设置项。</div>
                                </div>
                                <Button danger icon={<DeleteOutlined />} onClick={handleClearData}>清除所有数据</Button>
                            </Space>
                        </div>
                    </Space>
                </div>
            ),
        },
        {
            key: 'about',
            label: (
                <span>
                    <InfoCircleOutlined />
                    关于与版本
                </span>
            ),
            children: (
                <div style={tabContentStyle}>
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '24px 0' }}>
                        <img
                            src={appIconUrl}
                            alt="Logo"
                            style={{ width: 84, height: 84, borderRadius: 20, marginBottom: 16, boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }}
                        />
                        <Title level={3} style={{ margin: 0, color: 'var(--color-primary)' }}>LifeManager</Title>
                        <Text type="secondary" style={{ marginBottom: 24 }}>v{appVersion}</Text>

                        <div style={{
                            background: 'var(--color-bg-layout)',
                            padding: '24px',
                            borderRadius: 16,
                            width: '100%',
                            maxWidth: 460,
                            textAlign: 'center',
                            marginBottom: 24,
                            border: '1px solid var(--color-border)',
                        }}>
                            <Paragraph style={{
                                margin: 0,
                                color: 'var(--color-primary)',
                                fontFamily: '"Noto Serif SC", serif',
                                fontWeight: 600,
                                fontSize: 18,
                                fontStyle: 'italic',
                            }}>
                                “{coreSpirit}”
                            </Paragraph>
                        </div>

                        <Space orientation="vertical" align="center" size={4}>
                            <Text type="secondary" style={{ fontSize: 12 }}>Designed for Personal Growth</Text>
                            <Text type="secondary" style={{ fontSize: 12 }}>© 2026 付jumping</Text>
                        </Space>
                    </div>
                </div>
            ),
        },
    ];

    return (
        <Modal
            title="用户选项"
            open={visible}
            onCancel={handleRequestClose}
            width={920}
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
                </Button>,
            ]}
            maskClosable={false}
            styles={{ body: { height: 640, padding: 0, overflow: 'hidden', display: 'flex' } }}
        >
            <Form form={form} component={false} />
            <Tabs
                activeKey={activeTab}
                onChange={setActiveTab}
                items={items}
                tabPlacement="start"
                className="user-options-tabs"
                style={{ height: '100%', flex: 1, minWidth: 0 }}
                tabBarStyle={{ margin: 0, padding: '18px 0', minWidth: 180 }}
            />
        </Modal>
    );
};

export default UserOptionsModalContent;
