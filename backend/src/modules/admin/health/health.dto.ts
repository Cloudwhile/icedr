export type AdminHealthStatus = 'ok' | 'warning' | 'error' | 'unknown';
export type AdminHealthCheckId =
  | 'application'
  | 'database'
  | 'storage'
  | 'mail'
  | 'queue'
  | 'reconcile';

export type AdminHealthReasonCode =
  | 'DATABASE_CONNECTION_FAILED'
  | 'STORAGE_NOT_CONFIGURED'
  | 'STORAGE_PROFILE_CHECK_FAILED'
  | 'STORAGE_CAPACITY_UNKNOWN'
  | 'MAIL_DISABLED'
  | 'MAIL_INCOMPLETE'
  | 'MAIL_UNVERIFIED'
  | 'MAIL_CHECK_FAILED'
  | 'QUEUE_NOT_CONFIGURED'
  | 'QUEUE_INCOMPLETE'
  | 'QUEUE_CHECK_FAILED'
  | 'RECONCILE_NEVER_RUN'
  | 'RECONCILE_FAILED'
  | 'RECONCILE_RUNNING'
  | 'RECONCILE_STALE'
  | 'RECONCILE_UNKNOWN'
  | 'RECONCILE_CHECK_FAILED'
  | 'CHECK_FAILED';

export type AdminHealthCheck = {
  id: AdminHealthCheckId;
  status: AdminHealthStatus;
  checkedAt: string;
  durationMs: number;
  reason: string | null;
  reasonCode?: AdminHealthReasonCode | null;
  settingsPath: string | null;
};

export type AdminHealthResponse = {
  status: AdminHealthStatus;
  checkedAt: string;
  checks: AdminHealthCheck[];
};
