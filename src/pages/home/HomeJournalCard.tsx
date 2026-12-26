import React, { Suspense, lazy, useMemo } from 'react';
import { Dropdown } from 'antd';

import { homeV1Assets } from '../../assets/home-v1/homeV1AssetManifest';
import { FigmaIcon } from '../../components/design-system';
import { paperFloatingPanelClassNames } from '../../components/paper';
import { useScrollEdgeFade } from '../../hooks/useScrollEdgeFade';
import { parseMarkdown } from '../../utils/markdownUtils';
import HomeCardShell from './HomeCardShell';
import type { HomeJournalView } from './homeModel';

const MarkdownEditor = lazy(() => import('../../components/MarkdownEditor'));

const decodeBasicEntities = (text: string): string => (
  text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&amp;/g, '&')
);

const renderPreviewInline = (html: string): React.ReactNode => {
  const parts = html.split(/(<strong>.*?<\/strong>)/g);
  return parts.map((part, index) => {
    const strongMatch = part.match(/^<strong>(.*)<\/strong>$/);
    if (strongMatch) {
      return <strong key={index}>{decodeBasicEntities(strongMatch[1])}</strong>;
    }
    return <React.Fragment key={index}>{decodeBasicEntities(part)}</React.Fragment>;
  });
};

type HomeJournalCardProps = {
  view: HomeJournalView;
  modalOpen: boolean;
  readOnly?: boolean;
  onChange: (value: string) => void;
  onExpand: () => void;
  onExport: () => void;
  onClear: () => void;
  onTemplate: () => void;
};

const HomeJournalCard: React.FC<HomeJournalCardProps> = ({
  view,
  modalOpen,
  readOnly = false,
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

  const previewBlocks = useMemo(
    () => (modalOpen && view.value.trim() ? parseMarkdown(view.value) : []),
    [modalOpen, view.value],
  );
  const { ref: editorRef } = useScrollEdgeFade<HTMLDivElement>(
    [modalOpen, view.value],
    { targetSelector: modalOpen ? '.lm-home-journal__preview' : '.block-editor-content' },
  );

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
            {view.chars} 字{view.updatedLabel ? ` · 编辑于 ${view.updatedLabel}` : ''}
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
            classNames={{ root: paperFloatingPanelClassNames.dropdown }}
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
      <div
        ref={editorRef}
        className="lm-home-journal__editor"
        data-testid="home-journal-editor"
      >
        {modalOpen ? (
          <div className="lm-home-journal__preview" data-testid="home-journal-preview">
            {previewBlocks.length > 0 ? (
              previewBlocks.map((block) => {
                if (block.type === 'h1') {
                  return <h1 key={block.id} className="lm-home-journal__preview-h1">{renderPreviewInline(block.content)}</h1>;
                }
                if (block.type === 'h2') {
                  return <h2 key={block.id} className="lm-home-journal__preview-h2">{renderPreviewInline(block.content)}</h2>;
                }
                if (block.type === 'h3') {
                  return <h3 key={block.id} className="lm-home-journal__preview-h3">{renderPreviewInline(block.content)}</h3>;
                }
                if (block.type === 'checkbox') {
                  return (
                    <div key={block.id} className="lm-home-journal__preview-task">
                      <span aria-hidden="true">{block.checked ? '☑' : '☐'}</span>
                      <span>{renderPreviewInline(block.content)}</span>
                    </div>
                  );
                }
                if (block.type === 'ul' || block.type === 'ol') {
                  return (
                    <p key={block.id} className="lm-home-journal__preview-list-item">
                      · {renderPreviewInline(block.content)}
                    </p>
                  );
                }
                if (block.type === 'image') {
                  return (
                    <p key={block.id} className="lm-home-journal__preview-p">
                      [图片{block.alt ? `：${block.alt}` : ''}]
                    </p>
                  );
                }
                if (!block.content) {
                  return <div key={block.id} style={{ height: 8 }} />;
                }
                return (
                  <p key={block.id} className="lm-home-journal__preview-p">
                    {renderPreviewInline(block.content)}
                  </p>
                );
              })
            ) : (
              <span className="lm-home-journal__preview-empty">今天还没有记录。</span>
            )}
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
              readOnly={readOnly}
              focusToEndOnContainerClick
            />
          </Suspense>
        )}
      </div>
    </HomeCardShell>
  );
};

export default React.memo(HomeJournalCard);
