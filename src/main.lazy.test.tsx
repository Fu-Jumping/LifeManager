import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

describe('main entry lazy export app loading', () => {
  afterEach(() => {
    vi.resetModules();
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('does not import NotesExportApp during normal app startup', async () => {
    document.body.innerHTML = '<div id="root"></div>';

    const renderMock = vi.fn();

    vi.doMock('./pages/Notes/NotesExportApp.tsx', () => {
      throw new Error('NotesExportApp should not be imported during normal startup');
    });

    vi.doMock('./App.tsx', () => ({
      default: () => null,
    }));

    vi.doMock('react-dom/client', () => ({
      createRoot: vi.fn(() => ({
        render: renderMock,
      })),
    }));

    await expect(import('./main.tsx')).resolves.toBeDefined();
    expect(renderMock).toHaveBeenCalledTimes(1);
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

    vi.doMock('./App.tsx', () => {
      throw new Error('App should not be imported during export-only startup');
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
