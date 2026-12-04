import React from 'react';
import { FigmaIcon } from '../../components/design-system';
import type { FocusAchievementView, FocusSelection } from './types';

export interface FocusGrowthPanelProps {
  completedFocusCount: number;
  achievements: FocusAchievementView[];
  selection: FocusSelection;
}

export const FocusGrowthPanel: React.FC<FocusGrowthPanelProps> = ({
  completedFocusCount,
  achievements,
  selection,
}) => {
  const selectionLabel = selection?.label?.trim() || '选择一个目标，开始这次专注';

  return (
    <section className="focus-growth-panel" aria-label="成长预览">
      <div className="focus-growth-panel__preview">
        <div className="focus-growth-panel__preview-copy">
          <div className="focus-growth-panel__eyebrow">当前内容</div>
          <div className="focus-growth-panel__selection">{selectionLabel}</div>
        </div>
        <FigmaIcon name="sparkle" className="focus-growth-panel__plant" size={24} aria-hidden={true} />
      </div>

      <div className="focus-growth-panel__block">
        <h3>成长预览</h3>
        <p>累计完成 {completedFocusCount} 次专注</p>
      </div>

      <div className="focus-growth-panel__achievements">
        <h3>专注成就</h3>
        <div className="focus-growth-panel__achievement-list">
          {achievements.map((achievement) => (
            <div
              key={achievement.key}
              className={`focus-growth-panel__achievement${achievement.unlocked ? ' is-unlocked' : ''}`}
            >
              {achievement.unlocked ? <FigmaIcon name="check" size={16} aria-hidden={true} /> : <FigmaIcon name="lock" size={16} aria-hidden={true} />}
              <div>
                <strong>{achievement.title}</strong>
                <span>{achievement.progressText}</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      <blockquote className="focus-growth-panel__quote">
        “专注是种子，时间是土壤，你的成长自有光芒”
      </blockquote>
    </section>
  );
};
