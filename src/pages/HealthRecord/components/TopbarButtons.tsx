import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { DatePicker } from 'antd';
import type { Dayjs } from 'dayjs';
import { DSButton, DSGhostButton, FigmaIcon, getSidebarToggleIconName } from '../../../components/design-system';
import { paperFloatingPanelClassNames } from '../../../components/paper';
import { useHealthCsvImport } from './HealthCsvContext';
import type { HealthRecordSection } from './HealthRecordScene';

/* 页面顶栏按钮组（原型 .wb-topbar.health-topbar，24392-24413）。
   左：左栏折叠钮 + 健康类型页签；右：CSV 钮（仅睡眠板块）+ 日期导航组 + 回到今天。
   日历图标钮为决策 H-4 新增：保留 AntD DatePicker 任意日跳能力。 */

interface TopbarButtonsProps {
  activeSection: HealthRecordSection;
  leftOpen: boolean;
  isToday: boolean;
  dateLabel: string;
  selectedDate: Dayjs;
  onToggleLeft: () => void;
  onSectionChange: (section: HealthRecordSection) => void;
  onMoveDay: (delta: number) => void;
  onBackToday: () => void;
  onPickDate: (date: Dayjs) => void;
}

const TopbarButtons: React.FC<TopbarButtonsProps> = ({
  activeSection,
  leftOpen,
  isToday,
  dateLabel,
  selectedDate,
  onToggleLeft,
  onSectionChange,
  onMoveDay,
  onBackToday,
  onPickDate,
}) => {
  const { openCsvImport } = useHealthCsvImport();
  const [pickerOpen, setPickerOpen] = useState(false);
  const wasPickerOpenOnMouseDownRef = useRef(false);
  const tablistRef = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState<{ x: number; w: number }>({ x: 0, w: 0 });

  // 同步分段页签白色胶囊滑块位置：与原型 syncSegmented（42145-42147）对齐，padding 为 4px。
  useLayoutEffect(() => {
    const syncThumb = () => {
      const list = tablistRef.current;
      if (!list) return;
      const activeTab = list.querySelector<HTMLButtonElement>(`[data-health-section="${activeSection}"]`);
      if (!activeTab || !activeTab.offsetWidth) return;
      setThumb({ x: activeTab.offsetLeft - 4, w: activeTab.offsetWidth });
    };
    syncThumb();
    const list = tablistRef.current;
    if (!list || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => syncThumb());
    observer.observe(list);
    return () => observer.disconnect();
  }, [activeSection]);

  useEffect(() => {
    if (typeof document === 'undefined' || !('fonts' in document)) return undefined;
    let cancelled = false;
    void document.fonts.ready.then(() => {
      if (!cancelled) {
        const list = tablistRef.current;
        const activeTab = list?.querySelector<HTMLButtonElement>(`[data-health-section="${activeSection}"]`);
        if (list && activeTab && activeTab.offsetWidth) {
          setThumb({ x: activeTab.offsetLeft - 4, w: activeTab.offsetWidth });
        }
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeSection]);

  return (
    <>
      <div className="wb-topbar__left">
        <DSGhostButton
          size="sm"
          iconOnly
          icon={<FigmaIcon name={getSidebarToggleIconName(leftOpen)} size={15} className="i" />}
          className="health-topbar__toggle sidebar-toggle"
          id="health-toggle-left-btn"
          data-testid="health-toggle-left-btn"
          data-side="left"
          aria-expanded={leftOpen}
          aria-label="切换最近记录栏"
          title="切换最近记录栏"
          onClick={onToggleLeft}
        />

        <div className="tm-tablist" role="group" aria-label="健康记录类型" ref={tablistRef} data-testid="health-section-tabs">
          <span
            className="seg-thumb"
            aria-hidden="true"
            style={
              thumb.w > 0
                ? { inlineSize: thumb.w, transform: `translateX(${thumb.x}px)` }
                : undefined
            }
          />
          <button
            type="button"
            className="tm-tab"
            data-health-section="diet"
            aria-pressed={activeSection === 'diet'}
            data-testid="health-tab-diet"
            onClick={() => {
              if (activeSection !== 'diet') onSectionChange('diet');
            }}
          >
            <FigmaIcon name="utensils" size={15} className="i" />
            饮食与饮水
          </button>
          <button
            type="button"
            className="tm-tab"
            data-health-section="sleep"
            aria-pressed={activeSection === 'sleep'}
            data-testid="health-tab-sleep"
            onClick={() => {
              if (activeSection !== 'sleep') onSectionChange('sleep');
            }}
          >
            <FigmaIcon name="moon" size={15} className="i" />
            睡眠作息
          </button>
        </div>
      </div>

      <div className="wb-topbar__right">
        <DSButton
          size="sm"
          mode="outlined"
          intent="solid"
          className="health-csv-btn"
          id="health-csv-btn"
          data-testid="health-csv-btn"
          hidden={activeSection !== 'sleep'}
          aria-label="导入 CSV"
          title="导入 CSV"
          icon={<FigmaIcon name="download" size={15} className="i" />}
          onClick={openCsvImport}
        >
          <span className="health-csv-btn__text">导入 CSV</span>
        </DSButton>

        <div className="health-daynav" role="group" aria-label="切换日期" data-testid="health-daynav">
          <DSGhostButton
            size="sm"
            iconOnly
            icon={<FigmaIcon name="chevron-left" size={14} className="i" />}
            id="health-prev-day-btn"
            data-testid="health-prev-day-btn"
            aria-label="前一天"
            onClick={() => onMoveDay(-1)}
          />
          <DSButton
            size="sm"
            mode="outlined"
            intent="solid"
            className="health-daynav__label"
            id="health-today-btn"
            data-testid="health-today-btn"
            aria-label={`回到今天，当前查看 ${dateLabel}`}
            icon={<FigmaIcon name="calendar" size={14} className="i" />}
            onClick={onBackToday}
          >
            <span id="health-date-text" data-testid="health-date-text">{dateLabel}</span>
          </DSButton>
          <DSGhostButton
            size="sm"
            iconOnly
            icon={<FigmaIcon name="chevron-right" size={14} className="i" />}
            id="health-next-day-btn"
            data-testid="health-next-day-btn"
            aria-label="后一天"
            onClick={() => onMoveDay(1)}
          />
          {/* 决策 H-4：日历图标钮开 DatePicker 浮层保留任意日跳。
              弹层锚点为紧随其后的隐形 DatePicker 壳（sr-only 尺寸），本体不占顶栏版面（截图对比 #4/#18/#26）。 */}
          <DSGhostButton
            size="sm"
            iconOnly
            icon={<FigmaIcon name="calendar" size={14} className="i" />}
            id="health-date-picker-button"
            data-testid="health-date-picker-button"
            aria-label="选择日期"
            aria-haspopup="dialog"
            aria-expanded={pickerOpen}
            onMouseDown={() => {
              wasPickerOpenOnMouseDownRef.current = pickerOpen;
            }}
            onClick={() => {
              if (wasPickerOpenOnMouseDownRef.current) {
                wasPickerOpenOnMouseDownRef.current = false;
                setPickerOpen(false);
                return;
              }
              setPickerOpen((open) => !open);
            }}
          />
          <span className="health-date-picker-anchor" aria-hidden="true">
            <DatePicker
              value={selectedDate}
              open={pickerOpen}
              onOpenChange={(open) => setPickerOpen(open)}
              data-testid="health-date-picker"
              format="YYYY-MM-DD"
              allowClear={false}
              inputReadOnly
              tabIndex={-1}
              classNames={{ root: 'health-date-picker-anchor-host', popup: { root: paperFloatingPanelClassNames.datePicker } }}
              onChange={(value) => {
                if (value) {
                  onPickDate(value);
                  setPickerOpen(false);
                }
              }}
            />
          </span>
        </div>

        <DSButton
          size="sm"
          mode="outlined"
          intent="solid"
          className="health-backtoday"
          id="health-back-today-btn"
          data-testid="health-back-today-btn"
          hidden={isToday}
          onClick={onBackToday}
        >
          回到今天
        </DSButton>
      </div>
    </>
  );
};
export default TopbarButtons;
