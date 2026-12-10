import React from 'react';

import { homeV1Assets } from '../../assets/home-v1/homeV1AssetManifest';
import HomeCardShell from './HomeCardShell';
import { buildHomeDuration } from './homeModel';
import type { HomeFocusView } from './homeModel';
import { HomeDuration, HomePill } from './HomePrimitives';
import { DSFocusIndicator } from '../../components/design-system';

type HomeFocusCardProps = {
  view: HomeFocusView;
  canRecord: boolean;
  onRecord: () => void;
};

const HOME_FOCUS_TICKS = Array.from({ length: 13 }, (_, index) => index * 2);

const HomeFocusCard: React.FC<HomeFocusCardProps> = ({ view, canRecord, onRecord }) => {
  const deltaDirection = view.yesterdayDeltaMinutes === null || view.yesterdayDeltaMinutes >= 0
    ? 'up'
    : 'down';
  const deltaText = !view.hasRecords
    ? '今天还没有专注记录'
    : !view.yesterdayHasRecords
      ? '昨天无记录'
      : view.yesterdayDeltaMinutes === 0
        ? '与昨天持平'
        : `${(view.yesterdayDeltaMinutes ?? 0) > 0 ? '比昨天多' : '比昨天少'} ${buildHomeDuration(Math.abs(view.yesterdayDeltaMinutes ?? 0)).text}`;

  return (
    <HomeCardShell
      title="今日专注"
      icon={homeV1Assets.metricFocus}
      variant="section"
      testId="home-focus-card"
      className="lm-home-card--focus"
    >
      <div className="lm-home-focus__row">
        <div className="lm-home-focus__value-block">
          <div className="lm-home-focus__value">
            <DSFocusIndicator
              active={view.hasRecords}
              size={14}
              className="lm-home-focus__indicator"
              aria-label={view.hasRecords ? '今天已有专注记录' : '今天还没有专注记录'}
              data-testid="home-focus-indicator"
            />
            <HomeDuration value={view.totalDuration} size="md" />
            <img
              src={deltaDirection === 'up' ? homeV1Assets.trendUpIcon : homeV1Assets.trendDownIcon}
              alt=""
            />
          </div>
          <span className="lm-home-focus__delta">{deltaText}</span>
        </div>
        {canRecord ? (
          <HomePill
            label="记录"
            icon={homeV1Assets.plusIcon}
            variant="outline"
            onClick={onRecord}
            testId="home-focus-record"
            ariaLabel="补录专注记录"
          />
        ) : null}
      </div>

      <div className="lm-home-focus__timeline" data-testid="home-focus-timeline">
        <div className="lm-home-focus__track">
          {view.segments.map((segment, index) => (
            <span
              key={index}
              className="lm-home-focus__segment"
              style={{ left: `${segment.leftPct}%`, width: `${segment.widthPct}%` }}
            />
          ))}
          {view.nowPct !== null ? (
            <span className="lm-home-focus__now" style={{ left: `${view.nowPct}%` }} />
          ) : null}
        </div>
        <div className="lm-home-focus__ticks" aria-hidden="true">
          {HOME_FOCUS_TICKS.map((tick) => (
            <span key={tick}>{tick}</span>
          ))}
        </div>
      </div>
    </HomeCardShell>
  );
};

export default HomeFocusCard;
