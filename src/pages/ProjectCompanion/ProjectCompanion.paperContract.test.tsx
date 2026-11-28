import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DBData, Habit, Countdown, Task } from '../../types';
import { PROJECT_COMPANION_NON_SCROLL_SHELL_TEST_IDS, PROJECT_COMPANION_SCROLL_TEST_IDS } from './projectCompanionScrollContracts';
import ProjectCompanion from './index';

const nodeFs = (
  process as unknown as {
    getBuiltinModule: (moduleName: 'fs') => {
      readFileSync: (path: string, encoding: 'utf8') => string;
    };
  }
).getBuiltinModule('fs');
const read = (path: string) => nodeFs.readFileSync(path, 'utf8');

const getDB = vi.fn();

const projectTask: Task = {
  id: 'paper-project',
  title: '纸面项目',
  status: 'todo',
  dateMode: 'progress',
  startDate: '2026-08-01',
  endDate: '2026-08-31',
  projectMeta: { kind: 'stage', status: 'in_progress' },
  progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 2 },
  isDailyPlan: false,
  timeSpent: 0,
  createdAt: '2026-08-01T00:00:00.000Z',
  updatedAt: '2026-08-01T00:00:00.000Z',
};
const habit: Habit = {
  id: 'paper-habit',
  title: '晨间阅读',
  type: 'boolean',
  goal: 1,
  unit: '次',
  frequency: { type: 'daily' },
  archived: false,
  createdAt: '2026-08-01T00:00:00.000Z',
};
const countdown: Countdown = {
  id: 'paper-countdown',
  title: '报到日',
  targetDate: '2027-08-29T00:00:00.000Z',
  category: 'Work',
  createdAt: '2026-08-01T00:00:00.000Z',
};

vi.mock('../../services/db', () => ({
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  getDB: (...args: unknown[]) => getDB(...args),
  updateDB: vi.fn(),
  replaceAllData: vi.fn(),
  applySyncRecords: vi.fn(),
}));

vi.mock('../../components/TaskEditModal', () => ({ default: () => null }));
vi.mock('../../components/ProgressTaskInfoModal', () => ({ default: () => null }));
vi.mock('../../hooks/useAphorism', () => ({ useDailyQuote: () => '测试每日格言' }));

describe('ProjectCompanion paper migration contract', () => {
  beforeEach(() => {
    getDB.mockReset().mockImplementation(async () => ({
      tasks: [projectTask],
      progressRecords: [],
      habits: [habit],
      habitRecords: [],
      countdowns: [countdown],
    } satisfies Partial<DBData>));
  });

  it('mounts all three subpages with paper markers and no greenhouse runtime assets', async () => {
    const { container } = render(
      <AntdApp>
        <ProjectCompanion />
      </AntdApp>,
    );

    const page = await screen.findByTestId('project-companion-page');
    expect(page).toHaveAttribute('data-material', 'paper');
    expect(page).toHaveClass('paper-page--workbench');
    expect(page).not.toHaveAttribute('data-background-source');
    expect(page).not.toHaveAttribute('data-background-asset');

    expect(await screen.findByTestId('project-companion-progress-view')).toHaveAttribute('data-material', 'paper');
    expect(await screen.findByTestId('habit-tracker-figma-scene')).toHaveAttribute('data-material', 'paper');
    expect(await screen.findByTestId('countdown-timer-figma-scene')).toHaveAttribute('data-material', 'paper');
    expect(container.querySelector('[data-figma-asset-name]')).toBeNull();
    expect(container.querySelector('[data-background-asset]')).toBeNull();
    // 负向守卫：确认已删除的温室素材路径不再出现。
    expect(container.querySelector('img[src*="figma-greenhouse"]')).toBeNull();

    for (const testId of PROJECT_COMPANION_NON_SCROLL_SHELL_TEST_IDS) {
      expect(document.querySelector(`[data-testid="${testId}"]`)).toBeInTheDocument();
    }
    for (const testId of [
      'project-companion-progress-projects',
      'project-companion-progress-record-scroll',
      'habit-tracker-scene-habit-list',
      'countdown-timer-scene-records',
    ]) {
      const element = document.querySelector(`[data-testid="${testId}"]`);
      expect(element).toBeInTheDocument();
      expect(element).toHaveClass('transient-scrollbars');
    }
    expect(PROJECT_COMPANION_SCROLL_TEST_IDS).toContain('habit-tracker-scene-manage');
  });

  it('keeps paper-only source boundaries and the shared component appearances', () => {
    const companion = read('src/pages/ProjectCompanion/index.tsx');
    const progress = read('src/pages/ProjectCompanion/components/ProjectCompanionProgressView.tsx');
    const habit = read('src/pages/HabitTracker/HabitTrackerScene.tsx');
    const countdown = read('src/pages/CountdownTimer/CountdownTimerScene.tsx');
    const app = read('src/App.tsx');

    expect(companion).toContain('variant="workbench"');
    expect(progress).toContain('appearance="paper"');
    expect(progress).not.toContain('GeneratedEmptyState');
    // 负向守卫：确认已删除的温室分段控件与生成态素材引用不再出现。
    for (const source of [companion, progress, habit, countdown]) {
      expect(source).not.toContain('figmaGreenhouseAssets');
      expect(source).not.toContain('GeneratedEmptyState');
      expect(source).not.toContain('GreenhouseSegmentedControl');
    }
    expect(app).not.toContain('SHARED_GREENHOUSE_BACKGROUND_PAGE_KEYS');
    expect(app).toContain("const FULL_BLEED_PAGE_KEYS = new Set(['1', '2', '3', '4', '7', '8', '9', '10', '11', '12'])");
  });

  it('has no greenhouse material or generated texture left in the three scene stylesheets', () => {
    for (const path of [
      'src/pages/ProjectCompanion/ProjectCompanion.css',
      'src/pages/HabitTracker/HabitTrackerScene.css',
      'src/pages/CountdownTimer/CountdownTimerScene.css',
    ]) {
      const css = read(path);
      expect(css).not.toContain('backdrop-filter');
      // 负向守卫：确认三个场景样式表中已删除的温室装饰不再出现。
      expect(css).not.toContain('greenhouse');
      expect(css).not.toContain('linear-gradient');
      expect(css).not.toContain('radial-gradient');
      expect(css).toContain('var(--lm-paper-surface)');
    }
  });
});
