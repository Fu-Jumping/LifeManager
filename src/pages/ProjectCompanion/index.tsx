import React, { useState } from 'react';
import { PaperPage } from '../../components/paper';
import type { ProjectCompanionSectionKey } from './components/ProjectCompanionSections';
import { PROJECT_COMPANION_SECTIONS } from './components/ProjectCompanionSections';
import ProjectCompanionSceneHeader from './components/ProjectCompanionSceneHeader';
import ProjectCompanionProgressPanel from './components/ProjectCompanionProgressPanel';
import HabitTracker from '../HabitTracker';
import CountdownTimer from '../CountdownTimer';
import './ProjectCompanion.css';

interface ProjectCompanionProps {
  initialSection?: ProjectCompanionSectionKey;
}

const sectionIndex = (section: ProjectCompanionSectionKey) => Math.max(
  0,
  PROJECT_COMPANION_SECTIONS.findIndex((item) => item.key === section),
);

const ProjectCompanion: React.FC<ProjectCompanionProps> = ({ initialSection = 'progress' }) => {
  const [activeSection, setActiveSection] = useState<ProjectCompanionSectionKey>(initialSection);
  const [transitionDirection, setTransitionDirection] = useState<'from-left' | 'from-right'>('from-right');

  const handleSectionChange = (nextSection: ProjectCompanionSectionKey) => {
    if (nextSection === activeSection) return;
    setTransitionDirection(sectionIndex(nextSection) > sectionIndex(activeSection) ? 'from-right' : 'from-left');
    setActiveSection(nextSection);
  };

  return (
    <PaperPage
      variant="workbench"
      className="project-companion-page"
      data-testid="project-companion-page"
      data-material="paper"
      data-paper-page="project-companion"
    >
      <ProjectCompanionSceneHeader activeKey={activeSection} onChange={handleSectionChange} />

      <div className="project-companion-page__content">
        <div
          className="project-companion-page__section-stack"
          data-testid="project-companion-section-motion"
          data-active-section={activeSection}
          data-transition-direction={transitionDirection}
        >
          <div
            className={`project-companion-page__section-motion${activeSection === 'progress' ? ' project-companion-page__section-motion--active' : ''}`}
            data-section="progress"
            data-active={activeSection === 'progress'}
            aria-hidden={activeSection !== 'progress'}
            hidden={activeSection !== 'progress'}
          >
            <ProjectCompanionProgressPanel />
          </div>
          <section
            id="project-companion-panel-habits"
            className={`project-companion-page__section-motion${activeSection === 'habits' ? ' project-companion-page__section-motion--active' : ''} project-companion-embedded-panel`}
            data-section="habits"
            data-active={activeSection === 'habits'}
            aria-hidden={activeSection !== 'habits'}
            hidden={activeSection !== 'habits'}
            role="tabpanel"
            aria-label="习惯打卡"
          >
            <HabitTracker embedded />
          </section>
          <section
            id="project-companion-panel-countdowns"
            className={`project-companion-page__section-motion${activeSection === 'countdowns' ? ' project-companion-page__section-motion--active' : ''} project-companion-embedded-panel`}
            data-section="countdowns"
            data-active={activeSection === 'countdowns'}
            aria-hidden={activeSection !== 'countdowns'}
            hidden={activeSection !== 'countdowns'}
            role="tabpanel"
            aria-label="重要日子"
          >
            <CountdownTimer embedded active={activeSection === 'countdowns'} />
          </section>
        </div>
      </div>
    </PaperPage>
  );
};

export default ProjectCompanion;
