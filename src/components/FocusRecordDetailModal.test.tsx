import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { message } from 'antd';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import FocusRecordDetailModal from './FocusRecordDetailModal';
import { getDB } from '../services/db';
import { replaceFocusSession } from '../commands/focus';

vi.mock('./MarkdownEditor', () => ({
  default: ({ value, onChange }: { value: string; onChange: (value?: string) => void }) => (
    <textarea data-testid="markdown-editor" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

vi.mock('../services/db', () => ({
  getDB: vi.fn(),
}));

vi.mock('../commands/focus', () => ({
  replaceFocusSession: vi.fn(),
  deleteFocusSession: vi.fn(),
}));

vi.mock('../utils/focusLogForm', async () => {
  const actual = await vi.importActual<typeof import('../utils/focusLogForm')>('../utils/focusLogForm');
  return {
    ...actual,
    isFocusLogDraftInFuture: vi.fn(() => false),
    findFocusLogConflicts: vi.fn(() => []),
  };
});

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation((query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

describe('FocusRecordDetailModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (replaceFocusSession as any).mockResolvedValue(undefined);
    (getDB as any).mockResolvedValue({
      tasks: [
        { id: 'task-1', title: 'Task One', deletedAt: undefined },
        { id: 'task-2', title: 'Task Two', deletedAt: undefined },
      ],
      habits: [
        { id: 'habit-1', title: 'Habit One', archived: false },
        { id: 'habit-2', title: 'Habit Two', archived: false },
      ],
      focusLogs: [],
    });
  });

  it('allows updating task and habit associations from the detail modal', async () => {
    render(
      <FocusRecordDetailModal
        visible
        onCancel={vi.fn()}
        onSuccess={vi.fn()}
        record={{
          id: 'focus-1',
          sessionId: 'session-1',
          taskId: 'task-1',
          habitId: 'habit-1',
          date: '2026-03-19',
          startTime: '10:00',
          endTime: '10:30',
          duration: 30,
          tag: 'Study',
        }}
      />,
    );

    const modal = await screen.findByRole('dialog');
    const taskSelect = within(modal).getByTestId('focus-detail-task-select');
    const habitSelect = within(modal).getByTestId('focus-detail-habit-select');

    const openSelect = (container: HTMLElement) => {
      const trigger =
        (container.querySelector('.ant-select-selector') as HTMLElement | null) ||
        (container.querySelector('.ant-select') as HTMLElement | null);
      if (!trigger) throw new Error('Select trigger not found');
      fireEvent.mouseDown(trigger);
    };

    openSelect(taskSelect);
    fireEvent.click(await screen.findByText('Task Two'));

    openSelect(habitSelect);
    fireEvent.click(await screen.findByText('Habit Two'));

    fireEvent.click(within(modal).getByRole('button', { name: /更\s*新/ }));

    await waitFor(() => {
      expect(replaceFocusSession).toHaveBeenCalledWith(
        'focus-1',
        expect.objectContaining({
          taskId: 'task-2',
          habitId: 'habit-2',
          sessionId: 'session-1',
        }),
      );
    });
  });

  it('auto-checks cross-midnight on edit backfill when endTime < startTime and blocks invalid times without showing update failure', async () => {
    const errorSpy = vi.spyOn(message, 'error').mockImplementation(() => (() => undefined) as any);

    const { rerender } = render(
      <FocusRecordDetailModal
        visible
        onCancel={vi.fn()}
        onSuccess={vi.fn()}
        record={{
          id: 'focus-cross',
          sessionId: 'session-cross',
          date: '2026-03-19',
          startTime: '23:30',
          endTime: '00:15',
          duration: 45,
          tag: 'Night Study',
        }}
      />,
    );

    const modal = await screen.findByRole('dialog');
    const crossMidnightCheckbox = within(modal).getByRole('checkbox', { name: /跨午夜/ }) as HTMLInputElement;
    expect(crossMidnightCheckbox.checked).toBe(true);

    // Uncheck cross-midnight while endTime (00:15) < startTime (23:30)
    fireEvent.click(crossMidnightCheckbox);
    expect(crossMidnightCheckbox.checked).toBe(false);

    fireEvent.click(within(modal).getByRole('button', { name: /更\s*新/ }));

    await waitFor(() => {
      expect(errorSpy).toHaveBeenCalledWith('结束时间不能早于开始时间；如跨零点请勾选“跨午夜”');
    });
    expect(errorSpy).not.toHaveBeenCalledWith('更新失败');
    expect(replaceFocusSession).not.toHaveBeenCalled();

    // Closing and reopening with a same-day record resets allowCrossMidnight to false
    rerender(
      <FocusRecordDetailModal
        visible={false}
        onCancel={vi.fn()}
        onSuccess={vi.fn()}
        record={null}
      />,
    );

    rerender(
      <FocusRecordDetailModal
        visible
        onCancel={vi.fn()}
        onSuccess={vi.fn()}
        record={{
          id: 'focus-day',
          sessionId: 'session-day',
          date: '2026-03-19',
          startTime: '10:00',
          endTime: '10:30',
          duration: 30,
          tag: 'Day Study',
        }}
      />,
    );

    const reopenedModal = await screen.findByRole('dialog');
    const reopenedCheckbox = within(reopenedModal).getByRole('checkbox', { name: /跨午夜/ }) as HTMLInputElement;
    expect(reopenedCheckbox.checked).toBe(false);

    // Equal start/end time is also rejected without showing '更新失败'
    errorSpy.mockClear();
    rerender(
      <FocusRecordDetailModal
        visible
        onCancel={vi.fn()}
        onSuccess={vi.fn()}
        record={{
          id: 'focus-same',
          sessionId: 'session-same',
          date: '2026-03-19',
          startTime: '10:00',
          endTime: '10:00',
          duration: 30,
          tag: 'Same Time',
        }}
      />,
    );

    const sameTimeModal = await screen.findByRole('dialog');
    fireEvent.click(within(sameTimeModal).getByRole('button', { name: /更\s*新/ }));
    await waitFor(() => {
      expect(errorSpy).toHaveBeenCalledWith('开始时间与结束时间不能相同');
    });
    expect(errorSpy).not.toHaveBeenCalledWith('更新失败');
    expect(replaceFocusSession).not.toHaveBeenCalled();

    errorSpy.mockRestore();
  }, 60000);
});
