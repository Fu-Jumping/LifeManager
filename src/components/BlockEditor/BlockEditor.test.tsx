import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import BlockEditor from './BlockEditor';
import '@testing-library/jest-dom';

// Mock scrollIntoView
window.HTMLElement.prototype.scrollIntoView = vi.fn();
// Mock prompt
window.prompt = vi.fn();

// Mock document.execCommand for bold
document.execCommand = vi.fn();

// Mock selection
const mockSelection = {
  rangeCount: 1,
  getRangeAt: () => ({
    cloneRange: () => ({
      selectNodeContents: () => {},
      setEnd: () => {},
      toString: () => '',
    }),
    getBoundingClientRect: () => ({ top: 0, bottom: 20 }),
    insertNode: () => {},
  }),
  isCollapsed: true,
  removeAllRanges: vi.fn(),
  addRange: vi.fn(),
};
window.getSelection = vi.fn(() => mockSelection as any);

describe('BlockEditor Interaction', () => {
  it('renders initial content correctly', () => {
    const value = 'Paragraph text';
    render(<BlockEditor value={value} onChange={() => {}} />);
    expect(screen.getByText('Paragraph text')).toBeInTheDocument();
  });

  it('handles bold toggle', () => {
    const value = 'Text';
    render(<BlockEditor value={value} onChange={() => {}} />);
    
    // Focus text
    const text = screen.getByText('Text');
    fireEvent.click(text);
    
    // Click Bold button
    const boldBtn = screen.getByRole('button', { name: '加粗' });
    fireEvent.click(boldBtn);
    
    expect(document.execCommand).toHaveBeenCalledWith('bold');
  });

  it('toggles block types (P -> H1 -> P)', async () => {
    const onChange = vi.fn();
    const value = 'Heading';
    render(<BlockEditor value={value} onChange={onChange} />);
    
    const text = screen.getByText('Heading');
    fireEvent.click(text); // Focus
    
    // Click H1
    const h1Btn = screen.getByRole('button', { name: 'H1' });
    fireEvent.click(h1Btn);
    
    expect(onChange).toHaveBeenCalledWith('# Heading');
    
    // Wait for button to become active (primary)
    await waitFor(() => {
        const btn = screen.getByRole('button', { name: 'H1' });
        expect(btn).toHaveClass('lm-ds-btn--primary');
    });

    // Click H1 again (should toggle off to P)
    const activeH1Btn = screen.getByRole('button', { name: 'H1' });
    fireEvent.click(activeH1Btn);
    
    // Expect toggle back to P (plain text)
    expect(onChange).toHaveBeenLastCalledWith('Heading');
  });

  it('adds new block on Enter', () => {
    const onChange = vi.fn();
    const value = 'Line 1';
    render(<BlockEditor value={value} onChange={onChange} />);
    
    const text = screen.getByText('Line 1');
    fireEvent.click(text);
    
    fireEvent.keyDown(text, { key: 'Enter' });
    
    expect(onChange).toHaveBeenCalled();
  });

  it('inserts image correctly', () => {
    const onChange = vi.fn();
    const value = 'Text';
    (window.prompt as any).mockReturnValue('http://example.com/image.png');
    
    render(<BlockEditor value={value} onChange={onChange} />);
    
    const text = screen.getByText('Text');
    fireEvent.click(text); // Focus
    
    const imgBtn = screen.getByRole('button', { name: '插入图片' });
    fireEvent.click(imgBtn);
    
    // Should call prompt
    expect(window.prompt).toHaveBeenCalled();
    
    // Should add image block
    // "Text" -> "Text" + "Image"
    // MD-20: avoid hardcoded English alt="Image"; default to empty alt
    expect(onChange).toHaveBeenCalledWith(expect.stringContaining('![](http://example.com/image.png)'));
  });

  it('keeps text when toggling P -> UL via toolbar', async () => {
    const onChange = vi.fn();
    render(<BlockEditor value="列表内容" onChange={onChange} />);

    const text = screen.getByText('列表内容');
    fireEvent.click(text);

    const ulBtn = screen.getByRole('button', { name: '无序列表' });
    fireEvent.click(ulBtn);

    await waitFor(() => {
      expect(screen.getByText('列表内容')).toBeInTheDocument();
    });
  });

  it('keeps text when toggling UL -> P via toolbar', async () => {
    const onChange = vi.fn();
    render(<BlockEditor value="- 列表内容" onChange={onChange} />);

    const text = screen.getByText('列表内容');
    fireEvent.click(text);

    const pBtn = screen.getByRole('button', { name: '普通文本' });
    fireEvent.click(pBtn);

    await waitFor(() => {
      expect(screen.getByText('列表内容')).toBeInTheDocument();
    });
  });

  it('keeps text when toggling P -> OL via toolbar', async () => {
    const onChange = vi.fn();
    render(<BlockEditor value="编号内容" onChange={onChange} />);

    const text = screen.getByText('编号内容');
    fireEvent.click(text);

    const olBtn = screen.getByRole('button', { name: '有序列表' });
    fireEvent.click(olBtn);

    await waitFor(() => {
      expect(screen.getByText('编号内容')).toBeInTheDocument();
    });
  });

  it('keeps text when toggling OL -> P via toolbar', async () => {
    const onChange = vi.fn();
    render(<BlockEditor value="1. 编号内容" onChange={onChange} />);

    const text = screen.getByText('编号内容');
    fireEvent.click(text);

    const pBtn = screen.getByRole('button', { name: '普通文本' });
    fireEvent.click(pBtn);

    await waitFor(() => {
      expect(screen.getByText('编号内容')).toBeInTheDocument();
    });
  });

  it('focuses last block when clicking empty editor area', async () => {
    const onChange = vi.fn();
    const { container } = render(<BlockEditor value={'第一行\n第二行'} onChange={onChange} />);

    const focusSpy = vi.spyOn(window.HTMLElement.prototype, 'focus');
    const content = container.querySelector('.block-editor-content') as HTMLElement;
    expect(content).toBeTruthy();

    fireEvent.mouseDown(content, { button: 0, clientX: 10, clientY: 10 });

    await waitFor(() => {
      expect(focusSpy).toHaveBeenCalled();
    });

    focusSpy.mockRestore();
  });

  it('splits block correctly on Enter without duplicating tail', async () => {
    const onChange = vi.fn();
    const prevGetSelection = window.getSelection;

    const { container } = render(<BlockEditor value={'HelloWorld'} onChange={onChange} />);
    const editable = container.querySelector('[data-block-id]') as HTMLElement;
    expect(editable).toBeTruthy();

    const textNode = editable.firstChild as Text | null;
    expect(textNode && textNode.nodeType === Node.TEXT_NODE).toBeTruthy();

    const range = document.createRange();
    range.setStart(textNode as Text, 5);
    range.setEnd(textNode as Text, 5);

    const sel = {
      rangeCount: 1,
      isCollapsed: true,
      getRangeAt: () => range,
      removeAllRanges: vi.fn(),
      addRange: vi.fn(),
    };
    window.getSelection = vi.fn(() => sel as any);

    fireEvent.click(editable);
    fireEvent.keyDown(editable, { key: 'Enter' });

    await waitFor(() => {
      expect(screen.getByText('Hello')).toBeInTheDocument();
      expect(screen.getByText('World')).toBeInTheDocument();
    });
    expect(screen.queryByText('HelloWorld')).not.toBeInTheDocument();

    window.getSelection = prevGetSelection;
  });

  it('deletes image block with Delete key', async () => {
    const onChange = vi.fn();
    const { container } = render(<BlockEditor value={'![x](http://example.com/a.png)'} onChange={onChange} />);

    const img = container.querySelector('img') as HTMLImageElement;
    expect(img).toBeTruthy();
    const imageBlock = img.closest('[data-block-id]') as HTMLElement;
    expect(imageBlock).toBeTruthy();

    fireEvent.mouseDown(imageBlock, { button: 0 });
    fireEvent.keyDown(imageBlock, { key: 'Delete' });

    await waitFor(() => {
      expect(container.querySelector('img')).toBeFalsy();
    });
  });

  it('deletes multi-block selection fully with Backspace', async () => {
    const onChange = vi.fn();
    const prevGetSelection = window.getSelection;

    const { container } = render(<BlockEditor value={'Hello\nWorld'} onChange={onChange} />);
    const editables = Array.from(container.querySelectorAll('[data-block-id]')) as HTMLElement[];
    expect(editables.length).toBeGreaterThanOrEqual(2);

    const startNode = editables[0].firstChild as Text | null;
    const endNode = editables[1].firstChild as Text | null;
    expect(startNode && startNode.nodeType === Node.TEXT_NODE).toBeTruthy();
    expect(endNode && endNode.nodeType === Node.TEXT_NODE).toBeTruthy();

    const r = document.createRange();
    r.setStart(startNode as Text, 2);
    r.setEnd(endNode as Text, 3);

    const sel = {
      rangeCount: 1,
      isCollapsed: false,
      getRangeAt: () => r,
      removeAllRanges: vi.fn(),
      addRange: vi.fn(),
    };
    window.getSelection = vi.fn(() => sel as any);

    fireEvent.keyDown(editables[0], { key: 'Backspace' });

    await waitFor(() => {
      expect(screen.getByText('Held')).toBeInTheDocument();
    });
    expect(screen.queryByText('Hello')).not.toBeInTheDocument();
    expect(screen.queryByText('World')).not.toBeInTheDocument();
    expect(onChange).toHaveBeenCalledWith('Held');

    window.getSelection = prevGetSelection;
  });

  it('deletes multi-block selection fully with Backspace (reverse direction)', async () => {
    const onChange = vi.fn();
    const prevGetSelection = window.getSelection;

    const { container } = render(<BlockEditor value={'Hello\nWorld'} onChange={onChange} />);
    const editables = Array.from(container.querySelectorAll('[data-block-id]')) as HTMLElement[];
    expect(editables.length).toBeGreaterThanOrEqual(2);

    const startNode = editables[0].firstChild as Text | null;
    const endNode = editables[1].firstChild as Text | null;
    expect(startNode && startNode.nodeType === Node.TEXT_NODE).toBeTruthy();
    expect(endNode && endNode.nodeType === Node.TEXT_NODE).toBeTruthy();

    // Even in reverse drag, DOM Range is always start-to-end in document order
    const r = document.createRange();
    r.setStart(startNode as Text, 2);
    r.setEnd(endNode as Text, 3);

    const sel = {
      rangeCount: 1,
      isCollapsed: false,
      getRangeAt: () => r,
      removeAllRanges: vi.fn(),
      addRange: vi.fn(),
    };
    window.getSelection = vi.fn(() => sel as any);

    // Simulate keydown on the END block (where cursor would be in reverse drag)
    fireEvent.keyDown(editables[1], { key: 'Backspace' });

    await waitFor(() => {
      expect(screen.getByText('Held')).toBeInTheDocument();
    });
    expect(screen.queryByText('Hello')).not.toBeInTheDocument();
    expect(screen.queryByText('World')).not.toBeInTheDocument();

    window.getSelection = prevGetSelection;
  });

  it('survives selectionchange when queryCommandState throws and still emits changes', async () => {
    const onChange = vi.fn();
    const originalQueryCommandState = (document as any).queryCommandState;
    const onWindowError = vi.fn((event: Event) => {
      event.preventDefault();
    });
    (document as any).queryCommandState = vi.fn(() => {
      throw new Error('queryCommandState unavailable');
    });
    window.addEventListener('error', onWindowError);

    const { container } = render(<BlockEditor value="Original" onChange={onChange} />);
    const editable = container.querySelector('[data-block-id]') as HTMLElement;
    expect(editable).toBeTruthy();

    act(() => {
      editable.focus();
    });
    expect(document.activeElement).toBe(editable);
    act(() => {
      document.dispatchEvent(new Event('selectionchange'));
    });
    expect(onWindowError).not.toHaveBeenCalled();

    editable.innerHTML = 'Updated after selectionchange';
    fireEvent.input(editable);

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith('Updated after selectionchange');
    });

    expect(container.querySelector('.block-editor-content')).toBeInTheDocument();
    window.removeEventListener('error', onWindowError);
    (document as any).queryCommandState = originalQueryCommandState;
  });

  it('survives bold toggle when execCommand throws', () => {
    const originalExecCommand = document.execCommand;
    const onWindowError = vi.fn((event: Event) => {
      event.preventDefault();
    });
    document.execCommand = vi.fn(() => {
      throw new Error('execCommand unavailable');
    });
    window.addEventListener('error', onWindowError);

    render(<BlockEditor value="Bold target" onChange={() => undefined} />);

    const text = screen.getByText('Bold target');
    act(() => {
      text.focus();
    });
    const boldBtn = screen.getByRole('button', { name: '加粗' });
    fireEvent.click(boldBtn);

    expect(onWindowError).not.toHaveBeenCalled();
    window.removeEventListener('error', onWindowError);
    document.execCommand = originalExecCommand;
  });

  it('strips markdown shortcut prefixes from DOM and updates block type on input', async () => {
    const onChange = vi.fn();
    const { container } = render(<BlockEditor value="" onChange={onChange} />);

    const editable = container.querySelector('[data-block-id]') as HTMLElement;
    expect(editable).toBeTruthy();

    act(() => {
      editable.focus();
      editable.textContent = '# 标题正文';
      fireEvent.input(editable);
    });

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith('# 标题正文');
      const h1Editable = container.querySelector('.block-h1') as HTMLElement;
      expect(h1Editable).toBeTruthy();
      expect(h1Editable.textContent).toBe('标题正文');
    });
  });

  it('does not ignore subsequent external value updates when an internal emit leaves value unchanged', async () => {
    const onChange = vi.fn();
    const { rerender } = render(<BlockEditor value="初始段落" onChange={onChange} />);

    const editable = screen.getByText('初始段落');
    fireEvent.click(editable);

    // Emit a change whose serialized value happens to match the already-controlled prop ("初始段落")
    act(() => {
      editable.textContent = '初始段落';
      fireEvent.input(editable);
    });

    // Trigger toggle twice or emit same value via toolbar H1 -> P without parent updating prop in between
    const h1Btn = screen.getByRole('button', { name: 'H1' });
    fireEvent.click(h1Btn); // emits "# 初始段落" while prop `value` is still "初始段落"

    // Now an external update arrives with completely new markdown
    rerender(<BlockEditor value="外部最新内容" onChange={onChange} />);

    await waitFor(() => {
      expect(screen.getByText('外部最新内容')).toBeInTheDocument();
    });
  });

  it('cancels animation frame and window capture listeners when unmounted during cross-block drag selection', () => {
    const addListenerSpy = vi.spyOn(window, 'addEventListener');
    const removeListenerSpy = vi.spyOn(window, 'removeEventListener');
    const cancelRafSpy = vi.spyOn(window, 'cancelAnimationFrame');
    const origCaretRangeFromPoint = (document as any).caretRangeFromPoint;
    const origElementFromPoint = (document as any).elementFromPoint;

    const { container, unmount } = render(<BlockEditor value={'Block A\nBlock B'} onChange={vi.fn()} />);
    const editables = Array.from(container.querySelectorAll('[data-block-id]')) as HTMLElement[];
    const firstText = editables[0].firstChild as Text;
    const secondText = editables[1].firstChild as Text;

    (document as any).caretRangeFromPoint = vi.fn((x: number) => {
      const range = document.createRange();
      if (x < 50) {
        range.setStart(firstText, 1);
      } else {
        range.setStart(secondText, 1);
      }
      range.collapse(true);
      return range;
    });
    (document as any).elementFromPoint = vi.fn((x: number) => (x < 50 ? editables[0] : editables[1]));

    fireEvent.mouseDown(editables[0], { button: 0, clientX: 10, clientY: 10 });
    fireEvent(window, new MouseEvent('mousemove', { clientX: 100, clientY: 40, buttons: 1 }));

    expect(addListenerSpy).toHaveBeenCalledWith('mousemove', expect.any(Function), true);
    expect(addListenerSpy).toHaveBeenCalledWith('mouseup', expect.any(Function), true);

    unmount();

    expect(cancelRafSpy).toHaveBeenCalled();
    expect(removeListenerSpy).toHaveBeenCalledWith('mousemove', expect.any(Function), true);
    expect(removeListenerSpy).toHaveBeenCalledWith('mouseup', expect.any(Function), true);

    (document as any).caretRangeFromPoint = origCaretRangeFromPoint;
    (document as any).elementFromPoint = origElementFromPoint;
    addListenerSpy.mockRestore();
    removeListenerSpy.mockRestore();
    cancelRafSpy.mockRestore();
  });

  it('enforces readOnly mode on editable blocks, checkboxes, and image blocks', () => {
    const onChange = vi.fn();
    const { container } = render(
      <BlockEditor
        value={'只读段落\n- [ ] 只读待办\n![图](http://example.com/a.png)'}
        onChange={onChange}
        readOnly
      />,
    );

    const root = container.querySelector('.block-editor-container') as HTMLElement;
    expect(root.style.cursor).toBe('default');

    const editables = Array.from(container.querySelectorAll('.block-content-editable')) as HTMLElement[];
    expect(editables.length).toBeGreaterThanOrEqual(2);
    editables.forEach((el) => {
      expect(el).toHaveAttribute('contenteditable', 'false');
    });

    const checkbox = screen.getByRole('checkbox', { name: '切换待办状态' }) as HTMLInputElement;
    expect(checkbox).toBeDisabled();
    fireEvent.click(checkbox);

    const imageBlock = container.querySelector('.image-block') as HTMLElement;
    expect(imageBlock).not.toHaveAttribute('tabindex');
    fireEvent.keyDown(imageBlock, { key: 'Delete' });
    fireEvent.input(editables[0]);

    expect(container.querySelector('img')).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('returns cleanly without prompting when selectMedia is canceled', async () => {
    const onChange = vi.fn();
    const selectMedia = vi.fn(async () => ({ canceled: true, filePaths: [] }));
    const prevElectronAPI = (window as any).electronAPI;
    (window as any).electronAPI = { selectMedia };
    (window.prompt as any).mockClear();

    render(<BlockEditor value="Text" onChange={onChange} />);

    fireEvent.click(screen.getByRole('button', { name: '插入图片' }));

    await waitFor(() => {
      expect(selectMedia).toHaveBeenCalledTimes(1);
    });
    expect(window.prompt).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();

    (window as any).electronAPI = prevElectronAPI;
  });

  it('initializes checked=false when toggling block type to checkbox', () => {
    const onChange = vi.fn();
    render(<BlockEditor value="待办事项" onChange={onChange} />);

    fireEvent.click(screen.getByText('待办事项'));
    fireEvent.click(screen.getByRole('button', { name: '待办列表' }));

    expect(onChange).toHaveBeenCalledWith('- [ ] 待办事项');
    const checkbox = screen.getByRole('checkbox', { name: '切换待办状态' }) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
  });

  it('ignores Enter during IME composition', () => {
    const onChange = vi.fn();
    const { container } = render(<BlockEditor value="中文输入" onChange={onChange} />);
    const editable = container.querySelector('[data-block-id]') as HTMLElement;

    fireEvent.click(editable);
    fireEvent.keyDown(editable, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(editable, { key: 'Enter', keyCode: 229 });

    expect(onChange).not.toHaveBeenCalled();
  });

  it('keeps toolbar buttons focus-preserving with aria-pressed', () => {
    render(<BlockEditor value="# 标题" onChange={vi.fn()} />);
    fireEvent.focus(screen.getByText('标题'));

    const h1Btn = screen.getByRole('button', { name: 'H1' });
    expect(h1Btn).toHaveAttribute('aria-pressed', 'true');
    const pBtn = screen.getByRole('button', { name: '普通文本' });
    expect(pBtn).toHaveAttribute('aria-pressed', 'false');

    const mouseDownEvt = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    h1Btn.dispatchEvent(mouseDownEvt);
    expect(mouseDownEvt.defaultPrevented).toBe(true);
  });

  it('scopes focus styles and defers scrollbars to global overlay layer in BlockEditor.css', async () => {
    const fsSpecifier = ['node', 'fs'].join(':');
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const blockEditorCss = readFileSync('src/components/BlockEditor/BlockEditor.css', 'utf8');
    expect(blockEditorCss).not.toMatch(/^\s*\[contenteditable\]:focus/m);
    expect(blockEditorCss).toContain('.block-editor-container .block-content-editable:focus');
    expect(blockEditorCss).not.toContain('::-webkit-scrollbar');
    expect(blockEditorCss).not.toContain("[data-theme='dark']");
    expect(blockEditorCss).toMatch(/\.block-content-editable\[data-empty="true"\]:before[\s\S]*var\(--lm-paper-text-tertiary\)/);
  });

  it('NOTES-10: suppresses handleInput saves and markdown shortcuts during IME composition until compositionEnd commits', async () => {
    const onChange = vi.fn();
    const { container } = render(<BlockEditor value="" onChange={onChange} />);
    const editable = container.querySelector('[data-block-id]') as HTMLElement;
    expect(editable).toBeTruthy();

    // 1) Start IME composition and type a shortcut-like prefix ("# zhong")
    act(() => {
      editable.focus();
      fireEvent.compositionStart(editable);
      editable.textContent = '# zhong';
      fireEvent.input(editable);
    });

    // Mid-composition input must NOT fire onChange or mutate DOM into an H1 block
    expect(onChange).not.toHaveBeenCalled();
    expect(container.querySelector('.block-h1')).toBeNull();
    expect(editable.textContent).toBe('# zhong');

    // 2) Commit IME composition -> shortcut converts cleanly and emits final text
    act(() => {
      editable.textContent = '# 中文标题';
      fireEvent.compositionEnd(editable);
    });

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith('# 中文标题');
      const h1Editable = container.querySelector('.block-h1') as HTMLElement;
      expect(h1Editable).toBeTruthy();
      expect(h1Editable.textContent).toBe('中文标题');
    });

    // 3) Native InputEvent with isComposing=true is also guarded even without prior compositionStart
    onChange.mockClear();
    const { container: container2 } = render(<BlockEditor value="" onChange={onChange} />);
    const editable2 = container2.querySelector('[data-block-id]') as HTMLElement;
    act(() => {
      editable2.focus();
      editable2.textContent = '- pinyin';
      const nativeComposingInput = new Event('input', { bubbles: true });
      Object.defineProperty(nativeComposingInput, 'isComposing', { value: true });
      editable2.dispatchEvent(nativeComposingInput);
    });
    expect(onChange).not.toHaveBeenCalled();
    expect(container2.querySelector('.block-ul')).toBeNull();
  });

  it('HS-3: ArrowDown/ArrowUp escape empty blocks with zero DOMRect and do not skip wrapped lines', async () => {
    const prevGetSelection = window.getSelection;
    const origGetComputedStyle = window.getComputedStyle;

    try {
      const { container } = render(<BlockEditor value={'第一行\n\n第三行'} onChange={vi.fn()} />);
      const editables = Array.from(container.querySelectorAll('[data-block-id]')) as HTMLElement[];
      expect(editables).toHaveLength(3);

      const middleEmpty = editables[1];
      vi.spyOn(middleEmpty, 'getBoundingClientRect').mockReturnValue({
        top: 100,
        bottom: 124,
        left: 0,
        right: 300,
        width: 300,
        height: 24,
        x: 0,
        y: 100,
        toJSON: () => ({}),
      });

      const zeroRectRange = {
        getClientRects: () => [],
        getBoundingClientRect: () => ({
          top: 0,
          bottom: 0,
          left: 0,
          right: 0,
          width: 0,
          height: 0,
        }),
      };
      window.getSelection = vi.fn(() => ({
        rangeCount: 1,
        isCollapsed: true,
        getRangeAt: () => zeroRectRange,
        removeAllRanges: vi.fn(),
        addRange: vi.fn(),
      }) as any);

      act(() => {
        middleEmpty.focus();
      });

      const downEvt = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
      act(() => {
        middleEmpty.dispatchEvent(downEvt);
      });
      expect(downEvt.defaultPrevented).toBe(true);
      await waitFor(() => {
        expect(document.activeElement).toBe(editables[2]);
      });

      // Now test wrapped 2-line paragraph with computed line-height 24.08px (below old 30px threshold)
      const { container: wrapContainer } = render(
        <BlockEditor value={'上一段\n这是一段自动换行的两行文字\n下一段'} onChange={vi.fn()} />,
      );
      const wrapEditables = Array.from(wrapContainer.querySelectorAll('[data-block-id]')) as HTMLElement[];
      const wrappedBlock = wrapEditables[1];
      vi.spyOn(wrappedBlock, 'getBoundingClientRect').mockReturnValue({
        top: 100,
        bottom: 148.16,
        left: 0,
        right: 200,
        width: 200,
        height: 48.16,
        x: 0,
        y: 100,
        toJSON: () => ({}),
      });
      vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element) => {
        if (el === wrappedBlock) {
          return {
            lineHeight: '24.08px',
            fontSize: '14px',
            paddingTop: '0px',
            paddingBottom: '0px',
          } as CSSStyleDeclaration;
        }
        return origGetComputedStyle(el);
      });

      // Caret on line 2 (top=127, bottom=145): ArrowUp stays inside block, ArrowDown moves to next block
      const line2Rect = { top: 127, bottom: 145, height: 18, width: 1, left: 10, right: 11 };
      window.getSelection = vi.fn(() => ({
        rangeCount: 1,
        isCollapsed: true,
        getRangeAt: () => ({
          getClientRects: () => [line2Rect],
          getBoundingClientRect: () => line2Rect,
        }),
        removeAllRanges: vi.fn(),
        addRange: vi.fn(),
      }) as any);

      act(() => {
        wrappedBlock.focus();
      });

      const line2Up = new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true });
      act(() => {
        wrappedBlock.dispatchEvent(line2Up);
      });
      expect(line2Up.defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(wrappedBlock);

      const line2Down = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
      act(() => {
        wrappedBlock.dispatchEvent(line2Down);
      });
      expect(line2Down.defaultPrevented).toBe(true);
      await waitFor(() => {
        expect(document.activeElement).toBe(wrapEditables[2]);
      });

      // Caret on line 1 (top=103, bottom=121): ArrowDown stays inside block, ArrowUp moves to prev block
      const line1Rect = { top: 103, bottom: 121, height: 18, width: 1, left: 10, right: 11 };
      window.getSelection = vi.fn(() => ({
        rangeCount: 1,
        isCollapsed: true,
        getRangeAt: () => ({
          getClientRects: () => [line1Rect],
          getBoundingClientRect: () => line1Rect,
        }),
        removeAllRanges: vi.fn(),
        addRange: vi.fn(),
      }) as any);

      act(() => {
        wrappedBlock.focus();
      });

      const line1Down = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
      act(() => {
        wrappedBlock.dispatchEvent(line1Down);
      });
      expect(line1Down.defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(wrappedBlock);

      const line1Up = new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true });
      act(() => {
        wrappedBlock.dispatchEvent(line1Up);
      });
      expect(line1Up.defaultPrevented).toBe(true);
      await waitFor(() => {
        expect(document.activeElement).toBe(wrapEditables[0]);
      });
    } finally {
      window.getSelection = prevGetSelection;
      vi.restoreAllMocks();
    }
  });

  it('HS-5: keeps contentEditable node mounted and retains focus + caret offset across toolbar p <-> ul/ol/checkbox toggles', async () => {
    const prevGetSelection = window.getSelection;
    const rangeRef: { current: Range | null } = { current: null };

    try {
      const { container } = render(<BlockEditor value="列表正文" onChange={vi.fn()} />);
      const editable = container.querySelector('[data-block-id]') as HTMLElement;
      expect(editable).toBeTruthy();

      const textNode = editable.firstChild as Text;
      const initialRange = document.createRange();
      initialRange.setStart(textNode, 2);
      initialRange.setEnd(textNode, 2);

      const selectionMock = {
        rangeCount: 1,
        isCollapsed: true,
        getRangeAt: () => rangeRef.current ?? initialRange,
        removeAllRanges: vi.fn(),
        addRange: vi.fn((r: Range) => {
          rangeRef.current = r;
        }),
      };
      window.getSelection = vi.fn(() => selectionMock as any);

      act(() => {
        editable.focus();
        fireEvent.focus(editable);
      });
      expect(document.activeElement).toBe(editable);

      // Toggle P -> UL
      fireEvent.click(screen.getByRole('button', { name: '无序列表' }));
      await waitFor(() => {
        expect(container.querySelector('.ul-block')).toBeTruthy();
      });
      expect(container.querySelector('[data-block-id]')).toBe(editable);
      expect(document.activeElement).toBe(editable);
      expect(rangeRef.current?.startOffset).toBe(2);

      // Toggle UL -> Checkbox
      fireEvent.click(screen.getByRole('button', { name: '待办列表' }));
      await waitFor(() => {
        expect(container.querySelector('.checkbox-block')).toBeTruthy();
      });
      expect(container.querySelector('[data-block-id]')).toBe(editable);
      expect(document.activeElement).toBe(editable);
      expect(rangeRef.current?.startOffset).toBe(2);

      // Toggle Checkbox -> P
      fireEvent.click(screen.getByRole('button', { name: '普通文本' }));
      await waitFor(() => {
        expect(container.querySelector('.p-wrapper')).toBeTruthy();
      });
      expect(container.querySelector('[data-block-id]')).toBe(editable);
      expect(document.activeElement).toBe(editable);
      expect(rangeRef.current?.startOffset).toBe(2);
    } finally {
      window.getSelection = prevGetSelection;
    }
  });

  it('HS-14: positions caret after pasted final line for 2-line pastes and mid-block 3-line pastes', async () => {
    const prevGetSelection = window.getSelection;
    let lastAddedRange: Range | null = null;

    try {
      // Case A: 2-line paste into empty block places caret after "bar" (offset 3), not at 0
      const onChangeA = vi.fn();
      const { container: containerA, unmount: unmountA } = render(<BlockEditor value="" onChange={onChangeA} />);
      const editableA = containerA.querySelector('[data-block-id]') as HTMLElement;
      window.getSelection = vi.fn(() => ({
        rangeCount: 0,
        isCollapsed: true,
        getRangeAt: () => {
          throw new Error('no range');
        },
        removeAllRanges: vi.fn(),
        addRange: vi.fn((r: Range) => {
          lastAddedRange = r;
        }),
      }) as any);

      fireEvent.paste(editableA, {
        clipboardData: {
          getData: (type: string) => (type === 'text/plain' ? 'foo\nbar' : ''),
        },
      });

      await waitFor(() => {
        const blocksA = Array.from(containerA.querySelectorAll('[data-block-id]')) as HTMLElement[];
        expect(blocksA).toHaveLength(2);
        expect(blocksA[0].textContent).toBe('foo');
        expect(blocksA[1].textContent).toBe('bar');
        expect(document.activeElement).toBe(blocksA[1]);
        expect(lastAddedRange?.startOffset).toBe(3);
      });
      unmountA();

      // Case B: 3-line paste mid-block ("hello |world") places caret after "c" (offset 1), before "world"
      lastAddedRange = null;
      const onChangeB = vi.fn();
      const { container: containerB } = render(<BlockEditor value="hello world" onChange={onChangeB} />);
      const editableB = containerB.querySelector('[data-block-id]') as HTMLElement;
      const textNodeB = editableB.firstChild as Text;
      const caretRangeB = document.createRange();
      caretRangeB.setStart(textNodeB, 6);
      caretRangeB.setEnd(textNodeB, 6);

      window.getSelection = vi.fn(() => ({
        rangeCount: 1,
        isCollapsed: true,
        getRangeAt: () => caretRangeB,
        removeAllRanges: vi.fn(),
        addRange: vi.fn((r: Range) => {
          lastAddedRange = r;
        }),
      }) as any);

      fireEvent.paste(editableB, {
        clipboardData: {
          getData: (type: string) => (type === 'text/plain' ? 'a\nb\nc' : ''),
        },
      });

      await waitFor(() => {
        const blocksB = Array.from(containerB.querySelectorAll('[data-block-id]')) as HTMLElement[];
        expect(blocksB).toHaveLength(3);
        expect(blocksB[0].textContent).toBe('hello a');
        expect(blocksB[1].textContent).toBe('b');
        expect(blocksB[2].textContent).toBe('cworld');
        expect(document.activeElement).toBe(blocksB[2]);
        expect(lastAddedRange?.startOffset).toBe(1);
      });
    } finally {
      window.getSelection = prevGetSelection;
    }
  });

});
