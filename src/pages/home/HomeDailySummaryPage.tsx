import React, { useMemo, useState } from 'react';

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

  const model = useMemo(
    () => buildHomeSummaryModel(data, currentDate),
    [currentDate, data],
  );

  const openHealth = () => onNavigate?.('8');

  const handleHabitToggle = (habit: Habit, recordId?: string) => {
    const view = model.habits.find((item) => item.id === habit.id);
    onSetHabitValue(habit, view?.completed ? 0 : habit.goal, recordId);
  };

  const handleJournalSave = async () => {
    setJournalSaving(true);
    try {
      await onFlushJournalSave();
      setJournalModalOpen(false);
    } finally {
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
            onSelectToday={onSelectToday}
            onSelectYesterday={onSelectYesterday}
            onSelectPast={onSelectPast}
            onOpenWeek={() => onNavigate?.('7')}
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
              onIncrement={(habit, value, recordId) => onSetHabitValue(habit, value, recordId)}
              onStartFocus={onStartHabitFocus}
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
        onClose={() => setJournalModalOpen(false)}
        onSave={() => { void handleJournalSave(); }}
      />
    </>
  );
};

export default HomeDailySummaryPage;
