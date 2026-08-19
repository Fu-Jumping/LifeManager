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

describe('ProjectCompanion Figma scene shell', () => {
  beforeEach(() => vi.clearAllMocks());

  it('uses the shared greenhouse background and runtime header artwork', async () => {
    render(<AntdApp><ProjectCompanion /></AntdApp>);

    const scene = await screen.findByTestId('project-companion-page');
    expect(scene).toHaveClass('project-companion-scene');
    expect(scene).toHaveAttribute('data-background-source', 'app-shared-greenhouse');
    expect(scene).toHaveAttribute('data-background-asset', 'daily-summary-garden/garden-ground.png');

    const plant = screen.getByTestId('project-companion-header-plant');
    expect(plant).toHaveAttribute('data-figma-asset-name', 'msx4i7d8-axxvsx2.png');
    expect(plant.getAttribute('src') || '').not.toContain('.figma');
    expect(screen.getByTestId('project-companion-scene-header')).toHaveTextContent('测试每日格言');
    expect(screen.getByTestId('project-companion-section-switch-thumb')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: '习惯打卡' }));
    expect(await screen.findByTestId('habit-scene-mock')).toBeInTheDocument();
    expect(screen.getByTestId('project-companion-section-motion')).toHaveAttribute('data-transition-direction', 'from-right');

    fireEvent.click(screen.getByRole('tab', { name: '重要日子' }));
    expect(await screen.findByTestId('countdown-scene-mock')).toBeInTheDocument();
    expect(screen.getByTestId('project-companion-header-plant')).toHaveAttribute('data-figma-asset-name', 'msx4irtb-veb0014.png');

    fireEvent.click(screen.getByRole('tab', { name: '进度任务' }));
    expect(screen.getByTestId('project-companion-section-motion')).toHaveAttribute('data-transition-direction', 'from-left');
  });
});
