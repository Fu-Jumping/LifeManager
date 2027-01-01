import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import HomeCardShell from '../HomeCardShell';
import HomeHero from '../HomeHero';
import HomeSummaryScene from '../HomeSummaryScene';

const fs = process.getBuiltinModule('fs');
const path = process.getBuiltinModule('path');

vi.mock('../../../components/SplashScreen', () => ({
  default: () => null,
}));

vi.mock('../../DailySummary', () => ({
  default: () => React.createElement('div', { 'data-testid': 'mock-daily-summary' }),
}));

vi.mock('../../../components/UserOptionsModalContent', () => ({
  default: ({ visible }: { visible: boolean }) =>
    visible
      ? React.createElement('div', { 'data-testid': 'user-options-paper-shell' }, 'Settings Open')
      : null,
}));

vi.mock('../../../components/SidebarMenuStatic', () => ({
  default: () => React.createElement('nav', { 'data-testid': 'mock-sidebar' }),
}));

vi.mock('../../../services/db', async () => {
  const actual = await vi.importActual<typeof import('../../../services/db')>('../../../services/db');
  return {
    ...actual,
    getDB: vi.fn().mockResolvedValue({
      settings: structuredClone(actual.DEFAULT_SETTINGS),
      tasks: [],
      journals: {},
      sleepRecords: [],
      dietRecords: [],
      waterRecords: [],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      courses: [],
      courseExceptions: [],
      semesters: [],
      countdowns: [],
      weeklyReviews: {},
      reflectionLetters: [],
      aiChatSessions: [],
      aiChatMessages: [],
      aiActionExecutions: [],
      aiClarificationStates: [],
      notesMeta: { docs: {} },
    }),
  };
});

import App from '../../../App';

describe('Batch 3B AUD-227, AUD-228, AUD-298 (App): Startup perf attributes, chunk isolation & Ctrl+Comma', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Reflect.set(window, 'electronAPI', {
      ...((Reflect.get(window, 'electronAPI') as object | undefined) ?? {}),
      dbRead: vi.fn().mockResolvedValue({ settings: { interface: { showSplashScreen: false } } }),
      getAppVersion: vi.fn().mockResolvedValue('2.3.0'),
      onBeforeQuitFlush: vi.fn(() => () => undefined),
      onMaximizeChange: vi.fn(() => () => undefined),
      onOpenSettings: vi.fn(() => () => undefined),
      onNavigateToPage: vi.fn(() => () => undefined),
      onFocusFloatingStateChanged: vi.fn(() => () => undefined),
      onQuickAction: vi.fn(() => () => undefined),
      subscribeExternalAgentLease: vi.fn(() => () => undefined),
      subscribeFocusCompletionReminder: vi.fn(() => () => undefined),
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('AUD-227: HomeSummaryScene, HomeHero, and HomeCardShell set explicit image dimensions and decoding="async"', () => {
    const { container } = render(
      React.createElement(HomeSummaryScene, {
        hero: React.createElement(HomeHero, {
          dateLabel: '2026年12月26日',
          weekdayLabel: '周六',
          weekLabel: '第 52 周',
          currentDate: '2026-12-26',
          pastDate: '2026-12-25',
          viewMode: 'today',
          greetingTitle: '早安',
          quote: 'Keep going',
          metrics: {
            focusMinutes: 90,
            completedTasks: 2,
            totalTasks: 4,
            journalChars: 120,
            planCount: 1,
          },
          showTomorrowPlan: true,
          onSelectToday: vi.fn(),
          onSelectYesterday: vi.fn(),
          onSelectPast: vi.fn(),
          onOpenWeek: vi.fn(),
          onOpenTomorrowPlan: vi.fn(),
        }),
        cards: {
          journal: React.createElement(HomeCardShell, {
            title: '今日记录',
            icon: 'mock-icon.png',
            testId: 'sample-card',
            children: React.createElement('div', null, 'body'),
          }),
        },
      }),
    );

    const palmImg = container.querySelector('.lm-home-palm-shadow') as HTMLImageElement | null;
    expect(palmImg).not.toBeNull();
    expect(palmImg?.getAttribute('width')).toBe('1370');
    expect(palmImg?.getAttribute('height')).toBe('914');
    expect(palmImg?.getAttribute('fetchpriority')).toBe('high');
    expect(palmImg?.getAttribute('decoding')).toBe('async');

    const cardIcon = container.querySelector('.lm-home-card__icon') as HTMLImageElement | null;
    expect(cardIcon?.getAttribute('width')).toBe('22');
    expect(cardIcon?.getAttribute('height')).toBe('22');
    expect(cardIcon?.getAttribute('decoding')).toBe('async');

    const dateBtnImgs = container.querySelectorAll('.lm-home-date-button img');
    expect(dateBtnImgs.length).toBe(2);
    for (const img of Array.from(dateBtnImgs)) {
      expect(img.getAttribute('width')).toBe('16');
      expect(img.getAttribute('height')).toBe('16');
      expect(img.getAttribute('decoding')).toBe('async');
    }

    const metricIcons = container.querySelectorAll('.lm-home-metric__icon');
    expect(metricIcons.length).toBeGreaterThanOrEqual(4);
    for (const img of Array.from(metricIcons)) {
      expect(img.getAttribute('width')).toBe('32');
      expect(img.getAttribute('height')).toBe('32');
      expect(img.getAttribute('decoding')).toBe('async');
    }

    const appSource = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    expect(appSource).toMatch(/windowMinimize[\s\S]{0,80}width=\{14\}\s+height=\{14\}\s+decoding="async"/);
    expect(appSource).toMatch(/windowMaximize[\s\S]{0,80}width=\{14\}\s+height=\{14\}\s+decoding="async"/);
    expect(appSource).toMatch(/windowClose[\s\S]{0,80}width=\{14\}\s+height=\{14\}\s+decoding="async"/);
  });

  it('AUD-228: SplashScreen uses QingzhuLogoMotion instead of bundling logo-128.webp and verify-startup-build enforces SplashScreen isolation, budget, and logo.ico guards', () => {
    const splashSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/SplashScreen.tsx'),
      'utf8',
    );
    expect(splashSource).not.toMatch(/from\s+['"]\.\.\/assets\/logo-128\.webp['"]/);
    expect(splashSource).toContain("import QingzhuLogoMotion from './motion/QingzhuLogoMotion';");
    expect(splashSource).toContain('<QingzhuLogoMotion');

    const verifyScriptSource = fs.readFileSync(
      path.resolve(process.cwd(), 'scripts/verify-startup-build.mjs'),
      'utf8',
    );
    expect(verifyScriptSource).toContain('SplashScreen-');
    expect(verifyScriptSource).toContain('App-');
    expect(verifyScriptSource).toMatch(/modulepreload/i);
    expect(verifyScriptSource).toMatch(/logo.*\.ico|100\s*\*\s*1024/);
  });

  it('AUD-298: App opens Settings when Ctrl+, is pressed under IME where event.key is full-width comma and event.code is Comma', async () => {
    render(React.createElement(App));

    await waitFor(() => {
      expect(screen.getByTestId('mock-daily-summary')).toBeInTheDocument();
    });

    fireEvent.keyDown(window, {
      ctrlKey: true,
      key: '，',
      code: 'Comma',
    });

    expect(await screen.findByTestId('user-options-paper-shell')).toBeInTheDocument();
  });
});
