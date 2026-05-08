import React from 'react';
import { Radio, Select } from 'antd';
import { SettingOutlined } from '@ant-design/icons';

type FocusTimerDisplayPanelProps = {
  clockMode: 'timer' | 'clock' | 'both';
  clockFormat: string;
  fontFamily: string;
  onClockModeChange: (mode: 'timer' | 'clock' | 'both') => void;
  onClockFormatChange: (value: string) => void;
  onFontFamilyChange: (value: string) => void;
};

const FocusTimerDisplayPanel: React.FC<FocusTimerDisplayPanelProps> = ({
  clockMode,
  clockFormat,
  fontFamily,
  onClockModeChange,
  onClockFormatChange,
  onFontFamilyChange,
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
        onChange={(event) => onClockModeChange(event.target.value as 'timer' | 'clock' | 'both')}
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
      <div style={{ marginBottom: 8, fontSize: 12, color: 'var(--color-text-secondary)' }}>时间格式</div>
      <Select
        value={clockFormat}
        onChange={onClockFormatChange}
        style={{ width: '100%' }}
        size="small"
        options={[
          { label: '24 小时制 (14:30:00)', value: 'HH:mm:ss' },
          { label: '精简模式 (14:30)', value: 'HH:mm' },
          { label: '12 小时制 (02:30 PM)', value: 'hh:mm A' },
        ]}
      />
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
  </div>
);

export default FocusTimerDisplayPanel;
