import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App as AntdApp } from 'antd';

if (!(globalThis as { ResizeObserver?: unknown }).ResizeObserver) {
  (globalThis as { ResizeObserver: new () => { observe: () => void; unobserve: () => void; disconnect: () => void } }).ResizeObserver = class {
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

describe('DietRecordPage lazy modal loading', () => {
  afterEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    document.body.innerHTML = '';
    localStorage.removeItem('health-record:last-section');
  });

  it('renders the page shell without importing DietEntryModal immediately', async () => {
    localStorage.setItem('health-record:last-section', 'diet');
    vi.doMock('./components/WaterTracker', () => ({
      default: () => <div data-testid="water-tracker">water tracker</div>,
    }));
    vi.doMock('./components/DietQuickEntryCard', () => ({
      default: () => <div data-testid="diet-quick-entry-card">quick entry</div>,
    }));
    vi.doMock('./components/DietFavoritesPanel', () => ({
      default: () => <div data-testid="diet-favorites-panel">favorites panel</div>,
    }));
    vi.doMock('./components/DietTimeline', () => ({
      default: () => <div data-testid="diet-timeline">diet timeline</div>,
    }));
    vi.doMock('./components/DietEntryModal', () => {
      throw new Error('DietEntryModal should not be imported during initial render');
    });

    const { default: DietRecordPage } = await import('./index');

    render(
      <AntdApp>
        <DietRecordPage />
      </AntdApp>,
    );

    expect(screen.getByText('健康记录')).toBeInTheDocument();
    expect(screen.getByTestId('health-record-active-section')).toHaveTextContent('diet');
    expect(screen.getByTestId('water-tracker')).toBeInTheDocument();
    expect(screen.getByTestId('diet-quick-entry-card')).toBeInTheDocument();
    expect(screen.getByTestId('diet-favorites-panel')).toBeInTheDocument();
    expect(screen.getByTestId('diet-timeline')).toBeInTheDocument();
  });

  it('does not expose the legacy add-record modal trigger', async () => {
    localStorage.setItem('health-record:last-section', 'diet');
    vi.doMock('./components/WaterTracker', () => ({
      default: () => <div data-testid="water-tracker">water tracker</div>,
    }));
    vi.doMock('./components/DietQuickEntryCard', () => ({
      default: () => <div data-testid="diet-quick-entry-card">quick entry</div>,
    }));
    vi.doMock('./components/DietFavoritesPanel', () => ({
      default: () => <div data-testid="diet-favorites-panel">favorites panel</div>,
    }));
    vi.doMock('./components/DietTimeline', () => ({
      default: () => <div data-testid="diet-timeline">diet timeline</div>,
    }));
    vi.doMock('./components/DietEntryModal', () => ({
      default: ({ visible }: { visible: boolean }) =>
        visible ? <div data-testid="diet-entry-modal">diet entry modal</div> : null,
    }));

    const { default: DietRecordPage } = await import('./index');

    render(
      <AntdApp>
        <DietRecordPage />
      </AntdApp>,
    );

    expect(screen.queryByRole('button', { name: /添加饮食记录/ })).not.toBeInTheDocument();
    expect(screen.queryByTestId('diet-entry-modal')).not.toBeInTheDocument();
  });
});
