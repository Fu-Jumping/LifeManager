import { memo, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent } from 'react';
import { isAttachedRefsBlockedByPermissions } from '../../shared/ai/permissionGuards';
import {
  filterQuickTaskModes,
  type AIQuickTaskModeDefinition,
} from '../../shared/ai/quickTaskModes';
import type { AIProviderPreset } from '../../shared/ai/providerTypes';
import type {
  AIAssistantDefaultToolState,
  AIAttachedLocalRef,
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
  ShieldIcon,
  SparkleIcon,
  StopIcon,
} from './aiWorkbenchIcons';
import {
  AtRefPopover,
  type AtRefPopoverHandle,
} from './AtRefPopover';
import {
  clearLocalRefCatalogCache,
  loadLocalRefCatalog,
  LOCAL_REF_KIND_META,
  MAX_ATTACHED_LOCAL_REFS,
} from './aiLocalRefs';
import { subscribeNotesChanged } from '../../services/notes';
import { PermissionPrivacyPopover } from './PermissionPrivacyPopover';
import {
  getPermissionPresetLabel,
  resolveActivePermissionPreset,
  type AIPermissionPatch,
  type AIPermissionSnapshot,
} from './permissionPrivacyUtils';
import { ModelSelect } from './ModelSelect';
import {
  shouldDeferEscapeToHigherLayer,
  usePopoverHorizontalClamp,
  usePopoverPlacement,
} from './usePopoverPlacement';
import { aiAssistantRenderCounters } from './useAIChatController';
import type { ResolvedAIModelOption } from './modelSelectUtils';
import { isImeComposingEvent } from '../../utils/interactionGuards';

export interface ComposerBarHandle {
  flushDraft: () => string;
}

export interface ComposerBarProps {
  value: string;
  sessionKey?: string;
  composerHandleRef?: { current: ComposerBarHandle | null };
  model: string;
  modelOptions: ResolvedAIModelOption[];
  modelOptionsLoading: boolean;
  modelOptionsError: string | null;
  modelOptionsNotConfigured: boolean;
  modelProviderLabel?: string;
  providerPreset?: AIProviderPreset;
  onOpenAISettings?: (presetId?: AIProviderPreset) => void;
  onOpenExternalAgentHub?: () => void;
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
  isCancelling?: boolean;
  placeholder?: string;
  /** 无痕模式状态：开启时本轮对话不读取也不沉淀长期记忆与个人画像。 */
  incognito?: boolean;
  /** 聚焦信号：数值递增时把焦点移回输入框（快捷入口选中 / 引用回填后触发）。 */
  focusSignal?: number;
  /** 外部请求关闭所有底部弹层（如点击澄清卡「展开」）。 */
  collapsePopoversSignal?: number;
  /** 外部请求打开「权限与隐私」弹层（如阻断条「调整权限与隐私」）。 */
  openPermissionsSignal?: number;
  /** 权限与隐私面板当前快照（缺省时不渲染独立按钮，保持旧单测零干扰）。 */
  permissionSettings?: AIPermissionSnapshot;
  /** 更新权限与隐私字段并实时同步 settings.ai。 */
  onUpdatePermissions?: (patch: AIPermissionPatch) => void;
  /** 已挂载的 `@引用` 本地资料（最多 12 条）。 */
  attachedRefs?: readonly AIAttachedLocalRef[];
  onAttachedRefsChange?: (next: AIAttachedLocalRef[]) => void;
  /** 逻辑日期（用于标注今日任务）。 */
  logicalToday?: string;
  /** 任一输入区向上弹层展开/收起回调，供澄清停靠坞自动退让收折实现零重叠。 */
  onPopoverOpenChange?: (open: boolean) => void;
  onChange: (value: string) => void;
  onSend: (text: string) => boolean | void;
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
  /** 可选：存在挂起待审批操作时发新消息的二选一轻确认条（STR-21）。 */
  pendingApprovalWarning?: import('react').ReactNode;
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

const supportsFieldSizing = (
  typeof CSS !== 'undefined'
  && typeof CSS.supports === 'function'
  && CSS.supports('field-sizing', 'content')
);

/** 仅单 token 的前导斜杠查询（不含空格或换行）自动唤出 `/` 菜单，避免粘贴路径/多词文本误劫持回车。 */
const SINGLE_TOKEN_SLASH_PATTERN = /^\/[^\s]*$/;
/** 尾随单 token 的 `@` 查询，支持中英文关键词筛选本地资料（捕获前导空白以保留换行/制表符）。 */
const TRAILING_AT_PATTERN = /(?:^|(\s))@([^\s@]*)$/;

interface AtMatchRange {
  start: number;
  end: number;
  query: string;
}

const findAtMatchAtCursor = (text: string, cursorPos: number): AtMatchRange | null => {
  const safeCursor = Math.max(0, Math.min(cursorPos, text.length));
  const beforeCursor = text.slice(0, safeCursor);
  const match = TRAILING_AT_PATTERN.exec(beforeCursor);
  if (!match) {
    return null;
  }
  const leadingWs = match[1] ?? '';
  const start = match.index + leadingWs.length;
  return {
    start,
    end: safeCursor,
    query: match[2] ?? '',
  };
};

/**
 * 输入区（极简单行工具栏 + 自适应输入框）：
 * - 次要开关（联网增强 / 无痕模式 / 快捷入口 / 清空上下文）收纳在 `+` 工具菜单；
 * - `/` 按钮或空输入敲入 `/` 唤出快捷指令菜单；
 * - 模型、思考深度与回复篇幅合并为一个自适应宽度弹层，恒定单行零截断。
 */
export const ComposerBar = memo(function ComposerBar({
  value,
  sessionKey,
  composerHandleRef,
  model,
  modelOptions,
  modelOptionsLoading,
  modelOptionsError,
  modelOptionsNotConfigured,
  modelProviderLabel,
  providerPreset,
  onOpenAISettings,
  onOpenExternalAgentHub,
  reasoningEffort,
  replyLength = 'detailed',
  toolState,
  quickPhrases,
  quickModes: _quickModes,
  slashModes,
  activeQuickMode,
  busy,
  isCancelling = false,
  placeholder,
  incognito,
  focusSignal,
  collapsePopoversSignal,
  openPermissionsSignal,
  permissionSettings,
  onUpdatePermissions,
  attachedRefs,
  onAttachedRefsChange,
  logicalToday,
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
  pendingApprovalWarning,
}: ComposerBarProps) {
  useEffect(() => {
    aiAssistantRenderCounters.composerBar += 1;
  });
  void _quickModes;

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const composerRef = useRef<HTMLElement | null>(null);
  const toolsTriggerRef = useRef<HTMLButtonElement | null>(null);
  const slashTriggerRef = useRef<HTMLButtonElement | null>(null);
  const atTriggerRef = useRef<HTMLButtonElement | null>(null);
  const permTriggerRef = useRef<HTMLButtonElement | null>(null);
  const toolsMenuRef = useRef<HTMLDivElement | null>(null);
  const slashMenuRef = useRef<HTMLDivElement | null>(null);
  const atMenuRef = useRef<HTMLDivElement | null>(null);
  const permMenuRef = useRef<HTMLDivElement | null>(null);
  const slashItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const atPopoverRef = useRef<AtRefPopoverHandle | null>(null);
  const atMatchRangeRef = useRef<{ start: number; end: number } | null>(null);
  const pendingCaretRestoreRef = useRef<number | null>(null);
  const isComposingRef = useRef(false);
  const [draft, setDraft] = useState(value);
  const [activeMenu, setActiveMenu] = useState<'tools' | 'slash' | 'at' | 'perm' | null>(null);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [slashOpenedByTyping, setSlashOpenedByTyping] = useState(false);
  const [slashActiveIndex, setSlashActiveIndex] = useState(0);
  const [atQuery, setAtQuery] = useState('');
  const [atOpenedByTyping, setAtOpenedByTyping] = useState(false);
  const [atDismissed, setAtDismissed] = useState(false);
  const [atActiveOptionId, setAtActiveOptionId] = useState<string | undefined>(undefined);
  const [atCatalog, setAtCatalog] = useState<AIAttachedLocalRef[]>([]);
  const [atLoading, setAtLoading] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [localModelCloseSignal, setLocalModelCloseSignal] = useState(0);
  const localRecordsReadDisabled = isAttachedRefsBlockedByPermissions(permissionSettings);

  const draftRef = useRef(draft);
  const valueRef = useRef(value);
  const onChangeRef = useRef(onChange);
  const onFlushDraftRef = useRef(onFlushDraft);
  const onPopoverOpenChangeRef = useRef(onPopoverOpenChange);
  const prevSessionKeyRef = useRef(sessionKey);

  useEffect(() => {
    draftRef.current = draft;
    valueRef.current = value;
    onChangeRef.current = onChange;
    onFlushDraftRef.current = onFlushDraft;
    onPopoverOpenChangeRef.current = onPopoverOpenChange;
  });

  useImperativeHandle(composerHandleRef, () => ({
    flushDraft: () => {
      const current = draftRef.current;
      if (current !== valueRef.current) {
        valueRef.current = current;
        onChangeRef.current(current);
      }
      return current;
    },
  }), []);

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
    setAtOpenedByTyping(false);
    setModelOpen(false);
  }, [collapsePopoversSignal]);

  useEffect(() => {
    if (!busy) {
      return;
    }
    setActiveMenu(null);
    setSlashOpenedByTyping(false);
    setAtOpenedByTyping(false);
    if (modelOpen) {
      setModelOpen(false);
      setLocalModelCloseSignal((current) => current + 1);
    }
  }, [busy, modelOpen]);

  const prevOpenPermissionsSignalRef = useRef(openPermissionsSignal ?? 0);
  useEffect(() => {
    const nextSignal = openPermissionsSignal ?? 0;
    if (nextSignal <= prevOpenPermissionsSignalRef.current) {
      return;
    }
    prevOpenPermissionsSignalRef.current = nextSignal;
    if (!permissionSettings || !onUpdatePermissions) {
      return;
    }
    if (modelOpen) {
      setModelOpen(false);
      setLocalModelCloseSignal((current) => current + 1);
    }
    setSlashOpenedByTyping(false);
    setAtOpenedByTyping(false);
    setActiveMenu('perm');
  }, [modelOpen, onUpdatePermissions, openPermissionsSignal, permissionSettings]);

  useEffect(() => (
    subscribeNotesChanged(() => {
      clearLocalRefCatalogCache();
    })
  ), []);

  useEffect(() => {
    if (activeMenu !== 'at' || !onAttachedRefsChange) {
      return undefined;
    }
    if (localRecordsReadDisabled) {
      setAtCatalog([]);
      setAtLoading(false);
      return undefined;
    }
    let cancelled = false;
    setAtLoading(true);
    void loadLocalRefCatalog(logicalToday, { allowLocalRecordsRead: true })
      .then((items) => {
        if (!cancelled) {
          setAtCatalog(items);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setAtLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeMenu, localRecordsReadDisabled, logicalToday, onAttachedRefsChange]);

  useEffect(() => {
    const sessionChanged = prevSessionKeyRef.current !== sessionKey;
    prevSessionKeyRef.current = sessionKey;
    if (sessionChanged) {
      draftRef.current = value;
      valueRef.current = value;
      atMatchRangeRef.current = null;
      pendingCaretRestoreRef.current = null;
      setDraft(value);
      setActiveMenu(null);
      setModelOpen(false);
      setLocalModelCloseSignal((current) => current + 1);
      setSlashOpenedByTyping(false);
      setSlashDismissed(false);
      setAtOpenedByTyping(false);
      setAtDismissed(false);
      setAtQuery('');
      return;
    }
    setDraft((current) => {
      if (current === value) {
        return current;
      }
      draftRef.current = value;
      return value;
    });
    if (!value.startsWith('/')) {
      setSlashDismissed((current) => (current ? false : current));
    }
    if (!findAtMatchAtCursor(value, value.length)) {
      atMatchRangeRef.current = null;
      setAtDismissed((current) => (current ? false : current));
      setAtOpenedByTyping((current) => {
        if (current) {
          setAtQuery('');
          return false;
        }
        return current;
      });
    }
  }, [value, sessionKey]);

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
    if (pendingCaretRestoreRef.current !== null) {
      const targetPos = Math.max(0, Math.min(pendingCaretRestoreRef.current, node.value.length));
      pendingCaretRestoreRef.current = null;
      try {
        node.setSelectionRange(targetPos, targetPos);
      } catch {
        // 忽略不支持 selection 的环境
      }
    }
    if (supportsFieldSizing) {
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
        setAtOpenedByTyping(false);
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
        setAtOpenedByTyping(false);
      }
    };
    const handleCaptureEsc = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || isImeComposingEvent(event)) {
        return;
      }
      if (
        shouldDeferEscapeToHigherLayer(event, composerRef.current, {
          ignoredDialogSelector: '.aiwb-model-menu, #ai-perm-menu, #ai-at-menu, .aiwb-effort-menu',
        })
      ) {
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
      if (activeMenu === 'at' && atOpenedByTyping) {
        setAtDismissed(true);
        setActiveMenu(null);
        setAtOpenedByTyping(false);
        textareaRef.current?.focus();
        return;
      }
      const targetTrigger =
        activeMenu === 'tools'
          ? toolsTriggerRef.current
          : activeMenu === 'slash'
            ? slashTriggerRef.current
            : activeMenu === 'at'
              ? atTriggerRef.current
              : permTriggerRef.current;
      setActiveMenu(null);
      setSlashOpenedByTyping(false);
      setAtOpenedByTyping(false);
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
  }, [activeMenu, atOpenedByTyping, slashOpenedByTyping]);

  const commitDraft = (nextValue: string) => {
    draftRef.current = nextValue;
    valueRef.current = nextValue;
    setDraft(nextValue);
    onChange(nextValue);
  };

  const canSubmit = !busy && (Boolean(draft.trim()) || Boolean(activeQuickMode?.allowEmptySend));
  const effectivePlaceholder = activeQuickMode?.placeholder ?? placeholder;
  const slashQuery = SINGLE_TOKEN_SLASH_PATTERN.test(draft) ? draft : '';
  const filteredSlashModes = useMemo(
    () => (slashModes ? filterQuickTaskModes(slashQuery, slashModes) : []),
    [slashModes, slashQuery],
  );
  const slashItemCount = slashModes ? filteredSlashModes.length : quickPhrases.length;
  const toolsPlacement = usePopoverPlacement({
    open: activeMenu === 'tools',
    triggerRef: toolsTriggerRef,
    menuRef: toolsMenuRef,
    preferredPlacement: 'top',
    maxPreferredHeight: 360,
  });
  const slashPlacement = usePopoverPlacement({
    open: activeMenu === 'slash',
    triggerRef: slashTriggerRef,
    menuRef: slashMenuRef,
    preferredPlacement: 'top',
    maxPreferredHeight: 380,
  });
  const atPlacement = usePopoverPlacement({
    open: activeMenu === 'at',
    triggerRef: atTriggerRef,
    menuRef: atMenuRef,
    preferredPlacement: 'top',
    maxPreferredHeight: 400,
  });
  const permPlacement = usePopoverPlacement({
    open: activeMenu === 'perm',
    triggerRef: permTriggerRef,
    menuRef: permMenuRef,
    preferredPlacement: 'top',
    maxPreferredHeight: 440,
  });
  const toolsShiftX = usePopoverHorizontalClamp({
    open: activeMenu === 'tools',
    triggerRef: toolsTriggerRef,
    menuRef: toolsMenuRef,
  });
  const slashShiftX = usePopoverHorizontalClamp({
    open: activeMenu === 'slash',
    triggerRef: slashTriggerRef,
    menuRef: slashMenuRef,
  });
  const atShiftX = usePopoverHorizontalClamp({
    open: activeMenu === 'at',
    triggerRef: atTriggerRef,
    menuRef: atMenuRef,
  });
  const permShiftX = usePopoverHorizontalClamp({
    open: activeMenu === 'perm',
    triggerRef: permTriggerRef,
    menuRef: permMenuRef,
  });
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
    const accepted = onSend(submittedText);
    if (accepted === false) {
      return;
    }
    atMatchRangeRef.current = null;
    pendingCaretRestoreRef.current = null;
    setActiveMenu(null);
    setSlashOpenedByTyping(false);
    setSlashDismissed(false);
    setAtOpenedByTyping(false);
    setAtDismissed(false);
    setAtQuery('');
    commitDraft('');
  };

  const handleDraftChange = (
    nextValue: string,
    selectionStart?: number | null,
    isComposing = isComposingRef.current,
  ) => {
    draftRef.current = nextValue;
    setDraft(nextValue);
    // STR-26：中文拼音组合态跳过 `/` 与 `@` 菜单自动弹出，等选词上屏后再重新判断。
    if (isComposing) {
      return;
    }
    const cursorPos = typeof selectionStart === 'number' ? selectionStart : nextValue.length;
    const atMatch = onAttachedRefsChange ? findAtMatchAtCursor(nextValue, cursorPos) : null;
    if (atMatch && !nextValue.startsWith('/')) {
      atMatchRangeRef.current = { start: atMatch.start, end: atMatch.end };
      if (!atDismissed) {
        if (modelOpen) {
          setModelOpen(false);
          setLocalModelCloseSignal((current) => current + 1);
        }
        setAtQuery(atMatch.query);
        setActiveMenu('at');
        setAtOpenedByTyping(true);
        setSlashOpenedByTyping(false);
      }
      return;
    }
    if (!atMatch) {
      atMatchRangeRef.current = null;
      if (atDismissed) {
        setAtDismissed(false);
      }
      if (activeMenu === 'at' && atOpenedByTyping) {
        setActiveMenu(null);
        setAtOpenedByTyping(false);
        setAtQuery('');
      }
    }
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
      }
      return;
    }
    if (clampedSlashIndex < quickPhrases.length) {
      handleQuickPhraseSelect(quickPhrases[clampedSlashIndex]);
    }
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (isImeComposingEvent(event) || isComposingRef.current) {
      return;
    }
    if (activeMenu === 'at' && atOpenedByTyping) {
      const atCount = atPopoverRef.current?.getItemCount() ?? 0;
      if (event.key === 'ArrowDown' && atCount > 0) {
        event.preventDefault();
        atPopoverRef.current?.moveHighlight(1);
        return;
      }
      if (event.key === 'ArrowUp' && atCount > 0) {
        event.preventDefault();
        atPopoverRef.current?.moveHighlight(-1);
        return;
      }
      if (event.key === 'Home' && atCount > 0) {
        event.preventDefault();
        atPopoverRef.current?.setHighlightToStart();
        return;
      }
      if (event.key === 'End' && atCount > 0) {
        event.preventDefault();
        atPopoverRef.current?.setHighlightToEnd();
        return;
      }
      if (!event.repeat && event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        atPopoverRef.current?.selectActive();
        return;
      }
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
      if (slashItemCount > 0) {
        event.preventDefault();
        confirmActiveSlashItem();
        return;
      }
      if (!slashOpenedByTyping) {
        setActiveMenu(null);
        event.preventDefault();
        submitDraft();
        return;
      }
      event.preventDefault();
      return;
    }
    event.preventDefault();
    submitDraft();
  };

  const handleToggleLocalRef = (item: AIAttachedLocalRef) => {
    if (!onAttachedRefsChange) {
      return;
    }
    const currentList = attachedRefs ? [...attachedRefs] : [];
    const existingIdx = currentList.findIndex((entry) => entry.id === item.id);
    if (existingIdx >= 0) {
      currentList.splice(existingIdx, 1);
      onAttachedRefsChange(currentList);
      return;
    }
    if (currentList.length >= MAX_ATTACHED_LOCAL_REFS) {
      return;
    }
    onAttachedRefsChange([...currentList, item]);
    if (atOpenedByTyping) {
      const range = atMatchRangeRef.current;
      let stripped: string;
      let restorePos: number | null = null;
      if (range && range.start >= 0 && range.end <= draft.length && draft[range.start] === '@') {
        stripped = draft.slice(0, range.start) + draft.slice(range.end);
        restorePos = range.start;
      } else {
        stripped = draft.replace(TRAILING_AT_PATTERN, (full) => {
          const atIdx = full.indexOf('@');
          return atIdx > 0 ? full.slice(0, atIdx) : '';
        });
      }
      atMatchRangeRef.current = null;
      pendingCaretRestoreRef.current = restorePos;
      commitDraft(stripped);
      setActiveMenu(null);
      setAtOpenedByTyping(false);
      setAtDismissed(false);
      setAtQuery('');
      textareaRef.current?.focus();
    }
  };

  const handleRemoveLocalRef = (refId: string) => {
    if (!onAttachedRefsChange || !attachedRefs) {
      return;
    }
    onAttachedRefsChange(attachedRefs.filter((entry) => entry.id !== refId));
  };

  const hasActiveFlags = Boolean(toolState.webSearch || incognito);
  const activePermPreset = permissionSettings
    ? resolveActivePermissionPreset(permissionSettings)
    : null;
  const activeRefCount = attachedRefs?.length ?? 0;

  return (
    <section className="aiwb-composer" ref={composerRef}>
      {pendingApprovalWarning ? (
        <div className="aiwb-composer__pending-warning" data-testid="ai-composer-pending-approval-warning">
          {pendingApprovalWarning}
        </div>
      ) : null}
      {activeRefCount > 0 ? (
        <div
          id="ai-attached-refs"
          className="aiwb-composer__refs-row"
          data-testid="ai-attached-refs"
          aria-label="已引用本地资料"
        >
          {attachedRefs!.map((ref) => (
            <span key={ref.id} className="aiwb-ref-chip" data-testid="ai-attached-ref-chip">
              <span className="aiwb-ref-chip__kind">{LOCAL_REF_KIND_META[ref.kind]?.label ?? '资料'}</span>
              <span className="aiwb-ref-chip__title" title={ref.excerpt || ref.subtitle || ref.title}>
                {ref.title}
              </span>
              {onAttachedRefsChange ? (
                <button
                  type="button"
                  className="aiwb-ref-chip__remove"
                  aria-label={`移除引用「${ref.title}」`}
                  onClick={() => handleRemoveLocalRef(ref.id)}
                >
                  <CloseIcon size={10} strokeWidth={2.5} />
                </button>
              ) : null}
            </span>
          ))}
        </div>
      ) : null}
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
          aria-activedescendant={activeMenu === 'at' && atOpenedByTyping ? atActiveOptionId : undefined}
          value={draft}
          placeholder={effectivePlaceholder}
          onCompositionStart={() => {
            isComposingRef.current = true;
          }}
          onCompositionEnd={(event) => {
            isComposingRef.current = false;
            handleDraftChange(event.currentTarget.value, event.currentTarget.selectionStart, false);
          }}
          onChange={(event) => {
            const nativeComposing = Boolean(
              (event.nativeEvent as { isComposing?: boolean } | undefined)?.isComposing,
            );
            handleDraftChange(
              event.target.value,
              event.target.selectionStart,
              isComposingRef.current || nativeComposing,
            );
          }}
          onBlur={() => {
            isComposingRef.current = false;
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
              disabled={busy}
              title={busy ? '回复生成中，下一轮可调整联网增强' : undefined}
              onClick={() => {
                if (busy) {
                  return;
                }
                onToolStateChange(toggleTool(toolState, 'webSearch'));
              }}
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
                setAtOpenedByTyping(false);
                setActiveMenu((current) => (current === 'tools' ? null : 'tools'));
              }}
            >
              <PlusIcon size={15} strokeWidth={2.2} />
            </button>
            {activeMenu === 'tools' ? (
              <div
                ref={toolsMenuRef}
                className="aiwb-composer-menu aiwb-composer-menu--left"
                data-testid="ai-composer-tools-menu"
                data-placement={toolsPlacement.placement}
                style={{
                  '--aiwb-popover-max-height': `${toolsPlacement.maxHeight}px`,
                  ...(toolsShiftX !== 0 ? { '--aiwb-popover-shift-x': `${toolsShiftX}px` } : {}),
                } as CSSProperties}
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
                  disabled={busy}
                  title={busy ? '回复生成中，下一轮可切换联网增强' : undefined}
                  onMouseDown={(event) => {
                    event.preventDefault();
                  }}
                  onClick={() => {
                    if (busy) {
                      return;
                    }
                    onToolStateChange(toggleTool(toolState, 'webSearch'));
                  }}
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
                setAtOpenedByTyping(false);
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
                ref={slashMenuRef}
                className="aiwb-composer-menu aiwb-composer-menu--left aiwb-composer-menu--slash"
                data-testid="ai-composer-slash-menu"
                data-placement={slashPlacement.placement}
                style={{
                  '--aiwb-popover-max-height': `${slashPlacement.maxHeight}px`,
                  ...(slashShiftX !== 0 ? { '--aiwb-popover-shift-x': `${slashShiftX}px` } : {}),
                } as CSSProperties}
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
                    {filteredSlashModes.length === 0 ? (
                      <div className="aiwb-composer-menu__empty">未找到匹配的快捷模式</div>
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
                        aria-label={phrase}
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
                  </>
                )}
              </div>
            ) : null}
          </div>
          {onAttachedRefsChange ? (
            <div className="aiwb-composer__menu-anchor">
              <button
                ref={atTriggerRef}
                id="ai-at-trigger"
                type="button"
                className={`aiwb-pill-tool${activeRefCount > 0 ? ' is-active' : ''}`}
                data-testid="ai-composer-at-trigger"
                aria-label={activeRefCount > 0 ? `引用本地资料（已选 ${activeRefCount} 项）` : '引用本地资料'}
                title={localRecordsReadDisabled ? '已关闭读取本机记录，点击调整权限' : '引用本地资料 (@)'}
                aria-haspopup="dialog"
                aria-expanded={activeMenu === 'at'}
                onMouseDown={(event) => {
                  event.preventDefault();
                }}
                onClick={() => {
                  if (modelOpen) {
                    setModelOpen(false);
                    setLocalModelCloseSignal((current) => current + 1);
                  }
                  const willOpen = activeMenu !== 'at';
                  setAtDismissed(false);
                  setAtOpenedByTyping(false);
                  setSlashOpenedByTyping(false);
                  if (willOpen) {
                    setAtQuery('');
                  }
                  setActiveMenu(willOpen ? 'at' : null);
                }}
              >
                <span aria-hidden="true">@</span>
                <span className="aiwb-pill-tool__label">
                  {activeRefCount > 0 ? `引用 ${activeRefCount}` : '引用'}
                </span>
                {activeRefCount > 0 ? (
                  <span className="aiwb-pill-tool__count" aria-hidden="true">{activeRefCount}</span>
                ) : null}
              </button>
              {activeMenu === 'at' ? (
                <AtRefPopover
                  menuRef={atMenuRef}
                  popoverHandleRef={atPopoverRef}
                  placement={atPlacement.placement}
                  maxHeight={atPlacement.maxHeight}
                  shiftX={atShiftX}
                  catalog={atCatalog}
                  loading={atLoading}
                  selectedRefs={attachedRefs ?? []}
                  query={atQuery}
                  onQueryChange={setAtQuery}
                  onToggleRef={handleToggleLocalRef}
                  autoFocusSearch={!atOpenedByTyping}
                  localRecordsReadDisabled={localRecordsReadDisabled}
                  onActiveOptionChange={setAtActiveOptionId}
                  onOpenPermissions={
                    permissionSettings && onUpdatePermissions
                      ? () => {
                          setAtOpenedByTyping(false);
                          setAtDismissed(false);
                          setActiveMenu('perm');
                        }
                      : undefined
                  }
                  onClose={() => {
                    setActiveMenu(null);
                    setAtOpenedByTyping(false);
                    (atOpenedByTyping ? textareaRef.current : atTriggerRef.current)?.focus();
                  }}
                />
              ) : null}
            </div>
          ) : null}
          {permissionSettings && onUpdatePermissions ? (
            <div className="aiwb-composer__menu-anchor">
              <button
                ref={permTriggerRef}
                id="ai-perm-trigger"
                type="button"
                className={`aiwb-pill-tool${activePermPreset === 'local' ? ' is-local' : ''}`}
                data-testid="ai-composer-perm-trigger"
                aria-label="权限与隐私"
                title="调整 AI 读取、写入与外发权限"
                aria-haspopup="dialog"
                aria-expanded={activeMenu === 'perm'}
                onMouseDown={(event) => {
                  event.preventDefault();
                }}
                onClick={() => {
                  if (modelOpen) {
                    setModelOpen(false);
                    setLocalModelCloseSignal((current) => current + 1);
                  }
                  setSlashOpenedByTyping(false);
                  setAtOpenedByTyping(false);
                  setActiveMenu((current) => (current === 'perm' ? null : 'perm'));
                }}
              >
                <ShieldIcon size={13} strokeWidth={2} />
                <span className="aiwb-pill-tool__label">
                  {activePermPreset ? getPermissionPresetLabel(activePermPreset) : '权限'}
                </span>
              </button>
              {activeMenu === 'perm' ? (
                <PermissionPrivacyPopover
                  menuRef={permMenuRef}
                  placement={permPlacement.placement}
                  maxHeight={permPlacement.maxHeight}
                  shiftX={permShiftX}
                  permissions={permissionSettings}
                  busy={busy}
                  onChange={onUpdatePermissions}
                />
              ) : null}
            </div>
          ) : null}
        </div>
        <div className="aiwb-composer__pills-right">
          <div
            aria-disabled={busy || undefined}
            title={busy ? '回复生成中，完成后可切换模型（下一轮生效）' : undefined}
            style={busy ? { display: 'inline-flex', opacity: 0.6 } : { display: 'inline-flex' }}
          >
            <span style={busy ? { pointerEvents: 'none', display: 'inline-flex' } : { display: 'inline-flex' }}>
              <ModelSelect
                disabled={busy}
                model={model}
                options={modelOptions}
                loading={modelOptionsLoading}
                error={modelOptionsError}
                notConfigured={modelOptionsNotConfigured}
                providerLabel={modelProviderLabel}
                providerPreset={providerPreset}
                onOpenProviderSettings={onOpenAISettings}
                onOpenExternalAgentHub={onOpenExternalAgentHub}
                reasoningEffort={reasoningEffort}
                onReasoningEffortChange={(effort) => {
                  if (busy) {
                    return;
                  }
                  onReasoningEffortChange(effort);
                }}
                replyLength={replyLength}
                onReplyLengthChange={
                  onReplyLengthChange
                    ? (length) => {
                        if (busy) {
                          return;
                        }
                        onReplyLengthChange(length);
                      }
                    : undefined
                }
                closeSignal={(collapsePopoversSignal ?? 0) + localModelCloseSignal}
                onOpenChange={(open) => {
                  if (busy && open) {
                    return;
                  }
                  setModelOpen(open);
                  if (open) {
                    setActiveMenu(null);
                    setSlashOpenedByTyping(false);
                    setAtOpenedByTyping(false);
                  }
                }}
                onOpenSettings={onOpenSettings}
                onChange={(nextModel) => {
                  if (busy) {
                    return;
                  }
                  onModelChange(nextModel);
                }}
                onRefresh={onModelOptionsRefresh}
              />
            </span>
          </div>
          {busy && onCancel ? (
            <button
              type="button"
              className="aiwb-send aiwb-send--stop"
              aria-label={isCancelling ? '正在停止…' : '停止生成'}
              aria-busy={isCancelling || undefined}
              data-testid="ai-chat-stop"
              data-cancelling={isCancelling || undefined}
              disabled={isCancelling}
              title={isCancelling ? '正在停止…' : '停止生成'}
              style={isCancelling ? {
                width: 'auto',
                minWidth: 88,
                padding: '0 10px',
                gap: 4,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 12,
                whiteSpace: 'nowrap',
              } : undefined}
              onClick={isCancelling ? undefined : onCancel}
            >
              <StopIcon size={14} />
              {isCancelling ? <span>正在停止…</span> : null}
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
