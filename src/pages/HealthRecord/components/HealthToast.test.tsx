import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HealthToast, HealthToastProvider } from './HealthToast';
import { useHealthToast } from './HealthToastContext';

const ToastHarness: React.FC<{ onReady?: (api: { showToast: (m: string, a?: { label: string; run: () => void }) => void }) => void }> = ({
  onReady,
}) => {
  const { showToast } = useHealthToast();
  if (onReady) {
    onReady({ showToast });
  }
  return (
    <button type="button" data-testid="trigger-toast" onClick={() => showToast('已记录饮水')}>
      trigger
    </button>
  );
};

const renderWithProvider = (onReady?: Parameters<typeof ToastHarness>[0]['onReady']) => render(
  <HealthToastProvider>
    <ToastHarness onReady={onReady} />
  </HealthToastProvider>,
);

describe('HealthToast（页内提示条）', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('appears, renders role=status, and auto-dismisses after 3.2 seconds', () => {
    vi.useFakeTimers();
    renderWithProvider();

    const toast = screen.getByTestId('health-toast');
    expect(toast).toHaveAttribute('role', 'status');
    expect(toast).toHaveAttribute('aria-live', 'polite');
    expect(toast).not.toHaveClass('is-visible');

    fireEvent.click(screen.getByTestId('trigger-toast'));

    expect(toast).toHaveClass('is-visible');
    expect(toast).toHaveTextContent('已记录饮水');

    act(() => {
      vi.advanceTimersByTime(3200);
    });
    expect(toast).not.toHaveClass('is-visible');
    expect(toast).toHaveAttribute('data-visible', 'false');
    // 退场过渡期保留文字用于平滑淡出
    expect(toast).toHaveTextContent('已记录饮水');

    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(toast).toBeEmptyDOMElement();
  });

  it('keeps the toast for 6 seconds when it carries an undo action and runs it once', () => {
    vi.useFakeTimers();
    const run = vi.fn();
    let api: { showToast: (m: string, a?: { label: string; run: () => void }) => void } | null = null;

    renderWithProvider((ready) => {
      api = ready;
    });

    act(() => {
      api?.showToast('已从常吃移除', { label: '撤销', run });
    });

    const toast = screen.getByTestId('health-toast');
    expect(toast).toHaveClass('is-visible');
    const actionButton = screen.getByTestId('health-toast').querySelector('.health-toast__action');
    expect(actionButton).not.toBeNull();

    act(() => {
      vi.advanceTimersByTime(3200);
    });
    // 带动作时 6 秒内不消失
    expect(toast).toHaveClass('is-visible');

    fireEvent.click(actionButton as HTMLElement);
    expect(run).toHaveBeenCalledTimes(1);
    expect(toast).not.toHaveClass('is-visible');
  });
});

describe('HealthToast 渲染（无动作）', () => {
  it('renders hidden when no message is shown', () => {
    render(<HealthToast state={{ message: '', action: null, visible: false }} />);
    const toast = screen.getByTestId('health-toast');
    expect(toast).not.toHaveClass('is-visible');
    expect(toast).toBeEmptyDOMElement();
  });
});
