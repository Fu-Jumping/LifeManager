import React from 'react';
import { v4 as uuidv4 } from 'uuid';
import { DSGhostButton, FigmaIcon } from '../../components/design-system';
import { saveTask } from '../../commands/tasks';
import railGlyph from '../../assets/home-v1/cards/imgImagePjTOq8OvOHhscqg9CjCdaae0H4MDyV1.png';
import { useFocusPopover } from './focusPopover';
import { FocusRecentRecords } from './FocusRecentRecords';
import { FocusTargetRow } from './FocusTargetRow';
import { isFocusSelectionMatch } from './focusSelection';
import { useSegmentedThumb } from './useSegmentedThumb';
import type { FocusLog, Task } from '../../types';
import type {
  FocusHabitView,
  FocusRecentRecordView,
  FocusSelection,
  FocusTargetsActions,
  FocusTargetsState,
  FocusTaskView,
} from './types';
import '../../styles/paper-prototype-shared.css';

export interface FocusLeftRailProps {
  targets: FocusTargetsState;
  rawTasks: Task[];
  actions: FocusTargetsActions;
  refreshTargets: () => Promise<void>;
  selection: FocusSelection;
  setSelection: (selection: FocusSelection) => void;
  recentRecords: FocusRecentRecordView[];
  allowManualEntry: boolean;
  onManualEntry: () => void;
  onOpenRecord: (log: FocusLog) => void;
  hasStarted: boolean;
  onToast: (message: string) => void;
  currentDate: string;
  onRailClick?: () => void;
  onPopoverOpenChange?: (open: boolean) => void;
  showCloseButton?: boolean;
  onClose?: () => void;
}

/**
 * 原型 .focus-left-rail（原型 24092-24116 + 9693-10001）：
 * 栏头（标题小图 + 三点菜单）→ 快速输入 → 目标二段页签 → 目标列表（含已完成折叠组与空态）→ 最近记录区。
 */
export const FocusLeftRail: React.FC<FocusLeftRailProps> = React.memo(({
  targets,
  rawTasks,
  actions,
  refreshTargets,
  selection,
  setSelection,
  recentRecords,
  allowManualEntry,
  onManualEntry,
  onOpenRecord,
  hasStarted,
  onToast,
  currentDate,
  onRailClick,
  onPopoverOpenChange,
  showCloseButton = false,
  onClose,
}) => {
  const menuPopEl = React.useRef<HTMLDivElement | null>(null);
  const menuPopover = useFocusPopover(menuPopEl);

  React.useEffect(() => {
    onPopoverOpenChange?.(menuPopover.open);
  }, [menuPopover.open, onPopoverOpenChange]);
  const [doneOpen, setDoneOpen] = React.useState(false);
  const [hideDone, setHideDone] = React.useState(false);
  const [onlyToday, setOnlyToday] = React.useState(true);
  const [quickValue, setQuickValue] = React.useState('');
  const quickInputRef = React.useRef<HTMLInputElement | null>(null);
  const quickSubmittingRef = React.useRef(false);
  const hasStartedRef = React.useRef(hasStarted);
  React.useEffect(() => {
    hasStartedRef.current = hasStarted;
  }, [hasStarted]);
  const isTasksTab = targets.activeTab === 'tasks';
  const tablistRef = React.useRef<HTMLDivElement | null>(null);
  const tabThumbStyle = useSegmentedThumb(tablistRef, isTasksTab ? 0 : 1);

  const todayTaskIds = React.useMemo(
    () => new Set(targets.tasks.map((task) => task.id)),
    [targets.tasks],
  );

  const scopeTasks: FocusTaskView[] = React.useMemo(() => {
    if (isTasksTab && !onlyToday) {
      const extras = rawTasks
        .filter((task) => (
          !task.deletedAt
          && !task.archived
          && task.status !== 'completed'
          && (!task.dateMode || task.dateMode === 'single')
          && !todayTaskIds.has(task.id)
        ))
        .map((task) => ({
          id: task.id,
          title: task.title,
          timeLabel: task.planDate && task.planDate !== currentDate ? task.planDate : undefined,
          completed: task.status === 'completed',
          sourceTask: task,
        }));
      return [...targets.tasks, ...extras];
    }
    return targets.tasks;
  }, [currentDate, isTasksTab, onlyToday, rawTasks, targets.tasks, todayTaskIds]);

  const pendingTasks = scopeTasks.filter((task) => !task.completed);
  const doneTasks = scopeTasks.filter((task) => task.completed);

  const handleQuickSubmit = async (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || event.repeat) return;
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (quickSubmittingRef.current) return;
    const value = quickValue.trim();
    if (!value) return;

    if (event.shiftKey) {
      if (hasStarted) {
        onToast('计时进行中，请先结束当前专注再切换目标');
        return;
      }
      setQuickValue('');
      setSelection({ type: 'custom', label: value });
      return;
    }

    quickSubmittingRef.current = true;
    setQuickValue('');
    try {
      const nowIso = new Date().toISOString();
      const result = await saveTask({
        id: uuidv4(),
        title: value,
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        planDate: currentDate,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      await refreshTargets();
      if (!hasStartedRef.current) {
        setSelection({ type: 'task', taskId: result.task.id, label: value });
      } else {
        onToast('已添加今日任务');
      }
      void quickInputRef.current?.focus();
    } catch (error) {
      console.error('Quick create focus task failed:', error);
      setQuickValue(value);
      onToast('新建任务失败，请重试');
    } finally {
      quickSubmittingRef.current = false;
    }
  };

  const selectRow = (view: { kind: 'task' | 'habit'; id: string; label: string }) => {
    if (hasStarted) {
      onToast('计时进行中，请先结束当前专注再切换目标');
      return;
    }
    if (view.kind === 'task') {
      setSelection({ type: 'task', taskId: view.id, label: view.label });
    } else {
      setSelection({ type: 'habit', habitId: view.id, label: view.label });
    }
  };

  const renderTaskRow = (task: FocusTaskView) => (
    <FocusTargetRow
      key={task.id}
      task={task}
      selected={isFocusSelectionMatch(selection, { kind: 'task', id: task.id })}
      onSelect={() => selectRow({ kind: 'task', id: task.id, label: task.title })}
      onComplete={() => void actions.completeTask(task)}
      onStartFocus={() => actions.startTaskFocus(task)}
      onOpenDetail={() => actions.openTaskDetail(task)}
    />
  );

  const renderHabitRow = (habit: FocusHabitView) => (
    <FocusTargetRow
      key={habit.id}
      habit={habit}
      selected={isFocusSelectionMatch(selection, { kind: 'habit', id: habit.id })}
      onSelect={() => selectRow({ kind: 'habit', id: habit.id, label: habit.title })}
      onComplete={habit.type === 'boolean' ? () => void actions.toggleBooleanHabit(habit) : undefined}
      onIncrement={habit.type === 'count' ? () => void actions.incrementCountHabit(habit) : undefined}
      onStartFocus={() => actions.startHabitFocus(habit)}
    />
  );

  return (
    <aside
      className="focus-left-rail"
      id="focus-left-rail"
      aria-label="专注目标与近期记录"
      data-testid="focus-left-rail"
      onClick={onRailClick}
    >
      <div className="focus-rail-head">
        <span className="focus-rail-title">
          <img className="board-glyph focus-board-glyph" src={railGlyph} alt="" />
          <span>今日专注</span>
        </span>
        <div className="focus-rail-head__actions">
          <DSGhostButton
            size="sm"
            iconOnly
            icon={<FigmaIcon name="more" size={15} className="i" aria-hidden={true} />}
            className="focus-rail-more"
            id="focus-rail-more-btn"
            data-testid="focus-rail-more"
            aria-label="任务列表选项"
            title="任务列表选项"
            aria-haspopup="menu"
            aria-expanded={menuPopover.open}
            onClick={menuPopover.toggle}
          />
          {showCloseButton ? (
            <DSGhostButton
              size="sm"
              iconOnly
              icon={<FigmaIcon name="close" size={14} className="i" aria-hidden={true} />}
              className="focus-rail-close"
              id="focus-rail-close-btn"
              data-testid="focus-rail-close"
              aria-label="收起左侧栏"
              title="收起左侧栏"
              onClick={onClose}
            />
          ) : null}
        </div>
      </div>

      <div
        popover="auto"
        id="focus-rail-menu"
        className="focus-pop focus-menu-pop"
        role="menu"
        data-testid="focus-rail-menu"
        aria-label="任务列表选项"
        ref={menuPopEl}
        data-open={menuPopover.open || undefined}
      >
        {menuPopover.open ? (
          <>
            <button
              type="button"
              className="focus-menu__item"
              role="menuitem"
              data-rail-action="toggle-done"
              onClick={() => {
                setHideDone((value) => !value);
                menuPopover.hide();
              }}
            >
              <span id="focus-rail-menu-done">{hideDone ? '显示已完成任务' : '隐藏已完成任务'}</span>
            </button>
            <button
              type="button"
              className="focus-menu__item"
              role="menuitem"
              data-rail-action="toggle-scope"
              onClick={() => {
                setOnlyToday((value) => !value);
                menuPopover.hide();
              }}
            >
              <span id="focus-rail-menu-scope">{onlyToday ? '显示全部未完成任务' : '只看今日任务'}</span>
            </button>
          </>
        ) : null}
      </div>

      <div className="focus-quick-input">
        <input
          id="focus-quick-input"
          ref={quickInputRef}
          type="text"
          maxLength={120}
          placeholder="+ 添加任务，Shift+回车自由"
          title="回车新建今日任务，Shift+回车设为自由专注主题"
          autoComplete="off"
          spellCheck={false}
          aria-label="添加今日任务或设置自由专注主题"
          data-testid="focus-quick-input"
          value={quickValue}
          onChange={(event) => setQuickValue(event.target.value)}
          onKeyDown={(event) => void handleQuickSubmit(event)}
        />
      </div>

      <div
        ref={tablistRef}
        className="tm-tablist focus-tablist"
        role="group"
        aria-label="目标来源筛选"
        data-testid="focus-target-tablist"
        data-active-tab={targets.activeTab}
      >
        <span
          className="seg-thumb"
          aria-hidden="true"
          style={tabThumbStyle}
          data-thumb-index={isTasksTab ? 0 : 1}
        />
        <button
          type="button"
          className="tm-tab focus-tablist__tab"
          data-focus-tab="tasks"
          aria-pressed={isTasksTab}
          onClick={() => actions.setActiveTab('tasks')}
        >
          <FigmaIcon name="list-unordered" size={13} className="i" aria-hidden={true} />
          <span>今日任务</span>
        </button>
        <button
          type="button"
          className="tm-tab focus-tablist__tab"
          data-focus-tab="habits"
          aria-pressed={!isTasksTab}
          onClick={() => actions.setActiveTab('habits')}
        >
          <FigmaIcon name="checkmark" size={13} className="i" aria-hidden={true} />
          <span>习惯打卡</span>
        </button>
      </div>

      <div className="focus-target-list scroll-hint-y" id="focus-target-list" data-testid="focus-target-list">
        {isTasksTab ? (
          <>
            {pendingTasks.map(renderTaskRow)}
            {scopeTasks.length === 0 ? (
              <div className="focus-empty-line">今天没有待办任务，输入框回车即可新增。</div>
            ) : null}
            {doneTasks.length > 0 && !hideDone ? (
              <details
                className="focus-done-group"
                data-testid="focus-done-group"
                open={doneOpen}
                onToggle={(event) => setDoneOpen((event.target as HTMLDetailsElement).open)}
              >
                <summary>
                  <FigmaIcon name="chevron-right" size={11} className="i" aria-hidden={true} />
                  <span>已完成 ({doneTasks.length})</span>
                </summary>
                {doneTasks.map(renderTaskRow)}
              </details>
            ) : null}
          </>
        ) : (
          <>
            {targets.habits.map(renderHabitRow)}
            {targets.habits.length === 0 ? (
              <div className="focus-empty-line">今天没有打卡习惯。</div>
            ) : null}
          </>
        )}
      </div>

      <FocusRecentRecords
        records={recentRecords}
        allowManualEntry={allowManualEntry}
        onManualEntry={onManualEntry}
        onOpenRecord={onOpenRecord}
      />
    </aside>
  );
});

FocusLeftRail.displayName = 'FocusLeftRail';
