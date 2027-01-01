import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import { ClarificationDock } from './ClarificationDock';
import type { AIClarificationState } from '../../types/ai';

const singleState: AIClarificationState = {
  id: 'clarification-field-missing-question-single',
  kind: 'field-missing',
  question: {
    id: 'question-single',
    question: '这条记录要记到哪一天？',
    selectionMode: 'single',
    options: [
      { id: 'option-a', label: '使用当前日期', contextAppend: 'a' },
      { id: 'option-b', label: '我补充日期', contextAppend: 'b' },
    ],
  },
  relatedProposalIds: [],
  relatedCandidatePaths: [],
  status: 'pending',
  allowFreeform: true,
};

const multiState: AIClarificationState = {
  id: 'clarification-target-choice-question-multi',
  kind: 'target-choice',
  question: {
    id: 'question-multi',
    question: '要包含哪些内容？',
    selectionMode: 'multiple',
    options: [
      { id: 'option-m1', label: '任务', contextAppend: 'm1' },
      { id: 'option-m2', label: '睡眠', contextAppend: 'm2' },
      { id: 'option-m3', label: '饮食', contextAppend: 'm3' },
    ],
  },
  relatedProposalIds: [],
  relatedCandidatePaths: [],
  status: 'pending',
  allowFreeform: true,
};

const getDockOption = (label: string) => screen.getByRole('button', { name: label });
const getSubmitButton = () => screen.getByTestId('ai-chat-dock-submit');
const getFreeformInput = () => screen.getByTestId('ai-chat-dock-freeform') as HTMLInputElement;

describe('ClarificationDock', () => {
  it('renders pending questions with header, count badge, and per-question zones', () => {
    render(<ClarificationDock states={[singleState, multiState]} onAnswer={vi.fn()} />);

    expect(screen.getByTestId('ai-chat-clarification-dock')).toBeInTheDocument();
    expect(screen.getByText('AI 需要你的确认')).toBeInTheDocument();
    expect(screen.getByText('2 条待回答')).toBeInTheDocument();

    const questions = screen.getAllByTestId('ai-chat-dock-question');
    expect(questions).toHaveLength(2);
    expect(questions[0]).toHaveAttribute('data-question-id', 'question-single');
    expect(questions[1]).toHaveAttribute('data-question-id', 'question-multi');
    expect(questions[0]).toHaveTextContent('这条记录要记到哪一天？');

    expect(screen.getAllByTestId('ai-chat-dock-option')).toHaveLength(5);
    expect(screen.getAllByTestId('ai-chat-dock-freeform')).toHaveLength(2);
    expect(screen.getAllByTestId('ai-chat-dock-submit')).toHaveLength(2);
    expect(screen.getAllByPlaceholderText('或直接补充说明…')).toHaveLength(2);
  });

  it('submits single-choice option directly when freeform text is empty (AI-UX-005)', () => {
    const onAnswer = vi.fn();
    render(<ClarificationDock states={[singleState]} onAnswer={onAnswer} />);

    const optionA = getDockOption('使用当前日期');
    expect(optionA).toHaveAttribute('data-selected', 'false');
    expect(getSubmitButton()).toBeDisabled();

    fireEvent.click(optionA);
    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledWith({
      questionId: 'question-single',
      stateId: singleState.id,
      optionId: 'option-a',
    });
  });

  it('hides freeform input when allowFreeform is false and exposes pure local skip action (AI-UX-005)', () => {
    const onAnswer = vi.fn();
    const onSkip = vi.fn();
    const noFreeformState: AIClarificationState = {
      ...singleState,
      id: 'clarification-no-freeform',
      allowFreeform: false,
    };

    const { rerender } = render(
      <ClarificationDock states={[noFreeformState]} onAnswer={onAnswer} onSkip={onSkip} />,
    );
    expect(screen.queryByTestId('ai-chat-dock-freeform')).toBeNull();
    expect(screen.queryByTestId('ai-chat-dock-submit')).toBeNull();

    fireEvent.click(screen.getByTestId('ai-chat-dock-skip'));
    expect(onSkip).toHaveBeenCalledWith(noFreeformState);
    expect(onAnswer).not.toHaveBeenCalled();

    rerender(<ClarificationDock states={[noFreeformState]} onAnswer={onAnswer} />);
    fireEvent.click(screen.getByTestId('ai-chat-dock-skip'));
    expect(onAnswer).toHaveBeenCalledWith({
      questionId: 'question-single',
      stateId: noFreeformState.id,
      actionKind: 'cancel-local',
      text: '',
    });
  });

  it('supports multiple selection for multi questions and merges labels on submit', () => {
    const onAnswer = vi.fn();
    render(<ClarificationDock states={[multiState]} onAnswer={onAnswer} />);

    const task = getDockOption('任务');
    const sleep = getDockOption('睡眠');
    const diet = getDockOption('饮食');
    fireEvent.click(task);
    fireEvent.click(sleep);

    expect(task).toHaveAttribute('data-selected', 'true');
    expect(sleep).toHaveAttribute('data-selected', 'true');
    expect(diet).toHaveAttribute('data-selected', 'false');

    fireEvent.click(getSubmitButton());

    // multi 提交：已选 label 以「、」连接作为自由文本重发。
    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledWith({
      questionId: 'question-multi',
      stateId: multiState.id,
      optionIds: ['option-m1', 'option-m2'],
      text: '任务、睡眠',
    });
    // 提交后清空该题本地草稿。
    expect(task).toHaveAttribute('data-selected', 'false');
    expect(getSubmitButton()).toBeDisabled();
  });

  it('submits trimmed freeform text first and clears the draft after submitting', () => {
    const onAnswer = vi.fn();
    render(<ClarificationDock states={[singleState]} onAnswer={onAnswer} />);

    const input = getFreeformInput() as HTMLInputElement;
    fireEvent.change(input, { target: { value: '  明天早上  ' } });
    expect(getSubmitButton()).toBeEnabled();

    fireEvent.click(getSubmitButton());

    // 自由文本优先：trim 后提交，且不携带 optionId。
    expect(onAnswer).toHaveBeenCalledWith({
      questionId: 'question-single',
      stateId: singleState.id,
      text: '明天早上',
    });
    expect(input.value).toBe('');
    expect(getSubmitButton()).toBeDisabled();
  });

  it('combines selected option(s) and supplemental freeform text when both are provided (#68 #11)', () => {
    const onAnswer = vi.fn();
    const { rerender } = render(<ClarificationDock states={[singleState]} onAnswer={onAnswer} />);

    // 先填写补充说明再点单选，保留高亮以便合并提交
    fireEvent.change(getFreeformInput(), { target: { value: '改为周五' } });
    fireEvent.click(getDockOption('使用当前日期'));
    fireEvent.click(getSubmitButton());

    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledWith({
      questionId: 'question-single',
      stateId: singleState.id,
      optionIds: ['option-a'],
      text: '使用当前日期（补充：改为周五）',
    });

    // 多选 + 补充说明同样保留全部已选项
    rerender(<ClarificationDock states={[multiState]} onAnswer={onAnswer} />);
    fireEvent.click(getDockOption('任务'));
    fireEvent.click(getDockOption('睡眠'));
    fireEvent.change(getFreeformInput(), { target: { value: '重点看周末' } });
    fireEvent.click(getSubmitButton());

    expect(onAnswer).toHaveBeenCalledTimes(2);
    expect(onAnswer).toHaveBeenLastCalledWith({
      questionId: 'question-multi',
      stateId: multiState.id,
      optionIds: ['option-m1', 'option-m2'],
      text: '任务、睡眠（补充：重点看周末）',
    });
  });

  it('submits the option id for a single-choice answer', () => {
    const onAnswer = vi.fn();
    render(<ClarificationDock states={[singleState]} onAnswer={onAnswer} />);

    fireEvent.click(getDockOption('我补充日期'));
    fireEvent.click(getSubmitButton());

    expect(onAnswer).toHaveBeenCalledWith({
      questionId: 'question-single',
      stateId: singleState.id,
      optionId: 'option-b',
    });
  });

  it('disables submit until meaningful freeform text is entered or option is toggled in multi mode', () => {
    const { rerender } = render(<ClarificationDock states={[singleState]} onAnswer={vi.fn()} />);

    expect(getSubmitButton()).toBeDisabled();

    // 纯空白输入仍视为未填写。
    fireEvent.change(getFreeformInput(), { target: { value: '   ' } });
    expect(getSubmitButton()).toBeDisabled();

    fireEvent.change(getFreeformInput(), { target: { value: '周五' } });
    expect(getSubmitButton()).toBeEnabled();

    rerender(<ClarificationDock states={[multiState]} onAnswer={vi.fn()} />);
    fireEvent.click(getDockOption('任务'));
    expect(getSubmitButton()).toBeEnabled();
  });

  it('disables submit while busy to avoid silently losing answers, but keeps drafts editable', () => {
    const onAnswer = vi.fn();
    render(<ClarificationDock states={[singleState]} onAnswer={vi.fn()} busy />);

    expect(screen.getByTestId('ai-chat-clarification-dock')).toHaveAttribute('data-busy', 'true');

    // busy 禁用提交：回答作为新消息发送，控制器忙碌期会静默丢弃新消息，
    // 而回答标记已先落库——不禁用会造成「回答永久丢失」（2026-11-11 修复）。
    fireEvent.click(getDockOption('使用当前日期'));
    expect(getSubmitButton()).toBeDisabled();
    fireEvent.click(getSubmitButton());
    expect(onAnswer).not.toHaveBeenCalled();

    // 草稿仍可起草（勾选保留），busy 结束即可提交。
    expect(getDockOption('使用当前日期')).toHaveAttribute('data-selected', 'true');
  });

  it('keys per-question drafts by state id so a re-asked same-text question starts fresh', () => {
    const reAsked: AIClarificationState = {
      ...singleState,
      id: 'clarification-field-missing-question-single-r2',
    };
    const { rerender } = render(
      <ClarificationDock states={[singleState]} onAnswer={vi.fn()} />,
    );

    fireEvent.change(getFreeformInput(), { target: { value: '第一轮草稿' } });
    fireEvent.click(getDockOption('使用当前日期'));
    expect(getDockOption('使用当前日期')).toHaveAttribute('data-selected', 'true');

    rerender(<ClarificationDock states={[reAsked]} onAnswer={vi.fn()} />);
    expect(getDockOption('使用当前日期')).toHaveAttribute('data-selected', 'false');
    expect(getFreeformInput().value).toBe('');
  });

  it('submits freeform on Enter unless IME is composing', () => {
    const onAnswer = vi.fn();
    render(<ClarificationDock states={[singleState]} onAnswer={onAnswer} />);

    const input = getFreeformInput() as HTMLInputElement;
    fireEvent.change(input, { target: { value: '补充说明' } });

    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    expect(onAnswer).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onAnswer).toHaveBeenCalledWith({
      questionId: 'question-single',
      stateId: singleState.id,
      text: '补充说明',
    });
  });

  it('locks sibling questions while an async submission is pending without wiping sibling drafts or deadlocking (#68 #11)', async () => {
    let resolveFirst: (() => void) | null = null;
    const onAnswer = vi.fn().mockImplementationOnce(
      () => new Promise<void>((resolve) => {
        resolveFirst = resolve;
      }),
    );

    render(<ClarificationDock states={[singleState, multiState]} onAnswer={onAnswer} />);

    const freeforms = screen.getAllByTestId('ai-chat-dock-freeform') as HTMLInputElement[];
    const submitButtons = screen.getAllByTestId('ai-chat-dock-submit');

    fireEvent.change(freeforms[0], { target: { value: '回答1' } });
    fireEvent.change(freeforms[1], { target: { value: '回答2草稿' } });

    // 提交第 1 题（Promise 悬停、外部 busy 仍为 false）
    fireEvent.click(submitButtons[0]);
    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(submitButtons[1]).toBeDisabled();

    // 连点第 2 题不应重复触发回调，也不能清空第 2 题草稿
    fireEvent.click(submitButtons[1]);
    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(freeforms[1].value).toBe('回答2草稿');

    // 第 1 题 Promise 完成后（即使 busy 从未翻转），第 2 题恢复可提交、无死锁
    await act(async () => {
      resolveFirst?.();
      await Promise.resolve();
    });

    expect(screen.getAllByTestId('ai-chat-dock-submit')[1]).toBeEnabled();
    fireEvent.click(screen.getAllByTestId('ai-chat-dock-submit')[1]);
    expect(onAnswer).toHaveBeenCalledTimes(2);
    expect(onAnswer).toHaveBeenLastCalledWith({
      questionId: 'question-multi',
      stateId: multiState.id,
      text: '回答2草稿',
    });
  });

  it('preserves freeform draft when async onAnswer resolves false or rejects, clearing only on success (T14-03)', async () => {
    const onAnswer = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockRejectedValueOnce(new Error('network error'))
      .mockResolvedValueOnce(true);

    render(<ClarificationDock states={[singleState]} onAnswer={onAnswer} />);

    const input = getFreeformInput() as HTMLInputElement;
    fireEvent.change(input, { target: { value: '需要保留的澄清草稿' } });

    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-chat-dock-submit'));
    });
    expect(getFreeformInput().value).toBe('需要保留的澄清草稿');

    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-chat-dock-submit'));
    });
    expect(getFreeformInput().value).toBe('需要保留的澄清草稿');

    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-chat-dock-submit'));
    });
    expect(getFreeformInput().value).toBe('');
  });

  it('disables cancel-local and focus-input chips while busy instead of silently ignoring clicks', () => {
    const onAnswer = vi.fn();
    const actionState = {
      ...singleState,
      id: 'clarification-action-kinds',
      allowFreeform: false,
      question: {
        id: 'q-action-kinds',
        question: '请选择接下来的处理方式',
        selectionMode: 'single' as const,
        options: [
          { id: 'opt-send', label: '继续分析', contextAppend: '继续分析', actionKind: 'send' },
          { id: 'opt-focus', label: '我来补充', contextAppend: '', actionKind: 'focus-input' },
          { id: 'opt-cancel', label: '先算了', contextAppend: '', actionKind: 'cancel-local' },
        ],
      },
    } as unknown as AIClarificationState;

    render(<ClarificationDock states={[actionState]} onAnswer={onAnswer} busy />);

    expect(getDockOption('我来补充')).toBeDisabled();
    expect(getDockOption('先算了')).toBeDisabled();
    expect(getDockOption('我来补充')).toHaveAttribute('title', '回复生成中，请稍后再操作');
    expect(getDockOption('继续分析')).toBeEnabled();
    fireEvent.click(getDockOption('先算了'));
    fireEvent.click(getDockOption('我来补充'));
    expect(onAnswer).not.toHaveBeenCalled();
  });
});
