import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';

import HomeSummaryScene from '../HomeSummaryScene';
import {
  HOME_CARD_COLUMN_GROUPS_THREE,
  HOME_CARD_ORDER,
  buildHomeCardColumns,
} from '../homeCardLayout';
import { resolveHomeColumnCount } from '../useHomeColumnCount';

const nodeFs = (
  process as unknown as {
    getBuiltinModule: (moduleName: 'fs') => {
      readFileSync: (path: string, encoding: 'utf8') => string;
    };
  }
).getBuiltinModule('fs');

const sceneSource = nodeFs.readFileSync('src/pages/home/HomeSummaryScene.tsx', 'utf8');
const sceneCss = nodeFs.readFileSync('src/pages/home/HomeSummaryScene.css', 'utf8');

const getCssBlock = (cssText: string, selectorPattern: RegExp) => {
  const match = cssText.match(selectorPattern);
  expect(match).not.toBeNull();
  return match?.[1] ?? '';
};

describe('HomeSummaryScene layout', () => {
  it('keeps three columns at the design width even with a 15px scrollbar gutter', () => {
    expect(resolveHomeColumnCount(960)).toBe(3);
    expect(resolveHomeColumnCount(945)).toBe(3);
    expect(resolveHomeColumnCount(920)).toBe(2);
    expect(resolveHomeColumnCount(905)).toBe(2);
    expect(resolveHomeColumnCount(625)).toBe(2);
    expect(resolveHomeColumnCount(585)).toBe(1);
  });

  it('keeps the two-column and one-column reading order', () => {
    expect(HOME_CARD_ORDER).toEqual(['sleep', 'goals', 'diet', 'habits', 'focus', 'journal']);
  });

  it('splits into the three confirmed semantic columns', () => {
    expect(HOME_CARD_COLUMN_GROUPS_THREE).toEqual([
      ['journal'],
      ['goals', 'habits'],
      ['focus', 'sleep', 'diet'],
    ]);
    expect(buildHomeCardColumns(HOME_CARD_ORDER, 3)).toEqual([
      ['journal'],
      ['goals', 'habits'],
      ['focus', 'sleep', 'diet'],
    ]);
  });

  it('filters hidden cards inside the three semantic columns', () => {
    expect(buildHomeCardColumns(['journal', 'goals', 'sleep', 'diet'], 3)).toEqual([
      ['journal'],
      ['goals'],
      ['sleep', 'diet'],
    ]);
  });

  it('splits into two balanced columns in the existing reading order', () => {
    expect(buildHomeCardColumns(HOME_CARD_ORDER, 2)).toEqual([
      ['sleep', 'goals', 'diet'],
      ['habits', 'focus', 'journal'],
    ]);
  });

  it('falls back to one column in the existing reading order', () => {
    expect(buildHomeCardColumns(HOME_CARD_ORDER, 1)).toEqual([HOME_CARD_ORDER]);
  });

  it('mounts the 46px drag safe band and forwards double-click to toggleMaximize', () => {
    const toggleMaximize = vi.fn();
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      ...(window.electronAPI ?? {}),
      toggleMaximize,
    };

    render(<HomeSummaryScene hero={<div data-testid="mock-hero" />} cards={{}} />);

    const dragBand = screen.getByTestId('home-summary-drag-band');
    expect(dragBand).toBeInTheDocument();
    expect(sceneSource).toContain("WebkitAppRegion: 'drag'");

    fireEvent.doubleClick(dragBand);
    expect(toggleMaximize).toHaveBeenCalledTimes(1);
  });

  it('anchors palm shadow and theme glow to y=0, decards non-journal sections, and adapts dark warm-charcoal 4x6 themes', () => {
    const rootBlock = getCssBlock(sceneCss, /\.lm-home-summary\s*\{([\s\S]*?)\n\}/);
    expect(rootBlock).toContain('padding-top: 46px');

    const glowBlock = getCssBlock(sceneCss, /\.lm-home-summary::before\s*\{([\s\S]*?)\n\}/);
    expect(glowBlock).toContain('top: 0');
    expect(glowBlock).toContain('right: 0');

    const palmBlock = getCssBlock(sceneCss, /\.lm-home-palm-shadow\s*\{([\s\S]*?)\n\}/);
    expect(palmBlock).toContain('top: 0');
    expect(palmBlock).toContain('right: 0');

    const dragBlock = getCssBlock(sceneCss, /\.lm-home-drag-band\s*\{([\s\S]*?)\n\}/);
    expect(dragBlock).toContain('height: 46px');
    expect(dragBlock).toContain('-webkit-app-region: drag');
    expect(dragBlock).toContain('right: var(--lm-win-controls-inset, 134px)');

    const heroBlock = getCssBlock(sceneCss, /\.lm-home-hero\s*\{([\s\S]*?)\n\}/);
    expect(heroBlock).toContain('border-bottom: 1px solid var(--lm-paper-line)');

    const surfaceBlock = getCssBlock(sceneCss, /\.lm-home-card--surface\s*\{([\s\S]*?)\n\}/);
    expect(surfaceBlock).toContain('background: var(--lm-paper-surface)');

    const sectionBlock = getCssBlock(sceneCss, /\.lm-home-card--section\s*\{([\s\S]*?)\n\}/);
    expect(sectionBlock).toContain('background: transparent');
    expect(sectionBlock).toContain('border: 0');

    expect(sceneCss).toContain("html[data-color-mode='dark'] .lm-home-summary::before");
    expect(sceneCss).toContain("html[data-color-mode='dark'] .lm-home-palm-shadow");
    expect(sceneCss).toContain("html[data-color-mode='dark'] .lm-home-date-button img");
    expect(sceneCss).toContain("html[data-color-mode='dark'][data-theme='sunrise'] .lm-home-check.is-checked img");
    expect(sceneCss).toContain("html[data-color-mode='dark'][data-theme='mist'] .lm-home-check.is-checked img");
    expect(sceneCss).toContain("html[data-color-mode='dark'][data-theme='sky'] .lm-home-check.is-checked img");
    expect(sceneCss).toContain("html[data-color-mode='dark'][data-theme='soil'] .lm-home-check.is-checked img");
  });
});
