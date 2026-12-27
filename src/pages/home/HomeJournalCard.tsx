import React, { Suspense, lazy, useMemo } from 'react';
import { Dropdown } from 'antd';

import { homeV1Assets } from '../../assets/home-v1/homeV1AssetManifest';
import { DSButton, DSGhostButton, FigmaIcon } from '../../components/design-system';
import { paperFloatingPanelClassNames } from '../../components/paper';
import { useScrollEdgeFade } from '../../hooks/useScrollEdgeFade';
import { parseMarkdown } from '../../utils/markdownUtils';
import { isSafeExternalLinkUrl } from '../../utils/urlUtils';
import type { JournalTemplateItem } from '../../services/dailyJournalTemplates';
import HomeCardShell from './HomeCardShell';
import type { HomeJournalView } from './homeModel';

const MarkdownEditor = lazy(() => import('../../components/MarkdownEditor'));

const decodeBasicEntities = (text: string): string => (
  text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&amp;/g, '&')
);

type PreviewTagKind = 'strong' | 'em' | 'del' | 'code' | 'a' | 'fragment';

interface PreviewFrame {
  tag: PreviewTagKind;
  href?: string;
  children: React.ReactNode[];
}

const extractHrefFromTagAttrs = (attrs: string): string | undefined => {
  const match = attrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i);
  if (!match) return undefined;
  const raw = match[1] ?? match[2] ?? match[3] ?? '';
  return decodeBasicEntities(raw).trim();
};

const wrapPreviewFrame = (frame: PreviewFrame, key: number): React.ReactNode => {
  switch (frame.tag) {
    case 'strong':
      return <strong key={key}>{frame.children}</strong>;
    case 'em':
      return <em key={key}>{frame.children}</em>;
    case 'del':
      return <del key={key}>{frame.children}</del>;
    case 'code':
      return <code key={key}>{frame.children}</code>;
    case 'a':
      return (
        <a
          key={key}
          href={frame.href}
          target="_blank"
          rel="noopener noreferrer"
        >
          {frame.children}
        </a>
      );
    case 'fragment':
    default:
      return <React.Fragment key={key}>{frame.children}</React.Fragment>;
  }
};

const renderPreviewInline = (html: string): React.ReactNode => {
  if (!html) return null;
  if (!html.includes('<')) {
    return decodeBasicEntities(html);
  }

  const stack: PreviewFrame[] = [{ tag: 'fragment', children: [] }];
  let keyCounter = 0;
  let cursor = 0;

  while (cursor < html.length) {
    const ltIdx = html.indexOf('<', cursor);
    if (ltIdx < 0) {
      stack[stack.length - 1]!.children.push(decodeBasicEntities(html.slice(cursor)));
      break;
    }
    if (ltIdx > cursor) {
      stack[stack.length - 1]!.children.push(decodeBasicEntities(html.slice(cursor, ltIdx)));
    }

    const gtIdx = html.indexOf('>', ltIdx + 1);
    if (gtIdx < 0) {
      stack[stack.length - 1]!.children.push(decodeBasicEntities(html.slice(ltIdx)));
      break;
    }

    const nextLt = html.indexOf('<', ltIdx + 1);
    if (nextLt >= 0 && nextLt < gtIdx) {
      stack[stack.length - 1]!.children.push('<');
      cursor = ltIdx + 1;
      continue;
    }

    const rawTag = html.slice(ltIdx + 1, gtIdx).trim();
    const tagMatch = rawTag.match(/^(\/?)(strong|em|del|code|a)(?:\s+([\s\S]*))?$/i);
    if (!tagMatch) {
      stack[stack.length - 1]!.children.push(decodeBasicEntities(html.slice(ltIdx, gtIdx + 1)));
      cursor = gtIdx + 1;
      continue;
    }

    const isClosing = tagMatch[1] === '/';
    const tagName = tagMatch[2]!.toLowerCase() as 'strong' | 'em' | 'del' | 'code' | 'a';
    const attrs = tagMatch[3] ?? '';

    if (isClosing) {
      let matchIdx = -1;
      for (let i = stack.length - 1; i >= 1; i -= 1) {
        const frame = stack[i]!;
        if (frame.tag === tagName || (tagName === 'a' && frame.tag === 'fragment')) {
          matchIdx = i;
          break;
        }
      }
      if (matchIdx >= 1) {
        while (stack.length - 1 > matchIdx) {
          const orphan = stack.pop()!;
          stack[stack.length - 1]!.children.push(
            <React.Fragment key={keyCounter++}>{orphan.children}</React.Fragment>,
          );
        }
        const matched = stack.pop()!;
        stack[stack.length - 1]!.children.push(wrapPreviewFrame(matched, keyCounter++));
      }
    } else if (tagName === 'a') {
      const hasOpenLink = stack.some((f) => f.tag === 'a');
      const href = extractHrefFromTagAttrs(attrs);
      if (!hasOpenLink && href && isSafeExternalLinkUrl(href)) {
        stack.push({ tag: 'a', href, children: [] });
      } else {
        stack.push({ tag: 'fragment', children: [] });
      }
    } else {
      stack.push({ tag: tagName, children: [] });
    }

    cursor = gtIdx + 1;
  }

  while (stack.length > 1) {
    const unclosed = stack.pop()!;
    stack[stack.length - 1]!.children.push(
      <React.Fragment key={keyCounter++}>{unclosed.children}</React.Fragment>,
    );
  }

  return stack[0]!.children;
};

export type HomeJournalUndoBanner = {
  message: string;
  onUndo: () => void;
  onDismiss: () => void;
};

type HomeJournalCardProps = {
  view: HomeJournalView;
  modalOpen: boolean;
  readOnly?: boolean;
  templateMenuItems?: JournalTemplateItem[];
  clearConfirmOpen?: boolean;
  undoBanner?: HomeJournalUndoBanner | null;
  onChange: (value: string) => void;
  onExpand: () => void;
  onExport: () => void;
  onClear: () => void;
  onConfirmClear?: () => void;
  onCancelClear?: () => void;
  onTemplate: () => void;
  onQuickApplyTemplate?: (template: JournalTemplateItem) => void;
};

const HomeJournalCard: React.FC<HomeJournalCardProps> = ({
  view,
  modalOpen,
  readOnly = false,
  templateMenuItems = [],
  clearConfirmOpen = false,
  undoBanner = null,
  onChange,
  onExpand,
  onExport,
  onClear,
  onConfirmClear,
  onCancelClear,
  onTemplate,
  onQuickApplyTemplate,
}) => {
  const menuItems = [
    { key: 'export', label: '导出图片' },
    { key: 'template', label: '模板设置' },
    { key: 'clear', label: '清空内容' },
  ];

  const templateDropdownItems = useMemo(() => [
    ...templateMenuItems.slice(0, 6).map((item) => ({
      key: `apply:${item.id}`,
      label: `套用：${item.name}`,
    })),
    ...(templateMenuItems.length > 0 ? [{ type: 'divider' as const }] : []),
    { key: 'manage', label: '管理模板库…' },
  ], [templateMenuItems]);

  const previewBlocks = useMemo(() => {
    if (!modalOpen || !view.value.trim()) return [];
    let olIndex = 0;
    return parseMarkdown(view.value).map((block) => {
      if (block.type === 'ol') {
        olIndex += 1;
        return { block, olIndex };
      }
      olIndex = 0;
      return { block, olIndex: 0 };
    });
  }, [modalOpen, view.value]);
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
          {onQuickApplyTemplate ? (
            <Dropdown
              trigger={['click']}
              classNames={{ root: paperFloatingPanelClassNames.dropdown }}
              menu={{
                items: templateDropdownItems,
                onClick: ({ key }) => {
                  if (key === 'manage') {
                    onTemplate();
                    return;
                  }
                  if (typeof key === 'string' && key.startsWith('apply:')) {
                    const id = key.slice('apply:'.length);
                    const hit = templateMenuItems.find((item) => item.id === id);
                    if (hit) onQuickApplyTemplate(hit);
                  }
                },
              }}
            >
              <button
                type="button"
                className="lm-home-journal__template-btn"
                aria-label="今日记录模板菜单"
                title="模板"
                data-testid="home-journal-template"
              >
                <FigmaIcon name="file-text" size={12} />
                <span>模板</span>
              </button>
            </Dropdown>
          ) : (
            <button
              type="button"
              className="lm-home-journal__template-btn"
              aria-label="今日记录模板设置"
              title="模板设置"
              data-testid="home-journal-template"
              onClick={onTemplate}
            >
              <FigmaIcon name="file-text" size={12} />
              <span>模板</span>
            </button>
          )}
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
      {clearConfirmOpen ? (
        <div
          className="lm-home-journal__inline-bar is-danger"
          data-testid="home-journal-clear-confirm"
          role="alertdialog"
          aria-label="确认清空今日记录"
        >
          <span>确定清空当前记录内容？</span>
          <div className="lm-home-journal__inline-actions">
            <DSButton
              size="sm"
              intent="solid"
              mode="outlined"
              data-testid="home-journal-clear-cancel"
              onClick={onCancelClear}
            >
              取消
            </DSButton>
            <DSButton
              size="sm"
              intent="danger"
              mode="primary"
              data-testid="home-journal-clear-confirm-btn"
              onClick={onConfirmClear}
            >
              确认清空
            </DSButton>
          </div>
        </div>
      ) : undoBanner ? (
        <div
          className="lm-home-journal__inline-bar"
          data-testid="home-journal-undo-bar"
          role="status"
          aria-live="polite"
        >
          <span>{undoBanner.message}</span>
          <div className="lm-home-journal__inline-actions">
            <DSButton
              size="sm"
              intent="themed"
              mode="outlined"
              icon="undo"
              data-testid="home-journal-undo-btn"
              onClick={undoBanner.onUndo}
            >
              撤销
            </DSButton>
            <DSGhostButton
              size="sm"
              iconOnly
              aria-label="关闭提示"
              icon={<FigmaIcon name="close" size={12} />}
              onClick={undoBanner.onDismiss}
            />
          </div>
        </div>
      ) : null}

      <div
        ref={editorRef}
        className="lm-home-journal__editor"
        data-testid="home-journal-editor"
      >
        {modalOpen ? (
          <div className="lm-home-journal__preview" data-testid="home-journal-preview">
            {previewBlocks.length > 0 ? (
              previewBlocks.map(({ block, olIndex }) => {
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
                if (block.type === 'ol') {
                  return (
                    <p key={block.id} className="lm-home-journal__preview-list-item">
                      {olIndex}. {renderPreviewInline(block.content)}
                    </p>
                  );
                }
                if (block.type === 'ul') {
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
                if (block.type === 'blockquote') {
                  return (
                    <blockquote key={block.id} className="lm-home-journal__preview-blockquote">
                      {renderPreviewInline(block.content)}
                    </blockquote>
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
