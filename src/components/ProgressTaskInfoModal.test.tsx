import { App } from 'antd';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ProgressTaskInfoModal from './ProgressTaskInfoModal';

vi.mock('./MarkdownEditor', () => ({
  default: ({ value }: { value?: string }) => <div>{value || ''}</div>,
}));

if (!(globalThis as any).ResizeObserver) {
  (globalThis as any).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

describe('ProgressTaskInfoModal', () => {
  beforeEach(() => {
    const today = dayjs().format('YYYY-MM-DD');
    (window as any).__test_db__ = {
      tasks: [
        {
          id: 'project-1',
          title: 'Project',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'progress',
          startDate: today,
          endDate: dayjs(today).add(7, 'day').format('YYYY-MM-DD'),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 2 },
          projectMeta: { kind: 'stage', status: 'in_progress' },
        },
      ],
      progressRecords: [],
    };

    (window as any).electronAPI = {
      dbRead: vi.fn(async () => (window as any).__test_db__),
      dbUpdate: vi.fn(async (key: string, value: unknown) => {
        (window as any).__test_db__[key] = value;
        return (window as any).__test_db__;
      }),
    };
  });

  it('详情弹窗接入纸面兼容外壳，并在标题栏显示操作按钮', () => {
    const task = (window as any).__test_db__.tasks[0];

    render(
      <App>
        <ProgressTaskInfoModal
          open
          task={task}
          todayDate={dayjs().format('YYYY-MM-DD')}
          onClose={vi.fn()}
          onEdit={vi.fn()}
          onChanged={vi.fn()}
        />
      </App>,
    );

    expect(screen.getByTestId('progress-task-greenhouse-modal')).toBeInTheDocument();
    expect(screen.getByTestId('progress-task-greenhouse-modal').closest('.greenhouse-modal')).toHaveClass('paper-compat');
    expect(screen.getByRole('button', { name: '切换项目状态' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '编辑项目' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '删除项目' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '关闭详情' })).toBeInTheDocument();
    expect(document.querySelector('.greenhouse-modal__danger-divider')).toBeInTheDocument();
    expect(screen.getByText('项目状态')).toBeInTheDocument();
    expect(screen.getByText('时间范围')).toBeInTheDocument();
    expect(screen.getAllByText('当前进度').length).toBeGreaterThan(0);
    expect(document.querySelector('.project-detail-status-pill')).toHaveTextContent('进行中');
    expect(document.querySelector('.project-detail-status-label')).toBeInTheDocument();
    expect(document.querySelector('.project-detail-status-cell')).toBeInTheDocument();
    expect(document.querySelector('.project-detail-status-item-label')).toHaveStyle({ verticalAlign: 'middle' });
    expect(document.querySelector('.project-detail-status-item-content')).toHaveStyle({ verticalAlign: 'middle' });
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.queryByText(/\\u[0-9a-f]{4}/i)).not.toBeInTheDocument();
  });

  it('允许在详情弹窗内直接修改项目状态，而不跳转到编辑页', async () => {
    const task = (window as any).__test_db__.tasks[0];
    const onEdit = vi.fn();
    const onChanged = vi.fn();

    render(
      <App>
        <ProgressTaskInfoModal
          open
          task={task}
          todayDate={dayjs().format('YYYY-MM-DD')}
          onClose={vi.fn()}
          onEdit={onEdit}
          onChanged={onChanged}
        />
      </App>,
    );

    fireEvent.click(screen.getByRole('button', { name: '切换项目状态' }));

    expect(screen.getByRole('button', { name: '切换项目状态' })).toBeInTheDocument();
    fireEvent.click(await screen.findByText('搁置'));

    await waitFor(() => {
      expect(document.querySelector('.project-detail-status-pill')).toHaveTextContent('搁置');
    });

    expect(onEdit).not.toHaveBeenCalled();
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect((window as any).__test_db__.tasks[0].projectMeta.manualStatus).toBe('paused');
  });

  it('只读详情不展示状态切换、编辑、删除和补录入口', () => {
    const task = (window as any).__test_db__.tasks[0];

    render(
      <App>
        <ProgressTaskInfoModal
          open
          readonly
          task={task}
          todayDate={dayjs().format('YYYY-MM-DD')}
          onClose={vi.fn()}
          onEdit={vi.fn()}
          onChanged={vi.fn()}
        />
      </App>,
    );

    expect(screen.getByText('只读查看')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '切换项目状态' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '编辑项目' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '删除项目' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '补录' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '关闭详情' })).toBeInTheDocument();
  });

  it('详情内补录使用纸面上层弹窗，取消只关闭补录层', async () => {
    const task = {
      ...(window as any).__test_db__.tasks[0],
      id: 'project-time-1',
      title: 'Time Project',
      timeSpent: 30,
      progressConfig: { type: 'time', total: 120, unit: '分钟' },
      projectMeta: { kind: 'continuous', status: 'in_progress' },
    };

    render(
      <App>
        <ProgressTaskInfoModal
          open
          task={task}
          todayDate={dayjs().format('YYYY-MM-DD')}
          onClose={vi.fn()}
          onEdit={vi.fn()}
          onChanged={vi.fn()}
        />
      </App>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'project-detail-supplement-trigger' }));

    expect(await screen.findByTestId('progress-task-supplement-greenhouse-modal')).toBeInTheDocument();
    expect(screen.getByTestId('progress-task-greenhouse-modal')).toBeInTheDocument();
    expect(document.querySelector('.greenhouse-modal--stack-top')).toHaveClass('paper-compat');

    const supplementModeSwitch = screen.getByTestId('progress-task-supplement-mode-switch');
    expect(supplementModeSwitch).toHaveClass('ant-segmented');
    expect(supplementModeSwitch).not.toHaveClass('greenhouse-segmented-control');
    expect(supplementModeSwitch).toHaveAttribute('aria-label', '补录方式');
    expect(screen.getByRole('radio', { name: '修改累计' })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: '添加增量' }));
    expect(screen.getByRole('radio', { name: '添加增量' })).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'progress-task-supplement-cancel' }));

    await waitFor(() => {
      expect(screen.getByTestId('progress-task-supplement-greenhouse-modal')).toHaveClass('greenhouse-modal__shell--closing');
    });
    expect(screen.getByTestId('progress-task-greenhouse-modal')).toBeInTheDocument();
  });
});
