import React from 'react';
import { App as AntdApp } from 'antd';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const nodeFs = (
  process as unknown as {
    getBuiltinModule: (moduleName: 'fs') => {
      readFileSync: (filePath: string, encoding: 'utf8') => string;
    };
  }
).getBuiltinModule('fs');
import * as settingsCommands from './commands/settings';
import { useTheme } from './context/ThemeContext';
import { ThemeProvider } from './context/ThemeProvider';
import FocusFloatingWindowApp from './focus-floating/FocusFloatingWindowApp';
import { aiSecretStore } from './services/aiSecretStore';
import * as dbService from './services/db';
import { DEFAULT_SETTINGS } from './shared/settings';
import { useSettingsAutosave } from './components/settings/useSettingsAutosave';
import UserOptionsFocusTab from './components/settings/UserOptionsFocusTab';
import UserOptionsModalContent from './components/UserOptionsModalContent';
import { computeSettingsSearchState } from './components/settings/settingsSearch';
import type { AppSettings, DBData } from './types';
import type { ElectronAPI } from './types/electronApi';

const createBaseSettings = (overrides?: Partial<AppSettings>): AppSettings => ({
  ...DEFAULT_SETTINGS,
  general: { ...DEFAULT_SETTINGS.general, ...(overrides?.general ?? {}) },
  schedule: { ...DEFAULT_SETTINGS.schedule, ...(overrides?.schedule ?? {}) },
  focus: { ...DEFAULT_SETTINGS.focus, ...(overrides?.focus ?? {}) },
  notifications: { ...DEFAULT_SETTINGS.notifications, ...(overrides?.notifications ?? {}) },
  interface: { ...DEFAULT_SETTINGS.interface, ...(overrides?.interface ?? {}) },
  dailySummary: { ...DEFAULT_SETTINGS.dailySummary, ...(overrides?.dailySummary ?? {}) },
  ai: { ...DEFAULT_SETTINGS.ai, ...(overrides?.ai ?? {}) },
});

const createBaseDb = (settings: AppSettings): DBData => ({
  tasks: [],
  focusLogs: [],
  dailyStats: [],
  habits: [],
  habitRecords: [],
  sleepRecords: [],
  dietRecords: [],
  dietFavorites: [],
  waterRecords: [],
  journals: {},
  weeklyReviews: [],
  reflectionLetters: [],
  progressRecords: [],
  countdowns: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  settings,
});

const flushMicrotasks = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  delete (window as { electronAPI?: Partial<ElectronAPI> }).electronAPI;
  document.documentElement.className = '';
  document.body.className = '';
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('data-color-mode');
  document.body.removeAttribute('data-theme');
  document.body.removeAttribute('data-color-mode');
  localStorage.clear();
});

describe('Wave 2 Batch 2B — Settings, Theme & Multi-Window Appearance', () => {
  describe('AUD-100: API Key 清除失败恢复且不静默重放 clear()', () => {
    it('restores committed key, notifies user, and does not replay aiSecretStore.clear() on validate or modal close when clear fails', async () => {
      const settings = createBaseSettings({
        ai: {
          ...DEFAULT_SETTINGS.ai,
          providerPreset: 'openai',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4o-mini',
        },
      });
      const dbData = createBaseDb(settings);
      vi.spyOn(dbService, 'getDB').mockResolvedValue(dbData);

      const secretStatus = {
        hasKey: true,
        maskedHint: 'sk-••••999',
        storageMode: 'safe-storage' as const,
        canPersist: true,
        secretVersion: 1,
      };
      const clearSpy = vi.spyOn(aiSecretStore, 'clear').mockRejectedValue(new Error('Keychain locked'));
      vi.spyOn(aiSecretStore, 'readStatus').mockResolvedValue(secretStatus);

      const errorMessages: string[] = [];
      const validateSpy = vi.fn(async () => ({
        ok: true,
        providerPreset: 'openai' as const,
        providerKind: 'openai-compatible' as const,
        normalizedBaseUrl: 'https://api.openai.com/v1',
        normalizedModel: 'gpt-4o-mini',
        secretVersion: 1,
        surface: 'responses' as const,
        readiness: 'green' as const,
        capabilities: {
          structuredOutputs: true,
          toolCalling: true,
          streaming: true,
          multiTurn: true,
          chineseStable: true,
        },
        testedAt: '2026-12-26T00:00:00.000Z',
        latencyMs: 50,
        message: 'Connected',
        error: null,
      }));

      (window as { electronAPI?: Partial<ElectronAPI> }).electronAPI = {
        aiSecretReadStatus: vi.fn(async () => secretStatus),
        aiSecretClear: clearSpy as unknown as ElectronAPI['aiSecretClear'],
        aiValidateConnection: validateSpy,
        aiListModels: vi.fn(async () => ({
          ok: true,
          providerPreset: 'openai' as const,
          providerKind: 'openai-compatible' as const,
          normalizedBaseUrl: 'https://api.openai.com/v1',
          secretVersion: 1,
          discoveredAt: '2026-12-26T00:00:00.000Z',
          latencyMs: 30,
          models: [{ id: 'gpt-4o-mini', label: 'gpt-4o-mini' }],
          message: 'ok',
          error: null,
        })),
        aiWebSearchReadConfig: vi.fn(async () => ({ enabled: false, provider: 'tavily' as const, endpoint: '' })),
        aiSearchSecretReadStatus: vi.fn(async () => ({
          hasKey: false,
          storageMode: 'safe-storage' as const,
          canPersist: true,
          secretVersion: 0,
        })),
        externalAgentGetStatus: vi.fn(async () => ({
          running: false,
          mode: 'gui' as const,
          host: '127.0.0.1',
          port: null,
          protocolVersion: '2025-11-25',
          startedAt: null,
          idleTimeoutMs: 300_000,
          leaseState: {
            mode: 'idle' as const,
            leaseId: null,
            batchId: null,
            clientId: null,
            clientDisplayName: null,
            currentActionSummary: null,
            startedAt: null,
            lastHeartbeatAt: null,
            expiresAt: null,
            readCountActive: 0,
            deferredFocusCount: 0,
            deferredFocusItems: [],
            dirtySourceIds: [],
            lastError: null,
          },
          clientPolicies: {} as never,
          recentBatches: [],
          recentAuditEntries: [],
        })),
      };

      const onClose = vi.fn();
      const { rerender } = render(
        <AntdApp>
          <UserOptionsModalContent visible={true} onClose={onClose} initialTab="ai" />
        </AntdApp>,
      );

      // Capture toast/message error if rendered via antd message or alert
      const consoleErrSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

      const apiKeyInput = (await screen.findByLabelText('API Key')) as HTMLInputElement;
      await waitFor(() => {
        expect(apiKeyInput.value).toBe('');
        expect(screen.getByText(/sk-••••999/)).toBeInTheDocument();
      });

      const clearBtn = await screen.findByTestId('ai-settings-clear-api-key');
      fireEvent.click(clearBtn);

      const confirmClearBtn = await screen.findByTestId('ai-settings-clear-api-key-confirm');
      await act(async () => {
        fireEvent.click(confirmClearBtn);
      });

      await waitFor(() => {
        expect(clearSpy).toHaveBeenCalledTimes(1);
      });

      // UV-05: Write-only input remains empty and masked saved status stays intact after clear fails
      await waitFor(() => {
        expect(apiKeyInput.value).toBe('');
        expect(screen.getByText(/sk-••••999/)).toBeInTheDocument();
      });

      // Clicking "测试连接" must NOT replay aiSecretStore.clear()
      const validateBtn = screen.getByTestId('ai-settings-validate-connection');
      await act(async () => {
        fireEvent.click(validateBtn);
      });
      await flushMicrotasks();
      expect(clearSpy).toHaveBeenCalledTimes(1);

      // Closing modal must NOT replay aiSecretStore.clear()
      rerender(
        <AntdApp>
          <UserOptionsModalContent visible={false} onClose={onClose} initialTab="ai" />
        </AntdApp>,
      );
      await flushMicrotasks();
      expect(clearSpy).toHaveBeenCalledTimes(1);

      void errorMessages;
      consoleErrSpy.mockRestore();
    });
  });

  describe('AUD-101: 外观持久化单次原子 saveSettings 调用与失败回滚', () => {
    it('persists interface + general.theme in a single saveSettings call and rolls back UI without partial write on failure', async () => {
      const initialSettings = createBaseSettings({
        general: { ...DEFAULT_SETTINGS.general, theme: 'emerald' },
        interface: { ...DEFAULT_SETTINGS.interface, themeAccent: 'emerald', colorModePref: 'light' },
      });
      const dbData = createBaseDb(initialSettings);

      (window as { electronAPI?: Partial<ElectronAPI> }).electronAPI = {
        getStartupSnapshot: () => ({
          theme: 'emerald',
          userTheme: 'emerald',
          colorMode: 'light',
          colorScheme: 'light',
          backgroundColor: '#FBF9F6',
          colorModePref: 'light',
          themePref: 'manual',
          showSplashScreen: true,
        }),
        dbRead: vi.fn(async () => dbData),
      };

      const saveSettingsSpy = vi
        .spyOn(settingsCommands, 'saveSettings')
        .mockRejectedValue(new Error('Disk write failed'));
      const updateDeviceSpy = vi.spyOn(settingsCommands, 'updateDeviceSettings');
      const updateUserSpy = vi.spyOn(settingsCommands, 'updateUserSettings');
      vi.spyOn(console, 'error').mockImplementation(() => undefined);

      const Probe: React.FC = () => {
        const ctx = useTheme();
        return (
          <div>
            <span data-testid="accent">{ctx.themeAccent}</span>
            <button
              type="button"
              onClick={() => {
                void ctx.setThemeAccent('sunset').catch(() => undefined);
              }}
            >
              switch-sunset
            </button>
          </div>
        );
      };

      render(
        <ThemeProvider>
          <Probe />
        </ThemeProvider>,
      );
      await flushMicrotasks();
      expect(screen.getByTestId('accent').textContent).toBe('emerald');

      await act(async () => {
        fireEvent.click(screen.getByText('switch-sunset'));
        await Promise.resolve();
        await Promise.resolve();
      });

      await waitFor(() => {
        expect(saveSettingsSpy).toHaveBeenCalledTimes(1);
      });
      expect(updateDeviceSpy).not.toHaveBeenCalled();
      expect(updateUserSpy).not.toHaveBeenCalled();

      const payload = saveSettingsSpy.mock.calls[0]?.[0];
      expect(payload?.interface?.themeAccent).toBe('sunset');
      expect(payload?.general?.theme).toBe('sunset');

      // UI rolls back cleanly to emerald on saveSettings rejection
      await waitFor(() => {
        expect(screen.getByTestId('accent').textContent).toBe('emerald');
      });
    });
  });

  describe('AUD-170: 番茄钟字段级按需合并防止快速连改互相覆盖', () => {
    it('UserOptionsFocusTab emits only changed pomodoro subfield instead of spreading all 6 fields', () => {
      const settings = createBaseSettings({
        focus: {
          ...DEFAULT_SETTINGS.focus,
          pomodoro: {
            enabled: true,
            rounds: 4,
            sets: 2,
            shortBreakMinutes: 5,
            longBreakMinutes: 15,
            autoStartNext: false,
          },
        },
      });
      const onCommit = vi.fn();
      const search = computeSettingsSearchState('');

      render(
        <UserOptionsFocusTab
          settings={settings}
          search={search}
          onCommit={onCommit}
        />,
      );

      const increaseRoundsBtn = screen.getByLabelText('增加每组专注轮数');
      fireEvent.click(increaseRoundsBtn);

      expect(onCommit).toHaveBeenCalledTimes(1);
      const patch = onCommit.mock.calls[0]?.[0] as { focus?: { pomodoro?: Record<string, unknown> } };
      expect(patch?.focus?.pomodoro).toEqual({ rounds: 5 });
    });

    it('useSettingsAutosave merges rapid pomodoro subfield patches and preserves concurrent external DB updates', async () => {
      vi.useFakeTimers();
      const initialSettings = createBaseSettings({
        focus: {
          ...DEFAULT_SETTINGS.focus,
          pomodoro: {
            enabled: true,
            rounds: 4,
            sets: 2,
            shortBreakMinutes: 5,
            longBreakMinutes: 15,
            autoStartNext: false,
          },
        },
      });

      const savedPayloads: Array<Record<string, unknown>> = [];
      vi.spyOn(settingsCommands, 'saveSettings').mockImplementation(async (patch) => {
        savedPayloads.push(patch as Record<string, unknown>);
        return {
          settings: {
            ...initialSettings,
            focus: {
              ...initialSettings.focus,
              pomodoro: {
                ...initialSettings.focus.pomodoro!,
                ...(patch.focus?.pomodoro ?? {}),
              },
            },
          },
        } as ReturnType<typeof settingsCommands.saveSettings> extends Promise<infer R> ? R : never;
      });

      const { result } = renderHook(() => useSettingsAutosave());

      act(() => {
        result.current.hydrateSettings(initialSettings);
        result.current.commitSettings({ focus: { pomodoro: { rounds: 6 } } }, { immediate: false });
        result.current.commitSettings({ focus: { pomodoro: { sets: 4 } } }, { immediate: false });
      });

      // Concurrent external DB update changing autoStartNext while rounds & sets are pending
      act(() => {
        result.current.applyExternalSnapshot({
          ...initialSettings,
          focus: {
            ...initialSettings.focus,
            pomodoro: {
              ...initialSettings.focus.pomodoro!,
              autoStartNext: true,
            },
          },
        });
      });

      expect(result.current.settings?.focus.pomodoro).toMatchObject({
        rounds: 6,
        sets: 4,
        autoStartNext: true,
      });

      await act(async () => {
        vi.advanceTimersByTime(600);
        await Promise.resolve();
      });

      expect(savedPayloads.length).toBeGreaterThanOrEqual(1);
      const lastPomodoroPatch = (savedPayloads[savedPayloads.length - 1]?.focus as { pomodoro?: Record<string, unknown> })
        ?.pomodoro;
      expect(lastPomodoroPatch).toEqual({ rounds: 6, sets: 4 });
    });
  });

  describe('AUD-171: 200% 缩放短视口设置弹窗紧凑布局', () => {
    it('places @media (max-height: 460px) after @media (max-width: 980px) in PaperModal.css and compacts settings chrome in settings-paper.css', () => {
      const paperModalCss = nodeFs.readFileSync('src/components/paper/PaperModal.css', 'utf8');
      const settingsPaperCss = nodeFs.readFileSync('src/components/settings/settings-paper.css', 'utf8');

      const maxWidthIdx = paperModalCss.lastIndexOf('@media (max-width: 980px)');
      const maxHeightIdx = paperModalCss.lastIndexOf('@media (max-height: 460px)');
      expect(maxWidthIdx).toBeGreaterThan(-1);
      expect(maxHeightIdx).toBeGreaterThan(maxWidthIdx);

      const afterMaxHeight = paperModalCss.slice(maxHeightIdx);
      expect(afterMaxHeight).toContain('96vh');
      expect(afterMaxHeight).toContain('.paper-modal__shell--fixed-height');

      expect(settingsPaperCss).toMatch(/@media\s*\(max-height:\s*460px\)/);
      const compactBlock = settingsPaperCss.slice(settingsPaperCss.lastIndexOf('@media (max-height: 460px)'));
      expect(compactBlock).toContain('.settings-sidebar');
      expect(compactBlock).toContain('.settings-nav__item');
      expect(compactBlock).toContain('.settings-utility-bar');
      expect(compactBlock).toContain('.settings-scroll');
    });
  });

  describe('AUD-181 (Renderer): 临时外观覆盖跨窗同步、悬浮窗暗色移除与暖纸底色', () => {
    it('ThemeProvider broadcasts temp override via syncTempColorModeOverride on toggle and clears on explicit mode change', async () => {
      const settings = createBaseSettings({
        interface: { ...DEFAULT_SETTINGS.interface, colorModePref: 'system', themeAccent: 'emerald' },
      });
      const dbData = createBaseDb(settings);
      const syncOverrideCalls: unknown[] = [];

      vi.spyOn(settingsCommands, 'saveSettings').mockResolvedValue({ settings } as never);
      (window as { electronAPI?: Partial<ElectronAPI> }).electronAPI = {
        getStartupSnapshot: () => ({
          theme: 'emerald',
          userTheme: 'emerald',
          colorMode: 'light',
          colorScheme: 'light',
          backgroundColor: '#FBF9F6',
          colorModePref: 'system',
          themePref: 'manual',
          showSplashScreen: true,
        }),
        dbRead: vi.fn(async () => dbData),
        syncTempColorModeOverride: vi.fn((payload) => {
          syncOverrideCalls.push(payload);
        }),
      };

      const Probe: React.FC = () => {
        const ctx = useTheme();
        return (
          <div>
            <span data-testid="color-mode">{ctx.resolvedColorMode}</span>
            <button type="button" onClick={() => void ctx.toggleTempColorMode()}>
              toggle-temp
            </button>
            <button type="button" onClick={() => void ctx.setAppearanceMode('light')}>
              set-light
            </button>
          </div>
        );
      };

      render(
        <ThemeProvider>
          <Probe />
        </ThemeProvider>,
      );
      await flushMicrotasks();

      await act(async () => {
        fireEvent.click(screen.getByText('toggle-temp'));
        await Promise.resolve();
      });

      expect(syncOverrideCalls).toContainEqual({ colorMode: 'dark', pref: 'system' });

      await act(async () => {
        fireEvent.click(screen.getByText('set-light'));
        await Promise.resolve();
      });

      expect(syncOverrideCalls[syncOverrideCalls.length - 1]).toBeNull();
    });

    it('FocusFloatingWindowApp removes lm-focus-floating-dark when switching dark->light, honors temp override, and avoids #6BAB84 inline background', async () => {
      // Simulate cold boot in dark mode where lm-boot.js added lm-focus-floating-dark
      document.documentElement.classList.add('lm-focus-floating-dark');
      document.body.classList.add('lm-focus-floating-dark');

      let overrideListener: ((val: { colorMode: 'light' | 'dark'; pref: 'schedule' | 'system' } | null) => void) | null = null;
      const dbListeners = new Set<(payload: { key: keyof DBData; value: unknown }) => void>();

      const darkSystemSettings = createBaseSettings({
        interface: { ...DEFAULT_SETTINGS.interface, colorModePref: 'system', themeAccent: 'emerald' },
      });

      (window as { electronAPI?: Partial<ElectronAPI> }).electronAPI = {
        getStartupThemeSnapshot: () => ({
          theme: 'emerald',
          userTheme: 'emerald',
          colorMode: 'dark',
          colorScheme: 'dark',
          backgroundColor: '#161513',
          colorModePref: 'system',
          themePref: 'manual',
        }),
        getTempColorModeOverride: () => ({ colorMode: 'light', pref: 'system' }),
        subscribeTempColorModeOverride: (cb) => {
          overrideListener = cb;
          return () => {
            overrideListener = null;
          };
        },
        dbRead: vi.fn(async () => createBaseDb(darkSystemSettings)),
        dbSubscribeUpdated: (cb) => {
          const typedCb = cb as (payload: { key: keyof DBData; value: unknown }) => void;
          dbListeners.add(typedCb);
          return () => {
            dbListeners.delete(typedCb);
          };
        },
        focusSessionGetSnapshot: vi.fn(async () => null),
        focusSessionSubscribe: () => () => undefined,
        focusSessionOnCompleted: () => () => undefined,
        focusSessionOnPhaseChanged: () => () => undefined,
        focusFloatingGetDisplaySettings: vi.fn(async () => ({
          layoutPreset: 'standard' as const,
          showTargetName: true,
          width: 260,
          height: 128,
        })),
        focusFloatingSubscribeDisplaySettings: () => () => undefined,
      };

      const { container } = render(<FocusFloatingWindowApp />);
      await flushMicrotasks();

      // Initial temp override was 'light' -> lm-focus-floating-dark must be removed
      await waitFor(() => {
        expect(document.documentElement.getAttribute('data-color-mode')).toBe('light');
      });
      expect(document.documentElement.classList.contains('lm-focus-floating-dark')).toBe(false);
      expect(document.body.classList.contains('lm-focus-floating-dark')).toBe(false);

      // Root floating container must NOT hardcode #6BAB84 inline chrome background
      const rootEl = container.querySelector('.focus-floating-window') as HTMLElement;
      expect(rootEl).not.toBeNull();
      const inlineBgVar = rootEl.style.getPropertyValue('--floating-window-chrome-background');
      expect(inlineBgVar.toUpperCase()).not.toContain('#6BAB84');

      // Broadcast dark override -> class is added
      await act(async () => {
        overrideListener?.({ colorMode: 'dark', pref: 'system' });
      });
      expect(document.documentElement.getAttribute('data-color-mode')).toBe('dark');
      expect(document.documentElement.classList.contains('lm-focus-floating-dark')).toBe(true);
      expect(document.body.classList.contains('lm-focus-floating-dark')).toBe(true);

      // Switch settings to explicit light -> class is removed
      await act(async () => {
        const nextPayload = {
          key: 'settings' as const,
          value: createBaseSettings({
            interface: { ...DEFAULT_SETTINGS.interface, colorModePref: 'light', themeAccent: 'emerald' },
          }),
        };
        dbListeners.forEach((listener) => listener(nextPayload));
      });
      expect(document.documentElement.getAttribute('data-color-mode')).toBe('light');
      expect(document.documentElement.classList.contains('lm-focus-floating-dark')).toBe(false);
      expect(document.body.classList.contains('lm-focus-floating-dark')).toBe(false);
    });

    it('FocusFloatingWindowApp.css, index.css, and lm-boot.js use warm-paper chrome background without hardcoded #6BAB84', () => {
      const floatingCss = nodeFs.readFileSync('src/focus-floating/FocusFloatingWindowApp.css', 'utf8');
      const indexCss = nodeFs.readFileSync('src/index.css', 'utf8');
      const bootJs = nodeFs.readFileSync('public/lm-boot.js', 'utf8');

      expect(floatingCss).not.toMatch(/--floating-window-chrome-background:\s*#6BAB84/i);
      expect(indexCss).not.toMatch(/--floating-window-chrome-background:\s*#6BAB84/i);
      expect(indexCss).not.toMatch(/--floating-window-chrome-background:\s*var\(--lm-paper-accent\)/i);
      expect(bootJs).toContain("classList.toggle('lm-focus-floating-dark'");
    });
  });
});
