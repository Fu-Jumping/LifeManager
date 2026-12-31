import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import TaskDateConfigModal from './TaskDateConfigModal';
import { MAX_RECURRING_INTERVAL } from '../services/recurringTasks';
import { MAX_SAFE_PROGRESS_VALUE } from '../utils/progressTime';

if (!(globalThis as any).ResizeObserver) {
  (globalThis as any).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

describe('TaskDateConfigModal Wave 1 regressions (TM-12, TM-13, TM-17)', () => {
  afterEach(() => {
    cleanup();
  });

  it('TM-12: resets progressCurrent to 0 when switching a logged time-minute project to day unit or count type', async () => {
    const onChange = vi.fn();

    render(
      <TaskDateConfigModal
        open
        logicalToday="2026-06-20"
        value={{
          dateMode: 'progress',
          startDate: '2026-06-01',
          endDate: '2026-06-30',
          progressConfig: { type: 'time', total: 2, unit: '小时', currentCount: 90 },
          projectMeta: { kind: 'stage', status: 'in_progress', manualStatus: null },
        }}
        onCancel={vi.fn()}
        onChange={onChange}
      />,
    );

    // Switch unit from 小时 to 天
    const comboboxes = screen.getAllByRole('combobox');
    fireEvent.mouseDown(comboboxes[1]);
    const dayOptions = await screen.findAllByText('天');
    const clickableDayOption = dayOptions.find((el) => el.classList.contains('ant-select-item-option-content')) ?? dayOptions[0];
    fireEvent.click(clickableDayOption);

    const currentInput = await screen.findByLabelText('当前进度');
    expect(currentInput).toHaveValue('0');

    fireEvent.click(screen.getByTestId('task-date-config-save'));
    await waitFor(() => {
      expect(onChange).toHaveBeenCalledTimes(1);
    });
    expect(onChange.mock.calls[0][0].progressConfig).toEqual({
      type: 'time',
      total: 2,
      unit: '天',
      currentCount: 0,
    });
    expect(onChange.mock.calls[0][0].projectMeta?.status).toBe('in_progress');

    // Also verify switching progressType from 时长 to 计数 resets progressCurrent to 0
    cleanup();
    onChange.mockClear();

    render(
      <TaskDateConfigModal
        open
        logicalToday="2026-06-20"
        value={{
          dateMode: 'progress',
          startDate: '2026-06-01',
          endDate: '2026-06-30',
          progressConfig: { type: 'time', total: 2, unit: '小时', currentCount: 90 },
          projectMeta: { kind: 'stage', status: 'in_progress', manualStatus: null },
        }}
        onCancel={vi.fn()}
        onChange={onChange}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: '计数' }));
    const countCurrentInput = await screen.findByLabelText('当前进度');
    expect(countCurrentInput).toHaveValue('0');

    fireEvent.click(screen.getByTestId('task-date-config-save'));
    await waitFor(() => {
      expect(onChange).toHaveBeenCalledTimes(1);
    });
    expect(onChange.mock.calls[0][0].progressConfig).toEqual({
      type: 'count',
      total: 2,
      unit: '次',
      currentCount: 0,
    });
    expect(onChange.mock.calls[0][0].projectMeta?.status).toBe('in_progress');
  });

  it('TM-12: uses logged minutes when deriving auto status for time-minute projects', async () => {
    const onChange = vi.fn();

    render(
      <TaskDateConfigModal
        open
        logicalToday="2026-06-20"
        value={{
          dateMode: 'progress',
          startDate: '2026-06-01',
          endDate: '2026-06-30',
          progressConfig: { type: 'time', total: 2, unit: '小时', currentCount: 90 },
          projectMeta: { kind: 'stage', status: 'in_progress', manualStatus: null },
        }}
        onCancel={vi.fn()}
        onChange={onChange}
      />,
    );

    // Lower total from 2 hours (120m) to 1 hour (60m) while 90m are logged -> auto-derives completed
    const totalInput = await screen.findByLabelText('总目标');
    fireEvent.change(totalInput, { target: { value: '1' } });
    fireEvent.click(screen.getByTestId('task-date-config-save'));

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledTimes(1);
    });
    expect(onChange.mock.calls[0][0].projectMeta?.status).toBe('completed');
  });

  it('TM-13: blocks setting non-completed status on a 100%-reached count or time-minute project until target/progress changes', async () => {
    const onChange = vi.fn();

    render(
      <TaskDateConfigModal
        open
        logicalToday="2026-06-20"
        value={{
          dateMode: 'progress',
          startDate: '2026-06-01',
          endDate: '2026-06-30',
          progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 10 },
          projectMeta: { kind: 'stage', status: 'completed', manualStatus: null, completionSource: 'auto' },
        }}
        onCancel={vi.fn()}
        onChange={onChange}
      />,
    );

    const statusSelect = await screen.findByLabelText('项目状态');
    fireEvent.mouseDown(statusSelect);
    fireEvent.click(await screen.findByText('搁置'));
    fireEvent.click(screen.getByTestId('task-date-config-save'));

    expect(
      await screen.findByText('进度已满，如需重新开启请先调低进度或调大目标', {}, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();

    // Lower current progress to 8 -> validation clears and save succeeds
    fireEvent.change(screen.getByLabelText('当前进度'), { target: { value: '8' } });
    fireEvent.click(screen.getByTestId('task-date-config-save'));

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledTimes(1);
    });
    expect(onChange.mock.calls[0][0].projectMeta?.status).toBe('paused');

    // Verify time-minute full project also rejects reopening
    cleanup();
    onChange.mockClear();

    render(
      <TaskDateConfigModal
        open
        logicalToday="2026-06-20"
        value={{
          dateMode: 'progress',
          startDate: '2026-06-01',
          endDate: '2026-06-30',
          progressConfig: { type: 'time', total: 2, unit: '小时', currentCount: 120 },
          projectMeta: { kind: 'stage', status: 'completed', manualStatus: null, completionSource: 'auto' },
        }}
        onCancel={vi.fn()}
        onChange={onChange}
      />,
    );

    fireEvent.mouseDown(await screen.findByLabelText('项目状态'));
    fireEvent.click(await screen.findByText('进行中'));
    fireEvent.click(screen.getByTestId('task-date-config-save'));

    expect(
      await screen.findByText('进度已满，如需重新开启请先调低进度或调大目标', {}, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('TM-17: floors fractional recurringInterval to an integer >= 1', async () => {
    const onChange = vi.fn();

    render(
      <TaskDateConfigModal
        open
        logicalToday="2026-06-20"
        value={{
          dateMode: 'recurring',
          startDate: '2026-06-20',
          recurringRule: {
            frequency: 'daily',
            interval: 1.5,
          },
        }}
        onCancel={vi.fn()}
        onChange={onChange}
      />,
    );

    const intervalInput = await screen.findByLabelText('每隔');
    expect(intervalInput).toHaveValue('1');

    fireEvent.change(intervalInput, { target: { value: '2.7' } });
    fireEvent.blur(intervalInput);
    fireEvent.click(screen.getByTestId('task-date-config-save'));

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledTimes(1);
    });
    expect(Number.isInteger(onChange.mock.calls[0][0].recurringRule?.interval)).toBe(true);
    expect(onChange.mock.calls[0][0].recurringRule?.interval).toBeGreaterThanOrEqual(1);
  });

  it('T06-08: blocks progressCurrent > progressTotal, blocks in_progress with future startDate even when locked, and passes elevated paperFloatingPanelClassNames popups', async () => {
    const onChange = vi.fn();

    render(
      <TaskDateConfigModal
        open
        logicalToday="2026-06-20"
        value={{
          dateMode: 'progress',
          startDate: '2026-06-25',
          endDate: '2026-06-30',
          progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 12 },
          projectMeta: { kind: 'stage', status: 'in_progress', manualStatus: null },
          projectStatusLocked: true,
        }}
        onCancel={vi.fn()}
        onChange={onChange}
      />,
    );

    // Select popup carries paper-floating-panel and elevated z-index
    const statusSelect = await screen.findByLabelText('项目状态');
    fireEvent.mouseDown(statusSelect);
    await waitFor(() => {
      const dropdown = document.querySelector('.ant-select-dropdown.paper-floating-panel') as HTMLElement | null;
      expect(dropdown).toBeInTheDocument();
      expect(dropdown?.style.zIndex).toBe('1300');
    });

    fireEvent.click(screen.getByTestId('task-date-config-save'));

    expect(await screen.findByText('当前进度不能高于总目标', {}, { timeout: 5000 })).toBeInTheDocument();
    expect(
      await screen.findByText('开始日期晚于今天时，项目状态不能设为进行中', {}, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('T07-15: enforces integer precision and max bound on count/day inputs and converts minutes <-> hours cleanly', async () => {
    const onChange = vi.fn();

    render(
      <TaskDateConfigModal
        open
        logicalToday="2026-06-20"
        value={{
          dateMode: 'progress',
          startDate: '2026-06-01',
          endDate: '2026-06-30',
          progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 2 },
          projectMeta: { kind: 'stage', status: 'in_progress', manualStatus: null },
        }}
        onCancel={vi.fn()}
        onChange={onChange}
      />,
    );

    const totalInput = await screen.findByLabelText('总目标');
    const currentInput = await screen.findByLabelText('当前进度');
    expect(totalInput).toHaveAttribute('aria-valuemax', String(MAX_SAFE_PROGRESS_VALUE));
    expect(currentInput).toHaveAttribute('aria-valuemax', String(MAX_SAFE_PROGRESS_VALUE));

    fireEvent.change(totalInput, { target: { value: '10.6' } });
    fireEvent.blur(totalInput);
    fireEvent.change(currentInput, { target: { value: '3.4' } });
    fireEvent.blur(currentInput);

    fireEvent.click(screen.getByTestId('task-date-config-save'));
    await waitFor(() => {
      expect(onChange).toHaveBeenCalledTimes(1);
    });
    expect(onChange.mock.calls[0][0].progressConfig).toEqual({
      type: 'count',
      total: 11,
      unit: '次',
      currentCount: 3,
    });

    // Minutes <-> hours conversion
    cleanup();
    onChange.mockClear();

    render(
      <TaskDateConfigModal
        open
        logicalToday="2026-06-20"
        value={{
          dateMode: 'progress',
          startDate: '2026-06-01',
          endDate: '2026-06-30',
          progressConfig: { type: 'time', total: 600, unit: '分钟', currentCount: 0 },
          projectMeta: { kind: 'stage', status: 'in_progress', manualStatus: null },
        }}
        onCancel={vi.fn()}
        onChange={onChange}
      />,
    );

    const comboboxes = screen.getAllByRole('combobox');
    fireEvent.mouseDown(comboboxes[1]);
    const hourOptions = await screen.findAllByText('小时');
    const clickableHourOption = hourOptions.find((el) => el.classList.contains('ant-select-item-option-content')) ?? hourOptions[0];
    fireEvent.click(clickableHourOption);

    await waitFor(() => {
      expect(screen.getByLabelText('总目标')).toHaveValue('10');
    });

    fireEvent.change(screen.getByLabelText('总目标'), { target: { value: '1.5' } });
    fireEvent.blur(screen.getByLabelText('总目标'));

    fireEvent.mouseDown(screen.getAllByRole('combobox')[1]);
    const minuteOptions = await screen.findAllByText('分钟');
    const clickableMinuteOption = minuteOptions.find((el) => el.classList.contains('ant-select-item-option-content')) ?? minuteOptions[0];
    fireEvent.click(clickableMinuteOption);

    await waitFor(() => {
      expect(screen.getByLabelText('总目标')).toHaveValue('90');
    });

    fireEvent.click(screen.getByTestId('task-date-config-save'));
    await waitFor(() => {
      expect(onChange).toHaveBeenCalledTimes(1);
    });
    expect(onChange.mock.calls[0][0].progressConfig).toEqual({
      type: 'time',
      total: 90,
      unit: '分钟',
      currentCount: 0,
    });
  });

  it('normalizes weekly byDay/interval, uses taskTimeSpent for initial status, and ignores legacy day count before future startDate', async () => {
    const onChange = vi.fn();

    render(
      <TaskDateConfigModal
        open
        logicalToday="2026-06-20"
        value={{
          dateMode: 'recurring',
          startDate: '2026-06-20',
          recurringRule: {
            frequency: 'weekly',
            interval: 99999,
            byDay: [7, 1, 0, 1, 99],
          },
        }}
        onCancel={vi.fn()}
        onChange={onChange}
      />,
    );

    fireEvent.click(screen.getByTestId('task-date-config-save'));
    await waitFor(() => {
      expect(onChange).toHaveBeenCalledTimes(1);
    });
    expect(onChange.mock.calls[0][0].recurringRule?.byDay).toEqual([0, 1]);
    expect(onChange.mock.calls[0][0].recurringRule?.interval).toBe(MAX_RECURRING_INTERVAL);

    cleanup();
    onChange.mockClear();

    // Future-start day project with untouched legacy currentCount >= total must not trigger full-progress validation block
    render(
      <TaskDateConfigModal
        open
        logicalToday="2026-06-20"
        value={{
          dateMode: 'progress',
          startDate: '2026-06-25',
          progressConfig: { type: 'count', total: 5, unit: '天', currentCount: 5 },
          projectMeta: { kind: 'continuous', status: 'not_started', manualStatus: null },
        }}
        onCancel={vi.fn()}
        onChange={onChange}
      />,
    );

    fireEvent.click(screen.getByTestId('task-date-config-save'));
    await waitFor(() => {
      expect(onChange).toHaveBeenCalledTimes(1);
    });
    expect(onChange.mock.calls[0][0].projectMeta?.status).toBe('not_started');

    cleanup();
    onChange.mockClear();

    // Time-minute project without projectMeta uses taskTimeSpent to derive initial 'completed' status
    render(
      <TaskDateConfigModal
        open
        logicalToday="2026-06-20"
        taskTimeSpent={120}
        value={{
          dateMode: 'progress',
          startDate: '2026-06-01',
          progressConfig: { type: 'time', total: 60, unit: '分钟', currentCount: 0 },
        }}
        onCancel={vi.fn()}
        onChange={onChange}
      />,
    );

    expect(await screen.findByTestId('project-status-select')).toHaveTextContent('完成');
  });
});
