import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { ReactNode } from 'react';
import App from './App';

const nodeFs = (
  process as unknown as {
    getBuiltinModule: (moduleName: 'fs') => {
      readFileSync: (path: string, encoding: 'utf8') => string;
    };
  }
).getBuiltinModule('fs');
const appCss = nodeFs.readFileSync('src/index.css', 'utf8');
const greenhouseCss = nodeFs.readFileSync('src/styles/greenhouse.css', 'utf8');
const appSource = nodeFs.readFileSync('src/App.tsx', 'utf8');
const mainSource = nodeFs.readFileSync('src/main.tsx', 'utf8');

const getCssBlock = (cssText: string, selectorPattern: RegExp) => {
  const match = cssText.match(selectorPattern);
  expect(match).not.toBeNull();
  return match?.[1] ?? '';
};

const getCssSection = (cssText: string, startText: string, endText: string) => {
  const startIndex = cssText.indexOf(startText);
  expect(startIndex).toBeGreaterThanOrEqual(0);

  const endIndex = cssText.indexOf(endText, startIndex + startText.length);
  expect(endIndex).toBeGreaterThan(startIndex);

  return cssText.slice(startIndex, endIndex);
};

vi.mock('./pages/DailySummary', () => ({
  default: () => <div data-testid="daily-summary-page">DailySummary</div>,
}));

vi.mock('./pages/TaskManager', () => ({
  default: () => <div data-testid="task-manager-page">TaskManager</div>,
}));

vi.mock('./pages/FocusTimer', () => ({
  default: ({ onFullscreenChange }: { onFullscreenChange?: (isFullscreen: boolean) => void }) => (
    <div data-testid="focus-page">
      FocusTimer
      <button
        data-testid="mock-enter-focus-fullscreen"
        type="button"
        onClick={() => onFullscreenChange?.(true)}
      >
        enter fullscreen
      </button>
    </div>
  ),
}));

vi.mock('./pages/Statistics', () => ({
  default: () => <div data-testid="statistics-page">Statistics</div>,
}));

vi.mock('./pages/HabitTracker', () => ({
  default: () => <div>HabitTracker</div>,
}));

vi.mock('./pages/CountdownTimer', () => ({
  default: () => <div>CountdownTimer</div>,
}));

vi.mock('./pages/Calendar', () => ({
  default: ({ restoreState }: { restoreState?: { viewedDate?: string } | null }) => (
    <div data-testid="calendar-page" data-viewed-date={restoreState?.viewedDate ?? ''}>
      Calendar
    </div>
  ),
}));

vi.mock('./pages/DietRecord', () => ({
  default: ({
    restoreState,
  }: {
    restoreState?: { selectedDate?: string; activeSection?: 'sleep' | 'diet' } | null;
  }) => (
    <div
      data-testid="health-record-figma-scene"
      data-active-section={restoreState?.activeSection ?? ''}
      data-selected-date={restoreState?.selectedDate ?? ''}
    >
      HealthRecord
    </div>
  ),
}));

vi.mock('./pages/Notes', () => ({
  default: ({ requestedLibraryMode }: { requestedLibraryMode?: 'notes' | 'journals' }) => (
    <div data-testid="notes-page">{requestedLibraryMode === 'journals' ? 'JournalMode' : 'Notes'}</div>
  ),
}));

vi.mock('./pages/JournalLibrary', () => ({
  default: () => <div data-testid="journal-library-page">JournalLibrary</div>,
}));

vi.mock('./pages/ProjectCompanion', () => ({
  default: () => <div data-testid="project-companion-page">ProjectCompanion</div>,
}));

vi.mock('./pages/AIAssistant', () => ({
  default: () => <div>AIAssistant</div>,
}));

vi.mock('./components/DailySummaryExport', () => ({
  default: ({ journal }: { journal?: string }) => (
    <div data-testid="daily-summary-export-preview-node" data-journal-length={journal?.split(/\n\n/).length ?? 0}>
      DailySummaryExportPreview
    </div>
  ),
}));

vi.mock('./components/SplashScreen', () => ({
  default: () => null,
}));

vi.mock('./components/UserOptionsModal', () => ({
  default: () => null,
}));

vi.mock('./components/UpdateNotification', () => ({
  default: () => null,
}));

vi.mock('./components/TitlebarDate', () => ({
  default: () => <div>TitlebarDate</div>,
}));

vi.mock('./services/taskScheduler', () => ({
  checkRecurringTasks: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('./startup/startupPreload', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./startup/startupPreload')>()),
  // Vitest 4 deadlocks concurrent dynamic imports of the same mocked module; this suite tests navigation, not preloading.
  scheduleStartupPreload: vi.fn(() => () => undefined),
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

const setupElectronApi = () => {
  (window as typeof window & { electronAPI?: unknown }).electronAPI = {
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
  };
};

const setupElectronApiWithOverrides = (overrides: Partial<Window['electronAPI']>) => {
  setupElectronApi();
  (window as typeof window & { electronAPI?: Window['electronAPI'] }).electronAPI = {
    ...window.electronAPI,
    ...overrides,
  };
};

const expectScenicShell = async () => {
  const content = await screen.findByTestId('lm-app-content');
  const surface = screen.getByTestId('lm-content-surface');
  const viewport = screen.getByTestId('lm-page-viewport');

  expect(surface).toHaveClass('lm-content-surface--scenic');
  expect(content).toHaveClass('lm-app-content--scenic');
  expect(viewport).toHaveClass('lm-page-viewport--scenic');
  expect(content).toHaveStyle({ margin: '0px' });
  expect(viewport).toHaveStyle({
    paddingRight: '0px',
    paddingTop: '0px',
    paddingBottom: '0px',
  });
};

const waitForSidebarMenuToSettle = async () => {
  await waitFor(() => {
    expect(screen.getByTestId('sidebar-nav-7')).toBeInTheDocument();
  });
  await act(async () => {
    await new Promise((resolve) => window.setTimeout(resolve, 0));
  });
};

const advanceSharedGreenhouseTransition = async () => {
  await act(async () => {
    await new Promise((resolve) => window.setTimeout(resolve, 900));
  });
};

describe('App scenic page layout', () => {
  beforeEach(() => {
    sessionStorage.setItem('splashShown', 'true');
    localStorage.setItem('sidebarCollapsed', 'false');
    localStorage.removeItem('sidebarOrder');
    window.history.pushState({}, '', '/');
    setupElectronApi();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('removes ordinary app spacing for DailySummary, TaskManager, FocusTimer, Statistics, Calendar, HealthRecord, Notes, and JournalLibrary scenes', async () => {
    render(<App />);

    await screen.findByTestId('daily-summary-page');
    await expectScenicShell();

    fireEvent.click(await screen.findByTestId('sidebar-nav-2'));
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-page-key', '2');
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-transition-phase', 'idle');
    expect(screen.queryByTestId('lm-shared-greenhouse-background')).not.toBeInTheDocument();
    await screen.findByTestId('task-manager-page');
    await expectScenicShell();

    fireEvent.click(await screen.findByTestId('sidebar-nav-3'));
    await advanceSharedGreenhouseTransition();
    await screen.findByTestId('focus-page');
    await expectScenicShell();

    fireEvent.click(await screen.findByTestId('sidebar-nav-4'));
    await advanceSharedGreenhouseTransition();
    await screen.findByTestId('statistics-page');
    await expectScenicShell();

    fireEvent.click(await screen.findByTestId('sidebar-nav-7'));
    await advanceSharedGreenhouseTransition();
    await screen.findByTestId('calendar-page');
    await expectScenicShell();

    fireEvent.click(await screen.findByTestId('sidebar-nav-8'));
    await advanceSharedGreenhouseTransition();
    await screen.findByTestId('health-record-figma-scene');
    await expectScenicShell();

    fireEvent.click(await screen.findByTestId('sidebar-nav-9'));
    await advanceSharedGreenhouseTransition();
    await screen.findByTestId('notes-page');
    await expectScenicShell();

  });

  it('groups the sidebar and titlebar into shell chrome while keeping the content viewport separate', async () => {
    render(<App />);

    await screen.findByTestId('daily-summary-page');

    const shell = screen.getByTestId('lm-app-shell');
    const chrome = screen.getByTestId('lm-app-chrome');
    const sidebar = screen.getByTestId('lm-app-sidebar');
    const titlebar = screen.getByTestId('lm-shell-titlebar');
    const surface = screen.getByTestId('lm-content-surface');
    const content = screen.getByTestId('lm-app-content');
    const viewport = screen.getByTestId('lm-page-viewport');

    expect(shell).toContainElement(chrome);
    expect(shell).toHaveClass('lm-app-shell--ambient-chrome');
    expect(shell).toHaveClass('lm-app-shell--sidebar-expanded');
    expect(chrome).toContainElement(sidebar);
    expect(chrome).toContainElement(titlebar);
    expect(chrome).not.toContainElement(surface);
    expect(surface).toContainElement(content);
    expect(surface).toContainElement(viewport);
    expect(surface).toHaveClass('lm-content-surface--scenic');
    expect(surface).toHaveClass('lm-content-surface--with-chrome');
    expect(titlebar).toHaveClass('lm-shell-titlebar');
  });

  it('derives ambient shell chrome colors from averaged greenhouse background edge samples', () => {
    expect(greenhouseCss).toContain('240px average samples from daily-summary-garden/garden-ground.png');
    expect(greenhouseCss).toContain('--lm-shell-sample-title-left: #e9e9e1;');
    expect(greenhouseCss).toContain('--lm-shell-sample-title-mid: #e3e4d9;');
    expect(greenhouseCss).toContain('--lm-shell-sample-side-top: #eeede8;');
    expect(greenhouseCss).toContain('--lm-shell-sample-side-upper: #cbcbb6;');
    expect(greenhouseCss).toContain('--lm-shell-sample-side-mid: #c5c1a6;');
    expect(greenhouseCss).toContain('--lm-shell-sample-side-low: #a8ad8e;');
    expect(greenhouseCss).toContain('--lm-shell-sample-side-bottom: #a9b86a;');
    expect(greenhouseCss).toContain('--lm-shell-sample-content-top-left: #e9e9e1;');
    expect(greenhouseCss).toContain('--lm-shell-grass-upper: color-mix(in srgb, var(--lm-shell-sample-side-bottom) 46%, var(--lm-shell-sample-title-left));');
    expect(greenhouseCss).toContain('color-mix(in srgb, var(--lm-shell-sample-side-bottom) 78%, transparent)');
    expect(greenhouseCss).toContain('var(--lm-shell-grass-top) 0%');
    expect(greenhouseCss).toContain('circle at var(--lm-sidebar-width, 260px) var(--lm-shell-titlebar-height)');
    expect(greenhouseCss).toContain('color-mix(in srgb, var(--lm-shell-grass-top) 76%, var(--lm-shell-sample-title-left))');
    expect(greenhouseCss).toContain(') var(--lm-sidebar-width, 260px) 0 / calc(100% - var(--lm-sidebar-width, 260px)) var(--lm-shell-titlebar-height) no-repeat');
    expect(greenhouseCss).toContain(') 0 0 / var(--lm-sidebar-width, 260px) 100% no-repeat');
    expect(greenhouseCss).toContain('background: color-mix(in srgb, var(--lm-shell-grass-upper) 82%, var(--lm-shell-sample-title-left))');

    const shellBlock = getCssBlock(
      greenhouseCss,
      /\.lm-app-shell::before\s*\{([\s\S]*?)\n\}/,
    );
    expect(shellBlock).toContain('background: var(--lm-shell-chrome-material)');
    expect(shellBlock).toContain('backdrop-filter: none');
    expect(shellBlock).toContain('-webkit-backdrop-filter: none');

    const shellBaseBlock = getCssBlock(
      greenhouseCss,
      /\.lm-app-shell\s*\{([\s\S]*?)\n\}/,
    );
    expect(shellBaseBlock).toContain('--lm-shell-chrome-material:');
    expect(shellBaseBlock).toContain('circle at var(--lm-sidebar-width, 260px) var(--lm-shell-titlebar-height)');

    const sidebarBlock = getCssBlock(
      greenhouseCss,
      /\.lm-app-sidebar\.ant-layout-sider\s*\{([\s\S]*?)\n\}/,
    );
    expect(sidebarBlock).toContain('background: transparent !important');
    expect(sidebarBlock).toContain('box-shadow: none !important');

    const headerBlock = getCssBlock(
      greenhouseCss,
      /\.lm-app-header\.ant-layout-header\s*\{([\s\S]*?)\n\}/,
    );
    expect(headerBlock).toContain('background: transparent !important');
    expect(headerBlock).toContain('box-shadow: none');

    expect(appCss).not.toContain('.lm-page-viewport--shared-greenhouse::after');
  });

  it('keeps the collapsed sidebar avatar and collapse control from rendering square card shells', () => {
    const collapsedUserBlock = getCssBlock(
      greenhouseCss,
      /\.lm-sidebar-user-entry--collapsed\s*\{([\s\S]*?)\n\}/,
    );
    expect(collapsedUserBlock).toContain('border: 0');
    expect(collapsedUserBlock).toContain('background: transparent !important');
    expect(collapsedUserBlock).toContain('box-shadow: none');
    expect(collapsedUserBlock).toContain('border-radius: 999px');
    expect(collapsedUserBlock).toContain('padding: 0 6px !important');
    expect(collapsedUserBlock).toContain('justify-content: flex-start');

    const userHitareaBlock = getCssBlock(
      greenhouseCss,
      /\.lm-sidebar-user-hitarea\s*\{([\s\S]*?)\n\}/,
    );
    expect(userHitareaBlock).toContain('justify-content: center');

    const collapsedUserIndicatorBlock = getCssBlock(
      greenhouseCss,
      /\.lm-sidebar-user-entry--collapsed \.lm-sidebar-user-options-indicator\s*\{([\s\S]*?)\n\}/,
    );
    expect(collapsedUserIndicatorBlock).toContain('position: absolute');
    expect(collapsedUserIndicatorBlock).toContain('flex-basis: 0');
    expect(collapsedUserIndicatorBlock).toContain('width: 0');

    const collapsedHitareaBlock = getCssBlock(
      greenhouseCss,
      /\.lm-app-shell--sidebar-collapsed \.lm-sidebar-user-hitarea\s*\{([\s\S]*?)\n\}/,
    );
    expect(collapsedHitareaBlock).toContain('justify-content: center');
    expect(collapsedHitareaBlock).toContain('padding: 16px 0 14px !important');

    const collapseButtonBlock = getCssBlock(
      greenhouseCss,
      /\.lm-sidebar-collapse-button\s*\{([\s\S]*?)\n\}/,
    );
    expect(collapseButtonBlock).toContain('position: relative');
    expect(collapseButtonBlock).toContain('height: 52px');
    expect(collapseButtonBlock).toContain('background: transparent');
    expect(collapseButtonBlock).toContain('border-top: 1px solid color-mix(in srgb, var(--lm-shell-sample-side-bottom) 18%, transparent)');

    const chevronBlock = getCssBlock(
      greenhouseCss,
      /\.lm-sidebar-collapse-button__chevron\s*\{([\s\S]*?)\n\}/,
    );
    expect(chevronBlock).toContain('position: absolute');
    expect(chevronBlock).toContain('left: clamp(26px, calc(var(--lm-sidebar-width, 260px) - 52px), 210px)');
    expect(chevronBlock).toContain('width: 28px');
    expect(chevronBlock).toContain('height: 28px');
    expect(chevronBlock).toContain('background: transparent');
    expect(chevronBlock).toContain('box-shadow: none');
    expect(chevronBlock).toContain('left var(--lm-shell-sidebar-transition)');
    expect(chevronBlock).not.toContain('radial-gradient');
    expect(chevronBlock).not.toContain('0 9px 20px');
    expect(appSource).toContain('PanelLeftOpen');
    expect(appSource).toContain('PanelLeftClose');
    expect(appSource).not.toContain("{collapsed ? '›' : '‹'}");
  });

  it('uses one sidebar transition so the content canvas edge moves smoothly', () => {
    expect(greenhouseCss).toContain('--lm-shell-sidebar-transition: 300ms cubic-bezier(0.4, 0, 0.2, 1);');
    expect(greenhouseCss).toContain('@property --lm-sidebar-width');
    expect(greenhouseCss).toContain("syntax: '<length>'");
    expect(greenhouseCss).toContain('transition: --lm-sidebar-width var(--lm-shell-sidebar-transition)');

    const sidebarBlock = getCssBlock(
      greenhouseCss,
      /\.lm-app-sidebar\.ant-layout-sider\s*\{([\s\S]*?)\n\}/,
    );
    expect(sidebarBlock).toContain('width: var(--lm-sidebar-width, 260px) !important');
    expect(sidebarBlock).toContain('min-width: var(--lm-sidebar-width, 260px) !important');
    expect(sidebarBlock).toContain('max-width: var(--lm-sidebar-width, 260px) !important');
    expect(sidebarBlock).toContain('flex: 0 0 var(--lm-sidebar-width, 260px) !important');
    expect(sidebarBlock).toContain('transition: none !important');
    expect(greenhouseCss).not.toContain('.lm-app-shell--sidebar-expanded .lm-app-sidebar.ant-layout-sider');
    expect(greenhouseCss).not.toContain('.lm-app-shell--sidebar-collapsed .lm-app-sidebar.ant-layout-sider');

    const titlebarBlock = getCssBlock(
      greenhouseCss,
      /\.lm-shell-titlebar\s*\{([\s\S]*?)\n\}/,
    );
    expect(titlebarBlock).toContain('left: var(--lm-sidebar-width, 260px)');
    expect(titlebarBlock).not.toContain('transition: left var(--lm-shell-sidebar-transition)');
    expect(greenhouseCss).not.toContain('.lm-app-shell--sidebar-expanded .lm-shell-titlebar');
    expect(greenhouseCss).not.toContain('.lm-app-shell--sidebar-collapsed .lm-shell-titlebar');

    const surfaceBlock = getCssBlock(
      greenhouseCss,
      /\.lm-content-surface\s*\{([\s\S]*?)\n\}/,
    );
    expect(surfaceBlock).toContain('left: var(--lm-sidebar-width, 260px)');
    expect(surfaceBlock).not.toContain('left var(--lm-shell-sidebar-transition)');
    expect(surfaceBlock).toContain('border: 0');
    expect(greenhouseCss).toContain('.lm-content-surface::before');
    expect(greenhouseCss).toContain('left: var(--lm-shell-content-radius)');
    expect(greenhouseCss).toContain('.lm-content-surface::after');
    expect(greenhouseCss).toContain('top: var(--lm-shell-content-radius)');
    expect(greenhouseCss).not.toContain('.lm-app-shell--sidebar-expanded .lm-content-surface');
    expect(greenhouseCss).not.toContain('.lm-app-shell--sidebar-collapsed .lm-content-surface');
  });

  it('keeps the sidebar brand and user entry mounted during collapse transitions', () => {
    expect(appSource).toContain('lm-sidebar-brand-shell');
    expect(appSource).toContain("collapsed ? 'lm-sidebar-logo--collapsed' : 'lm-sidebar-logo--expanded'");
    expect(appSource).not.toMatch(/\{!collapsed && \(\s*<span className="lm-sidebar-brand-text">/);

    expect(appSource).toContain("collapsed ? 'lm-sidebar-user-entry--collapsed' : 'lm-sidebar-user-entry--expanded'");
    expect(appSource).not.toMatch(/\{collapsed \? \(\s*<div\s+className="lm-sidebar-user-entry lm-sidebar-user-entry--collapsed"/);

    const logoBlock = getCssBlock(
      greenhouseCss,
      /\.lm-sidebar-logo\s*\{([\s\S]*?)\n\}/,
    );
    expect(logoBlock).toContain('justify-content: flex-start');
    expect(logoBlock).toContain('padding var(--lm-shell-sidebar-transition)');

    const brandTextBlock = getCssBlock(
      greenhouseCss,
      /\.lm-sidebar-brand-text\s*\{([\s\S]*?)\n\}/,
    );
    expect(brandTextBlock).toContain('max-width var(--lm-shell-sidebar-transition)');
    expect(brandTextBlock).toContain('opacity var(--lm-shell-menu-label-transition)');

    const collapsedBrandTextBlock = getCssBlock(
      greenhouseCss,
      /\.lm-app-shell--sidebar-collapsed \.lm-sidebar-brand-text\s*\{([\s\S]*?)\n\}/,
    );
    expect(collapsedBrandTextBlock).toContain('max-width: 0');
    expect(collapsedBrandTextBlock).toContain('opacity: 0');

    const userEntryBlock = getCssBlock(
      greenhouseCss,
      /\.lm-sidebar-user-entry\s*\{([\s\S]*?)\n\}/,
    );
    expect(userEntryBlock).toContain('border-radius: 999px');
    expect(userEntryBlock).toContain('width var(--lm-shell-sidebar-transition)');

    const expandedUserBlock = getCssBlock(
      greenhouseCss,
      /\.lm-sidebar-user-entry--expanded\s*\{([\s\S]*?)\n\}/,
    );
    expect(expandedUserBlock).toContain('border-radius: 999px');
  });

  it('keeps sidebar labels mounted and animates menu item collapse through CSS', () => {
    expect(greenhouseCss).toContain('--lm-shell-menu-label-transition: 260ms cubic-bezier(0.4, 0, 0.2, 1);');

    const itemBlock = getCssBlock(
      greenhouseCss,
      /\.lm-app-shell \.sidebar-item\s*\{([\s\S]*?)\n\}/,
    );
    expect(itemBlock).toContain('justify-content: flex-start');
    expect(itemBlock).toContain('overflow: hidden');
    expect(itemBlock).toContain('padding var(--lm-shell-sidebar-transition)');

    const iconBlock = getCssBlock(
      greenhouseCss,
      /\.lm-app-shell \.sidebar-item__icon\s*\{([\s\S]*?)\n\}/,
    );
    expect(iconBlock).toContain('flex: 0 0 24px');
    expect(iconBlock).toContain('transform var(--lm-shell-sidebar-transition)');

    const labelBlock = getCssBlock(
      greenhouseCss,
      /\.lm-app-shell \.sidebar-item__label\s*\{([\s\S]*?)\n\}/,
    );
    expect(labelBlock).toContain('max-width: 168px');
    expect(labelBlock).toContain('opacity: 1');
    expect(labelBlock).toContain('max-width var(--lm-shell-sidebar-transition)');
    expect(labelBlock).toContain('opacity var(--lm-shell-menu-label-transition)');

    const collapsedLabelBlock = getCssBlock(
      greenhouseCss,
      /\.lm-app-shell \.sidebar-item--collapsed \.sidebar-item__label\s*\{([\s\S]*?)\n\}/,
    );
    expect(collapsedLabelBlock).toContain('max-width: 0');
    expect(collapsedLabelBlock).toContain('opacity: 0');
    expect(collapsedLabelBlock).toContain('margin-left: 0');
    expect(collapsedLabelBlock).toContain('transform: translateX(-8px)');

    const collapsedItemBlock = getCssBlock(
      greenhouseCss,
      /\.lm-app-shell \.sidebar-item--collapsed\s*\{([\s\S]*?)\n\}/,
    );
    expect(collapsedItemBlock).toContain('padding: 12px 20px');
  });

  it('keeps every page full-bleed scenic without any shared greenhouse background', async () => {
    render(<App />);

    await screen.findByTestId('daily-summary-page');
    await expectScenicShell();
    expect(screen.getByTestId('lm-page-viewport')).toHaveClass('lm-page-viewport--scenic');
    expect(screen.getByTestId('lm-page-viewport')).not.toHaveClass('lm-page-viewport--shared-greenhouse');
    expect(screen.queryByTestId('lm-shared-greenhouse-background')).not.toBeInTheDocument();
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-page-key', '1');
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-transition-phase', 'idle');

    await waitFor(() => {
      expect(screen.getByTestId('sidebar-nav-7')).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId('sidebar-nav-7'));
    });
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-page-key', '7');
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-transition-phase', 'idle');
    expect(await screen.findByTestId('calendar-page')).toBeInTheDocument();
    expect(screen.queryByTestId('lm-shared-greenhouse-background')).not.toBeInTheDocument();
    expect(screen.getByTestId('lm-page-viewport')).toHaveClass('lm-page-viewport--scenic');
    expect(screen.getByTestId('lm-page-viewport')).not.toHaveClass('lm-page-viewport--shared-greenhouse');

    await act(async () => {
      fireEvent.click(screen.getByTestId('sidebar-nav-2'));
    });
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-page-key', '2');
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-transition-phase', 'idle');
    expect(await screen.findByTestId('task-manager-page')).toBeInTheDocument();
    expect(screen.queryByTestId('lm-shared-greenhouse-background')).not.toBeInTheDocument();
    expect(screen.getByTestId('lm-page-viewport')).toHaveClass('lm-page-viewport--scenic');
    expect(screen.getByTestId('lm-page-viewport')).not.toHaveClass('lm-page-viewport--shared-greenhouse');

    await act(async () => {
      fireEvent.click(screen.getByTestId('sidebar-nav-3'));
    });
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-page-key', '3');
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-transition-phase', 'idle');
    expect(screen.queryByTestId('lm-shared-greenhouse-background')).not.toBeInTheDocument();

    await advanceSharedGreenhouseTransition();

    await waitFor(() => {
      expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-page-key', '3');
    });
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-transition-phase', 'idle');
    expect(await screen.findByTestId('focus-page')).toBeInTheDocument();
    expect(screen.queryByTestId('lm-shared-greenhouse-background')).not.toBeInTheDocument();
    expect(screen.getByTestId('lm-page-viewport')).not.toHaveClass('lm-page-viewport--shared-greenhouse');
    expect(screen.getByTestId('lm-page-viewport')).toHaveClass('lm-page-viewport--scenic');

    await act(async () => {
      fireEvent.click(screen.getByTestId('sidebar-nav-4'));
    });
    // 统计页已纸面化：直接切换，不走共享温室的退出 / 进入序列。
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-page-key', '4');
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-transition-phase', 'idle');
    expect(await screen.findByTestId('statistics-page')).toBeInTheDocument();
    expect(screen.queryByTestId('lm-shared-greenhouse-background')).not.toBeInTheDocument();
    expect(screen.getByTestId('lm-page-viewport')).toHaveClass('lm-page-viewport--scenic');
    expect(screen.getByTestId('lm-page-viewport')).not.toHaveClass('lm-page-viewport--shared-greenhouse');

    await act(async () => {
      fireEvent.click(screen.getByTestId('sidebar-nav-8'));
    });
    // 健康页已纸面化，从纸面统计页进入同样直接切换。
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-page-key', '8');
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-transition-phase', 'idle');
    expect(await screen.findByTestId('health-record-figma-scene')).toBeInTheDocument();
    expect(screen.queryByTestId('lm-shared-greenhouse-background')).not.toBeInTheDocument();
    expect(screen.getByTestId('lm-page-viewport')).toHaveClass('lm-page-viewport--scenic');
    expect(screen.getByTestId('lm-page-viewport')).not.toHaveClass('lm-page-viewport--shared-greenhouse');

    await act(async () => {
      fireEvent.click(screen.getByTestId('sidebar-nav-9'));
    });
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-page-key', '9');
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-transition-phase', 'idle');
    expect(screen.queryByTestId('lm-shared-greenhouse-background')).not.toBeInTheDocument();
    expect(await screen.findByTestId('notes-page')).toHaveTextContent('Notes');
    expect(screen.getByTestId('lm-page-viewport')).toHaveClass('lm-page-viewport--scenic');
    expect(screen.getByTestId('lm-page-viewport')).not.toHaveClass('lm-page-viewport--shared-greenhouse');

    await act(async () => {
      fireEvent.click(screen.getByTestId('sidebar-nav-12'));
    });
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-page-key', '12');
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-transition-phase', 'idle');
    expect(await screen.findByTestId('project-companion-page')).toBeInTheDocument();
    expect(screen.queryByTestId('lm-shared-greenhouse-background')).not.toBeInTheDocument();
    expect(screen.getByTestId('lm-page-viewport')).toHaveClass('lm-page-viewport--scenic');
    expect(screen.getByTestId('lm-page-viewport')).not.toHaveClass('lm-page-viewport--shared-greenhouse');
  });

  it('keeps the default DailySummary entry off the React lazy startup path', () => {
    expect(mainSource).toContain("const { default: MainApp } = await import('./App.tsx')");
    expect(mainSource).not.toContain("const MainApp = lazy(() => import('./App.tsx'))");
    expect(appSource).toContain("import DailySummary from './pages/DailySummary'");
    expect(appSource).not.toContain("const DailySummary = React.lazy(() => import('./pages/DailySummary'))");
    expect(appSource).toContain("const loadTaskManagerPage = () => import('./pages/TaskManager')");
    expect(appSource).toContain("const loadFocusTimerPage = () => import('./pages/FocusTimer')");
    expect(appSource).toContain("const loadStatisticsPage = () => import('./pages/Statistics')");
    expect(appSource).toContain("const loadNotesPage = () => import('./pages/Notes')");
    expect(appSource).toContain("const loadProjectCompanionPage = () => import('./pages/ProjectCompanion')");
    expect(appSource).toContain("visualPage === 'project-companion-habits' || visualPage === 'project-companion-countdowns'");
    expect(appSource).toContain("if (visualPage === 'project-companion-habits') return 'habits';");
    expect(appSource).toContain("if (visualPage === 'project-companion-countdowns') return 'countdowns';");
    expect(appSource).toContain("const SCENIC_PAGE_KEYS = new Set(['1', '2', '3', '4', '7', '8', '9', '10', '11', '12'])");
    // AI 助手页（key '11'）保留 scenic 满屏工作台处理，但不再使用共享温室背景。
    expect(appSource).toContain('const SHARED_GREENHOUSE_BACKGROUND_PAGE_KEYS = new Set<string>();');
    expect(appSource).toContain('scheduleStartupPreload(loadPage, {');
    expect(appSource).toContain("priority: 'background',");
    expect(appSource).toContain('delayMs: index * 120,');
    expect(appSource).toContain('concurrency: 2,');
    expect(appSource).not.toContain('void loadTaskManagerPage();');
    expect(appSource).not.toContain('void loadFocusTimerPage();');
    expect(appSource).not.toContain('void loadProjectCompanionPage();');
  });

  it('does not render a centered page spinner when switching shared greenhouse pages', async () => {
    render(<App />);

    await screen.findByTestId('daily-summary-page');
    expect(screen.queryByTestId('page-loading-state')).not.toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByTestId('sidebar-nav-7')).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId('sidebar-nav-7'));
    });
    expect(screen.queryByTestId('page-loading-state')).not.toBeInTheDocument();

    await advanceSharedGreenhouseTransition();

    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-page-key', '7');
    expect(screen.queryByTestId('page-loading-state')).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTestId('sidebar-nav-2'));
    });
    expect(screen.queryByTestId('page-loading-state')).not.toBeInTheDocument();

    await advanceSharedGreenhouseTransition();

    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-page-key', '2');
    expect(screen.queryByTestId('page-loading-state')).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTestId('sidebar-nav-3'));
    });
    expect(screen.queryByTestId('page-loading-state')).not.toBeInTheDocument();

    await advanceSharedGreenhouseTransition();

    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-page-key', '3');
    expect(screen.queryByTestId('page-loading-state')).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTestId('sidebar-nav-4'));
    });
    expect(screen.queryByTestId('page-loading-state')).not.toBeInTheDocument();
    // 统计页纸面化后直接切换，不推进温室过渡计时器。
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-page-key', '4');
    expect(screen.queryByTestId('page-loading-state')).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTestId('sidebar-nav-8'));
    });
    expect(screen.queryByTestId('page-loading-state')).not.toBeInTheDocument();
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-page-key', '8');
    expect(screen.queryByTestId('page-loading-state')).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTestId('sidebar-nav-9'));
    });
    expect(screen.queryByTestId('page-loading-state')).not.toBeInTheDocument();

    await advanceSharedGreenhouseTransition();

    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-page-key', '9');
    expect(screen.queryByTestId('page-loading-state')).not.toBeInTheDocument();
  });

  it('anchors the shared greenhouse background inside the page viewport', () => {
    const viewportBlock = getCssBlock(
      appCss,
      /\.lm-page-viewport--shared-greenhouse\s*\{([\s\S]*?)\n\}/,
    );

    expect(viewportBlock).toContain('position: relative');
    expect(viewportBlock).toContain('isolation: isolate');

    const backgroundBlock = getCssBlock(
      appCss,
      /\.lm-shared-greenhouse-background\s*\{([\s\S]*?)\n\}/,
    );

    expect(backgroundBlock).toContain('position: absolute');
    expect(backgroundBlock).toContain('background-position: center bottom');

    const sharedTransitionBlock = getCssBlock(
      appCss,
      /\.lm-page-transition-layer--shared-greenhouse\s*\{([\s\S]*?)\n\}/,
    );

    expect(sharedTransitionBlock).toContain('animation: none');

    const sharedExitBlock = getCssBlock(
      appCss,
      /\.lm-page-transition-layer--shared-greenhouse-exiting\s*\{([\s\S]*?)\n\}/,
    );
    expect(sharedExitBlock).toContain('lm-page-content-fade-out 900ms');

    const sharedEnterBlock = getCssBlock(
      appCss,
      /\.lm-page-transition-layer--shared-greenhouse-entering\s*\{([\s\S]*?)\n\}/,
    );
    expect(sharedEnterBlock).toContain('lm-shared-greenhouse-page-enter 1800ms');
    expect(sharedEnterBlock).toContain('cubic-bezier(0.28, 0, 0.18, 1)');

    const sharedEnterKeyframes = getCssSection(
      appCss,
      '@keyframes lm-shared-greenhouse-page-enter',
      '@keyframes lm-page-content-fade-out',
    );
    expect(sharedEnterKeyframes).toContain('from');
    expect(sharedEnterKeyframes).toContain('to');
    expect(sharedEnterKeyframes).not.toContain('32%');
    expect(sharedEnterKeyframes).not.toContain('68%');

    const defaultEnterKeyframes = getCssSection(
      appCss,
      '@keyframes lm-page-content-fade-in',
      '@keyframes lm-shared-greenhouse-page-enter',
    );
    expect(defaultEnterKeyframes).toContain('translate3d(36px, 0, 0)');
    expect(defaultEnterKeyframes).toContain('translate3d(0, 0, 0)');
    expect(defaultEnterKeyframes).not.toContain('translate3d(18px, 14px, 0)');
    expect(defaultEnterKeyframes).not.toContain('scale(');

    expect(sharedEnterKeyframes).toContain('translate3d(48px, 0, 0)');
    expect(sharedEnterKeyframes).toContain('translate3d(0, 0, 0)');
    expect(sharedEnterKeyframes).not.toContain('translate3d(26px, 18px, 0)');
    expect(sharedEnterKeyframes).not.toContain('scale(');

    const sharedExitKeyframes = getCssSection(
      appCss,
      '@keyframes lm-page-content-fade-out',
      '@media (prefers-reduced-motion: reduce)',
    );
    expect(sharedExitKeyframes).toContain('translate3d(-36px, 0, 0)');
    expect(sharedExitKeyframes).not.toContain('translate3d(-16px, -10px, 0)');
    expect(sharedExitKeyframes).not.toContain('scale(');
  });

  it('initializes dev visual Focus preview from query params without a shared greenhouse background', async () => {
    window.history.pushState({}, '', '/?lmVisualPage=focus');
    render(<App />);

    expect(await screen.findByTestId('focus-page')).toBeInTheDocument();
    await expectScenicShell();
    expect(screen.getByTestId('lm-page-viewport')).toHaveClass('lm-page-viewport--scenic');
    expect(screen.getByTestId('lm-page-viewport')).not.toHaveClass('lm-page-viewport--shared-greenhouse');
    expect(screen.queryByTestId('lm-shared-greenhouse-background')).not.toBeInTheDocument();
  });

  it('hides the app header and keeps zero content margin when FocusTimer enters fullscreen', async () => {
    render(<App />);

    fireEvent.click(await screen.findByTestId('sidebar-nav-3'));
    await advanceSharedGreenhouseTransition();
    await screen.findByTestId('focus-page');
    fireEvent.click(screen.getByTestId('mock-enter-focus-fullscreen'));

    await waitFor(() => {
      expect(screen.queryByText('TitlebarDate')).not.toBeInTheDocument();
    });

    expect(screen.queryByTestId('lm-app-chrome')).not.toBeInTheDocument();
    expect(screen.getByTestId('lm-content-surface')).toHaveClass('lm-content-surface--fullscreen');
    expect(screen.getByTestId('lm-app-content')).toHaveStyle({ margin: '0px' });
    expect(screen.getByTestId('lm-page-viewport')).toHaveStyle({
      paddingRight: '0px',
      paddingTop: '0px',
      paddingBottom: '0px',
    });
  });

  it('renders the AI workbench as a full-bleed page without viewport padding', async () => {
    render(<App />);

    fireEvent.click(await screen.findByTestId('sidebar-nav-11'));
    // AI 页仍按 scenic 满屏处理；等待页面挂载与过渡层完成。
    await advanceSharedGreenhouseTransition();
    await screen.findByText('AIAssistant');

    const content = screen.getByTestId('lm-app-content');
    const viewport = screen.getByTestId('lm-page-viewport');

    // AI 助手工作台（key '11'）按满屏页面处理：无滚动 padding，页面自管布局。
    expect(content).toHaveClass('lm-app-content--scenic');
    expect(screen.getByTestId('lm-content-surface')).toHaveClass('lm-content-surface--scenic');
    expect(viewport).toHaveClass('lm-page-viewport--scenic');
    expect(content).toHaveStyle({ margin: '0px' });
    expect(viewport).toHaveStyle({
      paddingRight: '0px',
      paddingTop: '0px',
      paddingBottom: '0px',
    });
    expect(viewport).toHaveStyle({ overflowY: 'hidden' });
  });

  it('initializes dev visual preview pages from query params', async () => {
    window.history.pushState({}, '', '/?lmVisualPage=calendar');
    render(<App />);
    expect(await screen.findByTestId('calendar-page')).toHaveAttribute('data-viewed-date', '2026-05-10');
    await expectScenicShell();
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-transition-phase', 'idle');
    expect(screen.getByTestId('lm-page-viewport')).toHaveClass('lm-page-viewport--scenic');
    expect(screen.getByTestId('lm-page-viewport')).not.toHaveClass('lm-page-viewport--shared-greenhouse');
    expect(screen.queryByTestId('lm-shared-greenhouse-background')).not.toBeInTheDocument();
  });

  it('initializes dev visual TaskManager preview from query params', async () => {
    window.history.pushState({}, '', '/?lmVisualPage=task-manager');
    render(<App />);

    expect(await screen.findByTestId('task-manager-page')).toBeInTheDocument();
    await expectScenicShell();
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-transition-phase', 'idle');
    expect(screen.getByTestId('lm-page-viewport')).toHaveClass('lm-page-viewport--scenic');
    expect(screen.getByTestId('lm-page-viewport')).not.toHaveClass('lm-page-viewport--shared-greenhouse');
    expect(screen.queryByTestId('lm-shared-greenhouse-background')).not.toBeInTheDocument();
  });

  it('initializes dev visual Notes preview as a paper scenic page', async () => {
    window.history.pushState({}, '', '/?lmVisualPage=notes');
    render(<App />);

    expect(await screen.findByTestId('notes-page')).toHaveTextContent('Notes');
    await expectScenicShell();
    expect(screen.getByTestId('lm-page-viewport')).toHaveClass('lm-page-viewport--scenic');
    expect(screen.getByTestId('lm-page-viewport')).not.toHaveClass('lm-page-viewport--shared-greenhouse');
    expect(screen.queryByTestId('lm-shared-greenhouse-background')).not.toBeInTheDocument();
  });

  it('initializes dev visual Statistics preview with the paper surface', async () => {
    window.history.pushState({}, '', '/?lmVisualPage=statistics');
    render(<App />);

    expect(await screen.findByTestId('statistics-page')).toBeInTheDocument();
    await expectScenicShell();
    expect(screen.getByTestId('lm-page-viewport')).toHaveClass('lm-page-viewport--scenic');
    expect(screen.getByTestId('lm-page-viewport')).not.toHaveClass('lm-page-viewport--shared-greenhouse');
    expect(screen.queryByTestId('lm-shared-greenhouse-background')).not.toBeInTheDocument();
  });

  it('initializes dev visual HealthRecord sleep preview with the paper scene', async () => {
    window.history.pushState({}, '', '/?lmVisualPage=health-sleep');
    render(<App />);

    const scene = await screen.findByTestId('health-record-figma-scene');
    expect(scene).toHaveAttribute('data-active-section', 'sleep');
    expect(scene).toHaveAttribute('data-selected-date', '2026-05-10');
    await expectScenicShell();
    expect(screen.getByTestId('lm-page-viewport')).toHaveClass('lm-page-viewport--scenic');
    expect(screen.getByTestId('lm-page-viewport')).not.toHaveClass('lm-page-viewport--shared-greenhouse');
    expect(screen.queryByTestId('lm-shared-greenhouse-background')).not.toBeInTheDocument();
  });

  it('initializes dev visual HealthRecord diet preview with the paper scene', async () => {
    window.history.pushState({}, '', '/?lmVisualPage=health-diet');
    render(<App />);

    const scene = await screen.findByTestId('health-record-figma-scene');
    expect(scene).toHaveAttribute('data-active-section', 'diet');
    expect(scene).toHaveAttribute('data-selected-date', '2026-05-10');
    await expectScenicShell();
    expect(screen.getByTestId('lm-page-viewport')).toHaveClass('lm-page-viewport--scenic');
    expect(screen.getByTestId('lm-page-viewport')).not.toHaveClass('lm-page-viewport--shared-greenhouse');
    expect(screen.queryByTestId('lm-shared-greenhouse-background')).not.toBeInTheDocument();
  });

  it('initializes dev visual journal mode from query params', async () => {
    window.history.pushState({}, '', '/?lmVisualPage=journals');
    render(<App />);

    await waitFor(() => {
      expect(screen.getByTestId('notes-page')).toHaveTextContent('JournalMode');
    });
    await expectScenicShell();
    expect(screen.getByTestId('lm-page-viewport')).toHaveClass('lm-page-viewport--scenic');
    expect(screen.getByTestId('lm-page-viewport')).not.toHaveClass('lm-page-viewport--shared-greenhouse');
    expect(screen.queryByTestId('lm-shared-greenhouse-background')).not.toBeInTheDocument();
  });

  it('initializes dev visual daily summary export preview and supports ultra-long fixtures', async () => {
    window.history.pushState({}, '', '/?lmVisualPreview=daily-summary-export&long=2');
    render(<App />);

    const preview = await screen.findByTestId('daily-summary-export-preview');
    expect(preview).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId('daily-summary-export-preview-node')).toHaveAttribute('data-journal-length', '72');
    });
  });

  it('cleans up the zoom-change listener so zoom toast handlers do not accumulate', () => {
    const disposeZoomChanged = vi.fn();
    const disposeMaximizedChanged = vi.fn();
    const onZoomChanged = vi.fn(() => disposeZoomChanged);
    const onMaximizedChange = vi.fn(() => disposeMaximizedChanged);
    setupElectronApiWithOverrides({
      onZoomChanged,
      onMaximizedChange,
    });

    const { unmount } = render(<App />);
    unmount();

    expect(onZoomChanged).toHaveBeenCalledTimes(1);
    expect(disposeZoomChanged).toHaveBeenCalledTimes(1);
    expect(disposeMaximizedChanged).toHaveBeenCalledTimes(1);
  });
});
