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

    // 布局合同：主栏最小宽度 + 容器查询 + 单行工具栏 + 1160px 窄窗浮层收口，共同防止发送钮被右栏挤挡且抽屉不被误伤。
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
      /@media \(max-width: 1160px\)[\s\S]*\.aiwb-workspace:not\(\[data-surface-mode="drawer"\]\)\s*\.aiwb-panel\[data-open="true"\],\s*\n\s*\.aiwb-workspace:not\(\[data-surface-mode="drawer"\]\)\s*\.aiwb-panel__inner\s*\{[^}]*width:\s*min\(400px,\s*calc\(100vw - 88px\)\)/,
    );
    expect(aiAssistantCss).toMatch(/\.aiwb-send\s*\{[^}]*flex:\s*none/s);

    window.innerWidth = originalWidth;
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

    expect(aiAssistantCss).toMatch(/@property\s+--aiwb-stream-fade-bottom/);
    expect(aiAssistantCss).toMatch(/@property\s+--aiwb-stream-fade-top/);
    expect(aiAssistantCss).toMatch(/\.aiwb-stream\s*\{[^}]*mask-image:\s*linear-gradient/s);
    expect(aiAssistantCss).toMatch(/\.aiwb-stream\[data-fade-top="true"\]\s*\{[^}]*--aiwb-stream-fade-top:/s);
    expect(aiAssistantCss).toMatch(/\.aiwb-stream\[data-fade-bottom="true"\]\s*\{[^}]*--aiwb-stream-fade-bottom:/s);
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
