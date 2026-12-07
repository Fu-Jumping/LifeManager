import React from 'react';
import { FigmaIcon } from '../../components/design-system';
import growthGlyph from '../../assets/decarding/focus.png';
import type { FocusAchievementView } from './types';

export interface FocusGrowthPanelProps {
  totalCount: number;
  todayCount: number;
  todayMinutes: number;
  achievements: FocusAchievementView[];
}

/**
 * 原型 #focus-growth-pop 内容（原型 24369-24379）：三格数字（累计 / 今日次数 / 今日分钟）。
 * 决策 F-12：三档「专注成就」必须并入本浮层，不得丢失。
 */
export const FocusGrowthPanel: React.FC<FocusGrowthPanelProps> = ({
  totalCount,
  todayCount,
  todayMinutes,
  achievements,
}) => (
  <>
    <div className="focus-pop__head">
      <span className="focus-pop__title">
        <img className="board-glyph focus-board-glyph" src={growthGlyph} alt="" />
        <strong>专注成长</strong>
      </span>
      <span className="focus-pop__note">按本地记录累计</span>
    </div>
    <div className="focus-growth-grid" data-testid="focus-growth-grid">
      <div>
        <strong data-testid="focus-total-count">{totalCount}</strong>
        <span>累计次数</span>
      </div>
      <div>
        <strong data-testid="focus-today-count">{todayCount}</strong>
        <span>今日次数</span>
      </div>
      <div>
        <strong data-testid="focus-today-minutes">{todayMinutes}</strong>
        <span>今日分钟</span>
      </div>
    </div>
    <div className="focus-growth-achievements" data-testid="focus-growth-achievements">
      {achievements.map((achievement) => (
        <div
          key={achievement.key}
          className={`focus-growth-achievement${achievement.unlocked ? ' is-unlocked' : ''}`}
        >
          {achievement.unlocked
            ? <FigmaIcon name="check" size={13} aria-hidden={true} />
            : <FigmaIcon name="lock" size={13} aria-hidden={true} />}
          <strong>{achievement.title}</strong>
          <span>{achievement.progressText}</span>
        </div>
      ))}
    </div>
  </>
);
