import React from 'react';
import GreenhouseSegmentedControl, { type GreenhouseSegmentedOption } from '../../../components/GreenhouseSegmentedControl';
import { PROJECT_COMPANION_SECTIONS, type ProjectCompanionSectionKey } from './ProjectCompanionSections';

interface ProjectCompanionSectionSwitchProps {
  activeKey: ProjectCompanionSectionKey;
  onChange: (key: ProjectCompanionSectionKey) => void;
}

const ProjectCompanionSectionSwitch: React.FC<ProjectCompanionSectionSwitchProps> = ({
  activeKey,
  onChange,
}) => {
  const options: Array<GreenhouseSegmentedOption<ProjectCompanionSectionKey>> = PROJECT_COMPANION_SECTIONS.map((section) => ({
    value: section.key,
    label: section.label,
    panelId: `project-companion-panel-${section.key}`,
  }));

  return (
    <GreenhouseSegmentedControl
      options={options}
      value={activeKey}
      onChange={onChange}
      ariaLabel="项目陪跑子页面"
      className="project-companion-section-switch"
      testId="project-companion-section-switch"
    />
  );
};

export default ProjectCompanionSectionSwitch;
