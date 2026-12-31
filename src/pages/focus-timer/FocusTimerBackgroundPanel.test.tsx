import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';

import FocusTimerBackgroundPanel from './FocusTimerBackgroundPanel';
import focusTimerBackgroundPanelSource from './FocusTimerBackgroundPanel.tsx?raw';

const readSourceFile = async (path: string): Promise<string> => {
  const fsSpecifier = 'node:fs';
  const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
  return readFileSync(path, 'utf8') as string;
};

vi.mock('../../components/media/LocalMediaThumbnail', () => ({
  default: () => <div>thumb</div>,
}));

describe('FocusTimerBackgroundPanel', () => {
  it('keeps the selected overlay from blocking pointer interaction on controls', async () => {
    const focusTimerPaperSceneCss = await readSourceFile('src/pages/focus-timer/focus-prototype.css');

    render(
      <FocusTimerBackgroundPanel
        backgrounds={[
          { id: 'bg-1', name: 'bg.png', path: 'file:///D:/Focus/bg.png', isCustom: true },
        ]}
        currentBg="bg-1"
        bgMode="static"
        bgTimerInterval={1}
        onBgModeChange={() => void 0}
        onBgTimerIntervalChange={() => void 0}
        onImportFiles={() => void 0}
        onImportFolder={() => void 0}
        onClearBackground={() => void 0}
        onSelectBackground={() => void 0}
        onRemoveBackground={() => void 0}
        makeThumbUrl={(src) => src}
      />,
    );

    const backgroundItem = screen.getByTitle('bg.png');
    const overlay = backgroundItem.querySelector('.focus-background-panel__thumb-selected');

    expect(overlay).toBeInTheDocument();
    expect(focusTimerPaperSceneCss).toContain('.focus-background-panel__thumb-selected');
    expect(focusTimerPaperSceneCss).toContain('pointer-events: none');
  });

  it('keeps the background selection highlight tied to the theme accent color', async () => {
    const focusTimerPaperSceneCss = await readSourceFile('src/pages/focus-timer/focus-prototype.css');

    expect(focusTimerPaperSceneCss).toContain('var(--lm-paper-accent-soft)');
    expect(focusTimerBackgroundPanelSource).toContain('focus-background-panel__thumb-frame');
    expect(focusTimerBackgroundPanelSource).not.toContain('#10b981');
    expect(focusTimerBackgroundPanelSource).not.toContain('rgba(24,144,255,0.2)');
  });

  it('adds safe inset around the thumbnail grid so selected outlines are not clipped by rounded containers', async () => {
    const focusTimerPaperSceneCss = await readSourceFile('src/pages/focus-timer/focus-prototype.css');

    expect(focusTimerBackgroundPanelSource).toContain('focus-background-panel__thumb-scroll');
    expect(focusTimerBackgroundPanelSource).toContain('focus-background-panel__thumb-grid');
    expect(focusTimerPaperSceneCss).toMatch(
      /\.focus-background-panel__thumb-scroll\s*\{[\s\S]*overflow-y:\s*auto\s*;/,
    );
    expect(focusTimerPaperSceneCss).toMatch(
      /\.focus-background-panel__thumb\.is-selected\s*\{[\s\S]*box-shadow:\s*0 0 0 2px var\(--lm-paper-accent-soft\)/,
    );
  });

  it('highlights custom rotate chip and reveals custom interval input immediately on click', () => {
    const TestHost: React.FC = () => {
      const [bgMode, setBgMode] = React.useState<'static' | 'random_timer'>('static');
      const [interval, setIntervalValue] = React.useState(1);

      return (
        <FocusTimerBackgroundPanel
          backgrounds={[{ id: 'bg-1', name: 'bg.png', path: 'file:///D:/Focus/bg.png', isCustom: true }]}
          currentBg="bg-1"
          bgMode={bgMode}
          bgTimerInterval={interval}
          onBgModeChange={setBgMode}
          onBgTimerIntervalChange={setIntervalValue}
          onImportFiles={() => void 0}
          onImportFolder={() => void 0}
          onClearBackground={() => void 0}
          onSelectBackground={() => void 0}
          onRemoveBackground={() => void 0}
          makeThumbUrl={(src) => src}
        />
      );
    };

    const { container } = render(<TestHost />);

    const customBtn = screen.getByRole('button', { name: '自定义' });
    const oneMinuteBtn = screen.getByRole('button', { name: '1分钟' });
    const customBox = container.querySelector('#focus-bg-rotate-custom') as HTMLElement;

    expect(customBtn).toHaveAttribute('aria-pressed', 'false');
    expect(customBox).toHaveAttribute('hidden');

    fireEvent.click(customBtn);

    expect(customBtn).toHaveAttribute('aria-pressed', 'true');
    expect(customBtn).toHaveClass('is-active');
    expect(oneMinuteBtn).toHaveAttribute('aria-pressed', 'false');
    expect(customBox).not.toHaveAttribute('hidden');
  });

  it('B-24: exposes 2s/5s/30s/1m/5m presets and custom sec/min unit toggle (1-999)', () => {
    const onBgModeChange = vi.fn();
    const onBgTimerIntervalChange = vi.fn();
    render(
      <FocusTimerBackgroundPanel
        backgrounds={[{ id: 'bg-1', name: 'bg.png', path: 'file:///D:/Focus/bg.png', isCustom: true }]}
        currentBg="bg-1"
        bgMode="random_timer"
        bgTimerInterval={10 / 60}
        onBgModeChange={onBgModeChange}
        onBgTimerIntervalChange={onBgTimerIntervalChange}
        onImportFiles={() => void 0}
        onImportFolder={() => void 0}
        onClearBackground={() => void 0}
        onSelectBackground={() => void 0}
        onRemoveBackground={() => void 0}
        makeThumbUrl={(src) => src}
      />,
    );

    expect(screen.getByRole('button', { name: '2秒' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '5秒' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '30秒' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '1分钟' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '5分钟' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '2秒' }));
    expect(onBgTimerIntervalChange).toHaveBeenLastCalledWith(2 / 60);

    fireEvent.click(screen.getByRole('button', { name: '分钟' }));
    expect(onBgTimerIntervalChange).toHaveBeenLastCalledWith(1);
    fireEvent.click(screen.getByRole('button', { name: '增加轮播间隔' }));
    expect(onBgTimerIntervalChange).toHaveBeenLastCalledWith(2);
  });

  it('does not overwrite custom interval with 10 when cleared via backspace and restores valid value on blur', () => {
    const onBgTimerIntervalChange = vi.fn();
    render(
      <FocusTimerBackgroundPanel
        backgrounds={[{ id: 'bg-1', name: 'bg.png', path: 'file:///D:/Focus/bg.png', isCustom: true }]}
        currentBg="bg-1"
        bgMode="random_timer"
        bgTimerInterval={45 / 60}
        onBgModeChange={() => void 0}
        onBgTimerIntervalChange={onBgTimerIntervalChange}
        onImportFiles={() => void 0}
        onImportFolder={() => void 0}
        onClearBackground={() => void 0}
        onSelectBackground={() => void 0}
        onRemoveBackground={() => void 0}
        makeThumbUrl={(src) => src}
      />,
    );

    const input = screen.getByLabelText('自定义轮播间隔') as HTMLInputElement;
    expect(input.value).toBe('45');

    fireEvent.change(input, { target: { value: '' } });
    expect(onBgTimerIntervalChange).not.toHaveBeenCalled();

    fireEvent.blur(input);
    expect(input.value).toBe('45');
  });
});
