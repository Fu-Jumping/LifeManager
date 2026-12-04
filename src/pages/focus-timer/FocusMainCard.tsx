import React from 'react';
import { FigmaIcon } from '../../components/design-system';
import { useTransientScrollbar } from '../../hooks/useTransientScrollbar';
import { getFocusBackgroundAssetName } from './focusBackgroundAssets';
import type { FocusSettingsPanelKey, UseFocusTimerControllerResult, UseFocusTimerMediaResult } from './types';
import { FocusControlButtons } from './FocusControlButtons';
import { FocusModePill } from './FocusModePill';
import { FocusTimerProgressRing } from './FocusTimerProgressRing';
import type { FocusTimeDisplayState } from './focusDisplaySettings';
import './FocusTimerPaperScene.css';

export interface FocusMainCardProps {
  controller: UseFocusTimerControllerResult;
  media: UseFocusTimerMediaResult;
  timeDisplay: FocusTimeDisplayState;
  contentPicker: React.ReactNode;
  growthPanel: React.ReactNode;
  activeSettingsPanel: FocusSettingsPanelKey | null;
  onOpenAudioPanel: (anchor: HTMLElement) => void;
  onOpenBackgroundPanel: (anchor: HTMLElement) => void;
  onOpenDisplayPanel: (anchor: HTMLElement) => void;
  onFullscreen: () => void;
  onStartUnavailable?: () => void;
}

export const FocusMainCard: React.FC<FocusMainCardProps> = ({
  controller,
  media,
  timeDisplay,
  contentPicker,
  growthPanel,
  activeSettingsPanel,
  onOpenAudioPanel,
  onOpenBackgroundPanel,
  onOpenDisplayPanel,
  onFullscreen,
  onStartUnavailable,
}) => {
  const { state } = controller;
  const [isSidePanelCollapsed, setIsSidePanelCollapsed] = React.useState(false);
  const sidePanelScrollbar = useTransientScrollbar();
  const sidePanelToggleTitle = isSidePanelCollapsed ? '展开右侧栏' : '隐藏右侧栏';
  const atmosphereBackgroundUrl = media.selectedAtmosphereBackgroundUrl;
  const atmosphereBackgroundAssetName = getFocusBackgroundAssetName(atmosphereBackgroundUrl);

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

  const handleFloatingToggle = () => {
    if (!state.hasStarted && !state.canStart) {
      onStartUnavailable?.();
      return;
    }

    void controller.toggleFloating();
  };

  return (
    <section
      data-testid="focus-main-card"
      data-focus-phase={state.cycle?.phase ?? 'none'}
      data-focus-background-asset={atmosphereBackgroundAssetName}
      data-focus-background-source={atmosphereBackgroundUrl || ''}
      data-side-panel-state={isSidePanelCollapsed ? 'collapsed' : 'expanded'}
      className={`focus-main-card${isSidePanelCollapsed ? ' is-side-panel-collapsed' : ''}`}
      style={atmosphereBackgroundUrl ? { backgroundImage: `url("${atmosphereBackgroundUrl}")` } : undefined}
      aria-label="专注时刻"
    >
      <div className="focus-main-card__tools" aria-label="专注设置">
        <button
          type="button"
          className="focus-main-card__tool-button"
          data-focus-settings-trigger="true"
          data-focus-settings-panel="audio"
          aria-pressed={activeSettingsPanel === 'audio'}
          title="背景音设置"
          onClick={(event) => onOpenAudioPanel(event.currentTarget)}
        >
          <FigmaIcon name="music" size={18} aria-hidden={true} />
        </button>
        <button
          type="button"
          className="focus-main-card__tool-button"
          data-focus-settings-trigger="true"
          data-focus-settings-panel="background"
          aria-pressed={activeSettingsPanel === 'background'}
          title="背景图设置"
          onClick={(event) => onOpenBackgroundPanel(event.currentTarget)}
        >
          <FigmaIcon name="image" size={18} aria-hidden={true} />
        </button>
        <button
          type="button"
          className="focus-main-card__tool-button"
          data-focus-settings-trigger="true"
          data-focus-settings-panel="display"
          aria-pressed={activeSettingsPanel === 'display'}
          title="显示设置"
          onClick={(event) => onOpenDisplayPanel(event.currentTarget)}
        >
          <FigmaIcon name="settings" aria-hidden={true} size={18} />
        </button>
        <button
          type="button"
          className="focus-main-card__tool-button"
          title="打开悬浮窗"
          aria-label="打开悬浮窗"
          onClick={handleFloatingToggle}
        >
          <FigmaIcon name="pip" aria-hidden={true} size={18} />
        </button>
        <button
          type="button"
          className="focus-main-card__tool-button"
          title="进入全屏"
          aria-label="进入全屏"
          onClick={onFullscreen}
        >
          <FigmaIcon name="expand" aria-hidden={true} size={18} />
        </button>
      </div>

      <div className="focus-main-card__timer-stage">
        <div className="focus-main-card__timer-copy">
          <h2>专注时刻</h2>
          <p>保持专注，成就更好的自己</p>
        </div>

        <div className="focus-main-card__mode-area" data-mode={state.mode}>
          <FocusModePill
            mode={state.mode}
            disabled={state.hasStarted}
            onChange={controller.setMode}
          />

          {state.cycle ? (
            <span
              className="focus-main-card__cycle-tag"
              data-testid="focus-main-card-cycle-tag"
              data-focus-phase={state.cycle.phase}
            >
              第 {state.cycle.roundInSet}/{state.cycle.roundsPerSet} 轮 · 第 {state.cycle.setIndex} 组
            </span>
          ) : null}

          {state.mode === 'custom' && !state.hasStarted ? (
            <label
              className="focus-main-card__duration"
              data-testid="focus-custom-duration-control"
              data-variant="paper-minute-pill"
            >
              <span className="focus-main-card__duration-label">分钟</span>
              <input
                className="focus-main-card__duration-input"
                type="number"
                min={1}
                step={1}
                inputMode="numeric"
                aria-label="自定义倒计时分钟"
                value={state.customMinutes}
                onChange={(event) => controller.setCustomMinutes(Number(event.target.value))}
              />
            </label>
          ) : null}
        </div>

        <div className="focus-main-card__ring-wrap">
          <FocusTimerProgressRing
            mode={state.mode}
            hasStarted={state.hasStarted}
            initialTimeSeconds={state.initialTimeSeconds}
            timeSeconds={state.timeSeconds}
          />
          <div
            className="focus-main-card__time"
            data-time-size={timeDisplay.timeSize}
            style={{ fontFamily: timeDisplay.fontFamily }}
          >
            {timeDisplay.primaryText}
          </div>
          {timeDisplay.secondaryText ? (
            <div className="focus-main-card__secondary-time">
              {timeDisplay.secondaryText}
            </div>
          ) : null}
          <div className="focus-main-card__status">{timeDisplay.modeStatusText}</div>
        </div>

        <div className="focus-main-card__controls-wrap">
          <FocusControlButtons
            hasStarted={state.hasStarted}
            isActive={state.isActive}
            canStart={state.canStart}
            onNextTrack={media.nextTrack}
            onPrimary={handleCenterControl}
            onPrimaryUnavailable={onStartUnavailable}
            onStop={controller.requestStop}
          />
        </div>
      </div>

      <button
        type="button"
        className="focus-main-card__side-toggle"
        aria-controls="focus-main-card-side-panel"
        aria-expanded={!isSidePanelCollapsed}
        aria-label={sidePanelToggleTitle}
        title={sidePanelToggleTitle}
        onClick={() => setIsSidePanelCollapsed((collapsed) => !collapsed)}
      >
        {isSidePanelCollapsed
          ? <FigmaIcon name="chevron-left" aria-hidden={true} size={18} />
          : <FigmaIcon name="chevron-right" aria-hidden={true} size={18} />}
      </button>

      <aside
        id="focus-main-card-side-panel"
        data-testid="focus-main-card-side-panel"
        className={`focus-main-card__side-panel ${sidePanelScrollbar.scrollbarClassName}`}
        aria-hidden={isSidePanelCollapsed}
        onScroll={sidePanelScrollbar.handleScroll}
      >
        {contentPicker}
        {growthPanel}
      </aside>
    </section>
  );
};
