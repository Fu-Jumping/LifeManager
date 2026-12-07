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

describe('ProjectCompanion paper scene shell', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // 原型窄屏判定（窗口 ≤1220 收起左栏）；jsdom 默认 1024 会被判窄，测试按桌面宽度展开。
    Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true, writable: true });
  });

  it('renders the prototype topbar workbench with no greenhouse background or runtime artwork', async () => {
    const { container } = render(<AntdApp><ProjectCompanion /></AntdApp>);

    const scene = await screen.findByTestId('project-companion-page');
    expect(scene).toHaveClass('paper-page--workbench');
    expect(scene).toHaveAttribute('data-material', 'paper');
    expect(scene).not.toHaveAttribute('data-background-source');
    expect(scene).not.toHaveAttribute('data-background-asset');
    expect(container.querySelector('[data-figma-asset-name]')).toBeNull();

    // 原型顶栏（原型 DOM 24430-24444）：折叠钮 + 三段 tm-tablist + 动态新建主按钮。
    const topbar = screen.getByTestId('project-companion-scene-header');
    expect(topbar).toHaveAttribute('data-material', 'paper');
    expect(topbar).toHaveClass('wb-topbar');
    expect(topbar).toHaveClass('pc-topbar');
    expect(screen.queryByText('测试每日格言')).not.toBeInTheDocument();

    const toggle = screen.getByTestId('project-companion-left-toggle');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveAttribute('aria-label', '切换左侧筛选与速览栏');

    const tablist = screen.getByRole('group', { name: '项目陪跑板块' });
    expect(tablist).toHaveClass('tm-tablist');
    expect(tablist.querySelector('.seg-thumb')).toBeInTheDocument();
    expect(screen.getByTestId('project-companion-tab-progress')).toHaveTextContent('进度项目');
    expect(screen.getByTestId('project-companion-tab-progress')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('project-companion-tab-habits')).toHaveTextContent('习惯打卡');
    expect(screen.getByTestId('project-companion-tab-countdowns')).toHaveTextContent('重要日子');

    const createButton = screen.getByTestId('project-companion-create-button');
    expect(createButton).toHaveTextContent('新建项目');
    expect(createButton.className).toContain('lm-ds-btn--primary');
    expect(createButton.querySelector('svg[data-figma-icon="plus"]')).toBeInTheDocument();

    // 左栏骨架与 stage（决策 P-8）。
    expect(screen.getByTestId('project-companion-left-rail')).toBeInTheDocument();
    expect(screen.getByTestId('project-companion-center-stage')).toBeInTheDocument();
    expect(screen.getByTestId('project-companion-toast')).toHaveAttribute('role', 'status');

    fireEvent.click(screen.getByTestId('project-companion-tab-habits'));
    expect(await screen.findByTestId('habit-scene-mock')).toBeInTheDocument();
    expect(screen.getByTestId('project-companion-section-motion')).toHaveAttribute('data-transition-direction', 'from-right');

    fireEvent.click(screen.getByTestId('project-companion-tab-countdowns'));
    expect(await screen.findByTestId('countdown-scene-mock')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('project-companion-tab-progress'));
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
