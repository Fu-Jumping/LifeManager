import { afterEach, describe, expect, it, vi } from 'vitest';

describe('syncManager', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('derives shell state before and after device registration', async () => {
    vi.doMock('./syncState', () => ({
      readSyncState: vi.fn(async () => ({
        deviceId: 'device-1',
        lastPullAt: null,
        lastPushAt: null,
        lastSuccessfulSyncAt: null,
        deviceRegisteredAt: null,
        pushCursor: null,
        pullCursor: null,
        pendingOutboxCount: 0,
        syncEnabled: true,
      })),
      updateSyncState: vi.fn(async (patch) => ({
        deviceId: 'device-1',
        lastPullAt: null,
        lastPushAt: null,
        lastSuccessfulSyncAt: null,
        deviceRegisteredAt: patch.deviceRegisteredAt ?? null,
        pushCursor: patch.pushCursor ?? null,
        pullCursor: patch.pullCursor ?? null,
        pendingOutboxCount: patch.pendingOutboxCount ?? 0,
        syncEnabled: patch.syncEnabled ?? true,
      })),
    }));
    vi.doMock('./authSessionStore', () => ({
      authSessionStore: {
        read: vi.fn(async () => ({
          session: {
            userId: 'managed-user-1',
            accessToken: 'token-1',
            refreshToken: 'refresh-1',
            expiresAt: '2026-03-23T12:00:00.000Z',
            tokenType: 'Bearer',
            scope: ['sync'],
          },
          updatedAt: '2026-03-23T09:00:00.000Z',
        })),
        getStatus: vi.fn(async () => ({
          phase: 'active',
          hasSession: true,
          canRefresh: true,
          expiresAt: '2026-03-23T12:00:00.000Z',
          isExpired: false,
          shouldRefresh: false,
        })),
      },
    }));
    vi.doMock('./syncClient', () => ({
      createSyncClient: vi.fn(() => ({
        collectPendingItems: vi.fn(async () => [
          { id: 'one', envelope: {} },
          { id: 'two', envelope: {} },
        ]),
        registerDevice: vi.fn(),
        pushPending: vi.fn(),
        pull: vi.fn(),
      })),
    }));

    const mod = await import('./syncManager');
    const manager = mod.createSyncManager({
      syncClient: {
        collectPendingItems: vi.fn(async () => []),
      } as any,
      readServerConfig: vi.fn(async () => ({
        serverBaseUrl: 'https://sync.example.com/api',
      })),
    });

    expect(await manager.getShellState('2026-03-23T10:00:00.000Z')).toEqual({
      deviceId: 'device-1',
      syncEnabled: true,
      pendingOutboxCount: 0,
      lastPullAt: null,
      lastPushAt: null,
      lastSuccessfulSyncAt: null,
      deviceRegisteredAt: null,
      serverConfigured: true,
      authPhase: 'active',
      devicePhase: 'needs-registration',
      canSync: true,
    });

    expect(
      await manager.markDeviceRegistered('2026-03-23T10:05:00.000Z'),
    ).toMatchObject({
      deviceRegisteredAt: '2026-03-23T10:05:00.000Z',
    });
  });

  it('refreshes pending outbox count through SyncClient', async () => {
    const updateSyncState = vi.fn(async (patch) => ({
      deviceId: 'device-1',
      lastPullAt: null,
      lastPushAt: null,
      lastSuccessfulSyncAt: null,
      deviceRegisteredAt: '2026-03-23T10:05:00.000Z',
      pendingOutboxCount: patch.pendingOutboxCount ?? 0,
      syncEnabled: true,
    }));

    vi.doMock('./syncState', () => ({
      readSyncState: vi.fn(async () => ({
        deviceId: 'device-1',
        lastPullAt: null,
        lastPushAt: null,
        lastSuccessfulSyncAt: '2026-03-23T09:05:00.000Z',
        deviceRegisteredAt: '2026-03-23T10:05:00.000Z',
        pushCursor: {
          updatedAfter: '2026-03-23T09:00:00.000Z',
          lastSeenId: 'task-1',
          lastSeenIdempotencyKey: 'device-1:tasks:task-1:2026-03-23T09:00:00.000Z:upsert',
        },
        pullCursor: {
          updatedAfter: '2026-03-23T09:05:00.000Z',
          lastSeenId: 'task-2',
          lastSeenIdempotencyKey: 'device-remote:tasks:task-2:2026-03-23T09:05:00.000Z:upsert',
        },
        pullEchoes: {
          'tasks:task-2': {
            updatedAt: '2026-03-23T09:05:00.000Z',
            operation: 'upsert',
            deletedAt: null,
          },
        },
        pendingOutboxCount: 0,
        syncEnabled: true,
      })),
      updateSyncState,
    }));
    vi.doMock('./authSessionStore', () => ({
      authSessionStore: {
        read: vi.fn(async () => ({
          session: {
            userId: 'managed-user-1',
            accessToken: 'token-1',
            refreshToken: 'refresh-1',
            expiresAt: '2026-03-23T12:00:00.000Z',
            tokenType: 'Bearer',
            scope: ['sync'],
          },
          updatedAt: '2026-03-23T09:00:00.000Z',
        })),
        getStatus: vi.fn(async () => ({
          phase: 'active',
          hasSession: true,
          canRefresh: true,
          expiresAt: '2026-03-23T12:00:00.000Z',
          isExpired: false,
          shouldRefresh: false,
        })),
      },
    }));

    const collectPendingItems = vi.fn(async () => [
      { id: 'one', envelope: {} },
      { id: 'two', envelope: {} },
      { id: 'three', envelope: {} },
    ]);

    const mod = await import('./syncManager');
    const manager = mod.createSyncManager({
      syncClient: {
        collectPendingItems,
      } as any,
      readServerConfig: vi.fn(async () => ({
        serverBaseUrl: 'https://sync.example.com/api',
      })),
    });

    const snapshot = await manager.refreshPendingOutboxCount();

    expect(collectPendingItems).toHaveBeenCalledWith({
      deviceId: 'device-1',
      cursor: {
        updatedAfter: '2026-03-23T09:00:00.000Z',
        lastSeenId: 'task-1',
        lastSeenIdempotencyKey: 'device-1:tasks:task-1:2026-03-23T09:00:00.000Z:upsert',
      },
      pullEchoes: {
        'tasks:task-2': {
          updatedAt: '2026-03-23T09:05:00.000Z',
          operation: 'upsert',
          deletedAt: null,
        },
      },
    });
    expect(updateSyncState).toHaveBeenCalledWith({
      pendingOutboxCount: 3,
    });
    expect(snapshot.pendingOutboxCount).toBe(3);
  });

  it('clears local device registration state for manual recovery', async () => {
    const updateSyncState = vi.fn(async (patch) => ({
      deviceId: 'device-1',
      lastPullAt: '2026-03-23T09:05:00.000Z',
      lastPushAt: '2026-03-23T09:00:00.000Z',
      lastSuccessfulSyncAt: '2026-03-23T09:05:00.000Z',
      deviceRegisteredAt: patch.deviceRegisteredAt ?? null,
      pushCursor: null,
      pullCursor: null,
      pendingOutboxCount: 0,
      syncEnabled: true,
    }));

    vi.doMock('./syncState', () => ({
      readSyncState: vi.fn(async () => ({
        deviceId: 'device-1',
        lastPullAt: '2026-03-23T09:05:00.000Z',
        lastPushAt: '2026-03-23T09:00:00.000Z',
        lastSuccessfulSyncAt: '2026-03-23T09:05:00.000Z',
        deviceRegisteredAt: '2026-03-23T09:10:00.000Z',
        pushCursor: null,
        pullCursor: null,
        pendingOutboxCount: 0,
        syncEnabled: true,
      })),
      updateSyncState,
    }));
    vi.doMock('./authSessionStore', () => ({
      authSessionStore: {
        read: vi.fn(async () => ({
          session: {
            userId: 'managed-user-1',
            accessToken: 'token-1',
            refreshToken: 'refresh-1',
            expiresAt: '2026-03-23T12:00:00.000Z',
            tokenType: 'Bearer',
            scope: ['sync'],
          },
          updatedAt: '2026-03-23T09:00:00.000Z',
        })),
        getStatus: vi.fn(async () => ({
          phase: 'active',
          hasSession: true,
          canRefresh: true,
          expiresAt: '2026-03-23T12:00:00.000Z',
          isExpired: false,
          shouldRefresh: false,
        })),
      },
    }));

    const mod = await import('./syncManager');
    const manager = mod.createSyncManager({
      syncClient: {
        collectPendingItems: vi.fn(async () => []),
      } as any,
      readServerConfig: vi.fn(async () => ({
        serverBaseUrl: 'https://sync.example.com/api',
      })),
    });

    const snapshot = await manager.resetDeviceRegistration();

    expect(updateSyncState).toHaveBeenCalledWith({
      deviceRegisteredAt: null,
    });
    expect(snapshot.deviceRegisteredAt).toBeNull();
  });

  it('runs device registration, push, pull, and cursor updates during manual sync', async () => {
    let syncState = {
      deviceId: 'device-1',
      lastPullAt: null,
      lastPushAt: null,
      lastSuccessfulSyncAt: null,
      deviceRegisteredAt: null,
      pushCursor: null,
      pullCursor: null,
      pendingOutboxCount: 1,
      syncEnabled: true,
    };
    const updateSyncState = vi.fn(async (patch) => {
      syncState = {
        ...syncState,
        ...patch,
      };

      return syncState;
    });
    const collectPendingItems = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    const registerDevice = vi.fn(async () => ({
      userId: 'server-user-1',
      deviceId: 'device-1',
      platform: 'desktop',
      appVersion: '2.2.0',
      registeredAt: '2026-03-23T10:01:00.000Z',
      lastSeenAt: '2026-03-23T10:01:00.000Z',
    }));
    const pushPending = vi.fn(async () => ({
      items: [
        {
          id: 'device-1:tasks:task-1:2026-03-23T10:00:00.000Z:upsert',
          envelope: {
            domain: 'tasks',
            recordId: 'task-1',
            operation: 'upsert',
            payload: { id: 'task-1', title: 'Local task' },
            updatedAt: '2026-03-23T10:00:00.000Z',
            deviceId: 'device-1',
            idempotencyKey:
              'device-1:tasks:task-1:2026-03-23T10:00:00.000Z:upsert',
          },
        },
      ],
      pushedCount: 1,
      response: {
        acceptedCount: 1,
        serverTime: '2026-03-23T10:02:00.000Z',
      },
    }));
    const pull = vi.fn(async () => ({
      response: {
        records: [
          {
            domain: 'tasks',
            recordId: 'task-2',
            operation: 'upsert',
            payload: { id: 'task-2', title: 'Remote task' },
            updatedAt: '2026-03-23T10:05:00.000Z',
            deviceId: 'device-remote',
            idempotencyKey:
              'device-remote:tasks:task-2:2026-03-23T10:05:00.000Z:upsert',
          },
        ],
        nextCursor: {
          updatedAfter: '2026-03-23T10:05:00.000Z',
          lastSeenId: 'task-2',
          lastSeenIdempotencyKey:
            'device-remote:tasks:task-2:2026-03-23T10:05:00.000Z:upsert',
        },
        serverTime: '2026-03-23T10:03:00.000Z',
      },
      appliedCount: 1,
    }));

    const mod = await import('./syncManager');
    const manager = mod.createSyncManager({
      syncClient: {
        collectPendingItems,
      } as any,
      syncExecutor: {
        registerDevice,
        pushPending,
        pull,
      } as any,
      readState: async () => syncState,
      updateState: updateSyncState,
      authStore: {
        read: vi.fn(async () => ({
          session: {
            userId: 'managed-user-1',
            accessToken: 'token-1',
            refreshToken: 'refresh-1',
            expiresAt: '2026-03-23T12:00:00.000Z',
            tokenType: 'Bearer',
            scope: ['sync'],
          },
          updatedAt: '2026-03-23T09:00:00.000Z',
        })),
        getStatus: vi.fn(async () => ({
          phase: 'active',
          hasSession: true,
          canRefresh: true,
          expiresAt: '2026-03-23T12:00:00.000Z',
          isExpired: false,
          shouldRefresh: false,
        })),
      } as any,
      getAppVersion: vi.fn(async () => '2.2.0'),
      readServerConfig: vi.fn(async () => ({
        serverBaseUrl: 'https://sync.example.com/api',
      })),
    });

    const result = await manager.syncNow();

    expect(registerDevice).toHaveBeenCalledWith({
      accessToken: 'token-1',
      deviceId: 'device-1',
      platform: 'desktop',
      appVersion: '2.2.0',
    });
    expect(pushPending).toHaveBeenCalledWith({
      accessToken: 'token-1',
      deviceId: 'device-1',
      cursor: null,
    });
    expect(pull).toHaveBeenCalledWith({
      accessToken: 'token-1',
      deviceId: 'device-1',
      cursor: null,
      limit: 100,
    });
    expect(syncState).toEqual({
      deviceId: 'device-1',
      lastPullAt: '2026-03-23T10:03:00.000Z',
      lastPushAt: '2026-03-23T10:02:00.000Z',
      lastSuccessfulSyncAt: '2026-03-23T10:03:00.000Z',
      deviceRegisteredAt: '2026-03-23T10:01:00.000Z',
      pushCursor: {
        updatedAfter: '2026-03-23T10:00:00.000Z',
        lastSeenId: 'task-1',
        lastSeenIdempotencyKey:
          'device-1:tasks:task-1:2026-03-23T10:00:00.000Z:upsert',
      },
      pullCursor: {
        updatedAfter: '2026-03-23T10:05:00.000Z',
        lastSeenId: 'task-2',
        lastSeenIdempotencyKey:
          'device-remote:tasks:task-2:2026-03-23T10:05:00.000Z:upsert',
      },
      pullEchoes: {
        'tasks:task-2': {
          updatedAt: '2026-03-23T10:05:00.000Z',
          operation: 'upsert',
          deletedAt: null,
        },
      },
      pendingOutboxCount: 0,
      syncEnabled: true,
    });
    expect(collectPendingItems).toHaveBeenLastCalledWith({
      deviceId: 'device-1',
      cursor: {
        updatedAfter: '2026-03-23T10:00:00.000Z',
        lastSeenId: 'task-1',
        lastSeenIdempotencyKey:
          'device-1:tasks:task-1:2026-03-23T10:00:00.000Z:upsert',
      },
      pullEchoes: {
        'tasks:task-2': {
          updatedAt: '2026-03-23T10:05:00.000Z',
          operation: 'upsert',
          deletedAt: null,
        },
      },
    });
    expect(result).toMatchObject({
      pushedCount: 1,
      pulledCount: 1,
      appliedCount: 1,
      state: syncState,
    });
  });

  it('re-registers and retries sync when the server no longer recognizes the current device', async () => {
    let syncState = {
      deviceId: 'device-1',
      lastPullAt: '2026-03-23T09:58:00.000Z',
      lastPushAt: '2026-03-23T09:57:00.000Z',
      lastSuccessfulSyncAt: '2026-03-23T09:58:00.000Z',
      deviceRegisteredAt: '2026-03-23T09:00:00.000Z',
      pushCursor: {
        updatedAfter: '2026-03-23T09:57:00.000Z',
        lastSeenId: 'task-1',
        lastSeenIdempotencyKey:
          'device-1:tasks:task-1:2026-03-23T09:57:00.000Z:upsert',
      },
      pullCursor: {
        updatedAfter: '2026-03-23T09:58:00.000Z',
        lastSeenId: 'task-2',
        lastSeenIdempotencyKey:
          'device-remote:tasks:task-2:2026-03-23T09:58:00.000Z:upsert',
      },
      pendingOutboxCount: 1,
      syncEnabled: true,
    };
    const updateSyncState = vi.fn(async (patch) => {
      syncState = {
        ...syncState,
        ...patch,
      };

      return syncState;
    });
    const collectPendingItems = vi.fn(async () => []);
    const registerDevice = vi.fn(async () => ({
      userId: 'server-user-1',
      deviceId: 'device-1',
      platform: 'desktop',
      appVersion: '2.2.0',
      registeredAt: '2026-03-23T10:10:00.000Z',
      lastSeenAt: '2026-03-23T10:10:00.000Z',
    }));
    const pushPending = vi
      .fn()
      .mockRejectedValueOnce(
        new Error('Device is not registered for the authenticated user'),
      )
      .mockResolvedValueOnce({
        items: [],
        pushedCount: 0,
        response: null,
      });
    const pull = vi.fn(async () => ({
      response: {
        records: [],
        nextCursor: null,
        serverTime: '2026-03-23T10:11:00.000Z',
      },
      appliedCount: 0,
    }));

    const mod = await import('./syncManager');
    const manager = mod.createSyncManager({
      syncClient: {
        collectPendingItems,
      } as any,
      syncExecutor: {
        registerDevice,
        pushPending,
        pull,
      } as any,
      readState: async () => syncState,
      updateState: updateSyncState,
      authStore: {
        read: vi.fn(async () => ({
          session: {
            userId: 'managed-user-1',
            accessToken: 'token-1',
            refreshToken: 'refresh-1',
            expiresAt: '2026-03-23T12:00:00.000Z',
            tokenType: 'Bearer',
            scope: ['sync'],
          },
          updatedAt: '2026-03-23T09:00:00.000Z',
        })),
        getStatus: vi.fn(async () => ({
          phase: 'active',
          hasSession: true,
          canRefresh: true,
          expiresAt: '2026-03-23T12:00:00.000Z',
          isExpired: false,
          shouldRefresh: false,
        })),
      } as any,
      getAppVersion: vi.fn(async () => '2.2.0'),
      readServerConfig: vi.fn(async () => ({
        serverBaseUrl: 'https://sync.example.com/api',
      })),
    });

    const result = await manager.syncNow();

    expect(updateSyncState).toHaveBeenCalledWith({
      deviceRegisteredAt: null,
    });
    expect(registerDevice).toHaveBeenCalledTimes(1);
    expect(pushPending).toHaveBeenCalledTimes(2);
    expect(pull).toHaveBeenCalledTimes(1);
    expect(syncState.deviceRegisteredAt).toBe('2026-03-23T10:10:00.000Z');
    expect(result).toMatchObject({
      registeredDevice: true,
      pulledCount: 0,
      appliedCount: 0,
      state: syncState,
    });
  });

  it('preserves push progress when pull recovery requires device re-registration', async () => {
    let syncState = {
      deviceId: 'device-1',
      lastPullAt: '2026-03-23T09:58:00.000Z',
      lastPushAt: null,
      lastSuccessfulSyncAt: '2026-03-23T09:58:00.000Z',
      deviceRegisteredAt: '2026-03-23T09:00:00.000Z',
      pushCursor: null,
      pullCursor: {
        updatedAfter: '2026-03-23T09:58:00.000Z',
        lastSeenId: 'task-2',
        lastSeenIdempotencyKey:
          'device-remote:tasks:task-2:2026-03-23T09:58:00.000Z:upsert',
      },
      pendingOutboxCount: 1,
      syncEnabled: true,
    };
    const updateSyncState = vi.fn(async (patch) => {
      syncState = {
        ...syncState,
        ...patch,
      };

      return syncState;
    });
    const collectPendingItems = vi.fn(async () => []);
    const registerDevice = vi.fn(async () => ({
      userId: 'server-user-1',
      deviceId: 'device-1',
      platform: 'desktop',
      appVersion: '2.2.0',
      registeredAt: '2026-03-23T10:10:00.000Z',
      lastSeenAt: '2026-03-23T10:10:00.000Z',
    }));
    const pushPending = vi
      .fn()
      .mockResolvedValueOnce({
        items: [
          {
            id: 'device-1:tasks:task-3:2026-03-23T10:00:00.000Z:upsert',
            envelope: {
              domain: 'tasks',
              recordId: 'task-3',
              operation: 'upsert',
              payload: { id: 'task-3', title: 'Local task after recovery' },
              updatedAt: '2026-03-23T10:00:00.000Z',
              deviceId: 'device-1',
              idempotencyKey:
                'device-1:tasks:task-3:2026-03-23T10:00:00.000Z:upsert',
            },
          },
        ],
        pushedCount: 1,
        response: {
          acceptedCount: 1,
          serverTime: '2026-03-23T10:02:00.000Z',
        },
      })
      .mockResolvedValueOnce({
        items: [],
        pushedCount: 0,
        response: null,
      });
    const pull = vi
      .fn()
      .mockRejectedValueOnce(
        new Error('Device is not registered for the authenticated user'),
      )
      .mockResolvedValueOnce({
        response: {
          records: [],
          nextCursor: null,
          serverTime: '2026-03-23T10:11:00.000Z',
        },
        appliedCount: 0,
      });

    const mod = await import('./syncManager');
    const manager = mod.createSyncManager({
      syncClient: {
        collectPendingItems,
      } as any,
      syncExecutor: {
        registerDevice,
        pushPending,
        pull,
      } as any,
      readState: async () => syncState,
      updateState: updateSyncState,
      authStore: {
        read: vi.fn(async () => ({
          session: {
            userId: 'managed-user-1',
            accessToken: 'token-1',
            refreshToken: 'refresh-1',
            expiresAt: '2026-03-23T12:00:00.000Z',
            tokenType: 'Bearer',
            scope: ['sync'],
          },
          updatedAt: '2026-03-23T09:00:00.000Z',
        })),
        getStatus: vi.fn(async () => ({
          phase: 'active',
          hasSession: true,
          canRefresh: true,
          expiresAt: '2026-03-23T12:00:00.000Z',
          isExpired: false,
          shouldRefresh: false,
        })),
      } as any,
      getAppVersion: vi.fn(async () => '2.2.0'),
      readServerConfig: vi.fn(async () => ({
        serverBaseUrl: 'https://sync.example.com/api',
      })),
    });

    const result = await manager.syncNow();

    expect(pushPending).toHaveBeenNthCalledWith(1, {
      accessToken: 'token-1',
      deviceId: 'device-1',
      cursor: null,
      pullEchoes: undefined,
    });
    expect(pushPending).toHaveBeenNthCalledWith(2, {
      accessToken: 'token-1',
      deviceId: 'device-1',
      cursor: {
        updatedAfter: '2026-03-23T10:00:00.000Z',
        lastSeenId: 'task-3',
        lastSeenIdempotencyKey:
          'device-1:tasks:task-3:2026-03-23T10:00:00.000Z:upsert',
      },
      pullEchoes: undefined,
    });
    expect(syncState).toMatchObject({
      lastPushAt: '2026-03-23T10:02:00.000Z',
      lastSuccessfulSyncAt: '2026-03-23T10:11:00.000Z',
      deviceRegisteredAt: '2026-03-23T10:10:00.000Z',
      pushCursor: {
        updatedAfter: '2026-03-23T10:00:00.000Z',
        lastSeenId: 'task-3',
        lastSeenIdempotencyKey:
          'device-1:tasks:task-3:2026-03-23T10:00:00.000Z:upsert',
      },
      pendingOutboxCount: 0,
    });
    expect(result.state).toEqual(syncState);
  });

  it('uses the injected syncClient as executor when no runtime factory is provided', async () => {
    let syncState = {
      deviceId: 'device-1',
      lastPullAt: null,
      lastPushAt: null,
      lastSuccessfulSyncAt: null,
      deviceRegisteredAt: null,
      pushCursor: null,
      pullCursor: null,
      pendingOutboxCount: 0,
      syncEnabled: true,
    };
    const updateSyncState = vi.fn(async (patch) => {
      syncState = {
        ...syncState,
        ...patch,
      };

      return syncState;
    });
    const collectPendingItems = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    const registerDevice = vi.fn(async () => ({
      userId: 'server-user-1',
      deviceId: 'device-1',
      platform: 'desktop',
      appVersion: '2.2.0',
      registeredAt: '2026-03-23T10:01:00.000Z',
      lastSeenAt: '2026-03-23T10:01:00.000Z',
    }));
    const pushPending = vi.fn(async () => ({
      items: [],
      pushedCount: 0,
      response: null,
    }));
    const pull = vi.fn(async () => ({
      response: {
        records: [],
        nextCursor: null,
        serverTime: '2026-03-23T10:03:00.000Z',
      },
      appliedCount: 0,
    }));
    const readServerConfig = vi.fn(async () => ({
      serverBaseUrl: 'https://sync.example.com/api',
    }));

    const mod = await import('./syncManager');
    const manager = mod.createSyncManager({
      syncClient: {
        collectPendingItems,
        registerDevice,
        pushPending,
        pull,
      } as any,
      readState: async () => syncState,
      updateState: updateSyncState,
      authStore: {
        read: vi.fn(async () => ({
          session: {
            userId: 'managed-user-1',
            accessToken: 'token-1',
            refreshToken: 'refresh-1',
            expiresAt: '2026-03-23T12:00:00.000Z',
            tokenType: 'Bearer',
            scope: ['sync'],
          },
          updatedAt: '2026-03-23T09:00:00.000Z',
        })),
        getStatus: vi.fn(async () => ({
          phase: 'active',
          hasSession: true,
          canRefresh: true,
          expiresAt: '2026-03-23T12:00:00.000Z',
          isExpired: false,
          shouldRefresh: false,
        })),
      } as any,
      getAppVersion: vi.fn(async () => '2.2.0'),
      readServerConfig,
    });

    const result = await manager.syncNow();

    expect(readServerConfig).not.toHaveBeenCalled();
    expect(registerDevice).toHaveBeenCalledTimes(1);
    expect(pushPending).toHaveBeenCalledTimes(1);
    expect(pull).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      pushedCount: 0,
      pulledCount: 0,
      appliedCount: 0,
    });
  });
});
