import React from 'react';

import { homeV1Assets } from '../../assets/home-v1/homeV1AssetManifest';
import { useScrollEdgeFade } from '../../hooks/useScrollEdgeFade';
import type { Task } from '../../types';
import HomeCardShell from './HomeCardShell';
import type { HomeProjectView } from './homeModel';
import { HomePill } from './HomePrimitives';

type HomeProjectProgressCardProps = {
  projects: HomeProjectView[];
  onOpenTask: (task: Task) => void;
  onManageProjects?: () => void;
};

const HomeProjectProgressCard: React.FC<HomeProjectProgressCardProps> = ({
  projects,
  onOpenTask,
  onManageProjects,
}) => {
  const { ref: listRef, onScroll: handleListScroll } = useScrollEdgeFade<HTMLDivElement>([projects.length]);

  if (projects.length === 0) {
    return null;
  }

  return (
    <HomeCardShell
      title="项目进度"
      icon={homeV1Assets.cardGoals}
      variant="section"
      testId="home-project-progress-card"
      className="lm-home-card--projects"
      actions={onManageProjects ? (
        <HomePill
          label="管理"
          variant="plain"
          onClick={onManageProjects}
          testId="home-projects-manage"
          ariaLabel="前往项目陪跑"
        />
      ) : undefined}
    >
      <div
        ref={listRef}
        onScroll={handleListScroll}
        className="lm-home-projects__list lm-scroll-fade-y"
        data-testid="home-projects-list"
      >
        {projects.map((project) => (
          <div
            key={project.id}
            className="lm-home-project"
            data-testid={`home-project-${project.id}`}
          >
            <div className="lm-home-project__top">
              <span
                className="lm-home-project__bar"
                style={{ backgroundColor: project.color }}
                aria-hidden="true"
              />
              <button
                type="button"
                className={`lm-home-project__title${project.completed ? ' is-completed' : ''}`}
                title={project.title}
                onClick={() => onOpenTask(project.task)}
              >
                {project.title}
              </button>
              <span className="lm-home-project__value">
                {project.currentDisplay}/{project.totalDisplay}
                {project.unit ? <span className="is-unit">{project.unit}</span> : null}
              </span>
            </div>
            <div className="lm-home-project__track" aria-hidden="true">
              <div
                className="lm-home-project__fill"
                style={{
                  width: `${project.percent}%`,
                  backgroundColor: project.color,
                }}
              />
            </div>
          </div>
        ))}
      </div>
    </HomeCardShell>
  );
};

export default React.memo(HomeProjectProgressCard);
