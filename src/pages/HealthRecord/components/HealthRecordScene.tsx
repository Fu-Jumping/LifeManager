import React from 'react';
import { DatePicker } from 'antd';
import { CalendarOutlined, CoffeeOutlined, MoonOutlined } from '@ant-design/icons';
import type { Dayjs } from 'dayjs';
import { PaperButton, PaperTabs } from '../../../components/paper';
import '../HealthRecordScene.css';

export type HealthRecordSection = 'sleep' | 'diet';

interface HealthRecordSceneProps {
  activeSection: HealthRecordSection;
  selectedDate: Dayjs;
  selectedDateText: string;
  sectionIntro: string;
  isToday: boolean;
  onSectionChange: (section: HealthRecordSection) => void;
  onTodayClick: () => void;
  onSelectedDateChange: (date: Dayjs) => void;
  children: React.ReactNode;
}

const paperFloatingClassNames = { popup: { root: 'paper-floating' } };

const sectionTabs = [
  {
    value: 'sleep',
    label: (
      <span className="health-record-section-tab">
        <MoonOutlined aria-hidden="true" />
        <span>睡眠</span>
      </span>
    ),
  },
  {
    value: 'diet',
    label: (
      <span className="health-record-section-tab">
        <CoffeeOutlined aria-hidden="true" />
        <span>饮食/饮水</span>
      </span>
    ),
  },
];

const HealthRecordScene: React.FC<HealthRecordSceneProps> = ({
  activeSection,
  selectedDate,
  selectedDateText,
  sectionIntro,
  isToday,
  onSectionChange,
  onTodayClick,
  onSelectedDateChange,
  children,
}) => (
  <section
    data-testid="health-record-figma-scene"
    className={`health-record-page-root health-record-figma-scene health-record-figma-scene--${activeSection}`}
    data-active-section={activeSection}
    data-background-source="paper"
    data-surface="paper-workbench"
    data-layout="workbench"
  >
    <div className="health-record-figma-scene__frame">
      <div className="health-record-figma-scene__workspace" data-workspace-surface="paper">
        <header className="health-record-figma-scene__hero" data-testid="health-record-hero">
          <div className="health-record-figma-scene__hero-copy">
            <h1>健康记录</h1>
            <p>{sectionIntro}</p>
          </div>

          <div className="health-record-figma-scene__hero-controls">
            <PaperTabs
              ariaLabel="健康记录子界面"
              className="health-record-section-tabs"
              items={sectionTabs}
              activeKey={activeSection}
              onChange={(key) => onSectionChange(key as HealthRecordSection)}
              testId="health-record-section-switch"
            />

            <PaperButton
              className="health-record-hero-button"
              icon={<CalendarOutlined aria-hidden="true" />}
              disabled={isToday}
              onClick={onTodayClick}
            >
              今天
            </PaperButton>

            <DatePicker
              value={selectedDate}
              classNames={paperFloatingClassNames}
              onChange={(value) => {
                if (value) {
                  onSelectedDateChange(value);
                }
              }}
              allowClear={false}
              className="health-record-date-picker"
              suffixIcon={<CalendarOutlined />}
            />
          </div>
        </header>

        <div data-testid="health-record-restore-selected-date" className="health-record-sr-state">
          {selectedDateText}
        </div>
        <div data-testid="health-record-active-section" className="health-record-sr-state">
          {activeSection}
        </div>

        <main
          key={activeSection}
          className="health-record-figma-scene__stage"
          data-testid="health-record-stage"
        >
          {children}
        </main>
      </div>
    </div>
  </section>
);

export default HealthRecordScene;
