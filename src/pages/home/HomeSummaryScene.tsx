import React, { Fragment, useRef } from 'react';

import { homeV1Assets } from '../../assets/home-v1/homeV1AssetManifest';
import { HOME_CARD_ORDER, buildHomeCardColumns } from './homeCardLayout';
import type { HomeCardKey } from './homeCardLayout';
import { useHomeColumnCount } from './useHomeColumnCount';
import './HomeSummaryScene.css';

type HomeSummarySceneProps = {
  hero: React.ReactNode;
  cards: Partial<Record<HomeCardKey, React.ReactNode>>;
};

const HomeSummaryScene: React.FC<HomeSummarySceneProps> = ({ hero, cards }) => {
  const stageRef = useRef<HTMLDivElement>(null);
  const columnCount = useHomeColumnCount(stageRef);
  const visibleKeys = HOME_CARD_ORDER.filter((key) => Boolean(cards[key]));
  const columns = buildHomeCardColumns(visibleKeys, columnCount);

  return (
    <div
      className="lm-home-summary"
      data-testid="home-summary-page"
      data-column-count={columnCount}
    >
      <img
        className="lm-home-palm-shadow"
        src={homeV1Assets.palmShadow}
        alt=""
        aria-hidden="true"
        draggable={false}
      />
      <div
        className="lm-home-drag-band"
        data-testid="home-summary-drag-band"
        aria-hidden="true"
        onDoubleClick={() => {
          window.electronAPI?.toggleMaximize?.();
        }}
        style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
      />
      <div className="lm-home-hero-slot">{hero}</div>

      <div className="lm-home-stage" ref={stageRef} data-testid="home-summary-stage">
        <div
          className="lm-home-columns"
          data-testid="home-summary-columns"
          style={{ '--lm-home-columns': Math.max(columns.length, 1) } as React.CSSProperties}
        >
          {columns.map((keys, index) => (
            <div className="lm-home-column" key={index} data-column-index={index}>
              {keys.map((key) => (
                cards[key] ? <Fragment key={key}>{cards[key]}</Fragment> : null
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export default HomeSummaryScene;
