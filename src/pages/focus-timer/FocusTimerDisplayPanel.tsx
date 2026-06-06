import React from 'react';
import { Radio, Select, Switch } from 'antd';
import { SettingOutlined } from '@ant-design/icons';
import type {
  FocusClockDisplayMode,
  FocusClockHourCycle,
  FocusFloatingLayoutPreset,
  FocusTimeSize,
} from '../../types';

type FocusTimerDisplayPanelProps = {
  clockMode: FocusClockDisplayMode;
  clockHourCycle: FocusClockHourCycle;
  showClockSeconds: boolean;
  timeSize: FocusTimeSize;
  fontFamily: string;
  floatingLayoutPreset: FocusFloatingLayoutPreset;
  floatingShowTargetName: boolean;
  onClockModeChange: (mode: FocusClockDisplayMode) => void;
  onClockHourCycleChange: (value: FocusClockHourCycle) => void;
  onShowClockSecondsChange: (value: boolean) => void;
  onTimeSizeChange: (value: FocusTimeSize) => void;
  onFontFamilyChange: (value: string) => void;
  onFloatingLayoutPresetChange: (value: FocusFloatingLayoutPreset) => void;
  onFloatingShowTargetNameChange: (value: boolean) => void;
};

const FocusTimerDisplayPanel: React.FC<FocusTimerDisplayPanelProps> = ({
  clockMode,
  clockHourCycle,
  showClockSeconds,
  timeSize,
  fontFamily,
  floatingLayoutPreset,
  floatingShowTargetName,
  onClockModeChange,
  onClockHourCycleChange,
  onShowClockSecondsChange,
  onTimeSizeChange,
  onFontFamilyChange,
  onFloatingLayoutPresetChange,
  onFloatingShowTargetNameChange,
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

    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
      <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>悬浮窗任务名</div>
      <Switch size="small" checked={floatingShowTargetName} onChange={onFloatingShowTargetNameChange} />
    </div>
  </div>
);

export default FocusTimerDisplayPanel;
