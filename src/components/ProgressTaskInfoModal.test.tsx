import { App } from 'antd';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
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

    expect(screen.getByTestId('progress-task-paper-modal')).toBeInTheDocument();
    expect(screen.getByTestId('progress-task-paper-modal').closest('.ant-modal')).toHaveClass('paper-modal');
    expect(screen.getByRole('button', { name: '切换项目状态' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '编辑项目' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '删除项目' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '关闭详情' })).toBeInTheDocument();
    expect(document.querySelector('.paper-modal__danger-divider')).toBeInTheDocument();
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

    fireEvent.click(screen.getByTestId('project-detail-supplement-trigger'));

    expect(await screen.findByTestId('progress-task-supplement-paper-modal')).toBeInTheDocument();
    expect(screen.getByTestId('progress-task-paper-modal')).toBeInTheDocument();
    expect(document.querySelector('.paper-modal--stack-top')).toHaveClass('paper-modal');

    const supplementModeSwitch = screen.getByTestId('progress-task-supplement-mode-switch');
    expect(supplementModeSwitch).toHaveClass('lm-ds-segmented');
    expect(supplementModeSwitch).not.toHaveClass('paper-segmented-control');
    expect(supplementModeSwitch).toHaveAttribute('aria-label', '补录方式');
    expect(screen.getByRole('tab', { name: '修改累计' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('tab', { name: '添加增量' }));
    expect(screen.getByRole('tab', { name: '添加增量' })).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(screen.getByTestId('progress-task-supplement-cancel'));

    await waitFor(() => {
      expect(screen.getByTestId('progress-task-supplement-paper-modal')).toHaveClass('paper-modal__shell--closing');
    });
    expect(screen.getByTestId('progress-task-paper-modal')).toBeInTheDocument();
  });

  it('PRJ-05: 计数型输入框仅在失焦/回车或步进按钮确认时写库，清空失焦不误清零', async () => {
    const task = (window as any).__test_db__.tasks[0];
    const onChanged = vi.fn();

    render(
      <App>
        <ProgressTaskInfoModal
          open
          task={task}
          todayDate={dayjs().format('YYYY-MM-DD')}
          onClose={vi.fn()}
          onEdit={vi.fn()}
          onChanged={onChanged}
        />
      </App>,
    );

    const input = screen.getByRole('spinbutton') as HTMLInputElement;
    expect(input.value).toBe('2');

    // 输入过程不立即写库
    fireEvent.change(input, { target: { value: '6' } });
    expect((window as any).electronAPI.dbUpdate).not.toHaveBeenCalled();

    // 回车确认写库
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter', keyCode: 13 });
    await waitFor(() => {
      expect((window as any).electronAPI.dbUpdate).toHaveBeenCalled();
    });
    expect((window as any).__test_db__.tasks[0].progressConfig.currentCount).toBe(6);

    // 清空后失焦：恢复为当前值 6，不误清零写库
    const prevCalls = (window as any).electronAPI.dbUpdate.mock.calls.length;
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.blur(input);
    await waitFor(() => {
      expect(input.value).toBe('6');
    });
    expect((window as any).electronAPI.dbUpdate.mock.calls.length).toBe(prevCalls);
  });

  it('PRJ-06: 已达 100% 目标项目切回未完成状态时拦截并提示，不写出矛盾状态', async () => {
    const today = dayjs().format('YYYY-MM-DD');
    const completedTask = {
      ...(window as any).__test_db__.tasks[0],
      id: 'project-full',
      status: 'completed',
      progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 10 },
      projectMeta: {
        kind: 'stage',
        status: 'completed',
        completedAt: today,
        completionSource: 'auto',
      },
    };
    (window as any).__test_db__.tasks = [completedTask];
    const onChanged = vi.fn();

    render(
      <App>
        <ProgressTaskInfoModal
          open
          task={completedTask}
          todayDate={today}
          onClose={vi.fn()}
          onEdit={vi.fn()}
          onChanged={onChanged}
        />
      </App>,
    );

    fireEvent.click(screen.getByRole('button', { name: '切换项目状态' }));
    fireEvent.click(await screen.findByText('进行中'));

    await waitFor(() => {
      expect(screen.getByText('进度已满，如需重新开启请先调低进度或调大目标')).toBeInTheDocument();
    });
    expect((window as any).electronAPI.dbUpdate).not.toHaveBeenCalled();
    expect((window as any).__test_db__.tasks[0].projectMeta.status).toBe('completed');
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('PRJ-08: 天数坚持项目当日达上限后禁用增加进度按钮', () => {
    const today = dayjs().format('YYYY-MM-DD');
    const dayTask = {
      ...(window as any).__test_db__.tasks[0],
      id: 'project-day-full',
      startDate: today,
      progressConfig: { type: 'count', total: 21, unit: '天', currentCount: 1 },
      projectMeta: { kind: 'continuous', status: 'in_progress' },
    };

    render(
      <App>
        <ProgressTaskInfoModal
          open
          task={dayTask}
          todayDate={today}
          onClose={vi.fn()}
          onEdit={vi.fn()}
          onChanged={vi.fn()}
        />
      </App>,
    );

    const plusBtn = screen.getByRole('button', { name: '增加项目进度' });
    expect(plusBtn).toBeDisabled();
    expect(plusBtn).toHaveAttribute('title', '今日天数已记录');
  });

  it('TASK-18: 未开始的天数坚持项目提示「项目尚未开始」而非「今日天数已记录」', () => {
    const today = dayjs().format('YYYY-MM-DD');
    const futureDayTask = {
      ...(window as any).__test_db__.tasks[0],
      id: 'project-day-future',
      startDate: dayjs(today).add(5, 'day').format('YYYY-MM-DD'),
      progressConfig: { type: 'count', total: 21, unit: '天', currentCount: 0 },
      projectMeta: { kind: 'continuous', status: 'not_started' },
    };

    render(
      <App>
        <ProgressTaskInfoModal
          open
          task={futureDayTask}
          todayDate={today}
          onClose={vi.fn()}
          onEdit={vi.fn()}
          onChanged={vi.fn()}
        />
      </App>,
    );

    const plusBtn = screen.getByRole('button', { name: '增加项目进度' });
    expect(plusBtn).toBeDisabled();
    expect(plusBtn).toHaveAttribute('title', '项目尚未开始');
  });

  it('后台 task 刷新不关闭已打开的补录弹窗，切换模式会重置输入，空描述不渲染空白描述区', async () => {
    const timeTask = {
      ...(window as any).__test_db__.tasks[0],
      id: 'project-time-refresh',
      title: 'Time Refresh Project',
      timeSpent: 30,
      description: '   ',
      progressConfig: { type: 'time', total: 120, unit: '分钟' },
      projectMeta: { kind: 'continuous', status: 'in_progress' },
    };

    const { rerender } = render(
      <App>
        <ProgressTaskInfoModal
          open
          task={timeTask}
          todayDate={dayjs().format('YYYY-MM-DD')}
          onClose={vi.fn()}
          onEdit={vi.fn()}
          onChanged={vi.fn()}
        />
      </App>,
    );

    // 去除重复标题与空白描述区域
    expect(screen.getAllByText('Time Refresh Project')).toHaveLength(1);
    expect(document.querySelector('.progress-task-paper__description')).toBeNull();

    // 打开补录弹窗并输入内容
    fireEvent.click(screen.getByTestId('project-detail-supplement-trigger'));
    const supplementInput = (await screen.findByLabelText('新的累计')) as HTMLInputElement;
    expect(supplementInput.value).toBe('30');

    // 切换增量模式后输入清空重置
    fireEvent.click(screen.getByRole('tab', { name: '添加增量' }));
    const deltaInput = (await screen.findByLabelText('增加')) as HTMLInputElement;
    expect(deltaInput.value).toBe('');
    fireEvent.change(deltaInput, { target: { value: '15' } });
    expect(deltaInput.value).toBe('15');

    // 后台 task 对象刷新（同 id）不应关闭补录弹窗或清空输入
    rerender(
      <App>
        <ProgressTaskInfoModal
          open
          task={{ ...timeTask, timeSpent: 40 }}
          todayDate={dayjs().format('YYYY-MM-DD')}
          onClose={vi.fn()}
          onEdit={vi.fn()}
          onChanged={vi.fn()}
        />
      </App>,
    );
    expect(screen.getByTestId('progress-task-supplement-paper-modal')).toBeInTheDocument();
    expect((screen.getByLabelText('增加') as HTMLInputElement).value).toBe('15');
  });

  it('TASKS-6: 补录输入极端超大数值 1e308 时在界面层拦截提示且不向数据库写入 Infinity/null', async () => {
    const hourTask = {
      ...(window as any).__test_db__.tasks[0],
      id: 'project-hour-extreme',
      title: 'Hour Extreme Project',
      timeSpent: 60,
      progressConfig: { type: 'time', total: 10, unit: '小时', currentCount: 60 },
      projectMeta: { kind: 'continuous', status: 'in_progress' },
    };
    (window as any).__test_db__.tasks = [hourTask];

    render(
      <App>
        <ProgressTaskInfoModal
          open
          task={hourTask}
          todayDate={dayjs().format('YYYY-MM-DD')}
          onClose={vi.fn()}
          onEdit={vi.fn()}
          onChanged={vi.fn()}
        />
      </App>,
    );

    fireEvent.click(screen.getByTestId('project-detail-supplement-trigger'));
    const input = (await screen.findByLabelText('新的累计')) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '1e308' } });
    fireEvent.click(screen.getByTestId('progress-task-supplement-confirm'));

    await waitFor(() => {
      expect(screen.getByText('输入数值超出允许范围')).toBeInTheDocument();
    });
    expect((window as any).electronAPI.dbUpdate).not.toHaveBeenCalled();
    expect((window as any).__test_db__.tasks[0].timeSpent).toBe(60);
    expect((window as any).__test_db__.progressRecords).toHaveLength(0);
  });

  it('PC-7: clears paused override on future-start project with feedback and surfaces message when already schedule-driven not_started', async () => {
    const today = dayjs().format('YYYY-MM-DD');
    const futureStart = dayjs(today).add(10, 'day').format('YYYY-MM-DD');
    const pausedFutureTask = {
      ...(window as any).__test_db__.tasks[0],
      id: 'project-future-paused',
      title: '未来搁置项目',
      startDate: futureStart,
      endDate: dayjs(today).add(20, 'day').format('YYYY-MM-DD'),
      progressConfig: { type: 'count', total: 10, unit: '套', currentCount: 0 },
      projectMeta: { kind: 'stage', status: 'paused', manualStatus: 'paused' },
    };
    (window as any).__test_db__.tasks = [pausedFutureTask];
    const onChanged = vi.fn();

    render(
      <App>
        <ProgressTaskInfoModal
          open
          task={pausedFutureTask}
          todayDate={today}
          onClose={vi.fn()}
          onEdit={vi.fn()}
          onChanged={onChanged}
        />
      </App>,
    );

    // 1. 搁置的未来项目切「进行中」：解除搁置，回到排期驱动的「未开始」并给清晰提示
    fireEvent.click(screen.getByRole('button', { name: '切换项目状态' }));
    fireEvent.click(await screen.findByText('进行中'));

    await waitFor(() => {
      expect(document.querySelector('.project-detail-status-pill')).toHaveTextContent('未开始');
      expect(screen.getByText('已恢复自动排期，项目尚未到达开始日期，当前为未开始')).toBeInTheDocument();
    });
    expect((window as any).__test_db__.tasks[0].projectMeta.manualStatus).toBeNull();
    expect(onChanged).toHaveBeenCalledTimes(1);

    // 2. 再次点「进行中」：因未到开始日期不能进入进行中，明确提示而非静默无反馈
    fireEvent.click(screen.getByRole('button', { name: '切换项目状态' }));
    fireEvent.click(await screen.findByText('进行中'));

    await waitFor(() => {
      expect(screen.getByText('项目尚未到达开始日期，暂无法设为进行中')).toBeInTheDocument();
    });
  });

  it('PC-13: routes type=time unit=天 projects to day quick-change controls with day-limit disable and feedback', async () => {
    const today = dayjs().format('YYYY-MM-DD');
    const timeDayTask = {
      ...(window as any).__test_db__.tasks[0],
      id: 'project-time-day',
      title: '每日练习天数',
      startDate: today,
      endDate: undefined,
      progressConfig: { type: 'time', total: 21, unit: '天', currentCount: 1 },
      projectMeta: { kind: 'continuous', status: 'in_progress' },
    };
    (window as any).__test_db__.tasks = [timeDayTask];

    render(
      <App>
        <ProgressTaskInfoModal
          open
          task={timeDayTask}
          todayDate={today}
          onClose={vi.fn()}
          onEdit={vi.fn()}
          onChanged={vi.fn()}
        />
      </App>,
    );

    // 不走绕开天数拦截的「补录」入口，改走带今日上限保护的天数快捷控件
    expect(screen.queryByTestId('project-detail-supplement-trigger')).not.toBeInTheDocument();
    const plusBtn = screen.getByRole('button', { name: '增加项目进度' });
    expect(plusBtn).toBeDisabled();
    expect(plusBtn).toHaveAttribute('title', '今日天数已记录');

    // 手动输入超出当日上限的天数并回车：提示「今日天数已记录」且不写库
    const input = screen.getByRole('spinbutton', { name: '当前进度数值' });
    fireEvent.change(input, { target: { value: '5' } });
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter', keyCode: 13 });

    await waitFor(() => {
      expect(screen.getByText('今日天数已记录')).toBeInTheDocument();
    });
    expect((window as any).electronAPI.dbUpdate).not.toHaveBeenCalled();
  });

  it('T07-02: rejects negative numbers and unrounded decimals in detail count input and supplement without resetting progress to 0', async () => {
    const countTask = {
      ...(window as any).__test_db__.tasks[0],
      id: 'project-count-neg',
      progressConfig: { type: 'count', total: 100, unit: '次', currentCount: 40 },
    };
    const timeTask = {
      ...(window as any).__test_db__.tasks[0],
      id: 'project-time-neg',
      timeSpent: 30,
      progressConfig: { type: 'time', total: 120, unit: '分钟' },
      projectMeta: { kind: 'continuous', status: 'in_progress' },
    };
    (window as any).__test_db__.tasks = [countTask, timeTask];

    const { rerender } = render(
      <App>
        <ProgressTaskInfoModal
          open
          task={countTask}
          todayDate={dayjs().format('YYYY-MM-DD')}
          onClose={vi.fn()}
          onEdit={vi.fn()}
          onChanged={vi.fn()}
        />
      </App>,
    );

    const countInput = screen.getByRole('spinbutton', { name: '当前进度数值' }) as HTMLInputElement;
    fireEvent.change(countInput, { target: { value: '-5' } });
    fireEvent.keyDown(countInput, { key: 'Enter', code: 'Enter', keyCode: 13 });
    await waitFor(() => {
      expect(screen.getByText('进度数值不能为负数')).toBeInTheDocument();
    });
    expect((window as any).__test_db__.tasks[0].progressConfig.currentCount).toBe(40);
    expect((window as any).electronAPI.dbUpdate).not.toHaveBeenCalled();

    fireEvent.change(countInput, { target: { value: '2.6' } });
    fireEvent.keyDown(countInput, { key: 'Enter', code: 'Enter', keyCode: 13 });
    await waitFor(() => {
      expect(screen.getByText('次数或天数进度只能输入整数')).toBeInTheDocument();
    });
    expect((window as any).electronAPI.dbUpdate).not.toHaveBeenCalled();

    // 时长补录：修改累计输入 -5 拦截；添加增量输入 -50（30 - 50 < 0）拦截
    rerender(
      <App>
        <ProgressTaskInfoModal
          open
          task={timeTask}
          todayDate={dayjs().format('YYYY-MM-DD')}
          onClose={vi.fn()}
          onEdit={vi.fn()}
          onChanged={vi.fn()}
        />
      </App>,
    );

    fireEvent.click(screen.getByTestId('project-detail-supplement-trigger'));
    const absInput = (await screen.findByLabelText('新的累计')) as HTMLInputElement;
    fireEvent.change(absInput, { target: { value: '-5' } });
    fireEvent.click(screen.getByTestId('progress-task-supplement-confirm'));
    await waitFor(() => {
      expect(screen.getAllByText('进度数值不能为负数').length).toBeGreaterThanOrEqual(2);
    });

    fireEvent.click(screen.getByRole('tab', { name: '添加增量' }));
    const deltaInput = (await screen.findByLabelText('增加')) as HTMLInputElement;
    fireEvent.change(deltaInput, { target: { value: '-50' } });
    fireEvent.click(screen.getByTestId('progress-task-supplement-confirm'));
    await waitFor(() => {
      expect(screen.getByText('扣减后累计进度不能小于 0')).toBeInTheDocument();
    });
    expect((window as any).electronAPI.dbUpdate).not.toHaveBeenCalled();
  });

  it('T07-12: refreshes day-progress lock across dayStartHour rollover via useLogicalToday when todayDate is omitted', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 4, 10, 3, 59, 59));
    try {
      const dayTask = {
        ...(window as any).__test_db__.tasks[0],
        id: 'project-day-rollover',
        startDate: '2026-05-09',
        progressConfig: { type: 'count', total: 21, unit: '天', currentCount: 1 },
        projectMeta: { kind: 'continuous', status: 'in_progress' },
      };

      render(
        <App>
          <ProgressTaskInfoModal
            open
            task={dayTask}
            dayStartHour={4}
            onClose={vi.fn()}
            onEdit={vi.fn()}
            onChanged={vi.fn()}
          />
        </App>,
      );

      const plusBtn = screen.getByRole('button', { name: '增加项目进度' });
      expect(plusBtn).toBeDisabled();
      expect(plusBtn).toHaveAttribute('title', '今日天数已记录');

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });

      await waitFor(() => {
        expect(screen.getByRole('button', { name: '增加项目进度' })).not.toBeDisabled();
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('allows decreasing ahead-of-logical-date day projects and blocks future-start count/time projects with clear feedback', async () => {
    const aheadDayTask = {
      ...(window as any).__test_db__.tasks[0],
      id: 'project-day-ahead',
      startDate: '2026-05-09',
      progressConfig: { type: 'count', total: 10, unit: '天', currentCount: 5 },
      projectMeta: { kind: 'continuous', status: 'in_progress' },
    };
    (window as any).__test_db__.tasks = [aheadDayTask];
    const onChanged = vi.fn();

    const { rerender } = render(
      <App>
        <ProgressTaskInfoModal
          open
          task={aheadDayTask}
          todayDate="2026-05-10"
          onClose={vi.fn()}
          onEdit={vi.fn()}
          onChanged={onChanged}
        />
      </App>,
    );

    // maxDays = 2, currentBase = 5 -> decreasing from 5 to 4 must succeed
    fireEvent.click(screen.getByRole('button', { name: '减少项目进度' }));
    await waitFor(() => {
      expect(onChanged).toHaveBeenCalledTimes(1);
    });
    expect((window as any).__test_db__.tasks[0].progressConfig.currentCount).toBe(4);

    // Future-start count project disables + with 项目尚未开始 tooltip
    const futureCountTask = {
      ...(window as any).__test_db__.tasks[0],
      id: 'project-future-count',
      startDate: '2026-06-01',
      progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 0 },
      projectMeta: { kind: 'continuous', status: 'not_started' },
    };
    rerender(
      <App>
        <ProgressTaskInfoModal
          open
          task={futureCountTask}
          todayDate="2026-05-10"
          onClose={vi.fn()}
          onEdit={vi.fn()}
          onChanged={onChanged}
        />
      </App>,
    );
    const plusBtn = screen.getByRole('button', { name: '增加项目进度' });
    expect(plusBtn).toBeDisabled();
    expect(plusBtn).toHaveAttribute('title', '项目尚未开始');

    // Future-start time project disables supplement trigger with 项目尚未开始 tooltip
    const futureTimeTask = {
      ...(window as any).__test_db__.tasks[0],
      id: 'project-future-time',
      startDate: '2026-06-01',
      timeSpent: 0,
      progressConfig: { type: 'time', total: 10, unit: '小时', currentCount: 0 },
      projectMeta: { kind: 'continuous', status: 'not_started' },
    };
    rerender(
      <App>
        <ProgressTaskInfoModal
          open
          task={futureTimeTask}
          todayDate="2026-05-10"
          onClose={vi.fn()}
          onEdit={vi.fn()}
          onChanged={onChanged}
        />
      </App>,
    );
    const suppBtn = screen.getByTestId('project-detail-supplement-trigger');
    expect(suppBtn).toBeDisabled();
    expect(suppBtn).toHaveAttribute('title', '项目尚未开始');
  });
});
