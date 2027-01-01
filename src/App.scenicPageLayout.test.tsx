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
const motionCss = nodeFs.readFileSync('src/styles/motion.css', 'utf8');
const paperCss = nodeFs.readFileSync('src/styles/paper.css', 'utf8');
const overlaysCss = nodeFs.readFileSync('src/styles/paper-overlays.css', 'utf8');
const shellCss = nodeFs.readFileSync('src/styles/shell.css', 'utf8');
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

describe('App full-bleed page layout', () => {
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

    const navigateAndVerify = async (key: string, pageTestId: string) => {
      await waitFor(() => {
        fireEvent.click(screen.getByTestId(`sidebar-nav-${key}`));
        expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-page-key', key);
      });
      await screen.findByTestId(pageTestId);
      await expectScenicShell();
    };

    await navigateAndVerify('2', 'task-manager-page');
    await navigateAndVerify('3', 'focus-page');
    await navigateAndVerify('4', 'statistics-page');
    await navigateAndVerify('7', 'calendar-page');
    await navigateAndVerify('8', 'health-record-figma-scene');
    await navigateAndVerify('9', 'notes-page');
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

  it('uses L-shaped unified shell, 38px full-width titlebar, and 12px rounded independent content surface', () => {
    expect(paperCss).toContain('--lm-sidebar-bg: color-mix(in srgb, var(--lm-paper-accent) 4%, var(--lm-paper-surface-subtle));');
    expect(paperCss).toContain('--lm-sidebar-bg: color-mix(in srgb, var(--lm-paper-accent) 2.5%, #121110);');
    expect(paperCss).toContain('--lm-win-controls-inset: 20px;');
    expect(appCss).toContain('background-color: var(--lm-sidebar-bg);');
    expect(overlaysCss).toContain('background-color: var(--lm-sidebar-bg) !important;');

    expect(shellCss).toContain('@property --lm-sidebar-width');
    expect(shellCss).toContain("syntax: '<length>'");
    expect(shellCss).toContain('initial-value: 232px;');
    expect(shellCss).toContain('--lm-shell-titlebar-height: 38px;');
    expect(shellCss).toContain('--lm-shell-inset: 8px;');
    expect(shellCss).toContain('--lm-stage-radius: 12px;');
    expect(shellCss).toContain('--lm-shell-sidebar-transition:');
    expect(shellCss).toContain('transition: --lm-sidebar-width var(--lm-shell-sidebar-transition)');
    expect(shellCss).toMatch(/\.lm-app-shell--sidebar-expanded\s*\{\s*--lm-sidebar-width:\s*232px;\s*\}/);
    expect(shellCss).toMatch(/\.lm-app-shell--sidebar-collapsed\s*\{\s*--lm-sidebar-width:\s*74px;\s*\}/);

    const shellBlock = getCssBlock(
      shellCss,
      /\.lm-app-shell\s*\{([\s\S]*?)\n\}/,
    );
    expect(shellBlock).toContain('background: var(--lm-sidebar-bg);');

    const sidebarBlock = getCssBlock(
      shellCss,
      /\.lm-app-sidebar\.ant-layout-sider\s*\{([\s\S]*?)\n\}/,
    );
    expect(sidebarBlock).toContain('top: var(--lm-shell-titlebar-height, 38px)');
    expect(sidebarBlock).toContain('width: var(--lm-sidebar-width, 232px) !important');
    expect(sidebarBlock).toContain('min-width: var(--lm-sidebar-width, 232px) !important');
    expect(sidebarBlock).toContain('max-width: var(--lm-sidebar-width, 232px) !important');
    expect(sidebarBlock).toContain('transition: none !important');
    expect(sidebarBlock).toContain('background: var(--lm-sidebar-bg) !important');
    expect(sidebarBlock).toContain('border-right: 0 !important');
    expect(sidebarBlock).toContain('padding: 6px 12px 14px');
    expect(shellCss).not.toContain('.lm-app-shell--sidebar-expanded .lm-app-sidebar.ant-layout-sider');
    expect(shellCss).not.toContain('.lm-app-shell--sidebar-collapsed .lm-app-sidebar.ant-layout-sider');

    const surfaceBlock = getCssBlock(
      shellCss,
      /\.lm-content-surface\s*\{([\s\S]*?)\n\}/,
    );
    expect(surfaceBlock).toContain('top: var(--lm-shell-titlebar-height, 38px);');
    expect(surfaceBlock).toContain('right: var(--lm-shell-inset, 8px);');
    expect(surfaceBlock).toContain('bottom: var(--lm-shell-inset, 8px);');
    expect(surfaceBlock).toContain('left: var(--lm-sidebar-width, 232px)');
    expect(surfaceBlock).toContain('border: 1px solid var(--lm-paper-line)');
    expect(surfaceBlock).toContain('border-radius: var(--lm-stage-radius, 12px)');
    expect(surfaceBlock).toContain('box-shadow: var(--lm-paper-shadow-card)');
    expect(surfaceBlock).toContain('overflow: hidden');
    expect(shellCss).not.toContain('.lm-content-surface::before');
    expect(shellCss).not.toContain('.lm-content-surface::after');
    expect(shellCss).not.toContain('.lm-window-drag-band');

    // 负向守卫：确认已删除的温室共享背景 CSS 与废弃 .week-view-* 温室样式不再出现在 shell.css 中。
    expect(appCss).not.toContain('shared-greenhouse');
    expect(shellCss).not.toContain('shared-greenhouse');
    expect(shellCss).not.toContain('.week-view-');
    expect(shellCss).not.toContain('backdrop-filter');
    expect(shellCss).not.toContain('radial-gradient');
  });

  it('mounts full-width 38px L-chrome titlebar with brand + collapse toggle and dark-mode window controls', () => {
    const titlebarBlock = getCssBlock(
      shellCss,
      /\.lm-shell-titlebar,\s*\r?\n\.lm-shell-titlebar\.ant-layout-header\s*\{([\s\S]*?)\n\}/,
    );
    expect(titlebarBlock).toContain('position: absolute');
    expect(titlebarBlock).toContain('top: 0');
    expect(titlebarBlock).toContain('left: 0');
    expect(titlebarBlock).toContain('right: 0');
    expect(titlebarBlock).toContain('z-index: 960');
    expect(titlebarBlock).toContain('height: var(--lm-shell-titlebar-height, 38px)');
    expect(titlebarBlock).toContain('background: var(--lm-sidebar-bg) !important');
    expect(titlebarBlock).toContain('-webkit-app-region: drag');
    expect(titlebarBlock).toContain('pointer-events: auto');

    const controlsBlock = getCssBlock(
      shellCss,
      /^\.window-controls\s*\{([\s\S]*?)\n\}/m,
    );
    expect(controlsBlock).toContain('pointer-events: auto');

    const controlBtnBlock = getCssBlock(
      shellCss,
      /\.window-control-btn,\s*\r?\n\.window-control-close\s*\{([\s\S]*?)\n\}/,
    );
    expect(controlBtnBlock).toContain('width: 34px');
    expect(controlBtnBlock).toContain('height: 26px');
    expect(controlBtnBlock).toContain('border-radius: 6px');

    expect(shellCss).toContain("html[data-color-mode='dark'] .window-control-btn img");
    expect(shellCss).not.toContain('.focus-canvas.is-dark-surface .window-control-btn img');
    expect(shellCss).toContain('filter: brightness(0) invert(1)');
    expect(shellCss).not.toMatch(/@media\s*\(max-width:\s*760px\)[\s\S]*?\.lm-shell-titlebar__actions\s*>\s*:first-child[\s\S]*?display:\s*none/);
  });

  it('keeps brand text always visible in titlebar when sidebar collapses and keeps zero horizontal nav icon shift', () => {
    expect(appSource).toContain('lm-sidebar-brand-shell');
    expect(appSource).toContain('data-testid="lm-shell-titlebar-left"');
    expect(appSource).toContain('data-testid="lm-shell-brand"');
    expect(appSource).toContain('data-testid="sidebar-collapse-toggle"');
    expect(appSource).not.toContain('lm-sidebar-logo');
    expect(appSource).not.toMatch(/\{!collapsed && \(\s*<span className="lm-sidebar-brand-text">/);
    expect(appSource).toContain('FigmaIcon');
    expect(appSource).toContain('sidebar-left');
    expect(appSource).not.toContain("{collapsed ? '›' : '‹'}");

    const brandTextBlock = getCssBlock(
      shellCss,
      /\.lm-sidebar-brand-text\s*\{([\s\S]*?)\n\}/,
    );
    expect(brandTextBlock).toContain('font-size: 13.5px');
    expect(brandTextBlock).toContain('font-weight: 600');
    expect(shellCss).not.toContain('.lm-app-shell--sidebar-collapsed .lm-sidebar-brand-text');

    const collapseBtnBlock = getCssBlock(
      shellCss,
      /\.lm-sidebar-collapse-button\s*\{([\s\S]*?)\n\}/,
    );
    expect(collapseBtnBlock).toContain('width: 26px');
    expect(collapseBtnBlock).toContain('height: 26px');
    expect(collapseBtnBlock).toContain('border-radius: 6px');
    expect(collapseBtnBlock).toContain('-webkit-app-region: no-drag');

    const itemBlock = getCssBlock(
      shellCss,
      /\.lm-app-shell \.sidebar-item\s*\{([\s\S]*?)\n\}/,
    );
    expect(itemBlock).toContain('padding: 8px 14px');
    expect(itemBlock).toContain('background: transparent !important');

    const activeItemBlock = getCssBlock(
      shellCss,
      /\.lm-app-shell \.sidebar-item\.active\s*\{([\s\S]*?)\n\}/,
    );
    expect(activeItemBlock).toContain('background: color-mix(in srgb, var(--lm-paper-accent) 10%, var(--lm-paper-surface)) !important');
    expect(activeItemBlock).toContain('box-shadow: none !important');

    const iconBlock = getCssBlock(
      shellCss,
      /\.lm-app-shell \.sidebar-item__icon\s*\{([\s\S]*?)\n\}/,
    );
    expect(iconBlock).toContain('flex: 0 0 20px');

    const labelBlock = getCssBlock(
      shellCss,
      /\.lm-app-shell \.sidebar-item__label\s*\{([\s\S]*?)\n\}/,
    );
    expect(labelBlock).toContain('max-width: 150px');
    expect(labelBlock).toContain('opacity: 1');

    const collapsedLabelBlock = getCssBlock(
      shellCss,
      /\.lm-app-shell \.sidebar-item--collapsed \.sidebar-item__label,\s*\r?\n\.lm-app-shell--sidebar-collapsed \.sidebar-item__label\s*\{([\s\S]*?)\n\}/,
    );
    expect(collapsedLabelBlock).toContain('max-width: 0');
    expect(collapsedLabelBlock).toContain('opacity: 0');
    expect(collapsedLabelBlock).toContain('margin-left: 0');
  });

  it('keeps ungrouped sidebar footer cleanly styled without top borders and supports collapsed stack', () => {
    const footerBlock = getCssBlock(
      shellCss,
      /\.lm-sidebar-footer\s*\{([\s\S]*?)\n\}/,
    );
    expect(footerBlock).toContain('border-top: 0');

    expect(shellCss).toContain('.lm-sidebar-color-mode-button');
    expect(shellCss).toContain('.lm-sidebar-collapse-button');
    expect(shellCss).toContain('.lm-app-shell--sidebar-collapsed .lm-sidebar-settings-button');
    expect(shellCss).toContain('.lm-app-shell--sidebar-collapsed .lm-sidebar-footer-actions');
    expect(appSource).not.toMatch(/className="lm-sidebar-user-hitarea"[\s\S]{0,160}flexShrink:\s*0/);
  });

  it('keeps every page full-bleed scenic without any shared background layer', async () => {
    render(<App />);

    await screen.findByTestId('daily-summary-page');
    await expectScenicShell();
    expect(screen.getByTestId('lm-page-viewport')).toHaveClass('lm-page-viewport--scenic');
    // 负向守卫：确认已删除的温室共享背景元素不再出现。
    expect(screen.queryByTestId('lm-shared-greenhouse-background')).not.toBeInTheDocument();
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-page-key', '1');

    await waitFor(() => {
      expect(screen.getByTestId('sidebar-nav-7')).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId('sidebar-nav-7'));
    });
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-page-key', '7');
    expect(await screen.findByTestId('calendar-page')).toBeInTheDocument();
    expect(screen.getByTestId('lm-page-viewport')).toHaveClass('lm-page-viewport--scenic');

    await act(async () => {
      fireEvent.click(screen.getByTestId('sidebar-nav-2'));
    });
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-page-key', '2');
    expect(await screen.findByTestId('task-manager-page')).toBeInTheDocument();
    expect(screen.getByTestId('lm-page-viewport')).toHaveClass('lm-page-viewport--scenic');

    await act(async () => {
      fireEvent.click(screen.getByTestId('sidebar-nav-3'));
    });
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-page-key', '3');
    await waitFor(() => {
      expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-page-key', '3');
    });
    expect(await screen.findByTestId('focus-page')).toBeInTheDocument();
    expect(screen.getByTestId('lm-page-viewport')).toHaveClass('lm-page-viewport--scenic');

    await act(async () => {
      fireEvent.click(screen.getByTestId('sidebar-nav-4'));
    });
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-page-key', '4');
    expect(await screen.findByTestId('statistics-page')).toBeInTheDocument();
    expect(screen.getByTestId('lm-page-viewport')).toHaveClass('lm-page-viewport--scenic');

    await act(async () => {
      fireEvent.click(screen.getByTestId('sidebar-nav-8'));
    });
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-page-key', '8');
    expect(await screen.findByTestId('health-record-figma-scene')).toBeInTheDocument();
    expect(screen.getByTestId('lm-page-viewport')).toHaveClass('lm-page-viewport--scenic');

    await act(async () => {
      fireEvent.click(screen.getByTestId('sidebar-nav-9'));
    });
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-page-key', '9');
    expect(await screen.findByTestId('notes-page')).toHaveTextContent('Notes');
    expect(screen.getByTestId('lm-page-viewport')).toHaveClass('lm-page-viewport--scenic');

    await act(async () => {
      fireEvent.click(screen.getByTestId('sidebar-nav-12'));
    });
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-page-key', '12');
    expect(await screen.findByTestId('project-companion-page')).toBeInTheDocument();
    expect(screen.getByTestId('lm-page-viewport')).toHaveClass('lm-page-viewport--scenic');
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
    expect(appSource).toContain("const FULL_BLEED_PAGE_KEYS = new Set(['1', '2', '3', '4', '7', '8', '9', '10', '11', '12'])");
    expect(appSource).not.toContain('isPageScrollPage');
    expect(appSource).not.toContain('const initialItems');
    // AI 助手页（key '11'）保留满屏工作台处理；共享温室背景集合已拆除。
    expect(appSource).not.toContain('SHARED_GREENHOUSE_BACKGROUND_PAGE_KEYS');
    expect(appSource).toContain('scheduleStartupPreload(loadPage, {');
    expect(appSource).toContain("priority: 'background',");
    expect(appSource).toContain('delayMs: 1500 + index * 500,');
    expect(appSource).toContain('concurrency: 1,');
    expect(appSource).not.toContain('void loadTaskManagerPage();');
    expect(appSource).not.toContain('void loadFocusTimerPage();');
    expect(appSource).not.toContain('void loadProjectCompanionPage();');
  });

  it('does not render a centered page spinner when switching lazy pages', async () => {
    render(<App />);

    await screen.findByTestId('daily-summary-page');
    expect(screen.queryByTestId('page-loading-state')).not.toBeInTheDocument();
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-transition-direction', 'neutral');
    expect(screen.getByTestId('lm-page-transition-layer')).not.toHaveAttribute('data-transition-phase');

    await waitFor(() => {
      expect(screen.getByTestId('sidebar-nav-7')).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId('sidebar-nav-7'));
    });
    expect(screen.queryByTestId('page-loading-state')).not.toBeInTheDocument();
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-page-key', '7');
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-transition-direction', 'forward');
    expect(screen.getByTestId('lm-page-transition-layer')).not.toHaveAttribute('data-transition-phase');
    expect(screen.queryByTestId('page-loading-state')).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTestId('sidebar-nav-2'));
    });
    expect(screen.queryByTestId('page-loading-state')).not.toBeInTheDocument();
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-page-key', '2');
    expect(screen.queryByTestId('page-loading-state')).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTestId('sidebar-nav-3'));
    });
    expect(screen.queryByTestId('page-loading-state')).not.toBeInTheDocument();
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-page-key', '3');
    expect(screen.queryByTestId('page-loading-state')).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTestId('sidebar-nav-4'));
    });
    expect(screen.queryByTestId('page-loading-state')).not.toBeInTheDocument();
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
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-page-key', '9');
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-transition-direction', 'backward');
    expect(screen.queryByTestId('page-loading-state')).not.toBeInTheDocument();
  });

  it('keeps the directional spring page transition and leaves no shared greenhouse CSS behind', () => {
    expect(appCss).toContain("@import './styles/motion.css';");

    const transitionLayerBlock = getCssBlock(
      motionCss,
      /\.lm-page-transition-layer\s*\{([\s\S]*?)\n\}/,
    );
    expect(transitionLayerBlock).toContain('lm-page-fade-fast');
    expect(transitionLayerBlock).toContain('lm-page-spring-neutral');

    const forwardKeyframes = getCssSection(
      motionCss,
      '@keyframes lm-page-spring-forward',
      '@keyframes lm-page-spring-backward',
    );
    expect(forwardKeyframes).toContain('translate3d(0, 16px, 0) scale(0.986)');
    expect(forwardKeyframes).toContain('translate3d(0, 0, 0) scale(1)');
    expect(paperCss).toContain('--lm-spring-page: linear(');
    expect(motionCss).toContain(".lm-page-transition-layer[data-transition-direction='forward']");
    expect(motionCss).toContain(".lm-page-transition-layer[data-transition-direction='backward']");
    expect(motionCss).toContain('@keyframes lm-page-spring-backward');
    expect(motionCss).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)/);

    // 负向守卫：确认已删除的温室共享背景 CSS 不再出现。
    expect(appCss).not.toContain('lm-shared-greenhouse-background');
    expect(appCss).not.toContain('lm-page-viewport--shared-greenhouse');
    expect(appCss).not.toContain('lm-page-transition-layer--shared-greenhouse');
    expect(appCss).not.toContain('lm-shared-greenhouse-page-enter');
    expect(appCss).not.toContain('lm-page-content-fade-out');
    expect(shellCss).not.toContain('shared-greenhouse');
  });

  it('locks the home page viewport to internal card scrolling and keeps other pages full-bleed', async () => {
    render(<App />);

    await screen.findByTestId('daily-summary-page');
    expect(screen.getByTestId('lm-page-viewport')).not.toHaveClass('lm-page-viewport--page-scroll');
    expect(screen.getByTestId('lm-page-transition-layer')).not.toHaveClass('lm-page-transition-layer--page-scroll');
    expect(screen.getByTestId('lm-page-viewport')).toHaveStyle({ overflowY: 'hidden' });

    // 侧边栏挂载后会由静态列表整体替换为可拖拽列表（两套按钮 testid 相同、DOM 整树替换）。
    // 全量并发负载下，点击可能落在已被替换掉的旧节点上而被 React 事件系统丢弃，导航静默失败。
    // 这里先等替换落定再点击活节点，并以 data-page-key 确认导航被接受，未接受则补点一次。
    await waitForSidebarMenuToSettle();
    fireEvent.click(await screen.findByTestId('sidebar-nav-4'));
    try {
      await waitFor(() => {
        expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-page-key', '4');
      }, { timeout: 5000 });
    } catch {
      fireEvent.click(await screen.findByTestId('sidebar-nav-4'));
      await waitFor(() => {
        expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-page-key', '4');
      }, { timeout: 10000 });
    }
    // Statistics 页是 React.lazy 懒加载：全量并发跑时模块转换可能超过默认 1 秒，这里只放宽等待，不改断言。
    await screen.findByTestId('statistics-page', undefined, { timeout: 15000 });

    expect(screen.getByTestId('lm-page-viewport')).not.toHaveClass('lm-page-viewport--page-scroll');
    expect(screen.getByTestId('lm-page-transition-layer')).not.toHaveClass('lm-page-transition-layer--page-scroll');
    expect(screen.getByTestId('lm-page-viewport')).toHaveStyle({ overflowY: 'hidden' });
  });

  it('initializes dev visual Focus preview from query params as a full-bleed page', async () => {
    window.history.pushState({}, '', '/?lmVisualPage=focus');
    render(<App />);

    expect(await screen.findByTestId('focus-page')).toBeInTheDocument();
    await expectScenicShell();
    expect(screen.getByTestId('lm-page-viewport')).toHaveClass('lm-page-viewport--scenic');
  });

  it('hides the app header and keeps zero content margin when FocusTimer enters fullscreen', async () => {
    render(<App />);

    // 与上方用例同理：先等侧边栏静态列表→可拖拽列表的替换落定，避免点击落在被替换的旧节点上。
    await waitForSidebarMenuToSettle();
    fireEvent.click(await screen.findByTestId('sidebar-nav-3'));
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

    // 同理：先等侧边栏替换落定再点击，避免点击丢失导致导航未发生。
    await waitForSidebarMenuToSettle();
    fireEvent.click(await screen.findByTestId('sidebar-nav-11'));
    // AI 页仍按满屏处理；等待页面挂载完成。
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
    expect(screen.getByTestId('lm-page-viewport')).toHaveClass('lm-page-viewport--scenic');
  });

  it('initializes dev visual TaskManager preview from query params', async () => {
    window.history.pushState({}, '', '/?lmVisualPage=task-manager');
    render(<App />);

    expect(await screen.findByTestId('task-manager-page')).toBeInTheDocument();
    await expectScenicShell();
    expect(screen.getByTestId('lm-page-viewport')).toHaveClass('lm-page-viewport--scenic');
  });

  it('initializes dev visual Notes preview as a paper full-bleed page', async () => {
    window.history.pushState({}, '', '/?lmVisualPage=notes');
    render(<App />);

    expect(await screen.findByTestId('notes-page')).toHaveTextContent('Notes');
    await expectScenicShell();
    expect(screen.getByTestId('lm-page-viewport')).toHaveClass('lm-page-viewport--scenic');
  });

  it('initializes dev visual Statistics preview with the paper surface', async () => {
    window.history.pushState({}, '', '/?lmVisualPage=statistics');
    render(<App />);

    expect(await screen.findByTestId('statistics-page')).toBeInTheDocument();
    await expectScenicShell();
    expect(screen.getByTestId('lm-page-viewport')).toHaveClass('lm-page-viewport--scenic');
  });

  it('initializes dev visual HealthRecord sleep preview with the paper scene', async () => {
    window.history.pushState({}, '', '/?lmVisualPage=health-sleep');
    render(<App />);

    const scene = await screen.findByTestId('health-record-figma-scene');
    expect(scene).toHaveAttribute('data-active-section', 'sleep');
    expect(scene).toHaveAttribute('data-selected-date', '2026-05-10');
    await expectScenicShell();
    expect(screen.getByTestId('lm-page-viewport')).toHaveClass('lm-page-viewport--scenic');
  });

  it('initializes dev visual HealthRecord diet preview with the paper scene', async () => {
    window.history.pushState({}, '', '/?lmVisualPage=health-diet');
    render(<App />);

    const scene = await screen.findByTestId('health-record-figma-scene');
    expect(scene).toHaveAttribute('data-active-section', 'diet');
    expect(scene).toHaveAttribute('data-selected-date', '2026-05-10');
    await expectScenicShell();
    expect(screen.getByTestId('lm-page-viewport')).toHaveClass('lm-page-viewport--scenic');
  });

  it('initializes dev visual journal mode from query params', async () => {
    window.history.pushState({}, '', '/?lmVisualPage=journals');
    render(<App />);

    await waitFor(() => {
      expect(screen.getByTestId('notes-page')).toHaveTextContent('JournalMode');
    });
    await expectScenicShell();
    expect(screen.getByTestId('lm-page-viewport')).toHaveClass('lm-page-viewport--scenic');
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

  it('places AI Assistant first in the default sidebar while still opening DailySummary on cold start', async () => {
    render(<App />);

    await screen.findByTestId('daily-summary-page');
    const navItems = Array.from(document.querySelectorAll('[data-testid^="sidebar-nav-"]'))
      .map((el) => el.getAttribute('data-testid'));

    expect(navItems[0]).toBe('sidebar-nav-11');
    expect(navItems[1]).toBe('sidebar-nav-1');
    expect(screen.getByTestId('lm-page-transition-layer')).toHaveAttribute('data-page-key', '1');

    const { default: ActualSidebarMenuStatic } = await vi.importActual<typeof import('./components/SidebarMenuStatic')>('./components/SidebarMenuStatic');
    const sidebarView = render(
      <ActualSidebarMenuStatic
        items={[
          { key: '11', label: 'AI 助手', icon: <span /> },
          { key: '1', label: '每日总结', icon: <span /> },
        ]}
        currentKey="1"
        collapsed={false}
        onNavigate={() => {}}
      />,
    );
    expect(sidebarView.getAllByTestId('sidebar-nav-11')[1]).toHaveClass('sidebar-item--ai');
    expect(sidebarView.getAllByTestId('sidebar-nav-1')[1]).toHaveClass('active');
  });

  it('migrates untouched legacy sidebar order to AI-first while preserving custom user sidebar orders', async () => {
    localStorage.setItem('sidebarOrder', JSON.stringify(['1', '7', '9', '11', '8', '2', '12', '3', '4']));
    const firstRender = render(<App />);
    await screen.findByTestId('daily-summary-page');

    const migratedNav = Array.from(document.querySelectorAll('[data-testid^="sidebar-nav-"]'))
      .map((el) => el.getAttribute('data-testid'));
    expect(migratedNav[0]).toBe('sidebar-nav-11');
    expect(migratedNav[1]).toBe('sidebar-nav-1');
    expect(localStorage.getItem('sidebarOrderVersion')).toBe('2');
    firstRender.unmount();

    localStorage.removeItem('sidebarOrderVersion');
    localStorage.setItem('sidebarOrder', JSON.stringify(['2', '1', '7', '9', '11', '8', '12', '3', '4']));
    render(<App />);
    await screen.findByTestId('daily-summary-page');

    const customNav = Array.from(document.querySelectorAll('[data-testid^="sidebar-nav-"]'))
      .map((el) => el.getAttribute('data-testid'));
    expect(customNav[0]).toBe('sidebar-nav-2');
    expect(customNav[1]).toBe('sidebar-nav-1');
  });

  it('toggles document color mode via the bottom-left sidebar color mode button', async () => {
    render(<App />);
    await screen.findByTestId('daily-summary-page');

    const toggleButton = screen.getByTestId('sidebar-color-mode-toggle');
    expect(document.documentElement).toHaveAttribute('data-color-mode', 'light');
    expect(toggleButton).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(toggleButton);

    await waitFor(() => {
      expect(document.documentElement).toHaveAttribute('data-color-mode', 'dark');
    });
    expect(toggleButton).toHaveAttribute('aria-pressed', 'true');
  });
});
