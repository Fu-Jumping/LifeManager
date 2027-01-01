import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import dayjs from 'dayjs';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import HealthRecordScene from './components/HealthRecordScene';

vi.mock('../../services/db', () => ({
  getDB: vi.fn(async () => ({
    dietRecords: [],
    sleepRecords: [],
    waterRecords: [],
    settings: { diet: { dailyWaterGoal: 2000 } },
  })),
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  updateDB: vi.fn(async () => ({})),
  prewarmDB: vi.fn(async () => ({})),
  replaceAllData: vi.fn(async () => ({})),
}));

const readWorkspaceText = (filePath: string): string => {
  const nodeProcess = process as NodeJS.Process & {
    getBuiltinModule?: (name: 'fs') => typeof import('node:fs');
  };
  return nodeProcess.getBuiltinModule?.('fs').readFileSync(filePath, 'utf8') ?? '';
};

const healthRecordSceneCss = readWorkspaceText('src/pages/HealthRecord/HealthRecordScene.css');
const healthPrototypeCss = readWorkspaceText('src/pages/HealthRecord/health-prototype.css');
const healthRecordSceneSource = readWorkspaceText('src/pages/HealthRecord/components/HealthRecordScene.tsx');
const sharedPrototypeCss = readWorkspaceText('src/styles/paper-prototype-shared.css');

if (!(globalThis as { ResizeObserver?: unknown }).ResizeObserver) {
  (globalThis as unknown as {
    ResizeObserver: new () => { observe: () => void; unobserve: () => void; disconnect: () => void };
  }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation((query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

const renderScene = (
  overrides: Partial<ComponentProps<typeof HealthRecordScene>> = {},
) => {
  const props: ComponentProps<typeof HealthRecordScene> = {
    activeSection: 'sleep',
    selectedDate: dayjs('2026-05-10'),
    selectedDateText: '2026-05-10',
    isToday: false,
    onSectionChange: vi.fn(),
    onTodayClick: vi.fn(),
    onSelectedDateChange: vi.fn(),
    children: <div data-testid="health-scene-child">child</div>,
    ...overrides,
  };

  const view = render(<HealthRecordScene {...props} />);
  return { ...view, props };
};

describe('HealthRecordScene（原型三段壳合同）', () => {
  it('renders the prototype health-shell three-band structure without hero copy or greenhouse assets', () => {
    const { container } = renderScene();

    const scene = screen.getByTestId('health-record-figma-scene');
    expect(scene).toHaveClass('health-shell');
    expect(scene).toHaveClass('health-record-figma-scene--sleep');
    expect(scene).toHaveAttribute('data-active-section', 'sleep');
    expect(scene).toHaveAttribute('data-background-source', 'paper');
    expect(scene).toHaveAttribute('data-surface', 'paper-workbench');
    expect(scene).toHaveAttribute('data-layout', 'workbench');
    expect(scene).not.toHaveAttribute('data-background-asset');
    expect(scene).not.toHaveAttribute('data-health-surface-asset');

    // 顶栏 → 工作台（左栏 + 主舞台）三段结构
    expect(screen.getByTestId('health-topbar')).toBeInTheDocument();
    expect(screen.getByTestId('health-workbench')).toBeInTheDocument();
    expect(screen.getByTestId('health-side')).toBeInTheDocument();
    const stage = screen.getByTestId('health-body');
    expect(stage).toHaveClass('health-stage');
    expect(stage).toContainElement(screen.getByTestId('health-scene-child'));

    // hero 大标题与副标题按原型退役（铁律 9）
    expect(container.querySelector('h1')).toBeNull();
    expect(screen.queryByTestId('health-record-hero')).not.toBeInTheDocument();

    // App 合同保留：SR 锚点
    expect(screen.getByTestId('health-record-restore-selected-date')).toHaveTextContent('2026-05-10');
    expect(screen.getByTestId('health-record-active-section')).toHaveTextContent('sleep');

    // 不挂拖窗（公共约定 §3.3）
    expect(healthRecordSceneSource).not.toContain('-webkit-app-region');

    // 样式来源与负向守卫
    expect(healthPrototypeCss).toContain('Extracted 1:1 from docs/design/2026-11-29-decarding-prototype.html');
    expect(healthPrototypeCss).toContain('.health-rail');
    expect(healthPrototypeCss).toContain('--h-bg: var(--lm-paper-surface)');
    expect(sharedPrototypeCss).toContain('.wb-topbar {');
    expect(sharedPrototypeCss).toContain('.tm-tab {');
    expect(sharedPrototypeCss).toMatch(/\.tm-tablist \.tm-tab\s*\{[\s\S]*?\bborder:\s*0;/);
    expect(healthRecordSceneCss).toContain('font-family: var(--lm-paper-font)');
    expect(healthPrototypeCss).toContain('box-sizing: border-box;');
    expect(healthPrototypeCss).toContain('var(--lm-paper-accent-hover)');
    expect(healthPrototypeCss).toContain('@container health-stage (inline-size < 860px)');
    // T11-14 / NHS-06：底部留白避让 AI 悬浮球、14 天窄屏隔列展示日期、移除失效 .tl-feel 网格规则
    expect(healthPrototypeCss).toContain('padding: 18px 26px 96px;');
    expect(healthPrototypeCss).toMatch(/\.water-intake-scroll\s*\{[^}]*max-block-size:\s*108px;[^}]*padding-inline-end:\s*10px;/);
    expect(healthRecordSceneCss).toMatch(/\.sleep-record-paper-scroll\s*\{[^}]*padding-inline-end:\s*10px;/);
    expect(healthPrototypeCss).toContain('.chart-body.is-dense .chart-col:nth-child(odd) .chart-x b');
    expect(healthPrototypeCss).not.toMatch(/\.tl-feel\s*\{\s*grid-column:\s*3;/);
    expect(healthPrototypeCss).not.toContain('figma-greenhouse');
    expect(healthPrototypeCss).not.toContain('backdrop-filter: blur');
    expect(container.innerHTML).not.toContain('.figma');
    expect(screen.getByTestId('health-side')).not.toHaveClass('scroll-hint-y');
    expect(screen.getByTestId('health-csv-btn')).toHaveAttribute('aria-label', '导入 CSV');
  });

  it('routes the prototype topbar tabs and keeps aria-pressed in sync', () => {
    const onSectionChange = vi.fn();

    renderScene({
      activeSection: 'diet',
      onSectionChange,
    });

    const tablist = screen.getByRole('group', { name: '健康记录类型' });
    expect(tablist).toHaveAttribute('data-testid', 'health-section-tabs');
    const thumb = tablist.querySelector('.seg-thumb');
    expect(thumb).not.toBeNull();
    expect(thumb).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByTestId('health-tab-diet')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('health-tab-sleep')).toHaveAttribute('aria-pressed', 'false');
    expect(tablist).toHaveTextContent('饮食与饮水');
    expect(tablist).toHaveTextContent('睡眠作息');

    fireEvent.click(screen.getByTestId('health-tab-sleep'));
    expect(onSectionChange).toHaveBeenCalledWith('sleep');
  });

  it('shows the CSV button only in the sleep section and drives the day navigation', () => {
    const onMove = vi.fn();
    const onToday = vi.fn();
    const onPick = vi.fn();

    const firstView = renderScene({
      activeSection: 'sleep',
      isToday: false,
      onTodayClick: onToday,
      onSelectedDateChange: onPick,
    });

    const csvButton = screen.getByTestId('health-csv-btn');
    expect(csvButton).not.toHaveAttribute('hidden');

    // 前后翻日按钮
    fireEvent.click(screen.getByTestId('health-prev-day-btn'));
    fireEvent.click(screen.getByTestId('health-next-day-btn'));
    expect(onPick).toHaveBeenCalledTimes(2);

    // 非今天显示「回到今天」
    const backToday = screen.getByTestId('health-back-today-btn');
    expect(backToday).not.toHaveAttribute('hidden');
    fireEvent.click(backToday);
    expect(onToday).toHaveBeenCalledTimes(1);

    // 日期标签显示 MM/DD · 周几（非今天）
    expect(screen.getByTestId('health-date-text')).toHaveTextContent('05/10');
    expect(screen.getByTestId('health-date-text')).toHaveTextContent('周日');

    // 日期标签点击 = 回到今天（原型语义）
    fireEvent.click(screen.getByTestId('health-today-btn'));
    expect(onToday).toHaveBeenCalledTimes(2);

    // DatePicker 图标钮保留任意日跳
    expect(screen.getByTestId('health-date-picker-button')).toBeInTheDocument();

    // 切到饮食板块后 CSV 按钮隐藏
    firstView.unmount();
    renderScene({
      activeSection: 'diet',
      isToday: true,
    });
    expect(screen.getByTestId('health-csv-btn')).toHaveAttribute('hidden');
    expect(screen.getByTestId('health-back-today-btn')).toHaveAttribute('hidden');
    // 日期标签按真实「今天」计算（场景内部取当天日期；固定测试日期显示为 MM/DD · 周几）
    expect(screen.getByTestId('health-date-text')).toHaveTextContent('05/10');
    expect(onMove).not.toHaveBeenCalled();
  });

  it('toggles the recent-record rail and keeps its hidden state in sync', () => {
    renderScene();

    const toggle = screen.getByTestId('health-toggle-left-btn');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle.querySelector('svg')).toHaveAttribute('data-figma-icon', 'sidebar-left-filled');
    expect(screen.getByTestId('health-side')).not.toHaveAttribute('hidden');

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle.querySelector('svg')).toHaveAttribute('data-figma-icon', 'sidebar-left');
    expect(screen.getByTestId('health-side')).toHaveAttribute('hidden');

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle.querySelector('svg')).toHaveAttribute('data-figma-icon', 'sidebar-left-filled');
    expect(screen.getByTestId('health-side')).not.toHaveAttribute('hidden');
  });

  it('moves the selected date with arrow keys and exempts focused inputs', () => {
    const onSelectedDateChange = vi.fn();

    const { container } = renderScene({ onSelectedDateChange });

    fireEvent.keyDown(document.body, { key: 'ArrowUp' });
    expect(onSelectedDateChange).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(document.body, { key: 'ArrowDown' });
    expect(onSelectedDateChange).toHaveBeenCalledTimes(2);

    // 输入控件聚焦时豁免（原型 JS 33232-33247 守卫）
    const input = document.createElement('input');
    container.appendChild(input);
    input.focus();
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(onSelectedDateChange).toHaveBeenCalledTimes(2);

    // 组合键豁免
    fireEvent.keyDown(document.body, { key: 'ArrowUp', ctrlKey: true });
    expect(onSelectedDateChange).toHaveBeenCalledTimes(2);

    // interactive ARIA controls & open floating layers 豁免
    const slider = document.createElement('div');
    slider.setAttribute('role', 'slider');
    slider.tabIndex = 0;
    container.appendChild(slider);
    slider.focus();
    fireEvent.keyDown(slider, { key: 'ArrowUp' });
    expect(onSelectedDateChange).toHaveBeenCalledTimes(2);

    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    container.appendChild(dialog);
    fireEvent.keyDown(document.body, { key: 'ArrowDown' });
    expect(onSelectedDateChange).toHaveBeenCalledTimes(2);
    dialog.remove();

    // T11-15: 睡眠滑块拖拽进行中，即使事件落在 document.body 上也豁免 ArrowUp / ArrowDown 翻日
    const activeDragTrack = document.createElement('div');
    activeDragTrack.setAttribute('data-sleep-dragging', 'true');
    container.appendChild(activeDragTrack);
    fireEvent.keyDown(document.body, { key: 'ArrowUp' });
    fireEvent.keyDown(document.body, { key: 'ArrowDown' });
    expect(onSelectedDateChange).toHaveBeenCalledTimes(2);
    activeDragTrack.remove();
  });

  it('toggles the date-picker cleanly without reopening on second click and sets tabIndex=-1 on hidden anchor', () => {
    renderScene();

    const anchorInput = document.querySelector('.health-date-picker-anchor input') as HTMLInputElement | null;
    expect(anchorInput).not.toBeNull();
    expect(anchorInput).toHaveAttribute('tabindex', '-1');

    const pickerBtn = screen.getByTestId('health-date-picker-button');
    expect(pickerBtn).toHaveAttribute('aria-expanded', 'false');

    fireEvent.mouseDown(pickerBtn);
    fireEvent.click(pickerBtn);
    expect(pickerBtn).toHaveAttribute('aria-expanded', 'true');

    fireEvent.mouseDown(pickerBtn);
    fireEvent.click(pickerBtn);
    expect(pickerBtn).toHaveAttribute('aria-expanded', 'false');
  });

  it('FHS-08..12: uses responsive modal width, container queries in modal grids, and wide-to-narrow container cascade', () => {
    const sleepModalSource = readWorkspaceText('src/components/Sleep/SleepRecordModal.tsx');
    expect(sleepModalSource).toContain('width="min(760px, calc(100vw - 32px))"');
    expect(healthRecordSceneCss).toContain('container: sleep-csv-mapping / inline-size;');
    expect(healthRecordSceneCss).toContain('container: sleep-record-modal / inline-size;');
    expect(healthRecordSceneCss).not.toContain('@media (max-width: 720px)');
    expect(healthRecordSceneCss).not.toContain('@media (max-width: 640px)');

    const idx1100 = healthPrototypeCss.indexOf('@container health-stage (inline-size < 1100px)');
    const idx1040 = healthPrototypeCss.indexOf('@container health-stage (inline-size < 1040px)');
    const idx860 = healthPrototypeCss.indexOf('@container health-stage (inline-size < 860px)');
    const idx720 = healthPrototypeCss.indexOf('@container health-stage (inline-size < 720px)');
    const idx640 = healthPrototypeCss.indexOf('@container health-stage (inline-size < 640px)');
    const idx560 = healthPrototypeCss.indexOf('@container health-stage (inline-size < 560px)');
    expect(idx1100).toBeGreaterThan(-1);
    expect(idx1100).toBeLessThan(idx1040);
    expect(idx1040).toBeLessThan(idx860);
    expect(idx860).toBeLessThan(idx720);
    expect(idx720).toBeLessThan(idx640);
    expect(idx640).toBeLessThan(idx560);

    const block720 = healthPrototypeCss.slice(idx720, idx640);
    expect(block720).toMatch(/\.tl-rail\s*\{[^}]*grid-column:\s*2;[^}]*grid-row:\s*1 \/ -1;/);
    expect(block720).toContain('.health-csv-btn__text');
    expect(block720).toContain('.chart-body.is-dense .chart-col:nth-child(odd) .chart-x b');
    expect(block720).toContain('gap: 3px;');

    const block640 = healthPrototypeCss.slice(idx640, idx560);
    expect(block640).toContain('.health-rail__range');
    expect(block640).toContain('flex: 1 0 100%;');
  });
});
