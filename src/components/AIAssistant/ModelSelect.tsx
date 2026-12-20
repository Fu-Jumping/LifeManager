import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  CheckIcon,
  ChevronDownIcon,
  RefreshIcon,
  SearchIcon,
  SparkleIcon,
} from './aiWorkbenchIcons';
import { filterAIModelOptions, type ResolvedAIModelOption } from './modelSelectUtils';
import { isImeComposingEvent } from '../../utils/interactionGuards';

export interface ModelSelectProps {
  model: string;
  options: ResolvedAIModelOption[];
  loading: boolean;
  error: string | null;
  notConfigured: boolean;
  providerLabel?: string;
  onChange: (model: string) => void;
  onRefresh: () => void;
}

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
  onChange,
  onRefresh,
}: ModelSelectProps) => {
  const [open, setOpen] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [highlightIndex, setHighlightIndex] = useState(0);
  const [alignEnd, setAlignEnd] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const listboxId = useId();

  const filteredOptions = useMemo(
    () => (notConfigured ? [] : filterAIModelOptions(options, keyword)),
    [keyword, notConfigured, options],
  );

  const currentIndex = filteredOptions.findIndex((option) => option.id === model);

  useEffect(() => {
    if (!open) {
      return;
    }
    // 打开时高亮当前模型（不在过滤结果中则回落第一项）。
    setHighlightIndex(currentIndex >= 0 ? currentIndex : 0);
  }, [open]);

  useEffect(() => {
    if (!open) {
      return undefined;
    }

    const handlePointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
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
      setAlignEnd(false);
    }
  }, [open, notConfigured]);

  useLayoutEffect(() => {
    if (!open || !menuRef.current) {
      return;
    }
    const menuRect = menuRef.current.getBoundingClientRect();
    const boundaryEl = rootRef.current?.closest('.aiwb-workspace__main') as HTMLElement | null;
    const rightLimit = boundaryEl
      ? boundaryEl.getBoundingClientRect().right - 8
      : window.innerWidth - 8;
    if (menuRect.right > rightLimit && menuRect.width > 0) {
      setAlignEnd(true);
    }
  }, [open]);

  useEffect(() => {
    if (!open) {
      setKeyword('');
      return undefined;
    }
    const handleCaptureEsc = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || isImeComposingEvent(event)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setOpen(false);
      triggerRef.current?.focus();
    };
    window.addEventListener('keydown', handleCaptureEsc, true);
    return () => window.removeEventListener('keydown', handleCaptureEsc, true);
  }, [open]);

  // 过滤变化后高亮回落到当前模型或第一项，避免停留在越界索引。
  useEffect(() => {
    const nextIndex = filteredOptions.findIndex((option) => option.id === model);
    setHighlightIndex(nextIndex >= 0 ? nextIndex : 0);
  }, [keyword]);

  useEffect(() => {
    const highlighted = listRef.current?.children[highlightIndex] as HTMLElement | undefined;
    // jsdom 未实现 scrollIntoView，可选调用保证测试环境可用。
    highlighted?.scrollIntoView?.({ block: 'nearest' });
  }, [highlightIndex]);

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
    const isFromSearch = event.target === searchRef.current;
    if (filteredOptions.length === 0) {
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setHighlightIndex((index) => Math.min(index + 1, filteredOptions.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlightIndex((index) => Math.max(index - 1, 0));
    } else if (event.key === 'Home' && (!isFromSearch || keyword.length === 0)) {
      event.preventDefault();
      setHighlightIndex(0);
    } else if (event.key === 'End' && (!isFromSearch || keyword.length === 0)) {
      event.preventDefault();
      setHighlightIndex(filteredOptions.length - 1);
    } else if (event.key === 'Enter' || (event.key === ' ' && !isFromSearch)) {
      event.preventDefault();
      const highlighted = filteredOptions[highlightIndex];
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
        <SparkleIcon size={12} strokeWidth={2.2} />
        <span className="aiwb-chip-model__label">{model}</span>
        <ChevronDownIcon size={12} strokeWidth={2.4} />
      </button>
      {open && (
        <div
          ref={menuRef}
          tabIndex={-1}
          className="aiwb-model-menu"
          data-testid="ai-chat-model-menu"
          data-align={alignEnd ? 'end' : undefined}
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
                      data-highlight={index === highlightIndex || undefined}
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
          </div>
          {!notConfigured && (
            <div className="aiwb-model-menu__meta">
              {error ? (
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
          )}
        </div>
      )}
    </div>
  );
};
