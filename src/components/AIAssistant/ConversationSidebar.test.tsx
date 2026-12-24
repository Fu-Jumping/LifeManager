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
});
