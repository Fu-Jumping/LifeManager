import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dayjs, { type Dayjs } from 'dayjs';
import 'dayjs/locale/zh-cn';
import { DB_UPDATED_EVENT, getDB } from '../../services/db';
import type { AppSettings } from '../../types';
import type {
  AIAssistantDietRecordSourceState,
  AIAssistantHealthRecordSourceState,
  AIAssistantLaunchRequest,
} from '../../types/ai';
import { useLogicalToday } from '../../hooks/useLogicalToday';
import {
  formatLogicalDate,
  normalizeDayStartHour,
  parseStrictDateInput,
  resolveLogicalDate,
} from '../../utils/logicalDate';
import DietHealthSection from './components/DietHealthSection';
import HealthRecordScene, { type HealthRecordSection } from './components/HealthRecordScene';
import SleepHealthSection from './components/SleepHealthSection';

dayjs.locale('zh-cn');

const SECTION_STORAGE_KEY = 'health-record:last-section';

interface HealthRecordPageProps {
  /** 预留给宿主页面的 AI 入口回调；当前健康页通过全局悬浮按钮打开 AI 抽屉。 */
  onOpenAIAssistant?: (request: AIAssistantLaunchRequest) => void;
  initialSection?: HealthRecordSection;
  onInitialSectionConsumed?: () => void;
  restoreState?: AIAssistantHealthRecordSourceState | AIAssistantDietRecordSourceState | null;
  onRestoreStateApplied?: () => void;
  onAIContextStateChange?: (state: AIAssistantHealthRecordSourceState) => void;
  onNavigateToStatistics?: () => void;
}

const resolveSectionFromRestoreState = (
  restoreState?: AIAssistantHealthRecordSourceState | AIAssistantDietRecordSourceState | null,
): HealthRecordSection | null => {
  if (!restoreState) {
    return null;
  }

  if ('activeSection' in restoreState) {
    return restoreState.activeSection;
  }

  return 'diet';
};

const resolveStoredSection = (): HealthRecordSection => {
  try {
    const stored = window.localStorage.getItem(SECTION_STORAGE_KEY);
    return stored === 'diet' ? 'diet' : 'sleep';
  } catch {
    return 'sleep';
  }
};

const resolveInitialSelectedDate = (
  restoreState?: AIAssistantHealthRecordSourceState | AIAssistantDietRecordSourceState | null,
  dayStartHour = 0,
) => {
  const parsed = restoreState?.selectedDate ? parseStrictDateInput(restoreState.selectedDate) : null;
  return parsed ?? resolveLogicalDate(undefined, dayStartHour);
};

const HealthRecordPage: React.FC<HealthRecordPageProps> = ({
  initialSection,
  onInitialSectionConsumed,
  restoreState,
  onRestoreStateApplied,
  onAIContextStateChange,
  onNavigateToStatistics,
}) => {
  const restoredSection = resolveSectionFromRestoreState(restoreState);
  const [activeSection, setActiveSection] = useState<HealthRecordSection>(
    () => initialSection ?? restoredSection ?? resolveStoredSection(),
  );
  const [dayStartHour, setDayStartHour] = useState<number>(0);
  const hookTodayText = useLogicalToday(dayStartHour);
  const todayText = useMemo(() => {
    void hookTodayText;
    return formatLogicalDate(undefined, dayStartHour);
  }, [dayStartHour, hookTodayText]);
  const [selectedDate, setSelectedDate] = useState(() => resolveInitialSelectedDate(restoreState, 0));
  const hasCustomDateRef = useRef(Boolean(restoreState?.selectedDate && parseStrictDateInput(restoreState.selectedDate)));

  useEffect(() => {
    if (!hasCustomDateRef.current) {
      setSelectedDate((prev) => (prev.format('YYYY-MM-DD') === todayText ? prev : dayjs(todayText)));
    }
  }, [todayText]);

  const syncDayStartHour = useCallback((nextRawHour?: number) => {
    const nextHour = normalizeDayStartHour(nextRawHour);
    setDayStartHour(nextHour);
    if (!hasCustomDateRef.current) {
      setSelectedDate(resolveLogicalDate(undefined, nextHour));
    }
  }, []);

  useEffect(() => {
    let active = true;
    const loadSettings = async () => {
      try {
        const db = await getDB();
        if (!active) return;
        syncDayStartHour(db.settings?.schedule?.dayStartHour);
      } catch (error) {
        console.error('Failed to load schedule dayStartHour:', error);
      }
    };
    void loadSettings();

    const handleDbUpdated = (event: Event) => {
      const detail = (event as CustomEvent).detail as { key?: string; value?: unknown } | undefined;
      if (detail?.key !== 'settings') {
        return;
      }
      if (detail.value && typeof detail.value === 'object') {
        const settings = detail.value as AppSettings;
        syncDayStartHour(settings.schedule?.dayStartHour);
        return;
      }
      void loadSettings();
    };
    window.addEventListener(DB_UPDATED_EVENT, handleDbUpdated);
    return () => {
      active = false;
      window.removeEventListener(DB_UPDATED_EVENT, handleDbUpdated);
    };
  }, [syncDayStartHour]);

  useEffect(() => {
    if (!initialSection) {
      return;
    }
    setActiveSection(initialSection);
    onInitialSectionConsumed?.();
  }, [initialSection, onInitialSectionConsumed]);

  useEffect(() => {
    if (!restoreState) {
      return;
    }

    let applied = false;
    if (restoreState.selectedDate) {
      const parsedRestoreDate = parseStrictDateInput(restoreState.selectedDate);
      if (parsedRestoreDate) {
        hasCustomDateRef.current = true;
        setSelectedDate(parsedRestoreDate);
      } else {
        hasCustomDateRef.current = false;
        setSelectedDate(resolveLogicalDate(undefined, dayStartHour));
      }
      applied = true;
    }
    if (restoredSection) {
      setActiveSection(restoredSection);
      applied = true;
    }
    if (applied) {
      onRestoreStateApplied?.();
    }
  }, [dayStartHour, onRestoreStateApplied, restoreState, restoredSection]);

  useEffect(() => {
    try { window.localStorage.setItem(SECTION_STORAGE_KEY, activeSection); } catch { /* ignore quota */ }
  }, [activeSection]);

  const handleSelectedDateChange = useCallback((nextDate: Dayjs) => {
    hasCustomDateRef.current = nextDate.format('YYYY-MM-DD') !== todayText;
    setSelectedDate(nextDate);
  }, [todayText]);

  const handleTodayClick = useCallback(() => {
    hasCustomDateRef.current = false;
    setSelectedDate(resolveLogicalDate(undefined, dayStartHour));
  }, [dayStartHour]);

  const selectedDateText = selectedDate.format('YYYY-MM-DD');
  const isToday = selectedDateText === todayText;

  useEffect(() => {
    onAIContextStateChange?.({
      selectedDate: selectedDateText,
      activeSection,
    });
  }, [activeSection, onAIContextStateChange, selectedDateText]);

  return (
    <HealthRecordScene
      activeSection={activeSection}
      selectedDate={selectedDate}
      selectedDateText={selectedDateText}
      todayText={todayText}
      isToday={isToday}
      onSectionChange={setActiveSection}
      onTodayClick={handleTodayClick}
      onSelectedDateChange={handleSelectedDateChange}
    >
      {activeSection === 'sleep' ? (
        <SleepHealthSection
          selectedDate={selectedDate}
          todayText={todayText}
          onSelectDate={handleSelectedDateChange}
        />
      ) : (
        <DietHealthSection
          selectedDate={selectedDate}
          todayText={todayText}
          dayStartHour={dayStartHour}
          onNavigateToStatistics={onNavigateToStatistics}
        />
      )}
    </HealthRecordScene>
  );
};

export default HealthRecordPage;
