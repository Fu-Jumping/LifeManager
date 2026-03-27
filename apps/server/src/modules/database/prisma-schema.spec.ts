import { readFileSync } from 'node:fs';
import path from 'node:path';

describe('prisma schema', () => {
  it('defines the required sync core tables and key constraints', () => {
    const schema = readFileSync(
      path.resolve(__dirname, '../../../prisma/schema.prisma'),
      'utf8',
    );

    expect(schema).toContain('provider = "postgresql"');
    expect(schema).toContain('model User');
    expect(schema).toContain('model Device');
    expect(schema).toContain('model SyncRecord');
    expect(schema).toContain('model SyncCursor');
    expect(schema).toContain('@@map("users")');
    expect(schema).toContain('@@map("devices")');
    expect(schema).toContain('@@map("sync_records")');
    expect(schema).toContain('@@map("sync_cursors")');
    expect(schema).toContain('@@unique([userId, id]');
    expect(schema).toContain('@@unique([userId, idempotencyKey]');
    expect(schema).toContain(
      '@@index([userId, updatedAt, recordId, idempotencyKey]',
    );
    expect(schema).toContain('lastSeenIdempotencyKey');
    expect(schema).toContain('@map("last_seen_idempotency_key")');
    expect(schema).toContain('@@unique([userId, deviceId, scope]');
  });

  it('keeps sync record producer metadata decoupled from device lifecycle', () => {
    const schema = readFileSync(
      path.resolve(__dirname, '../../../prisma/schema.prisma'),
      'utf8',
    );

    expect(schema).toContain('deviceId       String');
    expect(schema).not.toContain('@relation("DeviceSyncRecords"');
    expect(schema).not.toContain('syncRecords  SyncRecord[]');
  });
});
