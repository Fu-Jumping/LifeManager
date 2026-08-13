import { beforeEach, describe, expect, it, vi } from 'vitest';
import appSource from './App.tsx?raw';
import sidebarMenuDndSource from './components/SidebarMenuDnd.tsx?raw';
import sidebarMenuStaticSource from './components/SidebarMenuStatic.tsx?raw';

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
    expect(appSource).toContain("backgroundColor: 'var(--color-primary)'");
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

});
