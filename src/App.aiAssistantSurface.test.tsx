import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { ReactNode } from 'react';
import indexCssSnapshot from './index.css.snapshot.txt?raw';
import App from './App';

vi.mock('./pages/DailySummary', () => ({
  default: () => <div>DailySummary</div>,
}));

vi.mock('./pages/TaskManager', () => ({
  default: () => <div>TaskManager</div>,
}));

vi.mock('./pages/Statistics', () => ({
  default: () => <div>Statistics</div>,
}));

vi.mock('./pages/HabitTracker', () => ({
  default: () => <div>HabitTracker</div>,
}));

vi.mock('./pages/CountdownTimer', () => ({
  default: () => <div>CountdownTimer</div>,
}));

vi.mock('./pages/Calendar', () => ({
  default: () => (
    <div>
      <div>Calendar</div>
      <button data-testid="calendar-ai-chat-entry" type="button">
        AI 助手
      </button>
    </div>
  ),
}));

vi.mock('./pages/DietRecord', () => ({
  default: () => <div>DietRecord</div>,
}));

vi.mock('./pages/Notes', () => ({
  default: () => <div>Notes</div>,
}));

vi.mock('./pages/JournalLibrary', () => ({
  default: () => <div>JournalLibrary</div>,
}));

vi.mock('./pages/ProjectCompanion', () => ({
  default: () => <div>ProjectCompanion</div>,
}));

vi.mock('./pages/FocusTimer', () => ({
  default: ({
    onFullscreenChange,
  }: {
    onFullscreenChange?: (next: boolean) => void;
  }) => (
    <div>
      <div>FocusTimer</div>
      <button type="button" onClick={() => onFullscreenChange?.(true)}>
        Enter Focus Fullscreen
      </button>
      <button type="button" onClick={() => onFullscreenChange?.(false)}>
        Exit Focus Fullscreen
      </button>
    </div>
  ),
}));

vi.mock('./pages/AIAssistant', () => ({
  default: ({
    surfaceMode,
    entryContext,
    onOpenSettings,
  }: {
    surfaceMode?: string;
    entryContext?: { sourceLabel?: string } | null;
    onOpenSettings?: () => void;
  }) => (
    <div>
      <div>AIAssistantPage</div>
      <div data-testid="ai-surface-mode">{surfaceMode ?? 'workbench'}</div>
      <div data-testid="ai-entry-source">{entryContext?.sourceLabel ?? 'none'}</div>
      <button type="button" data-testid="mock-ai-open-settings" onClick={onOpenSettings}>
        配置接口
      </button>
    </div>
  ),
}));

vi.mock('./components/SplashScreen', () => ({
  default: () => null,
}));

vi.mock('./components/UserOptionsModal', () => ({
  default: ({
    visible,
    initialTab,
  }: {
    visible?: boolean;
    initialTab?: string;
  }) => (
    visible ? <div data-testid="user-options-modal">{initialTab ?? 'profile'}</div> : null
  ),
}));

vi.mock('./components/UpdateNotification', () => ({
  default: () => null,
}));

vi.mock('./components/SidebarMenuStatic', () => ({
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

vi.mock('./components/SidebarMenuDnd', () => ({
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

const advanceSharedGreenhouseTransition = async () => {
  await act(async () => {
    await new Promise((resolve) => window.setTimeout(resolve, 900));
  });
};

describe('App AI assistant surface', () => {
  beforeEach(() => {
    sessionStorage.setItem('splashShown', 'true');
    localStorage.setItem('sidebarCollapsed', 'false');
    (window as unknown as { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => ({
        settings: {
          general: {
            username: 'User',
            theme: 'sunset',
          },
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
      })),
      minimize: vi.fn(),
      toggleMaximize: vi.fn(),
      close: vi.fn(),
      onUpdateAvailable: vi.fn(() => () => {}),
      onUpdateDownloaded: vi.fn(() => () => {}),
      onUpdateError: vi.fn(() => () => {}),
      onMaximizedChange: vi.fn(() => () => {}),
      onZoomChanged: vi.fn(() => () => {}),
      onOpenPage: vi.fn(() => () => {}),
      focusSessionOnCompleted: vi.fn(() => () => {}),
    };
  });

  it('opens the AI drawer from the global float entry without leaving the current page', async () => {
    render(<App />);

    expect(await screen.findByText('DailySummary')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('global-ai-float-button'));

    expect(await screen.findByText('AIAssistantPage')).toBeInTheDocument();
    expect(screen.getByTestId('ai-surface-mode')).toHaveTextContent('drawer');
    expect(screen.getByText('DailySummary')).toBeInTheDocument();
  });

  it('removes the duplicate drawer settings button, opens AI settings via page callback, and closes the drawer from the header close icon', async () => {
    render(<App />);

    fireEvent.click(await screen.findByTestId('global-ai-float-button'));

    expect(await screen.findByText('AIAssistantPage')).toBeInTheDocument();
    expect(screen.queryByTestId('ai-drawer-settings-button')).toBeNull();

    fireEvent.click(screen.getByTestId('mock-ai-open-settings'));
    expect(await screen.findByTestId('user-options-modal')).toHaveTextContent('ai');
    await waitFor(() => {
      expect(document.querySelector('.ant-drawer-open')).toBeNull();
    });

    fireEvent.click(await screen.findByTestId('global-ai-float-button'));
    expect(await screen.findByTestId('ai-drawer-close-button')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('ai-drawer-close-button'));
    await waitFor(() => {
      expect(document.querySelector('.ant-drawer-open')).toBeNull();
    });
  });

  it('opens the dedicated AI workbench from the sidebar', async () => {
    render(<App />);

    fireEvent.click(await screen.findByTestId('sidebar-nav-11'));

    expect(await screen.findByText('AIAssistantPage')).toBeInTheDocument();
    expect(screen.getByTestId('ai-surface-mode')).toHaveTextContent('workbench');
  });

  it('hides the global AI float button while the focus timer is fullscreen', async () => {
    render(<App />);

    fireEvent.click(await screen.findByTestId('sidebar-nav-3'));
    await advanceSharedGreenhouseTransition();
    fireEvent.click(await screen.findByRole('button', { name: 'Enter Focus Fullscreen' }));

    expect(screen.queryByTestId('global-ai-float-button')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Exit Focus Fullscreen' }));

    expect(await screen.findByTestId('global-ai-float-button')).toBeInTheDocument();
  });

  it('hides the global AI float button on calendar while keeping the page contextual AI entry', async () => {
    render(<App />);

    fireEvent.click(await screen.findByTestId('sidebar-nav-7'));

    expect(screen.queryByTestId('global-ai-float-button')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId('calendar-ai-chat-entry')).toBeInTheDocument();
    }, { timeout: 2500 });
    expect(screen.queryByTestId('global-ai-float-button')).not.toBeInTheDocument();
  });

  it('shows the global AI float button on the notes page and opens the drawer', async () => {
    render(<App />);

    fireEvent.click(await screen.findByTestId('sidebar-nav-9'));

    const floatButton = await screen.findByTestId('global-ai-float-button');
    fireEvent.click(floatButton);

    expect(await screen.findByText('AIAssistantPage')).toBeInTheDocument();
    expect(screen.getByTestId('ai-surface-mode')).toHaveTextContent('drawer');
  });

  it('shows the global AI float button on health record and opens the drawer with health-record context', async () => {
    render(<App />);

    fireEvent.click(await screen.findByTestId('sidebar-nav-8'));

    const floatButton = await screen.findByTestId('global-ai-float-button');
    fireEvent.click(floatButton);

    expect(await screen.findByText('AIAssistantPage')).toBeInTheDocument();
    expect(screen.getByTestId('ai-surface-mode')).toHaveTextContent('drawer');
    expect(screen.getByTestId('ai-entry-source')).toHaveTextContent('健康记录');
  });

  it('attaches the shared hover motion class to the global AI float button', async () => {
    render(<App />);

    const floatButton = await screen.findByTestId('global-ai-float-button');

    expect(floatButton.className).toContain('lm-global-ai-float');
    expect(indexCssSnapshot).toMatch(/\.lm-global-ai-float:hover[\s\S]*transform:\s*translateY\(-4px\)\s*scale\(1\.03\)/);
  });

  it('shows a visible hint icon on the sidebar user options entry card', async () => {
    render(<App />);

    expect(await screen.findByTestId('sidebar-user-options-entry-hint')).toBeInTheDocument();
  });

  it('subscribes to global completed focus notifications outside the focus page', async () => {
    const api = window.electronAPI;

    render(<App />);

    expect(await screen.findByText('DailySummary')).toBeInTheDocument();
    expect(api.focusSessionOnCompleted).toHaveBeenCalledTimes(1);
  });
});
