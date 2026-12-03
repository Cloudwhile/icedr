-- Backfill Cloudflare R2 storage preset for existing deployments using official R2 S3 endpoints
UPDATE "storage_settings"
SET "storage_preset" = 'cloudflare-r2'
WHERE "storage_preset" = 'custom'
  AND LOWER("endpoint") ~ '^https?://[^/]*\.r2\.cloudflarestorage\.com(:[0-9]+)?(/|$)';
