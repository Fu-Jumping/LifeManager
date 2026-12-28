export type StatisticsExportRangeType = 'today' | 'week' | 'month' | 'year' | 'custom';

export const APP_BRAND_NAME = '青竹';
export const APP_BRAND_SUBTITLE = '个人成长与日常推进桌面';
export const APP_BRAND_EN_NAME = 'Qingzhu';
export const APP_USER_MODEL_ID = 'cn.qingzhuapp.desktop';
export const APP_LEGACY_USER_MODEL_ID = 'com.lifemanager.app';
export const APP_OFFICIAL_WEBSITE_URL = 'https://qingzhuapp.cn';
export const APP_GITHUB_REPO_URL = 'https://github.com/Fu-Jumping/LifeManager';
export const APP_PERSISTED_USER_DATA_DIR_NAME = 'lifemanager';
export const APP_DEFAULT_DOCUMENTS_DIR_NAME = '青竹';
export const APP_LEGACY_DOCUMENTS_DIR_NAME = 'LifeManager';
export const APP_BACKUP_FILENAME_PREFIX = 'qingzhu-backup';
export const FOCUS_GUARD_BRAND_NAME = '青竹 专注守卫';
export const FOCUS_GUARD_EXPORT_DIR_NAME = 'Qingzhu-Focus-Guard';
export const FOCUS_GUARD_LEGACY_EXPORT_DIR_NAME = 'LifeManager-Focus-Guard';

export const STATISTICS_RANGE_EXPORT_LABELS: Readonly<Record<StatisticsExportRangeType, string>> = {
  today: '今日',
  week: '本周',
  month: '本月',
  year: '本年',
  custom: '自定义',
};

export const buildDailySummaryExportFileName = (date: string): string =>
  `${APP_BRAND_NAME}_每日总结_${date}.png`;

export const buildWeeklyReviewExportFileName = (token: string): string =>
  `${APP_BRAND_NAME}_周回顾_${token}.png`;

export const buildStatisticsExportFileName = (
  rangeType: StatisticsExportRangeType,
  fileNameToken: string,
): string =>
  `${APP_BRAND_NAME}_数据统计_${STATISTICS_RANGE_EXPORT_LABELS[rangeType]}_${fileNameToken}.png`;

export const buildBackupExportBaseName = (timestamp: string): string =>
  `${APP_BACKUP_FILENAME_PREFIX}-${timestamp}`;
