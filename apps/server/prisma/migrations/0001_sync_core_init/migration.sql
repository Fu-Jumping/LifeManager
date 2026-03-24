-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "SyncDomain" AS ENUM ('tasks', 'journals', 'habits', 'habitRecords', 'focusLogs', 'userSettings');

-- CreateEnum
CREATE TYPE "SyncRecordOperation" AS ENUM ('upsert', 'delete');

-- CreateEnum
CREATE TYPE "SyncCursorScope" AS ENUM ('default');

-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "auth_issuer" TEXT NOT NULL,
    "auth_subject" TEXT NOT NULL,
    "email" TEXT,
    "display_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "devices" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "platform" TEXT,
    "app_version" TEXT,
    "registered_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "devices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sync_records" (
    "id" BIGSERIAL NOT NULL,
    "user_id" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "domain" "SyncDomain" NOT NULL,
    "record_id" TEXT NOT NULL,
    "operation" "SyncRecordOperation" NOT NULL,
    "payload" JSONB,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sync_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sync_cursors" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "scope" "SyncCursorScope" NOT NULL DEFAULT 'default',
    "updated_after" TIMESTAMP(3),
    "last_seen_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sync_cursors_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_auth_issuer_auth_subject_key" ON "users"("auth_issuer", "auth_subject");

-- CreateIndex
CREATE INDEX "devices_user_id_registered_at_idx" ON "devices"("user_id", "registered_at");

-- CreateIndex
CREATE UNIQUE INDEX "devices_user_id_id_key" ON "devices"("user_id", "id");

-- CreateIndex
CREATE INDEX "sync_records_user_id_updated_at_record_id_idx" ON "sync_records"("user_id", "updated_at", "record_id");

-- CreateIndex
CREATE INDEX "sync_records_user_id_domain_record_id_idx" ON "sync_records"("user_id", "domain", "record_id");

-- CreateIndex
CREATE INDEX "sync_records_device_id_created_at_idx" ON "sync_records"("device_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "sync_records_user_id_idempotency_key_key" ON "sync_records"("user_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "sync_cursors_user_id_device_id_scope_key" ON "sync_cursors"("user_id", "device_id", "scope");

-- AddForeignKey
ALTER TABLE "devices" ADD CONSTRAINT "devices_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sync_records" ADD CONSTRAINT "sync_records_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sync_records" ADD CONSTRAINT "sync_records_user_id_device_id_fkey" FOREIGN KEY ("user_id", "device_id") REFERENCES "devices"("user_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sync_cursors" ADD CONSTRAINT "sync_cursors_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sync_cursors" ADD CONSTRAINT "sync_cursors_user_id_device_id_fkey" FOREIGN KEY ("user_id", "device_id") REFERENCES "devices"("user_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
