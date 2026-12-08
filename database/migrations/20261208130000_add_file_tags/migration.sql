-- File tags and file node tag assignments (workspace and personal scopes)
CREATE TABLE IF NOT EXISTS "file_tags" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "space_scope" TEXT NOT NULL DEFAULT 'workspace',
  "owner_scope_key" TEXT NOT NULL DEFAULT '',
  "owner_user_id" TEXT,
  "name" TEXT NOT NULL,
  "name_key" TEXT NOT NULL DEFAULT '',
  "color" TEXT NOT NULL DEFAULT 'blue',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "file_tags_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "file_tags_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "file_tags_scope_name_key"
  ON "file_tags"("workspace_id", "space_scope", "owner_scope_key", "name_key");

CREATE INDEX IF NOT EXISTS "file_tags_workspace_scope_idx"
  ON "file_tags"("workspace_id", "space_scope", "owner_scope_key");

CREATE TABLE IF NOT EXISTS "file_node_tags" (
  "node_id" TEXT NOT NULL,
  "tag_id" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "file_node_tags_pkey" PRIMARY KEY ("node_id", "tag_id"),
  CONSTRAINT "file_node_tags_node_id_fkey"
    FOREIGN KEY ("node_id") REFERENCES "file_nodes"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "file_node_tags_tag_id_fkey"
    FOREIGN KEY ("tag_id") REFERENCES "file_tags"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "file_node_tags_tag_id_idx"
  ON "file_node_tags"("tag_id");
