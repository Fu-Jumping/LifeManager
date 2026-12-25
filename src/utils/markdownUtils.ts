import { v4 as uuidv4 } from 'uuid';

export type BlockType = 'p' | 'h1' | 'h2' | 'h3' | 'ul' | 'ol' | 'checkbox' | 'image';

export interface Block {
  id: string;
  type: BlockType;
  content: string; // HTML string for inline styles (bold)
  checked?: boolean; // For checkbox
  src?: string; // For image
  alt?: string; // For image
}

// Helper to sanitize and process inline HTML
// We only allow <b>, <strong>, <br>
const sanitizeInlineHtml = (html: string): string => {
  // In a real app we might use DOMPurify, but for this restricted requirement:
  // We will assume the input from our editor is safe-ish, but when parsing markdown,
  // we need to convert **text** to <strong>text</strong>.
  return html;
};

export const parseMarkdown = (markdown: string): Block[] => {
  if (!markdown) return [{ id: uuidv4(), type: 'p', content: '' }];

  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];

  // Regex patterns
  const patterns = {
    h1: /^#\s+(.*)$/,
    h2: /^##\s+(.*)$/,
    h3: /^###\s+(.*)$/,
    ul: /^[-*]\s+(.*)$/,
    ol: /^\d+\.\s+(.*)$/,
    checkbox: /^- \[([ xX])\]\s+(.*)$/,
  };

  // Process inline styles (bold) -> <strong>
  const processInline = (text: string): string => {
    // Escape HTML first to prevent XSS and ensure correct rendering,
    // while preserving already-escaped basic HTML entities and decoding Markdown \< \> escapes
    // so literal angle-bracket text does not double-escape across round-trips.
    let processed = text.replace(
      /\\+([<>])|&(lt|gt|amp|quot|#0?39);|[&<>"']/g,
      (match, escapedBracket: string | undefined, entity: string | undefined) => {
        if (escapedBracket) {
          const slashes = match.slice(0, -1);
          const remainingSlashes = slashes.length % 2 === 1 ? slashes.slice(0, -1) : slashes;
          return `${remainingSlashes}${escapedBracket === '<' ? '&lt;' : '&gt;'}`;
        }
        if (entity) {
          const lower = entity.toLowerCase();
          if (lower === 'lt') return '&lt;';
          if (lower === 'gt') return '&gt;';
          if (lower === 'amp') return '&amp;';
          if (lower === 'quot') return '&quot;';
          return '&#039;';
        }
        switch (match) {
          case '&':
            return '&amp;';
          case '<':
            return '&lt;';
          case '>':
            return '&gt;';
          case '"':
            return '&quot;';
          case "'":
            return '&#039;';
          default:
            return match;
        }
      },
    );

    // Replace **text** with <strong>text</strong>
    processed = processed.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');

    return processed;
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === '') {
       // Empty line -> Empty paragraph? Or skip?
       // Usually empty lines in markdown separate blocks.
       // In block editor, an empty line is an empty paragraph block.
       blocks.push({ id: uuidv4(), type: 'p', content: '' });
       continue;
    }

    let match;
    
    // H1
    if ((match = line.match(patterns.h1))) {
      blocks.push({ id: uuidv4(), type: 'h1', content: processInline(match[1]) });
      continue;
    }
    
    // H2
    if ((match = line.match(patterns.h2))) {
      blocks.push({ id: uuidv4(), type: 'h2', content: processInline(match[1]) });
      continue;
    }
    
    // H3
    if ((match = line.match(patterns.h3))) {
      blocks.push({ id: uuidv4(), type: 'h3', content: processInline(match[1]) });
      continue;
    }
    
    // Checkbox
    if ((match = line.match(patterns.checkbox))) {
      blocks.push({ 
        id: uuidv4(), 
        type: 'checkbox', 
        content: processInline(match[2]), 
        checked: match[1].toLowerCase() === 'x' 
      });
      continue;
    }

    // UL
    if ((match = line.match(patterns.ul))) {
      blocks.push({ id: uuidv4(), type: 'ul', content: processInline(match[1]) });
      continue;
    }
    
    // OL
    if ((match = line.match(patterns.ol))) {
      blocks.push({ id: uuidv4(), type: 'ol', content: processInline(match[1]) });
      continue;
    }
    
    // Image (reuse extractMarkdownImageSources target parsing for <...>, titles, nested parens, whitespace)
    if (trimmed.startsWith('![')) {
      const parsedImage = parseMarkdownImageAt(trimmed, 0);
      if (parsedImage && parsedImage.closed && parsedImage.endIndex === trimmed.length) {
        blocks.push({
          id: uuidv4(),
          type: 'image',
          content: '',
          alt: parsedImage.alt,
          src: parsedImage.src,
        });
        continue;
      }
    }

    // Default: Paragraph
    blocks.push({ id: uuidv4(), type: 'p', content: processInline(line) });
  }

  return blocks.length > 0 ? blocks : [{ id: uuidv4(), type: 'p', content: '' }];
};

const isSafeInlineLinkHref = (rawHref: string): boolean => (
  /^(?:https?:\/\/|mailto:|lifemanager-file:\/\/)/i.test(rawHref.trim())
);

const decodeSerializedEntitiesPreservingAngleTags = (value: string): string => {
  const result = value.replace(/&nbsp;/g, ' ');
  let openEscapedTag = false;

  return result.replace(
    /&(lt|gt|quot|#0?39|amp);/gi,
    (full, entityName: string, offset: number, source: string) => {
      const lower = entityName.toLowerCase();
      if (lower === 'lt') {
        const nextChar = source[offset + full.length] ?? '';
        if (nextChar && !/\s/.test(nextChar)) {
          openEscapedTag = true;
          return '&lt;';
        }
        return '<';
      }
      if (lower === 'gt') {
        if (openEscapedTag) {
          openEscapedTag = false;
          return '&gt;';
        }
        return '>';
      }
      if (lower === 'quot') return '"';
      if (lower === '#039' || lower === '#39') return "'";
      if (lower === 'amp') {
        const after = source.slice(offset + full.length);
        if (/^(?:lt|gt|quot|amp|#0?39);/i.test(after)) {
          return '&amp;';
        }
        return '&';
      }
      return full;
    },
  );
};

export const serializeMarkdown = (blocks: Block[]): string => {
  return blocks.map(block => {
    // Process inline HTML -> Markdown
    let content = block.content || '';

    // Normalize styled <span> elements produced by contentEditable into semantic inline tags.
    content = content.replace(
      /<span\b[^>]*style\s*=\s*(["'])[^"']*font-weight\s*:\s*(?:bold|[6-9]00)\b[^"']*\1[^>]*>([\s\S]*?)<\/span>/gi,
      '<strong>$2</strong>',
    );
    content = content.replace(
      /<span\b[^>]*style\s*=\s*(["'])[^"']*font-style\s*:\s*italic\b[^"']*\1[^>]*>([\s\S]*?)<\/span>/gi,
      '<em>$2</em>',
    );
    content = content.replace(
      /<span\b[^>]*style\s*=\s*(["'])[^"']*text-decoration(?:-line)?\s*:\s*[^"']*line-through[^"']*\1[^>]*>([\s\S]*?)<\/span>/gi,
      '<del>$2</del>',
    );

    // Preserve inline code, safe links, strikethrough, italic, and bold cleanly.
    content = content.replace(/<code(?:\s[^>]*)?>([\s\S]*?)<\/code>/gi, (_match, inner: string) => {
      const cleaned = inner.replace(/<br\s*\/?>/gi, '');
      return cleaned.trim() ? `\`${cleaned}\`` : '';
    });
    content = content.replace(
      /<a\b[^>]*\bhref\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi,
      (_match, _quote: string, rawHref: string, inner: string) => {
        const cleaned = inner.replace(/<br\s*\/?>/gi, '').trim();
        if (!cleaned) return '';
        const href = rawHref.trim();
        return isSafeInlineLinkHref(href) ? `[${cleaned}](${href})` : cleaned;
      },
    );
    content = content.replace(/<(?:del|s|strike)(?:\s[^>]*)?>([\s\S]*?)<\/(?:del|s|strike)>/gi, (_match, inner: string) => {
      const cleaned = inner.replace(/<br\s*\/?>/gi, '');
      return cleaned.trim() ? `~~${cleaned}~~` : '';
    });
    content = content.replace(/<(?:em|i)(?:\s[^>]*)?>([\s\S]*?)<\/(?:em|i)>/gi, (_match, inner: string) => {
      const cleaned = inner.replace(/<br\s*\/?>/gi, '');
      return cleaned.trim() ? `*${cleaned}*` : '';
    });
    content = content.replace(/<(?:strong|b)(?:\s[^>]*)?>([\s\S]*?)<\/(?:strong|b)>/gi, (_match, inner: string) => {
      const cleaned = inner.replace(/<br\s*\/?>/gi, '');
      return cleaned.trim() ? `**${cleaned}**` : '';
    });

    // Convert trailing/inline <br> cleanly before stripping remaining tags.
    content = content.replace(/(?:<br\s*\/?>\s*)+$/gi, '');
    content = content.replace(/<br\s*\/?>/gi, ' ');

    // Strip any remaining unsupported HTML tags.
    content = content.replace(/<[^>]+>/g, '');

    // Preserve safe escaping of literal <tag angle-bracket text while decoding plain-text entities.
    content = decodeSerializedEntitiesPreservingAngleTags(content);

    const normalized = content.trim().toLowerCase();
    if (normalized === '<br>' || normalized === '<br/>' || normalized === '<br />') {
      content = '';
    }

    switch (block.type) {
      case 'h1':
        return `# ${content}`;
      case 'h2':
        return `## ${content}`;
      case 'h3':
        return `### ${content}`;
      case 'ul':
        return `- ${content}`;
      case 'ol':
        return `1. ${content}`; // We just use 1. for all, markdown renders it correctly
      case 'checkbox':
        return `- [${block.checked ? 'x' : ' '}] ${content}`;
      case 'image':
        return `![${block.alt || ''}](${block.src || ''})`;
      case 'p':
      default:
        return content;
    }
  }).join('\n');
};

interface ParsedMarkdownImage {
  alt: string;
  src: string;
  endIndex: number;
  closed: boolean;
}

const skipQuotedTitleToClosingParen = (markdown: string, quoteStartIndex: number): number => {
  const quoteChar = markdown[quoteStartIndex];
  let cursor = quoteStartIndex + 1;
  while (cursor < markdown.length) {
    const ch = markdown[cursor]!;
    if (ch === '\\' && cursor + 1 < markdown.length) {
      cursor += 2;
      continue;
    }
    if (ch === quoteChar) {
      cursor += 1;
      break;
    }
    cursor += 1;
  }
  while (cursor < markdown.length && /\s/.test(markdown[cursor]!)) {
    cursor += 1;
  }
  return markdown[cursor] === ')' ? cursor : -1;
};

const parseMarkdownImageAt = (markdown: string, bangIndex: number): ParsedMarkdownImage | null => {
  if (!markdown.startsWith('![', bangIndex)) {
    return null;
  }
  const closeBracket = markdown.indexOf('](', bangIndex + 2);
  if (closeBracket < 0) {
    return null;
  }

  const alt = markdown.slice(bangIndex + 2, closeBracket);
  let pos = closeBracket + 2;
  while (pos < markdown.length && /\s/.test(markdown[pos]!)) {
    pos += 1;
  }

  if (markdown[pos] === '<') {
    const closeAngle = markdown.indexOf('>', pos + 1);
    if (closeAngle > pos) {
      const angleSrc = markdown.slice(pos + 1, closeAngle).trim();
      let afterAngle = closeAngle + 1;
      while (afterAngle < markdown.length && /\s/.test(markdown[afterAngle]!)) {
        afterAngle += 1;
      }
      let closeParen = -1;
      if (markdown[afterAngle] === ')') {
        closeParen = afterAngle;
      } else if (markdown[afterAngle] === '"' || markdown[afterAngle] === "'") {
        closeParen = skipQuotedTitleToClosingParen(markdown, afterAngle);
      } else {
        closeParen = markdown.indexOf(')', afterAngle);
      }
      return {
        alt,
        src: angleSrc,
        endIndex: closeParen >= 0 ? closeParen + 1 : closeAngle + 1,
        closed: closeParen >= 0,
      };
    }
  }

  let depth = 0;
  let endPos = pos;
  let hitCloseParen = false;
  let titleQuoteStart = -1;

  while (endPos < markdown.length) {
    const ch = markdown[endPos]!;
    if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      if (depth === 0) {
        hitCloseParen = true;
        break;
      }
      depth -= 1;
    } else if ((ch === '"' || ch === "'") && endPos > pos && /\s/.test(markdown[endPos - 1]!)) {
      titleQuoteStart = endPos;
      break;
    }
    endPos += 1;
  }

  const rawCandidate = markdown.slice(pos, endPos).trim();
  if (hitCloseParen) {
    return {
      alt,
      src: rawCandidate,
      endIndex: endPos + 1,
      closed: true,
    };
  }

  if (titleQuoteStart >= 0) {
    const closeParen = skipQuotedTitleToClosingParen(markdown, titleQuoteStart);
    if (closeParen >= 0) {
      return {
        alt,
        src: rawCandidate,
        endIndex: closeParen + 1,
        closed: true,
      };
    }
  }

  const nextParen = markdown.indexOf(')', endPos);
  return {
    alt,
    src: rawCandidate,
    endIndex: nextParen >= 0 ? nextParen + 1 : endPos + 1,
    closed: nextParen >= 0,
  };
};

export const extractMarkdownImageSources = (markdown: string): string[] => {
  if (!markdown) {
    return [];
  }

  const sources: string[] = [];
  let cursor = 0;

  while (cursor < markdown.length) {
    const bangIndex = markdown.indexOf('![', cursor);
    if (bangIndex < 0) break;
    const parsed = parseMarkdownImageAt(markdown, bangIndex);
    if (!parsed) break;
    if (parsed.src) {
      sources.push(parsed.src);
    }
    cursor = Math.max(parsed.endIndex, bangIndex + 2);
  }

  return sources;
};
