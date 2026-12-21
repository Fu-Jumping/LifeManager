import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { DSButton, DSGhostButton, FigmaIcon, getSidebarToggleIconName } from '../../../components/design-system';
import type { ProjectCompanionSectionKey } from './ProjectCompanionSections';
import { PROJECT_COMPANION_SECTIONS } from './ProjectCompanionSections';

interface ProjectCompanionSceneHeaderProps {
  activeKey: ProjectCompanionSectionKey;
  onChange: (key: ProjectCompanionSectionKey) => void;
  leftOpen: boolean;
  onToggleLeft: () => void;
  onCreate: () => void;
}

/** 顶栏「新建」主按钮文案（严格照原型逐字：原型行 33383/33626/33768；原决策 P-10「沿用旧名」已被本轮「严格照原型」要求取代，
 * 页签与页面标题已改为原型的「进度项目 / 习惯打卡 / 重要日子」，按钮文案随之对齐）。 */
const CREATE_LABEL: Record<ProjectCompanionSectionKey, string> = {
  progress: '新建项目',
  habits: '新建习惯',
  countdowns: '新建重要日子',
};

const TAB_ICON: Record<ProjectCompanionSectionKey, 'bolt' | 'check' | 'calendar'> = {
  progress: 'bolt',
  habits: 'check',
  countdowns: 'calendar',
};

/**
 * 原型顶栏（原型 DOM 行 24430-24444）：
 * 左折叠钮 + 三段 tm-tablist（滑块随选中移动，原型 syncSegmented 行 42135-42151）+ 右动态新建主按钮。
 */
const ProjectCompanionSceneHeader: React.FC<ProjectCompanionSceneHeaderProps> = ({
  activeKey,
  onChange,
  leftOpen,
  onToggleLeft,
  onCreate,
}) => {
  const tablistRef = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState<{ x: number; w: number }>({ x: 0, w: 0 });

  const measureThumb = (sectionKey: ProjectCompanionSectionKey) => {
    const list = tablistRef.current;
    if (!list) return;
    const activeTab = list.querySelector<HTMLButtonElement>(`[data-pc-section="${sectionKey}"]`);
    if (!activeTab || !activeTab.offsetWidth) return;
    const computedPad = typeof window !== 'undefined'
      ? Number.parseFloat(window.getComputedStyle(list).paddingInlineStart)
      : Number.NaN;
    const padOffset = Number.isFinite(computedPad) ? computedPad : 2;
    setThumb({ x: Math.max(0, activeTab.offsetLeft - padOffset), w: activeTab.offsetWidth });
  };

  // thumb inline-size = 激活 tab offsetWidth；translateX = offsetLeft - 容器左内边距（2px）。
  useLayoutEffect(() => {
    measureThumb(activeKey);
    const list = tablistRef.current;
    if (!list || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => measureThumb(activeKey));
    observer.observe(list);
    list.querySelectorAll<HTMLElement>('.tm-tab').forEach((tab) => observer.observe(tab));
    return () => observer.disconnect();
  }, [activeKey]);

  // 字体加载后 tab 宽度会变化，在字体就绪后再同步一次（resize 之外的兜底）。
  useEffect(() => {
    if (typeof document === 'undefined' || !('fonts' in document)) return undefined;
    let cancelled = false;
    void document.fonts.ready.then(() => {
      if (!cancelled) {
        measureThumb(activeKey);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeKey]);

  const handleTablistKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const keys = PROJECT_COMPANION_SECTIONS.map((item) => item.key);
    const currentIndex = keys.indexOf(activeKey);
    if (currentIndex < 0) return;

    let nextIndex = -1;
    if (event.key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % keys.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + keys.length) % keys.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = keys.length - 1;
    }

    if (nextIndex < 0) return;
    event.preventDefault();
    const nextKey = keys[nextIndex];
    onChange(nextKey);
    tablistRef.current?.querySelector<HTMLButtonElement>(`[data-pc-section="${nextKey}"]`)?.focus();
  };

  return (
    <header className="wb-topbar pc-topbar" data-testid="project-companion-scene-header" data-material="paper">
      <div className="wb-topbar__left">
        <DSGhostButton
          size="md"
          iconOnly
          icon={getSidebarToggleIconName(leftOpen)}
          className="pc-topbar__toggle sidebar-toggle"
          id="pc-toggle-left-btn"
          data-side="left"
          aria-expanded={leftOpen}
          aria-label="切换左侧筛选与速览栏"
          title="切换左侧筛选与速览栏"
          data-testid="project-companion-left-toggle"
          onClick={onToggleLeft}
        />

        <div
          className="tm-tablist"
          role="group"
          aria-label="项目陪跑板块"
          ref={tablistRef}
          onKeyDown={handleTablistKeyDown}
          data-testid="project-companion-section-switch"
        >
          <span
            className="seg-thumb"
            aria-hidden="true"
            style={{
              inlineSize: thumb.w,
              transform: `translateX(${thumb.x}px)`,
              opacity: thumb.w > 0 ? 1 : 0,
            }}
          />
          {PROJECT_COMPANION_SECTIONS.map((section) => (
            <button
              type="button"
              className="tm-tab"
              key={section.key}
              data-pc-section={section.key}
              aria-pressed={section.key === activeKey}
              data-testid={`project-companion-tab-${section.key}`}
              onClick={() => onChange(section.key)}
            >
              <FigmaIcon name={TAB_ICON[section.key]} size={14} aria-hidden />
              {section.label}
            </button>
          ))}
        </div>
      </div>

      <div className="wb-topbar__right">
        <DSButton
          mode="primary"
          intent="themed"
          icon="plus"
          id="pc-new-btn"
          htmlType="button"
          onClick={onCreate}
          data-testid="project-companion-create-button"
        >
          {CREATE_LABEL[activeKey]}
        </DSButton>
      </div>
    </header>
  );
};

export default ProjectCompanionSceneHeader;
