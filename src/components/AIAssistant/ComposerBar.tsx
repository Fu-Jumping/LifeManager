import { Button, Space, Tag } from 'antd';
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
  estimatedTokens: number;
  busy: boolean;
  onChange: (value: string) => void;
  onSend: () => void;
  onModelChange: (model: string) => void;
  onToolStateChange: (toolState: AIAssistantDefaultToolState) => void;
  onQuickPhrase: (phrase: string) => void;
  onClearMessages: () => void;
  onClearContext: () => void;
  onExpand: () => void;
  onTranslate: () => void;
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
  estimatedTokens,
  busy,
  onChange,
  onSend,
  onModelChange,
  onToolStateChange,
  onQuickPhrase,
  onClearMessages,
  onClearContext,
  onExpand,
  onTranslate,
}: ComposerBarProps) => (
  <section className="ai-composer-bar">
    <textarea
      aria-label="AI 输入"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      rows={3}
    />
    <div className="ai-composer-bar__toolbar">
      <label>
        模型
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
      <Space wrap>
        <Button
          aria-label="联网"
          aria-pressed={toolState.webSearch}
          onClick={() => onToolStateChange(toggleTool(toolState, 'webSearch'))}
        >
          联网
        </Button>
        <Button
          aria-label="知识库"
          aria-pressed={toolState.knowledgeBase}
          onClick={() => onToolStateChange(toggleTool(toolState, 'knowledgeBase'))}
        >
          知识库
        </Button>
        <Button
          aria-label="MCP"
          aria-pressed={toolState.mcp}
          onClick={() => onToolStateChange(toggleTool(toolState, 'mcp'))}
        >
          MCP
        </Button>
        <Button
          aria-label="本地记录"
          aria-pressed={toolState.localRecords}
          onClick={() => onToolStateChange(toggleTool(toolState, 'localRecords'))}
        >
          本地记录
        </Button>
      </Space>
      <Space wrap>
        {quickPhrases.map((phrase) => (
          <Button key={phrase} aria-label={phrase} onClick={() => onQuickPhrase(phrase)}>
            {phrase}
          </Button>
        ))}
      </Space>
      <Space wrap>
        <Button aria-label="清消息" onClick={onClearMessages}>清消息</Button>
        <Button aria-label="清上下文" onClick={onClearContext}>清上下文</Button>
        <Button aria-label="展开输入" onClick={onExpand}>展开输入</Button>
        <Button aria-label="翻译" onClick={onTranslate}>翻译</Button>
        <Tag>{`${estimatedTokens} tokens`}</Tag>
        <Button type="primary" aria-label="发送" loading={busy} onClick={() => onSend()}>发送</Button>
      </Space>
    </div>
  </section>
);
