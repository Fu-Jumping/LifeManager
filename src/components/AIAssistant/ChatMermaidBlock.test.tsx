import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// jsdom 无法承载真实 mermaid（依赖布局测量与字体度量），统一 mock；
// render 结果形状对齐 mermaid.render 的 RenderResult（{ svg, bindFunctions }）。
// 默认故意不提供 parse，以守卫 typeof mermaid.parse === 'function' 兼容分支。
const mermaidInitialize = vi.hoisted(() => vi.fn());
const mermaidRender = vi.hoisted(() => vi.fn());

vi.mock('mermaid', () => ({
  default: {
    initialize: mermaidInitialize,
    render: mermaidRender,
  },
}));

import mermaidDefault from 'mermaid';
import { ChatMermaidBlock } from './ChatMermaidBlock';

const MOCK_SVG = '<svg data-testid="mock-mermaid-svg" />';

describe('ChatMermaidBlock', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    document.documentElement.removeAttribute('data-color-mode');
    delete (mermaidDefault as unknown as { parse?: unknown }).parse;
    mermaidRender.mockResolvedValue({ svg: MOCK_SVG, bindFunctions: undefined });
  });

  afterEach(() => {
    cleanup();
    document.documentElement.removeAttribute('data-color-mode');
    delete (mermaidDefault as unknown as { parse?: unknown }).parse;
  });

  it('initializes mermaid once with the strict config and renders svg', async () => {
    const { container, getByText } = render(<ChatMermaidBlock source={'graph TD\nA-->B'} />);

    // 同步先出现加载占位，渲染完成后注入 svg。
    expect(getByText('正在渲染图表…')).toBeTruthy();
    await waitFor(() => {
      expect(container.querySelector('[data-testid="mock-mermaid-svg"]')).not.toBeNull();
    });
    expect(container.firstElementChild?.getAttribute('data-testid')).toBe('ai-chat-mermaid');
    expect(mermaidInitialize).toHaveBeenCalledWith(
      expect.objectContaining({ startOnLoad: false, securityLevel: 'strict', theme: 'base' }),
    );
    expect(mermaidRender).toHaveBeenCalledWith(expect.stringContaining('ai-chat-mermaid-svg-'), 'graph TD\nA-->B');
  });

  it('shows the degraded fallback with error detail and source code on render failure', async () => {
    mermaidRender.mockRejectedValueOnce(new Error('Diagram syntax contains errors'));

    const { getByText, container } = render(<ChatMermaidBlock source={'graph TD\nA-->-B'} />);

    await waitFor(() => expect(getByText('图表渲染失败')).toBeTruthy());
    expect(getByText('这张图表的格式有误，暂时无法画出来。你可以让 AI 重新生成一次。')).toBeTruthy();
    expect(container.textContent).not.toContain('Diagram syntax contains errors');
    const fallbackCode = container.querySelector('.aiwb-codeblock pre code');
    expect(fallbackCode?.textContent).toBe('graph TD\nA-->-B');
    expect(container.textContent).toContain('mermaid');
  });

  it('discards the late result after unmount (generation guard)', async () => {
    let resolveRender!: (result: { svg: string; bindFunctions?: unknown }) => void;
    mermaidRender.mockImplementation(
      () => new Promise((resolve) => {
        resolveRender = resolve;
      }),
    );

    const { unmount } = render(<ChatMermaidBlock source={'graph TD\nA-->B'} />);
    await waitFor(() => expect(mermaidRender).toHaveBeenCalled());
    unmount();

    resolveRender({ svg: '<svg data-testid="late-mermaid-svg" />', bindFunctions: undefined });
    await Promise.resolve();
    await Promise.resolve();

    expect(document.querySelector('[data-testid="late-mermaid-svg"]')).toBeNull();
  });

  it('re-renders through mermaid when the source changes', async () => {
    const { rerender } = render(<ChatMermaidBlock source={'graph TD\nA-->B'} />);
    await waitFor(() => expect(mermaidRender).toHaveBeenCalledTimes(1));

    rerender(<ChatMermaidBlock source={'graph LR\nB-->C'} />);
    await waitFor(() => expect(mermaidRender).toHaveBeenCalledTimes(2));
    expect(mermaidRender).toHaveBeenLastCalledWith(expect.any(String), 'graph LR\nB-->C');
  });

  it('shows streaming placeholder without calling mermaid when closed is false', async () => {
    const { container, rerender } = render(
      <ChatMermaidBlock source={'graph TD\nA-->'} closed={false} />,
    );

    expect(container.firstElementChild?.getAttribute('data-testid')).toBe('ai-chat-mermaid');
    expect(container.firstElementChild).toHaveClass('aiwb-mermaid--pending');
    expect(screen.getByText('图表生成中…')).toBeInTheDocument();
    expect(mermaidRender).not.toHaveBeenCalled();

    rerender(<ChatMermaidBlock source={'graph TD\nA-->B'} closed />);
    await waitFor(() => {
      expect(container.querySelector('[data-testid="mock-mermaid-svg"]')).not.toBeNull();
    });
    expect(mermaidRender).toHaveBeenCalledTimes(1);
  });

  it('runs mermaid.parse before render when available and degrades cleanly on parse error', async () => {
    const parseMock = vi.fn().mockRejectedValueOnce(new Error('Parse syntax error'));
    (mermaidDefault as unknown as { parse?: unknown }).parse = parseMock;

    const { rerender } = render(<ChatMermaidBlock source={'bad mermaid'} />);

    await waitFor(() => expect(screen.getByText('图表渲染失败')).toBeInTheDocument());
    expect(screen.getByText('这张图表的格式有误，暂时无法画出来。你可以让 AI 重新生成一次。')).toBeInTheDocument();
    expect(screen.queryByText('Parse syntax error')).toBeNull();
    expect(parseMock).toHaveBeenCalledWith('bad mermaid');
    expect(mermaidRender).not.toHaveBeenCalled();

    parseMock.mockResolvedValueOnce({ diagramType: 'flowchart-v2' });
    rerender(<ChatMermaidBlock source={'graph TD\nA-->B'} />);

    await waitFor(() => expect(mermaidRender).toHaveBeenCalledTimes(1));
    expect(parseMock).toHaveBeenLastCalledWith('graph TD\nA-->B');
  });

  it('opens an accessible zoom modal portaled to body, stops Escape propagation, and prevents duplicate SVG ids', async () => {
    mermaidRender.mockResolvedValueOnce({
      svg: '<svg id="mermaid-dup-1" data-testid="mock-mermaid-svg"><defs><marker id="arrow-head" /></defs><path marker-end="url(#arrow-head)" /></svg>',
      bindFunctions: undefined,
    });
    const parentEscapeSpy = vi.fn();
    window.addEventListener('keydown', parentEscapeSpy);

    try {
      const { container } = render(<ChatMermaidBlock source={'graph TD\nA-->B'} />);

      await waitFor(() => {
        expect(container.querySelector('[data-testid="mock-mermaid-svg"]')).not.toBeNull();
      });

      const zoomButton = screen.getByRole('button', { name: '放大查看图表' });
      fireEvent.click(zoomButton);

      const dialog = screen.getByRole('dialog');
      expect(dialog).toBeInTheDocument();
      expect(dialog.parentElement).toBe(document.body);
      expect(dialog.querySelector('[data-testid="mock-mermaid-svg"]')).not.toBeNull();
      expect(document.querySelectorAll('[id="mermaid-dup-1"]')).toHaveLength(1);
      expect(document.querySelectorAll('[id="arrow-head"]')).toHaveLength(1);
      expect(dialog.querySelector('[id="aiwb-mermaid-modal-arrow-head"]')).not.toBeNull();

      fireEvent.keyDown(window, { key: 'Escape' });
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(parentEscapeSpy).not.toHaveBeenCalled();

      fireEvent.click(zoomButton);
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: '关闭预览' }));
      expect(screen.queryByRole('dialog')).toBeNull();
    } finally {
      window.removeEventListener('keydown', parentEscapeSpy);
    }
  });

  it('re-initializes mermaid with dark theme variables when data-color-mode is dark', async () => {
    document.documentElement.setAttribute('data-color-mode', 'dark');

    const { container } = render(<ChatMermaidBlock source={'graph TD\nA-->B'} />);
    await waitFor(() => {
      expect(container.querySelector('[data-testid="mock-mermaid-svg"]')).not.toBeNull();
    });

    expect(mermaidInitialize).toHaveBeenLastCalledWith(
      expect.objectContaining({
        startOnLoad: false,
        securityLevel: 'strict',
        suppressErrorRendering: true,
        theme: 'base',
        themeVariables: expect.objectContaining({
          background: '#1e1c1a',
          textColor: '#eceae6',
        }),
      }),
    );
  });

  it('AIFE-9: rewrites scoped #<id> selectors inside <style> in zoom modal while preserving hex colors', async () => {
    document.documentElement.setAttribute('data-color-mode', 'dark');
    mermaidRender.mockResolvedValueOnce({
      svg: [
        '<svg id="ai-chat-mermaid-svg-99" data-testid="mock-mermaid-svg">',
        '<style>#ai-chat-mermaid-svg-99{font-family:sans-serif;color:#eceae6;}#ai-chat-mermaid-svg-99 .node rect{fill:#252320;stroke:#48443d;}#ai-chat-mermaid-svg-99 .edge{marker-end:url(#ai-chat-mermaid-svg-99_arrow);}#ai-chat-mermaid-svg-99:hover{opacity:1;}</style>',
        '<defs><marker id="ai-chat-mermaid-svg-99_arrow" /></defs>',
        '<path marker-end="url(#ai-chat-mermaid-svg-99_arrow)" />',
        '</svg>',
      ].join(''),
      bindFunctions: undefined,
    });

    const { container } = render(<ChatMermaidBlock source={'graph TD\nA-->B'} />);
    await waitFor(() => {
      expect(container.querySelector('[data-testid="mock-mermaid-svg"]')).not.toBeNull();
    });

    fireEvent.click(screen.getByRole('button', { name: '放大查看图表' }));
    const dialog = screen.getByRole('dialog');
    const modalSvg = dialog.querySelector('.aiwb-mermaid__modal-body svg');
    expect(modalSvg?.getAttribute('id')).toBe('aiwb-mermaid-modal-ai-chat-mermaid-svg-99');

    const modalStyle = modalSvg?.querySelector('style')?.textContent ?? '';
    expect(modalStyle).toContain('#aiwb-mermaid-modal-ai-chat-mermaid-svg-99{');
    expect(modalStyle).toContain('#aiwb-mermaid-modal-ai-chat-mermaid-svg-99 .node rect{fill:#252320;stroke:#48443d;}');
    expect(modalStyle).toContain('url(#aiwb-mermaid-modal-ai-chat-mermaid-svg-99_arrow)');
    expect(modalStyle).toContain('#aiwb-mermaid-modal-ai-chat-mermaid-svg-99:hover{opacity:1;}');
    // 原未加前缀的 #<id> 选择器不应残留，且不能发生二次加前缀
    expect(modalStyle).not.toContain('aiwb-mermaid-modal-aiwb-mermaid-modal-');
    expect(modalStyle).not.toMatch(/(?<!aiwb-mermaid-modal-)#ai-chat-mermaid-svg-99\b/);
    // 主题色十六进制值必须原样保留
    expect(modalStyle).toContain('#eceae6');
    expect(modalStyle).toContain('#252320');
    expect(modalStyle).toContain('#48443d');
  });

  it('AIFE-9: removes orphaned Mermaid error SVG containers appended to document.body when mermaid.render throws', async () => {
    let leakedRenderId = '';
    mermaidRender.mockImplementationOnce(async (renderId: string) => {
      leakedRenderId = renderId;
      const wrapper = document.createElement('div');
      wrapper.id = `d${renderId}`;
      wrapper.innerHTML = `<svg id="${renderId}"><text>Syntax error in text</text></svg>`;
      document.body.appendChild(wrapper);
      throw new Error('Draw failure');
    });

    render(<ChatMermaidBlock source={'graph TD\nA-->B'} />);

    await waitFor(() => {
      expect(screen.getByText('图表渲染失败')).toBeInTheDocument();
    });
    expect(leakedRenderId).toMatch(/^ai-chat-mermaid-svg-/);
    expect(document.getElementById(`d${leakedRenderId}`)).toBeNull();
    expect(document.getElementById(leakedRenderId)).toBeNull();
  });
});
