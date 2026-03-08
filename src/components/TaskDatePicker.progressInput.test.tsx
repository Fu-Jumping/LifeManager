import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import '@testing-library/jest-dom';
import TaskDatePicker from './TaskDatePicker';

if (!(globalThis as any).ResizeObserver) {
  (globalThis as any).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

describe('TaskDatePicker progress input', () => {
  it('进度配置输入不应因 value 引用变化而回弹', async () => {
    (window as any).electronAPI = {
      dbRead: async () => ({ tasks: [], habits: [], habitRecords: [], focusLogs: [], progressRecords: [], countdowns: [], journals: {}, dailyStats: [], courses: [], courseExceptions: [], semesters: [], weeklyReviews: [], sleepRecords: [], dietRecords: [], waterRecords: [], settings: undefined }),
      dbUpdate: async () => ({}),
    };

    function Wrapper() {
      const value = {
        dateMode: 'progress' as const,
        startDate: '2026-03-07',
        progressConfig: { type: 'count' as const, total: 10, unit: '次', currentCount: 0 },
      };
      return (
        <div>
          <button onClick={() => undefined}>rerender</button>
          <TaskDatePicker value={value} onChange={() => undefined} />
        </div>
      );
    }

    const { rerender } = render(<Wrapper />);

    const triggers = screen.getAllByRole('button', { name: /进度/ });
    fireEvent.click(triggers[0]);

    const totalInputs = await screen.findAllByRole('spinbutton');
    const totalInput = totalInputs[0] as HTMLInputElement;

    fireEvent.change(totalInput, { target: { value: '12' } });
    fireEvent.blur(totalInput);
    expect((totalInputs[0] as HTMLInputElement).value).toContain('12');

    rerender(<Wrapper />);

    const totalInputsAfter = await screen.findAllByRole('spinbutton');
    expect((totalInputsAfter[0] as HTMLInputElement).value).toContain('12');
  });

  it('切换为时长型时单位应强制为预设选项', async () => {
    (window as any).electronAPI = {
      dbRead: async () => ({ tasks: [], habits: [], habitRecords: [], focusLogs: [], progressRecords: [], countdowns: [], journals: {}, dailyStats: [], courses: [], courseExceptions: [], semesters: [], weeklyReviews: [], sleepRecords: [], dietRecords: [], waterRecords: [], settings: undefined }),
      dbUpdate: async () => ({}),
    };

    function Wrapper() {
      const value = {
        dateMode: 'progress' as const,
        startDate: '2026-03-07',
        progressConfig: { type: 'count' as const, total: 10, unit: '次', currentCount: 0 },
      };
      return <TaskDatePicker value={value} onChange={() => undefined} />;
    }

    render(<Wrapper />);

    const triggers = screen.getAllByRole('button', { name: /进度/ });
    fireEvent.click(triggers[0]);

    const unitInput = (await screen.findByRole('textbox', { name: '单位' })) as HTMLInputElement;
    fireEvent.change(unitInput, { target: { value: '页' } });
    expect(unitInput.value).toContain('页');

    const typeSelect = await screen.findByRole('combobox', { name: '进度类型' });
    fireEvent.mouseDown(typeSelect);
    const timeOption = await screen.findByText('时长');
    fireEvent.click(timeOption);

    const unitSelect = await screen.findByRole('combobox', { name: '单位' });
    fireEvent.mouseDown(unitSelect);
    const minuteOption = await screen.findByRole('option', { name: '分钟' });
    expect(minuteOption.getAttribute('aria-selected')).toBe('true');
  });
});
