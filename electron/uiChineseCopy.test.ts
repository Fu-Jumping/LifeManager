import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createFocusControlTools } from './ai/tools/focusControlTools';
import { createMemoryTools } from './ai/tools/memoryTools';
import { createNotesTools } from './ai/tools/notesTools';
import { createReadTools } from './ai/tools/readTools';
import { createSignatureTools } from './ai/tools/signatureTools';
import { createSkillTools } from './ai/tools/skillTools';
import { createAgentToolRegistry } from './ai/tools/toolRegistry';
import { createWriteTools } from './ai/tools/writeTools';
import {
  TOOL_COPY_META,
  USER_VISIBLE_TECHNICAL_LEAK_REGEXES,
} from '../src/shared/ai/userFacingCopy';

const readSource = (relativePath: string) =>
  readFileSync(new URL(relativePath, import.meta.url), 'utf8');

describe('UI visible copy stays in Chinese', () => {
  it('removes known English residue from focus timer and export-related views', () => {
    const focusTimerSource = readSource('../src/pages/FocusTimer.tsx');
    const notesExportSource = readSource('../src/pages/Notes/NotesExportApp.tsx');
    const taskDateConfigSource = readSource('../src/components/TaskDateConfigModal.tsx');
    const notesFileSystemSource = readSource('../src/pages/Notes/hooks/useFileSystem.ts');
    const customLoadingSource = readSource('../src/components/CustomLoading.tsx');
    const appSource = readSource('../src/App.tsx');
    const statisticsSource = readSource('../src/pages/Statistics/index.tsx');
    const dailySummaryExportSource = readSource('../src/components/DailySummaryExport.tsx');
    const monthlySummaryExportSource = readSource('../src/components/MonthlySummaryExport.tsx');
    const weeklySummaryExportSource = readSource('../src/components/WeeklySummaryExport.tsx');
    const weeklyReviewSource = readSource('../src/pages/Calendar/components/WeeklyReviewModal.tsx');
    const focusAudioPanelSource = readSource('../src/pages/focus-timer/FocusTimerAudioPanel.tsx');
    const focusBackgroundPanelSource = readSource('../src/pages/focus-timer/FocusTimerBackgroundPanel.tsx');
    const userOptionsModalContentSource = readSource('../src/components/UserOptionsModalContent.tsx');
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
      [userOptionsModalContentSource, 'DELETE'],
      [heatmapSource, '>Mon<'],
      [heatmapSource, '>Wed<'],
      [heatmapSource, '>Fri<'],
    ] as const;

    for (const [source, residue] of englishResidue) {
      expect(source).not.toContain(residue);
    }
  });

  it('provides clean Chinese TOOL_COPY_META entries without technical leaks for every registered non-Tier-C tool', () => {
    const emptySnapshot = {
      tasks: [],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      countdowns: [],
      journals: {},
      courses: [],
      courseExceptions: [],
      semesters: [],
      weeklyReviews: [],
      sleepRecords: [],
      dietRecords: [],
      waterRecords: [],
    };
    const bus = createAgentToolRegistry([
      ...createReadTools({ getSnapshot: () => emptySnapshot }),
      ...createNotesTools({ getNotesRoot: () => '.' }),
      ...createWriteTools({
        getSnapshot: () => emptySnapshot,
        mutateDB: async (mutator) => mutator(structuredClone(emptySnapshot)).result,
      }),
      ...createMemoryTools({ memoryRepo: null }),
      ...createFocusControlTools({}),
      ...createSignatureTools({ getSnapshot: () => emptySnapshot }),
      ...createSkillTools({
        catalog: { byName: new Map(), summaries: [] } as unknown as Parameters<typeof createSkillTools>[0]['catalog'],
        getRunSkillState: () =>
          ({
            activeSkills: new Set(),
            activatedAtTurn: {},
            loadedBodies: new Map(),
          }) as unknown as ReturnType<Parameters<typeof createSkillTools>[0]['getRunSkillState']>,
      }),
    ]);

    const defs = bus.listDefinitions();
    expect(defs.length).toBeGreaterThan(50);

    for (const def of defs) {
      const copy = TOOL_COPY_META[def.name];
      expect(copy, `Missing TOOL_COPY_META for ${def.name}`).toBeDefined();
      expect(copy.label).toMatch(/[\u4e00-\u9fff]/);
      expect(copy.progress).toMatch(/[\u4e00-\u9fff]/);
      expect(copy.done).toMatch(/[\u4e00-\u9fff]/);
      expect(`${copy.label} ${copy.progress} ${copy.done}`).not.toContain('\ufffd');
      for (const leakRegex of USER_VISIBLE_TECHNICAL_LEAK_REGEXES) {
        expect(copy.label).not.toMatch(leakRegex);
        expect(copy.progress).not.toMatch(leakRegex);
        expect(copy.done).not.toMatch(leakRegex);
      }
    }
  });
});
