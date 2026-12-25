import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

if (!(globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver) {
  (globalThis as unknown as { ResizeObserver: new () => { observe: () => void; unobserve: () => void; disconnect: () => void } }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

describe('TaskDatePicker lazy modal loading', () => {
  afterEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    document.body.innerHTML = '';
  });

  it('renders quick actions without importing TaskDateConfigModal immediately', async () => {
    (window as unknown as { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => ({ settings: undefined })),
      dbUpdate: vi.fn(async () => ({})),
    };

    vi.doMock('./TaskDateConfigModal', () => {
      throw new Error('TaskDateConfigModal should not be imported during initial render');
    });

    const { default: TaskDatePicker } = await import('./TaskDatePicker');

    await act(async () => {
      render(<TaskDatePicker onChange={() => undefined} />);
    });

    expect(screen.getByRole('button', { name: /今\s*天/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /明\s*天/ })).toBeInTheDocument();
  });

  it('imports TaskDateConfigModal when opening calendar configuration', async () => {
    (window as unknown as { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => ({ settings: undefined })),
      dbUpdate: vi.fn(async () => ({})),
    };

    vi.doMock('./TaskDateConfigModal', () => ({
      default: ({ open }: { open: boolean }) =>
        open ? <div data-testid="task-date-config-modal">task date config modal</div> : null,
    }));

    const { default: TaskDatePicker } = await import('./TaskDatePicker');

    await act(async () => {
      render(<TaskDatePicker onChange={() => undefined} />);
    });

    fireEvent.click(screen.getByRole('button', { name: '打开日期配置' }));

    expect(await screen.findByTestId('task-date-config-modal')).toBeInTheDocument();
  });
});
