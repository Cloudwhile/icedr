-- Ensure canonical default workspace exists before enforcing foreign keys
INSERT INTO "workspaces" ("id", "name", "root_node_id", "member_count", "created_at", "updated_at")
VALUES ('workspace-default', 'Default Workspace', 'node-root', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;

-- Normalize orphan workspace references to workspace-default
UPDATE "file_nodes"
SET "workspace_id" = 'workspace-default'
WHERE "workspace_id" NOT IN (SELECT "id" FROM "workspaces");

UPDATE "upload_sessions"
SET "workspace_id" = 'workspace-default'
WHERE "workspace_id" NOT IN (SELECT "id" FROM "workspaces");

UPDATE "transfer_tasks"
SET "workspace_id" = 'workspace-default'
WHERE "workspace_id" NOT IN (SELECT "id" FROM "workspaces");

UPDATE "share_links"
SET "workspace_id" = 'workspace-default'
WHERE "workspace_id" NOT IN (SELECT "id" FROM "workspaces");

DELETE FROM "workspace_share_settings"
WHERE "workspace_id" NOT IN (SELECT "id" FROM "workspaces");

-- Normalize legacy zero or negative quotas to NULL (unlimited / inherit)
UPDATE "storage_settings"
SET "quota_bytes" = NULL
WHERE "quota_bytes" IS NOT NULL AND "quota_bytes" <= 0;

UPDATE "workspaces"
SET "quota_bytes" = NULL
WHERE "quota_bytes" IS NOT NULL AND "quota_bytes" <= 0;

UPDATE "workspaces"
SET "default_user_quota_bytes" = NULL
WHERE "default_user_quota_bytes" IS NOT NULL AND "default_user_quota_bytes" <= 0;

UPDATE "users"
SET "storage_quota_bytes" = NULL
WHERE "storage_quota_bytes" IS NOT NULL AND "storage_quota_bytes" <= 0;

-- Track explicit admin storage backend selection vs unconfigured default
ALTER TABLE "storage_settings"
ADD COLUMN IF NOT EXISTS "storage_profile_explicit" BOOLEAN NOT NULL DEFAULT false;

-- Preserve explicit selection for existing configured storage profiles
UPDATE "storage_settings"
SET "storage_profile_explicit" = true
WHERE "distributed_storage_enabled" = true
   OR "endpoint" <> ''
   OR "bucket" <> ''
   OR "access_key_id" <> '';

-- Upgrade upload chunk_size_bytes to BIGINT and track multipart abort cleanup
ALTER TABLE "upload_sessions"
ALTER COLUMN "chunk_size_bytes" TYPE BIGINT;

ALTER TABLE "upload_sessions"
ADD COLUMN IF NOT EXISTS "multipart_cleaned_at" TIMESTAMPTZ;

-- Enforce workspace foreign-key integrity
ALTER TABLE "workspace_share_settings"
ADD CONSTRAINT "workspace_share_settings_workspace_id_fkey"
FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "file_nodes"
ADD CONSTRAINT "file_nodes_workspace_id_fkey"
FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "upload_sessions"
ADD CONSTRAINT "upload_sessions_workspace_id_fkey"
FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "transfer_tasks"
ADD CONSTRAINT "transfer_tasks_workspace_id_fkey"
FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "share_links"
ADD CONSTRAINT "share_links_workspace_id_fkey"
FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;
