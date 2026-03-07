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

    const progressTab = await screen.findByRole('tab', { name: '进度' });
    fireEvent.click(progressTab);

    const totalInputs = await screen.findAllByRole('spinbutton');
    const totalInput = totalInputs[0] as HTMLInputElement;

    fireEvent.change(totalInput, { target: { value: '12' } });
    fireEvent.blur(totalInput);
    expect((totalInputs[0] as HTMLInputElement).value).toContain('12');

    rerender(<Wrapper />);

    const totalInputsAfter = await screen.findAllByRole('spinbutton');
    expect((totalInputsAfter[0] as HTMLInputElement).value).toContain('12');
  });
});
