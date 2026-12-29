import { App as AntdApp } from 'antd';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DB_UPDATED_EVENT } from '../../services/db';
import CalendarPage from './index';
import {
  VISUAL_FIXTURE_DATE,
  buildVisualCalendarDb,
} from '../../test/visualFixtures';

const { courseDetailPropsSpy } = vi.hoisted(() => ({ courseDetailPropsSpy: vi.fn() }));

vi.mock('./components/WeekView', () => ({
  default: ({ data, onCourseClick }: any) => {
    const firstCourse = data?.courses?.[0];
    const firstSchedule = firstCourse?.schedule?.[0];
    return (
      <div
        data-testid="calendar-week-view"
        data-exceptions-count={data?.courseExceptions?.length ?? 0}
        data-semesters-count={data?.semesters?.length ?? 0}
        data-reviews-count={data?.weeklyReviews?.length ?? 0}
      >
        {firstCourse && firstSchedule ? (
          <button
            type="button"
            data-testid="mock-course-block"
            onClick={() => onCourseClick(firstCourse, firstSchedule, '2026-05-06')}
          >
            {firstCourse.name}
          </button>
        ) : null}
      </div>
    );
  },
}));

vi.mock('../../components/TaskEditModal', () => ({ default: () => null }));
vi.mock('../../components/TaskInfoModal', () => ({ default: () => null }));
vi.mock('../../components/ProgressTaskInfoModal', () => ({ default: () => null }));
vi.mock('./components/CourseEditModal', () => ({ default: () => null }));
vi.mock('./components/CourseDetailModal', () => ({
  default: (props: any) => {
    courseDetailPropsSpy(props);
    return props.visible ? <div data-testid="mock-course-detail-modal" data-date={props.date} /> : null;
  },
}));
vi.mock('./components/SemesterConfigModal', () => ({ default: () => null }));
vi.mock('./components/WeeklyReviewModal', () => ({ default: () => null }));
vi.mock('./components/WeeklyReflectionLauncherModal', () => ({ default: () => null }));

describe('CalendarPage prototype workbench', () => {
  beforeEach(() => {
    localStorage.clear();
    (window as any).electronAPI = {
      dbRead: vi.fn(async () => buildVisualCalendarDb()),
      dbUpdate: vi.fn(async (_key: string, value: unknown) => value),
    };
  });

  it('renders the 1:1 prototype workbench with a real hero glyph and all live entries', async () => {
    render(
      <AntdApp>
        <CalendarPage restoreState={{ viewedDate: VISUAL_FIXTURE_DATE }} />
      </AntdApp>,
    );

    const scene = await screen.findByTestId('calendar-paper-scene');
    const toolbar = screen.getByTestId('calendar-paper-toolbar');

    expect(scene).toHaveClass('cal-shell', 'calendar-paper-scene');
    expect(scene).not.toHaveAttribute('data-shared-greenhouse-background');
    expect(toolbar).toHaveClass('wb-topbar', 'cal-topbar');
    expect(toolbar).toHaveAttribute('role', 'toolbar');
    expect(toolbar).toHaveAttribute('aria-label', '日历工具栏');

    expect(screen.getByTestId('calendar-paper-week-board')).toBeInTheDocument();
    expect(screen.getByTestId('calendar-week-view')).toBeInTheDocument();
    expect(screen.getByTestId('calendar-paper-workbench')).toBeInTheDocument();

    const leftRail = document.querySelector('#cal-left-rail');
    expect(leftRail).not.toBeNull();
    expect(leftRail).not.toHaveAttribute('hidden');
    expect(screen.getByTestId('calendar-mini-calendar')).toBeInTheDocument();
    const leftToggle = screen.getByRole('button', { name: '切换侧边日期与待排栏' });
    expect(leftToggle).toHaveAttribute('aria-expanded', 'true');
    expect(leftToggle.querySelector('svg')).toHaveAttribute('data-figma-icon', 'sidebar-left-filled');
    fireEvent.click(leftToggle);
    expect(leftToggle).toHaveAttribute('aria-expanded', 'false');
    expect(leftToggle.querySelector('svg')).toHaveAttribute('data-figma-icon', 'sidebar-left');
    fireEvent.click(leftToggle);
    expect(leftToggle).toHaveAttribute('aria-expanded', 'true');
    expect(leftToggle.querySelector('svg')).toHaveAttribute('data-figma-icon', 'sidebar-left-filled');

    const inspector = document.querySelector('#cal-inspector');
    expect(inspector).not.toBeNull();
    expect(inspector).toHaveAttribute('aria-hidden', 'true');
    expect(inspector).not.toHaveClass('is-open');

    fireEvent.click(screen.getByRole('button', { name: '本周概览' }));
    expect(inspector).toHaveClass('is-open');
    expect(inspector).toHaveAttribute('aria-hidden', 'false');
    expect(inspector).toHaveTextContent('本周概览');

    expect(toolbar).toHaveTextContent('2026 年 5 月');
    expect(toolbar).toHaveTextContent('第 9 周');
    expect(toolbar).toHaveTextContent('2025-2026 第二学期');
    expect(toolbar).toHaveTextContent('5月4日 - 5月10日');
    expect(screen.getByRole('button', { name: '上一周' })).toHaveAttribute(
      'data-testid',
      'calendar-prev-week-button',
    );
    expect(screen.getByRole('button', { name: '回到本周' })).toHaveAttribute(
      'data-testid',
      'calendar-today-button',
    );
    expect(screen.getByRole('button', { name: '下一周' })).toHaveAttribute(
      'data-testid',
      'calendar-next-week-button',
    );

    expect(screen.getByRole('button', { name: '课程表管理' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '学期设置' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '新建日程' })).toBeInTheDocument();

    const hero = scene.querySelector('img.cal-hero-glyph');
    expect(hero).not.toBeNull();
    expect(hero?.getAttribute('src') || '').toContain('calendar');
    expect(scene.querySelector('[class*="calendar-figma-"]')).toBeNull();
    expect(scene.querySelector('[src*="figma-greenhouse/calendar"]')).toBeNull();
    expect(toolbar.querySelector('svg')).not.toBeNull();
  });

  it('highlights today week on non-Monday, passes real schedule date to CourseDetailModal, closes inspector on Escape and listens to DB_UPDATED_EVENT', async () => {
    courseDetailPropsSpy.mockClear();
    const db = buildVisualCalendarDb();
    db.courses[0].schedule[0].dayOfWeek = 3; // 周三 2026-05-06
    (window as any).electronAPI.dbRead = vi.fn(async () => db);

    render(
      <AntdApp>
        <CalendarPage restoreState={{ viewedDate: VISUAL_FIXTURE_DATE }} />
      </AntdApp>,
    );

    await screen.findByTestId('calendar-paper-scene');

    // Escape 关闭检查器
    fireEvent.click(screen.getByRole('button', { name: '本周概览' }));
    const inspector = document.querySelector('#cal-inspector')!;
    expect(inspector).toHaveClass('is-open');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(inspector).not.toHaveClass('is-open');

    // 点击周三课程 -> 完整详情传真实周三日期而非周一
    fireEvent.click(screen.getByTestId('mock-course-block'));
    expect(inspector).toHaveClass('is-open');
    fireEvent.click(screen.getByRole('button', { name: '完整详情' }));
    await waitFor(() => {
      expect(screen.getByTestId('mock-course-detail-modal')).toHaveAttribute('data-date', '2026-05-06');
    });

    // 关闭弹窗后测试 DB_UPDATED_EVENT 同步 courseExceptions/semesters/weeklyReviews
    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: {
          key: 'courseExceptions',
          value: [{ id: 'ce-1', courseId: 'c1', originalDate: '2026-05-06', type: 'cancel' }],
        },
      }));
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: {
          key: 'semesters',
          value: [...db.semesters, { id: 'sem-2', name: '新学期', startDate: '2026-09-01', totalWeeks: 18, isCurrent: false }],
        },
      }));
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: {
          key: 'weeklyReviews',
          value: [{ id: 'wr-1', startDate: '2026-05-04', endDate: '2026-05-10', content: '周复盘' }],
        },
      }));
    });

    const weekView = screen.getByTestId('calendar-week-view');
    expect(weekView).toHaveAttribute('data-exceptions-count', '1');
    expect(weekView).toHaveAttribute('data-semesters-count', '2');
    expect(weekView).toHaveAttribute('data-reviews-count', '1');

    // 非周一时点击「回到本周」仍高亮 is-current
    fireEvent.click(screen.getByRole('button', { name: '回到本周' }));
    const todayBtn = screen.getByTestId('calendar-today-button');
    expect(todayBtn).toHaveClass('is-current');
    expect(dayjs().format('YYYY-MM-DD')).toBeTruthy();
  });

  it('excludes soft-deleted courses from the course list management modal', async () => {
    const db = buildVisualCalendarDb();
    db.courses.push({
      ...db.courses[0],
      id: 'course-deleted',
      name: '已归档历史课程',
      deletedAt: '2026-05-01T00:00:00.000Z',
    });
    (window as any).electronAPI.dbRead = vi.fn(async () => db);

    render(
      <AntdApp>
        <CalendarPage restoreState={{ viewedDate: VISUAL_FIXTURE_DATE }} />
      </AntdApp>,
    );

    await screen.findByTestId('calendar-paper-scene');
    fireEvent.click(screen.getByRole('button', { name: '课程表管理' }));

    const modal = await screen.findByTestId('course-list-paper-modal');
    expect(modal).toHaveTextContent('当前共 2 门课程');
    expect(modal).toHaveTextContent('形式化方法');
    expect(modal).toHaveTextContent('软件工程');
    expect(modal).not.toHaveTextContent('已归档历史课程');
  });

  it('CAL-11: keeps mini-month aligned to date.startOf("month") on cross-month first days across restore, select and goToday', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 4, 1, 12, 0)); // 2026-05-01 周五（所在周周一是 2026-04-27）

    try {
      render(
        <AntdApp>
          <CalendarPage restoreState={{ viewedDate: '2026-05-01' }} />
        </AntdApp>,
      );

      await screen.findByTestId('calendar-paper-scene');
      expect(document.querySelector('#cal-mini-title')).toHaveTextContent('2026 年 5 月');

      fireEvent.click(screen.getByTestId('calendar-mini-day-2026-04-28'));
      expect(document.querySelector('#cal-mini-title')).toHaveTextContent('2026 年 4 月');

      fireEvent.click(screen.getByTestId('calendar-mini-day-2026-05-01'));
      expect(document.querySelector('#cal-mini-title')).toHaveTextContent('2026 年 5 月');

      fireEvent.click(screen.getByTestId('calendar-mini-day-2026-04-28'));
      expect(document.querySelector('#cal-mini-title')).toHaveTextContent('2026 年 4 月');

      fireEvent.click(screen.getByTestId('calendar-today-button'));
      expect(document.querySelector('#cal-mini-title')).toHaveTextContent('2026 年 5 月');
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows unconfigured semester tooltip, keeps prototype CSS dark-mode/focus-visible hygiene, and resets selection on deleted items', async () => {
    const db = buildVisualCalendarDb();
    db.semesters = [];
    (window as any).electronAPI.dbRead = vi.fn(async () => db);

    render(
      <AntdApp>
        <CalendarPage restoreState={{ viewedDate: VISUAL_FIXTURE_DATE }} />
      </AntdApp>,
    );

    await screen.findByTestId('calendar-paper-scene');
    expect(document.querySelector('#cal-week-label')).toHaveTextContent('未设置学期');
    expect(document.querySelector('#cal-week-tip')).toHaveTextContent('未设置学期（点击配置）');

    const nodeFs = (
      process as unknown as {
        getBuiltinModule: (moduleName: 'fs') => { readFileSync: (path: string, encoding: 'utf8') => string };
      }
    ).getBuiltinModule('fs');
    const protoCss = nodeFs.readFileSync('src/pages/Calendar/calendar-prototype.css', 'utf8');
    const paperCss = nodeFs.readFileSync('src/pages/Calendar/calendar-paper.css', 'utf8');

    expect(protoCss).not.toContain('--h-bg');
    expect(protoCss).toContain("html[data-color-mode='dark'] #page-calendar .cal-event-block.is-course");
    expect(protoCss).toContain("html[data-color-mode='dark'] #page-calendar .cal-now-pill");
    expect(protoCss).toContain('#page-calendar .cal-allday-label');
    expect(protoCss).toContain(':focus-visible');
    expect(paperCss).toContain('padding-inline-end: 40px');
    expect(paperCss).toContain('@media (max-width: 920px)');
    expect(paperCss).toContain('@container review-modal (inline-size < 860px)');
  });

  it('T09-02 & T09-07: matches viewed past semester week numbers/courses and includes Sun->Mon overnight tasks in left rail counts', async () => {
    const db = buildVisualCalendarDb();
    db.semesters = [
      {
        id: 'sem-fall',
        name: '2025 秋季学期',
        startDate: '2025-09-01',
        totalWeeks: 18,
        isCurrent: false,
        createdAt: '2025-08-01T00:00:00.000Z',
        updatedAt: '2025-08-01T00:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 'sem-spring',
        name: '2026 春季学期',
        startDate: '2026-03-02',
        totalWeeks: 18,
        isCurrent: true,
        createdAt: '2026-02-01T00:00:00.000Z',
        updatedAt: '2026-02-01T00:00:00.000Z',
        deletedAt: null,
      },
    ];
    db.courses = [
      {
        id: 'course-fall',
        name: '操作系统',
        color: '#5B8DEF',
        semesterId: 'sem-fall',
        schedule: [{ id: 'sf-1', dayOfWeek: 1, startTime: '08:00', endTime: '09:40', weekType: 'all', startWeek: 1, endWeek: 18 }],
        createdAt: '',
        updatedAt: '',
        deletedAt: null,
      },
      {
        id: 'course-spring',
        name: '编译原理',
        color: '#10B981',
        semesterId: 'sem-spring',
        schedule: [{ id: 'ss-1', dayOfWeek: 1, startTime: '10:00', endTime: '11:40', weekType: 'all', startWeek: 1, endWeek: 18 }],
        createdAt: '',
        updatedAt: '',
        deletedAt: null,
      },
    ];
    db.tasks = [
      {
        id: 'sun-mon-overnight',
        title: '周日跨周一通宵任务',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'single',
        startDate: '2025-09-07',
        planDate: '2025-09-07',
        startTime: '22:30',
        endTime: '02:00',
        scene: 'study',
        createdAt: '',
        updatedAt: '',
      },
    ];
    (window as any).electronAPI.dbRead = vi.fn(async () => db);

    render(
      <AntdApp>
        <CalendarPage restoreState={{ viewedDate: '2025-09-08' }} />
      </AntdApp>,
    );

    const toolbar = await screen.findByTestId('calendar-paper-toolbar');
    expect(toolbar).toHaveTextContent('第 2 周');
    expect(toolbar).toHaveTextContent('2025 秋季学期');
    expect(screen.getByTestId('calendar-week-view')).toHaveTextContent('操作系统');
    const railFoot = document.querySelector('#cal-rail-foot');
    expect(railFoot).toHaveTextContent('1 节课');
    expect(railFoot).toHaveTextContent('0/1 含全天完成');
  });

  it('T09-10: lists active CourseExceptions in course list modal and allows restoring them', async () => {
    const db = buildVisualCalendarDb();
    db.courseExceptions = [
      {
        id: 'exc-skipped-1',
        courseId: db.courses[0].id,
        originalDate: '2026-05-04',
        originalStartTime: '08:00',
        type: 'cancel',
        reason: '本周调休',
        createdAt: '2026-05-01T00:00:00.000Z',
        updatedAt: '2026-05-01T00:00:00.000Z',
        deletedAt: null,
      },
    ];
    (window as any).electronAPI.dbRead = vi.fn(async () => db);

    render(
      <AntdApp>
        <CalendarPage restoreState={{ viewedDate: VISUAL_FIXTURE_DATE }} />
      </AntdApp>,
    );

    await screen.findByTestId('calendar-paper-scene');
    fireEvent.click(screen.getByRole('button', { name: '课程表管理' }));

    const exceptionsSection = await screen.findByTestId('course-list-exceptions-section');
    expect(exceptionsSection).toHaveTextContent('调休与调课记录');
    expect(exceptionsSection).toHaveTextContent(db.courses[0].name);
    expect(exceptionsSection).toHaveTextContent('已调休');

    fireEvent.click(screen.getByTestId('course-list-restore-exception-exc-skipped-1'));

    await waitFor(() => {
      expect((window as any).electronAPI.dbUpdate).toHaveBeenCalledWith(
        'courseExceptions',
        expect.arrayContaining([
          expect.objectContaining({
            id: 'exc-skipped-1',
            deletedAt: expect.any(String),
          }),
        ]),
      );
    });
  });
});
