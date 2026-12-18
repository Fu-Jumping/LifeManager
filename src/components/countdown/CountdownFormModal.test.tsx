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
      targetDate: '2026-09-10 00:00:00',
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

    const expectedDate = dayjs().add(1, 'day').startOf('day').format('YYYY-MM-DD HH:mm:ss');
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
        id: 'cd-broken',
        title: '异常日期节点',
        targetDate: expectedDate,
      }));
    });
  });
});
