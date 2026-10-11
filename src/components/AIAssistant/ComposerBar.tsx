import type { AIAssistantDefaultToolState } from '../../types/ai';
import {
  BookIcon,
  BroomIcon,
  ChevronDownIcon,
  GlobeIcon,
  SendIcon,
  SparkleIcon,
} from './aiWorkbenchIcons';

export interface AIComposerModelOption {
  value: string;
  label: string;
}

export interface ComposerBarProps {
  value: string;
  model: string;
  models: AIComposerModelOption[];
  toolState: AIAssistantDefaultToolState;
  quickPhrases: string[];
  busy: boolean;
  placeholder?: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onModelChange: (model: string) => void;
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

/** 规格 AREA-12/13/14/15：输入区两行结构（胶囊行 + 输入行）。
 *  附件/语音按钮不渲染（裁定 R6：应用无对应能力，不放置无行为控件）。 */
export const ComposerBar = ({
  value,
  model,
  models,
  toolState,
  quickPhrases,
  busy,
  placeholder,
  onChange,
  onSend,
  onModelChange,
  onToolStateChange,
  onQuickPhrase,
  onClearContext,
}: ComposerBarProps) => (
  <section className="aiwb-composer">
    <div className="aiwb-composer__pills">
      <div className="aiwb-composer__pills-left">
        <label className="aiwb-chip-model">
          <SparkleIcon size={10} strokeWidth={2.2} />
          <select
            aria-label="模型"
            value={model}
            onChange={(event) => onModelChange(event.target.value)}
          >
            {models.map((item) => (
              <option key={item.value} value={item.value}>{item.label}</option>
            ))}
          </select>
          <ChevronDownIcon size={8} strokeWidth={2.6} />
        </label>
        <button
          type="button"
          className="aiwb-chip-toggle"
          aria-label="联网增强"
          aria-pressed={toolState.webSearch}
          data-on={toolState.webSearch || undefined}
          onClick={() => onToolStateChange(toggleTool(toolState, 'webSearch'))}
        >
          <GlobeIcon size={11} strokeWidth={2.1} />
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
          <BookIcon size={11} strokeWidth={2.1} />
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
      <button
        type="button"
        className="aiwb-chip-clear"
        aria-label="清空上下文"
        onClick={onClearContext}
      >
        <BroomIcon size={11} strokeWidth={2.1} />
        <span>清空上下文</span>
      </button>
    </div>
    <div className="aiwb-composer__inputrow">
      <textarea
        className="aiwb-composer__input"
        aria-label="AI 输入"
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        rows={1}
      />
      <button
        type="button"
        className="aiwb-send"
        aria-label="发送"
        aria-busy={busy}
        data-busy={busy || undefined}
        onClick={() => onSend()}
      >
        <SendIcon size={12} strokeWidth={2.4} />
      </button>
    </div>
  </section>
);
