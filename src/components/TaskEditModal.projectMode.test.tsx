import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import TaskEditModal from './TaskEditModal';

vi.mock('./MarkdownEditor', () => ({
  default: ({ value, onChange }: { value?: string; onChange?: (value: string) => void }) => (
    <textarea aria-label="markdown-editor" value={value || ''} onChange={(e) => onChange?.(e.target.value)} />
  ),
}));

vi.mock('./TaskDatePicker', () => ({
  default: ({ value, onChange }: { value?: any; onChange?: (value: any) => void }) => (
    <div>
      <button
        type="button"
        aria-label="mock-set-continuous-project"
        onClick={() =>
          onChange?.({
            ...value,
            dateMode: 'progress',
            startDate: '2026-03-17',
            endDate: undefined,
            progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 0 },
            projectMeta: { kind: 'continuous', status: 'in_progress' },
            projectStatusLocked: false,
          })
        }
      >
        set project
      </button>
      <span>{value?.dateMode || 'single'}</span>
    </div>
  ),
}));

if (!(globalThis as any).ResizeObserver) {
  (globalThis as any).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

describe('TaskEditModal project mode', () => {
  beforeEach(() => {
    (window as any).__test_db__ = {
      tasks: [],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      progressRecords: [],
      countdowns: [],
      journals: {},
      dailyStats: [],
      courses: [],
      courseExceptions: [],
      semesters: [],
      weeklyReviews: [],
      sleepRecords: [],
      dietRecords: [],
      waterRecords: [],
      settings: undefined,
    };

    (window as any).electronAPI = {
      dbRead: vi.fn(async () => (window as any).__test_db__),
      dbUpdate: vi.fn(async (key: string, value: unknown) => {
        (window as any).__test_db__[key] = value;
        return (window as any).__test_db__;
      }),
    };
  });

  it('编辑弹窗显示正常中文文案', () => {
    render(<TaskEditModal visible onCancel={vi.fn()} onSuccess={vi.fn()} />);

    expect(screen.getByTestId('task-edit-paper-modal')).toBeInTheDocument();
    expect(screen.getByText('新建任务')).toBeInTheDocument();
    expect(screen.getByText('任务名称')).toBeInTheDocument();
    expect(screen.getByText('任务状态')).toBeInTheDocument();
    expect(screen.getByText('日期设置')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'task-edit-submit' })).toBeInTheDocument();
  });

  it('使用纸面兼容弹窗两列布局，并固定底部操作区', () => {
    render(<TaskEditModal visible onCancel={vi.fn()} onSuccess={vi.fn()} />);

    expect(screen.getByTestId('task-edit-paper-modal').closest('.ant-modal')).toHaveClass('paper-modal');
    expect(document.querySelector('.paper-modal--fixed-footer')).toBeInTheDocument();
    expect(document.querySelector('.task-edit-paper-form__grid')).toBeInTheDocument();
    expect(document.querySelector('.task-edit-paper-form__main')).toHaveAttribute('aria-label', '任务内容');
    expect(document.querySelector('.task-edit-paper-form__side')).toHaveAttribute('aria-label', '任务属性');
    expect(document.querySelector('.paper-modal__footer')).toContainElement(
      screen.getByRole('button', { name: 'task-edit-submit' }),
    );

    const timeModeSwitch = screen.getByTestId('task-edit-time-mode-switch');
    expect(timeModeSwitch).toHaveClass('lm-ds-segmented');
    expect(timeModeSwitch).not.toHaveClass('paper-segmented-control');
    expect(timeModeSwitch).toHaveAttribute('aria-label', '时间安排');
    expect(screen.getByRole('tab', { name: '全天任务' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('tab', { name: '指定时间' }));
    expect(screen.getByRole('tab', { name: '指定时间' })).toHaveAttribute('aria-selected', 'true');
  });

  it('创建持续型项目时不会写入结束日期，并按自动规则初始化状态', async () => {
    render(<TaskEditModal visible onCancel={vi.fn()} onSuccess={vi.fn()} />);

    fireEvent.change(screen.getByRole('textbox', { name: /任务名称/ }), {
      target: { value: '持续项目' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'mock-set-continuous-project' }));
    fireEvent.click(screen.getByRole('button', { name: 'task-edit-submit' }));

    await waitFor(() => {
      expect((window as any).electronAPI.dbUpdate).toHaveBeenCalledWith('tasks', expect.any(Array));
    });

    const savedTask = (window as any).__test_db__.tasks[0];
    expect(savedTask.dateMode).toBe('progress');
    expect(savedTask.endDate).toBeUndefined();
    expect(savedTask.projectMeta.kind).toBe('continuous');
    expect(savedTask.projectMeta.status).toBe('in_progress');
    expect(savedTask.projectMeta.manualStatus).toBeNull();
  });

  it('普通任务创建流程不应被项目字段污染', async () => {
    render(<TaskEditModal visible onCancel={vi.fn()} onSuccess={vi.fn()} />);

    fireEvent.change(screen.getByRole('textbox', { name: /任务名称/ }), {
      target: { value: '普通任务' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'task-edit-submit' }));

    await waitFor(() => {
      expect((window as any).electronAPI.dbUpdate).toHaveBeenCalledWith('tasks', expect.any(Array));
    });

    const savedTask = (window as any).__test_db__.tasks[0];
    expect(savedTask.dateMode).toBe('single');
    expect(savedTask.projectMeta).toBeUndefined();
  });
  it('editing an AI-created task keeps scene and color non-empty', () => {
    render(
      <TaskEditModal
        visible
        onCancel={vi.fn()}
        onSuccess={vi.fn()}
        task={{
          id: 'ai-task-1',
          title: 'AI created task',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          planDate: '2026-05-07',
          scene: 'life',
          color: '#10b981',
          createdAt: '2026-05-07T08:00:00.000Z',
          updatedAt: '2026-05-07T08:00:00.000Z',
        }}
      />,
    );

    // 决策 P-5 弹窗桥接：颜色由下拉改为原型 pc-dlg-swatch 色板，编辑态回显为选中方块。
    expect(screen.getByTestId('pc-color-swatch-10b981')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('场景')).toBeInTheDocument();
  });
});
