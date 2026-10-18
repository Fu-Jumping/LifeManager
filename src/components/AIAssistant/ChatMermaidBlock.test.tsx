import { render, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// jsdom 无法承载真实 mermaid（依赖布局测量与字体度量），统一 mock；
// render 结果形状对齐 mermaid.render 的 RenderResult（{ svg, bindFunctions }）。
const mermaidInitialize = vi.hoisted(() => vi.fn());
const mermaidRender = vi.hoisted(() => vi.fn());

vi.mock('mermaid', () => ({
  default: {
    initialize: mermaidInitialize,
    render: mermaidRender,
  },
}));

import { ChatMermaidBlock } from './ChatMermaidBlock';

const MOCK_SVG = '<svg data-testid="mock-mermaid-svg" />';

describe('ChatMermaidBlock', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mermaidRender.mockResolvedValue({ svg: MOCK_SVG, bindFunctions: undefined });
  });

  it('initializes mermaid once with the strict greenhouse config and renders svg', async () => {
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
    expect(getByText('Diagram syntax contains errors')).toBeTruthy();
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
});
