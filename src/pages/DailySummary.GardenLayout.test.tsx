import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import { render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import DailySummary from './DailySummary';
import dailySummarySource from './DailySummary.tsx?raw';
import gardenSceneSource from './daily-summary/DailySummaryGardenScene.tsx?raw';
import { ThemeContext } from '../context/ThemeContext';
import { getDB, updateDB } from '../services/db';

const GARDEN_TONE_ATTRIBUTE = ['data', 'garden', 'tone'].join('-');
const GARDEN_TONE_RESOLVER = ['resolveDailySummaryGarden', 'Tone'].join('');
const nodeFs = (
  process as unknown as {
    getBuiltinModule: (moduleName: 'fs') => {
      readFileSync: (path: string, encoding: 'utf8') => string;
    };
  }
).getBuiltinModule('fs');
const gardenSceneCss = nodeFs.readFileSync('src/pages/daily-summary/DailySummaryGardenScene.css', 'utf8');

const getCssBlock = (cssText: string, selectorPattern: RegExp) => {
  const match = cssText.match(selectorPattern);
  expect(match).not.toBeNull();
  return match?.[1] ?? '';
};

const getCssBlocks = (cssText: string, selectorPattern: RegExp) => {
  const flags = selectorPattern.flags.includes('g') ? selectorPattern.flags : `${selectorPattern.flags}g`;
  return Array.from(cssText.matchAll(new RegExp(selectorPattern.source, flags)), (match) => match?.[1] ?? '');
};

const getCssBlockContaining = (cssText: string, selectorPattern: RegExp, expectedText: string) => {
  const blocks = getCssBlocks(cssText, selectorPattern);
  const block = blocks.find((candidate) => candidate.includes(expectedText));
  expect(block).toBeDefined();
  return block ?? '';
};

const getCssSection = (cssText: string, startText: string, endText: string) => {
  const startIndex = cssText.indexOf(startText);
  expect(startIndex).toBeGreaterThanOrEqual(0);

  const endIndex = cssText.indexOf(endText, startIndex + startText.length);
  expect(endIndex).toBeGreaterThan(startIndex);

  return cssText.slice(startIndex, endIndex);
};

vi.mock('../services/db', () => ({
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  getDB: vi.fn(),
  updateDB: vi.fn(),
}));

vi.mock('../hooks/useAphorism', () => ({ useDailyQuote: () => 'Test Quote' }));

vi.mock('html2canvas', () => ({
  default: vi.fn(() => Promise.resolve({ toDataURL: () => 'data:image/png;base64,mock' })),
}));

vi.mock('../components/MarkdownEditor', () => ({
  default: ({
    value,
    onChange,
  }: {
    value: string;
    onChange: (value?: string) => void;
  }) => (
    <textarea
      aria-label="今日记录编辑器"
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

if (!(globalThis as any).ResizeObserver) {
  (globalThis as any).ResizeObserver = class {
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

const RealDate = Date;

const buildDB = (sections: Record<string, boolean>) => ({
  tasks: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [],
  countdowns: [],
  journals: {
    '2026-05-13': {
      date: '2026-05-13',
      lifeLog: '今日记录内容',
    },
  },
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  waterRecords: [],
  settings: {
    general: { username: 'Tester', theme: 'emerald' },
    companion: {
      useCustomName: false,
      customName: '',
      tone: 'gentle',
      nameUsage: 'balanced',
      lateNightCare: true,
      focusCare: true,
    },
    schedule: {
      startHour: 8,
      endHour: 22,
      startOfWeek: 1,
      dayStartHour: 0,
      timeFormat: '24h',
      dateFormat: 'YYYY-MM-DD',
      dateSeparator: '-',
    },
    focus: {
      defaultDuration: 25,
      allowManualEntry: true,
      sounds: { enabled: true, volume: 50 },
    },
    notifications: {
      dailySummary: { enabled: false, time: '21:00' },
      focusReminder: { enabled: false, interval: 120 },
    },
    interface: { showSplashScreen: false, buttonSfxEnabled: true, closeAction: 'ask' },
    diet: { dailyWaterGoal: 2000 },
    dailySummary: { sections },
  },
});

const renderGardenStage = async () => {
  (getDB as any).mockResolvedValue(
    buildDB({
      sleep: true,
      focus: true,
      diet: true,
      journal: true,
      tasks: true,
      projectProgress: false,
      habits: false,
      tomorrowTasks: true,
    }),
  );

  render(
    <ThemeContext.Provider value={{ currentTheme: 'emerald', isDarkMode: false }}>
      <AntdApp>
        <DailySummary />
      </AntdApp>
    </ThemeContext.Provider>,
  );

  return await screen.findByTestId('daily-summary-garden');
};

describe('DailySummary garden stage', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    const fixed = new RealDate('2026-05-13T12:00:00');
    class MockDate extends RealDate {
      constructor(...args: ConstructorParameters<typeof Date>) {
        if (args.length === 0) return fixed;
        return new RealDate(...args);
      }
      static now() {
        return fixed.getTime();
      }
    }

    globalThis.Date = MockDate as unknown as DateConstructor;
    (updateDB as any).mockResolvedValue({});
  });

  afterEach(() => {
    globalThis.Date = RealDate;
  });

  it('renders the six-card stage semantic layout without garden tone switching', async () => {
    const gardenRoot = await renderGardenStage();
    const stageBoard = within(gardenRoot).getByTestId('daily-summary-stage-board');

    expect(gardenRoot).not.toHaveAttribute(GARDEN_TONE_ATTRIBUTE);
    expect(stageBoard).toHaveAttribute('data-stage-column-count', '4');
    expect(within(stageBoard).getAllByTestId('daily-summary-stage-card').map((node) => node.getAttribute('data-slot-key'))).toEqual([
      'sleep',
      'focus',
      'diet',
      'journal',
      'goals',
      'tomorrow',
    ]);
    expect(screen.queryByTestId('daily-summary-primary-stage')).not.toBeInTheDocument();
    expect(screen.queryByTestId('daily-summary-secondary-stage')).not.toBeInTheDocument();
    expect(screen.queryByTestId('daily-summary-sleep-chip')).not.toBeInTheDocument();
    expect(screen.getByTestId('daily-summary-sleep-panel')).toBeInTheDocument();
    expect(screen.getByTestId('daily-summary-diet-panel')).toBeInTheDocument();
  });

  it('does not keep garden tone plumbing in DailySummary sources', () => {
    expect(dailySummarySource).not.toContain(GARDEN_TONE_RESOLVER);
    expect(gardenSceneSource).not.toContain(GARDEN_TONE_ATTRIBUTE);
  });

  it('uses dedicated transparent vine images for the journal and tomorrow corner ornaments', () => {
    expect(gardenSceneSource).toContain('woodleaf/vine-curl-thin.png');
    expect(gardenSceneSource).toContain('woodleaf/vine-slim.png');

    const journalCornerVineBlock = getCssBlock(
      gardenSceneCss,
      /\.daily-summary-garden__botanical--journal-left-vine\s*\{([\s\S]*?)\n\}/,
    );
    const tomorrowCornerVineBlock = getCssBlock(
      gardenSceneCss,
      /\.daily-summary-garden__botanical--tomorrow-right-vine\s*\{([\s\S]*?)\n\}/,
    );

    expect(journalCornerVineBlock).toContain('height: auto');
    expect(journalCornerVineBlock).not.toContain('background-position');
    expect(journalCornerVineBlock).not.toContain('background-size');
    expect(tomorrowCornerVineBlock).toContain('height: auto');
    expect(tomorrowCornerVineBlock).not.toContain('background-position');
    expect(tomorrowCornerVineBlock).not.toContain('background-size');
  });

  it('keeps the initial data wait free of the centered page spinner', () => {
    expect(dailySummarySource).toContain('daily-summary-initial-surface');
    expect(dailySummarySource).not.toContain('return <PageLoadingState size={48} />');
  });

  it('uses shared greenhouse condensation textures for the hero and all main card shells', () => {
    expect(gardenSceneCss).toContain('--daily-summary-glass-condensation-mist');
    expect(gardenSceneCss).toContain('--daily-summary-glass-condensation-droplets');
    expect(gardenSceneCss).toContain('--daily-summary-glass-condensation-streaks');
    expect(gardenSceneCss).toContain("url('../../assets/greenhouse-modal/condensation-mist.png')");
    expect(gardenSceneCss).toContain("url('../../assets/greenhouse-modal/condensation-droplets.png')");
    expect(gardenSceneCss).toContain("url('../../assets/greenhouse-modal/condensation-streaks.png')");
    expect(gardenSceneCss).not.toContain('--daily-summary-goals-condensation');

    const heroBlock = getCssBlock(
      gardenSceneCss,
      /\.daily-summary-garden__hero\s*\{([\s\S]*?)\n\}/,
    );
    expect(heroBlock).toContain('var(--daily-summary-glass-condensation-mist)');
    expect(heroBlock).toContain('var(--daily-summary-glass-condensation-streaks)');
    expect(heroBlock).toMatch(/backdrop-filter:\s*blur\(8px\)\s*saturate\(150%\)/);
    expect(heroBlock).toContain('inset 0 0 0 1px rgba(255, 255, 255, 0.28)');

    const heroDetailBlock = getCssBlock(
      gardenSceneCss,
      /\.daily-summary-garden__hero::after\s*\{([\s\S]*?)\n\}/,
    );
    expect(heroDetailBlock).toContain('var(--daily-summary-glass-condensation-droplets)');
    expect(heroDetailBlock).toContain('var(--daily-summary-glass-condensation-streaks)');
    expect(heroDetailBlock).toContain('mix-blend-mode: screen');

    const shellBlock = getCssBlock(
      gardenSceneCss,
      /\.daily-summary-garden-panel__inner,\s*\.daily-summary-garden-panel--sleep\s+\.daily-summary-garden-panel__inner,[\s\S]*?\.daily-summary-garden-panel--tomorrow\s+\.daily-summary-garden-panel__inner\s*\{([\s\S]*?)\n\}/,
    );
    expect(shellBlock).toContain('var(--daily-summary-glass-condensation-mist)');
    expect(shellBlock).toContain('var(--daily-summary-glass-condensation-streaks)');
    expect(shellBlock).toMatch(/backdrop-filter:\s*blur\(var\(--daily-summary-glass-blur\)\)\s*saturate\(var\(--daily-summary-glass-saturate\)\)/);
    expect(shellBlock).toContain('inset 0 0 0 1px rgba(255, 255, 255, 0.36)');

    for (const key of ['sleep', 'focus', 'diet', 'journal', 'goals', 'tomorrow']) {
      expect(gardenSceneCss).toContain(`.daily-summary-garden-panel--${key} .daily-summary-garden-panel__inner`);
    }
  });

  it('adds a low-opacity generated texture layer to every primary card shell only', async () => {
    const gardenRoot = await renderGardenStage();

    expect(gardenRoot).toHaveAttribute('data-generated-ui-assets', 'daily-summary-material-pilot');
    expect(gardenSceneSource).toContain("getGeneratedUiAssetUrl('texture-health-glass-condensation-soft')");
    expect(gardenSceneSource).toContain('--daily-summary-generated-card-texture');

    const materials = within(gardenRoot).getAllByTestId('daily-summary-card-material');
    expect(materials).toHaveLength(6);
    materials.forEach((material) => {
      expect(material).toHaveClass('daily-summary-garden-panel__material');
      expect(material.parentElement).toHaveClass('daily-summary-garden-panel__inner');
    });

    expect(gardenSceneCss).toContain('--daily-summary-generated-card-texture-opacity: 0.08');
    expect(gardenSceneCss).toContain('opacity: var(--daily-summary-generated-card-texture-opacity)');
    expect(gardenSceneCss).toContain('pointer-events: none');
    expect(gardenSceneCss).not.toMatch(
      /\.daily-summary-garden-panel--goals\s+\.daily-summary-goals-card__task-row[\s\S]*?--daily-summary-generated-card-texture/u,
    );
  });

  it('does not cover the App shared greenhouse background with the DailySummary root surface', () => {
    const sharedRootBlock = getCssBlock(
      gardenSceneCss,
      /\.lm-page-viewport--shared-greenhouse\s+\.daily-summary-garden\s*\{([\s\S]*?)\n\}/,
    );
    expect(sharedRootBlock).toContain('background: transparent');

    const sharedSceneBgBlock = getCssBlock(
      gardenSceneCss,
      /\.lm-page-viewport--shared-greenhouse\s+\.daily-summary-garden__scene-bg\s*\{([\s\S]*?)\n\}/,
    );
    expect(sharedSceneBgBlock).toContain('display: none');

    const sharedBackdropBlock = getCssBlock(
      gardenSceneCss,
      /\.lm-page-viewport--shared-greenhouse\s+\.daily-summary-garden__backdrop\s*\{([\s\S]*?)\n\}/,
    );
    expect(sharedBackdropBlock).toContain('display: none');
  });

  it('keeps inner glass trays while preserving terracotta task and tomorrow rows', () => {
    const goalsSectionBlock = getCssBlock(
      gardenSceneCss,
      /\.daily-summary-garden-panel--goals\s+\.daily-summary-goals-card__section\s*\{([\s\S]*?)\n\}/,
    );
    expect(goalsSectionBlock).toContain('var(--daily-summary-glass-condensation-mist)');
    expect(goalsSectionBlock).toMatch(/backdrop-filter:\s*blur\(15px\)\s*saturate\(154%\)/);
    expect(goalsSectionBlock).toContain('inset 0 0 0 1px rgba(255, 255, 255, 0.26)');

    const goalsSectionMistBlock = getCssBlock(
      gardenSceneCss,
      /\.daily-summary-garden-panel--goals\s+\.daily-summary-goals-card__section::before\s*\{([\s\S]*?)\n\}/,
    );
    expect(goalsSectionMistBlock).toContain('var(--daily-summary-glass-condensation-droplets)');
    expect(goalsSectionMistBlock).toContain('var(--daily-summary-glass-condensation-streaks)');

    const goalsSectionEdgeBlock = getCssBlock(
      gardenSceneCss,
      /\.daily-summary-garden-panel--goals\s+\.daily-summary-goals-card__section::after\s*\{([\s\S]*?)\n\}/,
    );
    expect(goalsSectionEdgeBlock).toContain('linear-gradient(104deg');
    expect(goalsSectionEdgeBlock).toContain('inset 5px 0 10px rgba(255, 255, 255, 0.08)');

    const taskRowBlock = getCssBlock(
      gardenSceneCss,
      /\.daily-summary-garden-panel--goals\s+\.daily-summary-goals-card__task-row,\s*\.daily-summary-garden-panel--goals\s+\.daily-summary-goals-card__habit-row\s*\{([\s\S]*?)\n\}/,
    );
    expect(taskRowBlock).toContain('rgba(241, 229, 207, 0.82)');
    expect(taskRowBlock).not.toContain('backdrop-filter');
    expect(taskRowBlock).not.toContain('--daily-summary-glass-condensation');

    const terracottaItemBlock = getCssBlock(
      gardenSceneCss,
      /\.daily-summary-focus-card__list-item,\s*\.daily-summary-goals-card__task-row,\s*\.daily-summary-goals-card__habit-row,\s*\.daily-summary-tomorrow-card__item\s*\{([\s\S]*?)\n\}/,
    );
    expect(terracottaItemBlock).toContain('rgba(236, 221, 198, 0.96)');
    expect(terracottaItemBlock).not.toContain('backdrop-filter');
    expect(terracottaItemBlock).not.toContain('--daily-summary-glass-condensation');
    expect(gardenSceneCss).toMatch(/\.daily-summary-tomorrow-card__item\s*\{[\s\S]*?display:\s*flex/);
  });

  it('keeps all Hero actions in the wrapping primary control group', async () => {
    await renderGardenStage();

    const primaryControls = screen.getByTestId('daily-summary-topbar-primary-controls');
    const exportButton = screen.getByTestId('daily-summary-export-button');

    expect(primaryControls).toContainElement(exportButton);
  });

  it('allows the journal editor placeholder to wrap in narrow columns', () => {
    const placeholderBlock = getCssSection(
      dailySummarySource,
      '.daily-summary-journal-editor .block-editor-content::before',
      '.daily-summary-journal-editor .block-editor-content:has',
    );

    expect(placeholderBlock).toContain('white-space: normal');
    expect(placeholderBlock).toContain('overflow-wrap: break-word');
    expect(placeholderBlock).toContain('text-wrap: balance');
    expect(placeholderBlock).not.toContain('white-space: nowrap');
  });

  it('extends the revised greenhouse glass edge material to all main card shells', () => {
    const cardKeys = ['sleep', 'focus', 'diet', 'journal', 'goals', 'tomorrow'];
    for (const key of cardKeys) {
      const cardVariableBlock = getCssBlockContaining(
        gardenSceneCss,
        new RegExp(`\\.daily-summary-garden-panel--${key}\\s*\\{([\\s\\S]*?)\\n\\}`),
        '--daily-summary-glass-edge-strength',
      );
      expect(cardVariableBlock).toContain('--daily-summary-glass-corner-strength');
      expect(cardVariableBlock).toContain('--daily-summary-glass-control-opacity');
      expect(cardVariableBlock).toContain('--daily-summary-glass-mist-position');
    }

    const sharedShellBlock = getCssBlock(
      gardenSceneCss,
      /\.daily-summary-garden-panel__inner,\s*\.daily-summary-garden-panel--sleep\s+\.daily-summary-garden-panel__inner,[\s\S]*?\.daily-summary-garden-panel--tomorrow\s+\.daily-summary-garden-panel__inner\s*\{([\s\S]*?)\n\}/,
    );
    const goalsShellBlock = getCssBlockContaining(
      gardenSceneCss,
      /\.daily-summary-garden-panel--goals\s+\.daily-summary-garden-panel__inner\s*\{([\s\S]*?)\n\}/,
      'rgba(246, 252, 240, 0.7)',
    );

    expect(sharedShellBlock).toContain('var(--daily-summary-glass-shell-surface)');
    expect(sharedShellBlock).toContain('var(--daily-summary-glass-border-color)');
    expect(sharedShellBlock).toContain('inset 0 2px 0 var(--daily-summary-glass-top-highlight)');
    expect(sharedShellBlock).not.toContain('rgba(128, 128, 128');

    expect(goalsShellBlock).toContain('--daily-summary-glass-edge-strength');
    expect(goalsShellBlock).toContain('rgba(246, 252, 240, 0.7)');
    expect(goalsShellBlock).toContain('inset 0 2px 0 rgba(255, 255, 255, 0.92)');
    expect(goalsShellBlock).not.toContain('rgba(128, 128, 128');
  });

  it('uses different condensation texture sampling windows across main card shells', () => {
    const cardKeys = ['sleep', 'focus', 'diet', 'journal', 'goals', 'tomorrow'];
    const mistPositions = cardKeys.map((key) => {
      const block = getCssBlockContaining(
        gardenSceneCss,
        new RegExp(`\\.daily-summary-garden-panel--${key}\\s*\\{([\\s\\S]*?)\\n\\}`),
        '--daily-summary-glass-mist-position',
      );
      expect(block).toContain('--daily-summary-glass-mist-position');
      expect(block).toContain('--daily-summary-glass-streak-position');
      expect(block).toContain('--daily-summary-glass-droplet-position');
      return block.match(/--daily-summary-glass-mist-position:\s*([^;]+);/)?.[1]?.trim();
    });

    expect(new Set(mistPositions).size).toBe(cardKeys.length);

    const shellBlock = getCssBlock(
      gardenSceneCss,
      /\.daily-summary-garden-panel__inner,\s*\.daily-summary-garden-panel--sleep\s+\.daily-summary-garden-panel__inner,[\s\S]*?\.daily-summary-garden-panel--tomorrow\s+\.daily-summary-garden-panel__inner\s*\{([\s\S]*?)\n\}/,
    );
    expect(shellBlock).toContain('background-position:');
    expect(shellBlock).toContain('var(--daily-summary-glass-mist-position)');
    expect(shellBlock).toContain('var(--daily-summary-glass-streak-position)');

    const shellMistBlock = getCssBlock(
      gardenSceneCss,
      /\.daily-summary-garden-panel__inner::before,[\s\S]*?\.daily-summary-garden-panel--tomorrow\s+\.daily-summary-garden-panel__inner::before\s*\{([\s\S]*?)\n\}/,
    );
    expect(shellMistBlock).toContain('background-position: var(--daily-summary-glass-mist-position)');

    const shellDropletBlock = getCssBlock(
      gardenSceneCss,
      /\.daily-summary-garden-panel__inner::after,[\s\S]*?\.daily-summary-garden-panel--tomorrow\s+\.daily-summary-garden-panel__inner::after\s*\{([\s\S]*?)\n\}/,
    );
    expect(shellDropletBlock).toContain('var(--daily-summary-glass-droplet-position)');
    expect(shellDropletBlock).toContain('var(--daily-summary-glass-streak-position)');
  });

  it('uses stronger glass only on small controls while keeping content rows terracotta', () => {
    const smallControlBlock = getCssBlock(
      gardenSceneCss,
      /\.daily-summary-garden-panel--sleep\s+\.daily-summary-garden-panel__actions\s+\.ant-btn-sm,[\s\S]*?\.daily-summary-garden-panel--goals\s+\.daily-summary-goals-card__empty-block\s+>\s+\.ant-btn\s*\{([\s\S]*?)\n\}/,
    );
    expect(smallControlBlock).toContain('backdrop-filter: blur(10px) saturate(170%)');
    expect(smallControlBlock).toContain('linear-gradient(145deg');
    expect(smallControlBlock).toContain('inset 0 1px 0 rgba(255, 255, 255, 0.78)');
    for (const key of ['sleep', 'focus', 'diet', 'journal', 'goals', 'tomorrow']) {
      expect(gardenSceneCss).toContain(`.daily-summary-garden-panel--${key} .daily-summary-garden-panel__actions .ant-btn-sm`);
    }

    const taskRowBlock = getCssBlock(
      gardenSceneCss,
      /\.daily-summary-garden-panel--goals\s+\.daily-summary-goals-card__task-row,\s*\.daily-summary-garden-panel--goals\s+\.daily-summary-goals-card__habit-row\s*\{([\s\S]*?)\n\}/,
    );
    expect(taskRowBlock).toContain('rgba(241, 229, 207, 0.82)');
    expect(taskRowBlock).not.toContain('backdrop-filter');
    expect(taskRowBlock).not.toContain('--daily-summary-glass-condensation');
  });

  it('adds pressed ripple feedback to all main card shells and controls', () => {
    const sampleShellMotionBlock = getCssBlockContaining(
      gardenSceneCss,
      /\.daily-summary-garden-panel--sleep\s+\.daily-summary-garden-panel__inner,[\s\S]*?\.daily-summary-garden-panel--tomorrow\s+\.daily-summary-garden-panel__inner\s*\{([\s\S]*?)\n\}/,
      'transition: transform 520ms',
    );
    expect(sampleShellMotionBlock).toContain('transition: transform 520ms');
    expect(sampleShellMotionBlock).toContain('will-change: transform, filter');

    const sampleShellActiveBlock = getCssBlock(
      gardenSceneCss,
      /\.daily-summary-garden-panel--sleep\s+\.daily-summary-garden-panel__inner:active,[\s\S]*?\.daily-summary-garden-panel--tomorrow\s+\.daily-summary-garden-panel__inner:active\s*\{([\s\S]*?)\n\}/,
    );
    expect(sampleShellActiveBlock).toContain('transform: translateY(1px) scale(0.997)');
    expect(sampleShellActiveBlock).toContain('filter: brightness(1.025)');

    const rippleBlock = getCssBlock(
      gardenSceneCss,
      /\.daily-summary-garden-panel--sleep\s+\.daily-summary-garden-panel__actions\s+\.ant-btn-sm::after,[\s\S]*?\.daily-summary-garden-panel--goals\s+\.daily-summary-goals-card__empty-block\s+>\s+\.ant-btn::after\s*\{([\s\S]*?)\n\}/,
    );
    expect(rippleBlock).toContain('radial-gradient(circle');
    expect(rippleBlock).toContain('transform: translate(-50%, -50%) scale(0)');
    expect(rippleBlock).toContain('transition: transform 560ms');

    const rippleActiveBlock = getCssBlock(
      gardenSceneCss,
      /\.daily-summary-garden-panel--sleep\s+\.daily-summary-garden-panel__actions\s+\.ant-btn-sm:active::after,[\s\S]*?\.daily-summary-garden-panel--goals\s+\.daily-summary-goals-card__empty-block\s+>\s+\.ant-btn:active::after\s*\{([\s\S]*?)\n\}/,
    );
    expect(rippleActiveBlock).toContain('opacity: 0.58');
    expect(rippleActiveBlock).toContain('scale(1)');

    const reducedMotionBlock = getCssSection(
      gardenSceneCss,
      '@media (prefers-reduced-motion: reduce)',
      '/* Botanical overlay alignment',
    );
    expect(reducedMotionBlock).toContain('transition: none');
    expect(reducedMotionBlock).toContain('transform: none');
  });

  it('keeps the sleep card on the shared warm greenhouse shell instead of the rejected full-card LiquidGlass sample', async () => {
    const gardenRoot = await renderGardenStage();
    const dietPanel = screen.getByTestId('daily-summary-diet-panel');
    const goalsPanel = screen.getByTestId('daily-summary-goals-panel');
    const sleepPanel = screen.getByTestId('daily-summary-sleep-panel');

    expect(dietPanel).not.toHaveAttribute('data-glass-sample');
    expect(goalsPanel).not.toHaveAttribute('data-glass-sample');
    expect(sleepPanel).not.toHaveAttribute('data-glass-sample');
    expect(within(gardenRoot).queryByTestId('daily-summary-liquid-glass-shell-sleep')).not.toBeInTheDocument();
    expect(within(gardenRoot).queryByTestId('daily-summary-liquid-glass-layer-diet')).not.toBeInTheDocument();
    expect(within(gardenRoot).queryByTestId('daily-summary-liquid-glass-layer-goals')).not.toBeInTheDocument();

    const samplePanels = within(gardenRoot).getAllByTestId('daily-summary-stage-card')
      .map((stageCard) => within(stageCard).queryByTestId(/daily-summary-.+-panel/u))
      .filter(Boolean);
    expect(samplePanels.filter((panel) => panel?.getAttribute('data-glass-sample')).length).toBe(0);

    expect(dailySummarySource).not.toContain("shellVariant?: 'liquid-glass'");
    expect(dailySummarySource).not.toContain('materialLayer?: React.ReactNode');
    expect(dailySummarySource).not.toContain('<DailySummaryLiquidGlassLayer variant="diet" />');
    expect(dailySummarySource).not.toContain('<DailySummaryLiquidGlassLayer variant="goals" />');
    expect(dailySummarySource).not.toContain('<DailySummaryLiquidGlassLayer variant="sleep">');
    expect(dailySummarySource).not.toContain('liquid-glass-react');
    expect(dailySummarySource).not.toContain('DailySummaryLiquidGlassLayer');

    expect(gardenSceneCss).not.toContain('/* A/B/D cleanup');
    expect(gardenSceneCss).not.toContain('background: transparent !important');
    expect(gardenSceneCss).not.toContain('box-shadow: none !important');
    expect(gardenSceneCss).not.toContain('daily-summary-liquid-glass-shell');
    expect(gardenSceneCss).not.toContain('daily-summary-garden-panel--liquid-glass');
    expect(gardenSceneCss).not.toContain('.glass__warp');

    const taskRowBlock = getCssBlock(
      gardenSceneCss,
      /\.daily-summary-garden-panel--goals\s+\.daily-summary-goals-card__task-row,\s*\.daily-summary-garden-panel--goals\s+\.daily-summary-goals-card__habit-row\s*\{([\s\S]*?)\n\}/,
    );
    expect(taskRowBlock).not.toContain('backdrop-filter');
    expect(taskRowBlock).not.toContain('--daily-summary-glass-condensation');
  });
});
