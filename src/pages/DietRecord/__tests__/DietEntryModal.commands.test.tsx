import { App } from 'antd';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DietEntryModal from '../components/DietEntryModal';

const { saveDietRecordMock } = vi.hoisted(() => ({
  saveDietRecordMock: vi.fn(async (record) => ({
    record,
    records: [record],
    created: true,
  })),
}));

vi.mock('../../../commands/wellness', () => ({
  saveDietRecord: saveDietRecordMock,
}));

vi.mock('../../../services/mediaAuthorization', () => ({
  useAuthorizedLocalMediaUrl: vi.fn(() => undefined),
}));

describe('DietEntryModal command wiring', () => {
  beforeEach(() => {
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      selectMedia: vi.fn(async () => ({ canceled: true, filePaths: [] })),
    };
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    document.body.innerHTML = '';
  });

  it('submits through saveDietRecord command', async () => {
    const onClose = vi.fn();
    const { container } = render(
      <App>
        <DietEntryModal visible onClose={onClose} defaultDate="2026-03-01" />
      </App>,
    );

    const modalShell = await screen.findByTestId('diet-entry-paper-modal');
    expect(modalShell.closest('.ant-modal')).toHaveClass('diet-entry-paper-modal');

    const nameInput = document.body.querySelector('.ant-input');
    if (!nameInput) {
      throw new Error('Name input not found');
    }
    fireEvent.change(nameInput, { target: { value: 'Test Lunch' } });

    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));

    await waitFor(() => {
      expect(saveDietRecordMock).toHaveBeenCalledWith(
        expect.objectContaining({
          date: '2026-03-01',
          name: 'Test Lunch',
          type: expect.any(String),
        }),
      );
    });

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
