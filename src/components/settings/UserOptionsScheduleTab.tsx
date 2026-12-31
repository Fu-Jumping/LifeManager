import React, { useEffect, useRef } from 'react';
import { App, Select } from 'antd';
import { formatDate } from '../../utils/dateFormatting';
import { getDB } from '../../services/db';
import { findOverlappingSemesterPairs } from '../../shared/courseVisibility';
import { paperFloatingPanelClassNames } from '../paper';
import type { AppSettings, AppSettingsPatch } from '../../types';
import {
  SettingsGroup,
  SettingsRow,
  SettingsSection,
  SettingsSegmentedRadio,
} from './SettingsControls';
import type { SettingsSearchMatchState } from './settingsSearch';
import type { CommitSettingsOptions } from './useSettingsAutosave';

interface UserOptionsScheduleTabProps {
  settings: AppSettings;
  search: SettingsSearchMatchState;
  sectionRef?: (node: HTMLElement | null) => void;
  onCommit: (patch: AppSettingsPatch | null, options?: CommitSettingsOptions) => void;
}

const selectPopupClassNames = {
  popup: { root: `${paperFloatingPanelClassNames.select} settings-paper-floating` },
};

const START_HOUR_OPTIONS = Array.from({ length: 24 }, (_, hour) => ({
  value: hour,
  label: `${String(hour).padStart(2, '0')}:00`,
}));

const DAY_START_OPTIONS = Array.from({ length: 13 }, (_, hour) => ({
  value: hour,
  label: `${String(hour).padStart(2, '0')}:00`,
}));

const WEEK_START_OPTIONS = [
  { value: 1 as const, label: '周一' },
  { value: 0 as const, label: '周日' },
];

const TIME_FORMAT_OPTIONS = [
  { value: '24h' as const, label: '24 小时制' },
  { value: '12h' as const, label: '12 小时制' },
];

const DATE_SEPARATOR_OPTIONS = [
  { value: '-' as const, label: '-' },
  { value: '/' as const, label: '/' },
  { value: '.' as const, label: '.' },
];

const DATE_FORMAT_TILES: ReadonlyArray<{
  value: AppSettings['schedule']['dateFormat'];
  hint: string;
}> = [
  { value: 'YYYY-MM-DD', hint: '年 - 月 - 日' },
  { value: 'YYYY年MM月DD日', hint: '中文年月日' },
  { value: 'MM/DD/YYYY', hint: '月 - 日 - 年' },
  { value: 'DD.MM.YYYY', hint: '日 - 月 - 年' },
];

const SAMPLE_DATE = new Date(2026, 11, 24, 21, 30, 0);

const getDayStartDescription = (dayStartHour: number): string => {
  if (dayStartHour <= 0) {
    return '每天 00:00 起算新的一天';
  }
  const startStr = `${String(dayStartHour).padStart(2, '0')}:00`;
  const prevEndStr = `${String(dayStartHour - 1).padStart(2, '0')}:59`;
  return `每天 ${startStr} 起算新的一天，00:00–${prevEndStr} 的记录归入前一天`;
};

const UserOptionsScheduleTab: React.FC<UserOptionsScheduleTabProps> = ({
  settings,
  search,
  sectionRef,
  onCommit,
}) => {
  const { message } = App.useApp();
  const mountedRef = useRef(true);
  const overlapCheckSeqRef = useRef(0);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      overlapCheckSeqRef.current += 1;
    };
  }, []);
  const { schedule } = settings;
  const isChineseFormat = schedule.dateFormat === 'YYYY年MM月DD日';
  const endHourOptions = Array.from({ length: 24 - schedule.startHour }, (_, idx) => {
    const hour = schedule.startHour + 1 + idx;
    return { value: hour, label: `${String(hour).padStart(2, '0')}:00` };
  });

  const sampleDateText = formatDate(SAMPLE_DATE, settings);
  const sampleTimeText = schedule.timeFormat === '12h' ? '9:30 PM' : '21:30';

  return (
    <SettingsSection
      id="schedule"
      title="时间与日程"
      hidden={!search.matchesSection('schedule')}
      sectionRef={sectionRef}
    >
      <SettingsGroup title="日程与换日规则" hidden={!search.matchesGroup('schedule-rules')}>
        <SettingsRow
          name="周历显示范围"
          description="周历视图默认显示的时间段"
          stackNarrow
          hidden={!search.matchesItem('schedule-range')}
          controlClassName="time-range-control"
          control={(
            <>
              <Select
                aria-label="周历开始时间"
                value={schedule.startHour}
                options={START_HOUR_OPTIONS}
                classNames={selectPopupClassNames}
                style={{ width: 114, minWidth: 114 }}
                onChange={(nextStart) => onCommit({
                  schedule: {
                    startHour: nextStart,
                    endHour: schedule.endHour <= nextStart
                      ? Math.min(24, nextStart + 1)
                      : schedule.endHour,
                  },
                }, { immediate: true })}
              />
              <span className="range-sep">至</span>
              <Select
                aria-label="周历结束时间"
                value={schedule.endHour}
                options={endHourOptions}
                classNames={selectPopupClassNames}
                style={{ width: 114, minWidth: 114 }}
                onChange={(nextEnd) => onCommit({
                  schedule: { endHour: nextEnd },
                }, { immediate: true })}
              />
            </>
          )}
        />

        <SettingsRow
          name="每周起始日"
          description="影响日历、周历与周复盘统计范围"
          hidden={!search.matchesItem('schedule-week-start')}
          control={(
            <SettingsSegmentedRadio
              name="lm-opt-start-of-week"
              ariaLabel="每周起始日"
              options={WEEK_START_OPTIONS}
              value={schedule.startOfWeek}
              onChange={(startOfWeek) => {
                onCommit({
                  schedule: { startOfWeek },
                }, { immediate: true });
                const checkSeq = ++overlapCheckSeqRef.current;
                void (async () => {
                  try {
                    const db = await getDB();
                    if (!mountedRef.current || overlapCheckSeqRef.current !== checkSeq) {
                      return;
                    }
                    const overlaps = findOverlappingSemesterPairs(db?.semesters, startOfWeek);
                    if (overlaps.length > 0) {
                      const [firstA, firstB] = overlaps[0];
                      const extra = overlaps.length > 1 ? `（共 ${overlaps.length} 组）` : '';
                      message.warning(
                        `按新起始日计算，学期「${firstA.name}」与「${firstB.name}」的日期区间出现重叠${extra}，请前往学期配置检查`,
                        6,
                      );
                    }
                  } catch {
                    // 设置已保存；重叠提示读取失败时不阻断切换。
                  }
                })();
              }}
            />
          )}
        />

        <SettingsRow
          name="新的一天"
          description={getDayStartDescription(schedule.dayStartHour)}
          hidden={!search.matchesItem('schedule-day-start')}
          control={(
            <Select
              aria-label="新的一天"
              value={schedule.dayStartHour}
              options={DAY_START_OPTIONS}
              classNames={selectPopupClassNames}
              style={{ width: 114, minWidth: 114 }}
              onChange={(dayStartHour) => onCommit({
                schedule: { dayStartHour },
              }, { immediate: true })}
            />
          )}
        />
      </SettingsGroup>

      <SettingsGroup
        title="日期与时间格式"
        hidden={!search.matchesGroup('date-format')}
        headRight={(
          <span
            className="set-group__meta set-group__meta--tabular"
            aria-live="polite"
            data-testid="date-sample-text"
          >
            示例：{sampleDateText} · {sampleTimeText}
          </span>
        )}
      >
        <SettingsRow
          name="时间制"
          description="软件内时间的显示方式"
          stackNarrow
          hidden={!search.matchesItem('schedule-time-format')}
          control={(
            <SettingsSegmentedRadio
              name="lm-opt-time-format"
              ariaLabel="时间制"
              options={TIME_FORMAT_OPTIONS}
              value={schedule.timeFormat}
              onChange={(timeFormat) => onCommit({
                schedule: { timeFormat },
              }, { immediate: true })}
            />
          )}
        />

        <div className="set-block" hidden={!search.matchesItem('schedule-date-format')}>
          <div className="set-row__copy">
            <span className="set-row__name">日期顺序</span>
            <span className="set-row__desc">任务、日历与统计页中的日期显示格式</span>
          </div>
          <div className="format-grid" role="radiogroup" aria-label="日期顺序">
            {DATE_FORMAT_TILES.map((tile) => {
              const sampleForTile = formatDate(SAMPLE_DATE, {
                ...settings,
                schedule: {
                  ...settings.schedule,
                  dateFormat: tile.value,
                },
              });
              return (
                <label key={tile.value} className="format-tile">
                  <input
                    type="radio"
                    name="lm-opt-date-format"
                    value={tile.value}
                    checked={schedule.dateFormat === tile.value}
                    onChange={() => onCommit({
                      schedule: { dateFormat: tile.value },
                    }, { immediate: true })}
                  />
                  <strong>{sampleForTile}</strong>
                  <span>{tile.hint}</span>
                </label>
              );
            })}
          </div>
        </div>

        <SettingsRow
          name="日期分隔符"
          description={isChineseFormat ? '中文年月日格式固定使用「年月日」，无需分隔符' : '数字日期中连接年月日的符号'}
          disabled={isChineseFormat}
          hidden={!search.matchesItem('schedule-date-sep')}
          control={(
            <SettingsSegmentedRadio
              name="lm-opt-date-separator"
              ariaLabel="日期分隔符"
              mono
              disabled={isChineseFormat}
              options={DATE_SEPARATOR_OPTIONS}
              value={schedule.dateSeparator}
              onChange={(dateSeparator) => onCommit({
                schedule: { dateSeparator },
              }, { immediate: true })}
            />
          )}
        />
      </SettingsGroup>
    </SettingsSection>
  );
};

export default UserOptionsScheduleTab;
