import React from 'react';
import type { FocusSelection } from './types';
import GreenhouseSegmentedControl from '../../components/GreenhouseSegmentedControl';

export interface FocusContentPickerProps {
  selection: FocusSelection;
  tasks: Array<{ id: string; title: string }>;
  habits: Array<{ id: string; title: string }>;
  disabled: boolean;
  onChange: (selection: FocusSelection) => void;
}

type PickerMode = 'task' | 'habit' | 'custom';

const resolveInitialMode = (selection: FocusSelection): PickerMode => {
  if (selection?.type === 'habit') return 'habit';
  if (selection?.type === 'custom') return 'custom';
  return 'task';
};

export const FocusContentPicker: React.FC<FocusContentPickerProps> = ({
  selection,
  tasks,
  habits,
  disabled,
  onChange,
}) => {
  const [mode, setMode] = React.useState<PickerMode>(() => resolveInitialMode(selection));
  const [customLabel, setCustomLabel] = React.useState(selection?.type === 'custom' ? selection.label : '');

  React.useEffect(() => {
    setMode(resolveInitialMode(selection));
    if (selection?.type === 'custom') {
      setCustomLabel(selection.label);
    }
  }, [selection]);

  const modeButtons: Array<{ key: PickerMode; label: string }> = [
    { key: 'task', label: '任务' },
    { key: 'habit', label: '习惯' },
    { key: 'custom', label: '自定义' },
  ];

  return (
    <section className="focus-content-picker" aria-label="选择专注内容">
      <div className="focus-content-picker__title">选择专注内容</div>
      <GreenhouseSegmentedControl
        className="focus-content-picker__modes"
        options={modeButtons.map((item) => ({ value: item.key, label: item.label }))}
        value={mode}
        onChange={(value) => setMode(value as PickerMode)}
        ariaLabel="专注内容类型"
        disabled={disabled}
        testId="focus-content-picker-mode-switch"
      />

      {mode === 'task' && (
        <div className="focus-content-picker__list transient-scrollbars" role="list">
          {tasks.map((task) => (
            <button
              key={task.id}
              type="button"
              className={`focus-content-picker__option${selection?.type === 'task' && selection.taskId === task.id ? ' is-selected' : ''}`}
              disabled={disabled}
              onClick={() => onChange({ type: 'task', taskId: task.id, label: task.title })}
            >
              {task.title}
            </button>
          ))}
          {tasks.length === 0 && <div className="focus-content-picker__empty">今天暂无可专注任务</div>}
        </div>
      )}

      {mode === 'habit' && (
        <div className="focus-content-picker__list transient-scrollbars" role="list">
          {habits.map((habit) => (
            <button
              key={habit.id}
              type="button"
              className={`focus-content-picker__option${selection?.type === 'habit' && selection.habitId === habit.id ? ' is-selected' : ''}`}
              disabled={disabled}
              onClick={() => onChange({ type: 'habit', habitId: habit.id, label: habit.title })}
            >
              {habit.title}
            </button>
          ))}
          {habits.length === 0 && <div className="focus-content-picker__empty">今天暂无可专注习惯</div>}
        </div>
      )}

      {mode === 'custom' && (
        <input
          className="focus-content-picker__custom-input"
          value={customLabel}
          disabled={disabled}
          placeholder="输入你要专注的内容"
          onChange={(event) => {
            const nextLabel = event.target.value;
            setCustomLabel(nextLabel);
            onChange(nextLabel.trim().length > 0 ? { type: 'custom', label: nextLabel } : null);
          }}
        />
      )}
    </section>
  );
};
