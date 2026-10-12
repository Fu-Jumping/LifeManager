import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import { ComposerBar } from './ComposerBar';
import type { ResolvedAIModelOption } from './modelSelectUtils';

const modelOptions: ResolvedAIModelOption[] = [
  { id: 'gpt-test', label: 'gpt-test', isCurrent: true },
  { id: 'qwen-test', label: 'qwen-test', isCurrent: false },
];

const renderComposer = (overrides: Partial<Parameters<typeof ComposerBar>[0]> = {}) => {
  const handlers = {
    onChange: vi.fn(),
    onSend: vi.fn(),
    onModelChange: vi.fn(),
    onModelOptionsRefresh: vi.fn(),
    onReasoningEffortChange: vi.fn(),
    onToolStateChange: vi.fn(),
    onQuickPhrase: vi.fn(),
    onClearContext: vi.fn(),
  };

  render(
    <ComposerBar
      value="帮我整理今天"
      model="gpt-test"
      modelOptions={modelOptions}
      modelOptionsLoading={false}
      modelOptionsError={null}
      modelOptionsNotConfigured={false}
      modelProviderLabel="OpenAI"
      reasoningEffort="default"
      toolState={{
        localRecords: true,
        webSearch: false,
        knowledgeBase: false,
        mcp: false,
      }}
      quickPhrases={['本周复盘', '学业陪跑']}
      busy={false}
      placeholder="继续追问，或输入指令（如：把周五的任务移到上午）..."
      {...handlers}
      {...overrides}
    />,
  );

  return handlers;
};

describe('ComposerBar', () => {
  it('renders the single chat composer, model selector, and placeholder', () => {
    renderComposer();

    expect(screen.getByRole('textbox', { name: 'AI 输入' })).toHaveValue('帮我整理今天');
    expect(screen.getByRole('textbox', { name: 'AI 输入' })).toHaveAttribute(
      'placeholder',
      '继续追问，或输入指令（如：把周五的任务移到上午）...',
    );
    expect(screen.getByTestId('ai-chat-model-trigger')).toHaveTextContent('gpt-test');
    expect(screen.getByTestId('ai-chat-effort-trigger')).toHaveTextContent('思考 · 默认');
  });

  it('routes reasoning effort changes from the effort selector', () => {
    const handlers = renderComposer({ reasoningEffort: 'high' });

    expect(screen.getByTestId('ai-chat-effort-trigger')).toHaveTextContent('思考 · 高');

    fireEvent.click(screen.getByTestId('ai-chat-effort-trigger'));
    const options = screen.getAllByTestId('ai-chat-effort-option');
    fireEvent.click(options[1]);

    expect(handlers.onReasoningEffortChange).toHaveBeenCalledWith('low');
  });

  it('exposes exactly the six capability pills and no legacy entries', () => {
    renderComposer();

    expect(screen.getByRole('button', { name: '联网增强' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '本地知识库与日志' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '本周复盘' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '学业陪跑' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '清空上下文' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'MCP' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '本地记录' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '清消息' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '翻译' })).not.toBeInTheDocument();
    expect(screen.queryByText(/tokens/)).not.toBeInTheDocument();
  });

  it('routes model, tool toggle, quick phrase, and clear-context actions', () => {
    const handlers = renderComposer();

    fireEvent.click(screen.getByTestId('ai-chat-model-trigger'));
    fireEvent.click(screen.getAllByTestId('ai-chat-model-option')[1]);
    fireEvent.click(screen.getByRole('button', { name: '联网增强' }));
    fireEvent.click(screen.getByRole('button', { name: '本地知识库与日志' }));
    fireEvent.click(screen.getByRole('button', { name: '本周复盘' }));
    fireEvent.click(screen.getByRole('button', { name: '学业陪跑' }));
    fireEvent.click(screen.getByRole('button', { name: '清空上下文' }));

    expect(handlers.onModelChange).toHaveBeenCalledWith('qwen-test');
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
    expect(handlers.onQuickPhrase).toHaveBeenCalledWith('本周复盘');
    expect(handlers.onQuickPhrase).toHaveBeenCalledWith('学业陪跑');
    expect(handlers.onClearContext).toHaveBeenCalled();
  });

  it('marks enabled tool pills and sends the message', () => {
    const handlers = renderComposer();

    expect(screen.getByRole('button', { name: '联网增强' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );

    fireEvent.click(screen.getByRole('button', { name: '发送' }));

    expect(handlers.onSend).toHaveBeenCalled();
  });

  it('sends on Enter, keeps newline on Shift+Enter, and ignores IME composing Enter', () => {
    const handlers = renderComposer();
    const input = screen.getByRole('textbox', { name: 'AI 输入' });

    fireEvent.keyDown(input, { key: 'Enter' });
    expect(handlers.onSend).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    expect(handlers.onSend).toHaveBeenCalledTimes(1);

    // 中文输入法候选态（组合输入未上屏）：Enter 属于选词，不触发发送。
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    expect(handlers.onSend).toHaveBeenCalledTimes(1);
  });

  it('returns focus to the input when focusSignal increments', () => {
    const baseProps = {
      value: '',
      model: 'gpt-test',
      modelOptions,
      modelOptionsLoading: false,
      modelOptionsError: null,
      modelOptionsNotConfigured: false,
      reasoningEffort: 'default' as const,
      toolState: {
        localRecords: true,
        webSearch: false,
        knowledgeBase: false,
        mcp: false,
      },
      quickPhrases: [],
      busy: false,
      onChange: vi.fn(),
      onSend: vi.fn(),
      onModelChange: vi.fn(),
      onModelOptionsRefresh: vi.fn(),
      onReasoningEffortChange: vi.fn(),
      onToolStateChange: vi.fn(),
      onQuickPhrase: vi.fn(),
      onClearContext: vi.fn(),
    };

    const { rerender } = render(<ComposerBar {...baseProps} focusSignal={0} />);
    const input = screen.getByRole('textbox', { name: 'AI 输入' });
    expect(input).not.toHaveFocus();

    rerender(<ComposerBar {...baseProps} focusSignal={1} />);
    expect(input).toHaveFocus();
  });
});
