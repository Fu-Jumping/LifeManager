import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import TaskDatePicker from './TaskDatePicker';

if (!(globalThis as any).ResizeObserver) {
  (globalThis as any).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

const dbStub = {
  tasks: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [],
  countdowns: [],
  journals: {},
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  waterRecords: [],
  settings: undefined,
};

function getLatestDialog(): HTMLElement {
  return screen.getAllByRole('dialog').at(-1) as HTMLElement;
}

async function openConfigDialog() {
  fireEvent.click(screen.getByRole('button', { name: /calendar/i }));
  await waitFor(() => {
    expect(screen.getAllByRole('dialog').length).toBeGreaterThan(0);
  }, { timeout: 5000 });
  return getLatestDialog();
}

async function clickProjectConfigSave() {
  fireEvent.click(screen.getByRole('button', { name: 'task-date-config-save' }));
}

describe('TaskDatePicker project input', () => {
  it('日期快捷按钮显示正常中文', async () => {
    (window as any).electronAPI = {
      dbRead: async () => dbStub,
      dbUpdate: async () => ({}),
    };

    await act(async () => {
      render(<TaskDatePicker onChange={() => undefined} />);
    });

    expect(screen.getByRole('button', { name: /今\s*天/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /明\s*天/ })).toBeInTheDocument();
  });

  it('项目配置输入不应因 value 引用变化而回退', async () => {
    (window as any).electronAPI = {
      dbRead: async () => dbStub,
      dbUpdate: async () => ({}),
    };

    function Wrapper() {
      const value = {
        dateMode: 'progress' as const,
        startDate: '2026-03-07',
        progressConfig: { type: 'count' as const, total: 10, unit: '次', currentCount: 0 },
        projectMeta: { kind: 'stage' as const, status: 'in_progress' as const },
      };

      return (
        <div>
          <button onClick={() => undefined}>rerender</button>
          <TaskDatePicker value={value} onChange={() => undefined} />
        </div>
      );
    }

    const { rerender } = render(<Wrapper />);

    await openConfigDialog();

    const totalInput = (await screen.findAllByRole('spinbutton'))[0] as HTMLInputElement;
    fireEvent.change(totalInput, { target: { value: '12' } });
    fireEvent.blur(totalInput);
    expect(totalInput.value).toContain('12');

    rerender(<Wrapper />);

    const totalInputAfter = (await screen.findAllByRole('spinbutton'))[0] as HTMLInputElement;
    expect(totalInputAfter.value).toContain('12');
  });

  it('切换为时长型时，保存结果应强制回落到预设单位', async () => {
    (window as any).electronAPI = {
      dbRead: async () => dbStub,
      dbUpdate: async () => ({}),
    };
    const onChange = vi.fn();

    render(
      <TaskDatePicker
        value={{
          dateMode: 'progress',
          startDate: '2026-03-07',
          endDate: '2026-03-20',
          progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 0 },
          projectMeta: { kind: 'stage', status: 'in_progress' },
        }}
        onChange={onChange}
      />,
    );

    const dialog = await openConfigDialog();
    fireEvent.click(
      (within(dialog)
        .getAllByRole('radio')
        .find((radio) => (radio as HTMLInputElement).value === 'time')
        ?.closest('label') || within(dialog).getAllByRole('radio').find((radio) => (radio as HTMLInputElement).value === 'time')) as HTMLElement,
    );

    await clickProjectConfigSave();

    await waitFor(() => {
      expect(onChange).toHaveBeenCalled();
    });

    expect(onChange.mock.lastCall?.[0]).toMatchObject({
      dateMode: 'progress',
      progressConfig: {
        type: 'time',
        unit: '分钟',
      },
    });
  });

  it('持续型项目保存时不带结束日期，阶段型项目保留结束日期', async () => {
    (window as any).electronAPI = {
      dbRead: async () => dbStub,
      dbUpdate: async () => ({}),
    };
    const onChange = vi.fn();

    render(
      <TaskDatePicker
        value={{
          dateMode: 'progress',
          startDate: '2026-03-07',
          endDate: '2026-03-20',
          progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 0 },
          projectMeta: { kind: 'stage', status: 'in_progress' },
        }}
        onChange={onChange}
      />,
    );

    await openConfigDialog();
    await clickProjectConfigSave();

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledTimes(1);
    });

    expect(onChange.mock.lastCall?.[0]).toMatchObject({
      endDate: '2026-03-20',
      projectMeta: { kind: 'stage' },
    });

    const secondDialog = await openConfigDialog();
    fireEvent.click(
      within(secondDialog)
        .getAllByRole('radio')
        .find((radio) => (radio as HTMLInputElement).value === 'continuous') as HTMLInputElement,
    );
    await clickProjectConfigSave();

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledTimes(2);
    });

    expect(onChange.mock.lastCall?.[0]).toMatchObject({
      endDate: undefined,
      projectMeta: { kind: 'continuous' },
    });
  });
});
