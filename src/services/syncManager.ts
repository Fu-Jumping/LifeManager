import type {
  AuthSessionLifecycleState,
  AuthSessionSnapshot,
} from '../types/auth';
import {
  buildSyncPullEchoKey,
  getLastSyncCursor,
  type OutboxItem,
  type SyncCursor,
  type SyncPullEchoState,
  type SyncRecordEnvelope,
  type SyncStateSnapshot,
} from '../types/sync';
import { authSessionStore } from './authSessionStore';
import { createSyncClient, type SyncClient } from './syncClient';
import { syncConfigService } from './syncConfig';
import { createSyncHttpTransport } from './syncHttpTransport';
import { readSyncState, updateSyncState } from './syncState';

export const DEFAULT_SYNC_PULL_BATCH_SIZE = 100;

export type SyncDevicePhase = 'anonymous' | 'needs-registration' | 'registered';

export interface SyncShellState {
  deviceId: string;
  syncEnabled: boolean;
  pendingOutboxCount: number;
  lastPullAt: string | null;
  lastPushAt: string | null;
  lastSuccessfulSyncAt: string | null;
  deviceRegisteredAt: string | null;
  serverConfigured: boolean;
  authPhase: AuthSessionLifecycleState['phase'];
  devicePhase: SyncDevicePhase;
  canSync: boolean;
}

export interface SyncNowResult {
  registeredDevice: boolean;
  pushedCount: number;
  pulledCount: number;
  appliedCount: number;
  state: SyncStateSnapshot;
}

export interface SyncManager {
  getShellState: (now?: string | Date) => Promise<SyncShellState>;
  setSyncEnabled: (enabled: boolean) => Promise<SyncStateSnapshot>;
  markDeviceRegistered: (registeredAt?: string) => Promise<SyncStateSnapshot>;
  resetDeviceRegistration: () => Promise<SyncStateSnapshot>;
  refreshPendingOutboxCount: () => Promise<SyncStateSnapshot>;
  syncNow: () => Promise<SyncNowResult>;
}

const getDevicePhase = (
  authStatus: AuthSessionLifecycleState,
  snapshot: SyncStateSnapshot,
): SyncDevicePhase => {
  if (!authStatus.hasSession) {
    return 'anonymous';
  }

  return snapshot.deviceRegisteredAt ? 'registered' : 'needs-registration';
};

const canUseAuthSession = (authStatus: AuthSessionLifecycleState): boolean =>
  authStatus.hasSession && !authStatus.isExpired;

const getCursorFromOutboxItems = (items: OutboxItem[]): SyncCursor | null =>
  getLastSyncCursor(items.map((item) => item.envelope));

const getCursorFromPullRecords = (
  records: SyncRecordEnvelope[],
  nextCursor: SyncCursor | null,
  fallbackCursor: SyncCursor | null,
): SyncCursor | null => nextCursor ?? getLastSyncCursor(records) ?? fallbackCursor;

const mergePullEchoes = (
  current: SyncPullEchoState | undefined,
  records: SyncRecordEnvelope[],
): SyncPullEchoState | undefined => {
  if (records.length === 0) {
    return current;
  }

  const next = {
    ...(current ?? {}),
  };

  records.forEach((record) => {
    next[buildSyncPullEchoKey(record)] = {
      updatedAt: record.updatedAt,
      operation: record.operation,
      deletedAt: record.deletedAt ?? null,
    };
  });

  return next;
};

const getAccessToken = (snapshot: AuthSessionSnapshot): string => {
  const accessToken = snapshot.session?.accessToken?.trim();
  if (!accessToken) {
    throw new Error('Auth session is required');
  }

  return accessToken;
};

const canRecoverMissingDeviceRegistration = (error: unknown): boolean =>
  error instanceof Error &&
  (
    error.message.includes(
      'Device is not registered for the authenticated user',
    ) ||
    error.message.includes('User must register a device before pushing') ||
    error.message.includes('User must register a device before pulling')
  );

export const createSyncManager = (deps: {
  syncClient: Pick<SyncClient, 'collectPendingItems'> &
    Partial<Pick<SyncClient, 'registerDevice' | 'pushPending' | 'pull'>>;
  syncClientFactory?: (
    serverBaseUrl: string,
  ) => Pick<SyncClient, 'registerDevice' | 'pushPending' | 'pull'>;
  readState?: () => Promise<SyncStateSnapshot>;
  updateState?: (patch: Partial<SyncStateSnapshot>) => Promise<SyncStateSnapshot>;
  authStore?: Pick<typeof authSessionStore, 'read' | 'getStatus'>;
  getAppVersion?: () => Promise<string | null>;
  readServerConfig?: () => Promise<{ serverBaseUrl: string | null }>;
  syncExecutor?: Pick<SyncClient, 'registerDevice' | 'pushPending' | 'pull'>;
}): SyncManager => {
  const readState = deps.readState ?? readSyncState;
  const updateState = deps.updateState ?? updateSyncState;
  const authStore = deps.authStore ?? authSessionStore;
  const getAppVersion =
    deps.getAppVersion ??
    (async () => window.electronAPI?.getAppVersion?.() ?? null);
  const readServerConfig =
    deps.readServerConfig ?? syncConfigService.readServerConfig;

  const getInjectedSyncExecutor = () => {
    if (deps.syncClientFactory) {
      return null;
    }

    if (
      deps.syncClient.registerDevice &&
      deps.syncClient.pushPending &&
      deps.syncClient.pull
    ) {
      return {
        registerDevice: deps.syncClient.registerDevice,
        pushPending: deps.syncClient.pushPending,
        pull: deps.syncClient.pull,
      };
    }

    return null;
  };

  const resolveSyncExecutor = async () => {
    if (deps.syncExecutor) {
      return deps.syncExecutor;
    }

    const injectedSyncExecutor = getInjectedSyncExecutor();
    if (injectedSyncExecutor) {
      return injectedSyncExecutor;
    }

    const { serverBaseUrl } = await readServerConfig();
    if (!serverBaseUrl) {
      throw new Error('Sync server base URL is not configured');
    }

    if (!deps.syncClientFactory) {
      throw new Error('Sync client factory is unavailable');
    }

    return deps.syncClientFactory(serverBaseUrl);
  };

  return {
    getShellState: async (now) => {
      const [snapshot, authStatus, serverConfig] = await Promise.all([
        readState(),
        authStore.getStatus(now),
        readServerConfig(),
      ]);
      const devicePhase = getDevicePhase(authStatus, snapshot);
      const serverConfigured = Boolean(serverConfig.serverBaseUrl);

      return {
        deviceId: snapshot.deviceId,
        syncEnabled: snapshot.syncEnabled,
        pendingOutboxCount: snapshot.pendingOutboxCount,
        lastPullAt: snapshot.lastPullAt,
        lastPushAt: snapshot.lastPushAt,
        lastSuccessfulSyncAt: snapshot.lastSuccessfulSyncAt,
        deviceRegisteredAt: snapshot.deviceRegisteredAt,
        serverConfigured,
        authPhase: authStatus.phase,
        devicePhase,
        canSync:
          snapshot.syncEnabled &&
          canUseAuthSession(authStatus) &&
          serverConfigured,
      };
    },
    setSyncEnabled: async (enabled) => updateState({ syncEnabled: enabled }),
    markDeviceRegistered: async (registeredAt = new Date().toISOString()) =>
      updateState({ deviceRegisteredAt: registeredAt }),
    resetDeviceRegistration: async () =>
      updateState({ deviceRegisteredAt: null }),
    refreshPendingOutboxCount: async () => {
      const snapshot = await readState();
      const items = await deps.syncClient.collectPendingItems({
        deviceId: snapshot.deviceId,
        cursor: snapshot.pushCursor,
        pullEchoes: snapshot.pullEchoes,
      });

      return updateState({
        pendingOutboxCount: items.length,
      });
    },
    syncNow: async () => {
      const [currentState, sessionSnapshot, authStatus, syncExecutor] =
        await Promise.all([
        readState(),
        authStore.read(),
        authStore.getStatus(),
        resolveSyncExecutor(),
      ]);

      if (!currentState.syncEnabled) {
        throw new Error('Sync is disabled');
      }

      if (!canUseAuthSession(authStatus)) {
        throw new Error(
          authStatus.isExpired ? 'Auth session is expired' : 'Auth session is required',
        );
      }

      const accessToken = getAccessToken(sessionSnapshot);
      const runSyncCycle = async (initialState: SyncStateSnapshot) => {
        let nextState = initialState;
        let registeredDevice = false;

        if (!nextState.deviceRegisteredAt) {
          const registration = await syncExecutor.registerDevice({
            accessToken,
            deviceId: nextState.deviceId,
            platform: 'desktop',
            appVersion: await getAppVersion(),
          });

          nextState = await updateState({
            deviceRegisteredAt: registration.registeredAt,
          });
          registeredDevice = true;
        }

        const pushResult = await syncExecutor.pushPending({
          accessToken,
          deviceId: nextState.deviceId,
          cursor: nextState.pushCursor,
          pullEchoes: nextState.pullEchoes,
        });

        const nextPushCursor =
          getCursorFromOutboxItems(pushResult.items) ?? nextState.pushCursor;
        let lastPushAt = nextState.lastPushAt;
        let lastPullAt = nextState.lastPullAt;
        let lastSuccessfulSyncAt = nextState.lastSuccessfulSyncAt;

        if (pushResult.response) {
          lastPushAt = pushResult.response.serverTime;
          lastSuccessfulSyncAt = pushResult.response.serverTime;
        }

        nextState = await updateState({
          lastPushAt,
          lastSuccessfulSyncAt,
          pushCursor: nextPushCursor,
        });

        let pulledCount = 0;
        let appliedCount = 0;
        let pullCursor = nextState.pullCursor;
        let pullEchoes = nextState.pullEchoes;

        while (true) {
          const pullResult = await syncExecutor.pull({
            accessToken,
            deviceId: nextState.deviceId,
            cursor: pullCursor,
            limit: DEFAULT_SYNC_PULL_BATCH_SIZE,
          });

          pulledCount += pullResult.response.records.length;
          appliedCount += pullResult.appliedCount;
          lastPullAt = pullResult.response.serverTime;
          lastSuccessfulSyncAt = pullResult.response.serverTime;
          pullCursor = getCursorFromPullRecords(
            pullResult.response.records,
            pullResult.response.nextCursor,
            pullCursor,
          );
          pullEchoes = mergePullEchoes(
            pullEchoes,
            pullResult.response.records,
          );

          if (
            pullResult.response.records.length < DEFAULT_SYNC_PULL_BATCH_SIZE
          ) {
            break;
          }
        }

        const pendingItems = await deps.syncClient.collectPendingItems({
          deviceId: nextState.deviceId,
          cursor: nextPushCursor,
          pullEchoes,
        });

        nextState = await updateState({
          lastPushAt,
          lastPullAt,
          lastSuccessfulSyncAt,
          pushCursor: nextPushCursor,
          pullCursor,
          pullEchoes,
          pendingOutboxCount: pendingItems.length,
        });

        return {
          registeredDevice,
          pushedCount: pushResult.pushedCount,
          pulledCount,
          appliedCount,
          state: nextState,
        };
      };

      try {
        return await runSyncCycle(currentState);
      } catch (error) {
        if (!canRecoverMissingDeviceRegistration(error)) {
          throw error;
        }

        const resetState = await updateState({
          deviceRegisteredAt: null,
        });

        return runSyncCycle(resetState);
      }
    },
  };
};

export const syncManager = createSyncManager({
  syncClient: createSyncClient({
    transport: createSyncHttpTransport({
      baseUrl: null,
    }),
  }),
  syncClientFactory: (serverBaseUrl) =>
    createSyncClient({
      transport: createSyncHttpTransport({
        baseUrl: serverBaseUrl,
      }),
    }),
});
