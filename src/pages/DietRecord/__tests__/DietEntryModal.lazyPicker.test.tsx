import { App } from 'antd';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../services/db', () => ({
  getDB: vi.fn(),
  updateDB: vi.fn(),
}));

vi.mock('../../../services/mediaAuthorization', () => ({
  useAuthorizedLocalMediaUrl: vi.fn(() => undefined),
}));

describe('DietEntryModal lazy picker loading', () => {
  const LAZY_PICKER_TIMEOUT_MS = 15000;

  beforeEach(() => {
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      selectMedia: vi.fn(async () => ({ canceled: true, filePaths: [] })),
    };
  });

  afterEach(() => {
    cleanup();
    vi.resetModules();
    vi.clearAllMocks();
  });

  it('renders DietEntryModal without importing DietIconPicker immediately', async () => {
    vi.doMock('../components/DietIconPicker', () => {
      throw new Error('DietIconPicker should not be imported during initial render');
    });

    const { default: DietEntryModal } = await import('../components/DietEntryModal');

    render(
      <App>
        <DietEntryModal
          visible
          onClose={vi.fn()}
          defaultDate="2026-03-25"
        />
      </App>,
    );

    expect(screen.getByPlaceholderText('例如：食堂二楼黄焖鸡')).toBeInTheDocument();
  });

  it('imports DietIconPicker when opening icon configuration', async () => {
    vi.doMock('../components/DietIconPicker', () => ({
      default: ({ visible }: { visible: boolean }) =>
        visible ? <div data-testid="diet-icon-picker">diet icon picker</div> : null,
    }));

    const { default: DietEntryModal } = await import('../components/DietEntryModal');

    render(
      <App>
        <DietEntryModal
          visible
          onClose={vi.fn()}
          defaultDate="2026-03-25"
        />
      </App>,
    );

    fireEvent.click(screen.getByTitle('点击配置餐盘图标'));

    await waitFor(() => {
      expect(
        screen.queryByTestId('diet-icon-picker')
          ?? screen.queryByTestId('diet-icon-picker-greenhouse-modal'),
      ).toBeInTheDocument();
    }, {
      timeout: LAZY_PICKER_TIMEOUT_MS,
    });
  });
});
