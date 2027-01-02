import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import { TemplateMarkdownPreview, TemplateRichEditor } from './TemplateRichEditor';

describe('TemplateRichEditor (LM-083 + Redesign)', () => {
  const context = {
    date: '2026-05-10',
    doneTasks: '3',
    pendingTasks: '1 项（写测试）',
    focusDuration: '2 小时',
    sleepSummary: '7h30m',
    waterSummary: '1500ml',
    habitsSummary: '2/3 项',
    dietSummary: '2 餐',
  };

  it('splits multi-line paste into separate blocks and inserts drop text safely', () => {
    const onChange = vi.fn();
    const { container } = render(
      <TemplateRichEditor
        value="首行"
        context={context}
        onChange={onChange}
      />,
    );

    const editable = container.querySelector('[contenteditable="true"]') as HTMLElement;
    expect(editable).not.toBeNull();

    const firstParagraph = editable.querySelector('p') ?? editable;
    const textNode = firstParagraph.firstChild ?? firstParagraph;
    const range = document.createRange();
    range.setStart(textNode, textNode.nodeType === Node.TEXT_NODE ? (textNode.textContent?.length ?? 0) : 0);
    range.collapse(true);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);

    fireEvent.paste(editable, {
      clipboardData: {
        getData: (type: string) => (type === 'text/plain' ? '第一行 {{date}}\n第二行\n第三行' : ''),
      },
    });

    expect(editable.querySelectorAll('p').length).toBeGreaterThanOrEqual(3);
    expect(editable.querySelectorAll('[data-tpl-var] [data-tpl-var]')).toHaveLength(0);
    expect(onChange).toHaveBeenCalled();

    fireEvent.dragOver(editable);
    fireEvent.drop(editable, {
      clientX: 0,
      clientY: 0,
      dataTransfer: {
        getData: (type: string) => (type === 'text/plain' ? '拖放 {{waterSummary}}' : ''),
      },
    });
    expect(editable.querySelectorAll('[data-tpl-var] [data-tpl-var]')).toHaveLength(0);
    expect(editable.textContent).toContain('拖放');
  });

  it('creates well-formed interactive todo rows on multi-line paste inside a todo item', () => {
    const onChange = vi.fn();
    const { container } = render(
      <TemplateRichEditor
        value="- [ ] 原待办"
        context={context}
        onChange={onChange}
      />,
    );

    const editable = container.querySelector('[contenteditable="true"]') as HTMLElement;
    const textSpan = editable.querySelector('.lm-htpl-todo__text') as HTMLElement;
    expect(textSpan).not.toBeNull();

    const textNode = textSpan.firstChild ?? textSpan;
    const range = document.createRange();
    range.setStart(textNode, textNode.nodeType === Node.TEXT_NODE ? (textNode.textContent?.length ?? 0) : 0);
    range.collapse(true);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);

    fireEvent.paste(editable, {
      clipboardData: {
        getData: (type: string) => (type === 'text/plain' ? '第一项 {{date}}\n第二项' : ''),
      },
    });

    expect(editable.querySelectorAll('.lm-htpl-todo__toggle')).toHaveLength(0);
    const todoRows = Array.from(editable.querySelectorAll('.lm-htpl-todo[data-htpl-todo="true"]')) as HTMLElement[];
    expect(todoRows).toHaveLength(2);
    for (const row of todoRows) {
      expect(row.dataset.checked).toBe('false');
      const box = row.querySelector('button.lm-htpl-todo__box[data-htpl-todo-toggle="true"]');
      expect(box).not.toBeNull();
      expect(box?.getAttribute('aria-label')).toBe('标记为已完成');
      expect(box?.querySelector('svg')).not.toBeNull();
    }
    expect(onChange).toHaveBeenLastCalledWith('- [ ] 原待办第一项 {{date}}\n\n- [ ] 第二项');

    const secondBox = todoRows[1]!.querySelector('button.lm-htpl-todo__box') as HTMLButtonElement;
    fireEvent.click(secondBox);
    expect(todoRows[1]!.dataset.checked).toBe('true');
    expect(onChange).toHaveBeenLastCalledWith('- [ ] 原待办第一项 {{date}}\n\n- [x] 第二项');
  });

  it('does not misparse #hashtag or ##### heading levels as h1-h4 headings', () => {
    const { container } = render(
      <TemplateRichEditor
        value={'#复盘标签\n\n##### 五级标题原文\n\n## 正常二级标题'}
        context={context}
        onChange={vi.fn()}
      />,
    );

    const editable = container.querySelector('[contenteditable="true"]') as HTMLElement;
    expect(editable.querySelectorAll('h1, h3, h4')).toHaveLength(0);
    expect(editable.querySelectorAll('h2')).toHaveLength(1);
    expect(editable.querySelector('h2')).toHaveTextContent('正常二级标题');
    const paragraphs = Array.from(editable.querySelectorAll('p')).map((p) => p.textContent);
    expect(paragraphs).toContain('#复盘标签');
    expect(paragraphs).toContain('##### 五级标题原文');
  });

  it('converts active paragraph without inserting fake placeholder text, continues todo on Enter, and supports Ctrl+Z undo', () => {
    const onChange = vi.fn();
    const { container } = render(
      <TemplateRichEditor
        value="今天要完成"
        context={context}
        onChange={onChange}
      />,
    );

    const editable = container.querySelector('[contenteditable="true"]') as HTMLElement;
    const p = editable.querySelector('p')!;
    const range = document.createRange();
    range.selectNodeContents(p);
    range.collapse(false);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);

    // Click H3 converts current paragraph in-place without inserting fake text
    fireEvent.click(screen.getByTestId('home-template-fmt-h3'));
    expect(editable.querySelector('h3')).toHaveTextContent('今天要完成');
    expect(editable.textContent).not.toContain('新小节标题');

    // Click Todo converts to todo item preserving text
    fireEvent.click(screen.getByTestId('home-template-fmt-todo'));
    expect(editable.querySelectorAll('.lm-htpl-todo')).toHaveLength(1);
    expect(editable.querySelector('.lm-htpl-todo__text')).toHaveTextContent('今天要完成');

    // Press Enter on non-empty todo creates a second empty todo row
    fireEvent.keyDown(editable, { key: 'Enter' });
    expect(editable.querySelectorAll('.lm-htpl-todo')).toHaveLength(2);

    // Press Enter on the newly created empty todo exits back to <p>
    fireEvent.keyDown(editable, { key: 'Enter' });
    expect(editable.querySelectorAll('.lm-htpl-todo')).toHaveLength(1);
    expect(editable.querySelectorAll('p')).toHaveLength(1);

    // Insert dynamic chip then Ctrl+Z undoes it
    fireEvent.click(screen.getByTestId('home-template-chip-habitsSummary'));
    expect(editable.querySelector('[data-tpl-var="habitsSummary"]')).not.toBeNull();
    fireEvent.keyDown(editable, { key: 'z', ctrlKey: true });
    expect(editable.querySelector('[data-tpl-var="habitsSummary"]')).toBeNull();
  });

  it('supports hiding toolbar in preview mode and highlighting dynamic variables in TemplateMarkdownPreview', () => {
    const { container } = render(
      <TemplateRichEditor
        value="## {{date}}"
        context={context}
        toolbarMode="hidden"
        showCanvas={false}
        onChange={vi.fn()}
        renderContent={(
          <TemplateMarkdownPreview
            markdown={'## {{date}}\n- 习惯：{{habitsSummary}}'}
            highlightContext={context}
            dataTestId="highlighted-preview"
          />
        )}
      />,
    );

    expect(container.querySelector('.lm-htpl-toolbars')).toBeNull();
    const preview = screen.getByTestId('highlighted-preview');
    const marks = preview.querySelectorAll('mark.lm-htpl-preview-var');
    expect(marks).toHaveLength(2);
    expect(marks[0]).toHaveTextContent('2026-05-10');
    expect(marks[1]).toHaveTextContent('2/3 项');
  });
});
