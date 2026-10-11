import { Button } from 'antd';
import type { AIAssistantDefaultToolState } from '../../types/ai';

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
  <section className="ai-composer-bar">
    <div className="ai-composer-bar__pills">
      <label className="ai-composer-pill ai-composer-pill--model">
        <select
          aria-label="模型"
          value={model}
          onChange={(event) => onModelChange(event.target.value)}
        >
          {models.map((item) => (
            <option key={item.value} value={item.value}>{item.label}</option>
          ))}
        </select>
      </label>
      <Button
        className="ai-composer-pill ai-composer-pill--toggle"
        aria-label="联网增强"
        aria-pressed={toolState.webSearch}
        data-on={toolState.webSearch || undefined}
        onClick={() => onToolStateChange(toggleTool(toolState, 'webSearch'))}
      >
        联网增强
      </Button>
      <Button
        className="ai-composer-pill ai-composer-pill--toggle"
        aria-label="本地知识库与日志"
        aria-pressed={toolState.knowledgeBase}
        data-on={toolState.knowledgeBase || undefined}
        onClick={() => onToolStateChange(toggleTool(toolState, 'knowledgeBase'))}
      >
        本地知识库与日志
      </Button>
      {quickPhrases.map((phrase) => (
        <Button
          key={phrase}
          className="ai-composer-pill ai-composer-pill--phrase"
          aria-label={phrase}
          onClick={() => onQuickPhrase(phrase)}
        >
          {phrase}
        </Button>
      ))}
      <Button
        className="ai-composer-pill ai-composer-pill--clear"
        aria-label="清空上下文"
        onClick={onClearContext}
      >
        清空上下文
      </Button>
    </div>
    <div className="ai-composer-bar__inputrow">
      <textarea
        aria-label="AI 输入"
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        rows={2}
      />
      <Button
        type="primary"
        className="ai-btn-primary-pill ai-composer-bar__send"
        aria-label="发送"
        loading={busy}
        onClick={() => onSend()}
      >
        发送
      </Button>
    </div>
  </section>
);
