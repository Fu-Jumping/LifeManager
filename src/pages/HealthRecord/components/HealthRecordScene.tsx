import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dayjs, { type Dayjs } from 'dayjs';
import { useTransientScrollbar } from '../../../hooks/useTransientScrollbar';
import { formatHealthDateLabel } from './healthMetrics';
import { HealthCsvProvider } from './HealthPageChrome';
import HealthRecentRail from './HealthRecentRail';
import { HealthToastProvider } from './HealthToast';
import TopbarButtons from './TopbarButtons';
import '../../../styles/paper-prototype-shared.css';
import '../health-prototype.css';
import '../HealthRecordScene.css';

export type HealthRecordSection = 'sleep' | 'diet';

/** 页内子区块请求内容区滚回顶部的事件（切页签、进入饮食编辑态共用同一处理）。 */
export const HEALTH_RECORD_SCROLL_TOP_EVENT = 'lifemanager:health-record-scroll-top';

/* 健康记录场景壳（原型 #page-health / .health-shell，24390-24425）：
   顶栏（折叠钮 + 页签 + CSV 钮 + 日期导航 + 回到今天）→ 工作台（左最近记录栏 + 主舞台）→ 页内 toast。
   场景根 testid、data-* 属性、SR 锚点与键盘翻日快捷键保留 App 合同；不挂拖窗（公共约定 §3.3）。 */

interface HealthRecordSceneProps {
  activeSection: HealthRecordSection;
  selectedDate: Dayjs;
  selectedDateText: string;
  todayText?: string;
  isToday: boolean;
  onSectionChange: (section: HealthRecordSection) => void;
  onTodayClick: () => void;
  onSelectedDateChange: (date: Dayjs) => void;
  children: React.ReactNode;
}

const HealthRecordScene: React.FC<HealthRecordSceneProps> = ({
  activeSection,
  selectedDate,
  selectedDateText,
  todayText,
  isToday,
  onSectionChange,
  onTodayClick,
  onSelectedDateChange,
  children,
}) => {
  const [leftOpen, setLeftOpen] = useState(true);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const stageScrollbar = useTransientScrollbar();
  const fallbackTodayText = useMemo(() => dayjs().format('YYYY-MM-DD'), []);
  const resolvedTodayText = todayText ?? fallbackTodayText;

  const moveDay = useCallback((delta: number) => {
    onSelectedDateChange(dayjs(selectedDateText).add(delta, 'day'));
  }, [onSelectedDateChange, selectedDateText]);

  // 页面级快捷键：↑ / ↓ 前后翻日；输入控件聚焦、浮层展开、交互 ARIA 控件与组合键时豁免（照原型 JS 33232-33247 守卫）。
  useEffect(() => {
    const isInteractiveTarget = (target: (HTMLElement & { isContentEditable?: boolean }) | null): boolean => {
      if (!target) return false;
      const tag = (target.tagName ?? '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable) {
        return true;
      }
      return Boolean(
        target.closest('[role="dialog"], [role="radiogroup"], [role="slider"], [role="listbox"], [role="menu"]'),
      );
    };

    const hasOpenFloatingLayer = (): boolean => {
      const candidates = document.querySelectorAll<HTMLElement>(
        '.ant-modal-wrap, .ant-popover, .ant-select-dropdown, .ant-picker-dropdown, [role="dialog"], [role="listbox"], [role="menu"]',
      );
      for (const el of candidates) {
        if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') continue;
        if (
          el.classList.contains('ant-popover-hidden')
          || el.classList.contains('ant-select-dropdown-hidden')
          || el.classList.contains('ant-picker-dropdown-hidden')
        ) {
          continue;
        }
        if (el.style.display === 'none') continue;
        if (window.getComputedStyle(el).display === 'none') continue;
        return true;
      }
      return false;
    };

    const handler = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as (HTMLElement & { isContentEditable?: boolean }) | null;
      if (isInteractiveTarget(target) || hasOpenFloatingLayer()) return;
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        moveDay(-1);
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        moveDay(1);
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [moveDay]);

  const railVisible = leftOpen;

  // 切换「饮食与饮水 / 睡眠记录」时内容区回到顶部：滚动容器由两个页签共用，
  // 不重置的话新页签会停在上一页签留下的滚动位置（实机截图里睡眠页因此从页面中部开始）。
  // 时间线点「编辑」进入录入条编辑态时同样回顶（快速记录区在页面顶部，
  // 窄窗口时间线较长时不回顶表单在画面外），经 HEALTH_RECORD_SCROLL_TOP_EVENT 通知。
  useEffect(() => {
    const stage = stageRef.current;
    if (stage && stage.scrollTop !== 0) stage.scrollTop = 0;
  }, [activeSection]);

  useEffect(() => {
    const handleScrollTop = () => {
      const stage = stageRef.current;
      if (stage) stage.scrollTop = 0;
    };
    window.addEventListener(HEALTH_RECORD_SCROLL_TOP_EVENT, handleScrollTop);
    return () => window.removeEventListener(HEALTH_RECORD_SCROLL_TOP_EVENT, handleScrollTop);
  }, []);

  return (
    <HealthToastProvider>
      <HealthCsvProvider>
        <section
          data-testid="health-record-figma-scene"
          className={`health-record-page-root health-record-figma-scene health-record-figma-scene--${activeSection} health-shell`}
          data-active-section={activeSection}
          data-background-source="paper"
          data-surface="paper-workbench"
          data-layout="workbench"
        >
          <header
            className="wb-topbar health-topbar"
            data-testid="health-topbar"
          >
            <TopbarButtons
              activeSection={activeSection}
              leftOpen={leftOpen}
              isToday={isToday}
              dateLabel={formatHealthDateLabel(selectedDateText, resolvedTodayText)}
              selectedDate={selectedDate}
              onToggleLeft={() => setLeftOpen((open) => !open)}
              onSectionChange={onSectionChange}
              onMoveDay={moveDay}
              onBackToday={onTodayClick}
              onPickDate={onSelectedDateChange}
            />
          </header>

          <div className="health-workbench" id="health-workbench" data-testid="health-workbench">
            <aside
              className="health-rail"
              id="health-side"
              data-testid="health-side"
              aria-label="最近健康记录"
              hidden={!railVisible}
            >
              <HealthRecentRail
                activeSection={activeSection}
                selectedDateText={selectedDateText}
                todayText={resolvedTodayText}
                onSelectDate={(dateText) => onSelectedDateChange(dayjs(dateText))}
              />
            </aside>
            <div
              className={`health-stage scroll-hint-y ${stageScrollbar.scrollbarClassName}`}
              id="health-body"
              data-testid="health-body"
              ref={stageRef}
              onScroll={stageScrollbar.handleScroll}
            >
              <div className="health-stage__inner" id="health-main" data-testid="health-main">
                {children}
              </div>
            </div>
          </div>

          <div data-testid="health-record-restore-selected-date" className="health-record-sr-state sr-only">
            {selectedDateText}
          </div>
          <div data-testid="health-record-active-section" className="health-record-sr-state sr-only">
            {activeSection}
          </div>
        </section>
      </HealthCsvProvider>
    </HealthToastProvider>
  );
};

export default HealthRecordScene;
