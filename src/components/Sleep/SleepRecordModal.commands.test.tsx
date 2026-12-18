import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import SleepRecordModal from './SleepRecordModal';

const { saveSleepRecordMock, softDeleteSleepRecordMock } = vi.hoisted(() => ({
  saveSleepRecordMock: vi.fn(async (record) => ({
    record,
    records: [record],
    created: true,
  })),
  softDeleteSleepRecordMock: vi.fn(async (recordId) => ({
    changed: true,
    record: {
      id: recordId,
      deletedAt: '2026-03-01T10:00:00.000Z',
      updatedAt: '2026-03-01T10:00:00.000Z',
    },
    records: [],
  })),
}));

const { getDBMock } = vi.hoisted(() => ({
  getDBMock: vi.fn(async () => ({
    sleepRecords: [],
  })),
}));

vi.mock('../../commands/wellness', () => ({
  saveSleepRecord: saveSleepRecordMock,
  softDeleteSleepRecord: softDeleteSleepRecordMock,
}));

vi.mock('../../services/db', () => ({
  getDB: getDBMock,
}));

describe('SleepRecordModal command wiring', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
    getDBMock.mockResolvedValue({
      sleepRecords: [],
    });
  });

  const waitForSystemValues = async () => {
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 30);
      });
    });
  };

  const clickWithAct = async (element: HTMLElement) => {
    await act(async () => {
      fireEvent.click(element);
      await Promise.resolve();
    });
  };

  it('submits the default sleep draft without requiring a quality click', async () => {
    const onSuccess = vi.fn();
    render(
      <SleepRecordModal
        visible
        onCancel={vi.fn()}
        onSuccess={onSuccess}
        currentDate="2026-03-01"
      />,
    );

    await screen.findByText('8h 0m');
    const modalShell = screen.getByTestId('sleep-record-paper-modal');
    expect(modalShell).toHaveClass('paper-modal__shell');
    expect(modalShell.closest('.sleep-record-paper-modal')).toBeInTheDocument();
    expect(document.querySelector('.sleep-record-paper-form')).toBeInTheDocument();
    expect(document.querySelector('.sleep-record-paper-form__duration')).toHaveTextContent('8h 0m');
    expect(screen.getByTestId('sleep-record-modal-scroll')).toHaveClass('transient-scrollbars');
    const saveButton = screen.getByRole('button', { name: /保\s*存|OK/i });
    await waitForSystemValues();

    await waitFor(() => {
      expect(saveButton).not.toBeDisabled();
    });
    await clickWithAct(saveButton);

    await waitFor(() => {
      expect(saveSleepRecordMock).toHaveBeenCalledWith(
        expect.objectContaining({
          date: '2026-03-01',
          bedTime: '23:00',
          wakeTime: '07:00',
          duration: 480,
          quality: 3,
        }),
        expect.any(String),
      );
    });

    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it('ignores deleted sleep records when preparing the editor state', async () => {
    getDBMock.mockResolvedValueOnce({
      sleepRecords: [
        {
          id: 'sleep-deleted',
          date: '2026-03-01',
          bedTime: '01:30',
          wakeTime: '09:15',
          duration: 465,
          quality: 5,
          tags: ['late-coffee'],
          memo: 'deleted',
          createdAt: '2026-03-01T00:00:00.000Z',
          updatedAt: '2026-03-01T09:15:00.000Z',
          deletedAt: '2026-03-01T10:00:00.000Z',
        },
      ],
    });

    render(
      <SleepRecordModal
        visible
        onCancel={vi.fn()}
        onSuccess={vi.fn()}
        currentDate="2026-03-01"
      />,
    );

    expect(await screen.findByText('8h 0m')).toBeInTheDocument();
    const saveButton = screen.getByRole('button', { name: /保\s*存|OK/i });
    await waitForSystemValues();

    await waitFor(() => {
      expect(saveButton).not.toBeDisabled();
    });
    await clickWithAct(saveButton);

    await waitFor(() => {
      expect(saveSleepRecordMock).toHaveBeenCalledWith(
        expect.objectContaining({
          bedTime: '23:00',
          wakeTime: '07:00',
          duration: 480,
          quality: 3,
        }),
        expect.any(String),
      );
    });
  });

  it('deletes the current sleep record through wellness command', async () => {
    const onSuccess = vi.fn();
    getDBMock.mockResolvedValueOnce({
      sleepRecords: [
        {
          id: 'sleep-active',
          date: '2026-03-01',
          bedTime: '22:30',
          wakeTime: '06:30',
          duration: 480,
          quality: 4,
          tags: ['good-routine'],
          memo: 'active',
          createdAt: '2026-03-01T00:00:00.000Z',
          updatedAt: '2026-03-01T06:30:00.000Z',
          deletedAt: null,
        },
      ],
    });

    render(
      <SleepRecordModal
        visible
        onCancel={vi.fn()}
        onSuccess={onSuccess}
        currentDate="2026-03-01"
      />,
    );

    await screen.findByRole('button', { name: '删除记录' });
    await clickWithAct(screen.getByRole('button', { name: '删除记录' }));

    await waitFor(() => {
      expect(softDeleteSleepRecordMock).toHaveBeenCalledWith('sleep-active');
    });

    expect(onSuccess).toHaveBeenCalledTimes(1);
  }, 60000);

  it('SLP-04: rejects saving when bedTime equals wakeTime (0 minute sleep)', async () => {
    getDBMock.mockResolvedValueOnce({
      sleepRecords: [
        {
          id: 'sleep-zero',
          date: '2026-03-01',
          bedTime: '23:00',
          wakeTime: '23:00',
          duration: 0,
          quality: 3,
          tags: [],
          createdAt: '2026-03-01T00:00:00.000Z',
          updatedAt: '2026-03-01T00:00:00.000Z',
          deletedAt: null,
        },
      ],
    });

    render(
      <SleepRecordModal
        visible
        onCancel={vi.fn()}
        onSuccess={vi.fn()}
        currentDate="2026-03-01"
      />,
    );

    await screen.findByText('0h 0m');
    const saveButton = screen.getByRole('button', { name: /保\s*存|OK/i });
    await waitForSystemValues();
    await clickWithAct(saveButton);

    expect(await screen.findByText('入睡时间与起床时间不能相同')).toBeInTheDocument();
    expect(saveSleepRecordMock).not.toHaveBeenCalled();
  });

  it('SLP-07: passes explicit undefined keys when clearing wakeEnergy, sleepLatencyMinutes, and nightAwakenings', async () => {
    const onSuccess = vi.fn();
    getDBMock.mockResolvedValueOnce({
      sleepRecords: [
        {
          id: 'sleep-clear',
          date: '2026-03-01',
          bedTime: '23:00',
          wakeTime: '07:00',
          duration: 480,
          quality: 4,
          wakeEnergy: 4,
          sleepLatencyMinutes: 15,
          nightAwakenings: 2,
          tags: [],
          createdAt: '2026-03-01T00:00:00.000Z',
          updatedAt: '2026-03-01T07:00:00.000Z',
          deletedAt: null,
        },
      ],
    });

    render(
      <SleepRecordModal
        visible
        onCancel={vi.fn()}
        onSuccess={onSuccess}
        currentDate="2026-03-01"
      />,
    );

    await screen.findByText('8h 0m');
    await waitForSystemValues();

    const modalRoot = screen.getByTestId('sleep-record-paper-modal');
    const numberInputs = modalRoot.querySelectorAll<HTMLInputElement>('.ant-input-number-input');
    expect(numberInputs).toHaveLength(2);
    fireEvent.change(numberInputs[0], { target: { value: '' } });
    fireEvent.change(numberInputs[1], { target: { value: '' } });

    const clearButton = modalRoot.querySelector<HTMLElement>('.ant-select-clear');
    expect(clearButton).not.toBeNull();
    fireEvent.mouseDown(clearButton as HTMLElement);
    fireEvent.click(clearButton as HTMLElement);

    const saveButton = screen.getByRole('button', { name: /保\s*存|OK/i });
    await clickWithAct(saveButton);

    await waitFor(() => {
      expect(saveSleepRecordMock).toHaveBeenCalledTimes(1);
    });
    const savedPayload = saveSleepRecordMock.mock.calls[0][0] as Record<string, unknown>;
    expect(Object.prototype.hasOwnProperty.call(savedPayload, 'sleepLatencyMinutes')).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(savedPayload, 'nightAwakenings')).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(savedPayload, 'wakeEnergy')).toBe(true);
    expect(savedPayload.sleepLatencyMinutes).toBeUndefined();
    expect(savedPayload.nightAwakenings).toBeUndefined();
    expect(savedPayload.wakeEnergy).toBeUndefined();
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });
});
