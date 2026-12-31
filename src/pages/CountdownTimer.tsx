import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App } from 'antd';
import type { AppSettings, Countdown, DBData } from '../types';
import { DB_UPDATED_EVENT, getDB } from '../services/db';
import { countdownRepository } from '../repositories/countdownRepository';
import { deleteCountdown, saveCountdown, type CountdownSaveInput } from '../commands/countdowns';
import { resolveCountdownNextTarget } from '../services/countdownMetrics';
import { isActiveSyncEntity } from '../utils/syncFilters';
import CountdownFormModal from '../components/countdown/CountdownFormModal';
import CountdownTimerScene, {
  ALL_COUNTDOWN_CATEGORY,
  type CountdownCategoryFilter,
} from './CountdownTimer/CountdownTimerScene';
export { ALL_COUNTDOWN_CATEGORY, type CountdownCategoryFilter };
import { PROJECT_COMPANION_CREATE_EVENT, useProjectCompanionToast } from './ProjectCompanion/pcToastContext';

interface CountdownTimerProps {
  embedded?: boolean;
  active?: boolean;
  railNode?: HTMLElement | null;
  railVisible?: boolean;
}

const sortCountdowns = (items: Countdown[], dayStartHour?: number) => items.filter(isActiveSyncEntity).sort((left, right) => {
  const leftMs = resolveCountdownNextTarget(left.targetDate, {
    isAllDay: left.isAllDay,
    dayStartHour,
    repeatYearly: left.repeatYearly,
  }).valueOf();
  const rightMs = resolveCountdownNextTarget(right.targetDate, {
    isAllDay: right.isAllDay,
    dayStartHour,
    repeatYearly: right.repeatYearly,
  }).valueOf();
  const leftValid = Number.isFinite(leftMs);
  const rightValid = Number.isFinite(rightMs);
  if (leftValid !== rightValid) return leftValid ? -1 : 1;
  if (!leftValid && !rightValid) return 0;
  return leftMs - rightMs;
});

const CountdownTimer: React.FC<CountdownTimerProps> = ({
  embedded = false,
  active = true,
  railNode = null,
  railVisible = false,
}) => {
  const { message } = App.useApp();
  const showPcToast = useProjectCompanionToast();
  const [countdowns, setCountdowns] = useState<Countdown[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [isModalVisible, setIsModalVisible] = useState(false);
  const [editingCountdown, setEditingCountdown] = useState<Countdown | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<CountdownCategoryFilter>(ALL_COUNTDOWN_CATEGORY);
  const countdownsSeqRef = useRef(0);
  const settingsSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const dayStartHourRef = useRef<number | undefined>(undefined);
  const fetchCountdownsRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      countdownsSeqRef.current += 1;
      settingsSeqRef.current += 1;
    };
  }, []);

  const fetchCountdowns = async () => {
    const cSeq = ++countdownsSeqRef.current;
    const sSeq = ++settingsSeqRef.current;
    try {
      const [items, db] = await Promise.all([countdownRepository.readAll(), getDB()]);
      if (!mountedRef.current) return;
      if (sSeq === settingsSeqRef.current) {
        setSettings(db.settings ?? null);
      }
      if (cSeq === countdownsSeqRef.current) {
        setCountdowns(sortCountdowns(items, db.settings?.schedule?.dayStartHour));
      }
    } catch (error) {
      if (mountedRef.current && cSeq === countdownsSeqRef.current) {
        console.error('Failed to load countdowns:', error);
        message.error('加载倒数日失败，请重试');
      }
    }
  };

  useEffect(() => {
    dayStartHourRef.current = settings?.schedule?.dayStartHour;
    fetchCountdownsRef.current = fetchCountdowns;
  });

  useEffect(() => {
    void fetchCountdownsRef.current();
  }, []);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as { key?: keyof DBData; value?: unknown } | undefined;
      if (!detail?.key) return;
      if (detail.key === 'settings') {
        const isSettingsObj = Boolean(detail.value && typeof detail.value === 'object' && !Array.isArray(detail.value));
        if (isSettingsObj || detail.value === null || detail.value === undefined) {
          settingsSeqRef.current += 1;
          const nextSettings = isSettingsObj ? (detail.value as AppSettings) : null;
          const prevDayStartHour = dayStartHourRef.current;
          const nextDayStartHour = nextSettings?.schedule?.dayStartHour;
          dayStartHourRef.current = nextDayStartHour;
          setSettings(nextSettings);
          if (prevDayStartHour !== nextDayStartHour) {
            setCountdowns((prev) => sortCountdowns(prev, nextDayStartHour));
          }
        }
      }
      if (detail.key === 'countdowns' && Array.isArray(detail.value)) {
        countdownsSeqRef.current += 1;
        const activeItems = (detail.value as Countdown[]).filter(isActiveSyncEntity);
        const nextItems = sortCountdowns(activeItems, dayStartHourRef.current);
        setCountdowns(nextItems);
        setEditingCountdown((prev) => {
          if (prev && !nextItems.some((item) => item.id === prev.id)) {
            setIsModalVisible(false);
            return null;
          }
          return prev;
        });
      }
    };
    window.addEventListener(DB_UPDATED_EVENT, handler as EventListener);
    return () => window.removeEventListener(DB_UPDATED_EVENT, handler as EventListener);
  }, []);

  // 顶栏「新建重要日子」请求（决策 P-5：弹窗沿用应用统一外壳）。
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as { section?: string } | undefined;
      if (detail?.section === 'countdowns') {
        setEditingCountdown(null);
        setIsModalVisible(true);
      }
    };
    window.addEventListener(PROJECT_COMPANION_CREATE_EVENT, handler as EventListener);
    return () => window.removeEventListener(PROJECT_COMPANION_CREATE_EVENT, handler as EventListener);
  }, []);

  // CTD-02：当前选中的分类在数据中被删空或变更移除后，自动回退为全部日子。
  useEffect(() => {
    if (
      selectedCategory !== ALL_COUNTDOWN_CATEGORY
      && !countdowns.some((item) => item.category === selectedCategory)
    ) {
      setSelectedCategory(ALL_COUNTDOWN_CATEGORY);
    }
  }, [countdowns, selectedCategory]);

  // CTD-01：包括 Other 在内的所有分类均按精确字段匹配筛选。
  const filteredCountdowns = useMemo(() => (
    selectedCategory === ALL_COUNTDOWN_CATEGORY
      ? countdowns
      : countdowns.filter((item) => item.category === selectedCategory)
  ), [countdowns, selectedCategory]);

  const handleDelete = useCallback(async (id: string) => {
    try {
      const result = await deleteCountdown(id);
      if (!mountedRef.current || !result.changed) return;
      countdownsSeqRef.current += 1;
      setCountdowns(sortCountdowns(result.countdowns, settings?.schedule?.dayStartHour));
      setEditingCountdown((prev) => {
        if (prev?.id === id) {
          setIsModalVisible(false);
          return null;
        }
        return prev;
      });
      if (result.countdown) showPcToast(`已删除「${result.countdown.title}」`);
    } catch (error) {
      console.error('Delete countdown failed:', error);
      if (mountedRef.current) {
        message.error('删除失败');
      }
    }
  }, [message, settings?.schedule?.dayStartHour, showPcToast]);

  const handleSave = useCallback(async (input: CountdownSaveInput) => {
    try {
      const result = await saveCountdown(input, undefined, {
        rejectIfDeleted: Boolean(input.id),
      });
      if (!mountedRef.current) return;
      countdownsSeqRef.current += 1;
      setCountdowns(sortCountdowns(result.countdowns, settings?.schedule?.dayStartHour));
      if (result.created) {
        setSelectedCategory((prev) => (
          prev !== ALL_COUNTDOWN_CATEGORY && result.countdown.category !== prev ? ALL_COUNTDOWN_CATEGORY : prev
        ));
      }
      setIsModalVisible(false);
      setEditingCountdown(null);
      showPcToast(result.created ? '已添加重要日子' : '已更新重要日子');
    } catch (error) {
      console.error('Save countdown failed:', error);
      if (mountedRef.current) {
        message.error('保存失败');
      }
      throw error;
    }
  }, [message, settings?.schedule?.dayStartHour, showPcToast]);

  const handleAdd = useCallback(() => {
    setEditingCountdown(null);
    setIsModalVisible(true);
  }, []);

  const handleEdit = useCallback((item: Countdown) => {
    setEditingCountdown(item);
    setIsModalVisible(true);
  }, []);

  const handleCloseModal = useCallback(() => {
    setIsModalVisible(false);
    setEditingCountdown(null);
  }, []);

  return (
    <div className={`countdown-timer-page${embedded ? ' countdown-timer-page--embedded' : ''}`} data-testid="countdown-timer-page" data-active={active}>
      <CountdownTimerScene
        countdowns={countdowns}
        filteredCountdowns={filteredCountdowns}
        settings={settings}
        selectedCategory={selectedCategory}
        onCategoryChange={setSelectedCategory}
        onAdd={handleAdd}
        onEdit={handleEdit}
        onDelete={handleDelete}
        active={active}
        railNode={railNode}
        railVisible={railVisible}
      />
      <CountdownFormModal
        open={isModalVisible}
        countdown={editingCountdown}
        dayStartHour={settings?.schedule?.dayStartHour}
        onClose={handleCloseModal}
        onSave={handleSave}
      />
    </div>
  );
};

export default CountdownTimer;
