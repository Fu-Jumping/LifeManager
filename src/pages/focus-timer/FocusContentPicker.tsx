import React from 'react';
import { FigmaIcon } from '../../components/design-system';
import type { FocusSelection } from './types';

export interface FocusContentPickerProps {
  selection: FocusSelection;
  tasks: Array<{ id: string; title: string; color?: string }>;
  habits: Array<{ id: string; title: string }>;
  disabled: boolean;
  onChange: (selection: FocusSelection) => void;
  onClose: () => void;
}

type PickerOption = {
  kind: 'task' | 'habit';
  id: string;
  label: string;
  color?: string;
};

/**
 * 原型 #focus-task-pop 内容引擎（原型 24199-24206 + JS 31445-31465，决策 F-12 并入目标 pill 浮层）：
 * 搜索过滤（前 8 条）、回车精确匹配任务 / 习惯否则设为自由主题、行点击选择、运行锁定。
 */
export const FocusContentPicker: React.FC<FocusContentPickerProps> = ({
  selection,
  tasks,
  habits,
  disabled,
  onChange,
  onClose,
}) => {
  const [keyword, setKeyword] = React.useState('');
  const searchRef = React.useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    searchRef.current?.focus();
  }, []);

  const options: PickerOption[] = React.useMemo(() => [
    ...tasks.map((task) => ({ kind: 'task' as const, id: task.id, label: task.title, color: task.color })),
    ...habits.map((habit) => ({ kind: 'habit' as const, id: habit.id, label: habit.title })),
  ], [habits, tasks]);

  const filtered = React.useMemo(() => {
    const query = keyword.trim().toLowerCase();
    if (!query) return options.slice(0, 8);
    return options.filter((option) => option.label.toLowerCase().includes(query)).slice(0, 8);
  }, [keyword, options]);

  const handleSelect = (option: PickerOption) => {
    if (disabled) return;
    onChange(option.kind === 'task'
      ? { type: 'task', taskId: option.id, label: option.label }
      : { type: 'habit', habitId: option.id, label: option.label });
    onClose();
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const value = keyword.trim();
    if (!value) {
      onClose();
      return;
    }
    if (disabled) {
      onClose();
      return;
    }
    const exact = options.find((option) => option.label === value);
    if (exact) {
      handleSelect(exact);
      return;
    }
    onChange({ type: 'custom', label: value });
    onClose();
  };

  const isActiveOption = (option: PickerOption): boolean => {
    if (!selection) return false;
    if (selection.type === 'task' && option.kind === 'task') return selection.taskId === option.id;
    if (selection.type === 'habit' && option.kind === 'habit') return selection.habitId === option.id;
    return false;
  };

  return (
    <>
      <div className="focus-pop__search">
        <FigmaIcon name="search" size={14} className="i" aria-hidden={true} />
        <input
          ref={searchRef}
          type="text"
          maxLength={120}
          placeholder="搜索今日任务，或输入自由专注主题"
          autoComplete="off"
          spellCheck={false}
          aria-label="搜索今日任务或输入自由专注主题"
          disabled={disabled}
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          onKeyDown={handleKeyDown}
        />
      </div>
      <div className="focus-task-pop__list scroll-hint-y" id="focus-task-pop-list" role="listbox" aria-label="专注目标候选">
        {filtered.map((option) => (
          <button
            key={`${option.kind}-${option.id}`}
            type="button"
            role="option"
            aria-selected={isActiveOption(option)}
            className={`focus-task-option${isActiveOption(option) ? ' is-active' : ''}`}
            disabled={disabled}
            onClick={() => handleSelect(option)}
          >
            <span
              className="focus-task-option__dot"
              style={{ background: option.color || 'var(--lm-paper-accent)' }}
              aria-hidden="true"
            />
            <span className="focus-task-option__label" title={option.label}>{option.label}</span>
            <span className="focus-task-option__meta">{option.kind === 'task' ? '任务' : '习惯'}</span>
          </button>
        ))}
        {filtered.length === 0 ? (
          <div className="focus-pop__hint">没有匹配的目标，回车可将输入设为自由专注主题。</div>
        ) : null}
      </div>
      <div className="focus-pop__hint" id="focus-task-pop-hint">回车：以当前输入作为自由专注主题</div>
    </>
  );
};
