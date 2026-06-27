import { App as AntdApp } from 'antd';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CalendarPage from './index';
import {
  FIGMA_GREENHOUSE_DATE,
  buildFigmaGreenhouseCalendarDb,
} from '../../test/figmaGreenhouseFixtures';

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

describe('CalendarPage Figma greenhouse scene', () => {
  beforeEach(() => {
    (window as any).electronAPI = {
      dbRead: vi.fn(async () => buildFigmaGreenhouseCalendarDb()),
      dbUpdate: vi.fn(async (_key: string, value: unknown) => value),
    };
  });

  it('renders the full-bleed Figma scene root and toolbar bitmap assets', async () => {
    render(
      <AntdApp>
        <CalendarPage restoreState={{ viewedDate: FIGMA_GREENHOUSE_DATE }} />
      </AntdApp>,
    );

    const scene = await screen.findByTestId('calendar-figma-scene');
    expect(scene).toHaveClass('calendar-figma-scene');
    expect(scene).toHaveAttribute('data-shared-greenhouse-background', 'true');
    expect(scene.getAttribute('style') || '').not.toContain('mpj7mav3-z76b2cl.png');
    expect(scene.getAttribute('style') || '').not.toContain('garden-ground');
    expect(scene.getAttribute('style') || '').not.toContain('.figma');

    expect(screen.queryByTestId('calendar-figma-toolbar-month-decor')).not.toBeInTheDocument();
    expect(screen.getByTestId('calendar-figma-toolbar-plant')).toHaveAttribute(
      'src',
      expect.stringContaining('mpj7mav3-u8kj4o6.png'),
    );
    expect(screen.getByTestId('calendar-figma-toolbar-prev-icon')).toHaveAttribute(
      'data-figma-asset-name',
      'mpj7maup-inswlj4.png',
    );
    expect(screen.getByTestId('calendar-figma-toolbar-next-icon')).toHaveAttribute(
      'data-figma-asset-name',
      'mpj7maup-inswlj4.png',
    );
    expect(screen.getByTestId('calendar-figma-toolbar-prev-icon')).toHaveClass(
      'calendar-figma-toolbar__nav-icon--prev',
    );
    expect(screen.getByTestId('calendar-figma-toolbar-prev-icon')).not.toHaveClass(
      'calendar-figma-toolbar__nav-icon--next',
    );
    expect(screen.getByTestId('calendar-figma-toolbar-next-icon')).toHaveClass(
      'calendar-figma-toolbar__nav-icon--next',
    );
    expect(screen.getByTestId('calendar-figma-toolbar-next-icon')).not.toHaveClass(
      'calendar-figma-toolbar__nav-icon--prev',
    );
    expect(screen.queryByTestId('calendar-figma-toolbar-today-icon')).not.toBeInTheDocument();
    const todayButton = screen.getByTestId('calendar-figma-toolbar-today-button');
    expect(todayButton).toBe(screen.getByRole('button', { name: /今\s*天/ }));
    expect(todayButton).toHaveClass('calendar-figma-toolbar__today-button');
    expect(screen.getByTestId('calendar-ai-chat-entry')).toHaveClass('calendar-figma-action--ghost');
    expect(screen.getByTestId('calendar-figma-toolbar-prev-icon')).toHaveAttribute(
      'src',
      expect.not.stringContaining('.figma'),
    );

    const actionIcons = screen.getAllByTestId(/^calendar-figma-action-icon-/);
    expect(actionIcons).toHaveLength(4);
    actionIcons.forEach((icon) => {
      expect(icon).toHaveAttribute('src', expect.not.stringContaining('.figma'));
    });

    expect(screen.getByTestId('calendar-week-view')).toBeInTheDocument();
  });
});
