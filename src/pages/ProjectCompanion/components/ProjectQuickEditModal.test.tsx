import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { resetRawDbSnapshotForTests } from '../../../services/dbSnapshot';
import type { DBData, Task } from '../../../types';
import ProjectQuickEditModal from './ProjectQuickEditModal';

const softDeleteTask = vi.fn(async () => ({ changed: true }));

vi.mock('../../../commands/tasks', () => ({
  softDeleteTask: (...args: unknown[]) => softDeleteTask(...(args as [])),
}));

const createEmptyDb = (): DBData => ({
  tasks: [],
  taskOccurrences: [],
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
  dietFavorites: [],
  waterRecords: [],
  reflectionLetters: [],
  settings: undefined,
});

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
    <AntdApp>
      <ProjectQuickEditModal open task={task} onClose={onClose} onSaved={onSaved} onDeleted={onDeleted} />
    </AntdApp>,
  );
  return { onSaved, onDeleted, onClose };
};

describe('ProjectQuickEditModal（原型 #new-project-dialog）', () => {
  let mockDb: DBData;
  let dbWriteSpy: ReturnType<typeof vi.fn>;
  let dbUpdateSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    softDeleteTask.mockClear();
    resetRawDbSnapshotForTests();
    mockDb = createEmptyDb();
    mockDb.tasks = [{ ...projectTask }];

    dbUpdateSpy = vi.fn(async (key: keyof DBData, value: unknown) => {
      (mockDb as unknown as Record<string, unknown>)[String(key)] = value;
      return mockDb;
    });
    dbWriteSpy = vi.fn(async (patch: Partial<DBData>) => {
      mockDb = { ...mockDb, ...patch };
      return mockDb;
    });

    (window as unknown as { electronAPI: unknown }).electronAPI = {
      dbRead: vi.fn(async () => mockDb),
      dbUpdate: dbUpdateSpy,
      dbWrite: dbWriteSpy,
      dbGetGenerations: vi.fn(async () => ({ collectionGenerations: {} })),
    };
  });

  it('renders the prototype compact fields and saves a new project task through atomic command', async () => {
    mockDb.tasks = [];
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

    await waitFor(() => expect(dbWriteSpy).toHaveBeenCalledTimes(1));
    const saved = mockDb.tasks[0] as Task;
    expect(saved.dateMode).toBe('progress');
    expect(saved.title).toBe('高数错题二刷');
    expect(saved.progressConfig).toMatchObject({ type: 'count', total: 10, unit: '套', currentCount: 0 });
    expect(saved.projectMeta).toMatchObject({ kind: 'continuous' });
    expect(saved.color).toBe('#1688be');
    expect(onSaved).toHaveBeenCalledWith(1, saved.id);
  });

  it('switches advance-kind defaults like the prototype (时长累计 → 分钟/600/步长30) and restricts time units', async () => {
    renderModal(null);

    // antd 6 下拉 option 以键盘选中（fireEvent click/mousedown 不触发 rc 单选 onChange）。
    const kindInput = screen.getByLabelText('推进方式');
    fireEvent.focus(kindInput);
    fireEvent.keyDown(kindInput, { key: 'ArrowDown', keyCode: 40 });
    fireEvent.keyDown(kindInput, { key: 'ArrowDown', keyCode: 40 });
    fireEvent.keyDown(kindInput, { key: 'Enter', keyCode: 13 });

    await waitFor(() => {
      expect((screen.getByLabelText('目标总量') as HTMLInputElement).value).toBe('600');
      expect((screen.getByLabelText('单步步长') as HTMLInputElement).value).toBe('30');
    });
    // 时长累计模式下单位改为 Select（仅限分钟/小时），不存在可自由输入文本单位的 input
    expect(screen.getByRole('combobox', { name: '单位' })).toBeInTheDocument();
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

    await waitFor(() => expect(dbWriteSpy).toHaveBeenCalledTimes(1));
    const saved = mockDb.tasks.find((t) => t.id === 'proj-1') as Task;
    // 项目字段合并：其余字段（描述/startDate/createdAt/currentCount）原样保留。
    expect(saved.description).toBe('阶段目标拆解');
    expect(saved.startDate).toBe('2026-12-01');
    expect(saved.createdAt).toBe('2026-12-01T00:00:00.000Z');
    expect(saved.progressConfig).toMatchObject({ type: 'count', total: 11, unit: '套', currentCount: 6 });
    expect(saved.endDate).toBe('2026-12-31');
    expect(onSaved).toHaveBeenCalledWith(1, 'proj-1');
  });

  it('deletes from the edit state through softDeleteTask', async () => {
    const { onDeleted } = renderModal(projectTask);

    fireEvent.click(screen.getByRole('button', { name: '删除' }));

    await waitFor(() => expect(softDeleteTask).toHaveBeenCalledWith('proj-1'));
    await waitFor(() => expect(onDeleted).toHaveBeenCalledWith('proj-1'));
  });

  it('PRJ-04: resets stale fields on create open and preserves edit title/delete during close animation', async () => {
    const onSaved = vi.fn();
    const onClose = vi.fn();
    const { rerender } = render(
      <ProjectQuickEditModal open task={projectTask} onClose={onClose} onSaved={onSaved} />,
    );

    expect(screen.getByText('编辑项目')).toBeInTheDocument();
    expect((screen.getByLabelText('名称') as HTMLInputElement).value).toBe('英语六级真题冲刺');

    // 关闭动画期间（open=false 且父组件把 task 清空为 null）保留上次编辑标题与删除按钮不闪变（inert 阻止交互）
    rerender(<ProjectQuickEditModal open={false} task={null} onClose={onClose} onSaved={onSaved} />);
    expect(screen.getByText('编辑项目')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '删除', hidden: true })).toBeInTheDocument();

    // 重新以新建态打开时清空标题和状态
    rerender(<ProjectQuickEditModal open task={null} onClose={onClose} onSaved={onSaved} />);
    await waitFor(() => {
      expect(screen.getByText('新建项目')).toBeInTheDocument();
      expect((screen.getByLabelText('名称') as HTMLInputElement).value).toBe('');
      expect(screen.queryByRole('button', { name: '删除' })).not.toBeInTheDocument();
    });
  });

  it('PRJ-04: merges latest db task timeSpent, updates projectMeta.kind on endDate clear, and cleans progress fields on kind switch', async () => {
    mockDb.tasks = [{
      ...projectTask,
      timeSpent: 45,
      endDate: undefined,
    }];
    const noEndTask: Task = { ...projectTask, endDate: undefined };
    const { onSaved } = renderModal(noEndTask);

    // 切换为时长累计，清理 count 的 currentCount，但保留最新后台累加的 timeSpent: 45
    const kindInput = screen.getByLabelText('推进方式');
    fireEvent.focus(kindInput);
    fireEvent.keyDown(kindInput, { key: 'ArrowDown', keyCode: 40 });
    fireEvent.keyDown(kindInput, { key: 'ArrowDown', keyCode: 40 });
    fireEvent.keyDown(kindInput, { key: 'Enter', keyCode: 13 });

    await waitFor(() => {
      expect((screen.getByLabelText('目标总量') as HTMLInputElement).value).toBe('600');
    });

    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => expect(dbWriteSpy).toHaveBeenCalledTimes(1));
    const saved = mockDb.tasks.find((t) => t.id === 'proj-1') as Task;
    expect(saved.timeSpent).toBe(45);
    expect(saved.projectMeta?.kind).toBe('continuous');
    expect(saved.progressConfig?.type).toBe('time');
    expect(saved.progressConfig?.unit).toBe('分钟');
    expect(saved.progressConfig?.currentCount).toBe(45);
    expect(onSaved).toHaveBeenCalledWith(30, 'proj-1');
  });

  it('PRJ-05: allows temporary empty string in numeric steppers and clamps on blur / submit', async () => {
    mockDb.tasks = [];
    const { onSaved } = renderModal(null);

    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '草稿测试' } });
    const totalInput = screen.getByLabelText('目标总量') as HTMLInputElement;
    const stepInput = screen.getByLabelText('单步步长') as HTMLInputElement;

    fireEvent.change(totalInput, { target: { value: '' } });
    expect(totalInput.value).toBe('');
    fireEvent.change(totalInput, { target: { value: '25' } });
    fireEvent.blur(totalInput);
    expect(totalInput.value).toBe('25');

    fireEvent.change(stepInput, { target: { value: '' } });
    expect(stepInput.value).toBe('');
    fireEvent.change(stepInput, { target: { value: '80' } });
    // 提交时 step 会被夹取到 total=25
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => expect(dbWriteSpy).toHaveBeenCalledTimes(1));
    const saved = mockDb.tasks[0] as Task;
    expect(saved.progressConfig?.total).toBe(25);
    expect(onSaved).toHaveBeenCalledWith(25, saved.id);
  });

  it('rejects whitespace-only title, trims valid title, converts time units sensibly, and guards delete double-click', async () => {
    mockDb.tasks = [];
    renderModal(null);

    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    expect(await screen.findByText('请输入名称', undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(dbWriteSpy).not.toHaveBeenCalled();

    // 切到时长累计，再从分钟切到小时：600 分钟/步长30 -> 10 小时/步长0.5
    const kindInput = screen.getByLabelText('推进方式');
    fireEvent.focus(kindInput);
    fireEvent.keyDown(kindInput, { key: 'ArrowDown', keyCode: 40 });
    fireEvent.keyDown(kindInput, { key: 'ArrowDown', keyCode: 40 });
    fireEvent.keyDown(kindInput, { key: 'Enter', keyCode: 13 });

    await waitFor(() => {
      expect((screen.getByLabelText('目标总量') as HTMLInputElement).value).toBe('600');
    });

    const unitSelect = screen.getByRole('combobox', { name: '单位' });
    fireEvent.mouseDown(unitSelect);
    let hourOption: Element | undefined;
    await waitFor(() => {
      hourOption = Array.from(document.querySelectorAll('.ant-select-item-option')).find(
        (n) => n.textContent?.trim() === '小时'
      );
      expect(hourOption).toBeTruthy();
    });
    fireEvent.click(hourOption!);

    await waitFor(() => {
      expect((screen.getByLabelText('目标总量') as HTMLInputElement).value).toBe('10');
      expect((screen.getByLabelText('单步步长') as HTMLInputElement).value).toBe('0.5');
    });

    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '  剪辑练习  ' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(dbWriteSpy).toHaveBeenCalledTimes(1));
    expect((mockDb.tasks[0] as Task).title).toBe('剪辑练习');

    // 编辑态删除防重入
    let resolveDelete!: () => void;
    softDeleteTask.mockImplementationOnce(() => new Promise((resolve) => {
      resolveDelete = () => resolve({ changed: true });
    }));
    const { onDeleted: onEditDeleted } = renderModal(projectTask);
    const delBtn = screen.getAllByRole('button', { name: '删除' }).slice(-1)[0];
    fireEvent.click(delBtn);
    fireEvent.click(delBtn);
    expect(softDeleteTask).toHaveBeenCalledTimes(1);
    resolveDelete();
    await waitFor(() => expect(onEditDeleted).toHaveBeenCalledWith('proj-1'));
  });

  it('rejects endDate earlier than project startDate (TASK-10)', async () => {
    renderModal({
      ...projectTask,
      startDate: '2026-12-01',
      endDate: '2026-11-20',
    });

    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    expect(await screen.findByText('截止日期不能早于开始日期', undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(dbWriteSpy).not.toHaveBeenCalled();
  });

  it('TASKS-3: soft-deletes abandoned progress records and strips legacy logs when switching progress kind', async () => {
    mockDb.tasks = [{
      ...projectTask,
      progressConfig: {
        type: 'count',
        total: 10,
        unit: '套',
        currentCount: 5,
        logs: [{ date: '2026-12-05', value: 5, absoluteValue: 5, timestamp: 1733356800000 }],
      },
    }];
    mockDb.progressRecords = [
      { id: 'rec-count-1', taskId: 'proj-1', date: '2026-12-05', unitType: 'count', delta: 5, createdAt: '2026-12-05T08:00:00.000Z' },
    ];
    const { onSaved } = renderModal(projectTask);

    // 从「计数推进」切换到「天数坚持」
    const kindInput = screen.getByLabelText('推进方式');
    fireEvent.mouseDown(kindInput);
    const dayKindOption = await screen.findByText('天数坚持');
    fireEvent.click(dayKindOption);

    await waitFor(() => {
      expect((screen.getByLabelText('单位') as HTMLInputElement).value).toBe('天');
    });

    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => expect(dbWriteSpy).toHaveBeenCalledTimes(1));
    const saved = mockDb.tasks.find((t) => t.id === 'proj-1') as Task;
    expect(saved.progressConfig).toEqual({
      type: 'count',
      unit: '天',
      total: 21,
      currentCount: 0,
    });
    expect(saved.progressConfig?.logs).toBeUndefined();
    expect(mockDb.progressRecords.find((r) => r.id === 'rec-count-1')?.deletedAt).toBeTruthy();
    expect(onSaved).toHaveBeenCalledWith(1, 'proj-1');
  });

  it('TASKS-3: does not soft-delete progress records when saving without switching progress kind', async () => {
    mockDb.progressRecords = [
      { id: 'rec-count-keep', taskId: 'proj-1', date: '2026-12-05', unitType: 'count', delta: 5, createdAt: '2026-12-05T08:00:00.000Z' },
    ];
    renderModal(projectTask);
    fireEvent.click(screen.getByRole('button', { name: '增加目标总量' }));
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => expect(dbWriteSpy).toHaveBeenCalledTimes(1));
    expect(mockDb.progressRecords.find((r) => r.id === 'rec-count-keep')?.deletedAt).toBeUndefined();
  });

  it('PC-5: prompts unsaved-changes confirmation when closing after editing 目标总量 or 单步步长 via QuickEditStepper', async () => {
    const { onClose } = renderModal(projectTask);

    // 仅点目标总量「+」按钮后点取消：必须触发未保存确认，不直接关闭
    fireEvent.click(screen.getByRole('button', { name: '增加目标总量' }));
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect((await screen.findAllByText('尚未保存修改，是否直接关闭？', undefined, { timeout: 5000 })).length).toBeGreaterThan(0);
    expect(onClose).not.toHaveBeenCalled();

    // 点「直接关闭」后才调用 onClose
    fireEvent.click(screen.getByRole('button', { name: '直接关闭' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));

    // 另起一次：仅在单步步长输入框键入新值（未失焦）点取消，同样触发未保存确认
    const { onClose: onClose2 } = renderModal(projectTask);
    const stepInputs = screen.getAllByLabelText('单步步长');
    fireEvent.change(stepInputs[stepInputs.length - 1], { target: { value: '3' } });
    const cancelBtns = screen.getAllByRole('button', { name: '取消' });
    fireEvent.click(cancelBtns[cancelBtns.length - 1]);
    expect((await screen.findAllByText('尚未保存修改，是否直接关闭？', undefined, { timeout: 5000 })).length).toBeGreaterThan(0);
    expect(onClose2).not.toHaveBeenCalled();
  });

  it('PC-6: rejects unit "天" in 计数推进 mode so it cannot silently morph into 天数坚持 or wipe progress records', async () => {
    renderModal(projectTask);

    const unitInput = screen.getByLabelText('单位') as HTMLInputElement;
    expect(unitInput.placeholder).toBe('套 / 页 / 题 / 章');

    fireEvent.change(unitInput, { target: { value: '天' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    expect(
      await screen.findByText('计数推进不能使用「天」作为单位，请将推进方式切换为「天数坚持」', undefined, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(dbWriteSpy).not.toHaveBeenCalled();
  });

  it('T07-03: preserves decimal hours (0.5 / 1.5) in quick edit modal and converts 90 minutes accurately', async () => {
    mockDb.tasks = [];
    const { onSaved } = renderModal(null);

    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '精听训练' } });
    const kindInput = screen.getByLabelText('推进方式');
    fireEvent.focus(kindInput);
    fireEvent.keyDown(kindInput, { key: 'ArrowDown', keyCode: 40 });
    fireEvent.keyDown(kindInput, { key: 'ArrowDown', keyCode: 40 });
    fireEvent.keyDown(kindInput, { key: 'Enter', keyCode: 13 });

    await waitFor(() => {
      expect((screen.getByLabelText('目标总量') as HTMLInputElement).value).toBe('600');
    });

    // 90 分钟切到小时应精确转为 1.5 小时（而非四舍五入为 2）
    const totalInput = screen.getByLabelText('目标总量') as HTMLInputElement;
    fireEvent.change(totalInput, { target: { value: '90' } });
    fireEvent.blur(totalInput);

    const unitSelect = screen.getByRole('combobox', { name: '单位' });
    fireEvent.mouseDown(unitSelect);
    const hourOption = await waitFor(() => {
      const found = Array.from(document.querySelectorAll('.ant-select-item-option')).find(
        (n) => n.textContent?.trim() === '小时',
      );
      expect(found).toBeTruthy();
      return found!;
    });
    fireEvent.click(hourOption);

    await waitFor(() => {
      expect((screen.getByLabelText('目标总量') as HTMLInputElement).value).toBe('1.5');
      expect((screen.getByLabelText('单步步长') as HTMLInputElement).value).toBe('0.5');
    });

    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(dbWriteSpy).toHaveBeenCalledTimes(1));
    const saved = mockDb.tasks[0] as Task;
    expect(saved.progressConfig).toMatchObject({ type: 'time', unit: '小时', total: 1.5 });
    expect(onSaved).toHaveBeenCalledWith(0.5, saved.id);
  });

  it('T07-10: resets timeSpent to 0 and clears focusLog task links when choosing reset on duration -> count conversion', async () => {
    const durationTask: Task = {
      ...projectTask,
      id: 'proj-duration-reset',
      timeSpent: 120,
      progressConfig: { type: 'time', total: 300, unit: '分钟' },
    };
    mockDb.tasks = [durationTask];
    mockDb.progressRecords = [
      { id: 'rec-min-1', taskId: 'proj-duration-reset', date: '2026-12-05', unitType: 'minute', delta: 120, createdAt: '2026-12-05T08:00:00.000Z' },
    ];
    mockDb.focusLogs = [
      { id: 'flog-1', taskId: 'proj-duration-reset', date: '2026-12-05', startTime: '09:00', endTime: '11:00', duration: 120, tag: '学习' },
    ];
    renderModal(durationTask);

    const kindInput = screen.getByLabelText('推进方式');
    fireEvent.mouseDown(kindInput);
    const countOption = await waitFor(() => {
      const found = Array.from(document.querySelectorAll('.ant-select-item-option')).find(
        (node) => node.textContent?.trim() === '计数推进',
      );
      expect(found).toBeTruthy();
      return found as HTMLElement;
    });
    fireEvent.click(countOption);

    await waitFor(() => {
      expect((screen.getByLabelText('目标总量') as HTMLInputElement).value).toBe('10');
    });

    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    const resetBtn = await screen.findByRole('button', { name: '清零已投入时长' });
    fireEvent.click(resetBtn);

    await waitFor(() => expect(dbWriteSpy).toHaveBeenCalledTimes(1));

    const saved = mockDb.tasks.find((t) => t.id === 'proj-duration-reset') as Task;
    expect(saved.timeSpent).toBe(0);
    expect(saved.progressConfig).toMatchObject({ type: 'count', unit: '套', total: 10, currentCount: 0 });
    expect(mockDb.progressRecords.find((r) => r.id === 'rec-min-1')?.deletedAt).toBeTruthy();
    expect(mockDb.focusLogs[0].taskId).toBeUndefined();
  });

  it('AUD-004: preserves concurrent currentCount/timeSpent on save, keeps modal open on transient read error, and closes only when task is genuinely deleted', async () => {
    // 1) 并发新增进度后在快捷编辑弹窗只改标题：必须保留并发增大的 currentCount=9 和 timeSpent=80
    mockDb.tasks = [{
      ...projectTask,
      progressConfig: { type: 'count', total: 10, unit: '套', currentCount: 9 },
      timeSpent: 80,
    }];
    const { onSaved } = renderModal(projectTask);
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '并发保留标题' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => expect(dbWriteSpy).toHaveBeenCalledTimes(1));
    const saved = mockDb.tasks.find((t) => t.id === 'proj-1') as Task;
    expect(saved.title).toBe('并发保留标题');
    expect(saved.progressConfig?.currentCount).toBe(9);
    expect(saved.timeSpent).toBe(80);
    expect(onSaved).toHaveBeenCalledWith(1, 'proj-1');
    cleanup();

    // 2) 瞬时读库异常时保留弹窗与用户输入，不误报“该项目已被删除”
    (window as unknown as { electronAPI: { dbRead: ReturnType<typeof vi.fn> } }).electronAPI.dbRead.mockRejectedValueOnce(
      new Error('SQLITE_BUSY'),
    );
    const { onClose: onCloseErr } = renderModal(projectTask);
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '未丢失编辑' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    expect(await screen.findByText('保存项目失败，请重试', undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(onCloseErr).not.toHaveBeenCalled();
    expect((screen.getByLabelText('名称') as HTMLInputElement).value).toBe('未丢失编辑');
    cleanup();

    // 3) 若数据库中确实已删除该项目，才提示并关闭弹窗
    mockDb.tasks = [{ ...projectTask, deletedAt: '2026-12-02T00:00:00.000Z' }];
    const { onClose: onCloseDeleted } = renderModal(projectTask);
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    expect(await screen.findByText('该项目已被删除', undefined, { timeout: 5000 })).toBeInTheDocument();
    await waitFor(() => expect(onCloseDeleted).toHaveBeenCalledTimes(1));
  });

  it('AUD-005: supports keep vs cancel vs reset in 3-button confirm for both count->minute and minute->count conversions', async () => {
    // 1) count -> minute 且已有 timeSpent=90：选「保留历史专注时长（90 分钟）」保留 timeSpent=90；选「取消」中止写盘
    const countWithHistory: Task = {
      ...projectTask,
      id: 'proj-keep-hist',
      timeSpent: 90,
      progressConfig: { type: 'count', total: 10, unit: '套', currentCount: 4 },
    };
    mockDb.tasks = [countWithHistory];
    const { onSaved } = renderModal(countWithHistory);

    const kindInput = screen.getByLabelText('推进方式');
    fireEvent.focus(kindInput);
    fireEvent.keyDown(kindInput, { key: 'ArrowDown', keyCode: 40 });
    fireEvent.keyDown(kindInput, { key: 'ArrowDown', keyCode: 40 });
    fireEvent.keyDown(kindInput, { key: 'Enter', keyCode: 13 });
    await waitFor(() => {
      expect((screen.getByLabelText('目标总量') as HTMLInputElement).value).toBe('600');
    });

    // 先点保存再点「取消」：不写库
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    const cancelConfirmBtn = await screen.findByRole('button', { name: '取消' });
    fireEvent.click(cancelConfirmBtn);
    expect(dbWriteSpy).not.toHaveBeenCalled();

    // 再次保存并选「保留历史专注时长（90 分钟）」
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    fireEvent.click(await screen.findByRole('button', { name: '保留历史专注时长（90 分钟）' }));
    await waitFor(() => expect(dbWriteSpy).toHaveBeenCalledTimes(1));
    expect(mockDb.tasks[0].timeSpent).toBe(90);
    expect(mockDb.tasks[0].progressConfig?.type).toBe('time');
    expect(onSaved).toHaveBeenCalled();
    cleanup();

    // 2) minute -> count 且已有 timeSpent=120：选「保留已投入时长（120 分钟）」不静默归零
    const minuteTask: Task = {
      ...projectTask,
      id: 'proj-keep-min',
      timeSpent: 120,
      progressConfig: { type: 'time', total: 300, unit: '分钟' },
    };
    mockDb.tasks = [minuteTask];
    renderModal(minuteTask);
    const kindInput2 = screen.getByLabelText('推进方式');
    fireEvent.mouseDown(kindInput2);
    const countOpt = await waitFor(() => {
      const found = Array.from(document.querySelectorAll('.ant-select-item-option')).find(
        (n) => n.textContent?.trim() === '计数推进',
      );
      expect(found).toBeTruthy();
      return found as HTMLElement;
    });
    fireEvent.click(countOpt);

    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    fireEvent.click(await screen.findByRole('button', { name: '保留已投入时长（120 分钟）' }));
    await waitFor(() => expect(dbWriteSpy).toHaveBeenCalledTimes(2));
    expect(mockDb.tasks[0].timeSpent).toBe(120);
    expect(mockDb.tasks[0].progressConfig?.type).toBe('count');
  });

  it('closes untouched create and edit modals without unsaved-changes confirmation, and prompts on real kind switch', async () => {
    // 1. 新建态未修改直接取消：不弹未保存确认框
    const { onClose: onCreateClose } = renderModal(null);
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(onCreateClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('尚未保存修改，是否直接关闭？')).not.toBeInTheDocument();
    cleanup();

    // 2. 编辑态未修改直接取消：不弹未保存确认框
    const { onClose: onEditClose } = renderModal(projectTask);
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(onEditClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('尚未保存修改，是否直接关闭？')).not.toBeInTheDocument();
    cleanup();

    // 3. 修改名称再改回原值：不弹未保存确认框
    const { onClose: onRevertedClose } = renderModal(projectTask);
    const titleInput = screen.getByLabelText('名称');
    fireEvent.change(titleInput, { target: { value: '临时改动' } });
    fireEvent.change(titleInput, { target: { value: projectTask.title } });
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(onRevertedClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('尚未保存修改，是否直接关闭？')).not.toBeInTheDocument();
    cleanup();

    // 4. 仅切换推进方式下拉框后点取消：弹出未保存确认框
    const { onClose: onKindChangedClose } = renderModal(projectTask);
    const kindInput = screen.getByLabelText('推进方式');
    fireEvent.mouseDown(kindInput);
    fireEvent.click(await screen.findByText('天数坚持'));
    await waitFor(() => {
      expect((screen.getByLabelText('单位') as HTMLInputElement).value).toBe('天');
    });
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect((await screen.findAllByText('尚未保存修改，是否直接关闭？', undefined, { timeout: 5000 })).length).toBeGreaterThan(0);
    expect(onKindChangedClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '直接关闭' }));
    await waitFor(() => expect(onKindChangedClose).toHaveBeenCalledTimes(1));
  });

  it('disables QuickEditStepper inputs and +/- buttons while save is in flight', async () => {
    let rejectWrite!: (err: Error) => void;
    dbWriteSpy.mockImplementationOnce(
      () => new Promise((_, reject) => {
        rejectWrite = reject;
      }),
    );

    renderModal(projectTask);
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '增加目标总量' })).toBeDisabled();
      expect(screen.getByRole('button', { name: '减少目标总量' })).toBeDisabled();
      expect(screen.getByLabelText('目标总量')).toBeDisabled();
      expect(screen.getByRole('button', { name: '增加单步步长' })).toBeDisabled();
    });

    rejectWrite(new Error('save failed'));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '增加目标总量' })).not.toBeDisabled();
    });
  });
});
