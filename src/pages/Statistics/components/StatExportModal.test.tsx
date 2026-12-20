import { fireEvent, render, screen } from '@testing-library/react';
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
});
