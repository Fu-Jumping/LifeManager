import React, { useState } from 'react';
import { App } from 'antd';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { SleepRecord } from '../../types';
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
  getDBMock: vi.fn<() => Promise<{ sleepRecords: Array<SleepRecord | Record<string, unknown>> }>>(async () => ({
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

  const renderModal = (props: Partial<React.ComponentProps<typeof SleepRecordModal>> = {}) => render(
    <App>
      <SleepRecordModal
        visible
        onCancel={vi.fn()}
        onSuccess={vi.fn()}
        currentDate="2026-03-01"
        {...props}
      />
    </App>,
  );

  it('submits the default sleep draft without requiring a quality click', async () => {
    const onSuccess = vi.fn();
    renderModal({ onSuccess });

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
      <App>
        <SleepRecordModal
          visible
          onCancel={vi.fn()}
          onSuccess={vi.fn()}
          currentDate="2026-03-01"
        />
      </App>,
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
      <App>
        <SleepRecordModal
          visible
          onCancel={vi.fn()}
          onSuccess={onSuccess}
          currentDate="2026-03-01"
        />
      </App>,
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
      <App>
        <SleepRecordModal
          visible
          onCancel={vi.fn()}
          onSuccess={vi.fn()}
          currentDate="2026-03-01"
        />
      </App>,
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
      <App>
        <SleepRecordModal
          visible
          onCancel={vi.fn()}
          onSuccess={onSuccess}
          currentDate="2026-03-01"
        />
      </App>,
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

  it('supports radiogroup keyboard navigation on sleep quality options and dirty-check on close', async () => {
    const onCancel = vi.fn();
    renderModal({ onCancel });

    await screen.findByText('8h 0m');
    await waitForSystemValues();

    const radiogroup = screen.getByRole('radiogroup', { name: '睡眠质量' });
    expect(radiogroup).toBeInTheDocument();
    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(5);
    expect(radios[2]).toHaveAttribute('aria-checked', 'true');

    // 未修改直接关闭不弹确认
    await clickWithAct(screen.getByRole('button', { name: /取\s*消/i }));
    expect(onCancel).toHaveBeenCalledTimes(1);

    // 方向键切换睡眠质量 -> 表单变脏，关闭触发二次确认
    fireEvent.keyDown(radios[2], { key: 'ArrowRight' });
    expect(radios[3]).toHaveAttribute('aria-checked', 'true');

    await clickWithAct(screen.getByRole('button', { name: /取\s*消/i }));
    expect((await screen.findAllByText('放弃未保存的修改？')).length).toBeGreaterThan(0);
    expect(onCancel).toHaveBeenCalledTimes(1);

    fireEvent.click(document.querySelector('.ant-modal-confirm-btns .ant-btn-dangerous') as HTMLElement);
    await waitFor(() => {
      expect(onCancel).toHaveBeenCalledTimes(2);
    });
  });

  it('shows load error fallback with retry button and rejects incomplete/0-min naps', async () => {
    getDBMock.mockRejectedValueOnce(new Error('disk read failed'));
    renderModal();

    const alert = await screen.findByTestId('sleep-record-load-error');
    expect(alert.textContent).toContain('加载睡眠记录失败');
    expect(screen.getByRole('button', { name: /保\s*存|OK/i })).toBeDisabled();

    getDBMock.mockResolvedValueOnce({ sleepRecords: [] });
    await clickWithAct(screen.getByRole('button', { name: /重\s*试/i }));
    await screen.findByText('8h 0m');

    // 新增空白午睡项并校验删除按钮 aria-label 与不完整校验拦截保存
    await clickWithAct(screen.getByRole('button', { name: /新增午睡/ }));
    expect(screen.getByRole('button', { name: '删除第 1 条午睡记录' })).toBeInTheDocument();

    const saveButton = screen.getByRole('button', { name: /保\s*存|OK/i });
    await clickWithAct(saveButton);
    expect(saveSleepRecordMock).not.toHaveBeenCalled();
  });

  it('HLTH-04 & HLTH-06: rejects latency >= in-bed duration, previews net sleep and nap duration, and rejects 0-min or >8h naps', async () => {
    getDBMock.mockResolvedValueOnce({
      sleepRecords: [
        {
          id: 'sleep-latency-nap',
          date: '2026-03-01',
          bedTime: '23:00',
          wakeTime: '01:00',
          duration: 120,
          quality: 4,
          sleepLatencyMinutes: 20,
          naps: [
            { id: 'nap-1', startTime: '14:00', endTime: '13:30', duration: 1410 },
            { id: 'nap-2', startTime: '15:00', endTime: '15:00', duration: 0 },
          ],
          tags: [],
          createdAt: '2026-03-01T00:00:00.000Z',
          updatedAt: '2026-03-01T01:00:00.000Z',
          deletedAt: null,
        },
      ],
    });

    renderModal();
    await screen.findByText('2h 0m');
    expect(screen.getByTestId('sleep-record-net-duration')).toHaveTextContent('净睡眠 1h 40m');
    expect(screen.getByTestId('sleep-nap-duration-0')).toHaveTextContent('时间无效（结束须晚于开始）');
    expect(screen.getByTestId('sleep-nap-duration-1')).toHaveTextContent('时间无效');

    const saveButton = screen.getByRole('button', { name: /保\s*存|OK/i });
    await waitForSystemValues();
    await clickWithAct(saveButton);
    expect((await screen.findAllByText('午睡结束时间必须晚于开始时间')).length).toBeGreaterThanOrEqual(1);
    expect(saveSleepRecordMock).not.toHaveBeenCalled();

    // 校验入睡耗时 >= 在床总时长（120 分钟）
    const modalRoot = screen.getByTestId('sleep-record-paper-modal');
    const numberInputs = modalRoot.querySelectorAll<HTMLInputElement>('.ant-input-number-input');
    fireEvent.change(numberInputs[0], { target: { value: '120' } });
    expect(screen.getByTestId('sleep-record-net-duration')).toHaveTextContent('入睡耗时须小于在床总时长');
    await clickWithAct(saveButton);
    expect(await screen.findByText('入睡耗时必须小于在床总时长')).toBeInTheDocument();
    expect(saveSleepRecordMock).not.toHaveBeenCalled();
  });

  it('HLTHSTAT-1: keeps double-submit guard during active save and unlocks buttons/close on reopen of same mounted instance', async () => {
    let resolveFirstSave: ((value: unknown) => void) | null = null;
    saveSleepRecordMock.mockImplementationOnce((record) => new Promise((resolve) => {
      resolveFirstSave = () => resolve({
        record,
        records: [record],
        created: true,
      });
    }));

    let currentRecord: Record<string, unknown> | null = null;
    getDBMock.mockImplementation(async () => ({
      sleepRecords: currentRecord ? [currentRecord] : [],
    }));

    const onCancelSpy = vi.fn();
    const onSuccessSpy = vi.fn();

    const StatefulHost: React.FC = () => {
      const [visible, setVisible] = useState(true);
      return (
        <App>
          <button type="button" onClick={() => setVisible(true)}>
            reopen-modal
          </button>
          <SleepRecordModal
            visible={visible}
            currentDate="2026-03-01"
            onCancel={() => {
              onCancelSpy();
              setVisible(false);
            }}
            onSuccess={() => {
              onSuccessSpy();
              setVisible(false);
            }}
          />
        </App>
      );
    };

    render(<StatefulHost />);
    await screen.findByText('8h 0m');
    await waitForSystemValues();

    const saveButton = screen.getByRole('button', { name: /保\s*存|OK/i });
    const cancelButton = screen.getByRole('button', { name: /取\s*消/i });
    const closeButton = screen.getByRole('button', { name: '关闭睡眠记录' });

    // Start async save and verify double-submit & close lock while in-flight
    await clickWithAct(saveButton);
    await waitFor(() => {
      expect(saveSleepRecordMock).toHaveBeenCalledTimes(1);
    });
    expect(saveButton).toBeDisabled();
    expect(cancelButton).toBeDisabled();
    expect(closeButton).toBeDisabled();

    // Second click during in-flight save must not submit again
    await clickWithAct(saveButton);
    expect(saveSleepRecordMock).toHaveBeenCalledTimes(1);

    // Finish first save -> closes modal
    currentRecord = saveSleepRecordMock.mock.calls[0][0] as Record<string, unknown>;
    await act(async () => {
      resolveFirstSave?.(undefined);
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(onSuccessSpy).toHaveBeenCalledTimes(1);
    });

    // Wait for PaperModal close transition to finish before reopening same mounted instance
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 500);
      });
    });

    // Reopen same mounted instance
    await clickWithAct(screen.getByRole('button', { name: 'reopen-modal' }));
    await screen.findByRole('button', { name: '删除记录' });
    await waitForSystemValues();

    const reopenedSave = screen.getByRole('button', { name: /保\s*存|OK/i });
    const reopenedDelete = screen.getByRole('button', { name: '删除记录' });
    const reopenedCancel = screen.getByRole('button', { name: /取\s*消/i });
    const reopenedClose = screen.getByRole('button', { name: '关闭睡眠记录' });

    await waitFor(() => {
      expect(reopenedSave).not.toBeDisabled();
      expect(reopenedDelete).not.toBeDisabled();
      expect(reopenedCancel).not.toBeDisabled();
      expect(reopenedClose).not.toBeDisabled();
    });

    // Close via header X button works
    await clickWithAct(reopenedClose);
    expect(onCancelSpy).toHaveBeenCalledTimes(1);

    // Reopen immediately (without waiting for close animation) and perform a 2nd save
    await clickWithAct(screen.getByRole('button', { name: 'reopen-modal' }));
    await screen.findByRole('button', { name: '删除记录' });
    await waitForSystemValues();

    const thirdOpenSave = screen.getByRole('button', { name: /保\s*存|OK/i });
    await waitFor(() => {
      expect(thirdOpenSave).not.toBeDisabled();
    });
    await clickWithAct(thirdOpenSave);

    await waitFor(() => {
      expect(saveSleepRecordMock).toHaveBeenCalledTimes(2);
    });
    expect(onSuccessSpy).toHaveBeenCalledTimes(2);
  }, 60000);

  it('HLTHSTAT-1: unlocks buttons and close controls after delete -> close -> reopen on same mounted instance', async () => {
    let hasRecord = true;
    getDBMock.mockImplementation(async () => ({
      sleepRecords: hasRecord
        ? [
            {
              id: 'sleep-delete-reopen',
              date: '2026-03-01',
              bedTime: '22:30',
              wakeTime: '06:30',
              duration: 480,
              quality: 4,
              tags: [],
              createdAt: '2026-03-01T00:00:00.000Z',
              updatedAt: '2026-03-01T06:30:00.000Z',
              deletedAt: null,
            },
          ]
        : [],
    }));

    const onCancelSpy = vi.fn();
    const onSuccessSpy = vi.fn();

    const StatefulHost: React.FC = () => {
      const [visible, setVisible] = useState(true);
      return (
        <App>
          <button type="button" onClick={() => setVisible(true)}>
            reopen-after-delete
          </button>
          <SleepRecordModal
            visible={visible}
            currentDate="2026-03-01"
            onCancel={() => {
              onCancelSpy();
              setVisible(false);
            }}
            onSuccess={() => {
              hasRecord = false;
              onSuccessSpy();
              setVisible(false);
            }}
          />
        </App>
      );
    };

    render(<StatefulHost />);
    const deleteButton = await screen.findByRole('button', { name: '删除记录' });
    await waitForSystemValues();
    await clickWithAct(deleteButton);

    await waitFor(() => {
      expect(softDeleteSleepRecordMock).toHaveBeenCalledWith('sleep-delete-reopen');
      expect(onSuccessSpy).toHaveBeenCalledTimes(1);
    });

    // Reopen same mounted instance
    await clickWithAct(screen.getByRole('button', { name: 'reopen-after-delete' }));
    await screen.findByText('8h 0m');
    await waitForSystemValues();

    const saveButton = screen.getByRole('button', { name: /保\s*存|OK/i });
    const cancelButton = screen.getByRole('button', { name: /取\s*消/i });
    const closeButton = screen.getByRole('button', { name: '关闭睡眠记录' });

    await waitFor(() => {
      expect(saveButton).not.toBeDisabled();
      expect(cancelButton).not.toBeDisabled();
      expect(closeButton).not.toBeDisabled();
    });

    await clickWithAct(cancelButton);
    expect(onCancelSpy).toHaveBeenCalledTimes(1);
  }, 60000);

  it('HLTHSTAT-2: renders clean fallback on nap-only record, rejects partial night time without persisting Invalid Date/NaN, and saves once both valid times are picked', async () => {
    const onSuccess = vi.fn();
    getDBMock.mockResolvedValueOnce({
      sleepRecords: [
        {
          id: 'sleep-nap-only',
          date: '2026-03-01',
          bedTime: '',
          wakeTime: '',
          duration: 0,
          quality: 3,
          naps: [
            { id: 'nap-1', startTime: '13:10', endTime: '13:45', duration: 35, note: '午休' },
          ],
          tags: [],
          createdAt: '2026-03-01T13:45:00.000Z',
          updatedAt: '2026-03-01T13:45:00.000Z',
          deletedAt: null,
        },
      ],
    });

    renderModal({ onSuccess });

    const napDuration = await screen.findByTestId('sleep-nap-duration-0');
    expect(napDuration).toHaveTextContent('午睡时长 0h 35m');
    await waitForSystemValues();

    const modalRoot = screen.getByTestId('sleep-record-paper-modal');
    expect(modalRoot.textContent).not.toContain('NaN');
    expect(modalRoot.textContent).not.toContain('Invalid Date');
    expect(document.querySelector('.sleep-record-paper-form__duration')).toHaveTextContent('--');

    const bedInput = screen.getByPlaceholderText('入睡时间') as HTMLInputElement;
    const wakeInput = screen.getByPlaceholderText('起床时间') as HTMLInputElement;
    expect(bedInput.value).toBe('');
    expect(wakeInput.value).toBe('');

    const saveButton = screen.getByRole('button', { name: /保\s*存|OK/i });
    await waitFor(() => {
      expect(saveButton).not.toBeDisabled();
    });

    // Pick only bedTime -> still no NaN, clicking Save must be rejected
    await act(async () => {
      fireEvent.mouseDown(bedInput);
      fireEvent.focus(bedInput);
      fireEvent.change(bedInput, { target: { value: '23:00' } });
      fireEvent.keyDown(bedInput, { key: 'Enter', code: 'Enter' });
      fireEvent.blur(bedInput);
      await Promise.resolve();
    });

    expect(modalRoot.textContent).not.toContain('NaN');
    expect(document.querySelector('.sleep-record-paper-form__duration')).toHaveTextContent('--');

    await clickWithAct(saveButton);
    expect(await screen.findByText('请选择起床时间')).toBeInTheDocument();
    expect(saveSleepRecordMock).not.toHaveBeenCalled();

    // Now pick valid wakeTime -> duration updates and Save persists valid record
    await act(async () => {
      fireEvent.mouseDown(wakeInput);
      fireEvent.focus(wakeInput);
      fireEvent.change(wakeInput, { target: { value: '07:00' } });
      fireEvent.keyDown(wakeInput, { key: 'Enter', code: 'Enter' });
      fireEvent.blur(wakeInput);
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(document.querySelector('.sleep-record-paper-form__duration')).toHaveTextContent('8h 0m');
    });
    expect(screen.getByTestId('sleep-record-net-duration')).toHaveTextContent('净睡眠 8h 0m');

    await clickWithAct(saveButton);
    await waitFor(() => {
      expect(saveSleepRecordMock).toHaveBeenCalledTimes(1);
    });

    const savedPayload = saveSleepRecordMock.mock.calls[0][0] as Record<string, unknown>;
    expect(savedPayload).toEqual(expect.objectContaining({
      id: 'sleep-nap-only',
      date: '2026-03-01',
      bedTime: '23:00',
      wakeTime: '07:00',
      duration: 480,
      quality: 3,
      naps: [
        expect.objectContaining({
          id: 'nap-1',
          startTime: '13:10',
          endTime: '13:45',
          duration: 35,
          note: '午休',
        }),
      ],
    }));
    expect(Number.isFinite(savedPayload.duration)).toBe(true);
    expect(savedPayload.wakeTime).not.toContain('Invalid');
    expect(onSuccess).toHaveBeenCalledTimes(1);
  }, 60000);

  it('HLTHSTAT-2: sanitizes corrupted Invalid Date / NaN records on load and blocks saving until repaired', async () => {
    getDBMock.mockResolvedValueOnce({
      sleepRecords: [
        {
          id: 'sleep-corrupted',
          date: '2026-03-01',
          bedTime: '23:00',
          wakeTime: 'Invalid Date',
          duration: Number.NaN,
          quality: 3,
          naps: [],
          tags: [],
          createdAt: '2026-03-01T00:00:00.000Z',
          updatedAt: '2026-03-01T00:00:00.000Z',
          deletedAt: null,
        },
      ],
    });

    renderModal();
    const saveButton = screen.getByRole('button', { name: /保\s*存|OK/i });
    await waitFor(() => {
      expect(saveButton).not.toBeDisabled();
    });
    await waitForSystemValues();

    const modalRoot = screen.getByTestId('sleep-record-paper-modal');
    expect(modalRoot.textContent).not.toContain('NaN');
    expect(modalRoot.textContent).not.toContain('Invalid Date');
    expect(document.querySelector('.sleep-record-paper-form__duration')).toHaveTextContent('--');
    expect((screen.getByPlaceholderText('入睡时间') as HTMLInputElement).value).toBe('23:00');
    expect((screen.getByPlaceholderText('起床时间') as HTMLInputElement).value).toBe('');

    await clickWithAct(saveButton);
    expect(await screen.findByText('请选择起床时间')).toBeInTheDocument();
    expect(saveSleepRecordMock).not.toHaveBeenCalled();
  });

  it('HLT-1: promotes source from import-* to manual on explicit user save', async () => {
    const onSuccess = vi.fn();
    getDBMock.mockResolvedValueOnce({
      sleepRecords: [
        {
          id: 'sleep-imported',
          date: '2026-03-01',
          bedTime: '23:00',
          wakeTime: '07:00',
          duration: 480,
          quality: 4,
          tags: [],
          source: 'import-huawei',
          createdAt: '2026-03-01T00:00:00.000Z',
          updatedAt: '2026-03-01T07:00:00.000Z',
          deletedAt: null,
        },
      ],
    });

    renderModal({ onSuccess });
    await screen.findByText('8h 0m');
    await waitForSystemValues();

    const saveButton = screen.getByRole('button', { name: /保\s*存|OK/i });
    await clickWithAct(saveButton);

    await waitFor(() => {
      expect(saveSleepRecordMock).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'sleep-imported',
          source: 'manual',
        }),
        expect.any(String),
        { rejectIfDeleted: true },
      );
    });
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it('T11-11 & T11-12: leaves night pickers blank for normalized 00:00/00:00 nap-only records, allows saving cross-midnight nap-only edits, and clamps invalid scores', async () => {
    const onSuccess = vi.fn();
    getDBMock.mockResolvedValueOnce({
      sleepRecords: [
        {
          id: 'sleep-nap-00',
          date: '2026-03-01',
          bedTime: '00:00',
          wakeTime: '00:00',
          duration: 0,
          quality: 9,
          wakeEnergy: 0,
          naps: [
            { id: 'nap-cross', startTime: '23:40', endTime: '00:10', duration: 30, note: '跨午夜小睡' },
          ],
          tags: [],
          createdAt: '2026-03-01T13:45:00.000Z',
          updatedAt: '2026-03-01T13:45:00.000Z',
          deletedAt: null,
        },
      ],
    });

    renderModal({ onSuccess });

    const napDuration = await screen.findByTestId('sleep-nap-duration-0');
    expect(napDuration).toHaveTextContent('午睡时长 0h 30m');
    await waitForSystemValues();

    expect((screen.getByPlaceholderText('入睡时间') as HTMLInputElement).value).toBe('');
    expect((screen.getByPlaceholderText('起床时间') as HTMLInputElement).value).toBe('');
    expect(document.querySelector('.sleep-record-paper-form__duration')).toHaveTextContent('--');

    // 修改备注直接保存纯午睡，不要求补写夜间时间
    const memoBox = screen.getByPlaceholderText('例如：梦醒次数多，早起偏困。');
    fireEvent.change(memoBox, { target: { value: '只记小睡备注' } });

    const saveButton = screen.getByRole('button', { name: /保\s*存|OK/i });
    await clickWithAct(saveButton);

    await waitFor(() => {
      expect(saveSleepRecordMock).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'sleep-nap-00',
          bedTime: '',
          wakeTime: '',
          duration: 0,
          quality: 3,
          wakeEnergy: undefined,
          memo: '只记小睡备注',
          naps: [
            expect.objectContaining({
              id: 'nap-cross',
              startTime: '23:40',
              endTime: '00:10',
              duration: 30,
            }),
          ],
        }),
        expect.any(String),
        { rejectIfDeleted: true },
      );
    });
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it('AUD-057: clears stale existingRecord and blocks delete when switching currentDate to a date with no record or load error', async () => {
    const day1Record: SleepRecord = {
      id: 'sleep-day-1',
      date: '2026-03-01',
      bedTime: '23:00',
      wakeTime: '07:00',
      duration: 480,
      quality: 4,
      tags: [],
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T07:00:00.000Z',
      deletedAt: null,
    };
    getDBMock.mockResolvedValue({ sleepRecords: [day1Record] });

    const { rerender } = render(
      <App>
        <SleepRecordModal
          visible
          onCancel={vi.fn()}
          onSuccess={vi.fn()}
          currentDate="2026-03-01"
        />
      </App>,
    );

    expect(await screen.findByRole('button', { name: '删除记录' }, { timeout: 5000 })).toBeInTheDocument();

    // 1) 切换到没有睡眠记录的 2026-03-02（挂起读取期间立即清空旧日删除按钮，加载完成后保持无删除按钮）
    let resolveDay2!: (val: { sleepRecords: SleepRecord[] }) => void;
    getDBMock.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveDay2 = resolve;
      }),
    );

    rerender(
      <App>
        <SleepRecordModal
          visible
          onCancel={vi.fn()}
          onSuccess={vi.fn()}
          currentDate="2026-03-02"
        />
      </App>,
    );

    expect(screen.queryByRole('button', { name: '删除记录' })).not.toBeInTheDocument();
    await act(async () => {
      resolveDay2({ sleepRecords: [day1Record] });
      await Promise.resolve();
    });
    expect(screen.queryByRole('button', { name: '删除记录' })).not.toBeInTheDocument();
    expect(softDeleteSleepRecordMock).not.toHaveBeenCalled();

    // 2) 切回 2026-03-01 确认删除按钮存在，再切到 2026-03-03 且读取失败 -> 清空旧记录且禁用保存/不显示删除
    rerender(
      <App>
        <SleepRecordModal
          visible
          onCancel={vi.fn()}
          onSuccess={vi.fn()}
          currentDate="2026-03-01"
        />
      </App>,
    );
    expect(await screen.findByRole('button', { name: '删除记录' }, { timeout: 5000 })).toBeInTheDocument();

    getDBMock.mockRejectedValueOnce(new Error('SQLITE_READ_FAILED'));
    rerender(
      <App>
        <SleepRecordModal
          visible
          onCancel={vi.fn()}
          onSuccess={vi.fn()}
          currentDate="2026-03-03"
        />
      </App>,
    );

    expect(await screen.findByTestId('sleep-record-load-error', {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '删除记录' })).not.toBeInTheDocument();
    expect(softDeleteSleepRecordMock).not.toHaveBeenCalled();
  }, 60000);

  it('LM-017: rejects saving overlapping nap sessions with error message', async () => {
    getDBMock.mockResolvedValueOnce({
      sleepRecords: [
        {
          id: 'sleep-overlap-naps',
          date: '2026-03-01',
          bedTime: '23:00',
          wakeTime: '07:00',
          duration: 480,
          quality: 4,
          tags: [],
          naps: [
            { id: 'nap-1', startTime: '13:00', endTime: '13:40', duration: 40 },
            { id: 'nap-2', startTime: '13:20', endTime: '14:00', duration: 40 },
          ],
          createdAt: '2026-03-01T00:00:00.000Z',
          updatedAt: '2026-03-01T07:00:00.000Z',
          deletedAt: null,
        },
      ],
    });

    renderModal();
    await screen.findByText('8h 0m');
    const saveButton = screen.getByRole('button', { name: /保\s*存|OK/i });
    await waitForSystemValues();
    await waitFor(() => {
      expect(saveButton).not.toBeDisabled();
    });
    await clickWithAct(saveButton);

    expect(await screen.findByText('存在时间重叠的午睡分段，请调整起止时间后再保存')).toBeInTheDocument();
    expect(saveSleepRecordMock).not.toHaveBeenCalled();
  });

  it('TM-23 & TM-53: labels modal date as 醒来日期 and loads highest-priority record via dedupeSleepRecordsByDate', async () => {
    getDBMock.mockResolvedValueOnce({
      sleepRecords: [
        {
          id: 'sleep-stale',
          date: '2026-03-01',
          bedTime: '01:00',
          wakeTime: '06:00',
          duration: 300,
          quality: 2,
          tags: [],
          source: 'import-xiaomi',
          createdAt: '2026-03-01T00:00:00.000Z',
          updatedAt: '2026-03-01T06:00:00.000Z',
          deletedAt: null,
        },
        {
          id: 'sleep-primary-manual',
          date: '2026-03-01',
          bedTime: '23:00',
          wakeTime: '07:00',
          duration: 480,
          quality: 5,
          tags: [],
          source: 'manual',
          createdAt: '2026-03-01T00:00:00.000Z',
          updatedAt: '2026-03-01T08:00:00.000Z',
          deletedAt: null,
        },
      ],
    });

    renderModal();
    await screen.findByText('8h 0m');
    expect(screen.getByTestId('sleep-record-paper-modal').textContent).toContain('2026-03-01（醒来日期）');

    const saveButton = screen.getByRole('button', { name: /保\s*存|OK/i });
    await waitForSystemValues();
    await clickWithAct(saveButton);

    await waitFor(() => {
      expect(saveSleepRecordMock).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'sleep-primary-manual',
          bedTime: '23:00',
          wakeTime: '07:00',
          duration: 480,
        }),
        expect.any(String),
        { rejectIfDeleted: true },
      );
    });
  });
});
