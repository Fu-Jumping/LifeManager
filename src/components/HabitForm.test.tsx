import '@testing-library/jest-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Habit } from '../types';
import { MAX_SAFE_PROGRESS_VALUE } from '../utils/progressTime';
import HabitForm from './HabitForm';

if (!window.matchMedia) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

if (!(globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver) {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

const findSelectOption = (optionText: string): HTMLElement | undefined => {
  const visibleMatch = Array.from(
    document.querySelectorAll('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option'),
  ).find((node) => node.textContent?.trim() === optionText) as HTMLElement | undefined;
  if (visibleMatch) return visibleMatch;
  return Array.from(document.querySelectorAll('.ant-select-item-option')).find(
    (node) => node.textContent?.trim() === optionText,
  ) as HTMLElement | undefined;
};

const selectAntdOption = async (combobox: HTMLElement, optionText: string) => {
  fireEvent.mouseDown(combobox);
  let option: HTMLElement | undefined;
  await waitFor(() => {
    option = findSelectOption(optionText);
    expect(option).toBeTruthy();
  }, { timeout: 5000 });
  fireEvent.click(option!);
};

const renderHabitForm = (props: Partial<React.ComponentProps<typeof HabitForm>> = {}) => {
  const onCancel = props.onCancel ?? vi.fn();
  const onSave = props.onSave ?? vi.fn();
  return {
    onCancel,
    onSave,
    ...render(
      <AntdApp>
        <HabitForm
          visible={props.visible ?? true}
          onCancel={onCancel}
          onSave={onSave}
          initialValues={props.initialValues ?? null}
        />
      </AntdApp>,
    ),
  };
};

describe('HabitForm validation, field reset, and submit lock (HAB-07)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects whitespace-only title and trims valid title on submit', async () => {
    const onSave = vi.fn();
    renderHabitForm({ onSave });

    const titleInput = screen.getByPlaceholderText('例如：早起、阅读、喝水');
    fireEvent.change(titleInput, { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    expect(await screen.findByText('请输入名称', undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();

    fireEvent.change(titleInput, { target: { value: '  晨跑  ' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          title: '晨跑',
          type: 'boolean',
          goal: 1,
        }),
      );
    }, { timeout: 5000 });
  });

  it('requires goal > 0 for count/time habits and resets goal to 1 when switching back to boolean', async () => {
    const onSave = vi.fn();
    renderHabitForm({ onSave });

    fireEvent.change(screen.getByPlaceholderText('例如：早起、阅读、喝水'), {
      target: { value: '喝水' },
    });

    const comboboxes = screen.getAllByRole('combobox');
    await selectAntdOption(comboboxes[0], '计数 (次/个)');

    const goalSpin = screen.getByRole('spinbutton');
    fireEvent.change(goalSpin, { target: { value: '5' } });
    expect((goalSpin as HTMLInputElement).value).toBe('5');

    fireEvent.change(goalSpin, { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    expect(await screen.findByText('目标数值必须大于 0', undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();

    // 切回打钩类型，目标值重置为 1 且可直接保存
    await selectAntdOption(comboboxes[0], '打钩 (是/否)');

    await waitFor(() => {
      expect((screen.getByRole('spinbutton') as HTMLInputElement).value).toBe('1');
    }, { timeout: 5000 });

    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'boolean',
          goal: 1,
        }),
      );
    }, { timeout: 5000 });
  });

  it('clears frequencyDays/frequencyInterval when switching frequencyType and validates weekly/monthly/custom', async () => {
    const onSave = vi.fn();
    const editingWeekly: Habit = {
      id: 'h-weekly',
      title: '周练',
      type: 'boolean',
      goal: 1,
      unit: '次',
      frequency: { type: 'weekly', days: [1, 3] },
      archived: false,
      createdAt: '2026-12-01T00:00:00.000Z',
    };

    renderHabitForm({ onSave, initialValues: editingWeekly });

    const comboboxes = screen.getAllByRole('combobox');
    const frequencySelect = comboboxes[1];

    // 从每周切换为每月：必须清空原 [1, 3]，不串台成每月1日/3日，且未选日期时阻止提交
    await selectAntdOption(frequencySelect, '每月');
    expect(await screen.findByText('选择日期', undefined, { timeout: 5000 })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    expect(await screen.findByText('请至少选择一个日期', undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();

    // 切换为每周但不选天也阻止提交
    await selectAntdOption(frequencySelect, '每周');
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    expect(await screen.findByText('请至少选择一天', undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();

    // 切换为自定义间隔，必须 >= 1
    await selectAntdOption(frequencySelect, '自定义间隔');
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    expect(await screen.findByText('请输入间隔天数', undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();

    const intervalSpin = screen.getAllByRole('spinbutton')[1];
    fireEvent.change(intervalSpin, { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    expect(await screen.findByText('间隔天数必须大于等于 1', undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();

    fireEvent.change(intervalSpin, { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          frequency: expect.objectContaining({
            type: 'custom',
            interval: 3,
            days: undefined,
          }),
        }),
      );
    }, { timeout: 5000 });
  });

  it('resets form fields before populating when reopened and locks submit button while saving', async () => {
    let resolveSave: (() => void) | null = null;
    const onSave = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        }),
    );

    const editing: Habit = {
      id: 'h-edit',
      title: '旧习惯',
      type: 'count',
      goal: 8,
      unit: '杯',
      frequency: { type: 'weekly', days: [2] },
      archived: false,
      createdAt: '2026-12-01T00:00:00.000Z',
    };

    const { rerender } = render(
      <AntdApp>
        <HabitForm visible onCancel={vi.fn()} onSave={onSave} initialValues={editing} />
      </AntdApp>,
    );

    expect(screen.getByDisplayValue('旧习惯')).toBeInTheDocument();

    // 关闭后以新建态重新打开，应 resetFields 清除旧编辑态字段
    rerender(
      <AntdApp>
        <HabitForm visible={false} onCancel={vi.fn()} onSave={onSave} initialValues={null} />
      </AntdApp>,
    );
    rerender(
      <AntdApp>
        <HabitForm visible onCancel={vi.fn()} onSave={onSave} initialValues={null} />
      </AntdApp>,
    );

    const titleInput = screen.getByPlaceholderText('例如：早起、阅读、喝水') as HTMLInputElement;
    expect(titleInput.value).toBe('');

    fireEvent.change(titleInput, { target: { value: '新习惯' } });
    const saveBtn = screen.getByRole('button', { name: '保存' });
    fireEvent.click(saveBtn);
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledTimes(1);
    }, { timeout: 5000 });
    expect(saveBtn).toBeDisabled();

    await act(async () => {
      resolveSave?.();
    });

    await waitFor(() => {
      expect(saveBtn).not.toBeDisabled();
    }, { timeout: 5000 });
  });

  it('preserves initial icon, includes #10b981 swatch, and prompts confirmation when closing dirty form', async () => {
    const onSave = vi.fn();
    const onCancel = vi.fn();
    const editingWithIcon: Habit = {
      id: 'h-icon',
      title: '冥想',
      type: 'boolean',
      goal: 1,
      unit: '次',
      color: '#10b981',
      icon: 'lotus',
      frequency: { type: 'daily' },
      archived: false,
      createdAt: '2026-12-01T00:00:00.000Z',
    };

    renderHabitForm({ onSave, onCancel, initialValues: editingWithIcon });

    expect(screen.getByTestId('pc-color-swatch-10b981')).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
        id: 'h-icon',
        icon: 'lotus',
        color: '#10b981',
      }));
    }, { timeout: 5000 });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '取消' })).not.toBeDisabled();
    }, { timeout: 5000 });

    // 修改后点取消触发未保存确认，不直接关闭
    fireEvent.change(screen.getByDisplayValue('冥想'), { target: { value: '冥想改' } });
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect((await screen.findAllByText('放弃未保存的修改？', undefined, { timeout: 5000 })).length).toBeGreaterThan(0);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('HLTH-17 (D-04): shows month-end clamping hint when monthly days include 29-31', async () => {
    const monthlyEndHabit: Habit = {
      id: 'h-month-31',
      title: '月末盘点',
      type: 'boolean',
      goal: 1,
      unit: '次',
      frequency: { type: 'monthly', days: [31] },
      archived: false,
      createdAt: '2026-01-01T00:00:00.000Z',
    };

    renderHabitForm({ initialValues: monthlyEndHabit });
    expect(await screen.findByText(/自动贴到当月最后一天触发/, undefined, { timeout: 5000 })).toBeInTheDocument();
  });

  it('PC-4: interactively toggles monthly 29-31 month-end clamping hint when frequencyDays changes', async () => {
    renderHabitForm();

    // 切换到每月模式：初始未选日期，不显示月末吸附提示
    const frequencySelect = screen.getAllByRole('combobox')[1];
    await selectAntdOption(frequencySelect, '每月');
    expect(await screen.findByText('选择日期', undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.queryByText(/自动贴到当月最后一天触发/)).not.toBeInTheDocument();

    // 交互选中 31日：提示立即出现
    const daysSelect = screen.getAllByRole('combobox')[2];
    fireEvent.mouseDown(daysSelect);
    fireEvent.change(daysSelect, { target: { value: '31' } });
    let opt31: HTMLElement | undefined;
    await waitFor(() => {
      opt31 = findSelectOption('31日');
      expect(opt31).toBeTruthy();
    }, { timeout: 5000 });
    fireEvent.click(opt31!);
    expect(await screen.findByText(/自动贴到当月最后一天触发/, undefined, { timeout: 5000 })).toBeInTheDocument();

    // 移除已选中的 31日 标签：提示立即消失
    const removeBtn = document.querySelector('.ant-select-selection-item-remove') as HTMLElement | null;
    expect(removeBtn).toBeTruthy();
    fireEvent.click(removeBtn!);
    await waitFor(() => {
      expect(screen.queryByText(/自动贴到当月最后一天触发/)).not.toBeInTheDocument();
    }, { timeout: 5000 });
  });

  it('T07-11: sets max=MAX_SAFE_PROGRESS_VALUE on numeric goal input and prevents saving oversized goals', async () => {
    const onSave = vi.fn();
    renderHabitForm({ onSave });

    fireEvent.change(screen.getByPlaceholderText('例如：早起、阅读、喝水'), {
      target: { value: '超大目标测试' },
    });
    const comboboxes = screen.getAllByRole('combobox');
    await selectAntdOption(comboboxes[0], '计数 (次/个)');

    const goalSpin = screen.getByRole('spinbutton') as HTMLInputElement;
    expect(goalSpin).toHaveAttribute('aria-valuemax', String(MAX_SAFE_PROGRESS_VALUE));

    fireEvent.change(goalSpin, { target: { value: String(MAX_SAFE_PROGRESS_VALUE + 1) } });
    fireEvent.blur(goalSpin);
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          goal: MAX_SAFE_PROGRESS_VALUE,
        }),
      );
    }, { timeout: 5000 });
  });

  it('LM-068: enforces minimum positive goal of 0.01 on numeric goal input', async () => {
    const onSave = vi.fn();
    renderHabitForm({ onSave });

    fireEvent.change(screen.getByPlaceholderText('例如：早起、阅读、喝水'), {
      target: { value: '极小目标拦截' },
    });
    const comboboxes = screen.getAllByRole('combobox');
    await selectAntdOption(comboboxes[0], '计数 (次/个)');

    const goalSpin = screen.getByRole('spinbutton') as HTMLInputElement;
    await waitFor(() => {
      expect(goalSpin).not.toBeDisabled();
    }, { timeout: 5000 });
    fireEvent.change(goalSpin, { target: { value: '0.001' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    expect(await screen.findByText(/目标数值不能小于 0\.01/, undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('preserves unsaved edits across logicalTodayStr rollover, deduplicates weekly days, and avoids false dirty prompt on reversible switches', async () => {
    const onCancel = vi.fn();
    const onSave = vi.fn();

    const { rerender } = render(
      <AntdApp>
        <HabitForm
          visible
          onCancel={onCancel}
          onSave={onSave}
          logicalTodayStr="2026-05-10"
        />
      </AntdApp>,
    );

    const titleInput = screen.getByPlaceholderText('例如：早起、阅读、喝水');
    fireEvent.change(titleInput, { target: { value: '午夜未保存草稿' } });

    // Midnight rollover updates logicalTodayStr while modal remains open -> draft must stay intact
    rerender(
      <AntdApp>
        <HabitForm
          visible
          onCancel={onCancel}
          onSave={onSave}
          logicalTodayStr="2026-05-11"
        />
      </AntdApp>,
    );
    expect(screen.getByPlaceholderText('例如：早起、阅读、喝水')).toHaveValue('午夜未保存草稿');

    // Reversible frequency switch daily -> custom -> daily on untouched form should NOT trigger dirty prompt
    rerender(
      <AntdApp>
        <HabitForm
          visible={false}
          onCancel={onCancel}
          onSave={onSave}
          logicalTodayStr="2026-05-11"
        />
      </AntdApp>,
    );
    rerender(
      <AntdApp>
        <HabitForm
          visible
          onCancel={onCancel}
          onSave={onSave}
          logicalTodayStr="2026-05-11"
        />
      </AntdApp>,
    );
    const comboboxes = screen.getAllByRole('combobox');
    await selectAntdOption(comboboxes[1], '自定义间隔');
    await selectAntdOption(screen.getAllByRole('combobox')[1], '每日');
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('放弃未保存的修改？')).not.toBeInTheDocument();

    // Legacy duplicate weekly days [7, 1, 0, 1] are normalized & deduplicated to [0, 1] on save
    rerender(
      <AntdApp>
        <HabitForm
          visible={false}
          onCancel={onCancel}
          onSave={onSave}
          logicalTodayStr="2026-05-11"
        />
      </AntdApp>,
    );
    rerender(
      <AntdApp>
        <HabitForm
          visible
          onCancel={onCancel}
          onSave={onSave}
          logicalTodayStr="2026-05-11"
          initialValues={{
            id: 'h-legacy-days',
            title: '周频习惯',
            type: 'boolean',
            goal: 1,
            unit: '次',
            frequency: { type: 'weekly', days: [7, 1, 0, 1] },
            archived: false,
            createdAt: '2026-05-01T00:00:00.000Z',
          }}
        />
      </AntdApp>,
    );
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          frequency: { type: 'weekly', days: [0, 1], interval: undefined },
        }),
      );
    });
  });

  it('R4: ignores null/empty/boolean garbage in weekly frequency.days instead of coercing to Sunday/Monday', async () => {
    const onSave = vi.fn(async () => undefined);
    const { rerender } = render(
      <AntdApp>
        <HabitForm
          visible={false}
          onCancel={vi.fn()}
          onSave={onSave}
          logicalTodayStr="2026-05-11"
        />
      </AntdApp>,
    );
    rerender(
      <AntdApp>
        <HabitForm
          visible
          onCancel={vi.fn()}
          onSave={onSave}
          logicalTodayStr="2026-05-11"
          initialValues={{
            id: 'h-garbage-days',
            title: '周二习惯',
            type: 'boolean',
            goal: 1,
            unit: '次',
            frequency: { type: 'weekly', days: [null, '', false, true, 2] as any },
            archived: false,
            createdAt: '2026-05-01T00:00:00.000Z',
          }}
        />
      </AntdApp>,
    );
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          frequency: { type: 'weekly', days: [2], interval: undefined },
        }),
      );
    });
  });
});
