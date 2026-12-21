import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  filterQuickTaskModes,
  type AIQuickTaskModeDefinition,
  type AIQuickTaskModeIcon,
} from '../../shared/ai/quickTaskModes';
import type {
  AIAssistantDefaultToolState,
  AIModelReasoningEffort,
  AIReplyLength,
} from '../../types/ai';
import {
  BookIcon,
  BroomIcon,
  CalendarIcon,
  CheckIcon,
  ClipboardIcon,
  CloseIcon,
  EyeOffIcon,
  FileTextIcon,
  GlobeIcon,
  HistoryIcon,
  MoonIcon,
  PenLineIcon,
  PlusIcon,
  SendIcon,
  SparkleIcon,
  StopIcon,
  SunIcon,
} from './aiWorkbenchIcons';
import { ModelSelect } from './ModelSelect';
import { aiAssistantRenderCounters } from './useAIChatController';
import type { ResolvedAIModelOption } from './modelSelectUtils';
import { isImeComposingEvent } from '../../utils/interactionGuards';

const renderQuickModeIcon = (icon: AIQuickTaskModeIcon, size = 14) => {
  switch (icon) {
    case 'moon':
      return <MoonIcon size={size} strokeWidth={2.05} />;
    case 'book':
      return <BookIcon size={size} strokeWidth={2.05} />;
    case 'pen-line':
      return <PenLineIcon size={size} strokeWidth={2.05} />;
    case 'history':
      return <HistoryIcon size={size} strokeWidth={2.05} />;
    case 'calendar':
      return <CalendarIcon size={size} strokeWidth={2.05} />;
    case 'sun':
      return <SunIcon size={size} strokeWidth={2.05} />;
    case 'file-text':
      return <FileTextIcon size={size} strokeWidth={2.05} />;
    case 'clipboard':
      return <ClipboardIcon size={size} strokeWidth={2.05} />;
    default:
      return <SparkleIcon size={size} strokeWidth={2.05} />;
  }
};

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
  /** `+` 工具菜单内展示的核心快捷模式（优先于 quickPhrases）。 */
  quickModes?: readonly AIQuickTaskModeDefinition[];
  /** `/` 快捷指令菜单内展示的全部模式（优先于 quickPhrases）。 */
  slashModes?: readonly AIQuickTaskModeDefinition[];
  /** 当前已挂起的输入框模式标签（单轮生效）。 */
  activeQuickMode?: AIQuickTaskModeDefinition | null;
  busy: boolean;
  placeholder?: string;
  /** 无痕模式状态：开启时本轮对话不读取也不沉淀长期记忆与个人画像。 */
  incognito?: boolean;
  /** 聚焦信号：数值递增时把焦点移回输入框（快捷入口选中 / 引用回填后触发）。 */
  focusSignal?: number;
  /** 外部请求关闭所有底部弹层（如点击澄清卡「展开」）。 */
  collapsePopoversSignal?: number;
  /** 任一输入区向上弹层展开/收起回调，供澄清停靠坞自动退让收折实现零重叠。 */
  onPopoverOpenChange?: (open: boolean) => void;
  onChange: (value: string) => void;
  onSend: (text: string) => void;
  onCancel?: () => void;
  onModelChange: (model: string) => void;
  onModelOptionsRefresh: () => void;
  onOpenSettings?: () => void;
  onReasoningEffortChange: (effort: AIModelReasoningEffort) => void;
  onReplyLengthChange?: (length: AIReplyLength) => void;
  onToolStateChange: (toolState: AIAssistantDefaultToolState) => void;
  onQuickPhrase: (phrase: string) => void;
  onSelectQuickMode?: (mode: AIQuickTaskModeDefinition) => void;
  onClearQuickMode?: () => void;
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

/**
 * 输入区（极简单行工具栏 + 自适应输入框）：
 * - 次要开关（联网增强 / 本地知识库与日志 / 无痕模式 / 快捷入口 / 清空上下文）收纳在 `+` 工具菜单；
 * - `/` 按钮或空输入敲入 `/` 唤出快捷指令菜单；
 * - 模型、思考深度与回复篇幅合并为一个自适应宽度弹层，恒定单行零截断。
 */
export const ComposerBar = memo(function ComposerBar({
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
  quickModes,
  slashModes,
  activeQuickMode,
  busy,
  placeholder,
  incognito,
  focusSignal,
  collapsePopoversSignal,
  onPopoverOpenChange,
  onChange,
  onSend,
  onCancel,
  onModelChange,
  onModelOptionsRefresh,
  onOpenSettings,
  onReasoningEffortChange,
  onReplyLengthChange,
  onToolStateChange,
  onQuickPhrase,
  onSelectQuickMode,
  onClearQuickMode,
  onClearContext,
  onToggleIncognito,
  onFlushDraft,
}: ComposerBarProps) {
  useEffect(() => {
    aiAssistantRenderCounters.composerBar += 1;
  });

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const composerRef = useRef<HTMLElement | null>(null);
  const toolsTriggerRef = useRef<HTMLButtonElement | null>(null);
  const slashTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [draft, setDraft] = useState(value);
  const [activeMenu, setActiveMenu] = useState<'tools' | 'slash' | null>(null);
  const [modelOpen, setModelOpen] = useState(false);

  const draftRef = useRef(draft);
  const valueRef = useRef(value);
  const onChangeRef = useRef(onChange);
  const onFlushDraftRef = useRef(onFlushDraft);
  const onPopoverOpenChangeRef = useRef(onPopoverOpenChange);

  useEffect(() => {
    draftRef.current = draft;
    valueRef.current = value;
    onChangeRef.current = onChange;
    onFlushDraftRef.current = onFlushDraft;
    onPopoverOpenChangeRef.current = onPopoverOpenChange;
  });

  const anyPopoverOpen = activeMenu !== null || modelOpen;
  useEffect(() => {
    onPopoverOpenChangeRef.current?.(anyPopoverOpen);
  }, [anyPopoverOpen]);

  useEffect(() => {
    if (!collapsePopoversSignal) {
      return;
    }
    setActiveMenu(null);
    setModelOpen(false);
  }, [collapsePopoversSignal]);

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

  useEffect(() => {
    if (!activeMenu) {
      return undefined;
    }
    const handlePointerDown = (event: PointerEvent) => {
      if (composerRef.current && !composerRef.current.contains(event.target as Node)) {
        setActiveMenu(null);
      }
    };
    const handleCaptureEsc = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || isImeComposingEvent(event)) {
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      const targetTrigger = activeMenu === 'tools' ? toolsTriggerRef.current : slashTriggerRef.current;
      setActiveMenu(null);
      targetTrigger?.focus();
    };
    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleCaptureEsc, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleCaptureEsc, true);
    };
  }, [activeMenu]);

  const commitDraft = (nextValue: string) => {
    setDraft(nextValue);
    onChange(nextValue);
  };

  const canSubmit = !busy && (Boolean(draft.trim()) || Boolean(activeQuickMode?.allowEmptySend));
  const effectivePlaceholder = activeQuickMode?.placeholder ?? placeholder;
  const slashQuery = draft.startsWith('/') ? draft : '';
  const slashFilterKeyword = slashQuery.replace(/^\/+/, '').trim().toLowerCase();
  const filteredSlashModes = useMemo(
    () => (slashModes ? filterQuickTaskModes(slashQuery, slashModes) : []),
    [slashModes, slashQuery],
  );
  const showClearContextInSlash =
    !slashFilterKeyword || '清空上下文'.toLowerCase().includes(slashFilterKeyword);

  const submitDraft = () => {
    if (!canSubmit) {
      return;
    }
    const submittedText = draft;
    setActiveMenu(null);
    onSend(submittedText);
    commitDraft('');
  };

  const handleDraftChange = (nextValue: string) => {
    setDraft(nextValue);
    if (nextValue.startsWith('/') && (slashModes?.length || quickPhrases.length > 0)) {
      setModelOpen(false);
      setActiveMenu('slash');
    } else if (activeMenu === 'slash' && !nextValue.startsWith('/')) {
      setActiveMenu(null);
    }
  };

  const handleQuickModeSelect = (mode: AIQuickTaskModeDefinition) => {
    if (busy) {
      return;
    }
    setActiveMenu(null);
    if (draft.startsWith('/')) {
      commitDraft('');
    }
    if (onSelectQuickMode) {
      onSelectQuickMode(mode);
    } else {
      onQuickPhrase(mode.label);
    }
    textareaRef.current?.focus();
  };

  const handleQuickModeClear = () => {
    onClearQuickMode?.();
    textareaRef.current?.focus();
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (
      event.nativeEvent.isComposing
      || event.keyCode === 229
      || event.key === 'Process'
    ) {
      return;
    }
    if (
      event.key === 'Backspace'
      && !draft
      && activeQuickMode
      && onClearQuickMode
      && (event.currentTarget.selectionStart ?? 0) === 0
      && (event.currentTarget.selectionEnd ?? 0) === 0
    ) {
      event.preventDefault();
      onClearQuickMode();
      return;
    }
    if (event.repeat || event.key !== 'Enter' || event.shiftKey) {
      return;
    }
    if (slashModes && draft.trim().startsWith('/') && activeMenu === 'slash') {
      if (filteredSlashModes.length > 0) {
        event.preventDefault();
        handleQuickModeSelect(filteredSlashModes[0]);
        return;
      }
      if (showClearContextInSlash && slashFilterKeyword) {
        event.preventDefault();
        handleClearContextSelect();
        return;
      }
    }
    event.preventDefault();
    submitDraft();
  };

  const handleQuickPhraseSelect = (phrase: string) => {
    if (busy) {
      return;
    }
    setActiveMenu(null);
    if (draft.startsWith('/')) {
      commitDraft('');
    }
    onQuickPhrase(phrase);
  };

  const handleClearContextSelect = () => {
    if (busy) {
      return;
    }
    setActiveMenu(null);
    if (draft.startsWith('/')) {
      commitDraft('');
    }
    onClearContext();
  };

  const hasActiveFlags = Boolean(toolState.webSearch || incognito);

  return (
    <section className="aiwb-composer" ref={composerRef}>
      {activeQuickMode ? (
        <div className="aiwb-composer__mode-row" aria-label="已选快捷模式">
          <button
            type="button"
            className="aiwb-mode-chip"
            data-testid="ai-composer-active-mode"
            data-mode-id={activeQuickMode.id}
            aria-label={`取消「${activeQuickMode.label}」模式`}
            onClick={handleQuickModeClear}
          >
            <span className="aiwb-mode-chip__icon" aria-hidden="true">
              {renderQuickModeIcon(activeQuickMode.icon, 13)}
            </span>
            <span>{activeQuickMode.label}</span>
            <span className="aiwb-mode-chip__close" aria-hidden="true">
              <CloseIcon size={11} strokeWidth={2.4} />
            </span>
          </button>
        </div>
      ) : null}
      <div className="aiwb-composer__inputrow">
        <textarea
          ref={textareaRef}
          className="aiwb-composer__input"
          aria-label="AI 输入"
          value={draft}
          placeholder={effectivePlaceholder}
          onChange={(event) => handleDraftChange(event.target.value)}
          onBlur={() => onChange(draft)}
          onKeyDown={handleKeyDown}
          rows={2}
        />
      </div>
      {hasActiveFlags ? (
        <div className="aiwb-composer__active-flags" aria-label="已开启的辅助模式">
          {toolState.webSearch ? (
            <button
              type="button"
              className="aiwb-active-flag"
              data-testid="ai-composer-flag-web-search"
              aria-label="关闭联网增强"
              onClick={() => onToolStateChange(toggleTool(toolState, 'webSearch'))}
            >
              <GlobeIcon size={12} strokeWidth={2.1} />
              <span>联网增强</span>
              <CloseIcon size={11} strokeWidth={2.4} />
            </button>
          ) : null}
          {incognito && onToggleIncognito ? (
            <button
              type="button"
              className="aiwb-active-flag aiwb-active-flag--warn"
              data-testid="ai-composer-flag-incognito"
              aria-label="关闭无痕模式"
              onClick={onToggleIncognito}
            >
              <EyeOffIcon size={12} strokeWidth={2.1} />
              <span>无痕模式</span>
              <CloseIcon size={11} strokeWidth={2.4} />
            </button>
          ) : null}
        </div>
      ) : null}
      <div className="aiwb-composer__pills">
        <div className="aiwb-composer__pills-left">
          <div className="aiwb-composer__menu-anchor">
            <button
              ref={toolsTriggerRef}
              type="button"
              className="aiwb-round-tool"
              data-testid="ai-composer-tools-trigger"
              aria-label="更多工具与选项"
              aria-haspopup="menu"
              aria-expanded={activeMenu === 'tools'}
              onClick={() => {
                setModelOpen(false);
                setActiveMenu((current) => (current === 'tools' ? null : 'tools'));
              }}
            >
              <PlusIcon size={15} strokeWidth={2.2} />
            </button>
            {activeMenu === 'tools' ? (
              <div
                className="aiwb-composer-menu aiwb-composer-menu--left"
                data-testid="ai-composer-tools-menu"
                role="menu"
                aria-label="工具与选项"
              >
                <button
                  type="button"
                  className="aiwb-composer-menu__item"
                  role="menuitemcheckbox"
                  aria-label="联网增强"
                  aria-checked={toolState.webSearch}
                  aria-pressed={toolState.webSearch}
                  data-on={toolState.webSearch || undefined}
                  onClick={() => onToolStateChange(toggleTool(toolState, 'webSearch'))}
                >
                  <span className="aiwb-composer-menu__lead">
                    <GlobeIcon size={14} strokeWidth={2.1} />
                    <span>联网增强</span>
                  </span>
                  <span className={`aiwb-composer-menu__state${toolState.webSearch ? ' is-on' : ''}`}>
                    {toolState.webSearch ? '已开' : '已关'}
                  </span>
                </button>
                <button
                  type="button"
                  className="aiwb-composer-menu__item"
                  role="menuitemcheckbox"
                  aria-label="本地知识库与日志"
                  aria-checked={toolState.knowledgeBase}
                  aria-pressed={toolState.knowledgeBase}
                  data-on={toolState.knowledgeBase || undefined}
                  onClick={() => onToolStateChange(toggleTool(toolState, 'knowledgeBase'))}
                >
                  <span className="aiwb-composer-menu__lead">
                    <BookIcon size={14} strokeWidth={2.1} />
                    <span>本地知识库与日志</span>
                  </span>
                  <span className={`aiwb-composer-menu__state${toolState.knowledgeBase ? ' is-on' : ''}`}>
                    {toolState.knowledgeBase ? '已开' : '已关'}
                  </span>
                </button>
                {onToggleIncognito ? (
                  <button
                    type="button"
                    className="aiwb-composer-menu__item"
                    role="menuitemcheckbox"
                    aria-label="无痕模式"
                    aria-checked={Boolean(incognito)}
                    aria-pressed={Boolean(incognito)}
                    data-on={incognito || undefined}
                    data-testid="ai-composer-incognito-toggle"
                    onClick={onToggleIncognito}
                  >
                    <span className="aiwb-composer-menu__lead">
                      <EyeOffIcon size={14} strokeWidth={2.1} />
                      <span>无痕模式</span>
                    </span>
                    <span className={`aiwb-composer-menu__state${incognito ? ' is-on' : ''}`}>
                      {incognito ? '已开' : '已关'}
                    </span>
                  </button>
                ) : null}
                {quickModes && quickModes.length > 0 ? (
                  <>
                    <div className="aiwb-composer-menu__sep" />
                    {quickModes.map((mode) => {
                      const isModeActive = activeQuickMode?.id === mode.id;
                      return (
                        <button
                          key={mode.id}
                          type="button"
                          className="aiwb-composer-menu__item"
                          role="menuitem"
                          aria-label={mode.label}
                          data-mode-id={mode.id}
                          data-active={isModeActive || undefined}
                          disabled={busy}
                          onClick={() => handleQuickModeSelect(mode)}
                        >
                          <span className="aiwb-composer-menu__lead">
                            {renderQuickModeIcon(mode.icon, 14)}
                            <span>{mode.label}</span>
                          </span>
                          {isModeActive ? <CheckIcon size={13} strokeWidth={2.2} /> : null}
                        </button>
                      );
                    })}
                  </>
                ) : quickPhrases.length > 0 ? (
                  <>
                    <div className="aiwb-composer-menu__sep" />
                    {quickPhrases.map((phrase) => (
                      <button
                        key={phrase}
                        type="button"
                        className="aiwb-composer-menu__item"
                        role="menuitem"
                        aria-label={phrase}
                        disabled={busy}
                        onClick={() => handleQuickPhraseSelect(phrase)}
                      >
                        <span className="aiwb-composer-menu__lead">
                          <SparkleIcon size={14} strokeWidth={2.1} />
                          <span>{phrase}</span>
                        </span>
                      </button>
                    ))}
                  </>
                ) : null}
                <div className="aiwb-composer-menu__sep" />
                <button
                  type="button"
                  className="aiwb-composer-menu__item aiwb-composer-menu__item--danger"
                  role="menuitem"
                  aria-label="清空上下文"
                  disabled={busy}
                  onClick={handleClearContextSelect}
                >
                  <span className="aiwb-composer-menu__lead">
                    <BroomIcon size={14} strokeWidth={2.1} />
                    <span>清空上下文</span>
                  </span>
                </button>
              </div>
            ) : null}
          </div>
          <div className="aiwb-composer__menu-anchor">
            <button
              ref={slashTriggerRef}
              type="button"
              className="aiwb-round-tool aiwb-round-tool--slash"
              data-testid="ai-composer-slash-trigger"
              aria-label="快捷指令"
              title="快捷指令 (/)"
              aria-haspopup="menu"
              aria-expanded={activeMenu === 'slash'}
              onClick={() => {
                setModelOpen(false);
                setActiveMenu((current) => (current === 'slash' ? null : 'slash'));
              }}
            >
              <span aria-hidden="true">/</span>
            </button>
            {activeMenu === 'slash' ? (
              <div
                className="aiwb-composer-menu aiwb-composer-menu--left aiwb-composer-menu--slash"
                data-testid="ai-composer-slash-menu"
                role="menu"
                aria-label="快捷指令"
              >
                {slashModes ? (
                  <>
                    {filteredSlashModes.map((mode) => {
                      const isModeActive = activeQuickMode?.id === mode.id;
                      return (
                        <button
                          key={mode.id}
                          type="button"
                          className="aiwb-composer-menu__item"
                          role="menuitem"
                          aria-label={mode.label}
                          data-mode-id={mode.id}
                          data-active={isModeActive || undefined}
                          disabled={busy}
                          onClick={() => handleQuickModeSelect(mode)}
                        >
                          <span className="aiwb-composer-menu__lead">
                            {renderQuickModeIcon(mode.icon, 14)}
                            <span>{`/${mode.label}`}</span>
                          </span>
                          {isModeActive ? <CheckIcon size={13} strokeWidth={2.2} /> : null}
                        </button>
                      );
                    })}
                    {filteredSlashModes.length === 0 && !showClearContextInSlash ? (
                      <div className="aiwb-composer-menu__empty">未找到匹配的快捷模式</div>
                    ) : null}
                    {showClearContextInSlash ? (
                      <>
                        {filteredSlashModes.length > 0 ? <div className="aiwb-composer-menu__sep" /> : null}
                        <button
                          type="button"
                          className="aiwb-composer-menu__item aiwb-composer-menu__item--danger"
                          role="menuitem"
                          disabled={busy}
                          onClick={handleClearContextSelect}
                        >
                          <span className="aiwb-composer-menu__lead">
                            <BroomIcon size={14} strokeWidth={2.1} />
                            <span>/清空上下文</span>
                          </span>
                        </button>
                      </>
                    ) : null}
                  </>
                ) : (
                  <>
                    {quickPhrases.map((phrase) => (
                      <button
                        key={phrase}
                        type="button"
                        className="aiwb-composer-menu__item"
                        role="menuitem"
                        disabled={busy}
                        onClick={() => handleQuickPhraseSelect(phrase)}
                      >
                        <span className="aiwb-composer-menu__lead">
                          <SparkleIcon size={14} strokeWidth={2.1} />
                          <span>{`/${phrase}`}</span>
                        </span>
                      </button>
                    ))}
                    <div className="aiwb-composer-menu__sep" />
                    <button
                      type="button"
                      className="aiwb-composer-menu__item aiwb-composer-menu__item--danger"
                      role="menuitem"
                      disabled={busy}
                      onClick={handleClearContextSelect}
                    >
                      <span className="aiwb-composer-menu__lead">
                        <BroomIcon size={14} strokeWidth={2.1} />
                        <span>/清空上下文</span>
                      </span>
                    </button>
                  </>
                )}
              </div>
            ) : null}
          </div>
        </div>
        <div className="aiwb-composer__pills-right">
          <ModelSelect
            model={model}
            options={modelOptions}
            loading={modelOptionsLoading}
            error={modelOptionsError}
            notConfigured={modelOptionsNotConfigured}
            providerLabel={modelProviderLabel}
            reasoningEffort={reasoningEffort}
            onReasoningEffortChange={onReasoningEffortChange}
            replyLength={replyLength}
            onReplyLengthChange={onReplyLengthChange}
            closeSignal={collapsePopoversSignal}
            onOpenChange={(open) => {
              setModelOpen(open);
              if (open) {
                setActiveMenu(null);
              }
            }}
            onOpenSettings={onOpenSettings}
            onChange={onModelChange}
            onRefresh={onModelOptionsRefresh}
          />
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
              data-empty={!canSubmit || undefined}
              disabled={busy}
              onMouseDown={(event) => {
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
