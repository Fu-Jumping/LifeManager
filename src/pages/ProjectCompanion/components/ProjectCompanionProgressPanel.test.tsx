import '@testing-library/jest-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DBData, Task } from '../../../types';
import ProjectCompanionProgressPanel from './ProjectCompanionProgressPanel';

const getDB = vi.fn();
const softDeleteTask = vi.fn(async () => ({ changed: true }));
const findTaskById = vi.fn(async (): Promise<Task | undefined> => undefined);
const writeTasks = vi.fn(async (tasks: Task[]) => tasks);
const saveTask = vi.fn(async () => undefined);

vi.mock('../../../services/db', () => ({
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  getDB: (...args: unknown[]) => getDB(...args),
  updateDB: vi.fn(async () => ({})),
  replaceAllData: vi.fn(),
}));

vi.mock('../../../commands/tasks', () => ({
  saveTask: (...args: unknown[]) => saveTask(...(args as [])),
  softDeleteTask: (...args: unknown[]) => softDeleteTask(...(args as [])),
}));

vi.mock('../../../repositories/taskRepository', () => ({
  taskRepository: {
    findById: (...args: unknown[]) => findTaskById(...(args as [])),
    readAll: async () => (await getDB())?.tasks ?? [],
    writeAll: (...args: unknown[]) => writeTasks(...(args as [Task[]])),
  },
}));

vi.mock('../../../components/TaskEditModal', () => ({
  default: () => null,
}));

vi.mock('../../../components/ProgressTaskInfoModal', () => ({
  default: ({ open, task }: { open: boolean; task: Task | null }) => (
    open && task ? <div data-testid="mock-info-modal">{task.title}:{task.progressConfig?.currentCount ?? 0}</div> : null
  ),
}));

const makeTask = (id: string, title: string, currentCount: number): Task => ({
  id,
  title,
  status: 'todo',
  dateMode: 'progress',
  startDate: '2026-08-01',
  endDate: '2026-08-31',
  projectMeta: { kind: 'stage', status: 'in_progress' },
  progressConfig: { type: 'count', total: 10, unit: '次', currentCount },
  isDailyPlan: false,
  timeSpent: 0,
  createdAt: '2026-08-01T00:00:00.000Z',
  updatedAt: '2026-08-01T00:00:00.000Z',
});

describe('ProjectCompanionProgressPanel', () => {
  let database: Partial<DBData>;

  beforeEach(() => {
    vi.clearAllMocks();
    database = {
      tasks: [makeTask('p1', '阅读计划', 2)],
      progressRecords: [],
      settings: {
        schedule: { startOfWeek: 1, dayStartHour: 4 },
      } as never,
    };
    getDB.mockImplementation(async () => database);
    findTaskById.mockImplementation(async (id?: unknown) => (
      (database.tasks ?? []).find((item) => item.id === id)
    ));
    writeTasks.mockImplementation(async (tasks: Task[]) => {
      database.tasks = tasks;
      return tasks;
    });
  });

  it('PRJ-06: derives viewingTask from live tasks and removes deleted task immediately before fetchData settles', async () => {
    render(
      <AntdApp>
        <ProjectCompanionProgressPanel />
      </AntdApp>,
    );

    await screen.findAllByText('阅读计划');

    // 打开详情弹窗，查看实时派生数据
    fireEvent.click(screen.getAllByRole('button', { name: '编辑项目' })[0]);
    expect(await screen.findByTestId('mock-info-modal')).toHaveTextContent('阅读计划:2');

    // 后台 DB_UPDATED_EVENT 刷新 tasks 后，viewingTask 同步变为最新进度
    act(() => {
      window.dispatchEvent(new CustomEvent('lifemanager:db-updated', {
        detail: {
          key: 'tasks',
          value: [makeTask('p1', '阅读计划（新）', 6)],
        },
      }));
    });
    expect(screen.getByTestId('mock-info-modal')).toHaveTextContent('阅读计划（新）:6');

    // 通过快编弹窗删除项目：先本地移除，再等待 fetchData
    let resolveFetch!: (val: Partial<DBData>) => void;
    getDB.mockImplementationOnce(() => new Promise((resolve) => {
      resolveFetch = resolve;
    }));
    fireEvent.click(screen.getByRole('button', { name: '编辑 阅读计划（新）' }));
    fireEvent.click(await screen.findByRole('button', { name: '删除' }));

    await waitFor(() => {
      expect(softDeleteTask).toHaveBeenCalledWith('p1');
    });
    // 在 fetchData 返回前，已从列表和详情弹窗中立即消失，无闪残
    await waitFor(() => {
      expect(screen.queryByTestId('mock-info-modal')).not.toBeInTheDocument();
      expect(screen.getByTestId('project-companion-progress-empty')).toBeInTheDocument();
    });

    await act(async () => {
      resolveFetch({ tasks: [], progressRecords: [] });
    });
  });

  it('PRJ-04: quick edit onSaved syncs step back to quick-advance button and detail quick-advance group', async () => {
    render(
      <AntdApp>
        <ProjectCompanionProgressPanel />
      </AntdApp>,
    );

    const quickAdvanceBtn = await screen.findByTestId('project-companion-quick-advance-p1');
    expect(quickAdvanceBtn).toHaveTextContent('+1 次');
    expect(screen.queryByLabelText('备注推进数量')).not.toBeInTheDocument();
    expect(screen.getByTestId('project-companion-detail-quick-advance-1')).toHaveTextContent('+1 次');
    expect(screen.getByTestId('project-companion-detail-quick-advance-5')).toHaveTextContent('+5 次');

    // 打开快编弹窗，把单步步长改成 3 并保存
    fireEvent.click(screen.getByRole('button', { name: '编辑 阅读计划' }));
    const modalStepInput = await screen.findByLabelText('单步步长');
    fireEvent.change(modalStepInput, { target: { value: '3' } });
    fireEvent.blur(modalStepInput);
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(writeTasks).toHaveBeenCalledTimes(1);
      expect(quickAdvanceBtn).toHaveTextContent('+3 次');
      expect(screen.getByTestId('project-companion-detail-quick-advance-3')).toHaveTextContent('+3 次');
    });
  });
});
