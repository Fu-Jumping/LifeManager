import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { Task } from '../../../types';
import ProjectQuickEditModal from './ProjectQuickEditModal';

const saveTask = vi.fn(async () => undefined);
const softDeleteTask = vi.fn(async () => ({ changed: true }));

vi.mock('../../../commands/tasks', () => ({
  saveTask: (...args: unknown[]) => saveTask(...(args as [])),
  softDeleteTask: (...args: unknown[]) => softDeleteTask(...(args as [])),
}));

const projectTask: Task = {
  id: 'proj-1',
  title: '英语六级真题冲刺',
  status: 'todo',
  dateMode: 'progress',
  startDate: '2026-12-01',
  endDate: '2026-12-31',
  projectMeta: { kind: 'stage', status: 'in_progress' },
  progressConfig: { type: 'count', total: 10, unit: '套', currentCount: 6 },
  color: '#1688be',
  isDailyPlan: false,
  timeSpent: 0,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  description: '阶段目标拆解',
};

const renderModal = (task?: Task | null) => {
  const onSaved = vi.fn();
  const onDeleted = vi.fn();
  const onClose = vi.fn();
  render(
    <ProjectQuickEditModal open task={task} onClose={onClose} onSaved={onSaved} onDeleted={onDeleted} />,
  );
  return { onSaved, onDeleted, onClose };
};

describe('ProjectQuickEditModal（原型 #new-project-dialog）', () => {
  beforeEach(() => {
    saveTask.mockClear();
    softDeleteTask.mockClear();
  });

  it('renders the prototype compact fields and saves a new project task through saveTask', async () => {
    const { onSaved } = renderModal(null);

    // 原型字段组（原型行 24909-24964）：名称/推进方式/单位/目标总量/单步步长/截止日期/标识色 5 色。
    expect(screen.getByText('新建项目')).toBeInTheDocument();
    expect(screen.getByLabelText('名称')).toBeInTheDocument();
    expect(screen.getByLabelText('推进方式')).toBeInTheDocument();
    expect(screen.getByLabelText('单位')).toBeInTheDocument();
    expect(screen.getByLabelText('目标总量')).toBeInTheDocument();
    expect(screen.getByLabelText('单步步长')).toBeInTheDocument();
    expect(screen.getByLabelText('截止日期')).toBeInTheDocument();
    for (const { color } of [
      { color: '#1688be' }, { color: '#2a8851' }, { color: '#7950c9' }, { color: '#d98b16' }, { color: '#d92e22' },
    ]) {
      expect(screen.getByTestId(`pc-color-swatch-${color.replace('#', '')}`)).toBeInTheDocument();
    }
    expect(screen.getByRole('button', { name: '保存' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '删除' })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '高数错题二刷' } });

    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => expect(saveTask).toHaveBeenCalledTimes(1));
    const saved = saveTask.mock.calls[0][0] as Task;
    expect(saved.dateMode).toBe('progress');
    expect(saved.title).toBe('高数错题二刷');
    expect(saved.progressConfig).toMatchObject({ type: 'count', total: 10, unit: '套', currentCount: 0 });
    expect(saved.projectMeta).toMatchObject({ kind: 'stage' });
    expect(saved.color).toBe('#1688be');
    expect(onSaved).toHaveBeenCalledWith(1);
  });

  it('switches advance-kind defaults like the prototype (时长累计 → 分钟/600/步长30)', async () => {
    renderModal(null);

    // antd 6 下拉 option 以键盘选中（fireEvent click/mousedown 不触发 rc 单选 onChange）。
    const kindInput = screen.getByLabelText('推进方式');
    fireEvent.focus(kindInput);
    fireEvent.keyDown(kindInput, { key: 'ArrowDown', keyCode: 40 });
    fireEvent.keyDown(kindInput, { key: 'ArrowDown', keyCode: 40 });
    fireEvent.keyDown(kindInput, { key: 'Enter', keyCode: 13 });

    await waitFor(() => {
      expect((screen.getByLabelText('单位') as HTMLInputElement).value).toBe('分钟');
      expect((screen.getByLabelText('目标总量') as HTMLInputElement).value).toBe('600');
      expect((screen.getByLabelText('单步步长') as HTMLInputElement).value).toBe('30');
    });
  });

  it('edits by merging project fields only and keeps other task data intact', async () => {
    const { onSaved } = renderModal(projectTask);

    expect(screen.getByText('编辑项目')).toBeInTheDocument();
    expect((screen.getByLabelText('名称') as HTMLInputElement).value).toBe('英语六级真题冲刺');
    expect((screen.getByLabelText('目标总量') as HTMLInputElement).value).toBe('10');
    expect(screen.getByTestId('pc-color-swatch-1688be')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '删除' })).toBeInTheDocument();

    // 目标总量步进 +2（计数型 ±1）。
    fireEvent.click(screen.getByRole('button', { name: '增加目标总量' }));
    expect((screen.getByLabelText('目标总量') as HTMLInputElement).value).toBe('11');

    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => expect(saveTask).toHaveBeenCalledTimes(1));
    const saved = saveTask.mock.calls[0][0] as Task;
    // 项目字段合并：其余字段（描述/startDate/createdAt/currentCount）原样保留。
    expect(saved.description).toBe('阶段目标拆解');
    expect(saved.startDate).toBe('2026-12-01');
    expect(saved.createdAt).toBe('2026-12-01T00:00:00.000Z');
    expect(saved.progressConfig).toMatchObject({ type: 'count', total: 11, unit: '套', currentCount: 6 });
    expect(saved.endDate).toBe('2026-12-31');
    expect(onSaved).toHaveBeenCalledWith(1);
  });

  it('deletes from the edit state through softDeleteTask', async () => {
    const { onDeleted } = renderModal(projectTask);

    fireEvent.click(screen.getByRole('button', { name: '删除' }));

    await waitFor(() => expect(softDeleteTask).toHaveBeenCalledWith('proj-1'));
    await waitFor(() => expect(onDeleted).toHaveBeenCalled());
  });
});
