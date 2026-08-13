import { App as AntdApp } from 'antd';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { UIEventHandler } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import DietRecordPage from './index';

if (!(globalThis as { ResizeObserver?: unknown }).ResizeObserver) {
  (globalThis as {
    ResizeObserver: new () => { observe: () => void; unobserve: () => void; disconnect: () => void };
  }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation((query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

vi.mock('./components/WaterTracker', () => ({
  default: ({ date }: { date: string }) => <div data-testid="water-tracker">{date}</div>,
}));

vi.mock('./components/DietQuickEntryCard', () => ({
  default: ({
    date,
    fieldScrollTestId,
    fieldScrollClassName,
    onFieldScroll,
  }: {
    date: string;
    fieldScrollTestId?: string;
    fieldScrollClassName?: string;
    onFieldScroll?: UIEventHandler<HTMLDivElement>;
  }) => (
    <div data-testid="diet-quick-entry-card">
      <div
        data-testid={fieldScrollTestId ?? 'diet-quick-entry-fields'}
        className={fieldScrollClassName}
        onScroll={onFieldScroll}
      >
        {date}
      </div>
      <div data-testid="diet-quick-entry-actions">保存到常吃 清空 保存记录</div>
    </div>
  ),
}));

vi.mock('./components/DietFavoritesPanel', () => ({
  default: ({ date }: { date: string }) => (
    <div data-testid="diet-favorites-panel">{date}</div>
  ),
}));

vi.mock('./components/DietTimeline', () => ({
  default: ({ date }: { date: string }) => <div data-testid="diet-timeline">{date}</div>,
}));

describe('DietRecordPage layout', () => {
  beforeEach(() => {
    localStorage.setItem('health-record:last-section', 'diet');
  });

  it('renders the diet greenhouse three-column workspace', () => {
    render(
      <AntdApp>
        <DietRecordPage />
      </AntdApp>,
    );

    expect(screen.getByText('健康记录')).toBeInTheDocument();
    expect(screen.getByTestId('health-record-figma-scene')).toHaveClass(
      'health-record-figma-scene--diet',
    );
    expect(screen.getByTestId('health-record-figma-scene')).toHaveAttribute(
      'data-background-asset',
      'daily-summary-garden/garden-ground.png',
    );
    expect(screen.getByTestId('health-record-figma-scene')).toHaveAttribute(
      'data-health-surface-asset',
      'ms1ylwks-ra8lxwo.png',
    );
    expect(screen.getByTestId('health-record-active-section')).toHaveTextContent('diet');
    expect(screen.queryByRole('button', { name: /添加饮食记录/ })).not.toBeInTheDocument();

    const timelineColumn = screen.getByTestId('health-diet-timeline-column');
    const entryColumn = screen.getByTestId('health-diet-entry-column');
    const sideColumn = screen.getByTestId('health-diet-side-column');

    expect(screen.getByTestId('health-diet-layout')).toBeInTheDocument();
    expect(timelineColumn).toContainElement(screen.getByTestId('diet-timeline'));
    expect(entryColumn).toContainElement(screen.getByTestId('diet-quick-entry-card'));
    expect(sideColumn).toContainElement(screen.getByTestId('water-tracker'));
    expect(sideColumn).toContainElement(screen.getByTestId('diet-favorites-panel'));
    expect(screen.getByTestId('health-diet-timeline-scroll')).toHaveClass('transient-scrollbars');
    expect(screen.getByTestId('health-diet-entry-scroll')).toHaveClass('transient-scrollbars');
    expect(sideColumn).toHaveClass('transient-scrollbars');
    expect(entryColumn).toContainElement(screen.getByTestId('diet-quick-entry-actions'));
    expect(screen.getByTestId('health-diet-entry-scroll')).not.toContainElement(
      screen.getByTestId('diet-quick-entry-actions'),
    );
    expect(screen.queryByTestId('health-record-scroll-container')).not.toBeInTheDocument();
  });
});
