import {
  getDefaultTaskColorFromSettings,
  getFallbackTaskQuadrant,
  getFallbackTaskScene,
  inferTaskSceneFromText,
} from '../../../../src/shared/taskDefaults';
import {
  resolveReflectionActionPlanDate,
  resolveReflectionWindow,
} from '../../../../src/services/reflectionWindow';
import { detectReflectionExcludedDomains } from '../../../../src/services/weeklyReflectionPack';
import type {
  DailyJournal,
  DBData,
  ReflectionLetter,
  ReflectionLetterActionStatus,
  ReflectionLetterLastWeekReview,
  ReflectionLetterObservation,
  Task,
  WeeklyReview,
} from '../../../../src/types';
import { containsSensitiveCredential } from '../../memory/memoryGuards';
import { LOCAL_RECORDS_READ_BLOCKED_MESSAGE } from '../riskPolicy';
import {
  addDaysIso,
  appendTextBlock,
  blockedOutcome,
  buildObjectSchema,
  getWeekRangeForDate,
  isNonEmptyString,
  isPlainRecord,
  isValidIsoDate,
  resolveDefaultDate,
} from '../sharedToolUtils';
import type { AgentRegisteredTool } from '../toolContract';
import type { DbWriteToolFactory } from '../toolMiddleware';
import { serializeTypedUndoToken } from '../undoTypes';

export const createJournalWriteTools = (
  factory: DbWriteToolFactory,
): AgentRegisteredTool[] => {
  const { deps, buildWriteTool, defineSoftDeleteTool } = factory;

  const normalizeWeeklyReviewRange = (input: {
    weekStartDate?: string;
    weekEndDate?: string;
    fallbackDate: string;
    startOfWeek: 0 | 1;
  }):
    | { ok: true; startDate: string; endDate: string }
    | { ok: false; message: string } => {
    const { weekStartDate, weekEndDate, fallbackDate, startOfWeek } = input;
    if (weekStartDate && weekEndDate) {
      if (weekEndDate < weekStartDate) {
        return { ok: false, message: 'weekEndDate 不能早于 weekStartDate' };
      }
      const startWeek = getWeekRangeForDate(weekStartDate, startOfWeek);
      const endWeek = getWeekRangeForDate(weekEndDate, startOfWeek);
      if (startWeek.startDate !== endWeek.startDate) {
        return {
          ok: false,
          message: `weekStartDate（${weekStartDate}）与 weekEndDate（${weekEndDate}）跨越了多个自然周，请指定同一自然周内的日期。`,
        };
      }
      return {
        ok: true,
        startDate: startWeek.startDate,
        endDate: startWeek.endDate,
      };
    }
    const anchorDate = weekStartDate ?? weekEndDate ?? fallbackDate;
    const normalized = getWeekRangeForDate(anchorDate, startOfWeek);
    return {
      ok: true,
      startDate: normalized.startDate,
      endDate: normalized.endDate,
    };
  };

  const findMatchingWeeklyReviewIndex = (
    list: readonly WeeklyReview[],
    startDate: string,
    endDate?: string,
  ): number => {
    if (endDate) {
      const exactIdx = list.findIndex(
        (r) => !r.deletedAt && r.startDate === startDate && r.endDate === endDate,
      );
      if (exactIdx >= 0) {
        return exactIdx;
      }
      return list.findIndex((r) => !r.deletedAt && r.startDate === startDate && !r.endDate);
    }
    return list.findIndex((r) => !r.deletedAt && r.startDate === startDate);
  };

  const journalAppendDailySummaryTool = buildWriteTool({
    name: 'journal.appendDailySummary',
    description: '向每日总结追加文本（保留既有内容）',
    label: '追加每日总结',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema(['appendText'], {
      date: { type: 'string' },
      appendText: { type: 'string' },
      showInLibrary: { type: 'boolean' },
      mood: { type: 'string' },
      starred: { type: 'boolean' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.appendText)) {
        return { ok: false, error: 'journal.appendDailySummary 缺少有效 appendText' };
      }
      if (args.date !== undefined && !isValidIsoDate(args.date)) {
        return { ok: false, error: 'journal.appendDailySummary date 必须为 YYYY-MM-DD' };
      }
      if (args.showInLibrary !== undefined && typeof args.showInLibrary !== 'boolean') {
        return { ok: false, error: 'showInLibrary 必须为布尔值' };
      }
      if (args.mood !== undefined && typeof args.mood !== 'string') {
        return { ok: false, error: 'mood 必须为字符串' };
      }
      if (args.starred !== undefined && typeof args.starred !== 'boolean') {
        return { ok: false, error: 'starred 必须为布尔值' };
      }
      return {
        ok: true,
        normalized: {
          ...(typeof args.date === 'string' ? { date: args.date.trim() } : {}),
          appendText: args.appendText.trim(),
          ...(args.showInLibrary !== undefined ? { showInLibrary: args.showInLibrary } : {}),
          ...(typeof args.mood === 'string' && args.mood.trim() ? { mood: args.mood.trim() } : {}),
          ...(args.starred !== undefined ? { starred: args.starred } : {}),
        },
      };
    },
    prepare: (args, snapshot, ctx, nowIso) => {
      const date = (args.date as string | undefined)
        ?? resolveDefaultDate(ctx, nowIso, snapshot.settings?.schedule?.dayStartHour);
      const appendText = args.appendText as string;
      if (containsSensitiveCredential(appendText).matched) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'permission_denied',
            '检测到疑似明文密码、密钥或敏感凭证，出于安全红线禁止写入日记。',
            false,
          ),
        };
      }

      return {
        ok: true,
        plan: {
          versionRefs: [{ collection: 'journals', entityId: date, date }],
          targetCount: 1,
          label: '追加每日总结',
          summary: `向 ${date} 每日总结追加内容`,
          mutate: (draft, writeNowIso) => {
            const current = draft.journals?.[date];
            const previousJournal = current ? structuredClone(current) : null;
            const previousLength = (current?.lifeLog ?? '').trim().length;
            const nextLifeLog = appendTextBlock(current?.lifeLog, appendText);
            const nextJournal: DailyJournal = {
              date,
              lifeLog: nextLifeLog,
              ...(args.showInLibrary !== undefined
                ? { showInLibrary: args.showInLibrary as boolean }
                : current?.showInLibrary !== undefined
                  ? { showInLibrary: current.showInLibrary }
                  : {}),
              ...(args.mood !== undefined
                ? { mood: args.mood as string }
                : current?.mood !== undefined
                  ? { mood: current.mood }
                  : {}),
              ...(args.starred !== undefined
                ? { starred: args.starred as boolean }
                : current?.starred !== undefined
                  ? { starred: current.starred }
                  : {}),
              updatedAt: writeNowIso,
            };
            draft.journals = {
              ...(draft.journals ?? {}),
              [date]: nextJournal,
            };

            return {
              changedKeys: ['journals'],
              data: {
                journal: nextJournal,
                hadPreviousContent: previousLength > 0,
                previousLength,
                totalLength: nextLifeLog.length,
              },
              summary: previousLength > 0
                ? `已向 ${date} 每日总结追加内容（保留原有 ${previousLength} 字，当前共 ${nextLifeLog.length} 字）`
                : `已向 ${date} 每日总结写入内容（该日原本为空，当前共 ${nextLifeLog.length} 字）`,
              undoToken: serializeTypedUndoToken({
                kind: 'journal.appendDailySummary',
                domain: 'journals',
                date,
                existed: Boolean(current),
                previousLifeLog: current?.lifeLog ?? '',
                previousShowInLibrary: current?.showInLibrary,
                previousUpdatedAt: current?.updatedAt ?? null,
                ...(previousJournal ? { previousSnapshot: previousJournal } : {}),
                appendText,
              }),
              mutatedCollections: ['journals'],
              afterCommit: () => deps.onJournalMutated?.(date, nextJournal),
            };
          },
        },
      };
    },
  });

  const journalReplaceDayTool = buildWriteTool({
    name: 'journal.replaceDay',
    description: '替换或重写指定日期的每日总结（调用时系统会自动暂停并弹出确认卡等待用户确认；用户明确要求覆写、清空或重写某天日记时，请直接调用本工具触发确认卡，无需先口头二次确认）',
    label: '替换每日总结',
    defaultRiskTier: 'tier_b',
    parameters: buildObjectSchema(['content'], {
      date: { type: 'string' },
      content: { type: 'string' },
      showInLibrary: { type: 'boolean' },
    }),
    validateArgs: (args) => {
      if (typeof args.content !== 'string') {
        return { ok: false, error: 'journal.replaceDay content 必须是字符串' };
      }
      if (args.date !== undefined && !isValidIsoDate(args.date)) {
        return { ok: false, error: 'journal.replaceDay date 必须为 YYYY-MM-DD' };
      }
      if (args.showInLibrary !== undefined && typeof args.showInLibrary !== 'boolean') {
        return { ok: false, error: 'showInLibrary 必须为布尔值' };
      }
      return {
        ok: true,
        normalized: {
          ...(typeof args.date === 'string' ? { date: args.date.trim() } : {}),
          content: args.content.trim(),
          ...(args.showInLibrary !== undefined ? { showInLibrary: args.showInLibrary } : {}),
        },
      };
    },
    prepare: (args, snapshot, ctx, nowIso) => {
      const date = (args.date as string | undefined)
        ?? resolveDefaultDate(ctx, nowIso, snapshot.settings?.schedule?.dayStartHour);
      const content = args.content as string;
      const isClearing = content.length === 0;
      if (content && containsSensitiveCredential(content).matched) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'permission_denied',
            '检测到疑似明文密码、密钥或敏感凭证，出于安全红线禁止写入日记。',
            false,
          ),
        };
      }

      return {
        ok: true,
        plan: {
          versionRefs: [{ collection: 'journals', entityId: date, date }],
          targetCount: 1,
          label: isClearing ? '清空每日总结' : '替换每日总结',
          summary: isClearing ? `清空 ${date} 的每日总结` : `替换 ${date} 的每日总结`,
          mutate: (draft, writeNowIso) => {
            const previous = draft.journals?.[date] ?? null;
            const nextJournal: DailyJournal = {
              date,
              lifeLog: content,
              ...(args.showInLibrary !== undefined
                ? { showInLibrary: args.showInLibrary as boolean }
                : previous?.showInLibrary !== undefined
                  ? { showInLibrary: previous.showInLibrary }
                  : {}),
              ...(previous?.mood !== undefined ? { mood: previous.mood } : {}),
              ...(previous?.starred !== undefined ? { starred: previous.starred } : {}),
              updatedAt: writeNowIso,
            };
            draft.journals = {
              ...(draft.journals ?? {}),
              [date]: nextJournal,
            };

            return {
              changedKeys: ['journals'],
              data: { journal: nextJournal },
              summary: isClearing ? `已清空 ${date} 的每日总结` : `已替换 ${date} 的每日总结`,
              undoToken: serializeTypedUndoToken({
                kind: 'snapshot-restore',
                domain: 'journals',
                date,
                previousSnapshot: previous,
              }),
              mutatedCollections: ['journals'],
              afterCommit: () => deps.onJournalMutated?.(date, nextJournal),
            };
          },
        },
      };
    },
  });

  const journalUpdateMetaTool = buildWriteTool({
    name: 'journal.update_meta',
    description: '更新每日总结元信息（心情传 null 可清空/星标/日记库开关）',
    label: '更新日记元信息',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema([], {
      date: { type: 'string' },
      mood: { type: ['string', 'null'] },
      starred: { type: 'boolean' },
      showInLibrary: { type: 'boolean' },
    }),
    validateArgs: (args) => {
      if (args.date !== undefined && !isValidIsoDate(args.date)) {
        return { ok: false, error: 'date 必须为 YYYY-MM-DD' };
      }
      if (
        args.mood === undefined
        && args.starred === undefined
        && args.showInLibrary === undefined
      ) {
        return { ok: false, error: 'mood、starred、showInLibrary 至少需要提供一项' };
      }
      if (args.mood !== undefined && args.mood !== null && typeof args.mood !== 'string') {
        return { ok: false, error: 'mood 必须是字符串或 null' };
      }
      if (args.starred !== undefined && typeof args.starred !== 'boolean') {
        return { ok: false, error: 'starred 必须是布尔值' };
      }
      if (args.showInLibrary !== undefined && typeof args.showInLibrary !== 'boolean') {
        return { ok: false, error: 'showInLibrary 必须是布尔值' };
      }
      const normalizedMood = args.mood === undefined
        ? undefined
        : args.mood === null || (typeof args.mood === 'string' && args.mood.trim() === '')
          ? null
          : (args.mood as string).trim();
      return {
        ok: true,
        normalized: {
          ...(typeof args.date === 'string' ? { date: args.date.trim() } : {}),
          ...(normalizedMood !== undefined ? { mood: normalizedMood } : {}),
          ...(typeof args.starred === 'boolean' ? { starred: args.starred } : {}),
          ...(typeof args.showInLibrary === 'boolean' ? { showInLibrary: args.showInLibrary } : {}),
        },
      };
    },
    prepare: (args, snapshot, ctx, nowIso) => {
      const date = (args.date as string | undefined)
        ?? resolveDefaultDate(ctx, nowIso, snapshot.settings?.schedule?.dayStartHour);
      if (typeof args.mood === 'string' && containsSensitiveCredential(args.mood).matched) {
        return {
          ok: false,
          outcome: blockedOutcome('permission_denied', '检测到疑似敏感凭证，禁止写入日记元信息。', false),
        };
      }
      const existingJournal = snapshot.journals?.[date];
      if (!existingJournal && args.mood === null && args.starred === undefined && args.showInLibrary === undefined) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', `${date} 尚无日记记录，无需清空心情。`, true),
        };
      }
      return {
        ok: true,
        plan: {
          versionRefs: [{ collection: 'journals', entityId: date, date }],
          targetCount: 1,
          label: '更新日记元信息',
          summary: `更新 ${date} 的日记心情/星标等元信息`,
          mutate: (draft, writeNowIso) => {
            const previous = draft.journals?.[date] ?? null;
            const nextJournal: DailyJournal = {
              date,
              lifeLog: previous?.lifeLog ?? '',
              ...(typeof args.mood === 'string'
                ? { mood: args.mood }
                : args.mood === undefined && previous?.mood !== undefined
                  ? { mood: previous.mood }
                  : {}),
              ...(args.starred !== undefined
                ? { starred: args.starred as boolean }
                : previous?.starred !== undefined
                  ? { starred: previous.starred }
                  : {}),
              ...(args.showInLibrary !== undefined
                ? { showInLibrary: args.showInLibrary as boolean }
                : previous?.showInLibrary !== undefined
                  ? { showInLibrary: previous.showInLibrary }
                  : {}),
              updatedAt: writeNowIso,
            };
            draft.journals = {
              ...(draft.journals ?? {}),
              [date]: nextJournal,
            };
            return {
              changedKeys: ['journals'],
              data: { journal: nextJournal },
              summary: `已更新 ${date} 的日记元信息`,
              undoToken: serializeTypedUndoToken({
                kind: 'snapshot-restore',
                domain: 'journals',
                date,
                previousSnapshot: previous,
              }),
              mutatedCollections: ['journals'],
              afterCommit: () => deps.onJournalMutated?.(date, nextJournal),
            };
          },
        },
      };
    },
  });

  const weeklyReviewAppendTool = buildWriteTool({
    name: 'weeklyReview.append',
    description: '向周回顾追加内容',
    label: '追加周回顾',
    defaultRiskTier: 'tier_a',
    acceptedArgAliases: ['startDate', 'endDate'],
    parameters: buildObjectSchema(['appendText'], {
      weekStartDate: { type: 'string' },
      weekEndDate: { type: 'string' },
      appendText: { type: 'string' },
      targetSection: { type: 'string', enum: ['content', 'nextWeekPlan'] },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.appendText)) {
        return { ok: false, error: 'weeklyReview.append 缺少有效 appendText' };
      }
      const rawStart = args.weekStartDate ?? args.startDate;
      if (rawStart !== undefined && !isValidIsoDate(rawStart)) {
        return { ok: false, error: 'weeklyReview.append weekStartDate 必须为 YYYY-MM-DD' };
      }
      const rawEnd = args.weekEndDate ?? args.endDate;
      if (rawEnd !== undefined && !isValidIsoDate(rawEnd)) {
        return { ok: false, error: 'weeklyReview.append weekEndDate 必须为 YYYY-MM-DD' };
      }
      if (
        typeof rawStart === 'string'
        && typeof rawEnd === 'string'
        && rawEnd.trim() < rawStart.trim()
      ) {
        return { ok: false, error: 'weekEndDate 不能早于 weekStartDate' };
      }
      if (
        args.targetSection !== undefined
        && args.targetSection !== 'content'
        && args.targetSection !== 'nextWeekPlan'
      ) {
        return { ok: false, error: 'targetSection 仅支持 content 或 nextWeekPlan' };
      }

      return {
        ok: true,
        normalized: {
          ...(typeof rawStart === 'string' ? { weekStartDate: rawStart.trim() } : {}),
          ...(typeof rawEnd === 'string' ? { weekEndDate: rawEnd.trim() } : {}),
          appendText: args.appendText.trim(),
          targetSection: args.targetSection ?? 'content',
        },
      };
    },
    prepare: (args, snapshot, ctx, nowIso) => {
      const appendText = args.appendText as string;
      if (containsSensitiveCredential(appendText).matched) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'permission_denied',
            '检测到疑似明文密码、密钥或敏感凭证，出于安全红线禁止写入周回顾。',
            false,
          ),
        };
      }
      const dayStartHour = snapshot.settings?.schedule?.dayStartHour;
      const startOfWeek: 0 | 1 = snapshot.settings?.schedule?.startOfWeek === 0 ? 0 : 1;
      const fallbackDate = resolveDefaultDate(ctx, nowIso, dayStartHour);
      const normalizedRange = normalizeWeeklyReviewRange({
        weekStartDate: args.weekStartDate as string | undefined,
        weekEndDate: args.weekEndDate as string | undefined,
        fallbackDate,
        startOfWeek,
      });
      if (!normalizedRange.ok) {
        return {
          ok: false,
          outcome: blockedOutcome('invalid_args', normalizedRange.message, true),
        };
      }
      const { startDate, endDate } = normalizedRange;
      const targetSection = args.targetSection as 'content' | 'nextWeekPlan';
      return {
        ok: true,
        plan: {
          versionRefs: [
            { collection: 'weeklyReviews', entityId: startDate, date: startDate },
          ],
          targetCount: 1,
          label: '追加周回顾',
          summary: `向 ${startDate} ~ ${endDate} 周回顾追加内容`,
          mutate: (draft, writeNowIso, makeId) => {
            const list = draft.weeklyReviews ?? [];
            const idx = findMatchingWeeklyReviewIndex(list, startDate, endDate);
            const prev = idx >= 0 ? list[idx] : undefined;

            const nextReview: WeeklyReview = {
              id: prev?.id ?? makeId(),
              startDate,
              endDate: prev?.endDate ?? endDate,
              content: targetSection === 'content'
                ? appendTextBlock(prev?.content, appendText)
                : (prev?.content ?? ''),
              ...(targetSection === 'nextWeekPlan'
                ? { nextWeekPlan: appendTextBlock(prev?.nextWeekPlan, appendText) }
                : prev?.nextWeekPlan !== undefined
                  ? { nextWeekPlan: prev.nextWeekPlan }
                  : {}),
              ...(prev?.statsSnapshot !== undefined ? { statsSnapshot: prev.statsSnapshot } : {}),
              createdAt: prev?.createdAt ?? writeNowIso,
              updatedAt: writeNowIso,
              deletedAt: null,
            };

            draft.weeklyReviews = idx >= 0
              ? list.map((item, i) => (i === idx ? nextReview : item))
              : [...list, nextReview];

            return {
              changedKeys: ['weeklyReviews'],
              data: { review: nextReview },
              summary: `已追加到 ${startDate} ~ ${endDate} 周回顾`,
              undoToken: serializeTypedUndoToken(
                prev
                  ? { kind: 'snapshot-restore', domain: 'weeklyReviews', previousSnapshot: prev }
                  : { kind: 'create-rollback', domain: 'weeklyReviews', entityId: nextReview.id },
              ),
              mutatedCollections: ['weeklyReviews'],
            };
          },
        },
      };
    },
  });

  const weeklyReviewReplaceTool = buildWriteTool({
    name: 'weeklyReview.replace',
    description: '替换周回顾内容',
    label: '替换周回顾',
    defaultRiskTier: 'tier_b',
    acceptedArgAliases: ['startDate', 'endDate'],
    parameters: buildObjectSchema(['content'], {
      recordId: { type: 'string' },
      weekStartDate: { type: 'string' },
      weekEndDate: { type: 'string' },
      content: { type: 'string' },
      nextWeekPlan: { type: 'string' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.content)) {
        return { ok: false, error: 'weeklyReview.replace 缺少有效 content' };
      }
      if (args.recordId !== undefined && !isNonEmptyString(args.recordId)) {
        return { ok: false, error: 'weeklyReview.replace recordId 不能为空字符串' };
      }
      const rawStart = args.weekStartDate ?? args.startDate;
      if (rawStart !== undefined && !isValidIsoDate(rawStart)) {
        return { ok: false, error: 'weeklyReview.replace weekStartDate 必须为 YYYY-MM-DD' };
      }
      const rawEnd = args.weekEndDate ?? args.endDate;
      if (rawEnd !== undefined && !isValidIsoDate(rawEnd)) {
        return { ok: false, error: 'weeklyReview.replace weekEndDate 必须为 YYYY-MM-DD' };
      }
      if (
        typeof rawStart === 'string'
        && typeof rawEnd === 'string'
        && rawEnd.trim() < rawStart.trim()
      ) {
        return { ok: false, error: 'weekEndDate 不能早于 weekStartDate' };
      }
      if (args.nextWeekPlan !== undefined && typeof args.nextWeekPlan !== 'string') {
        return { ok: false, error: 'nextWeekPlan 必须为字符串' };
      }

      return {
        ok: true,
        normalized: {
          ...(isNonEmptyString(args.recordId) ? { recordId: args.recordId.trim() } : {}),
          ...(typeof rawStart === 'string' ? { weekStartDate: rawStart.trim() } : {}),
          ...(typeof rawEnd === 'string' ? { weekEndDate: rawEnd.trim() } : {}),
          content: args.content.trim(),
          ...(typeof args.nextWeekPlan === 'string' ? { nextWeekPlan: args.nextWeekPlan.trim() } : {}),
        },
      };
    },
    prepare: (args, snapshot, ctx, nowIso) => {
      const reviewContent = typeof args.content === 'string' ? args.content : '';
      const nextPlan = typeof args.nextWeekPlan === 'string' ? args.nextWeekPlan : '';
      if (containsSensitiveCredential(`${reviewContent}\n${nextPlan}`).matched) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'permission_denied',
            '检测到疑似明文密码、密钥或敏感凭证，出于安全红线禁止写入周回顾。',
            false,
          ),
        };
      }
      const reviews = snapshot.weeklyReviews ?? [];
      const dayStartHour = snapshot.settings?.schedule?.dayStartHour;
      const startOfWeek: 0 | 1 = snapshot.settings?.schedule?.startOfWeek === 0 ? 0 : 1;
      const fallbackDate = resolveDefaultDate(ctx, nowIso, dayStartHour);

      let startDate = '';
      let endDate = '';
      let existing: WeeklyReview | undefined;
      const explicitRecordId = Boolean(args.recordId);
      if (args.recordId) {
        existing = reviews.find((r) => r.id === args.recordId && !r.deletedAt);
        if (!existing) {
          return {
            ok: false,
            outcome: blockedOutcome('not_found', `未找到周回顾：${args.recordId as string}`, true),
          };
        }
        const mergedStart = (args.weekStartDate as string | undefined) ?? existing.startDate;
        const mergedEnd = (args.weekEndDate as string | undefined) ?? existing.endDate;
        if (mergedStart && mergedEnd && mergedEnd < mergedStart) {
          return {
            ok: false,
            outcome: blockedOutcome('invalid_args', 'weekEndDate 不能早于 weekStartDate', true),
          };
        }
        startDate = mergedStart;
        endDate = mergedEnd;
      } else {
        const normalizedRange = normalizeWeeklyReviewRange({
          weekStartDate: args.weekStartDate as string | undefined,
          weekEndDate: args.weekEndDate as string | undefined,
          fallbackDate,
          startOfWeek,
        });
        if (!normalizedRange.ok) {
          return {
            ok: false,
            outcome: blockedOutcome('invalid_args', normalizedRange.message, true),
          };
        }
        startDate = normalizedRange.startDate;
        endDate = normalizedRange.endDate;
        const matchIdx = findMatchingWeeklyReviewIndex(reviews, startDate, endDate);
        existing = matchIdx >= 0 ? reviews[matchIdx] : undefined;
      }

      return {
        ok: true,
        plan: {
          versionRefs: [
            args.recordId && existing
              ? { collection: 'weeklyReviews', entityId: existing.id }
              : { collection: 'weeklyReviews', entityId: startDate, date: startDate },
          ],
          targetCount: 1,
          label: '替换周回顾',
          summary: existing
            ? `替换 ${existing.startDate} ~ ${existing.endDate} 的周回顾`
            : `新建 ${startDate} ~ ${endDate} 的周回顾`,
          mutate: (draft, writeNowIso, makeId) => {
            const list = draft.weeklyReviews ?? [];
            const idx = existing
              ? list.findIndex((r) => r.id === existing.id && !r.deletedAt)
              : findMatchingWeeklyReviewIndex(list, startDate, endDate);
            const prev = idx >= 0 ? list[idx] : undefined;

            const nextReview: WeeklyReview = {
              id: prev?.id ?? makeId(),
              startDate: explicitRecordId
                ? ((args.weekStartDate as string | undefined) ?? prev?.startDate ?? startDate)
                : startDate,
              endDate: explicitRecordId
                ? ((args.weekEndDate as string | undefined) ?? prev?.endDate ?? endDate)
                : endDate,
              content: args.content as string,
              ...(args.nextWeekPlan !== undefined
                ? { nextWeekPlan: args.nextWeekPlan as string }
                : prev?.nextWeekPlan !== undefined
                  ? { nextWeekPlan: prev.nextWeekPlan }
                  : {}),
              ...(prev?.statsSnapshot !== undefined ? { statsSnapshot: prev.statsSnapshot } : {}),
              createdAt: prev?.createdAt ?? writeNowIso,
              updatedAt: writeNowIso,
              deletedAt: null,
            };

            draft.weeklyReviews = idx >= 0
              ? list.map((item, i) => (i === idx ? nextReview : item))
              : [...list, nextReview];

            return {
              changedKeys: ['weeklyReviews'],
              data: { review: nextReview },
              summary: `已替换 ${nextReview.startDate} ~ ${nextReview.endDate} 的周回顾`,
              undoToken: serializeTypedUndoToken(
                prev
                  ? { kind: 'snapshot-restore', domain: 'weeklyReviews', previousSnapshot: prev }
                  : { kind: 'create-rollback', domain: 'weeklyReviews', entityId: nextReview.id },
              ),
              mutatedCollections: ['weeklyReviews'],
            };
          },
        },
      };
    },
  });

  const weeklyReviewSoftDeleteTool = defineSoftDeleteTool<'weeklyReviews', WeeklyReview>({
    name: 'weeklyReview.softDelete',
    description: '软删除周回顾',
    label: '删除周回顾',
    collection: 'weeklyReviews',
    resultKey: 'review',
    acceptedArgAliases: ['startDate', 'endDate'],
    parameters: buildObjectSchema([], {
      recordId: { type: 'string' },
      weekStartDate: { type: 'string' },
      weekEndDate: { type: 'string' },
    }),
    validateArgs: (args) => {
      const hasId = isNonEmptyString(args.recordId);
      const rawStart = args.weekStartDate ?? args.startDate;
      const rawEnd = args.weekEndDate ?? args.endDate;
      if (rawStart !== undefined && !isValidIsoDate(rawStart)) {
        return { ok: false, error: 'weeklyReview.softDelete weekStartDate 必须为 YYYY-MM-DD' };
      }
      if (rawEnd !== undefined && !isValidIsoDate(rawEnd)) {
        return { ok: false, error: 'weeklyReview.softDelete weekEndDate 必须为 YYYY-MM-DD' };
      }
      return {
        ok: true,
        normalized: {
          ...(hasId ? { recordId: (args.recordId as string).trim() } : {}),
          ...(typeof rawStart === 'string' ? { weekStartDate: rawStart.trim() } : {}),
          ...(typeof rawEnd === 'string' ? { weekEndDate: rawEnd.trim() } : {}),
        },
      };
    },
    resolveTarget: (args, snapshot, ctx, nowIso) => {
      const reviews = snapshot.weeklyReviews ?? [];
      const dayStartHour = snapshot.settings?.schedule?.dayStartHour;
      const startOfWeek: 0 | 1 = snapshot.settings?.schedule?.startOfWeek === 0 ? 0 : 1;
      const fallbackRange = getWeekRangeForDate(
        resolveDefaultDate(ctx, nowIso, dayStartHour),
        startOfWeek,
      );
      const explicitStart = args.weekStartDate as string | undefined;
      const explicitEnd = args.weekEndDate as string | undefined;
      const startDate = explicitStart
        ?? (explicitEnd
          ? getWeekRangeForDate(explicitEnd, startOfWeek).startDate
          : fallbackRange.startDate);
      const target = args.recordId
        ? reviews.find((r) => r.id === args.recordId && !r.deletedAt)
        : (() => {
            const matchIdx = findMatchingWeeklyReviewIndex(reviews, startDate, explicitEnd);
            return matchIdx >= 0 ? reviews[matchIdx] : undefined;
          })();
      if (!target) {
        return { ok: false, outcome: blockedOutcome('not_found', '未找到可删除的周回顾', true) };
      }
      return { ok: true, target };
    },
    buildSummary: (target) => `删除 ${target.startDate} ~ ${target.endDate} 的周回顾`,
    buildDoneSummary: (target) => `已删除 ${target.startDate} 的周回顾`,
  });

  const reflectionLetterGenerateOrSaveTool = buildWriteTool({
    name: 'reflectionLetter.generate_or_save',
    description: '生成或保存每周回顾信',
    label: '生成或保存每周回顾信',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema([], {
      id: { type: 'string' },
      weekStart: { type: 'string' },
      weekEnd: { type: 'string' },
      observations: {
        type: 'array',
        items: {
          type: 'object',
          description: '{ dimension, text, dataStatus: "sufficient"|"limited", evidence: string[] }',
        },
      },
      suggestedAction: {
        type: 'object',
        description: '{ title: string, note?: string }',
      },
      encouragement: { type: 'string' },
      derivedFrom: { type: 'array', items: { type: 'string' } },
      providerModel: { type: 'string' },
    }),
    validateArgs: (args) => {
      if (args.weekStart !== undefined && !isValidIsoDate(args.weekStart)) {
        return { ok: false, error: 'weekStart 必须为 YYYY-MM-DD' };
      }
      if (args.weekEnd !== undefined && !isValidIsoDate(args.weekEnd)) {
        return { ok: false, error: 'weekEnd 必须为 YYYY-MM-DD' };
      }
      return {
        ok: true,
        normalized: {
          ...(typeof args.id === 'string' && args.id.trim() ? { id: args.id.trim() } : {}),
          ...(typeof args.weekStart === 'string' ? { weekStart: args.weekStart.trim() } : {}),
          ...(typeof args.weekEnd === 'string' ? { weekEnd: args.weekEnd.trim() } : {}),
          ...(args.observations !== undefined ? { observations: args.observations } : {}),
          ...(args.suggestedAction !== undefined ? { suggestedAction: args.suggestedAction } : {}),
          ...(typeof args.encouragement === 'string' ? { encouragement: args.encouragement } : {}),
          ...(args.derivedFrom !== undefined ? { derivedFrom: args.derivedFrom } : {}),
          ...(typeof args.providerModel === 'string' ? { providerModel: args.providerModel } : {}),
        },
      };
    },
    prepare: () => ({
      ok: false,
      outcome: blockedOutcome('error', '请通过异步路径生成或保存回顾信', false),
    }),
    prepareAsync: async (args, snapshot, ctx, nowIso, approved) => {
      const dayStartHour = snapshot.settings?.schedule?.dayStartHour;
      const anchorDate = resolveDefaultDate(ctx, nowIso, dayStartHour);
      const fallbackWindow = resolveReflectionWindow(anchorDate, dayStartHour);
      let weekStart: string;
      let weekEnd: string;
      if (args.weekStart) {
        weekStart = args.weekStart as string;
        weekEnd = (args.weekEnd as string | undefined) ?? addDaysIso(weekStart, 6);
      } else if (args.weekEnd) {
        const windowByEnd = resolveReflectionWindow(args.weekEnd as string, dayStartHour);
        weekStart = windowByEnd.weekStart;
        weekEnd = windowByEnd.weekEnd;
      } else {
        weekStart = fallbackWindow.weekStart;
        weekEnd = fallbackWindow.weekEnd;
      }
      if (weekEnd < weekStart) {
        return {
          ok: false,
          outcome: blockedOutcome('invalid_args', 'weekEnd 不能早于 weekStart', true),
        };
      }
      let observations = args.observations as ReflectionLetterObservation[] | undefined;
      let suggestedAction = args.suggestedAction as { title: string; note?: string } | undefined;
      let encouragement = args.encouragement as string | undefined;
      let derivedFrom = Array.isArray(args.derivedFrom) ? (args.derivedFrom as string[]) : undefined;
      let providerModel = typeof args.providerModel === 'string' ? args.providerModel : undefined;
      let lastWeekReviewComment: string | undefined;
      let explicitLastWeekReview: ReflectionLetterLastWeekReview | undefined;

      const hasFullDirectPayload =
        Array.isArray(observations)
        && isPlainRecord(suggestedAction)
        && isNonEmptyString(suggestedAction.title)
        && isNonEmptyString(encouragement);

      if (hasFullDirectPayload) {
        const validDimensions = new Set<ReflectionLetterObservation['dimension']>([
          'task',
          'focus',
          'sleep',
          'diet',
          'water',
          'habit',
          'journal',
          'overall',
        ]);
        const dimAliasMap: Record<string, ReflectionLetterObservation['dimension']> = {
          tasks: 'task',
          habits: 'habit',
          journals: 'journal',
        };
        const normalizedObservations: ReflectionLetterObservation[] = [];
        for (const rawObs of observations!) {
          if (!isPlainRecord(rawObs)) {
            return {
              ok: false,
              outcome: blockedOutcome(
                'invalid_args',
                'observations 每项必须为对象并包含非空正文（text 或 title/detail）。',
                true,
              ),
            };
          }
          const resolvedText = isNonEmptyString(rawObs.text)
            ? rawObs.text.trim()
            : isNonEmptyString(rawObs.title) && isNonEmptyString(rawObs.detail)
              ? `${rawObs.title.trim()}：${rawObs.detail.trim()}`
              : isNonEmptyString(rawObs.detail)
                ? rawObs.detail.trim()
                : isNonEmptyString(rawObs.title)
                  ? rawObs.title.trim()
                  : isNonEmptyString(rawObs.content)
                    ? rawObs.content.trim()
                    : isNonEmptyString(rawObs.summary)
                      ? rawObs.summary.trim()
                      : '';
          if (!resolvedText) {
            return {
              ok: false,
              outcome: blockedOutcome(
                'invalid_args',
                'observations 每项必须包含非空字符串 text（或 title/detail）。',
                true,
              ),
            };
          }
          const rawDim = typeof rawObs.dimension === 'string' ? rawObs.dimension.trim().toLowerCase() : '';
          const mappedDim = dimAliasMap[rawDim] ?? rawDim;
          const dim: ReflectionLetterObservation['dimension'] = validDimensions.has(
            mappedDim as ReflectionLetterObservation['dimension'],
          )
            ? (mappedDim as ReflectionLetterObservation['dimension'])
            : 'overall';
          const status = rawObs.dataStatus === 'limited' ? 'limited' : 'sufficient';
          const evidence = Array.isArray(rawObs.evidence)
            ? rawObs.evidence.filter((e): e is string => typeof e === 'string' && e.trim().length > 0)
            : [];
          normalizedObservations.push({
            dimension: dim,
            text: resolvedText,
            dataStatus: status,
            evidence,
          });
        }
        observations = normalizedObservations;

        const directText = [
          encouragement ?? '',
          suggestedAction?.title ?? '',
          suggestedAction?.note ?? '',
          ...normalizedObservations.map((o) => o.text),
        ].join('\n');
        if (containsSensitiveCredential(directText).matched) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'permission_denied',
              '检测到疑似明文密码、密钥或敏感凭证，出于安全红线禁止写入每周回顾信。',
              false,
            ),
          };
        }
      }

      const preExisting = (snapshot.reflectionLetters ?? []).find(
        (l) => !l.deletedAt && l.weekStart === weekStart,
      );

      if (!hasFullDirectPayload) {
        if (snapshot.settings?.ai?.allowLocalRecordsRead === false) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'permission_denied',
              LOCAL_RECORDS_READ_BLOCKED_MESSAGE,
              false,
            ),
          };
        }
        if (snapshot.settings?.ai?.outboundPolicy === 'local-only') {
          return {
            ok: false,
            outcome: blockedOutcome(
              'permission_denied',
              '当前外发策略为「仅本地处理」，已拦截自动读取并外发本机记录生成每周回顾信。如需生成，请在输入框「权限与隐私」菜单调整外发策略，或直接提供回顾信正文保存。',
              false,
            ),
          };
        }
      }

      if (!hasFullDirectPayload && !approved && (preExisting || ctx.isProactiveSuggestion === true)) {
        return {
          ok: true,
          plan: {
            versionRefs: preExisting ? [{ collection: 'reflectionLetters', entityId: preExisting.id }] : [],
            targetCount: 1,
            overwritesExisting: Boolean(preExisting),
            label: preExisting ? '重新生成并覆盖每周回顾信' : '生成每周回顾信',
            summary: preExisting
              ? `重新生成并覆盖 ${weekStart} ~ ${weekEnd} 的每周回顾信`
              : `生成并保存 ${weekStart} ~ ${weekEnd} 的每周回顾信`,
            mutate: () => ({
              changedKeys: [],
              data: { letter: preExisting ?? null },
              summary: `待确认生成 ${weekStart} ~ ${weekEnd} 每周回顾信`,
              mutatedCollections: [],
            }),
          },
        };
      }

      if (!hasFullDirectPayload) {
        if (!deps.generateReflectionLetter) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'error',
              '当前未配置回顾信自动生成服务，且未提供完整回顾信正文内容。',
              true,
            ),
          };
        }
        if (ctx.signal?.aborted) {
          return {
            ok: false,
            outcome: blockedOutcome('error', '当前运行已取消，未生成回顾信。', false),
          };
        }
        const userRequest = typeof ctx.userInput === 'string' && ctx.userInput.trim()
          ? ctx.userInput.trim()
          : undefined;
        const excludedDomains = userRequest
          ? detectReflectionExcludedDomains(userRequest)
          : [];
        const generateFn = deps.generateReflectionLetter as (input: {
          weekStart?: string;
          weekEnd?: string;
          userRequest?: string;
          excludedDomains?: ReturnType<typeof detectReflectionExcludedDomains>;
          runId?: string;
          signal?: AbortSignal;
        }) => Promise<unknown>;
        const generated = await generateFn({
          weekStart,
          weekEnd,
          ...(userRequest ? { userRequest } : {}),
          ...(excludedDomains.length > 0 ? { excludedDomains } : {}),
          ...(ctx.runId ? { runId: ctx.runId } : {}),
          ...(ctx.signal ? { signal: ctx.signal } : {}),
        });
        if (generated && typeof generated === 'object' && 'busy' in generated && generated.busy === true) {
          return {
            ok: false,
            outcome: blockedOutcome('conflict', '正在生成回顾信，请稍候再试。', true),
          };
        }
        if (isPlainRecord(generated) && generated.ok === false) {
          const errRecord = isPlainRecord(generated.error) ? generated.error : null;
          const errMessage =
            (errRecord && typeof errRecord.message === 'string' && errRecord.message.trim())
            || (typeof generated.message === 'string' && generated.message.trim())
            || '回顾信生成失败，请稍后重试。';
          return {
            ok: false,
            outcome: blockedOutcome('error', errMessage, true),
          };
        }
        if (!isPlainRecord(generated)) {
          return {
            ok: false,
            outcome: blockedOutcome('error', '回顾信生成结果格式异常，请稍后重试。', true),
          };
        }
        const letterPayload = isPlainRecord(generated.letter) ? generated.letter : generated;
        if (typeof letterPayload.weekStart === 'string' && isValidIsoDate(letterPayload.weekStart)) {
          weekStart = letterPayload.weekStart;
        }
        if (typeof letterPayload.weekEnd === 'string' && isValidIsoDate(letterPayload.weekEnd)) {
          weekEnd = letterPayload.weekEnd;
        }
        if (!isValidIsoDate(weekStart) || !isValidIsoDate(weekEnd) || weekStart > weekEnd) {
          return {
            ok: false,
            outcome: blockedOutcome('invalid_args', '回顾信日期范围无效，需为有效日历日期且起始日不晚于结束日。', true),
          };
        }
        observations = Array.isArray(letterPayload.observations)
          ? (letterPayload.observations as ReflectionLetterObservation[])
          : [];
        suggestedAction = isPlainRecord(letterPayload.suggestedAction)
          ? {
              title: String(letterPayload.suggestedAction.title ?? '下周一个小调整'),
              ...(typeof letterPayload.suggestedAction.note === 'string'
                ? { note: letterPayload.suggestedAction.note }
                : {}),
            }
          : { title: '下周一个小调整' };
        encouragement = typeof letterPayload.encouragement === 'string' && letterPayload.encouragement.trim()
          ? letterPayload.encouragement.trim()
          : '慢慢来，保持节奏。';
        derivedFrom = Array.isArray(letterPayload.derivedFrom)
          ? (letterPayload.derivedFrom as string[])
          : [];
        if (typeof letterPayload.providerModel === 'string') {
          providerModel = letterPayload.providerModel;
        }
        if (
          typeof letterPayload.lastWeekReviewComment === 'string'
          && letterPayload.lastWeekReviewComment.trim()
        ) {
          lastWeekReviewComment = letterPayload.lastWeekReviewComment.trim();
        } else if (
          typeof generated.lastWeekReviewComment === 'string'
          && generated.lastWeekReviewComment.trim()
        ) {
          lastWeekReviewComment = generated.lastWeekReviewComment.trim();
        }
        const rawLastWeekReview = isPlainRecord(letterPayload.lastWeekReview)
          ? letterPayload.lastWeekReview
          : isPlainRecord(generated.lastWeekReview)
            ? generated.lastWeekReview
            : null;
        if (
          rawLastWeekReview
          && isNonEmptyString(rawLastWeekReview.lastLetterId)
          && isNonEmptyString(rawLastWeekReview.actionTitle)
          && (
            rawLastWeekReview.taskStatus === 'completed'
            || rawLastWeekReview.taskStatus === 'partial'
            || rawLastWeekReview.taskStatus === 'open'
            || rawLastWeekReview.taskStatus === 'missing'
          )
          && typeof rawLastWeekReview.comment === 'string'
          && rawLastWeekReview.comment.trim().length > 0
        ) {
          explicitLastWeekReview = {
            lastLetterId: rawLastWeekReview.lastLetterId.trim(),
            actionTitle: rawLastWeekReview.actionTitle.trim(),
            taskStatus: rawLastWeekReview.taskStatus,
            comment: rawLastWeekReview.comment.trim(),
          };
        }
      }

      const latestSnapshot = hasFullDirectPayload ? snapshot : deps.getSnapshot();
      const existing = (latestSnapshot.reflectionLetters ?? []).find(
        (l) => !l.deletedAt && l.weekStart === weekStart,
      );

      return {
        ok: true,
        plan: {
          versionRefs: existing ? [{ collection: 'reflectionLetters', entityId: existing.id }] : [],
          targetCount: 1,
          overwritesExisting: Boolean(existing),
          label: existing ? '重新生成并覆盖每周回顾信' : '保存每周回顾信',
          summary: existing
            ? `重新生成并覆盖 ${weekStart} ~ ${weekEnd} 的每周回顾信`
            : `保存 ${weekStart} ~ ${weekEnd} 的每周回顾信`,
          mutate: (draft, writeNowIso, makeId) => {
            const list = draft.reflectionLetters ?? [];
            const idx = list.findIndex((l) => !l.deletedAt && l.weekStart === weekStart);
            const prev = idx >= 0 ? list[idx] : undefined;
            let resolvedLastWeekReview: ReflectionLetterLastWeekReview | undefined =
              explicitLastWeekReview ?? prev?.lastWeekReview;
            if (!explicitLastWeekReview && lastWeekReviewComment) {
              if (prev?.lastWeekReview) {
                resolvedLastWeekReview = {
                  ...prev.lastWeekReview,
                  comment: lastWeekReviewComment,
                };
              } else {
                const priorLetter = list
                  .filter((item) => !item.deletedAt && item.weekEnd < weekStart)
                  .reduce<ReflectionLetter | undefined>(
                    (latest, item) => (!latest || item.weekEnd > latest.weekEnd ? item : latest),
                    undefined,
                  );
                if (priorLetter) {
                  const actionTitle = priorLetter.suggestedAction.status === 'rewritten'
                    && priorLetter.suggestedAction.rewrittenTitle
                    ? priorLetter.suggestedAction.rewrittenTitle
                    : priorLetter.suggestedAction.title;
                  const confirmedTaskId = priorLetter.suggestedAction.confirmedTaskId;
                  const confirmedTask = confirmedTaskId
                    ? (draft.tasks ?? []).find((t) => t.id === confirmedTaskId && !t.deletedAt)
                    : undefined;
                  const taskStatus: ReflectionLetterLastWeekReview['taskStatus'] = !confirmedTask
                    ? 'missing'
                    : confirmedTask.status === 'completed'
                      ? 'completed'
                      : 'open';
                  resolvedLastWeekReview = {
                    lastLetterId: priorLetter.id,
                    actionTitle,
                    taskStatus,
                    comment: lastWeekReviewComment,
                  };
                }
              }
            }
            const nextLetter: ReflectionLetter = {
              id: prev?.id ?? (isNonEmptyString(args.id) ? args.id.trim() : makeId()),
              weekStart,
              weekEnd,
              generatedAt: writeNowIso,
              ...(providerModel ? { providerModel } : {}),
              observations: observations ?? [],
              suggestedAction: {
                title: suggestedAction!.title,
                ...(suggestedAction?.note ? { note: suggestedAction.note } : {}),
                status: 'suggested',
              },
              encouragement: encouragement!,
              privacyLevel: 'S1-local',
              derivedFrom: derivedFrom ?? [],
              ...(resolvedLastWeekReview ? { lastWeekReview: resolvedLastWeekReview } : {}),
              ...(prev?.aiOperationDigest ? { aiOperationDigest: prev.aiOperationDigest } : {}),
              createdAt: prev?.createdAt ?? writeNowIso,
              updatedAt: writeNowIso,
              deletedAt: null,
            };
            draft.reflectionLetters = idx >= 0
              ? list.map((l, i) => (i === idx ? nextLetter : l))
              : [...list, nextLetter];
            return {
              changedKeys: ['reflectionLetters'],
              data: { letter: nextLetter },
              summary: `已保存 ${weekStart} ~ ${weekEnd} 每周回顾信`,
              undoToken: serializeTypedUndoToken(
                prev
                  ? { kind: 'snapshot-restore', domain: 'reflectionLetters', previousSnapshot: prev }
                  : { kind: 'create-rollback', domain: 'reflectionLetters', entityId: nextLetter.id },
              ),
              mutatedCollections: ['reflectionLetters'],
            };
          },
        },
      };
    },
  });

  const reflectionLetterActTool = buildWriteTool({
    name: 'reflectionLetter.act',
    description: '确认、拒绝或改写回顾信行动建议（可选建待办）',
    label: '响应回顾信行动建议',
    defaultRiskTier: 'tier_a',
    acceptedArgAliases: ['id'],
    parameters: buildObjectSchema(['letterId', 'action'], {
      letterId: { type: 'string' },
      action: { type: 'string', enum: ['confirm', 'reject', 'rewrite'] },
      rewrittenTitle: { type: 'string' },
      createTask: { type: 'boolean' },
    }),
    validateArgs: (args) => {
      const rawLetterId = args.letterId ?? args.id;
      if (!isNonEmptyString(rawLetterId)) {
        return { ok: false, error: 'reflectionLetter.act 缺少有效 letterId' };
      }
      const cleanedLetterId = rawLetterId.trim().replace(/^reflectionLetter:/, '');
      if (!['confirm', 'reject', 'rewrite'].includes(String(args.action))) {
        return { ok: false, error: 'action 必须是 confirm、reject 或 rewrite' };
      }
      if (args.action === 'rewrite' && !isNonEmptyString(args.rewrittenTitle)) {
        return { ok: false, error: 'action 为 rewrite 时必须提供 rewrittenTitle' };
      }
      return {
        ok: true,
        normalized: {
          letterId: cleanedLetterId,
          action: args.action,
          ...(isNonEmptyString(args.rewrittenTitle)
            ? { rewrittenTitle: args.rewrittenTitle.trim() }
            : {}),
          ...(typeof args.createTask === 'boolean' ? { createTask: args.createTask } : {}),
        },
      };
    },
    prepare: (args, snapshot, ctx, nowIso) => {
      if (typeof args.rewrittenTitle === 'string' && containsSensitiveCredential(args.rewrittenTitle).matched) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'permission_denied',
            '检测到疑似明文密码、密钥或敏感凭证，出于安全红线禁止写入回顾信行动建议。',
            false,
          ),
        };
      }
      const letterId = args.letterId as string;
      const target = (snapshot.reflectionLetters ?? []).find((l) => l.id === letterId && !l.deletedAt);
      if (!target) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', `未找到每周回顾信：${letterId}`, true),
        };
      }
      const action = args.action as 'confirm' | 'reject' | 'rewrite';
      const statusMap: Record<'confirm' | 'reject' | 'rewrite', ReflectionLetterActionStatus> = {
        confirm: 'confirmed',
        reject: 'rejected',
        rewrite: 'rewritten',
      };
      const actionLabels: Record<'confirm' | 'reject' | 'rewrite', string> = {
        confirm: '确认',
        reject: '婉拒',
        rewrite: '改写',
      };
      const statusLabels: Record<ReflectionLetterActionStatus, string> = {
        suggested: '待决定',
        confirmed: '已确认',
        rejected: '已婉拒',
        rewritten: '已改写',
      };
      const nextStatus = statusMap[action];
      const defaultDate = resolveReflectionActionPlanDate(
        target.weekEnd,
        snapshot.settings?.schedule?.dayStartHour,
      );

      return {
        ok: true,
        plan: {
          versionRefs: [{ collection: 'reflectionLetters', entityId: target.id }],
          targetCount: 1,
          label: '响应回顾信行动建议',
          summary: `${actionLabels[action]}回顾信行动建议「${target.suggestedAction.title}」`,
          mutate: (draft, writeNowIso, makeId) => {
            const list = draft.reflectionLetters ?? [];
            const idx = list.findIndex((l) => l.id === target.id);
            if (idx < 0) {
              return {
                changedKeys: [],
                data: { missing: true, letterId: target.id },
                summary: `回顾信已不存在：${target.id}`,
                mutatedCollections: [],
              };
            }
            const prev = list[idx];
            let createdTaskId: string | undefined;
            const changedKeys: Array<keyof DBData> = ['reflectionLetters'];

            const existingConfirmedTask = prev.suggestedAction.confirmedTaskId
              ? (draft.tasks ?? []).find((t) => t.id === prev.suggestedAction.confirmedTaskId && !t.deletedAt)
              : undefined;

            if (args.createTask === true && (action === 'confirm' || action === 'rewrite') && !existingConfirmedTask) {
              const title = action === 'rewrite'
                ? (args.rewrittenTitle as string)
                : prev.suggestedAction.title;
              const inferredScene = inferTaskSceneFromText(title, prev.suggestedAction.note)
                ?? getFallbackTaskScene();
              const defaultColor = getDefaultTaskColorFromSettings(draft.settings);
              createdTaskId = makeId();
              const newTask: Task = {
                id: createdTaskId,
                title,
                ...(prev.suggestedAction.note ? { description: prev.suggestedAction.note } : {}),
                status: 'todo',
                planDate: defaultDate,
                startDate: defaultDate,
                dateMode: 'single',
                scene: inferredScene,
                quadrant: getFallbackTaskQuadrant(),
                color: defaultColor,
                isDailyPlan: true,
                timeSpent: 0,
                createdAt: writeNowIso,
                updatedAt: writeNowIso,
                deletedAt: null,
              };
              draft.tasks = [...(draft.tasks ?? []), newTask];
              changedKeys.push('tasks');
            }

            const updated: ReflectionLetter = {
              ...prev,
              suggestedAction: {
                ...prev.suggestedAction,
                status: nextStatus,
                ...(action === 'rewrite' ? { rewrittenTitle: args.rewrittenTitle as string } : {}),
                ...(createdTaskId ? { confirmedTaskId: createdTaskId } : {}),
              },
              updatedAt: writeNowIso,
            };
            draft.reflectionLetters = list.map((l, i) => (i === idx ? updated : l));

            return {
              changedKeys,
              data: { letter: updated, ...(createdTaskId ? { createdTaskId } : {}) },
              summary: `已将回顾信行动建议标记为${statusLabels[nextStatus]}`,
              undoToken: serializeTypedUndoToken({
                kind: 'snapshot-restore',
                domain: 'reflectionLetters',
                previousSnapshot: prev,
                ...(createdTaskId ? { createdTaskId } : {}),
              }),
              mutatedCollections: createdTaskId ? ['reflectionLetters', 'tasks'] : ['reflectionLetters'],
            };
          },
        },
      };
    },
  });

  const reflectionLetterSoftDeleteTool = defineSoftDeleteTool<'reflectionLetters', ReflectionLetter>({
    name: 'reflectionLetter.soft_delete',
    description: '软删除每周回顾信',
    label: '删除每周回顾信',
    collection: 'reflectionLetters',
    resultKey: 'letter',
    acceptedArgAliases: ['id'],
    parameters: buildObjectSchema(['letterId'], {
      letterId: { type: 'string' },
    }),
    validateArgs: (args) => {
      const rawId = args.letterId ?? args.id;
      if (!isNonEmptyString(rawId)) {
        return { ok: false, error: 'reflectionLetter.soft_delete 缺少有效 letterId' };
      }
      return { ok: true, normalized: { letterId: rawId.trim().replace(/^reflectionLetter:/, '') } };
    },
    resolveTarget: (args, snapshot) => {
      const letterId = args.letterId as string;
      const target = (snapshot.reflectionLetters ?? []).find((l) => l.id === letterId && !l.deletedAt);
      if (!target) {
        return { ok: false, outcome: blockedOutcome('not_found', `未找到每周回顾信：${letterId}`, true) };
      }
      return { ok: true, target };
    },
    buildSummary: (target) => `删除 ${target.weekStart} ~ ${target.weekEnd} 的每周回顾信`,
    buildDoneSummary: (target) => `已删除 ${target.weekStart} 的每周回顾信`,
  });

  return [
    journalAppendDailySummaryTool,
    journalReplaceDayTool,
    journalUpdateMetaTool,
    weeklyReviewAppendTool,
    weeklyReviewReplaceTool,
    weeklyReviewSoftDeleteTool,
    reflectionLetterGenerateOrSaveTool,
    reflectionLetterActTool,
    reflectionLetterSoftDeleteTool,
  ];
};
