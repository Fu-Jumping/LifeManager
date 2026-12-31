import React from 'react';
import { InputNumber, Slider } from 'antd';
import { DSSwitch } from '../../components/design-system';
import type {
  FocusClockDisplayMode,
  FocusClockHourCycle,
  FocusFloatingLayoutPreset,
  FocusTimeSize,
} from '../../types';

import { FOCUS_FLOATING_SIZE_LIMITS } from '../../focus-floating/focusFloatingDisplaySettings';

type FocusTimerDisplayPanelProps = {
  clockMode: FocusClockDisplayMode;
  clockHourCycle: FocusClockHourCycle;
  showClockSeconds: boolean;
  timeSize: FocusTimeSize;
  fontFamily: string;
  floatingLayoutPreset: FocusFloatingLayoutPreset;
  floatingShowTargetName: boolean;
  floatingWidth: number;
  floatingHeight: number;
  onClockModeChange: (mode: FocusClockDisplayMode) => void;
  onClockHourCycleChange: (value: FocusClockHourCycle) => void;
  onShowClockSecondsChange: (value: boolean) => void;
  onTimeSizeChange: (value: FocusTimeSize) => void;
  onFontFamilyChange: (value: string) => void;
  onFloatingLayoutPresetChange: (value: FocusFloatingLayoutPreset) => void;
  onFloatingShowTargetNameChange: (value: boolean) => void;
  onFloatingWidthChange: (value: number) => void;
  onFloatingHeightChange: (value: number) => void;
};

type SizeControlProps = {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (value: number) => void;
};

const SizeControl: React.FC<SizeControlProps> = ({
  label,
  min,
  max,
  step,
  value,
  onChange,
}) => {
  const normalizeSizeValue = React.useCallback((nextValue: number) => {
    const clamped = Math.max(min, Math.min(nextValue, max));
    return Math.round((clamped - min) / step) * step + min;
  }, [max, min, step]);
  const normalizeSliderReleaseValue = React.useCallback((nextValue: number) => {
    const normalizedValue = normalizeSizeValue(nextValue);
    if (normalizedValue <= min + step) {
      return min;
    }
    if (normalizedValue >= max - step) {
      return max;
    }
    return normalizedValue;
  }, [max, min, normalizeSizeValue, step]);
  const [draftValue, setDraftValue] = React.useState(() => normalizeSizeValue(value));
  const [isSliding, setIsSliding] = React.useState(false);
  const draftValueRef = React.useRef(draftValue);
  const committedValueRef = React.useRef(normalizeSizeValue(value));
  const isSlidingRef = React.useRef(false);

  React.useEffect(() => {
    if (!isSliding) {
      const normalizedValue = normalizeSizeValue(value);
      setDraftValue(normalizedValue);
      draftValueRef.current = normalizedValue;
      committedValueRef.current = normalizedValue;
    }
  }, [isSliding, normalizeSizeValue, value]);

  const commitValue = React.useCallback((
    nextValue: number,
    options: { snapSliderEndpoint?: boolean } = {},
  ) => {
    const normalizedValue = options.snapSliderEndpoint
      ? normalizeSliderReleaseValue(nextValue)
      : normalizeSizeValue(nextValue);
    setIsSliding(false);
    isSlidingRef.current = false;
    setDraftValue(normalizedValue);
    draftValueRef.current = normalizedValue;
    if (committedValueRef.current === normalizedValue) {
      return;
    }

    committedValueRef.current = normalizedValue;
    onChange(normalizedValue);
  }, [normalizeSizeValue, normalizeSliderReleaseValue, onChange]);

  const commitDraftValue = React.useCallback(() => {
    if (!isSlidingRef.current) return;
    commitValue(draftValueRef.current, { snapSliderEndpoint: true });
  }, [commitValue]);

  React.useEffect(() => {
    if (!isSliding) return undefined;
    const handleGlobalPointerEnd = () => {
      commitDraftValue();
    };
    window.addEventListener('pointerup', handleGlobalPointerEnd);
    window.addEventListener('pointercancel', handleGlobalPointerEnd);
    return () => {
      window.removeEventListener('pointerup', handleGlobalPointerEnd);
      window.removeEventListener('pointercancel', handleGlobalPointerEnd);
    };
  }, [commitDraftValue, isSliding]);

  const getSingleValue = (nextValue: number | number[] | null): number | null => {
    if (typeof nextValue === 'number' && Number.isFinite(nextValue)) {
      return nextValue;
    }
    return null;
  };

  const handleSliderChange = (nextValue: number | number[]) => {
    const singleValue = getSingleValue(nextValue);
    if (singleValue === null) return;
    const normalizedValue = normalizeSizeValue(singleValue);
    setIsSliding(true);
    isSlidingRef.current = true;
    setDraftValue(normalizedValue);
    draftValueRef.current = normalizedValue;
  };

  const handleSliderChangeComplete = (nextValue: number | number[]) => {
    const singleValue = getSingleValue(nextValue);
    if (singleValue !== null) {
      commitValue(singleValue, { snapSliderEndpoint: true });
      return;
    }

    isSlidingRef.current = false;
    setIsSliding(false);
    setDraftValue(committedValueRef.current);
    draftValueRef.current = committedValueRef.current;
  };

  const handleInputChange = (nextValue: number | null) => {
    const singleValue = getSingleValue(nextValue);
    if (singleValue !== null) {
      commitValue(singleValue);
    }
  };

  return (
    <div className="focus-field-row">
      <span className="focus-field__label">{label}</span>
      <div className="focus-display-size-ctrl">
        <div
          onPointerUpCapture={commitDraftValue}
          onBlurCapture={commitDraftValue}
          onKeyUpCapture={commitDraftValue}
        >
          <Slider
            min={min}
            max={max}
            step={step}
            value={draftValue}
            onChange={handleSliderChange}
            onChangeComplete={handleSliderChangeComplete}
            onAfterChange={handleSliderChangeComplete}
            tooltip={{ formatter: (nextValue) => `${nextValue}px` }}
          />
        </div>
        <InputNumber
          aria-label={label}
          size="small"
          min={min}
          max={max}
          step={step}
          value={draftValue}
          controls
          onChange={handleInputChange}
          style={{ width: 74 }}
          suffix="px"
        />
      </div>
    </div>
  );
};

const TIME_SIZE_OPTIONS: Array<{ value: FocusTimeSize; label: string }> = [
  { value: 'compact', label: '紧凑' },
  { value: 'normal', label: '标准' },
  { value: 'large', label: '特大' },
];

const FONT_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "'JetBrains Mono', 'Roboto Mono', monospace", label: '等宽' },
  { value: "'Inter', 'Helvetica Neue', Arial, sans-serif", label: '系统' },
  { value: "'Georgia', 'Times New Roman', serif", label: '衬线' },
];

const CLOCK_MODE_OPTIONS: Array<{ value: FocusClockDisplayMode; label: string }> = [
  { value: 'timer', label: '计时' },
  { value: 'clock', label: '时钟' },
  { value: 'both', label: '全部' },
];

const LAYOUT_OPTIONS: Array<{ value: FocusFloatingLayoutPreset; label: string }> = [
  { value: 'compact', label: '紧凑' },
  { value: 'standard', label: '标准' },
  { value: 'bar', label: '横条' },
];

const buildChipRow = <T extends string | number | boolean>(
  options: Array<{ value: T; label: string }>,
  activeValue: T,
  onSelect: (value: T) => void,
  groupLabel: string,
  testId?: string,
  disabled = false,
): React.ReactElement => (
  <div className="focus-chip-row focus-chip-row--sm" role="group" aria-label={groupLabel} data-testid={testId}>
    {options.map((option) => (
      <button
        key={String(option.value)}
        type="button"
        className={`focus-chip${option.value === activeValue ? ' is-active' : ''}`}
        aria-pressed={option.value === activeValue}
        disabled={disabled}
        onClick={() => onSelect(option.value)}
      >
        {option.label}
      </button>
    ))}
  </div>
);

/**
 * 时钟显示浮层内容（原型 #focus-display-pop 24339-24366 + 11114-11124）：
 * 三行原型 chips（字号 / 字体 / 计时 vs 时钟）+ 保留项扩展行
 * （12/24h、秒数、悬浮窗版式 / 宽高 / 任务名——原型没有但必须保留）。
 */
const FocusTimerDisplayPanel: React.FC<FocusTimerDisplayPanelProps> = ({
  clockMode,
  clockHourCycle,
  showClockSeconds,
  timeSize,
  fontFamily,
  floatingLayoutPreset,
  floatingShowTargetName,
  floatingWidth,
  floatingHeight,
  onClockModeChange,
  onClockHourCycleChange,
  onShowClockSecondsChange,
  onTimeSizeChange,
  onFontFamilyChange,
  onFloatingLayoutPresetChange,
  onFloatingShowTargetNameChange,
  onFloatingWidthChange,
  onFloatingHeightChange,
}) => (
  <div className="focus-display-panel">
    <div className="focus-pop__head">
      <strong>时钟显示</strong>
    </div>

    <div className="focus-field-row">
      <span className="focus-field__label">字号</span>
      {buildChipRow(TIME_SIZE_OPTIONS, timeSize, onTimeSizeChange, '计时字号', 'focus-display-time-size-switch')}
    </div>
    <div className="focus-field-row">
      <span className="focus-field__label">字体</span>
      {buildChipRow(
        FONT_OPTIONS,
        FONT_OPTIONS.some((option) => option.value === fontFamily) ? fontFamily : FONT_OPTIONS[0].value,
        onFontFamilyChange,
        '计时字体',
      )}
    </div>
    <div className="focus-field-row">
      <span className="focus-field__label">显示</span>
      {buildChipRow(CLOCK_MODE_OPTIONS, clockMode, onClockModeChange, '显示计时或时钟', 'focus-display-clock-mode-switch')}
    </div>

    <div className="focus-pop__divider" role="presentation" />
    <div className="focus-field-row">
      <span className="focus-field__label">时钟制式</span>
      {buildChipRow(
        [
          { value: '24h' as FocusClockHourCycle, label: '24 小时制' },
          { value: '12h' as FocusClockHourCycle, label: '12 小时制' },
        ],
        clockHourCycle,
        onClockHourCycleChange,
        '时钟制式',
        'focus-display-hour-cycle-switch',
      )}
    </div>
    <div className="focus-field-row">
      <span className="focus-field__label">显示秒数</span>
      <DSSwitch checked={showClockSeconds} onChange={onShowClockSecondsChange} aria-label="显示秒数" />
    </div>

    <div className="focus-pop__divider" role="presentation" />
    <div className="focus-field-row">
      <span className="focus-field__label">悬浮窗版式</span>
      {buildChipRow(LAYOUT_OPTIONS, floatingLayoutPreset, onFloatingLayoutPresetChange, '悬浮窗版式', 'focus-display-layout-switch')}
    </div>
    <SizeControl
      label="悬浮窗宽度"
      min={FOCUS_FLOATING_SIZE_LIMITS.minWidth}
      max={FOCUS_FLOATING_SIZE_LIMITS.maxWidth}
      step={10}
      value={floatingWidth}
      onChange={onFloatingWidthChange}
    />
    <SizeControl
      label="悬浮窗高度"
      min={FOCUS_FLOATING_SIZE_LIMITS.minHeight}
      max={FOCUS_FLOATING_SIZE_LIMITS.maxHeight}
      step={4}
      value={floatingHeight}
      onChange={onFloatingHeightChange}
    />
    <div className="focus-field-row">
      <span className="focus-field__label">悬浮窗任务名</span>
      <DSSwitch checked={floatingShowTargetName} onChange={onFloatingShowTargetNameChange} aria-label="悬浮窗任务名" />
    </div>
  </div>
);

export default FocusTimerDisplayPanel;
