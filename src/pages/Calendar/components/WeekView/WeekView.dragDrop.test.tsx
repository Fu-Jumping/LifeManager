import { fireEvent, render } from '@testing-library/react';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import isoWeek from 'dayjs/plugin/isoWeek';
import { describe, expect, it, vi } from 'vitest';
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
});
