import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { serializeMarkdown } from '../../utils/markdownUtils';
import BlockEditor from './BlockEditor';
import { resolveBlockIdAtDomBoundary } from './blockSelectionBoundary';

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

  it('resets undo history when external value switches records so Ctrl+Z never leaks prior record content', () => {
    const onChange = vi.fn();
    const { container, rerender } = render(<BlockEditor value="记录A" onChange={onChange} />);

    rerender(<BlockEditor value="记录B" onChange={onChange} />);
    onChange.mockClear();

    const editable = container.querySelector('.block-content-editable') as HTMLElement;
    fireEvent.keyDown(editable, { key: 'z', ctrlKey: true });

    expect(onChange).not.toHaveBeenCalled();
    expect(container.textContent).toContain('记录B');
    expect(container.textContent).not.toContain('记录A');
  });

  it('clears all blocks on Ctrl+A + Backspace when the first or last block is an hr/image/table boundary', () => {
    const onChange = vi.fn();
    const { container } = render(
      <BlockEditor value={'---\n中间段落\n---'} onChange={onChange} />,
    );

    const blocksWrap = container.querySelector('.block-editor-content') ?? container.firstElementChild as HTMLElement;
    const range = document.createRange();
    range.selectNodeContents(blocksWrap);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);

    const editable = container.querySelector('.block-content-editable') as HTMLElement;
    fireEvent.keyDown(editable, { key: 'Backspace' });

    expect(onChange).toHaveBeenLastCalledWith('');
  });

  it('sanitizes plain-text table cell paste (no HTML/newlines), blocks non-IME Enter, and preserves IME composition in EditableTableCell', () => {
    const onChange = vi.fn();
    const { container } = render(
      <BlockEditor value={'| 列1 | 列2 |\n| --- | --- |\n| 值1 | 值2 |'} onChange={onChange} />,
    );

    const cell = container.querySelector('td[contenteditable="true"]') as HTMLTableCellElement;
    expect(cell).toBeTruthy();

    // Non-IME Enter is prevented so raw <div>/<br> does not break Markdown pipe table rows
    const nonImeNotPrevented = fireEvent.keyDown(cell, { key: 'Enter', isComposing: false, keyCode: 13 });
    expect(nonImeNotPrevented).toBe(false);

    // IME composition input waits for compositionEnd before committing
    onChange.mockClear();
    fireEvent.compositionStart(cell);
    cell.textContent = '拼音';
    fireEvent.input(cell);
    expect(onChange).not.toHaveBeenCalled();
    cell.textContent = '中文单元';
    fireEvent.compositionEnd(cell);
    expect(onChange).toHaveBeenCalled();
    expect(onChange.mock.calls.at(-1)?.[0]).toContain('| 中文单元 | 值2 |');

    // Paste strips HTML tags and collapses newlines to spaces so pipe-table syntax stays valid
    const range = document.createRange();
    range.selectNodeContents(cell);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);

    fireEvent.paste(cell, {
      clipboardData: {
        getData: (type: string) => {
          if (type === 'text/plain') return '第一行\n第二行<img src=x onerror=alert(1)>';
          if (type === 'text/html') return '<img src=x onerror=alert(1)><b>粗体</b>';
          return '';
        },
      },
    });

    expect(cell.querySelector('img')).toBeNull();
    const lastMd = String(onChange.mock.calls.at(-1)?.[0] ?? '');
    expect(lastMd).toContain('第一行 第二行<img src=x onerror=alert(1)>');
    expect(lastMd.split('\n')).toHaveLength(3);
  });

  it('Round 4: resolveBlockIdAtBoundary does not select out-of-range blocks at end offset 0, and handleAddImage guards unsafe URLs, value switch races, and batches multi-image insert atomically', async () => {
    const onChange = vi.fn();
    const { container, rerender } = render(
      <BlockEditor value={'第一段\n第二段'} onChange={onChange} />,
    );

    // 1) Boundary off-by-one: end offset <= 0 and start offset >= childCount must return null instead of clamping onto adjacent blocks
    const blocksWrap = container.querySelector('.block-editor-content') as HTMLElement;
    const editables = Array.from(container.querySelectorAll('.block-content-editable'));
    const firstBlockId = editables[0]?.getAttribute('data-block-id');
    const lastBlockId = editables[editables.length - 1]?.getAttribute('data-block-id');
    const lookupBlockId = (node: Node | null) => {
      const el = node && (node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement);
      return el?.closest?.('[data-block-id]')?.getAttribute('data-block-id') ?? null;
    };
    expect(resolveBlockIdAtDomBoundary(blocksWrap, 0, 'end', lookupBlockId)).toBeNull();
    expect(resolveBlockIdAtDomBoundary(blocksWrap, blocksWrap.childNodes.length, 'start', lookupBlockId)).toBeNull();
    expect(resolveBlockIdAtDomBoundary(blocksWrap, 0, 'start', lookupBlockId)).toBe(firstBlockId);
    expect(resolveBlockIdAtDomBoundary(blocksWrap, blocksWrap.childNodes.length, 'end', lookupBlockId)).toBe(lastBlockId);

    // 2) Browser prompt fallback must reject unsafe javascript: image URL
    const originalElectronApi = (window as unknown as { electronAPI?: unknown }).electronAPI;
    const promptSpy = vi.spyOn(window, 'prompt').mockReturnValue('javascript:alert(1)');
    try {
      delete (window as unknown as { electronAPI?: unknown }).electronAPI;
      const imgBtn = screen.getByRole('button', { name: /插入图片|图片/i });
      fireEvent.click(imgBtn);
      await Promise.resolve();
      expect(onChange).not.toHaveBeenCalled();
    } finally {
      promptSpy.mockRestore();
      (window as unknown as { electronAPI?: unknown }).electronAPI = originalElectronApi;
    }

    // 3) Async selectMedia resolving after external value switched (e.g. date switch) must NOT corrupt the new record
    const mediaResolvers: Array<(val: { canceled: boolean; filePaths: string[] }) => void> = [];
    (window as unknown as { electronAPI?: { selectMedia?: () => Promise<{ canceled: boolean; filePaths: string[] }> } }).electronAPI = {
      selectMedia: () => new Promise((resolve) => {
        mediaResolvers.push(resolve);
      }),
    };
    try {
      const imgBtn = screen.getByRole('button', { name: /插入图片|图片/i });
      fireEvent.click(imgBtn);
      rerender(<BlockEditor value="另一天的日记" onChange={onChange} />);
      await act(async () => {
        mediaResolvers.shift()?.({ canceled: false, filePaths: ['C:\\notes\\pic1.png', 'C:\\notes\\pic2.png'] });
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(onChange).not.toHaveBeenCalled();

      // 4) Multi-image insert on the active record emits a single atomic onChange (single history entry)
      fireEvent.click(imgBtn);
      await act(async () => {
        mediaResolvers.shift()?.({ canceled: false, filePaths: ['C:\\notes\\a.png', 'C:\\notes\\b.png'] });
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(onChange).toHaveBeenCalledTimes(1);
      const emitted = String(onChange.mock.calls[0]?.[0] ?? '');
      expect(emitted).toContain('lifemanager-file://C/notes/a.png');
      expect(emitted).toContain('lifemanager-file://C/notes/b.png');
    } finally {
      (window as unknown as { electronAPI?: unknown }).electronAPI = originalElectronApi;
    }
  });
});
