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

export type HomeJournalConflictBanner = {
  message: string;
  onKeepExternal: () => void;
  onOverwriteLocal: () => void;
};

type HomeJournalCardProps = {
  view: HomeJournalView;
  modalOpen: boolean;
  readOnly?: boolean;
  targetDate?: string;
  templateMenuItems?: JournalTemplateItem[];
  defaultTemplateId?: string | null;
  autoApplyOnNewDay?: boolean;
  clearConfirmOpen?: boolean;
  undoBanner?: HomeJournalUndoBanner | null;
  conflictBanner?: HomeJournalConflictBanner | null;
  onChange: (value: string) => void;
  onExpand: () => void;
  onExport: () => void;
  onClear: () => void;
  onConfirmClear?: () => void;
  onCancelClear?: () => void;
  onTemplate: (targetDate?: string) => void;
  onQuickApplyTemplate?: (template: JournalTemplateItem) => void;
  onToggleAutoApplyTemplate?: (nextEnabled: boolean) => void;
  onSaveCurrentJournalAsTemplate?: (targetDate?: string) => void;
};

const HomeJournalCard: React.FC<HomeJournalCardProps> = ({
  view,
  modalOpen,
  readOnly = false,
  targetDate,
  templateMenuItems = [],
  defaultTemplateId = null,
  autoApplyOnNewDay = false,
  clearConfirmOpen = false,
  undoBanner = null,
  conflictBanner = null,
  onChange,
  onExpand,
  onExport,
  onClear,
  onConfirmClear,
  onCancelClear,
  onTemplate,
  onQuickApplyTemplate,
  onToggleAutoApplyTemplate,
  onSaveCurrentJournalAsTemplate,
}) => {
  const menuItems = useMemo(() => [
    { key: 'export', label: '导出图片' },
    { key: 'clear', label: '清空内容', disabled: readOnly },
  ], [readOnly]);

  const templateDropdownItems = useMemo(() => [
    ...(templateMenuItems.length > 0
      ? templateMenuItems.map((item) => ({
          key: `apply:${item.id}`,
          label: item.id === defaultTemplateId ? `${item.name}（默认）` : item.name,
          disabled: readOnly,
        }))
      : [{ key: 'empty-hint', label: '暂无可用模板', disabled: true }]),
    { type: 'divider' as const },
    ...(onToggleAutoApplyTemplate
      ? [{
          key: 'toggle-auto-apply',
          label: autoApplyOnNewDay ? '新的一天自动套用：已开启' : '新的一天自动套用：已关闭',
          disabled: readOnly,
        }]
      : []),
    ...(onSaveCurrentJournalAsTemplate
      ? [{ key: 'save-as-template', label: '将当前内容存为模板…', disabled: readOnly }]
      : []),
    { key: 'manage', label: '管理模板库…', disabled: readOnly },
  ], [
    autoApplyOnNewDay,
    defaultTemplateId,
    onSaveCurrentJournalAsTemplate,
    onToggleAutoApplyTemplate,
    readOnly,
    templateMenuItems,
  ]);

  const previewBlocks = useMemo(() => {
    if (!modalOpen || !view.value.trim()) return [];
    const indentCounters = new Map<number, number>();
    return parseMarkdown(view.value).map((block) => {
      const indent = block.indent ?? 0;
      if (block.type === 'ol') {
        for (const key of Array.from(indentCounters.keys())) {
          if (key > indent) indentCounters.delete(key);
        }
        const nextNum = block.orderedNumber ?? ((indentCounters.get(indent) ?? 0) + 1);
        indentCounters.set(indent, nextNum);
        return { block, olIndex: nextNum };
      }
      indentCounters.clear();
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
              disabled={readOnly}
              classNames={{ root: paperFloatingPanelClassNames.dropdown }}
              menu={{
                items: templateDropdownItems,
                onClick: ({ key }) => {
                  if (key === 'manage') {
                    onTemplate(targetDate);
                    return;
                  }
                  if (key === 'toggle-auto-apply') {
                    onToggleAutoApplyTemplate?.(!autoApplyOnNewDay);
                    return;
                  }
                  if (key === 'save-as-template') {
                    onSaveCurrentJournalAsTemplate?.(targetDate);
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
                disabled={readOnly}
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
              disabled={readOnly}
              aria-label="今日记录模板设置"
              title="模板设置"
              data-testid="home-journal-template"
              onClick={() => onTemplate(targetDate)}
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
                if (readOnly) return;
                if (key === 'clear') onClear();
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
      {conflictBanner ? (
        <div
          className="lm-home-journal__inline-bar is-danger"
          data-testid="home-journal-conflict-bar"
          role="alert"
        >
          <span className="lm-home-journal__inline-text" title={conflictBanner.message}>
            {conflictBanner.message}
          </span>
          <div className="lm-home-journal__inline-actions">
            <DSButton
              size="sm"
              intent="solid"
              mode="outlined"
              data-testid="home-journal-conflict-keep-external"
              onClick={conflictBanner.onKeepExternal}
            >
              保留外部新版
            </DSButton>
            <DSButton
              size="sm"
              intent="themed"
              mode="primary"
              data-testid="home-journal-conflict-overwrite"
              onClick={conflictBanner.onOverwriteLocal}
            >
              覆盖为当前草稿
            </DSButton>
          </div>
        </div>
      ) : clearConfirmOpen ? (
        <div
          className="lm-home-journal__inline-bar is-danger"
          data-testid="home-journal-clear-confirm"
          role="alertdialog"
          aria-label="确认清空今日记录"
        >
          <span className="lm-home-journal__inline-text">确定清空当前记录内容？</span>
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
          <span className="lm-home-journal__inline-text" title={undoBanner.message}>
            {undoBanner.message}
          </span>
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
                if (block.type === 'h3' || block.type === 'h4' || block.type === 'h5' || block.type === 'h6') {
                  return <h3 key={block.id} className="lm-home-journal__preview-h3">{renderPreviewInline(block.content)}</h3>;
                }
                if (block.type === 'hr') {
                  return <hr key={block.id} className="lm-home-journal__preview-hr" style={{ border: 'none', borderTop: '1px solid var(--lm-paper-line)', margin: '8px 0' }} />;
                }
                if (block.type === 'code') {
                  return (
                    <pre
                      key={block.id}
                      style={{
                        margin: '6px 0',
                        padding: '8px 10px',
                        borderRadius: 6,
                        background: 'var(--lm-paper-surface-subtle)',
                        border: '1px solid var(--lm-paper-line)',
                        fontSize: 12,
                        lineHeight: 1.5,
                        overflowX: 'auto',
                        whiteSpace: 'pre',
                      }}
                    >
                      <code>{block.content}</code>
                    </pre>
                  );
                }
                if (block.type === 'table' && block.tableRows && block.tableRows.length > 0) {
                  return (
                    <div key={block.id} style={{ overflowX: 'auto', margin: '6px 0' }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                        <thead>
                          <tr>
                            {block.tableRows[0]!.map((cell, ci) => (
                              <th
                                key={ci}
                                style={{
                                  padding: '4px 6px',
                                  border: '1px solid var(--lm-paper-line)',
                                  background: 'var(--lm-paper-surface-subtle)',
                                  textAlign: block.tableAlignments?.[ci] ?? 'left',
                                }}
                              >
                                {cell}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        {block.tableRows.length > 1 ? (
                          <tbody>
                            {block.tableRows.slice(1).map((row, ri) => (
                              <tr key={ri}>
                                {row.map((cell, ci) => (
                                  <td
                                    key={ci}
                                    style={{
                                      padding: '4px 6px',
                                      border: '1px solid var(--lm-paper-line)',
                                      textAlign: block.tableAlignments?.[ci] ?? 'left',
                                    }}
                                  >
                                    {cell}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        ) : null}
                      </table>
                    </div>
                  );
                }
                const indentPx = Math.min(block.indent ?? 0, 6) * 16;
                if (block.type === 'checkbox') {
                  return (
                    <div
                      key={block.id}
                      className="lm-home-journal__preview-task"
                      style={indentPx > 0 ? { paddingLeft: indentPx } : undefined}
                    >
                      <span aria-hidden="true">{block.checked ? '☑' : '☐'}</span>
                      <span style={block.checked ? { textDecoration: 'line-through', opacity: 0.7 } : undefined}>
                        {renderPreviewInline(block.content)}
                      </span>
                    </div>
                  );
                }
                if (block.type === 'ol') {
                  return (
                    <p
                      key={block.id}
                      className="lm-home-journal__preview-list-item"
                      style={indentPx > 0 ? { paddingLeft: indentPx } : undefined}
                    >
                      {olIndex}. {renderPreviewInline(block.content)}
                    </p>
                  );
                }
                if (block.type === 'ul') {
                  return (
                    <p
                      key={block.id}
                      className="lm-home-journal__preview-list-item"
                      style={indentPx > 0 ? { paddingLeft: indentPx } : undefined}
                    >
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
              key={targetDate ?? 'default'}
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
