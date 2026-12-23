-- Index preview_artifacts.expires_at for hourly ephemeral record sweeps
CREATE INDEX IF NOT EXISTS "preview_artifacts_expires_at_idx"
  ON "preview_artifacts"("expires_at");
