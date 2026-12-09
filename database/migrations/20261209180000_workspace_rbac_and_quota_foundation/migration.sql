-- Create workspace_members table for workspace-scoped RBAC (manager, content_manager, contributor, viewer)
CREATE TABLE IF NOT EXISTS "workspace_members" (
  "workspace_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "role" TEXT NOT NULL DEFAULT 'contributor',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "workspace_members_pkey" PRIMARY KEY ("workspace_id", "user_id"),
  CONSTRAINT "workspace_members_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "workspace_members_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "workspace_members_user_id_idx"
  ON "workspace_members"("user_id");

CREATE INDEX IF NOT EXISTS "workspace_members_workspace_role_idx"
  ON "workspace_members"("workspace_id", "role");

-- Allow nullable root_node_id and remove phantom 'node-root' placeholder
ALTER TABLE "workspaces" ALTER COLUMN "root_node_id" DROP NOT NULL;
ALTER TABLE "workspaces" ALTER COLUMN "member_count" SET DEFAULT 0;

UPDATE "workspaces"
SET "root_node_id" = NULL
WHERE "root_node_id" = 'node-root';

-- Normalize legacy platform role 'member' -> 'user' and ensure an 'owner' exists
ALTER TABLE "users" ALTER COLUMN "role" SET DEFAULT 'user';

UPDATE "users"
SET "role" = 'user'
WHERE "role" = 'member';

UPDATE "users"
SET "role" = 'owner'
WHERE "id" = (
  SELECT "id"
  FROM "users"
  WHERE "role" = 'admin'
  ORDER BY "created_at" ASC, "id" ASC
  LIMIT 1
)
AND NOT EXISTS (
  SELECT 1 FROM "users" WHERE "role" = 'owner'
);

-- Backfill workspace_members for existing users in canonical workspace-default
INSERT INTO "workspace_members" ("workspace_id", "user_id", "role", "created_at", "updated_at")
SELECT
  'workspace-default',
  "u"."id",
  CASE
    WHEN "u"."role" IN ('owner', 'admin') THEN 'manager'
    ELSE 'contributor'
  END,
  "u"."created_at",
  CURRENT_TIMESTAMP
FROM "users" AS "u"
WHERE EXISTS (SELECT 1 FROM "workspaces" WHERE "id" = 'workspace-default')
ON CONFLICT ("workspace_id", "user_id") DO NOTHING;

-- Sync persisted member_count snapshot
UPDATE "workspaces" AS "w"
SET "member_count" = (
  SELECT COUNT(*)::INTEGER
  FROM "workspace_members" AS "wm"
  WHERE "wm"."workspace_id" = "w"."id"
);

-- Add composite index for policy-scoped active upload reservation queries
CREATE INDEX IF NOT EXISTS "upload_sessions_policy_status_expires_idx"
  ON "upload_sessions"("storage_policy_id", "status", "expires_at");
