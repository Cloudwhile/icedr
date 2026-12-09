export type SqliteRawClient = {
  $executeRawUnsafe: (query: string) => Promise<unknown>;
  $queryRawUnsafe: <T = unknown>(query: string) => Promise<T>;
};

export async function configureSqlitePragmas(client: SqliteRawClient) {
  await client.$executeRawUnsafe('PRAGMA foreign_keys = ON');
  await client.$executeRawUnsafe('PRAGMA journal_mode = WAL');
  await client.$executeRawUnsafe('PRAGMA busy_timeout = 5000');
}

export async function ensureSqliteRuntimeSchema(client: SqliteRawClient) {
  await ensureSqliteColumn(
    client,
    'auth_settings',
    'minimum_authentication_methods',
    'INTEGER NOT NULL DEFAULT 1',
  );
  await ensureSqliteColumn(
    client,
    'auth_settings',
    'local_signup_enabled',
    'INTEGER NOT NULL DEFAULT 0',
  );
  await ensureSqliteColumn(client, 'users', 'email_verified_at', 'TEXT');
  await ensureSqliteColumn(client, 'users', 'legal_consent_version', 'TEXT');
  await ensureSqliteColumn(
    client,
    'users',
    'legal_consent_accepted_at',
    'TEXT',
  );
  await client.$executeRawUnsafe(
    `UPDATE "users"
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
       )`,
  );
  await ensureSqliteColumn(client, 'auth_passkeys', 'aaguid', 'TEXT');
  await ensureSqliteColumn(
    client,
    'auth_passkeys',
    'created_user_agent',
    'TEXT',
  );
  await ensureSqliteColumn(client, 'auth_passkeys', 'created_ip_hash', 'TEXT');
  await ensureSqliteColumn(
    client,
    'auth_passkeys',
    'last_used_user_agent',
    'TEXT',
  );
  await ensureSqliteColumn(
    client,
    'auth_passkeys',
    'last_used_ip_hash',
    'TEXT',
  );
  await ensureSqliteColumn(
    client,
    'auth_challenges',
    'attempt_count',
    'INTEGER NOT NULL DEFAULT 0',
  );
  await ensureSqliteColumn(client, 'auth_challenges', 'claimed_at', 'TEXT');
  await ensureSqliteColumn(
    client,
    'auth_challenges',
    'claim_token_hash',
    'TEXT',
  );
  await ensureSqliteColumn(client, 'auth_oauth_states', 'user_id', 'TEXT');
  await ensureSqliteColumn(
    client,
    'auth_oauth_states',
    'session_token_hash',
    'TEXT',
  );
  await ensureSqliteColumn(client, 'auth_oauth_states', 'purpose', 'TEXT');
  await ensureSqliteColumn(
    client,
    'auth_oauth_exchange_codes',
    'flow',
    "TEXT NOT NULL DEFAULT 'login'",
  );
  await ensureSqliteColumn(
    client,
    'auth_oauth_exchange_codes',
    'session_token_hash',
    'TEXT',
  );
  await ensureSqliteColumn(
    client,
    'auth_oauth_exchange_codes',
    'purpose',
    'TEXT',
  );
  await ensureSqlitePasskeySecurityTables(client);
  await ensureSqliteSetupOperationTable(client);
  await ensureSqliteColumn(
    client,
    'file_nodes',
    'space_scope',
    "TEXT NOT NULL DEFAULT 'workspace'",
  );
  await ensureSqliteColumn(
    client,
    'file_nodes',
    'directory_key',
    "TEXT NOT NULL DEFAULT ''",
  );
  await ensureSqliteColumn(
    client,
    'file_nodes',
    'owner_scope_key',
    "TEXT NOT NULL DEFAULT ''",
  );
  await ensureSqliteColumn(
    client,
    'file_nodes',
    'name_key',
    "TEXT NOT NULL DEFAULT ''",
  );
  await ensureSqliteFileIntegritySchema(client);
  await ensureSqliteStorageMigrationSchema(client);
  await ensureSqliteFileNodeParentIntegrity(client);
  await ensureSqliteFileTagsSchema(client);
  await ensureSqliteWorkspaceMembersSchema(client);
  await ensureSqliteColumn(
    client,
    'upload_sessions',
    'space_scope',
    "TEXT NOT NULL DEFAULT 'workspace'",
  );
  await ensureSqliteColumn(
    client,
    'upload_sessions',
    'requested_file_name',
    "TEXT NOT NULL DEFAULT ''",
  );
  await ensureSqliteColumn(
    client,
    'upload_sessions',
    'conflict_target_node_id',
    'TEXT',
  );
  await ensureSqliteColumn(
    client,
    'upload_sessions',
    'conflict_target_object_key',
    'TEXT',
  );
  await ensureSqliteColumn(
    client,
    'upload_sessions',
    'multipart_cleaned_at',
    'TEXT',
  );
  await ensureSqliteColumn(
    client,
    'storage_settings',
    'storage_profile_explicit',
    'INTEGER NOT NULL DEFAULT 0',
  );
  await ensureSqliteColumn(
    client,
    'storage_settings',
    'storage_mode',
    "TEXT NOT NULL DEFAULT 'local'",
  );
  const addedStoragePresetColumn = await ensureSqliteColumn(
    client,
    'storage_settings',
    'storage_preset',
    "TEXT NOT NULL DEFAULT 'custom'",
  );
  await ensureSqliteColumn(
    client,
    'storage_settings',
    'hybrid_object_threshold_bytes',
    'INTEGER NOT NULL DEFAULT 10485760',
  );
  await client.$executeRawUnsafe(
    `UPDATE "storage_settings"
     SET "storage_mode" = 'object'
     WHERE "distributed_storage_enabled" = 1
       AND "storage_mode" = 'local'`,
  );
  if (addedStoragePresetColumn) {
    await backfillSqliteStoragePresets(client);
  }
  await client.$executeRawUnsafe(
    `UPDATE "storage_settings"
     SET "storage_profile_explicit" = 1
     WHERE "storage_profile_explicit" = 0
       AND (
         "distributed_storage_enabled" = 1
         OR "storage_mode" <> 'local'
         OR "endpoint" <> ''
         OR "bucket" <> ''
         OR "access_key_id" <> ''
       )`,
  );
  await client.$executeRawUnsafe(
    `UPDATE "storage_settings" SET "quota_bytes" = NULL WHERE "quota_bytes" IS NOT NULL AND "quota_bytes" <= 0`,
  );
  await ensureSqliteStoragePoliciesSchema(client);
  await client.$executeRawUnsafe(
    `UPDATE "workspaces" SET "quota_bytes" = NULL WHERE "quota_bytes" IS NOT NULL AND "quota_bytes" <= 0`,
  );
  await client.$executeRawUnsafe(
    `UPDATE "workspaces" SET "default_user_quota_bytes" = NULL WHERE "default_user_quota_bytes" IS NOT NULL AND "default_user_quota_bytes" <= 0`,
  );
  await client.$executeRawUnsafe(
    `UPDATE "users" SET "storage_quota_bytes" = NULL WHERE "storage_quota_bytes" IS NOT NULL AND "storage_quota_bytes" <= 0`,
  );
  await client.$executeRawUnsafe(
    `UPDATE "upload_sessions"
     SET "requested_file_name" = "file_name"
     WHERE "requested_file_name" = ''`,
  );
  await client.$executeRawUnsafe(
    `CREATE UNIQUE INDEX IF NOT EXISTS "upload_sessions_resume_identity_active_idx"
     ON "upload_sessions"(
       "workspace_id",
       "space_scope",
       IFNULL("owner_user_id", ''),
       "resume_key"
     )
     WHERE "resume_key" IS NOT NULL
       AND "status" IN ('running', 'paused', 'failed')`,
  );
  await client.$executeRawUnsafe(
    'DROP INDEX IF EXISTS "upload_sessions_resume_key_active_idx"',
  );
  await client.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "file_nodes_workspace_id_space_scope_idx" ON "file_nodes"("workspace_id", "space_scope")',
  );
  await client.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "auth_challenges_flow_expires_at_used_at_idx" ON "auth_challenges"("flow", "expires_at", "used_at")',
  );
  await client.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "audit_events_share_token_action_created_at_idx" ON "audit_events"("share_token", "action", "created_at")',
  );
  await client.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "audit_events_created_at_id_idx" ON "audit_events"("created_at", "id")',
  );
}

export async function ensureSqliteFileNodeNameIndex(client: SqliteRawClient) {
  await client.$executeRawUnsafe(
    'CREATE UNIQUE INDEX IF NOT EXISTS "file_nodes_scope_directory_name_key" ON "file_nodes"("workspace_id", "space_scope", "owner_scope_key", "directory_key", "name_key")',
  );
}

async function ensureSqlitePasskeySecurityTables(client: SqliteRawClient) {
  const statements = [
    'CREATE TABLE IF NOT EXISTS "auth_rate_limits" ("id" TEXT NOT NULL PRIMARY KEY, "action" TEXT NOT NULL, "scope_hash" TEXT NOT NULL, "window_started_at" TEXT NOT NULL, "count" INTEGER NOT NULL DEFAULT 1, "updated_at" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)',
    'CREATE UNIQUE INDEX IF NOT EXISTS "auth_rate_limits_action_scope_hash_key" ON "auth_rate_limits"("action", "scope_hash")',
    'CREATE INDEX IF NOT EXISTS "auth_rate_limits_updated_at_idx" ON "auth_rate_limits"("updated_at")',
    'CREATE TABLE IF NOT EXISTS "auth_step_up_tokens" ("token_hash" TEXT NOT NULL PRIMARY KEY, "user_id" TEXT NOT NULL, "session_token_hash" TEXT NOT NULL, "method" TEXT NOT NULL, "purpose" TEXT NOT NULL, "expires_at" TEXT NOT NULL, "used_at" TEXT, "created_at" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "auth_step_up_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE)',
    'CREATE INDEX IF NOT EXISTS "auth_step_up_tokens_user_id_purpose_expires_at_idx" ON "auth_step_up_tokens"("user_id", "purpose", "expires_at")',
    'CREATE TABLE IF NOT EXISTS "auth_recovery_codes" ("id" TEXT NOT NULL PRIMARY KEY, "user_id" TEXT NOT NULL, "batch_id" TEXT NOT NULL, "code_hash" TEXT NOT NULL, "used_at" TEXT, "created_at" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "auth_recovery_codes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE)',
    'CREATE UNIQUE INDEX IF NOT EXISTS "auth_recovery_codes_code_hash_key" ON "auth_recovery_codes"("code_hash")',
    'CREATE INDEX IF NOT EXISTS "auth_recovery_codes_user_id_used_at_idx" ON "auth_recovery_codes"("user_id", "used_at")',
  ];
  for (const statement of statements) {
    await client.$executeRawUnsafe(statement);
  }
}

async function ensureSqliteSetupOperationTable(client: SqliteRawClient) {
  const statements = [
    'CREATE TABLE IF NOT EXISTS "setup_operations" ("operation_key" TEXT NOT NULL PRIMARY KEY, "status" TEXT NOT NULL, "payload_fingerprint" TEXT NOT NULL, "claim_token_hash" TEXT, "claimed_at" TEXT, "claim_expires_at" TEXT, "irreversible_started_at" TEXT, "completed_at" TEXT, "failed_at" TEXT, "failure_code" TEXT, "failure_message" TEXT, "created_at" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)',
    'CREATE INDEX IF NOT EXISTS "setup_operations_status_claim_expires_at_idx" ON "setup_operations"("status", "claim_expires_at")',
  ];
  for (const statement of statements) {
    await client.$executeRawUnsafe(statement);
  }
}

export async function ensureSqliteFileIntegritySchema(client: SqliteRawClient) {
  const integrityColumns = [
    ['checksum_algorithm', 'TEXT'],
    ['checksum_value', 'TEXT'],
    ['integrity_status', "TEXT NOT NULL DEFAULT 'unknown'"],
    ['last_verified_at', 'TEXT'],
    ['verification_failure_code', 'TEXT'],
    ['integrity_acknowledged_at', 'TEXT'],
    ['integrity_acknowledged_by', 'TEXT'],
  ] as const;
  for (const tableName of ['file_nodes', 'file_versions'] as const) {
    for (const [columnName, definition] of integrityColumns) {
      await ensureSqliteColumn(client, tableName, columnName, definition);
    }
  }

  const statements = [
    'CREATE TABLE IF NOT EXISTS "blob_integrity_tasks" ("id" TEXT NOT NULL PRIMARY KEY, "actor_user_id" TEXT, "status" TEXT NOT NULL, "scope" TEXT NOT NULL, "workspace_id" TEXT, "mode" TEXT NOT NULL, "target" JSONB NOT NULL DEFAULT \'{}\', "batch_size" INTEGER NOT NULL, "concurrency" INTEGER NOT NULL, "bandwidth_limit_bytes_per_second" INTEGER, "max_attempts" INTEGER NOT NULL, "progress" JSONB NOT NULL DEFAULT \'{}\', "cursor" JSONB NOT NULL DEFAULT \'{}\', "retry_of_task_id" TEXT, "retry_result_ids" JSONB NOT NULL DEFAULT \'[]\', "lease_key" TEXT, "lease_owner" TEXT, "lease_expires_at" TEXT, "failure_code" TEXT, "failure_message" TEXT, "snapshot_at" TEXT NOT NULL, "target_count" INTEGER, "created_at" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, "started_at" TEXT, "finished_at" TEXT)',
    'CREATE TABLE IF NOT EXISTS "blob_integrity_results" ("id" TEXT NOT NULL PRIMARY KEY, "task_id" TEXT NOT NULL, "source_result_id" TEXT, "workspace_id" TEXT NOT NULL, "node_id" TEXT, "version_id" TEXT, "target_key" TEXT NOT NULL, "object_key" TEXT NOT NULL, "status" TEXT NOT NULL, "expected_hash" TEXT, "actual_hash" TEXT, "expected_size_bytes" INTEGER, "size_bytes" INTEGER, "bytes_read" INTEGER NOT NULL DEFAULT 0, "attempts" INTEGER NOT NULL DEFAULT 1, "error_code" TEXT, "error_message" TEXT, "checked_at" TEXT NOT NULL, "acknowledged_at" TEXT, "acknowledged_by" TEXT, CONSTRAINT "blob_integrity_results_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "blob_integrity_tasks" ("id") ON DELETE CASCADE ON UPDATE CASCADE)',
    'CREATE UNIQUE INDEX IF NOT EXISTS "blob_integrity_tasks_lease_key_key" ON "blob_integrity_tasks"("lease_key")',
    'CREATE INDEX IF NOT EXISTS "blob_integrity_tasks_created_at_idx" ON "blob_integrity_tasks"("created_at")',
    'CREATE INDEX IF NOT EXISTS "blob_integrity_tasks_status_created_at_idx" ON "blob_integrity_tasks"("status", "created_at")',
    'CREATE INDEX IF NOT EXISTS "blob_integrity_tasks_status_lease_expires_at_idx" ON "blob_integrity_tasks"("status", "lease_expires_at")',
    'CREATE INDEX IF NOT EXISTS "blob_integrity_tasks_workspace_created_at_idx" ON "blob_integrity_tasks"("workspace_id", "created_at")',
    'CREATE INDEX IF NOT EXISTS "blob_integrity_tasks_retry_of_task_id_idx" ON "blob_integrity_tasks"("retry_of_task_id")',
    'CREATE UNIQUE INDEX IF NOT EXISTS "blob_integrity_results_task_target_key" ON "blob_integrity_results"("task_id", "target_key")',
    'CREATE INDEX IF NOT EXISTS "blob_integrity_results_task_status_checked_at_idx" ON "blob_integrity_results"("task_id", "status", "checked_at")',
    'CREATE INDEX IF NOT EXISTS "blob_integrity_results_workspace_node_idx" ON "blob_integrity_results"("workspace_id", "node_id")',
    'CREATE INDEX IF NOT EXISTS "blob_integrity_results_source_result_id_idx" ON "blob_integrity_results"("source_result_id")',
  ];
  for (const statement of statements) {
    await client.$executeRawUnsafe(statement);
  }
  await ensureSqliteColumn(
    client,
    'blob_integrity_tasks',
    'target_count',
    'INTEGER',
  );
  await ensureSqliteColumn(
    client,
    'blob_integrity_tasks',
    'active_key',
    'TEXT',
  );
  await client.$executeRawUnsafe(
    'CREATE UNIQUE INDEX IF NOT EXISTS "blob_integrity_tasks_active_key_key" ON "blob_integrity_tasks"("active_key")',
  );
  await ensureSqliteColumn(
    client,
    'blob_integrity_results',
    'acknowledged_at',
    'TEXT',
  );
  await ensureSqliteColumn(
    client,
    'blob_integrity_results',
    'acknowledged_by',
    'TEXT',
  );
}

export async function ensureSqliteStorageMigrationSchema(
  client: SqliteRawClient,
) {
  const statements = [
    'CREATE TABLE IF NOT EXISTS "blob_migration_tasks" ("id" TEXT NOT NULL PRIMARY KEY, "active_key" TEXT, "actor_user_id" TEXT, "status" TEXT NOT NULL, "mode" TEXT NOT NULL, "workspace_id" TEXT, "delete_source" INTEGER NOT NULL DEFAULT 0, "dry_run" INTEGER NOT NULL DEFAULT 0, "threshold_bytes" INTEGER, "batch_size" INTEGER NOT NULL DEFAULT 50, "concurrency" INTEGER NOT NULL DEFAULT 2, "progress" JSONB NOT NULL DEFAULT \'{}\', "cursor" JSONB NOT NULL DEFAULT \'{}\', "retry_of_task_id" TEXT, "retry_result_ids" JSONB NOT NULL DEFAULT \'[]\', "lease_key" TEXT, "lease_owner" TEXT, "lease_expires_at" TEXT, "failure_code" TEXT, "failure_message" TEXT, "snapshot_at" TEXT NOT NULL, "target_count" INTEGER, "created_at" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, "started_at" TEXT, "finished_at" TEXT)',
    'CREATE TABLE IF NOT EXISTS "blob_migration_results" ("id" TEXT NOT NULL PRIMARY KEY, "task_id" TEXT NOT NULL, "source_result_id" TEXT, "workspace_id" TEXT NOT NULL, "node_id" TEXT, "version_id" TEXT, "target_key" TEXT NOT NULL, "source_object_key" TEXT NOT NULL, "target_object_key" TEXT, "status" TEXT NOT NULL, "size_bytes" INTEGER NOT NULL DEFAULT 0, "checksum_value" TEXT, "source_deleted" INTEGER NOT NULL DEFAULT 0, "error_code" TEXT, "error_message" TEXT, "processed_at" TEXT NOT NULL, CONSTRAINT "blob_migration_results_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "blob_migration_tasks" ("id") ON DELETE CASCADE ON UPDATE CASCADE)',
    'CREATE UNIQUE INDEX IF NOT EXISTS "blob_migration_tasks_active_key_key" ON "blob_migration_tasks"("active_key")',
    'CREATE UNIQUE INDEX IF NOT EXISTS "blob_migration_tasks_lease_key_key" ON "blob_migration_tasks"("lease_key")',
    'CREATE INDEX IF NOT EXISTS "blob_migration_tasks_created_at_idx" ON "blob_migration_tasks"("created_at")',
    'CREATE INDEX IF NOT EXISTS "blob_migration_tasks_status_created_at_idx" ON "blob_migration_tasks"("status", "created_at")',
    'CREATE INDEX IF NOT EXISTS "blob_migration_tasks_status_lease_expires_at_idx" ON "blob_migration_tasks"("status", "lease_expires_at")',
    'CREATE INDEX IF NOT EXISTS "blob_migration_tasks_workspace_created_at_idx" ON "blob_migration_tasks"("workspace_id", "created_at")',
    'CREATE INDEX IF NOT EXISTS "blob_migration_tasks_retry_of_task_id_idx" ON "blob_migration_tasks"("retry_of_task_id")',
    'CREATE UNIQUE INDEX IF NOT EXISTS "blob_migration_results_task_target_key" ON "blob_migration_results"("task_id", "target_key")',
    'CREATE INDEX IF NOT EXISTS "blob_migration_results_task_status_processed_at_idx" ON "blob_migration_results"("task_id", "status", "processed_at")',
    'CREATE INDEX IF NOT EXISTS "blob_migration_results_workspace_node_idx" ON "blob_migration_results"("workspace_id", "node_id")',
    'CREATE INDEX IF NOT EXISTS "blob_migration_results_source_result_id_idx" ON "blob_migration_results"("source_result_id")',
  ];
  for (const statement of statements) {
    await client.$executeRawUnsafe(statement);
  }
  await ensureSqliteColumn(
    client,
    'blob_migration_tasks',
    'source_policy_id',
    'TEXT',
  );
  await ensureSqliteColumn(
    client,
    'blob_migration_tasks',
    'target_policy_id',
    'TEXT',
  );
}

export async function ensureSqliteStoragePoliciesSchema(
  client: SqliteRawClient,
) {
  await client.$executeRawUnsafe(
    'CREATE TABLE IF NOT EXISTS "storage_policies" ("id" TEXT NOT NULL PRIMARY KEY, "name" TEXT NOT NULL, "provider_type" TEXT NOT NULL, "enabled" INTEGER NOT NULL DEFAULT 0, "is_default" INTEGER NOT NULL DEFAULT 0, "local_subpath" TEXT NOT NULL DEFAULT \'\', "endpoint" TEXT NOT NULL DEFAULT \'\', "region" TEXT NOT NULL DEFAULT \'us-east-1\', "bucket" TEXT NOT NULL DEFAULT \'\', "access_key_id" TEXT NOT NULL DEFAULT \'\', "secret_access_key" TEXT NOT NULL DEFAULT \'\', "force_path_style" INTEGER NOT NULL DEFAULT 1, "quota_bytes" INTEGER, "created_at" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)',
  );
  await client.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "storage_policies_enabled_default_idx" ON "storage_policies"("enabled", "is_default")',
  );
  await ensureSqliteColumn(client, 'workspaces', 'storage_policy_id', 'TEXT');
  await client.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "workspaces_storage_policy_id_idx" ON "workspaces"("storage_policy_id")',
  );
  await ensureSqliteColumn(client, 'file_nodes', 'storage_policy_id', 'TEXT');
  await ensureSqliteColumn(
    client,
    'file_nodes',
    'mounted_storage_policy_id',
    'TEXT',
  );
  await client.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "file_nodes_storage_policy_id_idx" ON "file_nodes"("storage_policy_id")',
  );
  await client.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "file_nodes_mounted_storage_policy_id_idx" ON "file_nodes"("mounted_storage_policy_id")',
  );
  await ensureSqliteColumn(
    client,
    'file_versions',
    'storage_policy_id',
    'TEXT',
  );
  await client.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "file_versions_storage_policy_id_idx" ON "file_versions"("storage_policy_id")',
  );
  await ensureSqliteColumn(
    client,
    'preview_artifacts',
    'storage_policy_id',
    'TEXT',
  );
  await ensureSqliteColumn(
    client,
    'upload_sessions',
    'storage_policy_id',
    'TEXT',
  );
  await client.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "upload_sessions_storage_policy_id_idx" ON "upload_sessions"("storage_policy_id")',
  );
  await client.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "upload_sessions_policy_status_expires_idx" ON "upload_sessions"("storage_policy_id", "status", "expires_at")',
  );

  await client.$executeRawUnsafe(
    `INSERT OR IGNORE INTO "storage_policies" (
       "id", "name", "provider_type", "enabled", "is_default", "local_subpath", "quota_bytes", "created_at", "updated_at"
     )
     SELECT
       'sp_default_local',
       'Local Default Storage',
       'local',
       1,
       CASE
         WHEN "storage_mode" IN ('object', 'hybrid')
           AND "endpoint" <> ''
           AND "bucket" <> ''
           AND "access_key_id" <> ''
           AND "secret_access_key" <> ''
         THEN 0
         ELSE 1
       END,
       '',
       CASE WHEN "storage_mode" = 'local' THEN "quota_bytes" ELSE NULL END,
       "updated_at",
       "updated_at"
     FROM "storage_settings"
     WHERE "setting_key" = 'global'`,
  );
  await client.$executeRawUnsafe(
    `INSERT OR IGNORE INTO "storage_policies" (
       "id", "name", "provider_type", "enabled", "is_default", "local_subpath", "created_at", "updated_at"
     )
     SELECT
       'sp_default_local',
       'Local Default Storage',
       'local',
       1,
       1,
       '',
       CURRENT_TIMESTAMP,
       CURRENT_TIMESTAMP
     WHERE NOT EXISTS (SELECT 1 FROM "storage_policies")`,
  );
  await client.$executeRawUnsafe(
    `INSERT OR IGNORE INTO "storage_policies" (
       "id", "name", "provider_type", "enabled", "is_default", "local_subpath",
       "endpoint", "region", "bucket", "access_key_id", "secret_access_key", "force_path_style",
       "quota_bytes", "created_at", "updated_at"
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
       CASE WHEN "endpoint" <> '' AND "bucket" <> '' AND "access_key_id" <> '' AND "secret_access_key" <> '' THEN 1 ELSE 0 END,
       CASE WHEN "storage_mode" IN ('object', 'hybrid') AND "endpoint" <> '' AND "bucket" <> '' AND "access_key_id" <> '' AND "secret_access_key" <> '' THEN 1 ELSE 0 END,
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
       AND ("endpoint" <> '' OR "bucket" <> '' OR "access_key_id" <> '' OR "storage_mode" IN ('object', 'hybrid'))`,
  );
  await client.$executeRawUnsafe(
    `UPDATE "file_nodes"
     SET "storage_policy_id" = CASE
       WHEN "object_key" LIKE 'local/%' THEN 'sp_default_local'
       WHEN EXISTS (SELECT 1 FROM "storage_policies" WHERE "id" = 'sp_legacy_object') THEN 'sp_legacy_object'
       ELSE 'sp_default_local'
     END
     WHERE "object_key" IS NOT NULL
       AND "storage_policy_id" IS NULL`,
  );
  await client.$executeRawUnsafe(
    `UPDATE "file_versions"
     SET "storage_policy_id" = CASE
       WHEN "object_key" LIKE 'local/%' THEN 'sp_default_local'
       WHEN EXISTS (SELECT 1 FROM "storage_policies" WHERE "id" = 'sp_legacy_object') THEN 'sp_legacy_object'
       ELSE 'sp_default_local'
     END
     WHERE "storage_policy_id" IS NULL`,
  );
  await client.$executeRawUnsafe(
    `UPDATE "upload_sessions"
     SET "storage_policy_id" = CASE
       WHEN "object_key" LIKE 'local/%' THEN 'sp_default_local'
       WHEN EXISTS (SELECT 1 FROM "storage_policies" WHERE "id" = 'sp_legacy_object') THEN 'sp_legacy_object'
       ELSE 'sp_default_local'
     END
     WHERE "storage_policy_id" IS NULL`,
  );
  await client.$executeRawUnsafe(
    `UPDATE "preview_artifacts"
     SET "storage_policy_id" = CASE
       WHEN COALESCE("preview_object_key", "source_object_key", '') LIKE 'local/%' THEN 'sp_default_local'
       WHEN EXISTS (SELECT 1 FROM "storage_policies" WHERE "id" = 'sp_legacy_object') THEN 'sp_legacy_object'
       ELSE 'sp_default_local'
     END
     WHERE ("preview_object_key" IS NOT NULL OR "source_object_key" IS NOT NULL)
       AND "storage_policy_id" IS NULL`,
  );
}

async function backfillSqliteStoragePresets(client: SqliteRawClient) {
  const rows = await client.$queryRawUnsafe<unknown>(
    `SELECT "setting_key", "endpoint"
     FROM "storage_settings"
     WHERE "storage_preset" = 'custom'
       AND "endpoint" <> ''`,
  );
  if (!Array.isArray(rows)) return;
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const record = row as Record<string, unknown>;
    const settingKey =
      typeof record.setting_key === 'string' ? record.setting_key : '';
    const endpoint = typeof record.endpoint === 'string' ? record.endpoint : '';
    if (!settingKey || !endpoint) continue;
    const detected = detectSqliteEndpointPreset(endpoint);
    if (detected === 'custom') continue;
    const safeKey = settingKey.replace(/'/g, "''");
    await client.$executeRawUnsafe(
      `UPDATE "storage_settings"
       SET "storage_preset" = '${detected}'
       WHERE "setting_key" = '${safeKey}'
         AND "storage_preset" = 'custom'`,
    );
  }
}

function detectSqliteEndpointPreset(endpoint: string) {
  try {
    const hostname = new URL(endpoint.trim()).hostname.toLowerCase();
    if (/(?:^|\.)amazonaws\.com(?:\.cn)?$/i.test(hostname)) return 'aws';
    if (/(?:^|\.)myqcloud\.com$/i.test(hostname)) return 'tencent-cos';
    if (/(?:^|\.)aliyuncs\.com$/i.test(hostname)) return 'aliyun-oss';
    if (/(?:^|\.)r2\.cloudflarestorage\.com$/i.test(hostname)) {
      return 'cloudflare-r2';
    }
  } catch {
    return 'custom';
  }
  return 'custom';
}

export async function ensureSqliteFileNodeParentIntegrity(
  client: SqliteRawClient,
) {
  const statements = [
    `CREATE TRIGGER IF NOT EXISTS "file_nodes_parent_insert_guard"
     BEFORE INSERT ON "file_nodes"
     FOR EACH ROW
     WHEN NEW."parent_node_id" IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM "file_nodes" AS "parent"
         WHERE "parent"."id" = NEW."parent_node_id"
       )
     BEGIN
       SELECT RAISE(ABORT, 'file_nodes.parent_node_id references a missing node');
     END`,
    `CREATE TRIGGER IF NOT EXISTS "file_nodes_parent_update_guard"
     BEFORE UPDATE OF "parent_node_id" ON "file_nodes"
     FOR EACH ROW
     WHEN NEW."parent_node_id" IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM "file_nodes" AS "parent"
         WHERE "parent"."id" = NEW."parent_node_id"
       )
     BEGIN
       SELECT RAISE(ABORT, 'file_nodes.parent_node_id references a missing node');
     END`,
    `CREATE TRIGGER IF NOT EXISTS "file_nodes_parent_delete_cascade"
     BEFORE DELETE ON "file_nodes"
     FOR EACH ROW
     BEGIN
       DELETE FROM "file_nodes"
       WHERE "id" IN (
         WITH RECURSIVE "descendants"("id") AS (
           SELECT "id" FROM "file_nodes"
           WHERE "parent_node_id" = OLD."id"
           UNION
           SELECT "child"."id"
           FROM "file_nodes" AS "child"
           INNER JOIN "descendants"
             ON "child"."parent_node_id" = "descendants"."id"
         )
         SELECT "id" FROM "descendants"
         WHERE "id" <> OLD."id"
       );
     END`,
  ];
  for (const statement of statements) {
    await client.$executeRawUnsafe(statement);
  }

  const rows = await client.$queryRawUnsafe<unknown>(
    `SELECT "child"."id", "child"."parent_node_id"
     FROM "file_nodes" AS "child"
     LEFT JOIN "file_nodes" AS "parent"
       ON "parent"."id" = "child"."parent_node_id"
     WHERE "child"."parent_node_id" IS NOT NULL
       AND "parent"."id" IS NULL
     ORDER BY "child"."id"
     LIMIT 10`,
  );
  const orphans = Array.isArray(rows)
    ? rows.filter(
        (row): row is { id: string; parent_node_id: string } =>
          typeof row === 'object' &&
          row !== null &&
          typeof (row as { id?: unknown }).id === 'string' &&
          typeof (row as { parent_node_id?: unknown }).parent_node_id ===
            'string',
      )
    : [];
  if (orphans.length > 0) {
    throw new Error(
      `SQLite contains file nodes with missing parents: ${orphans
        .map(
          ({ id, parent_node_id: parentNodeId }) => `${id} -> ${parentNodeId}`,
        )
        .join(', ')}`,
    );
  }
}

export async function ensureSqliteFileTagsSchema(client: SqliteRawClient) {
  const statements = [
    'CREATE TABLE IF NOT EXISTS "file_tags" ("id" TEXT NOT NULL PRIMARY KEY, "workspace_id" TEXT NOT NULL, "space_scope" TEXT NOT NULL DEFAULT \'workspace\', "owner_scope_key" TEXT NOT NULL DEFAULT \'\', "owner_user_id" TEXT, "name" TEXT NOT NULL, "name_key" TEXT NOT NULL DEFAULT \'\', "color" TEXT NOT NULL DEFAULT \'blue\', "created_at" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "file_tags_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces" ("id") ON DELETE CASCADE ON UPDATE CASCADE)',
    'CREATE UNIQUE INDEX IF NOT EXISTS "file_tags_scope_name_key" ON "file_tags"("workspace_id", "space_scope", "owner_scope_key", "name_key")',
    'CREATE INDEX IF NOT EXISTS "file_tags_workspace_scope_idx" ON "file_tags"("workspace_id", "space_scope", "owner_scope_key")',
    'CREATE TABLE IF NOT EXISTS "file_node_tags" ("node_id" TEXT NOT NULL, "tag_id" TEXT NOT NULL, "created_at" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY ("node_id", "tag_id"), CONSTRAINT "file_node_tags_node_id_fkey" FOREIGN KEY ("node_id") REFERENCES "file_nodes" ("id") ON DELETE CASCADE ON UPDATE CASCADE, CONSTRAINT "file_node_tags_tag_id_fkey" FOREIGN KEY ("tag_id") REFERENCES "file_tags" ("id") ON DELETE CASCADE ON UPDATE CASCADE)',
    'CREATE INDEX IF NOT EXISTS "file_node_tags_tag_id_idx" ON "file_node_tags"("tag_id")',
  ];
  for (const statement of statements) {
    await client.$executeRawUnsafe(statement);
  }
}

export async function ensureSqliteWorkspaceMembersSchema(
  client: SqliteRawClient,
) {
  const statements = [
    'CREATE TABLE IF NOT EXISTS "workspace_members" ("workspace_id" TEXT NOT NULL, "user_id" TEXT NOT NULL, "role" TEXT NOT NULL DEFAULT \'contributor\', "created_at" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY ("workspace_id", "user_id"), CONSTRAINT "workspace_members_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces" ("id") ON DELETE CASCADE ON UPDATE CASCADE, CONSTRAINT "workspace_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE)',
    'CREATE INDEX IF NOT EXISTS "workspace_members_user_id_idx" ON "workspace_members"("user_id")',
    'CREATE INDEX IF NOT EXISTS "workspace_members_workspace_role_idx" ON "workspace_members"("workspace_id", "role")',
  ];
  for (const statement of statements) {
    await client.$executeRawUnsafe(statement);
  }

  await client.$executeRawUnsafe(
    `UPDATE "users" SET "role" = 'user' WHERE "role" = 'member'`,
  );
  await client.$executeRawUnsafe(
    `UPDATE "users"
     SET "role" = 'owner'
     WHERE "id" = (
       SELECT "id" FROM "users"
       WHERE "role" = 'admin'
       ORDER BY "created_at" ASC, "id" ASC
       LIMIT 1
     )
     AND NOT EXISTS (SELECT 1 FROM "users" WHERE "role" = 'owner')`,
  );
  await client.$executeRawUnsafe(
    `INSERT OR IGNORE INTO "workspace_members" ("workspace_id", "user_id", "role", "created_at", "updated_at")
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
     WHERE EXISTS (SELECT 1 FROM "workspaces" WHERE "id" = 'workspace-default')`,
  );

  const workspaceColumns = await client.$queryRawUnsafe<unknown>(
    'PRAGMA table_info("workspaces")',
  );
  const rootNodeNullable =
    Array.isArray(workspaceColumns) &&
    workspaceColumns.some((column) => {
      if (!column || typeof column !== 'object') return false;
      const record = column as Record<string, unknown>;
      return (
        record.name === 'root_node_id' && Number(record.notnull ?? 1) === 0
      );
    });
  if (rootNodeNullable) {
    await client.$executeRawUnsafe(
      `UPDATE "workspaces" SET "root_node_id" = NULL WHERE "root_node_id" = 'node-root'`,
    );
  }
}

async function ensureSqliteColumn(
  client: SqliteRawClient,
  tableName: string,
  columnName: string,
  definition: string,
): Promise<boolean> {
  const columns = await client.$queryRawUnsafe(
    `PRAGMA table_info("${tableName}")`,
  );
  if (sqliteColumnsInclude(columns, columnName)) return false;
  await client.$executeRawUnsafe(
    `ALTER TABLE "${tableName}" ADD COLUMN "${columnName}" ${definition}`,
  );
  return true;
}

function sqliteColumnsInclude(columns: unknown, columnName: string) {
  if (!Array.isArray(columns)) return false;
  return columns.some((column) => {
    if (!column || typeof column !== 'object') return false;
    const record = column as Record<string, unknown>;
    return record.name === columnName;
  });
}
