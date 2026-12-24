import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  filterQuickTaskModes,
  type AIQuickTaskModeDefinition,
} from '../../shared/ai/quickTaskModes';
import type {
  AIAssistantDefaultToolState,
  AIModelReasoningEffort,
  AIReplyLength,
} from '../../types/ai';
import {
  BroomIcon,
  CheckIcon,
  CloseIcon,
  EyeOffIcon,
  GlobeIcon,
  PlusIcon,
  QuickModeIcon,
  SendIcon,
  SparkleIcon,
  StopIcon,
} from './aiWorkbenchIcons';
import { ModelSelect } from './ModelSelect';
import { aiAssistantRenderCounters } from './useAIChatController';
import type { ResolvedAIModelOption } from './modelSelectUtils';
import { isImeComposingEvent } from '../../utils/interactionGuards';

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

/** 仅单 token 的前导斜杠查询（不含空格或换行）自动唤出 `/` 菜单，避免粘贴路径/多词文本误劫持回车。 */
const SINGLE_TOKEN_SLASH_PATTERN = /^\/[^\s]*$/;

const isHiddenOverlayElement = (el: HTMLElement): boolean => {
  if (
    el.hasAttribute('hidden')
    || el.getAttribute('aria-hidden') === 'true'
    || el.hasAttribute('inert')
    || el.style.display === 'none'
    || el.style.visibility === 'hidden'
  ) {
    return true;
  }
  if (el.closest('[hidden], [aria-hidden="true"], [inert], .ant-drawer-content-wrapper-hidden')) {
    return true;
  }
  const modalWrap = el.closest('.ant-modal-wrap') as HTMLElement | null;
  if (modalWrap && modalWrap.style.display === 'none') {
    return true;
  }
  const drawerRoot = el.closest('.ant-drawer') as HTMLElement | null;
  if (drawerRoot && !drawerRoot.classList.contains('ant-drawer-open')) {
    return true;
  }
  return false;
};

const shouldDeferEscapeToHigherLayer = (
  event: KeyboardEvent,
  containerEl: HTMLElement | null,
): boolean => {
  if (typeof document === 'undefined') {
    return false;
  }
  const focusTarget = (
    event.target instanceof HTMLElement
    && event.target !== document.body
    && event.target !== document.documentElement
      ? event.target
      : document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
  );
  if (focusTarget?.closest('.aiwb-sidebar__rename-input')) {
    return true;
  }
  const modalWraps = document.querySelectorAll('.ant-modal-wrap:not([style*="display: none"])');
  for (const wrap of modalWraps) {
    if (
      wrap instanceof HTMLElement
      && !isHiddenOverlayElement(wrap)
      && !(containerEl && wrap.contains(containerEl))
    ) {
      return true;
    }
  }
  const dialogs = document.querySelectorAll('[role="dialog"]');
  for (const dialog of dialogs) {
    if (!(dialog instanceof HTMLElement)) {
      continue;
    }
    if (dialog.classList.contains('aiwb-model-menu')) {
      continue;
    }
    if (containerEl && (containerEl.contains(dialog) || dialog.contains(containerEl))) {
      continue;
    }
    if (!isHiddenOverlayElement(dialog)) {
      return true;
    }
  }
  return false;
};

/**
 * 输入区（极简单行工具栏 + 自适应输入框）：
 * - 次要开关（联网增强 / 无痕模式 / 快捷入口 / 清空上下文）收纳在 `+` 工具菜单；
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
  const slashItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [draft, setDraft] = useState(value);
  const [activeMenu, setActiveMenu] = useState<'tools' | 'slash' | null>(null);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [slashOpenedByTyping, setSlashOpenedByTyping] = useState(false);
  const [slashActiveIndex, setSlashActiveIndex] = useState(0);
  const [modelOpen, setModelOpen] = useState(false);
  const [localModelCloseSignal, setLocalModelCloseSignal] = useState(0);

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
    setSlashOpenedByTyping(false);
    setModelOpen(false);
  }, [collapsePopoversSignal]);

  useEffect(() => {
    setDraft((current) => (current === value ? current : value));
    if (!value.startsWith('/')) {
      setSlashDismissed((current) => (current ? false : current));
    }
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
        setSlashOpenedByTyping(false);
      }
    };
    const handleFocusOut = (event: FocusEvent) => {
      const nextTarget = event.relatedTarget;
      if (
        nextTarget instanceof Node
        && composerRef.current
        && !composerRef.current.contains(nextTarget)
      ) {
        setActiveMenu(null);
        setSlashOpenedByTyping(false);
      }
    };
    const handleCaptureEsc = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || isImeComposingEvent(event)) {
        return;
      }
      if (shouldDeferEscapeToHigherLayer(event, composerRef.current)) {
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      if (activeMenu === 'slash' && slashOpenedByTyping) {
        setSlashDismissed(true);
        setActiveMenu(null);
        setSlashOpenedByTyping(false);
        textareaRef.current?.focus();
        return;
      }
      const targetTrigger = activeMenu === 'tools' ? toolsTriggerRef.current : slashTriggerRef.current;
      setActiveMenu(null);
      setSlashOpenedByTyping(false);
      targetTrigger?.focus();
    };
    const composerNode = composerRef.current;
    document.addEventListener('pointerdown', handlePointerDown);
    composerNode?.addEventListener('focusout', handleFocusOut);
    window.addEventListener('keydown', handleCaptureEsc, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      composerNode?.removeEventListener('focusout', handleFocusOut);
      window.removeEventListener('keydown', handleCaptureEsc, true);
    };
  }, [activeMenu, slashOpenedByTyping]);

  const commitDraft = (nextValue: string) => {
    draftRef.current = nextValue;
    valueRef.current = nextValue;
    setDraft(nextValue);
    onChange(nextValue);
  };

  const canSubmit = !busy && (Boolean(draft.trim()) || Boolean(activeQuickMode?.allowEmptySend));
  const effectivePlaceholder = activeQuickMode?.placeholder ?? placeholder;
  const slashQuery = SINGLE_TOKEN_SLASH_PATTERN.test(draft) ? draft : '';
  const slashFilterKeyword = slashQuery.replace(/^\/+/, '').trim().toLowerCase();
  const filteredSlashModes = useMemo(
    () => (slashModes ? filterQuickTaskModes(slashQuery, slashModes) : []),
    [slashModes, slashQuery],
  );
  const showClearContextInSlash =
    !slashFilterKeyword || '清空上下文'.toLowerCase().includes(slashFilterKeyword);
  const slashItemCount = slashModes
    ? filteredSlashModes.length + (showClearContextInSlash ? 1 : 0)
    : quickPhrases.length + 1;
  const clampedSlashIndex = slashItemCount > 0
    ? Math.min(Math.max(slashActiveIndex, 0), slashItemCount - 1)
    : 0;

  useEffect(() => {
    setSlashActiveIndex((current) => (current === 0 ? current : 0));
  }, [activeMenu, slashQuery]);

  useEffect(() => {
    setSlashActiveIndex((current) => (
      slashItemCount <= 0 || current >= slashItemCount ? 0 : current
    ));
  }, [slashItemCount]);

  useEffect(() => {
    if (activeMenu !== 'slash' || slashItemCount <= 0) {
      return;
    }
    slashItemRefs.current[clampedSlashIndex]?.scrollIntoView?.({ block: 'nearest' });
  }, [activeMenu, clampedSlashIndex, slashItemCount]);

  const submitDraft = () => {
    if (!canSubmit) {
      return;
    }
    const submittedText = draft;
    setActiveMenu(null);
    setSlashOpenedByTyping(false);
    setSlashDismissed(false);
    onSend(submittedText);
    commitDraft('');
  };

  const handleDraftChange = (nextValue: string) => {
    draftRef.current = nextValue;
    setDraft(nextValue);
    if (!nextValue.startsWith('/')) {
      if (slashDismissed) {
        setSlashDismissed(false);
      }
      if (activeMenu === 'slash') {
        setActiveMenu(null);
        setSlashOpenedByTyping(false);
      }
      return;
    }
    const hasSlashItems = Boolean(slashModes?.length || quickPhrases.length > 0);
    const isSingleTokenSlash = SINGLE_TOKEN_SLASH_PATTERN.test(nextValue);
    if (isSingleTokenSlash && hasSlashItems && !slashDismissed) {
      if (modelOpen) {
        setModelOpen(false);
        setLocalModelCloseSignal((current) => current + 1);
      }
      setActiveMenu('slash');
      setSlashOpenedByTyping(true);
    } else if (activeMenu === 'slash' && slashOpenedByTyping && !isSingleTokenSlash) {
      setActiveMenu(null);
      setSlashOpenedByTyping(false);
    }
  };

  const handleQuickModeSelect = (mode: AIQuickTaskModeDefinition) => {
    if (busy) {
      return;
    }
    setActiveMenu(null);
    setSlashOpenedByTyping(false);
    setSlashDismissed(false);
    if (SINGLE_TOKEN_SLASH_PATTERN.test(draft.trim())) {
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

  const handleQuickPhraseSelect = (phrase: string) => {
    if (busy) {
      return;
    }
    setActiveMenu(null);
    setSlashOpenedByTyping(false);
    setSlashDismissed(false);
    if (SINGLE_TOKEN_SLASH_PATTERN.test(draft.trim())) {
      commitDraft('');
    }
    onQuickPhrase(phrase);
    textareaRef.current?.focus();
  };

  const handleClearContextSelect = () => {
    if (busy) {
      return;
    }
    setActiveMenu(null);
    setSlashOpenedByTyping(false);
    setSlashDismissed(false);
    if (SINGLE_TOKEN_SLASH_PATTERN.test(draft.trim())) {
      commitDraft('');
    }
    onClearContext();
    textareaRef.current?.focus();
  };

  const confirmActiveSlashItem = () => {
    if (slashModes) {
      if (clampedSlashIndex < filteredSlashModes.length) {
        handleQuickModeSelect(filteredSlashModes[clampedSlashIndex]);
        return;
      }
      if (showClearContextInSlash) {
        handleClearContextSelect();
      }
      return;
    }
    if (clampedSlashIndex < quickPhrases.length) {
      handleQuickPhraseSelect(quickPhrases[clampedSlashIndex]);
      return;
    }
    handleClearContextSelect();
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (
      event.nativeEvent.isComposing
      || event.keyCode === 229
      || event.key === 'Process'
    ) {
      return;
    }
    if (activeMenu === 'slash' && slashItemCount > 0) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setSlashActiveIndex((current) => {
          const base = current >= 0 && current < slashItemCount ? current : 0;
          return (base + 1) % slashItemCount;
        });
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setSlashActiveIndex((current) => {
          const base = current >= 0 && current < slashItemCount ? current : 0;
          return (base - 1 + slashItemCount) % slashItemCount;
        });
        return;
      }
      if (event.key === 'Home') {
        event.preventDefault();
        setSlashActiveIndex(0);
        return;
      }
      if (event.key === 'End') {
        event.preventDefault();
        setSlashActiveIndex(slashItemCount - 1);
        return;
      }
    }
    if (
      !event.repeat
      && event.key === 'Backspace'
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
    if (activeMenu === 'slash') {
      event.preventDefault();
      if (slashItemCount > 0) {
        confirmActiveSlashItem();
      }
      return;
    }
    event.preventDefault();
    submitDraft();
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
              <QuickModeIcon icon={activeQuickMode.icon} size={13} />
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
          onBlur={() => {
            valueRef.current = draft;
            onChange(draft);
          }}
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
              disabled={busy}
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
                if (modelOpen) {
                  setModelOpen(false);
                  setLocalModelCloseSignal((current) => current + 1);
                }
                setSlashOpenedByTyping(false);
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
                  onMouseDown={(event) => {
                    event.preventDefault();
                  }}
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
                    disabled={busy}
                    onMouseDown={(event) => {
                      event.preventDefault();
                    }}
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
                          onMouseDown={(event) => {
                            event.preventDefault();
                          }}
                          onClick={() => handleQuickModeSelect(mode)}
                        >
                          <span className="aiwb-composer-menu__lead">
                            <QuickModeIcon icon={mode.icon} size={14} />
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
                        onMouseDown={(event) => {
                          event.preventDefault();
                        }}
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
                  onMouseDown={(event) => {
                    event.preventDefault();
                  }}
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
              onMouseDown={(event) => {
                event.preventDefault();
              }}
              onClick={() => {
                if (modelOpen) {
                  setModelOpen(false);
                  setLocalModelCloseSignal((current) => current + 1);
                }
                const willOpen = activeMenu !== 'slash';
                setSlashDismissed(false);
                setSlashOpenedByTyping(false);
                setActiveMenu(willOpen ? 'slash' : null);
                if (willOpen) {
                  textareaRef.current?.focus();
                }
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
                    {filteredSlashModes.map((mode, idx) => {
                      const isModeActive = activeQuickMode?.id === mode.id;
                      return (
                        <button
                          key={mode.id}
                          ref={(el) => {
                            slashItemRefs.current[idx] = el;
                          }}
                          type="button"
                          className="aiwb-composer-menu__item"
                          role="menuitem"
                          aria-label={mode.label}
                          data-mode-id={mode.id}
                          data-active={isModeActive || undefined}
                          data-highlighted={idx === clampedSlashIndex ? 'true' : undefined}
                          disabled={busy}
                          onMouseDown={(event) => {
                            event.preventDefault();
                          }}
                          onMouseEnter={() => setSlashActiveIndex(idx)}
                          onClick={() => handleQuickModeSelect(mode)}
                        >
                          <span className="aiwb-composer-menu__lead">
                            <QuickModeIcon icon={mode.icon} size={14} />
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
                          ref={(el) => {
                            slashItemRefs.current[filteredSlashModes.length] = el;
                          }}
                          type="button"
                          className="aiwb-composer-menu__item aiwb-composer-menu__item--danger"
                          role="menuitem"
                          data-highlighted={filteredSlashModes.length === clampedSlashIndex ? 'true' : undefined}
                          disabled={busy}
                          onMouseDown={(event) => {
                            event.preventDefault();
                          }}
                          onMouseEnter={() => setSlashActiveIndex(filteredSlashModes.length)}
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
                    {quickPhrases.map((phrase, idx) => (
                      <button
                        key={phrase}
                        ref={(el) => {
                          slashItemRefs.current[idx] = el;
                        }}
                        type="button"
                        className="aiwb-composer-menu__item"
                        role="menuitem"
                        data-highlighted={idx === clampedSlashIndex ? 'true' : undefined}
                        disabled={busy}
                        onMouseDown={(event) => {
                          event.preventDefault();
                        }}
                        onMouseEnter={() => setSlashActiveIndex(idx)}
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
                      ref={(el) => {
                        slashItemRefs.current[quickPhrases.length] = el;
                      }}
                      type="button"
                      className="aiwb-composer-menu__item aiwb-composer-menu__item--danger"
                      role="menuitem"
                      data-highlighted={quickPhrases.length === clampedSlashIndex ? 'true' : undefined}
                      disabled={busy}
                      onMouseDown={(event) => {
                        event.preventDefault();
                      }}
                      onMouseEnter={() => setSlashActiveIndex(quickPhrases.length)}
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
            closeSignal={(collapsePopoversSignal ?? 0) + localModelCloseSignal}
            onOpenChange={(open) => {
              setModelOpen(open);
              if (open) {
                setActiveMenu(null);
                setSlashOpenedByTyping(false);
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
