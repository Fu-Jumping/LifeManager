// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

const exposedApis: Record<string, Record<string, unknown>> = {};

vi.mock('electron', () => ({
  contextBridge: {
    exposeInMainWorld: vi.fn((key: string, api: Record<string, unknown>) => {
      exposedApis[key] = api;
    }),
  },
  ipcRenderer: {
    on: vi.fn(),
    removeListener: vi.fn(),
    invoke: vi.fn(),
    send: vi.fn(),
    sendSync: vi.fn(),
  },
  webUtils: {
    getPathForFile: vi.fn(),
  },
}));

import { ipcRenderer } from 'electron';

describe('preload debug snapshot gating (AUD-105)', () => {
  const prevDevUrl = process.env.VITE_DEV_SERVER_URL;
  const prevVitest = process.env.VITEST;
  const prevFocusDebug = process.env.LM_ENABLE_FOCUS_DEBUG;

  afterEach(() => {
    delete (globalThis as { window?: unknown }).window;
    for (const key of Object.keys(exposedApis)) {
      delete exposedApis[key];
    }
    vi.mocked(ipcRenderer.invoke).mockClear();
    if (prevDevUrl !== undefined) process.env.VITE_DEV_SERVER_URL = prevDevUrl;
    else delete process.env.VITE_DEV_SERVER_URL;
    if (prevVitest !== undefined) process.env.VITEST = prevVitest;
    else delete process.env.VITEST;
    if (prevFocusDebug !== undefined) process.env.LM_ENABLE_FOCUS_DEBUG = prevFocusDebug;
    else delete process.env.LM_ENABLE_FOCUS_DEBUG;
    vi.resetModules();
  });

  it('omits focusFloatingGetDebugSnapshot in packaged file:// mode without LM_ENABLE_FOCUS_DEBUG and exposes it when enabled', async () => {
    delete process.env.VITE_DEV_SERVER_URL;
    delete process.env.VITEST;
    delete process.env.LM_ENABLE_FOCUS_DEBUG;

    // 1. Main window packaged file:// without debug flag -> omitted
    (globalThis as { window?: unknown }).window = {
      location: { protocol: 'file:', search: '' },
    };
    await import('./preload');
    expect(exposedApis.electronAPI?.focusFloatingGetDebugSnapshot).toBeUndefined();

    // 2. Focus floating window packaged file:// without debug flag -> omitted
    vi.resetModules();
    delete exposedApis.electronAPI;
    (globalThis as { window?: unknown }).window = {
      location: { protocol: 'file:', search: '?focusFloating=1' },
    };
    await import('./preload');
    expect(exposedApis.electronAPI?.focusFloatingGetDebugSnapshot).toBeUndefined();

    // 3. Packaged file:// WITH LM_ENABLE_FOCUS_DEBUG=1 -> exposed
    vi.resetModules();
    delete exposedApis.electronAPI;
    process.env.LM_ENABLE_FOCUS_DEBUG = '1';
    await import('./preload');
    expect(exposedApis.electronAPI?.focusFloatingGetDebugSnapshot).toBeTypeOf('function');

    // 4. Packaged file:// WITH spoofed VITE_DEV_SERVER_URL and WITHOUT LM_ENABLE_FOCUS_DEBUG -> still omitted
    vi.resetModules();
    delete exposedApis.electronAPI;
    delete process.env.LM_ENABLE_FOCUS_DEBUG;
    process.env.VITE_DEV_SERVER_URL = 'https://evil.example:9999';
    (globalThis as { window?: unknown }).window = {
      location: { protocol: 'file:', search: '' },
    };
    await import('./preload');
    expect(exposedApis.electronAPI?.focusFloatingGetDebugSnapshot).toBeUndefined();

    vi.resetModules();
    delete exposedApis.electronAPI;
    (globalThis as { window?: unknown }).window = {
      location: { protocol: 'file:', search: '?focusFloating=1' },
    };
    await import('./preload');
    expect(exposedApis.electronAPI?.focusFloatingGetDebugSnapshot).toBeUndefined();
  });

  it('forwards optional options to aiAgentListPending (AI-146) and optional binding to aiSecretSave', async () => {
    (globalThis as { window?: unknown }).window = {
      location: { protocol: 'file:', search: '' },
    };
    await import('./preload');

    const listPending = exposedApis.electronAPI?.aiAgentListPending as (
      sessionId?: string,
      options?: { incognito?: boolean },
    ) => Promise<unknown>;
    await listPending('s1');
    expect(ipcRenderer.invoke).toHaveBeenLastCalledWith('ai:agent-pending-list', 's1');
    await listPending('incognito:1', { incognito: true });
    expect(ipcRenderer.invoke).toHaveBeenLastCalledWith('ai:agent-pending-list', 'incognito:1', {
      incognito: true,
    });

    const secretSave = exposedApis.electronAPI?.aiSecretSave as (
      apiKey: string,
      binding?: { providerPreset: string; endpointKey: string } | null,
    ) => Promise<unknown>;
    await secretSave('sk-test');
    expect(ipcRenderer.invoke).toHaveBeenLastCalledWith('ai-secret:save', 'sk-test');
    await secretSave('sk-test', {
      providerPreset: 'openai',
      endpointKey: 'https://api.openai.com/v1',
    });
    expect(ipcRenderer.invoke).toHaveBeenLastCalledWith('ai-secret:save', 'sk-test', {
      providerPreset: 'openai',
      endpointKey: 'https://api.openai.com/v1',
    });
  });
});
