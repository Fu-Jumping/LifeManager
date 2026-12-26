import React from 'react';

import { homeV1Assets } from '../../assets/home-v1/homeV1AssetManifest';
import HomeCardShell from './HomeCardShell';
import type { HomeDietView } from './homeModel';
import { HomeEmpty } from './HomePrimitives';

type HomeDietCardProps = {
  view: HomeDietView;
  onOpenHealth: () => void;
};

const HomeDietCard: React.FC<HomeDietCardProps> = ({ view, onOpenHealth }) => {
  const belowGoal = view.waterPercent < 100;
  return (
    <HomeCardShell
      title="今日饮食"
      icon={homeV1Assets.cardDiet}
      variant="section"
      testId="home-diet-card"
      className="lm-home-card--diet"
    >
      <div className="lm-home-diet__top">
        <div className="lm-home-diet__water">
          <div className="lm-home-diet__water-value">
            <span className="lm-home-diet__water-number">{view.waterAmount}</span>
            <span className="lm-home-diet__water-unit">mL</span>
            {view.waterAmount > 0 ? (
              <img
                src={belowGoal ? homeV1Assets.trendDownIcon : homeV1Assets.trendUpIcon}
                alt=""
                className="lm-home-diet__trend"
              />
            ) : null}
          </div>
          <span className="lm-home-diet__percent">{view.waterPercent}%</span>
        </div>

        <div
          className="lm-home-diet__cups"
          role="img"
          aria-label={`已喝 ${view.filledCups} / ${view.cupCount} 杯水`}
          data-testid="home-diet-cups"
        >
          {Array.from({ length: view.cupCount }).map((_, index) => (
            <img
              key={index}
              className={`lm-home-diet__cup${index < view.filledCups ? ' is-filled' : ' is-empty'}`}
              src={homeV1Assets.waterGlass}
              alt=""
            />
          ))}
        </div>
      </div>

      {view.meals.length > 0 ? (
        <div className="lm-home-diet__meals" data-testid="home-diet-meals">
          {view.meals.map((meal) => (
            <div className="lm-home-meal" key={meal.id} title={meal.title}>
              <span className="lm-home-meal__pill">
                {meal.icons.map((icon, index) => (
                  <img key={`${meal.id}-${index}`} src={icon} alt="" />
                ))}
              </span>
              <span className="lm-home-meal__time">{meal.time}</span>
            </div>
          ))}
          {view.hiddenMealCount > 0 ? (
            <span className="lm-home-diet__more">+{view.hiddenMealCount}</span>
          ) : null}
        </div>
      ) : (
        <HomeEmpty
          title="今天还没有饮食记录"
          actionLabel="去记录"
          onAction={onOpenHealth}
          testId="home-diet-empty"
        />
      )}
    </HomeCardShell>
  );
};

export default React.memo(HomeDietCard);
