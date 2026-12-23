import { afterEach, describe, expect, it, vi } from 'vitest';
import { aiClientService, createAIClientService } from './aiClient';

describe('aiClientService', () => {
  const originalElectronAPI = window.electronAPI;

  afterEach(() => {
    window.electronAPI = originalElectronAPI;
    vi.restoreAllMocks();
  });

  it('invokes window.electronAPI.aiCancelRun with trimmed runId', async () => {
    const aiCancelRun = vi.fn(async () => true);
    window.electronAPI = {
      ...(originalElectronAPI ?? {}),
      aiCancelRun,
    } as typeof window.electronAPI;

    const cancelled = await aiClientService.cancelRun('  run-123  ');

    expect(cancelled).toBe(true);
    expect(aiCancelRun).toHaveBeenCalledWith('run-123');
  });

  it('returns false for blank runIds without calling IPC', async () => {
    const aiCancelRun = vi.fn(async () => true);
    window.electronAPI = {
      ...(originalElectronAPI ?? {}),
      aiCancelRun,
    } as typeof window.electronAPI;

    expect(await createAIClientService().cancelRun('   ')).toBe(false);
    expect(aiCancelRun).not.toHaveBeenCalled();
  });

  it('returns false cleanly when bridge is absent or rejects', async () => {
    window.electronAPI = undefined as unknown as typeof window.electronAPI;
    expect(await aiClientService.cancelRun('run-1')).toBe(false);

    window.electronAPI = {
      aiCancelRun: vi.fn(async () => {
        throw new Error('ipc closed');
      }),
    } as unknown as typeof window.electronAPI;
    expect(await aiClientService.cancelRun('run-2')).toBe(false);
  });
});
