import { beforeEach, describe, expect, it, vi } from 'vitest';
import appSource from './App.tsx?raw';
import sidebarMenuDndSource from './components/SidebarMenuDnd.tsx?raw';
import sidebarMenuStaticSource from './components/SidebarMenuStatic.tsx?raw';

const nodeFs = (
  process as unknown as {
    getBuiltinModule: (moduleName: 'fs') => {
      readFileSync: (path: string, encoding: 'utf8') => string;
    };
  }
).getBuiltinModule('fs');
const shellCss = nodeFs.readFileSync('src/styles/shell.css', 'utf8');

vi.mock('./pages/DailySummary', () => ({
  default: () => <div>DailySummary</div>,
}));

vi.mock('./pages/TaskManager', () => ({
  default: () => <div>TaskManager</div>,
}));

vi.mock('./pages/FocusTimer', () => ({
  default: () => <div>FocusTimer</div>,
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
  default: () => <div>Calendar</div>,
}));

vi.mock('./pages/DietRecord', () => ({
  default: () => <div>DietRecord</div>,
}));

vi.mock('./pages/Notes', () => ({
  default: () => <div>Notes</div>,
}));

vi.mock('./pages/ProjectCompanion', () => ({
  default: () => <div>ProjectCompanion</div>,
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

vi.mock('./services/db', () => ({
  DB_UPDATED_EVENT: 'db-updated',
  getDB: vi.fn().mockResolvedValue({
    settings: {
      general: {
        theme: 'sunset',
      },
      interface: {
        showSplashScreen: false,
      },
    },
  }),
}));

vi.mock('@hello-pangea/dnd', () => ({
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

describe('App window controls', () => {
  beforeEach(() => {
    sessionStorage.setItem('splashShown', 'true');
  });

  it('does not hardcode the close button icon color in App', () => {
    expect(appSource).not.toContain("style={{...controlButtonStyle, color: '#047857'}}");
  });

  it('lets the sidebar avatar fallback follow the theme accent color', () => {
    expect(appSource).not.toContain("backgroundColor: '#10B981'");
    expect(appSource).toContain("backgroundColor: 'var(--lm-ds-theme-base)'");
  });

  it('keeps window controls clickable inside the draggable titlebar', () => {
    expect(appSource).toContain('data-testid="lm-shell-titlebar"');
    expect(appSource).toContain('lm-shell-titlebar');
    expect(appSource).toMatch(/className="window-controls"[\s\S]*WebkitAppRegion: 'no-drag'/);
    expect(appSource).toMatch(/className="window-control-btn"[\s\S]*WebkitAppRegion: 'no-drag'/);
    expect(appSource).toMatch(/className="window-control-close"[\s\S]*WebkitAppRegion: 'no-drag'/);
  });

  it('keeps sidebar menu and user entry outside the draggable chrome region', () => {
    expect(appSource).toContain('data-testid="lm-app-sidebar"');
    expect(appSource).toContain('data-testid="lm-sidebar-menu-scroll"');
    expect(appSource).toContain('data-testid="lm-sidebar-user-entry"');
    expect(appSource).toMatch(/className="lm-sidebar-menu-scroll"[\s\S]*WebkitAppRegion: 'no-drag'/);
    expect(appSource).toMatch(/lm-sidebar-user-entry[\s\S]*WebkitAppRegion: 'no-drag'/);
  });

  it('marks static and draggable sidebar items as clickable no-drag targets', () => {
    expect(sidebarMenuStaticSource).toContain("WebkitAppRegion: 'no-drag'");
    expect(sidebarMenuDndSource).toContain("WebkitAppRegion: 'no-drag'");
  });

  it('keeps sidebar item text and drag handle mounted during collapse transitions', () => {
    expect(sidebarMenuStaticSource).toContain('sidebar-item__icon');
    expect(sidebarMenuStaticSource).toContain('sidebar-item__label');
    expect(sidebarMenuStaticSource).toContain("collapsed ? 'sidebar-item--collapsed' : 'sidebar-item--expanded'");
    expect(sidebarMenuStaticSource).not.toContain('{!collapsed && (');

    expect(sidebarMenuDndSource).toContain('sidebar-item__icon');
    expect(sidebarMenuDndSource).toContain('sidebar-item__label');
    expect(sidebarMenuDndSource).toContain('sidebar-item__drag-handle');
    expect(sidebarMenuDndSource).toContain('sidebar-item__drag-handle--visible');
    expect(sidebarMenuDndSource).toContain("collapsed ? 'sidebar-item--collapsed' : 'sidebar-item--expanded'");
    expect(sidebarMenuDndSource).not.toContain('{!collapsed && (');
  });

  it('allows dragging and double-click maximizing from the 38px L-shell titlebar while keeping interactive controls no-drag', () => {
    expect(appSource).toContain('data-testid="lm-shell-brand"');
    expect(appSource).toContain('data-testid="sidebar-collapse-toggle"');
    expect(appSource).not.toContain('data-testid="lm-sidebar-logo"');
    expect(appSource).not.toContain('data-testid="lm-window-drag-band"');
    expect(appSource).toMatch(/className="lm-shell-titlebar lm-app-header"[\s\S]*height:\s*38[\s\S]*pointerEvents:\s*'auto'[\s\S]*WebkitAppRegion:\s*'drag'/);
    expect(appSource).toMatch(/className="lm-shell-titlebar lm-app-header"[\s\S]*onDoubleClick=[\s\S]*handleMaximize\(\)/);
    expect(appSource).toMatch(/className="lm-sidebar-collapse-button"[\s\S]*WebkitAppRegion:\s*'no-drag'/);
    expect(appSource).toMatch(/className="window-controls"[\s\S]*pointerEvents:\s*'auto'/);
  });

  it('mounts shell chrome after content surface with draggable titlebar and no-drag controls', () => {
    const contentSurfaceIndex = appSource.indexOf('data-testid="lm-content-surface"');
    const appChromeIndex = appSource.indexOf('data-testid="lm-app-chrome"');
    const titlebarIndex = appSource.indexOf('data-testid="lm-shell-titlebar"');

    expect(contentSurfaceIndex).toBeGreaterThan(-1);
    expect(appChromeIndex).toBeGreaterThan(contentSurfaceIndex);
    expect(titlebarIndex).toBeGreaterThan(appChromeIndex);

    expect(shellCss).toMatch(/\.lm-shell-titlebar,\s*\r?\n\.lm-shell-titlebar\.ant-layout-header\s*\{[\s\S]*?-webkit-app-region:\s*drag;/);
    expect(shellCss).toMatch(/\.lm-sidebar-collapse-button\s*\{[\s\S]*?-webkit-app-region:\s*no-drag;/);
    expect(shellCss).toMatch(/\.window-controls\s*\{[\s\S]*?-webkit-app-region:\s*no-drag;/);
    expect(shellCss).toMatch(/\.window-control-btn,\s*\r?\n\.window-control-close\s*\{[\s\S]*?-webkit-app-region:\s*no-drag;/);
  });

});
