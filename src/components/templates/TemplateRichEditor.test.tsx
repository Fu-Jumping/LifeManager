import React from 'react';
import { fireEvent, render } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import { TemplateRichEditor } from './TemplateRichEditor';

describe('TemplateRichEditor (LM-083)', () => {
  const context = {
    date: '2026-05-10',
    doneTasks: '3',
    focusDuration: '2 小时',
    sleepSummary: '7h30m',
    waterSummary: '1500ml',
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

    // 触发安全拖放：不得嵌套芯片或报错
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
});
