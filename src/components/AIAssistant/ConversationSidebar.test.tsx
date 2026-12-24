import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import type { AIChatSession } from '../../types/ai';
import { ConversationSidebar } from './ConversationSidebar';

const NOW = '2026-12-24T09:00:00.000Z';

const makeSession = (overrides: Partial<AIChatSession> = {}): AIChatSession => ({
  id: 'session-1',
  title: '学习计划讨论',
  source: 'ai-assistant',
  createdAt: NOW,
  updatedAt: NOW,
  archivedAt: null,
  ...overrides,
});

describe('ConversationSidebar', () => {
  it('renders pinned group first and exposes pin/unpin and delete hover actions without triggering row selection', () => {
    const onSelect = vi.fn();
    const onTogglePin = vi.fn();
    const onRequestDelete = vi.fn();

    const pinnedSession = makeSession({
      id: 'sess-pinned',
      title: '置顶的考研复盘',
      pinned: true,
      pinnedAt: '2026-12-24T08:50:00.000Z',
      updatedAt: '2026-12-10T08:00:00.000Z',
    });
    const normalSession = makeSession({
      id: 'sess-normal',
      title: '普通日常记录',
      updatedAt: '2026-12-24T08:40:00.000Z',
    });

    render(
      <ConversationSidebar
        open
        sessions={[normalSession, pinnedSession]}
        activeSessionId={normalSession.id}
        onSelectSession={onSelect}
        onNewConversation={vi.fn()}
        onTogglePinSession={onTogglePin}
        onRequestDeleteSession={onRequestDelete}
      />,
    );

    expect(screen.getByText('置顶')).toBeInTheDocument();
    const items = screen.getAllByTestId('ai-chat-sidebar-item');
    expect(items.map((el) => el.getAttribute('data-session-id'))).toEqual([
      'sess-pinned',
      'sess-normal',
    ]);

    const pinButtons = screen.getAllByTestId('ai-chat-sidebar-pin');
    expect(pinButtons[0]).toHaveAttribute('aria-pressed', 'true');
    expect(pinButtons[0]).toHaveAttribute('aria-label', '取消置顶对话');
    expect(pinButtons[1]).toHaveAttribute('aria-pressed', 'false');
    expect(pinButtons[1]).toHaveAttribute('aria-label', '置顶对话');

    fireEvent.click(pinButtons[1]!);
    expect(onTogglePin).toHaveBeenCalledTimes(1);
    expect(onTogglePin).toHaveBeenCalledWith(normalSession);
    expect(onSelect).not.toHaveBeenCalled();

    const deleteButtons = screen.getAllByTestId('ai-chat-sidebar-delete');
    fireEvent.click(deleteButtons[0]!);
    expect(onRequestDelete).toHaveBeenCalledTimes(1);
    expect(onRequestDelete).toHaveBeenCalledWith(pinnedSession);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('disables pin and delete buttons while a turn is busy', () => {
    const onTogglePin = vi.fn();
    const onRequestDelete = vi.fn();
    const session = makeSession({ id: 'sess-busy', title: '生成中对话' });

    render(
      <ConversationSidebar
        open
        sessions={[session]}
        activeSessionId={session.id}
        busy
        onSelectSession={vi.fn()}
        onNewConversation={vi.fn()}
        onTogglePinSession={onTogglePin}
        onRequestDeleteSession={onRequestDelete}
      />,
    );

    const pinBtn = screen.getByTestId('ai-chat-sidebar-pin');
    const delBtn = screen.getByTestId('ai-chat-sidebar-delete');
    expect(pinBtn).toBeDisabled();
    expect(delBtn).toBeDisabled();

    fireEvent.click(pinBtn);
    fireEvent.click(delBtn);
    expect(onTogglePin).not.toHaveBeenCalled();
    expect(onRequestDelete).not.toHaveBeenCalled();
  });

  it('supports inline rename via hover button and double-click, cancels on Escape, and focuses search on searchFocusSignal', () => {
    const onRename = vi.fn();
    const session = makeSession({ id: 'sess-rename', title: '原始会话标题' });

    const { rerender } = render(
      <ConversationSidebar
        open
        sessions={[session]}
        activeSessionId={session.id}
        searchFocusSignal={0}
        onSelectSession={vi.fn()}
        onNewConversation={vi.fn()}
        onRenameSession={onRename}
      />,
    );

    // 点击悬浮重命名按钮进入编辑态，Enter 提交新标题
    fireEvent.click(screen.getByTestId('ai-chat-sidebar-rename'));
    const renameInput = screen.getByTestId('ai-chat-sidebar-rename-input') as HTMLInputElement;
    expect(renameInput.value).toBe('原始会话标题');
    fireEvent.change(renameInput, { target: { value: '  考研英语冲刺计划  ' } });
    fireEvent.keyDown(renameInput, { key: 'Enter' });

    expect(onRename).toHaveBeenCalledTimes(1);
    expect(onRename).toHaveBeenCalledWith(session, '考研英语冲刺计划');
    expect(screen.queryByTestId('ai-chat-sidebar-rename-input')).not.toBeInTheDocument();

    // 双击对话项进入编辑态，Escape 取消不提交
    fireEvent.doubleClick(screen.getByTestId('ai-chat-sidebar-item'));
    const secondInput = screen.getByTestId('ai-chat-sidebar-rename-input');
    fireEvent.change(secondInput, { target: { value: '不应该保存的标题' } });
    fireEvent.keyDown(secondInput, { key: 'Escape' });

    expect(onRename).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('ai-chat-sidebar-rename-input')).not.toBeInTheDocument();

    // searchFocusSignal 递增时自动聚焦搜索输入框
    rerender(
      <ConversationSidebar
        open
        sessions={[session]}
        activeSessionId={session.id}
        searchFocusSignal={1}
        onSelectSession={vi.fn()}
        onNewConversation={vi.fn()}
        onRenameSession={onRename}
      />,
    );
    expect(document.activeElement).toBe(screen.getByTestId('ai-chat-sidebar-search'));
  });

  it('commits active inline rename without swallowing click on another row or pin button and ignores IME Enter/Escape', () => {
    const onSelect = vi.fn();
    const onRename = vi.fn();
    const onTogglePin = vi.fn();
    const sessionA = makeSession({ id: 'sess-a', title: '会话A', updatedAt: '2026-12-24T08:50:00.000Z' });
    const sessionB = makeSession({ id: 'sess-b', title: '会话B', updatedAt: '2026-12-24T08:40:00.000Z' });

    const { rerender } = render(
      <ConversationSidebar
        open
        sessions={[sessionA, sessionB]}
        activeSessionId={sessionA.id}
        onSelectSession={onSelect}
        onNewConversation={vi.fn()}
        onRenameSession={onRename}
        onTogglePinSession={onTogglePin}
      />,
    );

    // 启动会话A的重命名，输入法组合态下 Enter / Escape 不提交也不取消
    fireEvent.click(screen.getAllByTestId('ai-chat-sidebar-rename')[0]!);
    const renameInput = screen.getByTestId('ai-chat-sidebar-rename-input');
    fireEvent.change(renameInput, { target: { value: '会话A新标题' } });
    fireEvent.keyDown(renameInput, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(renameInput, { key: 'Escape', keyCode: 229 });
    expect(screen.getByTestId('ai-chat-sidebar-rename-input')).toBeInTheDocument();
    expect(onRename).not.toHaveBeenCalled();

    // 在重命名会话A时点击会话B：mousedown 阻止提前失焦导致吞点击，click 先提交重命名再选中会话B
    const sessionBItem = screen
      .getAllByTestId('ai-chat-sidebar-item')
      .find((node) => node.getAttribute('data-session-id') === sessionB.id)!;
    const mouseDownEvt = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    sessionBItem.dispatchEvent(mouseDownEvt);
    expect(mouseDownEvt.defaultPrevented).toBe(true);

    fireEvent.click(sessionBItem);
    expect(onRename).toHaveBeenCalledTimes(1);
    expect(onRename).toHaveBeenCalledWith(sessionA, '会话A新标题');
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(sessionB);

    // 重命名会话A时点击会话B的置顶按钮：提交重命名且触发置顶
    fireEvent.click(screen.getAllByTestId('ai-chat-sidebar-rename')[0]!);
    fireEvent.change(screen.getByTestId('ai-chat-sidebar-rename-input'), {
      target: { value: '会话A二次改名' },
    });
    const sessionBPin = screen
      .getAllByTestId('ai-chat-sidebar-pin')
      .find((node) => node.getAttribute('data-session-id') === sessionB.id)!;
    fireEvent.click(sessionBPin);
    expect(onRename).toHaveBeenCalledTimes(2);
    expect(onTogglePin).toHaveBeenCalledWith(sessionB);

    // 折叠侧边栏时立即关闭重命名输入框，避免隐藏残留拦截快捷键
    fireEvent.click(screen.getAllByTestId('ai-chat-sidebar-rename')[0]!);
    expect(screen.getByTestId('ai-chat-sidebar-rename-input')).toBeInTheDocument();
    rerender(
      <ConversationSidebar
        open={false}
        sessions={[sessionA, sessionB]}
        activeSessionId={sessionA.id}
        onSelectSession={onSelect}
        onNewConversation={vi.fn()}
        onRenameSession={onRename}
        onTogglePinSession={onTogglePin}
      />,
    );
    expect(screen.queryByTestId('ai-chat-sidebar-rename-input')).not.toBeInTheDocument();
  });
});
