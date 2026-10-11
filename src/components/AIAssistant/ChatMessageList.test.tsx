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
  it('renders narrative blocks before operation cards and exposes inspect actions', () => {
    const onInspect = vi.fn();
    render(
      <ChatMessageList
        {...baseProps}
        messages={[message]}
        onInspect={onInspect}
      />,
    );

    expect(screen.getByText('自然语言分析')).toBeInTheDocument();
    expect(screen.getByText('睡眠偏晚')).toBeInTheDocument();
    expect(screen.getAllByText('统计页导出').length).toBeGreaterThan(0);
    expect(screen.getByText('已阻止删除')).toBeInTheDocument();
    expect(screen.getByText('0 条候选待确认')).toBeInTheDocument();
    expect(screen.getByText('调整任务日期')).toBeInTheDocument();
    expect(screen.getByText('已执行')).toBeInTheDocument();
    expect(screen.getByText('选哪一条？')).toBeInTheDocument();
    expect(screen.getByText('web.search')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '去确认' }));
    fireEvent.click(screen.getByRole('button', { name: '查看依据 统计页导出' }));
    fireEvent.click(screen.getByRole('button', { name: '查看工具调用 web.search' }));

    expect(onInspect).toHaveBeenCalledWith(expect.objectContaining({ tab: 'candidates' }));
    expect(onInspect).toHaveBeenCalledWith(expect.objectContaining({ tab: 'evidence' }));
    expect(onInspect).toHaveBeenCalledWith(expect.objectContaining({ tab: 'tools' }));
  });

  it('exposes accessible summary card names without depending on final visual shells', () => {
    render(
      <ChatMessageList
        {...baseProps}
        messages={[message]}
        onInspect={vi.fn()}
      />,
    );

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

  it('derives a collapsible working-process trace from message blocks', () => {
    render(
      <ChatMessageList
        {...baseProps}
        messages={[message]}
        onInspect={vi.fn()}
      />,
    );

    // 文本 + 7 个结构化步骤（候选集为空不产生步骤）。
    expect(screen.getByText('工作过程 · 7 步')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '展开工作过程' }));

    expect(screen.getByRole('button', { name: '收起工作过程' })).toBeInTheDocument();
    expect(screen.getByText('本地分析')).toBeInTheDocument();
    expect(screen.getByText('安全提示')).toBeInTheDocument();
    expect(screen.getByText('自动执行')).toBeInTheDocument();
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
