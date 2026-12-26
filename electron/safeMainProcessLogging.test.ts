// @vitest-environment node
import os from 'node:os';
import { describe, expect, it, vi } from 'vitest';
import {
  patchConsoleWithSafeWrites,
  redactSensitiveText,
  sanitizeErrorTextForRenderer,
  sanitizePathForLog,
  sanitizeUrlForLog,
} from './safeMainProcessLogging';

describe('safeMainProcessLogging (AUD-104)', () => {
  it('redacts Bearer tokens, sk- keys, key=value secrets, JSON secrets, and os.homedir() in both slash forms', () => {
    const home = os.homedir().replace(/[\\/]+$/, '');
    const slashHome = home.replace(/\\/g, '/');
    const backslashHome = home.replace(/\//g, '\\');

    const input = [
      'auth header Bearer eyJhbGciOiJIUzI1NiJ9.secret.sig',
      'key=sk-1234567890abcdef',
      'apiKey=my-super-secret-value',
      '{"token":"secret-json-token","password":"pw123"}',
      `pathA=${backslashHome}\\AppData\\Roaming\\lifemanager\\config.json`,
      `pathB=${slashHome}/Documents/notes/secret.md`,
    ].join(' | ');

    const redacted = redactSensitiveText(input);
    expect(redacted).not.toContain('eyJhbGciOiJIUzI1NiJ9.secret.sig');
    expect(redacted).not.toContain('sk-1234567890abcdef');
    expect(redacted).not.toContain('my-super-secret-value');
    expect(redacted).not.toContain('secret-json-token');
    expect(redacted).not.toContain('pw123');
    expect(redacted).not.toContain(slashHome);
    expect(redacted).not.toContain(backslashHome);
    expect(redacted).toContain('Bearer [REDACTED]');
    expect(redacted).toContain('sk-[REDACTED]');
    expect(redacted).toContain('apiKey=[REDACTED]');
    expect(redacted).toContain('"token":"[REDACTED]"');
    expect(redacted).toContain('<USER_HOME>');
    expect(redactSensitiveText('Authorization: Bearer another-secret-token')).not.toContain('another-secret-token');
  });

  it('patchConsoleWithSafeWrites redacts string and Error args without mutating caller Error instances', () => {
    const errorCalls: unknown[][] = [];
    const fakeConsole = {
      log: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn((...args: unknown[]) => {
        errorCalls.push(args);
      }),
      debug: vi.fn(),
      trace: vi.fn(),
    };

    patchConsoleWithSafeWrites(fakeConsole);

    const originalError = new Error('Request failed with Bearer secret-bearer-xyz and sk-abcdef123456');
    const originalMessage = originalError.message;
    const originalStack = originalError.stack;

    fakeConsole.error('Failed token=topsecret999', originalError);

    // Caller's Error instance must remain untouched
    expect(originalError.message).toBe(originalMessage);
    expect(originalError.stack).toBe(originalStack);

    // Logged arguments are redacted
    expect(errorCalls).toHaveLength(1);
    expect(errorCalls[0]?.[0]).toBe('Failed token=[REDACTED]');
    const loggedErr = errorCalls[0]?.[1] as Error;
    expect(loggedErr).toBeInstanceOf(Error);
    expect(loggedErr).not.toBe(originalError);
    expect(loggedErr.message).not.toContain('secret-bearer-xyz');
    expect(loggedErr.message).not.toContain('sk-abcdef123456');
    expect(loggedErr.message).toContain('Bearer [REDACTED]');
    expect(loggedErr.message).toContain('sk-[REDACTED]');
  });

  it('sanitizes paths, URLs, and update error messages before sending to logs or renderer', () => {
    const home = os.homedir().replace(/[\\/]+$/, '');
    expect(sanitizePathForLog(`${home}/AppData/Roaming/lifemanager/media/meal.png`)).toBe(
      '.../media/meal.png',
    );
    expect(sanitizeUrlForLog('lifemanager-file://C/Users/alice/photo.png?token=secret123#frag')).toBe(
      'lifemanager-file://C/photo.png',
    );
    expect(sanitizeUrlForLog('https://updates.example.com/v2/latest.yml?sig=abc&key=123')).toBe(
      'https://updates.example.com/latest.yml',
    );

    const rawUpdateErr = new Error(
      'Download failed from https://cdn.example.com/app.exe?token=secretToken99 with Bearer abcdef\n    at Object.check (C:\\secret\\updater.js:12:4)',
    );
    const sanitized = sanitizeErrorTextForRenderer(rawUpdateErr);
    expect(sanitized).not.toContain('secretToken99');
    expect(sanitized).not.toContain('abcdef');
    expect(sanitized).not.toContain('updater.js');
    expect(sanitized).toContain('https://cdn.example.com/app.exe');
    expect(sanitized).toContain('Bearer [REDACTED]');

    expect(sanitizeErrorTextForRenderer(null)).toBe('检查更新失败，请稍后重试');
  });
});
