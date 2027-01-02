import React, { useCallback, useMemo, useRef, useState } from 'react';
import dayjs from 'dayjs';

import type {
  DailySummarySections,
  DBData,
  Habit,
  Task,
} from '../../types';
import HomeDietCard from './HomeDietCard';
import HomeFocusCard from './HomeFocusCard';
import HomeGoalsCard from './HomeGoalsCard';
import HomeHabitsCard from './HomeHabitsCard';
import HomeHero from './HomeHero';
import HomeJournalCard, { type HomeJournalConflictBanner, type HomeJournalUndoBanner } from './HomeJournalCard';
import HomeJournalModal from './HomeJournalModal';
import HomeProjectProgressCard from './HomeProjectProgressCard';
import HomeSleepCard from './HomeSleepCard';
import HomeSummaryScene from './HomeSummaryScene';
import { buildHomeSummaryModel } from './homeModel';
import type { JournalTemplateItem } from '../../services/dailyJournalTemplates';
import { countMarkdownVisibleChars } from '../../utils/markdownPlainText';

const HOME_MODAL_WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

const formatPinnedModalDateLabel = (dateText: string): string => {
  const parsed = dayjs(dateText);
  if (!parsed.isValid()) return dateText;
  return `${parsed.year()} 年 ${parsed.month() + 1} 月 ${parsed.date()} 日 ${HOME_MODAL_WEEKDAYS[parsed.day()] ?? ''}`.trim();
};

type HomeDailySummaryPageProps = {
  data: DBData;
  currentDate: string;
  logicalToday?: string;
  nowMs?: number;
  viewMode: 'today' | 'yesterday' | 'past';
  pastDate: string;
  greetingTitle: string;
  quote: string;
  sectionVisibility: DailySummarySections;
  allowManualFocusEntry: boolean;
  onSelectToday: () => void;
  onSelectYesterday: () => void;
  onSelectPast: (date: string) => void;
  onNavigate?: (key: string) => void;
  onOpenFocus?: () => void;
  onOpenHealth?: (tab?: 'sleep' | 'diet') => void;
  onToggleTask: (taskId: string, completed: boolean) => void;
  onOpenTask: (task: Task) => void;
  onAddTask: () => void;
  onOpenTomorrowPlan: () => void;
  onSetHabitValue: (habit: Habit, value: number, recordId?: string) => void;
  onIncrementHabit?: (habit: Habit) => void;
  onSetWaterCups?: (cupCount: number, goalMl: number) => void;
  waterSaving?: boolean;
  pendingTaskIds?: ReadonlySet<string>;
  pendingHabitIds?: ReadonlySet<string>;
  onStartHabitFocus: (habit: Habit) => void;
  onOpenFocusRecord: () => void;
  onExportJournal: () => void;
  exporting?: boolean;
  onClearJournal: () => void;
  clearConfirmOpen?: boolean;
  onConfirmClearJournal?: () => void;
  onCancelClearJournal?: () => void;
  journalUndoBanner?: HomeJournalUndoBanner | null;
  journalConflictBanner?: HomeJournalConflictBanner | null;
  journalUndoBannerForDate?: (targetDate: string) => HomeJournalUndoBanner | null;
  journalConflictBannerForDate?: (targetDate: string) => HomeJournalConflictBanner | null;
  templateMenuItems?: JournalTemplateItem[];
  defaultTemplateId?: string | null;
  autoApplyOnNewDay?: boolean;
  onQuickApplyTemplate?: (template: JournalTemplateItem, targetDate?: string) => void;
  onToggleAutoApplyTemplate?: (nextEnabled: boolean) => void;
  onOpenJournalTemplate: (targetDate?: string) => void;
  onSaveCurrentJournalAsTemplate?: (targetDate?: string) => void;
  onJournalChange: (value: string, targetDate?: string) => void;
  onFlushJournalSave: () => Promise<void>;
  journalReadOnly?: boolean;
};

const HomeDailySummaryPage: React.FC<HomeDailySummaryPageProps> = ({
  data,
  currentDate,
  logicalToday,
  nowMs,
  viewMode,
  pastDate,
  greetingTitle,
  quote,
  sectionVisibility,
  allowManualFocusEntry,
  onSelectToday,
  onSelectYesterday,
  onSelectPast,
  onNavigate,
  onOpenFocus,
  onOpenHealth,
  onToggleTask,
  onOpenTask,
  onAddTask,
  onOpenTomorrowPlan,
  onSetHabitValue,
  onIncrementHabit,
  onSetWaterCups,
  waterSaving = false,
  pendingTaskIds,
  pendingHabitIds,
  onStartHabitFocus,
  onOpenFocusRecord,
  onExportJournal,
  exporting = false,
  onClearJournal,
  clearConfirmOpen = false,
  onConfirmClearJournal,
  onCancelClearJournal,
  journalUndoBanner = null,
  journalConflictBanner = null,
  journalUndoBannerForDate,
  journalConflictBannerForDate,
  templateMenuItems = [],
  defaultTemplateId = null,
  autoApplyOnNewDay = false,
  onQuickApplyTemplate,
  onToggleAutoApplyTemplate,
  onOpenJournalTemplate,
  onSaveCurrentJournalAsTemplate,
  onJournalChange,
  onFlushJournalSave,
  journalReadOnly = false,
}) => {
  const [journalModalOpen, setJournalModalOpen] = useState(false);
  const [journalModalDate, setJournalModalDate] = useState<string | null>(null);
  const [journalSaving, setJournalSaving] = useState(false);
  const journalSavingRef = useRef(false);

  const model = useMemo(
    () => buildHomeSummaryModel(
      data,
      currentDate,
      nowMs,
      logicalToday ? { logicalToday } : undefined,
    ),
    [currentDate, data, logicalToday, nowMs],
  );

  // NOTES-10: 放大编辑弹窗打开期间钉住打开时的目标日期，跨 dayStartHour 不把同一段文字拆到两天。
  const modalTargetDate = journalModalOpen && journalModalDate ? journalModalDate : currentDate;
  const modalDateLabel = modalTargetDate === currentDate
    ? `${model.dateLabel} ${model.weekdayLabel}`
    : formatPinnedModalDateLabel(modalTargetDate);
  const modalJournalValue = modalTargetDate === currentDate
    ? model.journal.value
    : (data.journals[modalTargetDate]?.lifeLog ?? '');
  const modalJournalChars = useMemo(
    () => (modalTargetDate === currentDate
      ? model.journal.chars
      : countMarkdownVisibleChars(modalJournalValue)),
    [currentDate, modalJournalValue, modalTargetDate, model.journal.chars],
  );

  const habitsRef = useRef(model.habits);
  habitsRef.current = model.habits;

  const openHealthSleep = useCallback(() => {
    if (onOpenHealth) {
      onOpenHealth('sleep');
      return;
    }
    onNavigate?.('8');
  }, [onNavigate, onOpenHealth]);
  const openHealthDiet = useCallback(() => {
    if (onOpenHealth) {
      onOpenHealth('diet');
      return;
    }
    onNavigate?.('8');
  }, [onNavigate, onOpenHealth]);
  const openFocus = useCallback(() => {
    if (onOpenFocus) {
      onOpenFocus();
      return;
    }
    onNavigate?.('3');
  }, [onNavigate, onOpenFocus]);
  const handleSetWaterCups = useCallback((cupCount: number) => {
    onSetWaterCups?.(cupCount, model.diet.waterGoal);
  }, [model.diet.waterGoal, onSetWaterCups]);
  const handleQuickApplyCurrent = useCallback((template: JournalTemplateItem) => {
    onQuickApplyTemplate?.(template, currentDate);
  }, [currentDate, onQuickApplyTemplate]);
  const handleQuickApplyModal = useCallback((template: JournalTemplateItem) => {
    onQuickApplyTemplate?.(template, modalTargetDate);
  }, [modalTargetDate, onQuickApplyTemplate]);
  const handleOpenTemplateCurrent = useCallback((targetDate?: string) => {
    onOpenJournalTemplate(targetDate ?? currentDate);
  }, [currentDate, onOpenJournalTemplate]);
  const handleOpenTemplateModal = useCallback((targetDate?: string) => {
    onOpenJournalTemplate(targetDate ?? modalTargetDate);
  }, [modalTargetDate, onOpenJournalTemplate]);
  const handleSaveTemplateCurrent = useCallback((targetDate?: string) => {
    onSaveCurrentJournalAsTemplate?.(targetDate ?? currentDate);
  }, [currentDate, onSaveCurrentJournalAsTemplate]);
  const handleSaveTemplateModal = useCallback((targetDate?: string) => {
    onSaveCurrentJournalAsTemplate?.(targetDate ?? modalTargetDate);
  }, [modalTargetDate, onSaveCurrentJournalAsTemplate]);
  const openWeek = useCallback(() => onNavigate?.('7'), [onNavigate]);
  const openManageTarget = useMemo(
    () => (onNavigate ? () => onNavigate('12') : undefined),
    [onNavigate],
  );

  const handleHabitToggle = useCallback((habit: Habit, recordId?: string) => {
    const view = habitsRef.current.find((item) => item.id === habit.id);
    onSetHabitValue(habit, view?.completed ? 0 : habit.goal, recordId);
  }, [onSetHabitValue]);

  const handleHabitIncrement = useCallback((habit: Habit, value: number, recordId?: string) => {
    if (onIncrementHabit) {
      onIncrementHabit(habit);
      return;
    }
    onSetHabitValue(habit, value, recordId);
  }, [onIncrementHabit, onSetHabitValue]);

  const handleJournalChange = useCallback(
    (value: string) => onJournalChange(value, currentDate),
    [currentDate, onJournalChange],
  );

  const handleModalJournalChange = useCallback(
    (value: string) => onJournalChange(value, modalTargetDate),
    [modalTargetDate, onJournalChange],
  );

  const handleJournalExpand = useCallback(() => {
    setJournalModalDate(currentDate);
    setJournalModalOpen(true);
  }, [currentDate]);

  const handleJournalClose = useCallback(async () => {
    if (journalSavingRef.current) return;
    journalSavingRef.current = true;
    setJournalSaving(true);
    try {
      await onFlushJournalSave();
      setJournalModalOpen(false);
      setJournalModalDate(null);
    } catch {
      // 错误提示已由 onFlushJournalSave 弹出，保留弹窗供用户重试
    } finally {
      journalSavingRef.current = false;
      setJournalSaving(false);
    }
  }, [onFlushJournalSave]);

  const handleJournalModalClose = useCallback(() => {
    void handleJournalClose();
  }, [handleJournalClose]);

  const mainJournalUndoBanner = journalUndoBannerForDate
    ? journalUndoBannerForDate(currentDate)
    : journalUndoBanner;
  const mainJournalConflictBanner = journalConflictBannerForDate
    ? journalConflictBannerForDate(currentDate)
    : journalConflictBanner;
  const modalJournalUndoBanner = journalUndoBannerForDate
    ? journalUndoBannerForDate(modalTargetDate)
    : (modalTargetDate === currentDate ? journalUndoBanner : null);
  const modalJournalConflictBanner = journalConflictBannerForDate
    ? journalConflictBannerForDate(modalTargetDate)
    : (modalTargetDate === currentDate ? journalConflictBanner : null);

  return (
    <>
      <HomeSummaryScene
        activeDate={currentDate}
        hero={(
          <HomeHero
            dateLabel={model.dateLabel}
            weekdayLabel={model.weekdayLabel}
            weekLabel={model.weekLabel}
            currentDate={currentDate}
            pastDate={pastDate}
            viewMode={viewMode}
            greetingTitle={greetingTitle}
            quote={quote}
            metrics={model.metrics}
            showTomorrowPlan={sectionVisibility.tomorrowTasks}
            exporting={exporting}
            onSelectToday={onSelectToday}
            onSelectYesterday={onSelectYesterday}
            onSelectPast={onSelectPast}
            onOpenWeek={openWeek}
            onOpenTomorrowPlan={onOpenTomorrowPlan}
            onExportSummary={onExportJournal}
          />
        )}
        cards={{
          sleep: sectionVisibility.sleep ? (
            <HomeSleepCard view={model.sleep} onOpenHealth={openHealthSleep} />
          ) : null,
          goals: (sectionVisibility.tasks || (sectionVisibility.projectProgress && model.projects.length > 0)) ? (
            <>
              {sectionVisibility.tasks ? (
                <HomeGoalsCard
                  tasks={model.tasks}
                  onAdd={onAddTask}
                  onOpenTomorrowPlan={onOpenTomorrowPlan}
                  showTomorrowPlan={sectionVisibility.tomorrowTasks}
                  onToggle={onToggleTask}
                  pendingTaskIds={pendingTaskIds}
                  onOpenTask={onOpenTask}
                />
              ) : null}
              {sectionVisibility.projectProgress && model.projects.length > 0 ? (
                <HomeProjectProgressCard
                  projects={model.projects}
                  onOpenTask={onOpenTask}
                  onManageProjects={openManageTarget}
                />
              ) : null}
            </>
          ) : null,
          diet: sectionVisibility.diet ? (
            <HomeDietCard
              view={model.diet}
              onOpenHealth={openHealthDiet}
              onSetWaterCups={onSetWaterCups ? handleSetWaterCups : undefined}
              waterSaving={waterSaving}
            />
          ) : null,
          habits: sectionVisibility.habits ? (
            <HomeHabitsCard
              habits={model.habits}
              onToggle={handleHabitToggle}
              pendingHabitIds={pendingHabitIds}
              onIncrement={handleHabitIncrement}
              onStartFocus={onStartHabitFocus}
              onManageHabits={openManageTarget}
            />
          ) : null,
          focus: sectionVisibility.focus ? (
            <HomeFocusCard
              view={model.focus}
              canRecord={allowManualFocusEntry}
              onRecord={onOpenFocusRecord}
              onOpenFocus={openFocus}
            />
          ) : null,
          journal: sectionVisibility.journal ? (
            <HomeJournalCard
              view={model.journal}
              modalOpen={journalModalOpen}
              readOnly={journalReadOnly}
              targetDate={currentDate}
              templateMenuItems={templateMenuItems}
              defaultTemplateId={defaultTemplateId}
              autoApplyOnNewDay={autoApplyOnNewDay}
              clearConfirmOpen={clearConfirmOpen}
              undoBanner={mainJournalUndoBanner}
              conflictBanner={mainJournalConflictBanner}
              onChange={handleJournalChange}
              onExpand={handleJournalExpand}
              onExport={onExportJournal}
              onClear={onClearJournal}
              onConfirmClear={onConfirmClearJournal}
              onCancelClear={onCancelClearJournal}
              onTemplate={handleOpenTemplateCurrent}
              onQuickApplyTemplate={onQuickApplyTemplate ? handleQuickApplyCurrent : undefined}
              onToggleAutoApplyTemplate={onToggleAutoApplyTemplate}
              onSaveCurrentJournalAsTemplate={onSaveCurrentJournalAsTemplate ? handleSaveTemplateCurrent : undefined}
            />
          ) : null,
        }}
      />

      <HomeJournalModal
        open={journalModalOpen}
        dateLabel={modalDateLabel}
        targetDate={modalTargetDate}
        value={modalJournalValue}
        chars={modalJournalChars}
        saving={journalSaving}
        readOnly={journalReadOnly}
        undoBanner={modalJournalUndoBanner}
        conflictBanner={modalJournalConflictBanner}
        templateMenuItems={templateMenuItems}
        defaultTemplateId={defaultTemplateId}
        autoApplyOnNewDay={autoApplyOnNewDay}
        onQuickApplyTemplate={onQuickApplyTemplate ? handleQuickApplyModal : undefined}
        onToggleAutoApplyTemplate={onToggleAutoApplyTemplate}
        onOpenTemplateStudio={handleOpenTemplateModal}
        onSaveCurrentJournalAsTemplate={onSaveCurrentJournalAsTemplate ? handleSaveTemplateModal : undefined}
        onChange={handleModalJournalChange}
        onClose={handleJournalModalClose}
      />
    </>
  );
};

export default React.memo(HomeDailySummaryPage);
