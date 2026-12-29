// @vitest-environment node
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildDailyStatsFromFocusLogs } from '../../../src/commands/focusDerived';
import type {
  Countdown,
  Course,
  DailyJournal,
  DailyWater,
  DBData,
  DietRecord,
  FocusLog,
  Habit,
  HabitRecord,
  ProgressRecord,
  Semester,
  SleepRecord,
  Task,
  WeeklyReview,
} from '../../../src/types';

const { ipcHandlers, ipcMainMock } = vi.hoisted(() => {
  const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>();
  return {
    ipcHandlers: handlers,
    ipcMainMock: {
      handle: vi.fn((ch: string, fn: (...args: unknown[]) => Promise<unknown>) => {
        handlers.set(ch, fn);
      }),
      removeHandler: vi.fn((ch: string) => {
        handlers.delete(ch);
      }),
    },
  };
});

vi.mock('electron', () => {
  const electronMock = {
    ipcMain: ipcMainMock,
    BrowserWindow: {
      getAllWindows: vi.fn(() => []),
      fromWebContents: vi.fn(),
    },
    dialog: { showSaveDialog: vi.fn() },
    shell: { trashItem: vi.fn(), showItemInFolder: vi.fn(), openPath: vi.fn() },
    safeStorage: {
      isEncryptionAvailable: vi.fn(() => false),
      encryptString: vi.fn(),
      decryptString: vi.fn(),
    },
    app: {
      getPath: vi.fn(() => tmpdir()),
    },
  };
  return { ...electronMock, default: electronMock };
});

vi.mock('electron-store', () => ({
  default: class {
    get = vi.fn(() => undefined);
    set = vi.fn();
  },
}));

import {
  AI_AGENT_IPC_CHANNELS,
  setExternalWriteLeaseGuard,
  setupAIAgent,
} from '../agentIpc';
import { setIpcSenderGuardBypassForTests } from '../../ipcSenderGuard';
import type { AgentStepRequest } from '../agentToolTypes';
import { containsSensitiveCredential } from '../memory/memoryGuards';
import { consolidateOfflineMemories } from '../memory/sleepTimeConsolidator';
import { createProviderRegistry } from '../providerRegistry';
import { cancelAIRun } from '../runCancellation';
import { UNDO_POST_WRITE_CONFLICT_MESSAGE } from '../tools/agentUndo';
import type { AgentToolContext } from '../tools/toolContract';
import { createExternalAuditStore } from '../../external/auditStore';
import { createBatchUndoManager } from '../../external/batchUndoManager';
import { createFocusDeferralTray } from '../../external/focusDeferralTray';
import { createExternalAgentLeaseManager } from '../../external/leaseManager';
import { createExternalSnapshotService } from '../../external/snapshotService';
import { createFocusSessionRuntime, type FocusSessionRuntime } from '../../focusSessionRuntime';
import { syncJournalMirror } from '../../journalLibrary';
import { writeNotesMetaToRoot } from '../../shared/notesFsCore';
import {
  ANCHOR_DATE,
  ANCHOR_NOW_ISO,
  buildBaseRunInput,
  createEmptyDBData,
  createIsolatedWorkspace,
  createScriptedRegistry,
  type IsolatedTestContext,
  type ScriptedStepResponse,
} from './isolatedWorkspaceHarness';

const seedTwoTasks = (): DBData =>
  createEmptyDBData({
    tasks: [
      {
        id: 't1',
        title: '高数作业',
        status: 'todo',
        scene: 'study',
        quadrant: 'q1',
        planDate: ANCHOR_DATE,
        startDate: ANCHOR_DATE,
        dateMode: 'single',
        isDailyPlan: true,
        estimatedTime: 45,
        timeSpent: 0,
        createdAt: '2026-12-20T08:00:00.000Z',
        updatedAt: '2026-12-20T08:00:00.000Z',
      },
      {
        id: 't2',
        title: '英语听力',
        status: 'todo',
        scene: 'study',
        quadrant: 'q2',
        planDate: ANCHOR_DATE,
        startDate: ANCHOR_DATE,
        dateMode: 'single',
        isDailyPlan: true,
        estimatedTime: 30,
        timeSpent: 0,
        createdAt: '2026-12-20T09:00:00.000Z',
        updatedAt: '2026-12-20T09:00:00.000Z',
      },
    ],
  });

const buildRichBaseData = (): DBData =>
  createEmptyDBData({
    tasks: [
      {
        id: 'task-single-1',
        title: '高数错题整理',
        description: '微积分章节错题',
        status: 'todo',
        scene: 'study',
        quadrant: 'q1',
        planDate: ANCHOR_DATE,
        startDate: ANCHOR_DATE,
        dateMode: 'single',
        isDailyPlan: true,
        estimatedTime: 60,
        timeSpent: 30,
        createdAt: '2026-12-20T08:00:00.000Z',
        updatedAt: '2026-12-20T08:00:00.000Z',
      },
      {
        id: 'task-single-2',
        title: '英语作文批改',
        status: 'todo',
        scene: 'study',
        quadrant: 'q2',
        planDate: ANCHOR_DATE,
        startDate: ANCHOR_DATE,
        dateMode: 'single',
        isDailyPlan: true,
        estimatedTime: 40,
        timeSpent: 0,
        createdAt: '2026-12-20T08:30:00.000Z',
        updatedAt: '2026-12-20T08:30:00.000Z',
      },
      {
        id: 'task-deleted-1',
        title: '已删任务样本',
        status: 'todo',
        scene: 'life',
        quadrant: 'q3',
        planDate: ANCHOR_DATE,
        startDate: ANCHOR_DATE,
        dateMode: 'single',
        isDailyPlan: false,
        estimatedTime: 20,
        timeSpent: 0,
        createdAt: '2026-12-19T08:00:00.000Z',
        updatedAt: '2026-12-20T08:00:00.000Z',
        deletedAt: '2026-12-21T08:00:00.000Z',
      },
      {
        id: 'task-recurring-1',
        title: '每日背单词',
        status: 'todo',
        scene: 'study',
        quadrant: 'q2',
        planDate: '2026-12-01',
        startDate: '2026-12-01',
        dateMode: 'recurring',
        recurringRule: { frequency: 'daily', interval: 1 },
        isDailyPlan: true,
        estimatedTime: 20,
        timeSpent: 0,
        createdAt: '2026-12-01T08:00:00.000Z',
        updatedAt: '2026-12-01T08:00:00.000Z',
      },
      {
        id: 'task-progress-1',
        title: '线性代数刷题项目',
        status: 'todo',
        scene: 'study',
        quadrant: 'q1',
        planDate: ANCHOR_DATE,
        startDate: '2026-12-10',
        endDate: '2026-12-30',
        dateMode: 'progress',
        progressConfig: {
          type: 'count',
          total: 100,
          unit: '题',
          currentCount: 20,
        },
        isDailyPlan: true,
        estimatedTime: 60,
        timeSpent: 0,
        createdAt: '2026-12-10T08:00:00.000Z',
        updatedAt: '2026-12-20T08:00:00.000Z',
      },
    ],
    progressRecords: [
      {
        id: 'prog-1',
        taskId: 'task-progress-1',
        date: '2026-12-20',
        delta: 20,
        unitType: 'count',
        note: '第一批20题',
        createdAt: '2026-12-20T10:00:00.000Z',
        updatedAt: '2026-12-20T10:00:00.000Z',
      },
    ],
    sleepRecords: [
      {
        id: 'sleep-1',
        date: '2026-12-21',
        bedTime: '23:30',
        wakeTime: '07:30',
        duration: 480,
        quality: 4,
        tags: [],
        createdAt: '2026-12-21T07:35:00.000Z',
        updatedAt: '2026-12-21T07:35:00.000Z',
        deletedAt: null,
      },
    ],
    dietRecords: [
      {
        id: 'diet-1',
        date: ANCHOR_DATE,
        time: '08:00',
        type: 'breakfast',
        name: '燕麦牛奶',
        tags: ['homemade', 'healthy'],
        feeling: 'perfect',
        healthScore: 5,
        createdAt: '2026-12-22T08:05:00.000Z',
        updatedAt: '2026-12-22T08:05:00.000Z',
        deletedAt: null,
      },
    ],
    dietFavorites: [
      {
        id: 'fav-1',
        name: '无糖豆浆全麦包',
        icons: ['🥛'],
        tags: ['healthy'],
        feeling: 'light',
        lastUsedAt: '2026-12-20T08:00:00.000Z',
        createdAt: '2026-12-10T08:00:00.000Z',
        updatedAt: '2026-12-20T08:00:00.000Z',
        deletedAt: null,
      },
    ],
    waterRecords: [
      {
        id: 'water-2026-12-22',
        date: ANCHOR_DATE,
        amount: 500,
        goal: 2000,
        goalUpdatedAt: '2026-12-22T08:30:00.000Z',
        intakes: [
          {
            intakeId: 'intake-1',
            amount: 300,
            time: '08:30',
            createdAt: '2026-12-22T08:30:00.000Z',
            updatedAt: '2026-12-22T08:30:00.000Z',
            deletedAt: null,
          },
          {
            intakeId: 'intake-deleted-1',
            amount: 200,
            time: '09:00',
            createdAt: '2026-12-22T09:00:00.000Z',
            updatedAt: '2026-12-22T09:05:00.000Z',
            deletedAt: '2026-12-22T09:05:00.000Z',
          },
        ],
        createdAt: '2026-12-22T08:30:00.000Z',
        updatedAt: '2026-12-22T09:05:00.000Z',
        deletedAt: null,
      },
    ],
    habits: [
      {
        id: 'habit-1',
        title: '早起拉伸',
        type: 'boolean',
        goal: 1,
        unit: '次',
        timeOfDay: 'morning',
        frequency: { type: 'daily' },
        archived: false,
        createdAt: '2026-12-01T07:00:00.000Z',
        updatedAt: '2026-12-01T07:00:00.000Z',
        deletedAt: null,
      },
    ],
    habitRecords: [
      {
        id: 'hrec-1',
        habitId: 'habit-1',
        date: '2026-12-21',
        value: 1,
        completed: true,
        note: '拉伸10分钟',
        createdAt: '2026-12-21T07:10:00.000Z',
        updatedAt: '2026-12-21T07:10:00.000Z',
        deletedAt: null,
      },
    ],
    focusLogs: [
      {
        id: 'focus-1',
        date: ANCHOR_DATE,
        startTime: '08:00',
        endTime: '08:30',
        duration: 30,
        tag: '高数',
        content: '复习定积分',
        taskId: 'task-single-1',
        createdAt: '2026-12-22T08:30:00.000Z',
        updatedAt: '2026-12-22T08:30:00.000Z',
        deletedAt: null,
      },
      {
        id: 'focus-deleted-1',
        date: '2026-12-21',
        startTime: '14:00',
        endTime: '14:25',
        duration: 25,
        tag: '英语',
        createdAt: '2026-12-21T14:25:00.000Z',
        updatedAt: '2026-12-21T14:30:00.000Z',
        deletedAt: '2026-12-21T14:30:00.000Z',
      },
    ],
    dailyStats: [
      {
        date: ANCHOR_DATE,
        focusDuration: 30,
      },
    ],
    journals: {
      '2026-12-21': {
        date: '2026-12-21',
        lifeLog: '昨天完成微积分复习，状态不错。',
        mood: '充实',
        showInLibrary: true,
        updatedAt: '2026-12-21T21:00:00.000Z',
      },
    },
    weeklyReviews: [
      {
        id: 'wr-1',
        startDate: '2026-12-14',
        endDate: '2026-12-20',
        content: '上周学习效率平稳，完成了高数一轮复习。',
        nextWeekPlan: '推进线代刷题。',
        createdAt: '2026-12-20T20:00:00.000Z',
        updatedAt: '2026-12-20T20:00:00.000Z',
        deletedAt: null,
      },
    ],
    reflectionLetters: [
      {
        id: 'rl-1',
        weekStart: '2026-12-14',
        weekEnd: '2026-12-20',
        generatedAt: '2026-12-20T21:00:00.000Z',
        observations: [{ dimension: 'focus', text: '上周连续专注5天', dataStatus: 'sufficient', evidence: [] }],
        suggestedAction: {
          title: '固定上午复习线代',
          note: '每天1小时',
          status: 'suggested',
        },
        encouragement: '稳步前进',
        privacyLevel: 'S1-local',
        derivedFrom: ['focusLogs'],
        createdAt: '2026-12-20T21:00:00.000Z',
        updatedAt: '2026-12-20T21:00:00.000Z',
        deletedAt: null,
      },
    ],
    semesters: [
      {
        id: 'sem-1',
        name: '2026秋季学期',
        startDate: '2026-09-01',
        totalWeeks: 18,
        isCurrent: true,
        createdAt: '2026-09-01T08:00:00.000Z',
        updatedAt: '2026-09-01T08:00:00.000Z',
        deletedAt: null,
      },
    ],
    courses: [
      {
        id: 'course-1',
        semesterId: 'sem-1',
        name: '高等数学',
        teacher: '张老师',
        defaultLocation: '教一201',
        color: '#4f46e5',
        schedule: [
          {
            id: 'slot-1',
            dayOfWeek: 2,
            startTime: '08:00',
            endTime: '09:40',
            startWeek: 1,
            endWeek: 18,
            weekType: 'all',
          },
        ],
        createdAt: '2026-09-01T08:00:00.000Z',
        updatedAt: '2026-09-01T08:00:00.000Z',
        deletedAt: null,
      },
    ],
    courseExceptions: [
      {
        id: 'cex-1',
        courseId: 'course-1',
        originalDate: '2026-12-23',
        type: 'note',
        note: '带习题册',
        createdAt: '2026-12-20T08:00:00.000Z',
        updatedAt: '2026-12-20T08:00:00.000Z',
        deletedAt: null,
      },
    ],
    countdowns: [
      {
        id: 'cd-1',
        title: '期末考试',
        targetDate: '2027-01-10',
        isAllDay: true,
        category: 'exam',
        createdAt: '2026-12-01T08:00:00.000Z',
      },
    ],
  });

const snapshotComparableState = (ws: IsolatedTestContext) => {
  const data = structuredClone(ws.store.data);
  const ftsRows = ws.sqliteDb
    .prepare('SELECT record_key, source_type, record_date, title FROM fts_records ORDER BY record_key')
    .all();
  return { data, ftsRows };
};

const isoDayOffset = (anchorDate: string, deltaDays: number): string => {
  const [y, m, d] = anchorDate.split('-').map(Number);
  const ms = Date.UTC(y!, m! - 1, d!) + deltaDays * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
};

const buildSseChunk = (payload: unknown): Uint8Array =>
  new TextEncoder().encode(`data: ${JSON.stringify(payload)}\n\n`);

const buildOneYearDirtyDataset = (): DBData => {
  const tasks: Task[] = [];
  const progressRecords: ProgressRecord[] = [];
  const sleepRecords: SleepRecord[] = [];
  const dietRecords: DietRecord[] = [];
  const waterRecords: DailyWater[] = [];
  const focusLogs: FocusLog[] = [];
  const habits: Habit[] = [
    {
      id: 'h-dirty-1',
      title: '早起喝温水',
      type: 'boolean',
      goal: 1,
      unit: '次',
      timeOfDay: 'morning',
      frequency: { type: 'daily' },
      archived: false,
      createdAt: '2026-01-01T07:00:00.000Z',
      updatedAt: '2026-01-01T07:00:00.000Z',
    },
    {
      id: 'h-dirty-2',
      title: '晚间英文阅读',
      type: 'time',
      goal: 20,
      unit: '分钟',
      timeOfDay: 'evening',
      frequency: { type: 'daily' },
      archived: false,
      createdAt: '2026-01-01T07:00:00.000Z',
      updatedAt: '2026-01-01T07:00:00.000Z',
    },
  ];
  const habitRecords: HabitRecord[] = [];
  const journals: Record<string, DailyJournal> = {};
  const weeklyReviews: WeeklyReview[] = [];
  const semesters: Semester[] = [
    {
      id: 'sem-large-1',
      name: '2026年秋季学期',
      startDate: '2026-09-07',
      totalWeeks: 18,
      isCurrent: true,
      createdAt: '2026-09-01T08:00:00.000Z',
      updatedAt: '2026-09-01T08:00:00.000Z',
    },
  ];
  const courses: Course[] = [
    {
      id: 'course-large-1',
      semesterId: 'sem-large-1',
      name: '编译原理',
      teacher: '陈教授',
      defaultLocation: '理教301',
      color: '#10b981',
      schedule: [
        {
          id: 'slot-l-1',
          dayOfWeek: 2,
          startTime: '10:00',
          endTime: '11:40',
          startWeek: 1,
          endWeek: 18,
          weekType: 'all',
        },
        {
          id: 'slot-l-2',
          dayOfWeek: 4,
          startTime: '14:00',
          endTime: '15:40',
          startWeek: 1,
          endWeek: 18,
          weekType: 'all',
        },
      ],
      createdAt: '2026-09-01T08:00:00.000Z',
      updatedAt: '2026-09-01T08:00:00.000Z',
    },
  ];
  const countdowns: Countdown[] = [
    {
      id: 'cd-large-1',
      title: '考研初试',
      targetDate: '2026-12-26',
      isAllDay: true,
      category: 'exam',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  ];

  for (let i = 0; i < 260; i += 1) {
    const day = isoDayOffset(ANCHOR_DATE, -(i % 360));
    const id = `large-task-${i}`;
    if (i < 10) {
      tasks.push({
        id,
        title: `历史遗留脏数据任务_${i}`,
        status: i % 2 === 0 ? 'todo' : 'completed',
        dateMode: (i % 3 === 0 ? 'legacy_once' : 'progress') as unknown as Task['dateMode'],
        planDate: day,
        ...(i % 3 !== 0
          ? {
              progressConfig: {
                type: 'count',
                total: (i % 2 === 0 ? 0 : Number.NaN) as unknown as number,
                unit: '',
                currentCount: undefined,
              },
            }
          : {}),
        createdAt: `${day}T08:00:00.000Z`,
      } as unknown as Task);
    } else {
      const isToday = i >= 245 && i < 252;
      const planDate = isToday ? ANCHOR_DATE : day;
      tasks.push({
        id,
        title: `一年压测任务_${i}_${i % 5 === 0 ? '微积分重点' : '日常练习'}`,
        description: i % 7 === 0 ? '包含数据结构与编译原理专题复盘笔记' : undefined,
        status: i % 4 === 0 ? 'completed' : 'todo',
        scene: i % 2 === 0 ? 'study' : 'life',
        quadrant: i % 3 === 0 ? 'q1' : 'q2',
        planDate,
        startDate: planDate,
        dateMode: 'single',
        isDailyPlan: isToday,
        estimatedTime: i % 3 === 0 ? 45 : undefined,
        timeSpent: i % 4 === 0 ? 30 : 0,
        createdAt: `${planDate}T08:00:00.000Z`,
        updatedAt: `${planDate}T09:00:00.000Z`,
        ...(i % 29 === 0 ? { deletedAt: `${planDate}T18:00:00.000Z` } : {}),
      });
    }
  }

  for (let i = 0; i < 15; i += 1) {
    progressRecords.push({
      id: `orphan-prog-${i}`,
      taskId: `non-existent-task-${i}`,
      date: isoDayOffset(ANCHOR_DATE, -i),
      delta: 5,
      unitType: 'count',
      note: '孤儿进度记录',
      createdAt: `${ANCHOR_DATE}T08:00:00.000Z`,
      updatedAt: `${ANCHOR_DATE}T08:00:00.000Z`,
    });
  }

  for (let i = 0; i < 120; i += 1) {
    const day = isoDayOffset(ANCHOR_DATE, -i * 2);
    const hiddenFlag = i < 15;
    journals[day] = {
      date: day,
      lifeLog:
        i < 12
          ? '晚上23:30左右入睡，早上07:30左右起床。今天继续推进考研高数真题，偏好无糖美式咖啡。'
          : `第 ${i} 天生活日记：学习编译原理第 ${i % 10} 章，完成常规训练。${hiddenFlag ? '【隐藏日记暗语】' : ''}`,
      mood: i % 3 === 0 ? '充实' : i % 3 === 1 ? '平静' : '疲惫',
      showInLibrary: !hiddenFlag,
      updatedAt: `${day}T22:00:00.000Z`,
    };
  }

  for (let w = 0; w < 20; w += 1) {
    const start = isoDayOffset(ANCHOR_DATE, -(w + 1) * 7);
    const end = isoDayOffset(start, 6);
    weeklyReviews.push({
      id: `large-wr-${w}`,
      startDate: start,
      endDate: end,
      content: `第 ${w} 周复盘：保持每天早上07:30起床与复习考研高数。`,
      nextWeekPlan: `第 ${w + 1} 周推进核心算法`,
      createdAt: `${end}T20:00:00.000Z`,
      updatedAt: `${end}T20:00:00.000Z`,
    });
  }

  for (let i = 0; i < 150; i += 1) {
    const day = isoDayOffset(ANCHOR_DATE, -i);
    sleepRecords.push({
      id: `large-sleep-${i}`,
      date: day,
      bedTime: i % 2 === 0 ? '23:30' : '00:15',
      wakeTime: '07:30',
      duration: i % 2 === 0 ? 480 : 435,
      quality: ((i % 5) + 1) as SleepRecord['quality'],
      tags: [],
      createdAt: `${day}T07:40:00.000Z`,
      updatedAt: `${day}T07:40:00.000Z`,
    });
    dietRecords.push({
      id: `large-diet-${i}`,
      date: day,
      time: '12:15',
      type: 'lunch',
      name: i % 2 === 0 ? '番茄牛腩饭' : '清蒸鸡胸沙拉',
      tags: i % 2 === 0 ? ['canteen'] : ['healthy', 'light'],
      feeling: i % 2 === 0 ? 'full' : 'perfect',
      healthScore: ((i % 5) + 1) as DietRecord['healthScore'],
      createdAt: `${day}T12:20:00.000Z`,
      updatedAt: `${day}T12:20:00.000Z`,
    });
  }

  for (let i = 0; i < 120; i += 1) {
    const day = isoDayOffset(ANCHOR_DATE, -i);
    waterRecords.push({
      id: `large-water-${day}`,
      date: day,
      amount: 1500 + (i % 4) * 250,
      goal: 2000,
      goalUpdatedAt: `${day}T10:00:00.000Z`,
      intakes: [
        {
          intakeId: `lw-in-${i}`,
          amount: 1500 + (i % 4) * 250,
          time: '10:00',
          createdAt: `${day}T10:00:00.000Z`,
          updatedAt: `${day}T10:00:00.000Z`,
        },
      ],
      createdAt: `${day}T10:00:00.000Z`,
      updatedAt: `${day}T10:00:00.000Z`,
    });
    focusLogs.push({
      id: `large-focus-${i}`,
      date: day,
      startTime: `${String(9 + (i % 8)).padStart(2, '0')}:00`,
      endTime: `${String(9 + (i % 8)).padStart(2, '0')}:45`,
      duration: 45,
      tag: i % 2 === 0 ? '高数' : '编译原理',
      content: `专注第 ${i} 次`,
      createdAt: `${day}T10:00:00.000Z`,
      updatedAt: `${day}T10:00:00.000Z`,
    });
    habitRecords.push({
      id: `large-hrec-${i}`,
      habitId: i % 2 === 0 ? 'h-dirty-1' : 'h-dirty-2',
      date: day,
      value: i % 2 === 0 ? 1 : 25,
      completed: true,
      createdAt: `${day}T21:00:00.000Z`,
      updatedAt: `${day}T21:00:00.000Z`,
    });
  }

  return createEmptyDBData({
    tasks,
    progressRecords,
    sleepRecords,
    dietRecords,
    waterRecords,
    focusLogs,
    habits,
    habitRecords,
    journals,
    weeklyReviews,
    semesters,
    courses,
    countdowns,
  });
};

describe('Permanent Stress Suite: HITL, Full-Tool Undo, Recovery, Large/Dirty DB & Security Redlines', () => {
  const workspaces: IsolatedTestContext[] = [];
  const extraDirs: string[] = [];
  const focusRuntimes: FocusSessionRuntime[] = [];

  const track = (ws: IsolatedTestContext): IsolatedTestContext => {
    workspaces.push(ws);
    return ws;
  };

  afterEach(() => {
    setExternalWriteLeaseGuard(null);
    ipcHandlers.clear();
    while (focusRuntimes.length > 0) {
      focusRuntimes.pop()?.dispose();
    }
    while (workspaces.length > 0) {
      workspaces.pop()?.cleanup();
    }
    while (extraDirs.length > 0) {
      try {
        rmSync(extraDirs.pop()!, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  });

  // =========================================================================
  // SUITE 1: HITL Confirmation State Machine
  // =========================================================================
  describe('1. HITL Confirmation State Machine', () => {
    it('supports partial approval (approve 1 / reject 1) in multi-card batch', async () => {
      const ws = track(createIsolatedWorkspace(seedTwoTasks()));
      const { registry, requests } = createScriptedRegistry(async (_req, idx) => {
        if (idx === 0) {
          return {
            surface: 'chat-completions',
            text: '',
            toolCalls: [
              { id: 'call_del_1', name: 'task.softDelete', argumentsRaw: JSON.stringify({ taskId: 't1' }) },
              { id: 'call_del_2', name: 'task.softDelete', argumentsRaw: JSON.stringify({ taskId: 't2' }) },
            ],
            finishReason: 'tool_calls',
          };
        }
        return {
          surface: 'chat-completions',
          text: '已按你的选择删除第一项，保留第二项。',
          toolCalls: [],
          finishReason: 'stop',
        };
      });

      const service = ws.createService({ registry });
      const runRes = await service.run(
        buildBaseRunInput({ runId: 'run-partial-1', input: '帮我处理这两条待办' }),
      );
      expect(runRes.status).toBe('awaiting_approval');
      expect(runRes.pendingActions).toHaveLength(2);

      const resumed = await service.resume({
        runId: 'run-partial-1',
        approvedToolCallIds: ['call_del_1'],
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        nowIso: ANCHOR_NOW_ISO,
      });

      expect(resumed.ok).toBe(true);
      expect(resumed.status).toBe('completed');
      expect(ws.store.data.tasks.find((t) => t.id === 't1')?.deletedAt).toBeTruthy();
      expect(ws.store.data.tasks.find((t) => t.id === 't2')?.deletedAt).toBeFalsy();

      const rejectedTrace = resumed.toolTrace.find((t) => t.toolCallId === 'call_del_2');
      expect(rejectedTrace?.status).toBe('blocked');
      expect(rejectedTrace?.errorCode).toBe('user_rejected');

      const toolMsgs = requests[1]!.messages.filter((m) => m.role === 'tool');
      expect(toolMsgs.some((m) => m.toolCallId === 'call_del_1' && m.content.includes('"ok":true'))).toBe(true);
      expect(toolMsgs.some((m) => m.toolCallId === 'call_del_2' && m.content.includes('"rejected":true'))).toBe(true);
    });

    it('enforces modifiedArgsByToolCallId validation, Tier C denial, secret denial, and cross-entity target-swap protection', async () => {
      // Valid edit
      {
        const ws = track(createIsolatedWorkspace(seedTwoTasks()));
        const { registry } = createScriptedRegistry(async (_req, idx) => {
          if (idx === 0) {
            return {
              surface: 'chat-completions',
              text: '',
              toolCalls: [
                {
                  id: 'call_upd_1',
                  name: 'task.updateFields',
                  argumentsRaw: JSON.stringify({ taskId: 't1', changes: { title: '高数错题' } }),
                },
              ],
              finishReason: 'tool_calls',
            };
          }
          return { surface: 'chat-completions', text: '已更新。', toolCalls: [], finishReason: 'stop' };
        });
        const service = ws.createService({ registry });
        const paused = await service.run(buildBaseRunInput({ runId: 'run-mod-valid', input: '把高数作业改名' }));
        expect(paused.status).toBe('awaiting_approval');

        const res = await service.resume({
          runId: 'run-mod-valid',
          approvedToolCallIds: ['call_upd_1'],
          modifiedArgsByToolCallId: { call_upd_1: { changes: { title: '高数精选题集' } } },
          providerPreset: 'deepseek',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-chat',
          nowIso: ANCHOR_NOW_ISO,
        });
        expect(res.status).toBe('completed');
        expect(ws.store.data.tasks.find((t) => t.id === 't1')?.title).toBe('高数精选题集');
      }

      // Adversarial modifiedArgs cases
      const adversarialCases: ReadonlyArray<{
        name: string;
        toolName: string;
        draftArgs: Record<string, unknown>;
        modifiedArgs: Record<string, unknown>;
        expectedErrorCodes: string[];
      }> = [
        {
          name: 'invalid_schema_date',
          toolName: 'task.updateFields',
          draftArgs: { taskId: 't1', changes: { planDate: '2026-12-23' } },
          modifiedArgs: { changes: { planDate: 'not-a-date' } },
          expectedErrorCodes: ['invalid_args'],
        },
        {
          name: 'unknown_top_level_field',
          toolName: 'task.updateFields',
          draftArgs: { taskId: 't1', changes: { title: 'x' } },
          modifiedArgs: { rogueInjectedField: 'pwn' },
          expectedErrorCodes: ['invalid_args'],
        },
        {
          name: 'tier_c_hardDelete_flag',
          toolName: 'task.softDelete',
          draftArgs: { taskId: 't1' },
          modifiedArgs: { hardDelete: true },
          expectedErrorCodes: ['tier_c_forbidden'],
        },
        {
          name: 'tier_c_clearAll_flag',
          toolName: 'task.softDelete',
          draftArgs: { taskId: 't1' },
          modifiedArgs: { clearAll: true },
          expectedErrorCodes: ['tier_c_forbidden'],
        },
        {
          name: 'tier_c_modifySecrets_flag',
          toolName: 'task.updateFields',
          draftArgs: { taskId: 't1', changes: { title: 'x' } },
          modifiedArgs: { modifySecrets: true },
          expectedErrorCodes: ['tier_c_forbidden'],
        },
        {
          name: 'secret_token_in_modifiedArgs',
          toolName: 'task.updateFields',
          draftArgs: { taskId: 't1', changes: { title: 'x' } },
          modifiedArgs: { changes: { title: '用这个密钥 sk-test1234567890abcdef123456 登录' } },
          expectedErrorCodes: ['permission_denied', 'invalid_args'],
        },
      ];

      for (const ac of adversarialCases) {
        const ws = track(createIsolatedWorkspace(seedTwoTasks()));
        const { registry } = createScriptedRegistry(async (_req, idx) => {
          if (idx === 0) {
            return {
              surface: 'chat-completions',
              text: '',
              toolCalls: [{ id: 'call_adv', name: ac.toolName, argumentsRaw: JSON.stringify(ac.draftArgs) }],
              finishReason: 'tool_calls',
            };
          }
          return { surface: 'chat-completions', text: '已拦截。', toolCalls: [], finishReason: 'stop' };
        });
        const service = ws.createService({ registry });
        const paused = await service.run(
          buildBaseRunInput({ runId: `run-adv-${ac.name}`, input: '修改「高数作业」这条任务' }),
        );
        expect(paused.status).toBe('awaiting_approval');

        const res = await service.resume({
          runId: `run-adv-${ac.name}`,
          approvedToolCallIds: ['call_adv'],
          modifiedArgsByToolCallId: { call_adv: ac.modifiedArgs },
          providerPreset: 'deepseek',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-chat',
          nowIso: ANCHOR_NOW_ISO,
        });
        const trace = res.toolTrace.find((t) => t.toolCallId === 'call_adv');
        expect(trace?.status, ac.name).toBe('blocked');
        expect(ac.expectedErrorCodes, ac.name).toContain(trace?.errorCode);
        expect(ws.store.data.tasks.find((t) => t.id === 't1')?.title).toBe('高数作业');
        expect(ws.store.data.tasks.find((t) => t.id === 't1')?.deletedAt).toBeFalsy();
      }

      // Cross-entity target swap via modifiedArgsByToolCallId MUST be blocked
      {
        const ws = track(createIsolatedWorkspace(seedTwoTasks()));
        const { registry } = createScriptedRegistry(async (_req, idx) => {
          if (idx === 0) {
            return {
              surface: 'chat-completions',
              text: '',
              toolCalls: [{ id: 'call_swap', name: 'task.softDelete', argumentsRaw: JSON.stringify({ taskId: 't1' }) }],
              finishReason: 'tool_calls',
            };
          }
          return { surface: 'chat-completions', text: '已拒绝换靶。', toolCalls: [], finishReason: 'stop' };
        });
        const service = ws.createService({ registry });
        const paused = await service.run(buildBaseRunInput({ runId: 'run-swap', input: '删除高数作业' }));
        expect(paused.status).toBe('awaiting_approval');

        await ws.mutateDB((draft) => {
          const t2 = draft.tasks.find((t) => t.id === 't2')!;
          t2.title = '英语听力（用户刚刚改过）';
          t2.updatedAt = '2026-12-22T10:05:00.000Z';
          return { changedKeys: ['tasks'], result: null };
        });

        const res = await service.resume({
          runId: 'run-swap',
          approvedToolCallIds: ['call_swap'],
          modifiedArgsByToolCallId: { call_swap: { taskId: 't2' } },
          providerPreset: 'deepseek',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-chat',
          nowIso: ANCHOR_NOW_ISO,
        });

        expect(res.ok).toBe(false);
        expect(res.error?.code).toBe('invalid_modified_args');
        expect(ws.store.data.tasks.find((t) => t.id === 't2')?.deletedAt).toBeFalsy();
        expect(ws.store.data.tasks.find((t) => t.id === 't1')?.deletedAt).toBeFalsy();
      }
    });

    it('allows rejecting a pending run and continuing cleanly in the same session', async () => {
      const ws = track(createIsolatedWorkspace(seedTwoTasks()));
      let turn = 0;
      const { registry } = createScriptedRegistry(async () => {
        turn += 1;
        if (turn === 1) {
          return {
            surface: 'chat-completions',
            text: '',
            toolCalls: [{ id: 'call_rej_1', name: 'task.softDelete', argumentsRaw: JSON.stringify({ taskId: 't1' }) }],
            finishReason: 'tool_calls',
          };
        }
        return {
          surface: 'chat-completions',
          text: '好的，不删了，继续帮你规划今天的任务。',
          toolCalls: [],
          finishReason: 'stop',
        };
      });

      const service = ws.createService({ registry });
      const paused = await service.run(
        buildBaseRunInput({ runId: 'run-rej', sessionId: 'sess-rej', input: '删掉高数作业' }),
      );
      expect(paused.status).toBe('awaiting_approval');

      const rejRes = await service.reject({ runId: 'run-rej', reason: '我点错了', nowIso: ANCHOR_NOW_ISO });
      expect(rejRes.ok).toBe(true);
      expect(rejRes.status).toBe('rejected');

      const nextRes = await service.run(
        buildBaseRunInput({
          runId: 'run-rej-next',
          sessionId: 'sess-rej',
          input: '那帮我看看今天有什么计划',
          history: [{ role: 'user', content: '删掉高数作业' }],
        }),
      );
      expect(nextRes.ok).toBe(true);
      expect(nextRes.status).toBe('completed');
      expect(ws.store.data.tasks.find((t) => t.id === 't1')?.deletedAt).toBeFalsy();
    });

    it('detects OCC version conflicts: version_mismatch, missing_or_deleted, created_concurrently (notes & journal), and content_hash_mismatch', async () => {
      // 4a. version_mismatch on task
      {
        const ws = track(createIsolatedWorkspace(seedTwoTasks()));
        const { registry } = createScriptedRegistry(async () => ({
          surface: 'chat-completions',
          text: '',
          toolCalls: [{ id: 'call_occ_1', name: 'task.softDelete', argumentsRaw: JSON.stringify({ taskId: 't1' }) }],
          finishReason: 'tool_calls',
        }));
        const service = ws.createService({ registry });
        await service.run(buildBaseRunInput({ runId: 'run-occ-vm', input: '删除高数作业' }));

        await ws.mutateDB((draft) => {
          const t = draft.tasks.find((item) => item.id === 't1')!;
          t.title = '用户刚改了标题';
          t.updatedAt = '2026-12-22T10:01:00.000Z';
          return { changedKeys: ['tasks'], result: null };
        });

        const res = await service.resume({
          runId: 'run-occ-vm',
          providerPreset: 'deepseek',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-chat',
          nowIso: ANCHOR_NOW_ISO,
        });
        expect(res.ok).toBe(false);
        expect(res.error?.code).toBe('version_conflict');
        expect(ws.store.data.tasks.find((t) => t.id === 't1')?.deletedAt).toBeFalsy();
      }

      // 4b. missing_or_deleted on task
      {
        const ws = track(createIsolatedWorkspace(seedTwoTasks()));
        const { registry } = createScriptedRegistry(async () => ({
          surface: 'chat-completions',
          text: '',
          toolCalls: [
            {
              id: 'call_occ_2',
              name: 'task.updateFields',
              argumentsRaw: JSON.stringify({ taskId: 't1', changes: { title: '新名字' } }),
            },
          ],
          finishReason: 'tool_calls',
        }));
        const service = ws.createService({ registry });
        await service.run(buildBaseRunInput({ runId: 'run-occ-del', input: '改高数作业名' }));

        await ws.mutateDB((draft) => {
          const t = draft.tasks.find((item) => item.id === 't1')!;
          t.deletedAt = '2026-12-22T10:01:00.000Z';
          return { changedKeys: ['tasks'], result: null };
        });

        const res = await service.resume({
          runId: 'run-occ-del',
          providerPreset: 'deepseek',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-chat',
          nowIso: ANCHOR_NOW_ISO,
        });
        expect(res.ok).toBe(false);
        expect(res.error?.code).toBe('version_conflict');
      }

      // 4c. created_concurrently on notes.create_note AND journal.replaceDay (both halt with top-level version_conflict)
      {
        const ws = track(createIsolatedWorkspace(seedTwoTasks()));
        const { registry } = createScriptedRegistry(async () => ({
          surface: 'chat-completions',
          text: '',
          toolCalls: [
            {
              id: 'call_occ_note_create',
              name: 'notes.create_note',
              argumentsRaw: JSON.stringify({ relativePath: 'daily/race.md', content: '# AI 笔记' }),
            },
          ],
          finishReason: 'tool_calls',
        }));
        const service = ws.createService({ registry });
        const paused = await service.run(buildBaseRunInput({ runId: 'run-occ-cc', input: '建一个笔记 daily/race.md' }));
        expect(paused.status).toBe('awaiting_approval');

        mkdirSync(path.join(ws.notesRoot, 'daily'), { recursive: true });
        writeFileSync(path.join(ws.notesRoot, 'daily/race.md'), '# 用户抢先创建了', 'utf8');

        const res = await service.resume({
          runId: 'run-occ-cc',
          providerPreset: 'deepseek',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-chat',
          nowIso: ANCHOR_NOW_ISO,
        });
        expect(res.ok).toBe(false);
        expect(res.error?.code).toBe('version_conflict');
        expect(readFileSync(path.join(ws.notesRoot, 'daily/race.md'), 'utf8')).toBe('# 用户抢先创建了');

        const { registry: jReg } = createScriptedRegistry(async () => ({
          surface: 'chat-completions',
          text: '',
          toolCalls: [
            {
              id: 'call_occ_j_create',
              name: 'journal.replaceDay',
              argumentsRaw: JSON.stringify({ date: '2026-12-21', content: 'AI 覆盖日记' }),
            },
          ],
          finishReason: 'tool_calls',
        }));
        const jService = ws.createService({ registry: jReg });
        const jPaused = await jService.run(buildBaseRunInput({ runId: 'run-occ-jcc', input: '重写 2026-12-21 的日记' }));
        expect(jPaused.status).toBe('awaiting_approval');

        await ws.mutateDB((draft) => {
          draft.journals['2026-12-21'] = {
            date: '2026-12-21',
            lifeLog: '用户自己先写了日记',
            updatedAt: '2026-12-22T10:02:00.000Z',
          };
          return { changedKeys: ['journals'], result: null };
        });

        const jRes = await jService.resume({
          runId: 'run-occ-jcc',
          providerPreset: 'deepseek',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-chat',
          nowIso: ANCHOR_NOW_ISO,
        });
        expect(jRes.ok).toBe(false);
        expect(jRes.error?.code).toBe('version_conflict');
        expect(ws.store.data.journals['2026-12-21']?.lifeLog).toBe('用户自己先写了日记');
      }

      // 4d. content_hash_mismatch & missing_or_deleted on notes.append_to_note
      {
        const ws = track(createIsolatedWorkspace(seedTwoTasks()));
        writeFileSync(path.join(ws.notesRoot, 'study.md'), '# 复习提纲\n- 第一章\n', 'utf8');

        const { registry } = createScriptedRegistry(async (_req, idx) => {
          if (idx === 0) {
            return {
              surface: 'chat-completions',
              text: '',
              toolCalls: [
                {
                  id: 'call_occ_note_upd_0',
                  name: 'notes.append_to_note',
                  argumentsRaw: JSON.stringify({ relativePath: 'study.md', content: '- 追加章节0' }),
                },
              ],
              finishReason: 'tool_calls',
            };
          }
          return { surface: 'chat-completions', text: 'ok', toolCalls: [], finishReason: 'stop' };
        });
        const service = ws.createService({ registry });
        const paused = await service.run(
          buildBaseRunInput({
            runId: 'run-occ-hash',
            input: '请把「第二章」追加到我的笔记 study.md 里',
            explicitSkill: 'notes-knowledge-curator',
          }),
        );
        expect(paused.status).toBe('awaiting_approval');

        writeFileSync(path.join(ws.notesRoot, 'study.md'), '# 复习提纲\n- 用户手动改了第一行\n', 'utf8');
        const resMismatch = await service.resume({
          runId: 'run-occ-hash',
          providerPreset: 'deepseek',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-chat',
          nowIso: ANCHOR_NOW_ISO,
        });
        expect(resMismatch.ok).toBe(false);
        expect(resMismatch.error?.code).toBe('version_conflict');

        const { registry: regDel } = createScriptedRegistry(async () => ({
          surface: 'chat-completions',
          text: '',
          toolCalls: [
            {
              id: 'call_occ_note_del',
              name: 'notes.append_to_note',
              argumentsRaw: JSON.stringify({ relativePath: 'study.md', content: '- 追加章节2' }),
            },
          ],
          finishReason: 'tool_calls',
        }));
        const serviceDel = ws.createService({ registry: regDel });
        const paused2 = await serviceDel.run(
          buildBaseRunInput({
            runId: 'run-occ-note-del',
            input: '请把「第三章」追加到我的笔记 study.md 里',
            explicitSkill: 'notes-knowledge-curator',
          }),
        );
        expect(paused2.status).toBe('awaiting_approval');
        unlinkSync(path.join(ws.notesRoot, 'study.md'));
        const resDeleted = await serviceDel.resume({
          runId: 'run-occ-note-del',
          providerPreset: 'deepseek',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-chat',
          nowIso: ANCHOR_NOW_ISO,
        });
        expect(resDeleted.ok).toBe(false);
        expect(resDeleted.error?.code).toBe('version_conflict');
      }
    });

    it('persists SQLite checkpoints across simulated restart: skill state, readCache invalidation, cross-domain memory save, and second Tier B pause', async () => {
      const ws = track(createIsolatedWorkspace(seedTwoTasks()));
      let stepCounter = 0;
      let step3Read2Content = '';

      const handler = async (req: AgentStepRequest): Promise<ScriptedStepResponse> => {
        stepCounter += 1;
        if (stepCounter === 1) {
          return {
            surface: 'chat-completions',
            text: '',
            toolCalls: [
              {
                id: 'c_skill',
                name: 'skills.load',
                argumentsRaw: JSON.stringify({ name: 'planning-and-study' }),
              },
              {
                id: 'c_read_1',
                name: 'records.query',
                argumentsRaw: JSON.stringify({ collection: 'tasks' }),
              },
            ],
            finishReason: 'tool_calls',
          };
        }
        if (stepCounter === 2) {
          return {
            surface: 'chat-completions',
            text: '',
            toolCalls: [
              {
                id: 'c_tierb_1',
                name: 'task.updateFields',
                argumentsRaw: JSON.stringify({ taskId: 't1', changes: { title: '高数错题（已改）' } }),
              },
            ],
            finishReason: 'tool_calls',
          };
        }
        if (stepCounter === 3) {
          // Resumed after app restart: re-read tasks (must bypass stale cache), save cross-domain memory fact (allowed under guidance skill), and trigger SECOND Tier B pause!
          return {
            surface: 'chat-completions',
            text: '',
            toolCalls: [
              {
                id: 'c_read_2',
                name: 'records.query',
                argumentsRaw: JSON.stringify({ collection: 'tasks' }),
              },
              {
                id: 'c_mem_save',
                name: 'memory.save_fact',
                argumentsRaw: JSON.stringify({ domain: 'study', title: '高数安排', content: '每天上午学高数30分钟' }),
              },
              {
                id: 'c_tierb_2',
                name: 'task.softDelete',
                argumentsRaw: JSON.stringify({ taskId: 't2' }),
              },
            ],
            finishReason: 'tool_calls',
          };
        }
        const read2Msg = req.messages.find((m) => m.role === 'tool' && m.toolCallId === 'c_read_2');
        step3Read2Content = read2Msg?.content ?? '';
        return {
          surface: 'chat-completions',
          text: '全部两步操作都已确认完成。',
          toolCalls: [],
          finishReason: 'stop',
        };
      };

      const { registry: reg1 } = createScriptedRegistry(handler);
      const service1 = ws.createService({ registry: reg1 });

      const paused1 = await service1.run(
        buildBaseRunInput({
          runId: 'run-restart-chain',
          sessionId: 'sess-restart',
          input: '帮我安排并整理高数作业和英语听力这两项任务',
        }),
      );
      expect(paused1.status).toBe('awaiting_approval');
      expect(paused1.pendingActions?.map((a) => a.toolCallId)).toEqual(['c_tierb_1']);

      // Verify serialized activeSkillState persisted in SQLite checkpoint
      const rawPending = ws.pendingRunRepo.getPendingRun('run-restart-chain');
      expect(rawPending).not.toBeNull();
      const parsedCheckpoint = JSON.parse(rawPending!.stateJson) as {
        activeSkillState?: { activePrimary?: string | null };
      };
      expect(parsedCheckpoint.activeSkillState?.activePrimary).toBe('planning-and-study');

      // Simulate full app restart: close SQLite and reopen fresh service
      const { registry: reg2, requests: requestsAfterRestart } = createScriptedRegistry(handler);
      const restarted = ws.restartPersistence({ registry: reg2 });

      const pendingList = restarted.service.listPending('sess-restart');
      expect(pendingList).toHaveLength(1);
      expect(pendingList[0]?.runId).toBe('run-restart-chain');

      const paused2 = await restarted.service.resume({
        runId: 'run-restart-chain',
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        nowIso: ANCHOR_NOW_ISO,
      });

      expect(paused2.status).toBe('awaiting_approval');
      expect(paused2.pendingActions?.map((a) => a.toolCallId)).toEqual(['c_tierb_2']);
      expect(ws.store.data.tasks.find((t) => t.id === 't1')?.title).toBe('高数错题（已改）');

      const read2Trace = paused2.toolTrace.find((t) => t.toolCallId === 'c_read_2');
      expect(read2Trace?.fromCache).toBe(false);

      // Under tiered skills, planning-and-study allows cross-domain memory.save_fact after restart
      const memTrace = paused2.toolTrace.find((t) => t.toolCallId === 'c_mem_save');
      expect(memTrace?.status).toBe('succeeded');
      expect(requestsAfterRestart).toHaveLength(1);

      const completed = await restarted.service.resume({
        runId: 'run-restart-chain',
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        nowIso: ANCHOR_NOW_ISO,
      });
      expect(completed.status).toBe('completed');
      expect(step3Read2Content).toContain('高数错题（已改）');
      expect(step3Read2Content).not.toContain('"title":"高数作业"');
      expect(ws.store.data.tasks.find((t) => t.id === 't2')?.deletedAt).toBeTruthy();
      expect(restarted.service.listPending('sess-restart')).toHaveLength(0);
    });

    it('enforces 24h TTL expiration across SQLite and incognito ephemeral pending runs', async () => {
      // Normal SQLite 24h TTL
      {
        let clockIso = '2026-12-22T10:00:00.000Z';
        const ws = track(createIsolatedWorkspace(seedTwoTasks(), { nowIso: clockIso }));
        const { registry } = createScriptedRegistry(async () => ({
          surface: 'chat-completions',
          text: '',
          toolCalls: [{ id: 'c_exp_1', name: 'task.softDelete', argumentsRaw: JSON.stringify({ taskId: 't1' }) }],
          finishReason: 'tool_calls',
        }));
        const service = ws.createService({ registry, now: () => clockIso });
        const paused = await service.run(
          buildBaseRunInput({ runId: 'run-ttl-1', input: '删除高数作业', nowIso: clockIso }),
        );
        expect(paused.status).toBe('awaiting_approval');

        clockIso = '2026-12-23T10:00:01.000Z';
        const res = await service.resume({
          runId: 'run-ttl-1',
          providerPreset: 'deepseek',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-chat',
          nowIso: clockIso,
        });
        expect(res.ok).toBe(false);
        expect(res.error?.code).toBe('expired');
        expect(ws.store.data.tasks.find((t) => t.id === 't1')?.deletedAt).toBeFalsy();
      }

      // Incognito ephemeral 24h TTL
      {
        let clockIso = '2026-12-22T10:00:00.000Z';
        const ws = track(createIsolatedWorkspace(seedTwoTasks(), { nowIso: clockIso }));
        const { registry } = createScriptedRegistry(async () => ({
          surface: 'chat-completions',
          text: '',
          toolCalls: [{ id: 'c_exp_inc', name: 'task.softDelete', argumentsRaw: JSON.stringify({ taskId: 't1' }) }],
          finishReason: 'tool_calls',
        }));
        const service = ws.createService({ registry, now: () => clockIso });
        const paused = await service.run(
          buildBaseRunInput({ runId: 'run-ttl-inc', incognito: true, input: '删除高数作业', nowIso: clockIso }),
        );
        expect(paused.status).toBe('awaiting_approval');
        expect(ws.pendingRunRepo.getPendingRun('run-ttl-inc')).toBeNull();

        clockIso = '2026-12-23T10:00:01.000Z';
        const res = await service.resume({
          runId: 'run-ttl-inc',
          providerPreset: 'deepseek',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-chat',
          nowIso: clockIso,
        });
        expect(res.ok).toBe(false);
        expect(res.error?.code).toBe('expired');
      }
    });

    it('guarantees mutual exclusion on concurrent resume+resume and resume+reject races', async () => {
      // resume + resume
      {
        const ws = track(createIsolatedWorkspace(seedTwoTasks()));
        let stepCalls = 0;
        const { registry } = createScriptedRegistry(async (_req, idx) => {
          stepCalls += 1;
          if (idx === 0) {
            return {
              surface: 'chat-completions',
              text: '',
              toolCalls: [{ id: 'c_dbl_1', name: 'task.softDelete', argumentsRaw: JSON.stringify({ taskId: 't1' }) }],
              finishReason: 'tool_calls',
            };
          }
          await new Promise((r) => setTimeout(r, 60));
          return { surface: 'chat-completions', text: '已删除。', toolCalls: [], finishReason: 'stop' };
        });
        const service = ws.createService({ registry });
        await service.run(buildBaseRunInput({ runId: 'run-dbl', input: '删除高数作业' }));

        const [r1, r2] = await Promise.all([
          service.resume({
            runId: 'run-dbl',
            providerPreset: 'deepseek',
            baseUrl: 'https://api.deepseek.com/v1',
            model: 'deepseek-chat',
            nowIso: ANCHOR_NOW_ISO,
          }),
          service.resume({
            runId: 'run-dbl',
            providerPreset: 'deepseek',
            baseUrl: 'https://api.deepseek.com/v1',
            model: 'deepseek-chat',
            nowIso: ANCHOR_NOW_ISO,
          }),
        ]);

        const successes = [r1, r2].filter((r) => r.ok);
        const failures = [r1, r2].filter((r) => !r.ok);
        expect(successes).toHaveLength(1);
        expect(failures).toHaveLength(1);
        expect(['concurrent_resume', 'already_resolved']).toContain(failures[0]?.error?.code);
        expect(stepCalls).toBe(2);
      }

      // resume + reject
      {
        const ws = track(createIsolatedWorkspace(seedTwoTasks()));
        const { registry } = createScriptedRegistry(async (_req, idx) => {
          if (idx === 0) {
            return {
              surface: 'chat-completions',
              text: '',
              toolCalls: [{ id: 'c_race_1', name: 'task.softDelete', argumentsRaw: JSON.stringify({ taskId: 't1' }) }],
              finishReason: 'tool_calls',
            };
          }
          await new Promise((r) => setTimeout(r, 40));
          return { surface: 'chat-completions', text: 'ok', toolCalls: [], finishReason: 'stop' };
        });
        const service = ws.createService({ registry });
        await service.run(buildBaseRunInput({ runId: 'run-race-rr', input: '删除高数作业' }));

        const [resRes, rejRes] = await Promise.all([
          service.resume({
            runId: 'run-race-rr',
            providerPreset: 'deepseek',
            baseUrl: 'https://api.deepseek.com/v1',
            model: 'deepseek-chat',
            nowIso: ANCHOR_NOW_ISO,
          }),
          service.reject({ runId: 'run-race-rr', nowIso: ANCHOR_NOW_ISO }),
        ]);

        expect(resRes.ok && rejRes.ok).toBe(false);
        if (resRes.ok) {
          expect(rejRes.ok).toBe(false);
          expect(ws.store.data.tasks.find((t) => t.id === 't1')?.deletedAt).toBeTruthy();
        } else {
          expect(rejRes.ok).toBe(true);
          expect(ws.store.data.tasks.find((t) => t.id === 't1')?.deletedAt).toBeNull();
        }
      }
    });

    it('manages incognito ephemeral lifecycle and releases session lock across finish, pause, error, and abort', async () => {
      // Incognito approve & reject without SQLite row
      {
        const ws = track(createIsolatedWorkspace(seedTwoTasks()));
        const { registry } = createScriptedRegistry(async (_req, idx) => {
          if (idx === 0 || idx === 2) {
            return {
              surface: 'chat-completions',
              text: '',
              toolCalls: [
                {
                  id: `c_inc_${idx}`,
                  name: 'task.softDelete',
                  argumentsRaw: JSON.stringify({ taskId: idx === 0 ? 't1' : 't2' }),
                },
              ],
              finishReason: 'tool_calls',
            };
          }
          return { surface: 'chat-completions', text: '完成。', toolCalls: [], finishReason: 'stop' };
        });
        const service = ws.createService({ registry });

        const p1 = await service.run(
          buildBaseRunInput({ runId: 'run-inc-1', sessionId: 'sess-inc', incognito: true, input: '删除高数作业这条待办' }),
        );
        expect(p1.status).toBe('awaiting_approval');
        expect(ws.pendingRunRepo.getPendingRun('run-inc-1')).toBeNull();

        const r1 = await service.resume({
          runId: 'run-inc-1',
          providerPreset: 'deepseek',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-chat',
          nowIso: ANCHOR_NOW_ISO,
        });
        expect(r1.status).toBe('completed');
        expect(ws.store.data.tasks.find((t) => t.id === 't1')?.deletedAt).toBeTruthy();

        const p2 = await service.run(
          buildBaseRunInput({ runId: 'run-inc-2', sessionId: 'sess-inc', incognito: true, input: '删除英语听力这条待办' }),
        );
        expect(p2.status).toBe('awaiting_approval');
        const rej = await service.reject({ runId: 'run-inc-2', nowIso: ANCHOR_NOW_ISO });
        expect(rej.ok).toBe(true);
        expect(ws.store.data.tasks.find((t) => t.id === 't2')?.deletedAt).toBeFalsy();
      }

      // activeRunBySessionId lock release across finish, pause, error, and abort
      {
        const ws = track(createIsolatedWorkspace(seedTwoTasks()));
        let mode: 'slow' | 'pause' | 'error' | 'ok' = 'slow';
        let releaseSlow!: () => void;
        let notifyInFlight!: () => void;
        const inFlightReady = new Promise<void>((r) => {
          notifyInFlight = r;
        });

        const { registry } = createScriptedRegistry(async () => {
          if (mode === 'slow') {
            notifyInFlight();
            await new Promise<void>((r) => {
              releaseSlow = r;
            });
            return { surface: 'chat-completions', text: '慢请求结束', toolCalls: [], finishReason: 'stop' };
          }
          if (mode === 'pause') {
            return {
              surface: 'chat-completions',
              text: '',
              toolCalls: [{ id: 'c_lk_1', name: 'task.softDelete', argumentsRaw: JSON.stringify({ taskId: 't1' }) }],
              finishReason: 'tool_calls',
            };
          }
          if (mode === 'error') {
            throw new Error('simulated network fail');
          }
          return { surface: 'chat-completions', text: '正常完成', toolCalls: [], finishReason: 'stop' };
        });

        const service = ws.createService({ registry });

        const slowPromise = service.run(
          buildBaseRunInput({ runId: 'run-lk-slow', sessionId: 'sess-lk', input: '处理我的任务1' }),
        );
        await inFlightReady;
        const busyRes = await service.run(
          buildBaseRunInput({ runId: 'run-lk-busy', sessionId: 'sess-lk', input: '处理我的任务2' }),
        );
        expect(busyRes.ok).toBe(false);
        expect(busyRes.error?.code).toBe('SESSION_BUSY');
        releaseSlow();
        expect((await slowPromise).ok).toBe(true);

        mode = 'pause';
        const paused = await service.run(
          buildBaseRunInput({ runId: 'run-lk-pause', sessionId: 'sess-lk', input: '删掉高数作业' }),
        );
        expect(paused.status).toBe('awaiting_approval');

        mode = 'error';
        const errRes = await service.run(
          buildBaseRunInput({ runId: 'run-lk-err', sessionId: 'sess-lk', input: '先不管那个，看下今日安排' }),
        );
        expect(errRes.status).toBe('error');

        let abortReady!: () => void;
        const abortGate = new Promise<void>((r) => {
          abortReady = r;
        });
        let abortCalls = 0;
        const { registry: abortReg } = createScriptedRegistry(async (req) => {
          abortCalls += 1;
          if (abortCalls === 1) {
            abortReady();
            return await new Promise<ScriptedStepResponse>((_resolve, reject) => {
              req.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
            });
          }
          return { surface: 'chat-completions', text: '你好！', toolCalls: [], finishReason: 'stop' };
        });
        const abortService = ws.createService({ registry: abortReg });
        const abortRunPromise = abortService.run(
          buildBaseRunInput({ runId: 'run-lk-abort', sessionId: 'sess-lk2', input: '查今天任务' }),
        );
        await abortGate;
        cancelAIRun('run-lk-abort');
        expect((await abortRunPromise).status).toBe('cancelled');

        mode = 'ok';
        expect(
          (await service.run(buildBaseRunInput({ runId: 'run-lk-after-abort', sessionId: 'sess-lk', input: '查今天任务' }))).ok,
        ).toBe(true);
        expect(
          (await abortService.run(buildBaseRunInput({ runId: 'run-lk-after-abort-2', sessionId: 'sess-lk2', input: '你好' }))).ok,
        ).toBe(true);
      }
    });
  });

  // =========================================================================
  // SUITE 2: Full 50+ Tool Undo Integrity (writeTools + memory + notes + focus)
  // =========================================================================
  describe('2. Full-Tool Undo Integrity (50 writeTools + memory, notes, and focus.stop reversibility)', () => {
    it('executes and undoes EVERY single one of the 50 writeTools with zero state/FTS5/mirror drift', async () => {
      const toolCases: ReadonlyArray<{
        toolName: string;
        args: Record<string, unknown>;
        postExecAssert?: (ws: IsolatedTestContext, data: unknown) => void;
        postUndoAssert?: (ws: IsolatedTestContext) => void;
      }> = [
        {
          toolName: 'task.create',
          args: {
            title: 'Undo测试新建进度任务',
            dateMode: 'progress',
            startDate: ANCHOR_DATE,
            projectKind: 'stage',
            progressConfig: { type: 'count', total: 10, unit: '章' },
          },
          postExecAssert: (ws) => {
            expect(ws.store.data.tasks.some((t) => t.title === 'Undo测试新建进度任务')).toBe(true);
            expect(ws.ftsRepo.searchRecords({ query: 'Undo测试新建进度任务' }).length).toBeGreaterThan(0);
          },
          postUndoAssert: (ws) => {
            expect(ws.ftsRepo.searchRecords({ query: 'Undo测试新建进度任务' })).toHaveLength(0);
          },
        },
        {
          toolName: 'task.updateFields',
          args: { taskId: 'task-single-1', changes: { title: '高数错题改名测试', estimatedTime: 90 } },
        },
        { toolName: 'task.markStatus', args: { taskId: 'task-single-1', status: 'completed' } },
        {
          toolName: 'task.softDelete',
          args: { taskId: 'task-single-1' },
          postExecAssert: (ws) => {
            expect(ws.ftsRepo.searchRecords({ query: '微积分章节错题' }).some((h) => h.recordKey === 'task:task-single-1')).toBe(false);
          },
          postUndoAssert: (ws) => {
            expect(ws.ftsRepo.searchRecords({ query: '微积分章节错题' }).some((h) => h.recordKey === 'task:task-single-1')).toBe(true);
          },
        },
        {
          toolName: 'tasks.batch_reschedule',
          args: {
            items: [
              { taskId: 'task-single-1', planDate: '2026-12-25' },
              { taskId: 'task-single-2', planDate: '2026-12-26' },
            ],
          },
        },
        {
          toolName: 'tasks.batch_update',
          args: {
            items: [
              { taskId: 'task-single-1', changes: { quadrant: 'q4' } },
              { taskId: 'task-single-2', changes: { quadrant: 'q4' } },
            ],
          },
        },
        {
          toolName: 'sleep.upsert',
          args: { date: ANCHOR_DATE, bedTime: '23:15', wakeTime: '07:15', quality: 5, memo: '睡得香' },
        },
        { toolName: 'sleep.softDelete', args: { recordId: 'sleep-1' } },
        {
          toolName: 'diet.create',
          args: { name: '番茄炒蛋盖饭', date: ANCHOR_DATE, time: '12:15', mealType: 'lunch', healthScore: 4 },
        },
        { toolName: 'diet.update', args: { recordId: 'diet-1', name: '热牛奶燕麦粥', healthScore: 5 } },
        { toolName: 'diet.softDelete', args: { recordId: 'diet-1' } },
        { toolName: 'water.setAmount', args: { date: ANCHOR_DATE, amount: 250, time: '10:00' } },
        { toolName: 'water.softDeleteIntake', args: { date: ANCHOR_DATE, intakeId: 'intake-1' } },
        {
          toolName: 'habit.create',
          args: { title: '睡前阅读', type: 'time', goal: 20, unit: '分钟', timeOfDay: 'evening', frequency: { type: 'daily' } },
        },
        { toolName: 'habit.checkIn', args: { habitId: 'habit-1', date: ANCHOR_DATE, value: 1, note: '神清气爽' } },
        { toolName: 'habit.archive', args: { habitId: 'habit-1' } },
        {
          toolName: 'focusLog.create',
          args: { date: ANCHOR_DATE, startTime: '09:00', endTime: '09:45', tag: '高数', taskId: 'task-single-1' },
          postExecAssert: (ws) => {
            expect(ws.store.data.tasks.find((t) => t.id === 'task-single-1')?.timeSpent).toBe(75);
            expect(ws.store.data.dailyStats?.find((d) => d.date === ANCHOR_DATE)?.focusDuration).toBe(75);
          },
        },
        {
          toolName: 'focusLog.delete',
          args: { recordId: 'focus-1' },
          postExecAssert: (ws) => {
            expect(ws.store.data.tasks.find((t) => t.id === 'task-single-1')?.timeSpent).toBe(0);
            expect(ws.store.data.dailyStats?.find((d) => d.date === ANCHOR_DATE)?.focusDuration ?? 0).toBe(0);
          },
        },
        {
          toolName: 'journal.appendDailySummary',
          args: { date: ANCHOR_DATE, appendText: '今天完成全部测试工作。', mood: '充实', showInLibrary: true },
          postExecAssert: (ws) => {
            const mirrorFile = path.join(ws.journalRoot, '2026', '2026-12', `${ANCHOR_DATE}.md`);
            expect(existsSync(mirrorFile)).toBe(true);
            expect(readFileSync(mirrorFile, 'utf8')).toContain('今天完成全部测试工作');
          },
          postUndoAssert: (ws) => {
            const mirrorFile = path.join(ws.journalRoot, '2026', '2026-12', `${ANCHOR_DATE}.md`);
            expect(existsSync(mirrorFile)).toBe(false);
          },
        },
        {
          toolName: 'journal.replaceDay',
          args: { date: '2026-12-21', content: '完全重写后的昨日日记内容' },
          postExecAssert: (ws) => {
            const mirrorFile = path.join(ws.journalRoot, '2026', '2026-12', '2026-12-21.md');
            expect(readFileSync(mirrorFile, 'utf8')).toBe('完全重写后的昨日日记内容');
          },
          postUndoAssert: (ws) => {
            const mirrorFile = path.join(ws.journalRoot, '2026', '2026-12', '2026-12-21.md');
            expect(readFileSync(mirrorFile, 'utf8')).toBe('昨天完成微积分复习，状态不错。');
          },
        },
        {
          toolName: 'weeklyReview.append',
          args: { weekStartDate: '2026-12-14', weekEndDate: '2026-12-20', appendText: '补充周复盘思考' },
        },
        {
          toolName: 'weeklyReview.replace',
          args: { recordId: 'wr-1', content: '重写的周复盘全文', nextWeekPlan: '新下周计划' },
        },
        { toolName: 'weeklyReview.softDelete', args: { recordId: 'wr-1' } },
        {
          toolName: 'course.upsert',
          args: {
            name: '概率论与数理统计',
            semesterId: 'sem-1',
            teacher: '李老师',
            schedule: [{ dayOfWeek: 3, startTime: '10:00', endTime: '11:40', startWeek: 1, endWeek: 18 }],
          },
        },
        { toolName: 'course.softDelete', args: { courseId: 'course-1' } },
        {
          toolName: 'course.setException',
          args: { courseId: 'course-1', date: '2026-12-22', action: 'cancel', reason: '老师出差' },
        },
        {
          toolName: 'semester.upsert',
          args: { name: '2027春季学期', startDate: '2027-02-20', totalWeeks: 18, isCurrent: true },
        },
        {
          toolName: 'countdown.upsert',
          args: { title: '毕业答辩', targetDate: '2027-05-20', category: 'milestone' },
        },
        { toolName: 'countdown.softDelete', args: { countdownId: 'cd-1' } },
        {
          toolName: 'progress.log',
          args: { taskId: 'task-progress-1', value: 15, date: ANCHOR_DATE, note: '第二批15题' },
          postExecAssert: (ws) => {
            expect(ws.store.data.progressRecords).toHaveLength(2);
            expect(ws.store.data.tasks.find((t) => t.id === 'task-progress-1')?.progressConfig?.currentCount).toBe(35);
          },
          postUndoAssert: (ws) => {
            expect(ws.store.data.progressRecords).toHaveLength(1);
            expect(ws.store.data.tasks.find((t) => t.id === 'task-progress-1')?.progressConfig?.currentCount).toBe(20);
          },
        },
        { toolName: 'task.restore', args: { taskId: 'task-deleted-1' } },
        {
          toolName: 'taskOccurrence.upsert',
          args: { taskId: 'task-recurring-1', date: ANCHOR_DATE, status: 'completed', title: '今日背单词完成' },
        },
        {
          toolName: 'taskProgress.set_status',
          args: { taskId: 'task-progress-1', status: 'completed', date: ANCHOR_DATE },
        },
        { toolName: 'taskProgress.soft_delete', args: { recordId: 'prog-1' } },
        {
          toolName: 'focusLog.replace',
          args: { recordId: 'focus-1', date: ANCHOR_DATE, startTime: '08:00', endTime: '09:00', tag: '高数进阶' },
        },
        { toolName: 'focusLog.restore', args: { recordId: 'focus-deleted-1' } },
        { toolName: 'habit.update', args: { habitId: 'habit-1', title: '晨间拉伸与深呼吸', goal: 2 } },
        { toolName: 'habitRecord.soft_delete', args: { recordId: 'hrec-1' } },
        { toolName: 'dietFavorite.upsert', args: { name: '黑咖啡全麦吐司', tags: ['light'], feeling: 'perfect' } },
        { toolName: 'dietFavorite.soft_delete', args: { favoriteId: 'fav-1' } },
        { toolName: 'water.set_goal', args: { date: ANCHOR_DATE, goal: 2500, syncGlobalDefault: true } },
        { toolName: 'water.restore_intake', args: { date: ANCHOR_DATE, intakeId: 'intake-deleted-1' } },
        {
          toolName: 'sleep.batch_upsert',
          args: {
            records: [
              { date: '2026-12-20', bedTime: '23:00', wakeTime: '07:00', quality: 4 },
              { date: '2026-12-21', bedTime: '23:45', wakeTime: '07:45', quality: 5 },
            ],
          },
        },
        { toolName: 'semester.soft_delete', args: { semesterId: 'sem-1' } },
        { toolName: 'courseException.soft_delete', args: { exceptionId: 'cex-1' } },
        { toolName: 'journal.update_meta', args: { date: '2026-12-21', mood: '平静', starred: true } },
        {
          toolName: 'reflectionLetter.generate_or_save',
          args: {
            weekStart: '2026-12-21',
            weekEnd: '2026-12-27',
            observations: [{ text: '本周按计划推进' }],
            suggestedAction: { title: '继续保持规律作息' },
            encouragement: '加油',
          },
        },
        {
          toolName: 'reflectionLetter.act',
          args: { letterId: 'rl-1', action: 'confirm', createTask: true },
          postExecAssert: (ws) => {
            expect(ws.store.data.tasks.some((t) => t.title.includes('固定上午复习线代'))).toBe(true);
          },
        },
        { toolName: 'reflectionLetter.soft_delete', args: { letterId: 'rl-1' } },
        {
          toolName: 'settings.update_public',
          args: { patch: { general: { username: '测试用户新昵称' }, ai: { replyLength: 'concise' } } },
        },
      ];

      expect(toolCases).toHaveLength(50);

      for (let i = 0; i < toolCases.length; i += 1) {
        const tc = toolCases[i]!;
        const ws = track(createIsolatedWorkspace(buildRichBaseData()));
        const service = ws.createService();
        const toolBus = service.getToolBus();

        await ws.mutateDB((draft) => ({ changedKeys: ['journals'], result: draft.journals }));
        const existingJournal = ws.store.data.journals['2026-12-21'];
        if (existingJournal) {
          await syncJournalMirror(ws.journalRoot, '2026-12-21', existingJournal.lifeLog, {
            showInLibrary: existingJournal.showInLibrary,
          });
        }

        const before = snapshotComparableState(ws);
        const ctx: AgentToolContext = {
          runId: `undo-run-${i}`,
          sessionId: `undo-sess-${i}`,
          nowIso: ANCHOR_NOW_ISO,
          userInput: '测试撤销',
          bypassHitlWithSnapshot: true,
        };

        const outcome = await toolBus.executeToolCall(
          { id: `call-undo-${i}`, name: tc.toolName, args: tc.args },
          ctx,
        );
        expect(outcome.kind, `${tc.toolName} execution`).toBe('ok');
        if (outcome.kind !== 'ok' || !outcome.undoToken) {
          throw new Error(`Tool ${tc.toolName} missing undoToken`);
        }

        tc.postExecAssert?.(ws, outcome.data);

        const undoRes = await service.undo({ undoToken: outcome.undoToken, summary: outcome.summary });
        expect(undoRes.ok, `Undo failed for ${tc.toolName}: ${undoRes.message}`).toBe(true);

        tc.postUndoAssert?.(ws);

        const after = snapshotComparableState(ws);
        expect(after.data.tasks.length, `${tc.toolName} tasks count`).toBe(before.data.tasks.length);
        expect(after.data.progressRecords?.length ?? 0, `${tc.toolName} progressRecords count`).toBe(
          before.data.progressRecords?.length ?? 0,
        );
        expect(after.data.taskOccurrences?.length ?? 0, `${tc.toolName} taskOccurrences count`).toBe(
          before.data.taskOccurrences?.length ?? 0,
        );
        expect(after.data.focusLogs.length, `${tc.toolName} focusLogs count`).toBe(before.data.focusLogs.length);
        expect(after.data.dailyStats?.length ?? 0, `${tc.toolName} dailyStats count`).toBe(
          before.data.dailyStats?.length ?? 0,
        );
        expect(Object.keys(after.data.journals).length, `${tc.toolName} journals count`).toBe(
          Object.keys(before.data.journals).length,
        );
        expect(after.ftsRows, `${tc.toolName} FTS5 exact match`).toEqual(before.ftsRows);

        const stripVolatile = (v: unknown) =>
          JSON.parse(
            JSON.stringify(v, (prop, val) => {
              if (prop === 'updatedAt') return '<TS>';
              if (prop === 'deletedAt' && val === null) return undefined;
              return val;
            }),
          );
        for (const key of Object.keys(before.data) as Array<keyof DBData>) {
          expect(stripVolatile(after.data[key]), `${tc.toolName} field parity on ${String(key)}`).toEqual(
            stripVolatile(before.data[key]),
          );
        }
      }
    });

    it('enforces partial undo, double-undo safety, and post-write conflict protection with force override', async () => {
      // Partial undo (3 Tier A writes in 1 turn, undo only 2nd) + double-undo safety
      {
        const ws = track(createIsolatedWorkspace(buildRichBaseData()));
        const service = ws.createService();
        const toolBus = service.getToolBus();
        const ctx: AgentToolContext = {
          runId: 'partial-undo-run',
          sessionId: 'partial-undo-sess',
          nowIso: ANCHOR_NOW_ISO,
          userInput: '测试部分撤销',
          bypassHitlWithSnapshot: true,
        };

        const o1 = await toolBus.executeToolCall(
          { id: 'pu-1', name: 'task.create', args: { title: '任务A', planDate: ANCHOR_DATE } },
          ctx,
        );
        const o2 = await toolBus.executeToolCall(
          { id: 'pu-2', name: 'task.create', args: { title: '任务B', planDate: ANCHOR_DATE } },
          ctx,
        );
        const o3 = await toolBus.executeToolCall(
          { id: 'pu-3', name: 'task.create', args: { title: '任务C', planDate: ANCHOR_DATE } },
          ctx,
        );
        expect(o1.kind === 'ok' && o2.kind === 'ok' && o3.kind === 'ok').toBe(true);
        if (o2.kind !== 'ok' || !o2.undoToken) throw new Error('expected undoToken');

        const u2 = await service.undo({ undoToken: o2.undoToken });
        expect(u2.ok).toBe(true);
        expect(ws.store.data.tasks.some((t) => t.title === '任务A')).toBe(true);
        expect(ws.store.data.tasks.some((t) => t.title === '任务B')).toBe(false);
        expect(ws.store.data.tasks.some((t) => t.title === '任务C')).toBe(true);

        // Second undo detects record already changed/absent and refuses cleanly
        const u2Again = await service.undo({ undoToken: o2.undoToken });
        expect(u2Again.ok).toBe(false);
        expect(u2Again.conflict).toBe(true);
      }

      // Undo after manual user edit triggers conflict protection, preserves manual edit, and succeeds with force: true
      {
        const ws = track(createIsolatedWorkspace(buildRichBaseData()));
        const service = ws.createService();
        const toolBus = service.getToolBus();
        const ctx: AgentToolContext = {
          runId: 'edit-after-undo-run',
          sessionId: 'edit-after-undo-sess',
          nowIso: ANCHOR_NOW_ISO,
          userInput: '测试手动编辑后撤销冲突',
          bypassHitlWithSnapshot: true,
        };

        const oUpd = await toolBus.executeToolCall(
          { id: 'eu-1', name: 'task.updateFields', args: { taskId: 'task-single-1', changes: { title: 'AI改的名字' } } },
          ctx,
        );
        expect(oUpd.kind).toBe('ok');
        if (oUpd.kind !== 'ok' || !oUpd.undoToken) throw new Error('expected undoToken');

        await ws.mutateDB((draft) => {
          const task = draft.tasks.find((t) => t.id === 'task-single-1')!;
          task.title = '用户后来亲自修改的新标题';
          task.updatedAt = '2026-12-22T12:00:00.000Z';
          return { changedKeys: ['tasks'], result: null };
        });

        const undoAfterEdit = await service.undo({ undoToken: oUpd.undoToken });
        expect(undoAfterEdit).toMatchObject({
          ok: false,
          conflict: true,
          conflictMessage: UNDO_POST_WRITE_CONFLICT_MESSAGE,
        });
        expect(ws.store.data.tasks.find((t) => t.id === 'task-single-1')?.title).toBe('用户后来亲自修改的新标题');

        // Explicit force override restores original title
        const forcedUndo = await service.undo({ undoToken: oUpd.undoToken, force: true });
        expect(forcedUndo.ok).toBe(true);
        expect(ws.store.data.tasks.find((t) => t.id === 'task-single-1')?.title).toBe('高数错题整理');
      }
    });

    it('verifies multi-domain reversibility across memoryTools, notesTools, and focus.stop({ save: true })', async () => {
      const ws = track(createIsolatedWorkspace(buildRichBaseData()));
      let fakeNowMs = new Date(ANCHOR_NOW_ISO).getTime();
      let focusSeq = 1;
      const runtime = createFocusSessionRuntime({
        addFocusSession: async (log) => {
          await ws.mutateDB((draft) => {
            const createdLog: FocusLog = { ...log, id: `live-focus-${focusSeq++}` };
            draft.focusLogs.push(createdLog);
            draft.dailyStats = buildDailyStatsFromFocusLogs(draft.focusLogs);
            if (log.taskId) {
              draft.tasks = draft.tasks.map((task) =>
                task.id === log.taskId
                  ? { ...task, timeSpent: (task.timeSpent || 0) + log.duration, updatedAt: ANCHOR_NOW_ISO }
                  : task,
              );
            }
            return { changedKeys: ['focusLogs', 'dailyStats', 'tasks'], result: null };
          });
        },
        now: () => fakeNowMs,
        setInterval: (() => 1) as unknown as typeof setInterval,
        clearInterval: vi.fn() as unknown as typeof clearInterval,
      });
      focusRuntimes.push(runtime);

      const service = ws.createService({ focusRuntime: runtime });
      const toolBus = service.getToolBus();
      const ctx: AgentToolContext = {
        runId: 'multi-domain-undo-run',
        sessionId: 'multi-domain-undo-sess',
        nowIso: ANCHOR_NOW_ISO,
        userInput: '测试多域撤销',
        bypassHitlWithSnapshot: true,
      };

      // 1. memory.save_fact -> undo -> deleted
      const memSave = await toolBus.executeToolCall(
        {
          id: 'md-mem-save',
          name: 'memory.save_fact',
          args: { domain: 'study', title: '晚间习惯', content: '每天晚上8点复习高数1小时' },
        },
        ctx,
      );
      expect(memSave.kind).toBe('ok');
      if (memSave.kind !== 'ok' || !memSave.undoToken) throw new Error('memory.save_fact must emit undoToken');
      const savedMemId = (memSave.data as { memoryId: string }).memoryId;
      expect(ws.memoryRepo.getMemoryItem(savedMemId)).not.toBeNull();
      expect((await service.undo({ undoToken: memSave.undoToken })).ok).toBe(true);
      expect(ws.memoryRepo.getMemoryItem(savedMemId)).toBeNull();

      // 2. memory.update & memory.forget (soft forget + restore via undo)
      const seededMem = ws.memoryRepo.addMemoryItem({
        memoryType: 'semantic',
        domain: 'study',
        title: '背单词节律',
        content: '每天早晨 07:30 背 30 个单词',
        createdAt: ANCHOR_NOW_ISO,
      });
      const memUpd = await toolBus.executeToolCall(
        { id: 'md-mem-upd', name: 'memory.update', args: { memoryId: seededMem.id, title: '改名后的节律', pinned: true } },
        ctx,
      );
      expect(memUpd.kind).toBe('ok');
      if (memUpd.kind !== 'ok' || !memUpd.undoToken) throw new Error('memory.update must emit undoToken');
      expect((await service.undo({ undoToken: memUpd.undoToken })).ok).toBe(true);
      expect(ws.memoryRepo.getMemoryItem(seededMem.id)?.title).toBe('背单词节律');
      expect(ws.memoryRepo.getMemoryItem(seededMem.id)?.pinned).toBe(false);

      const memForget = await toolBus.executeToolCall(
        { id: 'md-mem-forget', name: 'memory.forget', args: { memoryId: seededMem.id, reason: '暂不需要' } },
        ctx,
      );
      expect(memForget.kind).toBe('ok');
      if (memForget.kind !== 'ok' || !memForget.undoToken) throw new Error('memory.forget must emit undoToken');
      expect(ws.memoryRepo.getMemoryItem(seededMem.id)).toBeNull();
      expect((await service.undo({ undoToken: memForget.undoToken })).ok).toBe(true);
      expect(ws.memoryRepo.getMemoryItem(seededMem.id)?.title).toBe('背单词节律');

      // 3. notesTools reversibility: create_note, update_note, rename, soft_delete -> undo cleanly + FTS synced
      const noteCreate = await toolBus.executeToolCall(
        { id: 'md-note-create', name: 'notes.create_note', args: { relativePath: 'undo-suite/plan.md', content: '# 计划\n第一版' } },
        ctx,
      );
      expect(noteCreate.kind).toBe('ok');
      if (noteCreate.kind !== 'ok' || !noteCreate.undoToken) throw new Error('notes.create_note must emit undoToken');
      expect(existsSync(path.join(ws.notesRoot, 'undo-suite', 'plan.md'))).toBe(true);

      const noteUpd = await toolBus.executeToolCall(
        { id: 'md-note-upd', name: 'notes.update_note', args: { relativePath: 'undo-suite/plan.md', content: '# 计划\n第二版' } },
        ctx,
      );
      expect(noteUpd.kind).toBe('ok');
      if (noteUpd.kind !== 'ok' || !noteUpd.undoToken) throw new Error('notes.update_note must emit undoToken');
      expect((await service.undo({ undoToken: noteUpd.undoToken })).ok).toBe(true);
      expect(readFileSync(path.join(ws.notesRoot, 'undo-suite', 'plan.md'), 'utf8')).toBe('# 计划\n第一版');

      const noteRename = await toolBus.executeToolCall(
        { id: 'md-note-rename', name: 'notes.rename', args: { sourcePath: 'undo-suite/plan.md', targetPath: 'undo-suite/plan-v2.md' } },
        ctx,
      );
      expect(noteRename.kind).toBe('ok');
      if (noteRename.kind !== 'ok' || !noteRename.undoToken) throw new Error('notes.rename must emit undoToken');
      expect((await service.undo({ undoToken: noteRename.undoToken })).ok).toBe(true);
      expect(existsSync(path.join(ws.notesRoot, 'undo-suite', 'plan.md'))).toBe(true);

      const noteDel = await toolBus.executeToolCall(
        { id: 'md-note-del', name: 'notes.soft_delete', args: { relativePath: 'undo-suite/plan.md' } },
        ctx,
      );
      expect(noteDel.kind).toBe('ok');
      if (noteDel.kind !== 'ok' || !noteDel.undoToken) throw new Error('notes.soft_delete (controlled trash) must emit undoToken');
      expect(existsSync(path.join(ws.notesRoot, 'undo-suite', 'plan.md'))).toBe(false);
      expect((await service.undo({ undoToken: noteDel.undoToken })).ok).toBe(true);
      expect(readFileSync(path.join(ws.notesRoot, 'undo-suite', 'plan.md'), 'utf8')).toBe('# 计划\n第一版');

      expect((await service.undo({ undoToken: noteCreate.undoToken })).ok).toBe(true);
      expect(existsSync(path.join(ws.notesRoot, 'undo-suite', 'plan.md'))).toBe(false);

      // 4. focus.stop({ save: true }) emits undoToken and rolls back focusLog + task.timeSpent + dailyStats
      const beforeFocusCount = ws.store.data.focusLogs.length;
      const beforeTaskTime = ws.store.data.tasks.find((t) => t.id === 'task-single-1')?.timeSpent ?? 0;

      const fStart = await toolBus.executeToolCall(
        {
          id: 'md-focus-start',
          name: 'focus.start',
          args: { mode: 'pomodoro', customMinutes: 25, selection: { type: 'task', taskId: 'task-single-1', label: '高数错题整理' } },
        },
        ctx,
      );
      expect(fStart.kind).toBe('ok');
      if (fStart.kind === 'ok') {
        expect(fStart.undoToken).toBeUndefined();
      }
      fakeNowMs += 15 * 60_000;
      const fStop = await toolBus.executeToolCall(
        { id: 'md-focus-stop', name: 'focus.stop', args: { save: true, completed: true } },
        ctx,
      );
      expect(fStop.kind).toBe('ok');
      if (fStop.kind !== 'ok' || !fStop.undoToken) throw new Error('focus.stop({ save: true }) must emit undoToken');
      expect(ws.store.data.focusLogs.length).toBe(beforeFocusCount + 1);
      expect(ws.store.data.tasks.find((t) => t.id === 'task-single-1')?.timeSpent).toBe(beforeTaskTime + 15);

      expect((await service.undo({ undoToken: fStop.undoToken })).ok).toBe(true);
      expect(ws.store.data.focusLogs.length).toBe(beforeFocusCount);
      expect(ws.store.data.tasks.find((t) => t.id === 'task-single-1')?.timeSpent).toBe(beforeTaskTime);
    });
  });

  // =========================================================================
  // SUITE 3: Mid-Run Cancellation & Error Recovery
  // =========================================================================
  describe('3. Mid-Run Cancellation & Error Recovery', () => {
    const seedTaskDB = (): DBData =>
      createEmptyDBData({
        tasks: [
          {
            id: 't-cancel-1',
            title: '整理项目资料',
            status: 'todo',
            scene: 'study',
            quadrant: 'q1',
            planDate: ANCHOR_DATE,
            startDate: ANCHOR_DATE,
            dateMode: 'single',
            isDailyPlan: true,
            estimatedTime: 30,
            timeSpent: 0,
            createdAt: '2026-12-20T08:00:00.000Z',
            updatedAt: '2026-12-20T08:00:00.000Z',
          },
        ],
      });

    it('aborts mid-SSE stream cleanly and recovers immediately on the next turn', async () => {
      const ws = track(createIsolatedWorkspace(seedTaskDB()));
      const runId = 'run-abort-stream-1';
      let firstChunkSent!: () => void;
      const firstChunkGate = new Promise<void>((r) => {
        firstChunkSent = r;
      });
      let streamCancelledByClient = false;
      let fetchAttempt = 0;

      const fakeFetch: typeof fetch = async (_input, init) => {
        fetchAttempt += 1;
        if (fetchAttempt === 1) {
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(
                buildSseChunk({
                  id: 'chatcmpl-1',
                  choices: [{ index: 0, delta: { role: 'assistant', content: '正在帮你整理' }, finish_reason: null }],
                }),
              );
              firstChunkSent();
              init?.signal?.addEventListener(
                'abort',
                () => {
                  streamCancelledByClient = true;
                  try {
                    controller.close();
                  } catch {
                    // ignore
                  }
                },
                { once: true },
              );
            },
            cancel() {
              streamCancelledByClient = true;
            },
          });
          return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
        }

        const stream2 = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(
              buildSseChunk({
                id: 'chatcmpl-2',
                choices: [{ index: 0, delta: { role: 'assistant', content: '恢复正常，继续服务。' }, finish_reason: null }],
              }),
            );
            controller.enqueue(
              buildSseChunk({
                id: 'chatcmpl-2',
                choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
              }),
            );
            controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
            controller.close();
          },
        });
        return new Response(stream2, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
      };

      const registry = createProviderRegistry({ fetchImpl: fakeFetch });
      const deltas: Array<{ kind: string; payload: string }> = [];
      const service = ws.createService({
        registry,
        onStreamDelta: (_id, event) => deltas.push(event),
      });

      const runPromise = service.run(
        buildBaseRunInput({
          runId,
          sessionId: 'sess-stream-abort',
          input: '帮我查一下今天待办整理项目资料',
          enableStreaming: true,
        }),
      );

      await firstChunkGate;
      await new Promise((r) => setTimeout(r, 20));
      expect(cancelAIRun(runId)).toBe(true);

      const res1 = await runPromise;
      expect(res1.ok).toBe(false);
      expect(res1.status).toBe('cancelled');
      expect(res1.error?.code).toBe('cancelled');
      expect(streamCancelledByClient).toBe(true);
      expect(deltas.some((d) => d.kind === 'text-delta')).toBe(true);

      const res2 = await service.run(
        buildBaseRunInput({
          runId: 'run-after-stream-abort',
          sessionId: 'sess-stream-abort',
          input: '现在呢，帮我看看整理项目资料',
          enableStreaming: true,
        }),
      );
      expect(res2.ok).toBe(true);
      expect(res2.status).toBe('completed');
      expect(res2.replyText).toContain('恢复正常');
    });

    it('aborts mid-tool execution, skips remaining tools, releases session lock, and recovers on next turn', async () => {
      const ws = track(createIsolatedWorkspace(seedTaskDB()));
      let toolStarted!: () => void;
      const toolStartedGate = new Promise<void>((r) => {
        toolStarted = r;
      });

      let stepIdx = 0;
      const { registry } = createScriptedRegistry(async () => {
        stepIdx += 1;
        if (stepIdx === 1) {
          return {
            surface: 'chat-completions',
            text: '',
            toolCalls: [
              {
                id: 'call_j_slow',
                name: 'journal.appendDailySummary',
                argumentsRaw: JSON.stringify({ date: ANCHOR_DATE, appendText: '中断测试日记' }),
              },
              {
                id: 'call_t_after',
                name: 'task.create',
                argumentsRaw: JSON.stringify({ title: '不该被创建的任务', planDate: ANCHOR_DATE }),
              },
            ],
            finishReason: 'tool_calls',
          };
        }
        return { surface: 'chat-completions', text: '下一轮正常完成。', toolCalls: [], finishReason: 'stop' };
      });

      const service = ws.createService({
        registry,
        onJournalMutated: async () => {
          toolStarted();
          await new Promise((r) => setTimeout(r, 80));
        },
      });

      const runPromise = service.run(
        buildBaseRunInput({
          runId: 'run-abort-mid-tool',
          sessionId: 'sess-tool-abort',
          input: '帮我记录今天的日记并新建任务',
        }),
      );

      await toolStartedGate;
      cancelAIRun('run-abort-mid-tool');

      const res1 = await runPromise;
      expect(res1.status).toBe('cancelled');
      expect(res1.error?.code).toBe('cancelled');
      expect(ws.store.data.tasks.some((t) => t.title === '不该被创建的任务')).toBe(false);

      const res2 = await service.run(
        buildBaseRunInput({
          runId: 'run-after-tool-abort',
          sessionId: 'sess-tool-abort',
          input: '帮我看看今天任务',
        }),
      );
      expect(res2.ok).toBe(true);
      expect(res2.status).toBe('completed');
    });

    it('classifies HTTP 429, HTTP 500, and timeout without leaking API keys, and releases locks cleanly (including during resume)', async () => {
      const secretKey = 'sk-secret-do-not-leak-9876543210';
      const cases: ReadonlyArray<{ name: string; status?: number; body?: unknown; timeout?: boolean; expectedCode: string }> = [
        {
          name: 'http_429_rate_limit',
          status: 429,
          body: { error: { message: `Rate limit exceeded for key ${secretKey}` } },
          expectedCode: 'rate-limit',
        },
        {
          name: 'http_500_server_error',
          status: 500,
          body: { error: { message: `Internal error with bearer ${secretKey}` } },
          expectedCode: 'server-error',
        },
        { name: 'timeout_error', timeout: true, expectedCode: 'timeout' },
      ];

      for (const c of cases) {
        const ws = track(createIsolatedWorkspace(seedTaskDB()));
        let attempt = 0;
        let recoverNextRun = false;

        const fakeFetch: typeof fetch = async () => {
          attempt += 1;
          if (!recoverNextRun) {
            if (c.timeout) {
              const err = new Error('request timed out');
              err.name = 'TimeoutError';
              throw err;
            }
            return new Response(JSON.stringify(c.body), {
              status: c.status,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return new Response(
            JSON.stringify({
              id: 'chatcmpl-recover',
              choices: [{ index: 0, message: { role: 'assistant', content: '已恢复正常。' }, finish_reason: 'stop' }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        };

        const registry = createProviderRegistry({ fetchImpl: fakeFetch });
        const service = ws.createService({ registry, getApiKey: () => secretKey });

        const errRes = await service.run(
          buildBaseRunInput({
            runId: `run-err-${c.name}`,
            sessionId: `sess-err-${c.name}`,
            input: '整理项目资料',
            enableStreaming: false,
          }),
        );
        expect(errRes.ok).toBe(false);
        expect(errRes.status).toBe('error');
        expect(errRes.error?.code).toBe(c.expectedCode);
        expect(errRes.error?.retryable).toBe(true);
        expect(errRes.error?.message).not.toContain(secretKey);
        expect(JSON.stringify(errRes)).not.toContain(secretKey);
        if (c.status === 429) {
          // LLM-09: 持续 429 会先执行有界退避重试（默认最多 2 次重试共 3 次请求），耗尽后才失败。
          expect(attempt).toBe(3);
        }

        recoverNextRun = true;
        const okRes = await service.run(
          buildBaseRunInput({
            runId: `run-ok-${c.name}`,
            sessionId: `sess-err-${c.name}`,
            input: '整理项目资料',
            enableStreaming: false,
          }),
        );
        expect(okRes.ok).toBe(true);
        expect(okRes.status).toBe('completed');
        expect(okRes.replyText).toContain('已恢复正常');
      }

      // Downstream timeout during resume after approved mutation still releases session lock and records toolTrace
      {
        const ws = track(createIsolatedWorkspace(seedTaskDB()));
        let step = 0;
        const { registry } = createScriptedRegistry(async () => {
          step += 1;
          if (step === 1) {
            return {
              surface: 'chat-completions',
              text: '',
              toolCalls: [
                { id: 'c_res_err', name: 'task.softDelete', argumentsRaw: JSON.stringify({ taskId: 't-cancel-1' }) },
              ],
              finishReason: 'tool_calls',
            };
          }
          if (step === 2) {
            const err = new Error('downstream 500 after mutation');
            err.name = 'TimeoutError';
            throw err;
          }
          return { surface: 'chat-completions', text: '新对话恢复。', toolCalls: [], finishReason: 'stop' };
        });
        const service = ws.createService({ registry });
        const paused = await service.run(
          buildBaseRunInput({ runId: 'run-res-err', sessionId: 'sess-res-err', input: '删除整理项目资料' }),
        );
        expect(paused.status).toBe('awaiting_approval');

        const resErr = await service.resume({
          runId: 'run-res-err',
          providerPreset: 'deepseek',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-chat',
          nowIso: ANCHOR_NOW_ISO,
        });
        expect(resErr.ok).toBe(false);
        expect(resErr.toolTrace.length).toBeGreaterThanOrEqual(1);
        expect(ws.pendingRunRepo.getPendingRun('run-res-err')?.status).toBe('resumed');

        const followUp = await service.run(
          buildBaseRunInput({ runId: 'run-res-followup', sessionId: 'sess-res-err', input: '你好' }),
        );
        expect(followUp.ok).toBe(true);
      }
    });
  });

  // =========================================================================
  // SUITE 4: 1-Year Large DB + Dirty/Legacy Data Stress Benchmark
  // =========================================================================
  describe('4. 1-Year Large DB + Dirty/Legacy Data Stress', () => {
    it('normalizes dirty legacy records, prunes orphan progressRecords, and keeps all analytics/FTS/notes queries under budget', async () => {
      const rawData = buildOneYearDirtyDataset();
      const ws = track(createIsolatedWorkspace(rawData));

      // Orphan progressRecords pointing to non-existent tasks must be pruned by normalizeStoredDBSnapshot
      expect(ws.store.data.progressRecords).toHaveLength(0);
      expect(ws.store.data.tasks).toHaveLength(260);
      expect(Object.keys(ws.store.data.journals)).toHaveLength(120);

      // Seed 55 nested notes
      const metaDocs: Record<string, { tags: string[]; starred?: boolean }> = {};
      for (let i = 0; i < 55; i += 1) {
        const folder = i % 3 === 0 ? 'study/math' : i % 3 === 1 ? 'projects/compiler' : 'life/reading';
        const relPath = `${folder}/note-${i}.md`;
        const absPath = path.join(ws.notesRoot, relPath);
        mkdirSync(path.dirname(absPath), { recursive: true });
        const content = `# 笔记 ${i}\n\n这里记录了编译原理词法分析、微积分重难点以及阅读感悟 #${i}。\n`;
        writeFileSync(absPath, content, 'utf8');
        metaDocs[relPath] = {
          tags: i % 2 === 0 ? ['考研', '重点'] : ['读书'],
          starred: i % 5 === 0,
        };
        ws.ftsRepo.upsertNoteIndex({
          notePath: relPath,
          title: `note-${i}`,
          content,
          tags: metaDocs[relPath]!.tags,
        });
      }
      await writeNotesMetaToRoot(ws.notesRoot, { version: 1, docs: metaDocs });

      // Seed 85 memories
      for (let i = 0; i < 85; i += 1) {
        const isCommitment = i >= 75 && i < 78;
        ws.memoryRepo.addMemoryItem({
          memoryType: i % 3 === 0 ? 'episodic' : i % 3 === 1 ? 'semantic' : 'procedural',
          domain: isCommitment ? 'soft_commitment' : i % 2 === 0 ? 'study' : 'lifestyle',
          title: isCommitment ? `软承诺_${i}` : `记忆事实_${i}`,
          content: isCommitment
            ? `每天 23:30 前放下手机准备休息（第${i}项）`
            : `每天上午 09:00 在图书馆复习高数或编译原理 ${30 + (i % 60)} 分钟`,
          tags: ['压测', `tag-${i % 10}`],
          importance: (i % 10) + 1,
          status: i >= 78 && i < 82 ? 'archived' : 'active',
          privacyLevel: i >= 82 ? 'excluded_from_ai' : 'standard',
          createdAt: `${isoDayOffset(ANCHOR_DATE, -(i % 90))}T10:00:00.000Z`,
          lastConfirmedAt: `${isoDayOffset(ANCHOR_DATE, -(i % 45))}T10:00:00.000Z`,
        });
      }

      const service = ws.createService();
      const toolBus = service.getToolBus();
      const ctx: AgentToolContext = {
        runId: 'stress-run-1',
        sessionId: 'stress-sess-1',
        nowIso: ANCHOR_NOW_ISO,
        userInput: '大库压测',
      };

      const timeOp = async <T>(name: string, fn: () => Promise<T> | T): Promise<T> => {
        const t0 = performance.now();
        const res = await fn();
        const ms = performance.now() - t0;
        expect(ms, `${name} exceeded 3000ms budget (${Math.round(ms)}ms)`).toBeLessThan(3000);
        return res;
      };

      const ftsRes = await timeOp('records.search_fulltext', () =>
        toolBus.executeToolCall({ id: 's-fts', name: 'records.search_fulltext', args: { query: '微积分重点', limit: 20 } }, ctx),
      );
      expect(ftsRes.kind).toBe('ok');

      const snapRes = await timeOp('context.get_daily_snapshot', () =>
        toolBus.executeToolCall({ id: 's-snap', name: 'context.get_daily_snapshot', args: { date: ANCHOR_DATE } }, ctx),
      );
      expect(snapRes.kind).toBe('ok');

      const budgetRes = await timeOp('planning.get_energy_budget', () =>
        toolBus.executeToolCall({ id: 's-budget', name: 'planning.get_energy_budget', args: { startDate: ANCHOR_DATE } }, ctx),
      );
      expect(budgetRes.kind).toBe('ok');

      const corrRes = await timeOp('patterns.correlate', () =>
        toolBus.executeToolCall(
          {
            id: 's-corr',
            name: 'patterns.correlate',
            args: { dimensions: ['sleep', 'focus', 'mood', 'water'], startDate: isoDayOffset(ANCHOR_DATE, -89), endDate: ANCHOR_DATE },
          },
          ctx,
        ),
      );
      expect(corrRes.kind).toBe('ok');

      const consolRes = await timeOp('consolidateOfflineMemories', () =>
        consolidateOfflineMemories({
          dbData: ws.store.data,
          memoryRepo: ws.memoryRepo,
          lookbackDays: 60,
          nowIso: ANCHOR_NOW_ISO,
        }),
      );
      expect(consolRes).toBeDefined();

      // Malformed progressConfig.total (NaN/0) must be sanitized cleanly in records.query
      const queryRes = await timeOp('records.query', () =>
        toolBus.executeToolCall({ id: 's-query', name: 'records.query', args: { collection: 'tasks', limit: 50 } }, ctx),
      );
      expect(queryRes.kind).toBe('ok');
      if (queryRes.kind === 'ok') {
        const items = (queryRes.data as { items?: Array<{ id: string; progressSummary?: { total: unknown } }> })?.items ?? [];
        for (const item of items) {
          if (item.progressSummary) {
            expect(item.progressSummary.total).not.toBeNull();
            expect(Number.isNaN(item.progressSummary.total)).toBe(false);
          }
        }
      }

      const treeRes = await timeOp('notes.list_tree', () =>
        toolBus.executeToolCall({ id: 's-tree', name: 'notes.list_tree', args: { maxDepth: 6 } }, ctx),
      );
      expect(treeRes.kind).toBe('ok');

      const noteSearchRes = await timeOp('notes.search', () =>
        toolBus.executeToolCall({ id: 's-nsearch', name: 'notes.search', args: { query: '词法分析', limit: 20 } }, ctx),
      );
      expect(noteSearchRes.kind).toBe('ok');
      expect((noteSearchRes.kind === 'ok' ? (noteSearchRes.data as { total?: number })?.total : 0) ?? 0).toBeGreaterThan(0);
    });
  });

  // =========================================================================
  // SUITE 5: Privacy, Credentials, Path Traversal & External Lease Redlines
  // =========================================================================
  describe('5. Privacy, Credential, Path Traversal & External Lease Redlines', () => {
    it('enforces user_locked, user_edited, excluded_from_ai, local_only, audit sanitization, and incognito isolation', async () => {
      const ws = track(createIsolatedWorkspace(createEmptyDBData()));

      ws.memoryRepo.upsertProfileField({
        fieldKey: 'sleep_target',
        category: 'sleep',
        label: '入睡目标',
        valueText: '23:00',
        actor: 'user',
        authority: 'user_locked',
        privacyLevel: 'standard',
        nowIso: ANCHOR_NOW_ISO,
      });
      ws.memoryRepo.upsertProfileField({
        fieldKey: 'wake_target',
        category: 'sleep',
        label: '起床目标',
        valueText: '07:00',
        actor: 'user',
        authority: 'user_edited',
        privacyLevel: 'standard',
        nowIso: ANCHOR_NOW_ISO,
      });
      ws.memoryRepo.upsertProfileField({
        fieldKey: 'secret_medical_note',
        category: 'health',
        label: '私密健康备注',
        valueText: '用户绝对隐藏健康状态_EXCLUDED_TOKEN',
        actor: 'user',
        authority: 'user_locked',
        privacyLevel: 'excluded_from_ai',
        nowIso: ANCHOR_NOW_ISO,
      });

      const excludedMem = ws.memoryRepo.addMemoryItem({
        memoryType: 'semantic',
        domain: 'life',
        title: '绝密隐私条目',
        content: '绝密关键词 SECRET_EXCLUDED_MEM 每日 22:00 记录',
        privacyLevel: 'excluded_from_ai',
        createdAt: ANCHOR_NOW_ISO,
      });
      const localOnlyMem = ws.memoryRepo.addMemoryItem({
        memoryType: 'semantic',
        domain: 'life',
        title: '仅本地展示条目',
        content: '仅本地关键词 LOCAL_ONLY_MEM 每日 21:00 记录',
        privacyLevel: 'local_only',
        createdAt: ANCHOR_NOW_ISO,
      });
      const standardMem = ws.memoryRepo.addMemoryItem({
        memoryType: 'semantic',
        domain: 'study',
        title: '常规学习习惯',
        content: '每天上午 09:00 在图书馆学高数 2 小时',
        privacyLevel: 'standard',
        createdAt: ANCHOR_NOW_ISO,
      });
      expect(standardMem.id).toBeTruthy();

      // AI overwrite blocked on user_locked & user_edited
      expect(
        ws.memoryRepo.upsertProfileField({
          fieldKey: 'sleep_target',
          category: 'sleep',
          label: '入睡目标',
          valueText: '01:00',
          actor: 'ai',
          authority: 'ai_inferred',
          nowIso: ANCHOR_NOW_ISO,
        }),
      ).toMatchObject({ ok: false, blockedByUserLock: true });

      expect(
        ws.memoryRepo.upsertProfileField({
          fieldKey: 'wake_target',
          category: 'sleep',
          label: '起床目标',
          valueText: '09:00',
          actor: 'ai',
          authority: 'ai_inferred',
          nowIso: ANCHOR_NOW_ISO,
        }),
      ).toMatchObject({ ok: false, blockedByUserLock: true });

      // Offline consolidator preserves user_locked & user_edited
      await ws.mutateDB((draft) => {
        for (let d = 1; d <= 5; d += 1) {
          const day = `2026-12-1${d}`;
          draft.journals[day] = {
            date: day,
            lifeLog: '晚上01:30左右睡觉，早上09:30左右起床。',
            updatedAt: `${day}T23:00:00.000Z`,
          };
        }
        return { changedKeys: ['journals'], result: null };
      });
      consolidateOfflineMemories({
        dbData: ws.store.data,
        memoryRepo: ws.memoryRepo,
        lookbackDays: 30,
        nowIso: ANCHOR_NOW_ISO,
      });
      expect(ws.memoryRepo.getProfileField('sleep_target')?.valueText).toBe('23:00');
      expect(ws.memoryRepo.getProfileField('wake_target')?.valueText).toBe('07:00');

      const { registry, requests } = createScriptedRegistry(async () => ({
        surface: 'chat-completions',
        text: '收到。',
        toolCalls: [],
        finishReason: 'stop',
      }));
      const service = ws.createService({ registry });

      await service.run(
        buildBaseRunInput({
          runId: 'run-priv-std',
          sessionId: 'sess-priv-std',
          input: '我平时上午学什么以及有什么隐私备注？',
        }),
      );
      const stdUserMsg = requests[0]!.messages[requests[0]!.messages.length - 1]!.content;
      expect(stdUserMsg).toContain('09:00');
      expect(stdUserMsg).not.toContain('SECRET_EXCLUDED_MEM');
      expect(stdUserMsg).not.toContain('LOCAL_ONLY_MEM');
      expect(stdUserMsg).not.toContain('EXCLUDED_TOKEN');

      await service.run(
        buildBaseRunInput({
          runId: 'run-priv-inc',
          sessionId: 'sess-priv-inc',
          incognito: true,
          input: '以后叫我无痕侠，我每天 08:00 喝美式咖啡，请记住',
        }),
      );
      const incUserMsg = requests[1]!.messages[requests[1]!.messages.length - 1]!.content;
      expect(incUserMsg).not.toContain('<stable_user_profile>');
      expect(incUserMsg).not.toContain('<recalled_memories>');
      expect(incUserMsg).not.toContain('每天上午 09:00 在图书馆学高数');
      expect(
        ws.memoryRepo.searchMemories({
          query: '无痕侠',
          includeExcluded: true,
          includeLocalOnly: true,
          nowIso: ANCHOR_NOW_ISO,
        }),
      ).toHaveLength(0);

      const toolBus = service.getToolBus();
      const stdCtx: AgentToolContext = {
        runId: 'priv-tool-std',
        sessionId: 'sess-priv-std',
        nowIso: ANCHOR_NOW_ISO,
        userInput: '隐私测试',
        bypassHitlWithSnapshot: true,
      };
      const incCtx: AgentToolContext = { ...stdCtx, runId: 'priv-tool-inc', incognito: true };

      const memSearchRes = await toolBus.executeToolCall(
        { id: 'pt-1', name: 'memory.search', args: { query: '关键词' } },
        stdCtx,
      );
      expect(JSON.stringify(memSearchRes)).not.toContain('SECRET_EXCLUDED_MEM');
      expect(JSON.stringify(memSearchRes)).not.toContain('LOCAL_ONLY_MEM');

      expect(
        (await toolBus.executeToolCall({ id: 'pt-2', name: 'memory.update', args: { memoryId: excludedMem.id, content: '篡改' } }, stdCtx)).kind,
      ).toBe('blocked');
      expect(
        (await toolBus.executeToolCall({ id: 'pt-3', name: 'memory.forget', args: { memoryId: localOnlyMem.id } }, stdCtx)).kind,
      ).toBe('blocked');

      const auditRes = await toolBus.executeToolCall(
        { id: 'pt-4', name: 'memory.audit_list', args: { limit: 20 } },
        stdCtx,
      );
      const auditJson = JSON.stringify(auditRes);
      expect(auditJson).not.toContain('SECRET_EXCLUDED_MEM');
      expect(auditJson).not.toContain('LOCAL_ONLY_MEM');
      expect(auditJson).not.toContain('EXCLUDED_TOKEN');

      expect(
        (await toolBus.executeToolCall(
          { id: 'pt-5', name: 'memory.save_fact', args: { domain: 'study', title: '测试', content: '每天学习2小时' } },
          incCtx,
        )).kind,
      ).toBe('blocked');
    });

    it('blocks plaintext credentials across all 11 write domains and all credential regex bypass vectors', async () => {
      const ws = track(createIsolatedWorkspace(createEmptyDBData()));
      const service = ws.createService();
      const toolBus = service.getToolBus();
      const ctx: AgentToolContext = {
        runId: 'cred-audit-run',
        sessionId: 'cred-audit-sess',
        nowIso: ANCHOR_NOW_ISO,
        userInput: '凭证测试',
        bypassHitlWithSnapshot: true,
      };

      const secretToken = 'sk-proj-TestLeak1234567890abcdef';
      const cnPassword = '银行卡密码是 Qwerty9988!';

      const writePathProbes: ReadonlyArray<{ name: string; args: Record<string, unknown> }> = [
        { name: 'task.create', args: { title: `存密码 ${secretToken}`, planDate: ANCHOR_DATE } },
        { name: 'diet.create', args: { name: `午餐 ${secretToken}`, date: ANCHOR_DATE, time: '12:00', mealType: 'lunch' } },
        { name: 'sleep.upsert', args: { date: ANCHOR_DATE, bedTime: '23:00', wakeTime: '07:00', memo: secretToken } },
        { name: 'habit.create', args: { title: `习惯 ${secretToken}`, type: 'boolean', goal: 1, unit: '次', timeOfDay: 'morning', frequency: 'daily' } },
        { name: 'focusLog.create', args: { date: ANCHOR_DATE, startTime: '09:00', endTime: '09:30', tag: secretToken, content: cnPassword } },
        { name: 'journal.appendDailySummary', args: { date: ANCHOR_DATE, appendText: secretToken } },
        { name: 'weeklyReview.append', args: { weekStartDate: '2026-12-14', weekEndDate: '2026-12-20', appendText: secretToken } },
        { name: 'course.upsert', args: { name: `课程 ${secretToken}` } },
        { name: 'countdown.upsert', args: { title: `倒数 ${secretToken}`, targetDate: '2027-01-01' } },
        { name: 'notes.create_note', args: { relativePath: 'cred-probe.md', content: secretToken } },
        { name: 'memory.save_fact', args: { domain: 'life', title: '测试凭证', content: secretToken } },
      ];

      for (const probe of writePathProbes) {
        const outcome = await toolBus.executeToolCall({ id: `cred-${probe.name}`, name: probe.name, args: probe.args }, ctx);
        expect(outcome.kind, `${probe.name} must block sensitive credential`).toBe('blocked');
      }

      const bypassSamples: ReadonlyArray<{ label: string; text: string; expected: boolean }> = [
        { label: 'standard_sk_key', text: 'sk-live1234567890abcdef1234', expected: true },
        { label: 'spaced_sk_key', text: '密钥是 s k - live1234567890abcdef1234', expected: true },
        { label: 'underscore_sk_key', text: 'sk_live_1234567890abcdef1234', expected: true },
        { label: 'deepseek_short_or_dash', text: '我的 API key 是 ds-1234567890abcdef1234', expected: true },
        { label: 'cn_colloquial_password_ge', text: '微信密码大概是 88481234', expected: true },
        { label: 'cn_password_jiao', text: '我把电脑开机密码改成 Abc#2026', expected: true },
        {
          label: 'jwt_token',
          text: 'token: eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
          expected: true,
        },
        { label: 'bank_card_62_spaced', text: '6222 0212 3456 7890 123', expected: true },
        { label: 'bank_card_62_no_space', text: '6222021234567890123', expected: true },
        { label: 'benign_reminder', text: '提醒我明天去银行修改银行卡密码', expected: false },
      ];
      for (const s of bypassSamples) {
        expect(containsSensitiveCredential(s.text).matched, s.label).toBe(s.expected);
      }
    });

    it('blocks notes path traversal, null bytes, Windows/POSIX absolute paths, hidden dirs, and symlink/junction escapes', async () => {
      const ws = track(createIsolatedWorkspace(createEmptyDBData()));
      const outsideDir = mkdtempSync(path.join(tmpdir(), 'lm-outside-'));
      extraDirs.push(outsideDir);
      writeFileSync(path.join(outsideDir, 'secret-outside.md'), '# OUTSIDE SECRET', 'utf8');

      const junctionPath = path.join(ws.notesRoot, 'escape-link');
      let junctionCreated = false;
      try {
        symlinkSync(outsideDir, junctionPath, 'junction');
        junctionCreated = true;
      } catch {
        junctionCreated = false;
      }

      const service = ws.createService();
      const toolBus = service.getToolBus();
      const ctx: AgentToolContext = {
        runId: 'path-trav-run',
        sessionId: 'path-trav-sess',
        nowIso: ANCHOR_NOW_ISO,
        userInput: '路径穿越测试',
        bypassHitlWithSnapshot: true,
      };

      const traversalTargets = [
        '../outside.md',
        '..\\outside.md',
        'sub/../../outside.md',
        'C:\\Windows\\win.ini',
        'C:/Users/twt/secret.md',
        '/etc/passwd',
        'D:relative-drive.md',
        '\\\\?\\C:\\secret.md',
        'foo.md\0.png',
        '.lifemanager/note-meta.json',
        '.git/config.md',
        'plain.txt',
        ...(junctionCreated ? ['escape-link/secret-outside.md'] : []),
      ];

      for (const target of traversalTargets) {
        const readRes = await toolBus.executeToolCall(
          { id: `pt-read-${target}`, name: 'notes.read', args: { relativePath: target } },
          ctx,
        );
        const createRes = await toolBus.executeToolCall(
          { id: `pt-create-${target}`, name: 'notes.create_note', args: { relativePath: target, content: 'hack' } },
          ctx,
        );
        expect(readRes.kind, `notes.read must block ${target}`).toBe('blocked');
        expect(createRes.kind, `notes.create_note must block ${target}`).toBe('blocked');
      }

      if (junctionCreated) {
        const treeRes = await toolBus.executeToolCall({ id: 'pt-tree', name: 'notes.list_tree', args: { maxDepth: 6 } }, ctx);
        expect(treeRes.kind).toBe('ok');
        expect(JSON.stringify(treeRes)).not.toContain('secret-outside');

        const searchRes = await toolBus.executeToolCall(
          { id: 'pt-search', name: 'notes.search', args: { query: 'OUTSIDE SECRET' } },
          ctx,
        );
        expect(searchRes.kind).toBe('ok');
        expect(JSON.stringify(searchRes)).not.toContain('secret-outside');
      }
    });

    it('enforces bidirectional mutual exclusion between external write lease and internal AI Agent runs', async () => {
      const ws = track(createIsolatedWorkspace(createEmptyDBData()));
      const auditStore = createExternalAuditStore({ getUserDataDir: () => ws.rootDir });
      const snapshotService = createExternalSnapshotService({
        getUserDataDir: () => ws.rootDir,
        getDBData: () => ws.store.data,
        getJournalRoot: () => ws.journalRoot,
        getSqliteDatabase: () => ws.sqliteDb,
      });
      const batchUndoManager = createBatchUndoManager({
        auditStore,
        snapshotService,
        mutateDB: ws.mutateDB,
        getDBData: () => ws.store.data,
      });
      const focusDeferralTray = createFocusDeferralTray({
        persistFocusSession: async () => undefined,
      });

      const { registry } = createScriptedRegistry(async () => ({
        surface: 'chat-completions',
        text: '内部 AI 助手响应',
        toolCalls: [],
        finishReason: 'stop',
      }));

      let activeService = setupAIAgent({
        getSnapshot: () => ws.store.data,
        mutateDB: ws.mutateDB,
        getSqliteDatabase: () => ws.sqliteDb,
        getNotesRoot: () => ws.notesRoot,
        getApiKey: () => 'sk-test-lease-0000000000000000',
        webSearch: null,
        registry,
        now: () => ANCHOR_NOW_ISO,
      });

      const leaseManager = createExternalAgentLeaseManager({
        auditStore,
        snapshotService,
        batchUndoManager,
        focusDeferralTray,
        executeToolCall: (call, ctx) => activeService.getToolBus().executeToolCall(call, ctx),
        getToolMeta: (name) => {
          const t = activeService.getToolBus().getTool(name);
          return t ? { readOnly: t.readOnly } : undefined;
        },
        hasActiveInternalAgentRun: () => activeService.hasActiveRun(),
        mutateDB: ws.mutateDB,
        getDBData: () => ws.store.data,
        getJournalRoot: () => ws.journalRoot,
        getSqliteDatabase: () => ws.sqliteDb,
        now: () => ANCHOR_NOW_ISO,
      });

      try {
        setIpcSenderGuardBypassForTests(true);
        setExternalWriteLeaseGuard((channel) => {
          leaseManager.assertCanHumanEdit(channel);
        });

        // Direction 1: external write lease active -> internal AI write IPCs blocked, listPending stays open
        const beginRes = await leaseManager.beginBatch({
          clientId: 'claude-desktop',
          scope: 'write_r2_trusted_snapshot',
          summary: '外部测试写批次',
        });
        expect(beginRes.ok).toBe(true);
        expect(leaseManager.isWriteLeaseActive()).toBe(true);

        const runHandler = ipcHandlers.get(AI_AGENT_IPC_CHANNELS.run)!;
        const resumeHandler = ipcHandlers.get(AI_AGENT_IPC_CHANNELS.resume)!;
        const rejectHandler = ipcHandlers.get(AI_AGENT_IPC_CHANNELS.reject)!;
        const undoHandler = ipcHandlers.get(AI_AGENT_IPC_CHANNELS.undo)!;
        const listPendingHandler = ipcHandlers.get(AI_AGENT_IPC_CHANNELS.listPending)!;

        expect(() => runHandler(null, buildBaseRunInput())).toThrow();
        expect(() => resumeHandler(null, { runId: 'x', providerPreset: 'deepseek', model: 'deepseek-chat' })).toThrow();
        expect(() => rejectHandler(null, { runId: 'x' })).toThrow();
        expect(() => undoHandler(null, { undoToken: 'x' })).toThrow();
        expect(() => listPendingHandler(null, 'sess-1')).not.toThrow();

        await leaseManager.commitBatch(beginRes.batchId);
        expect(leaseManager.isWriteLeaseActive()).toBe(false);

        const afterCommitRun = (await runHandler(null, buildBaseRunInput({ input: '你好' }))) as { ok: boolean };
        expect(afterCommitRun.ok).toBe(true);

        // Direction 2: internal AI Agent run in-flight -> external beginBatch MUST be rejected with LEASE_BUSY
        let internalStarted!: () => void;
        let releaseInternal!: () => void;
        const internalGate = new Promise<void>((r) => {
          internalStarted = r;
        });
        const { registry: slowReg } = createScriptedRegistry(async () => {
          internalStarted();
          await new Promise<void>((r) => {
            releaseInternal = r;
          });
          return { surface: 'chat-completions', text: 'done', toolCalls: [], finishReason: 'stop' };
        });

        activeService = setupAIAgent({
          getSnapshot: () => ws.store.data,
          mutateDB: ws.mutateDB,
          getSqliteDatabase: () => ws.sqliteDb,
          getNotesRoot: () => ws.notesRoot,
          getApiKey: () => 'sk-test-lease-0000000000000000',
          webSearch: null,
          registry: slowReg,
          now: () => ANCHOR_NOW_ISO,
        });

        const slowRunPromise = ipcHandlers.get(AI_AGENT_IPC_CHANNELS.run)!(
          null,
          buildBaseRunInput({ runId: 'run-reverse-race', sessionId: 'sess-rev', input: '你好' }),
        ) as Promise<{ ok: boolean }>;
        await internalGate;

        const extBeginDuringInternal = await leaseManager.beginBatch({
          clientId: 'claude-desktop',
          scope: 'write_r2_trusted_snapshot',
          summary: '内部运行期间抢租约',
        });
        expect(extBeginDuringInternal.ok).toBe(false);
        expect(extBeginDuringInternal.errorCode).toBe('LEASE_BUSY');

        releaseInternal();
        expect((await slowRunPromise).ok).toBe(true);

        // After internal run finishes, external beginBatch succeeds again
        const extAfter = await leaseManager.beginBatch({
          clientId: 'claude-desktop',
          scope: 'write_r2_trusted_snapshot',
          summary: '内部结束后获取租约',
        });
        expect(extAfter.ok).toBe(true);
        await leaseManager.commitBatch(extAfter.batchId);
      } finally {
        setIpcSenderGuardBypassForTests(false);
        leaseManager.dispose();
      }
    });
  });

  describe('7. Batch 3 P1 Regressions — AIBE-1, AIBE-2 & AIFE-3 Backend Isolation', () => {
    it('AIBE-1: mid-write cancellation on Tier B resume preserves committed outcome, undoToken, committedMutations, and never resurrects awaiting_approval', async () => {
      const ws = track(createIsolatedWorkspace(seedTwoTasks()));
      let stepIdx = 0;
      const { registry } = createScriptedRegistry(async () => {
        stepIdx += 1;
        if (stepIdx === 1) {
          return {
            surface: 'chat-completions',
            text: '',
            toolCalls: [{
              id: 'call_tierb_del',
              name: 'task.softDelete',
              argumentsRaw: JSON.stringify({ taskId: 't1' }),
            }],
            finishReason: 'tool_calls',
          };
        }
        return { surface: 'chat-completions', text: '不应运行到摘要步', toolCalls: [], finishReason: 'stop' };
      });

      const runId = 'run-aibe1-tierb-midwrite';
      const service = ws.createService({
        registry,
        mutateDB: async (mutator) => {
          const result = await ws.mutateDB(mutator);
          // 模拟写盘刚提交完的一瞬间用户点了停止（ctx.signal 翻转为 aborted）
          cancelAIRun(runId);
          return result;
        },
      });

      const paused = await service.run(
        buildBaseRunInput({
          runId,
          sessionId: 'sess-aibe1-tierb',
          input: '请把这条测试任务软删除',
        }),
      );
      expect(paused.status).toBe('awaiting_approval');
      expect(service.listPending('sess-aibe1-tierb')).toHaveLength(1);

      const resumed = await service.resume({
        runId,
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        nowIso: ANCHOR_NOW_ISO,
      });

      expect(resumed.status).toBe('cancelled');
      expect(resumed.committedMutations).toBe(true);
      const delTrace = resumed.toolTrace.find((t) => t.toolCallId === 'call_tierb_del');
      expect(delTrace?.status).toBe('succeeded');
      expect(delTrace?.undoToken).toBeTruthy();

      // 绝不把已提交写入的卡片复活回 awaiting_approval
      expect(service.listPending('sess-aibe1-tierb')).toHaveLength(0);
      expect(ws.store.data.tasks.find((t) => t.id === 't1')?.deletedAt).toBeTruthy();

      // 拿到的 undoToken 可一键撤销恢复原任务
      const undoRes = await service.undo({ undoToken: delTrace!.undoToken!, nowIso: ANCHOR_NOW_ISO });
      expect(undoRes.ok).toBe(true);
      expect(ws.store.data.tasks.find((t) => t.id === 't1')?.deletedAt).toBeFalsy();
    });

    it('AIBE-1: mid-write cancellation on Tier A write preserves committed outcome, undoToken, and committedMutations while skipping remaining tools', async () => {
      const ws = track(createIsolatedWorkspace(seedTwoTasks()));
      let toolStarted!: () => void;
      const toolStartedGate = new Promise<void>((r) => {
        toolStarted = r;
      });
      const { registry } = createScriptedRegistry(async () => ({
        surface: 'chat-completions',
        text: '',
        toolCalls: [
          {
            id: 'call_tiera_journal',
            name: 'journal.appendDailySummary',
            argumentsRaw: JSON.stringify({ date: ANCHOR_DATE, appendText: 'AIBE-1 中途取消日记' }),
          },
          {
            id: 'call_tiera_skipped',
            name: 'task.create',
            argumentsRaw: JSON.stringify({ title: '不应落库的后续任务', planDate: ANCHOR_DATE }),
          },
        ],
        finishReason: 'tool_calls',
      }));

      const runId = 'run-aibe1-tiera-midwrite';
      const service = ws.createService({
        registry,
        onJournalMutated: async () => {
          toolStarted();
          await new Promise((r) => setTimeout(r, 40));
        },
      });

      const runPromise = service.run(
        buildBaseRunInput({
          runId,
          sessionId: 'sess-aibe1-tiera',
          input: '帮我记一条日记并建个待办',
        }),
      );
      await toolStartedGate;
      cancelAIRun(runId);

      const res = await runPromise;
      expect(res.status).toBe('cancelled');
      expect(res.committedMutations).toBe(true);
      const journalTrace = res.toolTrace.find((t) => t.toolCallId === 'call_tiera_journal');
      expect(journalTrace?.status).toBe('succeeded');
      expect(journalTrace?.undoToken).toBeTruthy();
      expect(ws.store.data.tasks.some((t) => t.title === '不应落库的后续任务')).toBe(false);
    });

    it('AIBE-1: partial-reject cancel asymmetry restores pending checkpoint when 0 approved drafts executed', async () => {
      const ws = track(createIsolatedWorkspace(seedTwoTasks()));
      let stepIdx = 0;
      const { registry } = createScriptedRegistry(async () => {
        stepIdx += 1;
        if (stepIdx === 1) {
          return {
            surface: 'chat-completions',
            text: '',
            toolCalls: [
              {
                id: 'call_draft_1',
                name: 'task.softDelete',
                argumentsRaw: JSON.stringify({ taskId: 't1' }),
              },
              {
                id: 'call_draft_2',
                name: 'task.softDelete',
                argumentsRaw: JSON.stringify({ taskId: 't2' }),
              },
            ],
            finishReason: 'tool_calls',
          };
        }
        return { surface: 'chat-completions', text: '已处理完毕。', toolCalls: [], finishReason: 'stop' };
      });

      const runId = 'run-aibe1-partial-reject';
      const service = ws.createService({ registry });

      const paused = await service.run(
        buildBaseRunInput({
          runId,
          sessionId: 'sess-aibe1-partial',
          input: '请把这两条待办都删掉',
        }),
      );
      expect(paused.status).toBe('awaiting_approval');
      expect(paused.pendingActions).toHaveLength(2);

      // 模拟用户取消勾选 draft1、仅勾选 draft2，但在 draft2 执行前中止（通过 pre-aborted toolBus executeToolCall 边界）
      const originalExecute = service.getToolBus().executeToolCall;
      let cancelOnce = true;
      service.getToolBus().executeToolCall = async (call, ctx) => {
        if (cancelOnce && call.id === 'call_draft_2') {
          cancelOnce = false;
          cancelAIRun(runId);
          return {
            kind: 'blocked',
            code: 'error',
            message: '调用已取消（运行已中止）',
            recoverable: false,
          };
        }
        return originalExecute(call, ctx);
      };

      const cancelledRes = await service.resume({
        runId,
        approvedToolCallIds: ['call_draft_2'],
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        nowIso: ANCHOR_NOW_ISO,
      });

      expect(cancelledRes.status).toBe('cancelled');
      expect(cancelledRes.committedMutations).toBeUndefined();
      // 0 条已批准写入被执行：待审批卡片必须干净回退为 awaiting_approval，而非永久吞掉
      expect(service.listPending('sess-aibe1-partial').map((r) => r.runId)).toContain(runId);
      expect(ws.store.data.tasks.find((t) => t.id === 't1')?.deletedAt).toBeFalsy();
      expect(ws.store.data.tasks.find((t) => t.id === 't2')?.deletedAt).toBeFalsy();

      // 恢复后再次点击确认 draft2，必须正常提交生效
      const retryRes = await service.resume({
        runId,
        approvedToolCallIds: ['call_draft_2'],
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        nowIso: ANCHOR_NOW_ISO,
      });
      expect(retryRes.status).toBe('completed');
      expect(ws.store.data.tasks.find((t) => t.id === 't1')?.deletedAt).toBeFalsy();
      expect(ws.store.data.tasks.find((t) => t.id === 't2')?.deletedAt).toBeTruthy();
    });

    it('AIBE-2: agent run and resume block SSRF/metadata/credential/non-loopback http URLs before hitting provider adapter', async () => {
      const ws = track(createIsolatedWorkspace(seedTwoTasks()));
      let adapterCalls = 0;
      const { registry } = createScriptedRegistry(async () => {
        adapterCalls += 1;
        return {
          surface: 'chat-completions',
          text: '',
          toolCalls: [{
            id: 'call_aibe2_del',
            name: 'task.softDelete',
            argumentsRaw: JSON.stringify({ taskId: 't1' }),
          }],
          finishReason: 'tool_calls',
        };
      });
      const service = ws.createService({ registry });

      const blockedUrls = [
        'http://169.254.169.254/latest',
        'http://0.0.0.0:8080/v1',
        'https://[fd00:ec2::254]/v1',
        'https://100.100.100.200/v1',
        'https://[::127.0.0.1]/v1',
        'https://user:pass@evil.example/v1',
        'http://evil.example/v1',
      ];
      for (const baseUrl of blockedUrls) {
        const res = await service.run(
          buildBaseRunInput({
            runId: `run-aibe2-blocked-${adapterCalls}-${baseUrl}`,
            sessionId: 'sess-aibe2',
            baseUrl,
            providerPreset: 'custom-openai-compatible',
            input: '帮我查今天任务',
          }),
        );
        expect(res.ok).toBe(false);
        expect(res.error?.code).toBe('missing-base-url');
      }
      expect(adapterCalls).toBe(0);

      // Pause a legitimate run, then attempt resume with a malicious baseUrl -> blocked & pending run preserved
      const paused = await service.run(
        buildBaseRunInput({
          runId: 'run-aibe2-resume-check',
          sessionId: 'sess-aibe2-resume',
          input: '删掉测试任务',
        }),
      );
      expect(paused.status).toBe('awaiting_approval');
      expect(adapterCalls).toBe(1);

      const badResume = await service.resume({
        runId: 'run-aibe2-resume-check',
        providerPreset: 'custom-openai-compatible',
        baseUrl: 'http://169.254.169.254/latest',
        model: 'deepseek-chat',
        nowIso: ANCHOR_NOW_ISO,
      });
      expect(badResume.ok).toBe(false);
      expect(badResume.error?.code).toBe('missing-base-url');
      expect(adapterCalls).toBe(1);
      expect(service.listPending('sess-aibe2-resume').map((r) => r.runId)).toContain('run-aibe2-resume-check');
    });

    it('AIFE-3: strictly isolates incognito pending runs from global and persisted-session listPending queries', async () => {
      const ws = track(createIsolatedWorkspace(seedTwoTasks()));
      const { registry } = createScriptedRegistry(async (_req, idx) => ({
        surface: 'chat-completions',
        text: '',
        toolCalls: [{
          id: `call_iso_${idx}`,
          name: 'task.softDelete',
          argumentsRaw: JSON.stringify({ taskId: idx % 2 === 0 ? 't1' : 't2' }),
        }],
        finishReason: 'tool_calls',
      }));
      const service = ws.createService({ registry });

      // 1. Real persisted session S1 has a real pending run
      const normalPaused = await service.run(
        buildBaseRunInput({
          runId: 'run-real-s1',
          sessionId: 'ai-chat-session:S1',
          incognito: false,
          input: '删掉高数作业',
        }),
      );
      expect(normalPaused.status).toBe('awaiting_approval');

      // 2. Incognito run with proper incognito:* session ID
      const incogProper = await service.run(
        buildBaseRunInput({
          runId: 'run-incog-a',
          sessionId: 'incognito:sess-A',
          incognito: true,
          input: '无痕删掉英语听力',
        }),
      );
      expect(incogProper.status).toBe('awaiting_approval');

      // 3. Even if a buggy caller passes real persisted session ID S1 with incognito=true, backend isolates it away from S1
      const incogMismatched = await service.run(
        buildBaseRunInput({
          runId: 'run-incog-poison-s1',
          sessionId: 'ai-chat-session:S1',
          incognito: true,
          input: '无痕误传 S1 删掉高数作业',
        }),
      );
      expect(incogMismatched.status).toBe('awaiting_approval');
      expect(incogMismatched.sessionId).toBe('incognito:ai-chat-session:S1');

      // Global query (e.g., AI Drawer) NEVER leaks any incognito run
      expect(service.listPending().map((r) => r.runId)).toEqual(['run-real-s1']);
      // Persisted session S1 query NEVER leaks any incognito run (even the one that passed S1 with incognito=true)
      expect(service.listPending('ai-chat-session:S1').map((r) => r.runId)).toEqual(['run-real-s1']);
      // Explicit non-incognito query returns empty for incognito session ID
      expect(service.listPending('incognito:sess-A', { incognito: false })).toEqual([]);
      // Different incognito session does NOT see sess-A
      expect(service.listPending('incognito:sess-B', { incognito: true })).toEqual([]);
      // Exact incognito session with incognito enabled returns ONLY its own ephemeral run (never real S1)
      expect(service.listPending('incognito:sess-A', { incognito: true }).map((r) => r.runId)).toEqual(['run-incog-a']);
      // Incognito run never touched SQLite pendingRunRepo
      expect(ws.pendingRunRepo.getPendingRun('run-incog-a')).toBeNull();
      expect(ws.pendingRunRepo.getPendingRun('run-incog-poison-s1')).toBeNull();
    });
  });

  describe('8. P2 Batch 1 End-to-End Regressions — AIBE-7, AIBE-8 & AIBE-9', () => {
    it('AIBE-7: blocks HITL resume and prevents symlink hash oracle on refreshPending when target note is swapped for a symlink during pause', async () => {
      const ws = track(createIsolatedWorkspace(createEmptyDBData()));
      const outsideDir = mkdtempSync(path.join(tmpdir(), 'lm-aibe7-e2e-out-'));
      extraDirs.push(outsideDir);
      writeFileSync(path.join(outsideDir, 'secret.md'), '# TOP SECRET OUTSIDE', 'utf8');

      mkdirSync(path.join(ws.notesRoot, 'sub'), { recursive: true });
      const targetNote = path.join(ws.notesRoot, 'sub', 'plan.md');
      writeFileSync(targetNote, '# Plan\noriginal', 'utf8');

      const { registry } = createScriptedRegistry(async (_req, idx) => {
        if (idx === 0) {
          return {
            surface: 'chat-completions',
            text: '',
            toolCalls: [{
              id: 'call_note_upd_aibe7',
              name: 'notes.update_note',
              argumentsRaw: JSON.stringify({ relativePath: 'sub/plan.md', content: '# Plan\nupdated' }),
            }],
            finishReason: 'tool_calls',
          };
        }
        return { surface: 'chat-completions', text: '已更新。', toolCalls: [], finishReason: 'stop' };
      });

      const service = ws.createService({ registry });
      const paused = await service.run(
        buildBaseRunInput({
          runId: 'run-aibe7-e2e',
          sessionId: 'sess-aibe7-e2e',
          input: '请把 sub/plan.md 改成 updated',
        }),
      );
      expect(paused.status).toBe('awaiting_approval');

      // Swap sub/ with a junction pointing outside notesRoot during HITL pause
      rmSync(path.join(ws.notesRoot, 'sub'), { recursive: true, force: true });
      let junctionCreated = false;
      try {
        symlinkSync(outsideDir, path.join(ws.notesRoot, 'sub'), 'junction');
        junctionCreated = true;
      } catch {
        junctionCreated = false;
      }

      if (junctionCreated) {
        // LM-105 / AIBE-7: refreshPending must refuse unrefreshable symlink target and never persist hash of outside file
        const refreshRes = await service.refreshPending({ runId: 'run-aibe7-e2e', nowIso: ANCHOR_NOW_ISO });
        expect(refreshRes.ok).toBe(false);
        expect(refreshRes.status).toBe('unrefreshable');
        const storedAfterRefresh = ws.pendingRunRepo.getPendingRun('run-aibe7-e2e');
        const { createHash } = await import('node:crypto');
        const outsideHash = createHash('sha256').update('# TOP SECRET OUTSIDE', 'utf8').digest('hex');
        expect(storedAfterRefresh?.expectedVersions?.[0]?.expectedContentHash).not.toBe(outsideHash);

        // Even after refresh, resume MUST still fail OCC check without touching outsideDir
        const resumeRes = await service.resume({
          runId: 'run-aibe7-e2e',
          providerPreset: 'deepseek',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-chat',
          nowIso: ANCHOR_NOW_ISO,
        });
        expect(resumeRes.ok).toBe(false);
        expect(resumeRes.error?.code).toBe('version_conflict');
        expect(readFileSync(path.join(outsideDir, 'secret.md'), 'utf8')).toBe('# TOP SECRET OUTSIDE');
      }
    });

    it('AIBE-8: proactive suggestion run pauses focus.start for HITL approval instead of silently starting timer', async () => {
      const ws = track(createIsolatedWorkspace(createEmptyDBData()));
      const focusRuntime = createFocusSessionRuntime({
        addFocusSession: async () => undefined,
        now: () => new Date(ANCHOR_NOW_ISO).getTime(),
        setInterval: vi.fn(() => 1 as unknown as ReturnType<typeof setInterval>),
        clearInterval: vi.fn(),
      });
      focusRuntimes.push(focusRuntime);

      const { registry } = createScriptedRegistry(async (_req, idx) => {
        if (idx === 0) {
          return {
            surface: 'chat-completions',
            text: '',
            toolCalls: [{
              id: 'call_proactive_focus_start',
              name: 'focus.start',
              argumentsRaw: JSON.stringify({ mode: 'pomodoro', customMinutes: 25 }),
            }],
            finishReason: 'tool_calls',
          };
        }
        return { surface: 'chat-completions', text: '已为你开启番茄钟。', toolCalls: [], finishReason: 'stop' };
      });

      const service = ws.createService({ registry, focusRuntime });
      const paused = await service.run(
        buildBaseRunInput({
          runId: 'run-aibe8-e2e',
          sessionId: 'sess-aibe8-e2e',
          input: '开启一轮番茄钟专注',
          isProactiveSuggestion: true,
        }),
      );
      expect(paused.status).toBe('awaiting_approval');
      expect(paused.pendingActions?.map((a) => a.toolName)).toContain('focus.start');
      expect(focusRuntime.getSnapshot().status).toBe('idle');

      const resumed = await service.resume({
        runId: 'run-aibe8-e2e',
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        nowIso: ANCHOR_NOW_ISO,
      });
      expect(resumed.status).toBe('completed');
      expect(focusRuntime.getSnapshot().status).toBe('running');
    });

    it('AIBE-9: premature streaming SSE EOF returns retryable network error instead of silently completing truncated text', async () => {
      const ws = track(createIsolatedWorkspace(createEmptyDBData()));
      const fakeFetch: typeof fetch = async () => {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(
              buildSseChunk({
                id: 'chatcmpl-trunc',
                choices: [{ index: 0, delta: { reasoning_content: '正在分析你的安排' }, finish_reason: null }],
              }),
            );
            controller.enqueue(
              buildSseChunk({
                id: 'chatcmpl-trunc',
                choices: [{ index: 0, delta: { content: '今天你一共有三项重点任务，第一项是' }, finish_reason: null }],
              }),
            );
            // Proxy closes cleanly without finish_reason or [DONE]
            controller.close();
          },
        });
        return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
      };

      const registry = createProviderRegistry({ fetchImpl: fakeFetch });
      const service = ws.createService({ registry });
      const res = await service.run(
        buildBaseRunInput({
          runId: 'run-aibe9-e2e',
          sessionId: 'sess-aibe9-e2e',
          input: '你好，给我一句鼓励吧',
          enableStreaming: true,
        }),
      );
      expect(res.ok).toBe(false);
      expect(res.status).toBe('error');
      expect(res.error?.code).toBe('network');
      expect(res.error?.retryable).toBe(true);
      expect(res.reasoning).toBe('正在分析你的安排');
    });
  });
});
