import { App as AntdApp } from 'antd';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const nodeFs = (
  process as unknown as {
    getBuiltinModule: (moduleName: 'fs') => {
      readFileSync: (path: string, encoding: 'utf8') => string;
    };
  }
).getBuiltinModule('fs');

import HomeFocusCard from '../HomeFocusCard';
import HomeSleepCard from '../HomeSleepCard';
import HomeDietCard from '../HomeDietCard';
import HomeTemplateStudioModal from '../HomeTemplateStudioModal';
import HomeTemplateApplyModal from '../HomeTemplateApplyModal';
import HomeExportPreviewModal from '../HomeExportPreviewModal';
import HomeDailySummaryPage from '../HomeDailySummaryPage';
import { countMarkdownVisibleChars } from '../../../utils/markdownPlainText';
import type { DBData } from '../../../types';
import {
  JOURNAL_TEMPLATE_STORE_KEY,
  LEGACY_JOURNAL_TEMPLATE_KEY,
  PRESET_JOURNAL_TEMPLATES,
  createCustomTemplate,
  deleteCustomTemplate,
  duplicateJournalTemplate,
  loadJournalTemplateStore,
  resolveJournalTemplateVariables,
  saveJournalTemplateStore,
  SAMPLE_TEMPLATE_CONTEXT,
} from '../../../services/dailyJournalTemplates';
import { DEFAULT_DAILY_SUMMARY_SECTIONS } from '../../../shared/settings';
import { buildHomeDuration } from '../homeModel';

if (!window.matchMedia) {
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
}

describe('Wave 1 early-Dec prototype parity (home & BUG-01)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('BUG-01 / SH-001 / SH-006 / SH-007: borrows column gap for scrollbar breathing room and eliminates nested list scrolling', () => {
    const css = nodeFs.readFileSync('src/pages/home/HomeSummaryScene.css', 'utf8');
    expect(css).toMatch(
      /\.lm-home-columns\[data-rendered-columns='2'\] \.lm-home-column\s*\{[\s\S]*?box-sizing:\s*border-box;[\s\S]*?padding-inline:\s*4px 12px;[\s\S]*?margin-inline:\s*-4px -12px;[\s\S]*?overflow-x:\s*hidden;[\s\S]*?overflow-y:\s*auto;/,
    );
    expect(css).toMatch(/\.lm-home-goals__list\s*\{[\s\S]*?max-height:\s*none;[\s\S]*?overflow-x:\s*hidden;[\s\S]*?overflow-y:\s*visible;[\s\S]*?margin-inline:\s*0;/);
    expect(css).toMatch(/\.lm-home-habits__list\s*\{[\s\S]*?max-height:\s*none;[\s\S]*?overflow-x:\s*hidden;[\s\S]*?overflow-y:\s*visible;[\s\S]*?margin-inline:\s*0;/);
    expect(css).toMatch(/\.lm-home-projects__list\s*\{[\s\S]*?max-height:\s*none;[\s\S]*?overflow-x:\s*hidden;[\s\S]*?overflow-y:\s*visible;[\s\S]*?margin-inline:\s*0;/);
    expect(css).toMatch(/\.lm-home-summary\[data-column-count='1'\] \.lm-home-stage\s*\{[\s\S]*?overflow-x:\s*hidden;/);
    expect(css).toMatch(/@media \(max-height: 660px\)\s*\{[\s\S]*?\.lm-home-stage\s*\{[\s\S]*?overflow-x:\s*hidden;/);
    expect(css).toMatch(/\.lm-home-task\s*\{[\s\S]*?margin-inline:\s*0;/);
  });

  it('A-02: migrates legacy dailyJournalTemplate, resolves 5 dynamic chips, and handles corrupt storage', () => {
    localStorage.setItem(LEGACY_JOURNAL_TEMPLATE_KEY, '旧版内容 {{date}}');
    const migrated = loadJournalTemplateStore();
    expect(migrated.customTemplates).toHaveLength(1);
    expect(migrated.defaultTemplateId).toBe(migrated.customTemplates[0].id);

    const { store: withNew, created } = createCustomTemplate(migrated, {
      name: '晚间测试',
      content: '{{date}}|{{doneTasks}}|{{focusDuration}}|{{sleepSummary}}|{{waterSummary}}',
    });
    expect(saveJournalTemplateStore(withNew)).toBe(true);
    const resolved = resolveJournalTemplateVariables(created.content, SAMPLE_TEMPLATE_CONTEXT);
    expect(resolved).toContain(SAMPLE_TEMPLATE_CONTEXT.date);
    expect(resolved).toContain(SAMPLE_TEMPLATE_CONTEXT.doneTasks);
    expect(resolved).toContain(SAMPLE_TEMPLATE_CONTEXT.focusDuration);
    expect(resolved).toContain(SAMPLE_TEMPLATE_CONTEXT.sleepSummary);
    expect(resolved).toContain(SAMPLE_TEMPLATE_CONTEXT.waterSummary);

    const dup = duplicateJournalTemplate(withNew, PRESET_JOURNAL_TEMPLATES[0].id);
    expect(dup?.created.isPreset).toBe(false);
    const afterDelete = deleteCustomTemplate(dup!.store, dup!.created.id);
    expect(afterDelete.customTemplates.some((t) => t.id === dup!.created.id)).toBe(false);

    localStorage.setItem(JOURNAL_TEMPLATE_STORE_KEY, '{broken-json');
    const fallback = loadJournalTemplateStore();
    expect(fallback.customTemplates).toHaveLength(1);
  });

  it('A-02 & B-01: renders template studio preset copy/chip insert and apply choice dialog', async () => {
    const onSaveStore = vi.fn(() => true);
    const onApplyTemplate = vi.fn();
    const initialStore = {
      version: 1 as const,
      customTemplates: [],
      defaultTemplateId: null,
      autoApplyOnNewDay: true,
    };

    render(
      <AntdApp>
        <HomeTemplateStudioModal
          open
          store={initialStore}
          context={SAMPLE_TEMPLATE_CONTEXT}
          onSaveStore={onSaveStore}
          onApplyTemplate={onApplyTemplate}
          onClose={vi.fn()}
        />
      </AntdApp>,
    );

    expect(screen.getByTestId('home-template-dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('home-template-duplicate-preset-btn'));
    expect(onSaveStore).toHaveBeenCalledTimes(1);
    fireEvent.click(await screen.findByTestId('home-template-chip-focusDuration'));
    expect(screen.getByTestId('home-template-content-input').getAttribute('data-canonical-markdown')).toContain('{{focusDuration}}');

    const onAppend = vi.fn();
    const onReplace = vi.fn();
    render(
      <AntdApp>
        <HomeTemplateApplyModal
          open
          templateName="晚间复盘"
          previewText="模板正文"
          onAppend={onAppend}
          onReplace={onReplace}
          onCancel={vi.fn()}
        />
      </AntdApp>,
    );
    fireEvent.click(screen.getByTestId('home-template-apply-append'));
    fireEvent.click(screen.getByTestId('home-template-apply-replace'));
    expect(onAppend).toHaveBeenCalledTimes(1);
    expect(onReplace).toHaveBeenCalledTimes(1);
  });

  it('A-03 & B-02: shows persistent jump buttons on populated cards, clickable 10 water cups, and meal tag/name', () => {
    const onOpenFocus = vi.fn();
    const onOpenHealth = vi.fn();
    const onSetWaterCups = vi.fn();

    render(
      <>
        <HomeFocusCard
          view={{
            totalMinutes: 90,
            totalDuration: buildHomeDuration(90),
            yesterdayDeltaMinutes: 15,
            yesterdayHasRecords: true,
            segments: [{ leftPct: 20, widthPct: 10, label: '08:00-09:30' }],
            nowPct: 50,
            hasRecords: true,
          }}
          canRecord
          onRecord={vi.fn()}
          onOpenFocus={onOpenFocus}
        />
        <HomeSleepCard
          view={{
            record: {
              id: 's1',
              date: '2026-12-27',
              bedTime: '23:30',
              wakeTime: '07:00',
              duration: 450,
              quality: 4,
              tags: [],
              createdAt: '2026-12-27T07:00:00Z',
              updatedAt: '2026-12-27T07:00:00Z',
            },
            duration: buildHomeDuration(450),
            rangeLabel: '23:30 - 07:00',
            bedTime: '23:30',
            wakeTime: '07:00',
            qualityLabel: '良好',
            qualityTone: 'good',
            showQualitySmiley: true,
            yesterdayDeltaMinutes: 0,
            weekAverageMinutes: 420,
            weekAverageDuration: buildHomeDuration(420),
            warning: null,
          }}
          onOpenHealth={onOpenHealth}
        />
        <HomeDietCard
          view={{
            waterAmount: 600,
            waterGoal: 2000,
            waterPercent: 30,
            filledCups: 3,
            cupCount: 10,
            hiddenMealCount: 0,
            meals: [
              {
                id: 'm1',
                time: '12:15',
                typeLabel: '午餐',
                name: '番茄鸡蛋盖饭',
                icons: [],
                title: '午餐 番茄鸡蛋盖饭',
              },
            ],
          }}
          onOpenHealth={onOpenHealth}
          onSetWaterCups={onSetWaterCups}
        />
      </>,
    );

    fireEvent.click(screen.getByTestId('home-jump-focus-btn'));
    fireEvent.click(screen.getByTestId('home-jump-sleep-btn'));
    fireEvent.click(screen.getByTestId('home-jump-diet-btn'));
    expect(onOpenFocus).toHaveBeenCalledTimes(1);
    expect(onOpenHealth).toHaveBeenCalledTimes(2);

    expect(screen.getByText('午餐')).toBeInTheDocument();
    expect(screen.getByText('番茄鸡蛋盖饭')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('home-diet-cup-5'));
    expect(onSetWaterCups).toHaveBeenCalledWith(5);
    fireEvent.click(screen.getByTestId('home-diet-cup-3'));
    expect(onSetWaterCups).toHaveBeenCalledWith(2);
  });

  it('B-04: renders HomeExportPreviewModal summary and invokes save action', async () => {
    const onConfirmSave = vi.fn();
    render(
      <AntdApp>
        <HomeExportPreviewModal
          open
          exporting={false}
          summary={{
            date: '2026-12-27',
            title: '每日总结',
            focusText: '1 小时 30 分',
            taskText: '2/4 项',
            sleepText: '7 小时 30 分',
            waterText: '1400 mL',
            journalSnippet: '今天很充实',
            journalChars: 5,
            sectionVisibility: DEFAULT_DAILY_SUMMARY_SECTIONS,
          }}
          onConfirmSave={onConfirmSave}
          onCancel={vi.fn()}
        />
      </AntdApp>,
    );

    expect(screen.getByTestId('home-export-dialog')).toBeInTheDocument();
    expect(screen.getByText('今天很充实')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('home-export-confirm-save'));
    await waitFor(() => expect(onConfirmSave).toHaveBeenCalledTimes(1));
  });

  it('RC-14#1 & RC-05: HomeExportPreviewModal preserves literal symbols without double-stripping Markdown and locks actions while exporting', () => {
    const onConfirmSave = vi.fn();
    const onCancel = vi.fn();
    const { rerender } = render(
      <AntdApp>
        <HomeExportPreviewModal
          open
          exporting={false}
          summary={{
            date: '2026-12-27',
            title: '每日总结',
            focusText: '1 小时',
            taskText: '1/1 项',
            sleepText: '8 小时',
            waterText: '1600 mL',
            journalSnippet: '检查 *foo* 与 # tag 符号保留',
            journalChars: 16,
            sectionVisibility: DEFAULT_DAILY_SUMMARY_SECTIONS,
          }}
          onConfirmSave={onConfirmSave}
          onCancel={onCancel}
        />
      </AntdApp>,
    );

    expect(screen.getByText('检查 *foo* 与 # tag 符号保留')).toBeInTheDocument();

    rerender(
      <AntdApp>
        <HomeExportPreviewModal
          open
          exporting
          summary={{
            date: '2026-12-27',
            title: '每日总结',
            focusText: '1 小时',
            taskText: '1/1 项',
            sleepText: '8 小时',
            waterText: '1600 mL',
            journalSnippet: '检查 *foo* 与 # tag 符号保留',
            journalChars: 16,
            sectionVisibility: DEFAULT_DAILY_SUMMARY_SECTIONS,
          }}
          onConfirmSave={onConfirmSave}
          onCancel={onCancel}
        />
      </AntdApp>,
    );

    const confirmBtn = screen.getByTestId('home-export-confirm-save');
    expect(confirmBtn).toBeDisabled();
    expect(confirmBtn).toHaveAttribute('data-exporting', 'true');
    const cancelBtn = screen.getByRole('button', { name: '取消' });
    expect(cancelBtn).toBeDisabled();
    fireEvent.click(confirmBtn);
    fireEvent.click(cancelBtn);
    expect(onConfirmSave).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('DC-16#7: HomeDailySummaryPage expanded journal modal uses countMarkdownVisibleChars instead of raw string length', async () => {
    const md = '## 今日复盘\n**重点** [链接](https://example.com)';
    const expectedVisibleChars = countMarkdownVisibleChars(md);
    expect(expectedVisibleChars).toBeLessThan(md.length);

    const mockDb = {
      tasks: [],
      taskOccurrences: [],
      progressRecords: [],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      countdowns: [],
      journals: {
        '2026-12-27': {
          date: '2026-12-27',
          lifeLog: md,
          updatedAt: '2026-12-27T12:00:00.000Z',
        },
      },
      dailyStats: [],
      courses: [],
      courseExceptions: [],
      semesters: [],
      weeklyReviews: [],
      reflectionLetters: [],
      sleepRecords: [],
      dietRecords: [],
      dietFavorites: [],
      waterRecords: [],
      settings: {
        general: { username: 'User', theme: 'emerald', signature: '' },
        schedule: { startOfWeek: 1, dayStartHour: 0, startHour: 7, endHour: 23, timeFormat: '24h', dateFormat: 'YYYY-MM-DD', dateSeparator: '-' },
        diet: { dailyWaterGoal: 2000 },
        dailySummary: { sections: DEFAULT_DAILY_SUMMARY_SECTIONS },
      },
    } as unknown as DBData;

    render(
      <AntdApp>
        <HomeDailySummaryPage
          data={mockDb}
          currentDate="2026-12-27"
          logicalToday="2026-12-27"
          viewMode="today"
          pastDate="2026-12-26"
          greetingTitle="下午好"
          quote="保持专注"
          sectionVisibility={DEFAULT_DAILY_SUMMARY_SECTIONS}
          allowManualFocusEntry={false}
          onSelectToday={vi.fn()}
          onSelectYesterday={vi.fn()}
          onSelectPast={vi.fn()}
          onToggleTask={vi.fn()}
          onOpenTask={vi.fn()}
          onAddTask={vi.fn()}
          onOpenTomorrowPlan={vi.fn()}
          onSetHabitValue={vi.fn()}
          onStartHabitFocus={vi.fn()}
          onOpenFocusRecord={vi.fn()}
          onExportJournal={vi.fn()}
          onClearJournal={vi.fn()}
          onOpenJournalTemplate={vi.fn()}
          onJournalChange={vi.fn()}
          onFlushJournalSave={vi.fn(async () => {})}
        />
      </AntdApp>,
    );

    const expandBtn = screen.getByRole('button', { name: /放大|全屏|展开/ });
    fireEvent.click(expandBtn);

    const modalMeta = await screen.findByText(`${expectedVisibleChars} 字`, {
      selector: '.lm-home-journal__modal-meta',
    });
    expect(modalMeta).toBeInTheDocument();
  });
});
