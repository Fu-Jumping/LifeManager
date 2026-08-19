import React from 'react';
import type { ProjectCompanionSectionKey } from './ProjectCompanionSections';
import ProjectCompanionSectionSwitch from './ProjectCompanionSectionSwitch';
import { figmaGreenhouseAssetGroups, figmaGreenhouseAssets } from '../../../assets/figma-greenhouse/figmaAssetManifest';
import { useDailyQuote } from '../../../hooks/useAphorism';

interface ProjectCompanionSceneHeaderProps {
  activeKey: ProjectCompanionSectionKey;
  onChange: (key: ProjectCompanionSectionKey) => void;
}

const COPY: Record<ProjectCompanionSectionKey, { subtitle: string }> = {
  progress: {
    subtitle: '进度追踪',
  },
  habits: {
    subtitle: '习惯打卡',
  },
  countdowns: {
    subtitle: '重要日子',
  },
};

const ProjectCompanionSceneHeader: React.FC<ProjectCompanionSceneHeaderProps> = ({ activeKey, onChange }) => {
  const copy = COPY[activeKey];
  const dailyQuote = useDailyQuote();
  const group = figmaGreenhouseAssetGroups.projectCompanion;
  const headerPlant = activeKey === 'countdowns' ? group.countdowns.headerPlant : group.headerPlant;

  return (
    <header className="project-companion-scene-header" data-testid="project-companion-scene-header">
      <div className="project-companion-scene-header__copy">
        <img
          className="project-companion-scene-header__plant"
          src={figmaGreenhouseAssets.projectCompanion[headerPlant]}
          alt=""
          aria-hidden="true"
          data-testid="project-companion-header-plant"
          data-figma-asset-name={headerPlant}
        />
        <div className="project-companion-scene-header__title-row">
          <h1>项目陪跑</h1>
          <span>{copy.subtitle}</span>
        </div>
        <p>{dailyQuote}</p>
      </div>
      <ProjectCompanionSectionSwitch activeKey={activeKey} onChange={onChange} />
    </header>
  );
};

export default ProjectCompanionSceneHeader;
