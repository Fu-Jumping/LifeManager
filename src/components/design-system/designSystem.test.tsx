import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FIGMA_ICON_REGISTRY } from '../../assets/figma-icons/iconRegistry';
import {
  DSAvatar,
  DSButton,
  DSCalendarWeek,
  DSCheckbox,
  DSCheckmark,
  DSFocusIndicator,
  DSGhostButton,
  DSInput,
  DSSegmented,
  DSSwitch,
  DSTag,
  DSTextarea,
  DSTimeDivider,
  DSTodoCheck,
  DSWeeklySummaryCard,
  FigmaIcon,
} from './index';

describe('Figma design system library', () => {
  it('syncs at least 100 clean currentColor icons in FIGMA_ICON_REGISTRY without white background masks', () => {
    const entries = Object.entries(FIGMA_ICON_REGISTRY);
    expect(entries.length).toBeGreaterThanOrEqual(110);
    for (const [, entry] of entries) {
      expect(entry.inner).toContain('currentColor');
      expect(entry.inner).not.toContain('fill="white"');
    }
  });

  it('renders FigmaIcon from synced SVG registry without white background masks', () => {
    const { container } = render(
      <div>
        <FigmaIcon name="plus" aria-label="新增" />
        <FigmaIcon name="sidebar-left" aria-label="侧栏" />
        <FigmaIcon name="sun" aria-label="日间" />
        <FigmaIcon name="send" aria-label="发送" />
      </div>
    );

    const svgs = container.querySelectorAll('svg');
    expect(svgs).toHaveLength(4);
    for (const svg of svgs) {
      expect(svg.innerHTML).not.toContain('fill="white"');
      expect(svg.innerHTML).toContain('currentColor');
    }
    expect(screen.getByRole('img', { name: '新增' })).toBeInTheDocument();
  });

  it('renders Button and GhostButton variants with expected classes and click handling', () => {
    const onSave = vi.fn();
    const onGhost = vi.fn();
    render(
      <div>
        <DSButton size="md" shape="square" intent="themed" mode="primary" icon="plus" onClick={onSave}>
          新建任务
        </DSButton>
        <DSButton size="lg" shape="rounded" intent="danger" mode="outlined" icon="trash" iconOnly aria-label="删除" />
        <DSGhostButton size="sm" intent="themed" icon="edit" onClick={onGhost}>
          编辑
        </DSGhostButton>
      </div>
    );

    const primary = screen.getByRole('button', { name: '新建任务' });
    expect(primary).toHaveClass('lm-ds-btn', 'lm-ds-btn--md', 'lm-ds-btn--themed', 'lm-ds-btn--primary');
    fireEvent.click(primary);
    expect(onSave).toHaveBeenCalledTimes(1);

    const iconOnly = screen.getByRole('button', { name: '删除' });
    expect(iconOnly).toHaveClass('lm-ds-btn--lg', 'lm-ds-btn--rounded', 'lm-ds-btn--icon-only');

    const ghost = screen.getByRole('button', { name: '编辑' });
    expect(ghost).toHaveClass('lm-ds-ghost-btn', 'lm-ds-ghost-btn--sm', 'lm-ds-ghost-btn--themed');
    fireEvent.click(ghost);
    expect(onGhost).toHaveBeenCalledTimes(1);
  });

  it('supports Switch, Checkbox + Checkmark, and TodoCheck interactions', () => {
    const onSwitch = vi.fn();
    const onCheck = vi.fn();
    const onTodo = vi.fn();

    render(
      <div>
        <DSSwitch checked={false} onChange={onSwitch} aria-label="随时间流转" />
        <DSCheckbox checked onChange={onCheck} label="显示周总结" />
        <DSCheckmark checked />
        <DSTodoCheck finished={false} size="md" onToggle={onTodo} aria-label="完成待办" />
      </div>
    );

    const sw = screen.getByRole('switch', { name: '随时间流转' });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(sw);
    expect(onSwitch).toHaveBeenCalledWith(true);

    const cb = screen.getByRole('checkbox', { name: '显示周总结' });
    expect(cb).toBeChecked();
    fireEvent.click(cb);
    expect(onCheck).toHaveBeenCalledWith(false);

    const todo = screen.getByRole('checkbox', { name: '完成待办' });
    expect(todo).toHaveClass('lm-ds-todocheck--md');
    fireEvent.click(todo);
    expect(onTodo).toHaveBeenCalledTimes(1);
  });

  it('supports Input ClearAll, Textarea ResizeHandle, Segmented, Tag, Avatar, and Home widgets', () => {
    const onClear = vi.fn();
    const onSeg = vi.fn();
    const onWeekly = vi.fn();

    render(
      <div>
        <DSInput value="hello" onChange={() => undefined} allowClear onClear={onClear} aria-label="搜索" />
        <DSTextarea size="lg" status="warning" resizable aria-label="备注" />
        <DSSegmented
          value="week"
          onChange={onSeg}
          options={[
            { value: 'day', label: '日', icon: 'calendar-day' },
            { value: 'week', label: '周', icon: 'calendar-week-icon' },
          ]}
          aria-label="视图切换"
        />
        <DSTag color="green" size="md">已完成</DSTag>
        <DSAvatar variant="text" size="medium" text="AI" />
        <DSTimeDivider start="09:00" end="10:30" />
        <DSCalendarWeek label="第 49 周" />
        <DSFocusIndicator filled aria-label="专注叶子" />
        <DSWeeklySummaryCard title="本周复盘" subtitle="查看周总结" onClick={onWeekly} />
      </div>
    );

    fireEvent.click(screen.getByRole('button', { name: '清空输入内容' }));
    expect(onClear).toHaveBeenCalledTimes(1);

    expect(screen.getByRole('textbox', { name: '备注' })).toHaveClass('lm-ds-textarea-el--lg');

    fireEvent.click(screen.getByRole('tab', { name: '日' }));
    expect(onSeg).toHaveBeenCalledWith('day');

    expect(screen.getByText('已完成')).toHaveClass('lm-ds-tag--green', 'lm-ds-tag--md');
    expect(screen.getByText('AI')).toHaveClass('lm-ds-avatar--medium');
    expect(screen.getByText('09:00')).toBeInTheDocument();
    expect(screen.getByText('第 49 周')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /本周复盘/ }));
    expect(onWeekly).toHaveBeenCalledTimes(1);
  });
});
