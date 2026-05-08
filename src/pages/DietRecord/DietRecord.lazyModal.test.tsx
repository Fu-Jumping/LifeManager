import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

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
  });

  it('renders the page shell without importing DietEntryModal immediately', async () => {
    vi.doMock('./components/WaterTracker', () => ({
      default: () => <div data-testid="water-tracker">water tracker</div>,
    }));
    vi.doMock('./components/DietTimeline', () => ({
      default: () => <div data-testid="diet-timeline">diet timeline</div>,
    }));
    vi.doMock('./components/DietEntryModal', () => {
      throw new Error('DietEntryModal should not be imported during initial render');
    });

    const { default: DietRecordPage } = await import('./index');

    render(<DietRecordPage />);

    expect(screen.getByText('饮食日志 🥗')).toBeInTheDocument();
    expect(screen.getByTestId('water-tracker')).toBeInTheDocument();
    expect(screen.getByTestId('diet-timeline')).toBeInTheDocument();
  });

  it('imports DietEntryModal when opening the quick-add button', async () => {
    vi.doMock('./components/WaterTracker', () => ({
      default: () => <div data-testid="water-tracker">water tracker</div>,
    }));
    vi.doMock('./components/DietTimeline', () => ({
      default: () => <div data-testid="diet-timeline">diet timeline</div>,
    }));
    vi.doMock('./components/DietEntryModal', () => ({
      default: ({ visible }: { visible: boolean }) =>
        visible ? <div data-testid="diet-entry-modal">diet entry modal</div> : null,
    }));

    const { default: DietRecordPage } = await import('./index');

    const { container } = render(<DietRecordPage />);

    const floatButton = container.querySelector('.ant-float-btn');
    expect(floatButton).not.toBeNull();
    fireEvent.click(floatButton as HTMLElement);

    expect(
      await screen.findByTestId('diet-entry-modal', {}, { timeout: 10000 }),
    ).toBeInTheDocument();
  });
});
