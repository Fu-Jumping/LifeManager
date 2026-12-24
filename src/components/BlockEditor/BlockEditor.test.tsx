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
    // So onChange should contain ![Image](url)
    expect(onChange).toHaveBeenCalledWith(expect.stringContaining('![Image](http://example.com/image.png)'));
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

  it('scopes focus styles and dark scrollbar selector in BlockEditor.css', async () => {
    const fsSpecifier = ['node', 'fs'].join(':');
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const blockEditorCss = readFileSync('src/components/BlockEditor/BlockEditor.css', 'utf8');
    expect(blockEditorCss).not.toMatch(/^\s*\[contenteditable\]:focus/m);
    expect(blockEditorCss).toContain('.block-editor-container .block-content-editable:focus');
    expect(blockEditorCss).toContain("html[data-color-mode='dark'] .block-editor-content::-webkit-scrollbar-thumb");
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

});
