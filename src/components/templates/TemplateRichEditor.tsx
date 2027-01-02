import React, { useCallback, useEffect, useImperativeHandle, useMemo, useRef } from 'react';

import { FIGMA_ICON_REGISTRY, type FigmaIconName } from '../../assets/figma-icons/iconRegistry';
import { FigmaIcon } from '../design-system';
import {
  JOURNAL_TEMPLATE_VARS,
  type JournalTemplateContext,
  type JournalTemplateVarKey,
} from '../../services/dailyJournalTemplates';
import { isSafeExternalLinkUrl } from '../../utils/urlUtils';
import './JournalTemplateModals.css';

const TEMPLATE_VAR_ICON_MAP: Record<JournalTemplateVarKey, FigmaIconName> = {
  date: 'calendar-day',
  doneTasks: 'check-circle',
  focusDuration: 'timer',
  sleepSummary: 'moon',
  waterSummary: 'coffee',
};

const TEMPLATE_VAR_LABEL_MAP: Record<JournalTemplateVarKey, string> = JOURNAL_TEMPLATE_VARS.reduce(
  (acc, item) => {
    acc[item.key] = item.label;
    return acc;
  },
  {} as Record<JournalTemplateVarKey, string>,
);

const TEMPLATE_FORMAT_TOOLS: ReadonlyArray<{
  key: 'h3' | 'ul' | 'todo' | 'prompt';
  label: string;
  icon: FigmaIconName;
}> = [
  { key: 'h3', label: '小节标题', icon: 'heading-3' },
  { key: 'ul', label: '要点列表', icon: 'list-unordered' },
  { key: 'todo', label: '待办', icon: 'check-square' },
  { key: 'prompt', label: '引导问题', icon: 'quote' },
];

type TemplateBlockNode =
  | { type: 'heading'; level: 1 | 2 | 3 | 4; text: string }
  | { type: 'ul'; items: string[] }
  | { type: 'ol'; items: string[]; start: number }
  | { type: 'todo'; checked: boolean; text: string }
  | { type: 'prompt'; text: string }
  | { type: 'hr' }
  | { type: 'paragraph'; text: string };

const TEMPLATE_VAR_SPLIT_RE = /(\{\{(?:date|doneTasks|focusDuration|sleepSummary|waterSummary)\}\})/g;
const INLINE_TOKEN_RE = /(\{\{(?:date|doneTasks|focusDuration|sleepSummary|waterSummary)\}\}|\*\*[^*\n]+\*\*|`[^`\n]+`|\*[^*\n]+\*)/g;

const parseTemplateMarkdownBlocks = (markdown: string): TemplateBlockNode[] => {
  const lines = String(markdown ?? '').split(/\r?\n/);
  const blocks: TemplateBlockNode[] = [];
  let ulBuffer: string[] = [];
  let olBuffer: { items: string[]; start: number } | null = null;

  const flushLists = () => {
    if (ulBuffer.length > 0) {
      blocks.push({ type: 'ul', items: ulBuffer });
      ulBuffer = [];
    }
    if (olBuffer && olBuffer.items.length > 0) {
      blocks.push({ type: 'ol', items: olBuffer.items, start: olBuffer.start });
      olBuffer = null;
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.replace(/\r$/, '');
    const trimmed = line.trim();
    if (!trimmed) {
      flushLists();
      continue;
    }

    if (/^(?:---|\*\*\*|___)$/.test(trimmed)) {
      flushLists();
      blocks.push({ type: 'hr' });
      continue;
    }

    const headingMatch = /^(#{1,4})(?:\s+(.*)|\s*)$/.exec(line);
    if (headingMatch && headingMatch[1]) {
      flushLists();
      const level = Math.min(4, Math.max(1, headingMatch[1].length)) as 1 | 2 | 3 | 4;
      blocks.push({ type: 'heading', level, text: headingMatch[2] ?? '' });
      continue;
    }

    const todoMatch = /^[-*+]\s+\[([ xX])\]\s?(.*)$/.exec(line);
    if (todoMatch) {
      flushLists();
      blocks.push({
        type: 'todo',
        checked: (todoMatch[1] ?? '').toLowerCase() === 'x',
        text: todoMatch[2] ?? '',
      });
      continue;
    }

    const ulMatch = /^[-*+]\s(.*)$/.exec(line);
    if (ulMatch) {
      if (olBuffer) {
        blocks.push({ type: 'ol', items: olBuffer.items, start: olBuffer.start });
        olBuffer = null;
      }
      ulBuffer.push(ulMatch[1] ?? '');
      continue;
    }

    const ulBareMatch = /^[-*+]$/.exec(trimmed);
    if (ulBareMatch) {
      if (olBuffer) {
        blocks.push({ type: 'ol', items: olBuffer.items, start: olBuffer.start });
        olBuffer = null;
      }
      ulBuffer.push('');
      continue;
    }

    const olMatch = /^(\d+)[.)]\s(.*)$/.exec(line);
    if (olMatch) {
      if (ulBuffer.length > 0) {
        blocks.push({ type: 'ul', items: ulBuffer });
        ulBuffer = [];
      }
      const num = Number.parseInt(olMatch[1] ?? '1', 10) || 1;
      if (!olBuffer) {
        olBuffer = { items: [olMatch[2] ?? ''], start: num };
      } else {
        olBuffer.items.push(olMatch[2] ?? '');
      }
      continue;
    }

    const promptMatch = /^>\s?(.*)$/.exec(line);
    if (promptMatch) {
      flushLists();
      blocks.push({ type: 'prompt', text: promptMatch[1] ?? '' });
      continue;
    }

    flushLists();
    blocks.push({ type: 'paragraph', text: line });
  }

  flushLists();
  return blocks;
};

const createFigmaSvgElement = (iconName: FigmaIconName, size: number): SVGSVGElement => {
  const entry = FIGMA_ICON_REGISTRY[iconName];
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', entry.viewBox);
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('data-figma-icon', iconName);
  svg.innerHTML = entry.inner;
  return svg;
};

const createChipElement = (
  key: JournalTemplateVarKey,
  context: JournalTemplateContext,
  disabled: boolean,
): HTMLSpanElement => {
  const label = TEMPLATE_VAR_LABEL_MAP[key] ?? key;
  const realValue = context[key] ?? '';
  const chip = document.createElement('span');
  chip.className = 'lm-htpl-var-chip';
  chip.contentEditable = 'false';
  chip.dataset.tplVar = key;
  chip.title = realValue ? `当前值：${realValue}` : label;

  const iconWrap = document.createElement('span');
  iconWrap.className = 'lm-htpl-var-chip__icon';
  iconWrap.setAttribute('aria-hidden', 'true');
  iconWrap.appendChild(createFigmaSvgElement(TEMPLATE_VAR_ICON_MAP[key], 12));
  chip.appendChild(iconWrap);

  const labelEl = document.createElement('span');
  labelEl.textContent = label;
  chip.appendChild(labelEl);

  if (!disabled) {
    const rmBtn = document.createElement('button');
    rmBtn.type = 'button';
    rmBtn.className = 'lm-htpl-var-chip__rm';
    rmBtn.dataset.chipRm = 'true';
    rmBtn.contentEditable = 'false';
    rmBtn.tabIndex = -1;
    rmBtn.setAttribute('aria-label', `移除${label}`);
    rmBtn.textContent = '×';
    chip.appendChild(rmBtn);
  }

  return chip;
};

const appendInlineDom = (
  target: HTMLElement,
  text: string,
  context: JournalTemplateContext,
  disabled: boolean,
) => {
  if (!text) {
    target.appendChild(document.createElement('br'));
    return;
  }
  const parts = text.split(INLINE_TOKEN_RE);
  for (const part of parts) {
    if (!part) continue;
    const varMatch = /^\{\{(date|doneTasks|focusDuration|sleepSummary|waterSummary)\}\}$/.exec(part);
    if (varMatch && varMatch[1]) {
      target.appendChild(createChipElement(varMatch[1] as JournalTemplateVarKey, context, disabled));
      continue;
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      const strong = document.createElement('strong');
      strong.textContent = part.slice(2, -2);
      target.appendChild(strong);
      continue;
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      const code = document.createElement('code');
      code.textContent = part.slice(1, -1);
      target.appendChild(code);
      continue;
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      const em = document.createElement('em');
      em.textContent = part.slice(1, -1);
      target.appendChild(em);
      continue;
    }
    target.appendChild(document.createTextNode(part));
  }
};

const createTodoElement = (
  checked: boolean,
  text: string,
  context: JournalTemplateContext,
  disabled: boolean,
): HTMLDivElement => {
  const row = document.createElement('div');
  row.className = `lm-htpl-todo${checked ? ' is-done' : ''}`;
  row.dataset.htplTodo = 'true';
  row.dataset.checked = checked ? 'true' : 'false';

  const box = document.createElement('button');
  box.type = 'button';
  box.className = 'lm-htpl-todo__box';
  box.contentEditable = 'false';
  box.tabIndex = -1;
  box.dataset.htplTodoToggle = 'true';
  box.setAttribute('aria-label', checked ? '标记为未完成' : '标记为已完成');
  box.appendChild(createFigmaSvgElement('checkmark', 10));
  row.appendChild(box);

  const textSpan = document.createElement('span');
  textSpan.className = 'lm-htpl-todo__text';
  appendInlineDom(textSpan, text, context, disabled);
  row.appendChild(textSpan);

  return row;
};

const populateEditorDom = (
  root: HTMLElement,
  markdown: string,
  context: JournalTemplateContext,
  disabled: boolean,
) => {
  root.innerHTML = '';
  const blocks = parseTemplateMarkdownBlocks(markdown);
  for (const block of blocks) {
    if (block.type === 'heading') {
      const tag = `h${block.level}` as 'h1' | 'h2' | 'h3' | 'h4';
      const el = document.createElement(tag);
      el.dataset.headingLevel = String(block.level);
      appendInlineDom(el, block.text, context, disabled);
      root.appendChild(el);
    } else if (block.type === 'ul') {
      const ul = document.createElement('ul');
      for (const item of block.items) {
        const li = document.createElement('li');
        appendInlineDom(li, item, context, disabled);
        ul.appendChild(li);
      }
      root.appendChild(ul);
    } else if (block.type === 'ol') {
      const ol = document.createElement('ol');
      if (block.start !== 1) ol.start = block.start;
      for (const item of block.items) {
        const li = document.createElement('li');
        appendInlineDom(li, item, context, disabled);
        ol.appendChild(li);
      }
      root.appendChild(ol);
    } else if (block.type === 'todo') {
      root.appendChild(createTodoElement(block.checked, block.text, context, disabled));
    } else if (block.type === 'prompt') {
      const p = document.createElement('p');
      p.className = 'lm-htpl-prompt';
      p.dataset.htplPrompt = 'true';
      appendInlineDom(p, block.text, context, disabled);
      root.appendChild(p);
    } else if (block.type === 'hr') {
      root.appendChild(document.createElement('hr'));
    } else {
      const p = document.createElement('p');
      appendInlineDom(p, block.text, context, disabled);
      root.appendChild(p);
    }
  }
};

const serializeInlineNode = (node: Node): string => {
  if (node.nodeType === Node.TEXT_NODE) {
    return (node.textContent ?? '').replace(/\u200B/g, '');
  }
  if (!(node instanceof HTMLElement)) return '';
  const varKey = node.dataset.tplVar as JournalTemplateVarKey | undefined;
  if (varKey && TEMPLATE_VAR_LABEL_MAP[varKey]) {
    return `{{${varKey}}}`;
  }
  if (node.dataset.chipRm || node.dataset.htplTodoToggle) {
    return '';
  }
  if (node.tagName === 'BR') {
    return '';
  }
  const inner = Array.from(node.childNodes).map(serializeInlineNode).join('');
  if (node.tagName === 'STRONG' || node.tagName === 'B') {
    return inner ? `**${inner}**` : '';
  }
  if (node.tagName === 'EM' || node.tagName === 'I') {
    return inner ? `*${inner}*` : '';
  }
  if (node.tagName === 'CODE') {
    return inner ? `\`${inner}\`` : '';
  }
  return inner;
};

const TOP_LEVEL_INLINE_TAGS = new Set(['span', 'strong', 'b', 'em', 'i', 'code', 'a']);

const serializeEditorToMarkdown = (root: HTMLElement): string => {
  const blocks: string[] = [];
  const inlineBuffer: string[] = [];
  const flushInlineBuffer = () => {
    if (inlineBuffer.length === 0) return;
    const merged = inlineBuffer.join('').trimEnd();
    inlineBuffer.length = 0;
    if (merged.trim()) {
      blocks.push(merged);
    }
  };

  for (const child of Array.from(root.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      const text = (child.textContent ?? '').replace(/\u200B/g, '');
      if (text) inlineBuffer.push(text);
      continue;
    }
    if (!(child instanceof HTMLElement)) continue;
    const tag = child.tagName.toLowerCase();

    const varKey = child.dataset.tplVar as JournalTemplateVarKey | undefined;
    if ((varKey && TEMPLATE_VAR_LABEL_MAP[varKey]) || TOP_LEVEL_INLINE_TAGS.has(tag)) {
      inlineBuffer.push(serializeInlineNode(child));
      continue;
    }

    if (tag === 'br') {
      continue;
    }

    flushInlineBuffer();

    if (tag === 'hr') {
      blocks.push('---');
      continue;
    }

    if (child.dataset.htplTodo === 'true' || child.classList.contains('lm-htpl-todo')) {
      const checked = child.dataset.checked === 'true' || child.classList.contains('is-done');
      const textEl = child.querySelector('.lm-htpl-todo__text');
      const text = textEl
        ? Array.from(textEl.childNodes).map(serializeInlineNode).join('').trimEnd()
        : '';
      // 保留末尾空待办尾随空格 `- [ ] `
      blocks.push(`- [${checked ? 'x' : ' '}] ${text}`);
      continue;
    }

    if (child.dataset.htplPrompt === 'true' || child.classList.contains('lm-htpl-prompt') || tag === 'blockquote') {
      const text = Array.from(child.childNodes).map(serializeInlineNode).join('').trimEnd();
      blocks.push(`> ${text}`);
      continue;
    }

    if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4') {
      const level = Number.parseInt(child.dataset.headingLevel ?? tag.slice(1), 10) || 3;
      const hashes = '#'.repeat(Math.min(4, Math.max(1, level)));
      const text = Array.from(child.childNodes).map(serializeInlineNode).join('').trimEnd();
      if (text.trim()) {
        blocks.push(`${hashes} ${text}`);
      }
      continue;
    }

    if (tag === 'ul') {
      const lines = Array.from(child.querySelectorAll(':scope > li')).map((li) => (
        `- ${Array.from(li.childNodes).map(serializeInlineNode).join('').trimEnd()}`
      ));
      if (lines.length > 0) {
        blocks.push(lines.join('\n'));
      }
      continue;
    }

    if (tag === 'ol') {
      const start = Number.parseInt(child.getAttribute('start') ?? '1', 10) || 1;
      const lines = Array.from(child.querySelectorAll(':scope > li')).map((li, idx) => (
        `${start + idx}. ${Array.from(li.childNodes).map(serializeInlineNode).join('').trimEnd()}`
      ));
      if (lines.length > 0) {
        blocks.push(lines.join('\n'));
      }
      continue;
    }

    const paragraphText = Array.from(child.childNodes).map(serializeInlineNode).join('').trimEnd();
    if (paragraphText.length > 0) {
      blocks.push(paragraphText);
    }
  }

  flushInlineBuffer();

  return blocks.join('\n\n');
};

const renderInlinePreviewNodes = (text: string, keyPrefix: string): React.ReactNode[] => {
  if (!text) return [];
  const tokenRe = /(\*\*[^*\n]+\*\*|`[^`\n]+`|\*[^*\n]+\*|\[[^\]]+\]\([^)]+\))/g;
  const parts = text.split(tokenRe);
  return parts.map((part, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (!part) return null;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={key}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return <code key={key}>{part.slice(1, -1)}</code>;
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return <em key={key}>{part.slice(1, -1)}</em>;
    }
    const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
    if (linkMatch && linkMatch[1] && linkMatch[2] && isSafeExternalLinkUrl(linkMatch[2].trim())) {
      return (
        <a key={key} href={linkMatch[2].trim()} target="_blank" rel="noopener noreferrer">
          {linkMatch[1]}
        </a>
      );
    }
    return <React.Fragment key={key}>{part}</React.Fragment>;
  });
};

export interface TemplateMarkdownPreviewProps {
  markdown: string;
  emptyText?: string;
  className?: string;
  dataTestId?: string;
}

/**
 * 模板实时预览与套用确认共用的富文本渲染器（纯 React JSX，无 <pre>，无 dangerouslySetInnerHTML）。
 */
export const TemplateMarkdownPreview: React.FC<TemplateMarkdownPreviewProps> = ({
  markdown,
  emptyText = '（模板内容为空）',
  className,
  dataTestId,
}) => {
  const blocks = useMemo(() => parseTemplateMarkdownBlocks(markdown), [markdown]);
  const hasVisibleContent = markdown.trim().length > 0 && blocks.length > 0;

  return (
    <div
      className={['lm-htpl-md-preview', className].filter(Boolean).join(' ')}
      data-testid={dataTestId}
    >
      {!hasVisibleContent ? (
        <span className="lm-htpl-md-preview__empty">{emptyText}</span>
      ) : (
        blocks.map((block, index) => {
          const key = `tpl-pv-${index}`;
          if (block.type === 'heading') {
            const children = renderInlinePreviewNodes(block.text, key);
            if (block.level === 1) return <h1 key={key}>{children}</h1>;
            if (block.level === 2) return <h2 key={key}>{children}</h2>;
            if (block.level === 3) return <h3 key={key}>{children}</h3>;
            return <h4 key={key}>{children}</h4>;
          }
          if (block.type === 'ul') {
            return (
              <ul key={key}>
                {block.items.map((item, liIdx) => (
                  <li key={`${key}-li-${liIdx}`}>
                    {item ? renderInlinePreviewNodes(item, `${key}-li-${liIdx}`) : '\u00A0'}
                  </li>
                ))}
              </ul>
            );
          }
          if (block.type === 'ol') {
            return (
              <ol key={key} start={block.start !== 1 ? block.start : undefined}>
                {block.items.map((item, liIdx) => (
                  <li key={`${key}-li-${liIdx}`}>
                    {item ? renderInlinePreviewNodes(item, `${key}-li-${liIdx}`) : '\u00A0'}
                  </li>
                ))}
              </ol>
            );
          }
          if (block.type === 'todo') {
            return (
              <div key={key} className={`lm-htpl-todo${block.checked ? ' is-done' : ''}`}>
                <span className="lm-htpl-todo__box" aria-hidden="true">
                  <FigmaIcon name="checkmark" size={10} />
                </span>
                <span className="lm-htpl-todo__text">
                  {block.text ? renderInlinePreviewNodes(block.text, key) : '\u00A0'}
                </span>
              </div>
            );
          }
          if (block.type === 'prompt') {
            return (
              <blockquote key={key}>
                {block.text ? renderInlinePreviewNodes(block.text, key) : '\u00A0'}
              </blockquote>
            );
          }
          if (block.type === 'hr') {
            return <hr key={key} />;
          }
          return (
            <p key={key}>
              {block.text ? renderInlinePreviewNodes(block.text, key) : '\u00A0'}
            </p>
          );
        })
      )}
    </div>
  );
};

export interface TemplateRichEditorHandle {
  focus: () => void;
  insertBlock: (kind: 'h3' | 'ul' | 'todo' | 'prompt') => void;
  insertVar: (key: JournalTemplateVarKey) => void;
}

export interface TemplateRichEditorProps {
  value: string;
  context: JournalTemplateContext;
  disabled?: boolean;
  readOnly?: boolean;
  placeholder?: string;
  showCanvas?: boolean;
  onChange: (nextMarkdown: string) => void;
  onSaveShortcut?: () => void;
  toolbarDisabled?: boolean;
  renderContent?: React.ReactNode;
}

export const TemplateRichEditor = React.forwardRef<TemplateRichEditorHandle, TemplateRichEditorProps>(
  function TemplateRichEditor(
    {
      value,
      context,
      disabled = false,
      readOnly = false,
      placeholder = '输入模板结构，或点击上方芯片插入动态数据…',
      showCanvas = true,
      onChange,
      onSaveShortcut,
      toolbarDisabled = false,
      renderContent,
    },
    ref,
  ) {
    const editorRef = useRef<HTMLDivElement | null>(null);
    const composingRef = useRef(false);
    const lastRangeRef = useRef<Range | null>(null);
    const lastSyncedMdRef = useRef<string | null>(null);
    const isEditable = !disabled && !readOnly;
    const isToolDisabled = toolbarDisabled || !isEditable;

    const rememberRange = useCallback(() => {
      const el = editorRef.current;
      if (!el || typeof window === 'undefined') return;
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return;
      const range = sel.getRangeAt(0);
      if (el.contains(range.startContainer) && el.contains(range.endContainer)) {
        lastRangeRef.current = range.cloneRange();
      }
    }, []);

    const emitChange = useCallback(() => {
      const el = editorRef.current;
      if (!el) return;
      const nextMd = serializeEditorToMarkdown(el);
      lastSyncedMdRef.current = nextMd;
      onChange(nextMd);
    }, [onChange]);

    // 同步外部 Markdown 到可视化 DOM（严格保护中文输入法组字与光标不跳）
    useEffect(() => {
      const el = editorRef.current;
      if (!el || !showCanvas) return;
      if (composingRef.current) return;
      if (lastSyncedMdRef.current === value && el.childNodes.length > 0) {
        // 仅刷新已有芯片的实时悬停提示
        el.querySelectorAll<HTMLElement>('[data-tpl-var]').forEach((chip) => {
          const key = chip.dataset.tplVar as JournalTemplateVarKey | undefined;
          if (key && context[key] !== undefined) {
            chip.title = context[key] ? `当前值：${context[key]}` : (TEMPLATE_VAR_LABEL_MAP[key] ?? key);
          }
        });
        return;
      }
      populateEditorDom(el, value, context, !isEditable);
      lastSyncedMdRef.current = value;
      lastRangeRef.current = null;
    }, [context, isEditable, showCanvas, value]);

    // 切换到非 edit canvas 返回 edit 时强制重新挂载内容
    useEffect(() => {
      if (!showCanvas) {
        lastSyncedMdRef.current = null;
      }
    }, [showCanvas]);

    const findAnchorTopBlock = (el: HTMLElement, range: Range | null): HTMLElement | null => {
      if (!range || !el.contains(range.startContainer)) return null;
      let node: Node | null = range.startContainer;
      while (node && node !== el) {
        if (node.parentNode === el && node instanceof HTMLElement) {
          return node;
        }
        node = node.parentNode;
      }
      return null;
    };

    const insertBlock = useCallback((kind: 'h3' | 'ul' | 'todo' | 'prompt') => {
      if (!isEditable) return;
      const el = editorRef.current;
      if (!el) return;

      let newEl: HTMLElement;
      let focusTarget: HTMLElement;
      if (kind === 'h3') {
        const h3 = document.createElement('h3');
        h3.dataset.headingLevel = '3';
        h3.textContent = '新小节标题';
        newEl = h3;
        focusTarget = h3;
      } else if (kind === 'ul') {
        const ul = document.createElement('ul');
        const li = document.createElement('li');
        li.textContent = '在此填写要点';
        ul.appendChild(li);
        newEl = ul;
        focusTarget = li;
      } else if (kind === 'todo') {
        const todo = createTodoElement(false, '待办事项', context, false);
        newEl = todo;
        focusTarget = (todo.querySelector('.lm-htpl-todo__text') as HTMLElement | null) ?? todo;
      } else {
        const p = document.createElement('p');
        p.className = 'lm-htpl-prompt';
        p.dataset.htplPrompt = 'true';
        p.textContent = '引导问题：今天最想记录的一件事是……';
        newEl = p;
        focusTarget = p;
      }

      const anchor = findAnchorTopBlock(el, lastRangeRef.current);
      if (anchor) {
        anchor.insertAdjacentElement('afterend', newEl);
      } else {
        el.appendChild(newEl);
      }

      el.focus();
      const range = document.createRange();
      range.selectNodeContents(focusTarget);
      range.collapse(false);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      // 同步更新记录光标，确保连续操作顺序准确
      lastRangeRef.current = range.cloneRange();
      emitChange();
    }, [context, emitChange, isEditable]);

    const resolveSafeInsertRange = (el: HTMLElement, rawRange: Range): Range => {
      const range = rawRange.cloneRange();
      const startEl = range.startContainer.nodeType === Node.TEXT_NODE
        ? range.startContainer.parentElement
        : (range.startContainer as HTMLElement);
      const insideChip = startEl?.closest?.('[data-tpl-var]');
      if (insideChip && el.contains(insideChip)) {
        range.setStartAfter(insideChip);
        range.collapse(true);
      }
      const insideTodoBox = startEl?.closest?.('[data-htpl-todo-toggle]');
      if (insideTodoBox) {
        const textBox = insideTodoBox.parentElement?.querySelector('.lm-htpl-todo__text');
        if (textBox) {
          range.selectNodeContents(textBox);
          range.collapse(true);
        }
      }
      return range;
    };

    const appendInlineTokens = (container: DocumentFragment | HTMLElement, text: string) => {
      const tokens = text.split(TEMPLATE_VAR_SPLIT_RE);
      for (const token of tokens) {
        if (!token) continue;
        const varMatch = /^\{\{(date|doneTasks|focusDuration|sleepSummary|waterSummary)\}\}$/.exec(token);
        if (varMatch && varMatch[1] && TEMPLATE_VAR_LABEL_MAP[varMatch[1] as JournalTemplateVarKey]) {
          container.appendChild(createChipElement(varMatch[1] as JournalTemplateVarKey, context, false));
        } else {
          container.appendChild(document.createTextNode(token));
        }
      }
    };

    const insertPlainTextWithTokens = (el: HTMLElement, rawRange: Range, plain: string) => {
      const safeRange = resolveSafeInsertRange(el, rawRange);
      safeRange.deleteContents();
      const lines = plain.replace(/\r\n?/g, '\n').split('\n');
      const sel = window.getSelection();

      const firstFrag = document.createDocumentFragment();
      appendInlineTokens(firstFrag, lines[0] ?? '');
      let lastNode: Node | null = firstFrag.lastChild;
      safeRange.insertNode(firstFrag);

      if (lines.length > 1) {
        const startEl = safeRange.startContainer.nodeType === Node.TEXT_NODE
          ? safeRange.startContainer.parentElement
          : (safeRange.startContainer as HTMLElement);
        const todoRow = startEl?.closest?.('.lm-htpl-todo') as HTMLElement | null;
        const listItem = startEl?.closest?.('li') as HTMLElement | null;
        const block = todoRow ?? listItem ?? (startEl?.closest?.('p, h1, h2, h3, h4, blockquote, div') as HTMLElement | null);

        let anchor: Node | null = (block && block !== el && el.contains(block)) ? block : null;
        for (let i = 1; i < lines.length; i += 1) {
          const lineText = lines[i] ?? '';
          let newBlock: HTMLElement;
          let targetContent: HTMLElement;
          if (todoRow) {
            newBlock = createTodoElement(false, '', context, false);
            targetContent = newBlock.querySelector('.lm-htpl-todo__text') as HTMLElement;
            targetContent.textContent = '';
          } else if (listItem) {
            newBlock = document.createElement('li');
            targetContent = newBlock;
          } else {
            newBlock = document.createElement('p');
            targetContent = newBlock;
          }
          if (lineText) {
            appendInlineTokens(targetContent, lineText);
          } else {
            targetContent.appendChild(document.createElement('br'));
          }
          if (anchor && anchor.parentNode) {
            anchor.parentNode.insertBefore(newBlock, anchor.nextSibling);
          } else {
            el.appendChild(newBlock);
          }
          anchor = newBlock;
          lastNode = targetContent.lastChild ?? targetContent;
        }
      }

      if (lastNode && sel) {
        const afterRange = document.createRange();
        if (lastNode.nodeType === Node.ELEMENT_NODE && (lastNode as HTMLElement).tagName === 'BR') {
          afterRange.setStartBefore(lastNode);
        } else {
          afterRange.setStartAfter(lastNode);
        }
        afterRange.collapse(true);
        sel.removeAllRanges();
        sel.addRange(afterRange);
        lastRangeRef.current = afterRange.cloneRange();
      }
      emitChange();
    };

    const insertVar = useCallback((key: JournalTemplateVarKey) => {
      if (!isEditable) return;
      const el = editorRef.current;
      if (!el) return;

      const chip = createChipElement(key, context, false);
      let range: Range;

      const remembered = lastRangeRef.current;
      if (remembered && el.contains(remembered.startContainer)) {
        range = resolveSafeInsertRange(el, remembered);
      } else {
        let targetBlock = el.lastElementChild as HTMLElement | null;
        if (!targetBlock) {
          targetBlock = document.createElement('p');
          el.appendChild(targetBlock);
        }
        const textContainer = targetBlock.querySelector('.lm-htpl-todo__text, li') as HTMLElement | null;
        range = document.createRange();
        range.selectNodeContents(textContainer ?? targetBlock);
        range.collapse(false);
      }

      // 根级选区先包入 <p> 块，避免芯片裸插到 editorRef 顶层
      if (range.startContainer === el) {
        const p = document.createElement('p');
        const refNode = el.childNodes[range.startOffset] ?? null;
        el.insertBefore(p, refNode);
        range = document.createRange();
        range.setStart(p, 0);
        range.collapse(true);
      }

      // 删除目标块中占位 <br> 避免多余空行
      const parentEl = range.startContainer.nodeType === Node.TEXT_NODE
        ? range.startContainer.parentElement
        : (range.startContainer as HTMLElement);
      if (
        parentEl
        && parentEl !== el
        && parentEl.childNodes.length === 1
        && parentEl.firstChild instanceof HTMLBRElement
      ) {
        parentEl.innerHTML = '';
        range.setStart(parentEl, 0);
        range.collapse(true);
      }

      el.focus();
      range.deleteContents();
      range.insertNode(chip);

      // 同步推进光标到芯片紧后方（不使用 requestAnimationFrame，彻底消除连点双芯片乱序）
      const afterRange = document.createRange();
      afterRange.setStartAfter(chip);
      afterRange.collapse(true);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(afterRange);
      lastRangeRef.current = afterRange.cloneRange();

      emitChange();
    }, [context, emitChange, isEditable]);

    useImperativeHandle(ref, () => ({
      focus: () => editorRef.current?.focus(),
      insertBlock,
      insertVar,
    }), [insertBlock, insertVar]);

    const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        event.stopPropagation();
        onSaveShortcut?.();
        return;
      }

      if (composingRef.current || event.nativeEvent.isComposing || event.keyCode === 229) {
        return;
      }

      if (!isEditable) return;

      if (event.key === 'Tab') {
        event.preventDefault();
        const el = editorRef.current;
        const sel = window.getSelection();
        if (el && sel && sel.rangeCount > 0) {
          const rawRange = sel.getRangeAt(0);
          if (!el.contains(rawRange.startContainer) || !el.contains(rawRange.endContainer)) {
            return;
          }
          const range = resolveSafeInsertRange(el, rawRange);
          const spaces = document.createTextNode('  ');
          range.deleteContents();
          range.insertNode(spaces);
          range.setStartAfter(spaces);
          range.collapse(true);
          sel.removeAllRanges();
          sel.addRange(range);
          lastRangeRef.current = range.cloneRange();
          emitChange();
        }
        return;
      }

      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return;
      const range = sel.getRangeAt(0);
      const startEl = range.startContainer.nodeType === Node.TEXT_NODE
        ? range.startContainer.parentElement
        : (range.startContainer as HTMLElement);
      const el = editorRef.current;
      if (!el || !startEl) return;

      const todoRow = startEl.closest('.lm-htpl-todo');
      if (todoRow && el.contains(todoRow)) {
        if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault();
          const textSpan = todoRow.querySelector('.lm-htpl-todo__text');
          const hasChip = Boolean(textSpan?.querySelector('[data-tpl-var]'));
          const plain = (textSpan?.textContent ?? '').replace(/\u200B/g, '').trim();
          const p = document.createElement('p');
          p.appendChild(document.createElement('br'));
          if (!plain && !hasChip) {
            todoRow.replaceWith(p);
          } else {
            todoRow.insertAdjacentElement('afterend', p);
          }
          const nextRange = document.createRange();
          nextRange.setStart(p, 0);
          nextRange.collapse(true);
          sel.removeAllRanges();
          sel.addRange(nextRange);
          lastRangeRef.current = nextRange.cloneRange();
          emitChange();
          return;
        }
        if (event.key === 'Backspace') {
          const textSpan = todoRow.querySelector('.lm-htpl-todo__text');
          const hasChip = Boolean(textSpan?.querySelector('[data-tpl-var]'));
          const plain = (textSpan?.textContent ?? '').replace(/\u200B/g, '').trim();
          if (!plain && !hasChip) {
            event.preventDefault();
            const p = document.createElement('p');
            p.appendChild(document.createElement('br'));
            todoRow.replaceWith(p);
            const nextRange = document.createRange();
            nextRange.setStart(p, 0);
            nextRange.collapse(true);
            sel.removeAllRanges();
            sel.addRange(nextRange);
            lastRangeRef.current = nextRange.cloneRange();
            emitChange();
            return;
          }
        }
      }

      const promptRow = startEl.closest('.lm-htpl-prompt');
      if (promptRow && el.contains(promptRow) && event.key === 'Backspace') {
        const hasChip = Boolean(promptRow.querySelector('[data-tpl-var]'));
        const plain = (promptRow.textContent ?? '').replace(/\u200B/g, '').trim();
        if (!plain && !hasChip) {
          event.preventDefault();
          const p = document.createElement('p');
          p.appendChild(document.createElement('br'));
          promptRow.replaceWith(p);
          const nextRange = document.createRange();
          nextRange.setStart(p, 0);
          nextRange.collapse(true);
          sel.removeAllRanges();
          sel.addRange(nextRange);
          lastRangeRef.current = nextRange.cloneRange();
          emitChange();
        }
      }
    };

    const handleClick = (event: React.MouseEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;

      const rmBtn = target.closest('[data-chip-rm]');
      if (rmBtn) {
        event.preventDefault();
        if (!isEditable) return;
        const chip = rmBtn.closest('[data-tpl-var]');
        if (chip && chip.parentNode) {
          const parent = chip.parentNode;
          const nextRange = document.createRange();
          nextRange.setStartBefore(chip);
          nextRange.collapse(true);
          chip.remove();
          if (parent instanceof HTMLElement && parent !== editorRef.current && parent.childNodes.length === 0) {
            parent.appendChild(document.createElement('br'));
          }
          const sel = window.getSelection();
          sel?.removeAllRanges();
          sel?.addRange(nextRange);
          lastRangeRef.current = nextRange.cloneRange();
          emitChange();
        }
        return;
      }

      const todoToggle = target.closest('[data-htpl-todo-toggle]');
      if (todoToggle) {
        event.preventDefault();
        if (!isEditable) return;
        const row = todoToggle.closest('.lm-htpl-todo') as HTMLElement | null;
        if (row) {
          const nextChecked = row.dataset.checked !== 'true';
          row.dataset.checked = nextChecked ? 'true' : 'false';
          row.classList.toggle('is-done', nextChecked);
          todoToggle.setAttribute('aria-label', nextChecked ? '标记为未完成' : '标记为已完成');
          emitChange();
        }
        return;
      }

      rememberRange();
    };

    const handlePaste = (event: React.ClipboardEvent<HTMLDivElement>) => {
      if (!isEditable) return;
      event.preventDefault();
      const el = editorRef.current;
      const plain = event.clipboardData.getData('text/plain');
      if (!el || !plain) return;
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return;
      const rawRange = sel.getRangeAt(0);
      if (!el.contains(rawRange.startContainer) || !el.contains(rawRange.endContainer)) return;
      insertPlainTextWithTokens(el, rawRange, plain);
    };

    const handleDragOver = (event: React.DragEvent<HTMLDivElement>) => {
      if (!isEditable) return;
      event.preventDefault();
    };

    const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
      if (!isEditable) return;
      event.preventDefault();
      const el = editorRef.current;
      if (!el) return;
      const plain = event.dataTransfer?.getData('text/plain') || '';
      if (!plain) return;
      let targetRange: Range | null = null;
      const doc = document as Document & {
        caretRangeFromPoint?: (x: number, y: number) => Range | null;
      };
      if (typeof doc.caretRangeFromPoint === 'function') {
        targetRange = doc.caretRangeFromPoint(event.clientX, event.clientY);
      }
      if (!targetRange || !el.contains(targetRange.startContainer)) {
        const sel = window.getSelection();
        targetRange = (sel && sel.rangeCount > 0 && el.contains(sel.getRangeAt(0).startContainer))
          ? sel.getRangeAt(0)
          : (lastRangeRef.current && el.contains(lastRangeRef.current.startContainer) ? lastRangeRef.current : null);
      }
      if (!targetRange) {
        targetRange = document.createRange();
        targetRange.selectNodeContents(el);
        targetRange.collapse(false);
      }
      insertPlainTextWithTokens(el, targetRange, plain);
    };

    return (
      <div className="lm-htpl-rich">
        <div className="lm-htpl-toolbars" aria-label="模板排版与动态数据工具栏">
          <div className="lm-htpl-toolbar">
            <span className="lm-htpl-toolbar__label">插入结构</span>
            {TEMPLATE_FORMAT_TOOLS.map((tool) => (
              <button
                key={tool.key}
                type="button"
                className="lm-htpl-tool-btn"
                disabled={isToolDisabled}
                data-testid={`home-template-fmt-${tool.key}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => insertBlock(tool.key)}
              >
                <FigmaIcon name={tool.icon} size={13} />
                <span>{tool.label}</span>
              </button>
            ))}
          </div>
          <div className="lm-htpl-toolbar" aria-label="动态数据芯片">
            <span className="lm-htpl-toolbar__label">动态芯片</span>
            {JOURNAL_TEMPLATE_VARS.map((chip) => {
              const liveVal = context[chip.key] ?? '';
              return (
                <button
                  key={chip.key}
                  type="button"
                  className="lm-htpl-var-btn"
                  disabled={isToolDisabled}
                  data-testid={`home-template-chip-${chip.key}`}
                  title={liveVal ? `插入${chip.label}（当前值：${liveVal}）` : `插入${chip.label}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => insertVar(chip.key)}
                >
                  <FigmaIcon name={TEMPLATE_VAR_ICON_MAP[chip.key]} size={12} />
                  <span>{chip.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {showCanvas ? (
          <div
            ref={editorRef}
            className="lm-htpl-rich-surface"
            contentEditable={isEditable}
            suppressContentEditableWarning
            role="textbox"
            aria-multiline="true"
            aria-label="模板正文"
            aria-readonly={!isEditable || undefined}
            data-testid="home-template-content-input"
            data-placeholder={placeholder}
            data-canonical-markdown={value}
            onCompositionStart={() => {
              composingRef.current = true;
            }}
            onCompositionEnd={() => {
              composingRef.current = false;
              rememberRange();
              emitChange();
            }}
            onInput={(e) => {
              const nativeEvent = e.nativeEvent as InputEvent | undefined;
              if (
                composingRef.current
                || nativeEvent?.isComposing
                || nativeEvent?.inputType === 'insertCompositionText'
              ) {
                return;
              }
              rememberRange();
              emitChange();
            }}
            onKeyDown={handleKeyDown}
            onKeyUp={() => {
              if (!composingRef.current) rememberRange();
            }}
            onMouseUp={rememberRange}
            onClick={handleClick}
            onPaste={handlePaste}
            onDragOver={handleDragOver}
            onDrop={handleDrop}
          />
        ) : (
          renderContent ?? null
        )}
      </div>
    );
  },
);
