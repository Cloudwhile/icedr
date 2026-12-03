-- Add hybrid storage mode, S3 provider preset, and hybrid object size threshold (default 10 MiB)
ALTER TABLE "storage_settings"
  ADD COLUMN IF NOT EXISTS "storage_mode" TEXT NOT NULL DEFAULT 'local',
  ADD COLUMN IF NOT EXISTS "storage_preset" TEXT NOT NULL DEFAULT 'custom',
  ADD COLUMN IF NOT EXISTS "hybrid_object_threshold_bytes" BIGINT NOT NULL DEFAULT 10485760;

-- Backfill existing distributed object storage installations to explicit 'object' mode
UPDATE "storage_settings"
SET "storage_mode" = 'object'
WHERE "distributed_storage_enabled" = true
  AND "storage_mode" = 'local';

-- Backfill known S3 cloud provider presets from legacy endpoints during upgrade
UPDATE "storage_settings"
SET "storage_preset" = CASE
  WHEN LOWER("endpoint") ~ '^https?://[^/]*\.amazonaws\.com(\.cn)?(:[0-9]+)?(/|$)' THEN 'aws'
  WHEN LOWER("endpoint") ~ '^https?://[^/]*\.myqcloud\.com(:[0-9]+)?(/|$)' THEN 'tencent-cos'
  WHEN LOWER("endpoint") ~ '^https?://[^/]*\.aliyuncs\.com(:[0-9]+)?(/|$)' THEN 'aliyun-oss'
  ELSE "storage_preset"
END
WHERE "storage_preset" = 'custom'
  AND "endpoint" <> '';
