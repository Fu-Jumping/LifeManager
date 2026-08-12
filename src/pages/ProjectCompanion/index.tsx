import React, { Suspense, useState } from 'react';
import ProjectCompanionSectionSwitch, {
  type ProjectCompanionSectionKey,
} from './components/ProjectCompanionSectionSwitch';
import ProjectCompanionProgressPanel from './components/ProjectCompanionProgressPanel';
import './ProjectCompanion.css';

const HabitTracker = React.lazy(() => import('../HabitTracker'));
const CountdownTimer = React.lazy(() => import('../CountdownTimer'));

const ProjectCompanion: React.FC = () => {
  const [activeSection, setActiveSection] = useState<ProjectCompanionSectionKey>('progress');

  return (
    <main className="project-companion-page" data-testid="project-companion-page">
      <header className="project-companion-page__header">
        <div>
          <h1>项目陪跑</h1>
        </div>
        <ProjectCompanionSectionSwitch activeKey={activeSection} onChange={setActiveSection} />
      </header>

      <div className="project-companion-page__content">
        {activeSection === 'progress' ? <ProjectCompanionProgressPanel /> : null}
        <Suspense fallback={null}>
          {activeSection === 'habits' ? (
            <section id="project-companion-panel-habits" className="project-companion-embedded-panel" role="tabpanel" aria-label="习惯打卡">
              <HabitTracker embedded />
            </section>
          ) : null}
          {activeSection === 'countdowns' ? (
            <section id="project-companion-panel-countdowns" className="project-companion-embedded-panel" role="tabpanel" aria-label="重要日子">
              <CountdownTimer embedded />
            </section>
          ) : null}
        </Suspense>
      </div>
    </main>
  );
};

export default ProjectCompanion;
