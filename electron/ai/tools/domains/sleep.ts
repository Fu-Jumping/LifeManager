import { findPreferredSleepIndexByDate } from '../../../../src/commands/wellness';
import { MAX_SLEEP_NIGHT_AWAKENINGS } from '../../../../src/services/sleepImport';
import {
  MAX_SLEEP_MEMO_LENGTH,
  sanitizeSleepMemo,
} from '../../../../src/shared/sleepSanitize';
import type {
  SleepNapSession,
  SleepQuality,
  SleepRecord,
} from '../../../../src/types';

const MAX_SLEEP_LATENCY_MINUTES = 360;
const MAX_SLEEP_MEMO_CHARS = MAX_SLEEP_MEMO_LENGTH;
const MAX_SLEEP_NAPS = 12;

const clockToMinutes = (clock: string): number => {
  const [hh, mm] = clock.split(':').map(Number);
  return hh! * 60 + mm!;
};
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
    description: '记录或更新睡眠，按醒来日期归属（昨夜睡眠记在今天；新建需明确入睡/起床时刻或非空 naps；quality 1-5 星；更新保留未传字段）',
    label: '记录/更新睡眠',
    defaultRiskTier: 'tier_a',
    acceptedArgAliases: ['bedtime', 'waketime', 'note'],
    parameters: buildObjectSchema([], {
      date: { type: 'string', description: '按醒来日期归属（YYYY-MM-DD，昨夜睡眠记在今天）' },
      bedTime: { type: 'string' },
      wakeTime: { type: 'string' },
      quality: { type: 'number', description: '1-5 星制（支持 11-100 百分制自动换算）' },
      memo: { type: ['string', 'null'] },
      tags: { type: 'array', items: { type: 'string' } },
      sleepLatencyMinutes: { type: ['number', 'null'] },
      nightAwakenings: { type: ['number', 'null'] },
      wakeEnergy: { type: ['number', 'null'] },
      naps: {
        type: 'array',
        items: buildObjectSchema(['startTime', 'endTime'], {
          startTime: { type: 'string' },
          endTime: { type: 'string' },
          duration: { type: 'number' },
          note: { type: 'string' },
        }),
      },
    }),
    validateArgs: (args) => {
      const rawBedTime = args.bedTime ?? args.bedtime;
      const rawWakeTime = args.wakeTime ?? args.waketime;
      const hasBedTime = rawBedTime !== undefined;
      const hasWakeTime = rawWakeTime !== undefined;
      const bedTime = hasBedTime ? normalizeClockTime(rawBedTime) : undefined;
      const wakeTime = hasWakeTime ? normalizeClockTime(rawWakeTime) : undefined;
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
          || args.sleepLatencyMinutes < 0
          || args.sleepLatencyMinutes > MAX_SLEEP_LATENCY_MINUTES)
      ) {
        return { ok: false, error: `sleepLatencyMinutes 必须为 0..${MAX_SLEEP_LATENCY_MINUTES} 分钟之间的数字或 null` };
      }
      if (
        args.nightAwakenings !== undefined
        && args.nightAwakenings !== null
        && (typeof args.nightAwakenings !== 'number'
          || !Number.isFinite(args.nightAwakenings)
          || args.nightAwakenings < 0
          || args.nightAwakenings > MAX_SLEEP_NIGHT_AWAKENINGS)
      ) {
        return { ok: false, error: `nightAwakenings 必须为 0..${MAX_SLEEP_NIGHT_AWAKENINGS} 之间的数字或 null` };
      }
      if (
        args.tags !== undefined
        && (!Array.isArray(args.tags) || !args.tags.every((tag) => typeof tag === 'string'))
      ) {
        return { ok: false, error: 'tags 必须为字符串数组' };
      }
      const rawMemo = args.memo !== undefined ? args.memo : args.note;
      const clearMemo =
        rawMemo === null || (typeof rawMemo === 'string' && rawMemo.trim() === '');
      if (rawMemo !== undefined && rawMemo !== null && typeof rawMemo !== 'string') {
        return { ok: false, error: 'memo/note 必须为字符串或 null' };
      }
      if (typeof rawMemo === 'string' && Array.from(rawMemo.trim()).length > MAX_SLEEP_MEMO_CHARS) {
        return { ok: false, error: `memo/note 不能超过 ${MAX_SLEEP_MEMO_CHARS} 个字符` };
      }
      const naps: Array<Omit<SleepNapSession, 'id'>> = [];
      if (args.naps !== undefined) {
        if (!Array.isArray(args.naps)) {
          return { ok: false, error: 'naps 必须为数组' };
        }
        if (args.naps.length > MAX_SLEEP_NAPS) {
          return { ok: false, error: `单日午睡记录最多支持 ${MAX_SLEEP_NAPS} 段` };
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
          const startMin = clockToMinutes(napStart);
          const endMin = clockToMinutes(napEnd);
          if (endMin <= startMin) {
            return { ok: false, error: 'naps 条目的 endTime 必须晚于 startTime' };
          }
          const spanMinutes = endMin - startMin;
          const napDuration = nap.duration !== undefined && nap.duration !== null
            ? Number(nap.duration)
            : spanMinutes;
          if (!Number.isFinite(napDuration) || napDuration <= 0 || napDuration > 360 || napDuration > spanMinutes) {
            return { ok: false, error: 'naps 单次午睡时长须在 1 到 360 分钟之间且不能超过起止时间跨度' };
          }
          if (nap.note !== undefined && nap.note !== null && typeof nap.note !== 'string') {
            return { ok: false, error: 'naps 条目的 note 必须为字符串' };
          }
          if (typeof nap.note === 'string' && Array.from(nap.note.trim()).length > MAX_SLEEP_MEMO_CHARS) {
            return { ok: false, error: `naps 条目的 note 不能超过 ${MAX_SLEEP_MEMO_CHARS} 个字符` };
          }
          const sanitizedNapNote = sanitizeSleepMemo(nap.note, MAX_SLEEP_MEMO_CHARS);
          naps.push({
            startTime: napStart,
            endTime: napEnd,
            duration: Math.round(napDuration),
            ...(sanitizedNapNote ? { note: sanitizedNapNote } : {}),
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
          ...(clearMemo ? { clearMemo: true } : {}),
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
      const sleepList = snapshot.sleepRecords ?? [];
      const existingIdx = findPreferredSleepIndexByDate(sleepList, date);
      const existing = existingIdx >= 0 ? sleepList[existingIdx] : undefined;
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
        const isShortClockFollowUpReply = new RegExp(
          `^(?:大概|差不多|约|好像|是|应该是)?\\s*(?:今早|早上|清晨|上午|凌晨)?\\s*${clockPattern}\\s*(?:左右|上下|吧|哦|哈|呀|起|醒|起床)?[。！!？?]*$`,
          'u',
        ).test(userText);
        const isChangingOrCreatingWakeTime =
          !existing
          || !existing.wakeTime
          || (args.wakeTime !== undefined && args.wakeTime !== existing.wakeTime);
        if (
          isChangingOrCreatingWakeTime
          && !isApprovedResume
          && userText
          && mentionsPartialSleepState
          && !hasExplicitWakeClock
          && !isShortClockFollowUpReply
        ) {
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
      const existingHasMainSleep = Boolean(existing?.bedTime && existing?.wakeTime);
      const isCompletingNapOnlyWithNightSleep = Boolean(existing && !existingHasMainSleep && bedTime && wakeTime);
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
      if (
        hasMainSleepWindow
        && typeof args.sleepLatencyMinutes === 'number'
        && args.sleepLatencyMinutes >= duration
      ) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'invalid_args',
            `入睡耗时（${args.sleepLatencyMinutes} 分钟）必须小于总睡眠时长（${duration} 分钟）`,
            true,
          ),
        };
      }
      const napTotalMinutes = Array.isArray(args.naps)
        ? (args.naps as Array<Omit<SleepNapSession, 'id'>>).reduce((sum, nap) => sum + nap.duration, 0)
        : (existing?.naps ?? []).reduce((sum, nap) => sum + nap.duration, 0);
      const percentageScoreMatch = typeof args.memo === 'string'
        ? args.memo.match(/原睡眠评分 (\d+)\/100（已换算为 ([1-5]) 星）/u)
        : null;
      const percentageSummarySuffix = percentageScoreMatch
        ? `，原评分 ${percentageScoreMatch[1]}/100 已换算为 ${percentageScoreMatch[2]} 星`
        : '';

      const isAppendingFirstNapsOnly = Boolean(
        existing
        && isMetadataOnlyUpdate
        && hasProvidedNaps
        && (existing.naps ?? []).length === 0,
      );
      const isReplacingNapsOnly = Boolean(
        existing
        && isMetadataOnlyUpdate
        && hasProvidedNaps
        && (existing.naps ?? []).length > 0,
      );
      const isNonDestructiveEnrichment = isCompletingNapOnlyWithNightSleep || isAppendingFirstNapsOnly;

      return {
        ok: true,
        plan: {
          versionRefs: [
            existing
              ? { collection: 'sleepRecords', entityId: existing.id, date }
              : { collection: 'sleepRecords', entityId: date, date },
          ],
          targetCount: 1,
          overwritesExisting: Boolean(existing) && !isNonDestructiveEnrichment,
          label: isAppendingFirstNapsOnly
            ? '补充午睡记录'
            : isReplacingNapsOnly
              ? '更新午睡记录'
              : isMetadataOnlyUpdate
                ? '更新睡眠信息'
                : existing && !isCompletingNapOnlyWithNightSleep
                  ? '覆盖睡眠记录'
                  : (isNapOnlyCreate ? '记录午睡' : '记录睡眠'),
          summary: isAppendingFirstNapsOnly
            ? `为 ${date} 补充午睡记录（共 ${napTotalMinutes} 分钟，保留原夜间睡眠 ${bedTime} - ${wakeTime}${percentageSummarySuffix}）`
            : isReplacingNapsOnly
              ? `更新 ${date} 午睡记录（共 ${napTotalMinutes} 分钟，保留原夜间睡眠 ${bedTime} - ${wakeTime}${percentageSummarySuffix}）`
              : isMetadataOnlyUpdate
                ? `更新 ${date} 睡眠信息（保留原时段 ${bedTime} - ${wakeTime}${percentageSummarySuffix}）`
                : hasMainSleepWindow
                  ? (existing
                      ? `覆盖 ${date} 已有睡眠记录（${bedTime} - ${wakeTime}，${duration} 分钟${percentageSummarySuffix}）`
                      : `记录 ${date} 睡眠（${bedTime} - ${wakeTime}，${duration} 分钟${percentageSummarySuffix}）`)
                  : (existing
                      ? `更新 ${date} 午睡记录（共 ${napTotalMinutes} 分钟${percentageSummarySuffix}）`
                      : `记录 ${date} 午睡（共 ${napTotalMinutes} 分钟${percentageSummarySuffix}）`),
          mutate: (draft, writeNowIso, makeId) => {
            const list = draft.sleepRecords ?? [];
            const idx = findPreferredSleepIndexByDate(list, date);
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
                    && args.clearMemo !== true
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

            const sanitizedResolvedMemo = sanitizeSleepMemo(resolvedMemo, MAX_SLEEP_MEMO_CHARS);
            const record: SleepRecord = {
              id: prev?.id ?? makeId(),
              date,
              bedTime,
              wakeTime,
              duration,
              quality: (args.quality as SleepQuality | undefined) ?? prev?.quality ?? 3,
              tags: (args.tags as string[] | undefined) ?? prev?.tags ?? [],
              ...(sanitizedResolvedMemo ? { memo: sanitizedResolvedMemo } : {}),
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
              // LM-076: AI/MCP 创建或修改睡眠记录统一标记为 manual，防止后续重导 CSV 静默覆盖。
              source: 'manual',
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
    acceptedArgAliases: ['id'],
    parameters: buildObjectSchema([], {
      recordId: { type: 'string' },
      date: { type: 'string' },
    }),
    validateArgs: (args) => {
      const rawId = args.recordId ?? args.id;
      const hasId = isNonEmptyString(rawId);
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
          ...(hasId ? { recordId: (rawId as string).trim() } : {}),
          ...(hasDate ? { date: (args.date as string).trim() } : {}),
        },
      };
    },
    resolveTarget: (args, snapshot) => {
      const records = snapshot.sleepRecords ?? [];
      let target: SleepRecord | undefined;
      if (args.recordId) {
        target = records.find((r) => r.id === args.recordId && !r.deletedAt);
      } else if (typeof args.date === 'string') {
        const idx = findPreferredSleepIndexByDate(records, args.date);
        target = idx >= 0 ? records[idx] : undefined;
      }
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
    description: '批量保存多条睡眠记录（每条按醒来日期归属，昨夜睡眠记在今天；支持单条别名 bedtime/waketime/note；不修改午睡 naps，午睡请用 sleep.upsert）',
    label: '批量保存睡眠记录',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema(['records'], {
      records: {
        type: 'array',
        items: buildObjectSchema(['date', 'bedTime', 'wakeTime'], {
          date: { type: 'string', description: '按醒来日期归属（YYYY-MM-DD，昨夜睡眠记在今天）' },
          bedTime: { type: 'string', description: '入睡时间 HH:MM（兼容别名 bedtime）' },
          wakeTime: { type: 'string', description: '起床时间 HH:MM（兼容别名 waketime）' },
          quality: { type: ['number', 'null'], description: '1-5 星制（支持 11-100 百分制自动换算）' },
          tags: { type: 'array', items: { type: 'string' } },
          memo: { type: ['string', 'null'], description: '备注（兼容别名 note，传 null 清空）' },
          sleepLatencyMinutes: { type: ['number', 'null'] },
          nightAwakenings: { type: ['number', 'null'] },
          wakeEnergy: { type: ['number', 'null'] },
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
        memo?: string | null;
        sleepLatencyMinutes?: number | null;
        nightAwakenings?: number | null;
        wakeEnergy?: 1 | 2 | 3 | 4 | 5 | null;
      }> = [];
      const seenDates = new Set<string>();
      for (const item of args.records) {
        if (!isPlainRecord(item) || !isValidIsoDate(item.date)) {
          return { ok: false, error: '每条睡眠记录必须包含有效 date (YYYY-MM-DD)、bedTime 与 wakeTime (HH:mm)' };
        }
        const bedTime = normalizeClockTime(item.bedTime ?? item.bedtime);
        const wakeTime = normalizeClockTime(item.wakeTime ?? item.waketime);
        if (!bedTime || !wakeTime) {
          return { ok: false, error: '每条睡眠记录必须包含有效 date (YYYY-MM-DD)、bedTime 与 wakeTime (HH:mm)' };
        }
        const trimmedDate = item.date.trim();
        if (seenDates.has(trimmedDate)) {
          return { ok: false, error: `同一批次内存在重复日期的睡眠记录：${trimmedDate}` };
        }
        seenDates.add(trimmedDate);
        if (bedTime === wakeTime) {
          return { ok: false, error: '每条睡眠记录的 bedTime 与 wakeTime 不能相同' };
        }
        let quality: SleepQuality | undefined;
        let percentageScoreNote: string | undefined;
        if (item.quality !== undefined && item.quality !== null) {
          if (typeof item.quality !== 'number' || !Number.isFinite(item.quality)) {
            return { ok: false, error: '睡眠质量必须是 1 到 5 之间的有效数字（或 11–100 百分制评分）' };
          }
          const qRes = normalizeSleepQualityInput(item.quality);
          quality = qRes.quality;
          if (qRes.originalPercentageScore !== undefined) {
            percentageScoreNote = `原睡眠评分 ${qRes.originalPercentageScore}/100（已换算为 ${qRes.quality} 星）`;
          }
        }
        if (
          item.tags !== undefined
          && (!Array.isArray(item.tags) || !item.tags.every((tag) => typeof tag === 'string'))
        ) {
          return { ok: false, error: 'tags 必须为字符串数组' };
        }
        const tags = Array.isArray(item.tags)
          ? item.tags.map((t) => t.trim()).filter(Boolean)
          : undefined;
        const rawMemo = item.memo !== undefined ? item.memo : item.note;
        if (rawMemo !== undefined && rawMemo !== null && typeof rawMemo !== 'string') {
          return { ok: false, error: 'memo/note 必须为字符串或 null' };
        }
        if (typeof rawMemo === 'string' && Array.from(rawMemo.trim()).length > MAX_SLEEP_MEMO_CHARS) {
          return { ok: false, error: `memo/note 不能超过 ${MAX_SLEEP_MEMO_CHARS} 个字符` };
        }
        const normalizedMemo: string | null | undefined = (() => {
          if (rawMemo === undefined) return percentageScoreNote;
          if (rawMemo === null || rawMemo.trim() === '') {
            return percentageScoreNote ?? null;
          }
          const trimmed = sanitizeSleepMemo(rawMemo, MAX_SLEEP_MEMO_CHARS);
          if (!trimmed) {
            return percentageScoreNote ?? null;
          }
          return percentageScoreNote && !trimmed.includes(percentageScoreNote)
            ? sanitizeSleepMemo(`${trimmed}；${percentageScoreNote}`, MAX_SLEEP_MEMO_CHARS) ?? trimmed
            : trimmed;
        })();
        if (typeof normalizedMemo === 'string' && containsSensitiveCredential(normalizedMemo).matched) {
          return { ok: false, error: '睡眠备注包含敏感凭证，已拒绝写入' };
        }
        if (
          item.sleepLatencyMinutes !== undefined
          && item.sleepLatencyMinutes !== null
          && (
            typeof item.sleepLatencyMinutes !== 'number'
            || !Number.isFinite(item.sleepLatencyMinutes)
            || item.sleepLatencyMinutes < 0
            || item.sleepLatencyMinutes > MAX_SLEEP_LATENCY_MINUTES
          )
        ) {
          return { ok: false, error: `sleepLatencyMinutes 必须为 0..${MAX_SLEEP_LATENCY_MINUTES} 分钟之间的数字或 null` };
        }
        if (
          item.sleepLatencyMinutes !== undefined
          && item.sleepLatencyMinutes !== null
          && item.sleepLatencyMinutes >= computeClockDurationMinutes(bedTime, wakeTime)
        ) {
          return { ok: false, error: `${trimmedDate} 的入睡耗时必须小于总睡眠时长` };
        }
        if (
          item.nightAwakenings !== undefined
          && item.nightAwakenings !== null
          && (
            typeof item.nightAwakenings !== 'number'
            || !Number.isFinite(item.nightAwakenings)
            || item.nightAwakenings < 0
            || item.nightAwakenings > MAX_SLEEP_NIGHT_AWAKENINGS
          )
        ) {
          return { ok: false, error: `nightAwakenings 必须为 0..${MAX_SLEEP_NIGHT_AWAKENINGS} 之间的数字或 null` };
        }
        if (
          item.wakeEnergy !== undefined
          && item.wakeEnergy !== null
          && (typeof item.wakeEnergy !== 'number' || !Number.isFinite(item.wakeEnergy))
        ) {
          return { ok: false, error: 'wakeEnergy 必须为有效数字或 null' };
        }
        normalizedRecords.push({
          date: item.date.trim(),
          bedTime,
          wakeTime,
          ...(quality !== undefined ? { quality } : {}),
          ...(tags !== undefined ? { tags } : {}),
          ...(normalizedMemo !== undefined ? { memo: normalizedMemo } : {}),
          ...(item.sleepLatencyMinutes !== undefined
            ? { sleepLatencyMinutes: item.sleepLatencyMinutes === null ? null : Math.round(item.sleepLatencyMinutes) }
            : {}),
          ...(item.nightAwakenings !== undefined
            ? { nightAwakenings: item.nightAwakenings === null ? null : Math.round(item.nightAwakenings) }
            : {}),
          ...(item.wakeEnergy !== undefined
            ? { wakeEnergy: item.wakeEnergy === null ? null : (clampIntRange(item.wakeEnergy, 1, 5) as 1 | 2 | 3 | 4 | 5) }
            : {}),
        });
      }
      return { ok: true, normalized: { records: normalizedRecords } };
    },
    prepare: (args, snapshot, ctx) => {
      const userText = (ctx.userInput ?? '').trim();
      const isApprovedResume = Boolean(ctx.approvedToolCallIds?.has(ctx.currentToolCallId ?? ''));
      const mentionsFuzzyDuration =
        /(?:睡了|都睡|大概睡|每天睡).{0,10}(?:[一二三四五六七八九十两半\d]+(?:\.\d+)?)\s*(?:个?多?小?时|个?多?钟头?)/u.test(userText);
      const hasAnyClock =
        /(?:[01]?\d|2[0-3])[:：][0-5]\d/u.test(userText)
        || /(?:[零一二三四五六七八九十两\d]+)\s*点(?:\s*(?:半|\d{1,2}\s*分?))?/u.test(userText);
      if (!isApprovedResume && userText && mentionsFuzzyDuration && !hasAnyClock) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'invalid_args',
            '用户只说了大致睡眠时长，未提供具体的入睡与起床时刻。严禁自行推算或编造时刻，请先确认每天大概几点睡、几点起后再批量记录。',
            false,
          ),
        };
      }
      const items = args.records as Array<{
        date: string;
        bedTime: string;
        wakeTime: string;
        quality?: SleepQuality;
        tags?: string[];
        memo?: string | null;
        sleepLatencyMinutes?: number | null;
        nightAwakenings?: number | null;
        wakeEnergy?: 1 | 2 | 3 | 4 | 5 | null;
      }>;
      const snapshotSleepRecords = snapshot.sleepRecords ?? [];
      const versionRefs: ExpectedVersionRef[] = [];
      let hasExistingOverwrite = false;
      for (const item of items) {
        const hitIdx = findPreferredSleepIndexByDate(snapshotSleepRecords, item.date);
        const hit = hitIdx >= 0 ? snapshotSleepRecords[hitIdx] : undefined;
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
              const idx = findPreferredSleepIndexByDate(list, item.date);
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
                ...(item.memo !== undefined
                  ? (typeof item.memo === 'string' && item.memo ? { memo: item.memo } : {})
                  : prev?.memo !== undefined
                    ? { memo: prev.memo }
                    : {}),
                ...(item.sleepLatencyMinutes !== undefined
                  ? (typeof item.sleepLatencyMinutes === 'number' ? { sleepLatencyMinutes: item.sleepLatencyMinutes } : {})
                  : prev?.sleepLatencyMinutes !== undefined
                    ? { sleepLatencyMinutes: prev.sleepLatencyMinutes }
                    : {}),
                ...(item.nightAwakenings !== undefined
                  ? (typeof item.nightAwakenings === 'number' ? { nightAwakenings: item.nightAwakenings } : {})
                  : prev?.nightAwakenings !== undefined
                    ? { nightAwakenings: prev.nightAwakenings }
                    : {}),
                ...(item.wakeEnergy !== undefined
                  ? (typeof item.wakeEnergy === 'number' ? { wakeEnergy: item.wakeEnergy } : {})
                  : prev?.wakeEnergy !== undefined
                    ? { wakeEnergy: prev.wakeEnergy }
                    : {}),
                ...(prev?.naps ? { naps: prev.naps } : {}),
                // LM-076: AI/MCP 批量保存睡眠记录同样提升为 manual，防止重导 CSV 覆写。
                source: 'manual',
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
