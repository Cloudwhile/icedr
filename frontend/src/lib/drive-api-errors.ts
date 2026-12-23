export type DriveApiErrorKind =
  | "auth-expired"
  | "conflict"
  | "forbidden"
  | "gone"
  | "html-response"
  | "network"
  | "not-found"
  | "quota"
  | "rate-limited"
  | "server"
  | "unknown"
  | "validation";

export type DriveApiErrorScope = "form" | "global" | "share";

export type DriveApiErrorMessage = {
  code?: string;
  currentStatus?: string;
  details?: Record<string, unknown>;
  message: string;
  retryAfter?: number;
};

export class DriveApiError extends Error {
  readonly kind: DriveApiErrorKind;

  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string,
    readonly retryAfter?: number,
    readonly currentStatus?: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "DriveApiError";
    this.kind = classifyDriveApiStatus(status, code);
  }
}

export function createDriveApiUnavailableError(): DriveApiError {
  return new DriveApiError("Drive API is unavailable", undefined, "DRIVE_API_UNAVAILABLE");
}

function parseRetryAfterHeader(response: Response): number | undefined {
  const raw = response.headers.get("retry-after")?.trim();
  if (!raw) return undefined;
  if (/^\d+$/.test(raw)) {
    const seconds = Number.parseInt(raw, 10);
    return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
  }
  const timestamp = Date.parse(raw);
  if (Number.isFinite(timestamp)) {
    return Math.max(0, Math.ceil((timestamp - Date.now()) / 1000));
  }
  return undefined;
}

export async function readDriveApiError(response: Response, fallback = "Drive API request failed"): Promise<DriveApiErrorMessage> {
  const headerRetryAfter = parseRetryAfterHeader(response);
  const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
  if (contentType.includes("text/html")) {
    return {
      message: "Drive API returned an HTML response",
      code: "DRIVE_API_HTML_RESPONSE",
      ...(headerRetryAfter !== undefined ? { retryAfter: headerRetryAfter } : {}),
    };
  }
  if (
    !contentType.includes("application/json") &&
    !contentType.includes("application/problem+json") &&
    !contentType.includes("+json")
  ) {
    return {
      message: fallback,
      code: undefined,
      ...(headerRetryAfter !== undefined ? { retryAfter: headerRetryAfter } : {}),
    };
  }

  try {
    const body = (await response.json()) as unknown;
    if (!body || typeof body !== "object") {
      return {
        message: fallback,
        code: undefined,
        ...(headerRetryAfter !== undefined ? { retryAfter: headerRetryAfter } : {}),
      };
    }
    const record = body as {
      code?: unknown;
      currentStatus?: unknown;
      detail?: unknown;
      message?: unknown;
      retryAfter?: unknown;
      title?: unknown;
    };
    const code = record.code;
    const currentStatus = record.currentStatus;
    const message = record.message;
    const retryAfter = record.retryAfter;
    const resolvedMessage = Array.isArray(message)
      ? message.filter((item): item is string => typeof item === "string").join("; ")
      : typeof message === "string" && message.trim()
        ? message
        : typeof record.detail === "string" && record.detail.trim()
          ? record.detail
          : typeof record.title === "string" && record.title.trim()
            ? record.title
            : fallback;
    const resolvedRetryAfter =
      typeof retryAfter === "number" && Number.isFinite(retryAfter) && retryAfter >= 0
        ? retryAfter
        : headerRetryAfter;
    const extraDetails: Record<string, unknown> = {};
    for (const key of ["activeCount", "objectCount", "totalBytes"] as const) {
      const val = (body as Record<string, unknown>)[key];
      if (typeof val === "number" && Number.isFinite(val)) {
        extraDetails[key] = val;
      }
    }
    for (const key of ["scope", "purpose", "capability"] as const) {
      const val = (body as Record<string, unknown>)[key];
      if (typeof val === "string" && val.trim()) {
        extraDetails[key] = val.trim();
      }
    }
    return {
      message: resolvedMessage || fallback,
      code: typeof code === "string" ? code : undefined,
      ...(Object.keys(extraDetails).length > 0 ? { details: extraDetails } : {}),
      ...(typeof currentStatus === "string" ? { currentStatus } : {}),
      ...(resolvedRetryAfter !== undefined ? { retryAfter: resolvedRetryAfter } : {}),
    };
  } catch {
    return {
      message: fallback,
      code: undefined,
      ...(headerRetryAfter !== undefined ? { retryAfter: headerRetryAfter } : {}),
    };
  }
}

export function createDriveApiResponseError(
  response: Response,
  apiError: DriveApiErrorMessage,
): DriveApiError {
  return new DriveApiError(
    apiError.message,
    response.status,
    apiError.code,
    apiError.retryAfter,
    apiError.currentStatus,
    apiError.details,
  );
}

export function normalizeDriveApiError(error: unknown, fallback = "Drive API request failed"): DriveApiError {
  if (error instanceof DriveApiError) return error;
  if (error instanceof Error && error.message) return new DriveApiError(error.message);
  return new DriveApiError(fallback);
}

export function getDriveApiErrorMessage(
  error: unknown,
  translate: (key: string, values?: Record<string, string | number>) => string,
  options: { fallbackKey?: string; scope?: DriveApiErrorScope } = {},
): string {
  const apiError = normalizeDriveApiError(error);
  const key = getDriveApiErrorMessageKey(apiError, options.scope ?? "global");
  if (key) return translate(key);
  return translate(options.fallbackKey ?? "errors.unknown");
}

export function getDriveApiErrorMessageKey(
  error: DriveApiError,
  scope: DriveApiErrorScope,
): string | null {
  const transferFailureKey = getTransferFailureMessageKey(error.code);
  if (transferFailureKey) return transferFailureKey;
  if (scope === "share") return getShareErrorMessageKey(error);
  const sharedCodeKey = getCommonErrorCodeMessageKey(error.code, error.details);
  if (sharedCodeKey) return sharedCodeKey;
  if (scope === "form") return getFormErrorMessageKey(error);

  switch (error.kind) {
    case "auth-expired":
      return "errors.authExpired";
    case "conflict":
      return "errors.conflict";
    case "forbidden":
      return "errors.forbidden";
    case "gone":
      return "errors.gone";
    case "html-response":
      return "errors.htmlResponse";
    case "network":
      return "errors.network";
    case "not-found":
      return "errors.notFound";
    case "quota":
      return "errors.storageQuotaExceeded";
    case "rate-limited":
      return "errors.rateLimited";
    case "server":
      return "errors.server";
    case "validation":
      return "errors.validation";
    default:
      return null;
  }
}

function getTransferFailureMessageKey(code?: string) {
  if (!code || !transferFailureCodes.has(code)) return null;
  return `transfers.failureReason.${code}`;
}

const transferFailureCodes = new Set([
  "TRANSFER_FAILED",
  "TRANSFER_EXPIRED",
  "TRANSFER_STALLED",
  "UPLOAD_FAILED",
  "UPLOAD_SESSION_EXPIRED",
  "DOWNLOAD_INTENT_EXPIRED",
  "DOWNLOAD_FAILED",
  "PREVIEW_UNSUPPORTED",
  "PREVIEW_TOO_LARGE",
  "STORAGE_RECONCILE_FAILED",
]);

export function isAuthExpiredApiError(error: unknown): boolean {
  return error instanceof DriveApiError && error.kind === "auth-expired";
}

export function isUploadConflictSkippedApiError(error: unknown): boolean {
  return (
    error instanceof DriveApiError
    && error.status === 409
    && error.code === "UPLOAD_CONFLICT_SKIPPED"
  );
}

function getFormErrorMessageKey(error: DriveApiError): string | null {
  if (error.code === "AUTH_REAUTH_FAILED") {
    return "errors.reauthenticationFailed";
  }
  if (error.code === "AUTH_REAUTH_REQUIRED") {
    return "errors.reauthenticationRequired";
  }
  if (error.code === "AUTH_REAUTH_METHOD_UNAVAILABLE") {
    return "errors.reauthenticationMethodUnavailable";
  }
  if (error.code === "AUTH_METHOD_POLICY_REQUIRED") {
    return "errors.authenticationMethodPolicy";
  }
  if (error.code === "AUTH_RECOVERY_CODE_INVALID") {
    return "errors.recoveryCodeInvalid";
  }
  if (error.code === "PASSKEY_CEREMONY_UNAVAILABLE") {
    return "errors.passkeyCeremonyUnavailable";
  }
  if (error.code === "PASSKEY_VERIFICATION_FAILED") {
    return "errors.passkeyVerificationFailed";
  }
  if (error.code === "PASSKEY_NOT_FOUND") {
    return "errors.passkeyNotFound";
  }
  if (error.code === "PASSKEY_SETTINGS_IN_USE") {
    return "errors.passkeySettingsInUse";
  }
  if (error.code === "AUTH_LAST_LOGIN_METHOD") {
    return "errors.lastLoginMethod";
  }
  switch (error.kind) {
    case "auth-expired":
      return "errors.authExpired";
    case "conflict":
      return "errors.formConflict";
    case "forbidden":
      return "errors.formForbidden";
    case "rate-limited":
      return "errors.rateLimited";
    case "validation":
      return "errors.formInvalid";
    default:
      return getDriveApiErrorMessageKey(error, "global");
  }
}

function getShareErrorMessageKey(error: DriveApiError): string {
  const codeMessageKey = getShareErrorCodeMessageKey(error.code);
  if (codeMessageKey) return codeMessageKey;
  if (error.kind === "gone") {
    return "errors.shareUnavailable";
  }

  switch (error.kind) {
    case "auth-expired":
      return "errors.shareAccessDenied";
    case "forbidden":
      return "errors.shareAccessDenied";
    case "network":
      return "errors.shareNetwork";
    case "not-found":
      return "errors.shareUnavailable";
    case "rate-limited":
      return "errors.shareRateLimited";
    case "validation":
      return "errors.formInvalid";
    default:
      return "errors.shareRequestFailed";
  }
}

function getCommonErrorCodeMessageKey(
  code?: string,
  details?: Record<string, unknown>,
): string | null {
  switch (code) {
    case "STORAGE_QUOTA_EXCEEDED": {
      const scope = details?.scope;
      if (scope === "user") return "errors.storageQuotaExceededUser";
      if (scope === "workspace") return "errors.storageQuotaExceededWorkspace";
      if (scope === "policy") return "errors.storageQuotaExceededPolicy";
      if (scope === "global") return "errors.storageQuotaExceededGlobal";
      return "errors.storageQuotaExceeded";
    }
    case "STORAGE_QUOTA_INVALID":
      return "errors.storageQuotaInvalid";
    case "AUTH_REAUTH_REQUIRED":
      return "errors.reauthenticationRequired";
    case "WORKSPACE_PERMISSION_DENIED":
      return "errors.workspacePermissionDenied";
    case "WORKSPACE_LAST_MANAGER_PROTECTED":
      return "errors.workspaceLastManagerProtected";
    case "PLATFORM_LAST_OWNER_PROTECTED":
      return "errors.platformLastOwnerProtected";
    case "STORAGE_S3_OBJECTS_EXIST":
      return "errors.storageS3ObjectsExist";
    case "STORAGE_ACTIVE_MULTIPART_UPLOADS":
      return "errors.storageActiveMultipartUploads";
    case "STORAGE_MIGRATION_ALREADY_RUNNING":
      return "errors.storageMigrationAlreadyRunning";
    case "STORAGE_MIGRATION_NO_FAILED_ITEMS":
      return "errors.storageMigrationNoFailedItems";
    case "STORAGE_MIGRATION_NOT_CANCELLABLE":
      return "errors.storageMigrationNotCancellable";
    case "AUTH_LOCAL_SIGNUP_DISABLED":
      return "errors.localSignupDisabled";
    case "AUTH_LEGAL_CONSENT_REQUIRED":
    case "AUTH_LEGAL_CONSENT_VERSION_INVALID":
      return "errors.legalConsentRequired";
    case "AUTH_EMAIL_VERIFICATION_CODE_INVALID":
      return "errors.emailVerificationCodeInvalid";
    case "MAIL_NOT_CONFIGURED":
      return "errors.mailNotConfigured";
    case "MAIL_HOST_BLOCKED":
      return "errors.mailHostBlocked";
    case "MAIL_HOST_INVALID":
      return "errors.mailHostInvalid";
    case "MAIL_SECURITY_MODE_CONFLICT":
    case "MAIL_TLS_PORT_MISMATCH":
      return "errors.mailTlsPortMismatch";
    case "MAIL_PLAINTEXT_AUTH_FORBIDDEN":
      return "errors.mailPlaintextAuthForbidden";
    case "MAIL_PLAINTEXT_PUBLIC_FORBIDDEN":
      return "errors.mailPlaintextPublicForbidden";
    case "MAIL_EHLO_DOMAIN_INVALID":
      return "errors.mailEhloDomainInvalid";
    case "MAIL_DNS_FAILED":
      return "errors.mailDnsFailed";
    case "MAIL_CONNECTION_TIMEOUT":
      return "errors.mailConnectionTimeout";
    case "MAIL_CONNECTION_REFUSED":
      return "errors.mailConnectionRefused";
    case "MAIL_TLS_HANDSHAKE_FAILED":
      return "errors.mailTlsHandshakeFailed";
    case "MAIL_TLS_CERT_INVALID":
      return "errors.mailTlsCertInvalid";
    case "MAIL_AUTH_FAILED":
      return "errors.mailAuthFailed";
    case "MAIL_SENDER_REJECTED":
      return "errors.mailSenderRejected";
    case "MAIL_RECIPIENT_REJECTED":
      return "errors.mailRecipientRejected";
    case "MAIL_POLICY_REJECTED":
      return "errors.mailPolicyRejected";
    case "MAIL_TEST_RATE_LIMITED":
      return "errors.rateLimited";
    case "FILE_CONTENT_TOO_LARGE":
      return "errors.fileContentTooLarge";
    case "FILE_CONTENT_CONFLICT":
      return "errors.fileContentConflict";
    case "FILE_RESTORE_PARENT_UNAVAILABLE":
      return "errors.fileRestoreParentUnavailable";
    case "OAUTH_TEST_RATE_LIMITED":
      return "errors.rateLimited";
    case "SHARE_ACCOUNT_EMAIL_UNVERIFIED":
      return "errors.shareAccountEmailUnverified";
    default:
      return null;
  }
}

function getShareErrorCodeMessageKey(code?: string): string | null {
  switch (code) {
    case "SHARE_REVOKED":
      return "errors.shareRevoked";
    case "SHARE_EXPIRED":
      return "errors.shareExpired";
    case "SHARE_NOT_FOUND":
      return "errors.shareUnavailable";
    case "SHARE_VIEW_LIMIT_REACHED":
      return "errors.shareViewLimitReached";
    case "SHARE_DOWNLOAD_LIMIT_REACHED":
      return "errors.shareDownloadLimitReached";
    case "SHARE_ACCESS_SESSION_REQUIRED":
      return "errors.shareAccessSessionRequired";
    case "SHARE_PASSCODE_REQUIRED":
      return "share.passcodeRequired";
    case "SHARE_PASSCODE_INVALID":
      return "share.passcodeInvalid";
    case "SHARE_ACCESS_SESSION_INVALID":
      return "errors.shareAccessSessionInvalid";
    case "SHARE_ACCESS_WAITING":
      return "errors.shareAccessWaiting";
    case "SHARE_ACCOUNT_EMAIL_UNVERIFIED":
      return "errors.shareAccountEmailUnverified";
    case "SHARE_EMAIL_DOMAIN_DENIED":
      return "errors.shareEmailDomainDenied";
    case "SHARE_EMAIL_NOT_ALLOWED":
      return "errors.shareEmailNotAllowed";
    case "SHARE_EMAIL_CODE_INVALID":
    case "SHARE_EMAIL_CODE_EXPIRED":
      return "errors.shareEmailCodeInvalid";
    case "SHARE_DOWNLOAD_DISABLED":
      return "share.downloadBlocked";
    case "SHARE_PREVIEW_DISABLED":
      return "share.previewBlocked";
    case "SHARE_RATE_LIMITED":
    case "SHARE_EMAIL_VERIFICATION_LOCKED":
      return "errors.shareRateLimited";
    default:
      return null;
  }
}

function classifyDriveApiStatus(status?: number, code?: string): DriveApiErrorKind {
  if (code === "DRIVE_API_HTML_RESPONSE") return "html-response";
  if (code === "DRIVE_API_UNAVAILABLE") return "network";
  if (status === undefined) return "network";
  if (status === 400 || status === 413 || status === 422) return "validation";
  if (status === 401) return "auth-expired";
  if (status === 403) return "forbidden";
  if (status === 404) return "not-found";
  if (status === 409 || status === 412) return "conflict";
  if (status === 410) return "gone";
  if (status === 429) return "rate-limited";
  if (status === 507 || code === "STORAGE_QUOTA_EXCEEDED") return "quota";
  if (status >= 500) return "server";
  return "unknown";
}
