import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AI_QUICK_TASK_MODES,
  COMPOSER_TOOLS_QUICK_MODES,
  getQuickTaskModeById,
} from '../../shared/ai/quickTaskModes';
import { ComposerBar } from './ComposerBar';
import { aiAssistantRenderCounters } from './useAIChatController';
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
    expect(screen.getByTestId('ai-composer-tools-trigger')).toBeInTheDocument();
    expect(screen.getByTestId('ai-composer-slash-trigger')).toBeInTheDocument();
  });

  it('routes reasoning effort changes from the merged model popover', () => {
    const handlers = renderComposer({ reasoningEffort: 'high' });

    expect(screen.getByTestId('ai-chat-model-trigger')).toHaveTextContent('gpt-test · 高');

    fireEvent.click(screen.getByTestId('ai-chat-model-trigger'));
    const slider = screen.getByTestId('ai-chat-effort-slider') as HTMLInputElement;
    expect(slider.value).toBe('3');
    fireEvent.change(slider, { target: { value: '2' } });
    expect(handlers.onReasoningEffortChange).toHaveBeenCalledWith('medium');

    const options = screen.getAllByTestId('ai-chat-effort-option');
    fireEvent.click(options[1]);

    expect(handlers.onReasoningEffortChange).toHaveBeenCalledWith('low');
  });

  it('keeps tools menu focused on session switches and clear-context without duplicating slash items', () => {
    renderComposer();

    fireEvent.click(screen.getByTestId('ai-composer-tools-trigger'));
    expect(screen.getByRole('menuitemcheckbox', { name: '联网增强' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitemcheckbox', { name: '本地知识库与日志' })).not.toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: '本周复盘' })).not.toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: '学业陪跑' })).not.toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: '清空上下文' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'MCP' })).not.toBeInTheDocument();
    expect(screen.queryByText(/tokens/)).not.toBeInTheDocument();
    expect(screen.queryByTestId('ai-composer-incognito-toggle')).not.toBeInTheDocument();
  });

  it('renders incognito toggle inside tools menu only when onToggleIncognito is provided', () => {
    const onToggleIncognito = vi.fn();
    renderComposer({ incognito: false, onToggleIncognito });

    fireEvent.click(screen.getByTestId('ai-composer-tools-trigger'));
    const toggleBtn = screen.getByTestId('ai-composer-incognito-toggle');
    expect(toggleBtn).toBeInTheDocument();
    expect(toggleBtn).toHaveTextContent('无痕模式');
    expect(toggleBtn).toHaveAttribute('aria-label', '无痕模式');
    expect(toggleBtn).toHaveAttribute('aria-pressed', 'false');
    expect(toggleBtn).not.toHaveAttribute('data-on');

    fireEvent.click(toggleBtn);
    expect(onToggleIncognito).toHaveBeenCalledTimes(1);
  });

  it('prevents premature blur on send button mousedown and submits draft cleanly on click', () => {
    const handlers = renderComposer({ value: '' });
    const textbox = screen.getByRole('textbox', { name: 'AI 输入' });
    fireEvent.focus(textbox);
    fireEvent.change(textbox, { target: { value: '点击发送按钮测试' } });

    const sendBtn = screen.getByRole('button', { name: '发送' });
    const mouseDownEvt = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    sendBtn.dispatchEvent(mouseDownEvt);
    expect(mouseDownEvt.defaultPrevented).toBe(true);

    fireEvent.click(sendBtn);
    expect(handlers.onSend).toHaveBeenCalledWith('点击发送按钮测试');
    expect(textbox).toHaveValue('');
  });

  it('marks incognito toggle pressed and renders dismissible flag chip when incognito is true', () => {
    const onToggleIncognito = vi.fn();
    renderComposer({ incognito: true, onToggleIncognito });

    expect(screen.getByTestId('ai-composer-flag-incognito')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('ai-composer-tools-trigger'));
    const toggleBtn = screen.getByTestId('ai-composer-incognito-toggle');
    expect(toggleBtn).toHaveAttribute('aria-pressed', 'true');
    expect(toggleBtn).toHaveAttribute('data-on', 'true');
  });

  it('routes model, tool toggle, quick phrase, and clear-context actions', () => {
    const handlers = renderComposer();

    fireEvent.click(screen.getByTestId('ai-chat-model-trigger'));
    fireEvent.click(screen.getAllByTestId('ai-chat-model-option')[1]);
    fireEvent.click(screen.getByTestId('ai-composer-tools-trigger'));
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: '联网增强' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '清空上下文' }));
    fireEvent.click(screen.getByTestId('ai-composer-slash-trigger'));
    fireEvent.click(screen.getByRole('menuitem', { name: '本周复盘' }));
    fireEvent.click(screen.getByTestId('ai-composer-slash-trigger'));
    fireEvent.click(screen.getByRole('menuitem', { name: '学业陪跑' }));

    expect(handlers.onModelChange).toHaveBeenCalledWith('qwen-test');
    expect(handlers.onToolStateChange).toHaveBeenCalledWith({
      localRecords: true,
      webSearch: true,
      knowledgeBase: false,
      mcp: false,
    });
    expect(handlers.onQuickPhrase).toHaveBeenCalledWith('本周复盘');
    expect(handlers.onQuickPhrase).toHaveBeenCalledWith('学业陪跑');
    expect(handlers.onClearContext).toHaveBeenCalled();
  });

  it('marks enabled tool pills and sends the message', () => {
    const handlers = renderComposer();

    fireEvent.click(screen.getByTestId('ai-composer-tools-trigger'));
    expect(screen.getByRole('menuitemcheckbox', { name: '联网增强' })).toHaveAttribute(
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
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    fireEvent.keyDown(input, { key: 'Process' });
    expect(handlers.onSend).toHaveBeenCalledTimes(1);
  });

  it('never sets HTML disabled attribute on send button and marks data-empty when blank', () => {
    renderComposer({ value: '', busy: false });
    const sendBtn = screen.getByRole('button', { name: '发送' });
    expect(sendBtn).not.toHaveAttribute('disabled');
    expect(sendBtn).toHaveAttribute('data-empty', 'true');
  });

  it('keeps pre-typed draft and ignores Enter while busy (M2)', () => {
    const onCancel = vi.fn();
    const handlers = renderComposer({
      value: '',
      busy: true,
      onCancel,
    });
    const input = screen.getByRole('textbox', { name: 'AI 输入' });

    fireEvent.change(input, { target: { value: '生成期间提前输入的下一条消息' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(handlers.onSend).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    expect(handlers.onChange).not.toHaveBeenCalledWith('');
    expect(input).toHaveValue('生成期间提前输入的下一条消息');
  });

  it('switches send action to stop button during busy without disabled attribute and keeps draft on click (M1)', () => {
    const onCancel = vi.fn();
    const handlers = renderComposer({
      value: '预输入草稿内容',
      busy: true,
      onCancel,
    });

    const stopBtn = screen.getByTestId('ai-chat-stop');
    expect(stopBtn).toHaveAttribute('aria-label', '停止生成');
    expect(stopBtn).toHaveAttribute('title', '停止生成');
    expect(stopBtn).not.toBeDisabled();
    expect(screen.queryByRole('button', { name: '发送' })).not.toBeInTheDocument();

    fireEvent.click(stopBtn);

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(handlers.onSend).not.toHaveBeenCalled();
    expect(handlers.onChange).not.toHaveBeenCalledWith('');
    expect(screen.getByRole('textbox', { name: 'AI 输入' })).toHaveValue('预输入草稿内容');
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

  describe('memo（流式#6 渲染治理）', () => {
    afterEach(() => {
      aiAssistantRenderCounters.composerBar = 0;
    });

    const memoProps = () => ({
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
      quickPhrases: ['本周复盘', '学业陪跑'],
      busy: false,
      placeholder: '继续追问，或输入指令（如：把周五的任务移到上午）...',
      onChange: vi.fn(),
      onSend: vi.fn(),
      onModelChange: vi.fn(),
      onModelOptionsRefresh: vi.fn(),
      onReasoningEffortChange: vi.fn(),
      onToolStateChange: vi.fn(),
      onQuickPhrase: vi.fn(),
      onClearContext: vi.fn(),
    });

    it('skips re-rendering when the page re-renders with reference-stable props (流式 flush)', () => {
      const props = memoProps();
      const { rerender } = render(<ComposerBar {...props} />);
      aiAssistantRenderCounters.composerBar = 0;

      // 页面因流式 flush 重渲染：回调引用稳定（useCallback）、草稿为本地 state
      // （value/quickPhrases 等引用不变）→ memo 命中，输入区不重渲染。
      rerender(<ComposerBar {...props} />);
      rerender(<ComposerBar {...props} />);

      expect(aiAssistantRenderCounters.composerBar).toBe(0);
    });

    it('re-renders when the external draft value actually changes (预填/清空)', () => {
      const props = memoProps();
      aiAssistantRenderCounters.composerBar = 0;
      const { rerender } = render(<ComposerBar {...props} />);
      aiAssistantRenderCounters.composerBar = 0;

      rerender(<ComposerBar {...props} value="帮我拆解学习任务：" />);

      // 两次渲染：value prop 变化一次 + 草稿本地 state 同步 effect 一次。
      expect(aiAssistantRenderCounters.composerBar).toBe(2);
      expect(screen.getByRole('textbox', { name: 'AI 输入' })).toHaveValue('帮我拆解学习任务：');
    });

    it('keeps memo skip-render when incognito props stay reference-stable and updates on incognito change', () => {
      const onToggleIncognito = vi.fn();
      const props = {
        ...memoProps(),
        incognito: false,
        onToggleIncognito,
      };
      const { rerender } = render(<ComposerBar {...props} />);
      aiAssistantRenderCounters.composerBar = 0;

      rerender(<ComposerBar {...props} />);
      rerender(<ComposerBar {...props} />);
      expect(aiAssistantRenderCounters.composerBar).toBe(0);

      rerender(<ComposerBar {...props} incognito={true} />);
      expect(aiAssistantRenderCounters.composerBar).toBe(1);
      expect(screen.getByTestId('ai-composer-flag-incognito')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('ai-composer-tools-trigger'));
      expect(screen.getByTestId('ai-composer-incognito-toggle')).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    });

    it('renders reply length segmented controls inside the model popover when onReplyLengthChange is provided', () => {
      const onReplyLengthChange = vi.fn();
      renderComposer({
        replyLength: 'detailed',
        onReplyLengthChange,
      });

      fireEvent.click(screen.getByTestId('ai-chat-model-trigger'));
      const options = screen.getAllByTestId('ai-chat-reply-length-option');
      expect(options[0]).toHaveAttribute('aria-pressed', 'true');
      fireEvent.click(options[2]);

      expect(onReplyLengthChange).toHaveBeenCalledWith('concise');
    });
  });

  it('disables clear context button when busy is true (AI-09)', () => {
    const handlers = renderComposer({ busy: true });
    fireEvent.click(screen.getByTestId('ai-composer-tools-trigger'));
    const clearButton = screen.getByRole('menuitem', { name: '清空上下文' });
    expect(clearButton).toBeDisabled();
    fireEvent.click(clearButton);
    expect(handlers.onClearContext).not.toHaveBeenCalled();
  });

  describe('quick mode chips & slash filtering (Round 6)', () => {
    it('renders active mode chip, switches placeholder, allows blank send only for allowEmptySend modes, and dismisses cleanly', () => {
      const weekly = getQuickTaskModeById('weekly-reflection')!;
      const academic = getQuickTaskModeById('academic-coaching')!;
      const onClearQuickMode = vi.fn();
      const handlers = renderComposer({
        value: '',
        activeQuickMode: weekly,
        quickModes: COMPOSER_TOOLS_QUICK_MODES,
        slashModes: AI_QUICK_TASK_MODES,
        onSelectQuickMode: vi.fn(),
        onClearQuickMode,
      });

      expect(screen.getByTestId('ai-composer-active-mode')).toHaveTextContent('本周复盘');
      const textbox = screen.getByRole('textbox', { name: 'AI 输入' });
      expect(textbox).toHaveAttribute('placeholder', weekly.placeholder);

      const sendBtn = screen.getByRole('button', { name: '发送' });
      expect(sendBtn).not.toHaveAttribute('data-empty');
      expect(sendBtn).not.toHaveAttribute('disabled');

      fireEvent.click(sendBtn);
      expect(handlers.onSend).toHaveBeenCalledWith('');

      fireEvent.keyDown(textbox, { key: 'Backspace' });
      expect(onClearQuickMode).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByTestId('ai-composer-active-mode'));
      expect(onClearQuickMode).toHaveBeenCalledTimes(2);

      // 需补充内容的模式在空输入时仍标记 data-empty 且不可提交空白。
      const second = renderComposer({
        value: '',
        activeQuickMode: academic,
        quickModes: COMPOSER_TOOLS_QUICK_MODES,
        slashModes: AI_QUICK_TASK_MODES,
        onSelectQuickMode: vi.fn(),
        onClearQuickMode,
      });
      const secondSendButtons = screen.getAllByRole('button', { name: '发送' });
      const academicSendBtn = secondSendButtons[secondSendButtons.length - 1];
      expect(academicSendBtn).toHaveAttribute('data-empty', 'true');
      fireEvent.click(academicSendBtn);
      expect(second.onSend).not.toHaveBeenCalled();
    });

    it('exposes all 8 modes in slash menu, filters live on /query, selects via Enter, and preserves existing draft text', () => {
      const onSelectQuickMode = vi.fn();
      const handlers = renderComposer({
        value: '',
        quickModes: COMPOSER_TOOLS_QUICK_MODES,
        slashModes: AI_QUICK_TASK_MODES,
        onSelectQuickMode,
        onClearQuickMode: vi.fn(),
      });
      const textbox = screen.getByRole('textbox', { name: 'AI 输入' });

      fireEvent.change(textbox, { target: { value: '/' } });
      const slashMenu = screen.getByTestId('ai-composer-slash-menu');
      expect(slashMenu.querySelectorAll('[data-mode-id]').length).toBe(8);

      fireEvent.change(textbox, { target: { value: '/排期' } });
      expect(slashMenu.querySelectorAll('[data-mode-id]').length).toBe(1);
      fireEvent.keyDown(textbox, { key: 'Enter' });
      expect(onSelectQuickMode).toHaveBeenCalledWith(getQuickTaskModeById('energy-planning'));
      expect(handlers.onSend).not.toHaveBeenCalled();
      expect(textbox).toHaveValue('');

      // 已有普通文字时点击 `/` 菜单项，保留原有草稿。
      fireEvent.change(textbox, { target: { value: '明天记得复习线代' } });
      fireEvent.click(screen.getByTestId('ai-composer-slash-trigger'));
      fireEvent.click(screen.getByRole('menuitem', { name: '学业陪跑' }));
      expect(onSelectQuickMode).toHaveBeenCalledWith(getQuickTaskModeById('academic-coaching'));
      expect(textbox).toHaveValue('明天记得复习线代');
    });

    it('keeps memo skip-render when quick mode props are reference-stable', () => {
      const props = {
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
        quickPhrases: ['本周复盘', '学业陪跑'],
        quickModes: COMPOSER_TOOLS_QUICK_MODES,
        slashModes: AI_QUICK_TASK_MODES,
        activeQuickMode: null,
        busy: false,
        placeholder: '继续追问，或输入指令（如：把周五的任务移到上午）...',
        onChange: vi.fn(),
        onSend: vi.fn(),
        onModelChange: vi.fn(),
        onModelOptionsRefresh: vi.fn(),
        onReasoningEffortChange: vi.fn(),
        onToolStateChange: vi.fn(),
        onQuickPhrase: vi.fn(),
        onSelectQuickMode: vi.fn(),
        onClearQuickMode: vi.fn(),
        onClearContext: vi.fn(),
      };
      const { rerender } = render(<ComposerBar {...props} />);
      aiAssistantRenderCounters.composerBar = 0;

      rerender(<ComposerBar {...props} />);
      rerender(<ComposerBar {...props} />);
      expect(aiAssistantRenderCounters.composerBar).toBe(0);
    });

    it('navigates the / slash menu with ArrowDown/ArrowUp/Home/End and confirms the highlighted mode on Enter', () => {
      const onSelectQuickMode = vi.fn();
      const onClearContext = vi.fn();
      render(
        <ComposerBar
          value=""
          model="gpt-test"
          modelOptions={modelOptions}
          modelOptionsLoading={false}
          modelOptionsError={null}
          modelOptionsNotConfigured={false}
          reasoningEffort="default"
          toolState={{
            localRecords: true,
            webSearch: false,
            knowledgeBase: false,
            mcp: false,
          }}
          quickPhrases={['本周复盘', '学业陪跑']}
          quickModes={COMPOSER_TOOLS_QUICK_MODES}
          slashModes={AI_QUICK_TASK_MODES}
          activeQuickMode={null}
          busy={false}
          onChange={vi.fn()}
          onSend={vi.fn()}
          onModelChange={vi.fn()}
          onModelOptionsRefresh={vi.fn()}
          onReasoningEffortChange={vi.fn()}
          onToolStateChange={vi.fn()}
          onQuickPhrase={vi.fn()}
          onSelectQuickMode={onSelectQuickMode}
          onClearQuickMode={vi.fn()}
          onClearContext={onClearContext}
        />,
      );

      const input = screen.getByRole('textbox', { name: 'AI 输入' });
      fireEvent.change(input, { target: { value: '/' } });

      const items = screen.getAllByRole('menuitem');
      expect(items[0]).toHaveAttribute('data-highlighted', 'true');

      // 按两次下方向键选中第 3 项（index 2）并回车确认
      fireEvent.keyDown(input, { key: 'ArrowDown' });
      fireEvent.keyDown(input, { key: 'ArrowDown' });
      expect(screen.getAllByRole('menuitem')[2]).toHaveAttribute('data-highlighted', 'true');

      fireEvent.keyDown(input, { key: 'Enter' });
      expect(onSelectQuickMode).toHaveBeenCalledTimes(1);
      expect(onSelectQuickMode).toHaveBeenCalledWith(AI_QUICK_TASK_MODES[2]);

      // 再次输入 `/` 后按 End 跳至末尾快捷模式并回车触发（不含清空上下文）
      fireEvent.change(input, { target: { value: '/' } });
      expect(screen.queryByRole('menuitem', { name: /清空上下文/ })).not.toBeInTheDocument();
      fireEvent.keyDown(input, { key: 'End' });
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(onClearContext).not.toHaveBeenCalled();
      expect(onSelectQuickMode).toHaveBeenLastCalledWith(AI_QUICK_TASK_MODES[AI_QUICK_TASK_MODES.length - 1]);
    });
  });

  describe('edge cases hardening (#68 #4, #5, #14, #16)', () => {
    it('does not send literal /xyz on Enter when slash menu has 0 matches, and respects slashDismissed on Escape', () => {
      const handlers = renderComposer({
        value: '',
        quickModes: COMPOSER_TOOLS_QUICK_MODES,
        slashModes: AI_QUICK_TASK_MODES,
        onSelectQuickMode: vi.fn(),
        onClearQuickMode: vi.fn(),
      });
      const input = screen.getByRole('textbox', { name: 'AI 输入' });
      input.focus();

      fireEvent.change(input, { target: { value: '/xyz' } });
      expect(screen.getByTestId('ai-composer-slash-menu')).toBeInTheDocument();
      expect(screen.getByText('未找到匹配的快捷模式')).toBeInTheDocument();

      // 0 匹配时按 Enter 不应发送字面量 "/xyz"
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(handlers.onSend).not.toHaveBeenCalled();
      expect(input).toHaveValue('/xyz');

      // 键入唤出 `/` 菜单后按 Escape：关闭菜单、保持焦点在 textarea（不跳去触发按钮）、并记录 slashDismissed
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(screen.queryByTestId('ai-composer-slash-menu')).not.toBeInTheDocument();
      expect(document.activeElement).toBe(input);

      // 继续输入 /etc/hosts 不再自动重开菜单，回车可正常发送
      fireEvent.change(input, { target: { value: '/etc/hosts' } });
      expect(screen.queryByTestId('ai-composer-slash-menu')).not.toBeInTheDocument();
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(handlers.onSend).toHaveBeenCalledWith('/etc/hosts');

      // 清除前导 `/` 后重新输入 `/` 会再次自动唤出菜单
      fireEvent.change(input, { target: { value: '/' } });
      expect(screen.getByTestId('ai-composer-slash-menu')).toBeInTheDocument();
    });

    it('does not auto-open slash menu or wipe draft when pasting multi-token /path text', () => {
      const handlers = renderComposer({
        value: '',
        quickModes: COMPOSER_TOOLS_QUICK_MODES,
        slashModes: AI_QUICK_TASK_MODES,
        onSelectQuickMode: vi.fn(),
        onClearQuickMode: vi.fn(),
      });
      const input = screen.getByRole('textbox', { name: 'AI 输入' });

      fireEvent.change(input, { target: { value: '/notes 今天要整理的会议纪要' } });
      expect(screen.queryByTestId('ai-composer-slash-menu')).not.toBeInTheDocument();

      fireEvent.keyDown(input, { key: 'Enter' });
      expect(handlers.onSend).toHaveBeenCalledWith('/notes 今天要整理的会议纪要');
    });

    it('focuses textarea when clicking / trigger so ArrowDown and Enter work identically with existing draft text', () => {
      const onSelectQuickMode = vi.fn();
      const handlers = renderComposer({
        value: '明天记得复习线代',
        quickModes: COMPOSER_TOOLS_QUICK_MODES,
        slashModes: AI_QUICK_TASK_MODES,
        onSelectQuickMode,
        onClearQuickMode: vi.fn(),
      });
      const input = screen.getByRole('textbox', { name: 'AI 输入' });
      const trigger = screen.getByTestId('ai-composer-slash-trigger');

      fireEvent.click(trigger);
      expect(screen.getByTestId('ai-composer-slash-menu')).toBeInTheDocument();
      expect(document.activeElement).toBe(input);

      fireEvent.keyDown(input, { key: 'ArrowDown' });
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(onSelectQuickMode).toHaveBeenCalledWith(AI_QUICK_TASK_MODES[1]);
      expect(handlers.onSend).not.toHaveBeenCalled();
      expect(input).toHaveValue('明天记得复习线代');
    });

    it('prevents textarea blur on slash/tools menu item mousedown so transient /query is not flushed', () => {
      const onSelectQuickMode = vi.fn();
      const handlers = renderComposer({
        value: '',
        quickModes: COMPOSER_TOOLS_QUICK_MODES,
        slashModes: AI_QUICK_TASK_MODES,
        onSelectQuickMode,
        onClearQuickMode: vi.fn(),
      });
      const input = screen.getByRole('textbox', { name: 'AI 输入' });
      input.focus();

      fireEvent.change(input, { target: { value: '/复盘' } });
      const slashItem = screen.getByRole('menuitem', { name: '本周复盘' });
      const slashMouseDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      slashItem.dispatchEvent(slashMouseDown);
      expect(slashMouseDown.defaultPrevented).toBe(true);

      fireEvent.click(slashItem);
      expect(onSelectQuickMode).toHaveBeenCalledWith(getQuickTaskModeById('weekly-reflection'));
      expect(handlers.onChange).not.toHaveBeenCalledWith('/复盘');

      fireEvent.click(screen.getByTestId('ai-composer-tools-trigger'));
      const webSearchItem = screen.getByRole('menuitemcheckbox', { name: '联网增强' });
      const toolsMouseDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      webSearchItem.dispatchEvent(toolsMouseDown);
      expect(toolsMouseDown.defaultPrevented).toBe(true);
    });

    it('does not clear activeQuickMode on auto-repeated Backspace keydown', () => {
      const weekly = getQuickTaskModeById('weekly-reflection')!;
      const onClearQuickMode = vi.fn();
      renderComposer({
        value: '',
        activeQuickMode: weekly,
        quickModes: COMPOSER_TOOLS_QUICK_MODES,
        slashModes: AI_QUICK_TASK_MODES,
        onSelectQuickMode: vi.fn(),
        onClearQuickMode,
      });
      const input = screen.getByRole('textbox', { name: 'AI 输入' });

      fireEvent.keyDown(input, { key: 'Backspace', repeat: true });
      expect(onClearQuickMode).not.toHaveBeenCalled();

      fireEvent.keyDown(input, { key: 'Backspace', repeat: false });
      expect(onClearQuickMode).toHaveBeenCalledTimes(1);
    });

    it('does not consume Escape when an external modal dialog or sidebar rename input owns focus, and closes menu on focusout', () => {
      const externalEscSpy = vi.fn();
      render(
        <div>
          <input className="aiwb-sidebar__rename-input" aria-label="外部重命名输入框" />
          <div role="dialog" aria-label="外部设置弹窗" data-testid="external-dialog">
            弹窗内容
          </div>
          <button type="button" data-testid="outside-focus-target">外部按钮</button>
          <ComposerBar
            value=""
            model="gpt-test"
            modelOptions={modelOptions}
            modelOptionsLoading={false}
            modelOptionsError={null}
            modelOptionsNotConfigured={false}
            reasoningEffort="default"
            toolState={{ localRecords: true, webSearch: false, knowledgeBase: false, mcp: false }}
            quickPhrases={['本周复盘']}
            busy={false}
            onChange={vi.fn()}
            onSend={vi.fn()}
            onModelChange={vi.fn()}
            onModelOptionsRefresh={vi.fn()}
            onReasoningEffortChange={vi.fn()}
            onToolStateChange={vi.fn()}
            onQuickPhrase={vi.fn()}
            onClearContext={vi.fn()}
          />
        </div>,
      );

      window.addEventListener('keydown', externalEscSpy);
      try {
        fireEvent.click(screen.getByTestId('ai-composer-tools-trigger'));
        expect(screen.getByTestId('ai-composer-tools-menu')).toBeInTheDocument();

        // 存在外部 dialog 时，ComposerBar 捕获监听不拦截 Escape
        const escEvent = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
        window.dispatchEvent(escEvent);
        expect(externalEscSpy).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('ai-composer-tools-menu')).toBeInTheDocument();

        // 移除外部 dialog 后，若焦点位于重命名输入框，同样不拦截 Escape
        screen.getByTestId('external-dialog').remove();
        const renameInput = screen.getByLabelText('外部重命名输入框');
        fireEvent.keyDown(renameInput, { key: 'Escape' });
        expect(externalEscSpy).toHaveBeenCalledTimes(2);

        // focusout 离开输入区时自动收起弹层
        const outsideBtn = screen.getByTestId('outside-focus-target');
        const toolsTrigger = screen.getByTestId('ai-composer-tools-trigger');
        fireEvent.focusOut(toolsTrigger, { relatedTarget: outsideBtn });
        expect(screen.queryByTestId('ai-composer-tools-menu')).not.toBeInTheDocument();
      } finally {
        window.removeEventListener('keydown', externalEscSpy);
      }
    });

    it('flips composer popover placement between top and bottom based on available viewport height', () => {
      renderComposer({
        value: '',
        slashModes: AI_QUICK_TASK_MODES,
        onSelectQuickMode: vi.fn(),
        onClearQuickMode: vi.fn(),
      });
      const trigger = screen.getByTestId('ai-composer-slash-trigger');
      const rectSpy = vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({
        top: 60,
        bottom: 92,
        left: 100,
        right: 132,
        width: 32,
        height: 32,
        x: 100,
        y: 60,
        toJSON: () => ({}),
      });

      try {
        fireEvent.click(trigger);
        const menuDown = screen.getByTestId('ai-composer-slash-menu');
        expect(menuDown).toHaveAttribute('data-placement', 'bottom');
        expect(menuDown.style.getPropertyValue('--aiwb-popover-max-height')).toMatch(/^\d+px$/);

        fireEvent.click(trigger);
        rectSpy.mockReturnValue({
          top: window.innerHeight - 64,
          bottom: window.innerHeight - 32,
          left: 100,
          right: 132,
          width: 32,
          height: 32,
          x: 100,
          y: window.innerHeight - 64,
          toJSON: () => ({}),
        });
        fireEvent.click(trigger);
        const menuUp = screen.getByTestId('ai-composer-slash-menu');
        expect(menuUp).toHaveAttribute('data-placement', 'top');
      } finally {
        rectSpy.mockRestore();
      }
    });

    it('AI-041 & AI-123 & AI-124 & AI-145 & AI-105: handles @ keyboard nav, cursor-aware newline-preserving replace, symmetric reset, permission guard, and rejected onSend', async () => {
      const localRefs = await import('./aiLocalRefs');
      const loadSpy = vi.spyOn(localRefs, 'loadLocalRefCatalog').mockResolvedValue([
        { id: 'task:1', kind: 'task', title: '任务甲', subtitle: '今日' },
        { id: 'task:2', kind: 'task', title: '任务乙', subtitle: '今日' },
        { id: 'task:3', kind: 'task', title: '任务丙', subtitle: '今日' },
      ]);
      const onAttachedRefsChange = vi.fn();
      const onSend = vi.fn().mockReturnValue(false);
      const { rerender } = render(
        <ComposerBar
          value=""
          sessionKey="s-1"
          model="gpt-test"
          modelOptions={modelOptions}
          modelOptionsLoading={false}
          modelOptionsError={null}
          modelOptionsNotConfigured={false}
          reasoningEffort="default"
          toolState={{ localRecords: true, webSearch: false, knowledgeBase: false, mcp: false }}
          quickPhrases={['本周复盘']}
          busy={false}
          attachedRefs={[]}
          onAttachedRefsChange={onAttachedRefsChange}
          permissionSettings={{
            allowLocalRecordsRead: true,
            autoLowRiskWrites: true,
            allowWellnessWrites: true,
            notesReadOnly: false,
            enableWebSearch: false,
            outboundPolicy: 'query-only',
          }}
          onUpdatePermissions={vi.fn()}
          onChange={vi.fn()}
          onSend={onSend}
          onModelChange={vi.fn()}
          onModelOptionsRefresh={vi.fn()}
          onReasoningEffortChange={vi.fn()}
          onToolStateChange={vi.fn()}
          onQuickPhrase={vi.fn()}
          onClearContext={vi.fn()}
        />,
      );

      try {
        const input = screen.getByRole('textbox', { name: 'AI 输入' }) as HTMLTextAreaElement;

        // AI-124：换行后键入 @，按 ArrowDown / End / Enter 选中高亮项且不吞换行、不发消息
        fireEvent.change(input, { target: { value: '帮我看看\n@', selectionStart: 6 } });
        expect(await screen.findByTestId('ai-at-menu')).toBeInTheDocument();
        await screen.findByText('任务丙');

        fireEvent.keyDown(input, { key: 'ArrowDown' });
        fireEvent.keyDown(input, { key: 'End' });
        expect(screen.getAllByTestId('ai-at-option')[2]).toHaveAttribute('data-highlighted', 'true');
        fireEvent.keyDown(input, { key: 'Home' });
        expect(screen.getAllByTestId('ai-at-option')[0]).toHaveAttribute('data-highlighted', 'true');
        fireEvent.keyDown(input, { key: 'ArrowDown' });
        expect(screen.getAllByTestId('ai-at-option')[1]).toHaveAttribute('data-highlighted', 'true');
        // IME 组合中 Enter 不触发选中
        fireEvent.keyDown(input, { key: 'Enter', isComposing: true, keyCode: 229 });
        expect(onAttachedRefsChange).not.toHaveBeenCalled();

        fireEvent.keyDown(input, { key: 'Enter' });
        expect(onSend).not.toHaveBeenCalled();
        expect(onAttachedRefsChange).toHaveBeenCalledWith([
          expect.objectContaining({ id: 'task:2', title: '任务乙' }),
        ]);
        expect(input.value).toBe('帮我看看\n');

        // AI-124：草稿中间输入 @（光标位于句中）也能触发并仅替换该区间
        fireEvent.change(input, { target: { value: '前面 @ 后面', selectionStart: 4 } });
        expect(await screen.findByTestId('ai-at-menu')).toBeInTheDocument();
        fireEvent.keyDown(input, { key: 'Enter' });
        expect(input.value).toBe('前面  后面');

        // AI-123：按 Esc 关闭后切换会话应重置 atDismissed，再打 @ 正常自动弹出
        fireEvent.change(input, { target: { value: '测试 @', selectionStart: 4 } });
        expect(screen.getByTestId('ai-at-menu')).toBeInTheDocument();
        fireEvent.keyDown(window, { key: 'Escape' });
        expect(screen.queryByTestId('ai-at-menu')).not.toBeInTheDocument();

        rerender(
          <ComposerBar
            value=""
            sessionKey="s-2"
            model="gpt-test"
            modelOptions={modelOptions}
            modelOptionsLoading={false}
            modelOptionsError={null}
            modelOptionsNotConfigured={false}
            reasoningEffort="default"
            toolState={{ localRecords: true, webSearch: false, knowledgeBase: false, mcp: false }}
            quickPhrases={['本周复盘']}
            busy={false}
            attachedRefs={[]}
            onAttachedRefsChange={onAttachedRefsChange}
            permissionSettings={{
              allowLocalRecordsRead: true,
              autoLowRiskWrites: true,
              allowWellnessWrites: true,
              notesReadOnly: false,
              enableWebSearch: false,
              outboundPolicy: 'query-only',
            }}
            onUpdatePermissions={vi.fn()}
            onChange={vi.fn()}
            onSend={onSend}
            onModelChange={vi.fn()}
            onModelOptionsRefresh={vi.fn()}
            onReasoningEffortChange={vi.fn()}
            onToolStateChange={vi.fn()}
            onQuickPhrase={vi.fn()}
            onClearContext={vi.fn()}
          />,
        );
        fireEvent.change(input, { target: { value: '@', selectionStart: 1 } });
        expect(await screen.findByTestId('ai-at-menu')).toBeInTheDocument();

        // AI-105：onSend 返回 false 时保留草稿不清空
        fireEvent.keyDown(window, { key: 'Escape' });
        fireEvent.change(input, { target: { value: '待保留草稿', selectionStart: 5 } });
        fireEvent.keyDown(input, { key: 'Enter' });
        expect(onSend).toHaveBeenCalledWith('待保留草稿');
        expect(input.value).toBe('待保留草稿');

        // AI-145：关闭本地记录读取权限时阻止 loadLocalRefCatalog 并显示权限提示与跳转按钮
        loadSpy.mockClear();
        rerender(
          <ComposerBar
            value=""
            sessionKey="s-3"
            model="gpt-test"
            modelOptions={modelOptions}
            modelOptionsLoading={false}
            modelOptionsError={null}
            modelOptionsNotConfigured={false}
            reasoningEffort="default"
            toolState={{ localRecords: true, webSearch: false, knowledgeBase: false, mcp: false }}
            quickPhrases={['本周复盘']}
            busy={false}
            attachedRefs={[]}
            onAttachedRefsChange={onAttachedRefsChange}
            permissionSettings={{
              allowLocalRecordsRead: false,
              autoLowRiskWrites: false,
              allowWellnessWrites: false,
              notesReadOnly: true,
              enableWebSearch: false,
              outboundPolicy: 'local-only',
            }}
            onUpdatePermissions={vi.fn()}
            onChange={vi.fn()}
            onSend={onSend}
            onModelChange={vi.fn()}
            onModelOptionsRefresh={vi.fn()}
            onReasoningEffortChange={vi.fn()}
            onToolStateChange={vi.fn()}
            onQuickPhrase={vi.fn()}
            onClearContext={vi.fn()}
          />,
        );
        fireEvent.click(screen.getByTestId('ai-composer-at-trigger'));
        expect(loadSpy).not.toHaveBeenCalled();
        expect(screen.getByTestId('ai-at-permission-blocked')).toBeInTheDocument();
        fireEvent.click(screen.getByTestId('ai-at-open-permissions'));
        expect(screen.getByTestId('ai-perm-menu')).toBeInTheDocument();
      } finally {
        loadSpy.mockRestore();
      }
    });
  });
});
