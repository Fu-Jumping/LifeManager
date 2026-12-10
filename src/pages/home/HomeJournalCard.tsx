import React, { Suspense, lazy } from 'react';
import { Dropdown } from 'antd';

import { homeV1Assets } from '../../assets/home-v1/homeV1AssetManifest';
import { FigmaIcon } from '../../components/design-system';
import HomeCardShell from './HomeCardShell';
import type { HomeJournalView } from './homeModel';

const MarkdownEditor = lazy(() => import('../../components/MarkdownEditor'));

type HomeJournalCardProps = {
  view: HomeJournalView;
  modalOpen: boolean;
  onChange: (value: string) => void;
  onExpand: () => void;
  onExport: () => void;
  onClear: () => void;
  onTemplate: () => void;
};

const HomeJournalCard: React.FC<HomeJournalCardProps> = ({
  view,
  modalOpen,
  onChange,
  onExpand,
  onExport,
  onClear,
  onTemplate,
}) => {
  const menuItems = [
    { key: 'export', label: '导出图片' },
    { key: 'template', label: '模板设置' },
    { key: 'clear', label: '清空内容' },
  ];

  return (
    <HomeCardShell
      title="今日记录"
      icon={homeV1Assets.metricJournal}
      variant="surface"
      testId="home-journal-card"
      className="lm-home-card--journal"
      bodyClassName="lm-home-card__body--journal"
      footer={(
        <>
          <span className="lm-home-journal__meta" data-testid="home-journal-meta">
            {view.chars} 字{view.updatedLabel ? ` | 编辑于 ${view.updatedLabel}` : ''}
          </span>
          <span className="lm-home-journal__hint">仅保存在本机</span>
        </>
      )}
      actions={(
        <>
          <button
            type="button"
            className="lm-home-journal__template-btn"
            aria-label="今日记录模板设置"
            title="模板设置"
            data-testid="home-journal-template"
            onClick={onTemplate}
          >
            <span>模板</span>
          </button>
          <button
            type="button"
            className="lm-home-icon-button"
            aria-label="放大编辑今日记录"
            title="放大编辑"
            data-testid="home-journal-expand"
            onClick={onExpand}
          >
            <img src={homeV1Assets.windowMaximize} alt="" />
          </button>
          <Dropdown
            trigger={['click']}
            menu={{
              items: menuItems,
              onClick: ({ key }) => {
                if (key === 'export') onExport();
                if (key === 'clear') onClear();
                if (key === 'template') onTemplate();
              },
            }}
          >
            <button
              type="button"
              className="lm-home-icon-button"
              aria-label="更多今日记录操作"
              title="更多"
              data-testid="home-journal-more"
            >
              <FigmaIcon name="more" size={18} />
            </button>
          </Dropdown>
        </>
      )}
    >
      <div className="lm-home-journal__editor" data-testid="home-journal-editor">
        {modalOpen ? (
          <div className="lm-home-journal__preview" data-testid="home-journal-preview">
            {view.value.trim() ? view.value : '今天还没有记录。'}
          </div>
        ) : (
          <Suspense fallback={<div className="lm-home-journal__loading">正在准备编辑器…</div>}>
            <MarkdownEditor
              value={view.value}
              onChange={(value) => onChange(value ?? '')}
              placeholder="记录今天发生的趣事、感悟..."
              height="100%"
              preview="live"
              hideToolbar
              focusToEndOnContainerClick
            />
          </Suspense>
        )}
      </div>
    </HomeCardShell>
  );
};

export default HomeJournalCard;
