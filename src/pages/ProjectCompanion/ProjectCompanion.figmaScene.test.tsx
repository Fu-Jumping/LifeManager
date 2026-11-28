import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ProjectCompanion from './index';

vi.mock('../../services/db', () => ({
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  getDB: vi.fn(async () => ({ tasks: [], progressRecords: [], habits: [], habitRecords: [], countdowns: [] })),
  updateDB: vi.fn(),
  replaceAllData: vi.fn(),
  applySyncRecords: vi.fn(),
}));

vi.mock('../HabitTracker', () => ({ default: () => <div data-testid="habit-scene-mock" /> }));
vi.mock('../CountdownTimer', () => ({ default: () => <div data-testid="countdown-scene-mock" /> }));
vi.mock('../../components/TaskEditModal', () => ({ default: () => null }));
vi.mock('../../components/ProgressTaskInfoModal', () => ({ default: () => null }));
vi.mock('../../hooks/useAphorism', () => ({ useDailyQuote: () => '测试每日格言' }));

describe('ProjectCompanion paper scene shell', () => {
  beforeEach(() => vi.clearAllMocks());

  it('uses a warm-white paper workbench with no greenhouse background or runtime artwork', async () => {
    const { container } = render(<AntdApp><ProjectCompanion /></AntdApp>);

    const scene = await screen.findByTestId('project-companion-page');
    expect(scene).toHaveClass('paper-page--workbench');
    expect(scene).toHaveAttribute('data-material', 'paper');
    expect(scene).not.toHaveAttribute('data-background-source');
    expect(scene).not.toHaveAttribute('data-background-asset');
    expect(screen.getByTestId('project-companion-scene-header')).toHaveAttribute('data-material', 'paper');
    expect(screen.getByTestId('project-companion-scene-header')).toHaveTextContent('测试每日格言');
    expect(screen.queryByTestId('project-companion-header-plant')).not.toBeInTheDocument();
    expect(container.querySelector('[data-figma-asset-name]')).toBeNull();

    const switcher = screen.getByTestId('project-companion-section-switch');
    expect(switcher).toHaveAttribute('role', 'tablist');
    expect(switcher).toHaveAttribute('aria-label', '项目陪跑子页面');
    expect(screen.getByRole('tab', { name: '进度任务' })).toHaveAttribute('aria-controls', 'project-companion-panel-progress');
    expect(screen.getByRole('tab', { name: '习惯打卡' })).toHaveAttribute('aria-controls', 'project-companion-panel-habits');
    expect(screen.getByRole('tab', { name: '重要日子' })).toHaveAttribute('aria-controls', 'project-companion-panel-countdowns');

    fireEvent.click(screen.getByRole('tab', { name: '习惯打卡' }));
    expect(await screen.findByTestId('habit-scene-mock')).toBeInTheDocument();
    expect(screen.getByTestId('project-companion-section-motion')).toHaveAttribute('data-transition-direction', 'from-right');

    fireEvent.click(screen.getByRole('tab', { name: '重要日子' }));
    expect(await screen.findByTestId('countdown-scene-mock')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: '进度任务' }));
    expect(screen.getByTestId('project-companion-section-motion')).toHaveAttribute('data-transition-direction', 'from-left');
  });

  it('keeps paper section motion on the short fade-in contract', async () => {
    render(<AntdApp><ProjectCompanion /></AntdApp>);
    await screen.findByTestId('project-companion-page');

    const section = screen.getByTestId('project-companion-section-motion').querySelector('[data-section="progress"]');
    expect(section).toHaveClass('project-companion-page__section-motion--active');
    expect(section).toHaveAttribute('data-active', 'true');
  });
});
