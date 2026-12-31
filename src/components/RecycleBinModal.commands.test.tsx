import { App } from 'antd';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import RecycleBinModal from './RecycleBinModal';

const {
  restoreDeletedTaskMock,
  permanentlyDeleteTaskMock,
  clearDeletedTasksMock,
  purgeExpiredDeletedTasksMock,
  getDBMock,
  messageSuccessMock,
  messageErrorMock,
} = vi.hoisted(() => ({
  restoreDeletedTaskMock: vi.fn(async () => ({ changed: true, tasks: [] })),
  permanentlyDeleteTaskMock: vi.fn(async () => ({ changed: true, tasks: [] })),
  clearDeletedTasksMock: vi.fn(async () => ({ changed: true, tasks: [], removedCount: 1 })),
  purgeExpiredDeletedTasksMock: vi.fn(async () => ({ changed: false, tasks: [], removedCount: 0 })),
  getDBMock: vi.fn(async () => ({
    tasks: [
      {
        id: 'deleted-task',
        title: 'Deleted task',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-03-23T09:00:00.000Z',
        updatedAt: '2026-03-23T09:00:00.000Z',
        deletedAt: '2026-03-23T10:00:00.000Z',
      },
      {
        id: 'deleted-project',
        title: 'Deleted project',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'progress',
        startDate: '2026-03-23',
        endDate: '2026-03-30',
        createdAt: '2026-03-23T08:00:00.000Z',
        updatedAt: '2026-03-23T09:00:00.000Z',
        deletedAt: '2026-03-23T09:30:00.000Z',
        progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 2 },
        projectMeta: { kind: 'stage', status: 'in_progress' },
      },
    ],
  })),
  messageSuccessMock: vi.fn(),
  messageErrorMock: vi.fn(),
}));

vi.mock('antd', async (importOriginal) => {
  const actual = await importOriginal<typeof import('antd')>();
  return {
    ...actual,
    message: {
      ...actual.message,
      success: messageSuccessMock,
      error: messageErrorMock,
    },
  };
});

vi.mock('../commands/tasks', () => ({
  restoreDeletedTask: restoreDeletedTaskMock,
  permanentlyDeleteTask: permanentlyDeleteTaskMock,
  clearDeletedTasks: clearDeletedTasksMock,
  purgeExpiredDeletedTasks: purgeExpiredDeletedTasksMock,
}));

vi.mock('./MarkdownEditor', () => ({
  default: ({ value }: { value?: string }) => <div>{value || ''}</div>,
}));

vi.mock('../services/db', () => ({
  getDB: getDBMock,
  updateDB: vi.fn(async (key: string, value: unknown) => ({
    [key]: value,
  })),
}));

const renderRecycleBinModal = (props?: Partial<React.ComponentProps<typeof RecycleBinModal>>) =>
  render(
    <App>
      <RecycleBinModal
        visible
        onCancel={() => undefined}
        onSuccess={() => undefined}
        {...props}
      />
    </App>,
  );

describe('RecycleBinModal command wiring', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('接入纸面兼容外壳，并用卡片展示任务标题、删除时间和查看详情入口', async () => {
    renderRecycleBinModal();

    expect(await screen.findByTestId('recycle-bin-paper-modal')).toBeInTheDocument();
    expect(screen.getByTestId('recycle-bin-paper-modal').closest('.ant-modal')).toHaveClass('paper-modal');
    expect(document.querySelector('.recycle-bin-paper__card')).toBeInTheDocument();
    expect(screen.getByText('Deleted task')).toBeInTheDocument();
    expect(screen.getAllByText(/删除时间：2026-03-23/).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: '查看任务详情' }).length).toBeGreaterThan(0);
    expect(document.querySelector('.paper-modal__footer')).toContainElement(
      await screen.findByTestId('recycle-bin-close'),
    );
  });

  it('restores a task through task command', async () => {
    renderRecycleBinModal();

    fireEvent.click(await screen.findByTestId('recycle-bin-restore-deleted-task'));

    await waitFor(() => {
      expect(restoreDeletedTaskMock).toHaveBeenCalledWith('deleted-task');
    });
  });

  it('permanently deletes a task through task command', async () => {
    renderRecycleBinModal();

    fireEvent.click(await screen.findByTestId('recycle-bin-delete-deleted-task'));
    expect(await screen.findByText('确定彻底删除吗？')).toBeInTheDocument();
    // 负向守卫：确认已删除的温室浮动面板类名不再出现。
    expect(document.querySelector('.greenhouse-modal-floating-panel')).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: '确认彻底删除' }));

    await waitFor(() => {
      expect(permanentlyDeleteTaskMock).toHaveBeenCalledWith('deleted-task');
    });
  });

  it('clears deleted tasks through task command', async () => {
    renderRecycleBinModal();

    fireEvent.click(await screen.findByTestId('recycle-bin-clear-all'));
    fireEvent.click(await screen.findByRole('button', { name: '确认清空' }));

    await waitFor(() => {
      expect(clearDeletedTasksMock).toHaveBeenCalled();
    });
  });

  it('点击查看详情会打开上层只读详情，且不展示编辑、删除、恢复入口', async () => {
    renderRecycleBinModal();

    fireEvent.click(await screen.findByTestId('recycle-bin-preview-deleted-task'));

    const detailModal = await screen.findByTestId('task-info-paper-modal');
    expect(detailModal).toBeInTheDocument();
    expect(detailModal.closest('.ant-modal')).toHaveClass('paper-modal');
    expect(screen.getByText('只读查看')).toBeInTheDocument();
    expect(within(detailModal).getByRole('button', { name: '关闭详情' })).toBeInTheDocument();
    expect(within(detailModal).queryByRole('button', { name: '编辑任务' })).not.toBeInTheDocument();
    expect(within(detailModal).queryByRole('button', { name: '删除任务' })).not.toBeInTheDocument();
    expect(within(detailModal).queryByRole('button', { name: '恢复任务' })).not.toBeInTheDocument();
  });

  it('打开上层详情前会自动收起回收站里已打开的彻底删除确认气泡', async () => {
    renderRecycleBinModal();

    fireEvent.click(await screen.findByTestId('recycle-bin-delete-deleted-task'));
    expect(await screen.findByText('确定彻底删除吗？')).toBeInTheDocument();

    fireEvent.click(await screen.findByTestId('recycle-bin-preview-deleted-task'));

    expect(await screen.findByTestId('task-info-paper-modal')).toBeInTheDocument();
    expect(document.querySelector('.paper-modal--stack-top')).toBeInTheDocument();
  });

  it('renders task type badges and remaining expiry tags on recycle bin cards (D-11 / TASK-13)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-05-10T12:00:00.000Z'));

    getDBMock.mockResolvedValueOnce({
      tasks: [
        {
          id: 'just-deleted',
          title: 'Just deleted task',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          createdAt: '2026-05-01T09:00:00.000Z',
          updatedAt: '2026-05-10T11:59:59.000Z',
          deletedAt: '2026-05-10T11:59:59.000Z',
        },
        {
          id: 'expiring-today',
          title: 'Expiring today project',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'progress',
          startDate: '2026-05-01',
          endDate: '2026-05-20',
          createdAt: '2026-05-01T08:00:00.000Z',
          updatedAt: '2026-05-04T00:00:00.000Z',
          deletedAt: '2026-05-04T00:00:00.000Z',
          progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 2 },
          projectMeta: { kind: 'stage', status: 'in_progress' },
        },
        {
          id: 'expired-task',
          title: 'Already expired task',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          createdAt: '2026-05-01T09:00:00.000Z',
          updatedAt: '2026-05-02T11:00:00.000Z',
          deletedAt: '2026-05-02T11:00:00.000Z',
        },
      ],
    });

    renderRecycleBinModal();

    expect(await screen.findByText('Just deleted task')).toBeInTheDocument();
    expect(purgeExpiredDeletedTasksMock).toHaveBeenCalledWith(7);
    expect(screen.getAllByText('普通任务')).toHaveLength(2);
    expect(screen.getByText('项目')).toBeInTheDocument();
    expect(screen.getByText('剩余 7 天')).toBeInTheDocument();
    expect(screen.getByText('剩余 12 小时')).toBeInTheDocument();
    expect(screen.getByText('已过期')).toBeInTheDocument();
  });

  it('T06-09: notifies parent via onSuccess when opening recycle bin purges expired items', async () => {
    const onSuccess = vi.fn();
    purgeExpiredDeletedTasksMock.mockResolvedValueOnce({
      changed: true,
      tasks: [],
      removedCount: 2,
    });

    renderRecycleBinModal({ onSuccess });

    await waitFor(() => {
      expect(purgeExpiredDeletedTasksMock).toHaveBeenCalledWith(7);
      expect(onSuccess).toHaveBeenCalledTimes(1);
    });
  });

  it('keeps the newly clicked delete confirmation open when switching directly between recycle bin items', async () => {
    renderRecycleBinModal();

    fireEvent.click(await screen.findByTestId('recycle-bin-delete-deleted-task'));
    expect(await screen.findByText('确定彻底删除吗？')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('recycle-bin-delete-deleted-project'));
    const confirmButtons = await screen.findAllByRole('button', { name: '确认彻底删除' });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);

    await waitFor(() => {
      expect(permanentlyDeleteTaskMock).toHaveBeenCalledWith('deleted-project');
    });
  });

  it('disables close button while a restore mutation is in flight and clears spinner on completion', async () => {
    let resolveRestore!: (val: { changed: boolean; tasks: never[] }) => void;
    restoreDeletedTaskMock.mockImplementationOnce(
      () => new Promise<{ changed: boolean; tasks: never[] }>((resolve) => {
        resolveRestore = resolve;
      }),
    );

    renderRecycleBinModal();
    const restoreBtn = await screen.findByTestId('recycle-bin-restore-deleted-task');
    fireEvent.click(restoreBtn);

    expect(screen.getByRole('button', { name: '关闭回收站' })).toBeDisabled();

    resolveRestore({ changed: true, tasks: [] });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '关闭回收站' })).not.toBeDisabled();
    });
  });
});
