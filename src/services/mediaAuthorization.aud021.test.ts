import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('AUD-021 mediaAuthorization client batch chunking', () => {
  const prevElectronAPI = window.electronAPI;

  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    window.electronAPI = prevElectronAPI;
  });

  it('chunks > 200 local media paths into <= 200 slices when calling window.electronAPI.authorizeMediaPaths', async () => {
    const authorizeMediaPaths = vi.fn(async (paths: string[]) => paths);
    window.electronAPI = {
      ...(prevElectronAPI as typeof window.electronAPI),
      authorizeMediaPaths,
    };

    const { ensureLocalMediaAuthorized } = await import('./mediaAuthorization');

    const total = 450;
    const sources = Array.from(
      { length: total },
      (_, idx) => `C:\\Media\\BatchTest\\img-${String(idx).padStart(3, '0')}.png`,
    );

    await ensureLocalMediaAuthorized(sources);

    expect(authorizeMediaPaths).toHaveBeenCalledTimes(3);
    expect(authorizeMediaPaths.mock.calls[0]?.[0]).toHaveLength(200);
    expect(authorizeMediaPaths.mock.calls[1]?.[0]).toHaveLength(200);
    expect(authorizeMediaPaths.mock.calls[2]?.[0]).toHaveLength(50);

    // Calling again with the same paths suppresses duplicate IPC calls
    authorizeMediaPaths.mockClear();
    await ensureLocalMediaAuthorized(sources);
    expect(authorizeMediaPaths).not.toHaveBeenCalled();
  });
});
