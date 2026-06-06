import React from 'react';
import { figmaGreenhouseAssetGroups, figmaGreenhouseAssets } from '../../assets/figma-greenhouse/figmaAssetManifest';
import type {
  FocusSettingsPanelKey,
  UseFocusRecordsResult,
  UseFocusTargetsResult,
  UseFocusTimerControllerResult,
  UseFocusTimerMediaResult,
} from './types';
import { FocusContentPicker } from './FocusContentPicker';
import { FocusGoalCard } from './FocusGoalCard';
import { FocusGrowthPanel } from './FocusGrowthPanel';
import { FocusMainCard } from './FocusMainCard';
import type { FocusTimeDisplayState } from './focusDisplaySettings';
import './FocusTimerGardenScene.css';

export interface FocusTimerGardenSceneProps {
  controller: UseFocusTimerControllerResult;
  media: UseFocusTimerMediaResult;
  timeDisplay: FocusTimeDisplayState;
  targets: UseFocusTargetsResult;
  records: UseFocusRecordsResult;
  allowManualEntry: boolean;
  onManualEntry: () => void;
  onOpenRecord: (log: import('../../types').FocusLog) => void;
  activeSettingsPanel: FocusSettingsPanelKey | null;
  onOpenAudioPanel: (anchor: HTMLElement) => void;
  onOpenBackgroundPanel: (anchor: HTMLElement) => void;
  onOpenDisplayPanel: (anchor: HTMLElement) => void;
  onFullscreen: () => void;
  onStartUnavailable?: () => void;
}

const focusFigmaAssets = figmaGreenhouseAssets.focus;
const focusFigmaGroups = figmaGreenhouseAssetGroups.focus;

export const FocusTimerGardenScene: React.FC<FocusTimerGardenSceneProps> = ({
  controller,
  media,
  timeDisplay,
  targets,
  records,
  allowManualEntry,
  onManualEntry,
  onOpenRecord,
  activeSettingsPanel,
  onOpenAudioPanel,
  onOpenBackgroundPanel,
  onOpenDisplayPanel,
  onFullscreen,
  onStartUnavailable,
}) => (
  <div
    data-testid="focus-greenhouse-scene"
    data-figma-background-asset={focusFigmaGroups.sceneBackground}
    className="focus-greenhouse-scene"
    style={{ backgroundImage: `url("${focusFigmaAssets[focusFigmaGroups.sceneBackground]}")` }}
    >
      <div className="focus-greenhouse-scene__content">
        <FocusGoalCard
        tasks={targets.state.tasks}
        habits={targets.state.habits}
        recentRecords={records.recentRecords}
        allowManualEntry={allowManualEntry}
        activeTab={targets.state.activeTab}
        onTabChange={targets.actions.setActiveTab}
        onManualEntry={onManualEntry}
        onOpenRecord={onOpenRecord}
        actions={targets.actions}
      />
      <FocusMainCard
        controller={controller}
        media={media}
        timeDisplay={timeDisplay}
        activeSettingsPanel={activeSettingsPanel}
        onOpenAudioPanel={onOpenAudioPanel}
        onOpenBackgroundPanel={onOpenBackgroundPanel}
        onOpenDisplayPanel={onOpenDisplayPanel}
        onFullscreen={onFullscreen}
        onStartUnavailable={onStartUnavailable}
        contentPicker={(
          <FocusContentPicker
            selection={controller.state.selection}
            tasks={targets.state.tasks.map((task) => ({ id: task.id, title: task.title }))}
            habits={targets.state.habits.map((habit) => ({ id: habit.id, title: habit.title }))}
            disabled={controller.state.hasStarted}
            onChange={controller.setSelection}
          />
        )}
        growthPanel={(
          <FocusGrowthPanel
            completedFocusCount={records.completedFocusCount}
            achievements={records.achievements}
            selection={controller.state.selection}
          />
        )}
      />
    </div>
    <img
      className="focus-greenhouse-scene__decor focus-greenhouse-scene__decor--watering-can"
      src={focusFigmaAssets[focusFigmaGroups.sceneDecor.lowerRightWateringCan]}
      alt=""
      data-figma-asset-name={focusFigmaGroups.sceneDecor.lowerRightWateringCan}
    />
  </div>
);
