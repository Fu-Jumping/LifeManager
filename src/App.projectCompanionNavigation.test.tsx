import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./pages/DailySummary', () => ({ default: () => <div data-testid="daily-summary-page">DailySummary</div> }));
vi.mock('./pages/TaskManager', () => ({ default: () => <div data-testid="task-manager-page">TaskManager</div> }));
vi.mock('./pages/FocusTimer', () => ({ default: () => <div data-testid="focus-page">FocusTimer</div> }));
vi.mock('./pages/Statistics', () => ({ default: () => <div data-testid="statistics-page">Statistics</div> }));
vi.mock('./pages/HabitTracker', () => ({ default: () => <div data-testid="habit-page">HabitTracker</div> }));
vi.mock('./pages/CountdownTimer', () => ({ default: () => <div data-testid="countdown-page">CountdownTimer</div> }));
vi.mock('./pages/ProjectCompanion', () => ({ default: () => <div data-testid="project-companion-page">ProjectCompanion</div> }));
vi.mock('./pages/Calendar', () => ({ default: () => <div>Calendar</div> }));
vi.mock('./pages/DietRecord', () => ({ default: () => <div>DietRecord</div> }));
vi.mock('./pages/Notes', () => ({ default: () => <div>Notes</div> }));
vi.mock('./pages/AIAssistant', () => ({ default: () => <div>AIAssistant</div> }));
vi.mock('./components/SplashScreen', () => ({ default: () => null }));
vi.mock('./components/UserOptionsModal', () => ({ default: () => null }));
vi.mock('./components/UpdateNotification', () => ({ default: () => null }));
vi.mock('./components/TitlebarDate', () => ({ default: () => <div>TitlebarDate</div> }));
vi.mock('./components/SidebarMenuDnd', () => ({
  default: ({ items, onNavigate }: { items: Array<{ key: string; label: React.ReactNode }>; onNavigate: (key: string) => void }) => (
    <nav>
      {items.map((item) => (
        <button key={item.key} data-testid={`sidebar-nav-${item.key}`} type="button" onClick={() => onNavigate(item.key)}>
          {item.label}
        </button>
      ))}
    </nav>
  ),
}));
vi.mock('./services/taskScheduler', () => ({ checkRecurringTasks: vi.fn().mockResolvedValue(undefined) }));

import App from './App';

describe('App project companion navigation', () => {
  beforeEach(() => {
    sessionStorage.setItem('splashShown', 'true');
    localStorage.setItem('sidebarCollapsed', 'false');
    localStorage.removeItem('sidebarOrder');
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn().mockResolvedValue({ settings: { general: { theme: 'sunset' } } }),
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
    vi.useRealTimers();
    sessionStorage.clear();
    localStorage.clear();
    document.body.innerHTML = '';
  });

  it('uses project companion as the only visible entry for progress habits and countdowns', async () => {
    localStorage.setItem('sidebarOrder', JSON.stringify(['5', '12', '6', '1']));

    render(<App />);

    await waitFor(() => expect(screen.getByTestId('sidebar-nav-12')).toBeInTheDocument());
    expect(screen.queryByTestId('sidebar-nav-5')).not.toBeInTheDocument();
    expect(screen.queryByTestId('sidebar-nav-6')).not.toBeInTheDocument();
    expect(screen.queryByTestId('habit-page')).not.toBeInTheDocument();
    expect(screen.queryByTestId('countdown-page')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('sidebar-nav-12'));

    expect(await screen.findByTestId('project-companion-page', {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByTestId('lm-page-viewport')).toHaveClass('lm-page-viewport--scenic');
    // 负向守卫：确认已删除的温室共享背景类名与元素不再出现。
    expect(screen.getByTestId('lm-page-viewport')).not.toHaveClass('lm-page-viewport--shared-greenhouse');
    expect(screen.queryByTestId('lm-shared-greenhouse-background')).not.toBeInTheDocument();
  });
});
