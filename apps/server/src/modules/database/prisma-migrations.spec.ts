import { readFileSync } from 'node:fs';
import path from 'node:path';

describe('prisma migrations', () => {
  it('adds the sync cursor idempotency tie-breaker and upgraded pull-order index', () => {
    const migration = readFileSync(
      path.resolve(
        __dirname,
        '../../../prisma/migrations/0002_sync_cursor_tiebreaker/migration.sql',
      ),
      'utf8',
    ).replace(/\r\n/g, '\n');

    expect(migration).toContain(
      'ALTER TABLE "sync_cursors"\nADD COLUMN "last_seen_idempotency_key" TEXT;',
    );
    expect(migration).toContain(
      'DROP INDEX "sync_records_user_id_updated_at_record_id_idx";',
    );
    expect(migration).toContain(
      'CREATE INDEX "sync_records_user_id_updated_at_record_id_idempotency_key_idx"',
    );
    expect(migration).toContain(
      'ON "sync_records"("user_id", "updated_at", "record_id", "idempotency_key");',
    );
  });

  it('drops the sync_records to devices foreign key so device deletion keeps history', () => {
    const migration = readFileSync(
      path.resolve(
        __dirname,
        '../../../prisma/migrations/0003_sync_records_device_metadata_only/migration.sql',
      ),
      'utf8',
    ).replace(/\r\n/g, '\n');

    expect(migration).toContain(
      'ALTER TABLE "sync_records"\nDROP CONSTRAINT "sync_records_user_id_device_id_fkey";',
    );
  });
});
