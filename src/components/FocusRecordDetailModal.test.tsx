import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { findFocusLogConflicts, isFocusLogDraftInFuture } from '../utils/focusLogForm';
import FocusRecordDetailModal from './FocusRecordDetailModal';
import SupplementaryFocusModal from './SupplementaryFocusModal';
import { getDB } from '../services/db';
import { addFocusSession, deleteFocusSession, replaceFocusSession } from '../commands/focus';

vi.mock('./MarkdownEditor', () => ({
  default: ({ value, onChange }: { value: string; onChange: (value?: string) => void }) => (
    <textarea data-testid="markdown-editor" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

vi.mock('../services/db', () => ({
  getDB: vi.fn(),
}));

vi.mock('../commands/focus', () => ({
  addFocusSession: vi.fn(),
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
    (replaceFocusSession as any).mockResolvedValue({ changed: true });
    (getDB as any).mockResolvedValue({
      tasks: [
        { id: 'task-1', title: 'Task One', deletedAt: undefined },
        { id: 'task-2', title: 'Task Two', deletedAt: undefined },
      ],
      habits: [
        { id: 'habit-1', title: 'Habit One', archived: false },
        { id: 'habit-2', title: 'Habit Two', archived: false },
      ],
      focusLogs: [
        {
          id: 'focus-1',
          sessionId: 'session-1',
          taskId: 'task-1',
          habitId: 'habit-1',
          date: '2026-03-19',
          startTime: '10:00',
          endTime: '10:30',
          duration: 30,
          tag: 'Study',
        },
      ],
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
        { dateKind: 'logical' },
      );
    });
  });

  it('auto-checks cross-midnight on edit backfill when endTime < startTime and blocks invalid times without showing update failure', async () => {
    const errorSpy = vi.fn();
    const successSpy = vi.fn();
    const useAppSpy = vi.spyOn(AntdApp, 'useApp').mockReturnValue({
      message: { error: errorSpy, success: successSpy } as any,
      modal: {} as any,
      notification: {} as any,
    });

    const { rerender } = render(
      <AntdApp>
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
        />
      </AntdApp>,
    );

    const modal = await screen.findByRole('dialog');
    expect(within(modal).getByText('专注内容')).toBeInTheDocument();
    expect(within(modal).getByText('允许时间重叠')).toBeInTheDocument();
    expect(within(modal).getByText('记录内容/笔记')).toBeInTheDocument();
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

    useAppSpy.mockRestore();
  }, 60000);

  it('FOC-01/FOC-02/FOC-03/FOC-11: preserves logical date on early-morning edit, omits excludeSessionIds, passes dayStartHour, and caps duration at 1439', async () => {
    const futureSpy = vi.mocked(isFocusLogDraftInFuture);
    const conflictSpy = vi.mocked(findFocusLogConflicts);
    const focusNight = {
      id: 'focus-night',
      sessionId: 'session-night',
      date: '2026-04-10',
      startTime: '01:00',
      endTime: '01:30',
      duration: 30,
      tag: 'Midnight Study',
    };
    (getDB as any).mockResolvedValue({
      tasks: [{ id: 'task-1', title: 'Task One', deletedAt: undefined }],
      habits: [{ id: 'habit-1', title: 'Habit One', archived: false }],
      focusLogs: [focusNight],
      settings: { schedule: { dayStartHour: 4 } },
    });

    render(
      <AntdApp>
        <FocusRecordDetailModal
          visible
          onCancel={vi.fn()}
          onSuccess={vi.fn()}
          record={focusNight}
        />
      </AntdApp>,
    );

    const modal = await screen.findByRole('dialog');
    await waitFor(() => {
      expect(getDB).toHaveBeenCalled();
    });
    expect(within(modal).getByRole('spinbutton')).toHaveAttribute('aria-valuemax', '1439');

    fireEvent.click(within(modal).getByRole('button', { name: /更\s*新/ }));

    await waitFor(() => {
      expect(replaceFocusSession).toHaveBeenCalledWith(
        'focus-night',
        expect.objectContaining({
          date: '2026-04-10',
          startTime: '01:00',
          endTime: '01:30',
          duration: 30,
          sessionId: 'session-night',
        }),
        { dateKind: 'logical' },
      );
    });
    expect(futureSpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      { dayStartHour: 4, dateKind: 'logical' },
    );
    expect(conflictSpy).toHaveBeenCalledWith(
      expect.anything(),
      [focusNight],
      { excludeIds: ['focus-night'], dayStartHour: 4, draftDateKind: 'logical' },
    );
    expect(conflictSpy.mock.calls[0][2]).not.toHaveProperty('excludeSessionIds');
  }, 60000);

  it('CALFOC-4: allows editing system-split dayStartHour boundary logs (23:30-04:00 / 02:00-04:00) and logging supplementary boundary entries when dayStartHour=4', async () => {
    const errorSpy = vi.fn();
    const successSpy = vi.fn();
    const useAppSpy = vi.spyOn(AntdApp, 'useApp').mockReturnValue({
      message: { error: errorSpy, success: successSpy } as any,
      modal: {} as any,
      notification: {} as any,
    });
    (addFocusSession as any).mockResolvedValue(undefined);

    const setTimeInput = (input: HTMLElement, value: string) => {
      fireEvent.mouseDown(input);
      fireEvent.change(input, { target: { value } });
      fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
      fireEvent.blur(input);
    };

    const splitFirstSlice = {
      id: 'focus-split-1',
      sessionId: 'session-split-1',
      date: '2026-04-10',
      startTime: '23:30',
      endTime: '04:00',
      duration: 270,
      tag: '通宵学习第一段',
    };
    (getDB as any).mockResolvedValue({
      tasks: [{ id: 'task-1', title: 'Task One', deletedAt: undefined }],
      habits: [{ id: 'habit-1', title: 'Habit One', archived: false }],
      focusLogs: [splitFirstSlice],
      settings: { schedule: { dayStartHour: 4 } },
    });

    try {
      const { unmount } = render(
        <AntdApp>
          <FocusRecordDetailModal
            visible
            onCancel={vi.fn()}
            onSuccess={vi.fn()}
            record={splitFirstSlice}
          />
        </AntdApp>,
      );

      const detailModal = await screen.findByRole('dialog');
      await waitFor(() => {
        const crossBox = within(detailModal).getByRole('checkbox', { name: /跨午夜/ }) as HTMLInputElement;
        expect(crossBox.checked).toBe(false);
      });

      // 编辑笔记后点击更新：不得被校验拒绝
      fireEvent.change(within(detailModal).getByTestId('markdown-editor'), {
        target: { value: '补充总结笔记' },
      });
      fireEvent.click(within(detailModal).getByRole('button', { name: /更\s*新/ }));

      await waitFor(() => {
        expect(replaceFocusSession).toHaveBeenCalledWith(
          'focus-split-1',
          expect.objectContaining({
            date: '2026-04-10',
            startTime: '23:30',
            endTime: '04:00',
            duration: 270,
            content: '补充总结笔记',
          }),
          { dateKind: 'logical' },
        );
      });
      expect(errorSpy).not.toHaveBeenCalled();

      // 修改开始时间为 02:00（结束仍为 04:00）：自动计算正时长 120 分钟
      const detailTimeInputs = within(detailModal).getAllByPlaceholderText('选择时间');
      setTimeInput(detailTimeInputs[0], '02:00');
      await waitFor(() => {
        expect(within(detailModal).getByRole('spinbutton')).toHaveValue('120');
      });
      unmount();

      // SupplementaryFocusModal：dayStartHour=4 下录入 02:00-04:00 不勾选跨午夜也能通过校验并保存
      errorSpy.mockClear();
      render(
        <AntdApp>
          <SupplementaryFocusModal
            visible
            onCancel={vi.fn()}
            onSuccess={vi.fn()}
          />
        </AntdApp>,
      );

      const supModal = await screen.findByRole('dialog');
      await waitFor(() => {
        expect(getDB).toHaveBeenCalled();
      });
      const supTimeInputs = within(supModal).getAllByPlaceholderText('选择时间');
      setTimeInput(supTimeInputs[0], '02:00');
      setTimeInput(supTimeInputs[1], '04:00');
      await waitFor(() => {
        expect(within(supModal).getByRole('spinbutton')).toHaveValue('120');
      });

      fireEvent.click(within(supModal).getByRole('button', { name: /保存记录/ }));
      await waitFor(() => {
        expect(addFocusSession).toHaveBeenCalledWith(
          expect.objectContaining({
            startTime: '02:00',
            endTime: '04:00',
            duration: 120,
          }),
          { dateKind: 'logical' },
        );
      });
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      useAppSpy.mockRestore();
    }
  }, 60000);

  it('CALFOC-6: renders human-readable labels for deleted/archived targets, recurring task occurrences, and course targets instead of raw IDs', async () => {
    (getDB as any).mockResolvedValue({
      tasks: [
        { id: 'rec-task-1', title: '每日复盘', dateMode: 'recurring', deletedAt: null },
        { id: 'task-soft-deleted', title: '旧计划任务', deletedAt: '2026-05-01T00:00:00.000Z' },
      ],
      habits: [
        { id: 'habit-arch', title: '晨间冥想', archived: true, deletedAt: null },
        { id: 'habit-del', title: '夜读打卡', archived: false, deletedAt: '2026-05-01T00:00:00.000Z' },
      ],
      courses: [
        { id: 'course-1', name: '高等数学', deletedAt: null },
      ],
      focusLogs: [],
      settings: { schedule: { dayStartHour: 0 } },
    });

    // 1) Recurring occurrence + archived habit
    const { rerender } = render(
      <AntdApp>
        <FocusRecordDetailModal
          visible
          onCancel={vi.fn()}
          onSuccess={vi.fn()}
          record={{
            id: 'f-rec',
            date: '2026-05-27',
            startTime: '09:00',
            endTime: '09:30',
            duration: 30,
            tag: '每日复盘',
            taskId: 'rec-task-1:2026-05-27',
            habitId: 'habit-arch',
          }}
        />
      </AntdApp>,
    );

    let modal = await screen.findByRole('dialog');
    await waitFor(() => {
      expect(within(modal).getByTestId('focus-detail-task-select')).toHaveTextContent('每日复盘（2026-05-27）');
      expect(within(modal).getByTestId('focus-detail-habit-select')).toHaveTextContent('晨间冥想（已归档）');
    });
    expect(within(modal).getByTestId('focus-detail-task-select')).not.toHaveTextContent('rec-task-1:2026-05-27');
    expect(within(modal).getByTestId('focus-detail-habit-select')).not.toHaveTextContent('habit-arch');

    // 2) Calendar course target + soft-deleted habit
    rerender(
      <AntdApp>
        <FocusRecordDetailModal
          visible
          onCancel={vi.fn()}
          onSuccess={vi.fn()}
          record={{
            id: 'f-course',
            date: '2026-05-27',
            startTime: '10:00',
            endTime: '10:45',
            duration: 45,
            tag: '复习：高等数学',
            taskId: 'course-focus-course-1',
            habitId: 'habit-del',
          }}
        />
      </AntdApp>,
    );
    modal = await screen.findByRole('dialog');
    await waitFor(() => {
      expect(within(modal).getByTestId('focus-detail-task-select')).toHaveTextContent('课程：高等数学');
      expect(within(modal).getByTestId('focus-detail-habit-select')).toHaveTextContent('夜读打卡（已删除）');
    });
    expect(within(modal).getByTestId('focus-detail-task-select')).not.toHaveTextContent('course-focus-course-1');

    // 3) Permanently deleted UUID task + permanently deleted UUID habit + missing course: prefix
    rerender(
      <AntdApp>
        <FocusRecordDetailModal
          visible
          onCancel={vi.fn()}
          onSuccess={vi.fn()}
          record={{
            id: 'f-deleted',
            date: '2026-05-27',
            startTime: '14:00',
            endTime: '14:30',
            duration: 30,
            tag: '旧记录',
            taskId: '7f2e4a11-dead-beef-0000-111122223333',
            habitId: '9a8b7c6d-dead-beef-0000-444455556666',
          }}
        />
      </AntdApp>,
    );
    modal = await screen.findByRole('dialog');
    await waitFor(() => {
      expect(within(modal).getByTestId('focus-detail-task-select')).toHaveTextContent('已删除任务');
      expect(within(modal).getByTestId('focus-detail-habit-select')).toHaveTextContent('已删除习惯');
    });
    expect(within(modal).getByTestId('focus-detail-task-select')).not.toHaveTextContent('7f2e4a11-dead-beef');
    expect(within(modal).getByTestId('focus-detail-habit-select')).not.toHaveTextContent('9a8b7c6d-dead-beef');

    rerender(
      <AntdApp>
        <FocusRecordDetailModal
          visible
          onCancel={vi.fn()}
          onSuccess={vi.fn()}
          record={{
            id: 'f-course-missing',
            date: '2026-05-27',
            startTime: '15:00',
            endTime: '15:30',
            duration: 30,
            tag: '旧课程',
            taskId: 'course:missing-course-99',
          }}
        />
      </AntdApp>,
    );
    modal = await screen.findByRole('dialog');
    await waitFor(() => {
      expect(within(modal).getByTestId('focus-detail-task-select')).toHaveTextContent('已删除课程');
    });
    expect(within(modal).getByTestId('focus-detail-task-select')).not.toHaveTextContent('course:missing-course-99');
  }, 60000);

  it('FOC-4: closes without discard prompt when unedited after hydration, and prompts when MarkdownEditor content changes', async () => {
    const confirmSpy = vi.fn(() => ({ destroy: vi.fn() }));
    const onCancel = vi.fn();
    const useAppSpy = vi.spyOn(AntdApp, 'useApp').mockReturnValue({
      message: { error: vi.fn(), success: vi.fn() } as any,
      modal: { confirm: confirmSpy } as any,
      notification: {} as any,
    });

    try {
      const record = {
        id: 'focus-dirty-check',
        sessionId: 'session-dirty-check',
        date: '2026-03-19',
        startTime: '10:00',
        endTime: '10:30',
        duration: 30,
        tag: 'Study',
        content: '初始笔记',
      };
      render(
        <AntdApp>
          <FocusRecordDetailModal
            visible
            onCancel={onCancel}
            onSuccess={vi.fn()}
            record={record}
          />
        </AntdApp>,
      );

      const modal = await screen.findByRole('dialog');
      await waitFor(() => {
        expect(getDB).toHaveBeenCalled();
      });

      // Unedited close should NOT open discard confirmation even though mount/hydration called setFieldsValue & setFieldValue
      fireEvent.click(within(modal).getByRole('button', { name: /取\s*消/ }));
      expect(confirmSpy).not.toHaveBeenCalled();
      expect(onCancel).toHaveBeenCalledTimes(1);

      // Editing MarkdownEditor marks dirty and triggers discard confirmation on cancel
      onCancel.mockClear();
      const editor = within(modal).getByTestId('markdown-editor');
      fireEvent.change(editor, { target: { value: '已修改的笔记' } });
      fireEvent.click(within(modal).getByRole('button', { name: /取\s*消/ }));

      expect(confirmSpy).toHaveBeenCalledTimes(1);
      expect(confirmSpy).toHaveBeenCalledWith(expect.objectContaining({
        title: '尚未保存修改，是否直接关闭？',
      }));
      expect(onCancel).not.toHaveBeenCalled();
    } finally {
      useAppSpy.mockRestore();
    }
  });

  it('FOC-8: excludes only record.id on single-day edit (catching overlap with pause-split sibling) and only overwritten next-day slice on cross-midnight edit', async () => {
    const conflictSpy = vi.mocked(findFocusLogConflicts);
    const seg1 = {
      id: 'seg-1',
      sessionId: 'sess-pause',
      date: '2026-03-19',
      startTime: '10:00',
      endTime: '10:15',
      duration: 15,
      tag: '分段专注',
    };
    const seg2 = {
      id: 'seg-2',
      sessionId: 'sess-pause',
      date: '2026-03-19',
      startTime: '10:20',
      endTime: '10:40',
      duration: 20,
      tag: '分段专注',
    };
    (getDB as any).mockResolvedValue({
      tasks: [],
      habits: [],
      focusLogs: [seg1, seg2],
    });

    const { rerender } = render(
      <AntdApp>
        <FocusRecordDetailModal
          visible
          onCancel={vi.fn()}
          onSuccess={vi.fn()}
          record={seg1}
        />
      </AntdApp>,
    );

    const modal = await screen.findByRole('dialog');
    await waitFor(() => expect(getDB).toHaveBeenCalled());
    fireEvent.click(within(modal).getByRole('button', { name: /更\s*新/ }));

    await waitFor(() => {
      expect(conflictSpy).toHaveBeenCalledWith(
        expect.anything(),
        [seg1, seg2],
        expect.objectContaining({ excludeIds: ['seg-1'] }),
      );
    });

    // Cross-midnight edit splitting into 2026-03-19 + 2026-03-20: excludes seg-1 and next-day sibling slice-next, but NOT same-day sibling slice-early
    conflictSpy.mockClear();
    const sliceEarly = {
      id: 'slice-early',
      sessionId: 'sess-night',
      date: '2026-03-19',
      startTime: '22:00',
      endTime: '22:20',
      duration: 20,
      tag: '夜间专注',
    };
    const sliceMain = {
      id: 'slice-main',
      sessionId: 'sess-night',
      date: '2026-03-19',
      startTime: '23:30',
      endTime: '00:30',
      duration: 60,
      tag: '夜间专注',
    };
    const sliceNext = {
      id: 'slice-next',
      sessionId: 'sess-night',
      date: '2026-03-20',
      startTime: '00:00',
      endTime: '00:20',
      duration: 20,
      tag: '夜间专注',
    };
    (getDB as any).mockResolvedValue({
      tasks: [],
      habits: [],
      focusLogs: [sliceEarly, sliceMain, sliceNext],
    });

    rerender(
      <AntdApp>
        <FocusRecordDetailModal
          visible
          onCancel={vi.fn()}
          onSuccess={vi.fn()}
          record={sliceMain}
        />
      </AntdApp>,
    );

    const crossModal = await screen.findByRole('dialog');
    await waitFor(() => expect(within(crossModal).getByRole('checkbox', { name: /跨午夜/ })).toBeChecked());
    fireEvent.click(within(crossModal).getByRole('button', { name: /更\s*新/ }));

    await waitFor(() => {
      expect(conflictSpy).toHaveBeenCalledWith(
        expect.anything(),
        [sliceEarly, sliceMain, sliceNext],
        expect.objectContaining({ excludeIds: ['slice-main'] }),
      );
    });
  }, 60000);

  it('FOC-9: validates duration <= time span and surfaces actionable Chinese error messages instead of generic update failure', async () => {
    const errorSpy = vi.fn();
    const useAppSpy = vi.spyOn(AntdApp, 'useApp').mockReturnValue({
      message: { error: errorSpy, success: vi.fn() } as any,
      modal: { confirm: vi.fn() } as any,
      notification: {} as any,
    });

    try {
      render(
        <AntdApp>
          <FocusRecordDetailModal
            visible
            onCancel={vi.fn()}
            onSuccess={vi.fn()}
            record={{
              id: 'focus-1',
              sessionId: 'session-1',
              date: '2026-03-19',
              startTime: '10:00',
              endTime: '10:30',
              duration: 30,
              tag: 'Study',
            }}
          />
        </AntdApp>,
      );

      const modal = await screen.findByRole('dialog');
      const durationInput = within(modal).getByRole('spinbutton');
      fireEvent.change(durationInput, { target: { value: '60' } });
      fireEvent.blur(durationInput);

      fireEvent.click(within(modal).getByRole('button', { name: /更\s*新/ }));

      await waitFor(() => {
        expect(errorSpy).toHaveBeenCalledWith('专注时长不能超过起止时间跨度');
      });
      expect(errorSpy).not.toHaveBeenCalledWith('更新失败');
      expect(replaceFocusSession).not.toHaveBeenCalled();
    } finally {
      useAppSpy.mockRestore();
    }
  });

  it('T08-03: shows cross-midnight single-slice notice when editing a split cross-midnight slice while hiding it for same-day splits', async () => {
    const sliceMain = {
      id: 'slice-main',
      sessionId: 'sess-night',
      date: '2026-03-19',
      startTime: '23:30',
      endTime: '00:00',
      duration: 30,
      tag: '夜间专注',
    };
    const sliceNext = {
      id: 'slice-next',
      sessionId: 'sess-night',
      date: '2026-03-20',
      startTime: '00:00',
      endTime: '00:30',
      duration: 30,
      tag: '夜间专注',
    };
    (getDB as any).mockResolvedValue({
      tasks: [],
      habits: [],
      focusLogs: [sliceMain, sliceNext],
    });

    const { rerender } = render(
      <AntdApp>
        <FocusRecordDetailModal
          visible
          onCancel={vi.fn()}
          onSuccess={vi.fn()}
          record={sliceMain}
        />
      </AntdApp>,
    );

    const modal = await screen.findByRole('dialog');
    await waitFor(() => {
      expect(within(modal).getByText('仅修改当前时段，另一跨夜段保持独立')).toBeInTheDocument();
    });

    // Same-day pause-split sibling should NOT display cross-midnight notice
    const seg1 = {
      id: 'seg-1',
      sessionId: 'sess-day',
      date: '2026-03-19',
      startTime: '10:00',
      endTime: '10:15',
      duration: 15,
      tag: '日间专注',
    };
    const seg2 = {
      id: 'seg-2',
      sessionId: 'sess-day',
      date: '2026-03-19',
      startTime: '10:20',
      endTime: '10:40',
      duration: 20,
      tag: '日间专注',
    };
    (getDB as any).mockResolvedValue({
      tasks: [],
      habits: [],
      focusLogs: [seg1, seg2],
    });

    rerender(
      <AntdApp>
        <FocusRecordDetailModal
          visible
          onCancel={vi.fn()}
          onSuccess={vi.fn()}
          record={seg1}
        />
      </AntdApp>,
    );

    const dayModal = await screen.findByRole('dialog');
    await waitFor(() => expect(getDB).toHaveBeenCalledTimes(2));
    expect(within(dayModal).queryByText('仅修改当前时段，另一跨夜段保持独立')).not.toBeInTheDocument();
  });

  it('AUD-056: checks overlap against sibling slices in the same sessionId when editing and blocks conflicting save', async () => {
    const sliceMain = {
      id: 'slice-main',
      sessionId: 'sess-cross-overlap',
      date: '2026-03-19',
      startTime: '23:30',
      endTime: '00:00',
      duration: 30,
      tag: '夜间专注',
    };
    const sliceNext = {
      id: 'slice-next',
      sessionId: 'sess-cross-overlap',
      date: '2026-03-20',
      startTime: '00:00',
      endTime: '00:30',
      duration: 30,
      tag: '夜间专注',
    };
    (getDB as any).mockResolvedValue({
      tasks: [],
      habits: [],
      focusLogs: [sliceMain, sliceNext],
      settings: { schedule: { dayStartHour: 0 } },
    });
    const actualUtils = await vi.importActual<typeof import('../utils/focusLogForm')>('../utils/focusLogForm');
    (findFocusLogConflicts as any).mockImplementation((draft: any, logs: any, opts: any) =>
      actualUtils.findFocusLogConflicts(draft, logs, opts),
    );

    render(
      <AntdApp>
        <FocusRecordDetailModal
          visible
          onCancel={vi.fn()}
          onSuccess={vi.fn()}
          record={sliceMain}
        />
      </AntdApp>,
    );

    const dialog = await screen.findByRole('dialog');
    await waitFor(() => {
      expect(within(dialog).getByText('仅修改当前时段，另一跨夜段保持独立')).toBeInTheDocument();
    });

    // 勾选跨午夜并延长结束时间至 00:20 -> 与同 sessionId 的 slice-next (00:00-00:30) 冲突
    const crossCheckbox = within(dialog).getByRole('checkbox', { name: /跨午夜/ });
    if (!(crossCheckbox as HTMLInputElement).checked) {
      fireEvent.click(crossCheckbox);
    }
    const timeInputs = within(dialog).getAllByPlaceholderText('选择时间');
    fireEvent.mouseDown(timeInputs[1]);
    fireEvent.change(timeInputs[1], { target: { value: '00:20' } });
    fireEvent.keyDown(timeInputs[1], { key: 'Enter', code: 'Enter' });
    fireEvent.blur(timeInputs[1]);
    await waitFor(() => {
      expect(within(dialog).getByRole('spinbutton')).toHaveValue('50');
    });

    fireEvent.click(within(dialog).getByRole('button', { name: /更\s*新/ }));

    expect(await screen.findByText(/与已有记录时间冲突: 夜间专注 \(00:00-00:30\)/)).toBeInTheDocument();
    expect(replaceFocusSession).not.toHaveBeenCalled();
  });

  it('AUD-062: opens scope choice modal when deleting a multi-slice session and sends selected scope to deleteFocusSession', async () => {
    const sliceMain = {
      id: 'slice-main',
      sessionId: 'sess-del-ui',
      date: '2026-03-19',
      startTime: '23:30',
      endTime: '00:00',
      duration: 30,
      tag: '夜间专注',
    };
    const sliceNext = {
      id: 'slice-next',
      sessionId: 'sess-del-ui',
      date: '2026-03-20',
      startTime: '00:00',
      endTime: '00:30',
      duration: 30,
      tag: '夜间专注',
    };
    (getDB as any).mockResolvedValue({
      tasks: [],
      habits: [],
      focusLogs: [sliceMain, sliceNext],
    });
    (deleteFocusSession as any).mockResolvedValue({ changed: true });

    const onSuccess = vi.fn();
    const view1 = render(
      <AntdApp>
        <FocusRecordDetailModal
          visible
          onCancel={vi.fn()}
          onSuccess={onSuccess}
          record={sliceMain}
        />
      </AntdApp>,
    );

    const dialog = await screen.findByRole('dialog');
    await waitFor(() => {
      expect(within(dialog).getByText('仅修改当前时段，另一跨夜段保持独立')).toBeInTheDocument();
    });

    // 1) 选择仅删除当前时段
    fireEvent.click(within(dialog).getByRole('button', { name: /删\s*除/ }));
    expect((await screen.findAllByText('选择删除范围')).length).toBeGreaterThan(0);
    fireEvent.click(await screen.findByRole('button', { name: '仅删除当前时段' }));

    await waitFor(() => {
      expect(deleteFocusSession).toHaveBeenCalledWith('slice-main', { scope: 'single' });
    });
    expect(onSuccess).toHaveBeenCalledTimes(1);
    view1.unmount();

    // 2) 选择删除整次专注（共 2 段）
    (deleteFocusSession as any).mockClear();
    onSuccess.mockClear();
    const view2 = render(
      <AntdApp>
        <FocusRecordDetailModal
          visible
          onCancel={vi.fn()}
          onSuccess={onSuccess}
          record={sliceMain}
        />
      </AntdApp>,
    );
    const dialog2 = await screen.findByRole('dialog');
    await waitFor(() => {
      expect(within(dialog2).getByText('仅修改当前时段，另一跨夜段保持独立')).toBeInTheDocument();
    });
    fireEvent.click(within(dialog2).getByRole('button', { name: /删\s*除/ }));
    fireEvent.click(await screen.findByRole('button', { name: '删除整次专注（共 2 段）' }));

    await waitFor(() => {
      expect(deleteFocusSession).toHaveBeenCalledWith('slice-main', { scope: 'session' });
    });
    expect(onSuccess).toHaveBeenCalledTimes(1);
    view2.unmount();
  });

  it('LM-067: rejects whitespace-only focus tag in FocusRecordDetailModal', async () => {
    const record = {
      id: 'detail-ws-tag',
      date: '2026-06-10',
      startTime: '10:00',
      endTime: '10:30',
      duration: 30,
      tag: '原标题',
    };
    render(
      <AntdApp>
        <FocusRecordDetailModal visible onCancel={vi.fn()} onSuccess={vi.fn()} record={record} />
      </AntdApp>,
    );

    const dialog = await screen.findByRole('dialog');
    const tagInput = within(dialog).getByLabelText('专注内容');
    await waitFor(() => expect(tagInput).toHaveValue('原标题'));
    fireEvent.change(tagInput, { target: { value: '   ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /更\s*新/ }));

    expect(await within(dialog).findByText('请输入专注内容', undefined, { timeout: 5000 })).toBeInTheDocument();
  });

  it('destroys stale multi-slice delete confirm on record switch and preserves existing duration when clearing one time field', async () => {
    const destroyConfirm = vi.fn();
    const confirmSpy = vi.fn(() => ({ destroy: destroyConfirm }));
    const useAppSpy = vi.spyOn(AntdApp, 'useApp').mockReturnValue({
      message: { error: vi.fn(), success: vi.fn() } as any,
      modal: { confirm: confirmSpy } as any,
      notification: {} as any,
    });

    const sliceA1 = {
      id: 'slice-a1',
      sessionId: 'sess-a',
      date: '2026-03-19',
      startTime: '23:30',
      endTime: '00:00',
      duration: 90,
      tag: '记录A',
    };
    const sliceA2 = {
      id: 'slice-a2',
      sessionId: 'sess-a',
      date: '2026-03-20',
      startTime: '00:00',
      endTime: '00:30',
      duration: 30,
      tag: '记录A',
    };
    const recordB = {
      id: 'record-b',
      date: '2026-03-20',
      startTime: '10:00',
      endTime: '11:30',
      duration: 90,
      tag: '记录B',
    };
    (getDB as any).mockResolvedValue({
      tasks: [],
      habits: [],
      focusLogs: [sliceA1, sliceA2, recordB],
    });

    try {
      const { rerender } = render(
        <AntdApp>
          <FocusRecordDetailModal visible onCancel={vi.fn()} onSuccess={vi.fn()} record={sliceA1} />
        </AntdApp>,
      );

      const dialog = await screen.findByRole('dialog');
      await waitFor(() => {
        expect(within(dialog).getByText('仅修改当前时段，另一跨夜段保持独立')).toBeInTheDocument();
      });

      // 打开多段删除确认弹窗后直接切换 record -> 必须销毁旧确认弹窗避免误删旧记录
      fireEvent.click(within(dialog).getByRole('button', { name: /删\s*除/ }));
      expect(confirmSpy).toHaveBeenCalledTimes(1);

      rerender(
        <AntdApp>
          <FocusRecordDetailModal visible onCancel={vi.fn()} onSuccess={vi.fn()} record={recordB} />
        </AntdApp>,
      );
      expect(destroyConfirm).toHaveBeenCalled();

      // 编辑已有 90 分钟记录时清空结束时间，不得把原时长静默改写为 30 分钟
      const reopened = await screen.findByRole('dialog');
      await waitFor(() => {
        expect(within(reopened).getByRole('spinbutton')).toHaveValue('90');
      });
      const timeInputs = within(reopened).getAllByPlaceholderText('选择时间');
      const endPicker = timeInputs[1]?.closest('.ant-picker');
      const endClearBtn = endPicker?.querySelector('.ant-picker-clear') as HTMLElement | null;
      expect(endClearBtn).not.toBeNull();
      fireEvent.mouseDown(endClearBtn!);
      fireEvent.mouseUp(endClearBtn!);
      fireEvent.click(endClearBtn!);
      await waitFor(() => {
        expect(timeInputs[1]).toHaveValue('');
      });
      expect(within(reopened).getByRole('spinbutton')).toHaveValue('90');
    } finally {
      useAppSpy.mockRestore();
    }
  });
});
