import { describe, expect, it } from 'vitest';
import { toAppUserFriendlyError, toBackupUserWarning, toSettingsUserFriendlyWarning } from './userFacingErrors';

describe('userFacingErrors', () => {
  it('strips Electron IPC wrapper prefix and translates English FS/notes/journal errors', () => {
    expect(
      toAppUserFriendlyError(
        new Error("Error invoking remote method 'notes:read': Error: ENOENT: no such file or directory"),
      ),
    ).toBe('找不到对应的文件或文件夹，可能已被移动或删除。');

    expect(toAppUserFriendlyError('Note target does not exist')).toBe(
      '找不到对应的笔记或文件夹，可能已被移除。',
    );
    expect(toAppUserFriendlyError('Invalid journal date')).toBe(
      '日记日期格式不正确，请重新选择日期。',
    );
    expect(toAppUserFriendlyError('Only .md files are supported')).toBe(
      '仅支持导入 Markdown (.md) 格式的文件。',
    );
  });

  it('translates backup ZIP, SQLite, and internal schema errors without exposing internal file names', () => {
    const zipMsg = toAppUserFriendlyError('Invalid ZIP archive: CRC32 mismatch');
    expect(zipMsg).toContain('备份压缩包损坏');
    expect(zipMsg).not.toContain('CRC32');

    const dbMsg = toAppUserFriendlyError('备份数据库完整性校验失败（PRAGMA quick_check 未通过）');
    expect(dbMsg).toContain('备份文件不完整或已损坏');
    expect(dbMsg).not.toContain('PRAGMA');

    const tableMsg = toAppUserFriendlyError('备份数据库缺少必要数据表：settings_kv');
    expect(tableMsg).toContain('缺少必要的记录内容');
    expect(tableMsg).not.toContain('settings_kv');
  });

  it('preserves API Key and Base URL in AI settings errors while blocking raw English stack/network errors', () => {
    expect(toAppUserFriendlyError('AI API Key is required')).toBe('请先输入 API Key 再保存。');
    expect(toAppUserFriendlyError('network:fetch')).toBe('网络连接失败，请检查网络或 Base URL 后重试。');
    expect(toAppUserFriendlyError('HTTP 401 unauthorized')).toBe('API Key 无效或已过期，请核对后重试。');
    expect(toAppUserFriendlyError('Something totally unknown in English', '备用中文提示')).toBe('备用中文提示');
  });

  it('translates gateway/endpoint/provider settings warnings into plain Chinese', () => {
    const gw = toSettingsUserFriendlyWarning(
      '当前 Base URL 不属于所选 provider 的官方 endpoint，已按网关/兼容渠道处理。',
    );
    expect(gw).toContain('Base URL');
    expect(gw).not.toMatch(/provider|endpoint/i);

    const compat = toSettingsUserFriendlyWarning(
      '当前使用兼容回退链路，严格结构化输出和工具调用按受限处理。',
    );
    expect(compat).toContain('兼容模式');
    expect(compat).not.toContain('兼容回退链路');

    const backupWarn = toBackupUserWarning(
      '此备份来自旧版 JSON 存储模式，不包含 AI 画像与离散记忆表。',
    );
    expect(backupWarn).toContain('早期版本');
    expect(backupWarn).not.toContain('离散记忆表');
  });

  it('A-FE-06: strips mid-string IPC prefixes, maps SQLITE_*/EROFS/EXDEV, and redacts credentials/paths across all helpers', () => {
    expect(
      toAppUserFriendlyError("同步失败：Error invoking remote method 'db:save': SQLITE_CORRUPT"),
    ).toContain('可能已损坏');
    expect(toAppUserFriendlyError('SQLITE_READONLY')).toContain('只读状态');
    expect(toAppUserFriendlyError('SQLITE_FULL')).toContain('磁盘空间不足');
    expect(toAppUserFriendlyError('EROFS: read-only file system')).toContain('只读状态');
    expect(toAppUserFriendlyError('EXDEV: cross-device link')).toContain('跨磁盘');

    const redactedApp = toAppUserFriendlyError('导出失败：访问密钥 sk-proj-1234567890abcdef 路径 /tmp/export.pdf');
    expect(redactedApp).not.toContain('sk-proj-1234567890abcdef');
    expect(redactedApp).not.toContain('/tmp/export.pdf');
    expect(redactedApp).toContain('[已隐藏凭据]');
    expect(redactedApp).toContain('[本地路径]');

    const redactedSettings = toSettingsUserFriendlyWarning(
      '告警：Error invoking remote method \'ai:probe\': 凭据 Basic dXNlcjpwYXNzd29yZA== 地址 \\\\nas\\cfg\\ai.json',
    );
    expect(redactedSettings).not.toContain('Error invoking remote method');
    expect(redactedSettings).not.toContain('dXNlcjpwYXNzd29yZA==');
    expect(redactedSettings).not.toContain('\\\\nas\\cfg\\ai.json');

    const redactedBackup = toBackupUserWarning(
      '提示：备份目录 C:\\Users\\alice\\backup.zip 与密钥 ghp_1234567890abcdefghijklmnop',
    );
    expect(redactedBackup).not.toContain('C:\\Users\\alice\\backup.zip');
    expect(redactedBackup).not.toContain('ghp_1234567890abcdefghijklmnop');
  });
});
