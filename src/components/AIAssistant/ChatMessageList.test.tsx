import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { THINKING_TRUNCATION_SUFFIX } from '../../shared/ai/reflectionContract';
import { ChatMessageList } from './ChatMessageList';
import { aiAssistantRenderCounters } from './useAIChatController';
import type {
  AIActionExecution,
  AIChatMessage,
} from '../../types/ai';
import type { AgentPendingRunSummary } from '../../types/aiAgent';

const execution: AIActionExecution = {
  id: 'execution-1',
  proposalId: 'proposal-1',
  executedAt: '2026-05-24T09:00:00.000Z',
  executor: 'auto',
  commandName: 'task.updateFields',
  resultSummary: '已执行',
  undoAvailable: true,
};

const message: AIChatMessage = {
  id: 'message-1',
  sessionId: 'session-1',
  role: 'assistant',
  createdAt: '2026-05-24T09:00:00.000Z',
  status: 'complete',
  blocks: [
    { kind: 'text', text: '自然语言分析' },
    { kind: 'analysis-summary', title: '结论', summary: '睡眠偏晚' },
    {
      kind: 'citations',
      citations: [
        {
          evidenceId: 'task-1',
          label: '统计页导出',
          sourceType: 'task',
          sourceId: 'task-1',
        },
      ],
    },
    { kind: 'warning', warnings: ['已阻止删除'] },
    { kind: 'execution-status', executionIds: ['execution-1'] },
    {
      kind: 'clarification',
      questions: [
        {
          id: 'question-1',
          question: '选哪一条？',
          selectionMode: 'single',
          options: [
            {
              id: 'option-1',
              label: '统计页导出',
              contextAppend: 'task-1',
            },
          ],
        },
      ],
    },
    {
      kind: 'tool-call',
      toolCalls: [
        {
          id: 'tool-1',
          toolName: 'web.search',
          status: 'succeeded',
          startedAt: '2026-05-24T09:00:00.000Z',
          resultSummary: '找到 1 条',
        },
      ],
    },
  ],
};

const baseProps = {
  executions: [execution],
  runtimeMode: 'standard' as const,
  onUndoExecution: vi.fn(),
  onAnswerClarification: vi.fn(),
};

const flushExactly = (times: number) => Array.from({ length: times }, (_, index) => `第 ${index + 1} 行正文`);
const FLUSH_PARAGRAPH_TEXT = flushExactly(1)[0];

describe('ChatMessageList 渲染收敛（流式#1 flush 只渲染流式行）', () => {
  afterEach(() => {
    aiAssistantRenderCounters.chatMessageItem = 0;
  });

  it('does not re-render settled message rows while a streaming flush updates messages', () => {
    const settledMessage: AIChatMessage = {
      id: 'message-settled-memo',
      sessionId: 'session-1',
      role: 'assistant',
      createdAt: '2026-05-24T08:58:00.000Z',
      status: 'complete',
      text: '已完成的历史回复',
      blocks: [{ kind: 'text', text: '已完成的历史回复' }],
    };
    const streamingInitial: AIChatMessage = {
      id: 'message-streaming-memo',
      sessionId: 'session-1',
      role: 'assistant',
      createdAt: '2026-05-24T09:00:00.000Z',
      status: 'streaming',
      text: '',
      blocks: [{ kind: 'text', text: '' }],
    };
    // 页面侧回调引用（模拟 index.tsx useCallback 化后的稳定引用）。
    const pageCallbacks = {
      executions: [],
      runtimeMode: 'standard' as const,
      onInspect: vi.fn(),
      onUndoExecution: vi.fn(),
      onAnswerClarification: vi.fn(),
    };

    const { rerender } = render(
      <ChatMessageList
        {...pageCallbacks}
        messages={[settledMessage, streamingInitial]}
      />,
    );
    expect(screen.getByText('已完成的历史回复')).toBeInTheDocument();
    aiAssistantRenderCounters.chatMessageItem = 0;

    // 模拟流式 flush：messages 数组引用变化（流式行更新），其余 props 引用不变。
    const streamingFlushed: AIChatMessage = {
      ...streamingInitial,
      text: '流式增量',
      blocks: [{ kind: 'text', text: '流式增量' }],
    };
    rerender(
      <ChatMessageList
        {...pageCallbacks}
        messages={[settledMessage, streamingFlushed]}
      />,
    );

    // 只有流式行重渲染（1 次）；历史行命中 memo 计数不增加。
    expect(aiAssistantRenderCounters.chatMessageItem).toBe(1);
    expect(screen.getByText('已完成的历史回复')).toBeInTheDocument();
    expect(screen.getByText('流式增量')).toBeInTheDocument();
  });

  it('skips rendering entirely when the page re-renders with unchanged list props', () => {
    const messages: AIChatMessage[] = [
      {
        id: 'message-user-stable',
        sessionId: 'session-1',
        role: 'user',
        createdAt: '2026-05-24T08:57:00.000Z',
        status: 'complete',
        text: '用户输入',
        blocks: [{ kind: 'text', text: '用户输入' }],
      },
      {
        id: 'message-assistant-stable',
        sessionId: 'session-1',
        role: 'assistant',
        createdAt: '2026-05-24T08:58:00.000Z',
        status: 'complete',
        text: '助手回复',
        blocks: [{ kind: 'text', text: '助手回复' }],
      },
    ];
    const pageCallbacks = {
      executions: [],
      runtimeMode: 'standard' as const,
      messages,
      onInspect: vi.fn(),
      onUndoExecution: vi.fn(),
      onAnswerClarification: vi.fn(),
    };

    const { rerender } = render(<ChatMessageList {...pageCallbacks} />);
    aiAssistantRenderCounters.chatMessageItem = 0;

    // 页面级重渲染但列表 props 全部引用不变（回调 useCallback 化后）：
    // ChatMessageList 自身 memo 命中，消息行渲染次数为 0。
    for (let index = 0; index < 5; index += 1) {
      rerender(<ChatMessageList {...pageCallbacks} />);
    }

    expect(aiAssistantRenderCounters.chatMessageItem).toBe(0);
    expect(screen.getByText('助手回复')).toBeInTheDocument();
  });
});

describe('ChatMessageList 思考渐进披露截断（流式#6 ThinkingContent）', () => {
  const HEAD = '思考开头第一句，用来验证展开后完整可见。';
  const FILLER = Array.from({ length: 300 }, (_, index) => `第${index}段思考内容。`).join('');
  const LONG_THINKING = `${HEAD}\n${FILLER}`;
  let originalScrollHeight: PropertyDescriptor | undefined;

  // jsdom 无布局：scrollHeight 恒 0，展开按钮依赖高度测量，
  // 这里以原型 mock 提供超限高度驱动 overflowing 判定（仅本组用例）。
  beforeEach(() => {
    originalScrollHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollHeight');
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
      configurable: true,
      get: () => 500,
    });
  });

  afterEach(() => {
    if (originalScrollHeight) {
      Object.defineProperty(HTMLElement.prototype, 'scrollHeight', originalScrollHeight);
    } else {
      delete (HTMLElement.prototype as unknown as Record<string, unknown>).scrollHeight;
    }
    aiAssistantRenderCounters.chatMessageItem = 0;
  });

  const renderThinkingMessage = (thinkingText: string) => {
    const thinkingMessage: AIChatMessage = {
      id: 'message-thinking',
      sessionId: 'session-1',
      role: 'assistant',
      createdAt: '2026-05-24T09:00:00.000Z',
      status: 'complete',
      text: '最终回复',
      blocks: [
        { kind: 'thinking', text: thinkingText },
        { kind: 'text', text: '最终回复' },
      ],
    };
    return render(
      <ChatMessageList
        {...baseProps}
        messages={[thinkingMessage]}
        onInspect={vi.fn()}
      />,
    );
  };

  it('renders only the most recent 2000 characters while the thinking box is collapsed', () => {
    renderThinkingMessage(LONG_THINKING);

    // 最新回复的工作过程/思考步骤自动展开，思考盒默认收拢（渐进披露第一态）。
    const region = screen.getByRole('region', { name: '思考过程内容' });
    const collapsedText = region.textContent ?? '';
    expect(collapsedText.startsWith('……')).toBe(true);
    // 只渲染最近 2000 字符：尾部可见，开头不可见。
    expect(collapsedText).toContain(LONG_THINKING.slice(-100));
    expect(collapsedText).not.toContain(HEAD);
  });

  it('renders the full thinking text after expanding', () => {
    renderThinkingMessage(LONG_THINKING);

    fireEvent.click(screen.getByRole('button', { name: '展开全部思考内容' }));

    const region = screen.getByRole('region', { name: '思考过程内容' });
    expect(region.textContent).toBe(LONG_THINKING);
    expect(screen.getByRole('button', { name: '收起思考内容' })).toBeInTheDocument();
  });

  it('keeps short thinking text untruncated in the collapsed state', () => {
    renderThinkingMessage('很短的思考。');

    const region = screen.getByRole('region', { name: '思考过程内容' });
    expect(region.textContent).toBe('很短的思考。');
  });
});

describe('ChatMessageList 渲染性能（流式#6 memo 治理）', () => {
  it('does not re-render message rows when the parent re-renders with unchanged props (composer keystrokes)', () => {
    const assistantMessage: AIChatMessage = {
      id: 'message-memo-1',
      sessionId: 'session-1',
      role: 'assistant',
      createdAt: '2026-05-24T09:00:00.000Z',
      status: 'complete',
      text: FLUSH_PARAGRAPH_TEXT,
      blocks: [{ kind: 'text', text: FLUSH_PARAGRAPH_TEXT }],
    };
    const stableProps = {
      ...baseProps,
      messages: [
        {
          id: 'message-memo-user',
          sessionId: 'session-1',
          role: 'user' as const,
          createdAt: '2026-05-24T08:59:00.000Z',
          status: 'complete' as const,
          text: '用户输入',
          blocks: [{ kind: 'text' as const, text: '用户输入' }],
        },
        assistantMessage,
      ],
      onInspect: vi.fn(),
    };

    // 渲染计数 spy：memo 生效时父级重渲染不重建既有消息行 DOM 节点
    // （对应「composer 击键不触发全列表 markdown 重解析」的自动化验收）。
    const createElementSpy = vi.spyOn(document, 'createElement');
    try {
      const { rerender } = render(<ChatMessageList {...stableProps} />);
      const articlesAfterInitialRender = document.querySelectorAll('article').length;
      expect(articlesAfterInitialRender).toBe(2);
      createElementSpy.mockClear();

      // 模拟 composer 连续击键引发的父级重渲染（props 引用全部不变）。
      for (let index = 0; index < 5; index += 1) {
        rerender(<ChatMessageList {...stableProps} />);
      }

      const articleCreations = createElementSpy.mock.calls.filter(
        (call) => (call[0] as string) === 'article',
      ).length;
      expect(articleCreations).toBe(0);
      expect(document.querySelectorAll('article')).toHaveLength(2);
    } finally {
      createElementSpy.mockRestore();
    }
  });

  it('re-renders only the streaming row while deltas arrive (增量不牵动其他消息行)', () => {
    const settledMessage: AIChatMessage = {
      id: 'message-settled',
      sessionId: 'session-1',
      role: 'assistant',
      createdAt: '2026-05-24T08:58:00.000Z',
      status: 'complete',
      text: '已完成回复',
      blocks: [{ kind: 'text', text: '已完成回复' }],
    };
    const streamingMessage: AIChatMessage = {
      id: 'message-streaming',
      sessionId: 'session-1',
      role: 'assistant',
      createdAt: '2026-05-24T09:00:00.000Z',
      status: 'streaming',
      text: '',
      blocks: [{ kind: 'text', text: '' }],
    };

    const { rerender } = render(
      <ChatMessageList
        {...baseProps}
        messages={[settledMessage, streamingMessage]}
        onInspect={vi.fn()}
      />,
    );
    expect(screen.getByTestId('ai-chat-streaming-empty')).toBeInTheDocument();

    // delta 到达：streaming 行以新 message 引用更新，status:'streaming' 渲染分支激活。
    const updatedStreaming: AIChatMessage = {
      ...streamingMessage,
      text: '部分正文',
      blocks: [{ kind: 'text', text: '部分正文' }],
    };
    rerender(
      <ChatMessageList
        {...baseProps}
        messages={[settledMessage, updatedStreaming]}
        onInspect={vi.fn()}
      />,
    );
    expect(screen.getByText('部分正文')).toBeInTheDocument();
    // 生成中状态不在页脚重复显示，过程反馈统一由消息内工作过程时间线承载。
    const statusNode = document.querySelector('[data-status="streaming"]');
    expect(statusNode).not.toBeNull();
    expect(statusNode?.textContent).not.toContain('生成中');
  });
});

describe('ChatMessageList', () => {
  it('keeps process content inside the trace and exposes inspect actions after expanding steps', () => {
    const onInspect = vi.fn();
    render(
      <ChatMessageList
        {...baseProps}
        messages={[message]}
        onInspect={onInspect}
      />,
    );

    expect(screen.getByText('自然语言分析')).toBeInTheDocument();
    // 已完成的回复默认收起工作过程，点击后展开逐条步骤。
    expect(screen.getByRole('button', { name: '展开工作过程' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('button', { name: '展开分析摘要' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('button', { name: '展开查看内容' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('button', { name: '展开处理步骤' })).toHaveAttribute('aria-expanded', 'false');

    // 手动展开后再收起，逐条开合能力保持不变。
    fireEvent.click(screen.getByRole('button', { name: '展开工作过程' }));
    expect(screen.getByRole('button', { name: '收起工作过程' })).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(screen.getByRole('button', { name: '收起工作过程' }));
    expect(screen.getByRole('button', { name: '展开工作过程' })).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(screen.getByRole('button', { name: '展开工作过程' }));
    expect(screen.getByRole('button', { name: '收起工作过程' })).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(screen.getByRole('button', { name: '展开分析摘要' }));
    expect(screen.getByRole('button', { name: '收起分析摘要' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('region', { name: '分析摘要 结论' })).toBeInTheDocument();
    // 展开后预览行隐藏，摘要文本只剩分析卡一处。
    expect(screen.getAllByText('睡眠偏晚')).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: '收起分析摘要' }));
    expect(screen.getByRole('button', { name: '展开分析摘要' })).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(screen.getByRole('button', { name: '展开查看内容' }));
    fireEvent.click(screen.getByRole('button', { name: '展开处理步骤' }));
    expect(screen.getByRole('button', { name: '查看依据 统计页导出' })).toBeInTheDocument();
    // 极简步骤展示只保留人话步骤说明，不再暴露原始工具名或右栏 tools 页签。
    expect(screen.getByText('找到 1 条')).toBeInTheDocument();
    expect(screen.queryByText('web.search')).toBeNull();
    expect(screen.queryByRole('button', { name: /查看工具调用/u })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '查看依据 统计页导出' }));

    expect(onInspect).toHaveBeenCalledWith(expect.objectContaining({ tab: 'evidence' }));
    // 防回加：右栏 tools 页签已移除，任何入口都不应再跳到该页签。
    expect(onInspect).not.toHaveBeenCalledWith(expect.objectContaining({ tab: 'tools' }));

    // 流程内运营卡已统一迁移至 CompletedActionsCard。
    expect(screen.getByText('已阻止删除')).toBeInTheDocument();
    expect(within(screen.getByTestId('ai-completed-actions-card')).getByText('已执行')).toBeInTheDocument();
    expect(screen.getByText('选哪一条？')).toBeInTheDocument();
  });

  it('exposes accessible summary card names without depending on final visual shells', () => {
    render(
      <ChatMessageList
        {...baseProps}
        messages={[message]}
        onInspect={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '展开分析摘要' }));

    expect(screen.getByRole('region', { name: '分析摘要 结论' })).toBeInTheDocument();
    expect(screen.getByTestId('ai-completed-actions-card')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: '澄清 选哪一条？' })).toBeInTheDocument();
  });

  it('shows the runtime mode badge on assistant messages and keeps freeform clarification input', () => {
    render(
      <ChatMessageList
        {...baseProps}
        messages={[message]}
        onInspect={vi.fn()}
      />,
    );

    expect(screen.getByText('标准 · 已完成')).toBeInTheDocument();
    expect(screen.getByLabelText('补充回答 选哪一条？')).toBeInTheDocument();
  });
});

describe('ChatMessageList 澄清静态化（状态表命中渲染静态卡，dock 是唯一回答入口）', () => {
  it('renders the static pending hint without interactive controls when the status table hits', () => {
    render(
      <ChatMessageList
        {...baseProps}
        messages={[message]}
        onInspect={vi.fn()}
        clarificationStatusByQuestionId={{ 'question-1': { status: 'pending' } }}
      />,
    );

    expect(screen.getByRole('group', { name: '澄清 选哪一条？' })).toBeInTheDocument();
    expect(screen.getByText('请在下方卡片中回答')).toBeInTheDocument();
    // 选项 chip 与自由输入都不再渲染：输入框上方 dock 才是回答入口。
    expect(screen.queryByRole('button', { name: '统计页导出' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('补充回答 选哪一条？')).not.toBeInTheDocument();
  });

  it('renders the answered answer label in the static card when the status table hits', () => {
    render(
      <ChatMessageList
        {...baseProps}
        messages={[message]}
        onInspect={vi.fn()}
        clarificationStatusByQuestionId={{
          'question-1': { status: 'answered', answerLabel: '统计页导出' },
        }}
      />,
    );

    expect(screen.getByText('已回答：统计页导出')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '统计页导出' })).not.toBeInTheDocument();
  });

  it('falls back to the bare answered label when the answer label is missing', () => {
    render(
      <ChatMessageList
        {...baseProps}
        messages={[message]}
        onInspect={vi.fn()}
        clarificationStatusByQuestionId={{ 'question-1': { status: 'answered' } }}
      />,
    );

    expect(screen.getByText('已回答')).toBeInTheDocument();
    expect(screen.queryByText('请在下方卡片中回答')).not.toBeInTheDocument();
  });

  it('keeps the clarification card interactive when the status table misses the question', () => {
    const onAnswerClarification = vi.fn();
    render(
      <ChatMessageList
        {...baseProps}
        messages={[message]}
        onInspect={vi.fn()}
        onAnswerClarification={onAnswerClarification}
        clarificationStatusByQuestionId={{}}
      />,
    );

    // 状态表完全未命中：保持现状可交互 ClarificationCard。
    fireEvent.click(screen.getByRole('button', { name: '统计页导出' }));
    expect(onAnswerClarification).toHaveBeenCalledWith({
      questionId: 'question-1',
      optionId: 'option-1',
    });
    expect(screen.getByLabelText('补充回答 选哪一条？')).toBeInTheDocument();
  });
});

describe('ChatMessageList agent working-process affordances', () => {
  it('keeps working-process feedback only in the message trace while busy', () => {
    render(
      <ChatMessageList
        {...baseProps}
        messages={[{ ...message, status: 'streaming' }]}
        onInspect={vi.fn()}
      />,
    );

    expect(screen.queryByTestId('ai-chat-pending')).toBeNull();
    expect(screen.queryByText('正在理解你的请求…')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '收起工作过程' })).toBeInTheDocument();
  });

  it('derives a collapsible working-process trace with process content only', () => {
    render(
      <ChatMessageList
        {...baseProps}
        messages={[message]}
        onInspect={vi.fn()}
      />,
    );

    // 分析摘要 / 查看内容 / 调用工具三类过程步骤；运营卡不再列为步骤。
    expect(screen.getByText('工作过程 · 3 步')).toBeInTheDocument();
    // 已完成回复默认收起。
    expect(screen.getByRole('button', { name: '展开工作过程' })).toBeInTheDocument();

    expect(screen.getByText('分析摘要')).toBeInTheDocument();
    expect(screen.getByText('查看内容')).toBeInTheDocument();
    expect(screen.getByText('处理步骤')).toBeInTheDocument();
    expect(screen.queryByText('安全提示')).not.toBeInTheDocument();
    expect(screen.queryByText('自动执行')).not.toBeInTheDocument();
  });

  it('does not render a trace for plain text-only replies', () => {
    render(
      <ChatMessageList
        {...baseProps}
        messages={[{ ...message, blocks: [{ kind: 'text', text: '纯文本回复' }] }]}
        onInspect={vi.fn()}
      />,
    );

    expect(screen.queryByText(/工作过程/)).not.toBeInTheDocument();
  });

  it('renders a one-step trace for citation-only recall replies', () => {
    render(
      <ChatMessageList
        {...baseProps}
        messages={[{
          ...message,
          blocks: [
            { kind: 'text', text: '上周你记录了两次跑步。' },
            {
              kind: 'citations',
              citations: [
                {
                  evidenceId: 'journal-1',
                  label: '上周边记',
                  sourceType: 'journal',
                  sourceId: 'journal-1',
                },
              ],
            },
          ],
        }]}
        onInspect={vi.fn()}
      />,
    );

    expect(screen.getByText('工作过程 · 1 步')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '展开查看内容' }));
    expect(screen.getByRole('button', { name: '查看依据 上周边记' })).toBeInTheDocument();
  });

  it('does not render a trace for capture replies without process blocks', () => {
    render(
      <ChatMessageList
        {...baseProps}
        messages={[{
          ...message,
          blocks: [
            { kind: 'text', text: '我已把这段内容整理成候选项。' },
            {
              kind: 'clarification',
              questions: [
                {
                  id: 'question-capture',
                  question: '时间是哪天？',
                  selectionMode: 'single',
                  options: [
                    { id: 'option-capture-1', label: '今天', contextAppend: 'today' },
                  ],
                },
              ],
            },
          ],
        }]}
        onInspect={vi.fn()}
      />,
    );

    expect(screen.queryByText(/工作过程/)).not.toBeInTheDocument();
    expect(screen.getByText('时间是哪天？')).toBeInTheDocument();
  });

  it('copies assistant text and retries a failed turn with the original user text', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    const onRetry = vi.fn();

    const userMessage: AIChatMessage = {
      id: 'message-user',
      sessionId: 'session-1',
      role: 'user',
      createdAt: '2026-05-24T08:00:00.000Z',
      status: 'complete',
      text: '原始输入',
      blocks: [{ kind: 'text', text: '原始输入' }],
    };
    const failedMessage: AIChatMessage = {
      ...message,
      id: 'message-failed',
      status: 'failed',
      errorMessage: '模型请求失败',
      text: '出错了',
      blocks: [{ kind: 'text', text: '出错了' }],
    };

    render(
      <ChatMessageList
        {...baseProps}
        messages={[userMessage, failedMessage]}
        onInspect={vi.fn()}
        onRetry={onRetry}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '复制回复' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('出错了'));

    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(onRetry).toHaveBeenCalledWith('原始输入');
  });

  it('renders markdown in assistant text blocks while keeping user bubbles as plain text', () => {
    const userMessage: AIChatMessage = {
      id: 'message-md-user',
      sessionId: 'session-1',
      role: 'user',
      createdAt: '2026-05-24T08:00:00.000Z',
      status: 'complete',
      text: '- 不是列表\n**不是加粗**',
      blocks: [{ kind: 'text', text: '- 不是列表\n**不是加粗**' }],
    };
    const assistantMessage: AIChatMessage = {
      ...message,
      blocks: [
        {
          kind: 'text',
          text: '## 小结\n- 第一项\n- 第二项\n这是 **重点** 和 `关键词`。',
        },
      ],
    };

    const { container } = render(
      <ChatMessageList
        {...baseProps}
        messages={[userMessage, assistantMessage]}
        onInspect={vi.fn()}
      />,
    );

    // assistant 正文按 markdown-lite 排版。
    expect(screen.getByText('小结').className).toContain('aiwb-md__h2');
    expect(container.querySelectorAll('.aiwb-md__list li')).toHaveLength(2);
    expect(screen.getByText('重点').tagName).toBe('STRONG');
    expect(screen.getByText('关键词').className).toContain('aiwb-md__icode');

    // 用户气泡维持纯文本（不解析 markdown 符号）。
    const userBubbleText = container.querySelector(
      '.aiwb-msg--user .aiwb-msg__text',
    );
    expect(userBubbleText).toHaveTextContent('- 不是列表');
    expect(userBubbleText).toHaveTextContent('**不是加粗**');
    expect(container.querySelector('.aiwb-msg--user .aiwb-md__list')).toBeNull();
    expect(container.querySelector('.aiwb-msg--user strong')).toBeNull();
  });

  it('offers copy and quote-edit actions on user messages', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    const onEditUserMessage = vi.fn();
    const userMessage: AIChatMessage = {
      id: 'message-user-quote',
      sessionId: 'session-1',
      role: 'user',
      createdAt: '2026-05-24T08:00:00.000Z',
      status: 'complete',
      text: '帮我整理任务',
      blocks: [{ kind: 'text', text: '帮我整理任务' }],
    };

    render(
      <ChatMessageList
        {...baseProps}
        messages={[userMessage]}
        onInspect={vi.fn()}
        onEditUserMessage={onEditUserMessage}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '复制消息' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('帮我整理任务'));

    fireEvent.click(screen.getByRole('button', { name: '引用到输入框' }));
    expect(onEditUserMessage).toHaveBeenCalledWith('帮我整理任务');
  });

  it('does not render a second status row with rotating phase text', () => {
    render(
      <ChatMessageList
        {...baseProps}
        messages={[message]}
        onInspect={vi.fn()}
      />,
    );

    expect(screen.queryByTestId('ai-chat-pending')).toBeNull();
    expect(screen.queryByText('正在理解你的请求…')).not.toBeInTheDocument();
    expect(screen.queryByText('正在检索本地记录…')).not.toBeInTheDocument();
  });
});

describe('ChatMessageList 思考过程步骤', () => {
  const thinkingMessage: AIChatMessage = {
    ...message,
    blocks: [
      { kind: 'thinking', text: '先判断这是回忆类问题\n再去本地记录里找证据' },
      { kind: 'text', text: '上周你记录了两次跑步。' },
      {
        kind: 'citations',
        citations: [
          {
            evidenceId: 'journal-1',
            label: '上周边记',
            sourceType: 'journal',
            sourceId: 'journal-1',
          },
        ],
      },
    ],
  };

  it('auto-expands the latest thinking step and falls back to a one-line preview when collapsed', () => {
    const { rerender } = render(
      <ChatMessageList
        {...baseProps}
        messages={[{ ...thinkingMessage, status: 'streaming' }]}
        onInspect={vi.fn()}
      />,
    );

    expect(screen.getByText('正在处理…')).toBeInTheDocument();
    // 生成中最新回复自动展开：外层与思考步骤默认展开，预览行不渲染。
    expect(screen.getByRole('button', { name: '收起工作过程' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: '收起思考过程' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('region', { name: '思考过程内容' }))
      .toHaveTextContent('先判断这是回忆类问题');
    expect(screen.getByRole('region', { name: '思考过程内容' }))
      .toHaveTextContent('再去本地记录里找证据');
    expect(screen.queryByText('先判断这是回忆类问题')).not.toBeInTheDocument();

    // 生成完成后自动收起为单行摘要并切换为稳定的「工作过程 · 2 步」。
    rerender(
      <ChatMessageList
        {...baseProps}
        messages={[{ ...thinkingMessage, status: 'complete' }]}
        onInspect={vi.fn()}
      />,
    );
    expect(screen.getByText('工作过程 · 2 步')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '展开工作过程' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('先判断这是回忆类问题')).toBeInTheDocument();
  });

  it('renders the thinking full text exactly once, inside the trace region only', () => {
    render(
      <ChatMessageList
        {...baseProps}
        messages={[thinkingMessage]}
        onInspect={vi.fn()}
      />,
    );

    // 正文区只有回答文本；思考全文只出现在时间线内容体一处（不在流内重复渲染）。
    expect(screen.getByText('上周你记录了两次跑步。')).toBeInTheDocument();
    expect(screen.queryAllByText(/再去本地记录里找证据/)).toHaveLength(1);
    expect(screen.getByRole('region', { name: '思考过程内容' }))
      .toHaveTextContent('再去本地记录里找证据');
  });

  it('shows no thinking step when the message has no thinking block', () => {
    render(
      <ChatMessageList
        {...baseProps}
        messages={[{ ...message, blocks: [{ kind: 'text', text: '普通回复' }] }]}
        onInspect={vi.fn()}
      />,
    );

    expect(screen.queryByText('思考过程')).not.toBeInTheDocument();
  });

  it('keeps non-latest messages collapsed until manually expanded (非最新按角色判定)', () => {
    // 语义更新（autoExpand 角色感知）：「非最新」以最后一条 assistant 消息为准，
    // 后随的用户消息不再让旧回复收起，故此用例改用后随 assistant 消息构造非最新态。
    const followUpAssistantMessage: AIChatMessage = {
      ...message,
      id: 'message-assistant-followup',
      createdAt: '2026-05-24T09:06:00.000Z',
      text: '新一轮回复',
      blocks: [{ kind: 'text', text: '新一轮回复' }],
    };

    const { container } = render(
      <ChatMessageList
        {...baseProps}
        messages={[message, followUpAssistantMessage]}
        onInspect={vi.fn()}
      />,
    );

    // 历史回复不再是最新一条 assistant 消息：时间线保持收起，手动可展开。
    // 两条回复各有时间线，断言按消息行作用域收敛到历史那条。
    const historyArticle = container.querySelector('article[data-message-id="message-1"]');
    expect(historyArticle).not.toBeNull();
    const historyToggle = within(historyArticle as HTMLElement).getByRole('button', { name: '展开工作过程' });
    expect(historyToggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(historyToggle);
    expect(within(historyArticle as HTMLElement).getByRole('button', { name: '收起工作过程' }))
      .toHaveAttribute('aria-expanded', 'true');
  });

  it('collapses a previous reply automatically once a newer assistant turn arrives (用户消息入列不收起)', () => {
    const followUpUserMessage: AIChatMessage = {
      id: 'message-user-followup',
      sessionId: 'session-1',
      role: 'user',
      createdAt: '2026-05-24T09:05:00.000Z',
      status: 'complete',
      text: '再帮我看一眼',
      blocks: [{ kind: 'text', text: '再帮我看一眼' }],
    };
    const followUpAssistantMessage: AIChatMessage = {
      ...message,
      id: 'message-assistant-followup',
      createdAt: '2026-05-24T09:06:00.000Z',
      text: '新一轮回复',
      blocks: [{ kind: 'text', text: '新一轮回复' }],
    };

    const { rerender } = render(
      <ChatMessageList
        {...baseProps}
        messages={[{ ...message, status: 'streaming' }]}
        onInspect={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: '收起工作过程' })).toHaveAttribute('aria-expanded', 'true');

    // 用户消息（含乐观占位）入列后，仍在流式的旧回复不闪收。
    rerender(
      <ChatMessageList
        {...baseProps}
        messages={[{ ...message, status: 'streaming' }, followUpUserMessage]}
        onInspect={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: '收起工作过程' })).toHaveAttribute('aria-expanded', 'true');

    // 新的 assistant 消息入列成为最新后，旧回复自动收回。
    rerender(
      <ChatMessageList
        {...baseProps}
        messages={[{ ...message, status: 'streaming' }, followUpUserMessage, followUpAssistantMessage]}
        onInspect={vi.fn()}
      />,
    );
    expect(screen.getAllByRole('button', { name: '展开工作过程' })[0]).toHaveAttribute('aria-expanded', 'false');
  });

  it('progressively discloses long thinking text with an expand toggle', () => {
    const longThinkingMessage: AIChatMessage = {
      ...thinkingMessage,
      blocks: [
        {
          kind: 'thinking',
          text: Array.from({ length: 40 }, (_, index) => `思考第${index}行`).join('\n'),
        },
        { kind: 'text', text: '回答' },
      ],
    };
    const originalScrollHeight = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'scrollHeight',
    );
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
      configurable: true,
      get: () => 900,
    });

    try {
      render(
        <ChatMessageList
          {...baseProps}
          messages={[longThinkingMessage]}
          onInspect={vi.fn()}
        />,
      );

      // 超长思考默认收拢并出现渐进披露按钮。
      expect(document.querySelector('.aiwb-trace__thinkingbox--clamped')).not.toBeNull();
      expect(screen.getByRole('button', { name: '展开全部思考内容' })).toHaveAttribute('aria-expanded', 'false');

      fireEvent.click(screen.getByRole('button', { name: '展开全部思考内容' }));
      expect(screen.getByRole('button', { name: '收起思考内容' })).toHaveAttribute('aria-expanded', 'true');
      expect(document.querySelector('.aiwb-trace__thinking--expanded')).not.toBeNull();
      expect(document.querySelector('.aiwb-trace__thinkingbox--clamped')).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: '收起思考内容' }));
      expect(screen.getByRole('button', { name: '展开全部思考内容' })).toBeInTheDocument();
      expect(document.querySelector('.aiwb-trace__thinking--expanded')).toBeNull();
      expect(document.querySelector('.aiwb-trace__thinkingbox--clamped')).not.toBeNull();
    } finally {
      if (originalScrollHeight) {
        Object.defineProperty(HTMLElement.prototype, 'scrollHeight', originalScrollHeight);
      }
    }
  });

  it('思考超长截断尾注拆为独立弱化行，不混入滚动正文区域', () => {
    const truncatedThinkingMessage: AIChatMessage = {
      ...message,
      id: 'message-truncated-thinking',
      blocks: [
        { kind: 'thinking', text: `主体思考第一段${THINKING_TRUNCATION_SUFFIX}` },
        { kind: 'text', text: '回答' },
      ],
    };
    const { container } = render(
      <ChatMessageList
        {...baseProps}
        messages={[truncatedThinkingMessage]}
        onInspect={vi.fn()}
      />,
    );

    // 尾注渲染为 thinkingbox 内、thinking 滚动区外的独立弱化行。
    const truncatedNode = container.querySelector('.aiwb-trace__thinking-truncated');
    expect(truncatedNode).not.toBeNull();
    expect(truncatedNode?.textContent).toBe(THINKING_TRUNCATION_SUFFIX.trim());
    // 正文滚动区域只承载主文本，不再拼接尾注。
    const region = screen.getByRole('region', { name: '思考过程内容' });
    expect(region.textContent).toBe('主体思考第一段');
  });

  it('折叠态思考预览在 80 字符处截断并加省略号', () => {
    const longLine = '这'.repeat(120);
    const previewThinkingMessage: AIChatMessage = {
      ...message,
      id: 'message-preview-thinking',
      blocks: [
        { kind: 'thinking', text: `${longLine}\n第二行思考` },
        { kind: 'text', text: '回答' },
      ],
    };
    const { container } = render(
      <ChatMessageList
        {...baseProps}
        messages={[previewThinkingMessage]}
        onInspect={vi.fn()}
      />,
    );

    // 默认收起直接显示一行预览。
    const detail = container.querySelector('.aiwb-trace__detail');
    expect(detail?.textContent).toBe(`${'这'.repeat(80)}…`);
  });

  it('工作过程开关与思考步骤开关暴露 aria-controls 且指向实际存在的容器 id', () => {
    render(
      <ChatMessageList
        {...baseProps}
        messages={[thinkingMessage]}
        onInspect={vi.fn()}
      />,
    );

    const traceToggle = screen.getByRole('button', { name: '展开工作过程' });
    const traceRevealId = traceToggle.getAttribute('aria-controls');
    expect(traceRevealId).toBeTruthy();
    expect(document.getElementById(traceRevealId ?? '')).not.toBeNull();

    const stepToggle = screen.getByRole('button', { name: '展开思考过程' });
    const stepRevealId = stepToggle.getAttribute('aria-controls');
    expect(stepRevealId).toBeTruthy();
    expect(document.getElementById(stepRevealId ?? '')).not.toBeNull();
  });
});

describe('ChatMessageList 流式占位收口与过程状态（占位/正式消息共用同一 id）', () => {
  it('同一 id 从 streaming 收口为 complete 时思考步骤保持手动收起状态（不弹回）', () => {
    const streamingMessage: AIChatMessage = {
      id: 'ai-chat:1',
      sessionId: 'session-1',
      role: 'assistant',
      createdAt: '2026-05-24T09:00:00.000Z',
      status: 'streaming',
      text: '部分正文',
      blocks: [
        { kind: 'thinking', text: '流式思考中' },
        { kind: 'text', text: '部分正文' },
      ],
    };

    const { rerender } = render(
      <ChatMessageList
        {...baseProps}
        messages={[streamingMessage]}
        onInspect={vi.fn()}
      />,
    );

    // 占位阶段：最新回复时间线与思考步骤默认展开；用户手动收起思考步骤。
    expect(screen.getByRole('button', { name: '收起思考过程' })).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(screen.getByRole('button', { name: '收起思考过程' }));
    expect(screen.getByRole('button', { name: '展开思考过程' })).toHaveAttribute('aria-expanded', 'false');

    // 收口：同一 id、status complete 的正式消息重渲染。React 按 key 调和保留组件
    // 实例，手动收起状态（stepsTouched）不丢失——若 id 变化引发重挂载则会弹回展开。
    const completedMessage: AIChatMessage = {
      ...streamingMessage,
      status: 'complete',
      text: '正式回复全文',
      blocks: [
        { kind: 'thinking', text: '完整思考内容' },
        { kind: 'text', text: '正式回复全文' },
      ],
    };
    rerender(
      <ChatMessageList
        {...baseProps}
        messages={[completedMessage]}
        onInspect={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: '展开思考过程' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: '收起思考过程' })).toBeNull();
    expect(screen.getByText('正式回复全文')).toBeInTheDocument();
  });

  it('streaming 空正文占位在三点动画旁展示 streamStatus，无状态时渲染与现状一致', () => {
    const settledMessage: AIChatMessage = {
      id: 'message-settled-status',
      sessionId: 'session-1',
      role: 'assistant',
      createdAt: '2026-05-24T08:58:00.000Z',
      status: 'complete',
      text: '历史回复',
      blocks: [{ kind: 'text', text: '历史回复' }],
    };
    const streamingWithStatus: AIChatMessage = {
      id: 'ai-chat:2',
      sessionId: 'session-1',
      role: 'assistant',
      createdAt: '2026-05-24T09:00:00.000Z',
      status: 'streaming',
      text: '',
      streamStatus: '正在检索本地记录…',
      blocks: [{ kind: 'text', text: '' }],
    };

    const { rerender } = render(
      <ChatMessageList
        {...baseProps}
        messages={[settledMessage, streamingWithStatus]}
        onInspect={vi.fn()}
      />,
    );
    const pending = screen.getByTestId('ai-chat-streaming-empty');
    const statusNode = pending.querySelector('.aiwb-pending__status');
    expect(statusNode).not.toBeNull();
    expect(statusNode?.textContent).toBe('正在检索本地记录…');

    // 无 streamStatus 的占位：不渲染状态行（现状不变）。
    const streamingBare: AIChatMessage = { ...streamingWithStatus, id: 'ai-chat:3', streamStatus: undefined };
    rerender(
      <ChatMessageList
        {...baseProps}
        messages={[settledMessage, streamingBare]}
        onInspect={vi.fn()}
      />,
    );
    expect(screen.getByTestId('ai-chat-streaming-empty').querySelector('.aiwb-pending__status')).toBeNull();
  });
});

describe('ChatMessageList 工具调用明细、存入笔记与待确认操作卡', () => {
  afterEach(() => {
    aiAssistantRenderCounters.chatMessageItem = 0;
  });

  it('renders structured tool-call details and Chinese status badges when expanded', () => {
    const toolMessage: AIChatMessage = {
      id: 'msg-tools-detail',
      sessionId: 'session-1',
      role: 'assistant',
      createdAt: '2026-12-11T09:00:00.000Z',
      status: 'complete',
      text: '已核对数据。',
      blocks: [
        {
          kind: 'tool-call',
          toolCalls: [
            {
              id: 'tc-ok',
              toolName: 'read_tasks',
              status: 'succeeded',
              startedAt: '2026-12-11T09:00:00.000Z',
              argumentSummary: 'date=2026-12-11',
              resultSummary: '共找到 4 项任务',
            },
            {
              id: 'tc-running',
              toolName: 'read_sleep',
              status: 'running',
              startedAt: '2026-12-11T09:00:01.000Z',
            },
            {
              id: 'tc-pending',
              toolName: 'read_focus',
              status: 'pending',
              startedAt: '2026-12-11T09:00:02.000Z',
            },
            {
              id: 'tc-failed',
              toolName: 'web.search',
              status: 'failed',
              startedAt: '2026-12-11T09:00:03.000Z',
              errorMessage: '网络超时',
            },
            {
              id: 'tc-blocked',
              toolName: 'tasks.hard_delete',
              status: 'blocked',
              startedAt: '2026-12-11T09:00:04.000Z',
              errorMessage: '高风险操作已拦截',
            },
          ],
        },
        { kind: 'text', text: '已核对数据。' },
      ],
    };

    render(
      <ChatMessageList
        {...baseProps}
        messages={[toolMessage]}
        onInspect={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '展开处理步骤' }));

    const okCard = screen.getByTestId('ai-chat-tool-call-tc-ok');
    expect(within(okCard).getByText('共找到 4 项任务')).toBeInTheDocument();
    expect(within(okCard).getByText('已完成')).toBeInTheDocument();
    expect(within(okCard).queryByText('read_tasks')).toBeNull();
    expect(within(okCard).queryByText(/参数：/)).toBeNull();

    expect(within(screen.getByTestId('ai-chat-tool-call-tc-running')).getByText('进行中')).toBeInTheDocument();
    expect(within(screen.getByTestId('ai-chat-tool-call-tc-pending')).getByText('等待确认')).toBeInTheDocument();

    // STR-08：同批工具无论成功、失败或被拦截一律全部列出，并保留大白话原因。
    const failedCard = screen.getByTestId('ai-chat-tool-call-tc-failed');
    expect(within(failedCard).getByText('未完成')).toBeInTheDocument();
    expect(within(failedCard).getByText('网络超时')).toBeInTheDocument();
    const blockedCard = screen.getByTestId('ai-chat-tool-call-tc-blocked');
    expect(within(blockedCard).getByText('已暂停')).toBeInTheDocument();
    expect(within(blockedCard).getByText('高风险操作已拦截')).toBeInTheDocument();
  });

  it('shows a single gentle fallback step when all tool calls failed or were blocked', () => {
    const failedOnlyMessage: AIChatMessage = {
      id: 'msg-tools-all-failed',
      sessionId: 'session-1',
      role: 'assistant',
      createdAt: '2026-12-11T09:05:00.000Z',
      status: 'complete',
      text: '暂时没查到对应资料。',
      blocks: [
        {
          kind: 'tool-call',
          toolCalls: [
            {
              id: 'tc-f1',
              toolName: 'web.search',
              status: 'failed',
              startedAt: '2026-12-11T09:05:00.000Z',
              errorMessage: 'network:timeout',
            },
            {
              id: 'tc-b1',
              toolName: 'tasks.hard_delete',
              status: 'blocked',
              startedAt: '2026-12-11T09:05:01.000Z',
              errorMessage: 'Tier C blocked',
            },
          ],
        },
        { kind: 'text', text: '暂时没查到对应资料。' },
      ],
    };

    render(
      <ChatMessageList
        {...baseProps}
        messages={[failedOnlyMessage]}
        onInspect={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '展开处理步骤' }));
    // STR-08：全失败时同样逐条列出并保留大白话原因，不再截断成单条泛化兜底。
    const firstFailedCard = screen.getByTestId('ai-chat-tool-call-tc-f1');
    const secondBlockedCard = screen.getByTestId('ai-chat-tool-call-tc-b1');
    expect(within(firstFailedCard).getByText('未完成')).toBeInTheDocument();
    expect(within(secondBlockedCard).getByText('已暂停')).toBeInTheDocument();
    expect(within(firstFailedCard).getByRole('alert')).toBeInTheDocument();
    expect(within(secondBlockedCard).getByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText(/network:timeout|Tier C|web\.search|tasks\.hard_delete/)).toBeNull();
  });

  it('shows save-to-note button only on completed non-empty assistant messages', () => {
    const onSaveToNote = vi.fn();
    const userMsg: AIChatMessage = {
      id: 'msg-user-note',
      sessionId: 'session-1',
      role: 'user',
      createdAt: '2026-12-11T09:00:00.000Z',
      status: 'complete',
      text: '帮我总结重点',
      blocks: [{ kind: 'text', text: '帮我总结重点' }],
    };
    const completeAssistant: AIChatMessage = {
      id: 'msg-assistant-ok',
      sessionId: 'session-1',
      role: 'assistant',
      createdAt: '2026-12-11T09:00:05.000Z',
      status: 'complete',
      text: '这是整理好的复习要点。',
      blocks: [{ kind: 'text', text: '这是整理好的复习要点。' }],
    };
    const streamingAssistant: AIChatMessage = {
      id: 'msg-assistant-streaming',
      sessionId: 'session-1',
      role: 'assistant',
      createdAt: '2026-12-11T09:00:06.000Z',
      status: 'streaming',
      text: '正在输出中',
      blocks: [{ kind: 'text', text: '正在输出中' }],
    };
    const failedAssistant: AIChatMessage = {
      id: 'msg-assistant-failed',
      sessionId: 'session-1',
      role: 'assistant',
      createdAt: '2026-12-11T09:00:07.000Z',
      status: 'failed',
      text: '中途失败',
      blocks: [{ kind: 'text', text: '中途失败' }],
    };
    const emptyAssistant: AIChatMessage = {
      id: 'msg-assistant-empty',
      sessionId: 'session-1',
      role: 'assistant',
      createdAt: '2026-12-11T09:00:08.000Z',
      status: 'complete',
      text: '   ',
      blocks: [{ kind: 'text', text: '   ' }],
    };

    render(
      <ChatMessageList
        {...baseProps}
        messages={[userMsg, completeAssistant, streamingAssistant, failedAssistant, emptyAssistant]}
        onInspect={vi.fn()}
        onSaveToNote={onSaveToNote}
      />,
    );

    const saveButtons = screen.getAllByRole('button', { name: '存入笔记' });
    expect(saveButtons).toHaveLength(1);
    const saveByTestId = screen.getAllByTestId('ai-msg-save-to-note');
    expect(saveByTestId).toHaveLength(1);
    expect(saveByTestId[0]).toBe(saveButtons[0]);

    fireEvent.click(saveByTestId[0]);
    expect(onSaveToNote).toHaveBeenCalledTimes(1);
    expect(onSaveToNote).toHaveBeenCalledWith({
      messageId: 'msg-assistant-ok',
      content: '这是整理好的复习要点。',
    });
  });

  it('omits ai-msg-save-to-note when onSaveToNote callback is not provided', () => {
    const completeAssistant: AIChatMessage = {
      id: 'msg-assistant-no-cb',
      sessionId: 'session-1',
      role: 'assistant',
      createdAt: '2026-12-11T09:00:05.000Z',
      status: 'complete',
      text: '已完成内容',
      blocks: [{ kind: 'text', text: '已完成内容' }],
    };

    render(
      <ChatMessageList
        {...baseProps}
        messages={[completeAssistant]}
        onInspect={vi.fn()}
      />,
    );

    expect(screen.queryByTestId('ai-msg-save-to-note')).not.toBeInTheDocument();
  });

  it('renders AgentPendingApprovalCard inline on matching awaiting_approval assistant message and keeps historical rows memoized during streaming', () => {
    const onApproveAgentRun = vi.fn();
    const onRejectAgentRun = vi.fn();
    const onRefreshAgentConflict = vi.fn();
    const onSaveToNote = vi.fn();
    const onInspect = vi.fn();

    const settledAssistant: AIChatMessage = {
      id: 'msg-settled-approval',
      sessionId: 'session-1',
      role: 'assistant',
      createdAt: '2026-12-11T08:50:00.000Z',
      status: 'complete',
      text: '请确认以下操作。',
      blocks: [{ kind: 'text', text: '请确认以下操作。' }],
    };
    const streamingInitial: AIChatMessage = {
      id: 'msg-streaming-new',
      sessionId: 'session-1',
      role: 'assistant',
      createdAt: '2026-12-11T09:00:00.000Z',
      status: 'streaming',
      text: '',
      blocks: [{ kind: 'text', text: '' }],
    };

    const pendingRuns: AgentPendingRunSummary[] = [
      {
        runId: 'run-awaiting-1',
        sessionId: 'session-1',
        assistantMessageId: 'msg-settled-approval',
        status: 'awaiting_approval',
        expiresAt: '2099-01-01T00:00:00.000Z',
        createdAt: '2026-12-11T08:50:00.000Z',
        updatedAt: '2026-12-11T08:50:00.000Z',
        pendingActions: [
          {
            toolCallId: 'tc-del-1',
            toolName: 'task.delete',
            riskTier: 'tier_b',
            label: '删除旧任务',
            summary: '移入回收站：过期提醒',
            args: { title: '过期提醒' },
            expectedVersions: [],
            idempotencyKey: 'idem-del-1',
          },
        ],
      },
      {
        runId: 'run-rejected-2',
        sessionId: 'session-1',
        assistantMessageId: 'msg-settled-approval',
        status: 'rejected',
        expiresAt: '2099-01-01T00:00:00.000Z',
        createdAt: '2026-12-11T08:40:00.000Z',
        updatedAt: '2026-12-11T08:45:00.000Z',
        pendingActions: [],
      },
    ];
    const conflictByRunId = {
      'run-awaiting-1': '数据版本已更新',
    };

    const stableShared = {
      executions: [] as AIActionExecution[],
      runtimeMode: 'standard' as const,
      onInspect,
      onUndoExecution: vi.fn(),
      onAnswerClarification: vi.fn(),
      onSaveToNote,
      pendingAgentRuns: pendingRuns,
      onApproveAgentRun,
      onRejectAgentRun,
      agentConflictByRunId: conflictByRunId,
      onRefreshAgentConflict,
    };

    const { rerender } = render(
      <ChatMessageList
        {...stableShared}
        messages={[settledAssistant, streamingInitial]}
      />,
    );

    expect(screen.getByTestId('ai-agent-pending-approval-run-awaiting-1')).toBeInTheDocument();
    expect(screen.queryByTestId('ai-agent-pending-approval-run-rejected-2')).toBeNull();
    expect(screen.getByText('数据版本已更新')).toBeInTheDocument();

    aiAssistantRenderCounters.chatMessageItem = 0;

    const streamingUpdated: AIChatMessage = {
      ...streamingInitial,
      text: '新流式回复',
      blocks: [{ kind: 'text', text: '新流式回复' }],
    };
    rerender(
      <ChatMessageList
        {...stableShared}
        messages={[settledAssistant, streamingUpdated]}
      />,
    );

    expect(aiAssistantRenderCounters.chatMessageItem).toBe(1);

    // 流内含可编辑字段的待审批卡支持逐项勾选与直接确认执行，不重复出现输入框，也可跳转右栏工作台细调
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByRole('checkbox', { name: '删除旧任务' })).toBeChecked();
    // AI-UX-006：冲突态禁用「确认执行」，优先突出「刷新最新数据」。
    expect(screen.getByRole('button', { name: '确认执行' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '在工作台细调' }));
    expect(onInspect).toHaveBeenCalledWith({ tab: 'actions' });

    fireEvent.click(screen.getByRole('button', { name: '刷新最新数据' }));
    expect(onRefreshAgentConflict).toHaveBeenCalledWith('run-awaiting-1');
  });

  it('deduplicates repeated error text across blocks and error footer on failed turns (ISS-048)', () => {
    const rateLimitText = '请求太频繁了，请稍等片刻再试。';
    const userMessage: AIChatMessage = {
      id: 'msg-u-429',
      sessionId: 'session-1',
      role: 'user',
      createdAt: '2026-12-17T09:33:00.000Z',
      text: '帮我查一下今天还有什么任务',
      blocks: [{ kind: 'text', text: '帮我查一下今天还有什么任务' }],
      status: 'complete',
    };
    const failed429Message: AIChatMessage = {
      id: 'msg-a-429',
      sessionId: 'session-1',
      role: 'assistant',
      createdAt: '2026-12-17T09:33:01.000Z',
      status: 'failed',
      text: rateLimitText,
      blocks: [
        { kind: 'text', text: rateLimitText },
        { kind: 'warning', warnings: [rateLimitText] },
      ],
      errorMessage: rateLimitText,
    };

    render(
      <ChatMessageList
        {...baseProps}
        messages={[userMessage, failed429Message]}
        onInspect={vi.fn()}
        onRetry={vi.fn()}
      />,
    );

    expect(screen.getAllByText(rateLimitText)).toHaveLength(1);
    expect(screen.getByRole('button', { name: '重试' })).toBeInTheDocument();
  });

  it('renders context-cleared separator after the last contextExcluded message (ISS-051)', () => {
    const baseUser: AIChatMessage = {
      id: 'msg-ctx-u1',
      sessionId: 'session-1',
      role: 'user',
      createdAt: '2026-12-17T10:00:00.000Z',
      text: '第一轮老对话',
      blocks: [{ kind: 'text', text: '第一轮老对话' }],
      status: 'complete',
    };
    const baseAssistant: AIChatMessage = {
      id: 'msg-ctx-a1',
      sessionId: 'session-1',
      role: 'assistant',
      createdAt: '2026-12-17T10:00:02.000Z',
      text: '第一轮老回复',
      blocks: [{ kind: 'text', text: '第一轮老回复' }],
      status: 'complete',
    };

    const { rerender, container } = render(
      <ChatMessageList
        {...baseProps}
        messages={[baseUser, baseAssistant]}
        onInspect={vi.fn()}
      />,
    );
    expect(screen.queryByTestId('ai-chat-context-divider')).toBeNull();

    // 1) 点击清空上下文后，所有历史标为 contextExcluded，底部立即出现明确分割线
    rerender(
      <ChatMessageList
        {...baseProps}
        messages={[
          { ...baseUser, contextExcluded: true },
          { ...baseAssistant, contextExcluded: true },
        ]}
        onInspect={vi.fn()}
      />,
    );

    expect(screen.getByTestId('ai-chat-context-divider')).toHaveTextContent('已清空上下文 · 以上对话不再带入后续回复');
    expect(container.querySelectorAll('.aiwb-msg--context-excluded')).toHaveLength(2);

    // 2) 清空后继续发起新追问，分割线停留在新旧消息交界处（仅 1 条）
    const freshUser: AIChatMessage = {
      id: 'msg-ctx-u2',
      sessionId: 'session-1',
      role: 'user',
      createdAt: '2026-12-17T10:01:00.000Z',
      text: '新上下文提问',
      blocks: [{ kind: 'text', text: '新上下文提问' }],
      status: 'complete',
    };
    rerender(
      <ChatMessageList
        {...baseProps}
        messages={[
          { ...baseUser, contextExcluded: true },
          { ...baseAssistant, contextExcluded: true },
          freshUser,
        ]}
        onInspect={vi.fn()}
      />,
    );

    const dividers = screen.getAllByTestId('ai-chat-context-divider');
    expect(dividers).toHaveLength(1);
    const children = Array.from(container.querySelector('.aiwb-thread')?.children ?? []);
    expect(children[1]).toHaveAttribute('data-message-id', 'msg-ctx-a1');
    expect(children[2]).toHaveAttribute('data-testid', 'ai-chat-context-divider');
    expect(children[3]).toHaveAttribute('data-message-id', 'msg-ctx-u2');
    expect(children[3]).not.toHaveClass('aiwb-msg--context-excluded');
  });

  it('passes busyAgentRunIds to pending approval cards (AI-07)', () => {
    const pendingRun: AgentPendingRunSummary = {
      runId: 'run-busy-1',
      sessionId: 'session-1',
      assistantMessageId: 'msg-busy-a1',
      status: 'awaiting_approval',
      expiresAt: '2099-01-01T00:00:00.000Z',
      createdAt: '2026-12-17T10:00:00.000Z',
      updatedAt: '2026-12-17T10:00:00.000Z',
      pendingActions: [
        {
          toolCallId: 'tc-1',
          toolName: 'task.create',
          riskTier: 'tier_b',
          label: '新建任务',
          summary: '创建任务',
          args: { title: '测试' },
          expectedVersions: [],
          idempotencyKey: 'idem-1',
        },
      ],
    };
    const msgWithAction: AIChatMessage = {
      id: 'msg-busy-a1',
      sessionId: 'session-1',
      role: 'assistant',
      createdAt: '2026-12-17T10:00:00.000Z',
      status: 'complete',
      blocks: [{ kind: 'text', text: '请确认创建任务' }],
    };

    render(
      <ChatMessageList
        messages={[msgWithAction]}
        executions={[]}
        runtimeMode="standard"
        pendingAgentRuns={[pendingRun]}
        busyAgentRunIds={new Set(['run-busy-1'])}
        onInspect={vi.fn()}
        onUndoExecution={vi.fn()}
        onAnswerClarification={vi.fn()}
        onApproveAgentRun={vi.fn()}
        onRejectAgentRun={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: '确认执行' })).toBeDisabled();
    // AI-UX-006：执行中允许只读跳转工作台查看细节。
    expect(screen.getByRole('button', { name: '在工作台细调' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '取消操作' })).toBeDisabled();
  });

  it('copies derived savableText when message.text is undefined, hides CopyButton when empty, and marks streaming rows pending', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const blockOnlyAssistant: AIChatMessage = {
      id: 'msg-block-only',
      sessionId: 'session-1',
      role: 'assistant',
      createdAt: '2026-12-17T10:00:00.000Z',
      status: 'complete',
      blocks: [{ kind: 'text', text: '仅块正文' }],
    };
    const streamingAssistant: AIChatMessage = {
      id: 'msg-streaming-row',
      sessionId: 'session-1',
      role: 'assistant',
      createdAt: '2026-12-17T10:01:00.000Z',
      status: 'streaming',
      blocks: [{ kind: 'text', text: '   ' }],
    };

    const { container } = render(
      <ChatMessageList
        {...baseProps}
        messages={[blockOnlyAssistant, streamingAssistant]}
        onInspect={vi.fn()}
      />,
    );

    const streamingArticle = container.querySelector('[data-message-id="msg-streaming-row"]');
    expect(streamingArticle).toHaveClass('aiwb-msg--pending');

    // 空文本消息不渲染复制按钮，只剩 blockOnlyAssistant 的复制按钮
    const copyButtons = screen.getAllByRole('button', { name: '复制回复' });
    expect(copyButtons).toHaveLength(1);
    fireEvent.click(copyButtons[0]);

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('仅块正文'));
    expect(copyButtons[0].querySelector('[data-figma-icon="check"]')).not.toBeNull();
  });

  it('renders subtle quickMode badge on user messages and forwards quickMode on edit and retry (Round 6)', () => {
    const quickMode = {
      id: 'weekly-reflection' as const,
      label: '本周复盘',
      skillName: 'reflection-and-insights',
    };
    const userMsg: AIChatMessage = {
      id: 'msg-user-mode',
      sessionId: 'session-1',
      role: 'user',
      createdAt: '2026-12-21T08:00:00.000Z',
      text: '这周重点看睡眠',
      status: 'complete',
      blocks: [{ kind: 'text', text: '这周重点看睡眠' }],
      quickMode,
    };
    const failedAssistant: AIChatMessage = {
      id: 'msg-assistant-failed-mode',
      sessionId: 'session-1',
      role: 'assistant',
      createdAt: '2026-12-21T08:00:05.000Z',
      text: '请求失败',
      status: 'failed',
      errorMessage: '网络超时',
      blocks: [],
    };
    const onRetry = vi.fn();
    const onEditUserMessage = vi.fn();

    render(
      <ChatMessageList
        {...baseProps}
        messages={[userMsg, failedAssistant]}
        onInspect={vi.fn()}
        onRetry={onRetry}
        onEditUserMessage={onEditUserMessage}
      />,
    );

    const badge = screen.getByTestId('ai-msg-mode-badge');
    expect(badge).toHaveTextContent('本周复盘');
    expect(badge).toHaveAttribute('data-mode-id', 'weekly-reflection');

    fireEvent.click(screen.getByRole('button', { name: '引用到输入框' }));
    expect(onEditUserMessage).toHaveBeenCalledWith('这周重点看睡眠', quickMode);

    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(onRetry).toHaveBeenCalledWith('这周重点看睡眠', quickMode);
  });

  it('omits avatar on assistant messages while keeping user message avatar', () => {
    const userMsg: AIChatMessage = {
      id: 'msg-user-avatar-check',
      sessionId: 'session-1',
      role: 'user',
      createdAt: '2026-12-21T08:00:00.000Z',
      text: '帮我看一下今天安排',
      status: 'complete',
      blocks: [{ kind: 'text', text: '帮我看一下今天安排' }],
    };
    const completeAssistant: AIChatMessage = {
      id: 'msg-assistant-avatar-complete',
      sessionId: 'session-1',
      role: 'assistant',
      createdAt: '2026-12-21T08:00:03.000Z',
      text: '这是今天的安排建议。',
      status: 'complete',
      blocks: [{ kind: 'text', text: '这是今天的安排建议。' }],
    };
    const streamingAssistant: AIChatMessage = {
      id: 'msg-assistant-avatar-streaming',
      sessionId: 'session-1',
      role: 'assistant',
      createdAt: '2026-12-21T08:00:06.000Z',
      text: '',
      status: 'streaming',
      blocks: [{ kind: 'text', text: '' }],
    };

    const { container } = render(
      <ChatMessageList
        {...baseProps}
        messages={[userMsg, completeAssistant, streamingAssistant]}
        onInspect={vi.fn()}
      />,
    );

    const userArticle = container.querySelector('article[data-message-id="msg-user-avatar-check"]');
    const completeArticle = container.querySelector('article[data-message-id="msg-assistant-avatar-complete"]');
    const streamingArticle = container.querySelector('article[data-message-id="msg-assistant-avatar-streaming"]');

    expect(userArticle?.querySelector('.aiwb-avatar--user')).not.toBeNull();
    expect(completeArticle?.querySelector('.aiwb-avatar')).toBeNull();
    expect(completeArticle?.querySelector('.aiwb-avatar--assistant')).toBeNull();
    expect(streamingArticle?.querySelector('.aiwb-avatar')).toBeNull();
    expect(streamingArticle?.querySelector('.aiwb-avatar--assistant')).toBeNull();
  });

  it('renders multi-step thinking and individual tool summary steps interleaved in chronological timeline order', () => {
    const multiStepMessage: AIChatMessage = {
      id: 'msg-multi-timeline',
      sessionId: 'session-1',
      role: 'assistant',
      createdAt: '2026-12-24T09:00:00.000Z',
      status: 'complete',
      text: '已经核对并创建了复习任务。',
      blocks: [
        { kind: 'thinking', text: '第一步思考：先查看今日快照确认时间空档。', step: 0 },
        {
          kind: 'tool-call',
          step: 0,
          toolCalls: [
            {
              id: 'tc-snap-0',
              toolName: 'context.get_daily_snapshot',
              status: 'succeeded',
              startedAt: '2026-12-24T09:00:00.000Z',
              step: 0,
              resultSummary: '核对了当天的日程与状态',
            },
          ],
        },
        { kind: 'thinking', text: '第二步思考：下午有空，立即创建复习高数待办。', step: 1 },
        {
          kind: 'tool-call',
          step: 1,
          toolCalls: [
            {
              id: 'tc-task-1',
              toolName: 'task.create',
              status: 'succeeded',
              startedAt: '2026-12-24T09:00:01.000Z',
              step: 1,
              resultSummary: '已创建待办「复习高数」',
            },
          ],
        },
        { kind: 'thinking', text: '第三步思考：创建成功，准备简洁汇报。', step: 2 },
        { kind: 'text', text: '已经核对并创建了复习任务。' },
      ],
    };

    const { container } = render(
      <ChatMessageList
        {...baseProps}
        messages={[multiStepMessage]}
        onInspect={vi.fn()}
      />,
    );

    expect(screen.getByText('工作过程 · 5 步')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '展开工作过程' }));

    const stepNodes = Array.from(container.querySelectorAll('.aiwb-trace__step'));
    expect(stepNodes).toHaveLength(5);
    expect(stepNodes.map((node) => node.getAttribute('data-step-kind'))).toEqual([
      'thinking',
      'tool',
      'thinking',
      'tool',
      'thinking',
    ]);

    expect(screen.getByRole('button', { name: '展开思考过程 1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '展开思考过程 2' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '展开思考过程 3' })).toBeInTheDocument();
    expect(screen.getByText('核对了当天的日程与状态')).toBeInTheDocument();
    expect(screen.getByText('已创建待办「复习高数」')).toBeInTheDocument();

    // 独立展开第 2 次思考，不影响第 1 次思考折叠状态
    fireEvent.click(screen.getByRole('button', { name: '展开思考过程 2' }));
    expect(screen.getByRole('button', { name: '收起思考过程 2' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: '展开思考过程 1' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('第二步思考：下午有空，立即创建复习高数待办。')).toBeInTheDocument();
  });

  it('renders inline CompletedActionsCard below the assistant reply with single undo and batch undo-all actions', () => {
    const onUndoExecution = vi.fn();
    const onUndoMultipleExecutions = vi.fn();
    const assistantMsg: AIChatMessage = {
      id: 'msg-with-actions',
      sessionId: 'session-1',
      role: 'assistant',
      createdAt: '2026-12-24T09:05:00.000Z',
      status: 'complete',
      text: '已帮你记录饮水并新建待办。',
      blocks: [{ kind: 'text', text: '已帮你记录饮水并新建待办。' }],
    };
    const msgExecutions: AIActionExecution[] = [
      {
        id: 'exec-create-1',
        proposalId: 'agent-call:c1',
        sessionId: 'session-1',
        messageId: 'msg-with-actions',
        executedAt: '2026-12-24T09:05:00.000Z',
        executor: 'auto',
        commandName: 'task.create',
        resultSummary: '已创建待办「背单词」',
        undoAvailable: true,
      },
      {
        id: 'exec-update-2',
        proposalId: 'agent-call:c2',
        sessionId: 'session-1',
        messageId: 'msg-with-actions',
        executedAt: '2026-12-24T09:05:01.000Z',
        executor: 'auto',
        commandName: 'water.setAmount',
        resultSummary: '已记录今日饮水 500ml',
        undoAvailable: true,
      },
    ];

    render(
      <ChatMessageList
        {...baseProps}
        executions={msgExecutions}
        messages={[assistantMsg]}
        onInspect={vi.fn()}
        onUndoExecution={onUndoExecution}
        onUndoMultipleExecutions={onUndoMultipleExecutions}
      />,
    );

    const card = screen.getByTestId('ai-completed-actions-card');
    expect(within(card).getByText('已完成 2 项操作')).toBeInTheDocument();
    expect(within(card).getByText('新增')).toBeInTheDocument();
    expect(within(card).getByText('更新')).toBeInTheDocument();
    expect(within(card).getByText('已创建待办「背单词」')).toBeInTheDocument();
    expect(within(card).getByText('已记录今日饮水 500ml')).toBeInTheDocument();

    fireEvent.click(within(card).getByTestId('ai-completed-action-undo-exec-create-1'));
    expect(onUndoExecution).toHaveBeenCalledWith('exec-create-1');

    fireEvent.click(within(card).getByTestId('ai-completed-actions-undo-all'));
    expect(onUndoMultipleExecutions).toHaveBeenCalledWith(['exec-create-1', 'exec-update-2']);
  });

  it('shows dynamic streaming header without duplicate pending pill, freezes duration on completion, and renders regenerate & open-target actions', () => {
    const onRetry = vi.fn();
    const onNavigateToExecutionTarget = vi.fn();
    const userMsg: AIChatMessage = {
      id: 'u-r2-1',
      sessionId: 'session-1',
      role: 'user',
      createdAt: '2026-12-24T10:00:00.000Z',
      status: 'complete',
      text: '帮我记一下今天喝水 500ml 并建个复习待办',
      blocks: [{ kind: 'text', text: '帮我记一下今天喝水 500ml 并建个复习待办' }],
    };
    const streamingAssistant: AIChatMessage = {
      id: 'a-r2-1',
      sessionId: 'session-1',
      role: 'assistant',
      createdAt: '2026-12-24T10:00:01.000Z',
      status: 'streaming',
      streamStatus: '正在记录饮水…',
      text: '',
      blocks: [
        { kind: 'thinking', step: 0, text: '先检查今日饮水与任务列表。' },
        {
          kind: 'tool-call',
          step: 0,
          toolCalls: [
            {
              id: 'tc-live-1',
              toolName: 'water.setAmount',
              status: 'running',
              step: 0,
              startedAt: '2026-12-24T10:00:01.000Z',
            },
          ],
        },
      ],
    };

    const { rerender } = render(
      <ChatMessageList
        {...baseProps}
        messages={[userMsg, streamingAssistant]}
        onInspect={vi.fn()}
        onRetry={onRetry}
        onNavigateToExecutionTarget={onNavigateToExecutionTarget}
      />,
    );

    // 已有工作过程步骤时不再重复显示底部「正在生成…」占位条
    expect(screen.queryByTestId('ai-chat-streaming-empty')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '收起工作过程' })).toHaveAttribute('data-streaming', 'true');
    expect(screen.queryByTestId('ai-msg-regenerate')).not.toBeInTheDocument();

    const completedExecutions: AIActionExecution[] = [
      {
        id: 'exec-open-task',
        proposalId: 'agent-call:open-task',
        sessionId: 'session-1',
        messageId: 'a-r2-1',
        executedAt: '2026-12-24T10:00:05.000Z',
        executor: 'auto',
        commandName: 'task.create',
        resultSummary: '已创建待办「高数复习」',
        undoAvailable: true,
      },
      {
        id: 'exec-delete-task',
        proposalId: 'agent-call:del-task',
        sessionId: 'session-1',
        messageId: 'a-r2-1',
        executedAt: '2026-12-24T10:00:05.000Z',
        executor: 'auto',
        commandName: 'task.softDelete',
        resultSummary: '已删除旧待办',
        undoAvailable: true,
      },
    ];

    rerender(
      <ChatMessageList
        {...baseProps}
        executions={completedExecutions}
        messages={[
          userMsg,
          {
            ...streamingAssistant,
            status: 'complete',
            durationMs: 4200,
            text: '已经帮你完成记录与待办创建。',
            blocks: [
              ...streamingAssistant.blocks,
              { kind: 'text', text: '已经帮你完成记录与待办创建。' },
            ],
          },
        ]}
        onInspect={vi.fn()}
        onRetry={onRetry}
        onNavigateToExecutionTarget={onNavigateToExecutionTarget}
      />,
    );

    // 完成后恢复稳定的「工作过程 · N 步」并附带耗时
    expect(screen.getByText('工作过程 · 2 步')).toBeInTheDocument();
    expect(screen.getByTestId('ai-trace-duration')).toHaveTextContent('4 秒');

    // 最新已完成回复展示「重新生成」按钮并复用前序用户输入
    const regenBtn = screen.getByTestId('ai-msg-regenerate');
    fireEvent.click(regenBtn);
    expect(onRetry).toHaveBeenCalledWith('帮我记一下今天喝水 500ml 并建个复习待办');

    // 非删除操作提供「去查看」直达按钮，删除类操作不显示直达按钮
    const openTaskBtn = screen.getByTestId('ai-completed-action-open-exec-open-task');
    fireEvent.click(openTaskBtn);
    expect(onNavigateToExecutionTarget).toHaveBeenCalledWith(
      { kind: 'page', pageKey: '2', label: '去查看' },
      completedExecutions[0],
    );
    expect(screen.queryByTestId('ai-completed-action-open-exec-delete-task')).not.toBeInTheDocument();
  });
});

describe('ChatMessageList 边界与极限加固（单调计时 / 流式渐入 / 上下文边界 / UTF-16 安全截断 / 样式类合同）', () => {
  it('uses monotonic performance.now() for ActivityTrace elapsed timer without jumping on Tier B approval pause', () => {
    vi.useFakeTimers();
    try {
      const createdAtIso = '2026-12-24T10:00:00.000Z';
      vi.setSystemTime(new Date(createdAtIso));

      const baseMsg: AIChatMessage = {
        id: 'msg-monotonic-timer',
        sessionId: 'session-1',
        role: 'assistant',
        createdAt: createdAtIso,
        status: 'streaming',
        text: '',
        blocks: [{ kind: 'thinking', text: '正在分析…' }],
      };

      const { rerender } = render(
        <ChatMessageList
          {...baseProps}
          messages={[baseMsg]}
          onInspect={vi.fn()}
        />,
      );

      // 第一阶段运行 3 秒。
      act(() => {
        vi.advanceTimersByTime(3000);
      });
      expect(screen.getByTestId('ai-trace-duration')).toHaveTextContent('3 秒');

      // 暂停等待 Tier B 审批 2 分钟（120 秒）。
      rerender(
        <ChatMessageList
          {...baseProps}
          messages={[{ ...baseMsg, status: 'complete', durationMs: 3000 }]}
          onInspect={vi.fn()}
        />,
      );
      act(() => {
        vi.advanceTimersByTime(120_000);
      });

      // 点击确认执行后同一条消息（相同 createdAt）恢复流式：必须从 3 秒接着计时，绝不跳到 120 秒。
      rerender(
        <ChatMessageList
          {...baseProps}
          messages={[{ ...baseMsg, status: 'streaming', durationMs: 3000 }]}
          onInspect={vi.fn()}
        />,
      );
      expect(screen.getByTestId('ai-trace-duration')).toHaveTextContent('3 秒');

      act(() => {
        vi.advanceTimersByTime(2000);
      });
      expect(screen.getByTestId('ai-trace-duration')).toHaveTextContent('5 秒');
    } finally {
      vi.useRealTimers();
    }
  });

  it('tracks visible text length and normalizes CRLF for streaming fade-in cuts in AssistantMarkdownBlock', () => {
    const frame1Text = '先看 **重点** 与 [文档](https://example.com/a/very/long/url/segment)\r\n尾行起始';
    const frame2Text = `${frame1Text}新增片段`;

    const msg1: AIChatMessage = {
      id: 'msg-stream-cuts',
      sessionId: 'session-1',
      role: 'assistant',
      createdAt: '2026-12-24T10:00:00.000Z',
      status: 'streaming',
      text: frame1Text,
      blocks: [{ kind: 'text', text: frame1Text }],
    };

    const { rerender, container } = render(
      <ChatMessageList
        {...baseProps}
        messages={[msg1]}
        onInspect={vi.fn()}
      />,
    );

    rerender(
      <ChatMessageList
        {...baseProps}
        messages={[{ ...msg1, text: frame2Text, blocks: [{ kind: 'text', text: frame2Text }] }]}
        onInspect={vi.fn()}
      />,
    );

    const segments = Array.from(container.querySelectorAll('.aiwb-stream-seg')).map(
      (node) => node.textContent,
    );
    expect(segments).toContain('尾行起始');
    expect(segments).toContain('新增片段');
  });

  it('excludes contextExcluded messages from latestAssistantId and stops findPrecedingUserTurn at contextExcluded boundaries', () => {
    const onRetry = vi.fn();
    const oldUser: AIChatMessage = {
      id: 'ctx-u1',
      sessionId: 'session-1',
      role: 'user',
      createdAt: '2026-12-24T10:00:00.000Z',
      status: 'complete',
      text: '清空前的旧问题',
      blocks: [{ kind: 'text', text: '清空前的旧问题' }],
      contextExcluded: true,
    };
    const oldAssistant: AIChatMessage = {
      id: 'ctx-a1',
      sessionId: 'session-1',
      role: 'assistant',
      createdAt: '2026-12-24T10:00:05.000Z',
      status: 'complete',
      text: '清空前的旧回复',
      blocks: [{ kind: 'text', text: '清空前的旧回复' }],
      contextExcluded: true,
    };

    const { rerender, container } = render(
      <ChatMessageList
        {...baseProps}
        messages={[oldUser, oldAssistant]}
        onInspect={vi.fn()}
        onRetry={onRetry}
      />,
    );

    // 清空上下文后的历史回复不再被标为 latest，也不再展示「重新生成」。
    expect(container.querySelector('[data-message-id="ctx-a1"]')).not.toHaveAttribute('data-latest');
    expect(screen.queryByTestId('ai-msg-regenerate')).toBeNull();

    // 清空后若出现没有对应新用户消息的失败助手消息，不得跨分割线复用旧用户消息。
    const orphanFailedAssistant: AIChatMessage = {
      id: 'ctx-a2',
      sessionId: 'session-1',
      role: 'assistant',
      createdAt: '2026-12-24T10:01:00.000Z',
      status: 'failed',
      text: '执行失败',
      errorMessage: '执行失败',
      blocks: [{ kind: 'text', text: '执行失败' }],
    };
    rerender(
      <ChatMessageList
        {...baseProps}
        messages={[oldUser, oldAssistant, orphanFailedAssistant]}
        onInspect={vi.fn()}
        onRetry={onRetry}
      />,
    );
    expect(screen.queryByRole('button', { name: '重试' })).toBeNull();
  });

  it('never splits UTF-16 surrogate pairs in collapsed thinking preview or 2000-char tail slice', () => {
    const hasLoneSurrogate = (value: string): boolean => {
      for (let i = 0; i < value.length; i += 1) {
        const code = value.charCodeAt(i);
        if (code >= 0xd800 && code <= 0xdbff) {
          const next = i + 1 < value.length ? value.charCodeAt(i + 1) : 0;
          if (next < 0xdc00 || next > 0xdfff) {
            return true;
          }
          i += 1;
        } else if (code >= 0xdc00 && code <= 0xdfff) {
          return true;
        }
      }
      return false;
    };

    // 让代理对 Emoji 刚好横跨 80 字符预览边界与末尾 2000 字符边界。
    const previewBoundaryLine = `${'a'.repeat(79)}😀更多内容`;
    const tailPrefix = `${'b'.repeat(50)}😀`;
    const tailBody = 'c'.repeat(1999);
    const thinkingText = `${previewBoundaryLine}\n${tailPrefix}${tailBody}`;

    const msg: AIChatMessage = {
      id: 'msg-surrogate-safe',
      sessionId: 'session-1',
      role: 'assistant',
      createdAt: '2026-12-24T10:00:00.000Z',
      status: 'complete',
      text: '完成',
      blocks: [
        { kind: 'thinking', text: thinkingText },
        { kind: 'text', text: '完成' },
      ],
    };

    const { container } = render(
      <ChatMessageList
        {...baseProps}
        messages={[msg]}
        onInspect={vi.fn()}
      />,
    );

    const previewDetail = container.querySelector('.aiwb-trace__detail')?.textContent ?? '';
    expect(previewDetail.endsWith('…')).toBe(true);
    expect(hasLoneSurrogate(previewDetail)).toBe(false);

    const thinkingRegion = screen.getByRole('region', { name: '思考过程内容' }).textContent ?? '';
    expect(thinkingRegion.startsWith('……')).toBe(true);
    expect(hasLoneSurrogate(thinkingRegion)).toBe(false);
  });

  it('applies aiwb-msg__block, aiwb-trace__label-text, and removes colliding aiwb-btn--outline from action buttons', () => {
    const userMsg: AIChatMessage = {
      id: 'msg-cls-u1',
      sessionId: 'session-1',
      role: 'user',
      createdAt: '2026-12-24T10:00:00.000Z',
      status: 'complete',
      text: '总结一下',
      blocks: [{ kind: 'text', text: '总结一下' }],
    };
    const assistantMsg: AIChatMessage = {
      id: 'msg-cls-a1',
      sessionId: 'session-1',
      role: 'assistant',
      createdAt: '2026-12-24T10:00:02.000Z',
      status: 'complete',
      text: '这是总结内容。',
      blocks: [
        { kind: 'thinking', text: '思考一下' },
        { kind: 'text', text: '这是总结内容。' },
      ],
    };

    const { container } = render(
      <ChatMessageList
        {...baseProps}
        messages={[userMsg, assistantMsg]}
        onInspect={vi.fn()}
        onRetry={vi.fn()}
        onSaveToNote={vi.fn()}
      />,
    );

    const blockWrappers = container.querySelectorAll('.aiwb-msg__content > .aiwb-msg__block');
    expect(blockWrappers.length).toBeGreaterThanOrEqual(1);

    const labelText = container.querySelector('.aiwb-trace__label > .aiwb-trace__label-text');
    expect(labelText).toHaveTextContent('思考过程');

    const saveBtn = screen.getByTestId('ai-msg-save-to-note');
    expect(saveBtn).toHaveClass('aiwb-msg__action--icon', 'aiwb-msg__action--save');
    expect(saveBtn).not.toHaveClass('aiwb-btn--outline');
    expect(saveBtn.textContent?.trim() ?? '').toBe('');

    const regenBtn = screen.getByTestId('ai-msg-regenerate');
    expect(regenBtn).toHaveClass('aiwb-msg__action--icon', 'aiwb-msg__action--regenerate');
    expect(regenBtn).not.toHaveClass('aiwb-btn--outline');
    expect(regenBtn.textContent?.trim() ?? '').toBe('');
  });

  it('renders copy, save-to-note, and regenerate as icon-only buttons with tooltips and eliminates empty .aiwb-msg__block wrappers under collapsed traces', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const onSaveToNote = vi.fn();
    const onRetry = vi.fn();
    const userMsg: AIChatMessage = {
      id: 'msg-u-dense',
      sessionId: 'session-1',
      role: 'user',
      createdAt: '2026-12-24T10:00:00.000Z',
      status: 'complete',
      text: '帮我总结今天的安排',
      blocks: [{ kind: 'text', text: '帮我总结今天的安排' }],
    };
    const assistantMsg: AIChatMessage = {
      id: 'msg-a-dense',
      sessionId: 'session-1',
      role: 'assistant',
      createdAt: '2026-12-24T10:00:05.000Z',
      status: 'complete',
      text: '这是总结正文。',
      blocks: [
        { kind: 'thinking', step: 1, text: '思考 1' },
        {
          kind: 'tool-call',
          step: 1,
          toolCalls: [
            { id: 't1', toolName: 'records.query', status: 'succeeded', startedAt: '2026-12-24T10:00:01.000Z', resultSummary: '读取任务' },
          ],
        },
        { kind: 'thinking', step: 2, text: '思考 2' },
        {
          kind: 'tool-call',
          step: 2,
          toolCalls: [
            { id: 't2', toolName: 'journal.read_range', status: 'succeeded', startedAt: '2026-12-24T10:00:02.000Z', resultSummary: '读取日记' },
          ],
        },
        { kind: 'thinking', step: 3, text: '思考 3' },
        {
          kind: 'citations',
          citations: [{ evidenceId: 'e1', label: '今日任务', sourceType: 'task', sourceId: 'task-1' }],
        },
        { kind: 'text', text: '这是总结正文。' },
      ],
    };

    const { container } = render(
      <ChatMessageList
        {...baseProps}
        messages={[userMsg, assistantMsg]}
        onInspect={vi.fn()}
        onRetry={onRetry}
        onSaveToNote={onSaveToNote}
      />,
    );

    // 折叠工作过程内的非正文块不得生成空 .aiwb-msg__block 包装节点叠加空白。
    const blockWrappers = container.querySelectorAll('.aiwb-msg__content > .aiwb-msg__block');
    expect(blockWrappers).toHaveLength(1);
    expect(blockWrappers[0]).toHaveTextContent('这是总结正文。');

    // 三枚快捷按钮均为纯图标（无可见文字）并保留完整无障碍名称与点击行为。
    const copyBtn = screen.getByRole('button', { name: '复制回复' });
    const saveBtn = screen.getByTestId('ai-msg-save-to-note');
    const regenBtn = screen.getByTestId('ai-msg-regenerate');
    for (const btn of [copyBtn, saveBtn, regenBtn]) {
      expect(btn).toHaveClass('aiwb-msg__action--icon');
      expect(btn.textContent?.trim() ?? '').toBe('');
    }
    fireEvent.click(copyBtn);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('这是总结正文。'));
    fireEvent.click(saveBtn);
    expect(onSaveToNote).toHaveBeenCalledWith({ messageId: 'msg-a-dense', content: '这是总结正文。' });
    fireEvent.click(regenBtn);
    expect(onRetry).toHaveBeenCalledWith('帮我总结今天的安排');
  });

  it('isolates a crashing message via per-message SectionErrorBoundary without crashing sibling messages (T14-01)', () => {
    const consoleErrSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const brokenMsg = {
        id: 'msg-broken',
        sessionId: 'session-1',
        role: 'assistant',
        createdAt: '2026-12-24T10:00:00.000Z',
        status: 'complete',
        text: '坏消息',
        blocks: null,
      } as unknown as AIChatMessage;
      const healthyMsg: AIChatMessage = {
        id: 'msg-healthy',
        sessionId: 'session-1',
        role: 'assistant',
        createdAt: '2026-12-24T10:01:00.000Z',
        status: 'complete',
        text: '正常消息仍可读',
        blocks: [{ kind: 'text', text: '正常消息仍可读' }],
      };

      render(
        <ChatMessageList
          {...baseProps}
          messages={[brokenMsg, healthyMsg]}
          onInspect={vi.fn()}
        />,
      );

      expect(screen.getByTestId('ai-chat-message-error-msg-broken')).toBeInTheDocument();
      expect(screen.getByText('正常消息仍可读')).toBeInTheDocument();
    } finally {
      consoleErrSpy.mockRestore();
    }
  });

  it('windows long conversations (>50 messages) and loads earlier messages on demand (T14-01)', () => {
    const messages: AIChatMessage[] = Array.from({ length: 65 }, (_, idx) => ({
      id: `msg-long-${idx}`,
      sessionId: 'session-long',
      role: idx % 2 === 0 ? 'user' : 'assistant',
      createdAt: `2026-12-24T10:${String(idx).padStart(2, '0')}:00.000Z`,
      status: 'complete',
      text: `长对话第 ${idx} 条`,
      blocks: [{ kind: 'text', text: `长对话第 ${idx} 条` }],
    }));

    render(
      <ChatMessageList
        {...baseProps}
        messages={messages}
        onInspect={vi.fn()}
      />,
    );

    expect(screen.getByTestId('ai-chat-load-earlier')).toBeInTheDocument();
    expect(screen.queryByText('长对话第 0 条')).not.toBeInTheDocument();
    expect(screen.getByText('长对话第 64 条')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('ai-chat-load-earlier'));
    expect(screen.getByText('长对话第 0 条')).toBeInTheDocument();
    expect(screen.queryByTestId('ai-chat-load-earlier')).not.toBeInTheDocument();
  });

  it('reveals asynchronously arriving awaiting_approval run on earlier history messages (AI-120)', () => {
    const messages: AIChatMessage[] = Array.from({ length: 70 }, (_, idx) => ({
      id: `p-msg-${idx}`,
      sessionId: 'sess-pending-async',
      role: idx % 2 === 0 ? 'user' : 'assistant',
      createdAt: `2026-12-27T09:${String(idx % 60).padStart(2, '0')}:00.000Z`,
      status: 'complete',
      text: `异步审批测试第 ${idx} 条`,
      blocks: [{ kind: 'text', text: `异步审批测试第 ${idx} 条` }],
    }));

    const { rerender } = render(
      <ChatMessageList
        {...baseProps}
        messages={messages}
        pendingAgentRuns={[]}
        onInspect={vi.fn()}
      />,
    );

    expect(screen.queryByText('异步审批测试第 5 条')).not.toBeInTheDocument();

    const lateRun = {
      runId: 'run-late-pending',
      sessionId: 'sess-pending-async',
      assistantMessageId: 'p-msg-5',
      status: 'awaiting_approval' as const,
      createdAt: '2026-12-27T09:05:00.000Z',
      updatedAt: '2026-12-27T09:05:00.000Z',
      expiresAt: '2099-12-31T00:00:00.000Z',
      pendingActions: [
        {
          toolCallId: 'tc-late-1',
          toolName: 'task.create',
          riskTier: 'tier_b' as const,
          label: '晚到待审批操作',
          summary: '应立即自动展开可见',
          args: { title: '复习' },
          expectedVersions: [],
          idempotencyKey: 'idem-late-1',
        },
      ],
    };

    rerender(
      <ChatMessageList
        {...baseProps}
        messages={messages}
        pendingAgentRuns={[lateRun]}
        onInspect={vi.fn()}
      />,
    );

    // STR-27：晚到的早期挂起审批卡通过顶部跳转锚点提示，不再强制展开全部历史消息。
    expect(screen.queryByText('异步审批测试第 5 条')).not.toBeInTheDocument();
    const jumpBtn = screen.getByTestId('ai-chat-jump-to-pending');
    expect(jumpBtn).toBeInTheDocument();
    fireEvent.click(jumpBtn);

    expect(screen.getByText('异步审批测试第 5 条')).toBeInTheDocument();
    expect(screen.getByTestId('ai-agent-pending-approval-run-late-pending')).toBeInTheDocument();
  });

  it('offers collapsing back to recent 80 messages after expanding long conversation (AI-121)', () => {
    const messages: AIChatMessage[] = Array.from({ length: 95 }, (_, idx) => ({
      id: `col-msg-${idx}`,
      sessionId: 'sess-collapse-80',
      role: idx % 2 === 0 ? 'user' : 'assistant',
      createdAt: `2026-12-27T09:${String(idx % 60).padStart(2, '0')}:00.000Z`,
      status: 'complete',
      text: `收起历史测试第 ${idx} 条`,
      blocks: [{ kind: 'text', text: `收起历史测试第 ${idx} 条` }],
    }));

    render(
      <ChatMessageList
        {...baseProps}
        messages={messages}
        onInspect={vi.fn()}
      />,
    );

    expect(screen.queryByTestId('ai-chat-collapse-earlier')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('ai-chat-load-earlier'));
    expect(screen.getByTestId('ai-chat-collapse-earlier')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('ai-chat-collapse-earlier'));
    expect(screen.queryByText('收起历史测试第 0 条')).not.toBeInTheDocument();
    expect(screen.getByText('收起历史测试第 94 条')).toBeInTheDocument();
  });

  it('disables CompletedActionsCard undo and undo-all when busy is true (AI-030)', () => {
    const onUndoExecution = vi.fn();
    const onUndoMultipleExecutions = vi.fn();
    const executions: AIActionExecution[] = [
      {
        id: 'exec-busy-1',
        proposalId: 'agent-call:b1',
        sessionId: 's-busy',
        messageId: 'm-busy',
        executedAt: '2026-12-27T09:00:00.000Z',
        executor: 'auto',
        commandName: 'task.create',
        resultSummary: '已创建任务一',
        undoAvailable: true,
      },
      {
        id: 'exec-busy-2',
        proposalId: 'agent-call:b2',
        sessionId: 's-busy',
        messageId: 'm-busy',
        executedAt: '2026-12-27T09:00:01.000Z',
        executor: 'auto',
        commandName: 'task.create',
        resultSummary: '已创建任务二',
        undoAvailable: true,
      },
    ];
    const message: AIChatMessage = {
      id: 'm-busy',
      sessionId: 's-busy',
      role: 'assistant',
      createdAt: '2026-12-27T09:00:02.000Z',
      status: 'complete',
      text: '已完成两项操作',
      blocks: [{ kind: 'text', text: '已完成两项操作' }],
    };

    render(
      <ChatMessageList
        {...baseProps}
        messages={[message]}
        executions={executions}
        busy
        onUndoExecution={onUndoExecution}
        onUndoMultipleExecutions={onUndoMultipleExecutions}
        onInspect={vi.fn()}
      />,
    );

    expect(screen.getByTestId('ai-completed-actions-undo-all')).toBeDisabled();
    expect(screen.getByTestId('ai-completed-action-undo-exec-busy-1')).toBeDisabled();
    expect(screen.getByTestId('ai-completed-action-undo-exec-busy-2')).toBeDisabled();
    fireEvent.click(screen.getByTestId('ai-completed-actions-undo-all'));
    fireEvent.click(screen.getByTestId('ai-completed-action-undo-exec-busy-1'));
    expect(onUndoMultipleExecutions).not.toHaveBeenCalled();
    expect(onUndoExecution).not.toHaveBeenCalled();
  });

  it('supports multiple selection, IME guard, double-click guard in ClarificationCard, and sibling undo mutex in ExecutionCard (AI-176)', () => {
    const onAnswer = vi.fn();
    const onUndo = vi.fn();
    const executions: AIActionExecution[] = [
      {
        id: 'ex-m-1',
        proposalId: 'p-m-1',
        executedAt: '2026-12-27T09:00:00.000Z',
        executor: 'user-confirmed',
        commandName: 'task.create',
        resultSummary: '旧式执行一',
        undoAvailable: true,
      },
      {
        id: 'ex-m-2',
        proposalId: 'p-m-2',
        executedAt: '2026-12-27T09:00:01.000Z',
        executor: 'user-confirmed',
        commandName: 'task.create',
        resultSummary: '旧式执行二',
        undoAvailable: true,
      },
    ];
    const message: AIChatMessage = {
      id: 'm-cards-176',
      sessionId: 's-176',
      role: 'assistant',
      createdAt: '2026-12-27T09:00:02.000Z',
      status: 'complete',
      text: '请确认',
      blocks: [
        {
          kind: 'clarification',
          questions: [
            {
              id: 'q-multi-1',
              question: '你想优先做哪些？',
              selectionMode: 'multiple',
              options: [
                { id: 'opt-a', label: '复习数学', contextAppend: '复习数学' },
                { id: 'opt-b', label: '背英语单词', contextAppend: '背英语单词' },
              ],
            },
          ],
        },
        {
          kind: 'execution-status',
          executionIds: ['ex-m-1', 'ex-m-2'],
        },
      ],
    };

    render(
      <ChatMessageList
        {...baseProps}
        messages={[message]}
        executions={executions}
        busyExecutionIds={new Set(['ex-m-1'])}
        onAnswerClarification={onAnswer}
        onUndoExecution={onUndo}
        onInspect={vi.fn()}
      />,
    );

    // 多选模式点击选项不会立即提交
    fireEvent.click(screen.getByRole('button', { name: '复习数学' }));
    fireEvent.click(screen.getByRole('button', { name: '背英语单词' }));
    expect(onAnswer).not.toHaveBeenCalled();

    // IME 合成期 Enter 不提交
    const input = screen.getByLabelText('补充回答 你想优先做哪些？');
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    expect(onAnswer).not.toHaveBeenCalled();

    // 同一帧连点提交仅调用一次
    const submitBtn = screen.getByRole('button', { name: '提交回答 你想优先做哪些？' });
    submitBtn.click();
    submitBtn.click();
    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledWith({
      questionId: 'q-multi-1',
      optionIds: ['opt-a', 'opt-b'],
      text: '复习数学、背英语单词',
    });

    // 已迁移至 CompletedActionsCard：同消息内任一执行撤销中时，兄弟撤销按钮也禁用
    const undoButtons = screen.getAllByRole('button', { name: /^撤销/ });
    expect(undoButtons).toHaveLength(2);
    expect(undoButtons[0]).toBeDisabled();
    expect(undoButtons[1]).toBeDisabled();
  });

  it('shows expand button when thinking text exceeds tail limit even if height is 0, deduplicates warning keys, and guards non-string metrics (AI-179, AI-180)', () => {
    const longThinking = 'a'.repeat(2100);
    const message: AIChatMessage = {
      id: 'm-179-180',
      sessionId: 's-179',
      role: 'assistant',
      createdAt: '2026-12-27T09:00:00.000Z',
      status: 'complete',
      text: '正文仍可正常展示',
      metrics: [
        { label: 12 as unknown as string, value: '坏指标' },
        { label: '有效', value: null as unknown as string },
        { label: '完成', value: '3 项' },
      ],
      blocks: [
        { kind: 'thinking', text: longThinking },
        { kind: 'text', text: '正文仍可正常展示' },
        { kind: 'warning', warnings: ['重复提示', '重复提示'] },
      ],
    };

    const { container } = render(
      <ChatMessageList
        {...baseProps}
        messages={[message]}
        onInspect={vi.fn()}
      />,
    );

    expect(screen.getByText('正文仍可正常展示')).toBeInTheDocument();
    expect(screen.getAllByText('重复提示')).toHaveLength(2);
    const traceToggle = container.querySelector('.aiwb-trace__toggle') as HTMLButtonElement | null;
    if (traceToggle) {
      fireEvent.click(traceToggle);
    }
    expect(screen.getByRole('button', { name: '展开全部思考内容' })).toBeInTheDocument();
  });

  it('LM-031: preserves attachedRefs on quote, failed retry, and regenerate callbacks', () => {
    const onRetry = vi.fn();
    const onEditUserMessage = vi.fn();
    const refs = [
      {
        id: 'note-ref-1',
        kind: 'note' as const,
        title: '高数笔记',
        date: '2026-12-28',
        excerpt: '泰勒展开复习',
      },
    ];
    const userMsg: AIChatMessage = {
      id: 'u-ref-1',
      sessionId: 's-ref',
      role: 'user',
      createdAt: '2026-12-28T09:00:00.000Z',
      status: 'complete',
      text: '总结一下',
      attachedRefs: refs,
      blocks: [{ kind: 'text', text: '总结一下' }],
    };
    const failedReply: AIChatMessage = {
      id: 'a-ref-fail',
      sessionId: 's-ref',
      role: 'assistant',
      createdAt: '2026-12-28T09:00:05.000Z',
      status: 'failed',
      errorMessage: '网络波动',
      blocks: [],
    };
    const completeReply: AIChatMessage = {
      id: 'a-ref-ok',
      sessionId: 's-ref',
      role: 'assistant',
      createdAt: '2026-12-28T09:01:00.000Z',
      status: 'complete',
      text: '已总结。',
      blocks: [{ kind: 'text', text: '已总结。' }],
    };

    render(
      <ChatMessageList
        {...baseProps}
        messages={[userMsg, failedReply, completeReply]}
        onInspect={vi.fn()}
        onRetry={onRetry}
        onEditUserMessage={onEditUserMessage}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '引用到输入框' }));
    expect(onEditUserMessage).toHaveBeenCalledWith('总结一下', undefined, refs);

    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(onRetry).toHaveBeenCalledWith('总结一下', undefined, refs);

    fireEvent.click(screen.getByTestId('ai-msg-regenerate'));
    expect(onRetry).toHaveBeenLastCalledWith('总结一下', undefined, refs);
  });

  it('resets ClarificationCard IME composition guard on blur or busy transition so subsequent Enter submits normally', () => {
    const onAnswer = vi.fn();
    const message: AIChatMessage = {
      id: 'm-ime-blur',
      sessionId: 's-ime',
      role: 'assistant',
      createdAt: '2026-12-28T09:00:00.000Z',
      status: 'complete',
      text: '请补充',
      blocks: [
        {
          kind: 'clarification',
          questions: [
            {
              id: 'q-ime-1',
              question: '具体时间是？',
              selectionMode: 'single',
              options: [{ id: 'opt-1', label: '晚上 8 点', contextAppend: '晚上 8 点' }],
            },
          ],
        },
      ],
    };

    const { rerender } = render(
      <ChatMessageList
        {...baseProps}
        messages={[message]}
        busy={false}
        onAnswerClarification={onAnswer}
        onInspect={vi.fn()}
      />,
    );

    const input = screen.getByLabelText('补充回答 具体时间是？') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '晚上九点' } });
    fireEvent.compositionStart(input);
    // Disable mid-composition before compositionEnd fires
    rerender(
      <ChatMessageList
        {...baseProps}
        messages={[message]}
        busy={true}
        onAnswerClarification={onAnswer}
        onInspect={vi.fn()}
      />,
    );
    rerender(
      <ChatMessageList
        {...baseProps}
        messages={[message]}
        busy={false}
        onAnswerClarification={onAnswer}
        onInspect={vi.fn()}
      />,
    );
    fireEvent.submit(input.closest('form')!);
    expect(onAnswer).toHaveBeenCalledTimes(1);
  });
});
