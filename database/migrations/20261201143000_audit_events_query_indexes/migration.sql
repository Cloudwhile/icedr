-- Add composite indexes for share audit lookups and keyset audit pagination
CREATE INDEX IF NOT EXISTS "audit_events_share_token_action_created_at_idx" ON "audit_events"("share_token", "action", "created_at");
CREATE INDEX IF NOT EXISTS "audit_events_created_at_id_idx" ON "audit_events"("created_at", "id");
