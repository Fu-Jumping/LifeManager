// @vitest-environment node
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AUXILIARY_WINDOW_QUERY_KEYS,
  assertMainWindowSender,
  assertSummaryExportWindowSender,
  assertTrustedMainOrFloatingSender,
  assertTrustedMainOrFocusAuxiliarySender,
  assertTrustedMainOrNotesExportSender,
  isAuxiliaryWindowUrl,
  isSummaryExportWindowSender,
  registerAuxiliaryWindowSender,
  registerMainWindowSender,
  resetIpcSenderRegistryForTests,
  resolveWindowSenderRole,
  setIpcSenderGuardBypassForTests,
  unregisterAuxiliaryWindowSender,
  unregisterMainWindowSender,
} from './ipcSenderGuard';

describe('AUD-020 ipcSenderGuard fail-closed contract', () => {
  const prevDevUrl = process.env.VITE_DEV_SERVER_URL;

  beforeEach(() => {
    process.env.VITE_DEV_SERVER_URL = 'http://localhost:5173';
    resetIpcSenderRegistryForTests();
  });

  afterEach(() => {
    resetIpcSenderRegistryForTests();
    if (prevDevUrl === undefined) {
      delete process.env.VITE_DEV_SERVER_URL;
    } else {
      process.env.VITE_DEV_SERVER_URL = prevDevUrl;
    }
  });

  it('assertMainWindowSender fails closed on {}, destroyed main window, missing frame, subframes, empty URL, auxiliary params, and untrusted origins', () => {
    const mainSender = {
      getURL: () => 'http://localhost:5173/',
      isDestroyed: () => false,
    };
    const floatingSender = {
      getURL: () => 'http://localhost:5173/?focusFloating=1',
      isDestroyed: () => false,
    };
    const notesExportSender = {
      getURL: () => 'http://localhost:5173/?notes-export=1&filePath=demo.md',
      isDestroyed: () => false,
    };
    const evilSender = {
      getURL: () => 'https://evil.example/',
      isDestroyed: () => false,
    };

    // Before any main window is registered
    expect(() => assertMainWindowSender({}, 'db:write')).toThrow(/未授权/);
    expect(() =>
      assertMainWindowSender({ sender: mainSender, senderFrame: { parent: null } }, 'db:write'),
    ).toThrow(/未授权/);

    registerMainWindowSender(mainSender);
    registerAuxiliaryWindowSender(floatingSender, 'focus-floating');
    registerAuxiliaryWindowSender(notesExportSender, 'notes-export');

    // Valid main window top-level frame passes
    expect(() =>
      assertMainWindowSender({ sender: mainSender, senderFrame: { parent: null } }, 'db:write'),
    ).not.toThrow();

    // Missing sender, missing frame, subframe, empty URL, wrong URL, auxiliary windows all reject
    expect(() => assertMainWindowSender({}, 'window-control:minimize')).toThrow(/未授权/);
    expect(() => assertMainWindowSender(null, 'window-control:minimize')).toThrow(/未授权/);
    expect(() => assertMainWindowSender({ sender: mainSender }, 'app:get-startup-snapshot')).toThrow(/缺少帧上下文/);
    expect(() =>
      assertMainWindowSender({ sender: mainSender, senderFrame: { parent: {} } }, 'app:before-quit-flush-done'),
    ).toThrow(/子框架/);
    expect(() =>
      assertMainWindowSender(
        { sender: floatingSender, senderFrame: { parent: null } },
        'focus-session:start',
      ),
    ).toThrow(/未授权/);
    expect(() =>
      assertMainWindowSender(
        { sender: notesExportSender, senderFrame: { parent: null } },
        'focus-log:mutate',
      ),
    ).toThrow(/未授权/);
    expect(() =>
      assertMainWindowSender({ sender: evilSender, senderFrame: { parent: null } }, 'db:write'),
    ).toThrow(/未授权/);

    // Main sender whose URL became empty or auxiliary also rejects
    const emptyUrlMain = { getURL: () => '', isDestroyed: () => false };
    registerMainWindowSender(emptyUrlMain);
    expect(() =>
      assertMainWindowSender({ sender: emptyUrlMain, senderFrame: { parent: null } }, 'db:write'),
    ).toThrow(/空页面地址/);

    const hijackedUrlMain = {
      getURL: () => 'http://localhost:5173/?focusFloating=1',
      isDestroyed: () => false,
    };
    registerMainWindowSender(hijackedUrlMain);
    expect(() =>
      assertMainWindowSender({ sender: hijackedUrlMain, senderFrame: { parent: null } }, 'db:write'),
    ).toThrow(/未授权/);

    // Destroyed main sender rejects
    let destroyed = false;
    const destroyingMain = { getURL: () => 'http://localhost:5173/', isDestroyed: () => destroyed };
    registerMainWindowSender(destroyingMain);
    destroyed = true;
    expect(() =>
      assertMainWindowSender({ sender: destroyingMain, senderFrame: { parent: null } }, 'db:write'),
    ).toThrow(/未授权/);

    // Unregister main sender rejects
    registerMainWindowSender(mainSender);
    unregisterMainWindowSender(mainSender);
    expect(() =>
      assertMainWindowSender({ sender: mainSender, senderFrame: { parent: null } }, 'db:write'),
    ).toThrow(/未授权/);
  });

  it('assertTrustedMainOrFloatingSender permits main & focusFloating=1 top-level frames and rejects notes-export=1, subframes, and unregistered senders', () => {
    const mainSender = {
      getURL: () => 'http://localhost:5173/',
      isDestroyed: () => false,
    };
    const floatingSender = {
      getURL: () => 'http://localhost:5173/?focusFloating=1',
      isDestroyed: () => false,
    };
    const notesExportSender = {
      getURL: () => 'http://localhost:5173/?notes-export=1&filePath=a.md',
      isDestroyed: () => false,
    };
    const genericAuxSender = {
      getURL: () => 'http://localhost:5173/',
      isDestroyed: () => false,
    };

    registerMainWindowSender(mainSender);
    registerAuxiliaryWindowSender(floatingSender, 'focus-floating');
    registerAuxiliaryWindowSender(notesExportSender, 'notes-export');
    registerAuxiliaryWindowSender(genericAuxSender, 'auxiliary');

    expect(() =>
      assertTrustedMainOrFloatingSender(
        { sender: mainSender, senderFrame: { parent: null } },
        'focus-session:get-snapshot',
      ),
    ).not.toThrow();
    expect(() =>
      assertTrustedMainOrFloatingSender(
        { sender: floatingSender, senderFrame: { parent: null } },
        'focus-floating:show',
      ),
    ).not.toThrow();

    expect(() =>
      assertTrustedMainOrFloatingSender(
        { sender: notesExportSender, senderFrame: { parent: null } },
        'focus-session:pause',
      ),
    ).toThrow(/未授权/);
    expect(() =>
      assertTrustedMainOrFloatingSender(
        { sender: genericAuxSender, senderFrame: { parent: null } },
        'app:get-startup-theme-snapshot',
      ),
    ).toThrow(/未授权/);
    expect(() =>
      assertTrustedMainOrFloatingSender(
        { sender: floatingSender, senderFrame: { parent: {} } },
        'focus-floating:hide',
      ),
    ).toThrow(/子框架/);
    expect(() =>
      assertTrustedMainOrFloatingSender({}, 'focus-floating:toggle'),
    ).toThrow(/未授权/);

    unregisterAuxiliaryWindowSender(floatingSender);
    expect(() =>
      assertTrustedMainOrFloatingSender(
        { sender: floatingSender, senderFrame: { parent: null } },
        'focus-floating:show',
      ),
    ).toThrow(/未授权/);
  });

  it('supports explicit opt-in test bypass only when setIpcSenderGuardBypassForTests(true) is called', () => {
    expect(() => assertMainWindowSender({}, 'db:write')).toThrow(/未授权/);
    setIpcSenderGuardBypassForTests(true);
    expect(() => assertMainWindowSender({}, 'db:write')).not.toThrow();
    expect(() => assertTrustedMainOrFloatingSender({}, 'focus-floating:show')).not.toThrow();
    setIpcSenderGuardBypassForTests(false);
    expect(() => assertMainWindowSender({}, 'db:write')).toThrow(/未授权/);
  });

  it('accepts packaged file:// dist/index.html only when exact path matches without auxiliary params', () => {
    delete process.env.VITE_DEV_SERVER_URL;
    const distUrl = `file:///${path.resolve('dist', 'index.html').replace(/\\/g, '/')}`;
    const mainFileSender = { getURL: () => distUrl, isDestroyed: () => false };
    registerMainWindowSender(mainFileSender);

    expect(() =>
      assertMainWindowSender({ sender: mainFileSender, senderFrame: { parent: null } }, 'db:write'),
    ).not.toThrow();
  });

  it('assertTrustedMainOrFocusAuxiliarySender permits main, focus-floating, and focus-lock-overlay while rejecting notes-export and mismatched URLs', () => {
    const mainSender = { getURL: () => 'http://localhost:5173/', isDestroyed: () => false };
    const floatingSender = { getURL: () => 'http://localhost:5173/?focusFloating=1', isDestroyed: () => false };
    const overlaySender = { getURL: () => 'http://localhost:5173/?focusLockOverlay=1&overlayKind=nudge', isDestroyed: () => false };
    const tamperedOverlaySender = { getURL: () => 'http://localhost:5173/', isDestroyed: () => false };
    const notesExportSender = { getURL: () => 'http://localhost:5173/?notes-export=1', isDestroyed: () => false };

    registerMainWindowSender(mainSender);
    registerAuxiliaryWindowSender(floatingSender, 'focus-floating');
    registerAuxiliaryWindowSender(overlaySender, 'focus-lock-overlay');
    registerAuxiliaryWindowSender(tamperedOverlaySender, 'focus-lock-overlay');
    registerAuxiliaryWindowSender(notesExportSender, 'notes-export');

    expect(() =>
      assertTrustedMainOrFocusAuxiliarySender({ sender: mainSender, senderFrame: { parent: null } }, 'focus-session:get-snapshot'),
    ).not.toThrow();
    expect(() =>
      assertTrustedMainOrFocusAuxiliarySender({ sender: floatingSender, senderFrame: { parent: null } }, 'focus-session:get-snapshot'),
    ).not.toThrow();
    expect(() =>
      assertTrustedMainOrFocusAuxiliarySender({ sender: overlaySender, senderFrame: { parent: null } }, 'app:get-startup-theme-snapshot'),
    ).not.toThrow();

    expect(() =>
      assertTrustedMainOrFocusAuxiliarySender({ sender: tamperedOverlaySender, senderFrame: { parent: null } }, 'focus-session:get-snapshot'),
    ).toThrow(/未授权/);
    expect(() =>
      assertTrustedMainOrFocusAuxiliarySender({ sender: notesExportSender, senderFrame: { parent: null } }, 'focus-session:get-snapshot'),
    ).toThrow(/未授权/);
    expect(() =>
      assertTrustedMainOrFocusAuxiliarySender({ sender: overlaySender, senderFrame: { parent: {} } }, 'focus-session:get-snapshot'),
    ).toThrow(/子框架/);
  });

  it('assertTrustedMainOrNotesExportSender permits main and notes-export=1 only while rejecting focus-floating and focus-lock-overlay', () => {
    const mainSender = { getURL: () => 'http://localhost:5173/', isDestroyed: () => false };
    const notesExportSender = { getURL: () => 'http://localhost:5173/?notes-export=1&filePath=a.md', isDestroyed: () => false };
    const overlaySender = { getURL: () => 'http://localhost:5173/?focusLockOverlay=1', isDestroyed: () => false };
    const floatingSender = { getURL: () => 'http://localhost:5173/?focusFloating=1', isDestroyed: () => false };

    registerMainWindowSender(mainSender);
    registerAuxiliaryWindowSender(notesExportSender, 'notes-export');
    registerAuxiliaryWindowSender(overlaySender, 'focus-lock-overlay');
    registerAuxiliaryWindowSender(floatingSender, 'focus-floating');

    expect(() =>
      assertTrustedMainOrNotesExportSender({ sender: mainSender, senderFrame: { parent: null } }, 'notes:read-file'),
    ).not.toThrow();
    expect(() =>
      assertTrustedMainOrNotesExportSender({ sender: notesExportSender, senderFrame: { parent: null } }, 'notes:read-file'),
    ).not.toThrow();
    expect(() =>
      assertTrustedMainOrNotesExportSender({ sender: overlaySender, senderFrame: { parent: null } }, 'notes:read-file'),
    ).toThrow(/未授权/);
    expect(() =>
      assertTrustedMainOrNotesExportSender({ sender: floatingSender, senderFrame: { parent: null } }, 'notes:read-file'),
    ).toThrow(/未授权/);
  });

  it('IPC-07 & IPC-09: exports shared AUXILIARY_WINDOW_QUERY_KEYS and resolves sender window roles accurately', () => {
    expect(AUXILIARY_WINDOW_QUERY_KEYS).toEqual([
      'notes-export',
      'summary-export',
      'focusFloating',
      'focusLockOverlay',
    ]);
    expect(isAuxiliaryWindowUrl('http://localhost:5173/')).toBe(false);
    expect(isAuxiliaryWindowUrl('http://localhost:5173/?focusFloating=1')).toBe(true);
    expect(isAuxiliaryWindowUrl('http://localhost:5173/?focusLockOverlay=1')).toBe(true);
    expect(isAuxiliaryWindowUrl('http://localhost:5173/?notes-export=1')).toBe(true);
    expect(isAuxiliaryWindowUrl('http://localhost:5173/?summary-export=1')).toBe(true);

    const mainSender = { getURL: () => 'http://localhost:5173/', isDestroyed: () => false };
    const floatingSender = { getURL: () => 'http://localhost:5173/?focusFloating=1', isDestroyed: () => false };
    const overlaySender = { getURL: () => 'http://localhost:5173/?focusLockOverlay=1', isDestroyed: () => false };
    const exportSender = { getURL: () => 'http://localhost:5173/?notes-export=1&filePath=a.md', isDestroyed: () => false };
    const summaryExportSender = { getURL: () => 'http://localhost:5173/?summary-export=1&jobId=j1', isDestroyed: () => false };
    const evilSender = { getURL: () => 'https://evil.example/', isDestroyed: () => false };

    registerMainWindowSender(mainSender);
    registerAuxiliaryWindowSender(floatingSender, 'focus-floating');
    registerAuxiliaryWindowSender(overlaySender, 'focus-lock-overlay');
    registerAuxiliaryWindowSender(exportSender, 'notes-export');
    registerAuxiliaryWindowSender(summaryExportSender, 'summary-export');

    expect(resolveWindowSenderRole(mainSender)).toBe('main');
    expect(resolveWindowSenderRole(floatingSender)).toBe('focus-floating');
    expect(resolveWindowSenderRole(overlaySender)).toBe('focus-lock-overlay');
    expect(resolveWindowSenderRole(exportSender)).toBe('notes-export');
    expect(resolveWindowSenderRole(summaryExportSender)).toBe('summary-export');
    expect(resolveWindowSenderRole(evilSender)).toBe('unknown');

    // Summary export guard permits only registered summary-export=1 top-level frames
    expect(isSummaryExportWindowSender({ sender: summaryExportSender, senderFrame: { parent: null } })).toBe(true);
    expect(() =>
      assertSummaryExportWindowSender(
        { sender: summaryExportSender, senderFrame: { parent: null } },
        'summary-export:get-job-payload',
      ),
    ).not.toThrow();
    expect(isSummaryExportWindowSender({ sender: mainSender, senderFrame: { parent: null } })).toBe(false);
    expect(isSummaryExportWindowSender({ sender: exportSender, senderFrame: { parent: null } })).toBe(false);
    expect(isSummaryExportWindowSender({ sender: summaryExportSender, senderFrame: { parent: {} } })).toBe(false);
    expect(() =>
      assertSummaryExportWindowSender(
        { sender: mainSender, senderFrame: { parent: null } },
        'summary-export:get-job-payload',
      ),
    ).toThrow(/未授权/);
    expect(() =>
      assertMainWindowSender(
        { sender: summaryExportSender, senderFrame: { parent: null } },
        'db:write',
      ),
    ).toThrow(/未授权/);

    // Unregistered senders must fail-closed to 'unknown' even with app or auxiliary URLs
    const unregisteredMainUrl = { getURL: () => 'http://localhost:5173/', isDestroyed: () => false };
    const unregisteredFloatUrl = { getURL: () => 'http://localhost:5173/?focusFloating=1', isDestroyed: () => false };
    expect(resolveWindowSenderRole(unregisteredMainUrl)).toBe('unknown');
    expect(resolveWindowSenderRole(unregisteredFloatUrl)).toBe('unknown');
  });
});
