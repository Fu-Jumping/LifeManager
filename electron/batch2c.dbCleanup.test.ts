import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Course, FocusLog, ProgressRecord, Task, TaskOccurrenceRecord } from '../src/types';

const tempDirs: string[] = [];
let mockUserDataDir = '';

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn((name: string) => (name === 'userData' ? mockUserDataDir : mockUserDataDir)),
  },
  ipcMain: {
    handle: vi.fn(),
    removeHandler: vi.fn(),
  },
  BrowserWindow: {
    getAllWindows: vi.fn(() => []),
  },
}));

vi.mock('./ai/runCancellation', () => ({
  cancelAllAIRuns: vi.fn(),
}));

import {
  getMainDB,
  getMainSqliteDatabase,
  normalizeStoredDBSnapshot,
  setupDB,
} from './db';

const makeTask = (overrides: Partial<Task> = {}): Task => ({
  id: 'task-1',
  title: 'Test Task',
  status: 'todo',
  isDailyPlan: false,
  timeSpent: 0,
  createdAt: '2026-12-01T08:00:00.000Z',
  updatedAt: '2026-12-01T08:00:00.000Z',
  ...overrides,
});

const makeCourse = (overrides: Partial<Course> = {}): Course => ({
  id: 'course-1',
  name: 'Math',
  color: '#10b981',
  schedule: [],
  semesterId: 'sem-1',
  createdAt: '2026-12-01T08:00:00.000Z',
  updatedAt: '2026-12-01T08:00:00.000Z',
  ...overrides,
});

const makeFocusLog = (overrides: Partial<FocusLog> = {}): FocusLog => ({
  id: 'focus-1',
  date: '2026-12-05',
  startTime: '09:00',
  endTime: '09:30',
  duration: 30,
  tag: 'Study',
  createdAt: '2026-12-05T09:30:00.000Z',
  updatedAt: '2026-12-05T09:30:00.000Z',
  ...overrides,
});

const makeProgressRecord = (overrides: Partial<ProgressRecord> = {}): ProgressRecord => ({
  id: 'prog-1',
  taskId: 'task-deleted',
  date: '2026-12-05',
  unitType: 'count',
  delta: 1,
  createdAt: '2026-12-05T09:00:00.000Z',
  updatedAt: '2026-12-05T09:00:00.000Z',
  ...overrides,
});

const makeOccurrence = (overrides: Partial<TaskOccurrenceRecord> = {}): TaskOccurrenceRecord => ({
  id: 'task-deleted:2026-12-05',
  taskId: 'task-deleted',
  occurrenceDate: '2026-12-05',
  createdAt: '2026-12-05T08:00:00.000Z',
  updatedAt: '2026-12-05T08:00:00.000Z',
  ...overrides,
});

describe('Batch 2C AUD-088: Electron DB cleanup in normalizeStoredDBSnapshot & setupDB', () => {
  beforeEach(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-batch2c-db-'));
    tempDirs.push(dir);
    mockUserDataDir = dir;
  });

  afterEach(() => {
    try {
      getMainSqliteDatabase()?.close();
    } catch {
      // ignore if uninitialized
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // best-effort cleanup
      }
    }
  });

  it('cleans orphaned courses.linkedTaskIds, focusLogs.taskId, progressRecords, and taskOccurrences even when 0 tasks remain', () => {
    const snapshot = normalizeStoredDBSnapshot({
      tasks: [],
      courses: [
        makeCourse({
          id: 'course-zero',
          linkedTaskIds: ['deleted-task-1', 'deleted-task-2'],
        }),
      ],
      focusLogs: [
        makeFocusLog({
          id: 'focus-orphan',
          taskId: 'deleted-task-1',
        }),
      ],
      progressRecords: [
        makeProgressRecord({ id: 'prog-orphan', taskId: 'deleted-task-1' }),
      ],
      taskOccurrences: [
        makeOccurrence({ id: 'deleted-task-1:2026-12-05', taskId: 'deleted-task-1' }),
      ],
    });

    expect(snapshot.tasks).toEqual([]);
    expect(snapshot.courses[0]?.linkedTaskIds).toEqual([]);
    expect(snapshot.focusLogs[0]?.taskId).toBeUndefined();
    expect(snapshot.progressRecords).toEqual([]);
    expect(snapshot.taskOccurrences).toEqual([]);
  });

  it('cleans orphaned parentTaskId, focusLogs.taskId, and courses.linkedTaskIds while preserving valid references', () => {
    const snapshot = normalizeStoredDBSnapshot({
      tasks: [
        makeTask({ id: 'task-keep', title: 'Keep' }),
        makeTask({ id: 'task-child', title: 'Child', parentTaskId: 'deleted-parent' }),
      ],
      courses: [
        makeCourse({
          id: 'course-mixed',
          linkedTaskIds: ['task-keep', 'deleted-parent'],
        }),
      ],
      focusLogs: [
        makeFocusLog({ id: 'focus-keep', taskId: 'task-keep' }),
        makeFocusLog({ id: 'focus-orphan', taskId: 'deleted-parent' }),
      ],
    });

    expect(snapshot.tasks.find((t) => t.id === 'task-child')?.parentTaskId).toBeUndefined();
    expect(snapshot.courses[0]?.linkedTaskIds).toEqual(['task-keep']);
    expect(snapshot.focusLogs.find((f) => f.id === 'focus-keep')?.taskId).toBe('task-keep');
    expect(snapshot.focusLogs.find((f) => f.id === 'focus-orphan')?.taskId).toBeUndefined();
  });

  it('purges expired deleted tasks at setupDB startup and cleans focusLogs.taskId, courses.linkedTaskIds, and orphaned parentTaskId', async () => {
    const expiredDeletedAt = '2020-01-01T00:00:00.000Z';
    const seedJsonPath = path.join(mockUserDataDir, 'db.json');
    fs.writeFileSync(
      seedJsonPath,
      JSON.stringify({
        tasks: [
          makeTask({
            id: 'task-expired',
            title: 'Expired Deleted Task',
            deletedAt: expiredDeletedAt,
          }),
          makeTask({
            id: 'task-survivor',
            title: 'Survivor',
            parentTaskId: 'task-expired',
          }),
        ],
        courses: [
          makeCourse({
            id: 'course-1',
            linkedTaskIds: ['task-expired', 'task-survivor'],
          }),
        ],
        focusLogs: [
          makeFocusLog({
            id: 'focus-expired',
            taskId: 'task-expired',
          }),
          makeFocusLog({
            id: 'focus-survivor',
            taskId: 'task-survivor',
          }),
        ],
        progressRecords: [
          makeProgressRecord({ id: 'prog-expired', taskId: 'task-expired' }),
          makeProgressRecord({ id: 'prog-survivor', taskId: 'task-survivor' }),
        ],
        taskOccurrences: [
          makeOccurrence({ id: 'task-expired:2026-12-05', taskId: 'task-expired' }),
        ],
      }),
      'utf8',
    );

    await setupDB();
    const stored = getMainDB().data;

    expect(stored.tasks.map((t) => t.id)).toEqual(['task-survivor']);
    expect(stored.tasks[0]?.parentTaskId).toBeUndefined();
    expect(stored.courses[0]?.linkedTaskIds).toEqual(['task-survivor']);
    expect(stored.focusLogs.find((f) => f.id === 'focus-expired')?.taskId).toBeUndefined();
    expect(stored.focusLogs.find((f) => f.id === 'focus-survivor')?.taskId).toBe('task-survivor');
    expect(stored.progressRecords?.map((p) => p.id)).toEqual(['prog-survivor']);
    expect(stored.taskOccurrences).toEqual([]);
  });
});
