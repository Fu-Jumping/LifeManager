import '@testing-library/jest-dom';
import { render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatMermaidBlock } from './ChatMermaidBlock';

const initializeMock = vi.fn();
const renderMock = vi.fn();

vi.mock('mermaid', () => ({
  default: {
    initialize: (...args: unknown[]) => initializeMock(...args),
    render: (...args: unknown[]) => renderMock(...args),
  },
}));

describe('ChatMermaidBlock (MD-28 & MD-29)', () => {
  beforeEach(() => {
    initializeMock.mockReset();
    renderMock.mockReset();
  });

  it('passes htmlLabels: false so Mermaid v12 emits SVG <text> labels and sanitizer strictly strips <foreignObject>', async () => {
    renderMock.mockResolvedValueOnce({
      svg: [
        '<svg viewBox="0 0 200 100" xmlns="http://www.w3.org/2000/svg">',
        '<g><rect x="0" y="0" width="100" height="40" /><text x="50" y="25">开始节点</text></g>',
        '<foreignObject x="0" y="0" width="50" height="50"><div>危险注入</div></foreignObject>',
        '</svg>',
      ].join(''),
    });

    const { container } = render(
      <ChatMermaidBlock source={'flowchart TD\nA[开始节点] --> B[结束]'} closed />,
    );

    await waitFor(() => {
      expect(container.querySelector('svg')).toBeInTheDocument();
    });

    expect(initializeMock).toHaveBeenCalled();
    const cfg = initializeMock.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(cfg.htmlLabels).toBe(false);
    expect((cfg.flowchart as Record<string, unknown> | undefined)?.htmlLabels).toBe(false);
    expect((cfg.class as Record<string, unknown> | undefined)?.htmlLabels).toBe(false);

    // SVG <text> label survives while <foreignObject> is strictly dropped
    expect(container.querySelector('svg text')?.textContent).toBe('开始节点');
    expect(container.querySelector('foreignObject')).toBeNull();
    expect(container.textContent).not.toContain('危险注入');
  });

  it('configures darkMode theme variables when rendered in dark color mode', async () => {
    document.documentElement.setAttribute('data-color-mode', 'dark');
    renderMock.mockResolvedValueOnce({
      svg: '<svg viewBox="0 0 100 50"><text x="10" y="25">暗色节点</text></svg>',
    });

    try {
      const { container } = render(
        <ChatMermaidBlock source={'sequenceDiagram\nA->>B: Hi'} closed />,
      );
      await waitFor(() => {
        expect(container.querySelector('svg text')?.textContent).toBe('暗色节点');
      });
      const cfg = initializeMock.mock.calls[0]?.[0] as Record<string, unknown>;
      const themeVars = cfg.themeVariables as Record<string, unknown> | undefined;
      expect(themeVars?.darkMode).toBe(true);
      expect(themeVars?.noteBkgColor).toBeTruthy();
      expect(themeVars?.altSectionBkgColor).toBeTruthy();
    } finally {
      document.documentElement.removeAttribute('data-color-mode');
    }
  });
});
