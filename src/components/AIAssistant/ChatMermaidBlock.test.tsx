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

  it('rewrites #id CSS selectors inside <style> (with identifier boundaries) and quoted url("#...") in zoom modal', async () => {
    mermaidRender.mockResolvedValueOnce({
      svg: [
        '<svg id="mermaid-1" data-testid="mock-mermaid-svg">',
        '<style>#mermaid-1{fill:#f6f3ee;}svg#mermaid-1 .node{stroke:#d6d1c9;}#mermaid-10 .other{fill:#fff;}</style>',
        '<defs><marker id="arrow-head" /></defs>',
        '<path marker-end=\'url("#arrow-head")\' style=\'marker-start:url("#arrow-head")\' />',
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
    const modalStyle = dialog.querySelector('style')?.textContent ?? '';
    expect(modalStyle).toContain('#aiwb-mermaid-modal-mermaid-1{fill:#f6f3ee;}');
    expect(modalStyle).toContain('svg#aiwb-mermaid-modal-mermaid-1 .node{stroke:#d6d1c9;}');
    // 标识符边界守卫：#mermaid-10 不会被误改为 #aiwb-mermaid-modal-mermaid-10。
    expect(modalStyle).toContain('#mermaid-10 .other{fill:#fff;}');

    const modalPath = dialog.querySelector('.aiwb-mermaid__modal-body path');
    expect(modalPath?.getAttribute('marker-end')).toBe('url("#aiwb-mermaid-modal-arrow-head")');
    expect(modalPath?.getAttribute('style')).toContain('url("#aiwb-mermaid-modal-arrow-head")');
  });

  it('serializes concurrent mermaid renders through the module queue', async () => {
    const events: string[] = [];
    let releaseFirst!: () => void;

    mermaidRender
      .mockImplementationOnce(async () => {
        events.push('start-1');
        await new Promise<void>((resolve) => {
          releaseFirst = resolve;
        });
        events.push('end-1');
        return { svg: '<svg data-testid="svg-1" />', bindFunctions: undefined };
      })
      .mockImplementationOnce(async () => {
        events.push('start-2');
        events.push('end-2');
        return { svg: '<svg data-testid="svg-2" />', bindFunctions: undefined };
      });

    render(
      <>
        <ChatMermaidBlock source={'graph TD\nA-->B'} />
        <ChatMermaidBlock source={'graph TD\nC-->D'} />
      </>,
    );

    await waitFor(() => expect(events).toEqual(['start-1']));
    // 第一个渲染未结束前，第二个渲染绝不能并发进入 mermaid.render。
    expect(mermaidRender).toHaveBeenCalledTimes(1);

    releaseFirst();
    await waitFor(() => {
      expect(document.querySelector('[data-testid="svg-1"]')).not.toBeNull();
      expect(document.querySelector('[data-testid="svg-2"]')).not.toBeNull();
    });
    expect(events).toEqual(['start-1', 'end-1', 'start-2', 'end-2']);
  });

  it('recovers after a transient dynamic import failure for mermaid', async () => {
    vi.resetModules();
    let shouldFail = true;
    const isolatedInitialize = vi.fn();
    const isolatedRender = vi.fn(async () => ({
      svg: '<svg data-testid="recovered-mermaid-svg" />',
      bindFunctions: undefined,
    }));

    vi.doMock('mermaid', () => {
      if (shouldFail) {
        shouldFail = false;
        throw new Error('transient mermaid load error');
      }
      return {
        default: {
          initialize: isolatedInitialize,
          render: isolatedRender,
        },
      };
    });

    try {
      const { ChatMermaidBlock: IsolatedMermaidBlock } = await import('./ChatMermaidBlock');
      const first = render(<IsolatedMermaidBlock source={'graph TD\nA-->B'} />);
      await waitFor(() => expect(screen.getByText('图表渲染失败')).toBeInTheDocument());
      first.unmount();

      const second = render(<IsolatedMermaidBlock source={'graph TD\nA-->B'} />);
      await waitFor(() => {
        expect(second.container.querySelector('[data-testid="recovered-mermaid-svg"]')).not.toBeNull();
      });
      expect(isolatedInitialize).toHaveBeenCalledWith(
        expect.objectContaining({ suppressErrorRendering: true }),
      );
      second.unmount();
    } finally {
      vi.doUnmock('mermaid');
      vi.resetModules();
    }
  });

  it('sanitizes dangerous scripts, foreignObject, inline event handlers, and external CSS url/@import from SVG output (T14-06)', async () => {
    mermaidRender.mockResolvedValueOnce({
      svg: [
        '<svg data-testid="sanitized-mermaid-svg" onload="alert(1)">',
        '<style>@import url("https://evil.test/a.css"); .node { fill: url(#safe-grad); background: url("https://evil.test/bg.png"); }</style>',
        '<script>window.__xss = true;</script>',
        '<foreignObject><div xmlns="http://www.w3.org/1999/xhtml">html</div></foreignObject>',
        '<a href="javascript:alert(2)" onclick="alert(3)"><rect id="safe-grad" width="10" height="10" /></a>',
        '</svg>',
      ].join(''),
      bindFunctions: undefined,
    });

    const { container } = render(<ChatMermaidBlock source={'graph TD\nA-->B'} />);

    await waitFor(() => {
      expect(container.querySelector('[data-testid="sanitized-mermaid-svg"]')).not.toBeNull();
    });

    const svgEl = container.querySelector('[data-testid="sanitized-mermaid-svg"]')!;
    expect(svgEl.getAttribute('onload')).toBeNull();
    expect(svgEl.querySelector('script')).toBeNull();
    expect(svgEl.querySelector('foreignObject')).toBeNull();
    const anchor = svgEl.querySelector('a');
    expect(anchor?.getAttribute('href')).toBeNull();
    expect(anchor?.getAttribute('onclick')).toBeNull();
    const styleText = svgEl.querySelector('style')?.textContent ?? '';
    expect(styleText).not.toContain('@import');
    expect(styleText).not.toContain('evil.test');
    expect(styleText).toContain('url(#');
  });

  it('T14-13: keeps zoom modal open and re-renders enlarged SVG cleanly when switching dark/light colorMode', async () => {
    mermaidRender
      .mockResolvedValueOnce({
        svg: '<svg id="mermaid-theme-svg" data-testid="mermaid-light-svg"><rect id="box-1" fill="#ffffff" /></svg>',
        bindFunctions: undefined,
      })
      .mockResolvedValueOnce({
        svg: '<svg id="mermaid-theme-svg" data-testid="mermaid-dark-svg"><rect id="box-1" fill="#1e1c1a" /></svg>',
        bindFunctions: undefined,
      });

    const { container, rerender } = render(<ChatMermaidBlock source={'graph TD\nA-->B'} />);

    await waitFor(() => {
      expect(container.querySelector('[data-testid="mermaid-light-svg"]')).not.toBeNull();
    });

    fireEvent.click(screen.getByRole('button', { name: '放大查看图表' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toBeInTheDocument();
    expect(dialog.querySelector('[data-testid="mermaid-light-svg"]')).not.toBeNull();

    // 切换深色模式：弹窗保持打开不卸载，并重新以深色主题渲染放大 SVG。
    document.documentElement.setAttribute('data-color-mode', 'dark');

    await waitFor(() => {
      expect(mermaidInitialize).toHaveBeenLastCalledWith(
        expect.objectContaining({
          themeVariables: expect.objectContaining({
            background: '#1e1c1a',
            textColor: '#eceae6',
          }),
        }),
      );
      expect(screen.getByRole('dialog').querySelector('[data-testid="mermaid-dark-svg"]')).not.toBeNull();
    });

    const updatedDialog = screen.getByRole('dialog');
    expect(updatedDialog).toBe(dialog);
    expect(updatedDialog.querySelector('[id="aiwb-mermaid-modal-box-1"]')).not.toBeNull();

    // 当图表源码真正变化时，放大弹窗仍应自动关闭。
    mermaidRender.mockResolvedValueOnce({
      svg: '<svg data-testid="mermaid-new-source-svg" />',
      bindFunctions: undefined,
    });
    rerender(<ChatMermaidBlock source={'graph LR\nC-->D'} />);
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(container.querySelector('[data-testid="mermaid-new-source-svg"]')).not.toBeNull();
    });
  });

  it('scopes <style> selectors to SVG root id, strips position:fixed, and drops style tags with < or </style (AI-144)', async () => {
    mermaidRender.mockResolvedValueOnce({
      svg: [
        '<svg id="mermaid-scope-1" data-testid="scoped-svg">',
        '<style>body { color: red; } .node { position: fixed; fill: #fff; } .aiwb-root { display: none; }</style>',
        '<style>.bad { content: "&lt;/style&gt;&lt;img src=x onerror=alert(1)&gt;"; }</style>',
        '<rect class="node" width="10" height="10" />',
        '</svg>',
      ].join(''),
      bindFunctions: undefined,
    });

    const { container } = render(<ChatMermaidBlock source={'graph TD\nA-->B'} />);
    await waitFor(() => {
      expect(container.querySelector('[data-testid="scoped-svg"]')).not.toBeNull();
    });

    const styles = Array.from(container.querySelectorAll('style')).map((el) => el.textContent ?? '');
    expect(styles).toHaveLength(1);
    expect(styles[0]).toContain('#mermaid-scope-1 .node');
    expect(styles[0]).toContain('#mermaid-scope-1 .aiwb-root');
    expect(styles[0]).not.toMatch(/(?:^|[,}\s])body\s*\{/i);
    expect(styles[0]).not.toMatch(/position\s*:\s*fixed/i);
    expect(styles[0]).not.toContain('</style');
    expect(container.querySelector('img')).toBeNull();
  });

  it('converts venn-text-node-fo foreignObject into safe SVG <text> without allowing raw foreignObject (AI-174)', async () => {
    mermaidRender.mockResolvedValueOnce({
      svg: [
        '<svg viewBox="0 0 200 100" data-testid="venn-svg">',
        '<foreignObject class="venn-text-node-fo" x="20" y="10" width="80" height="40"><span class="venn-text-node" style="color: rgb(20, 40, 60);">交集标签<img src=x onerror=alert(1)></span></foreignObject>',
        '<foreignObject class="other-fo"><div xmlns="http://www.w3.org/1999/xhtml">危险节点</div></foreignObject>',
        '</svg>',
      ].join(''),
      bindFunctions: undefined,
    });

    const { container } = render(<ChatMermaidBlock source={'venn-beta\nset A'} />);
    await waitFor(() => {
      expect(container.querySelector('[data-testid="venn-svg"]')).not.toBeNull();
    });

    expect(container.querySelector('foreignObject')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    const fallbackText = container.querySelector('text.venn-text-node-fallback');
    expect(fallbackText).not.toBeNull();
    expect(fallbackText?.textContent).toBe('交集标签');
    expect(fallbackText?.getAttribute('x')).toBe('60');
    expect(fallbackText?.getAttribute('y')).toBe('30');
    expect(container.textContent).not.toContain('危险节点');
  });

  it('shares a single data-color-mode MutationObserver across multiple instances and re-checks hidden ancestor visibility (AI-121, AI-192)', async () => {
    mermaidRender.mockResolvedValue({
      svg: '<svg data-testid="shared-obs-svg"><text>ok</text></svg>',
      bindFunctions: undefined,
    });

    const observeCalls: Node[] = [];
    const OrigMO = window.MutationObserver;
    class TrackingMO extends OrigMO {
      override observe(target: Node, options?: MutationObserverInit) {
        observeCalls.push(target);
        super.observe(target, options);
      }
    }
    window.MutationObserver = TrackingMO;

    try {
      const wrapper = document.createElement('div');
      wrapper.setAttribute('aria-hidden', 'true');
      document.body.appendChild(wrapper);

      const view = render(
        <>
          <ChatMermaidBlock source={'graph TD\nA-->1'} />
          <ChatMermaidBlock source={'graph TD\nA-->2'} />
          <ChatMermaidBlock source={'graph TD\nA-->3'} />
        </>,
        { container: wrapper },
      );

      // 三张图共享一个 documentElement observer
      const docElObservers = observeCalls.filter((node) => node === document.documentElement);
      expect(docElObservers).toHaveLength(1);
      // 初始隐藏态暂缓渲染
      expect(mermaidRender).not.toHaveBeenCalled();

      // 仅移除 aria-hidden 属性（尺寸未变）后自动恢复渲染
      wrapper.removeAttribute('aria-hidden');
      await waitFor(() => {
        expect(mermaidRender).toHaveBeenCalledTimes(3);
      });

      view.unmount();
      wrapper.remove();
    } finally {
      window.MutationObserver = OrigMO;
    }
  });

  it('LM-094 & LM-099: strips external SVG image/paint URLs and shows fallback with manual trigger for oversized source', async () => {
    mermaidRender.mockResolvedValueOnce({
      svg: '<svg id="m1"><image href="https://tracker.example/p.png" /><rect fill="url(https://tracker.example/bg)" width="10" height="10" /><a href="https://example.com"><text>ok</text></a></svg>',
    });
    const { unmount } = render(<ChatMermaidBlock source={'graph TD\nA-->B'} />);
    await waitFor(() => {
      expect(mermaidRender).toHaveBeenCalledTimes(1);
    });
    const canvas = document.querySelector('.aiwb-mermaid__canvas')!;
    expect(canvas.innerHTML).not.toContain('tracker.example');
    expect(canvas.querySelector('a')?.getAttribute('rel')).toBe('noopener noreferrer');
    unmount();

    mermaidRender.mockClear();
    const oversizedSource = `graph TD\n${Array.from({ length: 505 }, (_, i) => `A${i}-->B${i}`).join('\n')}`;
    render(<ChatMermaidBlock source={oversizedSource} />);
    expect(screen.getByTestId('ai-chat-mermaid-oversized')).toBeInTheDocument();
    expect(mermaidRender).not.toHaveBeenCalled();

    mermaidRender.mockResolvedValueOnce({ svg: '<svg id="m2"><rect width="4" height="4" /></svg>' });
    fireEvent.click(screen.getByRole('button', { name: '仍然渲染' }));
    await waitFor(() => {
      expect(mermaidRender).toHaveBeenCalledTimes(1);
    });
  });

  it('strips SVG desc/math HTML integration points, image-set(), escaped paint URLs, spaced !important fixed, and sibling scope escape', async () => {
    mermaidRender.mockResolvedValueOnce({
      svg: [
        '<svg id="m3">',
        '<style>#m3 + div { color: red; } .node { position: fixed ! important; cursor: image-set("https://tracker.example/c.png" 1x), auto; }</style>',
        '<desc><img src="https://tracker.example/p.png" srcset="https://tracker.example/p2.png 1x" /></desc>',
        '<rect filter="u\\72 l(https://tracker.example/f.svg#x)" width="10" height="10" />',
        '</svg>',
      ].join(''),
    });
    render(<ChatMermaidBlock source={'graph TD\nA-->C'} />);
    await waitFor(() => {
      expect(mermaidRender).toHaveBeenCalledTimes(1);
    });
    const canvas = document.querySelector('.aiwb-mermaid__canvas')!;
    expect(canvas.innerHTML).not.toContain('tracker.example');
    expect(canvas.querySelector('desc')).toBeNull();
    expect(canvas.querySelector('img')).toBeNull();
    const styleText = canvas.querySelector('style')?.textContent ?? '';
    expect(styleText).not.toMatch(/position\s*:\s*fixed/i);
    expect(styleText).not.toMatch(/image-set/i);
    expect(styleText).not.toMatch(/#m3\s*\+/);
  });

  it('drops CSS Nesting scope escapes (& + div / body:has(&)) and leading sibling combinators (+ div / ~ *) while keeping safe declarations', async () => {
    mermaidRender.mockResolvedValueOnce({
      svg: [
        '<svg id="m4">',
        '<style>',
        '#m4 { fill: #222; & + div { display: none; } body:has(&) { opacity: 0; } stroke: #333; }',
        '+ div { display: none; }',
        '~ * { visibility: hidden; }',
        '.safe-label { fill: #444; }',
        '</style>',
        '<rect class="safe-label" width="10" height="10" />',
        '</svg>',
      ].join(''),
    });
    render(<ChatMermaidBlock source={'graph TD\nA-->D'} />);
    await waitFor(() => {
      expect(mermaidRender).toHaveBeenCalledTimes(1);
    });
    const styleText = document.querySelector('.aiwb-mermaid__canvas style')?.textContent ?? '';
    expect(styleText).toContain('fill: #222');
    expect(styleText).toContain('stroke: #333');
    expect(styleText).toContain('#m4 .safe-label');
    expect(styleText).not.toContain('& + div');
    expect(styleText).not.toContain('body:has(&)');
    expect(styleText).not.toMatch(/#m4\s*[+~]/);
    expect(styleText).not.toContain('display: none');
    expect(styleText).not.toContain('visibility: hidden');
  });

  it('strips CSS comments and backslash-escaped comment/root/combinator bypasses before scoping selectors', async () => {
    mermaidRender.mockResolvedValueOnce({
      svg: [
        '<svg id="m5">',
        '<style>',
        '/*x*/ + div { display: none; }',
        '/*x*/ ~ body { opacity: 0; }',
        '/*x*/ body { background: red; }',
        '\\2f\\2a x\\2a\\2f + div { filter: url(#a); visibility: hidden; }',
        '\\62 ody { color: purple; }',
        '.node-ok { fill: #123456; }',
        '</style>',
        '<rect class="node-ok" width="10" height="10" />',
        '</svg>',
      ].join(''),
    });
    render(<ChatMermaidBlock source={'graph TD\nA-->E'} />);
    await waitFor(() => {
      expect(mermaidRender).toHaveBeenCalledTimes(1);
    });
    const styleText = document.querySelector('.aiwb-mermaid__canvas style')?.textContent ?? '';
    expect(styleText).toContain('#m5 .node-ok');
    expect(styleText).toContain('fill: #123456');
    expect(styleText).not.toContain('display: none');
    expect(styleText).not.toContain('opacity: 0');
    expect(styleText).not.toContain('background: red');
    expect(styleText).not.toContain('visibility: hidden');
    expect(styleText).not.toContain('color: purple');
    expect(styleText).not.toMatch(/#m5\s*[+~]/);
  });

  it('AI-UX-003: zooms modal SVG via real width/height dimensions instead of CSS transform scale', async () => {
    mermaidRender.mockResolvedValueOnce({
      svg: '<svg id="mermaid-zoom-1" viewBox="0 0 600 120" width="600" height="120" data-testid="zoom-svg"><rect width="600" height="120" /></svg>',
      bindFunctions: undefined,
    });

    const { container } = render(<ChatMermaidBlock source={'graph LR\nA-->B-->C-->D'} />);
    await waitFor(() => {
      expect(container.querySelector('[data-testid="zoom-svg"]')).not.toBeNull();
    });

    fireEvent.click(screen.getByRole('button', { name: '放大查看图表' }));
    const dialog = screen.getByRole('dialog');
    const canvas = dialog.querySelector('.aiwb-mermaid__modal-canvas') as HTMLElement;
    const modalSvg = canvas.querySelector('svg') as SVGElement;

    expect(canvas.style.transform).toBe('');
    expect(canvas.getAttribute('data-zoom-percent')).toBe('100');

    const zoomInBtn = screen.getByRole('button', { name: '放大图表' });
    // 100% -> 125% -> 150% -> 175% -> 200%
    fireEvent.click(zoomInBtn);
    fireEvent.click(zoomInBtn);
    fireEvent.click(zoomInBtn);
    fireEvent.click(zoomInBtn);

    expect(canvas.getAttribute('data-zoom-percent')).toBe('200');
    expect(canvas.style.transform).toBe('');
    expect(modalSvg.style.width).toBe('1200px');
    expect(modalSvg.style.height).toBe('240px');
    expect(modalSvg.style.maxWidth).toBe('none');

    fireEvent.click(screen.getByRole('button', { name: '重置缩放' }));
    expect(canvas.getAttribute('data-zoom-percent')).toBe('100');
    expect(modalSvg.style.width).toBe('');
    expect(modalSvg.style.height).toBe('');
  });

  it('AI-UX-003: reads runtime CSS variables and re-initializes mermaid when data-theme changes', async () => {
    document.documentElement.setAttribute('data-theme', 'sunrise');
    document.documentElement.style.setProperty('--lm-paper-accent', '#d98b16');
    document.documentElement.style.setProperty('--lm-paper-accent-soft', 'rgba(217, 139, 22, 0.13)');
    document.documentElement.style.setProperty('--lm-paper-accent-line', 'rgba(217, 139, 22, 0.46)');

    try {
      const { container } = render(<ChatMermaidBlock source={'graph TD\nA-->B'} />);
      await waitFor(() => {
        expect(container.querySelector('[data-testid="mock-mermaid-svg"]')).not.toBeNull();
      });

      expect(mermaidInitialize).toHaveBeenLastCalledWith(
        expect.objectContaining({
          themeVariables: expect.objectContaining({
            activeTaskBorderColor: '#d98b16',
            doneTaskBkgColor: 'rgba(217, 139, 22, 0.13)',
            clusterBorder: 'rgba(217, 139, 22, 0.46)',
          }),
        }),
      );

      document.documentElement.setAttribute('data-theme', 'sky');
      document.documentElement.style.setProperty('--lm-paper-accent', '#1e6fb8');
      await waitFor(() => {
        expect(mermaidInitialize).toHaveBeenLastCalledWith(
          expect.objectContaining({
            themeVariables: expect.objectContaining({
              activeTaskBorderColor: '#1e6fb8',
            }),
          }),
        );
      });
    } finally {
      document.documentElement.removeAttribute('data-theme');
      document.documentElement.style.removeProperty('--lm-paper-accent');
      document.documentElement.style.removeProperty('--lm-paper-accent-soft');
      document.documentElement.style.removeProperty('--lm-paper-accent-line');
    }
  });
});
