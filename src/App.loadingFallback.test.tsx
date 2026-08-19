import { render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import indexCssSnapshot from './index.css.snapshot.txt?raw';

const mockAppDependencies = () => {
  vi.doMock('./pages/DailySummary', () => ({
    default: () => <div data-testid="daily-summary-page">DailySummary</div>,
  }));
  vi.doMock('./pages/TaskManager', () => ({ default: () => <div>TaskManager</div> }));
  vi.doMock('./pages/FocusTimer', () => ({ default: () => <div>FocusTimer</div> }));
  vi.doMock('./pages/Statistics', () => ({ default: () => <div>Statistics</div> }));
  vi.doMock('./pages/HabitTracker', () => ({ default: () => <div>HabitTracker</div> }));
  vi.doMock('./pages/CountdownTimer', () => ({ default: () => <div>CountdownTimer</div> }));
  vi.doMock('./pages/Calendar', () => ({ default: () => <div>Calendar</div> }));
  vi.doMock('./pages/DietRecord', () => ({ default: () => <div>DietRecord</div> }));
  vi.doMock('./pages/Notes', () => ({ default: () => <div>Notes</div> }));
  vi.doMock('./pages/JournalLibrary', () => ({ default: () => <div>JournalLibrary</div> }));
  vi.doMock('./pages/ProjectCompanion', () => ({ default: () => <div>ProjectCompanion</div> }));
  vi.doMock('./pages/AIAssistant', () => ({ default: () => <div>AIAssistant</div> }));
  vi.doMock('./components/SplashScreen', () => ({ default: () => null }));
  vi.doMock('./components/UserOptionsModal', () => ({ default: () => null }));
  vi.doMock('./components/UpdateNotification', () => ({ default: () => null }));
  vi.doMock('./components/SidebarMenuDnd', () => ({
    default: ({
      items,
      onNavigate,
    }: {
      items: Array<{ key: string; label: ReactNode }>;
      onNavigate: (key: string) => void;
    }) => (
      <div>
        {items.map((item) => (
          <button
            key={item.key}
            data-testid={`sidebar-nav-${item.key}`}
            type="button"
            onClick={() => onNavigate(item.key)}
          >
            {item.label}
          </button>
        ))}
      </div>
    ),
  }));
  vi.doMock('./components/TitlebarDate', () => ({ default: () => <div>TitlebarDate</div> }));
  vi.doMock('./components/CustomLoading', () => ({
    default: () => <div data-testid="custom-loading">custom-loading</div>,
  }));
  vi.doMock('./services/taskScheduler', () => ({
    checkRecurringTasks: vi.fn().mockResolvedValue(undefined),
  }));
  vi.doMock('@hello-pangea/dnd', () => ({
    DragDropContext: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    Droppable: ({ children }: { children: (provided: any) => React.ReactNode }) =>
      children({
        innerRef: vi.fn(),
        droppableProps: {},
        placeholder: null,
      }),
    Draggable: ({ children }: { children: (provided: any, snapshot: any) => React.ReactNode }) =>
      children(
        {
          innerRef: vi.fn(),
          draggableProps: { style: {} },
          dragHandleProps: {},
        },
        { isDragging: false },
      ),
  }));
};

describe('App page loading fallback', () => {
  beforeEach(() => {
    sessionStorage.setItem('splashShown', 'true');
    localStorage.setItem('sidebarCollapsed', 'false');
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn().mockResolvedValue({
        settings: {
          general: { theme: 'sunset' },
          interface: {
            showSplashScreen: false,
            closeAction: 'ask',
            buttonSfxEnabled: true,
          },
          focus: {
            sounds: {
              volume: 50,
            },
          },
        },
      }),
      minimize: vi.fn(),
      toggleMaximize: vi.fn(),
      close: vi.fn(),
      onUpdateAvailable: vi.fn(() => () => {}),
      onUpdateDownloaded: vi.fn(() => () => {}),
      onUpdateError: vi.fn(() => () => {}),
      onMaximizedChange: vi.fn(() => () => {}),
      onZoomChanged: vi.fn(() => () => {}),
      onOpenPage: vi.fn(() => () => {}),
    };
  });

  afterEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    sessionStorage.clear();
    localStorage.clear();
    document.body.innerHTML = '';
    (window as typeof window & { electronAPI?: unknown }).electronAPI = undefined;
  });

  it('does not expose the removed legacy countdown entry as a loading target', async () => {
    mockAppDependencies();

    const { default: App } = await import('./App');

    render(<App />);

    expect(await screen.findByTestId('daily-summary-page')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId('sidebar-nav-12').tagName).toBe('BUTTON');
    });
    expect(screen.queryByTestId('sidebar-nav-6')).not.toBeInTheDocument();
  });

  it('defines unified passive bubble and transient scrollbar global styles', () => {
    expect(indexCssSnapshot).toMatch(/--lm-passive-bubble-bg:\s*#e6f4e2/i);
    expect(indexCssSnapshot).toMatch(/--lm-passive-bubble-text:\s*#225438/i);
    expect(indexCssSnapshot).toMatch(/\.ant-tooltip,\s*\.ant-popover:not\(\.ant-popconfirm\)\s*\{/);
    expect(indexCssSnapshot).toMatch(/\.ant-tooltip\s+\.ant-tooltip-container\s*\{/);
    expect(indexCssSnapshot).toMatch(/--ant-tooltip-arrow-background-color:\s*var\(--lm-passive-bubble-bg\)/);
    expect(indexCssSnapshot).toMatch(
      /\.ant-tooltip\s*\{[\s\S]*filter:\s*var\(--lm-passive-tooltip-filter\)\s*!important\s*;/,
    );
    expect(indexCssSnapshot).toMatch(/\.ant-tooltip\s+\.ant-tooltip-arrow\s*\{[\s\S]*display:\s*none\s*!important\s*;/);
    expect(indexCssSnapshot).toMatch(/\.ant-tooltip-placement-top::after[\s\S]*clip-path:\s*polygon/);
    expect(indexCssSnapshot).toMatch(/\.ant-message\s+\.ant-message-notice-content\s*\{/);
    expect(indexCssSnapshot).toMatch(/border:\s*none\s*!important\s*;/);
    expect(indexCssSnapshot).toMatch(/\.transient-scrollbars\s*\{/);
    expect(indexCssSnapshot).toMatch(/scrollbar-color:\s*transparent transparent\s*;/);
    expect(indexCssSnapshot).toMatch(/::-webkit-scrollbar-track-piece/);
    expect(indexCssSnapshot).toMatch(/::-webkit-scrollbar-button:single-button/);
    expect(indexCssSnapshot).toMatch(/background-clip:\s*content-box\s*;/);
    expect(indexCssSnapshot).toMatch(/\.transient-scrollbars\.is-scrolling/);
  });
});
