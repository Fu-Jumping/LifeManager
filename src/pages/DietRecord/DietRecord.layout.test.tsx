import { App as AntdApp } from 'antd';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { UIEventHandler } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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

  it('renders the diet prototype workspace inside the health-shell scene', () => {
    render(
      <AntdApp>
        <DietRecordPage />
      </AntdApp>,
    );

    const scene = screen.getByTestId('health-record-figma-scene');
    expect(scene).toHaveClass('health-shell');
    expect(scene).toHaveClass('health-record-figma-scene--diet');
    expect(scene).toHaveAttribute('data-background-source', 'paper');
    expect(scene).toHaveAttribute('data-surface', 'paper-workbench');
    expect(scene).not.toHaveAttribute('data-background-asset');
    expect(scene).not.toHaveAttribute('data-health-surface-asset');
    expect(screen.getByTestId('health-record-active-section')).toHaveTextContent('diet');
    expect(screen.queryByRole('button', { name: /添加饮食记录/ })).not.toBeInTheDocument();

    // 原型三段骨架：顶栏 / 左栏 / 主舞台
    expect(screen.getByTestId('health-topbar')).toBeInTheDocument();
    expect(screen.getByTestId('health-side')).toBeInTheDocument();
    const stage = screen.getByTestId('health-body');
    expect(stage).toHaveClass('health-stage');
    expect(stage).toHaveClass('transient-scrollbars');

    const workspace = screen.getByTestId('health-diet-workspace');
    expect(workspace).toContainElement(screen.getByTestId('diet-timeline'));
    expect(workspace).toContainElement(screen.getByTestId('diet-quick-entry-card'));
    expect(workspace).toContainElement(screen.getByTestId('water-tracker'));
    expect(screen.getByTestId('health-kpi-strip')).toBeInTheDocument();
    expect(screen.getByTestId('health-goto-stat-diet')).toBeInTheDocument();
    expect(screen.queryByTestId('health-record-scroll-container')).not.toBeInTheDocument();
  });
});
