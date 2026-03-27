import { authSessionStore, type AuthSessionStore } from './authSessionStore';
import {
  syncConfigService,
  type SyncServerConfig,
} from './syncConfig';

type FetchLike = typeof fetch;

export interface DeviceDiagnosticsCursor {
  updatedAfter: string | null;
  lastSeenId: string | null;
  lastSeenIdempotencyKey: string | null;
  recordedAt: string;
}

export interface RegisteredDeviceDiagnostics {
  deviceId: string;
  platform: string | null;
  appVersion: string | null;
  registeredAt: string;
  lastSeenAt: string | null;
  syncCursor: DeviceDiagnosticsCursor | null;
}

const normalizeBaseUrl = (value: string | null | undefined): string | null => {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim().replace(/\/+$/, '');
  return trimmed.length > 0 ? trimmed : null;
};

const normalizeDeviceDiagnosticsMessage = (message: string): string => {
  switch (message.trim()) {
    case 'The active device cannot remove itself':
      return '当前正在发起请求的设备不能移除自身';
    case 'Device not found':
      return '设备不存在，或已被其他设备移除';
    default:
      return message;
  }
};

const readErrorMessage = async (response: Response): Promise<string> => {
  try {
    const payload = (await response.json()) as
      | { message?: string | string[] }
      | null;
    const message = payload?.message;

    if (Array.isArray(message)) {
      return message.map(normalizeDeviceDiagnosticsMessage).join('; ');
    }

    if (typeof message === 'string' && message.trim().length > 0) {
      return normalizeDeviceDiagnosticsMessage(message);
    }
  } catch {
    // Ignore JSON parsing failures and fall back to the status line.
  }

  return `Device diagnostics request failed with status ${response.status}`;
};

const buildAuthHeaders = (accessToken: string): Record<string, string> => ({
  authorization: `Bearer ${accessToken}`,
  'content-type': 'application/json',
});

export const createDeviceDiagnosticsService = (deps: {
  authStore?: Pick<AuthSessionStore, 'read'>;
  readServerConfig?: () => Promise<SyncServerConfig>;
  fetchImpl?: FetchLike;
} = {}) => {
  const authStore = deps.authStore ?? authSessionStore;
  const readServerConfig =
    deps.readServerConfig ?? syncConfigService.readServerConfig;
  const fetchImpl = deps.fetchImpl ?? fetch;

  return {
    listDevices: async (): Promise<RegisteredDeviceDiagnostics[]> => {
      const sessionSnapshot = await authStore.read();
      const accessToken = sessionSnapshot.session?.accessToken?.trim();
      if (!accessToken) {
        throw new Error('Auth session is required');
      }

      const { serverBaseUrl } = await readServerConfig();
      const baseUrl = normalizeBaseUrl(serverBaseUrl);
      if (!baseUrl) {
        throw new Error('Sync server base URL is not configured');
      }

      const response = await fetchImpl(`${baseUrl}/devices`, {
        method: 'GET',
        headers: buildAuthHeaders(accessToken),
      });

      if (!response.ok) {
        throw new Error(await readErrorMessage(response));
      }

      return (await response.json()) as RegisteredDeviceDiagnostics[];
    },
    removeDevice: async (
      deviceId: string,
      currentDeviceId?: string,
    ): Promise<void> => {
      const sessionSnapshot = await authStore.read();
      const accessToken = sessionSnapshot.session?.accessToken?.trim();
      if (!accessToken) {
        throw new Error('Auth session is required');
      }

      const normalizedDeviceId = deviceId.trim();
      if (!normalizedDeviceId) {
        throw new Error('Device ID is required');
      }
      const normalizedCurrentDeviceId = currentDeviceId?.trim();

      const { serverBaseUrl } = await readServerConfig();
      const baseUrl = normalizeBaseUrl(serverBaseUrl);
      if (!baseUrl) {
        throw new Error('Sync server base URL is not configured');
      }

      const response = await fetchImpl(
        `${baseUrl}/devices/${encodeURIComponent(normalizedDeviceId)}`,
        {
          method: 'DELETE',
          headers: {
            ...buildAuthHeaders(accessToken),
            ...(normalizedCurrentDeviceId
              ? {
                  'x-device-id': normalizedCurrentDeviceId,
                }
              : {}),
          },
        },
      );

      if (!response.ok) {
        throw new Error(await readErrorMessage(response));
      }
    },
  };
};

export const deviceDiagnosticsService = createDeviceDiagnosticsService();
