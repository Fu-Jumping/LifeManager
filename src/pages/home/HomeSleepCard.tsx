import React from 'react';

import { homeV1Assets } from '../../assets/home-v1/homeV1AssetManifest';
import HomeCardShell from './HomeCardShell';
import { buildHomeDuration } from './homeModel';
import type { HomeSleepView } from './homeModel';
import { HomeDuration, HomeEmpty } from './HomePrimitives';
import { DSTimeDivider, FigmaIcon } from '../../components/design-system';

type HomeSleepCardProps = {
  view: HomeSleepView;
  onOpenHealth: () => void;
};

const HomeSleepCard: React.FC<HomeSleepCardProps> = ({ view, onOpenHealth }) => {
  const jumpAction = (
    <button
      type="button"
      className="lm-home-card__jump"
      data-testid="home-jump-sleep-btn"
      aria-label="前往健康记录查看睡眠"
      onClick={onOpenHealth}
    >
      <span>健康记录</span>
      <FigmaIcon name="chevron-right" size={12} />
    </button>
  );

  if (!view.record) {
    return (
      <HomeCardShell
        title="昨夜睡眠"
        icon={homeV1Assets.cardSleep}
        variant="section"
        testId="home-sleep-card"
        className="lm-home-card--sleep"
        actions={jumpAction}
      >
        <HomeEmpty
          title="昨晚还没有睡眠记录"
          actionLabel="记录睡眠"
          onAction={onOpenHealth}
          testId="home-sleep-empty"
        />
      </HomeCardShell>
    );
  }

  const delta = view.yesterdayDeltaMinutes;
  const showDeltaTrend = delta !== null && delta !== 0;
  const deltaDirection = delta !== null && delta < 0 ? 'down' : 'up';
  const deltaPrefix = delta === null
    ? '较昨天'
    : delta === 0
      ? '较昨天'
      : delta < 0
        ? '比昨天少睡'
        : '比昨天多睡';
  const weekDiff = view.weekAverageMinutes !== null
    ? view.duration.minutes - view.weekAverageMinutes
    : 0;

  return (
    <HomeCardShell
      title="昨夜睡眠"
      icon={homeV1Assets.cardSleep}
      variant="section"
      testId="home-sleep-card"
      className="lm-home-card--sleep"
      actions={jumpAction}
    >
      <div className="lm-home-sleep__main">
        <div className="lm-home-sleep__value">
          <div className="lm-home-sleep__duration">
            <HomeDuration value={view.duration} size="md" />
            {showDeltaTrend ? (
              <img
                src={deltaDirection === 'up' ? homeV1Assets.trendUpIcon : homeV1Assets.trendDownIcon}
                alt=""
                className="lm-home-sleep__trend"
              />
            ) : null}
          </div>
          {view.bedTime && view.wakeTime ? (
            <DSTimeDivider
              start={view.bedTime}
              end={view.wakeTime}
              size={12}
              className="lm-home-sleep__range"
              aria-label={`入睡 ${view.bedTime}，起床 ${view.wakeTime}`}
              data-testid="home-sleep-range"
            />
          ) : (
            <span className="lm-home-sleep__range">{view.rangeLabel}</span>
          )}
        </div>

        {view.qualityLabel ? (
          <div className="lm-home-sleep__quality" data-tone={view.qualityTone}>
            {view.showQualitySmiley ? (
              <img src={homeV1Assets.smileyIcon} alt="" className="lm-home-sleep__smiley" />
            ) : null}
            <span>{view.qualityLabel}</span>
          </div>
        ) : null}
      </div>

      <div className="lm-home-sleep__compare">
        <div className="lm-home-sleep__compare-cell">
          <span className="lm-home-sleep__compare-label">{deltaPrefix}</span>
          {view.isNapOnly ? (
            <span className="lm-home-delta__fallback">仅午睡记录</span>
          ) : delta === null ? (
            <span className="lm-home-delta__fallback">昨天无记录</span>
          ) : delta === 0 ? (
            <span className="lm-home-delta__fallback">与昨天持平</span>
          ) : (
            <HomeDuration value={buildHomeDuration(Math.abs(delta))} size="sm" />
          )}
        </div>
        <div className="lm-home-sleep__compare-cell">
          <span className="lm-home-sleep__compare-label">近 7 天平均</span>
          <span className="lm-home-sleep__average">
            {view.weekAverageDuration ? (
              <>
                <HomeDuration value={view.weekAverageDuration} size="sm" />
                {!view.isNapOnly && weekDiff !== 0 ? (
                  <img
                    src={weekDiff > 0 ? homeV1Assets.trendUpSmallIcon : homeV1Assets.trendDownIcon}
                    alt=""
                    className="lm-home-sleep__week-trend"
                  />
                ) : null}
              </>
            ) : (
              <span className="lm-home-delta__fallback">—</span>
            )}
          </span>
        </div>
      </div>

      {view.warning ? (
        <div className="lm-home-sleep__warning" data-testid="home-sleep-warning">
          <img src={homeV1Assets.warningIcon} alt="" />
          <span>{view.warning}</span>
        </div>
      ) : null}
    </HomeCardShell>
  );
};

export default React.memo(HomeSleepCard);
