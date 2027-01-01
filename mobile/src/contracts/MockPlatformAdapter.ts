import {
  DEFAULT_SETTINGS,
  normalizeSettings,
  type AgentMemoryCenterSnapshot,
  type AgentPendingRunSummary,
  type AgentRunResult,
  type AgentUndoResult,
  type AIChatMessage,
  type AIChatStreamEvent,
  type AISecretStatus,
  type AppSettings,
  type AppSettingsPatch,
  type DailyJournal,
  type DBData,
  type MemoryItemView,
  type MemoryStatus,
  type ProfileFieldUpsertRequest,
  type ProfileRevisionProposalView,
  type SoftCommitmentSummary,
  type Task,
  type UserProfileFieldView,
} from '@/shared/desktopCore';
import {
  MOBILE_ANCHOR_DATE,
  type MobileAgentResumeInput,
  type MobileAgentTurnInput,
  type MobileArrayCollectionKey,
  type MobileArrayCollectionMap,
  type MobileCorrelationReport,
  type MobileEnergyBudget,
  type MobileLanSyncResult,
  type MobileNoteDocument,
  type MobileNoteMeta,
  type MobileNoteNode,
  type MobileNoteSearchHit,
  type MobilePlatformAdapter,
  type MobileSyncStatus,
  type PlatformDbChangeEvent,
} from './MobilePlatformAdapter';

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const simpleHash = (text: string): string => {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `mock-${(hash >>> 0).toString(16).padStart(8, '0')}`;
};

export function createDemoSeedDBData(anchorDate: string = MOBILE_ANCHOR_DATE): DBData {
  const iso = `${anchorDate}T09:00:00.000+08:00`;
  const settings: AppSettings = normalizeSettings(DEFAULT_SETTINGS).settings;
  settings.general.username = '林青竹';
  settings.general.signature = '清清楚楚过好每一天';

  return {
    tasks: [
      {
        id: 'demo-task-1',
        title: '完成移动端界面交互复核',
        description: '核对暖白纸面对比度、安全区与 1080px 长图导出细节',
        status: 'completed',
        scene: 'internship',
        quadrant: 'q1',
        planDate: anchorDate,
        dateMode: 'single',
        isDailyPlan: true,
        estimatedTime: 60,
        timeSpent: 55,
        startTime: '09:30',
        endTime: '10:30',
        createdAt: iso,
        updatedAt: iso,
        color: '#247D4A',
        deletedAt: null,
      },
      {
        id: 'demo-task-2',
        title: '整理分布式系统期末重点笔记',
        description: '重点复习 Raft 共识算法与两阶段提交异常恢复',
        status: 'todo',
        scene: 'study',
        quadrant: 'q1',
        planDate: anchorDate,
        dateMode: 'single',
        isDailyPlan: true,
        estimatedTime: 90,
        timeSpent: 25,
        startTime: '14:00',
        endTime: '15:30',
        createdAt: iso,
        updatedAt: iso,
        color: '#1E6FB8',
        deletedAt: null,
      },
      {
        id: 'demo-task-3',
        title: 'AI 产品经理案例拆解与面试题库',
        description: '累计完成 20 篇高分评测拆解',
        status: 'todo',
        scene: 'self_growth',
        quadrant: 'q2',
        planDate: anchorDate,
        dateMode: 'progress',
        startDate: '2026-12-20',
        endDate: '2027-01-25',
        projectMeta: {
          kind: 'stage',
          status: 'in_progress',
        },
        progressConfig: {
          type: 'count',
          total: 20,
          unit: '篇',
          currentCount: 11,
          logs: [
            {
              date: '2026-12-30',
              value: 2,
              absoluteValue: 10,
              timestamp: Date.parse('2026-12-30T20:00:00.000+08:00'),
            },
            {
              date: anchorDate,
              value: 1,
              absoluteValue: 11,
              timestamp: Date.parse(iso),
            },
          ],
        },
        isDailyPlan: true,
        estimatedTime: 45,
        timeSpent: 40,
        createdAt: iso,
        updatedAt: iso,
        color: '#7950C9',
        deletedAt: null,
      },
      {
        id: 'demo-task-4',
        title: '每日英语精听 15 分钟',
        status: 'todo',
        scene: 'self_growth',
        quadrant: 'q2',
        planDate: anchorDate,
        dateMode: 'recurring',
        recurringRule: {
          frequency: 'daily',
          interval: 1,
        },
        isDailyPlan: true,
        estimatedTime: 15,
        timeSpent: 0,
        createdAt: iso,
        updatedAt: iso,
        deletedAt: null,
      },
      {
        id: 'demo-task-5',
        title: '联系设计同学确认官网演示截图比例',
        status: 'blocked',
        scene: 'internship',
        quadrant: 'q3',
        planDate: anchorDate,
        dateMode: 'single',
        isDailyPlan: false,
        estimatedTime: 20,
        timeSpent: 0,
        createdAt: iso,
        updatedAt: iso,
        deletedAt: null,
      },
      {
        id: 'demo-task-6',
        title: '准备明早跑步装备与补给水杯',
        status: 'todo',
        scene: 'life',
        quadrant: 'q2',
        planDate: '2027-01-02',
        dateMode: 'single',
        isDailyPlan: true,
        estimatedTime: 15,
        timeSpent: 0,
        createdAt: iso,
        updatedAt: iso,
        deletedAt: null,
      },
    ],
    taskOccurrences: [],
    habits: [
      {
        id: 'demo-habit-1',
        title: '早起喝温水',
        type: 'boolean',
        goal: 1,
        unit: '次',
        frequency: { type: 'daily' },
        timeOfDay: 'morning',
        color: '#247D4A',
        archived: false,
        startDate: '2026-12-20',
        createdAt: iso,
        updatedAt: iso,
        deletedAt: null,
      },
      {
        id: 'demo-habit-2',
        title: '傍晚户外慢跑',
        type: 'time',
        goal: 30,
        unit: '分钟',
        frequency: { type: 'daily' },
        timeOfDay: 'evening',
        color: '#D98B16',
        archived: false,
        startDate: '2026-12-20',
        createdAt: iso,
        updatedAt: iso,
        deletedAt: null,
      },
      {
        id: 'demo-habit-3',
        title: '睡前远离手机阅读',
        type: 'time',
        goal: 20,
        unit: '分钟',
        frequency: { type: 'daily' },
        timeOfDay: 'evening',
        color: '#7950C9',
        archived: false,
        startDate: '2026-12-20',
        createdAt: iso,
        updatedAt: iso,
        deletedAt: null,
      },
    ],
    habitRecords: [
      { id: 'hr-1', habitId: 'demo-habit-1', date: '2026-12-28', value: 1, completed: true, updatedAt: iso, deletedAt: null },
      { id: 'hr-2', habitId: 'demo-habit-1', date: '2026-12-29', value: 1, completed: true, updatedAt: iso, deletedAt: null },
      { id: 'hr-3', habitId: 'demo-habit-1', date: '2026-12-30', value: 1, completed: true, updatedAt: iso, deletedAt: null },
      { id: 'hr-4', habitId: 'demo-habit-1', date: '2026-12-31', value: 1, completed: true, updatedAt: iso, deletedAt: null },
      { id: 'hr-5', habitId: 'demo-habit-1', date: anchorDate, value: 1, completed: true, updatedAt: iso, deletedAt: null },
      { id: 'hr-6', habitId: 'demo-habit-2', date: '2026-12-29', value: 30, completed: true, updatedAt: iso, deletedAt: null },
      { id: 'hr-7', habitId: 'demo-habit-2', date: '2026-12-31', value: 35, completed: true, updatedAt: iso, deletedAt: null },
      { id: 'hr-8', habitId: 'demo-habit-3', date: '2026-12-30', value: 25, completed: true, updatedAt: iso, deletedAt: null },
      { id: 'hr-9', habitId: 'demo-habit-3', date: '2026-12-31', value: 20, completed: true, updatedAt: iso, deletedAt: null },
    ],
    focusLogs: [
      { id: 'fl-1', taskId: 'demo-task-1', date: '2026-12-28', startTime: '09:10', endTime: '10:00', duration: 50, tag: '产品设计', content: '规划移动端架构边界', createdAt: iso, updatedAt: iso, deletedAt: null },
      { id: 'fl-2', taskId: 'demo-task-2', date: '2026-12-29', startTime: '09:30', endTime: '10:30', duration: 60, tag: '学业复习', content: '分布式共识算法精读', createdAt: iso, updatedAt: iso, deletedAt: null },
      { id: 'fl-3', taskId: 'demo-task-3', date: '2026-12-30', startTime: '10:00', endTime: '11:15', duration: 75, tag: '项目推进', content: '整理 AI 评测案例', createdAt: iso, updatedAt: iso, deletedAt: null },
      { id: 'fl-4', taskId: 'demo-task-2', date: '2026-12-31', startTime: '09:15', endTime: '10:25', duration: 70, tag: '学业复习', content: '真题模拟与复盘', createdAt: iso, updatedAt: iso, deletedAt: null },
      { id: 'fl-5', taskId: 'demo-task-1', date: anchorDate, startTime: '09:30', endTime: '10:25', duration: 55, tag: '产品设计', content: '核对纸面视觉基线与 1080px 长图', createdAt: iso, updatedAt: iso, deletedAt: null },
      { id: 'fl-6', taskId: 'demo-task-3', date: anchorDate, startTime: '11:00', endTime: '11:40', duration: 40, tag: '项目推进', content: '完成第 11 篇案例拆解', createdAt: iso, updatedAt: iso, deletedAt: null },
    ],
    progressRecords: [
      {
        id: 'pr-1',
        taskId: 'demo-task-3',
        date: anchorDate,
        unitType: 'count',
        delta: 1,
        note: '完成青竹移动端双机协作案例整理',
        source: 'daily',
        createdAt: iso,
        updatedAt: iso,
      },
    ],
    countdowns: [
      {
        id: 'cd-1',
        title: '青竹移动端 1.0 官网首发',
        targetDate: '2027-01-31',
        isAllDay: true,
        category: '项目',
        color: '#247D4A',
        motto: '双端同步丝滑，长图分享惊艳',
        createdAt: iso,
        updatedAt: iso,
        deletedAt: null,
      },
      {
        id: 'cd-2',
        title: '分布式系统期末考试',
        targetDate: '2027-01-14',
        isAllDay: true,
        category: '学业',
        color: '#1E6FB8',
        motto: '吃透核心协议与一致性边界',
        createdAt: iso,
        updatedAt: iso,
        deletedAt: null,
      },
      {
        id: 'cd-3',
        title: '春招 AI 产品经理首轮投递',
        targetDate: '2027-02-18',
        isAllDay: true,
        category: '成长',
        color: '#D98B16',
        motto: '拿真实上线产品与数据说话',
        createdAt: iso,
        updatedAt: iso,
        deletedAt: null,
      },
    ],
    journals: {
      '2026-12-31': {
        date: '2026-12-31',
        lifeLog: '年底最后一天，把青竹移动端架构调研彻底收敛完毕，确认了双机物理隔离零冲突流水线。晚饭吃了清汤牛肉面，状态很稳。',
        showInLibrary: true,
        mood: '平静充实',
        starred: true,
        updatedAt: '2026-12-31T22:30:00.000+08:00',
      },
      [anchorDate]: {
        date: anchorDate,
        lifeLog: '新年第一天正式启动青竹移动端研发！上午专注 95 分钟，状态在 09:30–11:30 最集中。下午复习分布式系统并测试移动端每日总结长图导出。',
        showInLibrary: true,
        mood: '笃定兴奋',
        starred: true,
        updatedAt: iso,
      },
    },
    dailyStats: [],
    semesters: [
      {
        id: 'sem-2026-fall',
        name: '2026-2027 第一学期',
        startDate: '2026-09-07',
        totalWeeks: 20,
        isCurrent: true,
        createdAt: iso,
        updatedAt: iso,
        deletedAt: null,
      },
    ],
    courses: [
      {
        id: 'course-1',
        name: '分布式系统原理',
        teacher: '陈教授',
        color: '#1E6FB8',
        defaultLocation: '55教学楼 B204',
        semesterId: 'sem-2026-fall',
        schedule: [
          {
            id: 'cs-1',
            dayOfWeek: 5,
            startTime: '08:00',
            endTime: '09:35',
            location: '55教学楼 B204',
            weekType: 'all',
            startWeek: 1,
            endWeek: 18,
          },
        ],
        createdAt: iso,
        updatedAt: iso,
        deletedAt: null,
      },
      {
        id: 'course-2',
        name: '人机交互与产品设计',
        teacher: '林老师',
        color: '#247D4A',
        defaultLocation: '45教学楼 A301',
        semesterId: 'sem-2026-fall',
        schedule: [
          {
            id: 'cs-2',
            dayOfWeek: 5,
            startTime: '14:00',
            endTime: '15:35',
            location: '45教学楼 A301',
            weekType: 'all',
            startWeek: 1,
            endWeek: 18,
          },
        ],
        createdAt: iso,
        updatedAt: iso,
        deletedAt: null,
      },
    ],
    courseExceptions: [],
    weeklyReviews: [
      {
        id: 'wr-1',
        startDate: '2026-12-28',
        endDate: '2027-01-03',
        content: '本周把桌面端遗留打磨收尾并正式拉开移动端双机协同序幕，上午深专注效率明显高于深夜。',
        nextWeekPlan: '推进移动端 SQLite、AI 智能体工作台与每日总结 1080px 长图联调。',
        statsSnapshot: {
          totalFocusMinutes: 350,
          completedTasks: 8,
          completionRate: 80,
        },
        createdAt: iso,
        updatedAt: iso,
        deletedAt: null,
      },
    ],
    sleepRecords: [
      { id: 'sl-1', date: '2026-12-28', bedTime: '23:20', wakeTime: '07:10', duration: 470, quality: 4, tags: ['深睡稳定'], source: 'manual', createdAt: iso, updatedAt: iso, deletedAt: null },
      { id: 'sl-2', date: '2026-12-29', bedTime: '23:10', wakeTime: '07:05', duration: 475, quality: 5, tags: ['睡前阅读'], source: 'manual', createdAt: iso, updatedAt: iso, deletedAt: null },
      { id: 'sl-3', date: '2026-12-30', bedTime: '00:15', wakeTime: '07:15', duration: 420, quality: 3, tags: ['晚睡'], source: 'manual', createdAt: iso, updatedAt: iso, deletedAt: null },
      { id: 'sl-4', date: '2026-12-31', bedTime: '23:30', wakeTime: '07:20', duration: 470, quality: 4, tags: ['规律作息'], source: 'manual', createdAt: iso, updatedAt: iso, deletedAt: null },
      { id: 'sl-5', date: anchorDate, bedTime: '23:05', wakeTime: '07:00', duration: 475, quality: 5, tags: ['精力充沛'], memo: '早睡一小时第二天上午非常清醒', source: 'manual', createdAt: iso, updatedAt: iso, deletedAt: null },
    ],
    dietRecords: [
      {
        id: 'diet-1',
        date: anchorDate,
        time: '07:45',
        type: 'breakfast',
        name: '全麦吐司 + 水煮蛋 + 无糖豆浆',
        icons: ['🥚', '🍞'],
        tags: ['homemade', 'healthy', 'high-protein'],
        feeling: 'perfect',
        cost: 12,
        healthScore: 5,
        createdAt: iso,
        updatedAt: iso,
        deletedAt: null,
      },
      {
        id: 'diet-2',
        date: anchorDate,
        time: '12:15',
        type: 'lunch',
        name: '清炖鸡胸时蔬拌饭',
        icons: ['🥗', '🍚'],
        tags: ['canteen', 'healthy', 'light'],
        feeling: 'perfect',
        cost: 19,
        healthScore: 5,
        createdAt: iso,
        updatedAt: iso,
        deletedAt: null,
      },
    ],
    dietFavorites: [
      {
        id: 'fav-1',
        name: '全麦吐司配水煮蛋',
        icons: ['🥚', '🍞'],
        tags: ['homemade', 'healthy', 'high-protein'],
        feeling: 'perfect',
        createdAt: iso,
        updatedAt: iso,
        deletedAt: null,
        lastUsedAt: iso,
      },
      {
        id: 'fav-2',
        name: '食堂鸡胸肉时蔬饭',
        icons: ['🥗', '🍚'],
        tags: ['canteen', 'healthy', 'light'],
        feeling: 'perfect',
        createdAt: iso,
        updatedAt: iso,
        deletedAt: null,
        lastUsedAt: iso,
      },
      {
        id: 'fav-3',
        name: '美式咖啡（少冰无糖）',
        icons: ['☕'],
        tags: ['drink', 'light'],
        feeling: 'light',
        createdAt: iso,
        updatedAt: iso,
        deletedAt: null,
      },
    ],
    waterRecords: [
      {
        id: `water-${anchorDate}`,
        date: anchorDate,
        amount: 1200,
        goal: 2000,
        goalUpdatedAt: iso,
        intakes: [
          { intakeId: 'wi-1', time: '07:20', amount: 300, createdAt: iso, updatedAt: iso, deletedAt: null },
          { intakeId: 'wi-2', time: '09:40', amount: 300, createdAt: iso, updatedAt: iso, deletedAt: null },
          { intakeId: 'wi-3', time: '11:30', amount: 300, createdAt: iso, updatedAt: iso, deletedAt: null },
          { intakeId: 'wi-4', time: '13:15', amount: 300, createdAt: iso, updatedAt: iso, deletedAt: null },
        ],
        createdAt: iso,
        updatedAt: iso,
        deletedAt: null,
      },
    ],
    reflectionLetters: [
      {
        id: 'rl-demo-1',
        weekStart: '2026-12-28',
        weekEnd: '2027-01-03',
        generatedAt: iso,
        providerModel: 'demo-sandbox',
        observations: [
          {
            dimension: 'focus',
            text: '近 5 天有效样本中，当你在 23:30 前入睡时，次日上午 09:00–11:30 平均专注 63 分钟，比晚睡日高出 38%。',
            dataStatus: 'sufficient',
            evidence: ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', anchorDate],
          },
        ],
        suggestedAction: {
          title: '把本周最烧脑的分布式复习固定安排在上午 09:30',
          note: '避开晚间疲惫时段，提高单段专注质量',
          status: 'suggested',
        },
        encouragement: '稳扎稳打的节奏已经建立起来，保持这份清晰感继续推进。',
        privacyLevel: 'S1-local',
        derivedFrom: ['sleepRecords', 'focusLogs', 'tasks'],
        createdAt: iso,
        updatedAt: iso,
        deletedAt: null,
      },
    ],
    aiMemoryCards: [],
    aiChatSessions: [
      {
        id: 'demo-session-1',
        title: '今日安排与精力洞察',
        source: 'ai-assistant',
        activeDate: anchorDate,
        createdAt: iso,
        updatedAt: iso,
        archivedAt: null,
      },
    ],
    aiChatMessages: [
      {
        id: 'demo-msg-1',
        sessionId: 'demo-session-1',
        role: 'user',
        text: '帮我看看这周睡得早和专注的关系，顺便把今晚复习安排成任务。',
        blocks: [
          {
            kind: 'text',
            text: '帮我看看这周睡得早和专注的关系，顺便把今晚复习安排成任务。',
          },
        ],
        status: 'complete',
        createdAt: iso,
        clearedAt: null,
      },
      {
        id: 'demo-msg-2',
        sessionId: 'demo-session-1',
        role: 'assistant',
        text: '已核对近 5 天完整睡眠与专注样本：23:30 前入睡的 4 天里，上午平均专注 63 分钟。下面为你准备了可微调的任务创建确认卡，确认后即可写入本地库。',
        blocks: [
          {
            kind: 'text',
            text: '已核对近 5 天完整睡眠与专注样本：23:30 前入睡的 4 天里，上午平均专注 63 分钟。下面为你准备了可微调的任务创建确认卡，确认后即可写入本地库。',
          },
        ],
        status: 'complete',
        createdAt: iso,
        clearedAt: null,
      },
    ],
    aiActionProposals: [],
    aiActionExecutions: [],
    aiAssistantProfiles: [],
    aiExternalToolConfigs: [],
    settings,
  };
}

interface DemoNotesState {
  docs: Record<string, MobileNoteDocument>;
  meta: Record<string, MobileNoteMeta>;
}

function createDemoNotesState(anchorDate: string): DemoNotesState {
  const iso = `${anchorDate}T09:00:00.000+08:00`;
  const note1 = '# 分布式系统期末重点\n\n- Raft 领导人选举与日志复制\n- 两阶段提交阻塞边界\n- 线性一致性 vs 最终一致性\n';
  const note2 = '# 青竹移动端设计原则\n\n- 暖白纸面 `#FBF9F6` 基底与白卡层次\n- 单手高频录入零摩擦\n- 所有高风险 AI 写入必须先经确认卡\n';
  const note3 = '# 随手灵感\n\n周末整理 1080px 每日总结分享模板与局域网同步配对演示脚本。\n';

  return {
    docs: {
      '学业/分布式系统期末重点.md': {
        path: '学业/分布式系统期末重点.md',
        title: '分布式系统期末重点',
        content: note1,
        sha256: simpleHash(note1),
        updatedAt: iso,
      },
      '产品/青竹移动端设计原则.md': {
        path: '产品/青竹移动端设计原则.md',
        title: '青竹移动端设计原则',
        content: note2,
        sha256: simpleHash(note2),
        updatedAt: iso,
      },
      '随手灵感.md': {
        path: '随手灵感.md',
        title: '随手灵感',
        content: note3,
        sha256: simpleHash(note3),
        updatedAt: iso,
      },
    },
    meta: {
      '学业/分布式系统期末重点.md': { tags: ['期末', '分布式'], starred: true },
      '产品/青竹移动端设计原则.md': { tags: ['青竹', '移动端'], starred: true },
      '随手灵感.md': { tags: ['灵感'], starred: false },
    },
  };
}

function createDemoMemoryState(anchorDate: string): {
  profileFields: UserProfileFieldView[];
  pendingProposals: ProfileRevisionProposalView[];
  memories: MemoryItemView[];
  softCommitments: SoftCommitmentSummary[];
} {
  const iso = `${anchorDate}T09:00:00.000+08:00`;
  return {
    profileFields: [
      {
        fieldKey: 'chronotype_peak',
        category: '作息与精力',
        label: '高效专注黄金时段',
        valueText: '上午 09:30–11:30 认知效率最高，适合攻克高难任务',
        authority: 'user_locked',
        confidence: 0.95,
        evidenceCount: 5,
        evidenceRefs: [{ sourceType: 'focusLogs', sourceId: 'fl-5', date: anchorDate }],
        privacyLevel: 'standard',
        updatedBy: 'user',
        createdAt: iso,
        updatedAt: iso,
      },
      {
        fieldKey: 'diet_preference',
        category: '生活偏好',
        label: '日常饮食偏好',
        valueText: '偏好清淡高蛋白，工作日以食堂时蔬饭和自制早餐为主',
        authority: 'ai_inferred',
        confidence: 0.84,
        evidenceCount: 4,
        evidenceRefs: [{ sourceType: 'dietRecords', sourceId: 'diet-1', date: anchorDate }],
        privacyLevel: 'standard',
        updatedBy: 'ai',
        createdAt: iso,
        updatedAt: iso,
      },
    ],
    pendingProposals: [
      {
        id: 'prop-sleep-target',
        fieldKey: 'sleep_target',
        currentValue: null,
        proposedValue: '目标 23:15 前入睡（近 5 天中 4 天在 23:30 前入睡且次日专注更稳）',
        rationale: '基于 2026-12-28 至 2027-01-01 连续 5 天睡眠与专注记录沉淀。',
        evidenceRefs: [{ sourceType: 'sleepRecords', sourceId: 'sl-5', date: anchorDate }],
        confidence: 0.88,
        status: 'pending',
        cooldownUntil: null,
        createdAt: iso,
        resolvedAt: null,
      },
    ],
    memories: [
      {
        id: 'mem-1',
        memoryType: 'procedural',
        domain: 'study',
        title: '考试前 2 周拆解知识树复习法',
        content: '2026-12-29 至 2027-01-01 连续 3 天采用先列核心协议再刷异常场景题，单段专注稳定 60 分钟以上。',
        segmentedText: '考试 复习 分布式 协议 专注',
        tags: ['学习方法', '分布式'],
        validFrom: '2026-12-29',
        validTo: null,
        createdAt: iso,
        invalidAt: null,
        supersededBy: null,
        status: 'active',
        importance: 8,
        confidence: 0.86,
        evidenceCount: 3,
        lastAccessedAt: iso,
        lastConfirmedAt: iso,
        pinned: true,
        authority: 'log_derived',
        privacyLevel: 'standard',
        provenance: [
          {
            id: 1,
            memoryId: 'mem-1',
            sourceType: 'focusLogs',
            sourceId: 'fl-2',
            sourceDate: '2026-12-29',
            sourceExcerpt: '分布式共识算法精读 60 分钟',
            createdAt: iso,
          },
        ],
      },
      {
        id: 'mem-2',
        memoryType: 'semantic',
        domain: 'project',
        title: '青竹移动端 1 月底发布目标',
        content: '目标于 2027-01-31 前完成青竹移动端 Android APK 官网首发与双端无线同步演示视频。',
        segmentedText: '青竹 移动端 发布 官网 同步',
        tags: ['青竹', '里程碑'],
        validFrom: anchorDate,
        validTo: '2027-01-31',
        createdAt: iso,
        invalidAt: null,
        supersededBy: null,
        status: 'active',
        importance: 9,
        confidence: 0.96,
        evidenceCount: 3,
        lastAccessedAt: iso,
        lastConfirmedAt: iso,
        pinned: true,
        authority: 'user_explicit',
        privacyLevel: 'standard',
        provenance: [],
      },
    ],
    softCommitments: [
      {
        memoryId: 'mem-2',
        title: '本周保持 23:30 前入睡并完成 2 篇产品拆解',
        content: '已在 2027-01-01 完成 1 篇拆解，昨晚 23:05 入睡达标。',
        statusLabel: 'recently_met',
        followUpHint: '今晚继续在 23:15 前收尾即可达成连胜',
        validFrom: anchorDate,
        validTo: '2027-01-07',
        dueDate: '2027-01-07',
        tags: ['作息', '自我提升'],
      },
    ],
  };
}

function buildNoteTree(docs: Record<string, MobileNoteDocument>): MobileNoteNode[] {
  const dirs = new Map<string, MobileNoteNode>();
  const roots: MobileNoteNode[] = [];

  for (const doc of Object.values(docs)) {
    const parts = doc.path.split('/');
    if (parts.length === 1) {
      roots.push({
        path: doc.path,
        name: doc.title,
        type: 'file',
        updatedAt: doc.updatedAt,
      });
      continue;
    }
    const folderName = parts[0];
    let folder = dirs.get(folderName);
    if (!folder) {
      folder = {
        path: folderName,
        name: folderName,
        type: 'directory',
        children: [],
      };
      dirs.set(folderName, folder);
      roots.push(folder);
    }
    folder.children?.push({
      path: doc.path,
      name: doc.title,
      type: 'file',
      updatedAt: doc.updatedAt,
    });
  }

  return roots.sort((a, b) => a.path.localeCompare(b.path, 'zh-CN'));
}

/**
 * 冻结的免密钥完整内存演示适配器（M0 锁定）。
 * 使 2 号电脑（B 轨）无需等待 1 号电脑（A 轨）即可从第 1 分钟独立运行、交互与验收全部 9 大业务页面。
 */
export function createMockPlatformAdapter(
  anchorDate: string = MOBILE_ANCHOR_DATE,
): MobilePlatformAdapter {
  let dbState: DBData = createDemoSeedDBData(anchorDate);
  let notesState: DemoNotesState = createDemoNotesState(anchorDate);
  let memoryState = createDemoMemoryState(anchorDate);
  let apiKeyValue: string | null = null;
  let secretVersion = 1;
  let syncStatus: MobileSyncStatus = {
    paired: false,
    peer: null,
    syncing: false,
  };

  const listeners = new Set<(event: PlatformDbChangeEvent) => void>();
  const undoRegistry = new Map<
    string,
    { collection: MobileArrayCollectionKey; entityId: string; previous: unknown }
  >();

  let pendingRuns: AgentPendingRunSummary[] = [
    {
      runId: 'demo-run-approval-1',
      sessionId: 'demo-session-1',
      assistantMessageId: 'demo-msg-2',
      status: 'awaiting_approval',
      expiresAt: `${anchorDate}T23:59:59.000+08:00`,
      createdAt: `${anchorDate}T09:05:00.000+08:00`,
      updatedAt: `${anchorDate}T09:05:00.000+08:00`,
      pendingActions: [
        {
          toolCallId: 'tc-demo-create-task-1',
          toolName: 'task.create',
          riskTier: 'tier_b',
          label: '创建任务（可微调字段）',
          summary: '新建任务「复习分布式系统真题两套」并设为今日高优先计划',
          args: {
            title: '复习分布式系统真题两套',
            planDate: anchorDate,
            startTime: '19:30',
            endTime: '21:00',
            estimatedTime: 90,
            scene: 'study',
            quadrant: 'q1',
            isDailyPlan: true,
          },
          expectedVersions: [],
          idempotencyKey: 'demo-idem-task-create-1',
        },
      ],
    },
  ];

  const emitChange = (
    collection: PlatformDbChangeEvent['collection'],
    entityId?: string,
  ): void => {
    const event: PlatformDbChangeEvent = {
      collection,
      entityId,
      at: `${anchorDate}T12:00:00.000+08:00`,
    };
    listeners.forEach((listener) => listener(event));
  };

  const getSecretStatus = (): AISecretStatus => ({
    hasKey: Boolean(apiKeyValue),
    storageMode: 'session-only',
    canPersist: true,
    secretVersion,
    confirmedEndpoint: null,
    decryptFailed: false,
  });

  return {
    mode: 'mock',
    isDemoSandbox: true,
    anchorDate,

    db: {
      async getSnapshot() {
        return clone(dbState);
      },

      async upsertEntity<K extends MobileArrayCollectionKey>(
        collection: K,
        item: MobileArrayCollectionMap[K],
      ) {
        const list = (dbState[collection] ?? []) as Array<{ id: string }>;
        const nextItem = clone(item);
        const idx = list.findIndex((entry) => entry.id === nextItem.id);
        if (idx >= 0) {
          list[idx] = nextItem;
        } else {
          list.push(nextItem);
        }
        (dbState as unknown as Record<string, unknown>)[collection] = list;
        emitChange(collection, nextItem.id);
        return clone(nextItem);
      },

      async softDeleteEntity(collection, id, deletedAt) {
        const list = (dbState[collection] ?? []) as Array<{
          id: string;
          deletedAt?: string | null;
          updatedAt?: string;
        }>;
        const found = list.find((entry) => entry.id === id);
        if (!found) return false;
        const ts = deletedAt ?? `${anchorDate}T12:00:00.000+08:00`;
        found.deletedAt = ts;
        found.updatedAt = ts;
        emitChange(collection, id);
        return true;
      },

      async restoreEntity(collection, id) {
        const list = (dbState[collection] ?? []) as Array<{
          id: string;
          deletedAt?: string | null;
          updatedAt?: string;
        }>;
        const found = list.find((entry) => entry.id === id);
        if (!found) return false;
        found.deletedAt = null;
        found.updatedAt = `${anchorDate}T12:01:00.000+08:00`;
        emitChange(collection, id);
        return true;
      },

      async upsertJournal(date, patch) {
        const prev = dbState.journals[date];
        const next: DailyJournal = {
          date,
          lifeLog: patch.lifeLog,
          showInLibrary: patch.showInLibrary ?? prev?.showInLibrary ?? true,
          mood: patch.mood ?? prev?.mood,
          starred: patch.starred ?? prev?.starred ?? false,
          updatedAt: patch.updatedAt ?? `${anchorDate}T12:00:00.000+08:00`,
        };
        dbState.journals[date] = next;
        emitChange('journals', date);
        return clone(next);
      },

      async updateSettings(patch: AppSettingsPatch) {
        const base = dbState.settings ?? DEFAULT_SETTINGS;
        const merged: AppSettings = normalizeSettings({
          ...base,
          general: { ...base.general, ...patch.general },
          companion: { ...base.companion, ...patch.companion },
          schedule: { ...base.schedule, ...patch.schedule },
          focus: {
            ...base.focus,
            ...patch.focus,
            pomodoro: { ...base.focus.pomodoro, ...patch.focus?.pomodoro },
            sounds: { ...base.focus.sounds, ...patch.focus?.sounds },
            display: { ...base.focus.display, ...patch.focus?.display },
          },
          notifications: {
            dailySummary: {
              ...base.notifications.dailySummary,
              ...patch.notifications?.dailySummary,
            },
            focusReminder: {
              ...base.notifications.focusReminder,
              ...patch.notifications?.focusReminder,
            },
          },
          interface: { ...base.interface, ...patch.interface },
          diet: { ...base.diet, ...patch.diet },
          dailySummary: {
            sections: {
              ...base.dailySummary.sections,
              ...patch.dailySummary?.sections,
            },
            journalTemplates:
              patch.dailySummary?.journalTemplates ?? base.dailySummary.journalTemplates,
          },
          ai: { ...base.ai, ...patch.ai },
        }).settings;
        dbState.settings = merged;
        emitChange('settings');
        return clone(merged);
      },

      async resetDemoSandbox() {
        dbState = createDemoSeedDBData(anchorDate);
        notesState = createDemoNotesState(anchorDate);
        memoryState = createDemoMemoryState(anchorDate);
        emitChange('all');
        return clone(dbState);
      },

      subscribe(listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    },

    notes: {
      async listTree() {
        return buildNoteTree(notesState.docs);
      },

      async readNote(relativePath) {
        const doc = notesState.docs[relativePath];
        return doc ? clone(doc) : null;
      },

      async writeNote(relativePath, content) {
        const name = relativePath.split('/').pop() ?? relativePath;
        const title = name.replace(/\.md$/i, '');
        const doc: MobileNoteDocument = {
          path: relativePath,
          title,
          content,
          sha256: simpleHash(content),
          updatedAt: `${anchorDate}T12:00:00.000+08:00`,
        };
        notesState.docs[relativePath] = doc;
        emitChange('notes', relativePath);
        return clone(doc);
      },

      async deleteNote(relativePath) {
        if (!notesState.docs[relativePath]) return false;
        delete notesState.docs[relativePath];
        delete notesState.meta[relativePath];
        emitChange('notes', relativePath);
        return true;
      },

      async searchNotes(query) {
        const trimmed = query.trim().toLowerCase();
        if (!trimmed) return [];
        const hits: MobileNoteSearchHit[] = [];
        for (const doc of Object.values(notesState.docs)) {
          if (doc.title.toLowerCase().includes(trimmed)) {
            hits.push({
              path: doc.path,
              title: doc.title,
              excerpt: doc.content.slice(0, 80),
              matchType: 'title',
            });
          } else if (doc.content.toLowerCase().includes(trimmed)) {
            const idx = doc.content.toLowerCase().indexOf(trimmed);
            const start = Math.max(0, idx - 20);
            hits.push({
              path: doc.path,
              title: doc.title,
              excerpt: doc.content.slice(start, start + 80),
              matchType: 'content',
            });
          }
        }
        return hits;
      },

      async readMeta() {
        return clone(notesState.meta);
      },

      async writeMeta(relativePath, meta) {
        if (meta === null) {
          delete notesState.meta[relativePath];
        } else {
          notesState.meta[relativePath] = clone(meta);
        }
        emitChange('notes', relativePath);
      },
    },

    ai: {
      async runTurn(input: MobileAgentTurnInput, onStream?: (event: AIChatStreamEvent) => void) {
        const runId = `demo-run-${Date.now()}`;
        const assistantMessageId = `demo-asst-${Date.now()}`;
        const now = `${anchorDate}T12:00:00.000+08:00`;

        const userMsg: AIChatMessage = {
          id: `demo-user-${Date.now()}`,
          sessionId: input.sessionId,
          role: 'user',
          text: input.input,
          blocks: [{ kind: 'text', text: input.input }],
          status: 'complete',
          createdAt: now,
          clearedAt: null,
        };
        dbState.aiChatMessages = [...(dbState.aiChatMessages ?? []), userMsg];

        const reply = `【免密钥演示沙盒】已收到「${input.input}」。已为你准备一条可微调的任务确认卡，确认后将直接写入今日清单，并支持一键撤回。`;
        onStream?.({ runId, kind: 'text-delta', payload: reply, at: now, stepIndex: 1 });
        onStream?.({ runId, kind: 'done', payload: '', at: now, stepIndex: 1 });

        const asstMsg: AIChatMessage = {
          id: assistantMessageId,
          sessionId: input.sessionId,
          role: 'assistant',
          text: reply,
          blocks: [{ kind: 'text', text: reply }],
          status: 'complete',
          createdAt: now,
          clearedAt: null,
        };
        dbState.aiChatMessages = [...(dbState.aiChatMessages ?? []), asstMsg];

        const draft: AgentPendingRunSummary = {
          runId,
          sessionId: input.sessionId,
          assistantMessageId,
          status: 'awaiting_approval',
          expiresAt: `${anchorDate}T23:59:59.000+08:00`,
          createdAt: now,
          updatedAt: now,
          pendingActions: [
            {
              toolCallId: `tc-${runId}`,
              toolName: 'task.create',
              riskTier: 'tier_b',
              label: '新建待办任务',
              summary: `根据口述创建任务：${input.input.slice(0, 24)}`,
              args: {
                title: input.input.slice(0, 24) || '新建日常待办',
                planDate: input.activeDate ?? anchorDate,
                scene: 'life',
                quadrant: 'q2',
                isDailyPlan: true,
              },
              expectedVersions: [],
              idempotencyKey: `idem-${runId}`,
            },
          ],
        };
        pendingRuns = [draft, ...pendingRuns];
        emitChange('aiChatMessages', assistantMessageId);

        return {
          ok: true,
          status: 'awaiting_approval',
          runId,
          sessionId: input.sessionId,
          assistantMessageId,
          route: 'agent_loop',
          emotionLevel: 'neutral',
          circadianWindow: 'midday',
          replyText: reply,
          toolTrace: [
            {
              toolCallId: `tc-${runId}`,
              toolName: 'task.create',
              step: 1,
              riskTier: 'tier_b',
              status: 'awaiting_approval',
              argumentSummary: input.input.slice(0, 32),
              durationMs: 18,
            },
          ],
          pendingActions: draft.pendingActions,
          pendingExpiresAt: draft.expiresAt,
          usageSummary: {
            promptTokens: 0,
            completionTokens: 0,
            cachedInputTokens: 0,
            steps: 1,
            durationMs: 24,
          },
        };
      },

      async resumePending(input: MobileAgentResumeInput): Promise<AgentRunResult> {
        const found = pendingRuns.find((run) => run.runId === input.runId);
        const now = `${anchorDate}T12:05:00.000+08:00`;
        if (!found) {
          return {
            ok: false,
            status: 'error',
            runId: input.runId,
            sessionId: 'demo-session-1',
            assistantMessageId: 'missing',
            route: 'agent_loop',
            emotionLevel: 'neutral',
            circadianWindow: 'midday',
            replyText: '未找到对应的待确认操作。',
            toolTrace: [],
            usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0, durationMs: 1 },
            error: { code: 'not_found', message: '待确认操作不存在', retryable: false },
          };
        }

        const toolTrace: AgentRunResult['toolTrace'] = [];
        for (const action of found.pendingActions) {
          if (!input.approvedToolCallIds.includes(action.toolCallId)) {
            continue;
          }
          const finalArgs = {
            ...action.args,
            ...(input.modifiedArgsByToolCallId?.[action.toolCallId] ?? {}),
          };
          const newTaskId = `demo-ai-task-${Date.now()}`;
          const createdTask: Task = {
            id: newTaskId,
            title: String(finalArgs.title ?? 'AI 新建任务'),
            status: 'todo',
            scene: (finalArgs.scene as Task['scene']) ?? 'life',
            quadrant: (finalArgs.quadrant as Task['quadrant']) ?? 'q2',
            planDate: String(finalArgs.planDate ?? anchorDate),
            dateMode: 'single',
            isDailyPlan: Boolean(finalArgs.isDailyPlan ?? true),
            estimatedTime:
              typeof finalArgs.estimatedTime === 'number' ? finalArgs.estimatedTime : 30,
            timeSpent: 0,
            startTime: typeof finalArgs.startTime === 'string' ? finalArgs.startTime : undefined,
            endTime: typeof finalArgs.endTime === 'string' ? finalArgs.endTime : undefined,
            createdAt: now,
            updatedAt: now,
            deletedAt: null,
          };
          dbState.tasks.push(createdTask);
          const undoToken = `undo-${newTaskId}`;
          undoRegistry.set(undoToken, {
            collection: 'tasks',
            entityId: newTaskId,
            previous: null,
          });
          toolTrace.push({
            toolCallId: action.toolCallId,
            toolName: action.toolName,
            step: 1,
            riskTier: 'tier_b',
            status: 'succeeded',
            argumentSummary: createdTask.title,
            resultSummary: `已写入任务「${createdTask.title}」`,
            undoToken,
            durationMs: 12,
          });
        }

        found.status = 'resumed';
        emitChange('tasks');
        return {
          ok: true,
          status: 'completed',
          runId: found.runId,
          sessionId: found.sessionId,
          assistantMessageId: found.assistantMessageId,
          route: 'agent_loop',
          emotionLevel: 'neutral',
          circadianWindow: 'midday',
          replyText: `已按你的确认执行 ${toolTrace.length} 项操作，随时可点一键撤回。`,
          toolTrace,
          committedMutations: toolTrace.length > 0,
          usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 1, durationMs: 14 },
        };
      },

      async rejectPending(runId) {
        const found = pendingRuns.find((run) => run.runId === runId);
        if (!found) return { ok: false, message: '未找到待确认记录' };
        found.status = 'rejected';
        emitChange('aiChatMessages');
        return { ok: true, message: '已取消该操作，未修改本地数据。' };
      },

      async undoAction(undoToken): Promise<AgentUndoResult> {
        const record = undoRegistry.get(undoToken);
        if (!record) {
          return { ok: false, message: '未找到可撤回的操作记录。' };
        }
        const list = (dbState[record.collection] ?? []) as Array<{ id: string; deletedAt?: string | null }>;
        const target = list.find((item) => item.id === record.entityId);
        if (target) {
          target.deletedAt = `${anchorDate}T12:10:00.000+08:00`;
        }
        undoRegistry.delete(undoToken);
        emitChange(record.collection, record.entityId);
        return {
          ok: true,
          message: '已撤回该次助手写入。',
          changedKeys: [record.collection],
        };
      },

      async listPendingRuns(sessionId) {
        return clone(
          pendingRuns.filter(
            (run) =>
              run.status === 'awaiting_approval' &&
              (!sessionId || run.sessionId === sessionId),
          ),
        );
      },

      async getMemoryCenterSnapshot(query): Promise<AgentMemoryCenterSnapshot> {
        const q = (query ?? '').trim().toLowerCase();
        const memories = q
          ? memoryState.memories.filter(
              (item) =>
                item.title.toLowerCase().includes(q) ||
                item.content.toLowerCase().includes(q) ||
                item.tags.some((t) => t.toLowerCase().includes(q)),
            )
          : memoryState.memories;

        return clone({
          generatedAt: `${anchorDate}T12:00:00.000+08:00`,
          profileFields: memoryState.profileFields,
          pendingProposals: memoryState.pendingProposals.filter((p) => p.status === 'pending'),
          memories,
          softCommitments: memoryState.softCommitments,
        });
      },

      async upsertProfileField(req: ProfileFieldUpsertRequest) {
        const now = `${anchorDate}T12:00:00.000+08:00`;
        const idx = memoryState.profileFields.findIndex((f) => f.fieldKey === req.fieldKey);
        const next: UserProfileFieldView = {
          fieldKey: req.fieldKey,
          category: req.category,
          label: req.label,
          valueText: req.valueText,
          authority: req.lock ? 'user_locked' : 'user_edited',
          confidence: 1,
          evidenceCount: 1,
          evidenceRefs: [],
          privacyLevel: req.privacyLevel ?? 'standard',
          updatedBy: 'user',
          createdAt: idx >= 0 ? memoryState.profileFields[idx].createdAt : now,
          updatedAt: now,
        };
        if (idx >= 0) {
          memoryState.profileFields[idx] = next;
        } else {
          memoryState.profileFields.push(next);
        }
        emitChange('memory', req.fieldKey);
        return { ok: true, field: clone(next) };
      },

      async setProfileFieldLock(fieldKey, locked) {
        const field = memoryState.profileFields.find((f) => f.fieldKey === fieldKey);
        if (!field) return { ok: false };
        field.authority = locked ? 'user_locked' : 'user_edited';
        emitChange('memory', fieldKey);
        return { ok: true };
      },

      async resolveProfileProposal(proposalId, decision, editedValue) {
        const proposal = memoryState.pendingProposals.find((p) => p.id === proposalId);
        if (!proposal) return { ok: false };
        proposal.status = decision;
        proposal.resolvedAt = `${anchorDate}T12:00:00.000+08:00`;
        if (decision === 'accepted') {
          await this.upsertProfileField({
            fieldKey: proposal.fieldKey,
            category: '作息与精力',
            label: '目标入睡时间',
            valueText: editedValue ?? proposal.proposedValue,
          });
        }
        emitChange('memory', proposalId);
        return { ok: true };
      },

      async updateMemoryItem(id, patch) {
        const item = memoryState.memories.find((m) => m.id === id);
        if (!item) return { ok: false };
        if (patch.title !== undefined) item.title = patch.title;
        if (patch.content !== undefined) item.content = patch.content;
        if (patch.pinned !== undefined) item.pinned = patch.pinned;
        if (patch.status !== undefined) item.status = patch.status as MemoryStatus;
        emitChange('memory', id);
        return { ok: true };
      },

      async forgetMemoryItem(id) {
        const idx = memoryState.memories.findIndex((m) => m.id === id);
        if (idx < 0) return { ok: false };
        memoryState.memories.splice(idx, 1);
        emitChange('memory', id);
        return { ok: true };
      },

      async correlatePatterns(days = 14): Promise<MobileCorrelationReport> {
        const sleepDates = new Set(
          dbState.sleepRecords.filter((r) => !r.deletedAt).map((r) => r.date),
        );
        const focusDates = new Set(
          dbState.focusLogs.filter((r) => !r.deletedAt).map((r) => r.date),
        );
        const overlap = Array.from(sleepDates)
          .filter((d) => focusDates.has(d))
          .sort();
        const eligible = overlap.length >= 5;

        return {
          anchorDate,
          lookbackDays: days,
          validSampleDays: overlap.length,
          minRequiredDays: 5,
          eligible,
          notice: eligible
            ? undefined
            : `当前同日有效样本仅 ${overlap.length} 天，需满 5 天后才输出关联结论。`,
          metrics: eligible
            ? [
                {
                  id: 'sleep-vs-focus',
                  title: '23:30 前入睡与次日上午专注时长',
                  sampleDays: overlap.length,
                  summary: '23:30 前入睡的日期，次日上午平均专注 63 分钟，整体效率提升约 38%。',
                  direction: 'positive',
                  evidenceDates: overlap,
                },
              ]
            : [],
        };
      },

      async getEnergyBudget(date): Promise<MobileEnergyBudget> {
        const sleep = dbState.sleepRecords.find((r) => r.date === date && !r.deletedAt);
        const sleepHours = sleep ? Math.round((sleep.duration / 60) * 10) / 10 : null;
        return {
          date,
          sleepHours,
          courseMinutes: 190,
          peakWindowLabel: '09:30 – 11:30',
          availableFocusMinutes: 150,
          recommendedDeepBlocks: 3,
          rationale:
            '今日有 2 节课程（共 190 分钟），昨晚睡眠 7.9 小时状态优良，建议把核心难题安排在上午 09:30–11:30。',
        };
      },
    },

    secrets: {
      async getApiKeyStatus() {
        return getSecretStatus();
      },
      async saveApiKey(apiKey) {
        apiKeyValue = apiKey.trim() || null;
        secretVersion += 1;
        return getSecretStatus();
      },
      async clearApiKey() {
        apiKeyValue = null;
        secretVersion += 1;
        return getSecretStatus();
      },
      async getMaskedApiKeyPreview() {
        if (!apiKeyValue) return null;
        if (apiKeyValue.length <= 8) return '****';
        return `${apiKeyValue.slice(0, 4)}****${apiKeyValue.slice(-4)}`;
      },
    },

    sync: {
      async getStatus() {
        return clone(syncStatus);
      },

      async pairWithQrPayload(qrPayload, options): Promise<MobileLanSyncResult> {
        const now = `${anchorDate}T12:15:00.000+08:00`;
        const host = qrPayload.startsWith('http') ? qrPayload : 'http://192.168.1.100:39200';
        syncStatus = {
          paired: true,
          syncing: false,
          peer: {
            deviceId: 'desktop-demo-host',
            deviceName: '青竹桌面端（演示）',
            hostUrl: host,
            pairedAt: now,
            lastSyncedAt: now,
          },
          lastResult: {
            ok: true,
            at: now,
            pulledCount: 6,
            pushedCount: 2,
            notesSynced: 3,
            message: '演示局域网扫码配对与增量同步完成',
          },
        };
        if (options?.syncApiKey && !apiKeyValue) {
          apiKeyValue = 'sk-demo-synced-key';
          secretVersion += 1;
        }
        return {
          ok: true,
          at: now,
          pulledCount: 6,
          pushedCount: 2,
          notesSynced: 3,
          apiKeyImported: Boolean(options?.syncApiKey),
          message: '演示局域网扫码配对与增量同步完成',
        };
      },

      async pairWithCode(hostUrl, pairingCode, options): Promise<MobileLanSyncResult> {
        if (!/^\d{6}$/.test(pairingCode.trim())) {
          return {
            ok: false,
            at: `${anchorDate}T12:15:00.000+08:00`,
            pulledCount: 0,
            pushedCount: 0,
            notesSynced: 0,
            apiKeyImported: false,
            message: '请输入 6 位数字配对码',
            error: 'INVALID_PAIRING_CODE',
          };
        }
        return this.pairWithQrPayload(hostUrl, options);
      },

      async syncNow(): Promise<MobileLanSyncResult> {
        const now = `${anchorDate}T12:20:00.000+08:00`;
        if (!syncStatus.paired) {
          return {
            ok: false,
            at: now,
            pulledCount: 0,
            pushedCount: 0,
            notesSynced: 0,
            apiKeyImported: false,
            message: '请先通过二维码或 6 位数字配对码连接桌面端',
            error: 'NOT_PAIRED',
          };
        }
        if (syncStatus.peer) {
          syncStatus.peer.lastSyncedAt = now;
        }
        return {
          ok: true,
          at: now,
          pulledCount: 3,
          pushedCount: 1,
          notesSynced: 1,
          apiKeyImported: false,
          message: '增量同步已完成（零冲突）',
        };
      },

      async exportBackupZip() {
        return {
          ok: true,
          fileUri: `file:///mock-sandbox/qingzhu-backup-${anchorDate}.zip`,
          fileName: `qingzhu-backup-${anchorDate}.zip`,
          bytes: 48_120,
          secretsExcluded: true,
          message: '已生成兼容桌面端的离线备份包（不含任何 API 密钥）。',
        };
      },

      async importBackupZip(fileUri) {
        return {
          ok: true,
          restoredCounts: {
            tasks: dbState.tasks.length,
            habits: dbState.habits.length,
            journals: Object.keys(dbState.journals).length,
          },
          secretsExcluded: true,
          message: `已从 ${fileUri} 完成离线恢复预览（密钥需单独配置）。`,
        };
      },
    },

    media: {
      async savePosterToAlbum(_uri, fileName) {
        return {
          ok: true,
          assetUri: `photos://qingzhu/${fileName}`,
          message: `已保存高清总结长图「${fileName}」至系统相册`,
        };
      },
      async shareFile(_uri, title) {
        return {
          ok: true,
          message: `已调起系统分享：${title ?? '青竹总结长图'}`,
        };
      },
    },
  };
}
