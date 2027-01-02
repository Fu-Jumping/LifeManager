import { act, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatShell } from './ChatShell';

const nodeFs = (
  process as unknown as {
    getBuiltinModule: (moduleName: 'fs') => {
      readFileSync: (path: string, encoding: 'utf8') => string;
    };
  }
).getBuiltinModule('fs');
const aiAssistantCss = nodeFs.readFileSync('src/pages/AIAssistant/index.css', 'utf8');
const clarificationDockCss = nodeFs.readFileSync(
  'src/components/AIAssistant/aiAssistantClarificationDock.css',
  'utf8',
);
import {
  AI_CHAT_INSPECTOR_WIDTH_STORAGE_KEY,
  AI_CHAT_SIDEBAR_WIDTH_STORAGE_KEY,
  LEFT_SIDEBAR_DEFAULT_WIDTH,
  LEFT_SIDEBAR_MAX_WIDTH,
  LEFT_SIDEBAR_MIN_WIDTH,
  RIGHT_INSPECTOR_DEFAULT_WIDTH,
  RIGHT_INSPECTOR_MAX_WIDTH,
  RIGHT_INSPECTOR_MIN_WIDTH,
} from './workbenchPaneResize';

const dispatchWindowPointer = (type: string, clientX: number) => {
  const event = new Event(type) as Event & { clientX: number };
  event.clientX = clientX;
  window.dispatchEvent(event);
};

describe('ChatShell', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('renders replaceable shell slots', () => {
    render(
      <ChatShell
        header={<div>Header Slot</div>}
        stream={<div>Stream Slot</div>}
        inspector={<div>Inspector Slot</div>}
        composer={<div>Composer Slot</div>}
        inspectorOpen
      />,
    );

    expect(screen.getByText('Header Slot')).toBeInTheDocument();
    expect(screen.getByText('Stream Slot')).toBeInTheDocument();
    expect(screen.getByText('Inspector Slot')).toBeInTheDocument();
    expect(screen.getByText('Composer Slot')).toBeInTheDocument();
  });

  it('exposes stable workbench landmarks for future renderer replacement', () => {
    render(
      <ChatShell
        header={<div>Header Slot</div>}
        stream={<div>Stream Slot</div>}
        inspector={<div>Inspector Slot</div>}
        composer={<div>Composer Slot</div>}
        inspectorOpen
      />,
    );

    expect(screen.getByRole('region', { name: 'AI 对话工作台' })).toBeInTheDocument();
    expect(screen.getByRole('main', { name: '对话流' })).toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: '详情栏' })).toBeInTheDocument();
    expect(screen.getByRole('contentinfo', { name: '输入区' })).toBeInTheDocument();
  });

  it('keeps the inspector rail mounted when the detail panel is closed', () => {
    render(
      <ChatShell
        header={<div>Header</div>}
        stream={<div>Persistent Message</div>}
        inspector={<div>Inspector</div>}
        composer={<div>Composer</div>}
        inspectorOpen={false}
      />,
    );

    // 面板关闭只是隐藏详情区，详情栏地标与对话流必须保持挂载。
    const inspector = screen.getByRole('complementary', { name: '详情栏' });
    expect(inspector).toHaveAttribute('data-open', 'false');
    expect(screen.getByText('Persistent Message')).toBeInTheDocument();
  });

  it('shows floating back-to-bottom pill only when scrolled up and resets nearBottom on session switch or new user message', () => {
    const { rerender } = render(
      <ChatShell
        header={<div>Header</div>}
        stream={<div>Stream</div>}
        inspector={<div>Inspector</div>}
        composer={<div>Composer</div>}
        inspectorOpen
        sessionKey="session-1"
        latestUserMessageId="u-1"
        scrollSignal="1:busy:1"
      />,
    );

    expect(screen.queryByRole('button', { name: '回到底部' })).toBeNull();
    expect(document.querySelector('.aiwb-jump')).toBeNull();

    const stream = screen.getByTestId('ai-chat-stream');
    Object.defineProperty(stream, 'scrollHeight', { configurable: true, value: 1200 });
    Object.defineProperty(stream, 'clientHeight', { configurable: true, value: 400 });
    Object.defineProperty(stream, 'scrollTop', { configurable: true, writable: true, value: 100 });

    fireEvent.scroll(stream);
    const backBtn = screen.getByRole('button', { name: '回到底部' });
    expect(backBtn).toBeInTheDocument();
    expect(backBtn.textContent).toBe('');
    expect(backBtn.closest('.aiwb-stream-wrap')).not.toBeNull();

    fireEvent.click(backBtn);
    expect(screen.queryByRole('button', { name: '回到底部' })).toBeNull();
    expect(stream.scrollTop).toBe(1200);

    // 再次上滑后切换会话，浮标自动隐藏并重置贴底
    stream.scrollTop = 50;
    fireEvent.scroll(stream);
    expect(screen.getByRole('button', { name: '回到底部' })).toBeInTheDocument();

    rerender(
      <ChatShell
        header={<div>Header</div>}
        stream={<div>Stream</div>}
        inspector={<div>Inspector</div>}
        composer={<div>Composer</div>}
        inspectorOpen
        sessionKey="session-2"
        latestUserMessageId="u-2"
        scrollSignal="1:idle:0"
      />,
    );
    expect(screen.queryByRole('button', { name: '回到底部' })).toBeNull();
  });

  it('renders three-pane sidebar/notices slots and triggers double-click maximize only on empty topbar space', () => {
    const onHeaderDoubleClick = vi.fn();
    render(
      <ChatShell
        header={(
          <div>
            <button type="button">顶栏按钮</button>
          </div>
        )}
        sidebar={<aside>Sidebar Slot</aside>}
        notices={<div>Notice Slot</div>}
        stream={<div>Stream</div>}
        inspector={<div>Inspector</div>}
        composer={<div>Composer</div>}
        inspectorOpen
        onHeaderDoubleClick={onHeaderDoubleClick}
      />,
    );

    expect(screen.getByText('Sidebar Slot')).toBeInTheDocument();
    expect(screen.getByText('Notice Slot')).toBeInTheDocument();

    const topbar = screen.getByTestId('ai-chat-topbar');
    fireEvent.doubleClick(screen.getByRole('button', { name: '顶栏按钮' }));
    expect(onHeaderDoubleClick).not.toHaveBeenCalled();

    fireEvent.doubleClick(topbar);
    expect(onHeaderDoubleClick).toHaveBeenCalledTimes(1);
  });

  it('supports bounded drag resizing, double-click reset, keyboard resize, and visibility toggling for both resizers', () => {
    const { rerender } = render(
      <ChatShell
        header={<div>Header</div>}
        sidebar={<aside>Sidebar Slot</aside>}
        sidebarOpen
        stream={<div>Stream</div>}
        inspector={<div>Inspector</div>}
        composer={<div>Composer</div>}
        inspectorOpen
      />,
    );

    const leftResizer = screen.getByTestId('ai-sidebar-resizer');
    const rightResizer = screen.getByTestId('ai-inspector-resizer');
    const body = leftResizer.parentElement as HTMLElement;

    expect(leftResizer).toHaveAttribute('data-visible', 'true');
    expect(rightResizer).toHaveAttribute('data-visible', 'true');
    expect(leftResizer).toHaveAttribute('aria-valuenow', String(LEFT_SIDEBAR_DEFAULT_WIDTH));
    expect(rightResizer).toHaveAttribute('aria-valuenow', String(RIGHT_INSPECTOR_DEFAULT_WIDTH));

    // 左栏向左/向右拖拽受限于 [200, 360]
    fireEvent.pointerDown(leftResizer, { clientX: 248, button: 0 });
    act(() => {
      dispatchWindowPointer('pointermove', 600);
      dispatchWindowPointer('pointerup', 600);
    });
    expect(leftResizer).toHaveAttribute('aria-valuenow', String(LEFT_SIDEBAR_MAX_WIDTH));
    expect(body.style.getPropertyValue('--aiwb-sidebar-width')).toBe(`${LEFT_SIDEBAR_MAX_WIDTH}px`);
    expect(window.localStorage.getItem(AI_CHAT_SIDEBAR_WIDTH_STORAGE_KEY)).toBe(String(LEFT_SIDEBAR_MAX_WIDTH));

    fireEvent.pointerDown(leftResizer, { clientX: 360, button: 0 });
    act(() => {
      dispatchWindowPointer('pointermove', 0);
      dispatchWindowPointer('pointerup', 0);
    });
    expect(leftResizer).toHaveAttribute('aria-valuenow', String(LEFT_SIDEBAR_MIN_WIDTH));

    // 双击左分隔条恢复默认宽度
    fireEvent.doubleClick(leftResizer);
    expect(leftResizer).toHaveAttribute('aria-valuenow', String(LEFT_SIDEBAR_DEFAULT_WIDTH));
    expect(window.localStorage.getItem(AI_CHAT_SIDEBAR_WIDTH_STORAGE_KEY)).toBe(String(LEFT_SIDEBAR_DEFAULT_WIDTH));

    // 右栏向左拖拽增大、向内极限受限于 [280, 520]
    fireEvent.pointerDown(rightResizer, { clientX: 900, button: 0 });
    act(() => {
      dispatchWindowPointer('pointermove', 600);
      dispatchWindowPointer('pointerup', 600);
    });
    expect(rightResizer).toHaveAttribute('aria-valuenow', String(RIGHT_INSPECTOR_MAX_WIDTH));
    expect(body.style.getPropertyValue('--aiwb-inspector-width')).toBe(`${RIGHT_INSPECTOR_MAX_WIDTH}px`);
    expect(window.localStorage.getItem(AI_CHAT_INSPECTOR_WIDTH_STORAGE_KEY)).toBe(String(RIGHT_INSPECTOR_MAX_WIDTH));

    fireEvent.pointerDown(rightResizer, { clientX: 900, button: 0 });
    act(() => {
      dispatchWindowPointer('pointermove', 1300);
      dispatchWindowPointer('pointerup', 1300);
    });
    expect(rightResizer).toHaveAttribute('aria-valuenow', String(RIGHT_INSPECTOR_MIN_WIDTH));

    // 键盘左右微调 + 双击复位
    fireEvent.keyDown(rightResizer, { key: 'ArrowLeft' });
    expect(rightResizer).toHaveAttribute('aria-valuenow', String(RIGHT_INSPECTOR_MIN_WIDTH + 16));
    fireEvent.doubleClick(rightResizer);
    expect(rightResizer).toHaveAttribute('aria-valuenow', String(RIGHT_INSPECTOR_DEFAULT_WIDTH));

    // 折叠两侧时同步隐藏分隔条交互状态
    rerender(
      <ChatShell
        header={<div>Header</div>}
        sidebar={<aside>Sidebar Slot</aside>}
        sidebarOpen={false}
        stream={<div>Stream</div>}
        inspector={<div>Inspector</div>}
        composer={<div>Composer</div>}
        inspectorOpen={false}
      />,
    );
    expect(leftResizer).toHaveAttribute('data-visible', 'false');
    expect(rightResizer).toHaveAttribute('data-visible', 'false');
  });

  it('does not render a right-edge win-controls inset in either workbench or drawer mode under L-shell', () => {
    const { rerender } = render(
      <ChatShell
        header={<div>Header</div>}
        stream={<div>Stream</div>}
        inspector={<div>Inspector</div>}
        composer={<div>Composer</div>}
        inspectorOpen
      />,
    );

    expect(screen.queryByTestId('ai-chat-topbar-win-inset')).toBeNull();

    rerender(
      <ChatShell
        header={<div>Header</div>}
        stream={<div>Stream</div>}
        inspector={<div>Inspector</div>}
        composer={<div>Composer</div>}
        inspectorOpen
        surfaceMode="drawer"
      />,
    );

    expect(screen.queryByTestId('ai-chat-topbar-win-inset')).toBeNull();
  });
});

describe('ChatShell clarificationDock 插槽（输入框上方提问卡片）', () => {
  const renderWithDock = (overrides: Record<string, unknown> = {}) => render(
    <ChatShell
      header={<div>Header</div>}
      stream={<div>Stream</div>}
      inspector={<div>Inspector</div>}
      composer={<div>Composer Slot</div>}
      clarificationDock={<div>Dock Slot</div>}
      inspectorOpen
      {...overrides}
    />,
  );

  const getFooterChildrenText = () => {
    const footer = screen.getByRole('contentinfo', { name: '输入区' });
    return Array.from(footer.children).map((node) => node.textContent);
  };

  it('renders the dock slot before the composer in the non-empty branch', () => {
    renderWithDock();

    const footer = screen.getByRole('contentinfo', { name: '输入区' });
    expect(within(footer).getByText('Dock Slot')).toBeInTheDocument();
    // dock 渲染在 composer 之前（输入框上方）。
    expect(getFooterChildrenText()).toEqual(['Dock Slot', 'Composer Slot']);
  });

  it('renders the dock slot before the composer in the startup branch', () => {
    renderWithDock({ isEmpty: true, startup: <div>Startup</div> });

    // 启动态分支同样渲染 dock 插槽，且位于 composer 之前。
    expect(screen.getByText('Startup')).toBeInTheDocument();
    expect(getFooterChildrenText()).toEqual(['Dock Slot', 'Composer Slot']);
  });

  it('leaves no empty dock wrapper DOM when the slot is absent', () => {
    renderWithDock({ clarificationDock: undefined });

    // 不传插槽时不留任何空壳 DOM：footer 内只有 composer。
    expect(getFooterChildrenText()).toEqual(['Composer Slot']);
  });

  it('keeps the send button reachable when both side panes are open in a 960px narrow window', () => {
    const originalWidth = window.innerWidth;
    window.innerWidth = 960;
    const onSend = vi.fn();

    render(
      <ChatShell
        header={<div>Header</div>}
        sidebar={<div data-testid="narrow-sidebar">侧栏</div>}
        sidebarOpen
        stream={<div>Stream</div>}
        inspector={<div data-testid="narrow-inspector">详情</div>}
        inspectorOpen
        composer={(
          <div className="aiwb-composer">
            <div className="aiwb-composer__pills">
              <div className="aiwb-composer__pills-left">
                <button type="button" className="aiwb-chip-toggle">模型</button>
              </div>
              <div className="aiwb-composer__pills-right">
                <button type="button" className="aiwb-send" aria-label="发送" onClick={onSend}>
                  发送
                </button>
              </div>
            </div>
          </div>
        )}
      />,
    );

    expect(screen.getByTestId('narrow-sidebar')).toBeInTheDocument();
    expect(screen.getByTestId('narrow-inspector')).toBeInTheDocument();

    const sendButton = screen.getByRole('button', { name: '发送' });
    expect(sendButton).toBeVisible();
    fireEvent.click(sendButton);
    expect(onSend).toHaveBeenCalledTimes(1);

    // 布局合同：主栏最小宽度 + 容器查询 + 单行工具栏 + 760px 窄窗浮层收口，共同防止发送钮被右栏挤挡且非全屏窗口不误弹遮罩抽屉。
    expect(aiAssistantCss).toMatch(
      /\.aiwb-workspace__main\s*\{[^}]*min-width:\s*min\(340px,\s*40vw\)[^}]*container-type:\s*inline-size/s,
    );
    expect(aiAssistantCss).toMatch(
      /@container\s*\(max-width:\s*560px\)[\s\S]*\.aiwb-startup__cards\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/s,
    );
    expect(aiAssistantCss).toMatch(
      /\.aiwb-composer__pills\s*\{[^}]*flex-wrap:\s*nowrap/s,
    );
    expect(aiAssistantCss).toMatch(
      /\.aiwb-workspace\[data-overlay-mode="both"\]\s*\.aiwb-panel\[data-open="true"\],\s*\n\s*\.aiwb-workspace\[data-overlay-mode="both"\]\s*\.aiwb-panel__inner\s*\{[^}]*width:\s*min\(400px,\s*calc\(100cqi - 48px\)\)/,
    );
    expect(aiAssistantCss).toMatch(/\.aiwb-send\s*\{[^}]*flex:\s*none/s);

    window.innerWidth = originalWidth;
  });

  it('keeps sidebar inline without overlay backdrop at 1090px non-fullscreen width', () => {
    const originalMatchMedia = window.matchMedia;
    const matchMediaSpy = vi.fn((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    window.matchMedia = matchMediaSpy as unknown as typeof window.matchMedia;

    try {
      render(
        <ChatShell
          header={<div>Header</div>}
          sidebar={<div data-testid="inline-sidebar">Sidebar</div>}
          sidebarOpen
          onCloseSidebar={vi.fn()}
          stream={<div>Stream</div>}
          inspector={<div>Inspector</div>}
          composer={<div>Composer</div>}
          inspectorOpen={false}
        />,
      );

      expect(matchMediaSpy).toHaveBeenCalledWith('(max-width: 900px)');
      expect(screen.getByTestId('inline-sidebar')).toBeInTheDocument();
      expect(screen.getByTestId('ai-sidebar-resizer')).toHaveAttribute('data-visible', 'true');
      expect(aiAssistantCss).toMatch(/\.aiwb-pane-backdrop\s*\{[^}]*display:\s*none;/s);
      expect(aiAssistantCss).not.toContain('@media (max-width: 1160px)');
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it('toggles bottom-edge feathering data-fade-bottom when scrolled up and keeps CSS mask contract', () => {
    render(
      <ChatShell
        header={<div>Header</div>}
        stream={<div>Stream Content</div>}
        inspector={<div>Inspector</div>}
        composer={<div>Composer</div>}
        inspectorOpen={false}
        sessionKey="session-fade"
      />,
    );

    const stream = screen.getByTestId('ai-chat-stream');
    expect(stream).not.toHaveAttribute('data-fade-bottom');

    Object.defineProperty(stream, 'scrollHeight', { configurable: true, value: 1200 });
    Object.defineProperty(stream, 'clientHeight', { configurable: true, value: 400 });
    Object.defineProperty(stream, 'scrollTop', { configurable: true, writable: true, value: 300 });

    fireEvent.scroll(stream);
    expect(stream).toHaveAttribute('data-fade-bottom', 'true');

    // 滚回最底部时羽化关闭，保持最新消息与卡片清晰锐利
    stream.scrollTop = 800;
    fireEvent.scroll(stream);
    expect(stream).not.toHaveAttribute('data-fade-bottom');

    expect(aiAssistantCss).toMatch(/\.aiwb-stream-wrap\s*\{[^}]*timeline-scope:\s*--aiwb-stream-scroll;/s);
    expect(aiAssistantCss).toMatch(/\.aiwb-stream\s*\{[^}]*scroll-timeline:\s*--aiwb-stream-scroll block;/s);
    expect(aiAssistantCss).toMatch(/\.aiwb-stream-wrap::before,[\s\S]*?\.aiwb-stream-wrap::after\s*\{/);
    expect(aiAssistantCss).toMatch(/animation-range:\s*calc\(100%\s*-\s*36px\)\s*100%;/);
    expect(aiAssistantCss).toMatch(/\.aiwb-scroll-bottom-slot\s*\{[^}]*position:\s*absolute;[^}]*justify-content:\s*center;/s);
  });

  it('toggles top-edge feathering data-fade-top and immediately unlocks auto-scroll on upward wheel during streaming', () => {
    const { rerender } = render(
      <ChatShell
        header={<div>Header</div>}
        stream={<div>Streaming Content</div>}
        inspector={<div>Inspector</div>}
        composer={<div>Composer</div>}
        inspectorOpen={false}
        sessionKey="session-wheel-lock"
        scrollSignal="1:busy:1"
      />,
    );

    const stream = screen.getByTestId('ai-chat-stream');
    Object.defineProperty(stream, 'scrollHeight', { configurable: true, value: 1200 });
    Object.defineProperty(stream, 'clientHeight', { configurable: true, value: 400 });
    Object.defineProperty(stream, 'scrollTop', { configurable: true, writable: true, value: 780 });

    fireEvent.scroll(stream);
    expect(stream).toHaveAttribute('data-fade-top', 'true');
    expect(screen.queryByRole('button', { name: '回到底部' })).toBeNull();

    // 用户即使距离底部不足 120px，只要向上拨动滚轮（deltaY < 0）就立刻解除自动贴底
    fireEvent.wheel(stream, { deltaY: -40 });
    stream.scrollTop = 740;
    fireEvent.scroll(stream);
    expect(screen.getByRole('button', { name: '回到底部' })).toBeInTheDocument();

    // 后续流式更新不得强制拉回底部
    rerender(
      <ChatShell
        header={<div>Header</div>}
        stream={<div>Streaming Content More</div>}
        inspector={<div>Inspector</div>}
        composer={<div>Composer</div>}
        inspectorOpen={false}
        sessionKey="session-wheel-lock"
        scrollSignal="1:busy:2"
      />,
    );
    expect(stream.scrollTop).toBe(740);

    // 滚回顶部后上边缘羽化关闭
    stream.scrollTop = 0;
    fireEvent.scroll(stream);
    expect(stream).not.toHaveAttribute('data-fade-top');
  });
});

describe('ChatShell 边界与极限加固（防抢滚动 / 内层滚动 / ResizeObserver / 窄窗动态钳制 / 统一遮罩）', () => {
  it('prevents trackpad scroll-fight near bottom and only re-arms on downward scroll', () => {
    const rafQueue: FrameRequestCallback[] = [];
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    const cafSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

    try {
      const { rerender } = render(
        <ChatShell
          header={<div>Header</div>}
          stream={<div>Streaming Content</div>}
          inspector={<div>Inspector</div>}
          composer={<div>Composer</div>}
          inspectorOpen={false}
          sessionKey="session-trackpad"
          scrollSignal="1:busy:1"
        />,
      );

      const stream = screen.getByTestId('ai-chat-stream');
      Object.defineProperty(stream, 'scrollHeight', { configurable: true, value: 1200 });
      Object.defineProperty(stream, 'clientHeight', { configurable: true, value: 400 });
      Object.defineProperty(stream, 'scrollTop', { configurable: true, writable: true, value: 800 });
      fireEvent.scroll(stream);

      // 触控板微弱上滚（仅离底 10px <= REARM_BOTTOM_THRESHOLD 24px）不得在随后的 scroll 中被重新拉回底部。
      fireEvent.wheel(stream, { deltaY: -10 });
      stream.scrollTop = 790;
      fireEvent.scroll(stream);
      expect(screen.getByRole('button', { name: '回到底部' })).toBeInTheDocument();

      rerender(
        <ChatShell
          header={<div>Header</div>}
          stream={<div>Streaming Content Updated</div>}
          inspector={<div>Inspector</div>}
          composer={<div>Composer</div>}
          inspectorOpen={false}
          sessionKey="session-trackpad"
          scrollSignal="1:busy:2"
        />,
      );
      while (rafQueue.length > 0) {
        const cb = rafQueue.shift();
        cb?.(performance.now());
      }
      expect(stream.scrollTop).toBe(790);
      expect(screen.getByRole('button', { name: '回到底部' })).toBeInTheDocument();

      // 用户主动向下滚回距底 <= 24px 才重新启用贴底跟随并隐藏浮标。
      stream.scrollTop = 796;
      fireEvent.scroll(stream);
      expect(screen.queryByRole('button', { name: '回到底部' })).toBeNull();
    } finally {
      rafSpy.mockRestore();
      cafSpy.mockRestore();
    }
  });

  it('ignores upward wheel on short non-scrollable threads and scrollable inner code blocks', () => {
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(performance.now());
      return 1;
    });

    try {
      const { rerender } = render(
        <ChatShell
          header={<div>Header</div>}
          stream={(
            <div className="aiwb-thread">
              <pre data-testid="inner-code-scroller">code</pre>
            </div>
          )}
          inspector={<div>Inspector</div>}
          composer={<div>Composer</div>}
          inspectorOpen={false}
          sessionKey="session-inner-wheel"
          scrollSignal="1:busy:1"
        />,
      );

      const stream = screen.getByTestId('ai-chat-stream');
      let streamScrollHeight = 300;
      Object.defineProperty(stream, 'scrollHeight', {
        configurable: true,
        get: () => streamScrollHeight,
      });
      Object.defineProperty(stream, 'clientHeight', { configurable: true, value: 400 });
      Object.defineProperty(stream, 'scrollTop', { configurable: true, writable: true, value: 0 });

      // 1) 短对话不可滚动时向上滚轮不应破坏后续溢出时的自动贴底。
      fireEvent.wheel(stream, { deltaY: -30 });
      expect(screen.queryByRole('button', { name: '回到底部' })).toBeNull();

      streamScrollHeight = 1200;
      rerender(
        <ChatShell
          header={<div>Header</div>}
          stream={(
            <div className="aiwb-thread">
              <pre data-testid="inner-code-scroller">code grown</pre>
            </div>
          )}
          inspector={<div>Inspector</div>}
          composer={<div>Composer</div>}
          inspectorOpen={false}
          sessionKey="session-inner-wheel"
          scrollSignal="1:busy:2"
        />,
      );
      expect(stream.scrollTop).toBe(1200);

      // 2) 在可向上滚动的内层代码块上拨动向上滚轮，不得解除外层主对话流贴底。
      const innerPre = screen.getByTestId('inner-code-scroller');
      Object.defineProperty(innerPre, 'scrollHeight', { configurable: true, value: 600 });
      Object.defineProperty(innerPre, 'clientHeight', { configurable: true, value: 200 });
      Object.defineProperty(innerPre, 'scrollTop', { configurable: true, writable: true, value: 120 });

      fireEvent.wheel(innerPre, { deltaY: -40 });
      expect(screen.queryByRole('button', { name: '回到底部' })).toBeNull();
    } finally {
      rafSpy.mockRestore();
    }
  });

  it('observes both stream and inner thread via ResizeObserver to re-pin bottom or clear stale scrolledUp', () => {
    const observers: Array<{ callback: ResizeObserverCallback; targets: Element[] }> = [];
    const OriginalRO = globalThis.ResizeObserver;
    class TrackingResizeObserver {
      private record: { callback: ResizeObserverCallback; targets: Element[] };
      constructor(callback: ResizeObserverCallback) {
        this.record = { callback, targets: [] };
        observers.push(this.record);
      }
      observe(target: Element) {
        this.record.targets.push(target);
      }
      unobserve() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = TrackingResizeObserver as unknown as typeof ResizeObserver;
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(performance.now());
      return 1;
    });

    try {
      render(
        <ChatShell
          header={<div>Header</div>}
          stream={<div className="aiwb-thread" data-testid="inner-thread">Thread</div>}
          inspector={<div>Inspector</div>}
          composer={<div>Composer</div>}
          inspectorOpen={false}
          sessionKey="session-ro"
        />,
      );

      const stream = screen.getByTestId('ai-chat-stream');
      const innerThread = screen.getByTestId('inner-thread');
      const streamObserver = observers.find((obs) => obs.targets.includes(stream));
      expect(streamObserver).toBeDefined();
      expect(streamObserver?.targets).toContain(innerThread);

      let streamScrollHeight = 1400;
      Object.defineProperty(stream, 'scrollHeight', {
        configurable: true,
        get: () => streamScrollHeight,
      });
      Object.defineProperty(stream, 'clientHeight', { configurable: true, value: 400 });
      Object.defineProperty(stream, 'scrollTop', { configurable: true, writable: true, value: 0 });

      // 贴底态下内层内容增高（如 Mermaid 异步渲染完成）应自动重贴底部。
      act(() => {
        streamObserver?.callback([], {} as ResizeObserver);
      });
      expect(stream.scrollTop).toBe(1400);

      // 上翻出现「回到底部」后，若内容折叠/窗口变高导致不再可滚动，应立即清除浮标。
      stream.scrollTop = 100;
      fireEvent.scroll(stream);
      expect(screen.getByRole('button', { name: '回到底部' })).toBeInTheDocument();

      streamScrollHeight = 320;
      act(() => {
        streamObserver?.callback([], {} as ResizeObserver);
      });
      expect(screen.queryByRole('button', { name: '回到底部' })).toBeNull();
    } finally {
      globalThis.ResizeObserver = OriginalRO;
      rafSpy.mockRestore();
    }
  });

  it('dynamically clamps rendered pane widths to fit bodyWidth without clobbering localStorage prefs', () => {
    window.localStorage.setItem(AI_CHAT_SIDEBAR_WIDTH_STORAGE_KEY, '360');
    window.localStorage.setItem(AI_CHAT_INSPECTOR_WIDTH_STORAGE_KEY, '520');

    const observers: Array<{ callback: ResizeObserverCallback; targets: Element[] }> = [];
    const OriginalRO = globalThis.ResizeObserver;
    class TrackingResizeObserver {
      private record: { callback: ResizeObserverCallback; targets: Element[] };
      constructor(callback: ResizeObserverCallback) {
        this.record = { callback, targets: [] };
        observers.push(this.record);
      }
      observe(target: Element) {
        this.record.targets.push(target);
      }
      unobserve() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = TrackingResizeObserver as unknown as typeof ResizeObserver;

    let currentBodyWidth = 980;
    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains('aiwb-workbench-body')) {
        return {
          width: currentBodyWidth,
          height: 700,
          top: 0,
          left: 0,
          right: currentBodyWidth,
          bottom: 700,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        };
      }
      return {
        width: 0,
        height: 0,
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      };
    });

    try {
      render(
        <ChatShell
          header={<div>Header</div>}
          sidebar={<aside>Sidebar</aside>}
          sidebarOpen
          stream={<div>Stream</div>}
          inspector={<div>Inspector</div>}
          inspectorOpen
          composer={<div>Composer</div>}
        />,
      );

      const leftResizer = screen.getByTestId('ai-sidebar-resizer');
      const body = leftResizer.parentElement as HTMLElement;
      const renderedLeft = Number.parseInt(body.style.getPropertyValue('--aiwb-sidebar-width'), 10);
      const renderedRight = Number.parseInt(body.style.getPropertyValue('--aiwb-inspector-width'), 10);

      expect(renderedLeft + renderedRight + 340).toBeLessThanOrEqual(980);
      // 不覆盖用户保存在 localStorage 中的偏好宽度。
      expect(window.localStorage.getItem(AI_CHAT_SIDEBAR_WIDTH_STORAGE_KEY)).toBe('360');
      expect(window.localStorage.getItem(AI_CHAT_INSPECTOR_WIDTH_STORAGE_KEY)).toBe('520');

      // 窗口放大恢复宽屏后自动还原偏好宽度。
      const bodyObserver = observers.find((obs) => obs.targets.includes(body));
      currentBodyWidth = 1400;
      act(() => {
        bodyObserver?.callback([], {} as ResizeObserver);
      });
      expect(body.style.getPropertyValue('--aiwb-sidebar-width')).toBe('360px');
      expect(body.style.getPropertyValue('--aiwb-inspector-width')).toBe('520px');
    } finally {
      globalThis.ResizeObserver = OriginalRO;
      rectSpy.mockRestore();
    }
  });

  it('renders a single unified backdrop prioritizing inspector, elevates main when popover opens, and isolates startup scroll wrapper', () => {
    const onCloseSidebar = vi.fn();
    const onCloseInspector = vi.fn();

    const { rerender, container } = render(
      <ChatShell
        header={<div>Header</div>}
        sidebar={<aside>Sidebar</aside>}
        sidebarOpen
        onCloseSidebar={onCloseSidebar}
        onCloseInspector={onCloseInspector}
        composerPopoverOpen
        isEmpty
        startup={<div>Startup</div>}
        startupBackground={<div data-testid="bg-slot" />}
        stream={<div>Stream</div>}
        inspector={<div>Inspector</div>}
        inspectorOpen
        composer={<div>Composer</div>}
      />,
    );

    // 统一单遮罩：双栏同时打开时只渲染一个遮罩，点击先关右侧详情栏。
    const backdrops = container.querySelectorAll('.aiwb-pane-backdrop');
    expect(backdrops).toHaveLength(1);
    fireEvent.click(screen.getByTestId('ai-inspector-backdrop'));
    expect(onCloseInspector).toHaveBeenCalledTimes(1);
    expect(onCloseSidebar).not.toHaveBeenCalled();

    // 弹层开启时在 .aiwb-workspace__main 上标注 data-popover-open="true" 以压过分隔条。
    const main = container.querySelector('.aiwb-workspace__main');
    expect(main).toHaveAttribute('data-popover-open', 'true');

    // 启动态背景位于外层 .aiwb-startup-shell，内容包裹在独立 .aiwb-startup-scroll 中。
    const startupShell = container.querySelector('.aiwb-startup-shell');
    const startupScroll = startupShell?.querySelector('.aiwb-startup-scroll');
    expect(startupScroll).not.toBeNull();
    expect(startupShell?.firstElementChild).toHaveAttribute('data-testid', 'bg-slot');
    expect(startupScroll?.querySelector('.aiwb-startup-stage')).not.toBeNull();

    // 关闭详情栏后仅剩侧栏遮罩，点击关闭左侧栏；关闭弹层后移除 data-popover-open。
    rerender(
      <ChatShell
        header={<div>Header</div>}
        sidebar={<aside>Sidebar</aside>}
        sidebarOpen
        onCloseSidebar={onCloseSidebar}
        onCloseInspector={onCloseInspector}
        composerPopoverOpen={false}
        isEmpty
        startup={<div>Startup</div>}
        startupBackground={<div data-testid="bg-slot" />}
        stream={<div>Stream</div>}
        inspector={<div>Inspector</div>}
        inspectorOpen={false}
        composer={<div>Composer</div>}
      />,
    );

    expect(container.querySelectorAll('.aiwb-pane-backdrop')).toHaveLength(1);
    fireEvent.click(screen.getByTestId('ai-sidebar-backdrop'));
    expect(onCloseSidebar).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.aiwb-workspace__main')).not.toHaveAttribute('data-popover-open');
  });

  it('T14-07: bounds composer-zone height and enables inner scrolling for tall clarificationDock without clipping send button', () => {
    const { container } = render(
      <ChatShell
        header={<div>Header</div>}
        stream={<div>Stream</div>}
        inspector={<div>Inspector</div>}
        inspectorOpen={false}
        clarificationDock={<div>Tall Dock</div>}
        composer={<div>Composer</div>}
      />,
    );

    // AI-UX-011：外层 dock-slot 不再叠滚动条，仅保留内层 .aiwb-dock__list 单层滚动。
    expect(container.querySelector('.aiwb-dock-slot')).not.toHaveClass('aiwb-scroll');
    expect(aiAssistantCss).toMatch(
      /\.aiwb-composer-zone:not\(\.aiwb-composer-zone--startup\)\s*\{[^}]*display:\s*flex;[^}]*flex-direction:\s*column;[^}]*max-height:/s,
    );
    expect(clarificationDockCss).toMatch(
      /\.aiwb-dock__list\s*\{[^}]*min-height:\s*0;[^}]*max-height:[^}]*overflow-y:\s*auto;/s,
    );
  });

  it('AI-126: ignores header double click originating inside .aiwb-header-status or [role="dialog"]', () => {
    const onHeaderDoubleClick = vi.fn();
    render(
      <ChatShell
        header={
          <div>
            <div className="aiwb-header-status" data-testid="hdr-status-text">状态文字</div>
            <div role="dialog" data-testid="hdr-dialog-text">对话框文字</div>
            <div data-testid="hdr-blank">空白区</div>
          </div>
        }
        onHeaderDoubleClick={onHeaderDoubleClick}
        stream={<div>Stream</div>}
        inspector={<div>Inspector</div>}
        inspectorOpen={false}
        composer={<div>Composer</div>}
      />,
    );

    fireEvent.doubleClick(screen.getByTestId('hdr-status-text'));
    fireEvent.doubleClick(screen.getByTestId('hdr-dialog-text'));
    expect(onHeaderDoubleClick).not.toHaveBeenCalled();

    fireEvent.doubleClick(screen.getByTestId('hdr-blank'));
    expect(onHeaderDoubleClick).toHaveBeenCalledTimes(1);
  });

  it('AI-127: does not persist width on click without movement, reverts on pointercancel, and updates aria-valuemax dynamically', () => {
    window.localStorage.setItem(AI_CHAT_INSPECTOR_WIDTH_STORAGE_KEY, '520');
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        const w = this.classList.contains('aiwb-workbench-body') ? 770 : 300;
        return {
          width: w,
          height: 600,
          top: 0,
          left: 0,
          right: w,
          bottom: 600,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        } as DOMRect;
      });

    try {
      render(
        <ChatShell
          header={<div>Header</div>}
          stream={<div>Stream</div>}
          inspector={<div>Inspector</div>}
          inspectorOpen
          composer={<div>Composer</div>}
        />,
      );

      const rightResizer = screen.getByTestId('ai-inspector-resizer');
      // 770px 容器下右栏动态上限应等于 770 - MAIN_STREAM_MIN_WIDTH(420) = 350，严格小于 520
      expect(Number(rightResizer.getAttribute('aria-valuemax'))).toBe(350);

      // 单击不移动：不得覆盖 localStorage 里保存的 520px 偏好
      fireEvent.pointerDown(rightResizer, { clientX: 340, button: 0 });
      act(() => {
        dispatchWindowPointer('pointerup', 340);
      });
      expect(window.localStorage.getItem(AI_CHAT_INSPECTOR_WIDTH_STORAGE_KEY)).toBe('520');

      // 拖拽中途 pointercancel：放弃保存并回退起始宽度
      const beforeDrag = rightResizer.getAttribute('aria-valuenow');
      fireEvent.pointerDown(rightResizer, { clientX: 340, button: 0 });
      act(() => {
        dispatchWindowPointer('pointermove', 420);
        dispatchWindowPointer('pointercancel', 420);
      });
      expect(window.localStorage.getItem(AI_CHAT_INSPECTOR_WIDTH_STORAGE_KEY)).toBe('520');
      expect(rightResizer.getAttribute('aria-valuenow')).toBe(beforeDrag);
    } finally {
      rectSpy.mockRestore();
    }
  });

  it('AI-193: closes overlay inspector then overlay sidebar on Escape while deferring to dialogs/popovers, and tracks replaced stream child', () => {
    const onCloseInspector = vi.fn();
    const onCloseSidebar = vi.fn();
    const observed: Element[] = [];
    const unobserved: Element[] = [];
    const originalRO = globalThis.ResizeObserver;
    class MockRO {
      observe(el: Element) { observed.push(el); }
      unobserve(el: Element) { unobserved.push(el); }
      disconnect() {}
    }
    globalThis.ResizeObserver = MockRO as unknown as typeof ResizeObserver;

    const rectSpy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        const w = this.classList.contains('aiwb-workbench-body') ? 700 : 300;
        return {
          width: w,
          height: 600,
          top: 0,
          left: 0,
          right: w,
          bottom: 600,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        } as DOMRect;
      });

    try {
      const { rerender } = render(
        <ChatShell
          header={<div>Header</div>}
          sidebar={<div>Sidebar</div>}
          sidebarOpen
          onCloseSidebar={onCloseSidebar}
          onCloseInspector={onCloseInspector}
          inspector={<div>Inspector</div>}
          inspectorOpen
          stream={<div key="first" data-testid="stream-child-1">First</div>}
          composer={<div>Composer</div>}
        />,
      );

      // 有弹层打开时让路
      rerender(
        <ChatShell
          header={<div>Header</div>}
          sidebar={<div>Sidebar</div>}
          sidebarOpen
          onCloseSidebar={onCloseSidebar}
          onCloseInspector={onCloseInspector}
          composerPopoverOpen
          inspector={<div>Inspector</div>}
          inspectorOpen
          stream={<div key="first" data-testid="stream-child-1">First</div>}
          composer={<div>Composer</div>}
        />,
      );
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      expect(onCloseInspector).not.toHaveBeenCalled();

      // 无弹层时优先关闭详情栏，再关闭侧栏
      rerender(
        <ChatShell
          header={<div>Header</div>}
          sidebar={<div>Sidebar</div>}
          sidebarOpen
          onCloseSidebar={onCloseSidebar}
          onCloseInspector={onCloseInspector}
          inspector={<div>Inspector</div>}
          inspectorOpen
          stream={<div key="second" data-testid="stream-child-2">Second</div>}
          composer={<div>Composer</div>}
        />,
      );
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      expect(onCloseInspector).toHaveBeenCalledTimes(1);

      rerender(
        <ChatShell
          header={<div>Header</div>}
          sidebar={<div>Sidebar</div>}
          sidebarOpen
          onCloseSidebar={onCloseSidebar}
          onCloseInspector={onCloseInspector}
          inspector={<div>Inspector</div>}
          inspectorOpen={false}
          stream={<div key="second" data-testid="stream-child-2">Second</div>}
          composer={<div>Composer</div>}
        />,
      );
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      expect(onCloseSidebar).toHaveBeenCalledTimes(1);

      // 流容器子节点替换后 ResizeObserver 跟绑新子节点
      return Promise.resolve().then(() => {
        expect(observed.some((el) => el.getAttribute('data-testid') === 'stream-child-2')).toBe(true);
        expect(unobserved.some((el) => el.getAttribute('data-testid') === 'stream-child-1')).toBe(true);
      });
    } finally {
      globalThis.ResizeObserver = originalRO;
      rectSpy.mockRestore();
    }
  });

  it('NJA-04: enforces mutual exclusion between sidebar and inspector in narrow overlay modes (<= 959px)', () => {
    const onNarrowOverlayChange = vi.fn();
    const onTransientCloseSidebar = vi.fn();
    const onCloseSidebar = vi.fn();
    const originalRO = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class MockRO {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;

    let currentWidth = 920;
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        const w = this.classList.contains('aiwb-workbench-body') ? currentWidth : 300;
        return {
          width: w,
          height: 600,
          top: 0,
          left: 0,
          right: w,
          bottom: 600,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        } as DOMRect;
      });

    try {
      const { container, rerender } = render(
        <ChatShell
          header={<div>Header</div>}
          sidebar={<div>Sidebar</div>}
          sidebarOpen
          onCloseSidebar={onCloseSidebar}
          onTransientCloseSidebar={onTransientCloseSidebar}
          onNarrowOverlayChange={onNarrowOverlayChange}
          inspector={<div>Inspector</div>}
          inspectorOpen
          stream={<div>Stream</div>}
          composer={<div>Composer</div>}
        />,
      );

      expect(container.querySelector('.aiwb-workbench-body')).toHaveAttribute('data-layout-ready');
      expect(container.querySelector('.aiwb-workspace')).toHaveAttribute('data-overlay-mode', 'inspector');
      expect(onNarrowOverlayChange).toHaveBeenCalledWith(true);
      expect(onTransientCloseSidebar).toHaveBeenCalledTimes(1);
      expect(onCloseSidebar).not.toHaveBeenCalled();

      currentWidth = 789;
      rerender(
        <ChatShell
          header={<div>Header</div>}
          sidebar={<div>Sidebar</div>}
          sidebarOpen={false}
          onCloseSidebar={onCloseSidebar}
          onTransientCloseSidebar={onTransientCloseSidebar}
          onNarrowOverlayChange={onNarrowOverlayChange}
          inspector={<div>Inspector</div>}
          inspectorOpen
          stream={<div>Stream</div>}
          composer={<div>Composer</div>}
        />,
      );
      act(() => {
        window.dispatchEvent(new Event('resize'));
      });
      expect(container.querySelector('.aiwb-workspace')).toHaveAttribute('data-overlay-mode', 'both');

      currentWidth = 684;
      rerender(
        <ChatShell
          header={<div>Header</div>}
          sidebar={<div>Sidebar</div>}
          sidebarOpen={false}
          onCloseSidebar={onCloseSidebar}
          onTransientCloseSidebar={onTransientCloseSidebar}
          onNarrowOverlayChange={onNarrowOverlayChange}
          inspector={<div>Inspector</div>}
          inspectorOpen
          stream={<div>Stream</div>}
          composer={<div>Composer</div>}
        />,
      );
      act(() => {
        window.dispatchEvent(new Event('resize'));
      });
      expect(container.querySelector('.aiwb-workspace')).toHaveAttribute('data-overlay-mode', 'both');
      expect(aiAssistantCss).toMatch(
        /\.aiwb-workspace\[data-overlay-mode="inspector"\]\[data-inspector-open="true"\]\s*\.aiwb-sidebar,\s*\n\s*\.aiwb-workspace\[data-overlay-mode="both"\]\[data-inspector-open="true"\]\s*\.aiwb-sidebar\s*\{[^}]*width:\s*0/,
      );
      expect(aiAssistantCss).toContain('.aiwb-workbench-body[data-layout-ready="false"] .aiwb-sidebar');
      expect(aiAssistantCss).toContain('@media (max-width: 900px)');
    } finally {
      globalThis.ResizeObserver = originalRO;
      rectSpy.mockRestore();
    }
  });
});
