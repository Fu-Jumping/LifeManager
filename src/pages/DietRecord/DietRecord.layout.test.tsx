import { App as AntdApp } from 'antd';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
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
  default: ({ date }: { date: string }) => (
    <div data-testid="diet-quick-entry-card">{date}</div>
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

  it('renders quick entry and favorites in the left workspace before the timeline', () => {
    render(
      <AntdApp>
        <DietRecordPage />
      </AntdApp>,
    );

    expect(screen.getByText('健康记录')).toBeInTheDocument();
    expect(screen.getByTestId('health-record-active-section')).toHaveTextContent('diet');
    expect(screen.queryByRole('button', { name: /添加饮食记录/ })).not.toBeInTheDocument();
    expect(screen.getByTestId('diet-quick-entry-card')).toBeInTheDocument();
    expect(screen.getByTestId('diet-favorites-panel')).toBeInTheDocument();
    expect(screen.getByTestId('water-tracker')).toBeInTheDocument();
    expect(screen.getByTestId('diet-timeline')).toBeInTheDocument();
    expect(screen.getByTestId('health-record-scroll-container')).toHaveClass(
      'transient-scrollbars',
    );
  });
});
