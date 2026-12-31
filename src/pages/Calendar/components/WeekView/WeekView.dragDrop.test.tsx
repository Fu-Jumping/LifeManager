import { act, fireEvent, render } from '@testing-library/react';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import isoWeek from 'dayjs/plugin/isoWeek';
import { describe, expect, it, vi } from 'vitest';
import { findFirstAvailableSlot, resolveActiveCourseSessionsForWeek } from '../../utils';
import WeekView from './index';

dayjs.extend(isoWeek);

const TASK_MIME = 'application/x-lifemanager-task';

const buildData = () => ({
  tasks: [{
    id: 'timed-task',
    title: '保留时间的任务',
    status: 'todo',
    dateMode: 'single',
    startDate: '2026-05-04',
    planDate: '2026-05-04',
    startTime: '09:00',
    endTime: '10:30',
  }],
  taskOccurrences: [],
  courses: [],
  semesters: [],
  settings: { schedule: { startHour: 8, endHour: 22, startOfWeek: 1 } },
}) as any;

const buildDataTransfer = (taskId: string, duration = 45) => ({
  types: [TASK_MIME, 'text/plain'],
  getData: (type: string) => (
    type === TASK_MIME
      ? JSON.stringify({ taskId, duration, title: '保留时间的任务' })
      : taskId
  ),
});

const dropAt = (element: HTMLElement, clientY: number, dataTransfer: ReturnType<typeof buildDataTransfer>) => {
  const event = new MouseEvent('drop', { bubbles: true, cancelable: true, clientY });
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
  element.dispatchEvent(event);
};

describe('WeekView native drag contracts', () => {
  it('forwards an all-day drop without a time so the task becomes all-day', () => {
    const onTaskDrop = vi.fn();
    const { container } = render(
      <WeekView
        date={dayjs('2026-05-04')}
        data={buildData()}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={onTaskDrop}
      />,
    );

    const target = container.querySelector<HTMLElement>('.cal-allday-col[data-date="2026-05-08"]');
    expect(target).not.toBeNull();
    fireEvent.drop(target!, { dataTransfer: buildDataTransfer('timed-task') });
    expect(onTaskDrop).toHaveBeenCalledExactlyOnceWith('timed-task', '2026-05-08');
  });

  it('moves a dragged task into the timeline with a snapped time range', () => {
    const onTaskMove = vi.fn();
    const onTaskDrop = vi.fn();
    const { container } = render(
      <WeekView
        date={dayjs('2026-05-04')}
        data={buildData()}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={onTaskDrop}
        onTaskMove={onTaskMove}
      />,
    );

    const lane = container.querySelector<HTMLElement>('.cal-day-lane[data-date="2026-05-07"]');
    expect(lane).not.toBeNull();
    lane!.getBoundingClientRect = () => ({
      x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 780, width: 100, height: 780,
      toJSON: () => ({}),
    });

    dropAt(lane!, 104, buildDataTransfer('timed-task', 45));

    expect(onTaskMove).toHaveBeenCalledExactlyOnceWith('timed-task', '2026-05-07', '10:00', '10:45');
    expect(onTaskDrop).not.toHaveBeenCalled();
  });

  it('falls back to onTaskDrop with a start time when no move handler is supplied', () => {
    const onTaskDrop = vi.fn();
    const { container } = render(
      <WeekView
        date={dayjs('2026-05-04')}
        data={buildData()}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={onTaskDrop}
      />,
    );

    const lane = container.querySelector<HTMLElement>('.cal-day-lane[data-date="2026-05-06"]')!;
    lane.getBoundingClientRect = () => ({
      x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 780, width: 100, height: 780,
      toJSON: () => ({}),
    });

    dropAt(lane, 52, buildDataTransfer('timed-task', 60));

    expect(onTaskDrop).toHaveBeenCalledExactlyOnceWith('timed-task', '2026-05-06', '09:00');
  });

  it('preserves durations longer than 240 minutes, wraps late-evening drops, highlights all-day targets, and clears ghost on window dragend', () => {
    const onTaskMove = vi.fn();
    const { container } = render(
      <WeekView
        date={dayjs('2026-05-04')}
        data={buildData()}
        startHour={0}
        endHour={24}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
        onTaskMove={onTaskMove}
      />,
    );

    const lane = container.querySelector<HTMLElement>('.cal-day-lane[data-date="2026-05-07"]')!;
    lane.getBoundingClientRect = () => ({
      x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 1248, width: 100, height: 1248,
      toJSON: () => ({}),
    });

    // 300 分钟（5 小时）不再截断为 240 分钟
    dropAt(lane, 520, buildDataTransfer('timed-task', 300));
    expect(onTaskMove).toHaveBeenLastCalledWith('timed-task', '2026-05-07', '10:00', '15:00');

    // 晚间 22:00 拖入 180 分钟任务 -> 安全跨夜包裹到次日 01:00
    dropAt(lane, 22 * 52, buildDataTransfer('timed-task', 180));
    expect(onTaskMove).toHaveBeenLastCalledWith('timed-task', '2026-05-07', '22:00', '01:00');

    // dragover 高亮后由 window dragend 彻底清理
    const allDayCol = container.querySelector<HTMLElement>('.cal-allday-col[data-date="2026-05-07"]')!;
    fireEvent.dragOver(allDayCol, { dataTransfer: buildDataTransfer('timed-task', 60) });
    expect(allDayCol).toHaveClass('is-drop-target');
    const dragOverEvent = new MouseEvent('dragover', { bubbles: true, cancelable: true, clientY: 520 });
    Object.defineProperty(dragOverEvent, 'dataTransfer', { value: buildDataTransfer('timed-task', 60) });
    fireEvent(lane, dragOverEvent);
    expect(lane).toHaveClass('is-drop-target');
    expect(container.querySelector('.cal-ghost.is-drop')).not.toBeNull();

    fireEvent(window, new Event('dragend'));
    expect(allDayCol).not.toHaveClass('is-drop-target');
    expect(lane).not.toHaveClass('is-drop-target');
    expect(container.querySelector('.cal-ghost.is-drop')).toBeNull();
  });

  it('CALFOC-2: makes all-day task pills (including recurring occurrences) draggable back into the timeline', () => {
    const onTaskMove = vi.fn();
    const data = buildData();
    data.tasks = [
      {
        id: 'rec-allday',
        title: '每日复盘',
        status: 'todo',
        dateMode: 'recurring',
        startDate: '2026-05-04',
        recurringRule: { frequency: 'daily', interval: 1 },
        estimatedTime: 45,
      },
    ];
    const { container } = render(
      <WeekView
        date={dayjs('2026-05-04')}
        data={data}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
        onTaskMove={onTaskMove}
      />,
    );

    const mondayPill = container.querySelector<HTMLElement>('.cal-allday-col[data-date="2026-05-04"] .cal-allpill');
    expect(mondayPill).not.toBeNull();
    expect(mondayPill).toHaveAttribute('draggable', 'true');

    const store = new Map<string, string>();
    fireEvent.dragStart(mondayPill!, {
      dataTransfer: {
        effectAllowed: '',
        setData: (type: string, value: string) => store.set(type, value),
      },
    });
    expect(document.body).toHaveClass('is-cal-dragging');

    const lane = container.querySelector<HTMLElement>('.cal-day-lane[data-date="2026-05-04"]')!;
    lane.getBoundingClientRect = () => ({
      x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 780, width: 100, height: 780,
      toJSON: () => ({}),
    });

    dropAt(lane, 104, {
      types: [TASK_MIME, 'text/plain'],
      getData: (type: string) => store.get(type) ?? '',
    });

    expect(onTaskMove).toHaveBeenCalledExactlyOnceWith('rec-allday:2026-05-04', '2026-05-04', '10:00', '10:45');
    fireEvent(window, new Event('dragend'));
    expect(document.body).not.toHaveClass('is-cal-dragging');
  });

  it('CALFOC-1: moves cross-day rescheduled courses to newDate (including makeup week beyond totalWeeks), isolates multi-slot same-day exceptions by originalStartTime, and respects moved classes in findFirstAvailableSlot', () => {
    const onCourseClick = vi.fn();
    const semester = {
      id: 'sem-1',
      name: '2026 春',
      startDate: '2026-05-04',
      totalWeeks: 2,
      isCurrent: true,
      createdAt: '',
      updatedAt: '',
      deletedAt: null,
    };
    const course = {
      id: 'course-multi',
      name: '高等数学',
      color: '#3d6cb9',
      semesterId: 'sem-1',
      schedule: [
        { id: 'slot-am', dayOfWeek: 1, startTime: '08:00', endTime: '09:40', location: 'A101', weekType: 'all', startWeek: 1, endWeek: 2 },
        { id: 'slot-pm', dayOfWeek: 1, startTime: '14:00', endTime: '15:40', location: 'A102', weekType: 'all', startWeek: 1, endWeek: 2 },
      ],
    };
    const exceptions = [
      // Week 1 周一早课跨日调至周二 10:00-11:40 B202
      {
        id: 'exc-move-am',
        courseId: 'course-multi',
        originalDate: '2026-05-04',
        originalStartTime: '08:00',
        type: 'modify',
        newDate: '2026-05-05',
        newStartTime: '10:00',
        newEndTime: '11:40',
        newLocation: 'B202',
        createdAt: '',
        updatedAt: '',
        deletedAt: null,
      },
      // Week 1 周一下午课停课，不应影响早课调课
      {
        id: 'exc-cancel-pm',
        courseId: 'course-multi',
        originalDate: '2026-05-04',
        originalStartTime: '14:00',
        type: 'cancel',
        reason: '下午调休',
        createdAt: '',
        updatedAt: '',
        deletedAt: null,
      },
      // Week 2 周一早课调至学期外补课周（Week 3 周一 2026-05-18）
      {
        id: 'exc-makeup-w3',
        courseId: 'course-multi',
        originalDate: '2026-05-11',
        originalStartTime: '08:00',
        type: 'modify',
        newDate: '2026-05-18',
        newStartTime: '15:00',
        newEndTime: '16:40',
        newLocation: 'C305',
        createdAt: '',
        updatedAt: '',
        deletedAt: null,
      },
    ];

    const data = buildData();
    data.semesters = [semester];
    data.courses = [course];
    data.courseExceptions = exceptions;
    data.tasks = [];

    const { container, rerender } = render(
      <WeekView
        date={dayjs('2026-05-04')}
        data={data}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={onCourseClick}
        onTaskDrop={vi.fn()}
      />,
    );

    // 原周一：早课已调走、下午课已停课 -> 周一应无任何课块
    const mondayLane = container.querySelector('.cal-day-lane[data-date="2026-05-04"]')!;
    expect(mondayLane.querySelectorAll('.cal-event-block.is-course')).toHaveLength(0);

    // 周二：出现调入的早课（10:00–11:40 B202）
    const tuesdayLane = container.querySelector('.cal-day-lane[data-date="2026-05-05"]')!;
    const movedBlock = tuesdayLane.querySelector<HTMLElement>('.cal-event-block.is-course');
    expect(movedBlock).not.toBeNull();
    expect(movedBlock).toHaveTextContent('高等数学');
    expect(movedBlock).toHaveTextContent('10:00 – 11:40');
    expect(movedBlock).toHaveTextContent('B202');

    fireEvent.click(movedBlock!);
    expect(onCourseClick).toHaveBeenCalledWith(course, course.schedule[0], '2026-05-04');

    // findFirstAvailableSlot：周一 08:00 空出，周二 10:00-11:40 被调入课程占用
    const week1Days = Array.from({ length: 7 }, (_, i) => dayjs('2026-05-04').add(i, 'day'));
    const week1Sessions = resolveActiveCourseSessionsForWeek([course] as any, week1Days, 1, exceptions as any, semester as any);
    const monSlot = findFirstAvailableSlot({
      dateStr: '2026-05-04',
      durationMinutes: 60,
      startHour: 8,
      endHour: 22,
      courseSessions: week1Sessions,
      tasks: [],
    });
    expect(monSlot).toEqual({ date: '2026-05-04', start: '08:00', end: '09:00' });

    const tueSlot = findFirstAvailableSlot({
      dateStr: '2026-05-05',
      durationMinutes: 60,
      startHour: 10,
      endHour: 22,
      courseSessions: week1Sessions,
      tasks: [],
    });
    expect(tueSlot).toEqual({ date: '2026-05-05', start: '11:45', end: '12:45' });

    // Week 2：周一早课已调走至 Week 3，下午课正常保留
    rerender(
      <WeekView
        date={dayjs('2026-05-11')}
        data={data}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={onCourseClick}
        onTaskDrop={vi.fn()}
      />,
    );
    const week2MonBlocks = container.querySelectorAll('.cal-day-lane[data-date="2026-05-11"] .cal-event-block.is-course');
    expect(week2MonBlocks).toHaveLength(1);
    expect(week2MonBlocks[0]).toHaveTextContent('14:00 – 15:40');

    // Week 3（超出 totalWeeks=2 的补课周）：调入的课正常显示
    rerender(
      <WeekView
        date={dayjs('2026-05-18')}
        data={data}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={onCourseClick}
        onTaskDrop={vi.fn()}
      />,
    );
    const week3MonBlocks = container.querySelectorAll('.cal-day-lane[data-date="2026-05-18"] .cal-event-block.is-course');
    expect(week3MonBlocks).toHaveLength(1);
    expect(week3MonBlocks[0]).toHaveTextContent('15:00 – 16:40');
    expect(week3MonBlocks[0]).toHaveTextContent('C305');
  });

  it('CALFOC-10: clamps bottom resize at endHour=24 to 23:59 instead of 24:00 and keeps resize handles when re-rendered', () => {
    const onTaskResize = vi.fn();
    const data = buildData();
    data.tasks = [
      {
        id: 'late-resize-task',
        title: '晚间冲刺任务',
        status: 'todo',
        dateMode: 'single',
        startDate: '2026-05-04',
        planDate: '2026-05-04',
        startTime: '22:00',
        endTime: '23:00',
      },
    ];
    data.settings = { schedule: { startHour: 0, endHour: 24, startOfWeek: 1 } };

    const { container, rerender } = render(
      <WeekView
        date={dayjs('2026-05-04')}
        data={data}
        startHour={0}
        endHour={24}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
        onTaskResize={onTaskResize}
      />,
    );

    const bottomHandle = container.querySelector<HTMLElement>('.cal-ev__resize[data-resize="bottom"]');
    expect(bottomHandle).not.toBeNull();
    fireEvent.pointerDown(bottomHandle!, { clientY: 100 });
    fireEvent.pointerMove(window, { clientY: 300 });
    fireEvent.pointerUp(window, { clientY: 300 });

    expect(onTaskResize).toHaveBeenCalledExactlyOnceWith('late-resize-task', '22:00', '23:59');

    // 保存为 22:00–23:59 后重新渲染：仍是当日任务（非跨夜），保留双侧拖拽手柄，且向上缩 15 分钟对齐到 23:45
    onTaskResize.mockClear();
    const updatedData = {
      ...data,
      tasks: [{ ...data.tasks[0], endTime: '23:59' }],
    };
    rerender(
      <WeekView
        date={dayjs('2026-05-04')}
        data={updatedData}
        startHour={0}
        endHour={24}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
        onTaskResize={onTaskResize}
      />,
    );

    const updatedBlock = container.querySelector<HTMLElement>('.cal-day-lane[data-date="2026-05-04"] .cal-event-block');
    expect(updatedBlock).not.toBeNull();
    expect(updatedBlock).not.toHaveClass('is-overnight');
    expect(updatedBlock!.querySelectorAll('.cal-ev__resize')).toHaveLength(2);

    const updatedBottomHandle = updatedBlock!.querySelector<HTMLElement>('.cal-ev__resize[data-resize="bottom"]')!;
    fireEvent.pointerDown(updatedBottomHandle, { clientY: 100 });
    fireEvent.pointerMove(window, { clientY: 87 }); // -15min (52px/h -> 13px)
    fireEvent.pointerUp(window, { clientY: 87 });
    expect(onTaskResize).toHaveBeenCalledExactlyOnceWith('late-resize-task', '22:00', '23:45');
  });

  it('CAL-16: suppresses synthetic click on event block immediately after shrink-resize without blocking subsequent normal clicks', async () => {
    const onTaskResize = vi.fn();
    const onTaskClick = vi.fn();
    const data = buildData();

    const { container } = render(
      <WeekView
        date={dayjs('2026-05-04')}
        data={data}
        onTaskCheck={vi.fn()}
        onTaskClick={onTaskClick}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
        onTaskResize={onTaskResize}
      />,
    );

    const block = container.querySelector<HTMLElement>('.cal-day-lane[data-date="2026-05-04"] .cal-event-block')!;
    const bottomHandle = block.querySelector<HTMLElement>('.cal-ev__resize[data-resize="bottom"]')!;

    fireEvent.pointerDown(bottomHandle, { clientY: 150 });
    fireEvent.pointerMove(window, { clientY: 124 }); // shrink by 30 min
    fireEvent.pointerUp(window, { clientY: 124 });
    // Chromium fires synthetic click on lowest common ancestor (.cal-event-block) right after pointerup
    fireEvent.click(block);

    expect(onTaskResize).toHaveBeenCalledTimes(1);
    expect(onTaskClick).not.toHaveBeenCalled();

    // After the microtask/macrotask tick, normal clicks on the block work again
    await new Promise((resolve) => setTimeout(resolve, 10));
    fireEvent.click(block);
    expect(onTaskClick).toHaveBeenCalledTimes(1);
  });

  it('CAL-22: restores inline composer and typed draft when onQuickCreate rejects', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const onQuickCreate = vi.fn().mockRejectedValueOnce(new Error('DB write blocked'));
    try {
      const { container } = render(
        <WeekView
          date={dayjs('2026-05-04')}
          data={buildData()}
          onTaskCheck={vi.fn()}
          onTaskClick={vi.fn()}
          onCourseClick={vi.fn()}
          onTaskDrop={vi.fn()}
          onQuickCreate={onQuickCreate}
        />,
      );

      const addAllDayBtn = container.querySelector<HTMLElement>('.cal-allday-col[data-date="2026-05-04"] .cal-allday-plus')!;
      fireEvent.click(addAllDayBtn);

      const input = container.querySelector<HTMLInputElement>('.cal-composer input')!;
      fireEvent.change(input, { target: { value: '保留我的草稿标题' } });
      fireEvent.keyDown(input, { key: 'Enter' });

      await new Promise((resolve) => setTimeout(resolve, 10));
      const restoredInput = container.querySelector<HTMLInputElement>('.cal-composer input');
      expect(onQuickCreate).toHaveBeenCalledTimes(1);
      expect(restoredInput).not.toBeNull();
      expect(restoredInput?.value).toBe('保留我的草稿标题');
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('T09-03: clears body.is-cal-dragging on all onDrop paths even when dragged source unmounts before dragend and on global window drop', () => {
    const data = buildData();
    data.tasks = [
      {
        id: 'allday-unmount-task',
        title: '全天待拖入时段',
        status: 'todo',
        dateMode: 'single',
        startDate: '2026-05-04',
        planDate: '2026-05-04',
        estimatedTime: 60,
      },
    ];

    const onTaskMove = vi.fn();
    const onTaskDrop = vi.fn();
    const { container, rerender } = render(
      <WeekView
        date={dayjs('2026-05-04')}
        data={data}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={onTaskDrop}
        onTaskMove={(taskId, dateStr, startTime, endTime) => {
          onTaskMove(taskId, dateStr, startTime, endTime);
          // 模拟拖拽投放后源全天卡片立即卸载，浏览器不再触发 dragend
          rerender(
            <WeekView
              date={dayjs('2026-05-04')}
              data={{
                ...data,
                tasks: [{ ...data.tasks[0], startDate: dateStr, planDate: dateStr, startTime, endTime }],
              }}
              onTaskCheck={vi.fn()}
              onTaskClick={vi.fn()}
              onCourseClick={vi.fn()}
              onTaskDrop={onTaskDrop}
              onTaskMove={onTaskMove}
            />,
          );
        }}
      />,
    );

    const pill = container.querySelector<HTMLElement>('.cal-allday-col[data-date="2026-05-04"] .cal-allpill')!;
    const store = new Map<string, string>();
    fireEvent.dragStart(pill, {
      dataTransfer: {
        effectAllowed: '',
        setData: (type: string, value: string) => store.set(type, value),
      },
    });
    expect(document.body).toHaveClass('is-cal-dragging');

    const lane = container.querySelector<HTMLElement>('.cal-day-lane[data-date="2026-05-04"]')!;
    lane.getBoundingClientRect = () => ({
      x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 780, width: 100, height: 780,
      toJSON: () => ({}),
    });

    dropAt(lane, 104, {
      types: [TASK_MIME, 'text/plain'],
      getData: (type: string) => store.get(type) ?? '',
    });
    expect(onTaskMove).toHaveBeenCalledTimes(1);
    expect(document.body).not.toHaveClass('is-cal-dragging');

    // 全天格 drop 空载荷与有效载荷路径也必须移除 is-cal-dragging
    const allDayTarget = container.querySelector<HTMLElement>('.cal-allday-col[data-date="2026-05-05"]')!;
    document.body.classList.add('is-cal-dragging');
    fireEvent.drop(allDayTarget, {
      dataTransfer: { types: [], getData: () => '' },
    });
    expect(document.body).not.toHaveClass('is-cal-dragging');

    // 落在非目标区域触发全局 window drop 时同样兜底清理
    document.body.classList.add('is-cal-dragging');
    fireEvent(window, new Event('drop'));
    expect(document.body).not.toHaveClass('is-cal-dragging');
  });

  it('T09-04: does not synthesize orphaned ghost makeup sessions when a regular course slot was moved or removed', () => {
    const semester = {
      id: 'sem-1',
      name: '2026 春',
      startDate: '2026-05-04',
      totalWeeks: 16,
      isCurrent: true,
      createdAt: '',
      updatedAt: '',
      deletedAt: null,
    };
    const staleException = {
      id: 'exc-stale',
      courseId: 'course-1',
      originalDate: '2026-05-04',
      originalStartTime: '14:00',
      type: 'modify' as const,
      newDate: '2026-05-05',
      newStartTime: '10:00',
      newEndTime: '11:40',
      createdAt: '',
      updatedAt: '',
      deletedAt: null,
    };
    const week1Days = Array.from({ length: 7 }, (_, i) => dayjs('2026-05-04').add(i, 'day'));

    // 1. 常规时段已从 14:00 改到 14:30 -> 周一显示 14:30，周二不再合成 10:00 幽灵补课
    const editedTimeCourse = {
      id: 'course-1',
      name: '高等数学',
      color: '#3d6cb9',
      semesterId: 'sem-1',
      schedule: [
        { id: 'slot-pm', dayOfWeek: 1, startTime: '14:30', endTime: '16:10', weekType: 'all' as const, startWeek: 1, endWeek: 16 },
      ],
      createdAt: '',
      updatedAt: '',
      deletedAt: null,
    };
    const editedSessions = resolveActiveCourseSessionsForWeek([editedTimeCourse] as any, week1Days, 1, [staleException] as any, semester as any);
    expect(editedSessions).toHaveLength(1);
    expect(editedSessions[0]).toMatchObject({ dateStr: '2026-05-04', startTime: '14:30', isRescheduledIn: false });

    // 2. 周一时段被删，仅保留周三时段 -> 不再把周一调课错挂到周三或合成幽灵课
    const movedDayCourse = {
      ...editedTimeCourse,
      schedule: [
        { id: 'slot-wed', dayOfWeek: 3, startTime: '14:00', endTime: '15:40', weekType: 'all' as const, startWeek: 1, endWeek: 16 },
      ],
    };
    const movedSessions = resolveActiveCourseSessionsForWeek([movedDayCourse] as any, week1Days, 1, [staleException] as any, semester as any);
    expect(movedSessions).toHaveLength(1);
    expect(movedSessions[0]).toMatchObject({ dateStr: '2026-05-06', startTime: '14:00', isRescheduledIn: false });

    // 3. 常规时段被改为周次不包含第 1 周 -> 第 1 周原调课不合成幽灵课
    const narrowedWeekCourse = {
      ...editedTimeCourse,
      schedule: [
        { id: 'slot-pm', dayOfWeek: 1, startTime: '14:00', endTime: '15:40', weekType: 'all' as const, startWeek: 3, endWeek: 16 },
      ],
    };
    const narrowedSessions = resolveActiveCourseSessionsForWeek([narrowedWeekCourse] as any, week1Days, 1, [staleException] as any, semester as any);
    expect(narrowedSessions).toHaveLength(0);
  });

  it('LM-081 (Q9): renders 次日 label on drag-over preview ghost when range crosses midnight or dayStartHour', () => {
    const data = buildData();
    data.settings = { schedule: { startHour: 0, endHour: 24, startOfWeek: 1, dayStartHour: 4 } };
    const { container } = render(
      <WeekView
        date={dayjs('2026-05-04')}
        data={data}
        startHour={0}
        endHour={24}
        dayStartHour={4}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
      />,
    );

    const lane = container.querySelector<HTMLElement>('.cal-day-lane[data-date="2026-05-04"]')
      ?? container.querySelector<HTMLElement>('[data-date="2026-05-04"].cal-lane')
      ?? container.querySelector<HTMLElement>('.cal-col-body[data-date="2026-05-04"]');
    expect(lane).not.toBeNull();
    vi.spyOn(lane!, 'getBoundingClientRect').mockReturnValue({
      top: 0,
      left: 0,
      right: 120,
      bottom: 24 * 52,
      width: 120,
      height: 24 * 52,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    // 23:00 拖入 120 分钟 -> 跨午夜到次日 01:00
    act(() => {
      const dragEvent = new MouseEvent('dragover', {
        bubbles: true,
        cancelable: true,
        clientY: 23 * 52,
      });
      Object.defineProperty(dragEvent, 'dataTransfer', {
        value: buildDataTransfer('timed-task', 120),
      });
      lane!.dispatchEvent(dragEvent);
    });

    const ghost = container.querySelector('.cal-ghost.is-drop');
    expect(ghost).not.toBeNull();
    expect(ghost?.textContent).toContain('次日');
    expect(ghost?.textContent).toContain('跨夜');

    // 03:00 拖入 120 分钟 -> 跨越用户设定的换日时间 04:00 到 05:00
    act(() => {
      const switchEvent = new MouseEvent('dragover', {
        bubbles: true,
        cancelable: true,
        clientY: 3 * 52,
      });
      Object.defineProperty(switchEvent, 'dataTransfer', {
        value: buildDataTransfer('timed-task', 120),
      });
      lane!.dispatchEvent(switchEvent);
    });

    const switchGhost = container.querySelector('.cal-ghost.is-drop');
    expect(switchGhost?.textContent).toContain('跨换日点');
    expect(switchGhost?.textContent).not.toContain('次日');
  });

  it('TM-75: preserves endTime 24:00 when resizing the top edge instead of clamping to 23:59', () => {
    const onTaskResize = vi.fn();
    const data = buildData();
    data.tasks = [
      {
        ...data.tasks[0],
        id: 'midnight-end-task',
        startDate: '2026-05-04',
        planDate: '2026-05-04',
        startTime: '22:00',
        endTime: '24:00',
        estimatedTime: 120,
      },
    ];

    const { container } = render(
      <WeekView
        date={dayjs('2026-05-04')}
        data={data}
        startHour={0}
        endHour={24}
        onTaskCheck={vi.fn()}
        onTaskClick={vi.fn()}
        onCourseClick={vi.fn()}
        onTaskDrop={vi.fn()}
        onTaskResize={onTaskResize}
      />,
    );

    const block = container.querySelector<HTMLElement>('.cal-day-lane[data-date="2026-05-04"] .cal-event-block');
    expect(block).not.toBeNull();
    const topHandle = block!.querySelector<HTMLElement>('.cal-ev__resize[data-resize="top"]')!;
    fireEvent.pointerDown(topHandle, { clientY: 100 });
    fireEvent.pointerMove(window, { clientY: 87 }); // -15min -> 21:45
    fireEvent.pointerUp(window, { clientY: 87 });

    expect(onTaskResize).toHaveBeenCalledExactlyOnceWith('midnight-end-task', '21:45', '24:00');
  });

  it('R4: preserves 24:00 on drag-create to midnight, cancels drag-create on Escape, honors settings dayStartHour on dragover, and guards stale composer rejection', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const data = buildData();
      data.settings = { schedule: { startHour: 0, endHour: 24, startOfWeek: 1, dayStartHour: 4 } };

      let rejectFirstCreate!: (err: Error) => void;
      const onQuickCreate = vi.fn()
        .mockImplementationOnce(() => new Promise((_, reject) => { rejectFirstCreate = reject; }))
        .mockResolvedValue(undefined);

      const { container } = render(
        <WeekView
          date={dayjs('2026-05-04')}
          data={data}
          startHour={0}
          endHour={24}
          onTaskCheck={vi.fn()}
          onTaskClick={vi.fn()}
          onCourseClick={vi.fn()}
          onTaskDrop={vi.fn()}
          onQuickCreate={onQuickCreate}
        />,
      );

      const lane = container.querySelector<HTMLElement>('.cal-day-lane[data-date="2026-05-04"]')!;
      vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue({
        top: 0,
        left: 0,
        right: 120,
        bottom: 24 * 52,
        width: 120,
        height: 24 * 52,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });

      // 1. Dragover uses data.settings.schedule.dayStartHour=4 even when dayStartHour prop is omitted
      act(() => {
        const switchEvent = new MouseEvent('dragover', {
          bubbles: true,
          cancelable: true,
          clientY: 3 * 52,
        });
        Object.defineProperty(switchEvent, 'dataTransfer', {
          value: buildDataTransfer('timed-task', 120),
        });
        lane.dispatchEvent(switchEvent);
      });
      expect(container.querySelector('.cal-ghost.is-drop')?.textContent).toContain('跨换日点');

      // 2. Escape cancels drag-create without opening composer
      fireEvent.pointerDown(lane, { button: 0, clientY: 10 * 52, pointerId: 1 });
      fireEvent.pointerMove(window, { clientY: 11 * 52, pointerId: 1 });
      expect(container.querySelector('.cal-ghost.is-draft')).not.toBeNull();
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(container.querySelector('.cal-ghost.is-draft')).toBeNull();
      expect(container.querySelector('.cal-composer')).toBeNull();

      // 3. Drag-creating 23:45-24:00 emits endTime='24:00' (not '23:59')
      fireEvent.pointerDown(lane, { button: 0, clientY: 23.75 * 52, pointerId: 2 });
      fireEvent.pointerMove(window, { clientY: 24 * 52, pointerId: 2 });
      expect(container.querySelector('.cal-ghost.is-draft')?.textContent).toContain('24:00');
      fireEvent.pointerUp(window, { clientY: 24 * 52, pointerId: 2 });

      const firstInput = container.querySelector<HTMLInputElement>('.cal-composer input')!;
      expect(container.querySelector('.cal-composer__hint')?.textContent).toContain('24:00');
      fireEvent.change(firstInput, { target: { value: '午夜冲刺' } });
      fireEvent.keyDown(firstInput, { key: 'Enter' });
      expect(onQuickCreate).toHaveBeenCalledWith(expect.objectContaining({
        title: '午夜冲刺',
        date: '2026-05-04',
        startTime: '23:45',
        endTime: '24:00',
      }));

      // 4. Opening a new composer before first async create rejects must NOT be overwritten by the stale catch
      const plusBtn = container.querySelector<HTMLElement>('.cal-allday-col[data-date="2026-05-05"] .cal-allday-plus')!;
      fireEvent.click(plusBtn);
      const secondInput = container.querySelector<HTMLInputElement>('.cal-composer input')!;
      fireEvent.change(secondInput, { target: { value: '新全天事项' } });

      await act(async () => {
        rejectFirstCreate(new Error('network fail'));
        await Promise.resolve();
      });
      expect(container.querySelector<HTMLInputElement>('.cal-composer input')?.value).toBe('新全天事项');
    } finally {
      errorSpy.mockRestore();
    }
  });
});
