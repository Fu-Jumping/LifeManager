import { describe, expect, it } from 'vitest';
import {
  APP_BRAND_NAME,
  BACKUP_FORMAT_VERSION,
  buildDailySummaryPayload,
  buildWeeklySummaryPayload,
  compareIsoTimestamps,
  DEFAULT_SETTINGS,
  FIGMA_ICON_REGISTRY,
  isActiveSyncEntity,
  isProjectTask,
  mergeWaterRecords,
  normalizeSettings,
  resolveTasksForDate,
} from '@/shared/desktopCore';
import { MOBILE_ANCHOR_DATE } from '@/contracts/MobilePlatformAdapter';
import { createDemoSeedDBData } from '@/contracts/MockPlatformAdapter';

describe('桌面纯 TS 共享核心桥接连通性', () => {
  it('正确复用品牌名、备份版本与 149 枚矢量图标注册表', () => {
    expect(APP_BRAND_NAME).toBe('青竹');
    expect(BACKUP_FORMAT_VERSION).toBe(1);
    expect(Object.keys(FIGMA_ICON_REGISTRY).length).toBe(149);
  });

  it('复用桌面 summaryAggregation 对 2027-01-01 演示账本计算每日与每周总结', () => {
    const data = createDemoSeedDBData(MOBILE_ANCHOR_DATE);
    const daily = buildDailySummaryPayload(data, MOBILE_ANCHOR_DATE, {
      logicalToday: MOBILE_ANCHOR_DATE,
    });

    expect(daily.date).toBe(MOBILE_ANCHOR_DATE);
    expect(daily.stats.focus).toContain('1');
    expect(daily.tasks.length).toBeGreaterThanOrEqual(4);
    expect(daily.waterRecord?.amount).toBe(1200);
    expect(daily.sleep?.duration).toBe(475);

    const weekly = buildWeeklySummaryPayload(data, '2026-12-28', '2027-01-03', {
      logicalToday: MOBILE_ANCHOR_DATE,
    });
    expect(weekly.stats.totalFocus).toBeGreaterThanOrEqual(350);
  });

  it('复用软删除过滤、项目判定、重复任务解析与设置规范化', () => {
    const data = createDemoSeedDBData(MOBILE_ANCHOR_DATE);
    const activeTasks = data.tasks.filter((t) => isActiveSyncEntity(t));
    expect(activeTasks.length).toBe(data.tasks.length);

    const progressTasks = activeTasks.filter((t) => isProjectTask(t));
    expect(progressTasks.length).toBe(1);

    const todayResolved = resolveTasksForDate(
      { tasks: data.tasks, taskOccurrences: data.taskOccurrences ?? [] },
      MOBILE_ANCHOR_DATE,
    );
    expect(todayResolved.length).toBeGreaterThanOrEqual(1);
    expect(todayResolved.some((t) => t.title.includes('英语精听'))).toBe(true);

    expect(
      compareIsoTimestamps('2027-01-01T10:00:00.000Z', '2027-01-01T09:00:00.000Z'),
    ).toBeGreaterThan(0);

    const mergedWater = mergeWaterRecords(data.waterRecords[0], {
      ...data.waterRecords[0],
      updatedAt: '2027-01-01T15:00:00.000+08:00',
      intakes: [
        ...data.waterRecords[0].intakes,
        {
          intakeId: 'wi-extra',
          time: '15:00',
          amount: 250,
          createdAt: '2027-01-01T15:00:00.000+08:00',
          updatedAt: '2027-01-01T15:00:00.000+08:00',
          deletedAt: null,
        },
      ],
    });
    expect(mergedWater.amount).toBe(1450);

    const normalized = normalizeSettings(DEFAULT_SETTINGS);
    expect(normalized.settings.general.theme).toBe('emerald');
  });
});
