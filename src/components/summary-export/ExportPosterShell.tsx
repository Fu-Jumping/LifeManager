import React from 'react';
import homeV1Assets from '../../assets/home-v1/homeV1AssetManifest';
import { APP_BRAND_NAME } from '../../shared/brand';
import {
  buildExportRootCssVars,
  type ExportColorMode,
  type ExportPalette,
} from './exportThemeTokens';
import { formatExportDurationParts, formatExportTimestamp } from './exportFormatters';
import type { ThemeMode } from '../../context/ThemeContext';
import './SummaryExport.css';

export const ExportDurationValue: React.FC<{ minutes: number }> = ({ minutes }) => {
  const { hours, mins } = formatExportDurationParts(minutes);
  if (hours > 0 && mins > 0) {
    return (
      <>
        {hours}
        <span className="lm-export-unit">h</span>
        {String(mins).padStart(2, '0')}
        <span className="lm-export-unit">min</span>
      </>
    );
  }
  if (hours > 0) {
    return (
      <>
        {hours}
        <span className="lm-export-unit">h</span>
      </>
    );
  }
  return (
    <>
      {mins}
      <span className="lm-export-unit">min</span>
    </>
  );
};

const buildPaperNoiseDataUri = (opacity: number): string =>
  `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='180' viewBox='0 0 180 180'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='180' height='180' filter='url(%23n)' opacity='${opacity}'/%3E%3C/svg%3E")`;

export interface ExportPosterShellProps {
  id: string;
  testId: string;
  theme: ThemeMode;
  colorMode: ExportColorMode;
  palette: ExportPalette;
  showPalmShadow?: boolean;
  extraAttrs?: Record<string, string | number | undefined>;
  children: React.ReactNode;
}

export const ExportPosterShell: React.FC<ExportPosterShellProps> = ({
  id,
  testId,
  theme,
  colorMode,
  palette,
  showPalmShadow = false,
  extraAttrs,
  children,
}) => {
  const rootStyle: React.CSSProperties = {
    ...buildExportRootCssVars(palette),
    width: 1080,
    backgroundColor: palette.bg,
    backgroundImage: buildPaperNoiseDataUri(palette.paperNoiseOpacity),
    backgroundRepeat: 'repeat',
    backgroundSize: '180px 180px',
  };

  return (
    <div
      id={id}
      data-testid={testId}
      data-theme={theme}
      data-color-mode={colorMode}
      {...extraAttrs}
      className="lm-export-poster"
      style={rootStyle}
    >
      <div className="lm-export-poster__glow" aria-hidden="true" />
      {showPalmShadow ? (
        <img
          className="lm-export-poster__palm-shadow"
          src={homeV1Assets.palmShadow}
          alt=""
          aria-hidden="true"
          crossOrigin="anonymous"
        />
      ) : null}
      <div className="lm-export-content">{children}</div>
    </div>
  );
};

export const ExportPosterFooter: React.FC<{ now?: Date }> = ({ now }) => {
  const timestamp = React.useMemo(() => formatExportTimestamp(now), [now]);
  return (
    <footer className="lm-export-footer">
      <span className="lm-export-footer__brand">
        <img src={homeV1Assets.appLogo} alt={APP_BRAND_NAME} crossOrigin="anonymous" />
        <span>{APP_BRAND_NAME}</span>
      </span>
      <span className="lm-export-footer__time">{timestamp}</span>
    </footer>
  );
};

export const ExportHealthSummaryGrid: React.FC<{
  sleepStats?: {
    avgDuration: number;
    avgQuality: number;
    totalRecords: number;
    influence?: {
      positive: { name: string; impact: number }[];
      negative: { name: string; impact: number }[];
    };
  };
  dietStats?: {
    totalWater: number;
    avgWater: number;
    totalMeals: number;
    takeoutRate: number;
    totalCost: number;
  };
  periodDays: number;
}> = ({ sleepStats, dietStats, periodDays }) => {
  const hasSleepInfluence = Boolean(
    sleepStats?.influence
    && (sleepStats.influence.positive.length > 0 || sleepStats.influence.negative.length > 0),
  );
  const hasDiet = Boolean(dietStats);

  if (!hasSleepInfluence && !hasDiet) {
    return null;
  }

  const blockCount = Number(hasSleepInfluence) + Number(hasDiet);

  return (
    <div className={`lm-export-health-summary-grid${blockCount === 1 ? ' is-single' : ''}`}>
      {hasSleepInfluence && sleepStats?.influence ? (
        <div className="lm-export-tint-block">
          <div className="lm-export-tint-block__head">
            <span className="lm-export-tint-block__title">睡眠关联因素</span>
            <span className="lm-export-tint-block__meta">基于 {sleepStats.totalRecords} 条记录均分对比</span>
          </div>
          <div className="lm-export-sleep-factors">
            <div className="lm-export-sleep-factor-col">
              <h4>正向关联</h4>
              {sleepStats.influence.positive.length ? (
                sleepStats.influence.positive.map((item) => (
                  <div className="lm-export-sleep-factor-row" key={item.name}>
                    <span>{item.name}</span>
                    <span className="lm-export-sq-tag lm-export-sq-tag--accent">
                      +{Number(item.impact).toFixed(1)}%
                    </span>
                  </div>
                ))
              ) : (
                <div className="lm-export-sleep-factor-row">
                  <span style={{ color: 'var(--lm-export-text-tertiary)' }}>暂无样本</span>
                </div>
              )}
            </div>
            <div className="lm-export-sleep-factor-col">
              <h4>负向关联</h4>
              {sleepStats.influence.negative.length ? (
                sleepStats.influence.negative.map((item) => (
                  <div className="lm-export-sleep-factor-row" key={item.name}>
                    <span>{item.name}</span>
                    <span className="lm-export-sq-tag lm-export-sq-tag--warn">
                      {Number(item.impact).toFixed(1)}%
                    </span>
                  </div>
                ))
              ) : (
                <div className="lm-export-sleep-factor-row">
                  <span style={{ color: 'var(--lm-export-text-tertiary)' }}>暂无样本</span>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}
      {hasDiet && dietStats ? (
        <div className="lm-export-tint-block">
          <div className="lm-export-tint-block__head">
            <span className="lm-export-tint-block__title">饮食与饮水汇总</span>
            <span className="lm-export-tint-block__meta">统计周期 {periodDays} 天</span>
          </div>
          <div className="lm-export-diet-mini">
            <div className="lm-export-diet-mini__item">
              <span>区间总饮水</span>
              <strong>{Math.round(dietStats.totalWater).toLocaleString()} ml</strong>
            </div>
            <div className="lm-export-diet-mini__item">
              <span>记录用餐次数</span>
              <strong>{dietStats.totalMeals} 次</strong>
            </div>
            <div className="lm-export-diet-mini__item">
              <span>外卖占比</span>
              <strong>{dietStats.takeoutRate}%</strong>
            </div>
            <div className="lm-export-diet-mini__item">
              <span>饮食总支出</span>
              <strong>{dietStats.totalCost.toLocaleString('zh-CN', { maximumFractionDigits: 2 })} 元</strong>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
};
