import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  ANTD_ICON_TO_FIGMA_ICON,
  FIGMA_ICON_REGISTRY,
} from '../../assets/figma-icons/iconRegistry';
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
  getSidebarToggleIconName,
} from './index';

const ANTD_ICON_PACKAGE = ['@ant-design', 'icons'].join('/');
const ANTD_ICON_IMPORT_RE = new RegExp(
  `import\\s+(?:type\\s+)?\\{([^}]*)\\}\\s*from\\s*['"]${ANTD_ICON_PACKAGE.replace('/', '\\/')}['"]`,
  'g',
);

// 渲染进程测试里 node:fs 会被 vite-plugin-electron-renderer 别名接管，所以用 Vite 的 glob 读源码原文
const RAW_SOURCES = import.meta.glob('/src/**/*.{ts,tsx}', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

function collectUsedAntdIconNames(): Set<string> {
  const used = new Set<string>();
  for (const content of Object.values(RAW_SOURCES)) {
    for (const match of content.matchAll(ANTD_ICON_IMPORT_RE)) {
      for (const raw of match[1].split(',')) {
        const name = raw.trim().split(/\s+as\s+/)[0].trim();
        if (name) used.add(name);
      }
    }
  }
  return used;
}

const SEGMENT_OPTIONS = [
  { value: 'day', label: '日', icon: 'calendar-day' as const },
  { value: 'week', label: '周', icon: 'calendar-week-icon' as const },
  { value: 'month', label: '月', icon: 'calendar' as const },
];

function SegmentedHarness({ initial }: { initial: string }) {
  const [value, setValue] = React.useState(initial);
  return (
    <DSSegmented
      value={value}
      onChange={setValue}
      options={SEGMENT_OPTIONS}
      aria-label="视图切换"
    />
  );
}

describe('Figma design system library', () => {
  it('syncs at least 100 clean currentColor icons in FIGMA_ICON_REGISTRY without white background masks', () => {
    const entries = Object.entries(FIGMA_ICON_REGISTRY);
    expect(entries.length).toBeGreaterThanOrEqual(110);
    for (const [, entry] of entries) {
      expect(entry.inner).toContain('currentColor');
      expect(entry.inner).not.toContain('fill="white"');
    }
  });

  it('keeps zero legacy icon-package imports in src and every legacy mapping resolves to a Figma icon', () => {
    const used = collectUsedAntdIconNames();
    expect(used.size).toBe(0);

    for (const [antdName, figmaName] of Object.entries(ANTD_ICON_TO_FIGMA_ICON)) {
      expect(
        FIGMA_ICON_REGISTRY[figmaName as keyof typeof FIGMA_ICON_REGISTRY],
        `${antdName} -> ${figmaName} 缺少图标实现`
      ).toBeDefined();
    }

    expect(FIGMA_ICON_REGISTRY['check-circle'].source).toBe('figma-icon:216-196.svg');
    expect(FIGMA_ICON_REGISTRY['check-circle-filled'].source).toBe('figma-icon:216-197.svg');
    expect(FIGMA_ICON_REGISTRY['close-circle'].source).toBe('figma-icon:374-35.svg');
    expect(FIGMA_ICON_REGISTRY['close-circle-filled'].source).toBe('figma-icon:374-32.svg');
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

  it('maps sidebar toggle icons cleanly between filled (expanded) and hollow (collapsed)', () => {
    expect(getSidebarToggleIconName(true)).toBe('sidebar-left-filled');
    expect(getSidebarToggleIconName(false)).toBe('sidebar-left');
    expect(getSidebarToggleIconName(true, 'left')).toBe('sidebar-left-filled');
    expect(getSidebarToggleIconName(false, 'left')).toBe('sidebar-left');
    expect(getSidebarToggleIconName(true, 'right')).toBe('sidebar-right-filled');
    expect(getSidebarToggleIconName(false, 'right')).toBe('sidebar-right');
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

  it('treats missing checked prop as false so AntD Form.Item can bind directly', () => {
    const onSwitch = vi.fn();
    const onCheck = vi.fn();

    render(
      <div>
        <DSSwitch onChange={onSwitch} aria-label="自动同步" />
        <DSCheckbox onChange={onCheck} label="跟随系统主题" />
      </div>
    );

    const sw = screen.getByRole('switch', { name: '自动同步' });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(sw);
    expect(onSwitch).toHaveBeenCalledWith(true);

    const cb = screen.getByRole('checkbox', { name: '跟随系统主题' });
    expect(cb).not.toBeChecked();
    fireEvent.click(cb);
    expect(onCheck).toHaveBeenCalledWith(true);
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
            { value: 'week', label: '周', icon: 'calendar-week-icon', ariaControls: 'panel-week' },
          ]}
          aria-label="视图切换"
        />
        <DSTag color="green" size="md">已完成</DSTag>
        <DSAvatar variant="text" size="medium" text="AI" />
        <DSTimeDivider start="09:00" end="10:30" data-testid="ds-time-divider" />
        <DSCalendarWeek label="第 49 周" data-testid="ds-calendar-week" />
        <DSFocusIndicator filled label="专注进行中" data-testid="ds-focus-on" aria-label="专注叶子" />
        <DSFocusIndicator filled={false} label="当前未专注" data-testid="ds-focus-off" />
        <DSWeeklySummaryCard title="本周复盘" subtitle="查看周总结" onClick={onWeekly} />
      </div>
    );

    fireEvent.click(screen.getByRole('button', { name: '清空输入内容' }));
    expect(onClear).toHaveBeenCalledTimes(1);

    expect(screen.getByRole('textbox', { name: '备注' })).toHaveClass('lm-ds-textarea-el--lg');

    fireEvent.click(screen.getByRole('tab', { name: '日' }));
    expect(onSeg).toHaveBeenCalledWith('day');
    expect(screen.getByRole('tab', { name: '周' })).toHaveAttribute('aria-controls', 'panel-week');

    expect(screen.getByText('已完成')).toHaveClass('lm-ds-tag--green', 'lm-ds-tag--md');
    expect(screen.getByText('AI')).toHaveClass('lm-ds-avatar--medium');
    expect(screen.getByText('09:00')).toBeInTheDocument();
    expect(screen.getByText('第 49 周')).toBeInTheDocument();
    expect(screen.getByTestId('ds-time-divider')).toHaveTextContent(/09:00/);
    expect(screen.getByTestId('ds-time-divider')).toHaveTextContent(/10:30/);
    expect(screen.getByTestId('ds-calendar-week')).toHaveClass('lm-ds-calendar-week');
    expect(screen.getByTestId('ds-focus-on')).toHaveAttribute('data-filled', 'true');
    expect(screen.getByTestId('ds-focus-off')).toHaveAttribute('data-filled', 'false');
    expect(screen.getByTestId('ds-focus-on')).toHaveTextContent('专注进行中');
    expect(screen.getByTestId('ds-focus-off')).toHaveTextContent('当前未专注');

    fireEvent.click(screen.getByRole('button', { name: /本周复盘/ }));
    expect(onWeekly).toHaveBeenCalledTimes(1);
  });

  it('supports uncontrolled DSInput clearing and onPressEnter', () => {
    const onChange = vi.fn();
    const onClear = vi.fn();
    const onPressEnter = vi.fn();

    render(
      <DSInput
        defaultValue="abc"
        allowClear
        onChange={onChange}
        onClear={onClear}
        onPressEnter={onPressEnter}
        aria-label="搜索"
      />
    );

    const input = screen.getByRole('textbox', { name: '搜索' });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    expect(onPressEnter).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onPressEnter).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '清空输入内容' }));
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: '清空输入内容' })).toBeNull();
  });

  it('supports DSTextarea autoSize with row bounds and hides the resize handle', () => {
    const { container } = render(
      <DSTextarea autoSize={{ minRows: 2, maxRows: 5 }} aria-label="随内容增高" />
    );

    const textarea = screen.getByRole('textbox', { name: '随内容增高' });
    expect(textarea.style.minHeight).toBe('52px');
    expect(textarea.style.maxHeight).toBe('112px');
    expect(textarea.style.resize).toBe('none');
    expect(container.querySelector('.lm-ds-textarea-resize-handle')).toBeNull();
  });

  it('moves Segmented focus with ArrowLeft / ArrowRight / Home / End', () => {
    render(<SegmentedHarness initial="day" />);

    const tablist = screen.getByRole('tablist', { name: '视图切换' });
    const dayTab = screen.getByRole('tab', { name: '日' });
    const weekTab = screen.getByRole('tab', { name: '周' });
    const monthTab = screen.getByRole('tab', { name: '月' });

    expect(dayTab).toHaveAttribute('tabindex', '0');
    expect(weekTab).toHaveAttribute('tabindex', '-1');

    fireEvent.keyDown(tablist, { key: 'ArrowRight' });
    expect(weekTab).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(weekTab);

    fireEvent.keyDown(tablist, { key: 'End' });
    expect(monthTab).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(monthTab);

    fireEvent.keyDown(tablist, { key: 'ArrowRight' });
    expect(dayTab).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(dayTab);

    fireEvent.keyDown(tablist, { key: 'ArrowLeft' });
    expect(monthTab).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(monthTab);

    fireEvent.keyDown(tablist, { key: 'Home' });
    expect(dayTab).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(dayTab);
  });

  it('disables Segmented at container level and blocks clicks plus keyboard navigation', () => {
    const onChange = vi.fn();

    render(
      <DSSegmented
        disabled
        value="day"
        onChange={onChange}
        options={SEGMENT_OPTIONS}
        aria-label="视图切换"
      />
    );

    const tablist = screen.getByRole('tablist', { name: '视图切换' });
    expect(tablist).toHaveAttribute('aria-disabled', 'true');
    expect(tablist).toHaveClass('lm-ds-segmented--disabled');

    fireEvent.click(screen.getByRole('tab', { name: '周' }));
    fireEvent.keyDown(tablist, { key: 'ArrowRight' });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('renders a closable DSTag with an accessible delete button', () => {
    const onClose = vi.fn();

    render(
      <DSTag color="blue" size="md" closable onClose={onClose}>
        可关闭标签
      </DSTag>
    );

    const closeButton = screen.getByRole('button', { name: '删除标签' });
    expect(closeButton).toHaveClass('lm-ds-tag__close');
    fireEvent.click(closeButton);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps DSInput controlled without React warnings when Form resets between undefined and string values', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const { rerender } = render(<DSInput value={undefined} onChange={() => undefined} aria-label="延迟回填输入" />);
    const input = screen.getByRole('textbox', { name: '延迟回填输入' }) as HTMLInputElement;
    expect(input.value).toBe('');

    rerender(<DSInput value="已回填内容" onChange={() => undefined} aria-label="延迟回填输入" />);
    expect(input.value).toBe('已回填内容');

    rerender(<DSInput value={undefined} onChange={() => undefined} aria-label="延迟回填输入" />);
    expect(input.value).toBe('');

    const uncontrolledWarnings = errorSpy.mock.calls.filter((call) =>
      call.some((arg) => String(arg).includes('uncontrolled input to be controlled'))
    );
    expect(uncontrolledWarnings).toEqual([]);
    errorSpy.mockRestore();
  });

  it('HS-8: keeps DSTextarea controlled without React warnings or stale DOM text when value toggles between string and undefined', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const { rerender } = render(
      <DSTextarea value={undefined} onChange={() => undefined} aria-label="延迟回填多行输入" />
    );
    const textarea = screen.getByRole('textbox', { name: '延迟回填多行输入' }) as HTMLTextAreaElement;
    expect(textarea.value).toBe('');

    rerender(<DSTextarea value="睡眠备注内容" onChange={() => undefined} aria-label="延迟回填多行输入" />);
    expect(textarea.value).toBe('睡眠备注内容');

    rerender(<DSTextarea value={undefined} onChange={() => undefined} aria-label="延迟回填多行输入" />);
    expect(textarea.value).toBe('');

    const uncontrolledWarnings = errorSpy.mock.calls.filter((call) =>
      call.some((arg) => {
        const text = String(arg);
        return text.includes('uncontrolled input to be controlled')
          || text.includes('controlled input to be uncontrolled');
      })
    );
    expect(uncontrolledWarnings).toEqual([]);
    errorSpy.mockRestore();

    // Uncontrolled usage with defaultValue remains interactive
    const onChange = vi.fn();
    render(<DSTextarea defaultValue="初始多行" onChange={onChange} aria-label="非受控多行输入" />);
    const uncontrolledTextarea = screen.getByRole('textbox', { name: '非受控多行输入' }) as HTMLTextAreaElement;
    expect(uncontrolledTextarea.value).toBe('初始多行');
    fireEvent.change(uncontrolledTextarea, { target: { value: '更新多行' } });
    expect(uncontrolledTextarea.value).toBe('更新多行');
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('hides clear button on readOnly DSInput, refocuses after clear, handles avatar image fallback, icon widget roles, unknown FigmaIcon, and opaque checkmark', () => {
    const onClear = vi.fn();
    const { container } = render(
      <div>
        <DSInput defaultValue="只读内容" allowClear readOnly aria-label="只读输入" />
        <DSInput defaultValue="可清空" allowClear onClear={onClear} aria-label="可清空输入" />
        <DSAvatar variant="image" src="https://invalid.example/avatar.png" text="LM" data-testid="fallback-avatar" />
        <DSTimeDivider aria-label="时间分隔" data-testid="icon-time-divider" />
        <DSCalendarWeek aria-label="周历图标" data-testid="icon-calendar-week" />
        <FigmaIcon name={'non-existent-icon' as never} />
      </div>
    );

    expect(screen.getAllByRole('button', { name: '清空输入内容' })).toHaveLength(1);
    const clearableInput = screen.getByRole('textbox', { name: '可清空输入' });
    fireEvent.click(screen.getByRole('button', { name: '清空输入内容' }));
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(clearableInput);

    const avatar = screen.getByTestId('fallback-avatar');
    const img = avatar.querySelector('img');
    expect(img).not.toBeNull();
    fireEvent.error(img!);
    expect(avatar).toHaveTextContent('LM');

    expect(screen.getByTestId('icon-time-divider')).toHaveAttribute('role', 'img');
    expect(screen.getByTestId('icon-calendar-week')).toHaveAttribute('role', 'img');
    expect(container.querySelector('[data-figma-icon="non-existent-icon"]')).toBeNull();
    expect(FIGMA_ICON_REGISTRY.checkmark.inner).not.toContain('fill-opacity="0.7"');
  });

  it('T13-11: sets overflow: visible on .lm-ds-icon and .lm-ds-icon svg so 3px-half-stroke arc icons are not clipped', () => {
    const css = RAW_SOURCES['/src/components/design-system/design-system.css']
      ?? (
        process as unknown as {
          getBuiltinModule: (moduleName: 'fs') => {
            readFileSync: (path: string, encoding: 'utf8') => string;
          };
        }
      ).getBuiltinModule('fs').readFileSync('src/components/design-system/design-system.css', 'utf8');

    expect(css).toMatch(/\.lm-ds-icon\s*\{[^}]*overflow:\s*visible\s*;/);
    expect(css).toMatch(/\.lm-ds-icon\s+svg\s*\{[^}]*overflow:\s*visible\s*;/);
  });

  it('AUD-017: renders FigmaIcon name="image" without empty <clipPath> or dangling url(#...) and passes verify-icon-clipping.mjs', async () => {
    const { container } = render(<FigmaIcon name="image" />);
    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg?.querySelector('clipPath')).toBeNull();
    expect(svg?.innerHTML ?? '').not.toMatch(/url\(#/i);
    expect(svg?.querySelectorAll('path, circle, rect, polygon, polyline, line, ellipse').length ?? 0).toBeGreaterThan(0);

    const cpSpecifier = ['node', 'child_process'].join(':');
    const { execFileSync } = await import(/* @vite-ignore */ cpSpecifier);
    const out = execFileSync('node', ['scripts/verify-icon-clipping.mjs'], { encoding: 'utf8' });
    expect(out).toContain('Icon clipping verification passed');
  });

  it('DSSegmented advances from focused tab when value is undefined or disabled, and ignores modifier combos and IME composition', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <DSSegmented
        value={undefined}
        onChange={onChange}
        options={[
          { value: 'a', label: '项 A' },
          { value: 'b', label: '项 B', disabled: true },
          { value: 'c', label: '项 C' },
        ]}
        aria-label="未选定切换"
      />,
    );

    const tablist = screen.getByRole('tablist', { name: '未选定切换' });
    const tabA = screen.getByRole('tab', { name: '项 A' });
    const tabC = screen.getByRole('tab', { name: '项 C' });

    tabA.focus();
    fireEvent.keyDown(tablist, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(tabC);
    expect(onChange).toHaveBeenLastCalledWith('c');

    // Modifier combos and IME composition must not hijack navigation
    onChange.mockClear();
    fireEvent.keyDown(tablist, { key: 'ArrowLeft', altKey: true });
    fireEvent.keyDown(tablist, { key: 'Home', ctrlKey: true });
    fireEvent.keyDown(tablist, { key: 'ArrowLeft', isComposing: true });
    fireEvent.keyDown(tablist, { key: 'ArrowLeft', keyCode: 229 });
    expect(onChange).not.toHaveBeenCalled();

    // When value matches a disabled option, ArrowRight from focused tab A must advance to tab C
    rerender(
      <DSSegmented
        value="b"
        onChange={onChange}
        options={[
          { value: 'a', label: '项 A' },
          { value: 'b', label: '项 B', disabled: true },
          { value: 'c', label: '项 C' },
        ]}
        aria-label="未选定切换"
      />,
    );
    tabA.focus();
    fireEvent.keyDown(tablist, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(tabC);
    expect(onChange).toHaveBeenCalledWith('c');
  });

  it('reflects Form aria-invalid into DSInput/DSTextarea error styling, enforces high-contrast focus/scene tokens, and removes 0.7 opacity from 10 single-tone Figma icons', () => {
    const { container } = render(
      <div>
        <DSInput aria-label="表单错误输入" aria-invalid="true" />
        <DSInput aria-label="显式警告输入" status="warning" aria-invalid="true" />
        <DSTextarea aria-label="表单错误多行" aria-invalid={true} />
      </div>,
    );

    const errInput = screen.getByRole('textbox', { name: '表单错误输入' });
    expect(errInput).toHaveAttribute('aria-invalid', 'true');
    expect(errInput.closest('.lm-ds-input-wrap')).toHaveClass('lm-ds-input-wrap--error');

    const warnInput = screen.getByRole('textbox', { name: '显式警告输入' });
    expect(warnInput.closest('.lm-ds-input-wrap')).toHaveClass('lm-ds-input-wrap--warning');

    const errTextarea = screen.getByRole('textbox', { name: '表单错误多行' });
    expect(errTextarea).toHaveAttribute('aria-invalid', 'true');
    expect(errTextarea.closest('.lm-ds-textarea-wrap')).toHaveClass('lm-ds-textarea-wrap--error');

    const readLocalFile = (relPath: string): string => (
      RAW_SOURCES[`/${relPath}`]
      ?? (
        process as unknown as {
          getBuiltinModule: (moduleName: 'fs') => {
            readFileSync: (path: string, encoding: 'utf8') => string;
          };
        }
      ).getBuiltinModule('fs').readFileSync(relPath, 'utf8')
    );

    const dsCss = readLocalFile('src/components/design-system/design-system.css');
    expect(dsCss).toContain('.ant-form-item-has-error .lm-ds-input-wrap');
    expect(dsCss).toContain('.ant-form-item-has-error .lm-ds-textarea-wrap');
    expect(dsCss).toMatch(/\.lm-ds-segmented-item:focus-visible\s*\{[^}]*outline-offset:\s*-2px/);
    expect(dsCss).toContain('outline: 2px solid var(--lm-ds-theme-on-bg, #1A5C36);');

    const figmaTokens = readLocalFile('src/styles/figma-tokens.css');
    expect(figmaTokens).toContain('--lm-ds-warning-base-active: #C87308;');
    expect(figmaTokens).toContain('--lm-task-scene-life: #1E6B3F;');
    expect(figmaTokens).toContain('--lm-task-scene-club: #A64D00;');
    expect(figmaTokens).toContain('--lm-task-scene-finance: #854D0E;');
    expect(figmaTokens).toContain('--lm-ds-theme-border-active: var(--lm-paper-accent-strong);');

    const singleToneIcons = [
      'chevron-down',
      'success',
      'sparkle',
      'calendar',
      'clock',
      'timer',
      'repeat',
      'utensils',
      'calendar-week-illustration',
      'weekly-summary-illustration',
    ] as const;
    for (const iconName of singleToneIcons) {
      expect(FIGMA_ICON_REGISTRY[iconName].inner).not.toContain('fill-opacity="0.7"');
    }
    expect(container).toBeTruthy();
  });
});
