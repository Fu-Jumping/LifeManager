import type {
  SleepNapSession,
  SleepQuality,
  SleepRecord,
} from '../../../../src/types';
import { containsSensitiveCredential } from '../../memory/memoryGuards';
import type { ExpectedVersionRef } from '../hitlGate';
import {
  blockedOutcome,
  buildObjectSchema,
  clampIntRange,
  computeClockDurationMinutes,
  isNonEmptyString,
  isPlainRecord,
  isValidClockTime,
  isValidIsoDate,
  normalizeClockTime,
  normalizeSleepQualityInput,
  resolveDefaultDate,
} from '../sharedToolUtils';
import type { AgentRegisteredTool } from '../toolContract';
import type { DbWriteToolFactory } from '../toolMiddleware';
import { serializeTypedUndoToken } from '../undoTypes';

export const createSleepWriteTools = (
  factory: DbWriteToolFactory,
): AgentRegisteredTool[] => {
  const { buildWriteTool, defineSoftDeleteTool } = factory;

  const sleepUpsertTool = buildWriteTool({
    name: 'sleep.upsert',
    description: '记录或更新睡眠（新建需明确入睡/起床时刻或非空 naps；quality 1-5 星；更新保留未传字段）',
    label: '记录/更新睡眠',
    defaultRiskTier: 'tier_a',
    acceptedArgAliases: ['bedtime', 'note'],
    parameters: buildObjectSchema([], {
      date: { type: 'string' },
      bedTime: { type: 'string' },
      wakeTime: { type: 'string' },
      quality: { type: 'number', description: '1-5 星制（支持 20-100 百分制自动换算）' },
      memo: { type: ['string', 'null'] },
      tags: { type: 'array', items: { type: 'string' } },
      sleepLatencyMinutes: { type: ['number', 'null'] },
      nightAwakenings: { type: ['number', 'null'] },
      wakeEnergy: { type: ['number', 'null'] },
      naps: { type: 'array' },
    }),
    validateArgs: (args) => {
      const rawBedTime = args.bedTime ?? args.bedtime;
      const hasBedTime = rawBedTime !== undefined;
      const hasWakeTime = args.wakeTime !== undefined;
      const bedTime = hasBedTime ? normalizeClockTime(rawBedTime) : undefined;
      const wakeTime = hasWakeTime ? normalizeClockTime(args.wakeTime) : undefined;
      if (hasBedTime && !bedTime) {
        return { ok: false, error: 'sleep.upsert 缺少有效的 bedtime/bedTime (HH:MM)' };
      }
      if (hasWakeTime && !wakeTime) {
        return { ok: false, error: 'sleep.upsert 缺少有效的 wakeTime (HH:MM)' };
      }
      if (bedTime && wakeTime && bedTime === wakeTime) {
        return { ok: false, error: 'sleep.upsert 的 bedTime 与 wakeTime 不能相同' };
      }
      const hasMetaField =
        args.quality !== undefined
        || args.tags !== undefined
        || args.memo !== undefined
        || args.note !== undefined
        || args.sleepLatencyMinutes !== undefined
        || args.nightAwakenings !== undefined
        || args.wakeEnergy !== undefined
        || args.naps !== undefined;
      if (!bedTime && !wakeTime && !hasMetaField) {
        return { ok: false, error: 'sleep.upsert 缺少有效的 bedtime/wakeTime 或要更新的睡眠字段' };
      }
      if (args.date !== undefined && !isValidIsoDate(args.date)) {
        return { ok: false, error: 'sleep.upsert date 必须为 YYYY-MM-DD' };
      }
      if (args.quality !== undefined && (typeof args.quality !== 'number' || !Number.isFinite(args.quality))) {
        return { ok: false, error: 'sleep.upsert quality 必须为数字' };
      }
      if (
        args.wakeEnergy !== undefined
        && args.wakeEnergy !== null
        && (typeof args.wakeEnergy !== 'number' || !Number.isFinite(args.wakeEnergy))
      ) {
        return { ok: false, error: 'sleep.upsert wakeEnergy 必须为数字或 null' };
      }
      if (
        args.sleepLatencyMinutes !== undefined
        && args.sleepLatencyMinutes !== null
        && (typeof args.sleepLatencyMinutes !== 'number'
          || !Number.isFinite(args.sleepLatencyMinutes)
          || args.sleepLatencyMinutes < 0)
      ) {
        return { ok: false, error: 'sleepLatencyMinutes 必须为非负数字或 null' };
      }
      if (
        args.nightAwakenings !== undefined
        && args.nightAwakenings !== null
        && (typeof args.nightAwakenings !== 'number'
          || !Number.isFinite(args.nightAwakenings)
          || args.nightAwakenings < 0)
      ) {
        return { ok: false, error: 'nightAwakenings 必须为非负数字或 null' };
      }
      if (
        args.tags !== undefined
        && (!Array.isArray(args.tags) || !args.tags.every((tag) => typeof tag === 'string'))
      ) {
        return { ok: false, error: 'tags 必须为字符串数组' };
      }
      const rawMemo = args.memo !== undefined ? args.memo : args.note;
      if (rawMemo !== undefined && rawMemo !== null && typeof rawMemo !== 'string') {
        return { ok: false, error: 'memo/note 必须为字符串或 null' };
      }
      const naps: Array<Omit<SleepNapSession, 'id'>> = [];
      if (args.naps !== undefined) {
        if (!Array.isArray(args.naps)) {
          return { ok: false, error: 'naps 必须为数组' };
        }
        for (const nap of args.naps) {
          if (!isPlainRecord(nap)) {
            return { ok: false, error: 'naps 条目必须为对象' };
          }
          const napStart = normalizeClockTime(nap.startTime);
          const napEnd = normalizeClockTime(nap.endTime);
          if (!napStart || !napEnd) {
            return { ok: false, error: 'naps 条目必须包含有效的 startTime 与 endTime' };
          }
          if (napStart === napEnd) {
            return { ok: false, error: 'naps 条目的 startTime 与 endTime 不能相同' };
          }
          const napDuration = nap.duration !== undefined
            ? Number(nap.duration)
            : computeClockDurationMinutes(napStart, napEnd);
          if (!Number.isFinite(napDuration) || napDuration <= 0) {
            return { ok: false, error: 'naps 时长必须大于 0' };
          }
          naps.push({
            startTime: napStart,
            endTime: napEnd,
            duration: Math.round(napDuration),
            ...(typeof nap.note === 'string' && nap.note.trim() ? { note: nap.note.trim() } : {}),
            source: 'manual',
          });
        }
      }

      const qualityResult = args.quality !== undefined
        ? normalizeSleepQualityInput(args.quality as number)
        : undefined;
      const quality = qualityResult?.quality;
      const percentageScoreNote = qualityResult?.originalPercentageScore !== undefined
        ? `原睡眠评分 ${qualityResult.originalPercentageScore}/100（已换算为 ${qualityResult.quality} 星）`
        : undefined;
      const normalizedMemo: string | null | undefined = (() => {
        if (rawMemo === undefined) {
          return percentageScoreNote;
        }
        if (rawMemo === null || (typeof rawMemo === 'string' && rawMemo.trim() === '')) {
          return percentageScoreNote ?? null;
        }
        const trimmedMemo = (rawMemo as string).trim();
        if (percentageScoreNote && !trimmedMemo.includes(percentageScoreNote)) {
          return `${trimmedMemo}；${percentageScoreNote}`;
        }
        return trimmedMemo;
      })();
      const wakeEnergy = args.wakeEnergy === null
        ? null
        : args.wakeEnergy !== undefined
          ? (clampIntRange(args.wakeEnergy as number, 1, 5) as 1 | 2 | 3 | 4 | 5)
          : undefined;

      return {
        ok: true,
        normalized: {
          ...(typeof args.date === 'string' ? { date: args.date.trim() } : {}),
          ...(bedTime !== undefined ? { bedTime } : {}),
          ...(wakeTime !== undefined ? { wakeTime } : {}),
          ...(quality !== undefined ? { quality } : {}),
          ...(Array.isArray(args.tags)
            ? { tags: args.tags.map((t) => t.trim()).filter(Boolean) }
            : {}),
          ...(normalizedMemo !== undefined ? { memo: normalizedMemo } : {}),
          ...(args.sleepLatencyMinutes !== undefined
            ? { sleepLatencyMinutes: args.sleepLatencyMinutes === null ? null : Math.round(args.sleepLatencyMinutes as number) }
            : {}),
          ...(args.nightAwakenings !== undefined
            ? { nightAwakenings: args.nightAwakenings === null ? null : Math.round(args.nightAwakenings as number) }
            : {}),
          ...(wakeEnergy !== undefined ? { wakeEnergy } : {}),
          ...(args.naps !== undefined ? { naps } : {}),
        },
      };
    },
    prepare: (args, snapshot, ctx, nowIso) => {
      const date = (args.date as string | undefined)
        ?? resolveDefaultDate(ctx, nowIso, snapshot.settings?.schedule?.dayStartHour);
      const existing = (snapshot.sleepRecords ?? []).find(
        (record) => record.date === date && !record.deletedAt,
      );
      const hasProvidedNaps = Array.isArray(args.naps) && args.naps.length > 0;
      const isMetadataOnlyUpdate =
        Boolean(existing) && args.bedTime === undefined && args.wakeTime === undefined;
      const isNapOnlyCreate =
        !existing && args.bedTime === undefined && args.wakeTime === undefined && hasProvidedNaps;

      if (!existing && !isNapOnlyCreate && (!args.bedTime || !args.wakeTime)) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'invalid_args',
            `新建 ${date} 的睡眠记录必须同时提供具体的 bedtime 与 wakeTime (HH:MM)，或提供非空的午睡记录 naps。`,
            true,
          ),
        };
      }

      const userText = (ctx.userInput ?? '').trim();
      const isApprovedResume = Boolean(ctx.approvedToolCallIds?.has(ctx.currentToolCallId ?? ''));
      const mentionsNapWithArgs =
        hasProvidedNaps && /(?:午睡|午休|小睡|打盹|眯一会|眯了)/u.test(userText);
      if (!isMetadataOnlyUpdate && !isNapOnlyCreate && !mentionsNapWithArgs) {
        const mentionsFuzzySleepDuration =
          /(?:睡了|睡觉|昨晚睡|睡).{0,10}(?:[一二三四五六七八九十两半\d]+(?:\.\d+)?)\s*(?:个?多?小?时|个?多?钟头?)/u.test(userText);
        const hasExplicitSleepClock =
          /(?:[01]?\d|2[0-3])[:：][0-5]\d/u.test(userText)
          || /(?:[零一二三四五六七八九十两\d]+)\s*点(?:\s*(?:半|\d{1,2}\s*分?))?/u.test(userText);
        if (!isApprovedResume && userText && mentionsFuzzySleepDuration && !hasExplicitSleepClock) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'invalid_args',
              '用户只说了大致睡眠时长，未提供具体的入睡或起床时间点。严禁自行推算或编造时刻，请先温柔追问具体大概几点睡、几点起后再记录。',
              false,
            ),
          };
        }
        const mentionsPartialSleepState =
          hasExplicitSleepClock
          || /(?:晚睡|睡着|入睡|躺下|起得[很太]?晚|醒得|失眠|熬夜)/u.test(userText);
        const clockPattern = '(?:(?:[01]?\\d|2[0-3])[:：][0-5]\\d|(?:[零一二三四五六七八九十两\\d]+)\\s*点(?:\\s*(?:半|一刻|三刻|\\d{1,2}\\s*分?))?)';
        const hasExplicitWakeClock =
          new RegExp(`(?:睡到|睡至|[-~～])\\s*${clockPattern}(?!.{0,6}(?:睡着|入睡|才睡|躺下))`, 'u').test(userText)
          || new RegExp(`${clockPattern}\\s*(?:到|至|—|–|-|~|～)\\s*(?:今早|早上|清晨|上午|次日|第二天|凌晨)?\\s*${clockPattern}(?!.{0,6}(?:睡着|入睡|才睡|躺下))`, 'u').test(userText)
          || new RegExp(`${clockPattern}.{0,6}(?:醒|起|起床)`, 'u').test(userText)
          || new RegExp(`(?:醒|起|起床).{0,6}${clockPattern}`, 'u').test(userText)
          || new RegExp(`(?:今早|早上|清晨|上午)\\s*${clockPattern}(?!.{0,6}(?:睡着|入睡|才睡|躺下))`, 'u').test(userText);
        if (!isApprovedResume && userText && mentionsPartialSleepState && !hasExplicitWakeClock) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'invalid_args',
              '用户未提供具体的起床时间点（可能只是在吐槽晚睡）。严禁套用个人画像中的目标起床时间或自行编造时刻，请先自然回应或温柔确认具体入睡与起床时间后再记录。',
              false,
            ),
          };
        }
      }

      const bedTime = isNapOnlyCreate ? '' : ((args.bedTime as string | undefined) ?? existing!.bedTime);
      const wakeTime = isNapOnlyCreate ? '' : ((args.wakeTime as string | undefined) ?? existing!.wakeTime);
      if ((bedTime && !wakeTime) || (!bedTime && wakeTime)) {
        return {
          ok: false,
          outcome: blockedOutcome('invalid_args', 'sleep.upsert 必须同时提供有效的 bedtime 与 wakeTime (HH:MM)', true),
        };
      }
      const hasMainSleepWindow = Boolean(bedTime && wakeTime);
      if (hasMainSleepWindow && bedTime === wakeTime) {
        return {
          ok: false,
          outcome: blockedOutcome('invalid_args', 'sleep.upsert 的 bedTime 与 wakeTime 不能相同', true),
        };
      }
      const duration = hasMainSleepWindow ? computeClockDurationMinutes(bedTime, wakeTime) : 0;
      const napTotalMinutes = Array.isArray(args.naps)
        ? (args.naps as Array<Omit<SleepNapSession, 'id'>>).reduce((sum, nap) => sum + nap.duration, 0)
        : (existing?.naps ?? []).reduce((sum, nap) => sum + nap.duration, 0);
      const percentageScoreMatch = typeof args.memo === 'string'
        ? args.memo.match(/原睡眠评分 (\d+)\/100（已换算为 ([1-5]) 星）/u)
        : null;
      const percentageSummarySuffix = percentageScoreMatch
        ? `，原评分 ${percentageScoreMatch[1]}/100 已换算为 ${percentageScoreMatch[2]} 星`
        : '';

      return {
        ok: true,
        plan: {
          versionRefs: [
            existing
              ? { collection: 'sleepRecords', entityId: existing.id, date }
              : { collection: 'sleepRecords', entityId: date, date },
          ],
          targetCount: 1,
          overwritesExisting: Boolean(existing),
          label: existing ? '覆盖睡眠记录' : (isNapOnlyCreate ? '记录午睡' : '记录睡眠'),
          summary: hasMainSleepWindow
            ? (existing
                ? `覆盖 ${date} 已有睡眠记录（${bedTime} - ${wakeTime}，${duration} 分钟${percentageSummarySuffix}）`
                : `记录 ${date} 睡眠（${bedTime} - ${wakeTime}，${duration} 分钟${percentageSummarySuffix}）`)
            : (existing
                ? `更新 ${date} 午睡记录（共 ${napTotalMinutes} 分钟${percentageSummarySuffix}）`
                : `记录 ${date} 午睡（共 ${napTotalMinutes} 分钟${percentageSummarySuffix}）`),
          mutate: (draft, writeNowIso, makeId) => {
            const list = draft.sleepRecords ?? [];
            const idx = list.findIndex((r) => r.date === date && !r.deletedAt);
            const prev = idx >= 0 ? list[idx] : undefined;
            const naps = Array.isArray(args.naps)
              ? (args.naps as Array<Omit<SleepNapSession, 'id'>>).map((nap) => ({
                  ...nap,
                  id: makeId(),
                }))
              : prev?.naps ?? [];
            const resolvedMemo = (() => {
              if (args.memo !== undefined) {
                if (typeof args.memo === 'string' && args.memo) {
                  if (
                    prev?.memo
                    && /^原睡眠评分 \d+\/100（已换算为 [1-5] 星）$/u.test(args.memo)
                    && !prev.memo.includes(args.memo)
                  ) {
                    return `${prev.memo}；${args.memo}`;
                  }
                  return args.memo;
                }
                return undefined;
              }
              return prev?.memo || undefined;
            })();

            const record: SleepRecord = {
              id: prev?.id ?? makeId(),
              date,
              bedTime,
              wakeTime,
              duration,
              quality: (args.quality as SleepQuality | undefined) ?? prev?.quality ?? 3,
              tags: (args.tags as string[] | undefined) ?? prev?.tags ?? [],
              ...(resolvedMemo ? { memo: resolvedMemo } : {}),
              ...(args.sleepLatencyMinutes !== undefined
                ? (typeof args.sleepLatencyMinutes === 'number' ? { sleepLatencyMinutes: args.sleepLatencyMinutes } : {})
                : prev?.sleepLatencyMinutes !== undefined
                  ? { sleepLatencyMinutes: prev.sleepLatencyMinutes }
                  : {}),
              ...(args.nightAwakenings !== undefined
                ? (typeof args.nightAwakenings === 'number' ? { nightAwakenings: args.nightAwakenings } : {})
                : prev?.nightAwakenings !== undefined
                  ? { nightAwakenings: prev.nightAwakenings }
                  : {}),
              ...(args.wakeEnergy !== undefined
                ? (typeof args.wakeEnergy === 'number' ? { wakeEnergy: args.wakeEnergy as 1 | 2 | 3 | 4 | 5 } : {})
                : prev?.wakeEnergy !== undefined
                  ? { wakeEnergy: prev.wakeEnergy }
                  : {}),
              naps,
              source: prev?.source ?? 'manual',
              sourceUpdatedAt: writeNowIso,
              createdAt: prev?.createdAt ?? writeNowIso,
              updatedAt: writeNowIso,
              deletedAt: null,
            };

            draft.sleepRecords = idx >= 0
              ? list.map((item, i) => (i === idx ? record : item))
              : [...list, record];

            const effectiveNapMinutes = naps.reduce((sum, nap) => sum + nap.duration, 0);

            return {
              changedKeys: ['sleepRecords'],
              data: { record, overwritten: Boolean(prev) },
              summary: hasMainSleepWindow
                ? (prev
                    ? `已更新 ${date} 的睡眠记录（${duration} 分钟${percentageSummarySuffix}）`
                    : `已记录 ${date} 的睡眠（${duration} 分钟${percentageSummarySuffix}）`)
                : (prev
                    ? `已更新 ${date} 的午睡记录（共 ${effectiveNapMinutes} 分钟${percentageSummarySuffix}）`
                    : `已记录 ${date} 的午睡（共 ${effectiveNapMinutes} 分钟${percentageSummarySuffix}）`),
              undoToken: serializeTypedUndoToken(
                prev
                  ? { kind: 'snapshot-restore', domain: 'sleepRecords', previousSnapshot: prev }
                  : { kind: 'create-rollback', domain: 'sleepRecords', entityId: record.id },
              ),
              mutatedCollections: ['sleepRecords'],
            };
          },
        },
      };
    },
  });

  const sleepSoftDeleteTool = defineSoftDeleteTool<'sleepRecords', SleepRecord>({
    name: 'sleep.softDelete',
    description: '软删除睡眠记录',
    label: '删除睡眠记录',
    collection: 'sleepRecords',
    resultKey: 'record',
    parameters: buildObjectSchema([], {
      recordId: { type: 'string' },
      date: { type: 'string' },
    }),
    validateArgs: (args) => {
      const hasId = isNonEmptyString(args.recordId);
      const hasDate = args.date !== undefined;
      if (!hasId && !hasDate) {
        return { ok: false, error: 'sleep.softDelete 必须提供 recordId 或 date' };
      }
      if (hasDate && !isValidIsoDate(args.date)) {
        return { ok: false, error: 'sleep.softDelete date 必须为 YYYY-MM-DD' };
      }
      return {
        ok: true,
        normalized: {
          ...(hasId ? { recordId: (args.recordId as string).trim() } : {}),
          ...(hasDate ? { date: (args.date as string).trim() } : {}),
        },
      };
    },
    resolveTarget: (args, snapshot) => {
      const records = snapshot.sleepRecords ?? [];
      const target = args.recordId
        ? records.find((r) => r.id === args.recordId && !r.deletedAt)
        : records.find((r) => r.date === args.date && !r.deletedAt);
      if (!target) {
        return { ok: false, outcome: blockedOutcome('not_found', '未找到可删除的睡眠记录', true) };
      }
      return { ok: true, target };
    },
    buildSummary: (target) => `删除 ${target.date} 的睡眠记录`,
    buildDoneSummary: (target) => `已删除 ${target.date} 的睡眠记录`,
  });

  const sleepBatchUpsertTool = buildWriteTool({
    name: 'sleep.batch_upsert',
    description: '批量保存多条睡眠记录',
    label: '批量保存睡眠记录',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema(['records'], {
      records: {
        type: 'array',
        items: buildObjectSchema(['date', 'bedTime', 'wakeTime'], {
          date: { type: 'string' },
          bedTime: { type: 'string' },
          wakeTime: { type: 'string' },
          quality: { type: 'number' },
          tags: { type: 'array', items: { type: 'string' } },
          memo: { type: 'string' },
          sleepLatencyMinutes: { type: 'number' },
          nightAwakenings: { type: 'number' },
          wakeEnergy: { type: 'number' },
        }),
      },
    }),
    validateArgs: (args) => {
      if (!Array.isArray(args.records) || args.records.length === 0 || args.records.length > 31) {
        return { ok: false, error: 'records 必须是长度 1..31 的睡眠记录数组' };
      }
      const normalizedRecords: Array<{
        date: string;
        bedTime: string;
        wakeTime: string;
        quality?: SleepQuality;
        tags?: string[];
        memo?: string;
        sleepLatencyMinutes?: number;
        nightAwakenings?: number;
        wakeEnergy?: 1 | 2 | 3 | 4 | 5;
      }> = [];
      const seenDates = new Set<string>();
      for (const item of args.records) {
        if (!isPlainRecord(item) || !isValidIsoDate(item.date) || !isValidClockTime(item.bedTime) || !isValidClockTime(item.wakeTime)) {
          return { ok: false, error: '每条睡眠记录必须包含有效 date (YYYY-MM-DD)、bedTime 与 wakeTime (HH:mm)' };
        }
        const trimmedDate = item.date.trim();
        if (seenDates.has(trimmedDate)) {
          return { ok: false, error: `同一批次内存在重复日期的睡眠记录：${trimmedDate}` };
        }
        seenDates.add(trimmedDate);
        const bedTime = normalizeClockTime(item.bedTime)!;
        const wakeTime = normalizeClockTime(item.wakeTime)!;
        if (bedTime === wakeTime) {
          return { ok: false, error: '每条睡眠记录的 bedTime 与 wakeTime 不能相同' };
        }
        let quality: SleepQuality | undefined;
        if (item.quality !== undefined && item.quality !== null) {
          const parsedQuality = Number(item.quality);
          if (!Number.isFinite(parsedQuality)) {
            return { ok: false, error: '睡眠质量必须是 1 到 5 之间的有效数字（或 20–100 百分制评分）' };
          }
          quality = normalizeSleepQualityInput(parsedQuality).quality;
        }
        const tags = Array.isArray(item.tags)
          ? item.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0).map((t) => t.trim())
          : undefined;
        const memo = isNonEmptyString(item.memo) ? item.memo.trim() : undefined;
        if (memo && containsSensitiveCredential(memo).matched) {
          return { ok: false, error: '睡眠备注包含敏感凭证，已拒绝写入' };
        }
        if (
          item.sleepLatencyMinutes !== undefined
          && (typeof item.sleepLatencyMinutes !== 'number' || !Number.isFinite(item.sleepLatencyMinutes) || item.sleepLatencyMinutes < 0)
        ) {
          return { ok: false, error: 'sleepLatencyMinutes 必须为非负数字' };
        }
        if (
          item.nightAwakenings !== undefined
          && (typeof item.nightAwakenings !== 'number' || !Number.isFinite(item.nightAwakenings) || item.nightAwakenings < 0)
        ) {
          return { ok: false, error: 'nightAwakenings 必须为非负数字' };
        }
        if (
          item.wakeEnergy !== undefined
          && (typeof item.wakeEnergy !== 'number' || !Number.isFinite(item.wakeEnergy))
        ) {
          return { ok: false, error: 'wakeEnergy 必须为有效数字' };
        }
        normalizedRecords.push({
          date: item.date.trim(),
          bedTime,
          wakeTime,
          ...(quality !== undefined ? { quality } : {}),
          ...(tags !== undefined ? { tags } : {}),
          ...(memo !== undefined ? { memo } : {}),
          ...(item.sleepLatencyMinutes !== undefined ? { sleepLatencyMinutes: Math.round(item.sleepLatencyMinutes) } : {}),
          ...(item.nightAwakenings !== undefined ? { nightAwakenings: Math.round(item.nightAwakenings) } : {}),
          ...(item.wakeEnergy !== undefined ? { wakeEnergy: clampIntRange(item.wakeEnergy, 1, 5) as 1 | 2 | 3 | 4 | 5 } : {}),
        });
      }
      return { ok: true, normalized: { records: normalizedRecords } };
    },
    prepare: (args, snapshot) => {
      const items = args.records as Array<{
        date: string;
        bedTime: string;
        wakeTime: string;
        quality?: SleepQuality;
        tags?: string[];
        memo?: string;
        sleepLatencyMinutes?: number;
        nightAwakenings?: number;
        wakeEnergy?: 1 | 2 | 3 | 4 | 5;
      }>;
      const existingByDate = new Map<string, SleepRecord>();
      for (const rec of snapshot.sleepRecords ?? []) {
        if (!rec.deletedAt) existingByDate.set(rec.date, rec);
      }
      const versionRefs: ExpectedVersionRef[] = [];
      let hasExistingOverwrite = false;
      for (const item of items) {
        const hit = existingByDate.get(item.date);
        if (hit) {
          hasExistingOverwrite = true;
          versionRefs.push({ collection: 'sleepRecords', entityId: hit.id, date: item.date });
        } else {
          versionRefs.push({ collection: 'sleepRecords', entityId: item.date, date: item.date });
        }
      }
      return {
        ok: true,
        plan: {
          versionRefs,
          targetCount: items.length,
          overwritesExisting: hasExistingOverwrite,
          label: '批量保存睡眠记录',
          summary: `批量保存 ${items.length} 条睡眠记录`,
          mutate: (draft, writeNowIso, makeId) => {
            const list = [...(draft.sleepRecords ?? [])];
            const previousRecords: SleepRecord[] = [];
            const createdIds: string[] = [];
            const savedRecords: SleepRecord[] = [];

            for (const item of items) {
              const idx = list.findIndex((r) => !r.deletedAt && r.date === item.date);
              const prev = idx >= 0 ? list[idx] : undefined;
              if (prev) {
                previousRecords.push(structuredClone(prev));
              }
              const nextRec: SleepRecord = {
                id: prev?.id ?? makeId(),
                date: item.date,
                bedTime: item.bedTime,
                wakeTime: item.wakeTime,
                duration: computeClockDurationMinutes(item.bedTime, item.wakeTime),
                quality: item.quality ?? prev?.quality ?? 3,
                tags: item.tags ?? prev?.tags ?? [],
                ...(item.memo !== undefined ? { memo: item.memo } : prev?.memo !== undefined ? { memo: prev.memo } : {}),
                ...(item.sleepLatencyMinutes !== undefined
                  ? { sleepLatencyMinutes: item.sleepLatencyMinutes }
                  : prev?.sleepLatencyMinutes !== undefined
                    ? { sleepLatencyMinutes: prev.sleepLatencyMinutes }
                    : {}),
                ...(item.nightAwakenings !== undefined
                  ? { nightAwakenings: item.nightAwakenings }
                  : prev?.nightAwakenings !== undefined
                    ? { nightAwakenings: prev.nightAwakenings }
                    : {}),
                ...(item.wakeEnergy !== undefined
                  ? { wakeEnergy: item.wakeEnergy }
                  : prev?.wakeEnergy !== undefined
                    ? { wakeEnergy: prev.wakeEnergy }
                    : {}),
                ...(prev?.naps ? { naps: prev.naps } : {}),
                source: prev?.source ?? 'manual',
                sourceUpdatedAt: writeNowIso,
                createdAt: prev?.createdAt ?? writeNowIso,
                updatedAt: writeNowIso,
                deletedAt: null,
              };
              if (!prev) createdIds.push(nextRec.id);
              savedRecords.push(nextRec);
              if (idx >= 0) {
                list[idx] = nextRec;
              } else {
                list.push(nextRec);
              }
            }

            draft.sleepRecords = list;
            return {
              changedKeys: ['sleepRecords'],
              data: { savedRecords, count: savedRecords.length },
              summary: `已批量保存 ${savedRecords.length} 条睡眠记录`,
              undoToken: serializeTypedUndoToken({
                kind: 'batch-snapshot-restore',
                domain: 'sleepRecords',
                previousSnapshots: previousRecords,
                createdIds,
              }),
              mutatedCollections: ['sleepRecords'],
            };
          },
        },
      };
    },
  });

  return [sleepUpsertTool, sleepBatchUpsertTool, sleepSoftDeleteTool];
};
