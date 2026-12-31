// src/pages/Calendar/components/WeeklyReviewModal.tsx
import React, { Suspense, lazy, useCallback, useState, useEffect, useRef, useMemo } from 'react';
import { Typography, Space, Row, Col, Tabs, Divider, Tooltip, Popconfirm, App } from 'antd';
import { flushSync } from 'react-dom';
import dayjs from 'dayjs';
import { getDB, DB_UPDATED_EVENT } from '../../../services/db';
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
import type { AIAssistantLaunchRequest } from '../../../types/ai';
import type { DBData, WeeklyReview, Task } from '../../../types';
import { getWeeklyProjectCollections } from '../../../services/projectCollections';
import { getProjectKind, getProjectStatus, isProjectTask, PROJECT_KIND_META, PROJECT_STATUS_META, resolveProjectStartDate } from '../../../services/projectRules';
import { resolveTaskProgressMetrics } from '../../../services/taskProgressMetrics';
import { buildNonProjectTaskRangeSummary, getTaskDateRangeViews } from '../../../services/recurringTaskRangeSummary';
import MarkdownEditor from '../../../components/MarkdownEditor';
import { PaperModal } from '../../../components/paper/Paper';
import { DSButton, DSCheckbox, DSGhostButton, DSTag, DSTextarea, FigmaIcon } from '../../../components/design-system';
import { ExportMarkdownContent } from '../../../components/summary-export/ExportMarkdownContent';
import { getExportPalette } from '../../../components/summary-export/exportThemeTokens';
import { formatDuration, formatWeekday } from '../../../utils/timeUtils';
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
import {
    calculateSleepTrendMetricsFromRecords,
    dedupeSleepRecordsByDate,
    dedupeWaterRecordsByDate,
    hasMainNightSleepRecord,
    isNapOnlySleepRecord,
    resolveNetSleepDurationMinutes,
} from '../../../services/wellnessTrends';
import { buildActiveHabitRecordMap, buildHabitRangeStats } from '../../Statistics/statisticsMetrics';
import { isHabitDueOnDate } from '../../../utils/habitSchedule';
import {
    computeTaskCompletionStats,
    sumSafeNonNegative,
    sumSafePositive,
    toSafeFiniteNonNegative,
    toSafePositiveNumber,
} from '../../../utils/numberSanitize';
import { isActiveFocusLog, isActiveHabit, isActiveHabitRecord, isActiveSyncEntity } from '../../../utils/syncFilters';
import { resolveWeeklyReflectionExportSummary } from '../../../utils/weeklyReflectionExport';
import { toAppUserFriendlyError } from '../../../shared/userFacingErrors';
const CALENDAR_PAPER_FLOATING_PANEL_CLASS = 'paper-floating calendar-paper-floating-panel';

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

const resolveWeeklySnapshotFallback = (params: {
    allowSnapshot: boolean;
    snapshot: WeeklyReview['statsSnapshot'] | undefined;
    liveFocusMinutes: number;
    hasLiveFocus: boolean;
    completedTasks: number;
    activeTaskTotal: number;
    completionRate: number;
}) => {
    const {
        allowSnapshot,
        snapshot,
        liveFocusMinutes,
        hasLiveFocus,
        completedTasks,
        activeTaskTotal,
        completionRate,
    } = params;
    const effectiveSnapshot = allowSnapshot ? snapshot : undefined;
    const hasLiveTasks = activeTaskTotal > 0;
    const isUsingFocusSnapshot = Boolean(
        effectiveSnapshot && !hasLiveFocus && effectiveSnapshot.totalFocusMinutes > 0,
    );
    const isUsingTaskSnapshot = Boolean(
        effectiveSnapshot
        && !hasLiveTasks
        && (effectiveSnapshot.completedTasks > 0 || effectiveSnapshot.completionRate > 0),
    );
    const resolvedFocusTime = isUsingFocusSnapshot
        ? effectiveSnapshot!.totalFocusMinutes
        : liveFocusMinutes;
    const resolvedCompletedTasks = isUsingTaskSnapshot
        ? effectiveSnapshot!.completedTasks
        : completedTasks;
    const resolvedCompletionRate = isUsingTaskSnapshot
        ? effectiveSnapshot!.completionRate
        : completionRate;
    const completionDetail = isUsingTaskSnapshot
        ? (resolvedCompletedTasks > 0 ? `完成 ${resolvedCompletedTasks} 项（历史快照）` : '来自历史快照')
        : `${resolvedCompletedTasks}/${activeTaskTotal} 项`;
    return {
        resolvedFocusTime,
        resolvedCompletedTasks,
        resolvedCompletionRate,
        completionDetail,
        isUsingSnapshot: isUsingFocusSnapshot || isUsingTaskSnapshot,
    };
};

const NEXT_WEEK_PLAN_NOTES_HEADER = '补充说明：';
const NEXT_WEEK_NOTES_HEADER_LINE_REGEX = /^补充说明：[ \t]*(?:\r?\n|$)/m;
const NEXT_WEEK_TASK_LINE_REGEX = /^-\s\[(?:\d{2}-\d{2}|待定)\]\s+/;
const NEXT_WEEK_TASK_LINE_CAPTURE_REGEX = /^-\s\[(\d{2}-\d{2}|待定)\]\s+(.+)$/;

const findNotesHeaderRange = (raw: string): { start: number; end: number } | null => {
    const match = NEXT_WEEK_NOTES_HEADER_LINE_REGEX.exec(raw);
    if (!match || match.index === undefined) {
        return null;
    }
    return { start: match.index, end: match.index + match[0].length };
};

interface SavedNextWeekTaskDraft {
    key: string;
    dateLabel: string;
    title: string;
}

const buildNextWeekTaskDraft = (tasks: Task[]): string =>
    tasks
        .map((task) => {
            const taskDate = task.startDate || task.planDate;
            const parsed = taskDate ? dayjs(taskDate) : dayjs(NaN);
            const label = parsed.isValid() ? parsed.format('MM-DD') : '待定';
            return `- [${label}] ${task.title}`;
        })
        .join('\n');

const parseNextWeekPlanNotes = (value?: string): string => {
    const raw = value?.trim() ?? '';
    if (!raw) {
        return '';
    }

    const headerRange = findNotesHeaderRange(raw);
    if (headerRange) {
        return raw.slice(headerRange.end).trim();
    }

    const lines = raw.split(/\r?\n/);
    const hasTaskLines = lines.some((line) => NEXT_WEEK_TASK_LINE_REGEX.test(line.trim()));
    if (!hasTaskLines) {
        return raw;
    }

    return lines
        .filter((line) => !NEXT_WEEK_TASK_LINE_REGEX.test(line.trim()))
        .join('\n')
        .trim();
};

const buildNextWeekPlanDocument = (tasks: Task[], notes: string): string => {
    const taskDraft = buildNextWeekTaskDraft(tasks);
    const trimmedNotes = notes.trim();

    if (taskDraft && trimmedNotes) {
        return `${taskDraft}\n\n${NEXT_WEEK_PLAN_NOTES_HEADER}\n${trimmedNotes}`;
    }

    if (taskDraft) {
        return taskDraft;
    }

    if (trimmedNotes) {
        return `${NEXT_WEEK_PLAN_NOTES_HEADER}\n${trimmedNotes}`;
    }

    return '';
};

const parseNextWeekPlanTaskDrafts = (value?: string): SavedNextWeekTaskDraft[] => {
    const raw = value?.trim() ?? '';
    if (!raw) {
        return [];
    }

    const headerRange = findNotesHeaderRange(raw);
    const taskSection = headerRange ? raw.slice(0, headerRange.start) : raw;

    return taskSection
        .split(/\r?\n/)
        .map((line, index) => {
            const match = line.trim().match(NEXT_WEEK_TASK_LINE_CAPTURE_REGEX);
            if (!match) {
                return null;
            }

            const title = match[2].trim();
            return {
                key: `${index}-${match[1]}-${title}`,
                dateLabel: match[1],
                title,
            } satisfies SavedNextWeekTaskDraft;
        })
        .filter((item): item is SavedNextWeekTaskDraft => !!item);
};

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
    const [activeExportMode, setActiveExportMode] = useState<'current' | 'last-week' | null>(null);
    const [exporting, setExporting] = useState(false);
    const [pendingTaskIds, setPendingTaskIds] = useState<Set<string>>(() => new Set());
    const contentRef = useRef('');
    const reviewIdRef = useRef<string | null>(null);
    const initialContentRef = useRef('');
    const nextWeekPlanNotesRef = useRef('');
    const initialNextWeekPlanNotesRef = useRef('');
    const loadingRef = useRef(false);
    const savingRef = useRef(false);
    const exportingRef = useRef(false);
    const launchingAiRef = useRef(false);
    const mountedRef = useRef(true);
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
    const isCurrentWeek = currentViewStart.isSame(realCurrentWeekStart, 'day');
    const isEndOfWeek = logicalToday.isSame(realCurrentWeekEnd, 'day');
    const canNavigateForward =
        currentViewStart.isBefore(realCurrentWeekStart, 'day')
        || currentViewStart.isBefore(startDate, 'day');
    const weeklyProjects = useMemo(
        () => (data ? getWeeklyProjectCollections(data.tasks || [], startStr, endStr, resolvedDayStartHour) : []),
        [data, endStr, resolvedDayStartHour, startStr],
    );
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
            if (!visible || savingRef.current || (detail?.key && detail.key !== 'weeklyReviews' && detail.key !== 'all')) {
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

    const stats = useMemo(() => {
        if (!data) return { 
            focusTime: 0, 
            completedTasks: 0, 
            completionRate: 0,
            completionDetail: '0/0 项',
            habitCount: 0,
            totalTasks: 0,
            avgFocus: 0,
            elapsedDays: undefined as number | undefined,
            dailyFocus: [],
            tagDistribution: [],
            habits: [],
            isUsingSnapshot: false,
        };

        // Q6（LM-022）：未结束周剔除未来日期，日均除以截至今天的已过天数（不再硬除以 7）
        const logicalTodayStr = logicalToday.format('YYYY-MM-DD');
        const effectiveEndStr = endStr > logicalTodayStr ? logicalTodayStr : endStr;
        const hasElapsedDates = effectiveEndStr >= startStr;

        // 1. Focus Time
        const weekLogs = hasElapsedDates
            ? data.focusLogs.filter(
                (l) => l.date >= startStr && l.date <= effectiveEndStr && isActiveFocusLog(l) && toSafePositiveNumber(l.duration) > 0,
            )
            : [];
        const focusTime = sumSafePositive(weekLogs.map((l) => l.duration));

        // Daily Focus Breakdown
        const dailyFocus = [];
        const elapsedDates: string[] = [];
        let curr = currentViewStart.clone();
        const viewEnd = currentViewStart.add(6, 'day');
        while (curr.isBefore(viewEnd) || curr.isSame(viewEnd, 'day')) {
            const dateStr = curr.format('YYYY-MM-DD');
            if (hasElapsedDates && dateStr <= effectiveEndStr) {
                elapsedDates.push(dateStr);
            }
            const dayLogs = dateStr <= effectiveEndStr ? weekLogs.filter(l => l.date === dateStr) : [];
            const duration = sumSafePositive(dayLogs.map((l) => l.duration));
            dailyFocus.push({
                date: dateStr,
                value: duration,
                label: formatWeekday(curr) // Using util to get Mon/Tue/etc.
            });
            curr = curr.add(1, 'day');
        }
        const elapsedDaysCount = elapsedDates.length;
        const partialElapsedDays = elapsedDaysCount < 7 ? elapsedDaysCount : undefined;

        // Tag Distribution
        const tagMap = new Map<string, number>();
        weekLogs.forEach(log => {
            const tag = log.tag?.trim() || '无标签';
            tagMap.set(tag, (tagMap.get(tag) || 0) + toSafePositiveNumber(log.duration));
        });
        const tagDistribution = Array.from(tagMap.entries())
            .map(([name, value]) => ({ name, value }))
            .sort((a, b) => b.value - a.value);

        // 2. Tasks
        const weekTaskSummary = hasElapsedDates
            ? buildNonProjectTaskRangeSummary(data, {
                startDate: startStr,
                endDate: effectiveEndStr,
                startOfWeek: resolvedStartOfWeek,
            })
            : { tasks: [], total: 0, completed: 0, skipped: 0 };
        const taskStats = computeTaskCompletionStats(weekTaskSummary);
        const completedTasks = taskStats.completed;
        const totalTasks = taskStats.activeTotal;
        const completionRate = taskStats.completionRate;

        // 3. Habits
        const activeHabits = data.habits.filter(isActiveHabit);
        const activeHabitRecords = data.habitRecords.filter(isActiveHabitRecord);
        const activeHabitRecordMap = buildActiveHabitRecordMap(activeHabitRecords);
        const weekDates = dailyFocus.map((d) => d.date);
        const habitRangeStats = buildHabitRangeStats(
            activeHabits,
            activeHabitRecords,
            elapsedDates,
            resolvedDayStartHour,
        );
        const habitCount = habitRangeStats.checkinCount;

        // 4. Sleep Stats
        const dedupedSleepRecords = hasElapsedDates
            ? dedupeSleepRecordsByDate(
                (data.sleepRecords || []).filter(
                    (r) => r.date >= startStr && r.date <= effectiveEndStr && isActiveSyncEntity(r),
                ),
            )
            : [];
        const mainNightSleepRecords = dedupedSleepRecords.filter(
            (r) => !isNapOnlySleepRecord(r) && hasMainNightSleepRecord(r) && resolveNetSleepDurationMinutes(r) > 0,
        );
        const sleepMetrics = calculateSleepTrendMetricsFromRecords(mainNightSleepRecords);
        const totalSleepRecords = sleepMetrics.recordedNights;
        const avgDuration = sleepMetrics.averageDurationMinutes !== null
            ? Math.round(sleepMetrics.averageDurationMinutes)
            : 0;
        const avgQuality = sleepMetrics.averageQuality ?? 0;

        // Detailed Habit Stats
        const activeHabitById = new Map(activeHabits.map((h) => [h.id, h]));
        const habits = habitRangeStats.perHabit
            .map((stat) => {
                const h = activeHabitById.get(stat.habitId)!;
                return {
                    id: h.id,
                    title: h.title,
                    completedDays: stat.completedDays,
                    dueDays: stat.dueDays,
                    goal: h.goal,
                    unit: h.unit,
                    color: h.color,
                    dailyChecks: weekDates.map((d) => {
                        const hasRecord = Boolean(activeHabitRecordMap.get(`${h.id}\u0000${d}`));
                        return (
                            d <= effectiveEndStr
                            && isHabitDueOnDate(h, d, resolvedDayStartHour, { respectCreatedAt: true, hasRecord })
                            && Boolean(activeHabitRecordMap.get(`${h.id}\u0000${d}`)?.completed)
                        );
                    }),
                };
            })
            .sort((a, b) => b.completedDays - a.completedDays); // Sort by most active

        // 5. Diet Stats
        const weekMeals = hasElapsedDates
            ? (data.dietRecords || []).filter(
                (r) => r.date >= startStr && r.date <= effectiveEndStr && isActiveSyncEntity(r),
            )
            : [];
        const weekWater = hasElapsedDates
            ? dedupeWaterRecordsByDate(
                (data.waterRecords || []).filter(
                    (r) => r.date >= startStr && r.date <= effectiveEndStr && isActiveSyncEntity(r),
                ),
            )
            : [];
        const totalWater = sumSafeNonNegative(weekWater.map((r) => r.amount));
        const totalCost = Math.round(weekMeals.reduce((acc, cur) => acc + toSafeFiniteNonNegative(cur.cost), 0) * 100) / 100;
        const validBaseMeals = weekMeals.filter((r) =>
            r.tags?.some((tag) => ['canteen', 'takeout', 'homemade', 'restaurant'].includes(tag)),
        );
        const takeoutCount = validBaseMeals.filter((r) => r.tags?.includes('takeout')).length;
        const dietStats = weekMeals.length > 0 || totalWater > 0
            ? {
                totalWater,
                avgWater: elapsedDaysCount > 0 ? Math.round(totalWater / elapsedDaysCount) : 0,
                totalMeals: weekMeals.length,
                takeoutRate: validBaseMeals.length > 0 ? Math.round((takeoutCount / validBaseMeals.length) * 100) : 0,
                totalCost,
            }
            : undefined;

        const snapshotResolved = resolveWeeklySnapshotFallback({
            allowSnapshot: isReadOnly,
            snapshot: currentViewReview?.statsSnapshot,
            liveFocusMinutes: focusTime,
            hasLiveFocus: weekLogs.length > 0,
            completedTasks,
            activeTaskTotal: totalTasks,
            completionRate,
        });

        return { 
            focusTime: snapshotResolved.resolvedFocusTime, 
            completedTasks: snapshotResolved.resolvedCompletedTasks, 
            completionRate: snapshotResolved.resolvedCompletionRate,
            completionDetail: snapshotResolved.completionDetail,
            habitCount, 
            totalTasks,
            avgFocus: elapsedDaysCount > 0 ? Math.round(snapshotResolved.resolvedFocusTime / elapsedDaysCount) : 0,
            elapsedDays: partialElapsedDays,
            dailyFocus,
            tagDistribution,
            habits,
            isUsingSnapshot: snapshotResolved.isUsingSnapshot,
            sleepStats: {
                avgDuration,
                avgQuality,
                totalRecords: totalSleepRecords
            },
            dietStats,
        };
    }, [currentViewReview, currentViewStart, data, endStr, isReadOnly, logicalToday, resolvedDayStartHour, resolvedStartOfWeek, startStr]);

    // Next Week Tasks Logic
    const nextWeekStart = currentViewStart.add(1, 'week'); // Following week Monday
    const nextWeekEnd = nextWeekStart.add(6, 'day'); // Following week Sunday

    const nextWeekTasks = useMemo(() => {
        if (!data?.tasks) return [];
        const nextStartStr = nextWeekStart.format('YYYY-MM-DD');
        const nextEndStr = nextWeekEnd.format('YYYY-MM-DD');
        return getTaskDateRangeViews(data, {
            startDate: nextStartStr,
            endDate: nextEndStr,
            startOfWeek: resolvedStartOfWeek,
        }).filter((task) => {
            if (task.deletedAt) return false;
            if (isProjectTask(task)) {
                const status = getProjectStatus(task, nextEndStr, resolvedDayStartHour);
                if (status === 'paused') return false;
            }
            return true;
        }).sort((a, b) => {
            const dateA = a.startDate || a.planDate || '';
            const dateB = b.startDate || b.planDate || '';
            if (dateA !== dateB) return dateA.localeCompare(dateB);
            const completedA = a.status === 'completed' ? 1 : 0;
            const completedB = b.status === 'completed' ? 1 : 0;
            return completedA - completedB;
        });
    }, [data, nextWeekEnd, nextWeekStart, resolvedDayStartHour, resolvedStartOfWeek]);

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
            if (mountedRef.current) {
                setSaving(false);
                setLoading(false);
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

    // Last Week Data for Export (only relevant when viewing system current week before end of week)
    const lastWeekExportData = useMemo(() => {
        if (!data || !isCurrentWeek) return null;
        
        const lastWeekStart = currentViewStart.subtract(1, 'week');
        const lastWeekEnd = lastWeekStart.add(6, 'day');
        const lastWeekStartStr = lastWeekStart.format('YYYY-MM-DD');
        const lastWeekEndStr = lastWeekEnd.format('YYYY-MM-DD');
        
        // 1. Focus Stats
        const logs = data.focusLogs.filter(
            (l) => l.date >= lastWeekStartStr && l.date <= lastWeekEndStr && isActiveFocusLog(l) && toSafePositiveNumber(l.duration) > 0,
        );
        const focusTime = sumSafePositive(logs.map((l) => l.duration));
        
        // Daily Focus
        const dailyFocus = [];
        let curr = lastWeekStart.clone();
        while (curr.isBefore(lastWeekEnd) || curr.isSame(lastWeekEnd, 'day')) {
            const dStr = curr.format('YYYY-MM-DD');
            const dLogs = logs.filter(l => l.date === dStr);
            const val = sumSafePositive(dLogs.map((l) => l.duration));
            dailyFocus.push({ date: dStr, value: val, label: formatWeekday(curr) });
            curr = curr.add(1, 'day');
        }
        
        // Tag Distribution
        const tagMap = new Map<string, number>();
        logs.forEach(log => {
            const tag = log.tag?.trim() || '无标签';
            tagMap.set(tag, (tagMap.get(tag) || 0) + toSafePositiveNumber(log.duration));
        });
        const tagDistribution = Array.from(tagMap.entries())
            .map(([name, value]) => ({ name, value }))
            .sort((a, b) => b.value - a.value);
            
        // Tasks
        const taskSummary = buildNonProjectTaskRangeSummary(data, {
            startDate: lastWeekStartStr,
            endDate: lastWeekEndStr,
            startOfWeek: resolvedStartOfWeek,
        });
        const taskStats = computeTaskCompletionStats(taskSummary);
        const completedTasks = taskStats.completed;
        const activeTaskTotal = taskStats.activeTotal;
        const completionRate = taskStats.completionRate;
        
        // Habits
        const activeHabits = data.habits.filter(isActiveHabit);
        const activeHabitRecords = data.habitRecords.filter(isActiveHabitRecord);
        const activeHabitRecordMap = buildActiveHabitRecordMap(activeHabitRecords);
        const lastWeekDates = dailyFocus.map((d) => d.date);
        const habitRangeStats = buildHabitRangeStats(
            activeHabits,
            activeHabitRecords,
            lastWeekDates,
            resolvedDayStartHour,
        );
        const activeHabitById = new Map(activeHabits.map((h) => [h.id, h]));
        const habits = habitRangeStats.perHabit.map((stat) => {
            const h = activeHabitById.get(stat.habitId)!;
            return {
                id: h.id,
                title: h.title,
                completedDays: stat.completedDays,
                dueDays: stat.dueDays,
                goal: h.goal,
                unit: h.unit,
                color: h.color,
                dailyChecks: lastWeekDates.map((d) => {
                    const hasRecord = Boolean(activeHabitRecordMap.get(`${h.id}\u0000${d}`));
                    return (
                        isHabitDueOnDate(h, d, resolvedDayStartHour, { respectCreatedAt: true, hasRecord })
                        && Boolean(activeHabitRecordMap.get(`${h.id}\u0000${d}`)?.completed)
                    );
                }),
            };
        }).sort((a, b) => b.completedDays - a.completedDays);

        // Sleep (deduped by date, main-night net sleep only)
        const sleepRecords = dedupeSleepRecordsByDate(
            (data.sleepRecords || []).filter(
                (r) => r.date >= lastWeekStartStr && r.date <= lastWeekEndStr && isActiveSyncEntity(r),
            ),
        );
        const mainNightSleepRecords = sleepRecords.filter(
            (r) => !isNapOnlySleepRecord(r) && hasMainNightSleepRecord(r) && resolveNetSleepDurationMinutes(r) > 0,
        );
        const sleepMetrics = calculateSleepTrendMetricsFromRecords(mainNightSleepRecords);
        const avgSleepDuration = sleepMetrics.averageDurationMinutes !== null
            ? Math.round(sleepMetrics.averageDurationMinutes)
            : 0;
        const avgSleepQuality = sleepMetrics.averageQuality ?? 0;
        const totalSleepRecords = sleepMetrics.recordedNights;

        // Diet
        const lastWeekMeals = (data.dietRecords || []).filter(
            (r) => r.date >= lastWeekStartStr && r.date <= lastWeekEndStr && isActiveSyncEntity(r),
        );
        const lastWeekWater = dedupeWaterRecordsByDate(
            (data.waterRecords || []).filter(
                (r) => r.date >= lastWeekStartStr && r.date <= lastWeekEndStr && isActiveSyncEntity(r),
            ),
        );
        const totalWater = sumSafeNonNegative(lastWeekWater.map((r) => r.amount));
        const totalCost = Math.round(lastWeekMeals.reduce((acc, cur) => acc + toSafeFiniteNonNegative(cur.cost), 0) * 100) / 100;
        const validBaseMeals = lastWeekMeals.filter((r) =>
            r.tags?.some((tag) => ['canteen', 'takeout', 'homemade', 'restaurant'].includes(tag)),
        );
        const takeoutCount = validBaseMeals.filter((r) => r.tags?.includes('takeout')).length;
        const dietStats = lastWeekMeals.length > 0 || totalWater > 0
            ? {
                totalWater,
                avgWater: Math.round(totalWater / 7),
                totalMeals: lastWeekMeals.length,
                takeoutRate: validBaseMeals.length > 0 ? Math.round((takeoutCount / validBaseMeals.length) * 100) : 0,
                totalCost,
            }
            : undefined;
            
        // Content
        const review = findActiveWeeklyReview(data.weeklyReviews, lastWeekStartStr, lastWeekEndStr);
        const reviewContent = review?.content || '';
        const nextWeekPlanStr = review?.nextWeekPlan || ''; // Or regenerate? Usually use saved one.
        // LM-021: 与 stats 共用只读快照回退条件与 completionDetail，消除“80% 配 0/0 项”
        const isLastWeekReadOnly = lastWeekEnd.isBefore(
            startDate.isBefore(realCurrentWeekStart, 'day') ? startDate : realCurrentWeekStart,
            'day',
        );
        const lastWeekSnapshot = resolveWeeklySnapshotFallback({
            allowSnapshot: isLastWeekReadOnly,
            snapshot: review?.statsSnapshot,
            liveFocusMinutes: focusTime,
            hasLiveFocus: logs.length > 0,
            completedTasks,
            activeTaskTotal,
            completionRate,
        });
        
        return {
            startDate: lastWeekStartStr,
            endDate: lastWeekEndStr,
            stats: {
                totalFocus: lastWeekSnapshot.resolvedFocusTime,
                avgFocus: Math.round(lastWeekSnapshot.resolvedFocusTime / 7),
                completionRate: `${lastWeekSnapshot.resolvedCompletionRate}%`,
                completionDetail: lastWeekSnapshot.completionDetail,
            },
            dailyFocus,
            tagDistribution,
            habits,
            sleepStats: { avgDuration: avgSleepDuration, avgQuality: avgSleepQuality, totalRecords: totalSleepRecords },
            dietStats,
            reviewContent,
            nextWeekPlan: nextWeekPlanStr,
            aiReflection: resolveWeeklyReflectionExportSummary(
                data.reflectionLetters,
                lastWeekStartStr,
                lastWeekEndStr,
            ),
            progressTasks: getWeeklyProjectCollections(data.tasks || [], lastWeekStartStr, lastWeekEndStr, resolvedDayStartHour)
        };
    }, [data, currentViewStart, isCurrentWeek, realCurrentWeekStart, resolvedDayStartHour, resolvedStartOfWeek, startDate]);

    const currentWeekAiReflection = useMemo(
        () => resolveWeeklyReflectionExportSummary(data?.reflectionLetters, startStr, endStr),
        [data?.reflectionLetters, endStr, startStr],
    );

    const ensureExportTargetReady = React.useCallback(async (mode: 'current' | 'last-week') => {
        if (!weeklySummaryExportComponentRef.current) {
            const module = await import('../../../components/WeeklySummaryExport');
            weeklySummaryExportComponentRef.current = module.default;
        }

        flushSync(() => {
            setActiveExportMode(mode);
        });

        return waitForExportContainerReady(exportRef, { selector: '#weekly-summary-export, [data-testid="weekly-summary-export"]' });
    }, []);

    const handleExport = async () => {
        if (exportingRef.current || loadingRef.current || savingRef.current || !dataRef.current) return;
        let filenameDate = `${startStr}_${endStr}`;
        let targetMode: 'current' | 'last-week' = 'current';

        if (isCurrentWeek && !isEndOfWeek) {
            // "Export Last Week" mode
            if (!lastWeekExportData) {
                message.warning('无法导出上周数据');
                return;
            }
            targetMode = 'last-week';
            filenameDate = `${lastWeekExportData.startDate}_${lastWeekExportData.endDate}`;
        }

        exportingRef.current = true;
        setExporting(true);
        let loadingClose: (() => void) | null = message.loading ? message.loading('正在生成导出图片…', 0) : null;

        try {
            const markdownToAuthorize = targetMode === 'last-week' && lastWeekExportData
                ? `${lastWeekExportData.reviewContent}\n${lastWeekExportData.nextWeekPlan}`
                : `${contentRef.current}\n${previewNextWeekPlanDocument}`;
            await authorizeLocalMarkdownMedia(markdownToAuthorize);
            if (!mountedRef.current || !visibleRef.current) return;
            const exportElement = await ensureExportTargetReady(targetMode);
            if (!mountedRef.current || !visibleRef.current) return;
            const url = await captureElementToPngDataUrl(exportElement, {
                html2canvas: buildExportHtml2CanvasOptions(exportElement)
            });
            loadingClose?.();
            loadingClose = null;
            if (!mountedRef.current) return;
            flushSync(() => {
                setActiveExportMode(null);
            });
            
            if (
                window.electronAPI?.saveImage
                && (
                    window.electronAPI?.selectDirectory
                    || window.electronAPI?.selectMedia
                    || data?.settings?.general?.exportPath?.trim()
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
                    exportPath: data?.settings?.general?.exportPath,
                    awaitConfirm: true,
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
                        if (!mountedRef.current) return;
                        if (type === 'success') message.success(msg);
                        if (type === 'error') message.error(msg);
                        if (type === 'info') message.info(msg);
                    },
                    dataUrl: url,
                    fileName: buildWeeklyReviewExportFileName(filenameDate),
                });
            } else {
                const link = document.createElement('a');
                link.download = buildWeeklyReviewExportFileName(filenameDate);
                link.href = url;
                link.click();
                message.success('导出成功');
            }
        } catch (error) {
            const errorName = error !== null && typeof error === 'object' && 'name' in error ? (error as { name?: unknown }).name : undefined;
            if (errorName === 'ExportCancelledError') {
                return;
            }
            console.error(error);
            if (mountedRef.current) {
                if (errorName === 'ExportTooLargeError') {
                    message.error((error instanceof Error ? error.message : '') || '导出内容过长，请精简内容或分段导出后重试');
                } else {
                    message.error('导出失败');
                }
            }
        } finally {
            loadingClose?.();
            loadingClose = null;
            exportingRef.current = false;
            if (mountedRef.current) {
                setExporting(false);
                flushSync(() => {
                    setActiveExportMode(null);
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

    return (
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
                        <Tooltip title={exportButtonText} classNames={{ root: CALENDAR_PAPER_FLOATING_PANEL_CLASS }}>
                            <span>
                                <DSButton intent="solid" mode="outlined" data-testid="weekly-review-export-button" icon="download" loading={exporting} disabled={exporting || saving || loading || !data} onClick={handleExport}>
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

            {activeExportMode && WeeklySummaryExportComponent && (
                <div
                    data-export-capture-host="true"
                    style={{ position: 'absolute', top: -9999, left: -9999, width: 1080 }}
                >
                    <div ref={exportRef}>
                        {activeExportMode === 'last-week' && lastWeekExportData ? (
                            <WeeklySummaryExportComponent
                                {...lastWeekExportData}
                                theme={currentTheme}
                                colorMode={resolvedColorMode}
                                username={data?.settings?.general?.username || '用户'}
                                dayStartHour={resolvedDayStartHour}
                                startOfWeek={resolvedStartOfWeek}
                                logicalToday={logicalToday.format('YYYY-MM-DD')}
                            />
                        ) : (
                            <WeeklySummaryExportComponent
                                startDate={startStr}
                                endDate={endStr}
                                stats={{
                                    totalFocus: stats.focusTime,
                                    avgFocus: stats.avgFocus,
                                    completionRate: `${stats.completionRate}%`,
                                    completionDetail: stats.completionDetail,
                                    ...(stats.elapsedDays !== undefined ? { elapsedDays: stats.elapsedDays } : {}),
                                }}
                                dailyFocus={stats.dailyFocus}
                                tagDistribution={stats.tagDistribution}
                                habits={stats.habits}
                                sleepStats={stats.sleepStats}
                                dietStats={stats.dietStats}
                                reviewContent={content}
                                nextWeekPlan={previewNextWeekPlanDocument}
                                aiReflection={currentWeekAiReflection}
                                progressTasks={weeklyProjects}
                                theme={currentTheme}
                                colorMode={resolvedColorMode}
                                username={data?.settings?.general?.username || '用户'}
                                dayStartHour={resolvedDayStartHour}
                                startOfWeek={resolvedStartOfWeek}
                                logicalToday={logicalToday.format('YYYY-MM-DD')}
                            />
                        )}
                    </div>
                </div>
            )}
            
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
    );
};


export default WeeklyReviewModal;
