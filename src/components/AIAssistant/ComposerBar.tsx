import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import type {
  AIAssistantDefaultToolState,
  AIModelReasoningEffort,
  AIReplyLength,
} from '../../types/ai';
import {
  BookIcon,
  BroomIcon,
  EyeOffIcon,
  GlobeIcon,
  SendIcon,
  StopIcon,
} from './aiWorkbenchIcons';
import { ModelSelect } from './ModelSelect';
import { ReasoningEffortSelect } from './ReasoningEffortSelect';
import { ReplyLengthSelect } from './ReplyLengthSelect';
import { aiAssistantRenderCounters } from './useAIChatController';
import type { ResolvedAIModelOption } from './modelSelectUtils';

export interface ComposerBarProps {
  value: string;
  model: string;
  modelOptions: ResolvedAIModelOption[];
  modelOptionsLoading: boolean;
  modelOptionsError: string | null;
  modelOptionsNotConfigured: boolean;
  modelProviderLabel?: string;
  reasoningEffort: AIModelReasoningEffort;
  replyLength?: AIReplyLength;
  toolState: AIAssistantDefaultToolState;
  quickPhrases: string[];
  busy: boolean;
  placeholder?: string;
  /** 无痕模式状态：开启时本轮对话不读取也不沉淀长期记忆与个人画像。 */
  incognito?: boolean;
  /** 聚焦信号：数值递增时把焦点移回输入框（快捷入口预填 / 引用回填后触发）。 */
  focusSignal?: number;
  /**
   * 草稿提交通知（流式#6 输入草稿局部化）：击键只更新本组件本地 state，
   * onChange 仅在失焦/发送/清空等「草稿落地」时机通知页面（草稿持久化镜像），
   * 不再逐键驱动整页重渲染。
   */
  onChange: (value: string) => void;
  onSend: (text: string) => void;
  onCancel?: () => void;
  onModelChange: (model: string) => void;
  onModelOptionsRefresh: () => void;
  onReasoningEffortChange: (effort: AIModelReasoningEffort) => void;
  onReplyLengthChange?: (length: AIReplyLength) => void;
  onToolStateChange: (toolState: AIAssistantDefaultToolState) => void;
  onQuickPhrase: (phrase: string) => void;
  onClearContext: () => void;
  /** 切换无痕模式；未传入时不渲染切换按钮以保持现有布局兼容。 */
  onToggleIncognito?: () => void;
  /** 卸载或窗口关闭前同步落盘尚未失焦提交的草稿。 */
  onFlushDraft?: (draft: string) => void;
}

const toggleTool = (
  toolState: AIAssistantDefaultToolState,
  key: keyof AIAssistantDefaultToolState,
): AIAssistantDefaultToolState => ({
  ...toolState,
  [key]: !toolState[key],
});

/** 输入框自适应高度上限（px），与 CSS max-height 保持一致。 */
const COMPOSER_INPUT_MAX_HEIGHT = 200;

/* 渲染计数测试观察走 ./useAIChatController 导出的 aiAssistantRenderCounters.composerBar
 * （流式#6 渲染治理验收线；组件文件不能承载非组件导出，见该处注释）。 */

/**
 * 输入区（主流智能体单卡结构）：上方自适应高度输入框，下方控件行
 * （模型 / 工具开关 / 快捷指令 / 清空上下文 + 圆形发送键）。
 * Enter 发送、Shift+Enter 换行；输入法组合输入中的 Enter 不触发发送。
 * 附件/语音按钮不渲染（应用无对应能力，不放置无行为控件）。
 * memo 化（流式#6 渲染治理）：输入草稿为本地 state，页面侧回调 useCallback 化后，
 * 流式 flush / 无关状态变化引发的整页重渲染不再重建输入区。
 */
export const ComposerBar = memo(function ComposerBar ({
  value,
  model,
  modelOptions,
  modelOptionsLoading,
  modelOptionsError,
  modelOptionsNotConfigured,
  modelProviderLabel,
  reasoningEffort,
  replyLength = 'detailed',
  toolState,
  quickPhrases,
  busy,
  placeholder,
  incognito,
  focusSignal,
  onChange,
  onSend,
  onCancel,
  onModelChange,
  onModelOptionsRefresh,
  onReasoningEffortChange,
  onReplyLengthChange,
  onToolStateChange,
  onQuickPhrase,
  onClearContext,
  onToggleIncognito,
  onFlushDraft,
}: ComposerBarProps) {
  // 渲染计数观察（流式#6 验收线）：effect 仅在输入区真实提交渲染时执行，
  // memo 命中跳过渲染时不触发；副作用收敛在 effect 期满足纯渲染约束。
  useEffect(() => {
    aiAssistantRenderCounters.composerBar += 1;
  });
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  // 输入草稿为本地 state：击键不再经过页面级 state（composerText 逐键驱动整页渲染）。
  const [draft, setDraft] = useState(value);
  const draftRef = useRef(draft);
  const valueRef = useRef(value);
  const onChangeRef = useRef(onChange);
  const onFlushDraftRef = useRef(onFlushDraft);

  useEffect(() => {
    draftRef.current = draft;
    valueRef.current = value;
    onChangeRef.current = onChange;
    onFlushDraftRef.current = onFlushDraft;
  });

  // 外部预填/清空（value prop 变化）同步到本地草稿；击 keystroke 不改 value prop，不会回环。
  useEffect(() => {
    setDraft((current) => (current === value ? current : value));
  }, [value]);

  useEffect(() => {
    const flushPendingDraft = () => {
      if (draftRef.current !== valueRef.current) {
        if (onFlushDraftRef.current) {
          onFlushDraftRef.current(draftRef.current);
        } else {
          onChangeRef.current(draftRef.current);
        }
      }
    };
    window.addEventListener('beforeunload', flushPendingDraft);
    return () => {
      window.removeEventListener('beforeunload', flushPendingDraft);
      flushPendingDraft();
    };
  }, []);

  useLayoutEffect(() => {
    const node = textareaRef.current;
    if (!node) {
      return;
    }
    node.style.height = 'auto';
    node.style.height = `${Math.min(node.scrollHeight, COMPOSER_INPUT_MAX_HEIGHT)}px`;
  }, [draft]);

  useEffect(() => {
    if (!focusSignal) {
      return;
    }
    textareaRef.current?.focus();
  }, [focusSignal]);

  const commitDraft = (nextValue: string) => {
    setDraft(nextValue);
    onChange(nextValue);
  };

  const submitDraft = () => {
    if (busy) {
      return;
    }
    const text = draft.trim();
    if (!text) {
      return;
    }
    onSend(draft);
    commitDraft('');
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    // 中文输入法候选态（组合输入未上屏）时 Enter 属于选词，不发送。
    if (
      event.nativeEvent.isComposing
      || event.keyCode === 229
      || event.key === 'Process'
    ) {
      return;
    }
    if (event.repeat || event.key !== 'Enter' || event.shiftKey) {
      return;
    }
    event.preventDefault();
    submitDraft();
  };

  return (
    <section className="aiwb-composer">
      <div className="aiwb-composer__inputrow">
        <textarea
          ref={textareaRef}
          className="aiwb-composer__input"
          aria-label="AI 输入"
          value={draft}
          placeholder={placeholder}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => onChange(draft)}
          onKeyDown={handleKeyDown}
          rows={2}
        />
      </div>
      <div className="aiwb-composer__pills">
        <div className="aiwb-composer__pills-left">
          <ModelSelect
            model={model}
            options={modelOptions}
            loading={modelOptionsLoading}
            error={modelOptionsError}
            notConfigured={modelOptionsNotConfigured}
            providerLabel={modelProviderLabel}
            onChange={onModelChange}
            onRefresh={onModelOptionsRefresh}
          />
          <ReasoningEffortSelect
            value={reasoningEffort}
            onChange={onReasoningEffortChange}
          />
          {onReplyLengthChange ? (
            <ReplyLengthSelect
              value={replyLength}
              onChange={onReplyLengthChange}
            />
          ) : null}
          <button
            type="button"
            className="aiwb-chip-toggle"
            aria-label="联网增强"
            aria-pressed={toolState.webSearch}
            data-on={toolState.webSearch || undefined}
            onClick={() => onToolStateChange(toggleTool(toolState, 'webSearch'))}
          >
            <GlobeIcon size={14} strokeWidth={2.1} />
            <span>联网增强</span>
          </button>
          <button
            type="button"
            className="aiwb-chip-toggle"
            aria-label="本地知识库与日志"
            aria-pressed={toolState.knowledgeBase}
            data-on={toolState.knowledgeBase || undefined}
            onClick={() => onToolStateChange(toggleTool(toolState, 'knowledgeBase'))}
          >
            <BookIcon size={14} strokeWidth={2.1} />
            <span>本地知识库与日志</span>
          </button>
          {onToggleIncognito ? (
            <button
              type="button"
              className="aiwb-chip-toggle"
              aria-label="无痕模式"
              aria-pressed={Boolean(incognito)}
              data-on={incognito || undefined}
              data-testid="ai-composer-incognito-toggle"
              onClick={onToggleIncognito}
            >
              <EyeOffIcon size={14} strokeWidth={2.1} />
              <span>无痕模式</span>
            </button>
          ) : null}
          {quickPhrases.map((phrase) => (
            <button
              key={phrase}
              type="button"
              className="aiwb-chip-toggle"
              aria-label={phrase}
              disabled={busy}
              onClick={() => {
                if (busy) return;
                onQuickPhrase(phrase);
              }}
            >
              <span>{phrase}</span>
            </button>
          ))}
        </div>
        <div className="aiwb-composer__pills-right">
          <button
            type="button"
            className="aiwb-chip-clear"
            aria-label="清空上下文"
            disabled={busy}
            onClick={onClearContext}
          >
            <BroomIcon size={14} strokeWidth={2.1} />
            <span>清空上下文</span>
          </button>
          {busy && onCancel ? (
            <button
              type="button"
              className="aiwb-send aiwb-send--stop"
              aria-label="停止生成"
              data-testid="ai-chat-stop"
              title="停止生成"
              onClick={onCancel}
            >
              <StopIcon size={14} />
            </button>
          ) : (
            <button
              type="button"
              className="aiwb-send"
              aria-label="发送"
              aria-busy={busy}
              data-busy={busy || undefined}
              data-empty={!draft.trim() || undefined}
              disabled={busy}
              onMouseDown={(event) => {
                // 阻止按下发送键瞬间触发输入框 onBlur 引起父级重渲染，从而中断同一次鼠标 click。
                event.preventDefault();
              }}
              onClick={submitDraft}
            >
              <SendIcon size={16} strokeWidth={2.4} />
            </button>
          )}
        </div>
      </div>
    </section>
  );
});
