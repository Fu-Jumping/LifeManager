import { describe, expect, it } from 'vitest';
import {
  TASK_MANAGER_ALLOWED_SCROLL_TEST_ID_PREFIXES,
  TASK_MANAGER_NON_SCROLL_SHELL_TEST_IDS,
  TASK_MANAGER_SCROLL_TEST_IDS,
} from '../taskManagerScrollContracts';

describe('TaskManager scroll contracts', () => {
  it('lists every allowed business scroll container used by the task manager scene', () => {
    expect(TASK_MANAGER_SCROLL_TEST_IDS).toEqual([
      'task-manager-table-scroll',
      'task-manager-kanban-board-scroll',
      'task-manager-quadrant-scroll-q1',
      'task-manager-quadrant-scroll-q2',
      'task-manager-quadrant-scroll-q3',
      'task-manager-quadrant-scroll-q4',
      'task-manager-quadrant-scroll-someday',
      'task-manager-calendar-scroll',
      'task-manager-date-task-popup-scroll',
      'task-manager-gantt-scroll-container',
      'task-manager-progress-scroll',
      'task-manager-progress-record-scroll',
      'task-manager-filter-panel-scroll',
    ]);
    expect(TASK_MANAGER_ALLOWED_SCROLL_TEST_ID_PREFIXES).toEqual([
      'task-manager-kanban-column-scroll-',
    ]);
  });

  it('keeps scenic shells outside of the business scroll whitelist', () => {
    expect(TASK_MANAGER_NON_SCROLL_SHELL_TEST_IDS).toEqual([
      'task-manager-figma-scene',
      'task-manager-stage',
      'task-manager-workspace-shell',
      'task-manager-top-band',
      'task-manager-toolbar',
      'task-manager-view-switch-surface',
      'task-manager-today-progress',
      'task-manager-view-panel',
    ]);
    TASK_MANAGER_NON_SCROLL_SHELL_TEST_IDS.forEach((testId) => {
      expect(TASK_MANAGER_SCROLL_TEST_IDS).not.toContain(testId);
    });
  });

  it('keeps greenhouse glass shell and control surfaces out of business scroll contracts', () => {
    const glassShellTestIds = [
      'task-manager-workspace-shell',
      'task-manager-top-band',
      'task-manager-toolbar',
      'task-manager-view-switch-surface',
      'task-manager-today-progress',
      'task-manager-view-panel',
    ];

    glassShellTestIds.forEach((testId) => {
      expect(TASK_MANAGER_NON_SCROLL_SHELL_TEST_IDS).toContain(testId);
      expect(TASK_MANAGER_SCROLL_TEST_IDS).not.toContain(testId);
      expect(TASK_MANAGER_ALLOWED_SCROLL_TEST_ID_PREFIXES.some((prefix) => testId.startsWith(prefix))).toBe(false);
    });
  });

  it('keeps progress projects and record flow as separate business scroll containers', () => {
    expect(TASK_MANAGER_SCROLL_TEST_IDS).toContain('task-manager-progress-scroll');
    expect(TASK_MANAGER_SCROLL_TEST_IDS).toContain('task-manager-progress-record-scroll');
    expect(TASK_MANAGER_SCROLL_TEST_IDS.indexOf('task-manager-progress-scroll'))
      .toBeLessThan(TASK_MANAGER_SCROLL_TEST_IDS.indexOf('task-manager-progress-record-scroll'));
  });
});
