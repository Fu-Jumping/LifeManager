import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

describe('main entry lazy export app loading', () => {
  afterEach(() => {
    vi.resetModules();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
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

    vi.doMock('./pages/SummaryExport/SummaryExportApp.tsx', () => {
      throw new Error('SummaryExportApp should not be imported during normal startup');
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

  it('renders SummaryExportApp lazily for summary-export=1 without importing App or startupWarmup', async () => {
    document.body.innerHTML = '<div id="root"></div>';
    window.history.pushState({}, '', '/?summary-export=1&jobId=j-1');

    const renderMock = vi.fn((node) => {
      render(node);
    });

    vi.doMock('./pages/SummaryExport/SummaryExportApp.tsx', () => ({
      default: () => <div data-testid="summary-export-app">summary export</div>,
    }));

    vi.doMock('./pages/Notes/NotesExportApp.tsx', () => {
      throw new Error('NotesExportApp should not be imported during summary export startup');
    });

    vi.doMock('./focus-floating/FocusFloatingWindowApp.tsx', () => {
      throw new Error('FocusFloatingWindowApp should not be imported during summary export startup');
    });

    vi.doMock('./App.tsx', () => {
      throw new Error('App should not be imported during summary export startup');
    });

    vi.doMock('./services/startupWarmup', () => {
      throw new Error('startupWarmup should not be imported during summary export startup');
    });

    vi.doMock('react-dom/client', () => ({
      createRoot: vi.fn(() => ({
        render: renderMock,
      })),
    }));

    await expect(import('./main.tsx')).resolves.toBeDefined();
    expect(await screen.findByTestId('summary-export-app')).toBeInTheDocument();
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

  it('catches SummaryExportApp errors via ErrorBoundary and notifies summaryExportInternal.submitError', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    document.body.innerHTML = '<div id="root"></div>';
    window.history.pushState({}, '', '/?summary-export=1&jobId=j-err');

    const submitError = vi.fn();
    vi.stubGlobal('summaryExportInternal', {
      getJobPayload: vi.fn(),
      submitResult: vi.fn(),
      submitError,
    });

    const renderMock = vi.fn((node) => {
      render(node);
    });

    vi.doMock('./pages/SummaryExport/SummaryExportApp.tsx', () => ({
      default: () => {
        throw new Error('summary-render-boom');
      },
    }));

    vi.doMock('./pages/Notes/NotesExportApp.tsx', () => {
      throw new Error('NotesExportApp should not be imported');
    });

    vi.doMock('./focus-floating/FocusFloatingWindowApp.tsx', () => {
      throw new Error('FocusFloatingWindowApp should not be imported');
    });

    vi.doMock('react-dom/client', () => ({
      createRoot: vi.fn(() => ({
        render: renderMock,
      })),
    }));

    await expect(import('./main.tsx')).resolves.toBeDefined();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(submitError).toHaveBeenCalledTimes(1);
    expect(submitError).toHaveBeenCalledWith(
      expect.objectContaining({
        jobId: 'j-err',
        errorCode: 'RENDERER_CRASHED',
      }),
    );
  });

  it('catches NotesExportApp errors via ErrorBoundary and notifies Electron export waiter immediately', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    document.body.innerHTML = '<div id="root"></div>';
    window.history.pushState({}, '', '/?notes-export=1');

    const notifyError = vi.fn();
    vi.stubGlobal('notesExportInternal', {
      notifyReady: vi.fn(),
      notifyError,
    });

    const renderMock = vi.fn((node) => {
      render(node);
    });

    vi.doMock('./pages/Notes/NotesExportApp.tsx', () => ({
      default: () => {
        throw new Error('Failed to load data');
      },
    }));

    vi.doMock('./focus-floating/FocusFloatingWindowApp.tsx', () => {
      throw new Error('FocusFloatingWindowApp should not be imported');
    });

    vi.doMock('react-dom/client', () => ({
      createRoot: vi.fn(() => ({
        render: renderMock,
      })),
    }));

    await expect(import('./main.tsx')).resolves.toBeDefined();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(notifyError).toHaveBeenCalledTimes(1);
    expect(notifyError).toHaveBeenCalledWith('加载数据失败，请稍后重试。');
  });

  it('catches FocusFloatingWindowApp errors via ErrorBoundary', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    document.body.innerHTML = '<div id="root"></div>';
    window.history.pushState({}, '', '/?focusFloating=1');

    const renderMock = vi.fn((node) => {
      render(node);
    });

    vi.doMock('./focus-floating/FocusFloatingWindowApp.tsx', () => ({
      default: () => {
        throw new Error('floating-crash');
      },
    }));

    vi.doMock('./pages/Notes/NotesExportApp.tsx', () => {
      throw new Error('NotesExportApp should not be imported');
    });

    vi.doMock('react-dom/client', () => ({
      createRoot: vi.fn(() => ({
        render: renderMock,
      })),
    }));

    await expect(import('./main.tsx')).resolves.toBeDefined();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByText('悬浮窗暂时无法显示')).toBeInTheDocument();
  });

  it('releases boot splash and renders fallback when App module import fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    document.body.innerHTML = '<div id="root"></div>';

    const releaseBootSplash = vi.fn();
    vi.doMock('./startup/bootSplashBridge', () => ({
      releaseBootSplash,
    }));

    const renderMock = vi.fn((node) => {
      render(node);
    });

    vi.doMock('./services/startupWarmup', () => ({
      beginStartupWarmup: vi.fn(),
    }));

    vi.doMock('./App.tsx', () => {
      throw new Error('chunk-import-boom');
    });

    vi.doMock('react-dom/client', () => ({
      createRoot: vi.fn(() => ({
        render: renderMock,
      })),
    }));

    await expect(import('./main.tsx')).resolves.toBeDefined();
    expect(releaseBootSplash).toHaveBeenCalledTimes(1);
    expect(await screen.findByTestId('lm-startup-import-error')).toBeInTheDocument();
  });

  it('registers a pending startup readiness gate synchronously before App resolves faster than startupWarmup', async () => {
    document.body.innerHTML = '<div id="root"></div>';

    const { getStartupReadiness, resetStartupReadinessForTests } = await import('./startup/startupReadiness');
    resetStartupReadinessForTests();

    let readinessResolvedBeforeAppMounted = false;
    let resolveWarmupImport: ((mod: { beginStartupWarmup: () => void }) => void) | undefined;

    vi.doMock('./services/startupWarmup', () => new Promise<{ beginStartupWarmup: () => void }>((resolve) => {
      resolveWarmupImport = resolve;
    }));

    vi.doMock('./App.tsx', () => ({
      default: () => {
        void getStartupReadiness().then(() => {
          readinessResolvedBeforeAppMounted = true;
        });
        return <div data-testid="main-app">main</div>;
      },
    }));

    vi.doMock('react-dom/client', () => ({
      createRoot: vi.fn(() => ({
        render: (node: React.ReactNode) => {
          render(node);
        },
      })),
    }));

    await expect(import('./main.tsx')).resolves.toBeDefined();
    expect(await screen.findByTestId('main-app')).toBeInTheDocument();

    await Promise.resolve();
    await Promise.resolve();
    expect(readinessResolvedBeforeAppMounted).toBe(false);

    let resolveWarmupData: (() => void) | undefined;
    const { registerStartupReadiness } = await import('./startup/startupReadiness');
    resolveWarmupImport?.({
      beginStartupWarmup: () => {
        registerStartupReadiness(new Promise<void>((resolve) => {
          resolveWarmupData = resolve;
        }));
      },
    });

    await vi.waitFor(() => {
      expect(resolveWarmupData).toBeDefined();
    });
    expect(readinessResolvedBeforeAppMounted).toBe(false);

    resolveWarmupData?.();
    await vi.waitFor(() => {
      expect(readinessResolvedBeforeAppMounted).toBe(true);
    });
  });
});
