import React from 'react';

type HomeCardShellProps = {
  title: string;
  icon: string;
  children: React.ReactNode;
  variant?: 'surface' | 'section';
  titleBadge?: React.ReactNode;
  actions?: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
  testId?: string;
  bodyClassName?: string;
};

const HomeCardShell: React.FC<HomeCardShellProps> = ({
  title,
  icon,
  children,
  variant = 'section',
  titleBadge,
  actions,
  footer,
  className,
  testId,
  bodyClassName,
}) => (
  <section
    className={`lm-home-card lm-home-card--${variant}${className ? ` ${className}` : ''}`}
    data-testid={testId}
    data-home-surface={variant}
  >
    <div className="lm-home-card__header">
      <img className="lm-home-card__icon" src={icon} width={22} height={22} decoding="async" alt="" />
      {titleBadge ? (
        <div className="lm-home-card__title-group">
          <span className="lm-home-card__title">{title}</span>
          {titleBadge}
        </div>
      ) : (
        <span className="lm-home-card__title">{title}</span>
      )}
      {actions ? <div className="lm-home-card__actions">{actions}</div> : null}
    </div>
    <div className={`lm-home-card__body${bodyClassName ? ` ${bodyClassName}` : ''}`}>
      {children}
    </div>
    {footer ? <div className="lm-home-card__footer">{footer}</div> : null}
  </section>
);

export default HomeCardShell;
