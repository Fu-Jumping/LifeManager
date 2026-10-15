import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import { createEmptyAIAssistantParsePayload } from '../../shared/ai/schemas';
import { ChatMessageList } from './ChatMessageList';
import type {
  AIActionExecution,
  AIActionProposal,
  AIChatMessage,
} from '../../types/ai';

const proposal: AIActionProposal = {
  id: 'proposal-1',
  sessionId: 'session-1',
  messageId: 'message-1',
  toolName: 'task.updateFields',
  title: '调整任务日期',
  summary: '改到明天',
  arguments: {},
  preview: {
    targetLabel: '统计页导出',
    fieldChanges: [
      {
        field: 'planDate',
        label: '计划日期',
        before: '2026-05-24',
        after: '2026-05-25',
      },
    ],
  },
  riskLevel: 'low',
  executionMode: 'confirm',
  confidence: 0.9,
  targetRefs: [],
  createdAt: '2026-05-24T09:00:00.000Z',
  status: 'pending',
};

const execution: AIActionExecution = {
  id: 'execution-1',
  proposalId: proposal.id,
  executedAt: '2026-05-24T09:00:00.000Z',
  executor: 'auto',
  commandName: proposal.toolName,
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
    { kind: 'candidate-set', payload: createEmptyAIAssistantParsePayload() },
    { kind: 'action-proposal', proposalIds: ['proposal-1'] },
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
  proposals: [proposal],
  executions: [execution],
  runtimeMode: 'standard' as const,
  onConfirmAllCandidates: vi.fn(),
  onIgnoreAllCandidates: vi.fn(),
  onConfirmProposal: vi.fn(),
  onRejectProposal: vi.fn(),
  onUndoExecution: vi.fn(),
  onAnswerClarification: vi.fn(),
};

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
    // 最新一条回复的时间线自动展开；步骤行（无思考步骤）仍逐条收起。
    expect(screen.getByRole('button', { name: '收起工作过程' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: '展开分析摘要' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('button', { name: '展开查看内容' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('button', { name: '展开调用工具' })).toHaveAttribute('aria-expanded', 'false');

    // 手动收起后再展开，逐条开合能力保持不变。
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
    fireEvent.click(screen.getByRole('button', { name: '展开调用工具' }));
    expect(screen.getByRole('button', { name: '查看依据 统计页导出' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '查看工具调用 web.search' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '查看依据 统计页导出' }));
    fireEvent.click(screen.getByRole('button', { name: '查看工具调用 web.search' }));

    expect(onInspect).toHaveBeenCalledWith(expect.objectContaining({ tab: 'evidence' }));
    expect(onInspect).toHaveBeenCalledWith(expect.objectContaining({ tab: 'tools' }));

    // 流程内运营卡不受影响。
    expect(screen.getByText('已阻止删除')).toBeInTheDocument();
    expect(screen.getByText('0 条候选待确认')).toBeInTheDocument();
    expect(screen.getByText('调整任务日期')).toBeInTheDocument();
    expect(screen.getByText('已执行')).toBeInTheDocument();
    expect(screen.getByText('选哪一条？')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '去确认' }));
    expect(onInspect).toHaveBeenCalledWith(expect.objectContaining({ tab: 'candidates' }));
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
    expect(screen.getByRole('group', { name: '候选摘要' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: '动作摘要 调整任务日期' })).toBeInTheDocument();
    expect(screen.getByRole('status', { name: '执行状态 已执行' })).toBeInTheDocument();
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

  it('offers confirm-all only for low-risk task candidates and falls back to inspect otherwise', () => {
    const onInspect = vi.fn();
    const onConfirmAllCandidates = vi.fn();
    const payload = createEmptyAIAssistantParsePayload();
    payload.tasks.push({
      title: '写周报',
      isDailyPlan: false,
    });
    const userMessage: AIChatMessage = {
      id: 'message-2',
      sessionId: 'session-1',
      role: 'user',
      createdAt: '2026-05-24T09:00:00.000Z',
      status: 'complete',
      blocks: [{ kind: 'candidate-set', payload }],
    };

    const { rerender } = render(
      <ChatMessageList
        {...baseProps}
        messages={[{ ...message, blocks: [{ kind: 'candidate-set', payload }] }]}
        onConfirmAllCandidates={onConfirmAllCandidates}
        onInspect={onInspect}
      />,
    );

    // 仅低风险任务候选：显示「确认全部」并批量回调
    fireEvent.click(screen.getByRole('button', { name: '确认全部' }));
    expect(onConfirmAllCandidates).toHaveBeenCalledWith(payload);

    // 含任务更新/睡眠修改：退化为「去确认」并跳详情栏
    const riskyPayload = createEmptyAIAssistantParsePayload();
    riskyPayload.tasks.push({ title: '新任务', isDailyPlan: false });
    riskyPayload.taskUpdates.push({ title: '调整任务' });
    rerender(
      <ChatMessageList
        {...baseProps}
        messages={[{ ...userMessage, blocks: [{ kind: 'candidate-set', payload: riskyPayload }] }]}
        onConfirmAllCandidates={onConfirmAllCandidates}
        onInspect={onInspect}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '去确认' }));
    expect(onInspect).toHaveBeenCalledWith(expect.objectContaining({ tab: 'candidates' }));
  });
});

describe('ChatMessageList agent working-process affordances', () => {
  it('renders a live pending indicator while the turn is busy', () => {
    render(
      <ChatMessageList
        {...baseProps}
        messages={[message]}
        onInspect={vi.fn()}
        busy
      />,
    );

    expect(screen.getByTestId('ai-chat-pending')).toBeInTheDocument();
    expect(screen.getByText('正在理解你的请求…')).toBeInTheDocument();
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
    // 最新回复时间线自动展开。
    expect(screen.getByRole('button', { name: '收起工作过程' })).toBeInTheDocument();

    expect(screen.getByText('分析摘要')).toBeInTheDocument();
    expect(screen.getByText('查看内容')).toBeInTheDocument();
    expect(screen.getByText('调用工具')).toBeInTheDocument();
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
            { kind: 'candidate-set', payload: createEmptyAIAssistantParsePayload() },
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

  it('cycles tool-aware pending phases when provided', () => {
    render(
      <ChatMessageList
        {...baseProps}
        messages={[message]}
        onInspect={vi.fn()}
        busy
        pendingPhases={['正在理解你的请求…', '正在联网检索…']}
      />,
    );

    expect(screen.getByTestId('ai-chat-pending')).toBeInTheDocument();
    expect(screen.getByText('正在理解你的请求…')).toBeInTheDocument();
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
    render(
      <ChatMessageList
        {...baseProps}
        messages={[thinkingMessage]}
        onInspect={vi.fn()}
      />,
    );

    expect(screen.getByText('工作过程 · 2 步')).toBeInTheDocument();
    // 最新回复自动展开：外层与思考步骤默认展开，预览行不渲染。
    expect(screen.getByRole('button', { name: '收起工作过程' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: '收起思考过程' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('region', { name: '思考过程内容' }))
      .toHaveTextContent('先判断这是回忆类问题');
    expect(screen.getByRole('region', { name: '思考过程内容' }))
      .toHaveTextContent('再去本地记录里找证据');
    expect(screen.queryByText('先判断这是回忆类问题')).not.toBeInTheDocument();

    // 手动收起思考步骤后回到一行预览。
    fireEvent.click(screen.getByRole('button', { name: '收起思考过程' }));
    expect(screen.getByRole('button', { name: '展开思考过程' })).toHaveAttribute('aria-expanded', 'false');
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

  it('keeps non-latest messages collapsed until manually expanded', () => {
    const followUpUserMessage: AIChatMessage = {
      id: 'message-user-followup',
      sessionId: 'session-1',
      role: 'user',
      createdAt: '2026-05-24T09:05:00.000Z',
      status: 'complete',
      text: '再帮我看一眼',
      blocks: [{ kind: 'text', text: '再帮我看一眼' }],
    };

    render(
      <ChatMessageList
        {...baseProps}
        messages={[message, followUpUserMessage]}
        onInspect={vi.fn()}
      />,
    );

    // 历史回复不再是最新一条：时间线保持收起，手动可展开。
    expect(screen.getByRole('button', { name: '展开工作过程' })).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(screen.getByRole('button', { name: '展开工作过程' }));
    expect(screen.getByRole('button', { name: '收起工作过程' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('collapses a previous reply automatically once a newer turn arrives', () => {
    const followUpUserMessage: AIChatMessage = {
      id: 'message-user-followup',
      sessionId: 'session-1',
      role: 'user',
      createdAt: '2026-05-24T09:05:00.000Z',
      status: 'complete',
      text: '再帮我看一眼',
      blocks: [{ kind: 'text', text: '再帮我看一眼' }],
    };

    const { rerender } = render(
      <ChatMessageList
        {...baseProps}
        messages={[message]}
        onInspect={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: '收起工作过程' })).toHaveAttribute('aria-expanded', 'true');

    // 用户新消息入列后，旧回复失去「最新」身份并自动收回。
    rerender(
      <ChatMessageList
        {...baseProps}
        messages={[message, followUpUserMessage]}
        onInspect={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: '展开工作过程' })).toHaveAttribute('aria-expanded', 'false');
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
});
