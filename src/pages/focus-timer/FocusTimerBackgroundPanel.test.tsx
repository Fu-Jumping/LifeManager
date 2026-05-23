import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';

import FocusTimerBackgroundPanel from './FocusTimerBackgroundPanel';
import focusTimerBackgroundPanelSource from './FocusTimerBackgroundPanel.tsx?raw';

vi.mock('../../components/media/LocalMediaThumbnail', () => ({
  default: () => <div>thumb</div>,
}));

describe('FocusTimerBackgroundPanel', () => {
  it('keeps the selected overlay from blocking pointer interaction on controls', () => {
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
    const overlay = backgroundItem.lastElementChild as HTMLElement | null;

    expect(overlay).toBeTruthy();
    expect(overlay?.style.pointerEvents).toBe('none');
  });

  it('keeps the background selection highlight tied to the theme accent color', () => {
    expect(focusTimerBackgroundPanelSource).toContain('var(--color-primary)');
    expect(focusTimerBackgroundPanelSource).not.toContain('#10b981');
    expect(focusTimerBackgroundPanelSource).not.toContain('rgba(24,144,255,0.2)');
  });
});
