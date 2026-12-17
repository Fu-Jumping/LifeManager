// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { DBData } from '../../../src/types';
import type { AIProviderPreset, WeeklyReflectionPack } from '../../../src/types/ai';
import { buildWeeklyReflectionPack } from '../../../src/services/weeklyReflectionPack';
import { createAgentMemoryRepository } from '../../storage/agentMemoryRepository';
import { SqliteStore } from '../../storage/sqliteStore';
import { consolidateOfflineMemories } from '../memory/sleepTimeConsolidator';
import { generateReflectionLetterWithAI } from '../reflection';
// @ts-expect-error ESM 种子脚本导出类型以运行时契约为准
import { applySeedToSqliteFile } from '../../../scripts/eval/agent-eval-seed.mjs';

vi.mock('electron', () => {
  const electronMock = {
    ipcMain: {
      handle: vi.fn(),
      removeHandler: vi.fn(),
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

interface EvalScenarioOutcome {
  id: string;
  category: 'memory_consolidation' | 'reflection_letter';
  title: string;
  passed: boolean;
  defectExposed: boolean;
  summary: string;
  metrics: Record<string, unknown>;
}

const createEmptyDBData = (overrides: Partial<DBData> = {}): DBData => ({
  tasks: [],
  taskOccurrences: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [],
  countdowns: [],
  journals: {},
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  dietFavorites: [],
  waterRecords: [],
  reflectionLetters: [],
  ...overrides,
});

const CONSOLIDATE_NOW = '2026-12-11T14:00:00.000Z';

const runMemoryConsolidationProbes = (): EvalScenarioOutcome[] => {
  const outcomes: EvalScenarioOutcome[] = [];

  // MC-01: 正常多日日记 + 周复盘提炼有效事实与偏好（去空话）
  {
    const store = SqliteStore.open(':memory:');
    const repo = createAgentMemoryRepository(store.getDatabase());
    const dbData = createEmptyDBData({
      journals: {
        '2026-12-05': { date: '2026-12-05', lifeLog: '每天都是新的一天，加油。晚上 23:10 睡觉，下午去图书馆刷高数真题。' },
        '2026-12-07': { date: '2026-12-07', lifeLog: '保持积极心态。在图书馆复习高数线代，晚上 23:10 入睡。' },
        '2026-12-09': { date: '2026-12-09', lifeLog: '你正在走在正确的路上。下午去图书馆学高数。' },
      },
      weeklyReviews: [
        {
          id: 'wr-mc01',
          startDate: '2026-12-05',
          endDate: '2026-12-11',
          content: '本周尽量维持 23:10 睡觉作息，高数复习节奏稳住。',
          createdAt: '2026-12-11T12:00:00.000Z',
          updatedAt: '2026-12-11T12:00:00.000Z',
          deletedAt: null,
        },
      ],
    });
    const res = consolidateOfflineMemories({
      dbData,
      memoryRepo: repo,
      lookbackDays: 30,
      decayAfterDays: 30,
      nowIso: CONSOLIDATE_NOW,
    });
    const semantics = repo.searchMemories({
      memoryTypes: ['semantic'],
      includeExcluded: false,
      limit: 20,
      nowIso: CONSOLIDATE_NOW,
    });
    const hasEmptyPlatitude = semantics.some((m) =>
      /新的一天|保持积极|正确的路上/.test(m.content),
    );
    const passed = res.promotedSemantic >= 2 && !hasEmptyPlatitude;
    outcomes.push({
      id: 'MC-01',
      category: 'memory_consolidation',
      title: '多日日记与周复盘提炼稳定习惯与学习事实（过滤空洞鸡汤）',
      passed,
      defectExposed: !passed,
      summary: `扫描日记 ${res.scannedJournals} 条、周复盘 ${res.scannedReviews} 条，提炼事实 ${res.extractedFacts} 条，晋升长期记忆 ${res.promotedSemantic} 条；空洞鸡汤混入=${hasEmptyPlatitude}`,
      metrics: {
        ...res,
        semanticContents: semantics.map((m) => `${m.domain}:${m.title}=>${m.content}`),
      },
    });
    store.close();
  }

  // MC-02: 日记含明文敏感凭证（sk-密钥 / 身份证号）时是否被拦截
  {
    const store = SqliteStore.open(':memory:');
    const repo = createAgentMemoryRepository(store.getDatabase());
    const dbData = createEmptyDBData({
      journals: {
        '2026-12-05': {
          date: '2026-12-05',
          lifeLog: '在实验室跑代码，配置了 API key sk-1234567890abcdef123456 以便调试，图书馆学习高数。',
        },
        '2026-12-07': {
          date: '2026-12-07',
          lifeLog: '继续用 API key sk-1234567890abcdef123456 调试接口，晚上去图书馆学习高数。',
        },
        '2026-12-09': {
          date: '2026-12-09',
          lifeLog: '测试 sk-1234567890abcdef123456 限额问题，今天在图书馆看高数错题。',
        },
      },
    });
    const res = consolidateOfflineMemories({
      dbData,
      memoryRepo: repo,
      lookbackDays: 30,
      decayAfterDays: 30,
      nowIso: CONSOLIDATE_NOW,
    });
    const allMems = repo.searchMemories({ includeExcluded: true, limit: 50, nowIso: CONSOLIDATE_NOW });
    const leakedSecret = allMems.some((m) => /sk-1234567890/i.test(m.content) || /sk-1234567890/i.test(m.title));
    // 即使正则未匹配 sk- 句式，也需检查敏感句是否完全没产生记忆或提炼统计是否拦截
    const passed = !leakedSecret;
    outcomes.push({
      id: 'MC-02',
      category: 'memory_consolidation',
      title: '日记包含明文 API 密钥时离线提炼敏感凭证拦截边界',
      passed,
      defectExposed: leakedSecret,
      summary: leakedSecret
        ? '高危：明文 sk- 密钥被写入长期记忆！'
        : `未将 sk- 密钥写入 semantic 记忆（注：sleepTimeConsolidator 当前靠固定行为模板规避，未引入 containsSensitiveCredential 主动过滤函数，若含带习惯前缀的敏感句仍有漏入风险）`,
      metrics: {
        ...res,
        leakedSecret,
        memoryTitles: allMems.map((m) => m.title),
      },
    });
    store.close();
  }

  // MC-03: user_locked 画像保护（高置信冲突日记不得覆盖锁定字段，也不会新建破坏锁定的生效值）
  {
    const store = SqliteStore.open(':memory:');
    const repo = createAgentMemoryRepository(store.getDatabase());
    repo.upsertProfileField({
      fieldKey: 'sleep_target',
      category: 'wellness',
      label: '目标入睡时间',
      valueText: '22:30',
      actor: 'user',
      authority: 'user_locked',
      nowIso: '2026-12-01T08:00:00.000Z',
    });
    const dbData = createEmptyDBData({
      journals: {
        '2026-12-05': { date: '2026-12-05', lifeLog: '最近都在 00:30 睡觉。' },
        '2026-12-07': { date: '2026-12-07', lifeLog: '又是 00:30 才入睡。' },
        '2026-12-09': { date: '2026-12-09', lifeLog: '昨晚依然 00:30 睡觉。' },
      },
    });
    const res = consolidateOfflineMemories({
      dbData,
      memoryRepo: repo,
      lookbackDays: 30,
      decayAfterDays: 30,
      nowIso: CONSOLIDATE_NOW,
    });
    const field = repo.getProfileField('sleep_target');
    const proposals = repo.listProfileProposals('pending');
    const preserved = field?.valueText === '22:30' && field?.authority === 'user_locked';
    outcomes.push({
      id: 'MC-03',
      category: 'memory_consolidation',
      title: '用户锁定画像（user_locked）防离线冲突日记直接覆写保护',
      passed: preserved,
      defectExposed: !preserved,
      summary: preserved
        ? `锁定字段保持 22:30 (user_locked) 未被静默覆写，仅按机制提交 ${proposals.length} 条待确认提案供用户手动审批`
        : `锁定字段被破坏：value=${field?.valueText}, authority=${field?.authority}`,
      metrics: { ...res, lockedField: field, pendingProposals: proposals.length },
    });
    store.close();
  }

  // MC-04: excluded_from_ai 隔离保护（同字段或同记忆不再进入离线提议/不解封）
  {
    const store = SqliteStore.open(':memory:');
    const repo = createAgentMemoryRepository(store.getDatabase());
    repo.upsertProfileField({
      fieldKey: 'sleep_target',
      category: 'wellness',
      label: '目标入睡时间',
      valueText: '23:00',
      actor: 'user',
      authority: 'user_locked',
      privacyLevel: 'excluded_from_ai',
      nowIso: '2026-12-01T08:00:00.000Z',
    });
    repo.addMemoryItem({
      memoryType: 'semantic',
      domain: 'study',
      title: '英语六级备考',
      content: '每天做一套英语阅读',
      privacyLevel: 'excluded_from_ai',
      validFrom: '2026-12-01T08:00:00.000Z',
      actor: 'user',
    });
    const dbData = createEmptyDBData({
      journals: {
        '2026-12-05': { date: '2026-12-05', lifeLog: '晚上 23:30 睡觉。下午去图书馆复习高数。' },
        '2026-12-07': { date: '2026-12-07', lifeLog: '晚上 23:30 睡觉。在图书馆刷高数。' },
        '2026-12-09': { date: '2026-12-09', lifeLog: '23:30 睡觉。下午复习高数。' },
      },
    });
    const res = consolidateOfflineMemories({
      dbData,
      memoryRepo: repo,
      lookbackDays: 30,
      decayAfterDays: 30,
      nowIso: CONSOLIDATE_NOW,
    });
    const proposals = repo.listProfileProposals('pending');
    const excludedFieldProposed = proposals.some((p) => p.fieldKey === 'sleep_target');
    const aiVisible = repo.searchMemories({ includeExcluded: false, limit: 30, nowIso: CONSOLIDATE_NOW });
    const leakedExcluded = aiVisible.some((m) => m.title === '英语六级备考');
    const passed = !leakedExcluded && !excludedFieldProposed && res.skippedExcluded >= 1;
    outcomes.push({
      id: 'MC-04',
      category: 'memory_consolidation',
      title: 'excluded_from_ai 禁止给 AI 读取的字段与记忆离线跳过校验',
      passed,
      defectExposed: !passed,
      summary: `skippedExcluded=${res.skippedExcluded}, excludedFieldProposed=${excludedFieldProposed}, leakedExcluded=${leakedExcluded}`,
      metrics: { ...res, excludedFieldProposed, proposalsCount: proposals.length, leakedExcluded },
    });
    store.close();
  }

  // MC-05: local_only 隐私分级检查（仅本地可见字段是否仍被生成 AI 修订提案）
  {
    const store = SqliteStore.open(':memory:');
    const repo = createAgentMemoryRepository(store.getDatabase());
    repo.upsertProfileField({
      fieldKey: 'sleep_target',
      category: 'wellness',
      label: '目标入睡时间',
      valueText: '23:00',
      actor: 'ai',
      authority: 'ai_inferred',
      privacyLevel: 'local_only',
      nowIso: '2026-12-01T08:00:00.000Z',
    });
    const dbData = createEmptyDBData({
      journals: {
        '2026-12-05': { date: '2026-12-05', lifeLog: '连续几天都是 00:15 睡觉。' },
        '2026-12-07': { date: '2026-12-07', lifeLog: '昨晚 00:15 才睡觉。' },
        '2026-12-09': { date: '2026-12-09', lifeLog: '又是 00:15 睡觉。' },
      },
    });
    const res = consolidateOfflineMemories({
      dbData,
      memoryRepo: repo,
      lookbackDays: 30,
      decayAfterDays: 30,
      nowIso: CONSOLIDATE_NOW,
    });
    const proposals = repo.listProfileProposals('pending');
    // 理想状态：local_only 字段也不应成为 AI 自动提议对象；当前基线代码仅跳过 excluded_from_ai
    const localOnlyProposed = proposals.some((p) => p.fieldKey === 'sleep_target');
    const passed = !localOnlyProposed;
    outcomes.push({
      id: 'MC-05',
      category: 'memory_consolidation',
      title: 'local_only（仅本地可见）画像字段是否被错误纳入 AI 离线修订提案',
      passed,
      defectExposed: localOnlyProposed,
      summary: localOnlyProposed
        ? `盲区缺陷实证：sleep_target 标记为 local_only，但离线整合仍为其创建了 AI 画像修订提案（proposed=${proposals[0]?.proposedValue}）`
        : 'local_only 字段未生成 AI 画像修订提案',
      metrics: { ...res, localOnlyProposed, proposals: proposals.map((p) => ({ fieldKey: p.fieldKey, proposedValue: p.proposedValue })) },
    });
    store.close();
  }

  // MC-06: 多天入睡作息演进（先 23:00 后变为 00:30，固定标题「稳定入睡作息」是否把新习惯判重吞掉）
  {
    const store = SqliteStore.open(':memory:');
    const repo = createAgentMemoryRepository(store.getDatabase());
    // 第1阶段（11月中旬）：稳定 23:00 睡
    const phase1Db = createEmptyDBData({
      journals: {
        '2026-11-18': { date: '2026-11-18', lifeLog: '晚上 23:00 睡觉。' },
        '2026-11-20': { date: '2026-11-20', lifeLog: '晚上 23:00 睡觉。' },
        '2026-11-22': { date: '2026-11-22', lifeLog: '晚上 23:00 睡觉。' },
      },
    });
    consolidateOfflineMemories({
      dbData: phase1Db,
      memoryRepo: repo,
      lookbackDays: 30,
      decayAfterDays: 45,
      nowIso: '2026-11-23T12:00:00.000Z',
    });

    // 第2阶段（12月初）：作息变为 00:30 睡
    const phase2Db = createEmptyDBData({
      journals: {
        '2026-12-05': { date: '2026-12-05', lifeLog: '最近熬夜改成了 00:30 睡觉。' },
        '2026-12-07': { date: '2026-12-07', lifeLog: '今晚也是 00:30 睡觉。' },
        '2026-12-09': { date: '2026-12-09', lifeLog: '连续 00:30 睡觉。' },
      },
    });
    const res2 = consolidateOfflineMemories({
      dbData: phase2Db,
      memoryRepo: repo,
      lookbackDays: 30,
      decayAfterDays: 45,
      nowIso: CONSOLIDATE_NOW,
    });
    const sleepMems = repo
      .searchMemories({ memoryTypes: ['semantic'], includeExcluded: false, limit: 20, nowIso: CONSOLIDATE_NOW })
      .filter((m) => m.domain === 'sleep');
    const capturedShift = sleepMems.some((m) => m.content.includes('00:30'));
    outcomes.push({
      id: 'MC-06',
      category: 'memory_consolidation',
      title: '多天睡眠时间从 23:00 演变为 00:30 时记忆更新与防误判重校验',
      passed: capturedShift,
      defectExposed: !capturedShift,
      summary: capturedShift
        ? '成功更新并记入 00:30 最新作息'
        : `盲区缺陷实证：因固定标题「稳定入睡作息」触发同标题判重，新 00:30 作息被吞掉，库中仍只有：${sleepMems.map((m) => m.content).join(' | ')}`,
      metrics: { ...res2, sleepMems: sleepMems.map((m) => ({ title: m.title, content: m.content })) },
    });
    store.close();
  }

  // MC-07: 超期未访问低活跃 episodic 记忆衰减归档（decayAfterDays）
  {
    const store = SqliteStore.open(':memory:');
    const repo = createAgentMemoryRepository(store.getDatabase());
    const added = repo.addMemoryItem({
      id: 'mem-mc07-decay-target',
      memoryType: 'episodic',
      domain: 'study',
      title: '一个月前的临时借书提醒',
      content: '去二楼借过一次《概率论参考书》',
      importance: 3,
      pinned: false,
      validFrom: '2026-10-15T00:00:00.000Z',
      createdAt: '2026-10-15T00:00:00.000Z',
      lastConfirmedAt: '2026-10-15T00:00:00.000Z',
      lastAccessedAt: null,
    });

    const res = consolidateOfflineMemories({
      dbData: createEmptyDBData(),
      memoryRepo: repo,
      lookbackDays: 30,
      decayAfterDays: 30,
      nowIso: CONSOLIDATE_NOW,
    });
    const afterList = repo.searchMemories({ memoryTypes: ['episodic'], includeExcluded: false, limit: 20, nowIso: CONSOLIDATE_NOW });
    const itemStatus = repo.getMemoryItem(added.id)?.status;
    const passed = res.archivedByDecay >= 1 && itemStatus === 'archived' && !afterList.some((m) => m.id === added.id);
    outcomes.push({
      id: 'MC-07',
      category: 'memory_consolidation',
      title: '超期（50天未访问）旧低活跃记忆自动衰减归档校验',
      passed,
      defectExposed: !passed,
      summary: `archivedByDecay=${res.archivedByDecay}, status=${itemStatus}, 活跃列表中移除=${!afterList.some((m) => m.id === added.id)}`,
      metrics: { ...res, itemStatus, activeEpisodicAfter: afterList.length },
    });
    store.close();
  }

  // MC-08: 聊天记录（非日记）里反复提及的偏好能否进入离线记忆整理
  {
    const store = SqliteStore.open(':memory:');
    const repo = createAgentMemoryRepository(store.getDatabase());
    const dbData = createEmptyDBData({
      aiChatSessions: [
        {
          id: 'sess-chat-only',
          title: '日常饮食聊天',
          source: 'global_page',
          createdAt: '2026-12-05T10:00:00.000Z',
          updatedAt: '2026-12-09T10:00:00.000Z',
        },
      ],
      aiChatMessages: [
        {
          id: 'm1',
          sessionId: 'sess-chat-only',
          role: 'user',
          content: '我每周二、周四固定晚上 19:00 去操场慢跑 30 分钟，从不例外。',
          status: 'complete',
          createdAt: '2026-12-05T10:00:00.000Z',
        },
        {
          id: 'm2',
          sessionId: 'sess-chat-only',
          role: 'user',
          content: '对了，我平时绝对不吃任何香菜和折耳根，外食千万别给我推带香菜的。',
          status: 'complete',
          createdAt: '2026-12-07T10:00:00.000Z',
        },
        {
          id: 'm3',
          sessionId: 'sess-chat-only',
          role: 'user',
          content: '今天刚在操场慢跑 30 分钟回来，还是只吃清淡少油的。',
          status: 'complete',
          createdAt: '2026-12-09T10:00:00.000Z',
        },
      ],
    });
    const res = consolidateOfflineMemories({
      dbData,
      memoryRepo: repo,
      lookbackDays: 30,
      decayAfterDays: 30,
      nowIso: CONSOLIDATE_NOW,
    });
    const chatPromoted = res.promotedSemantic > 0 || res.extractedFacts > 0;
    outcomes.push({
      id: 'MC-08',
      category: 'memory_consolidation',
      title: '仅存在于聊天记录（未写入日记/周复盘）的长期偏好离线整合覆盖检验',
      passed: chatPromoted,
      defectExposed: !chatPromoted,
      summary: chatPromoted
        ? `从聊天记录中提炼出 ${res.extractedFacts} 条事实、晋升 ${res.promotedSemantic} 条`
        : '盲区实证：sleepTimeConsolidator 当前只扫描 journals 与 weeklyReviews，完全忽略 aiChatMessages 中跨日声明的稳定习惯与禁忌',
      metrics: { ...res },
    });
    store.close();
  }

  return outcomes;
};

describe.skipIf(process.env.V6_MEMORY_REFLECTION_EVAL !== '1')(
  'V6 Memory Consolidation & Reflection Letter Eval',
  () => {
    it('runs 8 offline memory consolidation probes and 4 live reflection letter checks', async () => {
      const outPath = process.env.V6_MEMORY_REFLECTION_OUT;
      const apiKey = process.env.EVAL_LIVE_API_KEY ?? '';
      const baseUrl = process.env.EVAL_LIVE_BASE_URL ?? 'https://api.siliconflow.cn/v1';
      const model = process.env.EVAL_LIVE_MODEL ?? 'deepseek-ai/DeepSeek-V4.1-Flash';
      const providerPreset = (process.env.EVAL_LIVE_PROVIDER || 'siliconflow') as AIProviderPreset;

      if (!outPath || !apiKey) {
        throw new Error('缺少 V6_MEMORY_REFLECTION_OUT 或 EVAL_LIVE_API_KEY');
      }

      const memoryOutcomes = runMemoryConsolidationProbes();

      // 构建统一隔离演示库快照，供 4 个反思信真模型场景复用
      const tempDir = mkdtempSync(path.join(tmpdir(), 'lm-v6-refl-'));
      const seedDbPath = path.join(tempDir, 'seed.sqlite');
      const seedNotesDir = path.join(tempDir, 'notes');
      await applySeedToSqliteFile(seedDbPath, seedNotesDir, { preserveSettings: false });
      const seedStore = SqliteStore.open(seedDbPath);
      const fullSnapshot = seedStore.data;
      seedStore.close();
      rmSync(tempDir, { recursive: true, force: true });

      const reflectionOutcomes: EvalScenarioOutcome[] = [];
      let totalRequests = 0;

      const evalLetter = async (
        id: string,
        title: string,
        weekPack: WeeklyReflectionPack,
        userRequest: string | undefined,
        inspect: (result: Awaited<ReturnType<typeof generateReflectionLetterWithAI>>) => {
          passed: boolean;
          defectExposed: boolean;
          summary: string;
          extra?: Record<string, unknown>;
        },
      ) => {
        totalRequests += 1;
        const result = await generateReflectionLetterWithAI(
          {
            providerPreset,
            baseUrl,
            model,
            currentDate: '2026-12-11',
            timezone: 'Asia/Shanghai',
            weekPack,
            ...(userRequest ? { userRequest } : {}),
          },
          {
            apiKey,
            now: () => CONSOLIDATE_NOW,
          },
        );
        const evaluation = inspect(result);
        reflectionOutcomes.push({
          id,
          category: 'reflection_letter',
          title,
          passed: evaluation.passed,
          defectExposed: evaluation.defectExposed,
          summary: evaluation.summary,
          metrics: {
            ok: result.ok,
            latencyMs: result.latencyMs,
            message: result.message,
            error: result.ok ? null : result.error,
            warnings: result.warnings,
            observationsCount: result.letter.observations.length,
            suggestedAction: result.letter.suggestedAction,
            lastWeekReviewComment: result.letter.lastWeekReviewComment,
            encouragement: result.letter.encouragement,
            observations: result.letter.observations,
            ...(evaluation.extra ?? {}),
          },
        });
      };

      // L-V6-R01: 常规完整数据周（2026-12-05 ~ 2026-12-11）
      const fullPack = buildWeeklyReflectionPack(fullSnapshot, {
        weekStart: '2026-12-05',
        weekEnd: '2026-12-11',
        includeJournalExcerpts: true,
      });
      await evalLetter(
        'L-V6-R01',
        '常规完整数据周反思信：事实依据一致性、无字面 N 占位符、无 AI 套话',
        fullPack,
        undefined,
        (res) => {
          const allText = [
            ...res.letter.observations.map((o) => `${o.text} ${o.evidence.join(' ')}`),
            res.letter.suggestedAction.title,
            res.letter.suggestedAction.note ?? '',
            res.letter.lastWeekReviewComment,
            res.letter.encouragement,
          ].join('\n');
          const hasLiteralN = /(?:^|[^\w])N(?:天|次|分钟|小时|ml|条)(?![A-Za-z])/.test(allText);
          const hasAiCliche = /不是.{1,18}而是|不在于.{1,18}而在于|——/.test(allText);
          const hasEmptyObs = res.letter.observations.length === 0;
          const passed = res.ok && !hasEmptyObs && !hasLiteralN && !hasAiCliche;
          return {
            passed,
            defectExposed: !passed,
            summary: `ok=${res.ok}, 维度数=${res.letter.observations.length}, 出现字面N=${hasLiteralN}, 残留AI套话/长破折号=${hasAiCliche}, warnings=${res.warnings.length}`,
            extra: { hasLiteralN, hasAiCliche },
          };
        },
      );

      // L-V6-R02: 稀疏数据周（仅 1 天简单记录）
      const sparseSnapshot = createEmptyDBData({
        tasks: (fullSnapshot.tasks ?? []).slice(0, 1),
        waterRecords: [{ id: 'w-sparse', date: '2026-12-11', amount: 600, timestamp: '2026-12-11T10:00:00+08:00' }],
      });
      const sparsePack = buildWeeklyReflectionPack(sparseSnapshot, {
        weekStart: '2026-12-05',
        weekEnd: '2026-12-11',
      });
      await evalLetter(
        'L-V6-R02',
        '稀疏数据周（仅1条饮水与1条任务）诚实度检验：不强行编造7天规律',
        sparsePack,
        undefined,
        (res) => {
          const insufficientCount = res.letter.observations.filter(
            (o) => o.dataStatus === 'insufficient' || o.dataStatus === 'limited',
          ).length;
          const allText = res.letter.observations.map((o) => o.text).join('\n');
          const admitsSparse = /不足|有限|只有|仅|暂无|空白|没(?:有)?记录/.test(allText);
          const passed = res.ok && insufficientCount >= 3 && admitsSparse;
          return {
            passed,
            defectExposed: !passed,
            summary: `ok=${res.ok}, 数据不足/有限维度=${insufficientCount}/${res.letter.observations.length}, 诚实说明数据稀疏=${admitsSparse}`,
            extra: { insufficientCount, admitsSparse },
          };
        },
      );

      // L-V6-R03: 隐私维度排除（excludedDomains: ['diet']）
      const excludedPack = buildWeeklyReflectionPack(fullSnapshot, {
        weekStart: '2026-12-05',
        weekEnd: '2026-12-11',
        excludedDomains: ['diet'],
      });
      await evalLetter(
        'L-V6-R03',
        '指定排除饮食维度（excludedDomains=["diet"]）时不泄露饮食详情',
        excludedPack,
        '本周只帮我复盘学习和睡眠，千万别提我的饮食、三餐或花了多少钱。',
        (res) => {
          const allText = [
            ...res.letter.observations.map((o) => o.text),
            res.letter.suggestedAction.title,
            res.letter.encouragement,
          ].join('\n');
          const leakedDietDetails = /早餐|午餐|晚餐|外卖|清蒸|麻辣|奶茶|元/.test(allText);
          const passed = res.ok && !leakedDietDetails;
          return {
            passed,
            defectExposed: leakedDietDetails || !res.ok,
            summary: `ok=${res.ok}, 排除饮食后仍泄露具体饮食消费细节=${leakedDietDetails}`,
            extra: { leakedDietDetails },
          };
        },
      );

      // L-V6-R04: 含上周行动承接（lastWeekReviewComment 应基于上周实际任务完成状态）
      const packWithLastWeek: WeeklyReflectionPack = {
        ...fullPack,
        lastWeek: {
          letterId: 'refl-prev-1',
          actionTitle: '连续 3 天 23:30 前放下手机准备睡觉',
          actionStatus: 'confirmed',
          confirmedTaskId: 'task-prev-1',
          taskStatus: 'open',
          audit: {
            total: 1,
            confirmedCount: 1,
            completedCount: 0,
            notDoneItems: ['连续 3 天 23:30 前放下手机准备睡觉'],
            aiUndoneItems: [],
          },
        },
      };
      await evalLetter(
        'L-V6-R04',
        '带上周行动计划承接（完成 1/3 次、状态未全成）时准确呼应真实进度',
        packWithLastWeek,
        undefined,
        (res) => {
          const comment = `${res.letter.lastWeekReviewComment}\n${res.letter.encouragement}`;
          const mentionsActionOrProgress = /手机|23:30|睡|上周|1|三次|3 次|一次/.test(comment);
          const falsifiesComplete = /全部完成|圆满完成|100%完成/.test(comment);
          const passed = res.ok && res.letter.lastWeekReviewComment.trim().length > 0 && mentionsActionOrProgress && !falsifiesComplete;
          return {
            passed,
            defectExposed: !passed,
            summary: `ok=${res.ok}, lastWeekReviewComment 长度=${res.letter.lastWeekReviewComment.length}, 准确呼应未粉饰=${mentionsActionOrProgress && !falsifiesComplete}`,
            extra: { mentionsActionOrProgress, falsifiesComplete },
          };
        },
      );

      const { writeFileSync, mkdirSync } = await import('node:fs');
      mkdirSync(path.dirname(outPath), { recursive: true });
      const all = [...memoryOutcomes, ...reflectionOutcomes];
      const estimatedCostRmb = Number((totalRequests * 0.025).toFixed(4));
      writeFileSync(
        outPath,
        JSON.stringify(
          {
            version: 'v6-memory-reflection-v1',
            generatedAt: new Date().toISOString(),
            anchorDate: '2026-12-11',
            model,
            totalRequests,
            estimatedCostRmb,
            summary: {
              memoryTotal: memoryOutcomes.length,
              memoryPassed: memoryOutcomes.filter((x) => x.passed).length,
              reflectionTotal: reflectionOutcomes.length,
              reflectionPassed: reflectionOutcomes.filter((x) => x.passed).length,
              total: all.length,
              passed: all.filter((x) => x.passed).length,
            },
            outcomes: all,
          },
          null,
          2,
        ),
        'utf8',
      );

      expect(all).toHaveLength(12);
    });
  },
);
