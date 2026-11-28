import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Button, Select, Space, Switch, Tag, Typography } from 'antd';
import { CheckOutlined, EditOutlined, HistoryOutlined, RobotOutlined, UndoOutlined } from '@ant-design/icons';
import { PaperModal } from '../../../components/paper';
import ReflectionLetterView from '../../../components/reflection-letter/ReflectionLetterView';
import {
    REFLECTION_SCHEDULE_WEEKDAY_OPTIONS,
} from '../../../services/weeklyReflectionSchedule';
import {
    applyReflectionProposalRejected,
    confirmReflectionLetterAction,
    getReflectionActionPlanDate,
    undoReflectionLetterAction,
} from '../../../services/reflectionActionBridge';
import {
    resolveCalendarReflectionAnchor,
    resolveReflectionWindow,
} from '../../../services/reflectionWindow';
import { listActiveReflectionLetters } from '../../../commands/reflectionLetters';
import { readSettingsSnapshot } from '../../../services/settingsSnapshot';
import { updateDeviceSettings } from '../../../commands/settings';
import { buildAIAssistantLaunchRequest } from '../../../shared/ai/entrySourceUi';
import { WEEKLY_REFLECTION_COMMAND_TEXT } from '../../../services/aiChatOrchestrator';
import type { AIAssistantLaunchRequest } from '../../../types/ai';
import type { ReflectionLetter, ReflectionScheduleWeekday } from '../../../types';
import './WeeklyReflectionLauncherModal.css';

const ACTION_STATUS_LABELS: Record<string, string> = {
    suggested: '待确认',
    confirmed: '已写入任务',
    rewritten: '已改写写入',
    rejected: '本周先不做',
};

interface WeeklyReflectionLauncherModalProps {
    visible: boolean;
    onClose: () => void;
    /** 所查看自然周（周一~周日）。 */
    viewedWeekStart: string;
    viewedWeekEnd: string;
    /** 周历当前查看中的日期（用于对话返回时恢复视图）。 */
    viewedDate: string;
    onOpenAIAssistant?: (request: AIAssistantLaunchRequest) => void;
    /** 打开既有手写周回顾弹窗（次入口，原功能保留）。 */
    onOpenHandwrittenReview: () => void;
}

const formatLetterStatus = (letter: ReflectionLetter): string =>
    ACTION_STATUS_LABELS[letter.suggestedAction.status] ?? letter.suggestedAction.status;

export const WeeklyReflectionLauncherModal: React.FC<WeeklyReflectionLauncherModalProps> = ({
    visible,
    onClose,
    viewedWeekStart,
    viewedWeekEnd,
    viewedDate,
    onOpenAIAssistant,
    onOpenHandwrittenReview,
}) => {
    const [letters, setLetters] = useState<ReflectionLetter[]>([]);
    const [loading, setLoading] = useState(true);
    const [selectedLetterId, setSelectedLetterId] = useState<string | null>(null);
    const [actionModalOpen, setActionModalOpen] = useState(false);
    const [actionDraftTitle, setActionDraftTitle] = useState('');
    const [actionBusy, setActionBusy] = useState(false);
    const [actionError, setActionError] = useState<string | null>(null);
    const [scheduleEnabled, setScheduleEnabled] = useState(false);
    const [scheduleWeekday, setScheduleWeekday] = useState<ReflectionScheduleWeekday>('sunday');
    const [scheduleSaving, setScheduleSaving] = useState(false);

    const today = useMemo(() => new Date().toISOString().slice(0, 10), []);
    const anchor = useMemo(
        () => resolveCalendarReflectionAnchor(viewedWeekEnd, today),
        [viewedWeekEnd, today],
    );
    const reflectionWindow = useMemo(() => resolveReflectionWindow(anchor), [anchor]);

    const refreshLetters = useCallback(async () => {
        try {
            setLetters(await listActiveReflectionLetters());
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        if (!visible) {
            return;
        }
        setSelectedLetterId(null);
        setActionModalOpen(false);
        setActionError(null);
        void refreshLetters();
        void (async () => {
            try {
                const settings = await readSettingsSnapshot();
                const schedule = settings.ai.weeklyReflectionSchedule;
                setScheduleEnabled(schedule?.enabled ?? false);
                setScheduleWeekday(schedule?.weekday ?? 'sunday');
            } catch {
                // 设置读取失败时保持默认关闭，不打断主流程。
            }
        })();
    }, [visible, refreshLetters]);

    const currentWindowLetter = letters.find(
        (letter) => letter.weekStart === reflectionWindow.weekStart,
    );
    const selectedLetter = letters.find((letter) => letter.id === selectedLetterId) ?? null;

    const handleLaunch = () => {
        if (!onOpenAIAssistant) {
            return;
        }
        onOpenAIAssistant(buildAIAssistantLaunchRequest('calendar', {
            initialIntent: 'weekly-reflection',
            activeDate: anchor,
            suggestedInput: WEEKLY_REFLECTION_COMMAND_TEXT,
            contextSummary: `用户从周复盘中心发起本周复盘，复盘窗口 ${reflectionWindow.weekStart} 至 ${reflectionWindow.weekEnd}（锚点时刻往前倒推 7 天）。`,
            sourceState: {
                viewedDate,
            },
        }));
        onClose();
    };

    const openActionModal = (letter: ReflectionLetter) => {
        setActionError(null);
        setActionDraftTitle(
            letter.suggestedAction.rewrittenTitle ?? letter.suggestedAction.title,
        );
        setActionModalOpen(true);
    };

    const handleConfirmAction = async () => {
        if (!selectedLetter || actionBusy) {
            return;
        }
        const finalTitle = actionDraftTitle.trim();
        if (!finalTitle) {
            return;
        }
        setActionBusy(true);
        setActionError(null);
        try {
            const result = await confirmReflectionLetterAction(
                selectedLetter,
                finalTitle,
                {
                    sessionId: 'reflection-letter',
                    messageId: selectedLetter.id,
                    nowIso: new Date().toISOString(),
                },
            );
            if (!result.ok) {
                setActionError(result.reason ?? '写入未完成');
                return;
            }
            setActionModalOpen(false);
            await refreshLetters();
        } catch (error) {
            setActionError(
                error instanceof Error && error.message.trim() ? error.message : '写入任务失败',
            );
        } finally {
            setActionBusy(false);
        }
    };

    const handleRejectAction = async () => {
        if (!selectedLetter || actionBusy) {
            return;
        }
        setActionBusy(true);
        try {
            await applyReflectionProposalRejected(selectedLetter.id);
            setActionModalOpen(false);
            await refreshLetters();
        } finally {
            setActionBusy(false);
        }
    };

    const handleUndoAction = async () => {
        if (!selectedLetter || actionBusy) {
            return;
        }
        setActionBusy(true);
        setActionError(null);
        try {
            const result = await undoReflectionLetterAction(selectedLetter);
            if (!result.ok) {
                setActionError(result.reason ?? '撤销未完成');
                return;
            }
            await refreshLetters();
        } catch (error) {
            setActionError(
                error instanceof Error && error.message.trim() ? error.message : '撤销失败',
            );
        } finally {
            setActionBusy(false);
        }
    };

    const handleScheduleChange = async (nextEnabled: boolean, nextWeekday: ReflectionScheduleWeekday) => {
        setScheduleSaving(true);
        setScheduleEnabled(nextEnabled);
        setScheduleWeekday(nextWeekday);
        try {
            await updateDeviceSettings({
                ai: {
                    weeklyReflectionSchedule: {
                        enabled: nextEnabled,
                        weekday: nextWeekday,
                    },
                },
            });
        } catch {
            // 持久化失败时回读设置纠正界面。
            try {
                const settings = await readSettingsSnapshot();
                setScheduleEnabled(settings.ai.weeklyReflectionSchedule?.enabled ?? false);
                setScheduleWeekday(settings.ai.weeklyReflectionSchedule?.weekday ?? 'sunday');
            } catch {
                // 忽略二次失败，保留当前界面值。
            }
        } finally {
            setScheduleSaving(false);
        }
    };

    return (
        <PaperModal
            decorLevel="none"
            className="calendar-paper-modal"
            title="周复盘"
            subtitle={`${reflectionWindow.weekStart} 至 ${reflectionWindow.weekEnd} · 最近 7 天`}
            open={visible}
            onClose={onClose}
            kind="detail"
            size="wide"
            closeLabel="关闭"
            dataTestId="weekly-reflection-launcher-modal"
            fixedFooter
            footer={
                <Space wrap>
                    <Button
                        type="primary"
                        icon={<RobotOutlined />}
                        disabled={!onOpenAIAssistant}
                        onClick={handleLaunch}
                        data-testid="weekly-reflection-launch-conversation"
                    >
                        {currentWindowLetter ? '重新发起本周 AI 复盘' : '发起本周 AI 复盘对话'}
                    </Button>
                    <Button
                        icon={<HistoryOutlined />}
                        onClick={onOpenHandwrittenReview}
                        data-testid="weekly-reflection-open-handwritten"
                    >
                        打开手写周回顾
                    </Button>
                </Space>
            }
        >
            <div className="calendar-reflection-launcher" data-testid="weekly-reflection-launcher">
                <section className="calendar-reflection-launcher__launch">
                    <Typography.Paragraph>
                        AI 会基于你最近 7 天（{reflectionWindow.weekStart} 至 {reflectionWindow.weekEnd}）的
                        任务、专注、睡眠、饮食与习惯记录，在对话里写一封带证据的复盘，并和你确认一个小行动。
                    </Typography.Paragraph>
                    {currentWindowLetter && (
                        <Typography.Paragraph type="secondary" style={{ marginTop: 8 }}>
                            本窗口已有一份复盘（{currentWindowLetter.generatedAt.slice(0, 10)} 生成），
                            重新发起会覆盖这一窗口的内容。
                        </Typography.Paragraph>
                    )}
                </section>

                <section className="calendar-reflection-launcher__schedule">
                    <Typography.Text strong>定时提醒（可选）</Typography.Text>
                    <Space wrap style={{ marginTop: 8 }}>
                        <Switch
                            checked={scheduleEnabled}
                            loading={scheduleSaving}
                            onChange={(checked) => handleScheduleChange(checked, scheduleWeekday)}
                            data-testid="weekly-reflection-schedule-switch"
                        />
                        <Select
                            value={scheduleWeekday}
                            disabled={!scheduleEnabled || scheduleSaving}
                            style={{ minWidth: 120 }}
                            options={REFLECTION_SCHEDULE_WEEKDAY_OPTIONS}
                            onChange={(value: ReflectionScheduleWeekday) => handleScheduleChange(scheduleEnabled, value)}
                            data-testid="weekly-reflection-schedule-weekday"
                        />
                        <Typography.Text type="secondary">
                            到点在应用内提醒一次（每周最多一次），不做系统通知。
                        </Typography.Text>
                    </Space>
                </section>

                <section className="calendar-reflection-launcher__history">
                    <Typography.Text strong>历史复盘</Typography.Text>
                    {!loading && letters.length === 0 && (
                        <Typography.Paragraph type="secondary" style={{ marginTop: 8 }}>
                            还没有复盘记录。发起一次 AI 复盘后，这里会保留每一份复盘，可随时回看。
                        </Typography.Paragraph>
                    )}
                    <ul className="calendar-reflection-launcher__letter-list" data-testid="weekly-reflection-letter-list">
                        {letters.map((letter) => (
                            <li key={letter.id} className="calendar-reflection-launcher__letter-item">
                                <Space wrap>
                                    <Typography.Text>
                                        {letter.weekStart} 至 {letter.weekEnd}
                                    </Typography.Text>
                                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                                        {letter.generatedAt.slice(0, 10)} 生成
                                    </Typography.Text>
                                    <Tag color="green" data-testid={`weekly-reflection-letter-status-${letter.id}`}>
                                        {formatLetterStatus(letter)}
                                    </Tag>
                                    <Button
                                        size="small"
                                        type={selectedLetterId === letter.id ? 'default' : 'link'}
                                        onClick={() => setSelectedLetterId(
                                            selectedLetterId === letter.id ? null : letter.id,
                                        )}
                                        data-testid={`weekly-reflection-letter-view-${letter.id}`}
                                    >
                                        {selectedLetterId === letter.id ? '收起' : '查看'}
                                    </Button>
                                </Space>
                                {selectedLetterId === letter.id && selectedLetter && (
                                    <div
                                        className="calendar-reflection-launcher__letter-detail"
                                        data-testid={`weekly-reflection-letter-detail-${letter.id}`}
                                    >
                                        {selectedLetter.suggestedAction.status === 'suggested' && (
                                            <Space wrap style={{ marginBottom: 8 }}>
                                                <Button
                                                    size="small"
                                                    type="primary"
                                                    icon={<CheckOutlined />}
                                                    onClick={() => openActionModal(selectedLetter)}
                                                    data-testid={`weekly-reflection-letter-confirm-${letter.id}`}
                                                >
                                                    确认写入任务（可改写）
                                                </Button>
                                                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                                                    计划日期 {getReflectionActionPlanDate(selectedLetter)} · 低风险 · 可撤销
                                                </Typography.Text>
                                            </Space>
                                        )}
                                        <ReflectionLetterView
                                            letter={selectedLetter}
                                            onOpenActionModal={() => openActionModal(selectedLetter)}
                                            onUndoAction={() => void handleUndoAction()}
                                        />
                                    </div>
                                )}
                            </li>
                        ))}
                    </ul>
                </section>

                {!actionModalOpen && actionError && (
                    <Alert
                        type="error"
                        showIcon
                        title="操作未完成"
                        description={actionError}
                        style={{ marginTop: 12 }}
                        data-testid="weekly-reflection-launcher-action-error"
                    />
                )}
                <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 12 }}>
                    复盘内容只保存在本机（数据分级 S1），不会进入云同步；行动确认走统一的 AI 动作通道，可随时撤销。
                </Typography.Text>
            </div>

            <PaperModal
                decorLevel="none"
                className="calendar-paper-modal"
                title="确认本份复盘的行动"
                open={actionModalOpen}
                onClose={() => setActionModalOpen(false)}
                kind="form"
                size="compact"
                closeLabel="取消"
                stackLevel={2}
                dataTestId="weekly-reflection-launcher-action-modal"
                fixedFooter
                footer={
                    <div className="weekly-reflection-preview-actions">
                        <Button
                            danger
                            onClick={() => void handleRejectAction()}
                            disabled={actionBusy}
                            data-testid="weekly-reflection-launcher-reject-action"
                        >
                            这周先不做
                        </Button>
                        <Button
                            type="primary"
                            loading={actionBusy}
                            onClick={() => void handleConfirmAction()}
                            data-testid="weekly-reflection-launcher-confirm-action"
                        >
                            写入任务
                        </Button>
                    </div>
                }
            >
                <div className="weekly-reflection-action-form">
                    <Typography.Paragraph>
                        确认后会通过统一的 AI 动作通道创建任务（计划日期为复盘窗口结束的次日），只保存行动本身，不携带反思内容。
                        你也可以先改写成一个更适合自己的版本；写入后可随时撤销（任务会移入回收站）。
                    </Typography.Paragraph>
                    <textarea
                        className="weekly-reflection-action-input"
                        value={actionDraftTitle}
                        onChange={(event) => setActionDraftTitle(event.target.value)}
                        rows={2}
                        data-testid="weekly-reflection-launcher-action-title-input"
                    />
                    {actionError && (
                        <Alert
                            type="error"
                            showIcon
                            title="操作未完成"
                            description={actionError}
                            style={{ marginTop: 12 }}
                            data-testid="weekly-reflection-launcher-action-error-in-modal"
                        />
                    )}
                </div>
            </PaperModal>
        </PaperModal>
    );
};

export default WeeklyReflectionLauncherModal;
