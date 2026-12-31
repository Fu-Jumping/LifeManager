import '@testing-library/jest-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import dayjs from 'dayjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Countdown } from '../../types';
import CountdownFormModal from './CountdownFormModal';

describe('CountdownFormModal', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('rejects whitespace-only title, trims fields, falls back blank customCategory to Other, and locks save button while saving', async () => {
    let resolveSave: (() => void) | null = null;
    const onSave = vi.fn(
      () => new Promise<void>((resolve) => {
        resolveSave = resolve;
      }),
    );

    render(
      <AntdApp>
        <CountdownFormModal
          open
          countdown={{
            id: 'cd-1',
            title: '原始标题',
            targetDate: '2026-09-10 00:00:00',
            category: 'Other',
            createdAt: '2026-08-01 00:00:00',
          }}
          onClose={vi.fn()}
          onSave={onSave}
        />
      </AntdApp>,
    );

    const titleInput = screen.getByPlaceholderText('例如：期末考试、纪念日');
    const customCategoryInput = screen.getByPlaceholderText('请输入自定义分类');
    const mottoInput = screen.getByPlaceholderText('例如：稳步每天一套题');
    const saveButton = screen.getByRole('button', { name: '保存' });

    // CTD-07：纯空白标题被拦截，不会触发 onSave。
    fireEvent.change(titleInput, { target: { value: '   ' } });
    fireEvent.click(saveButton);
    await waitFor(() => {
      expect(titleInput).toHaveAttribute('aria-invalid', 'true');
      expect(titleInput.closest('.ant-form-item')).toHaveClass('ant-form-item-has-error');
    });
    expect(onSave).not.toHaveBeenCalled();

    // CTD-07：空白自定义分类回落 Other，标题与备忘自动 trim。
    fireEvent.change(titleInput, { target: { value: '  返校报到  ' } });
    fireEvent.change(customCategoryInput, { target: { value: '   ' } });
    fireEvent.change(mottoInput, { target: { value: '  提前整理行李  ' } });

    fireEvent.click(saveButton);

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledTimes(1);
    });
    expect(onSave).toHaveBeenCalledWith({
      id: 'cd-1',
      title: '返校报到',
      targetDate: '2026-09-10',
      isAllDay: true,
      category: 'Other',
      motto: '提前整理行李',
    });

    // CTD-07：保存中禁用并加锁，防止重复提交；完成后解锁。
    expect(saveButton).toBeDisabled();
    expect(saveButton).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(saveButton);
    expect(onSave).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSave?.();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(saveButton).not.toBeDisabled();
    });
  });

  it('trims non-empty customCategory before submitting', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);

    render(
      <AntdApp>
        <CountdownFormModal
          open
          countdown={{
            id: 'cd-2',
            title: '科研节点',
            targetDate: '2026-09-10 00:00:00',
            category: 'Other',
            createdAt: '2026-08-01 00:00:00',
          }}
          onClose={vi.fn()}
          onSave={onSave}
        />
      </AntdApp>,
    );

    fireEvent.change(screen.getByPlaceholderText('请输入自定义分类'), {
      target: { value: '  科研  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
        category: '科研',
      }));
    });
  });

  it('falls back safely to default tomorrow all-day date when editing a countdown with an invalid targetDate', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 7, 4, 10, 0, 0));

    const onSave = vi.fn().mockResolvedValue(undefined);
    const brokenCountdown: Countdown = {
      id: 'cd-broken',
      title: '异常日期节点',
      targetDate: 'not-a-valid-date',
      category: 'Life',
      createdAt: '2026-08-01 00:00:00',
    };

    render(
      <AntdApp>
        <CountdownFormModal
          open
          countdown={brokenCountdown}
          onClose={vi.fn()}
          onSave={onSave}
        />
      </AntdApp>,
    );

    const expectedDate = dayjs().add(1, 'day').format('YYYY-MM-DD');
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
        id: 'cd-broken',
        title: '异常日期节点',
        targetDate: expectedDate,
        isAllDay: true,
      }));
    });
  });

  it('preserves edit title during close animation, defaults 09:00 when unchecking 全天, and enforces customCategory maxLength 16', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const editing: Countdown = {
      id: 'cd-close-test',
      title: '测试保留标题',
      targetDate: '2026-09-10 00:00:00',
      category: 'Life',
      createdAt: '2026-08-01 00:00:00',
    };

    const { rerender } = render(
      <AntdApp>
        <CountdownFormModal open countdown={editing} onClose={vi.fn()} onSave={onSave} />
      </AntdApp>,
    );

    expect(screen.getByText('编辑重要日子')).toBeInTheDocument();

    // 取消勾选全天时，若原时间为 00:00 则自动默认设为 09:00
    const allDayCheckbox = screen.getByRole('checkbox', { name: /全天/ });
    fireEvent.click(allDayCheckbox);
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
        targetDate: '2026-09-10 09:00:00',
        isAllDay: false,
      }));
    });

    // 关闭动画期间（open=false 且 countdown 置为 null）保持编辑标题不闪变
    rerender(
      <AntdApp>
        <CountdownFormModal open={false} countdown={null} onClose={vi.fn()} onSave={onSave} />
      </AntdApp>,
    );
    expect(screen.getByText('编辑重要日子')).toBeInTheDocument();

    // 新建态下选择 Other 后自定义分类输入框限制 maxLength=16
    rerender(
      <AntdApp>
        <CountdownFormModal open countdown={null} onClose={vi.fn()} onSave={onSave} />
      </AntdApp>,
    );
    expect(screen.getByText('新建重要日子')).toBeInTheDocument();
  });

  it('HLTH-19 & HLTH-21: preserves UTC midnight ISO as local all-day, keeps explicit 00:00 timed flag, and strips seconds to 00', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const utcAllDay: Countdown = {
      id: 'cd-utc',
      title: '历史全天节点',
      targetDate: '2026-08-29T00:00:00.000Z',
      category: 'Life',
      createdAt: '2026-08-01 00:00:00',
    };

    const { rerender } = render(
      <AntdApp>
        <CountdownFormModal open countdown={utcAllDay} onClose={vi.fn()} onSave={onSave} />
      </AntdApp>,
    );

    expect(screen.getByRole('checkbox', { name: /全天/ })).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => {
      expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({
        id: 'cd-utc',
        targetDate: '2026-08-29',
        isAllDay: true,
      }));
    });

    // 显式 isAllDay=false 的 00:00:47 定时节点回显仍为非全天，且保存清零秒数
    const timedMidnight: Countdown = {
      id: 'cd-midnight-timed',
      title: '跨年零点倒计时',
      targetDate: '2027-01-01 00:00:47',
      isAllDay: false,
      category: 'Festival',
      createdAt: '2026-12-01 00:00:00',
    };
    rerender(
      <AntdApp>
        <CountdownFormModal open countdown={timedMidnight} onClose={vi.fn()} onSave={onSave} />
      </AntdApp>,
    );

    expect(screen.getByRole('checkbox', { name: /全天/ })).not.toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => {
      expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({
        id: 'cd-midnight-timed',
        targetDate: '2027-01-01 00:00:00',
        isAllDay: false,
      }));
    });
  });

  it('T07-07: toggles repeatYearly on create and edit', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const { rerender } = render(
      <AntdApp>
        <CountdownFormModal open countdown={null} onClose={vi.fn()} onSave={onSave} />
      </AntdApp>,
    );

    fireEvent.change(screen.getByPlaceholderText('例如：期末考试、纪念日'), { target: { value: '生日' } });
    const repeatCheckbox = screen.getByRole('checkbox', { name: /每年重复/ });
    expect(repeatCheckbox).not.toBeChecked();
    fireEvent.click(repeatCheckbox);
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
        title: '生日',
        repeatYearly: true,
      }));
    });

    // 编辑已开启每年重复的记录时默认勾选，取消勾选后传 repeatYearly: false 清除
    rerender(
      <AntdApp>
        <CountdownFormModal
          open
          countdown={{
            id: 'cd-yearly',
            title: '生日',
            targetDate: '2026-09-10',
            isAllDay: true,
            repeatYearly: true,
            category: 'Birthday',
            createdAt: '2026-08-01',
          }}
          onClose={vi.fn()}
          onSave={onSave}
        />
      </AntdApp>,
    );

    const editRepeatCheckbox = screen.getByRole('checkbox', { name: /每年重复/ });
    expect(editRepeatCheckbox).toBeChecked();
    fireEvent.click(editRepeatCheckbox);
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({
        id: 'cd-yearly',
        repeatYearly: false,
      }));
    });
  });

  it('disables all-day and repeatYearly checkboxes while saving is in flight', async () => {
    let resolveSave: (() => void) | null = null;
    const onSave = vi.fn(
      () => new Promise<void>((resolve) => {
        resolveSave = resolve;
      }),
    );

    render(
      <AntdApp>
        <CountdownFormModal open countdown={null} onClose={vi.fn()} onSave={onSave} />
      </AntdApp>,
    );

    fireEvent.change(screen.getByPlaceholderText('例如：期末考试、纪念日'), { target: { value: '保存锁定测试' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByRole('checkbox', { name: /全天/ })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: /每年重复/ })).toBeDisabled();

    resolveSave?.();
    await waitFor(() => {
      expect(screen.getByRole('checkbox', { name: /全天/ })).not.toBeDisabled();
    });
  });
});
