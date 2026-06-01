import React from 'react';
import { render, screen } from '@testing-library/react';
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
    const focusTimerGardenSceneCss = await readSourceFile('src/pages/focus-timer/FocusTimerGardenScene.css');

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
    expect(focusTimerGardenSceneCss).toContain('.focus-background-panel__thumb-selected');
    expect(focusTimerGardenSceneCss).toContain('pointer-events: none');
  });

  it('keeps the background selection highlight tied to the theme accent color', async () => {
    const focusTimerGardenSceneCss = await readSourceFile('src/pages/focus-timer/FocusTimerGardenScene.css');

    expect(focusTimerGardenSceneCss).toContain('var(--color-primary)');
    expect(focusTimerBackgroundPanelSource).toContain('focus-background-panel__thumb-frame');
    expect(focusTimerBackgroundPanelSource).not.toContain('#10b981');
    expect(focusTimerBackgroundPanelSource).not.toContain('rgba(24,144,255,0.2)');
  });

  it('adds safe inset around the thumbnail grid so selected outlines are not clipped by rounded containers', async () => {
    const focusTimerGardenSceneCss = await readSourceFile('src/pages/focus-timer/FocusTimerGardenScene.css');

    expect(focusTimerBackgroundPanelSource).toContain('focus-background-panel__thumb-scroll');
    expect(focusTimerBackgroundPanelSource).toContain('focus-background-panel__thumb-grid');
    expect(focusTimerGardenSceneCss).toMatch(
      /\.focus-background-panel__thumb-scroll\s*\{[\s\S]*padding:\s*6px 8px 10px\s*;/,
    );
    expect(focusTimerGardenSceneCss).toMatch(
      /\.focus-background-panel__thumb\.is-selected\s*\{[\s\S]*inset 0 0 0 2px var\(--color-primary\)/,
    );
  });
});
