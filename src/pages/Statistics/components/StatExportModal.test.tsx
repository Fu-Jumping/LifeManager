import dayjs from 'dayjs';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';

import StatExportModal from './StatExportModal';

describe('StatExportModal', () => {
  it('renders the prototype export dialog with a single PNG option', () => {
    render(<StatExportModal open onConfirm={vi.fn()} onClose={vi.fn()} />);

    expect(screen.getByTestId('stat-export-modal')).toBeInTheDocument();
    expect(screen.getByText('导出本周期统计总结')).toBeInTheDocument();
    expect(screen.getByLabelText('导出内容')).toBeInTheDocument();
    expect(screen.getByTestId('stat-export-format')).toHaveTextContent('本周简洁数据长图（PNG）');
    expect(screen.queryByText('Markdown')).not.toBeInTheDocument();
    expect(screen.getByTestId('stat-export-confirm')).toHaveTextContent('确认导出');
    expect(screen.getByRole('button', { name: '关闭' })).toBeInTheDocument();
  });

  it.each([
    ['today', '今日简洁数据长图（PNG）'],
    ['week', '本周简洁数据长图（PNG）'],
    ['month', '本月简洁数据长图（PNG）'],
    ['year', '本年简洁数据长图（PNG）'],
    ['custom', '区间简洁数据长图（PNG）'],
  ] as const)('renders dynamic PNG copy for rangeType=%s', (rangeType, expectedLabel) => {
    render(<StatExportModal open rangeType={rangeType} onConfirm={vi.fn()} onClose={vi.fn()} />);

    expect(screen.getByTestId('stat-export-format')).toHaveTextContent(expectedLabel);
    expect(screen.queryByText('Markdown')).not.toBeInTheDocument();
  });

  it('confirms through the existing export pipeline and closes', () => {
    const onConfirm = vi.fn();
    const onClose = vi.fn();
    render(<StatExportModal open onConfirm={onConfirm} onClose={onClose} />);

    fireEvent.click(screen.getByTestId('stat-export-confirm'));
    expect(onConfirm).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('hides the dialog body when closed', () => {
    render(<StatExportModal open={false} onConfirm={vi.fn()} onClose={vi.fn()} />);
    expect(screen.queryByText('导出本周期统计总结')).not.toBeInTheDocument();
  });

  it('disables confirm, shows loading state, and blocks closing while exporting', () => {
    const onClose = vi.fn();
    render(<StatExportModal open exporting onConfirm={vi.fn()} onClose={onClose} />);
    const confirmBtn = screen.getByTestId('stat-export-confirm');
    expect(confirmBtn).toBeDisabled();
    expect(confirmBtn).toHaveAttribute('aria-busy', 'true');
    expect(confirmBtn).toHaveTextContent('正在导出…');

    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    fireEvent.click(screen.getByRole('button', { name: '关闭弹窗' }));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('T12-09: surfaces exact previous-week date range & notice on Monday without blocking export', () => {
    const onConfirm = vi.fn();
    render(
      <StatExportModal
        open
        rangeType="week"
        dateRange={[dayjs('2026-04-13'), dayjs('2026-04-19')]}
        now={dayjs('2026-04-13T10:00:00')}
        startOfWeek={1}
        onConfirm={onConfirm}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByTestId('stat-export-range')).toHaveTextContent('2026.04.06 - 2026.04.12');
    expect(screen.getByTestId('stat-export-notice')).toHaveTextContent('当前为本周第一天，将导出上周完整周期数据');
    expect(screen.queryByTestId('stat-export-warning')).not.toBeInTheDocument();

    const confirmBtn = screen.getByTestId('stat-export-confirm');
    expect(confirmBtn).not.toBeDisabled();
    fireEvent.click(confirmBtn);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('T12-09: surfaces previous-month date range & notice on the 1st of month', () => {
    render(
      <StatExportModal
        open
        rangeType="month"
        dateRange={[dayjs('2026-07-01'), dayjs('2026-07-31')]}
        now={dayjs('2026-07-01T10:00:00')}
        startOfWeek={1}
        onConfirm={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByTestId('stat-export-range')).toHaveTextContent('2026.06.01 - 2026.06.30');
    expect(screen.getByTestId('stat-export-notice')).toHaveTextContent('当前为本月 1 日，将导出上月完整周期数据');
  });

  it('T12-09: disables confirm and shows restriction guidance on disallowed mid-week/mid-month days', () => {
    const onConfirm = vi.fn();
    render(
      <StatExportModal
        open
        rangeType="week"
        dateRange={[dayjs('2026-04-13'), dayjs('2026-04-19')]}
        now={dayjs('2026-04-15T10:00:00')}
        startOfWeek={1}
        onConfirm={onConfirm}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByTestId('stat-export-range')).toHaveTextContent('2026.04.13 - 2026.04.19');
    const warning = screen.getByTestId('stat-export-warning');
    expect(warning).toHaveAttribute('role', 'alert');
    expect(warning).toHaveTextContent('当前周仅可在本周最后一天导出');
    expect(warning).toHaveTextContent('自定义区间');

    const confirmBtn = screen.getByTestId('stat-export-confirm');
    expect(confirmBtn).toBeDisabled();
    fireEvent.click(confirmBtn);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('T12-09: resets local loading state cleanly when async onConfirm rejects', async () => {
    let rejectConfirm!: (reason?: unknown) => void;
    const onConfirm = vi.fn(
      () => new Promise<void>((_, reject) => {
        rejectConfirm = reject;
      }),
    );

    render(
      <StatExportModal
        open
        rangeType="today"
        now={dayjs('2026-04-15T10:00:00')}
        onConfirm={onConfirm}
        onClose={vi.fn()}
      />,
    );

    const confirmBtn = screen.getByTestId('stat-export-confirm');
    fireEvent.click(confirmBtn);
    expect(confirmBtn).toBeDisabled();
    expect(confirmBtn).toHaveTextContent('正在导出…');

    rejectConfirm(new Error('export failed'));

    await waitFor(() => {
      expect(confirmBtn).not.toBeDisabled();
      expect(confirmBtn).toHaveTextContent('确认导出');
    });
  });
});
