-- Create asynchronous blob storage migration task & item result tables
CREATE TABLE IF NOT EXISTS "blob_migration_tasks" (
  "id" TEXT NOT NULL,
  "active_key" TEXT,
  "actor_user_id" TEXT,
  "status" TEXT NOT NULL,
  "mode" TEXT NOT NULL,
  "workspace_id" TEXT,
  "delete_source" BOOLEAN NOT NULL DEFAULT false,
  "dry_run" BOOLEAN NOT NULL DEFAULT false,
  "threshold_bytes" BIGINT,
  "batch_size" INTEGER NOT NULL DEFAULT 50,
  "concurrency" INTEGER NOT NULL DEFAULT 2,
  "progress" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "cursor" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "retry_of_task_id" TEXT,
  "retry_result_ids" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "lease_key" TEXT,
  "lease_owner" TEXT,
  "lease_expires_at" TIMESTAMPTZ,
  "failure_code" TEXT,
  "failure_message" TEXT,
  "snapshot_at" TIMESTAMPTZ NOT NULL,
  "target_count" INTEGER,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "started_at" TIMESTAMPTZ,
  "finished_at" TIMESTAMPTZ,
  CONSTRAINT "blob_migration_tasks_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "blob_migration_results" (
  "id" TEXT NOT NULL,
  "task_id" TEXT NOT NULL,
  "source_result_id" TEXT,
  "workspace_id" TEXT NOT NULL,
  "node_id" TEXT,
  "version_id" TEXT,
  "target_key" TEXT NOT NULL,
  "source_object_key" TEXT NOT NULL,
  "target_object_key" TEXT,
  "status" TEXT NOT NULL,
  "size_bytes" BIGINT NOT NULL DEFAULT 0,
  "checksum_value" TEXT,
  "source_deleted" BOOLEAN NOT NULL DEFAULT false,
  "error_code" TEXT,
  "error_message" TEXT,
  "processed_at" TIMESTAMPTZ NOT NULL,
  CONSTRAINT "blob_migration_results_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "blob_migration_results_task_id_fkey"
    FOREIGN KEY ("task_id") REFERENCES "blob_migration_tasks"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "blob_migration_tasks_active_key_key"
  ON "blob_migration_tasks"("active_key");
CREATE UNIQUE INDEX IF NOT EXISTS "blob_migration_tasks_lease_key_key"
  ON "blob_migration_tasks"("lease_key");
CREATE INDEX IF NOT EXISTS "blob_migration_tasks_created_at_idx"
  ON "blob_migration_tasks"("created_at");
CREATE INDEX IF NOT EXISTS "blob_migration_tasks_status_created_at_idx"
  ON "blob_migration_tasks"("status", "created_at");
CREATE INDEX IF NOT EXISTS "blob_migration_tasks_status_lease_expires_at_idx"
  ON "blob_migration_tasks"("status", "lease_expires_at");
CREATE INDEX IF NOT EXISTS "blob_migration_tasks_workspace_created_at_idx"
  ON "blob_migration_tasks"("workspace_id", "created_at");
CREATE INDEX IF NOT EXISTS "blob_migration_tasks_retry_of_task_id_idx"
  ON "blob_migration_tasks"("retry_of_task_id");

CREATE UNIQUE INDEX IF NOT EXISTS "blob_migration_results_task_target_key"
  ON "blob_migration_results"("task_id", "target_key");
CREATE INDEX IF NOT EXISTS "blob_migration_results_task_status_processed_at_idx"
  ON "blob_migration_results"("task_id", "status", "processed_at");
CREATE INDEX IF NOT EXISTS "blob_migration_results_workspace_node_idx"
  ON "blob_migration_results"("workspace_id", "node_id");
CREATE INDEX IF NOT EXISTS "blob_migration_results_source_result_id_idx"
  ON "blob_migration_results"("source_result_id");
