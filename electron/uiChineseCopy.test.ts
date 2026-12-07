import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const readSource = (relativePath: string) =>
  readFileSync(new URL(relativePath, import.meta.url), 'utf8');

describe('UI visible copy stays in Chinese', () => {
  it('removes known English residue from focus timer and export-related views', () => {
    const focusTimerSource = readSource('../src/pages/FocusTimer.tsx');
    const notesExportSource = readSource('../src/pages/Notes/NotesExportApp.tsx');
    const taskDateConfigSource = readSource('../src/components/TaskDateConfigModal.tsx');
    const notesFileSystemSource = readSource('../src/pages/Notes/hooks/useFileSystem.ts');
    const customLoadingSource = readSource('../src/components/CustomLoading.tsx');
    const syncTabSource = readSource('../src/components/settings/UserOptionsSyncTab.tsx');
    const appSource = readSource('../src/App.tsx');
    const statisticsSource = readSource('../src/pages/Statistics/index.tsx');
    const dailySummaryExportSource = readSource('../src/components/DailySummaryExport.tsx');
    const monthlySummaryExportSource = readSource('../src/components/MonthlySummaryExport.tsx');
    const weeklySummaryExportSource = readSource('../src/components/WeeklySummaryExport.tsx');
    const weeklyReviewSource = readSource('../src/pages/Calendar/components/WeeklyReviewModal.tsx');
    const focusAudioPanelSource = readSource('../src/pages/focus-timer/FocusTimerAudioPanel.tsx');
    const focusBackgroundPanelSource = readSource('../src/pages/focus-timer/FocusTimerBackgroundPanel.tsx');
    const dataSettingsSource = readSource('../src/components/settings/DataSettings.tsx');
    const userOptionsModalContentSource = readSource('../src/components/UserOptionsModalContent.tsx');
    const dailySummarySource = readSource('../src/pages/DailySummary.tsx');
    const heatmapSource = readSource('../src/pages/Statistics/StatisticsScene.tsx');

    const englishResidue = [
      [focusTimerSource, 'Focus log saved'],
      [focusTimerSource, 'Focus session completed'],
      [focusTimerSource, 'Please enter a focus label'],
      [focusTimerSource, 'Please select a task'],
      [focusTimerSource, 'Please select a habit'],
      [focusTimerSource, 'End Focus?'],
      [focusTimerSource, 'Import is only available in the desktop app'],
      [focusTimerSource, 'Background Import Result'],
      [focusTimerSource, 'Audio Import Result'],
      [focusTimerSource, 'Start Now'],
      [focusTimerSource, 'Add One'],
      [focusTimerSource, 'Start Focus'],
      [focusTimerSource, 'Pause Timer'],
      [focusTimerSource, 'Resume Focus'],
      [focusTimerSource, 'Mark Complete'],
      [focusTimerSource, 'Mark Incomplete'],
      [focusTimerSource, '>Custom<'],
      [focusTimerSource, '>Stopwatch<'],
      [notesExportSource, 'Preparing export'],
      [notesExportSource, 'Missing note path'],
      [notesExportSource, 'Failed to load note'],
      [notesExportSource, 'Note export'],
      [notesExportSource, 'Notes Export'],
      [taskDateConfigSource, 'Project Preview'],
      [notesFileSystemSource, 'Failed to load notes'],
      [notesFileSystemSource, 'Failed to save file'],
      [customLoadingSource, 'Loading...'],
      [syncTabSource, 'push'],
      [syncTabSource, 'pull'],
      [syncTabSource, 'apply'],
      [syncTabSource, "'unknown'"],
      [appSource, "'User'"],
      [statisticsSource, "'User'"],
      [dailySummaryExportSource, "username = 'User'"],
      [weeklyReviewSource, "|| 'User'"],
      [monthlySummaryExportSource, 'Monthly Review'],
      [weeklySummaryExportSource, 'Weekly Review'],
      [weeklyReviewSource, 'WEEKLY REVIEW'],
      [focusAudioPanelSource, 'Audio Settings'],
      [focusAudioPanelSource, 'Import Folder'],
      [focusAudioPanelSource, 'No background audio'],
      [focusAudioPanelSource, 'Only remove it from the library.'],
      [focusBackgroundPanelSource, 'Remove Background?'],
      [focusBackgroundPanelSource, 'Import Folder'],
      [dataSettingsSource, '"DELETE"'],
      [dataSettingsSource, 'DELETE confirmation required'],
      [userOptionsModalContentSource, 'DELETE'],
      [heatmapSource, '>Mon<'],
      [heatmapSource, '>Wed<'],
      [heatmapSource, '>Fri<'],
    ] as const;

    for (const [source, residue] of englishResidue) {
      expect(source).not.toContain(residue);
    }
  });
});
