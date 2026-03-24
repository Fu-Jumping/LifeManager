import type {
  OutboxItem,
  SyncDeviceRegistrationRequest,
  SyncDeviceRegistrationResponse,
  SyncPullRequest,
  SyncPullResponse,
  SyncPushRequest,
  SyncPushResponse,
} from '../types/sync';
import {
  syncRepository,
  type PrepareOutboxItemsInput,
  type SyncRepository,
} from './syncRepository';

export interface SyncTransport {
  registerDevice: (
    request: SyncDeviceRegistrationRequest & { accessToken: string },
  ) => Promise<SyncDeviceRegistrationResponse>;
  push: (
    request: SyncPushRequest & { accessToken: string },
  ) => Promise<SyncPushResponse>;
  pull: (
    request: SyncPullRequest & { accessToken: string; deviceId: string },
  ) => Promise<SyncPullResponse>;
}

export interface PushPendingResult {
  items: OutboxItem[];
  pushedCount: number;
  response: SyncPushResponse | null;
}

export interface PullResult {
  response: SyncPullResponse;
  appliedCount: number;
}

export interface RegisterDeviceInput extends SyncDeviceRegistrationRequest {
  accessToken: string;
}

export interface PushPendingInput extends PrepareOutboxItemsInput {
  accessToken: string;
}

export interface PullInput extends SyncPullRequest {
  accessToken: string;
  deviceId: string;
}

export interface SyncClient {
  registerDevice: (
    input: RegisterDeviceInput,
  ) => Promise<SyncDeviceRegistrationResponse>;
  collectPendingItems: (
    input: PrepareOutboxItemsInput,
  ) => Promise<OutboxItem[]>;
  pushPending: (input: PushPendingInput) => Promise<PushPendingResult>;
  pull: (request: PullInput) => Promise<PullResult>;
}

export const createSyncClient = (deps: {
  syncRepository?: SyncRepository;
  transport: SyncTransport;
}): SyncClient => {
  const repository = deps.syncRepository ?? syncRepository;

  return {
    registerDevice: async (input) => deps.transport.registerDevice(input),
    collectPendingItems: async (input) => repository.prepareOutboxItems(input),
    pushPending: async (input) => {
      const { accessToken, ...prepareInput } = input;
      const items = await repository.prepareOutboxItems(prepareInput);
      if (items.length === 0) {
        return {
          items,
          pushedCount: 0,
          response: null,
        };
      }

      const response = await deps.transport.push({
        accessToken,
        records: items.map((item) => item.envelope),
      });

      return {
        items,
        pushedCount: response.acceptedCount,
        response,
      };
    },
    pull: async (request) => {
      const response = await deps.transport.pull(request);
      const applyResult = await repository.applyPullRecords(response.records);

      return {
        response,
        appliedCount: applyResult.appliedCount,
      };
    },
  };
};
