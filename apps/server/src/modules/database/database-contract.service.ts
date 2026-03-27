import { Injectable } from '@nestjs/common';

export const CORE_DATABASE_TABLES = [
  'users',
  'devices',
  'sync_records',
  'sync_cursors',
] as const;

export const DEFAULT_CURSOR_SCOPE = 'default';

@Injectable()
export class DatabaseContractService {
  getDefinition() {
    return {
      provider: 'prisma' as const,
      database: 'postgres' as const,
      coreTables: [...CORE_DATABASE_TABLES],
      syncRecordIdempotencyKey: ['userId', 'idempotencyKey'],
      syncRecordPullOrder: [
        'userId',
        'updatedAt',
        'recordId',
        'idempotencyKey',
      ],
      syncCursorScopeKey: ['userId', 'deviceId', 'scope'],
      syncCursorPosition: [
        'updatedAfter',
        'lastSeenId',
        'lastSeenIdempotencyKey',
      ],
      defaultCursorScope: DEFAULT_CURSOR_SCOPE,
    };
  }
}
