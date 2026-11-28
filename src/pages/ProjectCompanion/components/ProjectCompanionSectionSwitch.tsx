import React, { useEffect, useRef } from 'react';
import { PaperTabs } from '../../../components/paper';
import { PROJECT_COMPANION_SECTIONS, type ProjectCompanionSectionKey } from './ProjectCompanionSections';

interface ProjectCompanionSectionSwitchProps {
  activeKey: ProjectCompanionSectionKey;
  onChange: (key: ProjectCompanionSectionKey) => void;
}

const ProjectCompanionSectionSwitch: React.FC<ProjectCompanionSectionSwitchProps> = ({
  activeKey,
  onChange,
}) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const items = PROJECT_COMPANION_SECTIONS.map((section) => ({
    value: section.key as string,
    label: section.label,
    panelId: `project-companion-panel-${section.key}`,
  }));

  // PaperTabs 是共享组件，不改源码；这里只在本页补回标签与面板的关联。
  useEffect(() => {
    const tabs = rootRef.current?.querySelectorAll('[role="tab"]');
    tabs?.forEach((tab, index) => {
      const panelId = items[index]?.panelId;
      if (panelId) tab.setAttribute('aria-controls', panelId);
    });
  });

  return (
    <div ref={rootRef} className="project-companion-section-switch-wrap">
      <PaperTabs
        items={items.map(({ value, label }) => ({ value, label }))}
        activeKey={activeKey}
        onChange={(key) => onChange(key as ProjectCompanionSectionKey)}
        ariaLabel="项目陪跑子页面"
        className="project-companion-section-switch"
        testId="project-companion-section-switch"
      />
    </div>
  );
};

export default ProjectCompanionSectionSwitch;
