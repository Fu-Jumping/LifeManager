import { App } from 'antd';
import { render, screen } from '@testing-library/react';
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

  it('详情弹窗显示正常中文文案，并把项目状态展示为纯文字', () => {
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

    expect(screen.getByRole('button', { name: /编辑项目/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /删除/ })).toBeInTheDocument();
    expect(screen.getByText('项目状态')).toBeInTheDocument();
    expect(screen.getByText('时间范围')).toBeInTheDocument();
    expect(screen.getAllByText('当前进度').length).toBeGreaterThan(0);
    expect(screen.getByLabelText('project-detail-status-text')).toHaveTextContent('进行中');
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.queryByText(/\\u[0-9a-f]{4}/i)).not.toBeInTheDocument();
  });

  it('给弹窗内容区留出安全间距，避免右上角关闭按钮压到内层容器', () => {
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

    const modalBody = document.querySelector('.ant-modal-body');
    expect(modalBody).toBeInTheDocument();
    expect(modalBody).toHaveStyle({
      paddingTop: '36px',
      paddingRight: '24px',
      paddingBottom: '24px',
      paddingLeft: '24px',
    });
  });
});
