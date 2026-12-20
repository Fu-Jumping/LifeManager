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
    image: /^!\[(.*?)\]\((.*?)\)$/
  };

  // Process inline styles (bold) -> <strong>
  const processInline = (text: string): string => {
    // Escape HTML first to prevent XSS and ensure correct rendering
    let processed = text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");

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
    
    // Image
    if ((match = line.match(patterns.image))) {
      blocks.push({ 
        id: uuidv4(), 
        type: 'image', 
        content: '', 
        alt: match[1], 
        src: match[2] 
      });
      continue;
    }

    // Default: Paragraph
    blocks.push({ id: uuidv4(), type: 'p', content: processInline(line) });
  }

  return blocks.length > 0 ? blocks : [{ id: uuidv4(), type: 'p', content: '' }];
};

export const serializeMarkdown = (blocks: Block[]): string => {
  return blocks.map(block => {
    // Process inline HTML -> Markdown
    // <strong>text</strong> -> **text**
    // <b>text</b> -> **text**
    let content = block.content || '';
    
    // Replace <b> / <strong> (with optional attributes) with **, dropping empty bold tags.
    content = content.replace(/<span\b[^>]*style\s*=\s*(["'])[^"']*font-weight\s*:\s*(?:bold|[6-9]00)\b[^"']*\1[^>]*>([\s\S]*?)<\/span>/gi, '<strong>$2</strong>');
    content = content.replace(/<(?:strong|b)(?:\s[^>]*)?>([\s\S]*?)<\/(?:strong|b)>/gi, (_match, inner: string) => {
      const cleaned = inner.replace(/<br\s*\/?>/gi, '');
      return cleaned.trim() ? `**${cleaned}**` : '';
    });

    // Convert trailing/inline <br> cleanly before stripping remaining tags.
    content = content.replace(/(?:<br\s*\/?>\s*)+$/gi, '');
    content = content.replace(/<br\s*\/?>/gi, ' ');

    // Remove other HTML tags with a proper tag-name boundary so <br>, <blockquote>, etc. cannot leak.
    content = content.replace(/<(?!\/?(?:strong|b)(?=[\s/>]))[^>]+>/gi, '');

    // Replace &nbsp; -> space and decode entities.
    content = content.replace(/&nbsp;/g, ' ');
    content = content
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#039;/g, "'")
      .replace(/&amp;/g, "&");
    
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

export const extractMarkdownImageSources = (markdown: string): string[] => {
  if (!markdown) {
    return [];
  }

  const sources: string[] = [];
  let cursor = 0;

  while (cursor < markdown.length) {
    const bangIndex = markdown.indexOf('![', cursor);
    if (bangIndex < 0) break;
    const closeBracket = markdown.indexOf('](', bangIndex + 2);
    if (closeBracket < 0) break;

    let pos = closeBracket + 2;
    while (pos < markdown.length && /\s/.test(markdown[pos]!)) {
      pos += 1;
    }

    if (markdown[pos] === '<') {
      const closeAngle = markdown.indexOf('>', pos + 1);
      if (closeAngle > pos + 1) {
        const angleSrc = markdown.slice(pos + 1, closeAngle).trim();
        if (angleSrc) {
          sources.push(angleSrc);
        }
        const closeParen = markdown.indexOf(')', closeAngle + 1);
        cursor = closeParen >= 0 ? closeParen + 1 : closeAngle + 1;
        continue;
      }
    }

    let depth = 0;
    let endPos = pos;
    let inTitleQuote: string | null = null;
    while (endPos < markdown.length) {
      const ch = markdown[endPos]!;
      if (inTitleQuote) {
        if (ch === '\\' && endPos + 1 < markdown.length) {
          endPos += 2;
          continue;
        }
        if (ch === inTitleQuote) {
          inTitleQuote = null;
        }
        endPos += 1;
        continue;
      }
      if (ch === '(') {
        depth += 1;
      } else if (ch === ')') {
        if (depth === 0) break;
        depth -= 1;
      } else if ((ch === '"' || ch === "'") && endPos > pos && /\s/.test(markdown[endPos - 1]!)) {
        inTitleQuote = ch;
        break;
      }
      endPos += 1;
    }

    const rawCandidate = markdown.slice(pos, endPos).trim();
    if (rawCandidate) {
      sources.push(rawCandidate);
    }
    const nextParen = markdown.indexOf(')', endPos);
    cursor = nextParen >= 0 ? nextParen + 1 : endPos + 1;
  }

  return sources;
};
