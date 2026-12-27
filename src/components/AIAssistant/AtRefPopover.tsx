import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, RefObject } from 'react';
import type { AIAttachedLocalRef } from '../../types/ai';
import { isImeComposingEvent } from '../../utils/interactionGuards';
import { CheckIcon, SearchIcon } from './aiWorkbenchIcons';
import {
  filterAndGroupLocalRefs,
  MAX_ATTACHED_LOCAL_REFS,
} from './aiLocalRefs';

export interface AtRefPopoverProps {
  menuRef: RefObject<HTMLDivElement | null>;
  placement: 'top' | 'bottom';
  maxHeight: number;
  catalog: readonly AIAttachedLocalRef[];
  loading: boolean;
  selectedRefs: readonly AIAttachedLocalRef[];
  query: string;
  onQueryChange: (next: string) => void;
  onToggleRef: (item: AIAttachedLocalRef) => void;
  onClose: () => void;
  autoFocusSearch?: boolean;
}

/** 输入栏 `@引用` 本地资料弹出面板（#ai-at-menu）。 */
export const AtRefPopover = ({
  menuRef,
  placement,
  maxHeight,
  catalog,
  loading,
  selectedRefs,
  query,
  onQueryChange,
  onToggleRef,
  onClose,
  autoFocusSearch = true,
}: AtRefPopoverProps) => {
  const searchRef = useRef<HTMLInputElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [limitNotice, setLimitNotice] = useState(false);

  const groups = useMemo(
    () => filterAndGroupLocalRefs(catalog, query),
    [catalog, query],
  );
  const flatItems = useMemo(
    () => groups.flatMap((group) => group.items),
    [groups],
  );
  const selectedIds = useMemo(
    () => new Set(selectedRefs.map((ref) => ref.id)),
    [selectedRefs],
  );
  const clampedIndex = flatItems.length > 0
    ? Math.min(Math.max(activeIndex, 0), flatItems.length - 1)
    : 0;

  useEffect(() => {
    if (autoFocusSearch) {
      searchRef.current?.focus();
    }
  }, [autoFocusSearch]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (selectedRefs.length < MAX_ATTACHED_LOCAL_REFS && limitNotice) {
      setLimitNotice(false);
    }
  }, [limitNotice, selectedRefs.length]);

  useEffect(() => {
    itemRefs.current[clampedIndex]?.scrollIntoView?.({ block: 'nearest' });
  }, [clampedIndex]);

  const handleToggle = (item: AIAttachedLocalRef) => {
    if (!selectedIds.has(item.id) && selectedRefs.length >= MAX_ATTACHED_LOCAL_REFS) {
      setLimitNotice(true);
      return;
    }
    setLimitNotice(false);
    onToggleRef(item);
  };

  let runningIndex = -1;

  return (
    <div
      id="ai-at-menu"
      ref={menuRef}
      className="aiwb-composer-menu aiwb-composer-menu--left aiwb-at-menu"
      data-testid="ai-at-menu"
      data-placement={placement}
      style={{ '--aiwb-popover-max-height': `${maxHeight}px` } as CSSProperties}
      role="dialog"
      aria-label="引用本地资料"
      onKeyDown={(event) => {
        if (isImeComposingEvent(event)) {
          return;
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          onClose();
          return;
        }
        if (flatItems.length === 0) {
          return;
        }
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          setActiveIndex((prev) => (prev + 1) % flatItems.length);
        } else if (event.key === 'ArrowUp') {
          event.preventDefault();
          setActiveIndex((prev) => (prev - 1 + flatItems.length) % flatItems.length);
        } else if (event.key === 'Enter' && event.target === searchRef.current) {
          event.preventDefault();
          const target = flatItems[clampedIndex];
          if (target) {
            handleToggle(target);
          }
        }
      }}
    >
      <div className="aiwb-at-menu__head">
        <span className="aiwb-at-menu__title">引用本地资料</span>
        <span className="aiwb-at-menu__count" data-testid="ai-at-count">
          {`已选 ${selectedRefs.length} / ${MAX_ATTACHED_LOCAL_REFS}`}
        </span>
      </div>

      <div className="aiwb-at-menu__search">
        <SearchIcon size={13} strokeWidth={2.1} />
        <input
          ref={searchRef}
          type="text"
          aria-label="搜索本地资料"
          placeholder="搜索任务、课表、健康、项目、笔记或日记…"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
        />
      </div>

      {limitNotice ? (
        <p className="aiwb-at-menu__limit" role="alert">
          {`单条消息最多引用 ${MAX_ATTACHED_LOCAL_REFS} 项资料`}
        </p>
      ) : null}

      <div className="aiwb-at-menu__list aiwb-scroll" role="listbox" aria-label="可引用资料列表" aria-multiselectable="true">
        {loading ? (
          <p className="aiwb-composer-menu__empty">正在加载本地资料…</p>
        ) : groups.length === 0 ? (
          <p className="aiwb-composer-menu__empty">
            {query.trim() ? '未找到匹配的本地资料' : '暂无可引用的本地资料'}
          </p>
        ) : (
          groups.map((group) => (
            <div key={group.kind} className="aiwb-at-menu__group">
              <div className="aiwb-at-menu__group-label">{group.label}</div>
              {group.items.map((item) => {
                runningIndex += 1;
                const itemIdx = runningIndex;
                const isSelected = selectedIds.has(item.id);
                const isHighlighted = itemIdx === clampedIndex;
                return (
                  <button
                    key={item.id}
                    ref={(el) => {
                      itemRefs.current[itemIdx] = el;
                    }}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className="aiwb-at-menu__item"
                    data-testid="ai-at-option"
                    data-ref-id={item.id}
                    data-highlighted={isHighlighted ? 'true' : undefined}
                    onMouseDown={(event) => event.preventDefault()}
                    onMouseEnter={() => setActiveIndex(itemIdx)}
                    onClick={() => handleToggle(item)}
                  >
                    <span className="aiwb-at-menu__item-main">
                      <span className="aiwb-at-menu__item-title">{item.title}</span>
                      {item.subtitle ? (
                        <span className="aiwb-at-menu__item-sub">{item.subtitle}</span>
                      ) : null}
                    </span>
                    <span className={`aiwb-at-menu__check${isSelected ? ' is-selected' : ''}`} aria-hidden="true">
                      {isSelected ? <CheckIcon size={12} strokeWidth={2.4} /> : null}
                    </span>
                  </button>
                );
              })}
            </div>
          ))
        )}
      </div>
    </div>
  );
};
