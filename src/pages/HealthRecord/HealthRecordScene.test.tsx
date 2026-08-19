import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import dayjs from 'dayjs';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import HealthRecordScene from './components/HealthRecordScene';

const readWorkspaceText = (filePath: string): string => {
  const nodeProcess = process as NodeJS.Process & {
    getBuiltinModule?: (name: 'fs') => typeof import('node:fs');
  };
  return nodeProcess.getBuiltinModule?.('fs').readFileSync(filePath, 'utf8') ?? '';
};

const healthRecordSceneCss = readWorkspaceText('src/pages/HealthRecord/HealthRecordScene.css');

if (!(globalThis as { ResizeObserver?: unknown }).ResizeObserver) {
  (globalThis as {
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
    sectionIntro: '围绕昨夜主睡眠与午睡补记，持续观察作息规律和恢复感。',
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

describe('HealthRecordScene', () => {
  it('renders the sleep shared greenhouse background contract and health surface assets', () => {
    const { container } = renderScene();

    const scene = screen.getByTestId('health-record-figma-scene');
    expect(scene).toHaveClass('health-record-figma-scene--sleep');
    expect(scene).toHaveAttribute('data-active-section', 'sleep');
    expect(scene).toHaveAttribute('data-background-source', 'app-shared-greenhouse');
    expect(scene).toHaveAttribute('data-background-asset', 'daily-summary-garden/garden-ground.png');
    expect(scene).toHaveAttribute('data-health-surface-asset', 'ms1yl0nr-ptpmzuj.png');
    expect(scene).toHaveAttribute('data-generated-ui-assets', 'health-material-pilot');
    expect((scene as HTMLElement).style.getPropertyValue('--generated-health-glass-texture')).toContain(
      'texture-health-glass-condensation-soft',
    );
    expect((scene as HTMLElement).style.getPropertyValue('--generated-health-paper-texture')).toContain(
      'texture-health-paper-fiber-warm',
    );
    expect(screen.getByTestId('health-record-hero-plant')).toHaveAttribute(
      'data-asset-name',
      'ms1yl0o3-tywttd3.png',
    );
    expect(screen.getByTestId('health-record-stage')).toContainElement(
      screen.getByTestId('health-scene-child'),
    );
    expect(screen.getByTestId('health-record-stage').closest('.health-record-figma-scene__workspace')).toHaveAttribute(
      'data-workspace-surface',
      'transparent-layout',
    );
    expect(screen.queryByTestId('health-record-ai-chat-entry')).not.toBeInTheDocument();
    expect(screen.getByTestId('health-record-section-switch-thumb')).toBeInTheDocument();
    expect(screen.getByRole('tablist', { name: '健康记录子界面' })).toHaveAttribute(
      'data-active-section',
      'sleep',
    );
    expect(screen.getByRole('tablist', { name: '健康记录子界面' })).toHaveAttribute(
      'data-visual-style',
      'statistics-greenhouse',
    );
    expect(healthRecordSceneCss).toContain('--generated-health-glass-texture-size');
    expect(healthRecordSceneCss).toContain('--generated-health-paper-texture-size');
    expect(healthRecordSceneCss).toContain('--health-record-glass-texture-opacity: 0.08');
    expect(healthRecordSceneCss).toContain('--health-record-paper-texture-opacity: 0.06');
    expect(healthRecordSceneCss).toContain('.health-record-glass-panel::before');
    expect(healthRecordSceneCss).toContain('.health-sleep-main-card--empty::before');
    expect(healthRecordSceneCss).toContain('.health-diet-side-column .water-tracker-card.ant-card::before');
    expect(healthRecordSceneCss).toContain(
      'background-size: var(--generated-health-glass-texture-size)',
    );
    expect(healthRecordSceneCss).toContain(
      'background-size: var(--generated-health-paper-texture-size)',
    );
    const glassPanelBlock = healthRecordSceneCss.match(
      /\.health-record-glass-panel\s*\{([\s\S]*?)\n\}/u,
    )?.[1] ?? '';
    expect(glassPanelBlock).not.toContain('var(--generated-health-glass-texture, none),');
    expect(container.innerHTML).not.toContain('.figma');
  });

  it('renders the diet local surface asset and routes scene controls', () => {
    const onSectionChange = vi.fn();
    const onTodayClick = vi.fn();

    renderScene({
      activeSection: 'diet',
      sectionIntro: '延续原有饮食与饮水工作流，保持低阻力连续记录。',
      onSectionChange,
      onTodayClick,
    });

    const scene = screen.getByTestId('health-record-figma-scene');
    expect(scene).toHaveClass('health-record-figma-scene--diet');
    expect(scene).toHaveAttribute('data-background-source', 'app-shared-greenhouse');
    expect(scene).toHaveAttribute('data-background-asset', 'daily-summary-garden/garden-ground.png');
    expect(scene).toHaveAttribute('data-health-surface-asset', 'ms1ylwks-ra8lxwo.png');
    expect(screen.getByTestId('health-record-hero-plant')).toHaveAttribute(
      'data-asset-name',
      'ms1ylwl2-f3o1s2c.png',
    );
    expect(screen.queryByTestId('health-record-ai-chat-entry')).not.toBeInTheDocument();
    expect(screen.getByTestId('health-record-section-switch-thumb')).toBeInTheDocument();
    expect(screen.getByRole('tablist', { name: '健康记录子界面' })).toHaveAttribute(
      'data-active-section',
      'diet',
    );
    expect(screen.getByRole('tablist', { name: '健康记录子界面' })).toHaveAttribute(
      'data-visual-style',
      'statistics-greenhouse',
    );

    fireEvent.click(screen.getByRole('tab', { name: '睡眠' }));
    fireEvent.click(screen.getByRole('button', { name: /今天/ }));

    expect(onSectionChange).toHaveBeenCalledWith('sleep');
    expect(onTodayClick).toHaveBeenCalledTimes(1);
  });
});
