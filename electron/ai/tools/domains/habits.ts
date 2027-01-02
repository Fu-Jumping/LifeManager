import { MIN_HABIT_GOAL } from '../../../../src/commands/habits';
import type { DBData, Habit, HabitRecord } from '../../../../src/types';
import { normalizeDayStartHour } from '../../../../src/utils/logicalDate';
import { MAX_SAFE_PROGRESS_VALUE } from '../../../../src/utils/progressTime';
import { containsSensitiveCredential } from '../../memory/memoryGuards';
import { resolveLogicalTodayDate } from '../readTools';
import {
  blockedOutcome,
  buildObjectSchema,
  isFiniteNumber,
  isNonEmptyString,
  isValidIsoDate,
  normalizeHabitFrequency,
  resolveDefaultDate,
  VALID_HABIT_FREQUENCIES,
  VALID_HABIT_TIMES,
  VALID_HABIT_TYPES,
} from '../sharedToolUtils';
import type { AgentRegisteredTool } from '../toolContract';
import type { DbWriteToolFactory } from '../toolMiddleware';
import { serializeTypedUndoToken } from '../undoTypes';

export const createHabitWriteTools = (
  factory: DbWriteToolFactory,
): AgentRegisteredTool[] => {
  const { buildWriteTool, defineSoftDeleteTool } = factory;

  const habitCreateTool = buildWriteTool({
    name: 'habit.create',
    description: '新建习惯',
    label: '新建习惯',
    defaultRiskTier: 'tier_a',
    acceptedArgAliases: ['name', 'target'],
    parameters: buildObjectSchema(['title'], {
      title: { type: 'string' },
      type: { type: 'string', enum: [...VALID_HABIT_TYPES] },
      goal: { type: 'number' },
      unit: { type: 'string' },
      timeOfDay: { type: 'string', enum: [...VALID_HABIT_TIMES] },
      frequency: {
        type: 'object',
        description: '{ type: "daily"|"weekly"|"monthly"|"custom", days?: number[](周几 1-7), interval?: number }',
      },
      icon: { type: 'string' },
      color: { type: 'string' },
      startDate: { type: 'string', description: '习惯开始日期（YYYY-MM-DD，默认当天逻辑日期）' },
    }),
    validateArgs: (args) => {
      const rawTitle = args.title ?? args.name;
      if (!isNonEmptyString(rawTitle)) {
        return { ok: false, error: 'habit.create 缺少有效 title' };
      }
      if (
        args.type !== undefined
        && (typeof args.type !== 'string' || !(VALID_HABIT_TYPES as readonly string[]).includes(args.type))
      ) {
        return { ok: false, error: 'habit.create type 无效' };
      }
      const rawGoal = args.goal !== undefined ? args.goal : args.target;
      if (
        rawGoal !== undefined
        && (
          typeof rawGoal !== 'number'
          || !Number.isFinite(rawGoal)
          || rawGoal < MIN_HABIT_GOAL
          || rawGoal > MAX_SAFE_PROGRESS_VALUE
        )
      ) {
        return { ok: false, error: `habit.create goal 必须为 ${MIN_HABIT_GOAL}..${MAX_SAFE_PROGRESS_VALUE} 之间的正数` };
      }
      if (args.unit !== undefined && !isNonEmptyString(args.unit)) {
        return { ok: false, error: 'habit.create unit 必须为非空字符串' };
      }
      if (
        args.timeOfDay !== undefined
        && (typeof args.timeOfDay !== 'string'
          || !(VALID_HABIT_TIMES as readonly string[]).includes(args.timeOfDay))
      ) {
        return { ok: false, error: 'habit.create timeOfDay 无效' };
      }
      if (args.startDate !== undefined && !isValidIsoDate(args.startDate)) {
        return { ok: false, error: 'habit.create startDate 必须为 YYYY-MM-DD' };
      }

      let frequency: Habit['frequency'] = { type: 'daily' };
      if (args.frequency !== undefined) {
        const freqRes = normalizeHabitFrequency(args.frequency, 'habit.create');
        if (!freqRes.ok) {
          return freqRes;
        }
        frequency = freqRes.value;
      }

      const requestedGoal = (rawGoal as number | undefined) ?? 1;
      const type = (args.type as Habit['type'] | undefined) ?? (requestedGoal === 1 ? 'boolean' : 'count');
      const goal = type === 'boolean' ? 1 : requestedGoal;
      const defaultUnit = type === 'time' ? '分钟' : '次';

      return {
        ok: true,
        normalized: {
          title: rawTitle.trim(),
          type,
          goal,
          unit: isNonEmptyString(args.unit) ? args.unit.trim() : defaultUnit,
          frequency,
          timeOfDay: (args.timeOfDay as Habit['timeOfDay'] | undefined) ?? 'any',
          ...(isNonEmptyString(args.icon) ? { icon: args.icon.trim() } : {}),
          ...(isNonEmptyString(args.color) ? { color: args.color.trim() } : {}),
          ...(typeof args.startDate === 'string' ? { startDate: args.startDate.trim() } : {}),
        },
      };
    },
    prepare: (args, snapshot, ctx, nowIso) => {
      const title = args.title as string;
      if (containsSensitiveCredential(title).matched) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'permission_denied',
            '检测到疑似明文密码、密钥或敏感凭证，出于安全红线禁止写入习惯。',
            false,
          ),
        };
      }
      const normalizedTitle = title.replace(/\s+/g, ' ').toLocaleLowerCase();
      const duplicate = (snapshot.habits ?? []).find(
        (h) =>
          !h.deletedAt
          && !h.archived
          && h.title.trim().replace(/\s+/g, ' ').toLocaleLowerCase() === normalizedTitle,
      );
      if (duplicate) {
        return {
          ok: false,
          outcome: blockedOutcome('invalid_args', `已存在同名习惯「${duplicate.title}」`, true),
        };
      }

      const defaultStartDate = resolveLogicalTodayDate(
        ctx.nowIso,
        nowIso,
        normalizeDayStartHour(snapshot.settings?.schedule?.dayStartHour),
      );
      const startDate = (args.startDate as string | undefined) ?? defaultStartDate;
      return {
        ok: true,
        plan: {
          versionRefs: [],
          targetCount: 1,
          label: '新建习惯',
          summary: `新建习惯「${title}」`,
          mutate: (draft, writeNowIso, makeId) => {
            const habit: Habit = {
              id: makeId(),
              title,
              type: args.type as Habit['type'],
              goal: args.goal as number,
              unit: args.unit as string,
              frequency: args.frequency as Habit['frequency'],
              timeOfDay: args.timeOfDay as Habit['timeOfDay'],
              startDate,
              ...(args.icon ? { icon: args.icon as string } : {}),
              ...(args.color ? { color: args.color as string } : {}),
              archived: false,
              createdAt: writeNowIso,
              updatedAt: writeNowIso,
              deletedAt: null,
            };
            draft.habits = [...(draft.habits ?? []), habit];
            return {
              changedKeys: ['habits'],
              data: { habit },
              summary: `已创建习惯「${habit.title}」`,
              undoToken: serializeTypedUndoToken({
                kind: 'create-rollback',
                domain: 'habits',
                entityId: habit.id,
              }),
              mutatedCollections: ['habits'],
            };
          },
        },
      };
    },
  });

  const habitUpdateTool = buildWriteTool({
    name: 'habit.update',
    description: '修改习惯设置或归档状态',
    label: '更新习惯设置',
    defaultRiskTier: 'tier_a',
    acceptedArgAliases: ['target', 'id'],
    parameters: buildObjectSchema(['habitId'], {
      habitId: { type: 'string' },
      title: { type: 'string' },
      type: { type: 'string', enum: [...VALID_HABIT_TYPES] },
      goal: { type: 'number' },
      unit: { type: 'string' },
      frequency: {
        type: 'object',
        required: ['type'],
        properties: {
          type: { type: 'string', enum: [...VALID_HABIT_FREQUENCIES] },
          days: { type: 'array', items: { type: 'number' } },
          interval: { type: 'number' },
        },
      },
      timeOfDay: { type: 'string', enum: [...VALID_HABIT_TIMES] },
      icon: { type: 'string' },
      color: { type: 'string' },
      startDate: { type: 'string', description: '习惯开始日期（YYYY-MM-DD）' },
      archived: { type: 'boolean' },
    }),
    validateArgs: (args) => {
      const rawHabitId = args.habitId ?? args.id;
      if (!isNonEmptyString(rawHabitId)) {
        return { ok: false, error: 'habit.update 缺少有效 habitId' };
      }
      const goalValue = args.goal !== undefined ? args.goal : args.target;
      const hasPatch =
        args.title !== undefined
        || args.type !== undefined
        || goalValue !== undefined
        || args.unit !== undefined
        || args.frequency !== undefined
        || args.timeOfDay !== undefined
        || args.icon !== undefined
        || args.color !== undefined
        || args.startDate !== undefined
        || args.archived !== undefined;
      if (!hasPatch) {
        return { ok: false, error: 'habit.update 至少需要提供一个修改字段' };
      }
      if (args.title !== undefined && !isNonEmptyString(args.title)) {
        return { ok: false, error: 'title 必须是非空字符串' };
      }
      if (
        args.type !== undefined
        && (typeof args.type !== 'string' || !(VALID_HABIT_TYPES as readonly string[]).includes(args.type))
      ) {
        return { ok: false, error: 'habit.update type 仅支持 boolean / count / time' };
      }
      if (
        goalValue !== undefined
        && (!isFiniteNumber(goalValue) || goalValue < MIN_HABIT_GOAL || goalValue > MAX_SAFE_PROGRESS_VALUE)
      ) {
        return { ok: false, error: `goal 必须是 ${MIN_HABIT_GOAL}..${MAX_SAFE_PROGRESS_VALUE} 之间的正数` };
      }
      if (args.unit !== undefined && !isNonEmptyString(args.unit)) {
        return { ok: false, error: 'unit 必须是非空字符串' };
      }
      if (
        args.timeOfDay !== undefined
        && (typeof args.timeOfDay !== 'string' || !(VALID_HABIT_TIMES as readonly string[]).includes(args.timeOfDay))
      ) {
        return { ok: false, error: 'timeOfDay 仅支持 morning / afternoon / evening / any' };
      }
      if (args.icon !== undefined && typeof args.icon !== 'string') {
        return { ok: false, error: 'icon 必须是字符串' };
      }
      if (args.color !== undefined && typeof args.color !== 'string') {
        return { ok: false, error: 'color 必须是字符串' };
      }
      if (args.startDate !== undefined && !isValidIsoDate(args.startDate)) {
        return { ok: false, error: 'habit.update startDate 必须为 YYYY-MM-DD' };
      }
      if (args.archived !== undefined && typeof args.archived !== 'boolean') {
        return { ok: false, error: 'archived 必须是布尔值' };
      }
      let normalizedFrequency: Habit['frequency'] | undefined;
      if (args.frequency !== undefined) {
        const freqRes = normalizeHabitFrequency(args.frequency, 'habit.update');
        if (!freqRes.ok) {
          return freqRes;
        }
        normalizedFrequency = freqRes.value;
      }
      return {
        ok: true,
        normalized: {
          habitId: rawHabitId.trim(),
          ...(typeof args.title === 'string' ? { title: args.title.trim() } : {}),
          ...(args.type !== undefined ? { type: args.type } : {}),
          ...(goalValue !== undefined ? { goal: goalValue } : {}),
          ...(typeof args.unit === 'string' ? { unit: args.unit.trim() } : {}),
          ...(normalizedFrequency ? { frequency: normalizedFrequency } : {}),
          ...(args.timeOfDay !== undefined ? { timeOfDay: args.timeOfDay } : {}),
          ...(typeof args.icon === 'string' ? { icon: args.icon.trim() } : {}),
          ...(typeof args.color === 'string' ? { color: args.color.trim() } : {}),
          ...(typeof args.startDate === 'string' ? { startDate: args.startDate.trim() } : {}),
          ...(typeof args.archived === 'boolean' ? { archived: args.archived } : {}),
        },
      };
    },
    prepare: (args, snapshot, ctx, nowIso) => {
      const habitId = args.habitId as string;
      const target = (snapshot.habits ?? []).find((h) => h.id === habitId && (!h.deletedAt || h.archived));
      if (!target) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', `未找到习惯：${habitId}`, true),
        };
      }
      const nextTitle = typeof args.title === 'string' ? args.title.trim() : target.title;
      const willBeActive = args.archived === false || (args.archived === undefined && !target.archived && !target.deletedAt);
      if (willBeActive) {
        const normTitle = nextTitle.replace(/\s+/g, ' ').toLocaleLowerCase();
        const conflict = (snapshot.habits ?? []).find(
          (h) =>
            h.id !== target.id
            && !h.deletedAt
            && !h.archived
            && h.title.trim().replace(/\s+/g, ' ').toLocaleLowerCase() === normTitle,
        );
        if (conflict) {
          return {
            ok: false,
            outcome: blockedOutcome('invalid_args', `已存在同名启用习惯「${conflict.title}」`, true),
          };
        }
      }
      const logicalToday = resolveLogicalTodayDate(
        ctx.nowIso,
        nowIso,
        snapshot.settings?.schedule?.dayStartHour,
      );
      const updateVersionRefs: Array<{ collection: 'habits' | 'habitRecords'; entityId: string }> = [
        { collection: 'habits', entityId: target.id },
      ];
      if (args.goal !== undefined || args.type !== undefined) {
        for (const rec of snapshot.habitRecords ?? []) {
          if (!rec.deletedAt && rec.habitId === target.id && rec.date === logicalToday) {
            updateVersionRefs.push({ collection: 'habitRecords', entityId: rec.id });
          }
        }
      }
      return {
        ok: true,
        plan: {
          versionRefs: updateVersionRefs,
          targetCount: 1,
          label: '更新习惯',
          summary: `更新习惯「${target.title}」的设置`,
          mutate: (draft, writeNowIso) => {
            const list = draft.habits ?? [];
            const idx = list.findIndex((h) => h.id === target.id);
            if (idx < 0) {
              return {
                changedKeys: [],
                data: { missing: true, habitId: target.id },
                summary: `习惯已不存在：${target.id}`,
                mutatedCollections: [],
              };
            }
            const prev = list[idx];
            const nextType = (args.type as Habit['type'] | undefined) ?? prev.type;
            const rawNextGoal = typeof args.goal === 'number' && args.goal > 0 ? args.goal : prev.goal;
            const nextGoal = nextType === 'boolean' ? 1 : rawNextGoal;
            const updated: Habit = {
              ...prev,
              ...(typeof args.title === 'string' ? { title: args.title.trim() } : {}),
              type: nextType,
              goal: nextGoal,
              ...(typeof args.unit === 'string' ? { unit: args.unit.trim() } : {}),
              ...(args.frequency !== undefined ? { frequency: args.frequency as Habit['frequency'] } : {}),
              ...(args.timeOfDay !== undefined ? { timeOfDay: args.timeOfDay as Habit['timeOfDay'] } : {}),
              ...(typeof args.icon === 'string' ? { icon: args.icon.trim() } : {}),
              ...(typeof args.color === 'string' ? { color: args.color.trim() } : {}),
              ...(typeof args.startDate === 'string' ? { startDate: args.startDate.trim() } : {}),
              ...(typeof args.archived === 'boolean' ? { archived: args.archived } : {}),
              ...(args.archived === true ? { deletedAt: writeNowIso } : {}),
              ...(args.archived === false ? { deletedAt: null } : {}),
              updatedAt: writeNowIso,
            };
            draft.habits = list.map((h, i) => (i === idx ? updated : h));

            const changedKeys: Array<keyof DBData> = ['habits'];
            const previousHabitRecords: HabitRecord[] = [];
            if (prev.goal !== updated.goal || prev.type !== updated.type) {
              const existingRecords = draft.habitRecords ?? [];
              let recordsChanged = false;
              const nextRecords = existingRecords.map((rec) => {
                if (rec.deletedAt || rec.habitId !== updated.id || rec.date !== logicalToday) {
                  return rec;
                }
                const nextCompleted = rec.value >= updated.goal;
                if (nextCompleted === rec.completed) {
                  return rec;
                }
                recordsChanged = true;
                previousHabitRecords.push(structuredClone(rec));
                return {
                  ...rec,
                  completed: nextCompleted,
                  updatedAt: writeNowIso,
                };
              });
              if (recordsChanged) {
                draft.habitRecords = nextRecords;
                changedKeys.push('habitRecords');
              }
            }

            return {
              changedKeys,
              data: { habit: updated },
              summary: `已更新习惯「${updated.title}」`,
              undoToken: serializeTypedUndoToken({
                kind: 'snapshot-restore',
                domain: 'habits',
                previousSnapshot: prev,
                ...(previousHabitRecords.length > 0 ? { previousHabitRecords } : {}),
              }),
              mutatedCollections: changedKeys,
            };
          },
        },
      };
    },
  });

  const habitCheckInTool = buildWriteTool({
    name: 'habit.checkIn',
    description: '习惯打卡（mode="set" 或 "increment" 累加，未传 note 保留原备注）',
    label: '习惯打卡',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema(['habitId'], {
      habitId: { type: 'string' },
      date: { type: 'string' },
      value: { type: 'number' },
      mode: { type: 'string', enum: ['set', 'increment'] },
      note: { type: ['string', 'null'] },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.habitId)) {
        return { ok: false, error: 'habit.checkIn 缺少有效 habitId' };
      }
      if (args.date !== undefined && !isValidIsoDate(args.date)) {
        return { ok: false, error: 'habit.checkIn date 必须为 YYYY-MM-DD' };
      }
      if (
        args.value !== undefined
        && (
          typeof args.value !== 'number'
          || !Number.isFinite(args.value)
          || args.value < 0
          || args.value > MAX_SAFE_PROGRESS_VALUE
        )
      ) {
        return { ok: false, error: `habit.checkIn value 必须为 0..${MAX_SAFE_PROGRESS_VALUE} 之间的非负数字` };
      }
      if (args.mode !== undefined && args.mode !== 'set' && args.mode !== 'increment') {
        return { ok: false, error: 'habit.checkIn mode 仅支持 set 或 increment' };
      }
      if (args.note !== undefined && args.note !== null && typeof args.note !== 'string') {
        return { ok: false, error: 'habit.checkIn note 必须为字符串或 null' };
      }

      return {
        ok: true,
        normalized: {
          habitId: args.habitId.trim(),
          ...(typeof args.date === 'string' ? { date: args.date.trim() } : {}),
          value: args.value ?? 1,
          ...(args.mode !== undefined ? { mode: args.mode } : {}),
          ...(args.note !== undefined
            ? { note: args.note === null || (typeof args.note === 'string' && args.note.trim() === '') ? null : (args.note as string).trim() }
            : {}),
        },
      };
    },
    prepare: (args, snapshot, ctx, nowIso) => {
      const habitId = args.habitId as string;
      const dayStartHour = normalizeDayStartHour(snapshot.settings?.schedule?.dayStartHour);
      const logicalToday = resolveLogicalTodayDate(ctx.nowIso, nowIso, dayStartHour);
      const defaultDate = resolveDefaultDate(ctx, nowIso, dayStartHour);
      const date = (args.date as string | undefined) ?? defaultDate;
      if (date > logicalToday) {
        return {
          ok: false,
          outcome: blockedOutcome('invalid_args', `不能提前为未来日期（${date}）打卡习惯`, true),
        };
      }
      const inputValue = args.value as number;
      const mode = (args.mode as 'set' | 'increment' | undefined) ?? 'set';
      const habit = (snapshot.habits ?? []).find(
        (h) => h.id === habitId && !h.deletedAt && !h.archived,
      );
      if (!habit) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', `未找到可用习惯：${habitId}`, true),
        };
      }

      const existingRecordForDate = (snapshot.habitRecords ?? []).find(
        (r) => r.habitId === habitId && r.date === date && !r.deletedAt,
      );
      return {
        ok: true,
        plan: {
          versionRefs: existingRecordForDate
            ? [
                { collection: 'habits', entityId: habit.id },
                { collection: 'habitRecords', entityId: existingRecordForDate.id },
              ]
            : [{ collection: 'habits', entityId: habit.id }],
          targetCount: 1,
          label: '习惯打卡',
          summary: mode === 'increment'
            ? `为习惯「${habit.title}」追加打卡 +${inputValue}${habit.unit}`
            : `为习惯「${habit.title}」打卡 ${inputValue}${habit.unit}`,
          mutate: (draft, writeNowIso, makeId) => {
            const records = draft.habitRecords ?? [];
            const existingIdx = records.findIndex(
              (r) => r.habitId === habitId && r.date === date && !r.deletedAt,
            );
            const fallbackDeletedIdx = existingIdx >= 0
              ? -1
              : records.findIndex((r) => r.habitId === habitId && r.date === date);
            const targetIdx = existingIdx >= 0 ? existingIdx : fallbackDeletedIdx;
            const prev = targetIdx >= 0 ? records[targetIdx] : undefined;
            const activePrev = existingIdx >= 0 ? records[existingIdx] : undefined;
            const rawNextValue = mode === 'increment'
              ? Math.max(0, Math.round(((activePrev?.value ?? 0) + inputValue) * 1_000_000) / 1_000_000)
              : inputValue;
            const nextValue = Math.min(MAX_SAFE_PROGRESS_VALUE, rawNextValue);
            const completed = nextValue >= habit.goal;

            const resolvedNote = args.note !== undefined
              ? (typeof args.note === 'string' && args.note.length > 0 ? args.note : undefined)
              : activePrev?.note;

            const record: HabitRecord = {
              id: prev?.id ?? makeId(),
              habitId,
              date,
              value: nextValue,
              completed,
              ...(resolvedNote !== undefined ? { note: resolvedNote } : {}),
              createdAt: prev && !prev.deletedAt ? prev.createdAt : writeNowIso,
              updatedAt: writeNowIso,
              deletedAt: null,
            };

            draft.habitRecords = targetIdx >= 0
              ? records.map((item, i) => (i === targetIdx ? record : item))
              : [...records, record];

            return {
              changedKeys: ['habitRecords'],
              data: { record, habit },
              summary: `已完成习惯「${habit.title}」${date} 打卡（${nextValue}/${habit.goal} ${habit.unit}）`,
              undoToken: serializeTypedUndoToken(
                prev
                  ? { kind: 'snapshot-restore', domain: 'habitRecords', previousSnapshot: prev }
                  : { kind: 'create-rollback', domain: 'habitRecords', entityId: record.id },
              ),
              mutatedCollections: ['habitRecords'],
            };
          },
        },
      };
    },
  });

  const habitArchiveTool = buildWriteTool({
    name: 'habit.archive',
    description: '归档习惯',
    label: '归档习惯',
    defaultRiskTier: 'tier_b',
    parameters: buildObjectSchema(['habitId'], {
      habitId: { type: 'string' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.habitId)) {
        return { ok: false, error: 'habit.archive 缺少有效 habitId' };
      }
      return { ok: true, normalized: { habitId: args.habitId.trim() } };
    },
    prepare: (args, snapshot) => {
      const habitId = args.habitId as string;
      const target = (snapshot.habits ?? []).find((h) => h.id === habitId && !h.deletedAt && !h.archived);
      if (!target) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', `未找到可归档的习惯：${habitId}`, true),
        };
      }

      return {
        ok: true,
        plan: {
          versionRefs: [{ collection: 'habits', entityId: target.id }],
          targetCount: 1,
          label: '归档习惯',
          summary: `归档习惯「${target.title}」`,
          mutate: (draft, nowIso) => {
            const list = draft.habits ?? [];
            const idx = list.findIndex((item) => item.id === target.id && !item.deletedAt);
            if (idx < 0) {
              return {
                changedKeys: [],
                data: { missing: true, habitId: target.id },
                summary: `习惯已不存在或已归档：${target.title}`,
                mutatedCollections: [],
              };
            }
            const current = list[idx];
            const archivedHabit: Habit = {
              ...current,
              archived: true,
              updatedAt: nowIso,
              deletedAt: nowIso,
            };
            draft.habits = list.map((item, i) => (i === idx ? archivedHabit : item));
            return {
              changedKeys: ['habits'],
              data: { habit: archivedHabit },
              summary: `已归档习惯「${current.title}」`,
              undoToken: serializeTypedUndoToken({
                kind: 'snapshot-restore',
                domain: 'habits',
                previousSnapshot: current,
              }),
              mutatedCollections: ['habits'],
            };
          },
        },
      };
    },
  });

  const habitRecordSoftDeleteTool = defineSoftDeleteTool<'habitRecords', HabitRecord>({
    name: 'habitRecord.soft_delete',
    description: '撤销习惯打卡记录',
    label: '撤销习惯打卡',
    collection: 'habitRecords',
    resultKey: 'record',
    acceptedArgAliases: ['id'],
    parameters: buildObjectSchema([], {
      recordId: { type: 'string' },
      habitId: { type: 'string' },
      date: { type: 'string' },
    }),
    validateArgs: (args) => {
      const rawRecordId = args.recordId ?? args.id;
      if (!isNonEmptyString(rawRecordId) && !isNonEmptyString(args.habitId)) {
        return { ok: false, error: 'habitRecord.soft_delete 需要提供 recordId 或 habitId' };
      }
      if (args.date !== undefined && !isValidIsoDate(args.date)) {
        return { ok: false, error: 'date 必须为 YYYY-MM-DD' };
      }
      return {
        ok: true,
        normalized: {
          ...(isNonEmptyString(rawRecordId) ? { recordId: rawRecordId.trim() } : {}),
          ...(isNonEmptyString(args.habitId) ? { habitId: args.habitId.trim() } : {}),
          ...(typeof args.date === 'string' ? { date: args.date.trim() } : {}),
        },
      };
    },
    resolveTarget: (args, snapshot, ctx, nowIso) => {
      const records = snapshot.habitRecords ?? [];
      const fallbackDate = resolveDefaultDate(ctx, nowIso, snapshot.settings?.schedule?.dayStartHour);
      const target = args.recordId
        ? records.find((r) => r.id === args.recordId && !r.deletedAt)
        : records.find(
            (r) =>
              !r.deletedAt
              && r.habitId === args.habitId
              && r.date === ((args.date as string | undefined) ?? fallbackDate),
          );
      if (!target) {
        return { ok: false, outcome: blockedOutcome('not_found', '未找到可撤销的习惯打卡记录', true) };
      }
      return { ok: true, target };
    },
    buildSummary: (target, snapshot) => {
      const habitTitle = (snapshot.habits ?? []).find((h) => h.id === target.habitId)?.title;
      return habitTitle
        ? `撤销习惯「${habitTitle}」在 ${target.date} 的打卡记录`
        : `撤销 ${target.date} 的习惯打卡记录`;
    },
    buildDoneSummary: (target, draft) => {
      const habitTitle = (draft.habits ?? []).find((h) => h.id === target.habitId)?.title;
      return habitTitle
        ? `已撤销习惯「${habitTitle}」在 ${target.date} 的打卡记录`
        : `已撤销 ${target.date} 的习惯打卡记录`;
    },
  });

  return [
    habitCreateTool,
    habitUpdateTool,
    habitCheckInTool,
    habitArchiveTool,
    habitRecordSoftDeleteTool,
  ];
};
