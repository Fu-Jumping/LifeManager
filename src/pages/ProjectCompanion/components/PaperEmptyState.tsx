import React from 'react';
import { homeV1Assets } from '../../../assets/home-v1/homeV1AssetManifest';

/**
 * 项目陪跑三个子页共用的纸面空态。
 * 只用首页 3D 图标做身份标识，不加载任何温室生成插画。
 */
export type PaperEmptyIcon = 'metricTasks' | 'cardHabits' | 'navHourglass';

type PaperEmptyStateProps = {
  icon: PaperEmptyIcon;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
  testId?: string;
  density?: 'full' | 'compact' | 'inline';
};

const PaperEmptyState: React.FC<PaperEmptyStateProps> = ({
  icon,
  title,
  description,
  action,
  className = '',
  testId,
  density = 'full',
}) => (
  <div
    className={['project-companion-paper-empty', `project-companion-paper-empty--${density}`, className].filter(Boolean).join(' ')}
    data-testid={testId}
    data-material="paper"
    data-paper-empty-icon={icon}
  >
    <img
      className={[
        'project-companion-paper-empty__icon',
        icon === 'navHourglass' ? 'project-companion-paper-empty__icon--hourglass' : '',
      ].filter(Boolean).join(' ')}
      src={homeV1Assets[icon]}
      alt=""
      aria-hidden="true"
      draggable={false}
    />
    <div className="project-companion-paper-empty__copy">
      <strong>{title}</strong>
      {description ? <span>{description}</span> : null}
      {action}
    </div>
  </div>
);

export default PaperEmptyState;
