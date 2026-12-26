import React from 'react';
import { parseMarkdown, type Block } from '../../utils/markdownUtils';
import { isSafeImageSrc, resolveLocalMediaDisplayUrl } from '../../utils/urlUtils';
import type { ExportPalette } from './exportThemeTokens';
import { ExportCheckmarkSvg } from './exportSvgCharts';

const formatExportInlineHtml = (escapedHtml: string): string => {
  const codeTokens: string[] = [];
  let processed = escapedHtml.replace(/`([^`\n]+?)`/g, (_match, code) => {
    const idx = codeTokens.length;
    codeTokens.push(`<code>${code}</code>`);
    return `\uE000CODE_${idx}\uE000`;
  });

  processed = processed.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_match, label: string, rawUrl: string) => {
    const unescapedUrl = rawUrl.replace(/&amp;/g, '&').trim();
    const isSafeUrl = /^(?:https?:\/\/|mailto:|lifemanager-file:\/\/)/i.test(unescapedUrl);
    if (!isSafeUrl) {
      return label;
    }
    return `<a href="${rawUrl}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });

  processed = processed.replace(/~~([^~\n]+?)~~/g, '<del>$1</del>');
  processed = processed.replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>');

  return processed.replace(/\uE000CODE_(\d+)\uE000/g, (_match, index) => codeTokens[Number(index)] ?? '');
};

const renderInlineHtml = (content: string) => ({ __html: formatExportInlineHtml(content) });

export const ExportMarkdownContent: React.FC<{
  markdown: string;
  palette: ExportPalette;
  className?: string;
}> = ({ markdown, palette, className }) => {
  const blocks = React.useMemo(() => parseMarkdown(markdown), [markdown]);
  const elements: React.ReactNode[] = [];

  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index];

    if (block.type === 'ul' || block.type === 'ol') {
      const listType = block.type;
      const items: Block[] = [];
      while (blocks[index]?.type === listType) {
        const item = blocks[index];
        if (!item) break;
        items.push(item);
        index += 1;
      }
      index -= 1;

      const ListTag = listType === 'ul' ? 'ul' : 'ol';
      elements.push(
        <ListTag className="lm-export-md__list" key={items.map((item) => item.id).join('-')}>
          {items.map((item) => (
            <li key={item.id} dangerouslySetInnerHTML={renderInlineHtml(item.content)} />
          ))}
        </ListTag>,
      );
      continue;
    }

    if (block.type === 'checkbox') {
      elements.push(
        <div
          className={`lm-export-md__task${block.checked ? ' is-done' : ''}`}
          data-markdown-task-checked={block.checked ? 'true' : 'false'}
          key={block.id}
        >
          <span
            className={`lm-export-task-check${block.checked ? ' is-done' : ''}`}
            aria-hidden="true"
            style={
              block.checked
                ? { borderColor: palette.accent, background: palette.accent }
                : { borderColor: palette.lineStrong, background: palette.surface }
            }
          >
            {block.checked ? <ExportCheckmarkSvg color={palette.onAccent} size={11} strokeWidth={3.2} /> : null}
          </span>
          <p dangerouslySetInnerHTML={renderInlineHtml(block.content)} />
        </div>,
      );
      continue;
    }

    if (block.type === 'image') {
      const rawSrc = block.src?.trim();
      if (!rawSrc) continue;
      const resolvedSrc = resolveLocalMediaDisplayUrl(rawSrc);
      if (!resolvedSrc || !isSafeImageSrc(resolvedSrc)) continue;
      elements.push(
        <figure className="lm-export-md__image" key={block.id}>
          <img src={resolvedSrc} alt={block.alt || ''} crossOrigin="anonymous" />
          {block.alt ? <figcaption>{block.alt}</figcaption> : null}
        </figure>,
      );
      continue;
    }

    if (!block.content) {
      elements.push(<div className="lm-export-md__spacer" key={block.id} />);
      continue;
    }

    if (block.type === 'h1') {
      elements.push(<h1 key={block.id} dangerouslySetInnerHTML={renderInlineHtml(block.content)} />);
    } else if (block.type === 'h2') {
      elements.push(<h2 key={block.id} dangerouslySetInnerHTML={renderInlineHtml(block.content)} />);
    } else if (block.type === 'h3') {
      elements.push(<h3 key={block.id} dangerouslySetInnerHTML={renderInlineHtml(block.content)} />);
    } else if (block.type === 'p' && /^####\s+(.+)$/.test(block.content)) {
      const h4Match = block.content.match(/^####\s+(.+)$/);
      elements.push(<h4 key={block.id} dangerouslySetInnerHTML={renderInlineHtml(h4Match?.[1] ?? block.content)} />);
    } else if (block.type === 'p' && /^&gt;\s?(.*)$/.test(block.content)) {
      const quoteMatch = block.content.match(/^&gt;\s?(.*)$/);
      elements.push(<blockquote key={block.id} dangerouslySetInnerHTML={renderInlineHtml(quoteMatch?.[1] ?? '')} />);
    } else {
      elements.push(<p key={block.id} dangerouslySetInnerHTML={renderInlineHtml(block.content)} />);
    }
  }

  return <div className={className ? `lm-export-md ${className}` : 'lm-export-md'}>{elements}</div>;
};
