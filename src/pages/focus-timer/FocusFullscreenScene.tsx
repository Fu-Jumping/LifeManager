import React from 'react';
import { Minimize2, PanelLeftClose, PanelLeftOpen, Settings } from 'lucide-react';
import { figmaGreenhouseAssetGroups, figmaGreenhouseAssets } from '../../assets/figma-greenhouse/figmaAssetManifest';
import { getFocusBackgroundAssetName } from './focusBackgroundAssets';
import type { FocusSettingsPanelKey, UseFocusTimerControllerResult, UseFocusTimerMediaResult } from './types';
import { FocusControlButtons } from './FocusControlButtons';
import type { FocusTimeDisplayState } from './focusDisplaySettings';
import './FocusFullscreenScene.css';

export interface FocusFullscreenSceneProps {
  controller: UseFocusTimerControllerResult;
  media: UseFocusTimerMediaResult;
  timeDisplay: FocusTimeDisplayState;
  activeSettingsPanel: FocusSettingsPanelKey | null;
  onOpenAudioPanel: (anchor: HTMLElement) => void;
  onOpenBackgroundPanel: (anchor: HTMLElement) => void;
  onOpenDisplayPanel: (anchor: HTMLElement) => void;
  onExitFullscreen: () => void;
  onStartUnavailable?: () => void;
}

const focusAssets = figmaGreenhouseAssets.focus;
const focusGroups = figmaGreenhouseAssetGroups.focus;
const SETTINGS_DRAWER_EXIT_TRANSITION_MS = 180;

const getSelectionLabel = (controller: UseFocusTimerControllerResult): string => {
  const selection = controller.state.selection;
  return selection?.label?.trim() || '尚未选择专注内容';
};

export const FocusFullscreenScene: React.FC<FocusFullscreenSceneProps> = ({
  controller,
  media,
  timeDisplay,
  activeSettingsPanel,
  onOpenAudioPanel,
  onOpenBackgroundPanel,
  onOpenDisplayPanel,
  onExitFullscreen,
  onStartUnavailable,
}) => {
  const { state } = controller;
  const backgroundUrl = media.selectedAtmosphereBackgroundUrl;
  const backgroundAssetName = getFocusBackgroundAssetName(backgroundUrl);
  const selectionLabel = getSelectionLabel(controller);
  const [isSettingsDrawerOpen, setIsSettingsDrawerOpen] = React.useState(false);
  const [isSettingsDrawerClosing, setIsSettingsDrawerClosing] = React.useState(false);
  const settingsDrawerCloseTimerRef = React.useRef<number | null>(null);

  const clearSettingsDrawerCloseTimer = React.useCallback(() => {
    if (settingsDrawerCloseTimerRef.current === null) return;
    window.clearTimeout(settingsDrawerCloseTimerRef.current);
    settingsDrawerCloseTimerRef.current = null;
  }, []);

  React.useEffect(() => () => {
    clearSettingsDrawerCloseTimer();
  }, [clearSettingsDrawerCloseTimer]);

  const handleCenterControl = () => {
    if (!state.hasStarted) {
      controller.start();
      return;
    }
    if (state.isActive) {
      controller.pause();
      return;
    }
    controller.resume();
  };

  const openSettingsDrawer = () => {
    clearSettingsDrawerCloseTimer();
    setIsSettingsDrawerClosing(false);
    setIsSettingsDrawerOpen(true);
  };

  const closeSettingsDrawer = () => {
    clearSettingsDrawerCloseTimer();
    setIsSettingsDrawerClosing(true);
    settingsDrawerCloseTimerRef.current = window.setTimeout(() => {
      settingsDrawerCloseTimerRef.current = null;
      setIsSettingsDrawerClosing(false);
      setIsSettingsDrawerOpen(false);
    }, SETTINGS_DRAWER_EXIT_TRANSITION_MS);
  };

  const isSettingsDrawerVisible = isSettingsDrawerOpen || isSettingsDrawerClosing;
  const settingsDrawerState = isSettingsDrawerClosing ? 'closing' : 'open';
  const settingsToggleTitle = isSettingsDrawerOpen && !isSettingsDrawerClosing ? '收起设置抽屉' : '展开设置抽屉';

  return (
    <section
      data-testid="focus-fullscreen-scene"
      data-focus-phase={state.cycle?.phase ?? 'none'}
      data-focus-background-asset={backgroundAssetName}
      data-focus-background-source={backgroundUrl || ''}
      className="focus-fullscreen-scene"
      style={backgroundUrl ? { backgroundImage: `url("${backgroundUrl}")` } : undefined}
      aria-label="专注沉浸模式"
    >
      <div className="focus-fullscreen-scene__shade" />

      <div className="focus-fullscreen-scene__settings-host">
        <button
          type="button"
          className="focus-fullscreen-scene__tool-button focus-fullscreen-scene__drawer-toggle"
          title={settingsToggleTitle}
          aria-label={settingsToggleTitle}
          aria-expanded={isSettingsDrawerOpen && !isSettingsDrawerClosing}
          onClick={() => {
            if (isSettingsDrawerOpen && !isSettingsDrawerClosing) {
              closeSettingsDrawer();
              return;
            }
            openSettingsDrawer();
          }}
        >
          {isSettingsDrawerOpen && !isSettingsDrawerClosing
            ? <PanelLeftClose aria-hidden="true" size={20} />
            : <PanelLeftOpen aria-hidden="true" size={20} />}
        </button>

        {isSettingsDrawerVisible ? (
          <div
            className="focus-fullscreen-scene__settings-drawer"
            data-testid="focus-fullscreen-settings-drawer"
            data-state={settingsDrawerState}
            data-placement="left"
            data-orientation="horizontal"
            aria-label="专注设置"
          >
            <button
              type="button"
              className="focus-fullscreen-scene__tool-button"
              title="背景音设置"
              aria-label="背景音设置"
              data-focus-settings-trigger="true"
              data-focus-settings-panel="audio"
              aria-pressed={activeSettingsPanel === 'audio'}
              onClick={(event) => onOpenAudioPanel(event.currentTarget)}
            >
              <img src={focusAssets[focusGroups.timerScene.toolAudio]} alt="" />
            </button>
            <button
              type="button"
              className="focus-fullscreen-scene__tool-button"
              title="背景图设置"
              aria-label="背景图设置"
              data-focus-settings-trigger="true"
              data-focus-settings-panel="background"
              aria-pressed={activeSettingsPanel === 'background'}
              onClick={(event) => onOpenBackgroundPanel(event.currentTarget)}
            >
              <img src={focusAssets[focusGroups.timerScene.toolBackground]} alt="" />
            </button>
            <button
              type="button"
              className="focus-fullscreen-scene__tool-button"
              title="显示设置"
              aria-label="显示设置"
              data-focus-settings-trigger="true"
              data-focus-settings-panel="display"
              aria-pressed={activeSettingsPanel === 'display'}
              onClick={(event) => onOpenDisplayPanel(event.currentTarget)}
            >
              <Settings aria-hidden="true" size={20} />
            </button>
          </div>
        ) : null}
      </div>

      <button
        type="button"
        className="focus-fullscreen-scene__tool-button focus-fullscreen-scene__exit-button"
        title="退出全屏"
        aria-label="退出全屏"
        onClick={onExitFullscreen}
      >
        <Minimize2 aria-hidden="true" size={22} />
      </button>

      <div className="focus-fullscreen-scene__center">
        <div className="focus-fullscreen-scene__eyebrow">{timeDisplay.modeStatusText}</div>
        <h1 style={{ color: '#f7fff2' }}>专注时刻</h1>
        <div
          className="focus-fullscreen-scene__time"
          data-time-size={timeDisplay.timeSize}
          style={{ color: '#f7fff2', fontFamily: timeDisplay.fontFamily }}
        >
          {timeDisplay.primaryText}
        </div>
        {timeDisplay.secondaryText ? (
          <div className="focus-fullscreen-scene__secondary-time">
            {timeDisplay.secondaryText}
          </div>
        ) : null}
        <div className="focus-fullscreen-scene__selection" title={selectionLabel}>
          <span className="focus-fullscreen-scene__selection-text">{selectionLabel}</span>
        </div>

        <FocusControlButtons
          className="focus-fullscreen-scene__controls"
          hasStarted={state.hasStarted}
          isActive={state.isActive}
          canStart={state.canStart}
          onNextTrack={media.nextTrack}
          onPrimary={handleCenterControl}
          onPrimaryUnavailable={onStartUnavailable}
          onStop={controller.requestStop}
        />
      </div>
    </section>
  );
};
