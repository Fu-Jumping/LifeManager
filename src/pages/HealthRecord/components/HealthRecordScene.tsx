import React from 'react';
import { Button, DatePicker } from 'antd';
import { CalendarOutlined } from '@ant-design/icons';
import type { Dayjs } from 'dayjs';
import {
  figmaGreenhouseAssetGroups,
  figmaGreenhouseAssets,
} from '../../../assets/figma-greenhouse/figmaAssetManifest';
import { getGeneratedUiAssetUrl } from '../../../assets/generated-ui-assets/generatedUiAssetManifest';
import { greenhouseModalFloatingPanelClassNames } from '../../../components/greenhouse-modal';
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

const healthAssets = figmaGreenhouseAssets.health;
const healthGroups = figmaGreenhouseAssetGroups.health;
const APP_SHARED_GREENHOUSE_BACKGROUND_ASSET = 'daily-summary-garden/garden-ground.png';

const getAssetUrl = (assetName: keyof typeof healthAssets): string => healthAssets[assetName];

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
}) => {
  const activeGroups = activeSection === 'sleep' ? healthGroups.sleep : healthGroups.diet;
  const datePickerClassNames = { popup: { root: greenhouseModalFloatingPanelClassNames.datePicker } };
  const sceneStyle = {
    '--health-record-surface-bg': `url(${getAssetUrl(activeGroups.sceneBackground)})`,
    '--generated-health-glass-texture': `url(${getGeneratedUiAssetUrl('texture-health-glass-condensation-soft')})`,
    '--generated-health-paper-texture': `url(${getGeneratedUiAssetUrl('texture-health-paper-fiber-warm')})`,
  } as React.CSSProperties;

  return (
    <section
      data-testid="health-record-figma-scene"
      className={`health-record-page-root health-record-figma-scene health-record-figma-scene--${activeSection}`}
      data-active-section={activeSection}
      data-background-source="app-shared-greenhouse"
      data-background-asset={APP_SHARED_GREENHOUSE_BACKGROUND_ASSET}
      data-health-surface-asset={activeGroups.sceneBackground}
      data-generated-ui-assets="health-material-pilot"
      style={sceneStyle}
    >
      <div
        className="health-record-figma-scene__workspace"
        data-workspace-surface="transparent-layout"
      >
        <header className="health-record-figma-scene__hero" data-testid="health-record-hero">
          <div className="health-record-figma-scene__hero-copy">
            <img
              src={getAssetUrl(activeGroups.heroPlant)}
              alt=""
              className="health-record-figma-scene__hero-plant"
              data-testid="health-record-hero-plant"
              data-asset-name={activeGroups.heroPlant}
              draggable={false}
            />
            <div className="health-record-figma-scene__hero-text">
              <h1>健康记录</h1>
              <p>{sectionIntro}</p>
            </div>
          </div>

          <div className="health-record-figma-scene__hero-controls">
            <div
              className="health-record-section-switch"
              role="tablist"
              aria-label="健康记录子界面"
              data-active-section={activeSection}
              data-visual-style="statistics-greenhouse"
            >
              <span
                className="health-record-section-switch__thumb"
                data-testid="health-record-section-switch-thumb"
                aria-hidden="true"
              />
              <button
                type="button"
                role="tab"
                aria-selected={activeSection === 'sleep'}
                className={`health-record-section-switch__item${activeSection === 'sleep' ? ' is-active' : ''}`}
                onClick={() => onSectionChange('sleep')}
              >
                <img
                  src={getAssetUrl(activeGroups.heroControls.sleepIcon)}
                  alt=""
                  data-asset-name={activeGroups.heroControls.sleepIcon}
                  draggable={false}
                />
                <span>睡眠</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeSection === 'diet'}
                className={`health-record-section-switch__item${activeSection === 'diet' ? ' is-active' : ''}`}
                onClick={() => onSectionChange('diet')}
              >
                <img
                  src={getAssetUrl(activeGroups.heroControls.dietIcon)}
                  alt=""
                  data-asset-name={activeGroups.heroControls.dietIcon}
                  draggable={false}
                />
                <span>饮食/饮水</span>
              </button>
            </div>

            <Button
              className="health-record-hero-button"
              icon={<CalendarOutlined />}
              disabled={isToday}
              onClick={onTodayClick}
            >
              今天
            </Button>

            <DatePicker
              value={selectedDate}
              classNames={datePickerClassNames}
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
    </section>
  );
};

export default HealthRecordScene;
