import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PaperPage } from '../../components/paper';
import { useTransientScrollbar } from '../../hooks/useTransientScrollbar';
import type { ProjectCompanionSectionKey } from './components/ProjectCompanionSections';
import { PROJECT_COMPANION_SECTIONS } from './components/ProjectCompanionSections';
import ProjectCompanionSceneHeader from './components/ProjectCompanionSceneHeader';
import ProjectCompanionProgressPanel from './components/ProjectCompanionProgressPanel';
import HabitTracker from '../HabitTracker';
import CountdownTimer from '../CountdownTimer';
import {
  PROJECT_COMPANION_CREATE_EVENT,
  ProjectCompanionToastContext,
} from './pcToastContext';
import './ProjectCompanion.css';
import './pc-prototype.css';

interface ProjectCompanionProps {
  initialSection?: ProjectCompanionSectionKey;
}

const sectionIndex = (section: ProjectCompanionSectionKey) => Math.max(
  0,
  PROJECT_COMPANION_SECTIONS.findIndex((item) => item.key === section),
);

/** 容器窄屏断点：与 pc-prototype.css `@container pc-stage (inline-size < 980px)` 抽屉浮起断点严格同步。 */
const NARROW_CONTAINER_BREAKPOINT = 980;

const readContainerWidth = (node: HTMLElement | null): number => {
  if (node) {
    const rectWidth = node.getBoundingClientRect().width;
    if (rectWidth > 0) return rectWidth;
    if (node.clientWidth > 0) return node.clientWidth;
  }
  return typeof window !== 'undefined' ? window.innerWidth : NARROW_CONTAINER_BREAKPOINT;
};

const getInitialNarrow = () => (
  typeof window !== 'undefined' ? window.innerWidth < NARROW_CONTAINER_BREAKPOINT : false
);

const ProjectCompanion: React.FC<ProjectCompanionProps> = ({ initialSection = 'progress' }) => {
  const [activeSection, setActiveSection] = useState<ProjectCompanionSectionKey>(initialSection);
  const [transitionDirection, setTransitionDirection] = useState<'from-left' | 'from-right'>('from-right');
  const [isNarrow, setIsNarrow] = useState<boolean>(getInitialNarrow);
  const [leftOpen, setLeftOpen] = useState<boolean>(() => !getInitialNarrow());
  const [railNode, setRailNode] = useState<HTMLElement | null>(null);
  const [toastText, setToastText] = useState('');
  const shellRef = useRef<HTMLDivElement | null>(null);
  const lastNarrowRef = useRef<boolean>(isNarrow);
  const toastTimerRef = useRef<number | null>(null);

  const showPcToast = useCallback((message: string) => {
    setToastText(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    // 原型 showPcToast：is-show 2.2s 后移除（原型行 33317-33325）。
    toastTimerRef.current = window.setTimeout(() => {
      setToastText('');
      toastTimerRef.current = null;
    }, 2200);
  }, []);

  useEffect(() => () => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
  }, []);

  const handleSectionChange = (nextSection: ProjectCompanionSectionKey) => {
    if (nextSection === activeSection) return;
    setTransitionDirection(sectionIndex(nextSection) > sectionIndex(activeSection) ? 'from-right' : 'from-left');
    setActiveSection(nextSection);
  };

  const handleToggleLeft = useCallback(() => {
    setLeftOpen((open) => !open);
  }, []);

  const handleCreate = useCallback(() => {
    window.dispatchEvent(new CustomEvent(PROJECT_COMPANION_CREATE_EVENT, { detail: { section: activeSection } }));
  }, [activeSection]);

  // 监听 .pc-shell 容器宽度，使遮罩显隐与 CSS @container pc-stage (inline-size < 980px) 同步。
  useEffect(() => {
    const node = shellRef.current;
    const applyWidth = (width: number) => {
      const nowNarrow = width < NARROW_CONTAINER_BREAKPOINT;
      setIsNarrow(nowNarrow);
      if (nowNarrow !== lastNarrowRef.current) {
        lastNarrowRef.current = nowNarrow;
        setLeftOpen(!nowNarrow);
      }
    };

    const initialWidth = readContainerWidth(node);
    if (initialWidth > 0) {
      applyWidth(initialWidth);
    }

    if (node && typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver((entries) => {
        const entry = entries[0];
        const entryWidth = entry?.borderBoxSize?.[0]?.inlineSize ?? entry?.contentRect?.width;
        const nextWidth = typeof entryWidth === 'number' && entryWidth > 0
          ? entryWidth
          : readContainerWidth(node);
        if (nextWidth > 0) {
          applyWidth(nextWidth);
        }
      });
      observer.observe(node);
      return () => observer.disconnect();
    }

    const onResize = () => {
      const nextWidth = readContainerWidth(node);
      if (nextWidth > 0) {
        applyWidth(nextWidth);
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const attachRail = useCallback((node: HTMLElement | null) => {
    setRailNode(node);
  }, []);

  const railScrollbar = useTransientScrollbar();
  const stageScrollbar = useTransientScrollbar();

  const narrow = leftOpen && isNarrow;

  return (
    <ProjectCompanionToastContext.Provider value={showPcToast}>
      <PaperPage
        variant="workbench"
        className="project-companion-page"
        data-testid="project-companion-page"
        data-material="paper"
        data-paper-page="project-companion"
      >
        <div className="pc-shell" ref={shellRef} data-testid="project-companion-pc-shell">
          <ProjectCompanionSceneHeader
            activeKey={activeSection}
            onChange={handleSectionChange}
            leftOpen={leftOpen}
            onToggleLeft={handleToggleLeft}
            onCreate={handleCreate}
          />

          <div className="pc-workbench" id="pc-workbench" data-testid="project-companion-workbench">
            <div
              className="pc-rail-backdrop"
              id="pc-rail-backdrop"
              data-testid="project-companion-rail-backdrop"
              hidden={!narrow}
              onClick={() => setLeftOpen(false)}
            />
            <aside
              className={`pc-rail scroll-hint-y ${railScrollbar.scrollbarClassName}`}
              id="pc-left-rail"
              aria-label="项目陪跑侧栏"
              data-testid="project-companion-left-rail"
              hidden={!leftOpen}
              onScroll={railScrollbar.handleScroll}
              ref={attachRail}
            />
            <div
              className={`pc-stage scroll-hint-y ${stageScrollbar.scrollbarClassName}`}
              id="pc-center-stage"
              data-testid="project-companion-center-stage"
              onScroll={stageScrollbar.handleScroll}
            >
              <div className="pc-stage__inner" id="pc-stage-inner" data-testid="project-companion-stage-inner">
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
                    <ProjectCompanionProgressPanel railNode={railNode} railVisible={activeSection === 'progress'} />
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
                    <HabitTracker embedded railNode={railNode} railVisible={activeSection === 'habits'} />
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
                    <CountdownTimer embedded active={activeSection === 'countdowns'} railNode={railNode} railVisible={activeSection === 'countdowns'} />
                  </section>
                </div>
              </div>
            </div>
          </div>

          <div
            className={`pc-toast${toastText ? ' is-show' : ''}`}
            id="pc-toast"
            role="status"
            aria-live="polite"
            data-testid="project-companion-toast"
          >
            {toastText}
          </div>
        </div>
      </PaperPage>
    </ProjectCompanionToastContext.Provider>
  );
};

export default ProjectCompanion;
