import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom';

vi.mock('antd', () => ({
  InputNumber: ({
    'aria-label': ariaLabel,
    value,
    onChange,
  }: {
    'aria-label'?: string;
    value: number;
    onChange?: (value: number | null) => void;
  }) => (
    <input
      aria-label={ariaLabel}
      value={value}
      onChange={(event) => onChange?.(Number(event.currentTarget.value))}
    />
  ),
  Radio: {
    Group: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    Button: ({ children }: { children: React.ReactNode }) => <button type="button">{children}</button>,
  },
  Select: () => <select aria-label="字体风格" />,
  Slider: ({
    value,
    onChange,
    onChangeComplete,
  }: {
    value: number;
    onChange?: (value: number) => void;
    onChangeComplete?: (value: number) => void;
  }) => (
    <div>
      <input
        aria-label="mock-slider"
        type="number"
        value={value}
        onChange={(event) => onChange?.(Number(event.currentTarget.value))}
      />
      <button
        type="button"
        aria-label="mock-slider-commit"
        onClick={() => onChangeComplete?.(value)}
      >
        commit
      </button>
    </div>
  ),
  Switch: ({ checked, onChange }: { checked?: boolean; onChange?: (checked: boolean) => void }) => (
    <button type="button" aria-pressed={checked} onClick={() => onChange?.(!checked)}>
      switch
    </button>
  ),
}));

vi.mock('@ant-design/icons', () => ({
  SettingOutlined: () => <span aria-hidden="true" />,
}));

const defaultProps = {
  clockMode: 'timer' as const,
  clockHourCycle: '24h' as const,
  showClockSeconds: false,
  timeSize: 'normal' as const,
  fontFamily: "'Inter', sans-serif",
  floatingLayoutPreset: 'standard' as const,
  floatingShowTargetName: true,
  floatingWidth: 420,
  floatingHeight: 220,
  onClockModeChange: vi.fn(),
  onClockHourCycleChange: vi.fn(),
  onShowClockSecondsChange: vi.fn(),
  onTimeSizeChange: vi.fn(),
  onFontFamilyChange: vi.fn(),
  onFloatingLayoutPresetChange: vi.fn(),
  onFloatingShowTargetNameChange: vi.fn(),
  onFloatingWidthChange: vi.fn(),
  onFloatingHeightChange: vi.fn(),
};

describe('FocusTimerDisplayPanel', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('keeps slider size changes as local drafts until the Slider emits onChangeComplete', async () => {
    vi.useFakeTimers();
    const props = {
      ...defaultProps,
      onFloatingWidthChange: vi.fn(),
      onFloatingHeightChange: vi.fn(),
    };
    const { default: FocusTimerDisplayPanel } = await import('./FocusTimerDisplayPanel');

    render(<FocusTimerDisplayPanel {...props} />);

    const [widthSlider, heightSlider] = screen.getAllByLabelText('mock-slider');
    const [widthCommit, heightCommit] = screen.getAllByLabelText('mock-slider-commit');

    await act(async () => {
      fireEvent.change(widthSlider, { target: { value: '220' } });
      fireEvent.change(heightSlider, { target: { value: '72' } });
      await Promise.resolve();
    });

    expect(widthSlider).toHaveValue(220);
    expect(heightSlider).toHaveValue(72);
    expect(props.onFloatingWidthChange).not.toHaveBeenCalled();
    expect(props.onFloatingHeightChange).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(260);
    });

    expect(props.onFloatingWidthChange).not.toHaveBeenCalled();
    expect(props.onFloatingHeightChange).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(widthCommit);
      fireEvent.click(heightCommit);
      await Promise.resolve();
    });

    expect(props.onFloatingWidthChange).toHaveBeenCalledWith(220);
    expect(props.onFloatingHeightChange).toHaveBeenCalledWith(72);
  });
});
