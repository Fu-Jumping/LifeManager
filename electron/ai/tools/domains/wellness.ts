import {
  addWaterIntakeToRecords,
  MAX_WATER_AMOUNT_ML,
  MAX_WATER_GOAL_ML,
  MIN_WATER_GOAL_ML,
  normalizeDailyWaterRecord,
  restoreWaterIntakeToRecords,
  setWaterGoalOnRecords,
  softDeleteWaterIntakeFromRecords,
} from '../../../../src/commands/waterModel';
import {
  MAX_DIET_CALORIES,
  MAX_DIET_COST,
} from '../../../../src/shared/expandedSyncNormalization';
import { mergeSettingsPatch } from '../../../../src/shared/settings';
import type {
  AppSettingsPatch,
  DailyWater,
  DBData,
  DietFavorite,
  DietFeeling,
  DietRecord,
  FoodSource,
  MealType,
  WaterIntake,
} from '../../../../src/types';
import { formatLocalClockTime } from '../../../../src/utils/logicalDate';
import { containsSensitiveCredential } from '../../memory/memoryGuards';
import {
  blockedOutcome,
  buildObjectSchema,
  clampIntRange,
  isFiniteNumber,
  isNonEmptyString,
  isValidIsoDate,
  normalizeClockTime,
  normalizeFoodSourceTags,
  resolveDefaultDate,
  VALID_DIET_FEELINGS,
  VALID_FOOD_SOURCES,
  VALID_MEAL_TYPES,
} from '../sharedToolUtils';
import type { AgentRegisteredTool } from '../toolContract';
import type { DbWriteToolFactory } from '../toolMiddleware';
import { serializeTypedUndoToken } from '../undoTypes';

export const createWellnessWriteTools = (
  factory: DbWriteToolFactory,
): AgentRegisteredTool[] => {
  const { buildWriteTool, defineSoftDeleteTool } = factory;

  const dietCreateTool = buildWriteTool({
    name: 'diet.create',
    description: '记录饮食',
    label: '记录饮食',
    defaultRiskTier: 'tier_a',
    acceptedArgAliases: ['mealType'],
    parameters: buildObjectSchema(['name'], {
      name: { type: 'string' },
      date: { type: 'string' },
      time: { type: 'string' },
      type: { type: 'string', enum: [...VALID_MEAL_TYPES] },
      tags: { type: 'array', items: { type: 'string', enum: [...VALID_FOOD_SOURCES] } },
      feeling: { type: 'string', enum: [...VALID_DIET_FEELINGS] },
      cost: { type: 'number' },
      calories: { type: 'number' },
      healthScore: { type: 'number' },
      icons: { type: 'array', items: { type: 'string' } },
      allowDuplicate: { type: 'boolean' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.name)) {
        return { ok: false, error: 'diet.create 缺少有效 name' };
      }
      if (args.name.trim().length > 200) {
        return { ok: false, error: 'diet.create name 不能超过 200 个字符' };
      }
      if (args.date !== undefined && !isValidIsoDate(args.date)) {
        return { ok: false, error: 'diet.create date 必须为 YYYY-MM-DD' };
      }
      const time = args.time !== undefined ? normalizeClockTime(args.time) : undefined;
      if (args.time !== undefined && !time) {
        return { ok: false, error: 'diet.create time 必须为有效 HH:MM' };
      }
      const rawType = args.type ?? args.mealType ?? 'snack';
      if (typeof rawType !== 'string' || !(VALID_MEAL_TYPES as readonly string[]).includes(rawType)) {
        return { ok: false, error: 'diet.create type/mealType 必须为 breakfast|lunch|dinner|snack' };
      }
      if (
        args.feeling !== undefined
        && (typeof args.feeling !== 'string' || !(VALID_DIET_FEELINGS as readonly string[]).includes(args.feeling))
      ) {
        return { ok: false, error: 'diet.create feeling 值无效' };
      }
      if (
        args.cost !== undefined
        && (typeof args.cost !== 'number' || !Number.isFinite(args.cost) || args.cost < 0 || args.cost > MAX_DIET_COST)
      ) {
        return { ok: false, error: `diet.create cost 必须为 0..${MAX_DIET_COST} 之间的数字` };
      }
      if (
        args.calories !== undefined
        && (typeof args.calories !== 'number' || !Number.isFinite(args.calories) || args.calories < 0 || Math.round(args.calories) > MAX_DIET_CALORIES)
      ) {
        return { ok: false, error: `diet.create calories 必须为 0..${MAX_DIET_CALORIES} 之间的非负整数` };
      }
      if (
        args.healthScore !== undefined
        && (typeof args.healthScore !== 'number' || !Number.isFinite(args.healthScore))
      ) {
        return { ok: false, error: 'diet.create healthScore 必须为数字' };
      }
      let normalizedTags: FoodSource[] = [];
      if (args.tags !== undefined) {
        const tagRes = normalizeFoodSourceTags(args.tags, 'diet.create');
        if (!tagRes.ok) {
          return { ok: false, error: tagRes.error };
        }
        normalizedTags = tagRes.tags;
      }
      if (
        args.icons !== undefined
        && (!Array.isArray(args.icons) || !args.icons.every((i) => typeof i === 'string'))
      ) {
        return { ok: false, error: 'diet.create icons 必须为字符串数组' };
      }
      if (args.allowDuplicate !== undefined && typeof args.allowDuplicate !== 'boolean') {
        return { ok: false, error: 'diet.create allowDuplicate 必须为布尔值' };
      }

      return {
        ok: true,
        normalized: {
          name: args.name.trim(),
          ...(typeof args.date === 'string' ? { date: args.date.trim() } : {}),
          ...(time ? { time } : {}),
          type: rawType,
          tags: normalizedTags,
          ...(args.feeling ? { feeling: args.feeling } : {}),
          ...(args.cost !== undefined ? { cost: args.cost } : {}),
          ...(args.calories !== undefined ? { calories: Math.round(args.calories as number) } : {}),
          ...(args.healthScore !== undefined
            ? { healthScore: clampIntRange(args.healthScore, 1, 5) }
            : {}),
          ...(Array.isArray(args.icons) && args.icons.length > 0 ? { icons: args.icons } : {}),
          ...(args.allowDuplicate === true ? { allowDuplicate: true } : {}),
        },
      };
    },
    prepare: (args, snapshot, ctx, nowIso) => {
      if (containsSensitiveCredential(args.name as string).matched) {
        return {
          ok: false,
          outcome: blockedOutcome('permission_denied', '检测到疑似敏感凭证，禁止写入饮食记录。', false),
        };
      }
      const date = (args.date as string | undefined)
        ?? resolveDefaultDate(ctx, nowIso, snapshot.settings?.schedule?.dayStartHour);
      const mealType = args.type as MealType;
      const normalizeDietName = (raw: string): string => raw.trim().replace(/\s+/g, '').toLowerCase();
      const targetName = normalizeDietName(args.name as string);
      const isConfirmedRepeat =
        args.allowDuplicate === true
        || /(?:确实|真的|再记|重复记录|再来一|继续记|仍然记)/u.test(ctx.userInput ?? '');
      const duplicateMeal = !isConfirmedRepeat
        ? (snapshot.dietRecords ?? []).find(
            (rec) =>
              !rec.deletedAt
              && rec.date === date
              && rec.type === mealType
              && normalizeDietName(rec.name) === targetName,
          )
        : undefined;
      if (duplicateMeal) {
        const costNote = typeof duplicateMeal.cost === 'number' ? `（${duplicateMeal.cost} 元）` : '';
        return {
          ok: false,
          outcome: blockedOutcome(
            'invalid_args',
            `检测到 ${date} 同餐次已存在完全相同的饮食记录「${duplicateMeal.name}」${costNote}，请先向用户查重提醒并核实是否为重复记账，切勿直接重复写入。`,
            false,
          ),
        };
      }
      const defaultTimeMap: Record<MealType, string> = {
        breakfast: '08:00',
        lunch: '12:00',
        dinner: '18:00',
        snack: normalizeClockTime(formatLocalClockTime(nowIso)) ?? '15:00',
      };
      const time = (args.time as string | undefined) ?? defaultTimeMap[mealType];

      return {
        ok: true,
        plan: {
          versionRefs: [],
          targetCount: 1,
          label: '记录饮食',
          summary: `记录饮食「${args.name as string}」`,
          mutate: (draft, writeNowIso, makeId) => {
            const icons = args.icons as string[] | undefined;
            const record: DietRecord = {
              id: makeId(),
              date,
              time,
              type: mealType,
              name: args.name as string,
              ...(icons && icons.length > 0 ? { icons, icon: icons[0] } : {}),
              tags: args.tags as FoodSource[],
              ...(args.feeling !== undefined ? { feeling: args.feeling as DietFeeling } : {}),
              ...(args.cost !== undefined ? { cost: args.cost as number } : {}),
              ...(args.calories !== undefined ? { calories: args.calories as number } : {}),
              ...(args.healthScore !== undefined
                ? { healthScore: args.healthScore as 1 | 2 | 3 | 4 | 5 }
                : {}),
              createdAt: writeNowIso,
              updatedAt: writeNowIso,
              deletedAt: null,
            };
            draft.dietRecords = [...(draft.dietRecords ?? []), record];
            return {
              changedKeys: ['dietRecords'],
              data: { record },
              summary: `已记录饮食「${record.name}」`,
              undoToken: serializeTypedUndoToken({
                kind: 'create-rollback',
                domain: 'dietRecords',
                entityId: record.id,
              }),
              mutatedCollections: ['dietRecords'],
            };
          },
        },
      };
    },
  });

  const dietUpdateTool = buildWriteTool({
    name: 'diet.update',
    description: '修改饮食记录（可选字段传 null 清空）',
    label: '修改饮食记录',
    defaultRiskTier: 'tier_a',
    acceptedArgAliases: ['mealType', 'id'],
    parameters: buildObjectSchema(['recordId'], {
      recordId: { type: 'string' },
      name: { type: 'string' },
      date: { type: 'string' },
      time: { type: 'string' },
      type: { type: 'string', enum: [...VALID_MEAL_TYPES] },
      tags: { type: 'array', items: { type: 'string', enum: [...VALID_FOOD_SOURCES] } },
      feeling: { type: ['string', 'null'], enum: [...VALID_DIET_FEELINGS, null] },
      cost: { type: ['number', 'null'] },
      calories: { type: ['number', 'null'] },
      healthScore: { type: ['number', 'null'] },
      icons: { type: ['array', 'null'], items: { type: 'string' } },
    }),
    validateArgs: (args) => {
      const rawRecordId = args.recordId ?? args.id;
      if (!isNonEmptyString(rawRecordId)) {
        return { ok: false, error: 'diet.update 缺少有效 recordId' };
      }
      const rawType = args.type !== undefined ? args.type : args.mealType;
      const hasAnyPatch =
        args.name !== undefined
        || args.date !== undefined
        || args.time !== undefined
        || rawType !== undefined
        || args.tags !== undefined
        || args.feeling !== undefined
        || args.cost !== undefined
        || args.calories !== undefined
        || args.healthScore !== undefined
        || args.icons !== undefined;
      if (!hasAnyPatch) {
        return { ok: false, error: 'diet.update 至少需要提供一个要修改的字段' };
      }
      if (args.name !== undefined && !isNonEmptyString(args.name)) {
        return { ok: false, error: 'diet.update name 必须为非空字符串' };
      }
      if (typeof args.name === 'string' && args.name.trim().length > 200) {
        return { ok: false, error: 'diet.update name 不能超过 200 个字符' };
      }
      if (args.date !== undefined && !isValidIsoDate(args.date)) {
        return { ok: false, error: 'diet.update date 必须为 YYYY-MM-DD' };
      }
      const time = args.time !== undefined ? normalizeClockTime(args.time) : undefined;
      if (args.time !== undefined && !time) {
        return { ok: false, error: 'diet.update time 必须为有效 HH:MM' };
      }
      if (
        rawType !== undefined
        && (typeof rawType !== 'string' || !(VALID_MEAL_TYPES as readonly string[]).includes(rawType))
      ) {
        return { ok: false, error: 'diet.update type/mealType 必须为 breakfast|lunch|dinner|snack' };
      }
      let normalizedTags: FoodSource[] | undefined;
      if (args.tags !== undefined) {
        const tagRes = normalizeFoodSourceTags(args.tags, 'diet.update');
        if (!tagRes.ok) {
          return { ok: false, error: tagRes.error };
        }
        normalizedTags = tagRes.tags;
      }
      if (
        args.feeling !== undefined
        && args.feeling !== null
        && (typeof args.feeling !== 'string' || !(VALID_DIET_FEELINGS as readonly string[]).includes(args.feeling))
      ) {
        return { ok: false, error: `diet.update feeling 值无效，可选值：${VALID_DIET_FEELINGS.join(' / ')}` };
      }
      if (
        args.cost !== undefined
        && args.cost !== null
        && (typeof args.cost !== 'number' || !Number.isFinite(args.cost) || args.cost < 0 || args.cost > MAX_DIET_COST)
      ) {
        return { ok: false, error: `diet.update cost 必须为 0..${MAX_DIET_COST} 之间的数字或 null` };
      }
      if (
        args.calories !== undefined
        && args.calories !== null
        && (typeof args.calories !== 'number' || !Number.isFinite(args.calories) || args.calories < 0 || Math.round(args.calories) > MAX_DIET_CALORIES)
      ) {
        return { ok: false, error: `diet.update calories 必须为 0..${MAX_DIET_CALORIES} 之间的非负整数或 null` };
      }
      if (
        args.healthScore !== undefined
        && args.healthScore !== null
        && (typeof args.healthScore !== 'number' || !Number.isFinite(args.healthScore))
      ) {
        return { ok: false, error: 'diet.update healthScore 必须为数字或 null' };
      }
      if (
        args.icons !== undefined
        && args.icons !== null
        && (!Array.isArray(args.icons) || !args.icons.every((i) => typeof i === 'string'))
      ) {
        return { ok: false, error: 'diet.update icons 必须为字符串数组或 null' };
      }
      return {
        ok: true,
        normalized: {
          recordId: rawRecordId.trim(),
          ...(typeof args.name === 'string' ? { name: args.name.trim() } : {}),
          ...(typeof args.date === 'string' ? { date: args.date.trim() } : {}),
          ...(time ? { time } : {}),
          ...(rawType !== undefined ? { type: rawType } : {}),
          ...(normalizedTags !== undefined ? { tags: normalizedTags } : {}),
          ...(args.feeling !== undefined ? { feeling: args.feeling } : {}),
          ...(args.cost !== undefined ? { cost: args.cost } : {}),
          ...(args.calories !== undefined
            ? { calories: args.calories === null ? null : Math.round(args.calories as number) }
            : {}),
          ...(args.healthScore !== undefined
            ? { healthScore: args.healthScore === null ? null : clampIntRange(args.healthScore as number, 1, 5) }
            : {}),
          ...(args.icons !== undefined ? { icons: args.icons } : {}),
        },
      };
    },
    prepare: (args, snapshot) => {
      const recordId = args.recordId as string;
      if (typeof args.name === 'string' && containsSensitiveCredential(args.name).matched) {
        return {
          ok: false,
          outcome: blockedOutcome('permission_denied', '检测到疑似敏感凭证，禁止写入饮食记录。', false),
        };
      }
      const target = (snapshot.dietRecords ?? []).find((r) => r.id === recordId && !r.deletedAt);
      if (!target) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', `未找到可修改的饮食记录：${recordId}`, true),
        };
      }
      return {
        ok: true,
        plan: {
          versionRefs: [{ collection: 'dietRecords', entityId: target.id }],
          targetCount: 1,
          label: '修改饮食记录',
          summary: `修改饮食记录「${(args.name as string | undefined) ?? target.name}」`,
          mutate: (draft, writeNowIso) => {
            const list = draft.dietRecords ?? [];
            const idx = list.findIndex((r) => r.id === target.id && !r.deletedAt);
            if (idx < 0) {
              return {
                changedKeys: [],
                data: { missing: true, recordId: target.id },
                summary: `饮食记录已不存在：${target.id}`,
                mutatedCollections: [],
              };
            }
            const prev = list[idx];
            const nextIcons = args.icons === null
              ? undefined
              : Array.isArray(args.icons)
                ? (args.icons as string[])
                : prev.icons;
            const updated: DietRecord = {
              ...prev,
              name: (args.name as string | undefined) ?? prev.name,
              date: (args.date as string | undefined) ?? prev.date,
              time: (args.time as string | undefined) ?? prev.time,
              type: (args.type as MealType | undefined) ?? prev.type,
              tags: (args.tags as FoodSource[] | undefined) ?? prev.tags,
              updatedAt: writeNowIso,
            };
            if (args.feeling === null) {
              delete updated.feeling;
            } else if (typeof args.feeling === 'string') {
              updated.feeling = args.feeling as DietFeeling;
            }
            if (args.cost === null) {
              delete updated.cost;
            } else if (typeof args.cost === 'number') {
              updated.cost = args.cost;
            }
            if (args.calories === null) {
              delete updated.calories;
            } else if (typeof args.calories === 'number') {
              updated.calories = args.calories;
            }
            if (args.healthScore === null) {
              delete updated.healthScore;
            } else if (typeof args.healthScore === 'number') {
              updated.healthScore = args.healthScore as 1 | 2 | 3 | 4 | 5;
            }
            if (args.icons === null) {
              delete updated.icons;
              delete updated.icon;
            } else if (Array.isArray(nextIcons)) {
              updated.icons = nextIcons;
              if (nextIcons.length > 0) {
                updated.icon = nextIcons[0];
              } else {
                delete updated.icon;
              }
            }

            draft.dietRecords = list.map((item, i) => (i === idx ? updated : item));
            return {
              changedKeys: ['dietRecords'],
              data: { record: updated },
              summary: `已更新饮食记录「${updated.name}」`,
              undoToken: serializeTypedUndoToken({
                kind: 'snapshot-restore',
                domain: 'dietRecords',
                previousSnapshot: prev,
              }),
              mutatedCollections: ['dietRecords'],
            };
          },
        },
      };
    },
  });

  const dietSoftDeleteTool = defineSoftDeleteTool<'dietRecords', DietRecord>({
    name: 'diet.softDelete',
    description: '软删除饮食记录',
    label: '删除饮食记录',
    collection: 'dietRecords',
    resultKey: 'record',
    acceptedArgAliases: ['id'],
    parameters: buildObjectSchema(['recordId'], {
      recordId: { type: 'string' },
    }),
    validateArgs: (args) => {
      const rawId = args.recordId ?? args.id;
      if (!isNonEmptyString(rawId)) {
        return { ok: false, error: 'diet.softDelete 缺少有效 recordId' };
      }
      return { ok: true, normalized: { recordId: rawId.trim() } };
    },
    resolveTarget: (args, snapshot) => {
      const recordId = args.recordId as string;
      const target = (snapshot.dietRecords ?? []).find((r) => r.id === recordId && !r.deletedAt);
      if (!target) {
        return { ok: false, outcome: blockedOutcome('not_found', `未找到饮食记录：${recordId}`, true) };
      }
      return { ok: true, target };
    },
    buildSummary: (target) => `删除饮食记录「${target.name}」`,
    buildDoneSummary: (target) => `已删除饮食记录「${target.name}」`,
  });

  const dietFavoriteUpsertTool = buildWriteTool({
    name: 'dietFavorite.upsert',
    description: '新增或更新饮食收藏',
    label: '保存饮食常吃收藏',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema(['name'], {
      id: { type: 'string' },
      name: { type: 'string' },
      icons: { type: 'array', items: { type: 'string' } },
      tags: { type: 'array', items: { type: 'string', enum: [...VALID_FOOD_SOURCES] } },
      feeling: { type: 'string', enum: [...VALID_DIET_FEELINGS] },
      lastUsedAt: { type: ['string', 'null'] },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.name)) {
        return { ok: false, error: 'dietFavorite.upsert 缺少有效 name' };
      }
      if (args.name.trim().length > 200) {
        return { ok: false, error: 'dietFavorite.upsert name 不能超过 200 个字符' };
      }
      if (args.icons !== undefined && (!Array.isArray(args.icons) || !args.icons.every((x) => typeof x === 'string'))) {
        return { ok: false, error: 'icons 必须是字符串数组' };
      }
      let normalizedFavTags: FoodSource[] | undefined;
      if (args.tags !== undefined) {
        const tagRes = normalizeFoodSourceTags(args.tags, 'dietFavorite.upsert');
        if (!tagRes.ok) {
          return { ok: false, error: tagRes.error };
        }
        normalizedFavTags = tagRes.tags;
      }
      if (args.feeling !== undefined && !VALID_DIET_FEELINGS.includes(args.feeling as DietFeeling)) {
        return { ok: false, error: 'feeling 取值不合法' };
      }
      if (args.lastUsedAt !== undefined && args.lastUsedAt !== null && typeof args.lastUsedAt !== 'string') {
        return { ok: false, error: 'lastUsedAt 必须是 ISO 时间字符串或 null' };
      }
      return {
        ok: true,
        normalized: {
          name: args.name.trim(),
          ...(typeof args.id === 'string' && args.id.trim() ? { id: args.id.trim() } : {}),
          ...(args.icons !== undefined ? { icons: args.icons } : {}),
          ...(normalizedFavTags !== undefined ? { tags: normalizedFavTags } : {}),
          ...(args.feeling !== undefined ? { feeling: args.feeling } : {}),
          ...(args.lastUsedAt !== undefined
            ? { lastUsedAt: args.lastUsedAt === null ? null : (args.lastUsedAt as string).trim() || null }
            : {}),
        },
      };
    },
    prepare: (args, snapshot) => {
      const name = args.name as string;
      if (containsSensitiveCredential(name).matched) {
        return {
          ok: false,
          outcome: blockedOutcome('permission_denied', '检测到疑似敏感凭证，禁止写入饮食收藏。', false),
        };
      }
      const list = snapshot.dietFavorites ?? [];
      let existing: DietFavorite | undefined;
      if (args.id) {
        existing = list.find((f) => f.id === args.id && !f.deletedAt);
        if (!existing) {
          return {
            ok: false,
            outcome: blockedOutcome('not_found', `未找到要更新的饮食常吃收藏：${args.id as string}`, true),
          };
        }
        const duplicate = list.find(
          (f) =>
            f.id !== existing!.id
            && !f.deletedAt
            && f.name.trim().toLowerCase() === name.toLowerCase(),
        );
        if (duplicate) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'conflict',
              `已存在同名的饮食常吃收藏「${duplicate.name}」，请换一个名称。`,
              true,
            ),
          };
        }
      } else {
        existing = list.find((f) => !f.deletedAt && f.name.trim().toLowerCase() === name.toLowerCase());
      }

      return {
        ok: true,
        plan: {
          versionRefs: existing ? [{ collection: 'dietFavorites', entityId: existing.id }] : [],
          targetCount: 1,
          overwritesExisting: Boolean(existing),
          label: '保存饮食常吃收藏',
          summary: `保存饮食常吃「${name}」`,
          mutate: (draft, writeNowIso, makeId) => {
            const current = draft.dietFavorites ?? [];
            const idx = existing ? current.findIndex((f) => f.id === existing.id) : -1;
            const prev = idx >= 0 ? current[idx] : undefined;
            const nextFav: DietFavorite = {
              id: prev?.id ?? (isNonEmptyString(args.id) ? args.id.trim() : makeId()),
              name,
              icons: Array.isArray(args.icons)
                ? (args.icons as string[])
                : prev?.icons ?? ['🍽️'],
              tags: Array.isArray(args.tags)
                ? (args.tags as FoodSource[])
                : prev?.tags ?? ['other'],
              ...(args.feeling !== undefined
                ? { feeling: args.feeling as DietFeeling }
                : prev?.feeling !== undefined
                  ? { feeling: prev.feeling }
                  : {}),
              lastUsedAt:
                args.lastUsedAt !== undefined
                  ? (args.lastUsedAt as string | null)
                  : prev?.lastUsedAt ?? null,
              createdAt: prev?.createdAt ?? writeNowIso,
              updatedAt: writeNowIso,
              deletedAt: null,
            };
            draft.dietFavorites = idx >= 0
              ? current.map((f, i) => (i === idx ? nextFav : f))
              : [...current, nextFav];

            return {
              changedKeys: ['dietFavorites'],
              data: { favorite: nextFav },
              summary: `已保存饮食常吃收藏「${nextFav.name}」`,
              undoToken: serializeTypedUndoToken(
                prev
                  ? { kind: 'snapshot-restore', domain: 'dietFavorites', previousSnapshot: prev }
                  : { kind: 'create-rollback', domain: 'dietFavorites', entityId: nextFav.id },
              ),
              mutatedCollections: ['dietFavorites'],
            };
          },
        },
      };
    },
  });

  const dietFavoriteSoftDeleteTool = defineSoftDeleteTool<'dietFavorites', DietFavorite>({
    name: 'dietFavorite.soft_delete',
    description: '软删除饮食收藏',
    label: '删除饮食常吃收藏',
    collection: 'dietFavorites',
    resultKey: 'favorite',
    acceptedArgAliases: ['id'],
    parameters: buildObjectSchema(['favoriteId'], {
      favoriteId: { type: 'string' },
    }),
    validateArgs: (args) => {
      const rawId = args.favoriteId ?? args.id;
      if (!isNonEmptyString(rawId)) {
        return { ok: false, error: 'dietFavorite.soft_delete 缺少有效 favoriteId' };
      }
      return { ok: true, normalized: { favoriteId: rawId.trim() } };
    },
    resolveTarget: (args, snapshot) => {
      const favoriteId = args.favoriteId as string;
      const target = (snapshot.dietFavorites ?? []).find((f) => f.id === favoriteId && !f.deletedAt);
      if (!target) {
        return { ok: false, outcome: blockedOutcome('not_found', `未找到饮食收藏项：${favoriteId}`, true) };
      }
      return { ok: true, target };
    },
    buildSummary: (target) => `删除饮食收藏「${target.name}」`,
    buildDoneSummary: (target) => `已删除饮食常吃收藏「${target.name}」`,
  });

  const waterSetAmountTool = buildWriteTool({
    name: 'water.setAmount',
    description: '新增饮水明细并累加当日总量（未告知毫升数时先追问）',
    label: '记录饮水',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema(['amount'], {
      date: { type: 'string' },
      amount: { type: 'number' },
      time: { type: 'string' },
      goal: { type: 'number' },
      intakeId: { type: 'string' },
    }),
    validateArgs: (args) => {
      if (
        typeof args.amount !== 'number'
        || !Number.isFinite(args.amount)
        || args.amount < 1
        || args.amount > MAX_WATER_AMOUNT_ML
      ) {
        return { ok: false, error: `water.setAmount amount 必须为 1..${MAX_WATER_AMOUNT_ML} 毫升之间的正整数` };
      }
      if (args.date !== undefined && !isValidIsoDate(args.date)) {
        return { ok: false, error: 'water.setAmount date 必须为 YYYY-MM-DD' };
      }
      const time = args.time !== undefined ? normalizeClockTime(args.time) : undefined;
      if (args.time !== undefined && !time) {
        return { ok: false, error: 'water.setAmount time 必须为有效 HH:MM' };
      }
      if (
        args.goal !== undefined
        && (
          typeof args.goal !== 'number'
          || !Number.isFinite(args.goal)
          || args.goal < MIN_WATER_GOAL_ML
          || args.goal > MAX_WATER_GOAL_ML
        )
      ) {
        return { ok: false, error: `water.setAmount goal 必须为 ${MIN_WATER_GOAL_ML}..${MAX_WATER_GOAL_ML} 毫升之间的数字` };
      }
      if (args.intakeId !== undefined && !isNonEmptyString(args.intakeId)) {
        return { ok: false, error: 'water.setAmount intakeId 不能为空字符串' };
      }

      return {
        ok: true,
        normalized: {
          amount: Math.round(args.amount),
          ...(typeof args.date === 'string' ? { date: args.date.trim() } : {}),
          ...(time ? { time } : {}),
          ...(args.goal !== undefined ? { goal: Math.round(args.goal) } : {}),
          ...(isNonEmptyString(args.intakeId) ? { intakeId: args.intakeId.trim() } : {}),
        },
      };
    },
    prepare: (args, snapshot, ctx, nowIso) => {
      const userText = (ctx.userInput ?? '').trim();
      const mentionsFuzzyContainer =
        /(?:喝|灌)了?.{0,8}(?:一|两|二|三|四|五|几|\d+)\s*(?:大|小|满|温|热|冰)?(?:杯|瓶|口|壶)/u.test(userText);
      const hasExplicitWaterVolume =
        /(?:\d+(?:\.\d+)?|半)\s*(?:ml|毫升|cc|l|升)/iu.test(userText)
        || /(?:杯|瓶).{0,4}\d{2,4}/u.test(userText);
      if (userText && mentionsFuzzyContainer && !hasExplicitWaterVolume) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'invalid_args',
            '用户只描述了大致杯数或一口，未提供具体饮水毫升数。严禁自行按 250ml/300ml/750ml 估算写入，请先温柔追问大概多少毫升后再记录饮水。',
            false,
          ),
        };
      }
      const date = (args.date as string | undefined)
        ?? resolveDefaultDate(ctx, nowIso, snapshot.settings?.schedule?.dayStartHour);
      const amount = args.amount as number;
      const defaultGoal = snapshot.settings?.diet?.dailyWaterGoal ?? 2000;
      const existingDay = (snapshot.waterRecords ?? []).find((r) => r.date === date && !r.deletedAt);
      const existingAmount = existingDay
        ? normalizeDailyWaterRecord(existingDay, defaultGoal).amount
        : 0;
      const incomingIntakeId = typeof args.intakeId === 'string' ? args.intakeId.trim() : '';
      const existingIntake = incomingIntakeId && existingDay
        ? (existingDay.intakes ?? []).find((item) => !item.deletedAt && item.intakeId === incomingIntakeId)
        : undefined;
      const existingIntakeAmount = existingIntake
        && Number.isFinite(existingIntake.amount)
        && existingIntake.amount > 0
        ? Math.round(existingIntake.amount)
        : 0;
      const effectiveBaseAmount = Math.max(0, existingAmount - existingIntakeAmount);
      if (effectiveBaseAmount + Math.round(amount) > MAX_WATER_AMOUNT_ML) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'invalid_args',
            `单日饮水量不能超过 ${MAX_WATER_AMOUNT_ML} mL（当前已记 ${existingAmount} mL）`,
            true,
          ),
        };
      }

      return {
        ok: true,
        plan: {
          versionRefs: existingIntake && existingDay
            ? [{ collection: 'waterRecords' as const, entityId: existingDay.id, date }]
            : [],
          targetCount: 1,
          overwritesExisting: Boolean(existingIntake),
          label: existingIntake ? '更新饮水记录' : '记录饮水',
          summary: existingIntake
            ? `更新 ${date} 饮水记录为 ${amount}ml`
            : `记录 ${date} 饮水 ${amount}ml`,
          mutate: (draft, writeNowIso, makeId) => {
            let currentRecords = draft.waterRecords ?? [];
            const prevDayBeforeGoal = currentRecords.find((r) => r.date === date && !r.deletedAt);
            const prevDaySnapshot = prevDayBeforeGoal ? structuredClone(prevDayBeforeGoal) : null;
            const previousGoal = typeof args.goal === 'number'
              ? (prevDayBeforeGoal?.goal ?? defaultGoal)
              : undefined;
            const intakeId = (args.intakeId as string | undefined) ?? `water:${date}:intake:${makeId()}`;
            const overwroteExistingIntake = Boolean(
              prevDayBeforeGoal
              && (prevDayBeforeGoal.intakes ?? []).some(
                (item) => !item.deletedAt && item.intakeId === intakeId,
              ),
            );
            if (typeof args.goal === 'number') {
              currentRecords = setWaterGoalOnRecords(
                currentRecords,
                { date, goal: args.goal },
                { defaultGoal, nowIso: writeNowIso },
              ).records;
            }
            const existingDayAfterGoal = currentRecords.find((r) => r.date === date && !r.deletedAt);
            const matchedIntake = existingDayAfterGoal
              ? (existingDayAfterGoal.intakes ?? []).find((item) => item.intakeId === intakeId)
              : undefined;
            const time = (args.time as string | undefined)
              ?? (matchedIntake && !matchedIntake.deletedAt ? matchedIntake.time : undefined)
              ?? normalizeClockTime(formatLocalClockTime(writeNowIso))
              ?? '12:00';
            let updatedRecord: DailyWater;
            let updatedIntake: WaterIntake;
            if (existingDayAfterGoal && matchedIntake) {
              updatedIntake = {
                ...matchedIntake,
                amount,
                time,
                updatedAt: writeNowIso,
                deletedAt: null,
              };
              const nextIntakes = (existingDayAfterGoal.intakes ?? []).map((item) =>
                item.intakeId === intakeId ? updatedIntake : item,
              );
              updatedRecord = normalizeDailyWaterRecord(
                {
                  ...existingDayAfterGoal,
                  deletedAt: null,
                  updatedAt: writeNowIso,
                  intakes: nextIntakes,
                },
                defaultGoal,
              );
              draft.waterRecords = currentRecords.map((item) =>
                item.id === existingDayAfterGoal.id ? updatedRecord : item,
              );
            } else {
              const added = addWaterIntakeToRecords(
                currentRecords,
                { date, amount, time, intakeId },
                { defaultGoal, nowIso: writeNowIso },
              );
              draft.waterRecords = added.records;
              updatedRecord = added.record;
              updatedIntake = added.intake;
            }

            // 覆盖已有 intakeId 或首次创建当日记录时使用 snapshot-restore：
            // 避免覆盖已有明细撤销时把原明细误删，也避免新日期撤销后残留 0ml 空记录。
            const useSnapshotRestore = overwroteExistingIntake || Boolean(matchedIntake) || !prevDayBeforeGoal;

            return {
              changedKeys: ['waterRecords'],
              data: { record: updatedRecord, intake: updatedIntake },
              summary: `已${overwroteExistingIntake ? '更新' : '记录'} ${date} 饮水 ${updatedIntake.amount}ml（当日累计 ${updatedRecord.amount}ml）`,
              undoToken: serializeTypedUndoToken(
                useSnapshotRestore
                  ? {
                      kind: 'snapshot-restore',
                      domain: 'waterRecords',
                      date,
                      recordId: updatedRecord.id,
                      previousSnapshot: prevDaySnapshot,
                    }
                  : {
                      kind: 'create-rollback',
                      domain: 'waterRecords',
                      date,
                      recordId: updatedRecord.id,
                      intakeId: updatedIntake.intakeId,
                      ...(previousGoal !== undefined ? { previousGoal } : {}),
                    },
              ),
              mutatedCollections: ['waterRecords'],
            };
          },
        },
      };
    },
  });

  const waterSoftDeleteIntakeTool = buildWriteTool({
    name: 'water.softDeleteIntake',
    description: '软删除指定饮水明细',
    label: '删除饮水记录',
    defaultRiskTier: 'tier_b',
    parameters: buildObjectSchema([], {
      date: { type: 'string' },
      intakeId: { type: 'string' },
    }),
    validateArgs: (args) => {
      const hasIntakeId = isNonEmptyString(args.intakeId);
      const hasDate = args.date !== undefined;
      if (!hasIntakeId && !hasDate) {
        return { ok: false, error: 'water.softDeleteIntake 必须提供 intakeId 或 date' };
      }
      if (hasDate && !isValidIsoDate(args.date)) {
        return { ok: false, error: 'water.softDeleteIntake date 必须为 YYYY-MM-DD' };
      }
      return {
        ok: true,
        normalized: {
          ...(hasIntakeId ? { intakeId: (args.intakeId as string).trim() } : {}),
          ...(hasDate ? { date: (args.date as string).trim() } : {}),
        },
      };
    },
    prepare: (args, snapshot, ctx, nowIso) => {
      const waterRecords = snapshot.waterRecords ?? [];
      const intakeId = args.intakeId as string | undefined;
      let targetDate = args.date as string | undefined;
      let targetIntake: { intakeId: string; amount: number } | undefined;

      if (intakeId) {
        const days = targetDate
          ? waterRecords.filter((r) => r.date === targetDate && !r.deletedAt)
          : waterRecords.filter((r) => !r.deletedAt);
        for (const day of days) {
          const match = (day.intakes ?? []).find((i) => i.intakeId === intakeId && !i.deletedAt);
          if (match) {
            targetDate = day.date;
            targetIntake = match;
            break;
          }
        }
        if (!targetIntake) {
          const dayById = days.find((day) => day.id === intakeId);
          if (dayById) {
            const active = (dayById.intakes ?? []).filter((i) => !i.deletedAt);
            if (active.length > 1) {
              return {
                ok: false,
                outcome: blockedOutcome(
                  'invalid_args',
                  `${dayById.date} 存在多条饮水记录，请提供具体的 intakeId（而非按日汇总记录 id）以明确删除目标`,
                  true,
                ),
              };
            }
            if (active.length === 1) {
              targetDate = dayById.date;
              targetIntake = active[0];
            }
          }
        }
      } else {
        targetDate = targetDate
          ?? resolveDefaultDate(ctx, nowIso, snapshot.settings?.schedule?.dayStartHour);
        const day = waterRecords.find((r) => r.date === targetDate && !r.deletedAt);
        const active = (day?.intakes ?? []).filter((i) => !i.deletedAt);
        if (active.length > 1) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'invalid_args',
              `${targetDate} 存在多条饮水记录，请提供 intakeId 以明确删除目标`,
              true,
            ),
          };
        }
        targetIntake = active[0];
      }

      if (!targetIntake || !targetDate) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', '未找到可删除的饮水记录条目', true),
        };
      }

      const resolvedDate = targetDate;
      const resolvedIntakeId = targetIntake.intakeId;
      const defaultGoal = snapshot.settings?.diet?.dailyWaterGoal ?? 2000;

      return {
        ok: true,
        plan: {
          versionRefs: [
            { collection: 'waterRecords', entityId: resolvedIntakeId, date: resolvedDate },
          ],
          targetCount: 1,
          label: '删除饮水记录',
          summary: `删除 ${resolvedDate} 的 ${targetIntake.amount}ml 饮水记录`,
          mutate: (draft, writeNowIso) => {
            const res = softDeleteWaterIntakeFromRecords(
              draft.waterRecords ?? [],
              { date: resolvedDate, intakeId: resolvedIntakeId },
              { defaultGoal, nowIso: writeNowIso },
            );
            draft.waterRecords = res.records;
            return {
              changedKeys: ['waterRecords'],
              data: { record: res.record, intake: res.intake },
              summary: `已删除 ${resolvedDate} 的饮水记录`,
              undoToken: serializeTypedUndoToken({
                kind: 'restore-water-intake',
                domain: 'waterRecords',
                date: resolvedDate,
                intake: res.intake,
              }),
              mutatedCollections: ['waterRecords'],
            };
          },
        },
      };
    },
  });

  const waterSetGoalTool = buildWriteTool({
    name: 'water.set_goal',
    description: '设置指定日期的饮水目标毫升数',
    label: '调整每日饮水目标',
    defaultRiskTier: 'tier_a',
    acceptedArgAliases: ['dailyWaterGoal', 'target'],
    parameters: buildObjectSchema(['goal'], {
      date: { type: 'string' },
      goal: { type: 'number' },
      syncGlobalDefault: { type: 'boolean' },
    }),
    validateArgs: (args) => {
      if (args.date !== undefined && !isValidIsoDate(args.date)) {
        return { ok: false, error: 'date 必须为 YYYY-MM-DD' };
      }
      const rawGoal = args.goal ?? args.dailyWaterGoal ?? args.target;
      if (!isFiniteNumber(rawGoal) || rawGoal < MIN_WATER_GOAL_ML || rawGoal > MAX_WATER_GOAL_ML) {
        return { ok: false, error: `goal 必须是 ${MIN_WATER_GOAL_ML}..${MAX_WATER_GOAL_ML} 毫升之间的数字` };
      }
      if (args.syncGlobalDefault !== undefined && typeof args.syncGlobalDefault !== 'boolean') {
        return { ok: false, error: 'syncGlobalDefault 必须为布尔值' };
      }
      return {
        ok: true,
        normalized: {
          ...(typeof args.date === 'string' ? { date: args.date.trim() } : {}),
          goal: Math.round(rawGoal),
          ...(typeof args.syncGlobalDefault === 'boolean' ? { syncGlobalDefault: args.syncGlobalDefault } : {}),
        },
      };
    },
    prepare: (args, snapshot, ctx, nowIso) => {
      const date = (args.date as string | undefined)
        ?? resolveDefaultDate(ctx, nowIso, snapshot.settings?.schedule?.dayStartHour);
      const goal = args.goal as number;
      const syncGlobalDefault = args.syncGlobalDefault === true;
      const defaultGoal = snapshot.settings?.diet?.dailyWaterGoal ?? 2000;
      const existing = (snapshot.waterRecords ?? []).find((r) => r.date === date && !r.deletedAt);

      return {
        ok: true,
        plan: {
          versionRefs: existing ? [{ collection: 'waterRecords', entityId: existing.id, date }] : [],
          targetCount: 1,
          label: '调整饮水目标',
          summary: `将 ${date} 饮水目标调整为 ${goal}ml`,
          mutate: (draft, writeNowIso) => {
            const current = draft.waterRecords ?? [];
            const prev = current.find((r) => r.date === date && !r.deletedAt) ?? null;
            const prevDefaultGoal = draft.settings?.diet?.dailyWaterGoal ?? 2000;
            const res = setWaterGoalOnRecords(
              current,
              { date, goal },
              { defaultGoal, nowIso: writeNowIso },
            );
            draft.waterRecords = res.records;
            const persistedGoal = res.record.goal;
            const changedKeys: Array<keyof DBData> = ['waterRecords'];
            if (syncGlobalDefault) {
              draft.settings = mergeSettingsPatch(draft.settings ?? {}, {
                diet: { dailyWaterGoal: persistedGoal },
              } as AppSettingsPatch);
              changedKeys.push('settings');
            }
            return {
              changedKeys,
              data: { water: res.record, ...(syncGlobalDefault ? { globalDefaultGoal: persistedGoal } : {}) },
              summary: `已将 ${date} 饮水目标调整为 ${persistedGoal}ml${syncGlobalDefault ? '（并同步全局默认目标）' : ''}`,
              undoToken: serializeTypedUndoToken({
                kind: 'snapshot-restore',
                domain: 'waterRecords',
                date,
                previousSnapshot: prev,
                ...(syncGlobalDefault ? { previousDefaultGoal: prevDefaultGoal } : {}),
              }),
              mutatedCollections: [...changedKeys],
            };
          },
        },
      };
    },
  });

  const waterRestoreIntakeTool = buildWriteTool({
    name: 'water.restore_intake',
    description: '恢复已软删除的单次饮水明细',
    label: '恢复饮水记录',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema(['intakeId'], {
      date: { type: 'string' },
      intakeId: { type: 'string' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.intakeId)) {
        return { ok: false, error: 'water.restore_intake 缺少有效 intakeId' };
      }
      if (args.date !== undefined && !isValidIsoDate(args.date)) {
        return { ok: false, error: 'date 必须为 YYYY-MM-DD' };
      }
      return {
        ok: true,
        normalized: {
          intakeId: args.intakeId.trim(),
          ...(typeof args.date === 'string' ? { date: args.date.trim() } : {}),
        },
      };
    },
    prepare: (args, snapshot) => {
      const intakeId = args.intakeId as string;
      const dateHint = args.date as string | undefined;
      const dayRecord = (snapshot.waterRecords ?? []).find((r) =>
        (!dateHint || r.date === dateHint)
        && (r.intakes ?? []).some((i) => i.intakeId === intakeId && Boolean(i.deletedAt)),
      );
      const targetIntake = dayRecord?.intakes.find((i) => i.intakeId === intakeId && Boolean(i.deletedAt));
      if (!dayRecord || !targetIntake) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', `未找到可恢复的饮水记录：${intakeId}`, true),
        };
      }
      const targetDate = dayRecord.date;
      const defaultGoal = snapshot.settings?.diet?.dailyWaterGoal ?? 2000;
      const currentAmount = Number.isFinite(dayRecord.amount) ? dayRecord.amount : 0;
      const restoreAmount = Number.isFinite(targetIntake.amount) ? targetIntake.amount : 0;
      if (currentAmount + restoreAmount > MAX_WATER_AMOUNT_ML) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'invalid_args',
            `恢复该笔 ${restoreAmount} mL 饮水后，${targetDate} 累计将超过单日上限 ${MAX_WATER_AMOUNT_ML} mL`,
            true,
          ),
        };
      }

      return {
        ok: true,
        plan: {
          versionRefs: [{ collection: 'waterRecords', entityId: dayRecord.id, date: targetDate }],
          targetCount: 1,
          label: '恢复饮水记录',
          summary: `恢复 ${targetDate} 的 ${targetIntake.amount}ml 饮水记录`,
          mutate: (draft, writeNowIso) => {
            const current = draft.waterRecords ?? [];
            const prev = current.find((r) => r.date === targetDate) ?? null;
            const res = restoreWaterIntakeToRecords(
              current,
              { date: targetDate, intake: targetIntake },
              { defaultGoal, nowIso: writeNowIso },
            );
            draft.waterRecords = res.records;
            return {
              changedKeys: ['waterRecords'],
              data: { water: res.record, restoredIntakeId: intakeId },
              summary: `已恢复 ${targetDate} 的 ${targetIntake.amount}ml 饮水记录`,
              undoToken: serializeTypedUndoToken({
                kind: 'snapshot-restore',
                domain: 'waterRecords',
                date: targetDate,
                previousSnapshot: prev,
              }),
              mutatedCollections: ['waterRecords'],
            };
          },
        },
      };
    },
  });

  return [
    dietCreateTool,
    dietUpdateTool,
    dietSoftDeleteTool,
    dietFavoriteUpsertTool,
    dietFavoriteSoftDeleteTool,
    waterSetAmountTool,
    waterSoftDeleteIntakeTool,
    waterSetGoalTool,
    waterRestoreIntakeTool,
  ];
};
