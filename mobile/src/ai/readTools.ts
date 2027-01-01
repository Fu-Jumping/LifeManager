import {
  buildSummaryExportPayload,
  isProjectTask,
  resolveTasksForDate,
  type DBData,
  type SummaryExportTemplate,
} from '@/shared/desktopCore';
import { buildSoftCommitments, containsSensitiveCredential } from './memoryEngine';
import {
  addCalendarDays,
  getOwnRecordValue,
  isNotDeletedRecord,
  isPlainRecord,
  isValidIsoDate,
  validateSafeNoteRelativePath,
  type MobileRegisteredTool,
} from './toolTypes';

const BUILTIN_SKILLS: Record<string, { title: string; guide: string; references: Record<string, string> }> = {
  record_capture: {
    title: '记录拆解与归档',
    guide: '将口语记录拆分为结构化任务、饮食、饮水、睡眠、专注或日记条目，高影响操作先走确认卡。',
    references: {
      date_modes: '任务 dateMode 支持 single / range / recurring / progress；continuous 持续型进度任务禁止设置 endDate。',
    },
  },
  energy_planning: {
    title: '精力预算与排期',
    guide: '优先调用 planning.get_energy_budget 结合睡眠、课表与专注峰值合理排布今日深度工作块。',
    references: {
      caps: '高精力 360 分钟，平稳 300 分钟，低精力 210 分钟，未知 270 分钟。',
    },
  },
  pattern_insight: {
    title: '多维关联洞察',
    guide: '调用 patterns.correlate 跨维度分析，同日有效交叉样本不足 5 天时必须坦诚说明样本不足。',
    references: {
      threshold: 'MIN_RELIABLE_SAMPLE_DAYS = 5，14 天及以上视为较充足。',
    },
  },
  reflection_companion: {
    title: '温和复盘陪伴',
    guide: '低落或压力大时先共情减速，不堆砌待办；检测到危机信号立即硬拦截并提供 12356 / 400-161-9995 热线。',
    references: {
      helplines: '全国统一心理援助热线 12356；希望24热线 400-161-9995。',
    },
  },
};

const pickPublicSettings = (snapshot: DBData): Record<string, unknown> => {
  const s = snapshot.settings;
  return {
    general: {
      username: s?.general?.username,
      theme: s?.general?.theme,
      weekStart: s?.schedule?.startOfWeek,
    },
    schedule: s?.schedule,
    focus: {
      pomodoro: s?.focus?.pomodoro,
      display: s?.focus?.display,
    },
    interface: s?.interface,
    diet: s?.diet,
    dailySummary: {
      sections: s?.dailySummary?.sections,
    },
    ai: {
      replyLength: s?.ai?.replyLength,
      allowWellnessWrites: s?.ai?.allowWellnessWrites,
      allowLocalRecordsRead: s?.ai?.allowLocalRecordsRead,
      notesReadOnly: s?.ai?.notesReadOnly,
      autoLowRiskWrites: s?.ai?.autoLowRiskWrites,
      enableWebSearch: s?.ai?.enableWebSearch,
      outboundPolicy: s?.ai?.outboundPolicy,
    },
  };
};

const QUERYABLE_RECORD_COLLECTIONS = [
  'tasks',
  'taskOccurrences',
  'habits',
  'habitRecords',
  'focusLogs',
  'progressRecords',
  'countdowns',
  'dailyStats',
  'courses',
  'courseExceptions',
  'semesters',
  'weeklyReviews',
  'sleepRecords',
  'dietRecords',
  'dietFavorites',
  'waterRecords',
  'reflectionLetters',
] as const;

const QUERYABLE_RECORD_COLLECTION_SET: ReadonlySet<string> = new Set(QUERYABLE_RECORD_COLLECTIONS);

const objectMentionsRestrictedPrivacy = (value: unknown, seen = new WeakSet<object>(), depth = 0): boolean => {
  if (depth > 10 || !value || typeof value !== 'object') {
    return false;
  }
  if (seen.has(value)) {
    return false;
  }
  seen.add(value);
  if (Array.isArray(value)) {
    return value.some((item) => objectMentionsRestrictedPrivacy(item, seen, depth + 1));
  }
  const rec = value as Record<string, unknown>;
  for (const key of ['privacyLevel', 'privacy_level']) {
    const val = rec[key];
    if (typeof val === 'string' && val !== 'standard') {
      return true;
    }
  }
  return Object.values(rec).some((child) => objectMentionsRestrictedPrivacy(child, seen, depth + 1));
};

const jsonMentionsRestrictedPrivacy = (raw: string | null | undefined): boolean => {
  if (!raw || typeof raw !== 'string') {
    return false;
  }
  if (raw.includes('"local_only"') || raw.includes('"excluded_from_ai"')) {
    return true;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return objectMentionsRestrictedPrivacy(parsed);
  } catch {
    return false;
  }
};

const auditRowContainsSensitiveCredential = (row: {
  beforeJson?: string | null;
  afterJson?: string | null;
  reason?: string | null;
}): boolean =>
  containsSensitiveCredential(row.beforeJson ?? '').matched
  || containsSensitiveCredential(row.afterJson ?? '').matched
  || containsSensitiveCredential(row.reason ?? '').matched;

const filterByKeyword = (value: unknown, needle: string): boolean => {
  try {
    return JSON.stringify(value).toLowerCase().includes(needle);
  } catch {
    return false;
  }
};

export const createReadTools = (): MobileRegisteredTool[] => [
  // Core read-only (11)
  {
    definition: {
      name: 'context.get_daily_snapshot',
      description: '读取指定日期的当日任务、习惯、睡眠、饮水、饮食、专注与日记概览。',
      parameters: {
        type: 'object',
        properties: {
          date: { type: 'string' },
        },
      },
    },
    riskTier: 'read',
    readOnly: true,
    execute: async (args, ctx) => {
      const date = isValidIsoDate(args.date) ? args.date : ctx.logicalToday;
      const snap = await ctx.internals.collections.getSnapshot();
      const startOfWeek: 0 | 1 = snap.settings?.schedule?.startOfWeek === 0 ? 0 : 1;
      const directTasks = (snap.tasks ?? []).filter((t) => {
        if (!isNotDeletedRecord(t) || t.archived || t.dateMode === 'recurring') {
          return false;
        }
        if (t.dateMode === 'range' && t.startDate && t.endDate) {
          return t.startDate <= date && t.endDate >= date;
        }
        if (isProjectTask(t) && t.startDate) {
          return t.startDate <= date && (!t.endDate || t.endDate >= date);
        }
        return t.planDate === date || (!t.planDate && t.startDate === date);
      });
      const resolvedRecurring = resolveTasksForDate(snap, date, { startOfWeek });
      const seenTaskIds = new Set(directTasks.map((t) => t.id));
      const tasks = [
        ...directTasks,
        ...resolvedRecurring.filter((t) => !seenTaskIds.has(t.id)),
      ];
      const focusLogs = (snap.focusLogs ?? []).filter((l) => isNotDeletedRecord(l) && l.date === date);
      const sleep = (snap.sleepRecords ?? []).filter((r) => isNotDeletedRecord(r) && r.date === date);
      const diet = (snap.dietRecords ?? []).filter((r) => isNotDeletedRecord(r) && r.date === date);
      const water = (snap.waterRecords ?? []).find((r) => isNotDeletedRecord(r) && r.date === date) ?? null;
      const habitRecords = (snap.habitRecords ?? []).filter((r) => isNotDeletedRecord(r) && r.date === date);
      const journal = snap.journals?.[date] ?? null;
      return {
        kind: 'ok',
        data: { date, tasks, focusLogs, sleep, diet, water, habitRecords, journal },
        summary: `已读取 ${date} 快照：任务 ${tasks.length} 项、专注 ${focusLogs.length} 条、饮食 ${diet.length} 餐、饮水 ${water?.amount ?? 0}ml。`,
      };
    },
  },
  {
    definition: {
      name: 'records.query',
      description: '按集合名称与日期区间查询本地业务记录。',
      parameters: {
        type: 'object',
        required: ['collection'],
        properties: {
          collection: { type: 'string', enum: [...QUERYABLE_RECORD_COLLECTIONS] },
          startDate: { type: 'string' },
          endDate: { type: 'string' },
          limit: { type: 'number' },
          includeDeleted: { type: 'boolean' },
        },
      },
    },
    riskTier: 'read',
    readOnly: true,
    validateArgs: (args) => {
      const collection = typeof args.collection === 'string' ? args.collection.trim() : '';
      if (!QUERYABLE_RECORD_COLLECTION_SET.has(collection)) {
        return {
          ok: false,
          error: `集合「${collection}」不允许查询，仅支持业务记录集合。`,
        };
      }
      return { ok: true, normalized: { ...args, collection } };
    },
    execute: async (args, ctx) => {
      const collection = typeof args.collection === 'string' ? args.collection.trim() : '';
      if (!QUERYABLE_RECORD_COLLECTION_SET.has(collection)) {
        return {
          kind: 'blocked',
          code: 'invalid_collection',
          message: `集合「${collection}」不允许查询。`,
          recoverable: true,
        };
      }
      const snap = await ctx.internals.collections.getSnapshot();
      const rawList = (snap as unknown as Record<string, unknown>)[collection];
      if (!Array.isArray(rawList)) {
        return {
          kind: 'blocked',
          code: 'invalid_collection',
          message: `未找到集合「${collection}」。`,
          recoverable: true,
        };
      }
      const startDate = isValidIsoDate(args.startDate) ? args.startDate : undefined;
      const endDate = isValidIsoDate(args.endDate) ? args.endDate : undefined;
      const includeDeleted = args.includeDeleted === true;
      const limit = typeof args.limit === 'number' && Number.isFinite(args.limit)
        ? Math.max(1, Math.min(200, Math.floor(args.limit)))
        : 50;
      const filtered = rawList
        .filter((item) => includeDeleted || isNotDeletedRecord(item))
        .filter((item) => {
          if (!startDate && !endDate) return true;
          const rec = item as { date?: string; planDate?: string; startDate?: string };
          const d = rec.date ?? rec.planDate ?? rec.startDate;
          if (!d) return false;
          if (startDate && d < startDate) return false;
          if (endDate && d > endDate) return false;
          return true;
        })
        .slice(0, limit);
      return {
        kind: 'ok',
        data: { collection, count: filtered.length, items: filtered },
        summary: `查询 ${collection} 完成，返回 ${filtered.length} 条记录。`,
      };
    },
  },
  {
    definition: {
      name: 'records.search_fulltext',
      description: '在任务、日记、专注、饮食、习惯与倒计时中全文检索关键词。',
      parameters: {
        type: 'object',
        required: ['query'],
        properties: {
          query: { type: 'string' },
          limit: { type: 'number' },
        },
      },
    },
    riskTier: 'read',
    readOnly: true,
    execute: async (args, ctx) => {
      const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
      if (!query) {
        return { kind: 'ok', data: { hits: [] }, summary: '检索词为空，返回 0 条结果。' };
      }
      const limit = typeof args.limit === 'number' ? Math.max(1, Math.min(50, Math.floor(args.limit))) : 20;
      const snap = await ctx.internals.collections.getSnapshot();
      const hits: Array<{ collection: string; id: string; snippet: string }> = [];
      for (const task of snap.tasks ?? []) {
        if (!isNotDeletedRecord(task)) continue;
        if (filterByKeyword(task, query)) {
          hits.push({ collection: 'tasks', id: task.id, snippet: task.title });
        }
      }
      for (const [date, journal] of Object.entries(snap.journals ?? {})) {
        if (journal.lifeLog.toLowerCase().includes(query) || (journal.mood ?? '').toLowerCase().includes(query)) {
          hits.push({ collection: 'journals', id: date, snippet: journal.lifeLog.slice(0, 80) });
        }
      }
      for (const log of snap.focusLogs ?? []) {
        if (!isNotDeletedRecord(log)) continue;
        if (filterByKeyword(log, query)) {
          hits.push({ collection: 'focusLogs', id: log.id, snippet: `${log.date} ${log.tag ?? ''} ${log.content ?? ''}`.trim() });
        }
      }
      for (const meal of snap.dietRecords ?? []) {
        if (!isNotDeletedRecord(meal)) continue;
        if (filterByKeyword(meal, query)) {
          hits.push({ collection: 'dietRecords', id: meal.id, snippet: `${meal.date} ${meal.name}` });
        }
      }
      for (const habit of snap.habits ?? []) {
        if (!isNotDeletedRecord(habit)) continue;
        if (filterByKeyword(habit, query)) {
          hits.push({ collection: 'habits', id: habit.id, snippet: habit.title });
        }
      }
      for (const cd of snap.countdowns ?? []) {
        if (!isNotDeletedRecord(cd)) continue;
        if (filterByKeyword(cd, query)) {
          hits.push({ collection: 'countdowns', id: cd.id, snippet: `${cd.targetDate} ${cd.title}` });
        }
      }
      for (const sleep of snap.sleepRecords ?? []) {
        if (!isNotDeletedRecord(sleep)) continue;
        if (filterByKeyword(sleep, query)) {
          hits.push({ collection: 'sleepRecords', id: sleep.id, snippet: `${sleep.date} ${sleep.bedTime}-${sleep.wakeTime}` });
        }
      }
      for (const review of snap.weeklyReviews ?? []) {
        if (!isNotDeletedRecord(review)) continue;
        if (filterByKeyword(review, query)) {
          hits.push({ collection: 'weeklyReviews', id: review.id, snippet: `${review.startDate} ${review.content.slice(0, 60)}` });
        }
      }
      for (const course of snap.courses ?? []) {
        if (!isNotDeletedRecord(course)) continue;
        if (filterByKeyword(course, query)) {
          hits.push({ collection: 'courses', id: course.id, snippet: course.name });
        }
      }
      const trimmed = hits.slice(0, limit);
      return {
        kind: 'ok',
        data: { query, count: trimmed.length, hits: trimmed },
        summary: `全文检索「${args.query}」命中 ${trimmed.length} 条记录。`,
      };
    },
  },
  {
    definition: {
      name: 'journal.read_range',
      description: '读取指定日期区间内的日记与心情记录。',
      parameters: {
        type: 'object',
        properties: {
          startDate: { type: 'string' },
          endDate: { type: 'string' },
        },
      },
    },
    riskTier: 'read',
    readOnly: true,
    execute: async (args, ctx) => {
      const endDate = isValidIsoDate(args.endDate) ? args.endDate : ctx.logicalToday;
      const startDate = isValidIsoDate(args.startDate) ? args.startDate : addCalendarDays(endDate, -6);
      const journals = await ctx.internals.collections.getJournals();
      const entries = Object.entries(journals)
        .filter(([date]) => date >= startDate && date <= endDate)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, item]) => ({ ...item, date }));
      return {
        kind: 'ok',
        data: { startDate, endDate, count: entries.length, entries },
        summary: `已读取 ${startDate} 至 ${endDate} 的 ${entries.length} 篇日记。`,
      };
    },
  },
  {
    definition: {
      name: 'notes.list_tree',
      description: '列出移动端笔记沙盒目录树。',
      parameters: { type: 'object', properties: {} },
    },
    riskTier: 'read',
    readOnly: true,
    execute: async (_args, ctx) => {
      const tree = await ctx.internals.notesFs.listTree();
      return {
        kind: 'ok',
        data: { tree },
        summary: `已获取笔记目录树，顶层共 ${tree.length} 项。`,
      };
    },
  },
  {
    definition: {
      name: 'notes.search',
      description: '按标题或正文检索移动端笔记。',
      parameters: {
        type: 'object',
        required: ['query'],
        properties: { query: { type: 'string' } },
      },
    },
    riskTier: 'read',
    readOnly: true,
    execute: async (args, ctx) => {
      const query = typeof args.query === 'string' ? args.query.trim() : '';
      const hits = await ctx.internals.notesFs.searchNotes(query);
      return {
        kind: 'ok',
        data: { query, count: hits.length, hits },
        summary: `检索笔记「${query}」命中 ${hits.length} 条。`,
      };
    },
  },
  {
    definition: {
      name: 'notes.read',
      description: '读取指定相对路径的笔记内容与哈希版本。',
      parameters: {
        type: 'object',
        required: ['relativePath'],
        properties: { relativePath: { type: 'string' } },
      },
    },
    riskTier: 'read',
    readOnly: true,
    validateArgs: (args) => {
      const check = validateSafeNoteRelativePath(args.relativePath);
      if (!check.ok) return { ok: false, error: check.error };
      return { ok: true, normalized: { ...args, relativePath: check.normalizedPath } };
    },
    execute: async (args, ctx) => {
      const check = validateSafeNoteRelativePath(args.relativePath);
      if (!check.ok) {
        return {
          kind: 'blocked',
          code: 'invalid_args',
          message: check.error,
          recoverable: true,
        };
      }
      const doc = await ctx.internals.notesFs.readNote(check.normalizedPath);
      if (!doc) {
        return {
          kind: 'blocked',
          code: 'not_found',
          message: `未找到笔记「${check.normalizedPath}」。`,
          recoverable: true,
        };
      }
      return {
        kind: 'ok',
        data: { document: doc },
        summary: `已读取笔记「${doc.path}」。`,
      };
    },
  },
  {
    definition: {
      name: 'memory.search',
      description: '检索双时间轴离散记忆库。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          limit: { type: 'number' },
          includeArchived: { type: 'boolean' },
        },
      },
    },
    riskTier: 'read',
    readOnly: true,
    execute: async (args, ctx) => {
      const limit =
        typeof args.limit === 'number' && Number.isFinite(args.limit)
          ? Math.max(1, Math.min(100, Math.floor(args.limit)))
          : 20;
      const rawItems = await ctx.internals.aiMemory.listMemoryItems({
        query: typeof args.query === 'string' ? args.query : undefined,
        includeArchived: args.includeArchived === true,
        includeExcluded: false,
        onlyStandardPrivacy: true,
        limit,
      });
      const items = rawItems.filter(
        (m) =>
          m.privacyLevel === 'standard'
          && !containsSensitiveCredential(`${m.title}\n${m.content}`).matched,
      );
      return {
        kind: 'ok',
        data: { count: items.length, items },
        summary: `检索到 ${items.length} 条相关长期记忆。`,
      };
    },
  },
  {
    definition: {
      name: 'profile.get',
      description: '读取当前用户画像字段及锁定状态。',
      parameters: { type: 'object', properties: {} },
    },
    riskTier: 'read',
    readOnly: true,
    execute: async (_args, ctx) => {
      const [allFields, allProposals] = await Promise.all([
        ctx.internals.aiMemory.listProfileFields(),
        ctx.internals.aiMemory.listProfileProposals('pending'),
      ]);
      const restrictedFieldKeys = new Set(
        allFields
          .filter((f) => f.privacyLevel === 'excluded_from_ai' || f.privacyLevel === 'local_only')
          .map((f) => f.fieldKey),
      );
      const fields = allFields.filter(
        (f) =>
          f.privacyLevel === 'standard'
          && !containsSensitiveCredential(`${f.label}\n${f.valueText}`).matched,
      );
      const proposals = allProposals.filter(
        (p) =>
          !restrictedFieldKeys.has(p.fieldKey)
          && !containsSensitiveCredential(`${p.currentValue}\n${p.proposedValue}\n${p.rationale}`).matched,
      );
      return {
        kind: 'ok',
        data: { fields, pendingProposals: proposals },
        summary: `已读取 ${fields.length} 项用户画像与 ${proposals.length} 条待审修订建议。`,
      };
    },
  },
  {
    definition: {
      name: 'settings.get_public',
      description: '读取不含密钥与敏感路径的公开偏好设置。',
      parameters: { type: 'object', properties: {} },
    },
    riskTier: 'read',
    readOnly: true,
    execute: async (_args, ctx) => {
      const snap = await ctx.internals.collections.getSnapshot();
      return {
        kind: 'ok',
        data: { settings: pickPublicSettings(snap) },
        summary: '已读取公开偏好设置（自动过滤全部密钥）。',
      };
    },
  },
  {
    definition: {
      name: 'summary.get_export_payload',
      description: '聚合指定日期范围的每日/每周/每月/自定义总结导出数据。',
      parameters: {
        type: 'object',
        properties: {
          template: { type: 'string', enum: ['daily', 'weekly', 'monthly', 'range'] },
          date: { type: 'string' },
          startDate: { type: 'string' },
          endDate: { type: 'string' },
        },
      },
    },
    riskTier: 'read',
    readOnly: true,
    execute: async (args, ctx) => {
      const snap = await ctx.internals.collections.getSnapshot();
      const rawTemplate = typeof args.template === 'string' ? args.template : 'daily';
      const template: SummaryExportTemplate =
        rawTemplate === 'weekly' || rawTemplate === 'monthly' || rawTemplate === 'range'
          ? rawTemplate
          : 'daily';
      const anchorDate = isValidIsoDate(args.date) ? args.date : ctx.logicalToday;
      const startDate = isValidIsoDate(args.startDate) ? args.startDate : anchorDate;
      const endDate = isValidIsoDate(args.endDate) ? args.endDate : anchorDate;
      const payload = buildSummaryExportPayload(
        snap,
        {
          template,
          date: anchorDate,
          startDate,
          endDate,
        },
        {
          nowIso: ctx.nowIso,
          logicalToday: ctx.logicalToday,
        },
      );
      return {
        kind: 'ok',
        data: { payload },
        summary: `已聚合 ${template} 总结导出数据（锚定 ${anchorDate}）。`,
      };
    },
  },
  // Core analysis & meta tools (5; planning.get_energy_budget & patterns.correlate in signatureTools)
  {
    definition: {
      name: 'memory.list_commitments',
      description: '列出当前活跃的软承诺约定与温和跟进状态。',
      parameters: { type: 'object', properties: {} },
    },
    riskTier: 'read',
    readOnly: true,
    execute: async (_args, ctx) => {
      const rawMemories = await ctx.internals.aiMemory.listMemoryItems({
        includeArchived: false,
        includeInvalidated: false,
        includeExcluded: false,
        onlyStandardPrivacy: true,
        limit: 100,
      });
      const memories = rawMemories.filter(
        (m) =>
          m.privacyLevel === 'standard'
          && !containsSensitiveCredential(`${m.title}\n${m.content}`).matched,
      );
      const commitments = buildSoftCommitments(memories, ctx.logicalToday);
      return {
        kind: 'ok',
        data: { count: commitments.length, commitments },
        summary: `当前共有 ${commitments.length} 项活跃软承诺。`,
      };
    },
  },
  {
    definition: {
      name: 'web.search',
      description: '检索公开网页信息（受外发策略与联网开关控制）。',
      parameters: {
        type: 'object',
        required: ['query'],
        properties: { query: { type: 'string' } },
      },
    },
    riskTier: 'read',
    readOnly: true,
    validateArgs: (args) => {
      const query = typeof args.query === 'string' ? args.query.trim() : '';
      if (!query) {
        return { ok: false, error: '搜索关键词 query 不能为空。' };
      }
      return { ok: true, normalized: { ...args, query } };
    },
    execute: async (args, ctx) => {
      const query = typeof args.query === 'string' ? args.query.trim() : '';
      if (ctx.settings.ai?.outboundPolicy === 'local-only') {
        return {
          kind: 'blocked',
          code: 'outbound_local_only',
          message: '当前外发策略为「仅本地」，已拦截联网搜索请求。',
          recoverable: true,
        };
      }
      if (ctx.settings.ai?.enableWebSearch === false) {
        return {
          kind: 'blocked',
          code: 'web_search_disabled',
          message: '当前未开启联网搜索开关。',
          recoverable: true,
        };
      }
      if (!query) {
        return {
          kind: 'blocked',
          code: 'invalid_args',
          message: '搜索关键词不能为空。',
          recoverable: true,
        };
      }
      const fetchFn = ctx.fetchImpl ?? globalThis.fetch;
      if (!ctx.webSearchKey || typeof fetchFn !== 'function') {
        return {
          kind: 'blocked',
          code: 'web_search_not_configured',
          message: '尚未配置联网搜索密钥或当前环境不支持外网请求，无法执行网页检索。',
          recoverable: true,
        };
      }
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timeoutId = controller ? setTimeout(() => controller.abort(), 12_000) : null;
      try {
        const res = await fetchFn('https://api.tavily.com/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            api_key: ctx.webSearchKey,
            query,
            max_results: 5,
          }),
          ...(controller ? { signal: controller.signal } : {}),
        });
        if (!res.ok) {
          return {
            kind: 'blocked',
            code: 'web_search_failed',
            message: `联网搜索请求失败（HTTP ${res.status}）。`,
            recoverable: true,
          };
        }
        const payload: unknown = await res.json();
        if (!isPlainRecord(payload)) {
          return {
            kind: 'blocked',
            code: 'web_search_failed',
            message: '联网搜索返回了无效的数据格式。',
            recoverable: true,
          };
        }
        const citations = Array.isArray(payload.results)
          ? payload.results
              .filter(isPlainRecord)
              .filter((r) => typeof r.url === 'string' && r.url.trim().length > 0)
              .map((r) => ({
                title: typeof r.title === 'string' ? r.title : (r.url as string),
                url: r.url as string,
                snippet: typeof r.content === 'string' ? r.content.slice(0, 180) : '',
              }))
          : [];
        return {
          kind: 'ok',
          data: {
            query,
            answer: typeof payload.answer === 'string' ? payload.answer : '',
            citations,
          },
          summary: `已完成联网检索「${query}」，返回 ${citations.length} 条参考来源。`,
        };
      } catch (err) {
        return {
          kind: 'blocked',
          code: 'web_search_failed',
          message: `联网搜索失败：${err instanceof Error ? err.message : '网络异常'}`,
          recoverable: true,
        };
      } finally {
        if (timeoutId !== null) {
          clearTimeout(timeoutId);
        }
      }
    },
  },
  {
    definition: {
      name: 'skills.load',
      description: '按名称加载内置场景技能指南。',
      parameters: {
        type: 'object',
        required: ['skillName'],
        properties: { skillName: { type: 'string' } },
      },
    },
    riskTier: 'read',
    readOnly: true,
    execute: async (args) => {
      const skillName = typeof args.skillName === 'string' ? args.skillName.trim() : '';
      const skill = getOwnRecordValue(BUILTIN_SKILLS, skillName);
      if (!skill) {
        return {
          kind: 'ok',
          data: { availableSkills: Object.keys(BUILTIN_SKILLS) },
          summary: `未找到技能「${skillName}」，可选：${Object.keys(BUILTIN_SKILLS).join('、')}。`,
        };
      }
      return {
        kind: 'ok',
        data: { skillName, ...skill },
        summary: `已加载技能「${skill.title}」。`,
      };
    },
  },
  {
    definition: {
      name: 'skills.read_reference',
      description: '读取内置技能的细化参考说明。',
      parameters: {
        type: 'object',
        required: ['skillName', 'referenceKey'],
        properties: {
          skillName: { type: 'string' },
          referenceKey: { type: 'string' },
        },
      },
    },
    riskTier: 'read',
    readOnly: true,
    execute: async (args) => {
      const skillName = typeof args.skillName === 'string' ? args.skillName.trim() : '';
      const refKey = typeof args.referenceKey === 'string' ? args.referenceKey.trim() : '';
      const skill = getOwnRecordValue(BUILTIN_SKILLS, skillName);
      const text = skill ? getOwnRecordValue(skill.references, refKey) : undefined;
      if (!text) {
        return {
          kind: 'blocked',
          code: 'not_found',
          message: `未找到技能参考 ${skillName}/${refKey}。`,
          recoverable: true,
        };
      }
      return {
        kind: 'ok',
        data: { skillName, referenceKey: refKey, text },
        summary: `已读取参考 ${skillName}/${refKey}。`,
      };
    },
  },
  // Extra read-only tools (7)
  {
    definition: {
      name: 'focus.get_live_snapshot',
      description: '读取当前实时专注计时器运行状态。',
      parameters: { type: 'object', properties: {} },
    },
    riskTier: 'read',
    readOnly: true,
    execute: async (_args, ctx) => ({
      kind: 'ok',
      data: { snapshot: { ...ctx.liveFocus } },
      summary: `当前专注状态：${ctx.liveFocus.status}（${ctx.liveFocus.mode}，${ctx.liveFocus.durationMinutes} 分钟）。`,
    }),
  },
  {
    definition: {
      name: 'dietFavorites.list',
      description: '列出常用饮食收藏清单。',
      parameters: { type: 'object', properties: {} },
    },
    riskTier: 'read',
    readOnly: true,
    execute: async (_args, ctx) => {
      const items = (await ctx.internals.collections.listCollection('dietFavorites', {
        includeDeleted: false,
      }));
      return {
        kind: 'ok',
        data: { count: items.length, items },
        summary: `共有 ${items.length} 项常用饮食收藏。`,
      };
    },
  },
  {
    definition: {
      name: 'notes.meta_get',
      description: '读取指定笔记的标签与星标元信息。',
      parameters: {
        type: 'object',
        required: ['relativePath'],
        properties: { relativePath: { type: 'string' } },
      },
    },
    riskTier: 'read',
    readOnly: true,
    validateArgs: (args) => {
      const check = validateSafeNoteRelativePath(args.relativePath);
      if (!check.ok) return { ok: false, error: check.error };
      return { ok: true, normalized: { ...args, relativePath: check.normalizedPath } };
    },
    execute: async (args, ctx) => {
      const check = validateSafeNoteRelativePath(args.relativePath);
      if (!check.ok) {
        return {
          kind: 'blocked',
          code: 'invalid_args',
          message: check.error,
          recoverable: true,
        };
      }
      const allMeta = await ctx.internals.notesFs.readMeta();
      const rawMeta = getOwnRecordValue(allMeta, check.normalizedPath);
      const meta = rawMeta ?? { tags: [], starred: false };
      return {
        kind: 'ok',
        data: { relativePath: check.normalizedPath, meta },
        summary: `已读取笔记「${check.normalizedPath}」的元信息。`,
      };
    },
  },
  {
    definition: {
      name: 'taskOccurrences.list',
      description: '查询重复任务的单次实例记录。',
      parameters: {
        type: 'object',
        properties: {
          taskId: { type: 'string' },
          startDate: { type: 'string' },
          endDate: { type: 'string' },
        },
      },
    },
    riskTier: 'read',
    readOnly: true,
    execute: async (args, ctx) => {
      const list = await ctx.internals.collections.listCollection('taskOccurrences', {
        includeDeleted: false,
      });
      const taskId = typeof args.taskId === 'string' ? args.taskId : undefined;
      const startDate = isValidIsoDate(args.startDate) ? args.startDate : undefined;
      const endDate = isValidIsoDate(args.endDate) ? args.endDate : undefined;
      const filtered = list.filter((occ) => {
        if (taskId && occ.taskId !== taskId) return false;
        const occDate = occ.effectiveDate ?? occ.occurrenceDate;
        if (startDate && occDate < startDate) return false;
        if (endDate && occDate > endDate) return false;
        return true;
      });
      return {
        kind: 'ok',
        data: { count: filtered.length, items: filtered },
        summary: `查询到 ${filtered.length} 条重复任务实例记录。`,
      };
    },
  },
  {
    definition: {
      name: 'reflectionLetters.list',
      description: '列出每周回顾信记录。',
      parameters: { type: 'object', properties: { limit: { type: 'number' } } },
    },
    riskTier: 'read',
    readOnly: true,
    execute: async (args, ctx) => {
      const limit = typeof args.limit === 'number' ? Math.max(1, Math.min(50, Math.floor(args.limit))) : 20;
      const list = (await ctx.internals.collections.listCollection('reflectionLetters', {
        includeDeleted: false,
      })).slice(0, limit);
      return {
        kind: 'ok',
        data: { count: list.length, items: list },
        summary: `共读取 ${list.length} 封每周回顾信。`,
      };
    },
  },
  {
    definition: {
      name: 'memory.audit_list',
      description: '查询记忆与画像变更审计日志。',
      parameters: {
        type: 'object',
        properties: {
          targetTable: { type: 'string' },
          targetId: { type: 'string' },
          limit: { type: 'number' },
        },
      },
    },
    riskTier: 'read',
    readOnly: true,
    execute: async (args, ctx) => {
      const rawLimit = typeof args.limit === 'number' && Number.isFinite(args.limit)
        ? Math.floor(args.limit)
        : 30;
      const limit = Math.max(1, Math.min(500, rawLimit));
      const targetTableFilter = typeof args.targetTable === 'string' && args.targetTable.trim()
        ? args.targetTable.trim()
        : undefined;
      const targetIdFilter = typeof args.targetId === 'string' && args.targetId.trim()
        ? args.targetId.trim()
        : undefined;
      const AUDIT_SCAN_LIMIT = 5000;
      const [candidateLogs, profileFields, allMemories, liveMemories] = await Promise.all([
        ctx.internals.aiMemory.listAuditLogs(
          targetTableFilter,
          targetIdFilter,
          AUDIT_SCAN_LIMIT,
        ),
        ctx.internals.aiMemory.listProfileFields(),
        ctx.internals.aiMemory.listMemoryItems({
          includeArchived: true,
          includeInvalidated: true,
          includeDeleted: true,
          includeExcluded: true,
        }),
        ctx.internals.aiMemory.listMemoryItems({
          includeArchived: true,
          includeInvalidated: true,
          includeDeleted: false,
          includeExcluded: true,
        }),
      ]);
      const redactedTargetKeys = new Set<string>();
      for (const field of profileFields) {
        if (field.privacyLevel !== 'standard') {
          redactedTargetKeys.add(`user_profile_fields:${field.fieldKey}`);
        }
      }
      const liveMemoryIds = new Set(liveMemories.map((item) => item.id));
      for (const item of allMemories) {
        if (item.privacyLevel !== 'standard' || !liveMemoryIds.has(item.id)) {
          redactedTargetKeys.add(`memory_items:${item.id}`);
        }
      }
      const isTaintedAuditRow = (row: (typeof candidateLogs)[number]): boolean =>
        row.action === 'soft_forget'
        || row.action === 'hard_forget'
        || row.action === 'hard_delete'
        || jsonMentionsRestrictedPrivacy(row.beforeJson)
        || jsonMentionsRestrictedPrivacy(row.afterJson)
        || auditRowContainsSensitiveCredential(row);

      const distinctTargets = new Map<string, { targetTable: string; targetId: string }>();
      for (const row of candidateLogs) {
        const key = `${row.targetTable}:${row.targetId}`;
        if (isTaintedAuditRow(row)) {
          redactedTargetKeys.add(key);
          distinctTargets.delete(key);
          continue;
        }
        if (!redactedTargetKeys.has(key) && !distinctTargets.has(key)) {
          distinctTargets.set(key, { targetTable: row.targetTable, targetId: row.targetId });
        }
      }

      for (const [key, target] of distinctTargets) {
        if (redactedTargetKeys.has(key)) continue;
        const targetHistory = await ctx.internals.aiMemory.listAuditLogs(
          target.targetTable,
          target.targetId,
          AUDIT_SCAN_LIMIT,
        );
        if (targetHistory.some(isTaintedAuditRow)) {
          redactedTargetKeys.add(key);
        }
      }

      const logs = candidateLogs
        .filter(
          (row) =>
            !redactedTargetKeys.has(`${row.targetTable}:${row.targetId}`)
            && !auditRowContainsSensitiveCredential(row),
        )
        .slice(0, limit);
      return {
        kind: 'ok',
        data: { count: logs.length, logs },
        summary: `已查询 ${logs.length} 条记忆审计记录。`,
      };
    },
  },
  {
    definition: {
      name: 'chat.search_history',
      description: '检索当前会话及历史对话内容。',
      parameters: {
        type: 'object',
        required: ['query'],
        properties: {
          query: { type: 'string' },
          limit: { type: 'number' },
        },
      },
    },
    riskTier: 'read',
    readOnly: true,
    execute: async (args, ctx) => {
      const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
      if (!query) {
        return {
          kind: 'ok',
          data: { query: '', count: 0, hits: [] },
          summary: '检索词为空，返回 0 条历史消息。',
        };
      }
      const limit = typeof args.limit === 'number' ? Math.max(1, Math.min(30, Math.floor(args.limit))) : 15;
      const [persisted, sessions] = await Promise.all([
        ctx.internals.collections.listCollection('aiChatMessages', {
          includeDeleted: false,
        }),
        ctx.internals.collections.listCollection('aiChatSessions', {
          includeDeleted: true,
        }),
      ]);
      const excludedSessionIds = new Set<string>();
      const clearedAtBySession = new Map<string, string>();
      for (const session of sessions) {
        if (!isPlainRecord(session) || typeof session.id !== 'string') {
          continue;
        }
        if (
          Boolean(session.deletedAt)
          || Boolean(session.archivedAt)
          || (session as { incognito?: boolean }).incognito === true
        ) {
          excludedSessionIds.add(session.id);
          continue;
        }
        if (typeof session.contextClearedAt === 'string' && session.contextClearedAt.length > 0) {
          clearedAtBySession.set(session.id, session.contextClearedAt);
        }
      }
      const isExcludedSession = (sessionId: string): boolean =>
        excludedSessionIds.has(sessionId)
        || (typeof sessionId === 'string' && sessionId.trim().toLowerCase().startsWith('incognito:'));
      const isClearedBySession = (sessionId: string, createdAt: string): boolean => {
        const clearedAt = clearedAtBySession.get(sessionId);
        if (!clearedAt) return false;
        const msgMs = Date.parse(createdAt);
        const clearMs = Date.parse(clearedAt);
        if (Number.isFinite(msgMs) && Number.isFinite(clearMs)) {
          return msgMs <= clearMs;
        }
        return createdAt <= clearedAt;
      };
      const combined: Array<{ sessionId: string; role: string; content: string; createdAt: string }> = [];
      const seenKeys = new Set<string>();
      for (const msg of persisted) {
        if (!isPlainRecord(msg) || msg.clearedAt || msg.contextExcluded === true) continue;
        if (isExcludedSession(msg.sessionId)) continue;
        if (msg.status !== undefined && msg.status !== null && msg.status !== 'complete') continue;
        if (isClearedBySession(msg.sessionId, msg.createdAt)) continue;
        const parts: string[] = [];
        const seenParts = new Set<string>();
        const baseText = typeof msg.text === 'string' ? msg.text : '';
        const trimmedBase = baseText.trim();
        if (trimmedBase) {
          seenParts.add(trimmedBase);
          parts.push(baseText);
        }
        if (Array.isArray(msg.blocks)) {
          for (const block of msg.blocks) {
            if (!isPlainRecord(block)) continue;
            let candidate = '';
            if (block.kind === 'text' && typeof block.text === 'string') {
              candidate = block.text;
            } else if (block.kind === 'analysis-summary') {
              const title = typeof block.title === 'string' ? block.title : '';
              const summary = typeof block.summary === 'string' ? block.summary : '';
              candidate = `${title} ${summary}`.trim();
            }
            const trimmedCandidate = candidate.trim();
            if (trimmedCandidate && !seenParts.has(trimmedCandidate)) {
              seenParts.add(trimmedCandidate);
              parts.push(candidate);
            }
          }
        }
        const textContent = parts.join('\n');
        if (!textContent || containsSensitiveCredential(textContent).matched) continue;
        const key = `${msg.sessionId}::${msg.role}::${textContent}::${msg.createdAt}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        combined.push({
          sessionId: msg.sessionId,
          role: msg.role,
          content: textContent,
          createdAt: msg.createdAt,
        });
      }
      for (const msg of ctx.chatHistory) {
        if (!isPlainRecord(msg)) continue;
        if (isExcludedSession(msg.sessionId)) continue;
        if (isClearedBySession(msg.sessionId, msg.createdAt)) continue;
        if (containsSensitiveCredential(msg.content).matched) continue;
        const key = `${msg.sessionId}::${msg.role}::${msg.content}::${msg.createdAt}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        combined.push({
          sessionId: msg.sessionId,
          role: msg.role,
          content: msg.content,
          createdAt: msg.createdAt,
        });
      }
      const hits = combined
        .filter((m) => m.content.toLowerCase().includes(query))
        .slice(-limit);
      return {
        kind: 'ok',
        data: { query, count: hits.length, hits },
        summary: `历史对话中命中 ${hits.length} 条相关消息。`,
      };
    },
  },
];
