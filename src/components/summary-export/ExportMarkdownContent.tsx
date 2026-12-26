import React from 'react';
import { parseMarkdown, type Block } from '../../utils/markdownUtils';
import { isSafeExternalLinkUrl, isSafeImageSrc, resolveLocalMediaDisplayUrl } from '../../utils/urlUtils';
import type { ExportPalette } from './exportThemeTokens';
import { ExportCheckmarkSvg } from './exportSvgCharts';

const ESCAPABLE_MARKDOWN_CHARS = '<>*~`';

const isEscapedAt = (text: string, index: number): boolean => {
  let slashCount = 0;
  for (let i = index - 1; i >= 0 && text[i] === '\\'; i -= 1) {
    slashCount += 1;
  }
  return slashCount % 2 === 1;
};

const findClosingCodeTick = (text: string, openTick: number): number => {
  for (let i = openTick + 1; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === '\n') return -1;
    if (ch === '`' && !isEscapedAt(text, i)) {
      return i > openTick + 1 ? i : -1;
    }
  }
  return -1;
};

const parseMarkdownLinkAt = (
  text: string,
  openBracket: number,
): { label: string; rawUrl: string; endIndex: number } | null => {
  let closeBracket = -1;
  for (let i = openBracket + 1; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === '\n') return null;
    if (ch === ']' && !isEscapedAt(text, i)) {
      closeBracket = i;
      break;
    }
  }
  if (closeBracket <= openBracket + 1 || text[closeBracket + 1] !== '(') {
    return null;
  }

  const urlStart = closeBracket + 2;
  let urlEnd = urlStart;
  while (urlEnd < text.length) {
    const ch = text[urlEnd]!;
    if (ch === ')') {
      if (urlEnd === urlStart) return null;
      return {
        label: text.slice(openBracket + 1, closeBracket),
        rawUrl: text.slice(urlStart, urlEnd),
        endIndex: urlEnd + 1,
      };
    }
    if (/\s/.test(ch)) {
      return null;
    }
    urlEnd += 1;
  }
  return null;
};

const findClosingPair = (text: string, from: number, pair: '**' | '~~'): number => {
  const ch = pair[0]!;
  for (let i = from; i <= text.length - 2; i += 1) {
    const cur = text[i]!;
    if (cur === '\n') return -1;
    if (cur === '`' && !isEscapedAt(text, i)) {
      const closeTick = findClosingCodeTick(text, i);
      if (closeTick > i) {
        i = closeTick;
        continue;
      }
    }
    if (cur === ch && text[i + 1] === ch && !isEscapedAt(text, i)) {
      if (pair === '**' && text[from] === '*' && text[i + 2] === '*') {
        return i + 1;
      }
      return i > from ? i : -1;
    }
  }
  return -1;
};

const findClosingSingleAsterisk = (text: string, from: number): number => {
  for (let i = from; i < text.length; i += 1) {
    const cur = text[i]!;
    if (cur === '\n') return -1;
    if (cur === '`' && !isEscapedAt(text, i)) {
      const closeTick = findClosingCodeTick(text, i);
      if (closeTick > i) {
        i = closeTick;
        continue;
      }
    }
    if (cur === '*' && !isEscapedAt(text, i)) {
      if (text[i + 1] === '*') {
        i += 1;
        continue;
      }
      return i > from ? i : -1;
    }
  }
  return -1;
};

const renderInlineMarkdownNodes = (
  text: string,
  options?: { allowLinks?: boolean; keyPrefix?: string },
): React.ReactNode[] => {
  const allowLinks = options?.allowLinks ?? true;
  const keyPrefix = options?.keyPrefix ?? 'md';
  const nodes: React.ReactNode[] = [];
  let plainBuffer = '';
  let tokenIndex = 0;
  let cursor = 0;

  const flushPlain = () => {
    if (plainBuffer) {
      nodes.push(plainBuffer);
      plainBuffer = '';
    }
  };

  while (cursor < text.length) {
    const ch = text[cursor]!;

    if (ch === '\\' && cursor + 1 < text.length && ESCAPABLE_MARKDOWN_CHARS.includes(text[cursor + 1]!)) {
      plainBuffer += text[cursor + 1]!;
      cursor += 2;
      continue;
    }

    if (ch === '`') {
      const closeTick = findClosingCodeTick(text, cursor);
      if (closeTick > cursor + 1) {
        flushPlain();
        const codeText = text.slice(cursor + 1, closeTick);
        nodes.push(<code key={`${keyPrefix}-code-${tokenIndex}`}>{codeText}</code>);
        tokenIndex += 1;
        cursor = closeTick + 1;
        continue;
      }
    }

    if (allowLinks && ch === '[') {
      const parsedLink = parseMarkdownLinkAt(text, cursor);
      if (parsedLink) {
        flushPlain();
        const trimmedUrl = parsedLink.rawUrl.trim();
        const labelNodes = renderInlineMarkdownNodes(parsedLink.label, {
          allowLinks: false,
          keyPrefix: `${keyPrefix}-link-${tokenIndex}`,
        });
        if (isSafeExternalLinkUrl(trimmedUrl)) {
          nodes.push(
            <a
              key={`${keyPrefix}-a-${tokenIndex}`}
              href={trimmedUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              {labelNodes}
            </a>,
          );
        } else {
          nodes.push(
            <React.Fragment key={`${keyPrefix}-txt-${tokenIndex}`}>{labelNodes}</React.Fragment>,
          );
        }
        tokenIndex += 1;
        cursor = parsedLink.endIndex;
        continue;
      }
    }

    if (ch === '*' && text[cursor + 1] === '*') {
      const closePair = findClosingPair(text, cursor + 2, '**');
      if (closePair > cursor + 2) {
        flushPlain();
        const inner = text.slice(cursor + 2, closePair);
        nodes.push(
          <strong key={`${keyPrefix}-strong-${tokenIndex}`}>
            {renderInlineMarkdownNodes(inner, {
              allowLinks,
              keyPrefix: `${keyPrefix}-strong-${tokenIndex}`,
            })}
          </strong>,
        );
        tokenIndex += 1;
        cursor = closePair + 2;
        continue;
      }
    }

    if (ch === '~' && text[cursor + 1] === '~') {
      const closePair = findClosingPair(text, cursor + 2, '~~');
      if (closePair > cursor + 2) {
        flushPlain();
        const inner = text.slice(cursor + 2, closePair);
        nodes.push(
          <del key={`${keyPrefix}-del-${tokenIndex}`}>
            {renderInlineMarkdownNodes(inner, {
              allowLinks,
              keyPrefix: `${keyPrefix}-del-${tokenIndex}`,
            })}
          </del>,
        );
        tokenIndex += 1;
        cursor = closePair + 2;
        continue;
      }
    }

    if (ch === '*' && text[cursor + 1] !== '*') {
      const closeStar = findClosingSingleAsterisk(text, cursor + 1);
      if (closeStar > cursor + 1) {
        flushPlain();
        const inner = text.slice(cursor + 1, closeStar);
        nodes.push(
          <em key={`${keyPrefix}-em-${tokenIndex}`}>
            {renderInlineMarkdownNodes(inner, {
              allowLinks,
              keyPrefix: `${keyPrefix}-em-${tokenIndex}`,
            })}
          </em>,
        );
        tokenIndex += 1;
        cursor = closeStar + 1;
        continue;
      }
    }

    plainBuffer += ch;
    cursor += 1;
  }

  flushPlain();
  return nodes;
};

export const ExportMarkdownContent: React.FC<{
  markdown: string;
  palette: ExportPalette;
  className?: string;
}> = ({ markdown, palette, className }) => {
  const blocks = React.useMemo(() => parseMarkdown(markdown, { inlineMode: 'raw' }), [markdown]);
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
            <li key={item.id}>{renderInlineMarkdownNodes(item.content, { keyPrefix: item.id })}</li>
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
          <p>{renderInlineMarkdownNodes(block.content, { keyPrefix: block.id })}</p>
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

    if (block.type === 'blockquote') {
      elements.push(
        <blockquote key={block.id}>
          {renderInlineMarkdownNodes(block.content, { keyPrefix: block.id })}
        </blockquote>,
      );
      continue;
    }

    if (!block.content) {
      elements.push(<div className="lm-export-md__spacer" key={block.id} />);
      continue;
    }

    if (block.type === 'h1') {
      elements.push(<h1 key={block.id}>{renderInlineMarkdownNodes(block.content, { keyPrefix: block.id })}</h1>);
    } else if (block.type === 'h2') {
      elements.push(<h2 key={block.id}>{renderInlineMarkdownNodes(block.content, { keyPrefix: block.id })}</h2>);
    } else if (block.type === 'h3') {
      elements.push(<h3 key={block.id}>{renderInlineMarkdownNodes(block.content, { keyPrefix: block.id })}</h3>);
    } else if (block.type === 'p' && /^####\s+(.+)$/.test(block.content)) {
      const h4Match = block.content.match(/^####\s+(.+)$/);
      elements.push(
        <h4 key={block.id}>
          {renderInlineMarkdownNodes(h4Match?.[1] ?? block.content, { keyPrefix: block.id })}
        </h4>,
      );
    } else if (block.type === 'p' && /^>\s?(.*)$/.test(block.content)) {
      const quoteMatch = block.content.match(/^>\s?(.*)$/);
      elements.push(
        <blockquote key={block.id}>
          {renderInlineMarkdownNodes(quoteMatch?.[1] ?? '', { keyPrefix: block.id })}
        </blockquote>,
      );
    } else {
      elements.push(<p key={block.id}>{renderInlineMarkdownNodes(block.content, { keyPrefix: block.id })}</p>);
    }
  }

  return <div className={className ? `lm-export-md ${className}` : 'lm-export-md'}>{elements}</div>;
};
