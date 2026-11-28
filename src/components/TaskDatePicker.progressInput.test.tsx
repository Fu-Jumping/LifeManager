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

  it('日期配置弹窗使用纸面兼容外壳并保留四种配置入口', async () => {
    (window as any).electronAPI = {
      dbRead: async () => dbStub,
      dbUpdate: async () => ({}),
    };

    render(<TaskDatePicker onChange={() => undefined} />);

    const dialog = await openConfigDialog();

    expect(screen.getByTestId('task-date-config-greenhouse-modal')).toBeInTheDocument();
    expect(screen.getByTestId('task-date-config-greenhouse-modal').closest('.greenhouse-modal')).toHaveClass('paper-compat');
    expect(within(dialog).getByText('日期与项目设置')).toBeInTheDocument();
    expect(within(dialog).getByRole('radio', { name: '单日' })).toBeInTheDocument();
    expect(within(dialog).getByRole('radio', { name: '范围' })).toBeInTheDocument();
    expect(within(dialog).getByRole('radio', { name: '重复' })).toBeInTheDocument();
    expect(within(dialog).getByRole('radio', { name: '项目' })).toBeInTheDocument();

    const modeSwitch = screen.getByTestId('task-date-config-mode-switch');
    expect(modeSwitch).toHaveClass('ant-segmented');
    expect(modeSwitch).not.toHaveClass('greenhouse-segmented-control');
    expect(modeSwitch).toHaveAttribute('aria-label', '日期类型');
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
    fireEvent.click(within(dialog).getByRole('radio', { name: '时长' }));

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
  }, 60000);
  it('支持每周重复星期和截止日期', async () => {
    (window as any).electronAPI = {
      dbRead: async () => dbStub,
      dbUpdate: async () => ({}),
    };
    const onChange = vi.fn();

    render(
      <TaskDatePicker
        value={{
          dateMode: 'recurring',
          startDate: '2026-03-09',
          recurringRule: {
            frequency: 'weekly',
            interval: 2,
            byDay: [1, 3],
            until: '2026-04-30',
          },
        }}
        onChange={onChange}
      />,
    );

    const dialog = await openConfigDialog();
    expect(within(dialog).getByDisplayValue('2')).toBeInTheDocument();
    expect(within(dialog).getByText('重复星期')).toBeInTheDocument();
    expect(within(dialog).getByText('截止日期')).toBeInTheDocument();
    expect(within(dialog).getByText('周一')).toBeInTheDocument();
    expect(within(dialog).getByText('周三')).toBeInTheDocument();

    const comboBoxes = within(dialog).getAllByRole('combobox');
    fireEvent.mouseDown(comboBoxes[1]);
    await waitFor(() => {
      expect(document.querySelector('.ant-select-dropdown')).not.toBeNull();
    });
    const visibleFriOption = Array.from(document.querySelectorAll('.ant-select-item-option')).find(
      (node) => node.textContent?.includes('周五'),
    ) as HTMLElement | undefined;
    if (visibleFriOption) {
      fireEvent.click(visibleFriOption);
    }

    const untilInput = within(dialog)
      .getAllByRole('textbox')
      .find((input) => (input as HTMLInputElement).value.includes('2026-04-30')) as
      | HTMLInputElement
      | undefined;

    if (untilInput) {
      fireEvent.change(untilInput, { target: { value: '2026-05-31' } });
      fireEvent.keyDown(untilInput, { key: 'Enter', code: 'Enter' });
    }

    await clickProjectConfigSave();

    await waitFor(() => {
      expect(onChange).toHaveBeenCalled();
    });

    expect(onChange.mock.lastCall?.[0]).toMatchObject({
      dateMode: 'recurring',
      startDate: '2026-03-09',
      recurringRule: {
        frequency: 'weekly',
        interval: 2,
        byDay: expect.arrayContaining([1, 3, 5]),
      },
    });
    expect(onChange.mock.lastCall?.[0].recurringRule?.until).toBeDefined();
  });
});
