import React from 'react';

import heroWeather from '../../assets/daily-summary-garden/hero-weather.png';
import heroWindow from '../../assets/daily-summary-garden/hero-window.png';
import stageBase from '../../assets/daily-summary-garden/garden-ground.png';
import focusWateringCan from '../../assets/daily-summary-garden/focus-watering-can.png';
import tomorrowFence from '../../assets/daily-summary-garden/tomorrow-fence.png';
import habitSign from '../../assets/daily-summary-garden/habit-sign.png';
import type { DailySummaryGardenCardKey } from './gardenLayout';
import type { DailySummaryGardenTone } from './gardenTheme';
import './DailySummaryGardenScene.css';

const slotWidthMap: Record<DailySummaryGardenCardKey, number> = {
  focus: 344,
  journal: 364,
  goals: 359,
  tomorrow: 359,
  sleep: 344,
  diet: 359,
};

export interface DailySummaryGardenSceneProps {
  tone: DailySummaryGardenTone;
  heroTitle: React.ReactNode;
  heroSubtitle?: React.ReactNode;
  heroQuote?: React.ReactNode;
  heroMeta?: React.ReactNode;
  heroControls?: React.ReactNode;
  primaryKeys: DailySummaryGardenCardKey[];
  secondaryKeys: DailySummaryGardenCardKey[];
  cards: Partial<Record<DailySummaryGardenCardKey, React.ReactNode>>;
  decorVisibility?: Partial<Record<DailySummaryGardenCardKey, boolean>>;
}

const renderSlotDecor = (
  key: DailySummaryGardenCardKey,
  visible = true,
) => {
  if (!visible) {
    return null;
  }

  if (key === 'focus') {
    return (
      <img className="daily-summary-garden__decor daily-summary-garden__decor--watering" src={focusWateringCan} alt="" />
    );
  }

  if (key === 'journal') {
    return null;
  }

  if (key === 'goals') {
    return <img className="daily-summary-garden__decor daily-summary-garden__decor--habit-sign" src={habitSign} alt="" />;
  }

  if (key === 'tomorrow') {
    return <img className="daily-summary-garden__decor daily-summary-garden__decor--tomorrow-fence" src={tomorrowFence} alt="" />;
  }

  return null;
};

const renderSlot = (
  key: DailySummaryGardenCardKey,
  cards: Partial<Record<DailySummaryGardenCardKey, React.ReactNode>>,
  decorVisibility?: Partial<Record<DailySummaryGardenCardKey, boolean>>,
) => {
  const content = cards[key];
  if (!content) {
    return null;
  }

  return (
    <div
      key={key}
      data-testid="daily-summary-stage-card"
      data-slot-key={key}
      className={`daily-summary-garden__slot daily-summary-garden__slot--${key}`}
    >
      {renderSlotDecor(key, decorVisibility?.[key] ?? true)}
      <div className="daily-summary-garden__slot-content">{content}</div>
    </div>
  );
};

const DailySummaryGardenScene: React.FC<DailySummaryGardenSceneProps> = ({
  tone,
  heroTitle,
  heroSubtitle,
  heroQuote,
  heroMeta,
  heroControls,
  primaryKeys,
  secondaryKeys,
  cards,
  decorVisibility,
}) => {
  const primaryGridTemplateColumns = primaryKeys
    .map((key) => `minmax(0, ${slotWidthMap[key]}fr)`)
    .join(' ');
  const secondaryGridTemplateColumns = secondaryKeys
    .map((key) => `minmax(0, ${slotWidthMap[key]}fr)`)
    .join(' ');
  const scenicStyle = { backgroundImage: `url(${heroWindow})` } satisfies React.CSSProperties;
  const stageBaseStyle = { backgroundImage: `url(${stageBase})` } satisfies React.CSSProperties;

  return (
    <div
      data-testid="daily-summary-garden"
      data-garden-tone={tone}
      data-primary-count={primaryKeys.length}
      data-secondary-count={secondaryKeys.length}
      className="daily-summary-garden"
    >
      <div className="daily-summary-garden__backdrop" />
      <div className="daily-summary-garden__scene-bg" style={stageBaseStyle} aria-hidden="true" />

      <div className="daily-summary-garden__content">
        <section className="daily-summary-garden__hero">
          <div className="daily-summary-garden__hero-scenic" style={scenicStyle} aria-hidden="true" />
          <div className="daily-summary-garden__hero-inner">
            <div className="daily-summary-garden__hero-top">
              <div className="daily-summary-garden__hero-copy-wrap">
                <img className="daily-summary-garden__hero-weather" src={heroWeather} alt="" />
                <div className="daily-summary-garden__hero-copy">
                  <h1 className="daily-summary-garden__hero-title">{heroTitle}</h1>
                  {heroSubtitle ? <div className="daily-summary-garden__hero-subtitle">{heroSubtitle}</div> : null}
                </div>
              </div>
              {heroControls ? <div className="daily-summary-garden__hero-controls">{heroControls}</div> : null}
            </div>
            <div className="daily-summary-garden__hero-bottom">
              <div className="daily-summary-garden__hero-bottom-copy">
                {heroQuote ? <div className="daily-summary-garden__hero-quote">{heroQuote}</div> : null}
                {heroMeta ? <div className="daily-summary-garden__hero-meta">{heroMeta}</div> : null}
              </div>
            </div>
          </div>
        </section>

        <section className="daily-summary-garden__stage">
          <div className="daily-summary-garden__stage-shrub-shadow" aria-hidden="true" />
          <div
            data-testid="daily-summary-primary-stage"
            className="daily-summary-garden__primary-stage"
            style={primaryGridTemplateColumns ? { gridTemplateColumns: primaryGridTemplateColumns } : undefined}
          >
            {primaryKeys.map((key) => renderSlot(key, cards, decorVisibility))}
          </div>
        </section>

        {secondaryKeys.length > 0 ? (
          <section
            data-testid="daily-summary-secondary-stage"
            className="daily-summary-garden__secondary-stage"
            style={secondaryGridTemplateColumns ? { gridTemplateColumns: secondaryGridTemplateColumns } : undefined}
          >
            {secondaryKeys.map((key) => renderSlot(key, cards, decorVisibility))}
          </section>
        ) : null}
      </div>
    </div>
  );
};

export default DailySummaryGardenScene;
