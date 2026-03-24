-- AlterTable
ALTER TABLE "sync_cursors"
ADD COLUMN "last_seen_idempotency_key" TEXT;

-- DropIndex
DROP INDEX "sync_records_user_id_updated_at_record_id_idx";

-- CreateIndex
CREATE INDEX "sync_records_user_id_updated_at_record_id_idempotency_key_idx"
ON "sync_records"("user_id", "updated_at", "record_id", "idempotency_key");
