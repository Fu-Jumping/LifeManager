import React from 'react';
import { figmaGreenhouseAssetGroups, figmaGreenhouseAssets } from '../../assets/figma-greenhouse/figmaAssetManifest';
import type { FocusAchievementView, FocusSelection } from './types';

export interface FocusGrowthPanelProps {
  completedFocusCount: number;
  achievements: FocusAchievementView[];
  selection: FocusSelection;
}

const focusAssets = figmaGreenhouseAssets.focus;
const focusGroups = figmaGreenhouseAssetGroups.focus;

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
        <img
          className="focus-growth-panel__plant"
          src={focusAssets[focusGroups.growthPanel.plantPreview]}
          alt=""
          data-figma-asset-name={focusGroups.growthPanel.plantPreview}
        />
      </div>

      <div className="focus-growth-panel__block">
        <h3>成长预览</h3>
        <p>累计完成 {completedFocusCount} 次专注</p>
      </div>

      <div
        className="focus-growth-panel__achievements"
        style={{ backgroundImage: `url("${focusAssets[focusGroups.growthPanel.achievementBackdrop]}")` }}
        data-figma-background-asset={focusGroups.growthPanel.achievementBackdrop}
      >
        <h3>专注成就</h3>
        <div className="focus-growth-panel__achievement-list">
          {achievements.map((achievement) => (
            <div
              key={achievement.key}
              className={`focus-growth-panel__achievement${achievement.unlocked ? ' is-unlocked' : ''}`}
            >
              <img
                src={focusAssets[achievement.assetName]}
                alt={achievement.title}
                data-figma-asset-name={achievement.assetName}
              />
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
