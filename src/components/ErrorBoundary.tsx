import React from 'react';

export interface ErrorBoundaryFallbackProps {
  error: Error;
  resetErrorBoundary: () => void;
}

export interface ErrorBoundaryProps {
  children: React.ReactNode;
  resetKey?: string | number;
  resetKeys?: readonly unknown[];
  onError?: (error: Error, errorInfo: React.ErrorInfo) => void;
  onReset?: () => void;
  fallback?: React.ReactNode | ((props: ErrorBoundaryFallbackProps) => React.ReactNode);
  title?: string;
  description?: string;
  retryLabel?: string;
  secondaryActionLabel?: string;
  onSecondaryAction?: () => void;
  variant?: 'page' | 'section';
  className?: string;
  style?: React.CSSProperties;
  testId?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

const areResetKeysEqual = (
  prevKeys: readonly unknown[] | undefined,
  nextKeys: readonly unknown[] | undefined,
): boolean => {
  if (prevKeys === nextKeys) return true;
  if (!prevKeys || !nextKeys || prevKeys.length !== nextKeys.length) return false;
  for (let index = 0; index < prevKeys.length; index += 1) {
    if (!Object.is(prevKeys[index], nextKeys[index])) {
      return false;
    }
  }
  return true;
};

interface BoundaryActionButtonProps {
  label: string;
  tone: 'primary' | 'secondary';
  icon: React.ReactNode;
  onClick: () => void;
}

const BoundaryActionButton: React.FC<BoundaryActionButtonProps> = ({
  label,
  tone,
  icon,
  onClick,
}) => {
  const [isHovered, setIsHovered] = React.useState(false);
  const [isPressed, setIsPressed] = React.useState(false);
  const [isFocused, setIsFocused] = React.useState(false);

  const isPrimary = tone === 'primary';
  const baseStyle: React.CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 36,
    padding: '0 14px',
    borderRadius: 8,
    fontSize: 14,
    fontWeight: 600,
    lineHeight: '20px',
    fontFamily: "var(--lm-paper-font, 'Nunito', 'PingFang SC', 'Microsoft YaHei', sans-serif)",
    cursor: 'pointer',
    userSelect: 'none',
    transition: 'background-color 140ms ease, border-color 140ms ease, transform 100ms ease',
    transform: isPressed ? 'translateY(1px)' : 'translateY(0)',
    outline: isFocused ? '2px solid var(--lm-paper-accent, #2A8851)' : 'none',
    outlineOffset: isFocused ? 2 : 0,
    ...(isPrimary
      ? {
          backgroundColor: isHovered
            ? 'var(--lm-paper-accent-hover, #1E6B3F)'
            : 'var(--lm-paper-accent, #2A8851)',
          border: isHovered
            ? '1px solid var(--lm-paper-accent-hover, #1E6B3F)'
            : '1px solid var(--lm-paper-accent, #2A8851)',
          color: 'var(--lm-paper-on-accent, #FFFFFF)',
          boxShadow: 'var(--lm-paper-shadow-card, 0 1px 2px rgba(43, 37, 30, 0.08))',
        }
      : {
          backgroundColor: isHovered
            ? 'var(--lm-paper-surface-hover, #F1EDE7)'
            : 'var(--lm-paper-surface-subtle, #F6F3EE)',
          border: '1px solid var(--lm-paper-line-strong, rgba(27, 28, 26, 0.18))',
          color: 'var(--lm-paper-text, #1B1C1A)',
        }),
  };

  return (
    <button
      type="button"
      style={baseStyle}
      onClick={onClick}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => {
        setIsHovered(false);
        setIsPressed(false);
      }}
      onMouseDown={() => setIsPressed(true)}
      onMouseUp={() => setIsPressed(false)}
      onFocus={() => setIsFocused(true)}
      onBlur={() => setIsFocused(false)}
    >
      <span
        aria-hidden="true"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
        }}
      >
        {icon}
      </span>
      <span>{label}</span>
    </button>
  );
};

const RetryIcon: React.FC = () => (
  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path
      d="M13.5 8A5.5 5.5 0 1 1 11.9 4.1M13.5 2.5V5.5H10.5"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const SecondaryArrowIcon: React.FC = () => (
  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path
      d="M9.5 3.5L5 8L9.5 12.5"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const AlertCircleIcon: React.FC<{ size: number }> = ({ size }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="9.25" stroke="currentColor" strokeWidth="1.75" />
    <path d="M12 7.75V12.5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
    <circle cx="12" cy="16" r="1.1" fill="currentColor" />
  </svg>
);

export interface ErrorFallbackViewProps {
  title?: string;
  description?: string;
  retryLabel?: string;
  onRetry?: () => void;
  secondaryActionLabel?: string;
  onSecondaryAction?: () => void;
  variant?: 'page' | 'section';
  className?: string;
  style?: React.CSSProperties;
  testId?: string;
}

export const ErrorFallbackView: React.FC<ErrorFallbackViewProps> = ({
  title,
  description,
  retryLabel = '重新加载',
  onRetry,
  secondaryActionLabel,
  onSecondaryAction,
  variant = 'page',
  className,
  style,
  testId = 'lm-error-boundary-fallback',
}) => {
  const isSection = variant === 'section';
  const resolvedTitle = title ?? (isSection ? '这一块内容暂时无法显示' : '页面暂时无法显示');
  const resolvedDescription = description ?? (
    isSection
      ? '这部分内容加载时出了点问题，点击重新加载试一下。'
      : '这一页刚才出了点小问题，点击重新加载即可恢复。'
  );

  const containerStyle: React.CSSProperties = isSection
    ? {
        width: '100%',
        boxSizing: 'border-box',
        padding: '16px 18px',
        borderRadius: 'var(--lm-paper-radius-md, 12px)',
        border: '1px solid var(--lm-paper-line, rgba(27, 28, 26, 0.10))',
        backgroundColor: 'var(--lm-paper-surface, #FFFFFF)',
        color: 'var(--lm-paper-text, #1B1C1A)',
        fontFamily: "var(--lm-paper-font, 'Nunito', 'PingFang SC', 'Microsoft YaHei', sans-serif)",
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-start',
        gap: 10,
        ...style,
      }
    : {
        width: '100%',
        height: '100%',
        minHeight: 240,
        boxSizing: 'border-box',
        padding: 24,
        backgroundColor: 'var(--lm-paper-bg, #FBF9F6)',
        color: 'var(--lm-paper-text, #1B1C1A)',
        fontFamily: "var(--lm-paper-font, 'Nunito', 'PingFang SC', 'Microsoft YaHei', sans-serif)",
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        ...style,
      };

  const cardStyle: React.CSSProperties = isSection
    ? {
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-start',
        gap: 10,
        width: '100%',
      }
    : {
        width: '100%',
        maxWidth: 420,
        boxSizing: 'border-box',
        padding: '24px 24px 22px',
        borderRadius: 'var(--lm-paper-radius-lg, 16px)',
        border: '1px solid var(--lm-paper-line, rgba(27, 28, 26, 0.10))',
        backgroundColor: 'var(--lm-paper-surface, #FFFFFF)',
        boxShadow: 'var(--lm-paper-shadow-card, 0 1px 2px rgba(43, 37, 30, 0.04))',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-start',
        gap: 14,
      };

  return (
    <div
      role="alert"
      data-testid={testId}
      data-error-boundary-variant={variant}
      className={className}
      style={containerStyle}
    >
      <div style={cardStyle}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span
            style={{
              width: isSection ? 28 : 34,
              height: isSection ? 28 : 34,
              borderRadius: 999,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
              backgroundColor: 'var(--lm-paper-danger-soft, #FDF0EE)',
              color: 'var(--lm-paper-danger, #C83A2E)',
            }}
          >
            <AlertCircleIcon size={isSection ? 16 : 18} />
          </span>
          <div
            style={{
              fontSize: isSection ? 15 : 17,
              fontWeight: 700,
              lineHeight: 1.35,
              color: 'var(--lm-paper-text, #1B1C1A)',
            }}
          >
            {resolvedTitle}
          </div>
        </div>

        <div
          style={{
            fontSize: 13.5,
            lineHeight: 1.6,
            color: 'var(--lm-paper-text-secondary, rgba(27, 28, 26, 0.70))',
          }}
        >
          {resolvedDescription}
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, paddingTop: 2 }}>
          {onRetry ? (
            <BoundaryActionButton
              label={retryLabel}
              tone="primary"
              icon={<RetryIcon />}
              onClick={onRetry}
            />
          ) : null}
          {secondaryActionLabel && onSecondaryAction ? (
            <BoundaryActionButton
              label={secondaryActionLabel}
              tone="secondary"
              icon={<SecondaryArrowIcon />}
              onClick={onSecondaryAction}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
};

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    error: null,
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      error: error instanceof Error ? error : new Error(String(error ?? '未知错误')),
    };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    this.props.onError?.(error, errorInfo);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (!this.state.hasError) return;
    if (
      prevProps.resetKey !== this.props.resetKey
      || !areResetKeysEqual(prevProps.resetKeys, this.props.resetKeys)
    ) {
      this.setState({ hasError: false, error: null });
    }
  }

  private readonly handleReset = (): void => {
    this.setState({ hasError: false, error: null });
    this.props.onReset?.();
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const currentError = this.state.error ?? new Error('未知错误');
    const {
      fallback,
      title,
      description,
      retryLabel = '重新加载',
      secondaryActionLabel,
      onSecondaryAction,
      variant = 'page',
      className,
      style,
      testId = 'lm-error-boundary-fallback',
    } = this.props;

    if (typeof fallback === 'function') {
      return fallback({
        error: currentError,
        resetErrorBoundary: this.handleReset,
      });
    }

    if (fallback !== undefined) {
      return fallback;
    }

    return (
      <ErrorFallbackView
        title={title}
        description={description}
        retryLabel={retryLabel}
        onRetry={this.handleReset}
        secondaryActionLabel={secondaryActionLabel}
        onSecondaryAction={onSecondaryAction}
        variant={variant}
        className={className}
        style={style}
        testId={testId}
      />
    );
  }
}

export const PageErrorBoundary: React.FC<Omit<ErrorBoundaryProps, 'variant'>> = (props) => (
  <ErrorBoundary {...props} variant="page" />
);

export const SectionErrorBoundary: React.FC<Omit<ErrorBoundaryProps, 'variant'>> = (props) => (
  <ErrorBoundary {...props} variant="section" />
);
