-- Decouple open local self-registration from password login (disabled by default)
ALTER TABLE "auth_settings"
ADD COLUMN IF NOT EXISTS "local_signup_enabled" BOOLEAN NOT NULL DEFAULT false;

-- Track verified email ownership and server-side legal consent acceptance
ALTER TABLE "users"
ADD COLUMN IF NOT EXISTS "email_verified_at" TIMESTAMPTZ;

ALTER TABLE "users"
ADD COLUMN IF NOT EXISTS "legal_consent_version" TEXT;

ALTER TABLE "users"
ADD COLUMN IF NOT EXISTS "legal_consent_accepted_at" TIMESTAMPTZ;

-- Preserve verified email status for existing administrators and verified OAuth provider identities
UPDATE "users"
SET "email_verified_at" = "created_at"
WHERE "email_verified_at" IS NULL
  AND (
    "role" IN ('admin', 'owner')
    OR EXISTS (
      SELECT 1 FROM "user_identities" AS "ui"
      WHERE "ui"."user_id" = "users"."id"
        AND "ui"."provider" <> 'local'
        AND "ui"."email_source" = 'provider'
    )
  );
