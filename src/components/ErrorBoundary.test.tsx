import React, { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ErrorBoundary,
  ErrorFallbackView,
  PageErrorBoundary,
  SectionErrorBoundary,
} from './ErrorBoundary';

const Bomb: React.FC<{ shouldThrow: boolean; label?: string }> = ({
  shouldThrow,
  label = '正常内容',
}) => {
  if (shouldThrow) {
    throw new Error('boom-render-error');
  }
  return <div data-testid="safe-child">{label}</div>;
};

describe('ErrorBoundary', () => {
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
  });

  it('catches render errors, invokes onError, and recovers on retry', () => {
    const onError = vi.fn();
    const onReset = vi.fn();

    const Harness: React.FC = () => {
      const [broken, setBroken] = useState(true);
      return (
        <ErrorBoundary
          onError={onError}
          onReset={() => {
            onReset();
            setBroken(false);
          }}
        >
          <Bomb shouldThrow={broken} />
        </ErrorBoundary>
      );
    };

    render(<Harness />);

    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByText('页面暂时无法显示')).toBeInTheDocument();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]?.[0]).toBeInstanceOf(Error);
    expect((onError.mock.calls[0]?.[0] as Error).message).toBe('boom-render-error');

    fireEvent.click(screen.getByRole('button', { name: '重新加载' }));

    expect(onReset).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('safe-child')).toHaveTextContent('正常内容');
  });

  it('auto-resets error state when resetKey or resetKeys change', () => {
    const { rerender } = render(
      <ErrorBoundary resetKey="tab-a" resetKeys={[1]}>
        <Bomb shouldThrow={true} />
      </ErrorBoundary>,
    );

    expect(screen.getByRole('alert')).toBeInTheDocument();

    rerender(
      <ErrorBoundary resetKey="tab-b" resetKeys={[1]}>
        <Bomb shouldThrow={false} label="切换后恢复" />
      </ErrorBoundary>,
    );

    expect(screen.getByTestId('safe-child')).toHaveTextContent('切换后恢复');
  });

  it('renders secondary action and custom fallback render props', () => {
    const onSecondaryAction = vi.fn();

    render(
      <PageErrorBoundary
        title="自定义标题"
        description="自定义说明"
        retryLabel="重试一下"
        secondaryActionLabel="返回首页"
        onSecondaryAction={onSecondaryAction}
      >
        <Bomb shouldThrow={true} />
      </PageErrorBoundary>,
    );

    const alert = screen.getByRole('alert');
    expect(alert).toHaveAttribute('data-error-boundary-variant', 'page');
    expect(screen.getByText('自定义标题')).toBeInTheDocument();
    expect(screen.getByText('自定义说明')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '返回首页' }));
    expect(onSecondaryAction).toHaveBeenCalledTimes(1);
  });

  it('renders SectionErrorBoundary and custom fallback renderer', () => {
    const { rerender } = render(
      <SectionErrorBoundary>
        <Bomb shouldThrow={true} />
      </SectionErrorBoundary>,
    );

    expect(screen.getByRole('alert')).toHaveAttribute('data-error-boundary-variant', 'section');
    expect(screen.getByText('这一块内容暂时无法显示')).toBeInTheDocument();

    rerender(
      <ErrorBoundary
        resetKey="custom"
        fallback={({ error, resetErrorBoundary }) => (
          <div>
            <span data-testid="custom-err">{error.message}</span>
            <button type="button" onClick={resetErrorBoundary}>
              custom-reset
            </button>
          </div>
        )}
      >
        <Bomb shouldThrow={true} />
      </ErrorBoundary>,
    );

    expect(screen.getByTestId('custom-err')).toHaveTextContent('boom-render-error');
  });

  it('renders standalone ErrorFallbackView cleanly', () => {
    const onRetry = vi.fn();
    render(
      <ErrorFallbackView
        title="启动异常"
        description="未能加载界面"
        retryLabel="刷新"
        onRetry={onRetry}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '刷新' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
