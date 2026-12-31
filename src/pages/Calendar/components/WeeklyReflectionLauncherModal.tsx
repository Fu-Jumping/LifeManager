import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App, Select } from 'antd';
import dayjs from 'dayjs';
import { PaperModal, paperFloatingPanelClassNames } from '../../../components/paper';
import ReflectionLetterView from '../../../components/reflection-letter/ReflectionLetterView';
import {
  DSButton,
  DSGhostButton,
  DSSwitch,
  DSTag,
  DSTextarea,
  FigmaIcon,
  type DSTagColor,
} from '../../../components/design-system';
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
import { DB_UPDATED_EVENT } from '../../../services/dbEvents';
import { readSettingsSnapshot } from '../../../services/settingsSnapshot';
import { updateDeviceSettings } from '../../../commands/settings';
import { buildAIAssistantLaunchRequest } from '../../../shared/ai/entrySourceUi';
import { WEEKLY_REFLECTION_COMMAND_TEXT } from '../../../shared/ai/reflectionContract';
import { toAppUserFriendlyError } from '../../../shared/userFacingErrors';
import { useLogicalToday } from '../../../hooks/useLogicalToday';
import type { AIAssistantLaunchRequest } from '../../../types/ai';
import type { ReflectionLetter, ReflectionScheduleWeekday } from '../../../types';
import './WeeklyReflectionLauncherModal.css';

const ACTION_STATUS_LABELS: Record<string, string> = {
    suggested: '待确认',
    confirmed: '已写入任务',
    rewritten: '已改写写入',
    rejected: '本周先不做',
};

const ACTION_STATUS_COLORS: Record<string, DSTagColor> = {
    suggested: 'yellow',
    confirmed: 'green',
    rewritten: 'blue',
    rejected: 'grey',
};

interface WeeklyReflectionLauncherModalProps {
    visible: boolean;
    onClose: () => void;
    /** 所查看自然周（周一~周日）。 */
    viewedWeekStart: string;
    viewedWeekEnd: string;
    /** 周历当前查看中的日期（用于对话返回时恢复视图）。 */
    viewedDate: string;
    dayStartHour?: number;
    onOpenAIAssistant?: (request: AIAssistantLaunchRequest) => void;
    /** 打开既有手写周回顾弹窗（次入口，原功能保留）。 */
    onOpenHandwrittenReview: () => void;
}

const formatLetterStatus = (letter: ReflectionLetter): string =>
    ACTION_STATUS_LABELS[letter.suggestedAction.status] ?? letter.suggestedAction.status;

const formatLocalGeneratedDate = (generatedAt: string): string => {
    const parsed = dayjs(generatedAt);
    return parsed.isValid() ? parsed.format('YYYY-MM-DD') : generatedAt.slice(0, 10);
};

export const WeeklyReflectionLauncherModal: React.FC<WeeklyReflectionLauncherModalProps> = ({
    visible,
    onClose,
    viewedWeekStart: _viewedWeekStart,
    viewedWeekEnd,
    viewedDate,
    dayStartHour,
    onOpenAIAssistant,
    onOpenHandwrittenReview,
}) => {
    const { modal } = App.useApp();
    const [letters, setLetters] = useState<ReflectionLetter[]>([]);
    const [loading, setLoading] = useState(true);
    const [selectedLetterId, setSelectedLetterId] = useState<string | null>(null);
    const [actionModalOpen, setActionModalOpen] = useState(false);
    const [actionDraftTitle, setActionDraftTitle] = useState('');
    const [actionBusy, setActionBusy] = useState(false);
    const [actionError, setActionError] = useState<string | null>(null);
    const [scheduleEnabled, setScheduleEnabled] = useState(false);
    const [scheduleWeekday, setScheduleWeekday] = useState<ReflectionScheduleWeekday>('sunday');
    const [settingsLoading, setSettingsLoading] = useState(false);
    const [scheduleSaving, setScheduleSaving] = useState(false);
    const [resolvedDayStartHour, setResolvedDayStartHour] = useState<number | undefined>(dayStartHour);
    const actionBusyRef = useRef(false);
    const launchRef = useRef(false);
    const scheduleSavingRef = useRef(false);
    const refreshSeqRef = useRef(0);
    const modalSessionRef = useRef(0);
    const actionModalLetterRef = useRef<ReflectionLetter | null>(null);
    const actionModalOpenRef = useRef(false);
    const conflictConfirmRef = useRef<ReturnType<typeof modal.confirm> | null>(null);
    const forceUndoInFlightRef = useRef(false);

    useEffect(() => {
        actionModalOpenRef.current = actionModalOpen;
        if (!actionModalOpen) {
            actionModalLetterRef.current = null;
        }
    }, [actionModalOpen]);

    useEffect(() => {
        if (typeof dayStartHour === 'number') {
            setResolvedDayStartHour(dayStartHour);
        }
    }, [dayStartHour]);

    const today = useLogicalToday(resolvedDayStartHour, { enabled: visible });
    const anchor = useMemo(
        () => resolveCalendarReflectionAnchor(viewedWeekEnd, today, resolvedDayStartHour),
        [viewedWeekEnd, today, resolvedDayStartHour],
    );
    const reflectionWindow = useMemo(
        () => resolveReflectionWindow(anchor, resolvedDayStartHour),
        [anchor, resolvedDayStartHour],
    );

    const refreshLetters = useCallback(async (opts?: { externalSync?: boolean }) => {
        const seq = ++refreshSeqRef.current;
        try {
            const nextLetters = await listActiveReflectionLetters();
            if (seq !== refreshSeqRef.current) {
                return;
            }
            setLetters(nextLetters);
            if (actionModalOpenRef.current && actionModalLetterRef.current) {
                const openingLetter = actionModalLetterRef.current;
                const latest = nextLetters.find((item) => item.id === openingLetter.id);
                if (!latest) {
                    setActionModalOpen(false);
                    setSelectedLetterId(null);
                    if (opts?.externalSync) {
                        setActionError('这份复盘已被删除，已为你刷新最新列表');
                    }
                } else if (
                    latest.suggestedAction.status !== 'suggested'
                    || (
                        opts?.externalSync
                        && (latest.generatedAt !== openingLetter.generatedAt || latest.updatedAt !== openingLetter.updatedAt)
                    )
                ) {
                    setActionModalOpen(false);
                    if (opts?.externalSync) {
                        setActionError(
                            latest.generatedAt !== openingLetter.generatedAt
                                ? '本周复盘已被重新生成替换，已为你刷新最新复盘'
                                : '这份复盘的行动状态已在其他地方更新，已为你刷新列表',
                        );
                    }
                } else if (latest !== openingLetter) {
                    actionModalLetterRef.current = latest;
                }
            }
        } catch (error) {
            if (seq === refreshSeqRef.current) {
                setActionError(toAppUserFriendlyError(error, '加载历史复盘失败'));
            }
        } finally {
            if (seq === refreshSeqRef.current) {
                setLoading(false);
            }
        }
    }, []);

    useEffect(() => {
        if (!visible) {
            modalSessionRef.current += 1;
            refreshSeqRef.current += 1;
            setLoading(true);
            setSettingsLoading(false);
            conflictConfirmRef.current?.destroy();
            conflictConfirmRef.current = null;
            actionBusyRef.current = false;
            forceUndoInFlightRef.current = false;
            setActionBusy(false);
            return;
        }
        const session = ++modalSessionRef.current;
        let alive = true;
        setLoading(true);
        setSettingsLoading(true);
        setSelectedLetterId(null);
        setActionModalOpen(false);
        actionModalLetterRef.current = null;
        setActionError(null);
        actionBusyRef.current = false;
        launchRef.current = false;
        void refreshLetters();
        void (async () => {
            try {
                const settings = await readSettingsSnapshot();
                if (!alive) {
                    return;
                }
                const schedule = settings.ai.weeklyReflectionSchedule;
                setScheduleEnabled(schedule?.enabled ?? false);
                setScheduleWeekday(schedule?.weekday ?? 'sunday');
                if (typeof settings.schedule?.dayStartHour === 'number') {
                    setResolvedDayStartHour(settings.schedule.dayStartHour);
                }
            } catch (error) {
                if (!alive) {
                    return;
                }
                console.error('Failed to read reflection launcher settings:', error);
                setActionError(toAppUserFriendlyError(error, '加载周复盘提醒设置失败，已保持默认状态'));
            } finally {
                if (alive) {
                    setSettingsLoading(false);
                }
            }
        })();

        const handleDbUpdated = (event: Event) => {
            const detail = (event as CustomEvent<{ key?: string } | undefined>).detail;
            if (detail?.key && detail.key !== 'reflectionLetters' && detail.key !== 'all') {
                return;
            }
            if (actionBusyRef.current) {
                return;
            }
            void refreshLetters({ externalSync: true });
        };
        window.addEventListener(DB_UPDATED_EVENT, handleDbUpdated as EventListener);
        return () => {
            alive = false;
            if (modalSessionRef.current === session) {
                modalSessionRef.current += 1;
            }
            refreshSeqRef.current += 1;
            window.removeEventListener(DB_UPDATED_EVENT, handleDbUpdated as EventListener);
            conflictConfirmRef.current?.destroy();
            conflictConfirmRef.current = null;
        };
    }, [visible, refreshLetters]);

    const overlappingLetters = letters.filter(
        (letter) => !letter.deletedAt
            && letter.weekEnd >= reflectionWindow.weekStart
            && letter.weekStart <= reflectionWindow.weekEnd,
    );
    const currentWindowLetter =
        overlappingLetters.find((letter) => letter.weekStart === reflectionWindow.weekStart)
        ?? overlappingLetters.reduce<ReflectionLetter | undefined>(
            (latest, letter) => (!latest || letter.weekEnd > latest.weekEnd ? letter : latest),
            undefined,
        );
    const isExactWindowMatch = Boolean(
        currentWindowLetter && currentWindowLetter.weekStart === reflectionWindow.weekStart,
    );
    const selectedLetter = letters.find((letter) => letter.id === selectedLetterId) ?? null;

    const handleLaunch = () => {
        if (!onOpenAIAssistant || loading || actionBusyRef.current || launchRef.current) {
            return;
        }
        launchRef.current = true;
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
        if (actionBusyRef.current) return;
        setActionError(null);
        actionModalLetterRef.current = letter;
        setActionDraftTitle(
            letter.suggestedAction.status === 'rewritten' && letter.suggestedAction.rewrittenTitle
                ? letter.suggestedAction.rewrittenTitle
                : letter.suggestedAction.title,
        );
        setActionModalOpen(true);
    };

    const handleConfirmAction = async () => {
        const targetLetter = actionModalLetterRef.current ?? selectedLetter;
        if (!actionModalOpen || !targetLetter || actionBusyRef.current || actionBusy) {
            return;
        }
        const finalTitle = actionDraftTitle.trim();
        if (!finalTitle) {
            return;
        }
        const session = modalSessionRef.current;
        actionBusyRef.current = true;
        setActionBusy(true);
        setActionError(null);
        try {
            const result = await confirmReflectionLetterAction(
                targetLetter,
                finalTitle,
                {
                    sessionId: 'reflection-letter',
                    messageId: targetLetter.id,
                    nowIso: new Date().toISOString(),
                },
            );
            if (session !== modalSessionRef.current) {
                return;
            }
            if (!result.ok) {
                setActionError(toAppUserFriendlyError(result.reason, '保存任务未完成'));
                await refreshLetters();
                return;
            }
            setActionModalOpen(false);
            await refreshLetters();
        } catch (error) {
            if (session === modalSessionRef.current) {
                setActionError(toAppUserFriendlyError(error, '保存任务失败'));
            }
        } finally {
            if (session === modalSessionRef.current) {
                actionBusyRef.current = false;
                setActionBusy(false);
            }
        }
    };

    const handleRejectAction = async () => {
        const targetLetter = actionModalLetterRef.current ?? selectedLetter;
        if (!actionModalOpen || !targetLetter || actionBusyRef.current || actionBusy) {
            return;
        }
        const session = modalSessionRef.current;
        actionBusyRef.current = true;
        setActionBusy(true);
        setActionError(null);
        try {
            const result = await applyReflectionProposalRejected(
                targetLetter.id,
                new Date().toISOString(),
                {
                    status: 'suggested',
                    generatedAt: targetLetter.generatedAt,
                    updatedAt: targetLetter.updatedAt,
                },
            );
            if (session !== modalSessionRef.current) {
                return;
            }
            if (!result?.changed) {
                setActionError(
                    result?.reason === 'not_found'
                        ? '这份复盘已不存在或已被删除，已刷新列表'
                        : '这份复盘已被更新或替换，请刷新后查看最新复盘再操作',
                );
                await refreshLetters();
                return;
            }
            setActionModalOpen(false);
            await refreshLetters();
        } catch (error) {
            if (session === modalSessionRef.current) {
                setActionError(toAppUserFriendlyError(error, '更新行动状态失败'));
            }
        } finally {
            if (session === modalSessionRef.current) {
                actionBusyRef.current = false;
                setActionBusy(false);
            }
        }
    };

    const handleUndoAction = async () => {
        const targetLetter = selectedLetter;
        if (!targetLetter || actionBusyRef.current || actionBusy) {
            return;
        }
        const session = modalSessionRef.current;
        actionBusyRef.current = true;
        setActionBusy(true);
        setActionError(null);
        let keepBusyForConfirm = false;
        try {
            const result = await undoReflectionLetterAction(
                targetLetter,
                undefined,
                { dayStartHour: resolvedDayStartHour },
            );
            if (session !== modalSessionRef.current) {
                return;
            }
            if (!result.ok) {
                if (result.conflict) {
                    keepBusyForConfirm = true;
                    const releaseBusy = () => {
                        if (session !== modalSessionRef.current) {
                            return;
                        }
                        actionBusyRef.current = false;
                        forceUndoInFlightRef.current = false;
                        setActionBusy(false);
                    };
                    conflictConfirmRef.current?.destroy();
                    conflictConfirmRef.current = modal.confirm({
                        rootClassName: 'calendar-paper-confirm-root',
                        className: 'calendar-paper-confirm',
                        title: '任务已被手动修改，确认强制撤销？',
                        content: result.reason || '这条任务在创建后你又手动修改过，确认撤销将把任务移入回收站并恢复复盘信状态。',
                        okText: '仍要撤销',
                        okType: 'danger',
                        cancelText: '取消',
                        onCancel: () => {
                            if (forceUndoInFlightRef.current) {
                                return Promise.reject();
                            }
                            conflictConfirmRef.current = null;
                            releaseBusy();
                        },
                        afterClose: () => {
                            conflictConfirmRef.current = null;
                            if (!forceUndoInFlightRef.current) {
                                releaseBusy();
                            }
                        },
                        onOk: async () => {
                            if (forceUndoInFlightRef.current || session !== modalSessionRef.current) {
                                return;
                            }
                            forceUndoInFlightRef.current = true;
                            actionBusyRef.current = true;
                            setActionBusy(true);
                            setActionError(null);
                            conflictConfirmRef.current?.update?.({
                                closable: false,
                                maskClosable: false,
                                keyboard: false,
                                cancelButtonProps: { disabled: true },
                            });
                            try {
                                const forceResult = await undoReflectionLetterAction(
                                    targetLetter,
                                    undefined,
                                    { force: true, dayStartHour: resolvedDayStartHour },
                                );
                                if (session !== modalSessionRef.current) {
                                    return;
                                }
                                if (!forceResult.ok) {
                                    setActionError(toAppUserFriendlyError(forceResult.reason, '撤销未完成'));
                                }
                                await refreshLetters();
                            } catch (error) {
                                if (session === modalSessionRef.current) {
                                    setActionError(toAppUserFriendlyError(error, '撤销失败'));
                                }
                            } finally {
                                releaseBusy();
                            }
                        },
                    });
                    return;
                }
                setActionError(toAppUserFriendlyError(result.reason, '撤销未完成'));
                await refreshLetters();
                return;
            }
            await refreshLetters();
        } catch (error) {
            if (session === modalSessionRef.current) {
                setActionError(toAppUserFriendlyError(error, '撤销失败'));
            }
        } finally {
            if (!keepBusyForConfirm && session === modalSessionRef.current) {
                actionBusyRef.current = false;
                setActionBusy(false);
            }
        }
    };

    const handleScheduleChange = async (nextEnabled: boolean, nextWeekday: ReflectionScheduleWeekday) => {
        if (scheduleSavingRef.current || settingsLoading) return;
        scheduleSavingRef.current = true;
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
        } catch (error) {
            console.error('Failed to update weekly reflection schedule:', error);
            setActionError(toAppUserFriendlyError(error, '保存周复盘提醒设置失败'));
            // 持久化失败时回读设置纠正界面。
            try {
                const settings = await readSettingsSnapshot();
                setScheduleEnabled(settings.ai.weeklyReflectionSchedule?.enabled ?? false);
                setScheduleWeekday(settings.ai.weeklyReflectionSchedule?.weekday ?? 'sunday');
            } catch (rereadError) {
                console.error('Failed to reread reflection schedule:', rereadError);
            }
        } finally {
            scheduleSavingRef.current = false;
            setScheduleSaving(false);
        }
    };

    return (
        <PaperModal
            className="calendar-paper-modal"
            title="周复盘"
            subtitle={`${reflectionWindow.weekStart} 至 ${reflectionWindow.weekEnd} · 最近 7 天`}
            open={visible}
            onClose={onClose}
            closeDisabled={actionBusy}
            kind="detail"
            size="wide"
            closeLabel="关闭"
            dataTestId="weekly-reflection-launcher-modal"
            fixedFooter
            footer={
                <div className="calendar-reflection-launcher__footer">
                    <DSButton
                        icon={<FigmaIcon name="assistant" size={16} />}
                        disabled={!onOpenAIAssistant || loading || actionBusy}
                        onClick={handleLaunch}
                        data-testid="weekly-reflection-launch-conversation"
                    >
                        {currentWindowLetter ? '重新发起本周 AI 复盘' : '发起本周 AI 复盘对话'}
                    </DSButton>
                    <DSButton
                        mode="outlined"
                        icon={<FigmaIcon name="history" size={16} />}
                        disabled={actionBusy}
                        onClick={() => {
                            if (actionBusyRef.current) return;
                            onOpenHandwrittenReview();
                        }}
                        data-testid="weekly-reflection-open-handwritten"
                    >
                        打开手写周回顾
                    </DSButton>
                </div>
            }
        >
            <div className="calendar-reflection-launcher" data-testid="weekly-reflection-launcher">
                <section className="calendar-reflection-launcher__launch">
                    <p className="calendar-reflection-launcher__paragraph">
                        AI 会基于你最近 7 天（{reflectionWindow.weekStart} 至 {reflectionWindow.weekEnd}）的
                        任务、专注、睡眠、饮食与习惯记录，在对话里写一封有据可查的复盘，并和你确认一个小行动。
                    </p>
                    {currentWindowLetter && (
                        <p
                            className="calendar-reflection-launcher__paragraph calendar-reflection-launcher__paragraph--muted"
                        >
                            {isExactWindowMatch
                                ? `这一周已有过一份复盘（${formatLocalGeneratedDate(currentWindowLetter.generatedAt)} 生成），重新发起会替换掉原来的那一份。`
                                : `当前窗口与近期复盘有重叠（${currentWindowLetter.weekStart} 至 ${currentWindowLetter.weekEnd}，${formatLocalGeneratedDate(currentWindowLetter.generatedAt)} 生成），继续发起会新增当前窗口复盘。`}
                        </p>
                    )}
                </section>

                <section className="calendar-reflection-launcher__schedule">
                    <span className="calendar-reflection-launcher__section-title">定时提醒（可选）</span>
                    <div className="calendar-reflection-launcher__schedule-row">
                        <DSSwitch
                            checked={scheduleEnabled}
                            disabled={settingsLoading || scheduleSaving}
                            onChange={(checked) => handleScheduleChange(checked, scheduleWeekday)}
                            aria-label="开启每周复盘定时提醒"
                            data-testid="weekly-reflection-schedule-switch"
                        />
                        <Select
                            value={scheduleWeekday}
                            disabled={!scheduleEnabled || settingsLoading || scheduleSaving}
                            style={{ minWidth: 120 }}
                            aria-label="选择每周复盘提醒星期"
                            classNames={{ popup: { root: paperFloatingPanelClassNames.select } }}
                            options={REFLECTION_SCHEDULE_WEEKDAY_OPTIONS}
                            onChange={(value: ReflectionScheduleWeekday) => handleScheduleChange(scheduleEnabled, value)}
                            data-testid="weekly-reflection-schedule-weekday"
                        />
                        <span className="calendar-reflection-launcher__hint">
                            到点在应用内提醒一次（每周最多一次），不做系统通知。
                        </span>
                    </div>
                </section>

                <section className="calendar-reflection-launcher__history">
                    <span className="calendar-reflection-launcher__section-title">历史复盘</span>
                    {!loading && letters.length === 0 && (
                        <p
                            className="calendar-reflection-launcher__paragraph calendar-reflection-launcher__paragraph--muted"
                        >
                            还没有复盘记录。发起一次 AI 复盘后，这里会保留每一份复盘，可随时回看。
                        </p>
                    )}
                    <ul className="calendar-reflection-launcher__letter-list" data-testid="weekly-reflection-letter-list">
                        {letters.map((letter) => (
                            <li key={letter.id} className="calendar-reflection-launcher__letter-item">
                                <div className="calendar-reflection-launcher__letter-head">
                                    <span className="calendar-reflection-launcher__letter-range">
                                        {letter.weekStart} 至 {letter.weekEnd}
                                    </span>
                                    <span className="calendar-reflection-launcher__hint">
                                        {formatLocalGeneratedDate(letter.generatedAt)} 生成
                                    </span>
                                    <DSTag
                                        color={ACTION_STATUS_COLORS[letter.suggestedAction.status] ?? 'grey'}
                                        size="sm"
                                        data-testid={`weekly-reflection-letter-status-${letter.id}`}
                                    >
                                        {formatLetterStatus(letter)}
                                    </DSTag>
                                    <DSGhostButton
                                        size="sm"
                                        active={selectedLetterId === letter.id}
                                        onClick={() => setSelectedLetterId(
                                            selectedLetterId === letter.id ? null : letter.id,
                                        )}
                                        data-testid={`weekly-reflection-letter-view-${letter.id}`}
                                    >
                                        {selectedLetterId === letter.id ? '收起' : '查看'}
                                    </DSGhostButton>
                                </div>
                                {selectedLetterId === letter.id && selectedLetter && (
                                    <div
                                        className="calendar-reflection-launcher__letter-detail"
                                        data-testid={`weekly-reflection-letter-detail-${letter.id}`}
                                    >
                                        {selectedLetter.suggestedAction.status === 'suggested' && (
                                            <div className="calendar-reflection-launcher__action-row">
                                                <DSButton
                                                    size="sm"
                                                    icon={<FigmaIcon name="check" size={13} />}
                                                    disabled={actionBusy}
                                                    onClick={() => openActionModal(selectedLetter)}
                                                    data-testid={`weekly-reflection-letter-confirm-${letter.id}`}
                                                >
                                                    确认写入任务（可改写）
                                                </DSButton>
                                                <span className="calendar-reflection-launcher__hint">
                                                    计划日期 {getReflectionActionPlanDate(selectedLetter, resolvedDayStartHour)} · 可随时撤销
                                                </span>
                                            </div>
                                        )}
                                        <ReflectionLetterView
                                            letter={selectedLetter}
                                            dayStartHour={resolvedDayStartHour}
                                            undoLoading={actionBusy}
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
                    <div
                        className="calendar-reflection-launcher__error"
                        role="alert"
                        data-testid="weekly-reflection-launcher-action-error"
                    >
                        <span className="calendar-reflection-launcher__error-title">操作未完成</span>
                        <span>{actionError}</span>
                    </div>
                )}
                <p className="calendar-reflection-launcher__privacy">
                    复盘内容仅保存在你的本机设备里；待办行动会在你点确认后才添加，且随时可以撤销。
                </p>
            </div>

            <PaperModal
                className="calendar-paper-modal"
                title="确认本份复盘的行动"
                open={actionModalOpen}
                onClose={() => setActionModalOpen(false)}
                closeDisabled={actionBusy}
                kind="form"
                size="compact"
                closeLabel="取消"
                stackLevel={2}
                dataTestId="weekly-reflection-launcher-action-modal"
                fixedFooter
                footer={
                    <div className="weekly-reflection-preview-actions">
                        <DSButton
                            intent="danger"
                            mode="outlined"
                            onClick={() => void handleRejectAction()}
                            disabled={actionBusy}
                            data-testid="weekly-reflection-launcher-reject-action"
                        >
                            这周先不做
                        </DSButton>
                        <DSButton
                            loading={actionBusy}
                            disabled={!actionDraftTitle.trim() || actionBusy}
                            onClick={() => void handleConfirmAction()}
                            data-testid="weekly-reflection-launcher-confirm-action"
                        >
                            写入任务
                        </DSButton>
                    </div>
                }
            >
                <div className="weekly-reflection-action-form">
                    <p className="calendar-reflection-launcher__paragraph">
                        确认后会把这条小行动加入待办（计划日期为本周复盘结束后的第二天），只保存行动内容本身，不带复盘感想。
                        你也可以先改成更适合自己的说法；添加后随时都能撤销（任务会移入回收站）。
                    </p>
                    <DSTextarea
                        className="weekly-reflection-action-input"
                        value={actionDraftTitle}
                        onChange={(event) => setActionDraftTitle(event.target.value)}
                        rows={2}
                        placeholder="输入想要写入待办的行动内容"
                        aria-label="行动内容"
                        data-testid="weekly-reflection-launcher-action-title-input"
                    />
                    {actionError && (
                        <div
                            className="calendar-reflection-launcher__error"
                            role="alert"
                            data-testid="weekly-reflection-launcher-action-error-in-modal"
                        >
                            <span className="calendar-reflection-launcher__error-title">操作未完成</span>
                            <span>{actionError}</span>
                        </div>
                    )}
                </div>
            </PaperModal>
        </PaperModal>
    );
};

export default WeeklyReflectionLauncherModal;
