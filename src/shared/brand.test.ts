import { describe, expect, it } from 'vitest';
import taskbarLogoUrl from '../assets/logo-128.webp';
import { homeV1Assets } from '../assets/home-v1/homeV1AssetManifest';
import {
  APP_BACKUP_FILENAME_PREFIX,
  APP_BRAND_EN_NAME,
  APP_BRAND_NAME,
  APP_BRAND_SUBTITLE,
  APP_DEFAULT_DOCUMENTS_DIR_NAME,
  APP_GITHUB_REPO_URL,
  APP_LEGACY_DOCUMENTS_DIR_NAME,
  APP_LEGACY_USER_MODEL_ID,
  APP_OFFICIAL_WEBSITE_URL,
  APP_PERSISTED_USER_DATA_DIR_NAME,
  APP_USER_MODEL_ID,
  FOCUS_GUARD_BRAND_NAME,
  FOCUS_GUARD_EXPORT_DIR_NAME,
  FOCUS_GUARD_LEGACY_EXPORT_DIR_NAME,
  STATISTICS_RANGE_EXPORT_LABELS,
  buildBackupExportBaseName,
  buildDailySummaryExportFileName,
  buildStatisticsExportFileName,
  buildWeeklyReviewExportFileName,
} from './brand';

const ILLEGAL_FILENAME_CHARS_RE = /[<>:"/\\|?*]/;

describe('shared brand constants and filename builders', () => {
  it('exposes locked Qingzhu brand identity and preserved storage identifiers', () => {
    expect(APP_BRAND_NAME).toBe('青竹');
    expect(APP_BRAND_SUBTITLE).toBe('个人成长与日常推进桌面');
    expect(APP_BRAND_EN_NAME).toBe('Qingzhu');
    expect(APP_USER_MODEL_ID).toBe('cn.qingzhuapp.desktop');
    expect(APP_LEGACY_USER_MODEL_ID).toBe('com.lifemanager.app');
    expect(APP_OFFICIAL_WEBSITE_URL).toBe('https://qingzhuapp.cn');
    expect(APP_GITHUB_REPO_URL).toBe('https://github.com/Fu-Jumping/LifeManager');
    expect(APP_PERSISTED_USER_DATA_DIR_NAME).toBe('lifemanager');
    expect(APP_DEFAULT_DOCUMENTS_DIR_NAME).toBe('青竹');
    expect(APP_LEGACY_DOCUMENTS_DIR_NAME).toBe('LifeManager');
    expect(APP_BACKUP_FILENAME_PREFIX).toBe('qingzhu-backup');
    expect(FOCUS_GUARD_BRAND_NAME).toBe('青竹 专注守卫');
    expect(FOCUS_GUARD_EXPORT_DIR_NAME).toBe('Qingzhu-Focus-Guard');
    expect(FOCUS_GUARD_LEGACY_EXPORT_DIR_NAME).toBe('LifeManager-Focus-Guard');
  });

  it('builds valid Chinese export poster filenames and pinyin backup base names', () => {
    const daily = buildDailySummaryExportFileName('2026-12-28');
    const weekly = buildWeeklyReviewExportFileName('2026-12-21_2026-12-27');
    const backup = buildBackupExportBaseName('20261228-120000');

    expect(daily).toBe('青竹_每日总结_2026-12-28.png');
    expect(weekly).toBe('青竹_周回顾_2026-12-21_2026-12-27.png');
    expect(backup).toBe('qingzhu-backup-20261228-120000');

    expect(STATISTICS_RANGE_EXPORT_LABELS).toEqual({
      today: '今日',
      week: '本周',
      month: '本月',
      year: '本年',
      custom: '自定义',
    });

    const statsFiles = [
      buildStatisticsExportFileName('today', '2026-12-28'),
      buildStatisticsExportFileName('week', '2026-12-21_2026-12-27'),
      buildStatisticsExportFileName('month', '2026-12-01_2026-12-31'),
      buildStatisticsExportFileName('year', '2026-01-01_2026-12-31'),
      buildStatisticsExportFileName('custom', '2026-12-01_2026-12-10'),
    ];
    expect(statsFiles).toEqual([
      '青竹_数据统计_今日_2026-12-28.png',
      '青竹_数据统计_本周_2026-12-21_2026-12-27.png',
      '青竹_数据统计_本月_2026-12-01_2026-12-31.png',
      '青竹_数据统计_本年_2026-01-01_2026-12-31.png',
      '青竹_数据统计_自定义_2026-12-01_2026-12-10.png',
    ]);

    for (const fileName of [daily, weekly, backup, ...statsFiles]) {
      expect(ILLEGAL_FILENAME_CHARS_RE.test(fileName)).toBe(false);
    }
  });

  it('unifies homeV1Assets.appLogo with the taskbar-matched logo-128.webp asset', () => {
    expect(homeV1Assets.appLogo).toBe(taskbarLogoUrl);
  });
});
