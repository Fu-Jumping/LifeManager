import { App as AntdApp } from 'antd';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CalendarPage from './index';
import {
  VISUAL_FIXTURE_DATE,
  buildVisualCalendarDb,
} from '../../test/visualFixtures';

vi.mock('./components/WeekView', () => ({
  default: () => <div data-testid="calendar-week-view" />,
}));

vi.mock('../../components/TaskEditModal', () => ({ default: () => null }));
vi.mock('../../components/TaskInfoModal', () => ({ default: () => null }));
vi.mock('../../components/ProgressTaskInfoModal', () => ({ default: () => null }));
vi.mock('./components/CourseEditModal', () => ({ default: () => null }));
vi.mock('./components/CourseDetailModal', () => ({ default: () => null }));
vi.mock('./components/SemesterConfigModal', () => ({ default: () => null }));
vi.mock('./components/WeeklyReviewModal', () => ({ default: () => null }));
vi.mock('./components/WeeklyReflectionLauncherModal', () => ({ default: () => null }));

describe('CalendarPage paper workbench', () => {
  beforeEach(() => {
    (window as any).electronAPI = {
      dbRead: vi.fn(async () => buildVisualCalendarDb()),
      dbUpdate: vi.fn(async (_key: string, value: unknown) => value),
    };
  });

  it('renders a paper workbench with every calendar entry and no greenhouse assets', async () => {
    render(
      <AntdApp>
        <CalendarPage restoreState={{ viewedDate: VISUAL_FIXTURE_DATE }} />
      </AntdApp>,
    );

    const scene = await screen.findByTestId('calendar-paper-scene');
    const page = screen.getByTestId('calendar-paper-page');
    const toolbar = screen.getByTestId('calendar-paper-toolbar');

    expect(scene).toHaveClass('calendar-paper-scene');
    // 负向守卫：确认已删除的温室共享背景属性不再出现。
    expect(scene).not.toHaveAttribute('data-shared-greenhouse-background');
    expect(page).toHaveClass('paper-page', 'paper-page--workbench', 'calendar-paper-page');
    expect(toolbar).toHaveAttribute('role', 'toolbar');
    expect(toolbar).toHaveAttribute('aria-label', '日历工具栏');
    expect(screen.getByTestId('calendar-paper-week-board')).toBeInTheDocument();
    expect(screen.getByTestId('calendar-week-view')).toBeInTheDocument();

    expect(toolbar).toHaveTextContent('2026-05');
    expect(toolbar).toHaveTextContent('第 9 周');
    expect(toolbar).toHaveTextContent('2025-2026 第二学期');
    expect(toolbar).toHaveTextContent('05-04 - 05-10');
    expect(screen.getByRole('button', { name: '上一周' })).toHaveAttribute(
      'data-testid',
      'calendar-prev-week-button',
    );
    expect(screen.getByRole('button', { name: '今天' })).toHaveAttribute(
      'data-testid',
      'calendar-today-button',
    );
    expect(screen.getByRole('button', { name: '下一周' })).toHaveAttribute(
      'data-testid',
      'calendar-next-week-button',
    );
    expect(screen.getByRole('button', { name: 'AI 助手' })).toHaveAttribute(
      'data-testid',
      'calendar-ai-chat-entry',
    );
    expect(screen.getByRole('button', { name: '新建任务' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '课程管理' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '本周总结' })).toHaveAttribute(
      'data-testid',
      'calendar-open-weekly-review',
    );
    expect(screen.getByRole('button', { name: '学期设置' })).toBeInTheDocument();

    expect(scene.querySelector('img')).toBeNull();
    expect(scene.querySelector('[class*="calendar-figma-"]')).toBeNull();
    // 负向守卫：确认已删除的温室素材路径不再出现。
    expect(scene.querySelector('[src*="figma-greenhouse/calendar"]')).toBeNull();
    expect(toolbar.querySelector('svg')).not.toBeNull();
  });
});
