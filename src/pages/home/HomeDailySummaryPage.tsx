import React, { useMemo, useRef, useState } from 'react';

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
import HomeJournalCard from './HomeJournalCard';
import HomeJournalModal from './HomeJournalModal';
import HomeSleepCard from './HomeSleepCard';
import HomeSummaryScene from './HomeSummaryScene';
import { buildHomeSummaryModel } from './homeModel';

type HomeDailySummaryPageProps = {
  data: DBData;
  currentDate: string;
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
  onToggleTask: (taskId: string, completed: boolean) => void;
  onOpenTask: (task: Task) => void;
  onAddTask: () => void;
  onOpenTomorrowPlan: () => void;
  onSetHabitValue: (habit: Habit, value: number, recordId?: string) => void;
  onIncrementHabit?: (habit: Habit) => void;
  pendingTaskIds?: ReadonlySet<string>;
  pendingHabitIds?: ReadonlySet<string>;
  onStartHabitFocus: (habit: Habit) => void;
  onOpenFocusRecord: () => void;
  onExportJournal: () => void;
  onClearJournal: () => void;
  onOpenJournalTemplate: () => void;
  onJournalChange: (value: string) => void;
  onFlushJournalSave: () => Promise<void>;
};

const HomeDailySummaryPage: React.FC<HomeDailySummaryPageProps> = ({
  data,
  currentDate,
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
  onToggleTask,
  onOpenTask,
  onAddTask,
  onOpenTomorrowPlan,
  onSetHabitValue,
  onIncrementHabit,
  pendingTaskIds,
  pendingHabitIds,
  onStartHabitFocus,
  onOpenFocusRecord,
  onExportJournal,
  onClearJournal,
  onOpenJournalTemplate,
  onJournalChange,
  onFlushJournalSave,
}) => {
  const [journalModalOpen, setJournalModalOpen] = useState(false);
  const [journalSaving, setJournalSaving] = useState(false);
  const journalSavingRef = useRef(false);

  const model = useMemo(
    () => buildHomeSummaryModel(data, currentDate, nowMs),
    [currentDate, data, nowMs],
  );

  const openHealth = () => onNavigate?.('8');

  const handleHabitToggle = (habit: Habit, recordId?: string) => {
    const view = model.habits.find((item) => item.id === habit.id);
    onSetHabitValue(habit, view?.completed ? 0 : habit.goal, recordId);
  };

  const handleJournalClose = async () => {
    if (journalSavingRef.current) return;
    journalSavingRef.current = true;
    setJournalSaving(true);
    try {
      await onFlushJournalSave();
      setJournalModalOpen(false);
    } catch {
      // 错误提示已由 onFlushJournalSave 弹出，保留弹窗供用户重试
    } finally {
      journalSavingRef.current = false;
      setJournalSaving(false);
    }
  };

  return (
    <>
      <HomeSummaryScene
        hero={(
          <HomeHero
            dateLabel={model.dateLabel}
            weekdayLabel={model.weekdayLabel}
            weekLabel={model.weekLabel}
            currentDate={currentDate}
            pastDate={pastDate}
            viewMode={viewMode}
            greetingTitle={greetingTitle}
            username={model.username}
            quote={quote}
            metrics={model.metrics}
            showTomorrowPlan={sectionVisibility.tomorrowTasks}
            onSelectToday={onSelectToday}
            onSelectYesterday={onSelectYesterday}
            onSelectPast={onSelectPast}
            onOpenWeek={() => onNavigate?.('7')}
            onOpenTomorrowPlan={onOpenTomorrowPlan}
          />
        )}
        cards={{
          sleep: sectionVisibility.sleep ? (
            <HomeSleepCard view={model.sleep} onOpenHealth={openHealth} />
          ) : null,
          goals: sectionVisibility.tasks ? (
            <HomeGoalsCard
              tasks={model.tasks}
              onAdd={onAddTask}
              onOpenTomorrowPlan={onOpenTomorrowPlan}
              showTomorrowPlan={sectionVisibility.tomorrowTasks}
              onToggle={onToggleTask}
              pendingTaskIds={pendingTaskIds}
              onOpenTask={onOpenTask}
            />
          ) : null,
          diet: sectionVisibility.diet ? (
            <HomeDietCard view={model.diet} onOpenHealth={openHealth} />
          ) : null,
          habits: sectionVisibility.habits ? (
            <HomeHabitsCard
              habits={model.habits}
              onToggle={handleHabitToggle}
              pendingHabitIds={pendingHabitIds}
              onIncrement={(habit, value, recordId) => {
                if (onIncrementHabit) {
                  onIncrementHabit(habit);
                  return;
                }
                onSetHabitValue(habit, value, recordId);
              }}
              onStartFocus={onStartHabitFocus}
              onManageHabits={onNavigate ? () => onNavigate('12') : undefined}
            />
          ) : null,
          focus: sectionVisibility.focus ? (
            <HomeFocusCard
              view={model.focus}
              canRecord={allowManualFocusEntry}
              onRecord={onOpenFocusRecord}
            />
          ) : null,
          journal: sectionVisibility.journal ? (
            <HomeJournalCard
              view={model.journal}
              modalOpen={journalModalOpen}
              onChange={onJournalChange}
              onExpand={() => setJournalModalOpen(true)}
              onExport={onExportJournal}
              onClear={onClearJournal}
              onTemplate={onOpenJournalTemplate}
            />
          ) : null,
        }}
      />

      <HomeJournalModal
        open={journalModalOpen}
        dateLabel={`${model.dateLabel} ${model.weekdayLabel}`}
        value={model.journal.value}
        chars={model.journal.chars}
        saving={journalSaving}
        onChange={onJournalChange}
        onClose={() => { void handleJournalClose(); }}
      />
    </>
  );
};

export default HomeDailySummaryPage;
