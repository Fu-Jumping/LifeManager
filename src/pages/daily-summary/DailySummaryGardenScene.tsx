import React from 'react';

import goalsBottomPlant from '../../assets/daily-summary-garden/goals-bottom-plant.png';
import heroWeather from '../../assets/daily-summary-garden/hero-weather.png';
import heroWindow from '../../assets/daily-summary-garden/hero-window.png';
import journalBottomLeaves from '../../assets/daily-summary-garden/journal-bottom-leaves.png';
import stageBase from '../../assets/daily-summary-garden/garden-ground.png';
import tomorrowFlowersFence from '../../assets/daily-summary-garden/tomorrow-flowers-fence.png';
import tomorrowVineChain from '../../assets/daily-summary-garden/tomorrow-vine-chain.png';
import tomorrowVineChainAlt from '../../assets/daily-summary-garden/tomorrow-vine-chain-alt.png';
import vineFlowerTrail from '../../assets/daily-summary-garden/vine-flower-trail.png';
import vineLeftSprig from '../../assets/daily-summary-garden/vine-left-sprig.png';
import journalCornerVine from '../../assets/daily-summary-garden/woodleaf/vine-curl-thin.png';
import tomorrowCornerVine from '../../assets/daily-summary-garden/woodleaf/vine-slim.png';
import { getGeneratedUiAssetUrl } from '../../assets/generated-ui-assets/generatedUiAssetManifest';
import type { DailySummaryGardenCardKey, DailySummaryGardenLayoutColumn, DailySummaryGardenLayoutItem } from './gardenLayout';
import './DailySummaryGardenScene.css';

export interface DailySummaryGardenSceneProps {
  heroTitle: React.ReactNode;
  heroSubtitle?: React.ReactNode;
  heroQuote?: React.ReactNode;
  heroMeta?: React.ReactNode;
  heroControls?: React.ReactNode;
  columns: DailySummaryGardenLayoutColumn[];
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
      <span
        className="daily-summary-garden__decor daily-summary-garden__botanical daily-summary-garden__botanical--focus-vine"
        style={{ backgroundImage: `url(${vineLeftSprig})` }}
        aria-hidden="true"
      />
    );
  }

  if (key === 'journal') {
    return (
      <span className="daily-summary-garden__decor-layer" aria-hidden="true">
        <img
          className="daily-summary-garden__decor daily-summary-garden__botanical daily-summary-garden__botanical--journal-left-vine"
          src={journalCornerVine}
          alt=""
        />
        <span
          className="daily-summary-garden__decor daily-summary-garden__botanical daily-summary-garden__botanical--journal-flower-trail"
          style={{ backgroundImage: `url(${vineFlowerTrail})` }}
        />
        <img
          className="daily-summary-garden__decor daily-summary-garden__botanical daily-summary-garden__botanical--journal-bottom-leaves"
          src={journalBottomLeaves}
          alt=""
        />
      </span>
    );
  }

  if (key === 'goals') {
    return (
      <img
        className="daily-summary-garden__decor daily-summary-garden__botanical daily-summary-garden__botanical--goals-bottom-plant"
        src={goalsBottomPlant}
        alt=""
        aria-hidden="true"
      />
    );
  }

  if (key === 'tomorrow') {
    return (
      <span className="daily-summary-garden__decor-layer daily-summary-garden__botanical-group--tomorrow" aria-hidden="true">
        <img
          className="daily-summary-garden__decor daily-summary-garden__botanical daily-summary-garden__botanical--tomorrow-chain daily-summary-garden__botanical--tomorrow-chain-1"
          src={tomorrowVineChain}
          alt=""
        />
        <img
          className="daily-summary-garden__decor daily-summary-garden__botanical daily-summary-garden__botanical--tomorrow-chain daily-summary-garden__botanical--tomorrow-chain-2"
          src={tomorrowVineChainAlt}
          alt=""
        />
        <img
          className="daily-summary-garden__decor daily-summary-garden__botanical daily-summary-garden__botanical--tomorrow-chain daily-summary-garden__botanical--tomorrow-chain-3"
          src={tomorrowVineChain}
          alt=""
        />
        <img
          className="daily-summary-garden__decor daily-summary-garden__botanical daily-summary-garden__botanical--tomorrow-right-vine"
          src={tomorrowCornerVine}
          alt=""
        />
        <img
          className="daily-summary-garden__decor daily-summary-garden__botanical daily-summary-garden__botanical--tomorrow-flowers"
          src={tomorrowFlowersFence}
          alt=""
        />
      </span>
    );
  }

  return null;
};

const renderSlot = (
  item: DailySummaryGardenLayoutItem,
  cards: Partial<Record<DailySummaryGardenCardKey, React.ReactNode>>,
  decorVisibility?: Partial<Record<DailySummaryGardenCardKey, boolean>>,
) => {
  const { key, size } = item;
  const content = cards[key];
  if (!content) {
    return null;
  }

  return (
    <div
      key={key}
      data-testid="daily-summary-stage-card"
      data-slot-key={key}
      data-layout-size={size}
      className={`daily-summary-garden__slot daily-summary-garden__slot--${key}`}
    >
      {renderSlotDecor(key, decorVisibility?.[key] ?? true)}
      <div className="daily-summary-garden__slot-content">{content}</div>
    </div>
  );
};

const DailySummaryGardenScene: React.FC<DailySummaryGardenSceneProps> = ({
  heroTitle,
  heroSubtitle,
  heroQuote,
  heroMeta,
  heroControls,
  columns,
  cards,
  decorVisibility,
}) => {
  const scenicStyle = { backgroundImage: `url(${heroWindow})` } satisfies React.CSSProperties;
  const stageBaseStyle = { backgroundImage: `url(${stageBase})` } satisfies React.CSSProperties;
  const stageStyle = {
    '--daily-summary-stage-column-count': Math.max(columns.length, 1),
    '--daily-summary-generated-card-texture': `url(${getGeneratedUiAssetUrl('texture-health-glass-condensation-soft')})`,
  } as React.CSSProperties;

  return (
    <div
      data-testid="daily-summary-garden"
      data-stage-column-count={columns.length}
      data-generated-ui-assets="daily-summary-material-pilot"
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
            data-testid="daily-summary-stage-board"
            data-stage-column-count={columns.length}
            className="daily-summary-garden__stage-board"
            style={stageStyle}
          >
            {columns.map((column, index) => (
              <div
                key={column.map((item) => item.key).join('-')}
                className="daily-summary-garden__column"
                data-column-index={index}
                data-column-size={column.length}
                data-column-slots={column.map((item) => item.key).join(' ')}
              >
                {column.map((item) => renderSlot(item, cards, decorVisibility))}
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};

export default DailySummaryGardenScene;
