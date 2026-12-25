import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App } from 'antd';
import { v4 as uuidv4 } from 'uuid';
import dayjs from 'dayjs';
import type { DietFavorite, DietRecord, FoodSource, MealType } from '../../../types';
import {
  isDietFavoriteDuplicateNameError,
  markDietFavoriteUsed,
  normalizeFavoriteNameKey,
  saveDietFavorite,
  saveDietRecord,
  softDeleteDietFavorite,
} from '../../../commands/wellness';
import { DB_UPDATED_EVENT, getDB } from '../../../services/db';
import { isLogicalToday, toLogicalDayMinutes } from '../../../utils/logicalDate';
import { resolveDietFavoriteIcons } from '../../../shared/expandedSyncNormalization';
import { isActiveSyncEntity } from '../../../utils/syncFilters';
import type { HealthToastAction } from '../../HealthRecord/components/HealthToastContext';

/* 常吃菜谱共享逻辑（原型 addHealthFavorite / logHealthFavorite / popover 管理，JS 31938-32032、
   32537-32582）。读真实 db.dietFavorites；删除保留二次确认（决策 H-6，确认在视图层 modal.confirm
   触发后调用 removeFavorite）。 */

/** 从真实饮食记录派生每道常吃最近一次的餐次（DietFavorite 无餐次字段，不加同步字段，
    取同名记录中日期/时间最近一条的 type；无匹配返回 null）。 */
export const buildLatestMealTypeMap = (
  favorites: DietFavorite[],
  dietRecords: DietRecord[],
  dayStartHour = 0,
): Map<string, MealType> => {
  const map = new Map<string, MealType>();
  favorites.forEach((favorite) => {
    if (favorite.deletedAt) {
      return;
    }
    const favoriteKey = normalizeFavoriteNameKey(favorite.name);
    if (!favoriteKey) {
      return;
    }
    const latest = dietRecords
      .filter((record) => !record.deletedAt && normalizeFavoriteNameKey(record.name) === favoriteKey)
      .sort((left, right) => {
        const dateCmp = right.date.localeCompare(left.date);
        if (dateCmp !== 0) {
          return dateCmp;
        }
        const leftMin = toLogicalDayMinutes(left.time, dayStartHour);
        const rightMin = toLogicalDayMinutes(right.time, dayStartHour);
        if (leftMin === rightMin) {
          return 0;
        }
        if (!Number.isFinite(leftMin)) return 1;
        if (!Number.isFinite(rightMin)) return -1;
        return rightMin - leftMin;
      })[0];
    if (latest) {
      map.set(favoriteKey, latest.type);
      if (favorite.name !== favoriteKey) {
        map.set(favorite.name, latest.type);
      }
    }
  });
  return map;
};

export const sortDietFavorites = (favorites: DietFavorite[]) => 
  [...favorites].sort((left, right) => {
    const leftUsedAt = left.lastUsedAt ?? '';
    const rightUsedAt = right.lastUsedAt ?? '';

    if (leftUsedAt !== rightUsedAt) {
      return rightUsedAt.localeCompare(leftUsedAt);
    }

    if (left.updatedAt !== right.updatedAt) {
      return right.updatedAt.localeCompare(left.updatedAt);
    }

    return left.name.localeCompare(right.name, 'zh-CN');
  });

/** 按当前时刻推断餐次（与录入卡 getDefaultMealType 同一口径）。 */
export const inferMealTypeByHour = (hour: number): MealType => {
  if (hour >= 5 && hour < 10) return 'breakfast';
  if (hour >= 10 && hour < 15) return 'lunch';
  if (hour >= 15 && hour < 21) return 'dinner';
  return 'snack';
};

interface UseDietFavoritesOptions {
  quickLogDate: string;
  onApplyFavorite?: (favorite: DietFavorite) => void;
  showToast: (message: string, action?: HealthToastAction) => void;
}

export const useDietFavorites = ({
  quickLogDate,
  onApplyFavorite,
  showToast,
}: UseDietFavoritesOptions) => {
  const { message } = App.useApp();
  const [favorites, setFavorites] = useState<DietFavorite[]>([]);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [latestMealTypes, setLatestMealTypes] = useState<Map<string, MealType>>(new Map());
  const [dayStartHour, setDayStartHour] = useState(0);
  const fetchSeqRef = useRef(0);
  const addingRef = useRef(false);
  const renamingRef = useRef(false);
  const removingIdsRef = useRef<Set<string>>(new Set());
  const quickLoggingIdsRef = useRef<Set<string>>(new Set());

  const fetchFavorites = useCallback(async () => {
    const requestId = ++fetchSeqRef.current;
    try {
      const db = await getDB();
      if (fetchSeqRef.current !== requestId) {
        return;
      }
      const nextDayStartHour = db.settings?.schedule?.dayStartHour ?? 0;
      const activeFavorites = (db.dietFavorites ?? []).filter(isActiveSyncEntity);
      setFavorites(sortDietFavorites(activeFavorites));
      setLatestMealTypes(buildLatestMealTypeMap(
        activeFavorites,
        (db.dietRecords ?? []).filter(isActiveSyncEntity),
        nextDayStartHour,
      ));
      setDayStartHour(nextDayStartHour);
    } catch (error) {
      if (fetchSeqRef.current === requestId) {
        console.error('Failed to fetch diet favorites:', error);
      }
    }
  }, []);

  useEffect(() => {
    void fetchFavorites();

    const handleDbUpdate = (event: Event) => {
      const detail = (event as CustomEvent).detail as { key?: string } | undefined;
      if (
        !detail
        || !detail.key
        || detail.key === 'dietFavorites'
        || detail.key === 'dietRecords'
        || detail.key === 'settings'
      ) {
        void fetchFavorites();
      }
    };

    window.addEventListener(DB_UPDATED_EVENT, handleDbUpdate);
    return () => window.removeEventListener(DB_UPDATED_EVENT, handleDbUpdate);
  }, [fetchFavorites]);

  const favoriteCount = favorites.length;
  const isDuplicateName = useCallback(
    (name: string, excludeId?: string) => {
      const targetKey = normalizeFavoriteNameKey(name);
      if (!targetKey) {
        return false;
      }
      return favorites.some(
        (favorite) =>
          favorite.id !== excludeId
          && !favorite.deletedAt
          && normalizeFavoriteNameKey(favorite.name) === targetKey,
      );
    },
    [favorites],
  );

  /** 填入录入条（保留 markDietFavoriteUsed 真实用量记录）。 */
  const applyFavorite = useCallback((favorite: DietFavorite) => {
    onApplyFavorite?.(favorite);
    void markDietFavoriteUsed(favorite.id).catch((error) => {
      console.error('Failed to mark diet favorite used:', error);
    });
  }, [onApplyFavorite]);

  /** 新增常吃（重名拦截照原型 JS 32537-32548，与命令层统一忽略大小写和多余空白）。 */
  const addFavorite = useCallback(async (rawName: string, feeling?: DietFavorite['feeling']) => {
    if (addingRef.current) {
      return false;
    }
    const trimmed = rawName.trim();
    const targetKey = normalizeFavoriteNameKey(trimmed);
    if (!targetKey) {
      message.warning('请输入常吃名称');
      return false;
    }
    addingRef.current = true;
    try {
      const db = await getDB();
      const existingInState = favorites.find(
        (favorite) => !favorite.deletedAt && normalizeFavoriteNameKey(favorite.name) === targetKey,
      );
      const existingInDb = (db.dietFavorites ?? []).find(
        (favorite) => !favorite.deletedAt && normalizeFavoriteNameKey(favorite.name) === targetKey,
      );
      if (existingInState || existingInDb) {
        showToast('这道菜已经在常吃列表里了');
        return false;
      }
      const nowIso = new Date().toISOString();
      await saveDietFavorite({
        id: uuidv4(),
        name: trimmed,
        icons: [],
        tags: [],
        feeling,
        createdAt: nowIso,
        updatedAt: nowIso,
        deletedAt: null,
        lastUsedAt: null,
      }, nowIso, { rejectIfDuplicateName: true });
      showToast('已加入常吃菜谱');
      await fetchFavorites();
      return true;
    } catch (error) {
      if (isDietFavoriteDuplicateNameError(error)) {
        showToast('这道菜已经在常吃列表里了');
        return false;
      }
      console.error('Failed to add diet favorite:', error);
      message.error('保存常吃失败');
      return false;
    } finally {
      addingRef.current = false;
    }
  }, [favorites, fetchFavorites, message, showToast]);

  /** 重命名（现状能力保留，决策 H-8）。 */
  const beginRename = useCallback((favorite: DietFavorite) => {
    setRenamingId(favorite.id);
    setRenameValue(favorite.name);
  }, []);

  const commitRename = useCallback(async (favorite: DietFavorite) => {
    if (renamingRef.current) {
      return;
    }
    const nextName = renameValue.trim();
    const nextKey = normalizeFavoriteNameKey(nextName);
    if (!nextKey) {
      message.warning('请输入常吃名称');
      return;
    }
    if (nextName === favorite.name) {
      setRenamingId(null);
      setRenameValue('');
      return;
    }
    renamingRef.current = true;
    setRenaming(true);
    try {
      const db = await getDB();
      const hasDuplicateInState = favorites.some(
        (item) => item.id !== favorite.id && !item.deletedAt && normalizeFavoriteNameKey(item.name) === nextKey,
      );
      const hasDuplicateInDb = (db.dietFavorites ?? []).some(
        (item) => item.id !== favorite.id && !item.deletedAt && normalizeFavoriteNameKey(item.name) === nextKey,
      );
      if (hasDuplicateInState || hasDuplicateInDb) {
        showToast('这道菜已经在常吃列表里了');
        return;
      }

      await saveDietFavorite({
        ...favorite,
        icons: resolveDietFavoriteIcons(favorite),
        name: nextName,
      });
      message.success('常吃已重命名');
      setRenamingId(null);
      setRenameValue('');
    } catch (error) {
      if (isDietFavoriteDuplicateNameError(error)) {
        showToast('这道菜已经在常吃列表里了');
        return;
      }
      console.error('Failed to rename diet favorite:', error);
      message.error('重命名失败');
    } finally {
      renamingRef.current = false;
      setRenaming(false);
    }
  }, [favorites, message, renameValue, showToast]);

  const cancelRename = useCallback(() => {
    setRenamingId(null);
    setRenameValue('');
  }, []);

  /** 软删除（确认弹窗在视图层触发后调用）。 */
  const removeFavorite = useCallback(async (favorite: DietFavorite) => {
    if (removingIdsRef.current.has(favorite.id)) {
      return;
    }
    removingIdsRef.current.add(favorite.id);
    try {
      const result = await softDeleteDietFavorite(favorite.id);
      if (result.changed) {
        showToast('已从常吃菜谱移除');
      }
    } catch (error) {
      console.error('Failed to delete diet favorite:', error);
      message.error('删除常吃失败');
    } finally {
      removingIdsRef.current.delete(favorite.id);
    }
  }, [message, showToast]);

  /** 快记：餐次优先取该常吃最近一次真实记录的餐次，回退按当前时刻推断（原型按 fav.type）。 */
  const quickLogFavorite = useCallback(async (favorite: DietFavorite) => {
    if (quickLoggingIdsRef.current.has(favorite.id)) {
      return;
    }
    quickLoggingIdsRef.current.add(favorite.id);
    const isToday = isLogicalToday(quickLogDate, dayStartHour);
    const mealType = (
      latestMealTypes.get(normalizeFavoriteNameKey(favorite.name))
      ?? latestMealTypes.get(favorite.name)
    ) ?? (isToday ? inferMealTypeByHour(dayjs().hour()) : 'lunch' as MealType);
    const time = isToday ? dayjs().format('HH:mm') : '12:30';
    const nowIso = new Date().toISOString();
    const favoriteIcons = resolveDietFavoriteIcons(favorite);
    const record: DietRecord = {
      id: uuidv4(),
      date: quickLogDate,
      time,
      type: mealType,
      name: favorite.name,
      icons: favoriteIcons,
      icon: favoriteIcons[0],
      tags: (favorite.tags ?? []) as FoodSource[],
      feeling: favorite.feeling,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };
    try {
      await saveDietRecord(record);
      await markDietFavoriteUsed(favorite.id);
      showToast(`已记入一餐 · ${time}`);
    } catch (error) {
      console.error('Failed to quick log diet favorite:', error);
      message.error('记入失败');
    } finally {
      quickLoggingIdsRef.current.delete(favorite.id);
    }
  }, [dayStartHour, latestMealTypes, message, quickLogDate, showToast]);

  return useMemo(() => ({
    favorites,
    favoriteCount,
    renamingId,
    renameValue,
    renaming,
    setRenameValue,
    applyFavorite,
    addFavorite,
    beginRename,
    commitRename,
    cancelRename,
    removeFavorite,
    quickLogFavorite,
    isDuplicateName,
    latestMealTypes,
    dayStartHour,
  }), [
    favorites,
    favoriteCount,
    renamingId,
    renameValue,
    renaming,
    applyFavorite,
    addFavorite,
    beginRename,
    commitRename,
    cancelRename,
    removeFavorite,
    quickLogFavorite,
    isDuplicateName,
    latestMealTypes,
    dayStartHour,
  ]);
};

export default useDietFavorites;
