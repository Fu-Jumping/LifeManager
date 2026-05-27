import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import { ComposerBar } from './ComposerBar';

const renderComposer = () => {
  const handlers = {
    onChange: vi.fn(),
    onSend: vi.fn(),
    onModelChange: vi.fn(),
    onToolStateChange: vi.fn(),
    onQuickPhrase: vi.fn(),
    onClearMessages: vi.fn(),
    onClearContext: vi.fn(),
    onExpand: vi.fn(),
    onTranslate: vi.fn(),
  };

  render(
    <ComposerBar
      value="帮我整理今天"
      model="gpt-test"
      models={[
        { value: 'gpt-test', label: 'GPT Test' },
        { value: 'deep-test', label: 'Deep Test' },
      ]}
      toolState={{
        localRecords: true,
        webSearch: false,
        knowledgeBase: false,
        mcp: false,
      }}
      quickPhrases={['总结今天', '规划明天']}
      estimatedTokens={42}
      busy={false}
      {...handlers}
    />,
  );

  return handlers;
};

describe('ComposerBar', () => {
  it('renders the single chat composer and model selector', () => {
    renderComposer();

    expect(screen.getByRole('textbox', { name: 'AI 输入' })).toHaveValue('帮我整理今天');
    expect(screen.getByLabelText('模型')).toHaveValue('gpt-test');
  });

  it('routes model, tool, quick phrase, and command actions', () => {
    const handlers = renderComposer();

    fireEvent.change(screen.getByLabelText('模型'), {
      target: { value: 'deep-test' },
    });
    fireEvent.click(screen.getByRole('button', { name: '联网' }));
    fireEvent.click(screen.getByRole('button', { name: '知识库' }));
    fireEvent.click(screen.getByRole('button', { name: 'MCP' }));
    fireEvent.click(screen.getByRole('button', { name: '本地记录' }));
    fireEvent.click(screen.getByRole('button', { name: '总结今天' }));
    fireEvent.click(screen.getByRole('button', { name: '清消息' }));
    fireEvent.click(screen.getByRole('button', { name: '清上下文' }));
    fireEvent.click(screen.getByRole('button', { name: '展开输入' }));
    fireEvent.click(screen.getByRole('button', { name: '翻译' }));

    expect(handlers.onModelChange).toHaveBeenCalledWith('deep-test');
    expect(handlers.onToolStateChange).toHaveBeenCalledWith({
      localRecords: true,
      webSearch: true,
      knowledgeBase: false,
      mcp: false,
    });
    expect(handlers.onToolStateChange).toHaveBeenCalledWith({
      localRecords: true,
      webSearch: false,
      knowledgeBase: true,
      mcp: false,
    });
    expect(handlers.onQuickPhrase).toHaveBeenCalledWith('总结今天');
    expect(handlers.onClearMessages).toHaveBeenCalled();
    expect(handlers.onClearContext).toHaveBeenCalled();
    expect(handlers.onExpand).toHaveBeenCalled();
    expect(handlers.onTranslate).toHaveBeenCalled();
  });

  it('shows estimated token count and sends the message', () => {
    const handlers = renderComposer();

    expect(screen.getByText('42 tokens')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '发送' }));

    expect(handlers.onSend).toHaveBeenCalled();
  });
});
