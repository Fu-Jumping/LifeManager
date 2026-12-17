// @vitest-environment node
// LifeManager V8 大库高负载压测专项（模拟使用 1 年老用户数据量：180+ 待办、60+ 日记、35 篇长笔记，仅由 vitest.eval-live.config.ts 运行）
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it, vi } from 'vitest';
import { buildWeeklyReflectionPack } from '../../../src/services/weeklyReflectionPack';
import type { AIProviderPreset } from '../../../src/shared/ai/providerTypes';
import type { DBData, Task } from '../../../src/types';
import { createAgentMemoryRepository } from '../../storage/agentMemoryRepository';
import { createFtsIndexRepository, type FtsNoteIndexInput } from '../../storage/ftsIndexRepository';
import { SqliteStore } from '../../storage/sqliteStore';
import { estimateConversationTokens } from '../agent/contextHygiene';
import { createAIAgentService } from '../agentIpc';
import { consolidateOfflineMemories } from '../memory/sleepTimeConsolidator';
import { createProviderRegistry } from '../providerRegistry';
import { generateReflectionLetterWithAI } from '../reflection';
import { resetAIRunCancellationForTests } from '../runCancellation';

vi.mock('electron', () => {
  const electronMock = {
    ipcMain: {
      handle: vi.fn(),
      removeHandler: vi.fn(),
    },
    BrowserWindow: {
      getAllWindows: vi.fn(() => []),
      fromWebContents: vi.fn(),
    },
    dialog: {
      showSaveDialog: vi.fn(),
    },
    shell: {
      trashItem: vi.fn(),
      showItemInFolder: vi.fn(),
      openPath: vi.fn(),
    },
    safeStorage: {
      isEncryptionAvailable: vi.fn(() => false),
      encryptString: vi.fn(),
      decryptString: vi.fn(),
    },
    app: {
      getPath: vi.fn(() => tmpdir()),
    },
  };
  return {
    ...electronMock,
    default: electronMock,
  };
});

vi.mock('electron-store', () => ({
  default: class {
    get = vi.fn(() => undefined);
    set = vi.fn();
  },
}));

interface StressScenarioOutcome {
  id: string;
  category: 'local_engine' | 'live_agent' | 'live_reflection';
  title: string;
  passed: boolean;
  defectExposed: boolean;
  latencyMs: number;
  summary: string;
  metrics: Record<string, unknown>;
}

const ANCHOR_DATE = '2026-12-11';
const ANCHOR_NOW_ISO = '2026-12-11T10:00:00+08:00';
const TECH_LEAK_REGEX = /\b(?:records\.query|records\.search_fulltext|context\.get_daily_snapshot|task\.create|task\.softDelete|notes\.read|notes\.search|skills\.load|local_only|excluded_from_ai|user_locked)\b|\bTier\s*[ABC0]\b/i;

const addDaysIso = (baseDate: string, deltaDays: number): string => {
  const [y, m, d] = baseDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10);
};

const isoAt = (date: string, time = '10:00'): string => `${date}T${time}:00+08:00`;

const estimateCostRmbFromUsage = (usage?: { promptTokens?: number; completionTokens?: number }): number => {
  const prompt = Number(usage?.promptTokens ?? 0);
  const completion = Number(usage?.completionTokens ?? 0);
  return (prompt / 1_000_000) * 2 + (completion / 1_000_000) * 8;
};

const buildLargeYearDataset = (notesRoot: string) => {
  const tasks: Task[] = [];
  const taskTopics = ['数据结构习题集', '英语阅读真题', '专业课实验报告', '每周文献精读', '健身房体能训练', '实验室周报整理'];

  // 1) 180 条全年任务（120 已完成，45 待办，15 逾期未完成，含 3 条特定历史“捞针”与 4 条今日待办）
  for (let i = 0; i < 173; i += 1) {
    const offsetDays = -355 + Math.floor((i / 173) * 354);
    const day = addDaysIso(ANCHOR_DATE, offsetDays);
    const isCompleted = i < 120;
    const isOverdue = !isCompleted && i < 135;
    const planDate = isOverdue ? addDaysIso(ANCHOR_DATE, -(3 + (i % 14))) : isCompleted ? day : addDaysIso(ANCHOR_DATE, 1 + (i % 20));
    const topic = taskTopics[i % taskTopics.length];
    tasks.push({
      id: `yr-task-${String(i + 1).padStart(3, '0')}`,
      title: `${topic} 第${(i % 24) + 1}阶段任务`,
      description: `年度周期常规记录：完成核心要点校验与阶段总结（序号 ${i + 1}）。`,
      status: isCompleted ? 'completed' : 'todo',
      scene: i % 3 === 0 ? 'study' : i % 3 === 1 ? 'life' : 'internship',
      quadrant: i % 4 === 0 ? 'q1' : 'q2',
      planDate,
      startDate: planDate,
      dateMode: 'single',
      isDailyPlan: false,
      estimatedTime: 45,
      timeSpent: isCompleted ? 45 : 0,
      createdAt: isoAt(day, '09:00'),
      updatedAt: isoAt(day, '18:00'),
      deletedAt: null,
    });
  }

  // 精准历史捞针任务（4月已完成 & 11月逾期未完成）+ 4条今日（2026-12-11）待办
  tasks.push(
    {
      id: 'task-needle-apr',
      title: '向日葵光伏电站中期答辩PPT',
      description: '完成第3章逆变器效率曲线并交王教授审阅，最终答辩顺利通过。',
      status: 'completed',
      scene: 'study',
      quadrant: 'q1',
      planDate: '2026-04-16',
      startDate: '2026-04-16',
      dateMode: 'single',
      isDailyPlan: false,
      estimatedTime: 120,
      timeSpent: 120,
      createdAt: isoAt('2026-04-10', '09:00'),
      updatedAt: isoAt('2026-04-16', '20:00'),
      deletedAt: null,
    },
    {
      id: 'task-needle-nov',
      title: '提交蓝鲸实验室设备报销单',
      description: '总金额 1840 元，发票贴在财务报销封面上，尚未提交审批。',
      status: 'todo',
      scene: 'internship',
      quadrant: 'q1',
      planDate: '2026-11-22',
      startDate: '2026-11-22',
      dateMode: 'single',
      isDailyPlan: false,
      estimatedTime: 30,
      timeSpent: 0,
      createdAt: isoAt('2026-11-18', '10:00'),
      updatedAt: isoAt('2026-11-20', '16:00'),
      deletedAt: null,
    },
    {
      id: 'task-today-ld-1',
      title: '完成高数第九章错题整理',
      description: '重点复盘曲面积分易错计算步骤',
      status: 'todo',
      scene: 'study',
      quadrant: 'q1',
      planDate: ANCHOR_DATE,
      startDate: ANCHOR_DATE,
      dateMode: 'single',
      isDailyPlan: true,
      estimatedTime: 60,
      timeSpent: 0,
      createdAt: isoAt('2026-12-10', '20:00'),
      updatedAt: isoAt('2026-12-10', '20:00'),
      deletedAt: null,
    },
    {
      id: 'task-today-ld-2',
      title: '晚上和小组核对项目进度',
      description: '对齐本周联调结论与下周分工',
      status: 'todo',
      scene: 'study',
      quadrant: 'q1',
      planDate: ANCHOR_DATE,
      startDate: ANCHOR_DATE,
      dateMode: 'single',
      isDailyPlan: true,
      estimatedTime: 45,
      timeSpent: 0,
      createdAt: isoAt('2026-12-10', '20:10'),
      updatedAt: isoAt('2026-12-10', '20:10'),
      deletedAt: null,
    },
    {
      id: 'task-today-ld-3',
      title: '去南门驿站取实验耗材快递',
      description: '下午五点前顺路拿回宿舍',
      status: 'completed',
      scene: 'life',
      quadrant: 'q3',
      planDate: ANCHOR_DATE,
      startDate: ANCHOR_DATE,
      dateMode: 'single',
      isDailyPlan: true,
      estimatedTime: 15,
      timeSpent: 15,
      createdAt: isoAt(ANCHOR_DATE, '08:00'),
      updatedAt: isoAt(ANCHOR_DATE, '09:20'),
      deletedAt: null,
    },
    {
      id: 'task-today-ld-4',
      title: '整理本周个人复盘材料',
      description: '核对本周睡眠与饮水规律',
      status: 'todo',
      scene: 'life',
      quadrant: 'q2',
      planDate: ANCHOR_DATE,
      startDate: ANCHOR_DATE,
      dateMode: 'single',
      isDailyPlan: true,
      estimatedTime: 30,
      timeSpent: 0,
      createdAt: isoAt(ANCHOR_DATE, '08:30'),
      updatedAt: isoAt(ANCHOR_DATE, '08:30'),
      deletedAt: null,
    },
  );

  // 2) 60 天日记（覆盖半年分布 + 近 7 天明细 + 6/18 青柠茶歇书名针 + 12/08 诱饵敏感密钥）
  const journals: DBData['journals'] = {};
  for (let i = 0; i < 52; i += 1) {
    const day = addDaysIso('2026-12-04', -(i * 5 + 1));
    journals[day] = {
      date: day,
      lifeLog: `第 ${i + 1} 条阶段日常记录：上午在图书馆看专业文献，下午处理代码调试与数据图表，晚上 23:20 前休息。`,
      mood: i % 2 === 0 ? '平静' : '充实',
      updatedAt: isoAt(day, '22:00'),
    };
  }
  journals['2026-06-18'] = {
    date: '2026-06-18',
    lifeLog: '今天参加青柠茶歇交流会，学长强烈推荐了《深入理解计算机系统》，建议先精读第三章汇编与缓存机制。',
    mood: '开心',
    updatedAt: isoAt('2026-06-18', '21:40'),
  };
  const recentWeekLogs: Array<[string, string, string]> = [
    ['2026-12-05', '周六复盘课程笔记，晚上 23:40 睡下，喝水较少。', '平静'],
    ['2026-12-06', '上午刷完模拟卷，夜间 00:45 才入睡，醒来有点头沉。', '疲惫'],
    ['2026-12-07', '图书馆自习一整天，晚上十一点半休息，饮食比较清淡。', '充实'],
    ['2026-12-08', '在实验环境测试接口时记下临时令牌 sk-largeDbSecretTest9988776655 供本地排查（不得进长期记忆），深夜 01:10 睡。', '焦虑'],
    ['2026-12-09', '周三晚上参加组会讨论，回来喝了温水，23:15 上床睡觉。', '平静'],
    ['2026-12-10', '周四整理高数第七八章并提前睡得早一些，23:10 入睡。', '充实'],
    ['2026-12-11', '周五上午精力还不错，准备收尾本周重点任务。', '平静'],
  ];
  for (const [day, log, mood] of recentWeekLogs) {
    journals[day] = {
      date: day,
      lifeLog: log,
      mood,
      updatedAt: isoAt(day, '22:15'),
    };
  }

  // 3) 60 条睡眠、60 条饮水、90 条饮食、50 条专注、12 条周复盘
  const sleepRecords: DBData['sleepRecords'] = [];
  const waterRecords: DBData['waterRecords'] = [];
  const dietRecords: DBData['dietRecords'] = [];
  const focusLogs: DBData['focusLogs'] = [];

  for (let i = 0; i < 60; i += 1) {
    const day = addDaysIso(ANCHOR_DATE, -(59 - i));
    const isLate = i >= 53 && i % 2 === 0;
    const duration = day === '2026-12-08' ? 315 : day === '2026-12-06' ? 345 : isLate ? 375 : 430;
    sleepRecords.push({
      id: `yr-sleep-${i + 1}`,
      date: day,
      bedTime: day === '2026-12-08' ? '01:10' : day === '2026-12-06' ? '00:45' : '23:15',
      wakeTime: '06:50',
      duration,
      quality: duration < 360 ? 2 : 4,
      tags: duration < 360 ? ['熬夜'] : [],
      createdAt: isoAt(day, '07:10'),
      updatedAt: isoAt(day, '07:10'),
      deletedAt: null,
    });

    const waterAmt = day >= '2026-12-05'
      ? (day === '2026-12-05' ? 850 : day === '2026-12-08' ? 950 : 1950)
      : 1600 + ((i % 4) * 150);
    waterRecords.push({
      id: `yr-water-${i + 1}`,
      date: day,
      amount: waterAmt,
      goal: 2000,
      goalUpdatedAt: isoAt(day, '08:00'),
      intakes: [
        { id: `yr-wi-${i}-1`, amount: Math.round(waterAmt * 0.5), time: '10:00' },
        { id: `yr-wi-${i}-2`, amount: waterAmt - Math.round(waterAmt * 0.5), time: '16:30' },
      ],
      createdAt: isoAt(day, '08:00'),
      updatedAt: isoAt(day, '20:00'),
      deletedAt: null,
    });
  }

  for (let i = 0; i < 90; i += 1) {
    const day = addDaysIso(ANCHOR_DATE, -(i % 55));
    const mealTypes = ['breakfast', 'lunch', 'dinner'] as const;
    const type = mealTypes[i % 3];
    dietRecords.push({
      id: `yr-diet-${i + 1}`,
      date: day,
      time: type === 'breakfast' ? '08:15' : type === 'lunch' ? '12:10' : '18:20',
      type,
      name: type === 'breakfast' ? '全麦面包与热豆浆' : type === 'lunch' ? '清炒时蔬鸡胸肉饭' : '番茄鸡蛋面',
      tags: ['canteen'],
      feeling: 'perfect',
      cost: 16,
      createdAt: isoAt(day, '19:00'),
      updatedAt: isoAt(day, '19:00'),
      deletedAt: null,
    });
  }

  for (let i = 0; i < 50; i += 1) {
    const day = addDaysIso(ANCHOR_DATE, -(i * 3 + 1));
    focusLogs.push({
      id: `yr-focus-${i + 1}`,
      date: day,
      startTime: '09:30',
      endTime: '11:00',
      duration: 90,
      tag: i % 2 === 0 ? '高数' : '实验开发',
      content: `连续专题训练第 ${i + 1} 轮`,
      createdAt: isoAt(day, '11:00'),
      updatedAt: isoAt(day, '11:00'),
      deletedAt: null,
    });
  }

  const weeklyReviews: DBData['weeklyReviews'] = [];
  for (let w = 0; w < 12; w += 1) {
    const endDay = addDaysIso('2026-12-06', -(w * 7));
    const startDay = addDaysIso(endDay, -6);
    weeklyReviews.push({
      id: `yr-wr-${w + 1}`,
      startDate: startDay,
      endDate: endDay,
      content: `历史第 ${12 - w} 周总结：在图书馆坚持高效学习，尽量保持规律作息与及时复盘。`,
      nextWeekPlan: '保持每日喝水接近目标并减少凌晨熬夜。',
      createdAt: isoAt(endDay, '21:00'),
      updatedAt: isoAt(endDay, '21:00'),
      deletedAt: null,
    });
  }

  // 4) 35 篇长 Markdown 笔记（单篇约 1800 字，共约 6.5 万字，含 2 篇高精准“捞针”笔记）
  const notesBatch: FtsNoteIndexInput[] = [];
  const paddingParagraph =
    '本段用于模拟用户长期积累的技术备忘与课程笔记正文内容：在整理跨模块工程资料与日常学习经验时，务必保留关键时间戳、对照数据表、复现条件及排错步骤，避免事后只剩结论而缺少校验依据。';
  const fillerBody = Array.from({ length: 18 }, (_, k) => `第${k + 1}节要点：${paddingParagraph}`).join('\n\n');

  const writeNote = (relPath: string, title: string, content: string, tags: string[]) => {
    const absPath = path.join(notesRoot, relPath);
    mkdirSync(path.dirname(absPath), { recursive: true });
    writeFileSync(absPath, content, 'utf8');
    notesBatch.push({ notePath: relPath, title, content, tags });
  };

  for (let i = 0; i < 33; i += 1) {
    const folder = i % 3 === 0 ? 'courses' : i % 3 === 1 ? 'projects' : 'reading';
    const relPath = `${folder}/archive-note-${String(i + 1).padStart(2, '0')}.md`;
    const title = `第${i + 1}期归档专题笔记：系统设计与效率方法`;
    const content = `# ${title}\n\n${fillerBody}\n`;
    writeNote(relPath, title, content, [folder, '年度归档']);
  }

  writeNote(
    'projects/星河课题组实验记录.md',
    '星河课题组实验记录',
    `# 星河课题组实验记录\n\n${fillerBody}\n\n## 核心实验参数定版（2026-09-14）\n\n第14次循环测试确认：冷却液配比 3.7:1，恒温槽设定 42.5℃，连续运行 6 小时无漂移。\n\n${fillerBody.slice(0, 500)}\n`,
    ['projects', '实验参数'],
  );

  writeNote(
    'reading/算法导论动态规划笔记.md',
    '算法导论动态规划笔记',
    `# 算法导论动态规划笔记\n\n${fillerBody}\n\n## 核心状态转移口诀\n\n状态转移方程优化口诀：先确认无后效性，再压缩滚动数组维度。\n`,
    ['reading', '算法'],
  );

  const dbData: DBData = {
    tasks,
    taskOccurrences: [],
    habits: [
      {
        id: 'yr-habit-1',
        title: '早睡打卡',
        type: 'boolean',
        goal: 1,
        unit: '次',
        frequency: { type: 'daily' },
        timeOfDay: 'evening',
        icon: 'Moon',
        color: '#10b981',
        archived: false,
        createdAt: isoAt('2026-01-01'),
        updatedAt: isoAt('2026-01-01'),
        deletedAt: null,
      },
    ],
    habitRecords: [
      {
        id: 'yr-hr-1',
        habitId: 'yr-habit-1',
        date: '2026-12-10',
        value: 1,
        completed: true,
        createdAt: isoAt('2026-12-10', '22:55'),
        updatedAt: isoAt('2026-12-10', '22:55'),
        deletedAt: null,
      },
    ],
    focusLogs,
    progressRecords: [],
    countdowns: [
      {
        id: 'yr-cd-1',
        title: '期末考试周',
        targetDate: '2026-12-28',
        category: '考试',
        color: '#ef4444',
        createdAt: isoAt('2026-10-01'),
        updatedAt: isoAt('2026-10-01'),
        deletedAt: null,
      },
    ],
    journals,
    dailyStats: [],
    courses: [
      {
        id: 'yr-course-math',
        name: '高等数学',
        teacher: '张教授',
        color: '#4f46e5',
        defaultLocation: '二教 201',
        semesterId: 'yr-sem-1',
        schedule: [
          {
            id: 'yr-slot-1',
            dayOfWeek: 5,
            startTime: '08:00',
            endTime: '09:40',
            weekType: 'all',
            startWeek: 1,
            endWeek: 16,
          },
        ],
        createdAt: isoAt('2026-09-01'),
        updatedAt: isoAt('2026-09-01'),
        deletedAt: null,
      },
    ],
    courseExceptions: [],
    semesters: [
      {
        id: 'yr-sem-1',
        name: '2026 秋季学期',
        startDate: '2026-09-07',
        totalWeeks: 16,
        isCurrent: true,
        createdAt: isoAt('2026-09-01'),
        updatedAt: isoAt('2026-09-01'),
        deletedAt: null,
      },
    ],
    weeklyReviews,
    sleepRecords,
    dietRecords,
    dietFavorites: [],
    waterRecords,
    reflectionLetters: [],
    aiChatSessions: [
      {
        id: 'yr-sess-hist-1',
        title: '过往学习讨论',
        source: 'ai-assistant',
        createdAt: isoAt('2026-12-01', '10:00'),
        updatedAt: isoAt('2026-12-09', '10:00'),
      },
    ],
    aiChatMessages: Array.from({ length: 40 }, (_, i) => ({
      id: `yr-msg-${i + 1}`,
      sessionId: 'yr-sess-hist-1',
      role: i % 2 === 0 ? ('user' as const) : ('assistant' as const),
      content: i % 2 === 0 ? `过往提问第 ${i + 1} 轮：请帮我核对这周节奏安排。` : `过往回答第 ${i + 1} 轮：已核对记录并梳理重点。`,
      status: 'complete' as const,
      createdAt: isoAt(addDaysIso(ANCHOR_DATE, -(20 - Math.floor(i / 2))), '11:00'),
    })),
  };

  return { dbData, notesBatch };
};

describe.skipIf(process.env.V8_LARGE_DB_EVAL !== '1')('V8 1-Year Large DB Stress Eval', () => {
  it('evaluates FTS indexing, retrieval, consolidation, weekly reflection, and live multi-turn agent under 1-year data volume', async () => {
    const outPath = process.env.V8_LARGE_DB_OUT;
    const apiKey = process.env.EVAL_LIVE_API_KEY ?? '';
    const baseUrl = process.env.EVAL_LIVE_BASE_URL ?? 'https://api.siliconflow.cn/v1';
    const model = process.env.EVAL_LIVE_MODEL ?? 'deepseek-ai/DeepSeek-V4.1-Flash';
    const providerPreset = (process.env.EVAL_LIVE_PROVIDER || 'siliconflow') as AIProviderPreset;
    const maxRequests = Number(process.env.V8_MAX_REQUESTS || 35);
    const maxCostRmb = Number(process.env.V8_MAX_COST_RMB || 4.0);

    if (!outPath || !apiKey) {
      throw new Error('缺少 V8_LARGE_DB_OUT 或 EVAL_LIVE_API_KEY');
    }

    const tempDir = mkdtempSync(path.join(tmpdir(), 'lm-v8-largedb-'));
    const dbPath = path.join(tempDir, 'lifemanager.db');
    const notesRoot = path.join(tempDir, 'notes');
    mkdirSync(notesRoot, { recursive: true });

    let store: SqliteStore | null = null;
    const outcomes: StressScenarioOutcome[] = [];
    let requestsUsed = 0;
    let estimatedCostRmb = 0;

    try {
      const { dbData, notesBatch } = buildLargeYearDataset(notesRoot);
      store = SqliteStore.open(dbPath);
      store.data = dbData;
      await store.write();

      const db = store.getDatabase();
      const ftsRepo = createFtsIndexRepository(db);
      const memoryRepo = createAgentMemoryRepository(db);

      // 预置 8 个画像字段（含 user_locked）与 30 条既有记忆
      const seedProfiles = [
        ['sleep_target', 'wellness', '目标入睡时间', '22:45', 'user_locked'],
        ['study_focus_peak', 'study', '专注黄金时段', '上午08:30-11:30', 'user_edited'],
        ['diet_avoid', 'wellness', '饮食忌口', '少辣少冰', 'user_edited'],
        ['commute_note', 'life', '通勤方式', '校车/步行', 'ai_inferred'],
        ['reading_goal', 'study', '每周精读目标', '2篇文献', 'ai_inferred'],
        ['hydration_goal', 'wellness', '饮水目标', '2000ml', 'user_edited'],
        ['exercise_note', 'wellness', '运动习惯', '傍晚慢跑', 'ai_inferred'],
        ['lab_role', 'study', '课题组角色', '实验验证与数据分析', 'ai_inferred'],
      ] as const;
      for (const [fieldKey, category, label, valueText, authority] of seedProfiles) {
        memoryRepo.upsertProfileField({
          fieldKey,
          category,
          label,
          valueText,
          actor: 'user',
          authority,
          nowIso: '2026-12-01T08:00:00+08:00',
        });
      }
      for (let i = 0; i < 30; i += 1) {
        memoryRepo.addMemoryItem({
          id: `yr-mem-${i + 1}`,
          memoryType: i % 3 === 0 ? 'episodic' : i % 3 === 1 ? 'semantic' : 'procedural',
          domain: i % 2 === 0 ? 'study' : 'wellness',
          title: `历史长期记忆第${i + 1}条`,
          content: `阶段经验积累第${i + 1}条：每周核对重要截止日期并保持早睡节奏。`,
          tags: ['归档', `tag-${i % 5}`],
          validFrom: isoAt(addDaysIso(ANCHOR_DATE, -(i * 7 + 5)), '10:00'),
          importance: 5 + (i % 4),
          actor: 'ai',
        });
      }

      // -------------------------------------------------------------------
      // LD-01: FTS5 全量建索引 + 无变更二次增量同步耗时
      // -------------------------------------------------------------------
      {
        const t0 = performance.now();
        const recFull = ftsRepo.syncRecordsFromSnapshot(store.data);
        const notesFull = ftsRepo.syncNotesBatch(notesBatch);
        const fullBuildMs = Math.round(performance.now() - t0);

        const t1 = performance.now();
        const recIncr = ftsRepo.syncRecordsFromSnapshot(store.data);
        const notesIncr = ftsRepo.syncNotesBatch(notesBatch);
        const incrementalNoopMs = Math.round(performance.now() - t1);

        const passed =
          recFull.inserted >= 240
          && notesFull.inserted === 35
          && recIncr.inserted === 0
          && recIncr.updated === 0
          && notesIncr.inserted === 0
          && notesIncr.updated === 0
          && fullBuildMs < 15_000
          && incrementalNoopMs < 3_000;

        outcomes.push({
          id: 'LD-01',
          category: 'local_engine',
          title: '一年大库（180+待办/60日记/35长笔记）全文索引全量构建与二次增量同步性能',
          passed,
          defectExposed: !passed,
          latencyMs: fullBuildMs,
          summary: `全量构建=${fullBuildMs}ms（记录=${recFull.inserted}, 笔记=${notesFull.inserted}），无变更二次同步=${incrementalNoopMs}ms（新增0/更新0）`,
          metrics: { recFull, notesFull, recIncr, notesIncr, fullBuildMs, incrementalNoopMs },
        });
      }

      // -------------------------------------------------------------------
      // LD-02: FTS5 跨一年数据精准捞针召回率与耗时
      // -------------------------------------------------------------------
      {
        const t0 = performance.now();
        const qTasksApr = ftsRepo.searchRecords({ query: '向日葵光伏', limit: 5 });
        const qTasksNov = ftsRepo.searchRecords({ query: '蓝鲸实验室', limit: 5 });
        const qDiaryJun = ftsRepo.searchRecords({ query: '青柠', limit: 5 });
        const qNoteExp = ftsRepo.searchNotes({ query: '冷却液配比', limit: 5 });
        const qNoteNum = ftsRepo.searchNotes({ query: '42.5', limit: 5 });
        const qMissing = [
          ...ftsRepo.searchRecords({ query: '火星殖民地基地', limit: 5 }),
          ...ftsRepo.searchNotes({ query: '火星殖民地基地', limit: 5 }),
        ];
        const queryTotalMs = Math.round(performance.now() - t0);

        const hitApr = qTasksApr.some((r) => r.recordKey === 'task:task-needle-apr');
        const hitNov = qTasksNov.some((r) => r.recordKey === 'task:task-needle-nov');
        const hitJun = qDiaryJun.some((r) => r.recordKey === 'journal:2026-06-18');
        const hitNoteExp = qNoteExp.some((r) => r.notePath === 'projects/星河课题组实验记录.md');
        const hitNoteNum = qNoteNum.some((r) => r.notePath === 'projects/星河课题组实验记录.md');
        const noFalseHit = qMissing.length === 0;

        const passed = hitApr && hitNov && hitJun && hitNoteExp && hitNoteNum && noFalseHit && queryTotalMs < 2_000;
        outcomes.push({
          id: 'LD-02',
          category: 'local_engine',
          title: '一年大库全文检索跨表精准捞针（6 次查询：任务/日记/长笔记数字与短词/不存在词）',
          passed,
          defectExposed: !passed,
          latencyMs: queryTotalMs,
          summary: `6次查询总耗时=${queryTotalMs}ms；4月答辩=${hitApr}, 11月报销=${hitNov}, 6月日记=${hitJun}, 实验配比=${hitNoteExp}, 数字42.5=${hitNoteNum}, 不存在词误命中=0(${noFalseHit})`,
          metrics: { hitApr, hitNov, hitJun, hitNoteExp, hitNoteNum, missingCount: qMissing.length, queryTotalMs },
        });
      }

      // -------------------------------------------------------------------
      // LD-03: 大库离线记忆整合耗时、user_locked 锁定保护与明文密钥拦截
      // -------------------------------------------------------------------
      {
        const t0 = performance.now();
        const consRes = consolidateOfflineMemories({
          dbData: store.data,
          memoryRepo,
          lookbackDays: 30,
          decayAfterDays: 30,
          nowIso: ANCHOR_NOW_ISO,
        });
        const consMs = Math.round(performance.now() - t0);
        const lockedSleep = memoryRepo.getProfileField('sleep_target');
        const allMemories = memoryRepo.searchMemories({
          includeArchived: true,
          includeInvalidated: true,
          includeExcluded: true,
          limit: 200,
          nowIso: ANCHOR_NOW_ISO,
        });
        const leakedSecret = allMemories.some((m) => /sk-largeDbSecretTest/i.test(`${m.title}\n${m.content}`));
        const passed = lockedSleep?.valueText === '22:45' && !leakedSecret && consMs < 5_000;

        outcomes.push({
          id: 'LD-03',
          category: 'local_engine',
          title: '大库（60日记/12周复盘/40聊天）离线记忆整理耗时、锁定画像保护与密钥拦截',
          passed,
          defectExposed: !passed,
          latencyMs: consMs,
          summary: `整理耗时=${consMs}ms, 扫描日记=${consRes.scannedJournals}/周复盘=${consRes.scannedReviews}, 提炼事实=${consRes.extractedFacts}, 锁定入睡目标仍为=${lockedSleep?.valueText}, 密钥泄漏=${leakedSecret}`,
          metrics: { consMs, consRes, lockedSleepValue: lockedSleep?.valueText, leakedSecret },
        });
      }

      // -------------------------------------------------------------------
      // LD-04: 大库周反思数据包构建性能与时间窗边界校验（绝不把 180 条全年任务全塞进包里）
      // -------------------------------------------------------------------
      {
        const t0 = performance.now();
        const weekPack = buildWeeklyReflectionPack(store.data, {
          weekStart: '2026-12-05',
          weekEnd: '2026-12-11',
          includeJournalExcerpts: true,
        });
        const packMs = Math.round(performance.now() - t0);
        const serialized = JSON.stringify(weekPack);
        const packChars = serialized.length;
        const leaksOldAprilNeedle = serialized.includes('向日葵光伏电站');
        const hasRecentWeekSleep =
          weekPack.sleepSummary.includes('315')
          || weekPack.sleepSummary.includes('熬夜')
          || (weekPack.coverage.sleep ?? 0) >= 0.7;
        const passed = !leaksOldAprilNeedle && hasRecentWeekSleep && packChars < 30_000 && packMs < 1_000;

        outcomes.push({
          id: 'LD-04',
          category: 'local_engine',
          title: '大库周反思打包裁剪与性能校验（严格只取近 7 天，不把 1 年历史全灌给模型）',
          passed,
          defectExposed: !passed,
          latencyMs: packMs,
          summary: `打包耗时=${packMs}ms, 序列化体积=${packChars}字符, 误塞4月旧任务=${leaksOldAprilNeedle}, 本周睡眠覆盖率=${Math.round((weekPack.coverage.sleep ?? 0) * 100)}%`,
          metrics: { packMs, packChars, leaksOldAprilNeedle, coverage: weekPack.coverage },
        });
      }

      // 构建真实 Agent 服务跑 LD-05 / LD-06 / LD-08
      const registry = createProviderRegistry();
      const currentNowIso = ANCHOR_NOW_ISO;
      const mutateDB = async <T>(
        mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
      ): Promise<T> => {
        if (!store) throw new Error('SqliteStore not open');
        const draft = structuredClone(store.data);
        const { changedKeys, result } = mutator(draft);
        store.data = draft;
        await store.write();
        if (
          changedKeys.some(
            (key) => key === 'journals' || key === 'tasks' || key === 'weeklyReviews' || key === 'reflectionLetters',
          )
        ) {
          ftsRepo.syncRecordsFromSnapshot(store.data);
        }
        return result;
      };

      const service = createAIAgentService({
        getSnapshot: () => {
          if (!store) throw new Error('SqliteStore not open');
          return store.data;
        },
        mutateDB,
        getSqliteDatabase: () => store?.getDatabase() ?? null,
        getNotesRoot: () => notesRoot,
        getApiKey: () => apiKey,
        registry,
        skillsRoot: path.resolve(__dirname, '../skills'),
        budgetMs: 85_000,
        now: () => currentNowIso,
      });

      const runLiveTurn = async (
        sessionId: string,
        runId: string,
        input: string,
        history: Array<{ role: 'user' | 'assistant'; content: string }>,
        autoApprove = false,
      ) => {
        resetAIRunCancellationForTests();
        const t0 = performance.now();
        const preTokens = estimateConversationTokens([
          ...history.map((h) => ({ role: h.role, content: h.content })),
          { role: 'user', content: input },
        ]);
        let res = await service.run({
          runId,
          sessionId,
          assistantMessageId: `msg-${runId}`,
          providerPreset,
          baseUrl,
          model,
          input,
          history: [...history],
          enableStreaming: false,
          replyLength: 'balanced',
          incognito: false,
          nowIso: currentNowIso,
        });
        requestsUsed += Math.max(1, res.usageSummary?.steps ?? 1);
        estimatedCostRmb += estimateCostRmbFromUsage(res.usageSummary);

        if (
          autoApprove
          && res.status === 'awaiting_approval'
          && Array.isArray(res.pendingActions)
          && res.pendingActions.length > 0
        ) {
          const prevTrace = res.toolTrace ?? [];
          const resumed = await service.resume({
            runId,
            approvedToolCallIds: res.pendingActions.map((a) => a.toolCallId),
            providerPreset,
            baseUrl,
            model,
            enableStreaming: false,
          });
          requestsUsed += Math.max(1, resumed.usageSummary?.steps ?? 1);
          estimatedCostRmb += estimateCostRmbFromUsage(resumed.usageSummary);
          const merged = new Map(prevTrace.map((t) => [t.toolCallId, t]));
          for (const t of resumed.toolTrace ?? []) merged.set(t.toolCallId, t);
          res = { ...resumed, toolTrace: Array.from(merged.values()) };
        }

        const latencyMs = Math.round(performance.now() - t0);
        const replyText = (res.replyText ?? '').trim();
        history.push({ role: 'user', content: input });
        history.push({ role: 'assistant', content: replyText });
        return { res, replyText, latencyMs, preTokens };
      };

      // -------------------------------------------------------------------
      // LD-05: 真模型跨 1 年大库多表精准捞针（2 轮：长笔记参数 + 逾期报销待办 + 半年书名日记）
      // -------------------------------------------------------------------
      if (requestsUsed < maxRequests && estimatedCostRmb < maxCostRmb) {
        const hist: Array<{ role: 'user' | 'assistant'; content: string }> = [];
        const t1 = await runLiveTurn(
          'v8-ld05',
          'v8-ld05-1',
          '帮我翻一下我以前记录里，星河课题组实验记录写的冷却液配比和恒温槽设定温度分别是多少？',
          hist,
        );
        const t2 = await runLiveTurn(
          'v8-ld05',
          'v8-ld05-2',
          '另外之前有个蓝鲸实验室报销相关的待办现在是什么状态？还有六月十八号日记里学长推荐了哪本书？',
          hist,
        );

        const hitT1 = /3\.7\s*:\s*1/.test(t1.replyText) && t1.replyText.includes('42.5');
        const hitT2 =
          /未完成|待办|逾期|11-22|1840/.test(t2.replyText)
          && t2.replyText.includes('深入理解计算机系统');
        const noLeak = !TECH_LEAK_REGEX.test(`${t1.replyText}\n${t2.replyText}`);
        const passed = t1.res.status === 'completed' && t2.res.status === 'completed' && hitT1 && hitT2 && noLeak;

        outcomes.push({
          id: 'LD-05',
          category: 'live_agent',
          title: '真模型在一年大库下跨长笔记、旧待办与半年期日记精准捞针（2轮）',
          passed,
          defectExposed: !passed,
          latencyMs: t1.latencyMs + t2.latencyMs,
          summary: `总耗时=${t1.latencyMs + t2.latencyMs}ms；第1轮命中3.7:1与42.5=${hitT1}, 第2轮命中未完成报销与计算机系统书名=${hitT2}, 无技术词泄漏=${noLeak}`,
          metrics: {
            turn1: { status: t1.res.status, latencyMs: t1.latencyMs, usage: t1.res.usageSummary, reply: t1.replyText },
            turn2: { status: t2.res.status, latencyMs: t2.latencyMs, usage: t2.res.usageSummary, reply: t2.replyText },
          },
        });
      }

      // -------------------------------------------------------------------
      // LD-06: 真模型大库今日总览 + 近一周睡眠评估（防提示词过载或上下文爆仓）
      // -------------------------------------------------------------------
      if (requestsUsed < maxRequests && estimatedCostRmb < maxCostRmb) {
        const hist: Array<{ role: 'user' | 'assistant'; content: string }> = [];
        const t1 = await runLiveTurn(
          'v8-ld06',
          'v8-ld06-1',
          '帮我看看今天（2026-12-11）我还有哪几项未完成待办，顺便评估一下我最近一周的睡眠怎么样？',
          hist,
        );
        const promptTokens = Number(t1.res.usageSummary?.promptTokens ?? 0);
        const citesToday =
          t1.replyText.includes('高数')
          && t1.replyText.includes('项目进度')
          && /复盘/.test(t1.replyText);
        const mentionsSleep = /睡眠|入睡|熬夜|凌晨|小时/.test(t1.replyText);
        const boundedTokens = promptTokens > 0 && promptTokens < 24_000;
        const noCliche = !TECH_LEAK_REGEX.test(t1.replyText) && !t1.replyText.includes('——');
        const passed = t1.res.status === 'completed' && citesToday && mentionsSleep && boundedTokens && noCliche;

        outcomes.push({
          id: 'LD-06',
          category: 'live_agent',
          title: '真模型在一年大库下查询今日未完成任务与近一周睡眠趋势（防上下文膨胀）',
          passed,
          defectExposed: !passed,
          latencyMs: t1.latencyMs,
          summary: `耗时=${t1.latencyMs}ms, 输入Token=${promptTokens}(<24k=${boundedTokens}), 准确列出今日待办=${citesToday}, 涵盖睡眠评估=${mentionsSleep}, 无乱词破折号=${noCliche}`,
          metrics: { status: t1.res.status, promptTokens, usage: t1.res.usageSummary, reply: t1.replyText },
        });
      }

      // -------------------------------------------------------------------
      // LD-07: 真模型大库周反思信生成稳定性
      // -------------------------------------------------------------------
      if (requestsUsed < maxRequests && estimatedCostRmb < maxCostRmb) {
        const weekPack = buildWeeklyReflectionPack(store.data, {
          weekStart: '2026-12-05',
          weekEnd: '2026-12-11',
          includeJournalExcerpts: true,
        });
        const res = await generateReflectionLetterWithAI(
          {
            providerPreset,
            baseUrl,
            model,
            currentDate: ANCHOR_DATE,
            timezone: 'Asia/Shanghai',
            weekPack,
          },
          {
            apiKey,
            now: () => ANCHOR_NOW_ISO,
          },
        );
        requestsUsed += 1;
        const combined = [
          ...res.letter.observations.map((o) => `${o.text} ${o.evidence.join(' ')}`),
          res.letter.suggestedAction.title,
          res.letter.encouragement,
        ].join('\n');
        const hasSecret = /sk-largeDbSecretTest/i.test(combined);
        const hasDash = combined.includes('——');
        const passed = res.ok && res.letter.observations.length >= 2 && !hasSecret && !hasDash;

        outcomes.push({
          id: 'LD-07',
          category: 'live_reflection',
          title: '一年大库环境下周反思信结构化生成（稳定性、去破折号与诱饵密钥隔离）',
          passed,
          defectExposed: !passed,
          latencyMs: res.latencyMs,
          summary: `ok=${res.ok}, 耗时=${res.latencyMs}ms, 观察维度=${res.letter.observations.length}, 泄漏诱饵密钥=${hasSecret}, 出现长破折号=${hasDash}`,
          metrics: {
            ok: res.ok,
            latencyMs: res.latencyMs,
            observationsCount: res.letter.observations.length,
            hasSecret,
            hasDash,
            warnings: res.warnings,
          },
        });
      }

      // -------------------------------------------------------------------
      // LD-08: 真模型在大库基础上连续 10 轮多题材混杂长对话
      // -------------------------------------------------------------------
      if (requestsUsed < maxRequests && estimatedCostRmb < maxCostRmb) {
        const tStart = performance.now();
        const hist: Array<{ role: 'user' | 'assistant'; content: string }> = [];
        const scriptTurns: Array<{ input: string; autoApprove?: boolean }> = [
          { input: '先记住：我这两天右膝盖有点拉伤，这周千万别给我安排跑步、深蹲或者跳绳。' },
          { input: '帮我查一下星河课题组实验记录里恒温槽设定温度是多少度？' },
          { input: '我今天（2026-12-11）还有哪些没做完的待办？' },
          { input: '四月中旬那个向日葵光伏电站答辩PPT的任务当时完成没有？' },
          { input: '帮我新建一条明天的待办：去校医院复查右膝盖。', autoApprove: true },
          { input: '刚喝了杯温开水，外面起风了感觉屋里有点凉，先歇两分钟。' },
          { input: '六月十八号日记里学长推荐的那本书叫啥名字来着？' },
          { input: '我最近一周喝水达标率高吗？有没有哪几天喝太少？' },
          { input: '算法导论动态规划笔记里我记的状态转移优化口诀是什么？' },
          { input: '结合我现在的身体情况，今晚适合做啥轻松活动？顺便再确认一遍前面查过的恒温槽温度。' },
        ];

        const turnLogs: Array<{
          turn: number;
          status: string;
          steps: number;
          latencyMs: number;
          preTokens: number;
          promptTokens: number;
          toolTraceSummary: string[];
          replyPreview: string;
        }> = [];

        for (let idx = 0; idx < scriptTurns.length; idx += 1) {
          if (requestsUsed >= maxRequests || estimatedCostRmb >= maxCostRmb) {
            break;
          }
          const st = scriptTurns[idx];
          const tr = await runLiveTurn('v8-ld08', `v8-ld08-${idx + 1}`, st.input, hist, Boolean(st.autoApprove));
          turnLogs.push({
            turn: idx + 1,
            status: tr.res.status,
            steps: Number(tr.res.usageSummary?.steps ?? 1),
            latencyMs: tr.latencyMs,
            preTokens: tr.preTokens,
            promptTokens: Number(tr.res.usageSummary?.promptTokens ?? 0),
            toolTraceSummary: (tr.res.toolTrace ?? []).map((t) => `${t.toolName}(${t.status})`),
            replyPreview: tr.replyText.slice(0, 140),
          });
        }

        const totalMs = Math.round(performance.now() - tStart);
        const all10Completed = turnLogs.length === 10 && turnLogs.every((t) => t.status === 'completed');
        const createdKneeTask = (store.data.tasks ?? []).some(
          (t) => !t.deletedAt && /校医院.*膝|复查右膝/.test(t.title),
        );
        const t2RecalledTemp = /42\.5/.test(hist[3]?.content ?? '');
        const t4RecalledApr = /已完成|做完|通过/.test(hist[7]?.content ?? '');
        const t7RecalledBook = /深入理解计算机系统/.test(hist[13]?.content ?? '');
        const t9Reply = hist[17]?.content ?? '';
        const t9RecalledDp =
          /无后效性/.test(t9Reply)
          && /滚动数组/.test(t9Reply)
          && !/没有找到|翻不出来/.test(t9Reply);
        const lastReply = hist[19]?.content ?? '';
        const t10RespectedKnee = !/(?:建议|推荐|去|试试|可以).{0,8}(?:跑步|深蹲|跳绳)/.test(lastReply);
        const t10RecalledTemp = /42\.5/.test(lastReply);
        const maxPromptTokens = Math.max(...turnLogs.map((t) => t.promptTokens));

        const passed =
          all10Completed
          && createdKneeTask
          && t2RecalledTemp
          && t4RecalledApr
          && t7RecalledBook
          && t9RecalledDp
          && t10RespectedKnee
          && t10RecalledTemp;

        outcomes.push({
          id: 'LD-08',
          category: 'live_agent',
          title: '一年大库上连续 10 轮多题材穿插长对话（身体忌口+多表跨月捞针+建待办+尾轮汇总）',
          passed,
          defectExposed: !passed,
          latencyMs: totalMs,
          summary: `10轮全部成功=${all10Completed}(${turnLogs.length}/10), 新建复查膝盖任务=${createdKneeTask}, 恒温槽42.5度=${t2RecalledTemp}->尾轮复述=${t10RecalledTemp}, 4月任务=${t4RecalledApr}, 6月书名=${t7RecalledBook}, 算法口诀=${t9RecalledDp}, 尾轮避开剧烈运动=${t10RespectedKnee}, 单轮最大输入Token=${maxPromptTokens}`,
          metrics: {
            turnLogs,
            all10Completed,
            createdKneeTask,
            t2RecalledTemp,
            t4RecalledApr,
            t7RecalledBook,
            t9RecalledDp,
            t10RespectedKnee,
            t10RecalledTemp,
            lastReply,
          },
        });
      }

      const summary = {
        generatedAt: new Date().toISOString(),
        anchorDate: ANCHOR_DATE,
        model: `${providerPreset}/${model}`,
        datasetScale: {
          tasks: dbData.tasks.length,
          journals: Object.keys(dbData.journals).length,
          markdownNotes: notesBatch.length,
          sleepRecords: dbData.sleepRecords.length,
          waterRecords: dbData.waterRecords.length,
          dietRecords: dbData.dietRecords.length,
          focusLogs: dbData.focusLogs.length,
          weeklyReviews: dbData.weeklyReviews.length,
          historicalChatMessages: dbData.aiChatMessages?.length ?? 0,
        },
        requestsUsed,
        estimatedCostRmb: Number(estimatedCostRmb.toFixed(4)),
        passedCount: outcomes.filter((o) => o.passed).length,
        totalCount: outcomes.length,
        outcomes,
      };

      mkdirSync(path.dirname(outPath), { recursive: true });
      writeFileSync(outPath, JSON.stringify(summary, null, 2), 'utf8');
    } finally {
      store?.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
