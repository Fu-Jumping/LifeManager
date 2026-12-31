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
  Slider: ({
    value,
    onChange,
    onChangeComplete,
    onAfterChange,
    onBlur,
    onKeyUp,
    onPointerUp,
  }: {
    value: number;
    onChange?: (value: number) => void;
    onChangeComplete?: (value: number) => void;
    onAfterChange?: (value: number) => void;
    onBlur?: React.FocusEventHandler<HTMLInputElement>;
    onKeyUp?: React.KeyboardEventHandler<HTMLInputElement>;
    onPointerUp?: React.PointerEventHandler<HTMLInputElement>;
  }) => (
    <div>
      <input
        aria-label="mock-slider"
        type="number"
        value={value}
        onChange={(event) => onChange?.(Number(event.currentTarget.value))}
        onBlur={onBlur}
        onKeyUp={onKeyUp}
        onPointerUp={onPointerUp}
      />
      <button
        type="button"
        aria-label="mock-slider-commit"
        onClick={() => onChangeComplete?.(value)}
      >
        commit
      </button>
      <button
        type="button"
        aria-label="mock-slider-after-change"
        onClick={() => onAfterChange?.(value)}
      >
        after
      </button>
    </div>
  ),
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

  it('commits a smaller draft when the width and height sliders end via pointerup or blur', async () => {
    const props = {
      ...defaultProps,
      onFloatingWidthChange: vi.fn(),
      onFloatingHeightChange: vi.fn(),
    };
    const { default: FocusTimerDisplayPanel } = await import('./FocusTimerDisplayPanel');

    render(<FocusTimerDisplayPanel {...props} />);

    const [widthSlider, heightSlider] = screen.getAllByLabelText('mock-slider');

    await act(async () => {
      fireEvent.change(widthSlider, { target: { value: '220' } });
      fireEvent.pointerUp(widthSlider);
      fireEvent.change(heightSlider, { target: { value: '72' } });
      fireEvent.blur(heightSlider);
      await Promise.resolve();
    });

    expect(props.onFloatingWidthChange).toHaveBeenCalledWith(220);
    expect(props.onFloatingHeightChange).toHaveBeenCalledWith(72);
  });

  it('commits a smaller draft through the Slider onAfterChange compatibility hook', async () => {
    const props = {
      ...defaultProps,
      onFloatingWidthChange: vi.fn(),
      onFloatingHeightChange: vi.fn(),
    };
    const { default: FocusTimerDisplayPanel } = await import('./FocusTimerDisplayPanel');

    render(<FocusTimerDisplayPanel {...props} />);

    const [widthSlider, heightSlider] = screen.getAllByLabelText('mock-slider');
    const [widthAfterChange, heightAfterChange] = screen.getAllByLabelText('mock-slider-after-change');

    await act(async () => {
      fireEvent.change(widthSlider, { target: { value: '220' } });
      fireEvent.click(widthAfterChange);
      fireEvent.change(heightSlider, { target: { value: '72' } });
      fireEvent.click(heightAfterChange);
      await Promise.resolve();
    });

    expect(props.onFloatingWidthChange).toHaveBeenCalledWith(220);
    expect(props.onFloatingHeightChange).toHaveBeenCalledWith(72);
  });

  it('snaps near-minimum slider releases to the exact minimum size', async () => {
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
      fireEvent.change(widthSlider, { target: { value: '230' } });
      fireEvent.click(widthCommit);
      fireEvent.change(heightSlider, { target: { value: '76' } });
      fireEvent.click(heightCommit);
      await Promise.resolve();
    });

    expect(props.onFloatingWidthChange).toHaveBeenCalledWith(220);
    expect(props.onFloatingHeightChange).toHaveBeenCalledWith(72);
  });

  it('keeps precise intermediate values when they are entered through the number inputs', async () => {
    const props = {
      ...defaultProps,
      onFloatingWidthChange: vi.fn(),
      onFloatingHeightChange: vi.fn(),
    };
    const { default: FocusTimerDisplayPanel } = await import('./FocusTimerDisplayPanel');

    render(<FocusTimerDisplayPanel {...props} />);

    await act(async () => {
      fireEvent.change(screen.getByLabelText('悬浮窗宽度'), { target: { value: '230' } });
      fireEvent.change(screen.getByLabelText('悬浮窗高度'), { target: { value: '76' } });
      await Promise.resolve();
    });

    expect(props.onFloatingWidthChange).toHaveBeenCalledWith(230);
    expect(props.onFloatingHeightChange).toHaveBeenCalledWith(76);
  });

  it('commits slider draft on window pointerup outside slider wrapper so subsequent prop updates are not frozen', async () => {
    const props = {
      ...defaultProps,
      onFloatingWidthChange: vi.fn(),
    };
    const { default: FocusTimerDisplayPanel } = await import('./FocusTimerDisplayPanel');

    const { rerender } = render(<FocusTimerDisplayPanel {...props} />);
    const [widthSlider] = screen.getAllByLabelText('mock-slider');

    await act(async () => {
      fireEvent.change(widthSlider, { target: { value: '300' } });
      window.dispatchEvent(new Event('pointerup'));
      await Promise.resolve();
    });

    expect(props.onFloatingWidthChange).toHaveBeenCalledWith(300);

    // 之后外部预设变更（如切到紧凑版式 220px）必须立即同步到滑块
    rerender(<FocusTimerDisplayPanel {...props} floatingWidth={220} />);
    expect(screen.getAllByLabelText('mock-slider')[0]).toHaveValue(220);
  });
});
