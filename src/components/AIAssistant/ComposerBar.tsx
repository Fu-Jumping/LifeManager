import { useEffect, useLayoutEffect, useRef } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import type {
  AIAssistantDefaultToolState,
  AIModelReasoningEffort,
} from '../../types/ai';
import {
  BookIcon,
  BroomIcon,
  GlobeIcon,
  SendIcon,
} from './aiWorkbenchIcons';
import { ModelSelect } from './ModelSelect';
import { ReasoningEffortSelect } from './ReasoningEffortSelect';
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
  toolState: AIAssistantDefaultToolState;
  quickPhrases: string[];
  busy: boolean;
  placeholder?: string;
  /** 聚焦信号：数值递增时把焦点移回输入框（快捷入口预填 / 引用回填后触发）。 */
  focusSignal?: number;
  onChange: (value: string) => void;
  onSend: () => void;
  onModelChange: (model: string) => void;
  onModelOptionsRefresh: () => void;
  onReasoningEffortChange: (effort: AIModelReasoningEffort) => void;
  onToolStateChange: (toolState: AIAssistantDefaultToolState) => void;
  onQuickPhrase: (phrase: string) => void;
  onClearContext: () => void;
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

/**
 * 输入区（主流智能体单卡结构）：上方自适应高度输入框，下方控件行
 * （模型 / 工具开关 / 快捷指令 / 清空上下文 + 圆形发送键）。
 * Enter 发送、Shift+Enter 换行；输入法组合输入中的 Enter 不触发发送。
 * 附件/语音按钮不渲染（应用无对应能力，不放置无行为控件）。
 */
export const ComposerBar = ({
  value,
  model,
  modelOptions,
  modelOptionsLoading,
  modelOptionsError,
  modelOptionsNotConfigured,
  modelProviderLabel,
  reasoningEffort,
  toolState,
  quickPhrases,
  busy,
  placeholder,
  focusSignal,
  onChange,
  onSend,
  onModelChange,
  onModelOptionsRefresh,
  onReasoningEffortChange,
  onToolStateChange,
  onQuickPhrase,
  onClearContext,
}: ComposerBarProps) => {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useLayoutEffect(() => {
    const node = textareaRef.current;
    if (!node) {
      return;
    }
    node.style.height = 'auto';
    node.style.height = `${Math.min(node.scrollHeight, COMPOSER_INPUT_MAX_HEIGHT)}px`;
  }, [value]);

  useEffect(() => {
    if (!focusSignal) {
      return;
    }
    textareaRef.current?.focus();
  }, [focusSignal]);

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey) {
      return;
    }
    // 中文输入法候选态（组合输入未上屏）时 Enter 属于选词，不发送。
    if (event.nativeEvent.isComposing) {
      return;
    }
    event.preventDefault();
    onSend();
  };

  return (
    <section className="aiwb-composer">
      <div className="aiwb-composer__inputrow">
        <textarea
          ref={textareaRef}
          className="aiwb-composer__input"
          aria-label="AI 输入"
          value={value}
          placeholder={placeholder}
          onChange={(event) => onChange(event.target.value)}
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
          {quickPhrases.map((phrase) => (
            <button
              key={phrase}
              type="button"
              className="aiwb-chip-toggle"
              aria-label={phrase}
              onClick={() => onQuickPhrase(phrase)}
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
            onClick={onClearContext}
          >
            <BroomIcon size={14} strokeWidth={2.1} />
            <span>清空上下文</span>
          </button>
          <button
            type="button"
            className="aiwb-send"
            aria-label="发送"
            aria-busy={busy}
            data-busy={busy || undefined}
            onClick={() => onSend()}
          >
            <SendIcon size={16} strokeWidth={2.4} />
          </button>
        </div>
      </div>
    </section>
  );
};
