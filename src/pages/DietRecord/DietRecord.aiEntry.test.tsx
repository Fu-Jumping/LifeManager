import { App as AntdApp } from 'antd';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import DietRecordPage from './index';

if (!(globalThis as { ResizeObserver?: unknown }).ResizeObserver) {
  (globalThis as unknown as {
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
  default: ({ date }: { date: string }) => <div data-testid="diet-quick-entry-card">{date}</div>,
}));

vi.mock('./components/DietFavoritesPanel', () => ({
  default: ({ date }: { date: string }) => <div data-testid="diet-favorites-panel">{date}</div>,
}));

vi.mock('./components/DietTimeline', () => ({
  default: ({ date }: { date: string }) => <div data-testid="diet-timeline">{date}</div>,
}));

describe('DietRecordPage legacy AI entry cleanup', () => {
  it('does not render page-level AI parse or recall entries', () => {
    localStorage.setItem('health-record:last-section', 'diet');
    render(
      <AntdApp>
        <DietRecordPage />
      </AntdApp>,
    );

    expect(screen.queryByTestId('diet-record-ai-parse-entry')).not.toBeInTheDocument();
    expect(screen.queryByTestId('diet-record-ai-recall-entry')).not.toBeInTheDocument();
    expect(screen.getByTestId('health-record-figma-scene')).toHaveClass(
      'health-record-figma-scene--diet',
    );
    expect(screen.getByTestId('health-record-figma-scene')).toHaveAttribute(
      'data-surface',
      'paper-workbench',
    );
    expect(screen.getByTestId('water-tracker')).toBeInTheDocument();
    expect(screen.getByTestId('diet-quick-entry-card')).toBeInTheDocument();
    expect(screen.getByTestId('diet-favorites-panel')).toBeInTheDocument();
    expect(screen.getByTestId('diet-timeline')).toBeInTheDocument();
    localStorage.removeItem('health-record:last-section');
  });

  it('keeps the health-record context state without rendering the removed top AI entry', () => {
    const onOpenAIAssistant = vi.fn();
    const onAIContextStateChange = vi.fn();
    localStorage.setItem('health-record:last-section', 'diet');

    render(
      <AntdApp>
        <DietRecordPage
          onOpenAIAssistant={onOpenAIAssistant}
          onAIContextStateChange={onAIContextStateChange}
          restoreState={{
            selectedDate: '2026-04-21',
            activeSection: 'diet',
          }}
        />
      </AntdApp>,
    );

    const scene = screen.getByTestId('health-record-figma-scene');
    expect(scene).toHaveAttribute('data-background-source', 'paper');
    expect(scene).not.toHaveAttribute('data-background-asset');
    expect(scene).not.toHaveAttribute('data-health-surface-asset');
    expect(screen.getByTestId('health-record-active-section')).toHaveTextContent('diet');
    expect(screen.getByTestId('health-record-restore-selected-date')).toHaveTextContent('2026-04-21');
    expect(screen.queryByTestId('health-record-ai-chat-entry')).not.toBeInTheDocument();
    expect(onOpenAIAssistant).not.toHaveBeenCalled();
    expect(onAIContextStateChange).toHaveBeenCalledWith({
      selectedDate: '2026-04-21',
      activeSection: 'diet',
    });
    localStorage.removeItem('health-record:last-section');
  });
});
