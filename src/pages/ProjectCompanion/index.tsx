import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { hasVisibleAntdOverlay } from '../focus-timer/useFocusZenAndShortcuts';
import { PaperPage, DSButton } from '../../components/paper';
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
  type ProjectCompanionToastOptions,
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
  const [toastAction, setToastAction] = useState<{ label: string; onAction: () => void | Promise<void> } | null>(null);
  const [toastActionBusy, setToastActionBusy] = useState(false);
  const [toastVisible, setToastVisible] = useState(false);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const lastNarrowRef = useRef<boolean>(isNarrow);
  const toastHideTimerRef = useRef<number | null>(null);
  const toastClearTimerRef = useRef<number | null>(null);
  const toastSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const sectionScrollTopRef = useRef<Record<ProjectCompanionSectionKey, number>>({
    progress: 0,
    habits: 0,
    countdowns: 0,
  });

  const showPcToast = useCallback((message: string, options?: ProjectCompanionToastOptions) => {
    const seq = ++toastSeqRef.current;
    const nextAction = options?.actionLabel && options?.onAction
      ? { label: options.actionLabel, onAction: options.onAction }
      : null;
    const durationMs = options?.durationMs ?? (nextAction ? 4500 : 2200);
    setToastText(message);
    setToastAction(nextAction);
    setToastActionBusy(false);
    setToastVisible(true);
    if (toastHideTimerRef.current) window.clearTimeout(toastHideTimerRef.current);
    if (toastClearTimerRef.current) window.clearTimeout(toastClearTimerRef.current);
    // 到时后先淡出，再清空文案，避免淡出动画中途文字突然消失。
    toastHideTimerRef.current = window.setTimeout(() => {
      if (toastSeqRef.current === seq) {
        setToastVisible(false);
      }
      toastHideTimerRef.current = null;
    }, durationMs);
    toastClearTimerRef.current = window.setTimeout(() => {
      if (toastSeqRef.current === seq) {
        setToastText('');
        setToastAction(null);
        setToastActionBusy(false);
      }
      toastClearTimerRef.current = null;
    }, durationMs + 200);
  }, []);

  const handleToastActionClick = useCallback(async () => {
    if (!toastAction || toastActionBusy) return;
    const run = toastAction.onAction;
    const seqBefore = toastSeqRef.current;
    setToastActionBusy(true);
    if (toastHideTimerRef.current) {
      window.clearTimeout(toastHideTimerRef.current);
      toastHideTimerRef.current = null;
    }
    if (toastClearTimerRef.current) {
      window.clearTimeout(toastClearTimerRef.current);
      toastClearTimerRef.current = null;
    }
    try {
      await run();
    } catch (error) {
      console.error('ProjectCompanion toast action failed:', error);
    } finally {
      if (mountedRef.current) {
        setToastActionBusy(false);
        if (toastSeqRef.current === seqBefore) {
          setToastVisible(false);
          toastClearTimerRef.current = window.setTimeout(() => {
            if (mountedRef.current && toastSeqRef.current === seqBefore) {
              setToastText('');
              setToastAction(null);
              setToastActionBusy(false);
            }
            toastClearTimerRef.current = null;
          }, 200);
        }
      }
    }
  }, [toastAction, toastActionBusy]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (toastHideTimerRef.current) window.clearTimeout(toastHideTimerRef.current);
      if (toastClearTimerRef.current) window.clearTimeout(toastClearTimerRef.current);
    };
  }, []);

  const handleSectionChange = (nextSection: ProjectCompanionSectionKey) => {
    if (nextSection === activeSection) return;
    if (stageRef.current) {
      sectionScrollTopRef.current[activeSection] = stageRef.current.scrollTop;
    }
    setTransitionDirection(sectionIndex(nextSection) > sectionIndex(activeSection) ? 'from-right' : 'from-left');
    setActiveSection(nextSection);
  };

  useLayoutEffect(() => {
    if (stageRef.current) {
      stageRef.current.scrollTop = sectionScrollTopRef.current[activeSection] ?? 0;
    }
  }, [activeSection]);

  const handleToggleLeft = useCallback(() => {
    setLeftOpen((open) => !open);
  }, []);

  const handleCreate = useCallback(() => {
    window.dispatchEvent(new CustomEvent(PROJECT_COMPANION_CREATE_EVENT, { detail: { section: activeSection } }));
  }, [activeSection]);

  // 监听 .pc-shell 容器宽度，首帧布局前即完成窄屏判定，使遮罩显隐与 CSS @container pc-stage (inline-size < 980px) 同步。
  useLayoutEffect(() => {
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

  const narrow = leftOpen && isNarrow;

  // 窄屏浮层抽屉支持 Escape 收起。
  useEffect(() => {
    if (!narrow) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.defaultPrevented || event.isComposing) return;
      if (event.key === 'Escape') {
        if (hasVisibleAntdOverlay() || document.querySelector('.ant-drawer-open')) return;
        setLeftOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [narrow]);

  const attachRail = useCallback((node: HTMLElement | null) => {
    setRailNode(node);
  }, []);

  const railScrollbar = useTransientScrollbar();
  const stageScrollbar = useTransientScrollbar();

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
              onClick={(event) => {
                if (!narrow) return;
                const target = event.target as HTMLElement;
                if (target.closest('.pc-rail__item, .pc-feed-row')) {
                  setLeftOpen(false);
                }
              }}
              ref={attachRail}
            />
            <div
              className={`pc-stage scroll-hint-y ${stageScrollbar.scrollbarClassName}`}
              id="pc-center-stage"
              data-testid="project-companion-center-stage"
              onScroll={stageScrollbar.handleScroll}
              ref={stageRef}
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
                    <ProjectCompanionProgressPanel active={activeSection === 'progress'} railNode={railNode} railVisible={activeSection === 'progress'} />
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
                    <HabitTracker embedded active={activeSection === 'habits'} railNode={railNode} railVisible={activeSection === 'habits'} />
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
            className={`pc-toast${toastVisible ? ' is-show' : ''}${toastVisible && toastAction ? ' is-interactive' : ''}`}
            id="pc-toast"
            role="status"
            aria-live="polite"
            data-testid="project-companion-toast"
          >
            <span className="pc-toast__text">{toastText}</span>
            {toastAction ? (
              <DSButton
                size="sm"
                mode="outlined"
                intent="solid"
                icon="undo"
                className="pc-toast__action"
                disabled={toastActionBusy}
                data-testid="project-companion-toast-action"
                onClick={() => void handleToastActionClick()}
              >
                {toastAction.label}
              </DSButton>
            ) : null}
          </div>
        </div>
      </PaperPage>
    </ProjectCompanionToastContext.Provider>
  );
};

export default ProjectCompanion;
