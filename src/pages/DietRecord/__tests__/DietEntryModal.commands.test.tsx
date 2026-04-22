import { App } from 'antd';
import { fireEvent, render, waitFor } from '@testing-library/react';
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
    document.body.innerHTML = '';
  });

  it('submits through saveDietRecord command', async () => {
    const onClose = vi.fn();
    const { container } = render(
      <App>
        <DietEntryModal visible onClose={onClose} defaultDate="2026-03-01" />
      </App>,
    );

    const nameInput = document.body.querySelector('.ant-input');
    if (!nameInput) {
      throw new Error('Name input not found');
    }
    fireEvent.change(nameInput, { target: { value: 'Test Lunch' } });

    const submitButton = document.body.querySelector('.ant-modal-footer .ant-btn-primary');
    if (!submitButton) {
      throw new Error('Submit button not found');
    }
    fireEvent.click(submitButton);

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
