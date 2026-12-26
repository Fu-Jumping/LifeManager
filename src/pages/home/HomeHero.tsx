import React, { useEffect, useRef, useState } from 'react';
import { Calendar, Popover } from 'antd';
import dayjs from 'dayjs';

import { homeV1Assets } from '../../assets/home-v1/homeV1AssetManifest';
import { DSCalendarWeek, FigmaIcon } from '../../components/design-system';
import { paperFloatingPanelClassNames } from '../../components/paper';
import { buildHomeDuration } from './homeModel';
import type { HomeMetrics } from './homeModel';
import { HomeDuration } from './HomePrimitives';

type HomeHeroProps = {
  dateLabel: string;
  weekdayLabel: string;
  weekLabel: string;
  currentDate: string;
  pastDate: string;
  viewMode: 'today' | 'yesterday' | 'past';
  greetingTitle: string;
  quote: string;
  metrics: HomeMetrics;
  showTomorrowPlan?: boolean;
  exporting?: boolean;
  onSelectToday: () => void;
  onSelectYesterday: () => void;
  onSelectPast: (date: string) => void;
  onOpenWeek: () => void;
  onOpenTomorrowPlan?: () => void;
  onExportSummary?: () => void;
};

const normalizeGreetingTitle = (value: string): string => (
  value.replace(/[，,。.!！?？\s]+$/u, '').trim()
);

const HomeHero: React.FC<HomeHeroProps> = ({
  dateLabel,
  weekdayLabel,
  weekLabel,
  currentDate,
  pastDate,
  viewMode,
  greetingTitle,
  quote,
  metrics,
  showTomorrowPlan = false,
  exporting = false,
  onSelectToday,
  onSelectYesterday,
  onSelectPast,
  onOpenWeek,
  onOpenTomorrowPlan,
  onExportSummary,
}) => {
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [calendarValue, setCalendarValue] = useState(() => dayjs(viewMode === 'past' ? pastDate : currentDate));
  const calendarContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setCalendarValue(dayjs(viewMode === 'past' ? pastDate : currentDate));
  }, [currentDate, pastDate, viewMode, datePickerOpen]);

  const focusCalendar = () => {
    const container = calendarContainerRef.current;
    if (!container) return;
    const focusTarget = (
      container.querySelector<HTMLElement>('.ant-picker-cell-selected, [tabindex="0"], select, button')
      ?? container
    );
    focusTarget.focus();
  };

  const greetingLine = normalizeGreetingTitle(greetingTitle) || '你好';
  const focusDuration = buildHomeDuration(metrics.focusMinutes);

  const selectMode = (mode: 'today' | 'yesterday') => {
    if (mode === 'today') onSelectToday();
    else onSelectYesterday();
    setDatePickerOpen(false);
  };

  return (
    <section className="lm-home-hero" data-testid="home-summary-hero">
      <div className="lm-home-hero__main">
        <div className="lm-home-hero__topline">
          <Popover
            open={datePickerOpen}
            onOpenChange={setDatePickerOpen}
            trigger="click"
            placement="bottomLeft"
            classNames={{ root: `paper-floating ${paperFloatingPanelClassNames.dropdown}` }}
            content={(
              <div className="lm-home-date-popover" data-testid="home-summary-date-popover">
                <div className="lm-home-date-modes" role="group" aria-label="切换日期">
                  <button
                    type="button"
                    data-testid="home-summary-view-today"
                    aria-pressed={viewMode === 'today'}
                    className={`lm-home-date-mode${viewMode === 'today' ? ' is-active' : ''}`}
                    onClick={() => selectMode('today')}
                  >
                    今日
                  </button>
                  <button
                    type="button"
                    data-testid="home-summary-view-yesterday"
                    aria-pressed={viewMode === 'yesterday'}
                    className={`lm-home-date-mode${viewMode === 'yesterday' ? ' is-active' : ''}`}
                    onClick={() => selectMode('yesterday')}
                  >
                    昨日
                  </button>
                  <button
                    type="button"
                    data-testid="home-summary-view-past"
                    aria-pressed={viewMode === 'past'}
                    className={`lm-home-date-mode${viewMode === 'past' ? ' is-active' : ''}`}
                    onClick={() => {
                      setDatePickerOpen(true);
                      focusCalendar();
                    }}
                  >
                    自选
                  </button>
                </div>
                <div ref={calendarContainerRef} tabIndex={-1}>
                  <Calendar
                    fullscreen={false}
                    value={calendarValue}
                    onPanelChange={(date) => {
                      setCalendarValue(date);
                    }}
                    onSelect={(date, info) => {
                      if (info?.source === 'date' || !info?.source) {
                        onSelectPast(date.format('YYYY-MM-DD'));
                        setDatePickerOpen(false);
                        return;
                      }
                      setCalendarValue(date);
                    }}
                  />
                </div>
              </div>
            )}
          >
            <button
              type="button"
              className="lm-home-date-button"
              data-testid="home-summary-date-button"
              aria-expanded={datePickerOpen}
              aria-label={`选择日期，当前 ${dateLabel} ${weekdayLabel}`}
            >
              <img src={homeV1Assets.calendarIcon} width={16} height={16} decoding="async" alt="" />
              <span className="lm-home-date-button__label">
                <span>{dateLabel}</span>
                <span className="lm-home-date-button__weekday">{weekdayLabel}</span>
              </span>
              <img className="lm-home-date-button__chevron" src={homeV1Assets.chevronDownIcon} width={16} height={16} decoding="async" alt="" />
            </button>
          </Popover>

          <button
            type="button"
            className="lm-home-week-chip"
            data-testid="home-week-view-entry"
            aria-label={`打开周历，查看${weekLabel}`}
            onClick={onOpenWeek}
          >
            <DSCalendarWeek label={weekLabel} size={16} tone="muted" />
          </button>

          <span className="lm-home-hero__topline-sep" aria-hidden="true" />

          <button
            type="button"
            className="lm-home-export-btn"
            disabled={Boolean(exporting) || !onExportSummary}
            aria-busy={Boolean(exporting) || undefined}
            data-testid="home-export-summary-image"
            aria-label="导出长图"
            title="导出当日总结长图"
            onClick={onExportSummary}
          >
            <FigmaIcon
              name={exporting ? 'loader' : 'download'}
              size={13}
              spin={Boolean(exporting)}
              aria-hidden
            />
            <span>{exporting ? '导出中…' : '导出长图'}</span>
          </button>
        </div>

        <h1 className="lm-home-hero__title">
          <span className="lm-home-hero__title-line" title={greetingLine}>{greetingLine}</span>
          <span className="lm-home-hero__title-line">写下你的今日总结吧。</span>
        </h1>

        <div className="lm-home-hero__quote" data-testid="home-summary-quote">
          <span className="lm-home-hero__quote-text" title={quote ? `“${quote}”` : undefined}>
            “{quote}”
          </span>
        </div>
      </div>

      <div className="lm-home-hero__metrics" data-testid="home-summary-metrics">
        <div className="lm-home-metric">
          <img className="lm-home-metric__icon" src={homeV1Assets.metricFocus} width={32} height={32} decoding="async" alt="" />
          <div className="lm-home-metric__copy">
            <span className="lm-home-metric__label">专注时长</span>
            <span className="lm-home-metric__value" title={focusDuration.text}>
              <HomeDuration value={focusDuration} size="lg" />
            </span>
          </div>
        </div>

        <div className="lm-home-metric">
          <img className="lm-home-metric__icon" src={homeV1Assets.metricTasks} width={32} height={32} decoding="async" alt="" />
          <div className="lm-home-metric__copy">
            <span className="lm-home-metric__label">完成计划</span>
            <span
              className="lm-home-metric__value"
              title={`${metrics.completedTasks}/${metrics.totalTasks}`}
            >
              <span>{metrics.completedTasks}</span>
              <span className="is-unit">/{metrics.totalTasks}</span>
            </span>
          </div>
        </div>

        <div className="lm-home-metric">
          <img className="lm-home-metric__icon" src={homeV1Assets.metricJournal} width={32} height={32} decoding="async" alt="" />
          <div className="lm-home-metric__copy">
            <span className="lm-home-metric__label">今日记录</span>
            <span className="lm-home-metric__value" title={`${metrics.journalChars}字`}>
              <span>{metrics.journalChars}</span>
              <span className="is-unit">字</span>
            </span>
          </div>
        </div>

        {showTomorrowPlan && onOpenTomorrowPlan ? (
          <button
            type="button"
            className="lm-home-metric lm-home-metric--interactive"
            data-testid="home-hero-tomorrow-plan"
            aria-label="打开明日计划"
            onClick={onOpenTomorrowPlan}
          >
            <img className="lm-home-metric__icon" src={homeV1Assets.metricPlans} width={32} height={32} decoding="async" alt="" />
            <div className="lm-home-metric__copy">
              <span className="lm-home-metric__label">明日计划</span>
              <span className="lm-home-metric__value" title={`${metrics.planCount}个`}>
                <span>{metrics.planCount}</span>
                <span className="is-unit">个</span>
              </span>
            </div>
          </button>
        ) : null}
      </div>
    </section>
  );
};

export default React.memo(HomeHero);
