-- Multi-policy storage management and Cloudreve-style workspace/directory mounts
CREATE TABLE IF NOT EXISTS "storage_policies" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "provider_type" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "is_default" BOOLEAN NOT NULL DEFAULT false,
  "local_subpath" TEXT NOT NULL DEFAULT '',
  "endpoint" TEXT NOT NULL DEFAULT '',
  "region" TEXT NOT NULL DEFAULT 'us-east-1',
  "bucket" TEXT NOT NULL DEFAULT '',
  "access_key_id" TEXT NOT NULL DEFAULT '',
  "secret_access_key" TEXT NOT NULL DEFAULT '',
  "force_path_style" BOOLEAN NOT NULL DEFAULT true,
  "quota_bytes" BIGINT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "storage_policies_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "storage_policies_enabled_default_idx"
  ON "storage_policies"("enabled", "is_default");

ALTER TABLE "workspaces"
  ADD COLUMN IF NOT EXISTS "storage_policy_id" TEXT;
CREATE INDEX IF NOT EXISTS "workspaces_storage_policy_id_idx"
  ON "workspaces"("storage_policy_id");

ALTER TABLE "file_nodes"
  ADD COLUMN IF NOT EXISTS "storage_policy_id" TEXT,
  ADD COLUMN IF NOT EXISTS "mounted_storage_policy_id" TEXT;
CREATE INDEX IF NOT EXISTS "file_nodes_storage_policy_id_idx"
  ON "file_nodes"("storage_policy_id");
CREATE INDEX IF NOT EXISTS "file_nodes_mounted_storage_policy_id_idx"
  ON "file_nodes"("mounted_storage_policy_id");

ALTER TABLE "file_versions"
  ADD COLUMN IF NOT EXISTS "storage_policy_id" TEXT;
CREATE INDEX IF NOT EXISTS "file_versions_storage_policy_id_idx"
  ON "file_versions"("storage_policy_id");

ALTER TABLE "preview_artifacts"
  ADD COLUMN IF NOT EXISTS "storage_policy_id" TEXT;

ALTER TABLE "upload_sessions"
  ADD COLUMN IF NOT EXISTS "storage_policy_id" TEXT;
CREATE INDEX IF NOT EXISTS "upload_sessions_storage_policy_id_idx"
  ON "upload_sessions"("storage_policy_id");

ALTER TABLE "blob_migration_tasks"
  ADD COLUMN IF NOT EXISTS "source_policy_id" TEXT,
  ADD COLUMN IF NOT EXISTS "target_policy_id" TEXT;

-- Seed default local policy from legacy storage_settings without altering on-disk paths
INSERT INTO "storage_policies" (
  "id",
  "name",
  "provider_type",
  "enabled",
  "is_default",
  "local_subpath",
  "quota_bytes",
  "created_at",
  "updated_at"
)
SELECT
  'sp_default_local',
  'Local Default Storage',
  'local',
  true,
  CASE
    WHEN "storage_mode" IN ('object', 'hybrid')
      AND "endpoint" <> ''
      AND "bucket" <> ''
      AND "access_key_id" <> ''
      AND "secret_access_key" <> ''
    THEN false
    ELSE true
  END,
  '',
  CASE WHEN "storage_mode" = 'local' THEN "quota_bytes" ELSE NULL END,
  "updated_at",
  "updated_at"
FROM "storage_settings"
WHERE "setting_key" = 'global'
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "storage_policies" (
  "id",
  "name",
  "provider_type",
  "enabled",
  "is_default",
  "local_subpath",
  "created_at",
  "updated_at"
)
SELECT
  'sp_default_local',
  'Local Default Storage',
  'local',
  true,
  true,
  '',
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "storage_policies");

-- Migrate legacy S3/Object connection (including hybrid object leg) into its own single-backend policy
INSERT INTO "storage_policies" (
  "id",
  "name",
  "provider_type",
  "enabled",
  "is_default",
  "local_subpath",
  "endpoint",
  "region",
  "bucket",
  "access_key_id",
  "secret_access_key",
  "force_path_style",
  "quota_bytes",
  "created_at",
  "updated_at"
)
SELECT
  'sp_legacy_object',
  CASE "storage_preset"
    WHEN 'aws' THEN 'Amazon S3'
    WHEN 'tencent-cos' THEN 'Tencent Cloud COS'
    WHEN 'aliyun-oss' THEN 'Alibaba Cloud OSS'
    WHEN 'cloudflare-r2' THEN 'Cloudflare R2'
    ELSE 'Custom S3 / MinIO'
  END,
  CASE
    WHEN "storage_preset" IN ('aws', 'tencent-cos', 'aliyun-oss', 'cloudflare-r2', 'custom')
    THEN "storage_preset"
    ELSE 'custom'
  END,
  ("endpoint" <> '' AND "bucket" <> '' AND "access_key_id" <> '' AND "secret_access_key" <> ''),
  ("storage_mode" IN ('object', 'hybrid') AND "endpoint" <> '' AND "bucket" <> '' AND "access_key_id" <> '' AND "secret_access_key" <> ''),
  '',
  "endpoint",
  "region",
  "bucket",
  "access_key_id",
  "secret_access_key",
  "force_path_style",
  "quota_bytes",
  "updated_at",
  "updated_at"
FROM "storage_settings"
WHERE "setting_key" = 'global'
  AND ("endpoint" <> '' OR "bucket" <> '' OR "access_key_id" <> '' OR "storage_mode" IN ('object', 'hybrid'))
ON CONFLICT ("id") DO NOTHING;

-- Backfill physical storage_policy_id on existing blobs seamlessly
UPDATE "file_nodes"
SET "storage_policy_id" = CASE
  WHEN "object_key" LIKE 'local/%' THEN 'sp_default_local'
  WHEN EXISTS (SELECT 1 FROM "storage_policies" WHERE "id" = 'sp_legacy_object') THEN 'sp_legacy_object'
  ELSE 'sp_default_local'
END
WHERE "object_key" IS NOT NULL
  AND "storage_policy_id" IS NULL;

UPDATE "file_versions"
SET "storage_policy_id" = CASE
  WHEN "object_key" LIKE 'local/%' THEN 'sp_default_local'
  WHEN EXISTS (SELECT 1 FROM "storage_policies" WHERE "id" = 'sp_legacy_object') THEN 'sp_legacy_object'
  ELSE 'sp_default_local'
END
WHERE "storage_policy_id" IS NULL;

UPDATE "upload_sessions"
SET "storage_policy_id" = CASE
  WHEN "object_key" LIKE 'local/%' THEN 'sp_default_local'
  WHEN EXISTS (SELECT 1 FROM "storage_policies" WHERE "id" = 'sp_legacy_object') THEN 'sp_legacy_object'
  ELSE 'sp_default_local'
END
WHERE "storage_policy_id" IS NULL;

UPDATE "preview_artifacts"
SET "storage_policy_id" = CASE
  WHEN COALESCE("preview_object_key", "source_object_key", '') LIKE 'local/%' THEN 'sp_default_local'
  WHEN EXISTS (SELECT 1 FROM "storage_policies" WHERE "id" = 'sp_legacy_object') THEN 'sp_legacy_object'
  ELSE 'sp_default_local'
END
WHERE ("preview_object_key" IS NOT NULL OR "source_object_key" IS NOT NULL)
  AND "storage_policy_id" IS NULL;
