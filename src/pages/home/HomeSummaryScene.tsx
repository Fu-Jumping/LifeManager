import React, { Fragment, useEffect, useRef } from 'react';

import { homeV1Assets } from '../../assets/home-v1/homeV1AssetManifest';
import { HOME_CARD_ORDER, buildHomeCardColumns } from './homeCardLayout';
import type { HomeCardKey } from './homeCardLayout';
import { useHomeColumnCount } from './useHomeColumnCount';
import './HomeSummaryScene.css';

type HomeSummarySceneProps = {
  activeDate?: string;
  hero: React.ReactNode;
  cards: Partial<Record<HomeCardKey, React.ReactNode>>;
};

const HomeSummaryScene: React.FC<HomeSummarySceneProps> = ({ activeDate, hero, cards }) => {
  const sceneRef = useRef<HTMLDivElement>(null);
  const lastActiveDateRef = useRef<string | undefined>(activeDate);
  const columnCount = useHomeColumnCount(sceneRef);

  useEffect(() => {
    if (!activeDate || lastActiveDateRef.current === activeDate) {
      lastActiveDateRef.current = activeDate;
      return;
    }
    lastActiveDateRef.current = activeDate;
    const root = sceneRef.current;
    if (!root) {
      return;
    }
    root.scrollTop = 0;
    root.querySelectorAll<HTMLElement>('.lm-home-stage, .lm-home-column').forEach((el) => {
      el.scrollTop = 0;
    });
  }, [activeDate]);
  const visibleKeys = HOME_CARD_ORDER.filter((key) => Boolean(cards[key]));
  const columns = buildHomeCardColumns(visibleKeys, columnCount);
  const hasLeadJournal = (
    columns.length > 1
    && columns[0]?.length === 1
    && columns[0]?.[0] === 'journal'
  );

  return (
    <div
      ref={sceneRef}
      className="lm-home-summary"
      data-testid="home-summary-page"
      data-column-count={columnCount}
    >
      <img
        className="lm-home-palm-shadow"
        src={homeV1Assets.palmShadow}
        width={1370}
        height={914}
        fetchPriority="high"
        decoding="async"
        alt=""
        aria-hidden="true"
        draggable={false}
      />
      <div className="lm-home-hero-slot">{hero}</div>

      <div className="lm-home-stage" data-testid="home-summary-stage">
        {visibleKeys.length > 0 ? (
          <div
            className="lm-home-columns"
            data-testid="home-summary-columns"
            data-rendered-columns={columns.length}
            data-lead-journal={hasLeadJournal ? 'true' : 'false'}
            style={{ '--lm-home-columns': Math.max(columns.length, 1) } as React.CSSProperties}
          >
            {columns.map((keys, index) => {
              const isStatusColumn = (
                columns.length >= 3
                && keys.length > 0
                && keys.every((key) => key === 'focus' || key === 'sleep' || key === 'diet')
              );
              return (
                <div
                  className="lm-home-column"
                  key={index}
                  data-column-index={index}
                  data-column-role={isStatusColumn ? 'status' : undefined}
                >
                  {keys.map((key) => (
                    cards[key] ? <Fragment key={key}>{cards[key]}</Fragment> : null
                  ))}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="lm-home-stage-empty" data-testid="home-summary-empty">
            当前已隐藏全部卡片，可在设置中开启
          </div>
        )}
      </div>
    </div>
  );
};

export default HomeSummaryScene;
