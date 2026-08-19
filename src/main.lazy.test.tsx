import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

describe('main entry lazy export app loading', () => {
  afterEach(() => {
    vi.resetModules();
    vi.unstubAllGlobals();
    window.history.pushState({}, '', '/');
    document.documentElement.classList.remove('focus-floating-window-html');
    document.body.classList.remove('focus-floating-window-body');
    document.body.innerHTML = '';
  });

  it('does not import export-only surfaces during normal app startup', async () => {
    document.body.innerHTML = '<div id="root"></div>';

    const renderMock = vi.fn();

    vi.doMock('./pages/Notes/NotesExportApp.tsx', () => {
      throw new Error('NotesExportApp should not be imported during normal startup');
    });

    vi.doMock('./focus-floating/FocusFloatingWindowApp.tsx', () => {
      throw new Error('FocusFloatingWindowApp should not be imported during normal startup');
    });

    vi.doMock('./App.tsx', () => ({
      default: () => null,
    }));

    const beginStartupWarmup = vi.fn();
    vi.doMock('./services/startupWarmup', () => ({
      beginStartupWarmup,
    }));

    vi.doMock('react-dom/client', () => ({
      createRoot: vi.fn(() => ({
        render: renderMock,
      })),
    }));

    await expect(import('./main.tsx')).resolves.toBeDefined();
    expect(renderMock).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => {
      expect(beginStartupWarmup).toHaveBeenCalledTimes(1);
    });
  });

  it('renders NotesExportApp when the export view query flag is present', async () => {
    document.body.innerHTML = '<div id="root"></div>';
    window.history.pushState({}, '', '/?notes-export=1');

    const renderMock = vi.fn((node) => {
      render(node);
    });

    vi.doMock('./pages/Notes/NotesExportApp.tsx', () => ({
      default: () => <div data-testid="notes-export-app">notes export</div>,
    }));

    vi.doMock('./focus-floating/FocusFloatingWindowApp.tsx', () => {
      throw new Error('FocusFloatingWindowApp should not be imported during notes export startup');
    });

    vi.doMock('./App.tsx', () => {
      throw new Error('App should not be imported during export-only startup');
    });

    vi.doMock('./services/startupWarmup', () => {
      throw new Error('startupWarmup should not be imported during notes export startup');
    });

    vi.doMock('react-dom/client', () => ({
      createRoot: vi.fn(() => ({
        render: renderMock,
      })),
    }));

    await expect(import('./main.tsx')).resolves.toBeDefined();
    expect(await screen.findByTestId('notes-export-app')).toBeInTheDocument();
  });

  it('renders FocusFloatingWindowApp when the focus floating query flag is present', async () => {
    document.body.innerHTML = '<div id="root"></div>';
    window.history.pushState({}, '', '/?focusFloating=1');

    const renderMock = vi.fn((node) => {
      render(node);
    });

    vi.doMock('./focus-floating/FocusFloatingWindowApp.tsx', () => ({
      default: () => <div data-testid="focus-floating-window-app">focus floating</div>,
    }));

    vi.doMock('./pages/Notes/NotesExportApp.tsx', () => {
      throw new Error('NotesExportApp should not be imported during focus floating startup');
    });

    vi.doMock('./App.tsx', () => {
      throw new Error('App should not be imported during focus floating startup');
    });

    vi.doMock('./services/startupWarmup', () => {
      throw new Error('startupWarmup should not be imported during focus floating startup');
    });

    vi.doMock('react-dom/client', () => ({
      createRoot: vi.fn(() => ({
        render: renderMock,
      })),
    }));

    await expect(import('./main.tsx')).resolves.toBeDefined();
    expect(document.documentElement).toHaveClass('focus-floating-window-html');
    expect(document.body).toHaveClass('focus-floating-window-body');
    expect(await screen.findByTestId('focus-floating-window-app')).toBeInTheDocument();
  });

  it('keeps notes export priority when both notes export and focus floating flags are present', async () => {
    document.body.innerHTML = '<div id="root"></div>';
    window.history.pushState({}, '', '/?notes-export=1&focusFloating=1');

    const renderMock = vi.fn((node) => {
      render(node);
    });

    vi.doMock('./pages/Notes/NotesExportApp.tsx', () => ({
      default: () => <div data-testid="notes-export-app">notes export</div>,
    }));

    vi.doMock('./focus-floating/FocusFloatingWindowApp.tsx', () => {
      throw new Error('FocusFloatingWindowApp should not be imported when notes export is active');
    });

    vi.doMock('./App.tsx', () => {
      throw new Error('App should not be imported during export-only startup');
    });

    vi.doMock('./services/startupWarmup', () => {
      throw new Error('startupWarmup should not be imported when notes export is active');
    });

    vi.doMock('react-dom/client', () => ({
      createRoot: vi.fn(() => ({
        render: renderMock,
      })),
    }));

    await expect(import('./main.tsx')).resolves.toBeDefined();
    expect(await screen.findByTestId('notes-export-app')).toBeInTheDocument();
  });
});
