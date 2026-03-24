import type {
  SyncDeviceRegistrationRequest,
  SyncDeviceRegistrationResponse,
  SyncPullRequest,
  SyncPullResponse,
  SyncPushRequest,
  SyncPushResponse,
} from '../types/sync';
import type { SyncTransport } from './syncClient';

type FetchLike = typeof fetch;

const normalizeBaseUrl = (value: string | null | undefined): string | null => {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim().replace(/\/+$/, '');
  return trimmed.length > 0 ? trimmed : null;
};

const buildAuthHeaders = (
  accessToken: string,
  extraHeaders: Record<string, string> = {},
): Record<string, string> => ({
  authorization: `Bearer ${accessToken}`,
  'content-type': 'application/json',
  ...extraHeaders,
});

const extractErrorMessage = async (response: Response): Promise<string> => {
  try {
    const payload = (await response.json()) as
      | { message?: string | string[] }
      | null;
    const message = payload?.message;

    if (Array.isArray(message)) {
      return message.join('; ');
    }

    if (typeof message === 'string' && message.trim().length > 0) {
      return message;
    }
  } catch {
    // Ignore JSON parsing failures and fall back to the status line.
  }

  return `Sync request failed with status ${response.status}`;
};

const readJson = async <T>(response: Response): Promise<T> =>
  (await response.json()) as T;

export const createSyncHttpTransport = (deps: {
  baseUrl: string | null;
  fetchImpl?: FetchLike;
}): SyncTransport => {
  const fetchImpl = deps.fetchImpl ?? fetch;

  const requestJson = async <T>(
    path: string,
    init: RequestInit,
  ): Promise<T> => {
    const baseUrl = normalizeBaseUrl(deps.baseUrl);
    if (!baseUrl) {
      throw new Error('Sync server base URL is not configured');
    }

    const response = await fetchImpl(`${baseUrl}${path}`, init);
    if (!response.ok) {
      throw new Error(await extractErrorMessage(response));
    }

    return readJson<T>(response);
  };

  return {
    registerDevice: async ({
      accessToken,
      deviceId,
      platform,
      appVersion,
    }: SyncDeviceRegistrationRequest & { accessToken: string }) =>
      requestJson<SyncDeviceRegistrationResponse>('/devices/register', {
        method: 'POST',
        headers: buildAuthHeaders(accessToken),
        body: JSON.stringify({
          deviceId,
          ...(platform ? { platform } : {}),
          ...(appVersion ? { appVersion } : {}),
        }),
      }),
    push: async ({
      accessToken,
      ...request
    }: SyncPushRequest & { accessToken: string }) =>
      requestJson<SyncPushResponse>('/sync/push', {
        method: 'POST',
        headers: buildAuthHeaders(accessToken),
        body: JSON.stringify(request),
      }),
    pull: async ({
      accessToken,
      deviceId,
      ...request
    }: SyncPullRequest & { accessToken: string; deviceId: string }) =>
      requestJson<SyncPullResponse>('/sync/pull', {
        method: 'POST',
        headers: buildAuthHeaders(accessToken, {
          'x-device-id': deviceId,
        }),
        body: JSON.stringify(request),
      }),
  };
};
