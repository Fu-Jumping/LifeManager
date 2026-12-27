import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { AIProviderPreset } from '../../shared/ai/providerTypes';
import { AI_PROVIDER_PRESETS } from '../../shared/ai/providerPresets';
import type { AIModelReasoningEffort, AIReplyLength } from '../../types/ai';
import { FigmaIcon } from '../design-system';
import {
  CheckIcon,
  ChevronDownIcon,
  RefreshIcon,
  SearchIcon,
} from './aiWorkbenchIcons';
import { filterAIModelOptions, type ResolvedAIModelOption } from './modelSelectUtils';
import { REASONING_EFFORT_OPTIONS } from './reasoningEffortOptions';
import { REPLY_LENGTH_OPTIONS } from './replyLengthOptions';
import { usePopoverPlacement } from './usePopoverPlacement';
import { isImeComposingEvent } from '../../utils/interactionGuards';

export interface ModelSelectProps {
  model: string;
  options: ResolvedAIModelOption[];
  loading: boolean;
  error: string | null;
  notConfigured: boolean;
  providerLabel?: string;
  providerPreset?: AIProviderPreset;
  onOpenProviderSettings?: (presetId: AIProviderPreset) => void;
  reasoningEffort?: AIModelReasoningEffort;
  onReasoningEffortChange?: (effort: AIModelReasoningEffort) => void;
  replyLength?: AIReplyLength;
  onReplyLengthChange?: (length: AIReplyLength) => void;
  onOpenChange?: (open: boolean) => void;
  closeSignal?: number;
  onOpenSettings?: () => void;
  onChange: (model: string) => void;
  onRefresh: () => void;
}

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
  rootEl: HTMLElement | null,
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
      && !(rootEl && wrap.contains(rootEl))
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
    if (rootEl && (rootEl.contains(dialog) || dialog.contains(rootEl))) {
      continue;
    }
    if (!isHiddenOverlayElement(dialog)) {
      return true;
    }
  }
  return false;
};

/**
 * 模型选择器：chip 触发 + 向上弹层（搜索 / 键盘导航 / 状态与刷新）。
 * 哑组件：列表、加载、错误、未配置状态全部由上层注入；当前模型由页面合并置顶。
 */
export const ModelSelect = ({
  model,
  options,
  loading,
  error,
  notConfigured,
  providerLabel,
  providerPreset,
  onOpenProviderSettings,
  reasoningEffort,
  onReasoningEffortChange,
  replyLength,
  onReplyLengthChange,
  onOpenChange,
  closeSignal,
  onOpenSettings,
  onChange,
  onRefresh,
}: ModelSelectProps) => {
  const [open, setOpen] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [highlightIndex, setHighlightIndex] = useState(0);
  const [menuShiftX, setMenuShiftX] = useState(0);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const listboxId = useId();
  const onOpenChangeRef = useRef(onOpenChange);
  const modelPlacement = usePopoverPlacement({
    open,
    triggerRef,
    menuRef,
    preferredPlacement: 'top',
    maxPreferredHeight: 440,
  });

  useEffect(() => {
    onOpenChangeRef.current = onOpenChange;
  }, [onOpenChange]);

  useEffect(() => {
    onOpenChangeRef.current?.(open);
  }, [open]);

  useEffect(() => {
    if (!closeSignal) {
      return;
    }
    setOpen(false);
  }, [closeSignal]);

  const activeEffortOption = REASONING_EFFORT_OPTIONS.find(
    (option) => option.value === reasoningEffort,
  );
  const showEffortSuffix = Boolean(
    onReasoningEffortChange && activeEffortOption && activeEffortOption.value !== 'default',
  );
  const hasInlineTuning = Boolean(onReasoningEffortChange || onReplyLengthChange);
  const activeEffortIndex = Math.max(
    0,
    REASONING_EFFORT_OPTIONS.findIndex((option) => option.value === (reasoningEffort ?? 'default')),
  );
  const effortCount = REASONING_EFFORT_OPTIONS.length;
  const effortProgress = effortCount > 1 ? activeEffortIndex / (effortCount - 1) : 0;
  const currentEffortOption = REASONING_EFFORT_OPTIONS[activeEffortIndex] ?? REASONING_EFFORT_OPTIONS[0];
  const activeReplyLengthIndex = Math.max(
    0,
    REPLY_LENGTH_OPTIONS.findIndex((option) => option.value === (replyLength ?? 'detailed')),
  );

  const filteredOptions = useMemo(
    () => (notConfigured ? [] : filterAIModelOptions(options, keyword)),
    [keyword, notConfigured, options],
  );

  const otherProviders = useMemo(() => {
    if (!onOpenProviderSettings) {
      return [];
    }
    const q = keyword.trim().toLowerCase();
    return AI_PROVIDER_PRESETS.filter((preset) => {
      if (preset.id === providerPreset && !notConfigured) {
        return false;
      }
      if (!q) {
        return true;
      }
      return preset.label.toLowerCase().includes(q) || preset.id.toLowerCase().includes(q);
    });
  }, [keyword, notConfigured, onOpenProviderSettings, providerPreset]);

  const clampedHighlightIndex = filteredOptions.length > 0
    ? Math.min(Math.max(highlightIndex, 0), filteredOptions.length - 1)
    : 0;

  const currentIndex = filteredOptions.findIndex((option) => option.id === model);
  const prevOpenRef = useRef(false);

  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    prevOpenRef.current = open;
    if (!justOpened) {
      return;
    }
    // 仅在刚打开时高亮当前模型（不在过滤结果中则回落第一项），避免列表刷新打断键盘导航。
    setHighlightIndex(currentIndex >= 0 ? currentIndex : 0);
  }, [currentIndex, open]);

  useEffect(() => {
    if (!open) {
      return undefined;
    }

    const handlePointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleFocusOut = (event: FocusEvent) => {
      const nextTarget = event.relatedTarget;
      if (nextTarget instanceof Node && rootRef.current && !rootRef.current.contains(nextTarget)) {
        setOpen(false);
      }
    };
    const rootNode = rootRef.current;
    document.addEventListener('pointerdown', handlePointerDown);
    rootNode?.addEventListener('focusout', handleFocusOut);

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      rootNode?.removeEventListener('focusout', handleFocusOut);
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      if (notConfigured) {
        menuRef.current?.focus();
      } else {
        searchRef.current?.focus();
      }
    } else {
      setMenuShiftX(0);
    }
  }, [open, notConfigured]);

  useLayoutEffect(() => {
    if (!open || !menuRef.current) {
      return;
    }
    const menuRect = menuRef.current.getBoundingClientRect();
    if (menuRect.width <= 0) {
      return;
    }
    const boundaryEl = rootRef.current?.closest('.aiwb-workspace__main') as HTMLElement | null;
    const leftLimit = boundaryEl ? boundaryEl.getBoundingClientRect().left + 8 : 8;
    const rightLimit = boundaryEl ? boundaryEl.getBoundingClientRect().right - 8 : window.innerWidth - 8;
    if (menuRect.left < leftLimit) {
      const neededShift = Math.ceil(leftLimit - menuRect.left);
      const maxShift = Math.max(0, Math.floor(rightLimit - menuRect.right));
      setMenuShiftX(Math.min(neededShift, maxShift));
    } else if (menuRect.right > rightLimit) {
      setMenuShiftX(-Math.ceil(menuRect.right - rightLimit));
    }
  }, [open]);

  useEffect(() => {
    if (!open) {
      setKeyword('');
      return undefined;
    }
    const handleCaptureEsc = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || isImeComposingEvent(event)) return;
      if (shouldDeferEscapeToHigherLayer(event, rootRef.current)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setOpen(false);
      triggerRef.current?.focus();
    };
    window.addEventListener('keydown', handleCaptureEsc, true);
    return () => window.removeEventListener('keydown', handleCaptureEsc, true);
  }, [open]);

  const filteredOptionsRef = useRef(filteredOptions);
  const modelRef = useRef(model);
  useEffect(() => {
    filteredOptionsRef.current = filteredOptions;
    modelRef.current = model;
  }, [filteredOptions, model]);

  // 过滤变化后高亮回落到当前模型或第一项，避免停留在越界索引。
  useEffect(() => {
    void keyword;
    const nextIndex = filteredOptionsRef.current.findIndex((option) => option.id === modelRef.current);
    setHighlightIndex(nextIndex >= 0 ? nextIndex : 0);
  }, [keyword]);

  // 列表刷新后若候选项数量缩短，立即钳制高亮索引不越界。
  useEffect(() => {
    setHighlightIndex((current) => {
      if (filteredOptions.length === 0) {
        return 0;
      }
      if (current < 0) {
        return 0;
      }
      return current >= filteredOptions.length ? filteredOptions.length - 1 : current;
    });
  }, [filteredOptions.length]);

  useEffect(() => {
    const highlighted = listRef.current?.children[clampedHighlightIndex] as HTMLElement | undefined;
    // jsdom 未实现 scrollIntoView，可选调用保证测试环境可用。
    highlighted?.scrollIntoView?.({ block: 'nearest' });
  }, [clampedHighlightIndex]);

  const closeMenu = (focusTrigger = true) => {
    setOpen(false);
    if (focusTrigger) {
      triggerRef.current?.focus();
    }
  };

  const selectOption = (option: ResolvedAIModelOption) => {
    onChange(option.id);
    closeMenu();
  };

  const handleTriggerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown') {
      event.preventDefault();
      setOpen(true);
    }
  };

  const handleMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (isImeComposingEvent(event)) {
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeMenu();
      return;
    }
    const target = event.target as HTMLElement | null;
    if (target?.closest('.aiwb-model-menu__tuning, .aiwb-model-menu__meta')) {
      return;
    }
    const isFromSearch = event.target === searchRef.current;
    if (filteredOptions.length === 0) {
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setHighlightIndex((index) => {
        const base = Math.min(Math.max(index, 0), filteredOptions.length - 1);
        return Math.min(base + 1, filteredOptions.length - 1);
      });
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlightIndex((index) => {
        const base = Math.min(Math.max(index, 0), filteredOptions.length - 1);
        return Math.max(base - 1, 0);
      });
    } else if (event.key === 'Home' && (!isFromSearch || keyword.length === 0)) {
      event.preventDefault();
      setHighlightIndex(0);
    } else if (event.key === 'End' && (!isFromSearch || keyword.length === 0)) {
      event.preventDefault();
      setHighlightIndex(filteredOptions.length - 1);
    } else if (event.key === 'Enter' || (event.key === ' ' && !isFromSearch)) {
      event.preventDefault();
      const highlighted = filteredOptions[clampedHighlightIndex];
      if (highlighted) {
        selectOption(highlighted);
      }
    }
  };

  return (
    <div className="aiwb-model-select" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="aiwb-chip-model"
        data-testid="ai-chat-model-trigger"
        aria-label="模型"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        onClick={() => (open ? closeMenu() : setOpen(true))}
        onKeyDown={handleTriggerKeyDown}
      >
        <span className="aiwb-chip-model__label">
          {showEffortSuffix ? `${model} · ${activeEffortOption?.label}` : model}
        </span>
        <ChevronDownIcon size={12} strokeWidth={2.4} />
      </button>
      {open && (
        <div
          ref={menuRef}
          tabIndex={-1}
          className="aiwb-model-menu"
          data-testid="ai-chat-model-menu"
          data-placement={modelPlacement.placement}
          style={{
            '--aiwb-popover-max-height': `${modelPlacement.maxHeight}px`,
            ...(menuShiftX !== 0 ? { '--aiwb-model-menu-shift-x': `${menuShiftX}px` } : {}),
          } as CSSProperties}
          role="dialog"
          aria-label="选择模型"
          onKeyDown={handleMenuKeyDown}
        >
          {!notConfigured && (
            <div className="aiwb-model-menu__search">
              <SearchIcon size={13} strokeWidth={2.1} />
              <input
                ref={searchRef}
                type="text"
                aria-label="搜索模型"
                placeholder="搜索模型…"
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
              />
            </div>
          )}
          <div className="aiwb-model-menu__list aiwb-scroll">
            {notConfigured ? (
              <p className="aiwb-model-menu__hint" data-testid="ai-chat-model-not-configured">
                请先在设置中完成 AI 接入配置（服务商 / 服务地址 / 访问密钥）。
              </p>
            ) : (
              <>
                {filteredOptions.length === 0 && (
                  <p className="aiwb-model-menu__hint">
                    {loading ? '正在获取模型列表…' : '无匹配模型'}
                  </p>
                )}
                <div id={listboxId} role="listbox" aria-label="可选模型" ref={listRef}>
                  {filteredOptions.map((option, index) => (
                    <button
                      key={option.id}
                      type="button"
                      role="option"
                      className="aiwb-model-menu__item"
                      data-testid="ai-chat-model-option"
                      data-model-id={option.id}
                      data-current={option.isCurrent || undefined}
                      aria-selected={option.id === model}
                      data-highlight={index === clampedHighlightIndex || undefined}
                      tabIndex={-1}
                      onClick={() => selectOption(option)}
                      onPointerEnter={() => setHighlightIndex(index)}
                    >
                      <span className="aiwb-model-menu__item-label">{option.label}</span>
                      {option.isCurrent && (
                        <span className="aiwb-model-menu__badge">当前</span>
                      )}
                      {option.id === model && <CheckIcon size={13} strokeWidth={2.4} />}
                    </button>
                  ))}
                </div>
              </>
            )}
            {otherProviders.length > 0 ? (
              <div className="aiwb-model-menu__providers" role="group" aria-label="其他服务商">
                <div className="aiwb-model-menu__providers-label">其他服务商</div>
                {otherProviders.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className="aiwb-model-menu__provider-item"
                    data-testid="ai-chat-provider-guide-item"
                    data-provider-id={preset.id}
                    onClick={() => {
                      closeMenu(false);
                      onOpenProviderSettings?.(preset.id);
                    }}
                  >
                    <span className="aiwb-model-menu__provider-lead">
                      {preset.logoKind === 'image' && preset.logoSrc ? (
                        <img
                          src={preset.logoSrc}
                          alt=""
                          aria-hidden="true"
                          className="aiwb-model-menu__provider-logo"
                        />
                      ) : (
                        <span className="aiwb-model-menu__provider-badge-logo" aria-hidden="true">
                          {preset.logoText ?? 'AI'}
                        </span>
                      )}
                      <span className="aiwb-model-menu__provider-name">{preset.label}</span>
                    </span>
                    <span className="aiwb-model-menu__provider-status">未配置</span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          {hasInlineTuning ? (
            <div className="aiwb-model-menu__tuning">
              {onReasoningEffortChange ? (
                <div className="aiwb-model-menu__tuning-group">
                  <div className="aiwb-model-menu__tuning-head">
                    <span className="aiwb-model-menu__section-label">思考深度</span>
                    <span
                      className="aiwb-model-menu__section-value"
                      data-testid="ai-chat-effort-value"
                    >
                      {currentEffortOption.label}
                    </span>
                  </div>
                  <div
                    className="aiwb-effort-slider"
                    style={{ '--effort-progress': String(effortProgress) } as CSSProperties}
                  >
                    <div className="aiwb-effort-slider__control">
                      <input
                        type="range"
                        className="aiwb-effort-slider__input"
                        data-testid="ai-chat-effort-slider"
                        aria-label="思考深度"
                        aria-valuetext={currentEffortOption.label}
                        min={0}
                        max={effortCount - 1}
                        step={1}
                        value={activeEffortIndex}
                        onChange={(event) => {
                          const next = REASONING_EFFORT_OPTIONS[Number(event.target.value)];
                          if (next) {
                            onReasoningEffortChange(next.value);
                          }
                        }}
                      />
                      <div className="aiwb-effort-slider__rail" aria-hidden="true">
                        <span className="aiwb-effort-slider__fill" />
                        {REASONING_EFFORT_OPTIONS.map((option, idx) => (
                          <span
                            key={option.value}
                            className="aiwb-effort-slider__dot"
                            data-passed={idx <= activeEffortIndex || undefined}
                            data-active={idx === activeEffortIndex || undefined}
                            style={{ left: `${effortCount > 1 ? (idx / (effortCount - 1)) * 100 : 0}%` }}
                          />
                        ))}
                      </div>
                      <span className="aiwb-effort-slider__thumb" aria-hidden="true" />
                    </div>
                    <div className="aiwb-effort-slider__ticks" role="group" aria-label="思考深度档位">
                      {REASONING_EFFORT_OPTIONS.map((option, idx) => {
                        const active = idx === activeEffortIndex;
                        return (
                          <button
                            key={option.value}
                            type="button"
                            className="aiwb-effort-slider__tick"
                            data-testid="ai-chat-effort-option"
                            data-effort={option.value}
                            aria-pressed={active}
                            onClick={() => onReasoningEffortChange(option.value)}
                          >
                            {option.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              ) : null}
              {onReplyLengthChange ? (
                <div className="aiwb-model-menu__tuning-group">
                  <span className="aiwb-model-menu__section-label">回复篇幅</span>
                  <div className="aiwb-seg-group aiwb-seg-group--3" role="group" aria-label="回复篇幅">
                    <span
                      className="aiwb-seg-indicator"
                      aria-hidden="true"
                      data-testid="ai-chat-reply-length-indicator"
                      style={{ '--seg-index': String(activeReplyLengthIndex) } as CSSProperties}
                    />
                    {REPLY_LENGTH_OPTIONS.map((option) => {
                      const active = (replyLength ?? 'detailed') === option.value;
                      return (
                        <button
                          key={option.value}
                          type="button"
                          className="aiwb-seg-btn"
                          data-testid="ai-chat-reply-length-option"
                          data-reply-length={option.value}
                          aria-pressed={active}
                          onClick={() => onReplyLengthChange(option.value)}
                        >
                          {option.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
          {(!notConfigured || onOpenSettings) && (
            <div className="aiwb-model-menu__meta">
              {notConfigured ? (
                <span>未配置服务商</span>
              ) : error ? (
                <span className="aiwb-model-menu__error" data-testid="ai-chat-model-error">
                  {error}
                  <button
                    type="button"
                    data-testid="ai-chat-model-retry"
                    disabled={loading}
                    onClick={() => {
                      if (loading) return;
                      onRefresh();
                    }}
                  >
                    重试
                  </button>
                </span>
              ) : (
                <span>
                  {loading ? '正在获取…' : `${options.length} 个模型`}
                  {providerLabel && !loading ? ` · ${providerLabel}` : ''}
                </span>
              )}
              <div className="aiwb-model-menu__meta-actions">
                {onOpenSettings ? (
                  <button
                    type="button"
                    className="aiwb-model-menu__settings"
                    data-testid="ai-chat-model-settings"
                    aria-label="配置接口"
                    onClick={() => {
                      closeMenu();
                      onOpenSettings();
                    }}
                  >
                    <FigmaIcon name="settings" size={12} />
                    <span>配置接口</span>
                  </button>
                ) : null}
                {!notConfigured && (
                  <button
                    type="button"
                    className="aiwb-model-menu__refresh"
                    data-testid="ai-chat-model-refresh"
                    aria-label="刷新模型列表"
                    disabled={loading}
                    onClick={() => onRefresh()}
                  >
                    <RefreshIcon size={13} strokeWidth={2.1} />
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
