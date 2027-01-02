// src/pages/Calendar/components/WeeklyReviewModal.tsx
import React, { Suspense, lazy, useCallback, useState, useEffect, useRef, useMemo } from 'react';
import { Typography, Space, Row, Col, Tabs, Divider, Tooltip, Popconfirm, App } from 'antd';
import { flushSync } from 'react-dom';
import dayjs from 'dayjs';
import { getDB, DB_UPDATED_EVENT } from '../../../services/db';
import { invalidateRawDbSnapshot } from '../../../services/dbSnapshot';
import {
    clearRendererDirty,
    markRendererDirty,
} from '../../../services/externalAgentLeaseState';
import { updateDeviceSettings } from '../../../commands/settings';
import { setProjectTaskStatus } from '../../../commands/taskProgress';
import { setTaskCompleted, softDeleteTask } from '../../../commands/tasks';
import { findOverlappingWeeklyReviews, saveWeeklyReview } from '../../../commands/weeklyReviews';
import { buildAIAssistantLaunchRequest } from '../../../shared/ai/entrySourceUi';
import { APP_BRAND_NAME, buildWeeklyReviewExportFileName } from '../../../shared/brand';
import {
    buildNextWeekPlanDocument,
    buildWeeklySummaryPayload,
    NEXT_WEEK_PLAN_NOTES_HEADER,
    parseNextWeekPlanNotes,
    parseNextWeekPlanTaskDrafts,
    resolveNextWeekTasksForWindow,
    resolveSummaryExportWindow,
    resolveWeeklySnapshotFallback,
    type WeeklySummaryExportPayload,
} from '../../../shared/summaryAggregation';
import type { AIAssistantLaunchRequest } from '../../../types/ai';
import type { DBData, WeeklyReview, Task } from '../../../types';
import { getProjectKind, getProjectStatus, isProjectTask, PROJECT_KIND_META, PROJECT_STATUS_META, resolveProjectStartDate } from '../../../services/projectRules';
import { resolveTaskProgressMetrics } from '../../../services/taskProgressMetrics';
import { buildNonProjectTaskRangeSummary } from '../../../services/recurringTaskRangeSummary';
import MarkdownEditor from '../../../components/MarkdownEditor';
import { PaperModal } from '../../../components/paper/Paper';
import { DSButton, DSCheckbox, DSGhostButton, DSTag, DSTextarea, FigmaIcon } from '../../../components/design-system';
import { ExportMarkdownContent } from '../../../components/summary-export/ExportMarkdownContent';
import { getExportPalette } from '../../../components/summary-export/exportThemeTokens';
import { formatDuration } from '../../../utils/timeUtils';
import { formatLogicalDate } from '../../../utils/logicalDate';
import { useLogicalToday } from '../../../hooks/useLogicalToday';
import { getWeekRange } from '../utils';
import { useTheme } from '../../../context/ThemeContext';
import appIconUrl from '../../../assets/logo-128.webp';
import {
    buildExportHtml2CanvasOptions,
    captureElementToPngDataUrl,
} from '../../../utils/exportCapture';
import { runExportWithDefaultPath } from '../../../utils/defaultExportPathFlow';
import { waitForExportContainerReady } from '../../../utils/exportRender';
import { authorizeLocalMarkdownMedia } from '../../../services/mediaAuthorization';
import { computeTaskCompletionStats } from '../../../utils/numberSanitize';
import { toAppUserFriendlyError } from '../../../shared/userFacingErrors';
const CALENDAR_PAPER_FLOATING_PANEL_CLASS = 'paper-floating calendar-paper-floating-panel';

const WEEKLY_REVIEW_RELEVANT_DB_KEYS = new Set<keyof DBData | 'all'>([
    'tasks',
    'taskOccurrences',
    'habits',
    'habitRecords',
    'focusLogs',
    'sleepRecords',
    'dietRecords',
    'waterRecords',
    'progressRecords',
    'reflectionLetters',
    'weeklyReviews',
    'settings',
    'all',
]);

const WEEKLY_REVIEW_ARRAY_DB_KEYS = new Set<keyof DBData>([
    'tasks',
    'taskOccurrences',
    'habits',
    'habitRecords',
    'focusLogs',
    'sleepRecords',
    'dietRecords',
    'waterRecords',
    'progressRecords',
    'reflectionLetters',
]);

const TaskEditModal = lazy(() => import('../../../components/TaskEditModal'));
const TaskInfoModal = lazy(() => import('../../../components/TaskInfoModal'));
const ProgressTaskInfoModal = lazy(() => import('../../../components/ProgressTaskInfoModal'));
const { Title, Text } = Typography;
const dialogFallback = null;

interface WeeklyReviewModalProps {
    visible: boolean;
    onCancel: () => void;
    startDate: dayjs.Dayjs; // Start of the week (Monday)
    endDate: dayjs.Dayjs;   // End of the week (Sunday)
    dayStartHour?: number;
    startOfWeek?: 0 | 1;
    onOpenAIAssistant?: (request: AIAssistantLaunchRequest) => void;
}

type WeeklySummaryExportComponentType = (typeof import('../../../components/WeeklySummaryExport'))['default'];

const findActiveWeeklyReview = (
    reviews: WeeklyReview[] | undefined,
    startDate: string,
    endDate: string,
) => reviews?.find(review => !review.deletedAt && review.startDate === startDate && review.endDate === endDate);

const NEXT_WEEK_TASK_LINE_CAPTURE_REGEX = /^-\s\[(\d{2}-\d{2}|待定)\]\s+(.+)$/;

const WeeklyReviewModal: React.FC<WeeklyReviewModalProps> = ({
    visible,
    onCancel,
    startDate,
    endDate: _endDate,
    dayStartHour,
    startOfWeek,
    onOpenAIAssistant,
}) => {
    const { currentTheme, resolvedColorMode } = useTheme();
    const previewPalette = useMemo(
        () => getExportPalette(currentTheme, resolvedColorMode),
        [currentTheme, resolvedColorMode],
    );
    const { message, modal } = App.useApp();
    const [data, setData] = useState<DBData | null>(null);
    const [content, setContent] = useState('');
    const [nextWeekPlanNotes, setNextWeekPlanNotes] = useState('');
    const [reviewId, setReviewId] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const exportRef = useRef<HTMLDivElement>(null);
    const weeklySummaryExportComponentRef = useRef<WeeklySummaryExportComponentType | null>(null);
    const [activeExportPayload, setActiveExportPayload] = useState<WeeklySummaryExportPayload | null>(null);
    const [exporting, setExporting] = useState(false);
    const [pendingTaskIds, setPendingTaskIds] = useState<Set<string>>(() => new Set());
    const mountedRef = useRef(true);
    const exportAbortControllerRef = useRef<AbortController | null>(null);
    const exportConfirmDestroyRef = useRef<(() => void) | null>(null);
    const exportLoadingCloseRef = useRef<(() => void) | null>(null);
    const contentRef = useRef('');
    const reviewIdRef = useRef<string | null>(null);
    const initialContentRef = useRef('');
    const nextWeekPlanNotesRef = useRef('');
    const initialNextWeekPlanNotesRef = useRef('');
    const loadingRef = useRef(false);
    const savingRef = useRef(false);
    const pendingReloadAfterSaveRef = useRef(false);
    const exportingRef = useRef(false);
    const launchingAiRef = useRef(false);
    const loadSeqRef = useRef(0);
    const dirtyConfirmOpenRef = useRef(false);
    const dirtyConfirmRef = useRef<{ destroy: () => void } | null>(null);
    const pendingTaskIdsRef = useRef<Set<string>>(new Set());
    
    // View State
    const [currentViewStart, setCurrentViewStart] = useState(startDate);
    const propStartStr = startDate.format('YYYY-MM-DD');
    const prevVisibleRef = useRef(false);
    const prevPropStartStrRef = useRef(propStartStr);

    // Task Management
    const [isTaskModalVisible, setIsTaskModalVisible] = useState(false);
    const [editingTask, setEditingTask] = useState<Task | null>(null);
    const [viewingTask, setViewingTask] = useState<Task | null>(null);

    const startStr = currentViewStart.format('YYYY-MM-DD');
    const endStr = currentViewStart.add(6, 'day').format('YYYY-MM-DD');
    const visibleRef = useRef(visible);
    visibleRef.current = visible;
    const currentStartStrRef = useRef(startStr);
    currentStartStrRef.current = startStr;
    const currentEndStrRef = useRef(endStr);
    currentEndStrRef.current = endStr;
    const dataRef = useRef(data);
    dataRef.current = data;
    const resolvedDayStartHour = dayStartHour ?? data?.settings?.schedule?.dayStartHour;
    const resolvedStartOfWeek = (startOfWeek ?? data?.settings?.schedule?.startOfWeek ?? 1) as 0 | 1;
    const logicalTodayStr = useLogicalToday(resolvedDayStartHour, { enabled: visible });
    const logicalToday = useMemo(() => dayjs(logicalTodayStr), [logicalTodayStr]);
    const realCurrentWeekRange = getWeekRange(logicalToday, resolvedStartOfWeek);
    const realCurrentWeekStart = realCurrentWeekRange.start;
    const realCurrentWeekEnd = realCurrentWeekRange.end;
    const isReadOnly = currentViewStart.isBefore(
        startDate.isBefore(realCurrentWeekStart, 'day') ? startDate : realCurrentWeekStart,
        'day',
    );
    const isHistoricalViewWeek = currentViewStart.isBefore(realCurrentWeekStart, 'day');
    const isCurrentWeek = currentViewStart.isSame(realCurrentWeekStart, 'day');
    const isFutureWeek = currentViewStart.isAfter(realCurrentWeekStart, 'day');
    const isEndOfWeek = logicalToday.isSame(realCurrentWeekEnd, 'day');
    const canNavigateForward =
        currentViewStart.isBefore(realCurrentWeekStart, 'day')
        || currentViewStart.isBefore(startDate, 'day');
    const futureWeekExportWindow = useMemo(
        () => (
            isFutureWeek
                ? resolveSummaryExportWindow({
                    template: 'weekly',
                    startDate: startStr,
                    endDate: endStr,
                    logicalToday: logicalTodayStr,
                    dayStartHour: resolvedDayStartHour,
                    startOfWeek: resolvedStartOfWeek,
                })
                : null
        ),
        [endStr, isFutureWeek, logicalTodayStr, resolvedDayStartHour, resolvedStartOfWeek, startStr],
    );
    const futureWeekExportWarning = futureWeekExportWindow?.warningMessage ?? '未来周不可导出';
    const currentViewReview = useMemo(
        () => findActiveWeeklyReview(data?.weeklyReviews, startStr, endStr) ?? null,
        [data?.weeklyReviews, endStr, startStr],
    );
    const overlappingReviews = useMemo(
        () => findOverlappingWeeklyReviews(data?.weeklyReviews, startStr, endStr),
        [data?.weeklyReviews, endStr, startStr],
    );

    const syncContent = useCallback((next: string) => {
        contentRef.current = next;
        setContent(next);
    }, []);
    const syncNextWeekPlanNotes = useCallback((next: string) => {
        nextWeekPlanNotesRef.current = next;
        setNextWeekPlanNotes(next);
    }, []);
    const resetDraftState = useCallback(() => {
        reviewIdRef.current = null;
        setReviewId(null);
        initialContentRef.current = '';
        contentRef.current = '';
        setContent('');
        initialNextWeekPlanNotesRef.current = '';
        nextWeekPlanNotesRef.current = '';
        setNextWeekPlanNotes('');
    }, []);

    const isReadOnlyRef = useRef(isReadOnly);
    isReadOnlyRef.current = isReadOnly;
    const navigateWeekRef = useRef<(nextViewStart: dayjs.Dayjs) => void>(() => {});

    useEffect(() => {
        const becameVisible = visible && !prevVisibleRef.current;
        const propStartChanged = propStartStr !== prevPropStartStrRef.current;
        if (visible) {
            if (becameVisible) {
                launchingAiRef.current = false;
                setCurrentViewStart(startDate);
            } else if (propStartChanged) {
                const currentlyDirty =
                    contentRef.current !== initialContentRef.current
                    || nextWeekPlanNotesRef.current !== initialNextWeekPlanNotesRef.current;
                if (!currentlyDirty || isReadOnlyRef.current) {
                    resetDraftState();
                    setCurrentViewStart(startDate);
                } else {
                    navigateWeekRef.current(startDate);
                }
            }
        }
        prevVisibleRef.current = visible;
        prevPropStartStrRef.current = propStartStr;
    }, [visible, propStartStr, startDate, resetDraftState]);

    const messageRef = useRef(message);
    messageRef.current = message;
    const loadDataRef = useRef<(options?: { preserveDraft?: boolean }) => Promise<void>>(async () => {});

    useEffect(() => {
        if (visible) {
            void loadDataRef.current();
        } else {
            loadSeqRef.current += 1;
            pendingReloadAfterSaveRef.current = false;
            dirtyConfirmRef.current?.destroy();
            dirtyConfirmRef.current = null;
            dirtyConfirmOpenRef.current = false;
            launchingAiRef.current = false;
            resetDraftState();
            setIsTaskModalVisible(false);
            setEditingTask(null);
            setViewingTask(null);
            clearRendererDirty('weekly-review');
        }
    }, [visible, startStr, resetDraftState]); // Reload when view changes

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            loadSeqRef.current += 1;
            pendingReloadAfterSaveRef.current = false;
            exportAbortControllerRef.current?.abort();
            exportAbortControllerRef.current = null;
            exportConfirmDestroyRef.current?.();
            exportConfirmDestroyRef.current = null;
            exportLoadingCloseRef.current?.();
            exportLoadingCloseRef.current = null;
            dirtyConfirmRef.current?.destroy();
            dirtyConfirmRef.current = null;
            dirtyConfirmOpenRef.current = false;
            launchingAiRef.current = false;
            clearRendererDirty('weekly-review');
        };
    }, []);

    useEffect(() => {
        const handleDbUpdated = (event: Event) => {
            const detail = (event as CustomEvent<{ key?: keyof DBData | 'all'; value?: unknown }>).detail;
            if (!visible) {
                return;
            }
            if (detail?.key && !WEEKLY_REVIEW_RELEVANT_DB_KEYS.has(detail.key)) {
                return;
            }
            if (savingRef.current) {
                pendingReloadAfterSaveRef.current = true;
                return;
            }
            if (detail?.key === 'weeklyReviews' && Array.isArray(detail.value)) {
                const nextReviews = detail.value as WeeklyReview[];
                setData((prev) => (prev ? { ...prev, weeklyReviews: nextReviews } : prev));
                const existing = findActiveWeeklyReview(nextReviews, startStr, endStr);
                const nextReviewId = existing?.id ?? null;
                const prevReviewId = reviewIdRef.current;
                const isEditingDirty =
                    contentRef.current !== initialContentRef.current
                    || nextWeekPlanNotesRef.current !== initialNextWeekPlanNotesRef.current;
                if (!isEditingDirty) {
                    reviewIdRef.current = nextReviewId;
                    setReviewId(nextReviewId);
                    const nextContent = existing?.content ?? '';
                    const nextNotes = parseNextWeekPlanNotes(existing?.nextWeekPlan);
                    initialContentRef.current = nextContent;
                    syncContent(nextContent);
                    initialNextWeekPlanNotesRef.current = nextNotes;
                    syncNextWeekPlanNotes(nextNotes);
                } else if (prevReviewId !== nextReviewId) {
                    reviewIdRef.current = nextReviewId;
                    setReviewId(nextReviewId);
                    if (prevReviewId !== null && nextReviewId === null) {
                        messageRef.current.info('原周回顾记录已被外部删除，保存时将为您新建本周回顾');
                    } else if (prevReviewId !== null && nextReviewId !== null) {
                        messageRef.current.info('本周回顾记录已更新，保存时将更新最新记录');
                    }
                }
                return;
            }
            if (detail?.key && detail.key !== 'all') {
                if (detail.key === 'settings' && detail.value && typeof detail.value === 'object') {
                    const nextSettings = detail.value as DBData['settings'];
                    setData((prev) => (prev ? { ...prev, settings: nextSettings } : prev));
                    return;
                }
                if (WEEKLY_REVIEW_ARRAY_DB_KEYS.has(detail.key) && Array.isArray(detail.value)) {
                    const key = detail.key;
                    const nextCollection = detail.value;
                    setData((prev) => (prev ? { ...prev, [key]: nextCollection } : prev));
                    return;
                }
            }
            void loadDataRef.current({ preserveDraft: true });
        };
        window.addEventListener(DB_UPDATED_EVENT, handleDbUpdated as EventListener);
        return () => window.removeEventListener(DB_UPDATED_EVENT, handleDbUpdated as EventListener);
    }, [endStr, startStr, syncContent, syncNextWeekPlanNotes, visible]);

    useEffect(() => {
        contentRef.current = content;
    }, [content]);

    useEffect(() => {
        reviewIdRef.current = reviewId;
    }, [reviewId]);

    useEffect(() => {
        nextWeekPlanNotesRef.current = nextWeekPlanNotes;
    }, [nextWeekPlanNotes]);

    const loadData = async (options?: { preserveDraft?: boolean }) => {
        const seq = ++loadSeqRef.current;
        const targetStartStr = startStr;
        const targetEndStr = endStr;
        try {
            loadingRef.current = true;
            setLoading(true);
            const dbData = await getDB();
            if (seq !== loadSeqRef.current) return;
            setData(dbData);

            // Check if review exists for current VIEW
            const existingReview = findActiveWeeklyReview(dbData.weeklyReviews, targetStartStr, targetEndStr);
            const nextReviewId = existingReview?.id ?? null;
            const prevReviewId = reviewIdRef.current;
            const shouldPreserveContentDraft = Boolean(
                options?.preserveDraft
                && contentRef.current !== initialContentRef.current,
            );
            const shouldPreservePlanNotesDraft = Boolean(
                options?.preserveDraft
                && nextWeekPlanNotesRef.current !== initialNextWeekPlanNotesRef.current,
            );
            const hasAnyDraft = shouldPreserveContentDraft || shouldPreservePlanNotesDraft;

            reviewIdRef.current = nextReviewId;
            setReviewId(nextReviewId);

            if (hasAnyDraft && prevReviewId !== nextReviewId) {
                if (prevReviewId !== null && nextReviewId === null) {
                    message.info('原周回顾记录已被外部删除，保存时将为您新建本周回顾');
                } else if (prevReviewId !== null && nextReviewId !== null) {
                    message.info('本周回顾记录已更新，保存时将更新最新记录');
                }
            }

            if (!shouldPreserveContentDraft) {
                const nextContent = existingReview?.content ?? '';
                initialContentRef.current = nextContent;
                syncContent(nextContent);
            }

            if (!shouldPreservePlanNotesDraft) {
                const nextNotes = parseNextWeekPlanNotes(existingReview?.nextWeekPlan);
                initialNextWeekPlanNotesRef.current = nextNotes;
                syncNextWeekPlanNotes(nextNotes);
            }
        } catch (error) {
            if (seq !== loadSeqRef.current) return;
            console.error(error);
            message.error('数据加载失败');
        } finally {
            if (seq === loadSeqRef.current) {
                loadingRef.current = false;
                setLoading(false);
            }
        }
    };
    loadDataRef.current = loadData;

    // Next Week Tasks Logic
    const nextWeekStart = currentViewStart.add(1, 'week'); // Following week Monday
    const nextWeekEnd = nextWeekStart.add(6, 'day'); // Following week Sunday

    const nextWeekTasks = useMemo(() => {
        if (!data) return [];
        return resolveNextWeekTasksForWindow(data, startStr, resolvedStartOfWeek, resolvedDayStartHour);
    }, [data, resolvedDayStartHour, resolvedStartOfWeek, startStr]);

    const nextWeekPlanDocument = useMemo(
        () => buildNextWeekPlanDocument(nextWeekTasks, nextWeekPlanNotes),
        [nextWeekPlanNotes, nextWeekTasks],
    );
    const savedNextWeekTaskDrafts = useMemo(
        () => parseNextWeekPlanTaskDrafts(currentViewReview?.nextWeekPlan),
        [currentViewReview?.nextWeekPlan],
    );
    const previewNextWeekPlanDocument = useMemo(() => {
        if (isReadOnly && currentViewReview?.nextWeekPlan?.trim()) {
            return currentViewReview.nextWeekPlan.trim();
        }

        return nextWeekPlanDocument;
    }, [currentViewReview?.nextWeekPlan, isReadOnly, nextWeekPlanDocument]);

    const currentWeekPayload = useMemo(() => {
        if (!data) return null;
        return buildWeeklySummaryPayload(data, startStr, endStr, {
            logicalToday: logicalTodayStr,
            dayStartHour: resolvedDayStartHour,
            startOfWeek: resolvedStartOfWeek,
            overrides: {
                reviewContent: content,
                nextWeekPlan: previewNextWeekPlanDocument,
                allowSnapshotFallback: isReadOnly || isHistoricalViewWeek,
            },
        });
    }, [
        content,
        data,
        endStr,
        isHistoricalViewWeek,
        isReadOnly,
        logicalTodayStr,
        previewNextWeekPlanDocument,
        resolvedDayStartHour,
        resolvedStartOfWeek,
        startStr,
    ]);

    const weeklyProjects = useMemo(
        () => currentWeekPayload?.progressTasks ?? [],
        [currentWeekPayload],
    );

    const stats = useMemo(() => {
        if (!data || !currentWeekPayload) return {
            focusTime: 0,
            completedTasks: 0,
            completionRate: 0,
            habitCount: 0,
            totalTasks: 0,
            elapsedDays: undefined as number | undefined,
            isUsingSnapshot: false,
        };

        const effectiveEndStr = endStr > logicalTodayStr ? logicalTodayStr : endStr;
        const hasElapsedDates = effectiveEndStr >= startStr;
        const weekTaskSummary = hasElapsedDates
            ? buildNonProjectTaskRangeSummary(data, {
                startDate: startStr,
                endDate: effectiveEndStr,
                startOfWeek: resolvedStartOfWeek,
                dayStartHour: resolvedDayStartHour,
            })
            : { tasks: [], total: 0, completed: 0, skipped: 0 };
        const taskStats = computeTaskCompletionStats(weekTaskSummary);
        const snapshotResolved = resolveWeeklySnapshotFallback({
            allowSnapshot: isReadOnly || isHistoricalViewWeek,
            snapshot: currentViewReview?.statsSnapshot,
            liveFocusMinutes: currentWeekPayload.stats.totalFocus,
            hasLiveFocus: currentWeekPayload.dailyFocus.some((day) => day.value > 0),
            completedTasks: taskStats.completed,
            activeTaskTotal: taskStats.activeTotal,
            completionRate: taskStats.completionRate,
        });
        const habitCount = currentWeekPayload.habits.reduce((sum, item) => sum + item.completedDays, 0);
        const partialElapsedDays =
            currentWeekPayload.stats.elapsedDays !== undefined && currentWeekPayload.stats.elapsedDays < 7
                ? currentWeekPayload.stats.elapsedDays
                : undefined;

        return {
            focusTime: currentWeekPayload.stats.totalFocus,
            completedTasks: snapshotResolved.resolvedCompletedTasks,
            completionRate: snapshotResolved.resolvedCompletionRate,
            habitCount,
            totalTasks: taskStats.activeTotal,
            elapsedDays: partialElapsedDays,
            isUsingSnapshot: currentWeekPayload.usedSnapshotFallback,
        };
    }, [
        currentViewReview,
        currentWeekPayload,
        data,
        endStr,
        isHistoricalViewWeek,
        isReadOnly,
        logicalTodayStr,
        resolvedDayStartHour,
        resolvedStartOfWeek,
        startStr,
    ]);

    const handleTaskDelete = async (taskId: string) => {
        if (!data || pendingTaskIdsRef.current.has(taskId)) return;
        pendingTaskIdsRef.current.add(taskId);
        setPendingTaskIds(new Set(pendingTaskIdsRef.current));
        try {
            const result = await softDeleteTask(taskId);
            if (!result.changed) return;
            if (visibleRef.current) {
                await loadData({ preserveDraft: true }); // Refresh tasks without clobbering unsaved review text
            }
        } catch (error) {
            console.error(error);
            if (mountedRef.current) {
                message.error('删除任务失败，请重试');
            }
        } finally {
            pendingTaskIdsRef.current.delete(taskId);
            if (mountedRef.current) {
                setPendingTaskIds(new Set(pendingTaskIdsRef.current));
            }
        }
    };

    const handleTaskStatusChange = async (taskId: string, checked: boolean) => {
        if (!data || pendingTaskIdsRef.current.has(taskId)) return;
        const targetTask = nextWeekTasks.find((item) => item.id === taskId)
            ?? data.tasks.find((item) => item.id === taskId && !item.deletedAt);
        const logicalTodayStr = logicalToday.format('YYYY-MM-DD');
        if (targetTask && isProjectTask(targetTask)) {
            const metrics = resolveTaskProgressMetrics(targetTask, logicalTodayStr, resolvedDayStartHour);
            const hasReachedTarget = Boolean(
                metrics && metrics.totalBase > 0 && metrics.currentBase >= metrics.totalBase,
            );
            if (!checked && hasReachedTarget) {
                message.warning('进度已满，如需重新开启请先调低进度或调大目标');
                return;
            }
        }
        pendingTaskIdsRef.current.add(taskId);
        setPendingTaskIds(new Set(pendingTaskIdsRef.current));
        try {
            if (targetTask && isProjectTask(targetTask)) {
                let result = await setProjectTaskStatus({
                    taskId,
                    date: logicalTodayStr,
                    status: checked ? 'completed' : 'in_progress',
                });
                if (!checked && !result.changed) {
                    const projectStart = resolveProjectStartDate(targetTask, resolvedDayStartHour);
                    if (projectStart && dayjs(logicalTodayStr).isBefore(dayjs(projectStart), 'day')) {
                        result = await setProjectTaskStatus({
                            taskId,
                            date: logicalTodayStr,
                            status: 'not_started',
                        });
                    }
                }
                if (result.changed && visibleRef.current) {
                    await loadData({ preserveDraft: true });
                }
                return;
            }
            await setTaskCompleted(taskId, checked);
            if (visibleRef.current) {
                await loadData({ preserveDraft: true });
            }
        } catch (error) {
            console.error(error);
            if (mountedRef.current) {
                message.error('更新任务状态失败，请重试');
            }
        } finally {
            pendingTaskIdsRef.current.delete(taskId);
            if (mountedRef.current) {
                setPendingTaskIds(new Set(pendingTaskIdsRef.current));
            }
        }
    };

    // Manual update of baseline after save
    const handleSave = async (): Promise<boolean> => {
        if (!data || savingRef.current) return false;
        savingRef.current = true;
        loadingRef.current = true;
        setSaving(true);
        const targetStartStr = startStr;
        const targetEndStr = endStr;
        const submittedContent = contentRef.current;
        const submittedNotes = nextWeekPlanNotesRef.current;
        const submittedPlanDocument = buildNextWeekPlanDocument(nextWeekTasks, submittedNotes);
        try {
            setLoading(true);
            const now = new Date().toISOString();
            const activeReviewId = reviewIdRef.current ?? reviewId;
            const savePayload = {
                startDate: targetStartStr,
                endDate: targetEndStr,
                content: submittedContent,
                nextWeekPlan: submittedPlanDocument,
                statsSnapshot: {
                    totalFocusMinutes: stats.focusTime,
                    completedTasks: stats.completedTasks,
                    completionRate: stats.completionRate
                }
            };
            let result;
            let recreatedAfterDelete = false;
            if (activeReviewId) {
                try {
                    result = await saveWeeklyReview(
                        { id: activeReviewId, ...savePayload },
                        now,
                        { rejectIfDeleted: true },
                    );
                } catch (saveError) {
                    const errMsg = saveError instanceof Error ? saveError.message : '';
                    if (!errMsg.includes('已被删除')) {
                        throw saveError;
                    }
                    reviewIdRef.current = null;
                    setReviewId(null);
                    recreatedAfterDelete = true;
                    result = await saveWeeklyReview(savePayload, now);
                }
            } else {
                result = await saveWeeklyReview(savePayload, now);
            }

            loadSeqRef.current += 1;
            if (!mountedRef.current) {
                return true;
            }
            setData(current => current ? {
                ...current,
                weeklyReviews: result.reviews,
            } : current);
            if (
                visibleRef.current
                && currentStartStrRef.current === targetStartStr
                && currentEndStrRef.current === targetEndStr
            ) {
                reviewIdRef.current = result.review.id;
                setReviewId(result.review.id);
                const savedNotes = parseNextWeekPlanNotes(result.review.nextWeekPlan);
                initialContentRef.current = result.review.content; // Update baseline to saved content
                initialNextWeekPlanNotesRef.current = savedNotes;
                if (nextWeekPlanNotesRef.current === submittedNotes) {
                    syncNextWeekPlanNotes(savedNotes);
                }
            }
            message.success(recreatedAfterDelete ? '原记录已被外部删除，已为您新建本周回顾' : '保存成功');
            
            // Tasks are already saved via their own modal, no need to create from string anymore.
            return true;
        } catch (error) {
            console.error(error);
            if (mountedRef.current) {
                message.error(toAppUserFriendlyError(error, '保存失败，请稍后重试'));
            }
            return false;
        } finally {
            savingRef.current = false;
            loadingRef.current = false;
            const shouldReloadAfterSave = pendingReloadAfterSaveRef.current;
            pendingReloadAfterSaveRef.current = false;
            if (mountedRef.current) {
                setSaving(false);
                setLoading(false);
                if (shouldReloadAfterSave && visibleRef.current) {
                    void loadDataRef.current({ preserveDraft: true });
                }
            }
        }
    };

    const isDirty =
        content !== initialContentRef.current
        || nextWeekPlanNotes !== initialNextWeekPlanNotesRef.current;

    useEffect(() => {
        if (visible && isDirty && !isReadOnly) {
            markRendererDirty('weekly-review', '每周回顾');
        } else {
            clearRendererDirty('weekly-review');
        }
    }, [isDirty, isReadOnly, visible]);

    const closeDirtyConfirm = () => {
        dirtyConfirmRef.current?.destroy();
        dirtyConfirmRef.current = null;
        dirtyConfirmOpenRef.current = false;
    };

    const navigateWeek = (nextViewStart: dayjs.Dayjs) => {
        if (savingRef.current || exportingRef.current) return;
        if (!isDirty || isReadOnly) {
            resetDraftState();
            setCurrentViewStart(nextViewStart);
            return;
        }
        if (dirtyConfirmOpenRef.current) return;
        const originStartStr = currentStartStrRef.current;
        dirtyConfirmOpenRef.current = true;
        let confirmModal: ReturnType<typeof modal.confirm> | null = null;
        const renderFooter = (isSaving: boolean) => (
            <Space>
                <DSButton
                    mode="outlined"
                    disabled={isSaving}
                    onClick={() => {
                        if (savingRef.current) return;
                        closeDirtyConfirm();
                    }}
                >
                    继续编辑
                </DSButton>
                <DSButton
                    intent="danger"
                    mode="outlined"
                    disabled={isSaving}
                    onClick={() => {
                        if (savingRef.current) return;
                        closeDirtyConfirm();
                        resetDraftState();
                        setCurrentViewStart(nextViewStart);
                    }}
                >
                    直接切换
                </DSButton>
                <DSButton
                    loading={isSaving}
                    disabled={isSaving}
                    onClick={async () => {
                        if (savingRef.current) return;
                        confirmModal?.update?.({
                            closable: false,
                            maskClosable: false,
                            keyboard: false,
                            footer: renderFooter(true),
                        });
                        let switched = false;
                        try {
                            const saved = await handleSave();
                            if (saved && mountedRef.current && visibleRef.current && currentStartStrRef.current === originStartStr) {
                                switched = true;
                                closeDirtyConfirm();
                                resetDraftState();
                                setCurrentViewStart(nextViewStart);
                            }
                        } catch {
                            // handleSave 已提示错误，保留确认弹窗供重试或取消
                        } finally {
                            if (!switched && mountedRef.current && dirtyConfirmRef.current === confirmModal) {
                                confirmModal?.update?.({
                                    closable: true,
                                    maskClosable: true,
                                    keyboard: true,
                                    footer: renderFooter(false),
                                });
                            }
                        }
                    }}
                >
                    保存并切换
                </DSButton>
            </Space>
        );
        confirmModal = modal.confirm({
            title: '未保存的内容',
            content: '您有未保存的复盘或下周计划补充内容，是否保存后再切换周次？',
            closable: true,
            maskClosable: true,
            keyboard: true,
            rootClassName: 'calendar-paper-confirm-root',
            className: 'calendar-paper-confirm',
            onCancel: () => {
                if (savingRef.current) return Promise.reject();
                closeDirtyConfirm();
            },
            afterClose: () => {
                if (dirtyConfirmRef.current === confirmModal) {
                    dirtyConfirmRef.current = null;
                    dirtyConfirmOpenRef.current = false;
                }
            },
            footer: renderFooter(false),
        });
        dirtyConfirmRef.current = confirmModal;
    };
    navigateWeekRef.current = navigateWeek;

    const handleBeforeClose = () => {
        if (savingRef.current || exportingRef.current) return false;
        if (isDirty && !isReadOnly) {
            if (dirtyConfirmOpenRef.current) return false;
            const originStartStr = currentStartStrRef.current;
            dirtyConfirmOpenRef.current = true;
            let confirmModal: ReturnType<typeof modal.confirm> | null = null;
            const renderFooter = (isSaving: boolean) => (
                <Space>
                    <DSButton
                        mode="outlined"
                        disabled={isSaving}
                        onClick={() => {
                            if (savingRef.current) return;
                            closeDirtyConfirm();
                        }}
                    >
                        继续编辑
                    </DSButton>
                    <DSButton
                        intent="danger"
                        mode="outlined"
                        disabled={isSaving}
                        onClick={() => {
                            if (savingRef.current) return;
                            closeDirtyConfirm();
                            onCancel();
                        }}
                    >
                        直接关闭
                    </DSButton>
                    <DSButton
                        loading={isSaving}
                        disabled={isSaving}
                        onClick={async () => {
                            if (savingRef.current) return;
                            confirmModal?.update?.({
                                closable: false,
                                maskClosable: false,
                                keyboard: false,
                                footer: renderFooter(true),
                            });
                            let closed = false;
                            try {
                                const saved = await handleSave();
                                if (saved && mountedRef.current && visibleRef.current && currentStartStrRef.current === originStartStr) {
                                    closed = true;
                                    closeDirtyConfirm();
                                    onCancel();
                                }
                            } catch {
                                // handleSave 已提示错误，保留确认弹窗供重试或取消
                            } finally {
                                if (!closed && mountedRef.current && dirtyConfirmRef.current === confirmModal) {
                                    confirmModal?.update?.({
                                        closable: true,
                                        maskClosable: true,
                                        keyboard: true,
                                        footer: renderFooter(false),
                                    });
                                }
                            }
                        }}
                    >
                        保存并关闭
                    </DSButton>
                </Space>
            );
            confirmModal = modal.confirm({
                title: '未保存的内容',
                content: '您有未保存的复盘或下周计划补充内容，是否保存？',
                closable: true,
                maskClosable: true,
                keyboard: true,
                rootClassName: 'calendar-paper-confirm-root',
                className: 'calendar-paper-confirm',
                onCancel: () => {
                    if (savingRef.current) return Promise.reject();
                    closeDirtyConfirm();
                },
                afterClose: () => {
                    if (dirtyConfirmRef.current === confirmModal) {
                        dirtyConfirmRef.current = null;
                        dirtyConfirmOpenRef.current = false;
                    }
                },
                footer: renderFooter(false),
            });
            dirtyConfirmRef.current = confirmModal;
            return false;
        }
        return true;
    };

    const ensureExportTargetReady = React.useCallback(async (payload: WeeklySummaryExportPayload) => {
        if (!weeklySummaryExportComponentRef.current) {
            const module = await import('../../../components/WeeklySummaryExport');
            weeklySummaryExportComponentRef.current = module.default;
        }

        if (!mountedRef.current) {
            return null;
        }

        flushSync(() => {
            setActiveExportPayload(payload);
        });

        return waitForExportContainerReady(exportRef, { selector: '#weekly-summary-export, [data-testid="weekly-summary-export"]' });
    }, []);

    const handleExport = async () => {
        if (exportingRef.current || loading || loadingRef.current || savingRef.current || !dataRef.current) return;
        if (isFutureWeek) {
            message.warning(futureWeekExportWarning);
            return;
        }

        const targetMode: 'current' | 'last-week' = isCurrentWeek && !isEndOfWeek ? 'last-week' : 'current';
        const abortController = new AbortController();
        exportAbortControllerRef.current = abortController;
        exportingRef.current = true;
        setExporting(true);
        const loadingClose = message.loading ? message.loading('正在生成导出图片…', 0) : null;
        exportLoadingCloseRef.current = loadingClose;

        const closeLoadingToast = () => {
            exportLoadingCloseRef.current?.();
            exportLoadingCloseRef.current = null;
        };

        try {
            // XV-01：导出前强刷主进程权威 DB 快照，并保留未保存的手写周回顾/下周计划草稿
            invalidateRawDbSnapshot();
            const freshDb = await getDB();
            if (!mountedRef.current || !visibleRef.current || abortController.signal.aborted) {
                return;
            }

            loadSeqRef.current += 1;
            setData(freshDb);

            const contentDirty = contentRef.current !== initialContentRef.current;
            const notesDirty = nextWeekPlanNotesRef.current !== initialNextWeekPlanNotesRef.current;
            const freshMatchingViewReview = findActiveWeeklyReview(freshDb.weeklyReviews, startStr, endStr);
            if (!contentDirty && !notesDirty) {
                const nextReviewId = freshMatchingViewReview?.id ?? null;
                reviewIdRef.current = nextReviewId;
                setReviewId(nextReviewId);
                const nextContent = freshMatchingViewReview?.content ?? '';
                const nextNotes = parseNextWeekPlanNotes(freshMatchingViewReview?.nextWeekPlan);
                initialContentRef.current = nextContent;
                syncContent(nextContent);
                initialNextWeekPlanNotesRef.current = nextNotes;
                syncNextWeekPlanNotes(nextNotes);
            }

            const freshDayStartHour = dayStartHour ?? freshDb.settings?.schedule?.dayStartHour;
            const freshStartOfWeek = (startOfWeek ?? freshDb.settings?.schedule?.startOfWeek ?? 1) as 0 | 1;
            const freshLogicalTodayStr = formatLogicalDate(undefined, freshDayStartHour);
            const freshRealCurrentWeekStart = getWeekRange(dayjs(freshLogicalTodayStr), freshStartOfWeek).start;

            let exportPayload: WeeklySummaryExportPayload;
            let filenameDate: string;

            if (targetMode === 'last-week') {
                const lastWeekStart = currentViewStart.subtract(1, 'week');
                const lastWeekEnd = lastWeekStart.add(6, 'day');
                const lastWeekStartStr = lastWeekStart.format('YYYY-MM-DD');
                const lastWeekEndStr = lastWeekEnd.format('YYYY-MM-DD');
                // DC-13：上周只读快照锚点统一使用 realCurrentWeekStart
                const isLastWeekReadOnly = lastWeekEnd.isBefore(freshRealCurrentWeekStart, 'day');
                filenameDate = `${lastWeekStartStr}_${lastWeekEndStr}`;
                exportPayload = buildWeeklySummaryPayload(freshDb, lastWeekStartStr, lastWeekEndStr, {
                    logicalToday: freshLogicalTodayStr,
                    dayStartHour: freshDayStartHour,
                    startOfWeek: freshStartOfWeek,
                    overrides: {
                        allowSnapshotFallback: isLastWeekReadOnly,
                    },
                });
            } else {
                filenameDate = `${startStr}_${endStr}`;
                const isFreshHistoricalWeek = currentViewStart.isBefore(freshRealCurrentWeekStart, 'day');
                const overrides: NonNullable<Parameters<typeof buildWeeklySummaryPayload>[3]>['overrides'] = {
                    allowSnapshotFallback: isReadOnly || isFreshHistoricalWeek,
                };
                if (contentDirty) {
                    overrides.reviewContent = contentRef.current;
                }
                if (notesDirty && !isReadOnly) {
                    const freshNextWeekTasks = resolveNextWeekTasksForWindow(
                        freshDb,
                        startStr,
                        freshStartOfWeek,
                        freshDayStartHour,
                    );
                    overrides.nextWeekPlan = buildNextWeekPlanDocument(
                        freshNextWeekTasks,
                        nextWeekPlanNotesRef.current,
                    );
                }
                exportPayload = buildWeeklySummaryPayload(freshDb, startStr, endStr, {
                    logicalToday: freshLogicalTodayStr,
                    dayStartHour: freshDayStartHour,
                    startOfWeek: freshStartOfWeek,
                    overrides,
                });
            }

            await authorizeLocalMarkdownMedia(
                `${exportPayload.reviewContent}\n${exportPayload.nextWeekPlan}`,
            ).catch(() => undefined);
            if (!mountedRef.current || !visibleRef.current || abortController.signal.aborted) {
                return;
            }

            const exportElement = await ensureExportTargetReady(exportPayload);
            if (!exportElement || !mountedRef.current || !visibleRef.current || abortController.signal.aborted) {
                return;
            }

            const url = await captureElementToPngDataUrl(exportElement, {
                html2canvas: buildExportHtml2CanvasOptions(exportElement)
            });
            if (!mountedRef.current || abortController.signal.aborted) {
                return;
            }

            closeLoadingToast();
            flushSync(() => {
                setActiveExportPayload(null);
            });

            if (
                window.electronAPI?.saveImage
                && (
                    window.electronAPI?.selectDirectory
                    || window.electronAPI?.selectMedia
                    || freshDb.settings?.general?.exportPath?.trim()
                )
            ) {
                const persistExportPath = async (dir: string) => {
                    const settingsResult = await updateDeviceSettings({
                        general: { exportPath: dir }
                    });
                    if (mountedRef.current) {
                        setData(prev => prev ? { ...prev, settings: settingsResult.settings } : prev);
                    }
                };

                await runExportWithDefaultPath({
                    exportPath: freshDb.settings?.general?.exportPath,
                    awaitConfirm: true,
                    abortSignal: abortController.signal,
                    isCancelled: () => !mountedRef.current || abortController.signal.aborted,
                    onConfirmRef: (destroy) => {
                        exportConfirmDestroyRef.current = destroy;
                    },
                    confirm: (config) => modal.confirm(config),
                    selectFolder: () => (
                        window.electronAPI?.selectDirectory
                            ? window.electronAPI.selectDirectory()
                            : window.electronAPI?.selectMedia
                                ? window.electronAPI.selectMedia({ mode: 'folder' })
                                : Promise.resolve({ canceled: true, filePaths: [], baseDir: null })
                    ),
                    persistExportPath,
                    saveImage: (dataUrl, name, defaultDir) => window.electronAPI!.saveImage!(dataUrl, name, defaultDir),
                    notify: (type, msg) => {
                        if (!mountedRef.current || abortController.signal.aborted) return;
                        if (type === 'success') message.success(msg);
                        if (type === 'error') message.error(msg);
                        if (type === 'info') message.info(msg);
                    },
                    dataUrl: url,
                    fileName: buildWeeklyReviewExportFileName(filenameDate),
                });
            } else {
                if (!mountedRef.current || abortController.signal.aborted) {
                    return;
                }
                const link = document.createElement('a');
                link.download = buildWeeklyReviewExportFileName(filenameDate);
                link.href = url;
                link.click();
                message.success('导出成功');
            }
        } catch (error) {
            if (!mountedRef.current || abortController.signal.aborted) {
                return;
            }
            const errorName = error !== null && typeof error === 'object' && 'name' in error ? (error as { name?: unknown }).name : undefined;
            if (errorName === 'ExportCancelledError') {
                return;
            }
            console.error(error);
            if (errorName === 'ExportTooLargeError') {
                message.error((error instanceof Error ? error.message : '') || '导出内容过长，请精简内容或分段导出后重试');
            } else {
                message.error(toAppUserFriendlyError(error, '导出失败，请稍后重试'));
            }
        } finally {
            closeLoadingToast();
            exportConfirmDestroyRef.current = null;
            if (exportAbortControllerRef.current === abortController) {
                exportAbortControllerRef.current = null;
            }
            exportingRef.current = false;
            if (mountedRef.current) {
                setExporting(false);
                flushSync(() => {
                    setActiveExportPayload(null);
                });
            }
        }
    };

    const formatDurationText = (minutes: number) => {
        const d = formatDuration(minutes);
        return d.unit === 'h' ? `${d.value}h` : `${d.value}min`;
    };
    const formattedFocusTime = formatDurationText(stats.focusTime);
    const exportButtonText = useMemo(() => {
        if (!isCurrentWeek) return '导出图片';
        if (isEndOfWeek) return '导出本周';
        return '导出上周总结';
    }, [isCurrentWeek, isEndOfWeek]);
    const exportButtonTooltip = useMemo(() => {
        if (isFutureWeek) return futureWeekExportWarning;
        if (isCurrentWeek && !isEndOfWeek) return '本周尚未结束，默认导出已完成的上周总结';
        return exportButtonText;
    }, [exportButtonText, futureWeekExportWarning, isCurrentWeek, isEndOfWeek, isFutureWeek]);
    const weekTitle = isCurrentWeek ? '本周总结' : '该周总结';

    const handleContinueInAIAssistant = async () => {
        if (
            !onOpenAIAssistant
            || !dataRef.current
            || loadingRef.current
            || savingRef.current
            || exportingRef.current
            || launchingAiRef.current
        ) {
            return;
        }
        launchingAiRef.current = true;
        let launched = false;
        try {
            if (isDirty && !isReadOnly) {
                const saved = await handleSave();
                if (!saved || !mountedRef.current || !visibleRef.current) {
                    return;
                }
            }
            const latestContent = contentRef.current.trim();
            const latestPlanDocument = isReadOnly && currentViewReview?.nextWeekPlan?.trim()
                ? currentViewReview.nextWeekPlan.trim()
                : buildNextWeekPlanDocument(nextWeekTasks, nextWeekPlanNotesRef.current);
            const reviewSummary = latestContent
                ? `复盘正文已写 ${latestContent.length} 字`
                : '复盘正文暂为空';
            const planSummary = latestPlanDocument
                ? `下周计划已整理 ${nextWeekTasks.length} 项任务`
                : '下周计划暂为空';
            onOpenAIAssistant(buildAIAssistantLaunchRequest('weekly-review', {
                activeDate: startStr,
                contextSummary: `周回顾周期：${startStr} 至 ${endStr}；本周专注 ${formattedFocusTime}，任务完成率 ${stats.completionRate}%（${stats.completedTasks}/${stats.totalTasks}），习惯打卡 ${stats.habitCount} 次；${reviewSummary}；${planSummary}`,
                sourceState: {
                    weekStartDate: startStr,
                },
            }));
            onCancel();
            launched = true;
        } finally {
            if (!launched) {
                launchingAiRef.current = false;
            }
        }
    };

    const WeeklySummaryExportComponent = weeklySummaryExportComponentRef.current;
    const activeExportComponentProps = useMemo(() => {
        if (!activeExportPayload) return null;
        const {
            mediaPaths: _mediaPaths,
            effectiveEndDate: _effectiveEndDate,
            activeProjectCount: _activeProjectCount,
            ...exportProps
        } = activeExportPayload;
        return exportProps;
    }, [activeExportPayload]);

    return (
        <>
        <PaperModal
            open={visible}
            onBeforeClose={handleBeforeClose}
            onClose={onCancel}
            closeDisabled={saving || exporting}
            kind="form"
            size="wide"
            width={900}
            stackLevel={2}
            zIndex={1020}
            fixedFooter
            readonly={isReadOnly}
            className="calendar-paper-review-modal"
            dataTestId="weekly-review-paper-modal"
            closeLabel="关闭弹窗"
            destroyOnHidden
            title={(
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                    <DSGhostButton
                        size="sm"
                        iconOnly
                        icon="chevron-left"
                        aria-label="查看上一周"
                        disabled={saving || exporting}
                        onClick={() => navigateWeek(currentViewStart.subtract(1, 'week'))}
                    />
                    <span style={{ fontSize: 16, fontWeight: 600 }}>
                        {startStr} ~ {endStr}
                    </span>
                    {isCurrentWeek && <DSTag color="themed" size="sm">本周</DSTag>}
                    <DSGhostButton
                        size="sm"
                        iconOnly
                        icon="chevron-right"
                        aria-label="查看下一周"
                        onClick={() => navigateWeek(currentViewStart.add(1, 'week'))}
                        disabled={!canNavigateForward || saving || exporting}
                    />
                </div>
            )}
            footer={(
                <div className="calendar-paper-review-footer">
                    <Space>
                        {!isReadOnly && (
                            <DSButton intent="themed" mode="primary" icon="save" onClick={handleSave} loading={loading} disabled={loading || saving || exporting || !data}>
                                保存
                            </DSButton>
                        )}
                        <Tooltip
                            title={exportButtonTooltip}
                            classNames={{ root: CALENDAR_PAPER_FLOATING_PANEL_CLASS }}
                        >
                            <span>
                                <DSButton
                                    intent="solid"
                                    mode="outlined"
                                    data-testid="weekly-review-export-button"
                                    title={exportButtonTooltip}
                                    icon="download"
                                    loading={exporting}
                                    disabled={exporting || saving || loading || !data || isFutureWeek}
                                    onClick={handleExport}
                                >
                                    {exportButtonText}
                                </DSButton>
                            </span>
                        </Tooltip>
                    </Space>
                </div>
            )}
        >
            <div className="calendar-paper-review-layout">
                {/* Left: Content & Edit */}
                <div className="calendar-paper-review-layout__content" style={{ padding: 24, overflowY: 'auto', display: 'flex', flexDirection: 'column' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24, gap: 12, flexWrap: 'wrap' }}>
                        <div>
                            <Title level={3} style={{ margin: 0, color: 'var(--lm-ds-label-primary, var(--lm-paper-text))' }}>{weekTitle}</Title>
                            <Text style={{ color: 'var(--lm-ds-label-secondary, var(--lm-paper-text-secondary))' }}>{startStr} - {endStr}</Text>
                        </div>
                        {onOpenAIAssistant ? (
                            <DSButton
                                intent="solid"
                                mode="outlined"
                                size="sm"
                                icon="assistant"
                                data-testid="weekly-review-open-ai-button"
                                disabled={loading || saving || exporting || !data}
                                onClick={() => void handleContinueInAIAssistant()}
                            >
                                在 AI 助手中继续复盘
                            </DSButton>
                        ) : null}
                    </div>
                    {overlappingReviews.length > 0 ? (
                        <div
                            data-testid="weekly-review-overlap-notice"
                            role="status"
                            style={{
                                marginBottom: 16,
                                padding: '8px 12px',
                                borderRadius: 8,
                                border: '1px solid var(--lm-ds-border-separator)',
                                color: 'var(--lm-ds-label-secondary, var(--lm-paper-text-secondary))',
                                fontSize: 12,
                                lineHeight: 1.5,
                            }}
                        >
                            检测到与本周重叠的其他周期周回顾（
                            {overlappingReviews.map((review) => `${review.startDate} 至 ${review.endDate}`).join('、')}
                            ），可能由切换每周起始日产生；当前仍按 {startStr} 至 {endStr} 独立查看与保存。
                        </div>
                    ) : null}

                    <Tabs
                        animated={false}
                        defaultActiveKey="review"
                        items={[
                            {
                                key: 'review',
                                label: '本周复盘',
                                children: (
                                    <div style={{ minHeight: 0, display: 'flex', flexDirection: 'column' }}>
                                        <MarkdownEditor
                                            value={content}
                                            onChange={val => {
                                                if (isReadOnlyRef.current || loadingRef.current || savingRef.current || !dataRef.current) {
                                                    return;
                                                }
                                                syncContent(val || '');
                                            }}
                                            placeholder={isReadOnly ? "未填写复盘内容" : "记录本周的成就、反思与感悟..."}
                                            height={400}
                                            readOnly={isReadOnly || loading || saving || !data}
                                            collapsibleToolbar={true}
                                        />
                                    </div>
                                )
                            },
                            {
                                key: 'plan',
                                label: '下周计划',
                                children: (
                                    <div style={{ minHeight: 0, display: 'flex', flexDirection: 'column' }}>
                                        <div style={{ marginBottom: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                                            <Text style={{ color: 'var(--lm-ds-label-secondary, var(--lm-paper-text-secondary))' }}>
                                                下周 ({nextWeekStart.format('MM.DD')} - {nextWeekEnd.format('MM.DD')}) 的待办事项。
                                            </Text>
                                            {!isReadOnly && (
                                                <DSButton
                                                    intent="themed"
                                                    mode="primary"
                                                    icon="plus"
                                                    onClick={() => {
                                                        setEditingTask(null);
                                                        setIsTaskModalVisible(true);
                                                    }}
                                                >
                                                    新建下周任务
                                                </DSButton>
                                            )}
                                        </div>
                                        
                                        <div style={{ flex: 1, overflowY: 'auto', border: '1px solid var(--lm-ds-border-separator)', borderRadius: 8, padding: 8 }}>
                                            {isReadOnly ? (
                                                savedNextWeekTaskDrafts.length > 0 ? (
                                                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                                                        {savedNextWeekTaskDrafts.map((item) => (
                                                            <div
                                                                key={item.key}
                                                                style={{
                                                                    display: 'flex',
                                                                    alignItems: 'center',
                                                                    gap: 12,
                                                                    padding: '10px 12px',
                                                                    border: '1px solid var(--lm-ds-border-separator)',
                                                                    borderRadius: 8,
                                                                    background: 'var(--lm-ds-bg-secondary)',
                                                                }}
                                                            >
                                                                <div style={{ flex: 1, minWidth: 0 }}>
                                                                    <Text>{item.title}</Text>
                                                                    <div style={{ fontSize: 12, color: 'var(--lm-ds-label-tertiary)' }}>
                                                                        {item.dateLabel}
                                                                    </div>
                                                                </div>
                                                            </div>
                                                        ))}
                                                    </div>
                                                ) : (
                                                    <Text type="secondary">暂无下周计划</Text>
                                                )
                                            ) : nextWeekTasks.length > 0 ? (
                                                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                                                    {nextWeekTasks.map((item) => (
                                                        <div
                                                            key={item.id}
                                                            style={{
                                                                display: 'flex',
                                                                alignItems: 'center',
                                                                justifyContent: 'space-between',
                                                                gap: 12,
                                                                padding: '10px 12px',
                                                                border: '1px solid var(--lm-ds-border-separator)',
                                                                borderRadius: 8,
                                                                background: 'var(--lm-ds-bg-secondary)',
                                                            }}
                                                        >
                                                            <div style={{ display: 'flex', alignItems: 'center', flex: 1, minWidth: 0 }}>
                                                                <div style={{ marginRight: 8, display: 'inline-flex', alignItems: 'center' }}>
                                                                    <DSCheckbox
                                                                        checked={item.status === 'completed'}
                                                                        disabled={pendingTaskIds.has(item.id)}
                                                                        aria-label={`${item.status === 'completed' ? '标记未完成' : '标记已完成'}：${item.title}`}
                                                                        data-testid={`weekly-review-plan-toggle-${item.id}`}
                                                                        onChange={checked => void handleTaskStatusChange(item.id, checked)}
                                                                    />
                                                                </div>
                                                                <div style={{ flex: 1, minWidth: 0 }}>
                                                                    <button
                                                                        type="button"
                                                                        className={`calendar-paper-review-task-btn${item.status === 'completed' ? ' is-completed' : ''}`}
                                                                        onClick={() => setViewingTask(item)}
                                                                    >
                                                                        {item.title}
                                                                    </button>
                                                                    <div style={{ fontSize: 12, color: 'var(--lm-ds-label-tertiary)' }}>
                                                                        {(() => {
                                                                            const displayDate = item.startDate || item.planDate;
                                                                            if (!displayDate) return '未排期';
                                                                            const parsed = dayjs(displayDate);
                                                                            return parsed.isValid() ? `${displayDate} (${parsed.format('dddd')})` : displayDate;
                                                                        })()}
                                                                    </div>
                                                                </div>
                                                            </div>
                                                            <Space size={4}>
                                                                <DSGhostButton
                                                                    size="sm"
                                                                    iconOnly
                                                                    icon="edit"
                                                                    disabled={pendingTaskIds.has(item.id)}
                                                                    aria-label={`编辑 ${item.title}`}
                                                                    onClick={() => {
                                                                        setEditingTask(item);
                                                                        setIsTaskModalVisible(true);
                                                                    }}
                                                                />
                                                                <Popconfirm
                                                                    title={
                                                                        item.occurrenceMeta
                                                                            ? '跳过此次重复日程？'
                                                                            : item.dateMode === 'recurring'
                                                                                ? '删除整条重复规则？'
                                                                                : '确定删除此任务吗？'
                                                                    }
                                                                    description={
                                                                        item.occurrenceMeta
                                                                            ? '仅跳过本次日程，不影响整条重复规则。'
                                                                            : item.dateMode === 'recurring'
                                                                                ? '将删除该重复任务规则及相关未来日程。'
                                                                                : undefined
                                                                    }
                                                                    okText={
                                                                        item.occurrenceMeta
                                                                            ? '跳过此次'
                                                                            : item.dateMode === 'recurring'
                                                                                ? '删除规则'
                                                                                : '删除'
                                                                    }
                                                                    cancelText="取消"
                                                                    okButtonProps={{ danger: true, loading: pendingTaskIds.has(item.id), disabled: pendingTaskIds.has(item.id) }}
                                                                    onConfirm={() => handleTaskDelete(item.id)}
                                                                    classNames={{ root: CALENDAR_PAPER_FLOATING_PANEL_CLASS }}
                                                                >
                                                                    <DSGhostButton
                                                                        size="sm"
                                                                        iconOnly
                                                                        intent="danger"
                                                                        icon="trash"
                                                                        disabled={pendingTaskIds.has(item.id)}
                                                                        aria-label={`删除 ${item.title}`}
                                                                        data-testid={`weekly-review-plan-delete-${item.id}`}
                                                                    />
                                                                </Popconfirm>
                                                            </Space>
                                                        </div>
                                                    ))}
                                                </div>
                                            ) : (
                                                <Text type="secondary">暂无下周计划</Text>
                                            )}
                                        </div>
                                        <div style={{ marginTop: 16 }}>
                                            <Text style={{ display: 'block', marginBottom: 8, color: 'var(--lm-ds-label-secondary)' }}>
                                                补充说明不会生成任务，用于记录下周节奏、提醒或文字安排。
                                            </Text>
                                            <DSTextarea
                                                data-testid="weekly-review-plan-notes"
                                                value={nextWeekPlanNotes}
                                                onChange={(event) => {
                                                    if (isReadOnlyRef.current || loadingRef.current || savingRef.current || !dataRef.current) {
                                                        return;
                                                    }
                                                    syncNextWeekPlanNotes(event.target.value);
                                                }}
                                                placeholder="补充下周的文字安排、提醒或整体节奏..."
                                                rows={4}
                                                disabled={isReadOnly || loading || saving || !data}
                                            />
                                        </div>
                                    </div>
                                )
                            }
                        ]}
                    />
                </div>

                {/* Right: Preview / Export Area (Hidden from view but used for generation, or shown as sidebar) */}
                {/* Let's show it as a sidebar preview */}
                <div 
                    className="calendar-paper-review-layout__preview"
                    style={{ 
                        background: 'var(--lm-ds-bg-tertiary)', 
                        borderLeft: '1px solid var(--lm-ds-border-separator)', 
                        overflowY: 'auto',
                        padding: 24
                    }}
                >
                    <div style={{ background: 'var(--lm-ds-bg-secondary)', padding: 24, borderRadius: 16, boxShadow: 'var(--lm-ds-shadow-comp-md)' }}>
                        <div style={{ textAlign: 'center', marginBottom: 24 }}>
                            <div style={{ fontSize: 12, color: 'var(--lm-ds-label-tertiary)', letterSpacing: 2, marginBottom: 4 }}>周度回顾</div>
                            <Title level={4} style={{ margin: 0, color: 'var(--lm-ds-label-primary)' }}>{weekTitle}</Title>
                            <Text style={{ color: 'var(--lm-ds-label-secondary)', fontSize: 12 }}>
                                {currentViewStart.format('YYYY.MM.DD')} - {currentViewStart.add(6, 'day').format('MM.DD')}
                                {stats.elapsedDays !== undefined ? `（已过 ${stats.elapsedDays}/7 天）` : ''}
                            </Text>
                            {stats.isUsingSnapshot ? (
                                <div data-testid="weekly-review-snapshot-source" style={{ marginTop: 4, fontSize: 11, color: 'var(--lm-ds-label-tertiary)' }}>
                                    统计来自历史保存快照
                                </div>
                            ) : null}
                        </div>

                        <Row gutter={[12, 12]} style={{ marginBottom: 24 }}>
                            <Col span={12}>
                                <div style={{ background: 'var(--lm-ds-bg-tertiary)', padding: 12, borderRadius: 8, textAlign: 'center' }}>
                                    <FigmaIcon name="clock-circle" size={20} style={{ color: 'var(--lm-ds-success-base)', marginBottom: 8 }} />
                                    <div style={{ fontSize: 20, fontWeight: 'bold', color: 'var(--lm-ds-label-primary)' }}>
                                        {formattedFocusTime}
                                    </div>
                                    <div style={{ fontSize: 10, color: 'var(--lm-ds-label-tertiary)' }}>专注时长</div>
                                </div>
                            </Col>
                            <Col span={12}>
                                <div style={{ background: 'var(--lm-ds-bg-tertiary)', padding: 12, borderRadius: 8, textAlign: 'center' }}>
                                    <FigmaIcon name="check-circle" size={20} style={{ color: 'var(--lm-ds-success-base)', marginBottom: 8 }} />
                                    <div style={{ fontSize: 20, fontWeight: 'bold', color: 'var(--lm-ds-label-primary)' }}>
                                        {stats.completionRate}%
                                    </div>
                                    <div style={{ fontSize: 10, color: 'var(--lm-ds-label-tertiary)' }}>任务完成率</div>
                                </div>
                            </Col>
                            <Col span={24}>
                                <div style={{ background: 'var(--lm-ds-bg-tertiary)', padding: 12, borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 12 }}>
                                    <FigmaIcon name="fire" size={20} style={{ color: 'var(--lm-ds-warning-base)' }} />
                                    <div>
                                        <div style={{ fontSize: 16, fontWeight: 'bold', color: 'var(--lm-ds-label-primary)' }}>{stats.habitCount} 次</div>
                                        <div style={{ fontSize: 10, color: 'var(--lm-ds-label-tertiary)' }}>习惯打卡</div>
                                    </div>
                                </div>
                            </Col>
                        </Row>

                        <Divider dashed style={{ borderColor: 'var(--lm-ds-border-separator)' }} />

                        <div style={{ marginBottom: 24 }}>
                            <div style={{ fontSize: 14, fontWeight: 'bold', marginBottom: 12, color: 'var(--lm-ds-label-primary)', display: 'flex', alignItems: 'center' }}>
                                <span style={{ width: 4, height: 16, background: 'var(--lm-ds-success-base)', borderRadius: 2, marginRight: 8 }}></span>
                                复盘记录
                            </div>
                            <div className="markdown-body" style={{ fontSize: 13, color: 'var(--lm-ds-label-secondary)', lineHeight: 1.6 }}>
                                {content.trim() ? (
                                    <ExportMarkdownContent
                                        markdown={content}
                                        palette={previewPalette}
                                        compact
                                        useInlinePaletteVars
                                    />
                                ) : (
                                    <Text type="secondary" italic>暂无内容</Text>
                                )}
                            </div>
                        </div>

                        {previewNextWeekPlanDocument && (
                            <div style={{ marginBottom: 24 }}>
                                <div style={{ fontSize: 14, fontWeight: 'bold', marginBottom: 12, color: 'var(--lm-ds-label-primary)', display: 'flex', alignItems: 'center' }}>
                                    <span style={{ width: 4, height: 16, background: 'var(--lm-ds-success-base)', borderRadius: 2, marginRight: 8 }}></span>
                                    下周计划
                                </div>
                                <div style={{ fontSize: 13, color: 'var(--lm-ds-label-secondary)', display: 'flex', flexDirection: 'column', gap: 6 }}>
                                    {previewNextWeekPlanDocument.split(/\r?\n/).map((line, i) => {
                                        const trimmed = line.trim();
                                        if (!trimmed) return null;
                                        const taskMatch = NEXT_WEEK_TASK_LINE_CAPTURE_REGEX.exec(trimmed);
                                        if (taskMatch) {
                                            return (
                                                <div key={i} style={{ display: 'flex', alignItems: 'flex-start', gap: 6 }}>
                                                    <span style={{ color: 'var(--lm-ds-label-tertiary)', flexShrink: 0 }}>•</span>
                                                    <span style={{ fontVariantNumeric: 'tabular-nums', color: 'var(--lm-ds-label-tertiary)', flexShrink: 0 }}>
                                                        [{taskMatch[1]}]
                                                    </span>
                                                    <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{taskMatch[2]}</span>
                                                </div>
                                            );
                                        }
                                        if (trimmed === NEXT_WEEK_PLAN_NOTES_HEADER) {
                                            return (
                                                <div key={i} style={{ fontWeight: 600, color: 'var(--lm-ds-label-primary)', marginTop: 4 }}>
                                                    {trimmed}
                                                </div>
                                            );
                                        }
                                        return (
                                            <div key={i} style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>
                                                {line}
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        )}

                        {weeklyProjects.length > 0 && (
                            <div style={{ marginBottom: 24 }}>
                                <div style={{ fontSize: 14, fontWeight: 'bold', marginBottom: 12, color: 'var(--lm-ds-label-primary)', display: 'flex', alignItems: 'center' }}>
                                    <span style={{ width: 4, height: 16, background: 'var(--lm-ds-info-base)', borderRadius: 2, marginRight: 8 }}></span>
                                    本周相关项目
                                </div>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                                    {weeklyProjects.map((task) => {
                                        const logicalTodayStr = logicalToday.format('YYYY-MM-DD');
                                        const effectiveProjectEnd = endStr > logicalTodayStr ? logicalTodayStr : endStr;
                                        const projectStatus = getProjectStatus(task, effectiveProjectEnd, resolvedDayStartHour);
                                        const statusMeta = PROJECT_STATUS_META[projectStatus];
                                        const kindMeta = PROJECT_KIND_META[getProjectKind(task)];
                                        return (
                                            <div key={task.id} style={{ padding: 12, background: 'var(--lm-ds-bg-tertiary)', borderRadius: 10 }}>
                                                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--lm-ds-label-primary)', marginBottom: 6 }}>
                                                    {task.title}
                                                </div>
                                                <Space size={[6, 6]} wrap>
                                                    <span style={{ fontSize: 12, color: 'var(--lm-ds-label-secondary)' }}>{kindMeta.label}</span>
                                                    <span style={{ fontSize: 12, color: 'var(--lm-ds-theme-on-bg)' }}>{statusMeta.label}</span>
                                                    {task.startDate && (
                                                        <span style={{ fontSize: 12, color: 'var(--lm-ds-label-tertiary)' }}>
                                                            {task.startDate}{task.endDate ? ` ~ ${task.endDate}` : ''}
                                                        </span>
                                                    )}
                                                </Space>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        )}

                        <div style={{ textAlign: 'center', marginTop: 32 }}>
                            <Space align="center" size={8}>
                                <img src={appIconUrl} alt="Logo" width={20} height={20} style={{ borderRadius: 4 }} />
                                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--lm-ds-label-primary)' }}>{APP_BRAND_NAME}</span>
                            </Space>
                        </div>
                    </div>
                </div>
            </div>

            {isTaskModalVisible ? (
                <Suspense fallback={dialogFallback}>
                    <TaskEditModal
                        visible={isTaskModalVisible}
                        task={editingTask}
                        onCancel={() => {
                            setIsTaskModalVisible(false);
                            setEditingTask(null);
                        }}
                        onSuccess={() => {
                            setIsTaskModalVisible(false);
                            setEditingTask(null);
                            loadData({ preserveDraft: true }); // Refresh tasks without resetting unsaved review text
                        }}
                        initialDate={nextWeekStart.format('YYYY-MM-DD')}
                    />
                </Suspense>
            ) : null}

            {viewingTask ? (
                isProjectTask(viewingTask) ? (
                    <Suspense fallback={dialogFallback}>
                        <ProgressTaskInfoModal
                            open={!!viewingTask}
                            task={viewingTask}
                            todayDate={logicalToday.format('YYYY-MM-DD')}
                            dayStartHour={resolvedDayStartHour}
                            onClose={() => setViewingTask(null)}
                            onEdit={(t) => {
                                setViewingTask(null);
                                setEditingTask(t);
                                setIsTaskModalVisible(true);
                            }}
                            onChanged={() => {
                                loadData({ preserveDraft: true });
                            }}
                        />
                    </Suspense>
                ) : (
                    <Suspense fallback={dialogFallback}>
                        <TaskInfoModal
                            open={!!viewingTask}
                            task={viewingTask}
                            todayDate={logicalToday.format('YYYY-MM-DD')}
                            onClose={() => setViewingTask(null)}
                            onEdit={(t) => {
                                setViewingTask(null);
                                setEditingTask(t);
                                setIsTaskModalVisible(true);
                            }}
                            onChanged={() => {
                                loadData({ preserveDraft: true });
                            }}
                        />
                    </Suspense>
                )
            ) : null}
        </PaperModal>

        {activeExportComponentProps && WeeklySummaryExportComponent && (
            <div
                data-export-capture-host="true"
                style={{ position: 'fixed', top: 0, left: -9999, zIndex: -1, width: 1080 }}
            >
                <div ref={exportRef}>
                    <WeeklySummaryExportComponent
                        {...activeExportComponentProps}
                        theme={currentTheme}
                        colorMode={resolvedColorMode}
                    />
                </div>
            </div>
        )}
        </>
    );
};


export default WeeklyReviewModal;
