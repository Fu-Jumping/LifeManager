import React from 'react';

export type ProjectCompanionSectionKey = 'progress' | 'habits' | 'countdowns';

const SECTIONS: Array<{ key: ProjectCompanionSectionKey; label: string }> = [
  { key: 'progress', label: '进度任务' },
  { key: 'habits', label: '习惯打卡' },
  { key: 'countdowns', label: '重要日子' },
];

interface ProjectCompanionSectionSwitchProps {
  activeKey: ProjectCompanionSectionKey;
  onChange: (key: ProjectCompanionSectionKey) => void;
}

const ProjectCompanionSectionSwitch: React.FC<ProjectCompanionSectionSwitchProps> = ({
  activeKey,
  onChange,
}) => {
  const activeIndex = SECTIONS.findIndex((section) => section.key === activeKey);

  return (
    <div
      className="project-companion-section-switch"
      role="tablist"
      aria-label="项目陪跑子页面"
      data-testid="project-companion-section-switch"
    >
      <span
        className="project-companion-section-switch__indicator"
        aria-hidden="true"
        style={{ transform: `translateX(${Math.max(0, activeIndex) * 100}%)` }}
      />
      {SECTIONS.map((section) => (
        <button
          key={section.key}
          type="button"
          role="tab"
          aria-selected={activeKey === section.key}
          aria-controls={`project-companion-panel-${section.key}`}
          className={`project-companion-section-switch__button${activeKey === section.key ? ' is-active' : ''}`}
          onClick={() => onChange(section.key)}
        >
          {section.label}
        </button>
      ))}
    </div>
  );
};

export default ProjectCompanionSectionSwitch;
