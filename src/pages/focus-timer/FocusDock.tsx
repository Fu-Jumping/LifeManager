import React from 'react';
import { FigmaIcon } from '../../components/design-system';
import { FocusIconSpeakerOff, FocusIconSpeakerOn } from './prototypeIcons';
import type { UseFocusTimerMediaResult } from './types';

export interface FocusDockLabels {
  timerText: string;
  audioText: string;
  backgroundText: string;
}

export interface FocusDockProps {
  labels: FocusDockLabels;
  media: UseFocusTimerMediaResult;
  onMuteToggle: () => void;
  onOpenTimerParam: (event?: React.MouseEvent) => void;
  timerParamOpen?: boolean;
  onOpenAudioPanel: (anchor: HTMLElement) => void;
  onOpenBackgroundPanel: (anchor: HTMLElement) => void;
  onOpenDisplayPanel: (anchor: HTMLElement) => void;
  activeSettingsPanel?: string | null;
  onToggleFloating: () => void;
  onFloatingUnavailable?: () => void;
  canOpenFloating: boolean;
}

/**
 * 底部控制坞（原型 24172-24192 + 10330-10407）。
 * 普通画布与沉浸场景共用；坞条尾部 ghost 位承载悬浮窗入口（差异表 #16，决策保留）。
 */
export const FocusDock: React.FC<FocusDockProps> = ({
  labels,
  media,
  onMuteToggle,
  onOpenTimerParam,
  timerParamOpen = false,
  onOpenAudioPanel,
  onOpenBackgroundPanel,
  onOpenDisplayPanel,
  activeSettingsPanel = null,
  onToggleFloating,
  onFloatingUnavailable,
  canOpenFloating,
}) => {
  const barRef = React.useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = React.useState(false);
  const [canScrollRight, setCanScrollRight] = React.useState(false);

  const syncScrollState = React.useCallback(() => {
    const el = barRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    setCanScrollLeft(el.scrollLeft > 1);
    setCanScrollRight(maxScroll - el.scrollLeft > 1);
  }, []);

  React.useEffect(() => {
    const el = barRef.current;
    if (!el) return undefined;
    syncScrollState();
    const rafId = typeof window.requestAnimationFrame === 'function'
      ? window.requestAnimationFrame(syncScrollState)
      : null;
    const handleWheel = (event: WheelEvent) => {
      if (
        event.ctrlKey
        || el.scrollWidth <= el.clientWidth
        || Math.abs(event.deltaY) <= Math.abs(event.deltaX)
      ) {
        return;
      }
      event.preventDefault();
      el.scrollLeft += event.deltaY;
      syncScrollState();
    };
    el.addEventListener('scroll', syncScrollState, { passive: true });
    el.addEventListener('wheel', handleWheel, { passive: false });
    window.addEventListener('resize', syncScrollState);
    if (typeof ResizeObserver === 'undefined') {
      return () => {
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        el.removeEventListener('scroll', syncScrollState);
        el.removeEventListener('wheel', handleWheel);
        window.removeEventListener('resize', syncScrollState);
      };
    }
    const observer = new ResizeObserver(syncScrollState);
    observer.observe(el);
    if (el.parentElement) observer.observe(el.parentElement);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      observer.disconnect();
      el.removeEventListener('scroll', syncScrollState);
      el.removeEventListener('wheel', handleWheel);
      window.removeEventListener('resize', syncScrollState);
    };
  }, [syncScrollState, labels.timerText, labels.audioText, labels.backgroundText]);

  const isMuted = Boolean(media.isMuted);
  const muteLabel = isMuted
    ? '取消静音'
    : media.isPlayingNoise
      ? '静音背景音'
      : '开启背景音';
  const handleFloating = () => {
    if (!canOpenFloating) {
      onFloatingUnavailable?.();
      return;
    }
    onToggleFloating();
  };

  return (
    <div className="focus-dock">
      <div
        ref={barRef}
        className="focus-dock__bar"
        data-testid="focus-dock-bar"
        data-can-scroll-left={canScrollLeft ? 'true' : 'false'}
        data-can-scroll-right={canScrollRight ? 'true' : 'false'}
      >
        <div className="focus-dock__item">
          <button
            type="button"
            className={`focus-dock__btn${timerParamOpen ? ' is-active' : ''}`}
            id="focus-dock-timer"
            data-testid="focus-dock-timer"
            aria-label="打开计时设置"
            aria-expanded={timerParamOpen}
            onClick={(event) => onOpenTimerParam(event)}
          >
            <FigmaIcon name="clock" size={14} className="i" aria-hidden={true} />
            <span id="focus-dock-timer-text" title={labels.timerText}>{labels.timerText}</span>
          </button>
        </div>
        <div className="focus-dock__item focus-dock__item--split">
          <button
            type="button"
            className="focus-dock__mute"
            id="focus-mute-btn"
            data-testid="focus-mute-btn"
            aria-pressed={isMuted}
            title={muteLabel}
            aria-label={muteLabel}
            onClick={onMuteToggle}
          >
            <span className="focus-mute-on"><FocusIconSpeakerOn /></span>
            <span className="focus-mute-off"><FocusIconSpeakerOff /></span>
          </button>
          <button
            type="button"
            className={`focus-dock__btn focus-dock__btn--audio${activeSettingsPanel === 'audio' ? ' is-active' : ''}`}
            id="focus-dock-audio"
            data-testid="focus-dock-audio"
            data-focus-settings-trigger="true"
            data-focus-settings-panel="audio"
            aria-label="背景音设置"
            title="背景音设置"
            aria-expanded={activeSettingsPanel === 'audio'}
            onClick={(event) => onOpenAudioPanel(event.currentTarget)}
          >
            <span id="focus-dock-audio-text" title={labels.audioText}>{labels.audioText}</span>
          </button>
        </div>
        <div className="focus-dock__item">
          <button
            type="button"
            className={`focus-dock__btn${activeSettingsPanel === 'background' ? ' is-active' : ''}`}
            id="focus-dock-bg"
            data-testid="focus-dock-bg"
            data-focus-settings-trigger="true"
            data-focus-settings-panel="background"
            aria-label="背景图设置"
            title="背景图设置"
            aria-expanded={activeSettingsPanel === 'background'}
            onClick={(event) => onOpenBackgroundPanel(event.currentTarget)}
          >
            <FigmaIcon name="image" size={14} className="i" aria-hidden={true} />
            <span id="focus-dock-bg-text" title={labels.backgroundText}>{labels.backgroundText}</span>
          </button>
        </div>
        <div className="focus-dock__item">
          <button
            type="button"
            className={`focus-dock__btn focus-dock__btn--icon${activeSettingsPanel === 'display' ? ' is-active' : ''}`}
            id="focus-dock-display"
            data-testid="focus-dock-display"
            data-focus-settings-trigger="true"
            data-focus-settings-panel="display"
            aria-label="显示设置"
            title="显示设置"
            aria-expanded={activeSettingsPanel === 'display'}
            onClick={(event) => onOpenDisplayPanel(event.currentTarget)}
          >
            <FigmaIcon name="font-size" size={14} className="i" aria-hidden={true} />
          </button>
        </div>
        <div className="focus-dock__item">
          <button
            type="button"
            className="focus-dock__btn focus-dock__btn--icon"
            data-testid="focus-dock-pip"
            aria-label="打开悬浮窗"
            title="打开悬浮窗"
            onClick={handleFloating}
          >
            <FigmaIcon name="pip" size={14} className="i" aria-hidden={true} />
          </button>
        </div>
      </div>
    </div>
  );
};
