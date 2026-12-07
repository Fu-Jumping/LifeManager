import type { FocusSelection } from './types';

export const isFocusSelectionMatch = (
  selection: FocusSelection,
  item: { kind: 'task' | 'habit'; id: string },
): boolean => {
  if (!selection) return false;
  if (item.kind === 'task') {
    return selection.type === 'task' && selection.taskId === item.id;
  }
  return selection.type === 'habit' && selection.habitId === item.id;
};
