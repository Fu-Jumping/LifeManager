import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import FocusRecordDetailModal from './FocusRecordDetailModal';
import { getDB } from '../services/db';
import { replaceFocusRecord } from '../services/focusService';

vi.mock('./MarkdownEditor', () => ({
  default: ({ value, onChange }: { value: string; onChange: (value?: string) => void }) => (
    <textarea data-testid="markdown-editor" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

vi.mock('../services/db', () => ({
  getDB: vi.fn(),
}));

vi.mock('../services/focusService', () => ({
  replaceFocusRecord: vi.fn(),
  deleteFocusRecord: vi.fn(),
}));

vi.mock('../utils/focusLogForm', () => ({
  buildFocusLogDraftFromForm: vi.fn((input: any) => ({
    date: input.date,
    startTime: input.startTime || '10:00',
    endTime: input.endTime || '10:30',
    duration: input.duration,
    tag: input.tag,
    content: input.content,
    taskId: input.taskId,
    habitId: input.habitId,
    sessionId: input.sessionId,
    isConcurrent: input.isConcurrent,
  })),
  isFocusLogDraftInFuture: vi.fn(() => false),
  findFocusLogConflicts: vi.fn(() => []),
}));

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
    (replaceFocusRecord as any).mockResolvedValue(undefined);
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
      expect(replaceFocusRecord).toHaveBeenCalledWith(
        'focus-1',
        expect.objectContaining({
          taskId: 'task-2',
          habitId: 'habit-2',
          sessionId: 'session-1',
        }),
      );
    });
  });
});
