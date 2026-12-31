import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom';

vi.mock('antd', () => ({
  Popconfirm: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  Slider: ({
    value,
    onChange,
  }: {
    value: number;
    onChange?: (value: number) => void;
  }) => (
    <input
      aria-label="mock-audio-volume-slider"
      type="number"
      value={value}
      onChange={(event) => onChange?.(Number(event.currentTarget.value))}
    />
  ),
}));

describe('FocusTimerAudioPanel', () => {
  it('commits pending dragged volume via onVolumeCommit if the panel unmounts mid-slide', async () => {
    const onVolumeChange = vi.fn();
    const onVolumeCommit = vi.fn();
    const { default: FocusTimerAudioPanel } = await import('./FocusTimerAudioPanel');

    const { unmount } = render(
      <FocusTimerAudioPanel
        isPlayingNoise={true}
        audioMode="single"
        volume={50}
        noises={[{ id: 'n1', name: '雨声', path: 'file:///rain.mp3', isCustom: true }]}
        currentNoise="n1"
        onTogglePlayback={vi.fn()}
        onImportFiles={vi.fn()}
        onImportFolder={vi.fn()}
        onAudioModeChange={vi.fn()}
        onVolumeChange={onVolumeChange}
        onVolumeCommit={onVolumeCommit}
        onSelectNoise={vi.fn()}
        onRemoveNoise={vi.fn()}
      />,
    );

    const slider = screen.getByLabelText('mock-audio-volume-slider');
    await act(async () => {
      fireEvent.change(slider, { target: { value: '75' } });
    });
    expect(onVolumeChange).toHaveBeenCalledWith(75, { dragging: true });
    expect(onVolumeCommit).not.toHaveBeenCalled();

    unmount();

    expect(onVolumeChange).toHaveBeenCalledWith(75, { dragging: false });
    expect(onVolumeCommit).toHaveBeenCalledWith(75);
  });
});
