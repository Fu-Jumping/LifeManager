import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { serializeMarkdown } from '../../utils/markdownUtils';
import BlockEditor from './BlockEditor';

describe('Round 4 Slice E — BlockEditor & Markdown Security/Integrity', () => {
  it('N-03: serializeMarkdown respects tag-name boundaries, attributes, empty bold, and trailing <br>', () => {
    const output = serializeMarkdown([
      {
        id: 'b1',
        type: 'p',
        content: 'Hello<br>World<b style="color:red">bold</b><blockquote>q</blockquote><strong></strong><br/>',
      },
    ]);
    expect(output).toBe('Hello World**bold**q');
    expect(output).not.toContain('<br');
    expect(output).not.toContain('<blockquote>');
    expect(output).not.toContain('****');
  });

  it('N-01: markdown prefix shortcut preserves safe angle-bracket escaping instead of decoding raw <tag', () => {
    const onChange = vi.fn();
    const { container } = render(<BlockEditor value="普通文字" onChange={onChange} />);
    const editable = container.querySelector('.block-content-editable') as HTMLDivElement;
    expect(editable).toBeTruthy();

    editable.textContent = '# Array<string>';
    fireEvent.input(editable);

    expect(onChange).toHaveBeenCalled();
    const lastMd = onChange.mock.calls[onChange.mock.calls.length - 1][0] as string;
    expect(lastMd).toBe('# Array<string>');
    expect(editable.querySelector('string')).toBeNull();
  });

  it('N-02: plain-text multi-line paste splits into blocks, blocks raw HTML injection, and preserves safe escaping', () => {
    const onChange = vi.fn();
    const { container } = render(<BlockEditor value="" onChange={onChange} />);
    const editable = container.querySelector('.block-content-editable') as HTMLDivElement;
    expect(editable).toBeTruthy();

    fireEvent.paste(editable, {
      clipboardData: {
        getData: (type: string) => {
          if (type === 'text/plain') return '第一行<img src=x onerror=alert(1)>\n第二行\n第三行';
          if (type === 'text/html') return '<img src=x onerror=alert(1)><p>第二行</p>';
          return '';
        },
      },
    });

    expect(onChange).toHaveBeenCalled();
    const lastMd = onChange.mock.calls[onChange.mock.calls.length - 1][0] as string;
    expect(lastMd.split('\n')).toHaveLength(3);
    expect(lastMd).toContain('第一行<img src=x onerror=alert(1)>');
    expect(container.querySelectorAll('img')).toHaveLength(0);
  });

  it('T10-05: preserves inline italic and bold formatting across shortcut and input edits', () => {
    const onChange = vi.fn();
    const { container } = render(<BlockEditor value="段落" onChange={onChange} />);
    const editable = container.querySelector('.block-content-editable') as HTMLDivElement;
    expect(editable).toBeTruthy();

    editable.innerHTML = '包含<em>斜体</em>和<code>code</code>';
    fireEvent.input(editable);

    expect(onChange).toHaveBeenLastCalledWith('包含*斜体*和`code`');

    editable.innerHTML = '# <strong>加粗标题</strong>';
    fireEvent.input(editable);
    expect(onChange).toHaveBeenLastCalledWith('# **加粗标题**');
  });

  it('N-09/N-16: blocks unsafe image src and ignores toolbar block-type toggle on focused image block', () => {
    const onChange = vi.fn();
    const { container } = render(
      <BlockEditor value="![bad](javascript:alert(1))" onChange={onChange} />,
    );
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText('图片地址无效或受限')).toBeInTheDocument();

    const imageBlock = container.querySelector('.image-block') as HTMLElement;
    fireEvent.focus(imageBlock);
    const h1Btn = screen.queryByRole('button', { name: /H1|一级标题/i });
    if (h1Btn) {
      fireEvent.click(h1Btn);
    }
    expect(container.querySelector('.image-block')).toBeTruthy();
  });

  it('ignores IME composition Enter in code block language input without stealing focus', () => {
    const onChange = vi.fn();
    const { container } = render(
      <BlockEditor value={'```ts\nconst a = 1;\n```'} onChange={onChange} />,
    );
    const langInput = screen.getByLabelText('代码块语言') as HTMLInputElement;
    const codeEl = container.querySelector('.block-code') as HTMLElement;
    expect(langInput).toBeTruthy();
    expect(codeEl).toBeTruthy();

    langInput.focus();
    const focusSpy = vi.spyOn(codeEl, 'focus');

    fireEvent.keyDown(langInput, { key: 'Enter', isComposing: true, keyCode: 229 });
    expect(focusSpy).not.toHaveBeenCalled();

    fireEvent.keyDown(langInput, { key: 'Enter', isComposing: false, keyCode: 13 });
    expect(focusSpy).toHaveBeenCalledTimes(1);
  });
});
