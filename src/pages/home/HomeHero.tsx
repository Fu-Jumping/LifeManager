import React, { useEffect, useState } from 'react';
import { Calendar, Popover } from 'antd';
import dayjs from 'dayjs';

import { homeV1Assets } from '../../assets/home-v1/homeV1AssetManifest';
import { DSCalendarWeek, DSWeeklySummaryCard } from '../../components/design-system';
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
  username: string;
  quote: string;
  metrics: HomeMetrics;
  onSelectToday: () => void;
  onSelectYesterday: () => void;
  onSelectPast: (date: string) => void;
  onOpenWeek: () => void;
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
  username,
  quote,
  metrics,
  onSelectToday,
  onSelectYesterday,
  onSelectPast,
  onOpenWeek,
}) => {
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [calendarValue, setCalendarValue] = useState(() => dayjs(viewMode === 'past' ? pastDate : currentDate));

  useEffect(() => {
    setCalendarValue(dayjs(viewMode === 'past' ? pastDate : currentDate));
  }, [currentDate, pastDate, viewMode, datePickerOpen]);
  const greeting = normalizeGreetingTitle(greetingTitle) || '你好';
  let greetingLine = greeting;
  if (username) {
    if (greeting.includes(`@${username}`)) {
      greetingLine = greeting;
    } else if (greeting.includes(username)) {
      greetingLine = greeting.replace(username, `@${username}`);
    } else {
      greetingLine = `${greeting}，@${username}`;
    }
  }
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
            classNames={{ root: 'paper-floating' }}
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
                    onClick={() => setDatePickerOpen(true)}
                  >
                    自选
                  </button>
                </div>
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
            )}
          >
            <button
              type="button"
              className="lm-home-date-button"
              data-testid="home-summary-date-button"
              aria-expanded={datePickerOpen}
              aria-label="选择日期"
            >
              <img src={homeV1Assets.calendarIcon} alt="" />
              <span className="lm-home-date-button__label">
                <span>{dateLabel}</span>
                <span className="lm-home-date-button__weekday">{weekdayLabel}</span>
              </span>
              <img src={homeV1Assets.chevronDownIcon} alt="" />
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

          <DSWeeklySummaryCard
            title="本周总结"
            size={16}
            className="lm-home-week-summary"
            aria-label="打开周历写下本周总结"
            data-testid="home-week-review-entry"
            onClick={onOpenWeek}
          />
        </div>

        <h1 className="lm-home-hero__title">
          <span className="lm-home-hero__title-line">{greetingLine}</span>
          <span className="lm-home-hero__title-line">写下你的今日总结吧。</span>
        </h1>

        <div className="lm-home-hero__quote" data-testid="home-summary-quote">
          <span className="lm-home-hero__quote-text">“{quote}”</span>
        </div>
      </div>

      <div className="lm-home-hero__metrics" data-testid="home-summary-metrics">
        <div className="lm-home-metric">
          <img className="lm-home-metric__icon" src={homeV1Assets.metricFocus} alt="" />
          <div className="lm-home-metric__copy">
            <span className="lm-home-metric__label">专注时长</span>
            <span className="lm-home-metric__value">
              <HomeDuration value={focusDuration} size="lg" />
            </span>
          </div>
        </div>

        <div className="lm-home-metric">
          <img className="lm-home-metric__icon" src={homeV1Assets.metricTasks} alt="" />
          <div className="lm-home-metric__copy">
            <span className="lm-home-metric__label">完成计划</span>
            <span className="lm-home-metric__value">
              <span>{metrics.completedTasks}</span>
              <span className="is-unit">/{metrics.totalTasks}</span>
            </span>
          </div>
        </div>

        <div className="lm-home-metric">
          <img className="lm-home-metric__icon" src={homeV1Assets.metricJournal} alt="" />
          <div className="lm-home-metric__copy">
            <span className="lm-home-metric__label">今日记录</span>
            <span className="lm-home-metric__value">
              <span>{metrics.journalChars}</span>
              <span className="is-unit">字</span>
            </span>
          </div>
        </div>

        <div className="lm-home-metric">
          <img className="lm-home-metric__icon" src={homeV1Assets.metricPlans} alt="" />
          <div className="lm-home-metric__copy">
            <span className="lm-home-metric__label">添加计划</span>
            <span className="lm-home-metric__value">
              <span>{metrics.planCount}</span>
              <span className="is-unit">个</span>
            </span>
          </div>
        </div>
      </div>
    </section>
  );
};

export default HomeHero;
