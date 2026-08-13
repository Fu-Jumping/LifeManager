import React from 'react';
import { InputNumber, Radio, Select, Slider, Switch } from 'antd';
import { SettingOutlined } from '@ant-design/icons';
import type {
  FocusClockDisplayMode,
  FocusClockHourCycle,
  FocusFloatingLayoutPreset,
  FocusTimeSize,
} from '../../types';
import { greenhouseModalFloatingPanelClassNames } from '../../components/greenhouse-modal';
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

    setIsSliding(false);
  };

  const handleInputChange = (nextValue: number | null) => {
    const singleValue = getSingleValue(nextValue);
    if (singleValue !== null) {
      commitValue(singleValue);
    }
  };

  return (
    <div style={{ marginBottom: 16 }}>
      <div style={{ marginBottom: 8, fontSize: 12, color: 'var(--color-text-secondary)' }}>
        {label}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 86px', gap: 10, alignItems: 'center' }}>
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
        <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', alignItems: 'center', gap: 4 }}>
          <InputNumber
            aria-label={label}
            size="small"
            min={min}
            max={max}
            step={step}
            value={draftValue}
            controls
            onChange={handleInputChange}
            style={{ width: '100%' }}
          />
          <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>px</span>
        </div>
      </div>
    </div>
  );
};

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
  <div
    style={{
      padding: 16,
      width: 320,
      color: 'var(--color-text-main)',
      background: 'var(--color-bg-container)',
      borderRadius: 20,
    }}
  >
    <div style={{ marginBottom: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
          <SettingOutlined /> 显示设置
        </span>
      </div>
    </div>

    <div style={{ marginBottom: 16 }}>
      <div style={{ marginBottom: 8, fontSize: 12, color: 'var(--color-text-secondary)' }}>显示内容</div>
      <Radio.Group
        value={clockMode}
        onChange={(event) => onClockModeChange(event.target.value as FocusClockDisplayMode)}
        size="small"
        style={{ width: '100%' }}
      >
        <Radio.Button value="timer" style={{ width: '33%', textAlign: 'center' }}>
          计时器
        </Radio.Button>
        <Radio.Button value="clock" style={{ width: '33%', textAlign: 'center' }}>
          时钟
        </Radio.Button>
        <Radio.Button value="both" style={{ width: '33%', textAlign: 'center' }}>
          全部
        </Radio.Button>
      </Radio.Group>
    </div>

    <div style={{ marginBottom: 16 }}>
      <div style={{ marginBottom: 8, fontSize: 12, color: 'var(--color-text-secondary)' }}>时钟制式</div>
      <Radio.Group
        value={clockHourCycle}
        onChange={(event) => onClockHourCycleChange(event.target.value as FocusClockHourCycle)}
        size="small"
        style={{ width: '100%' }}
      >
        <Radio.Button value="24h" style={{ width: '50%', textAlign: 'center' }}>
          24 小时制
        </Radio.Button>
        <Radio.Button value="12h" style={{ width: '50%', textAlign: 'center' }}>
          12 小时制
        </Radio.Button>
      </Radio.Group>
    </div>

    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
      <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>显示秒数</div>
      <Switch size="small" checked={showClockSeconds} onChange={onShowClockSecondsChange} />
    </div>

    <div style={{ marginBottom: 16 }}>
      <div style={{ marginBottom: 8, fontSize: 12, color: 'var(--color-text-secondary)' }}>时间字号</div>
      <Radio.Group
        value={timeSize}
        onChange={(event) => onTimeSizeChange(event.target.value as FocusTimeSize)}
        size="small"
        style={{ width: '100%' }}
      >
        <Radio.Button value="compact" style={{ width: '33%', textAlign: 'center' }}>
          紧凑
        </Radio.Button>
        <Radio.Button value="normal" style={{ width: '34%', textAlign: 'center' }}>
          标准
        </Radio.Button>
        <Radio.Button value="large" style={{ width: '33%', textAlign: 'center' }}>
          放大
        </Radio.Button>
      </Radio.Group>
    </div>

    <div style={{ marginBottom: 16 }}>
      <div style={{ marginBottom: 8, fontSize: 12, color: 'var(--color-text-secondary)' }}>字体风格</div>
      <Select
        value={fontFamily}
        onChange={onFontFamilyChange}
        style={{ width: '100%' }}
        size="small"
        classNames={{ popup: { root: greenhouseModalFloatingPanelClassNames.select } }}
        options={[
          { label: '等宽字体', value: "'JetBrains Mono', 'Roboto Mono', monospace" },
          { label: '现代无衬线', value: "'Inter', 'Helvetica Neue', Arial, sans-serif" },
          { label: '经典衬线', value: "'Georgia', 'Times New Roman', serif" },
        ]}
      />
    </div>

    <div style={{ marginBottom: 16 }}>
      <div style={{ marginBottom: 8, fontSize: 12, color: 'var(--color-text-secondary)' }}>悬浮窗版式</div>
      <Radio.Group
        value={floatingLayoutPreset}
        onChange={(event) => onFloatingLayoutPresetChange(event.target.value as FocusFloatingLayoutPreset)}
        size="small"
        style={{ width: '100%' }}
      >
        <Radio.Button value="compact" style={{ width: '33%', textAlign: 'center' }}>
          紧凑
        </Radio.Button>
        <Radio.Button value="standard" style={{ width: '34%', textAlign: 'center' }}>
          标准
        </Radio.Button>
        <Radio.Button value="bar" style={{ width: '33%', textAlign: 'center' }}>
          横条
        </Radio.Button>
      </Radio.Group>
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

    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
      <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>悬浮窗任务名</div>
      <Switch size="small" checked={floatingShowTargetName} onChange={onFloatingShowTargetNameChange} />
    </div>
  </div>
);

export default FocusTimerDisplayPanel;
