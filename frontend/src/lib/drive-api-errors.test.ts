import { describe, expect, it } from "vitest";
import {
  createDriveApiResponseError,
  DriveApiError,
  getDriveApiErrorMessage,
  isUploadConflictSkippedApiError,
  readDriveApiError,
} from "./drive-api-errors";

const t = (key: string, values?: Record<string, string | number>) => {
  if (!values) return key;
  return `${key}:${JSON.stringify(values)}`;
};

describe("drive api errors", () => {
  it("classifies common HTTP statuses", () => {
    expect(new DriveApiError("Unauthorized", 401).kind).toBe("auth-expired");
    expect(new DriveApiError("Forbidden", 403).kind).toBe("forbidden");
    expect(new DriveApiError("Missing", 404).kind).toBe("not-found");
    expect(new DriveApiError("Too many requests", 429).kind).toBe("rate-limited");
    expect(new DriveApiError("Broken", 500).kind).toBe("server");
  });

  it("parses structured API errors", async () => {
    const response = new Response(
      JSON.stringify({ code: "TEST_CODE", message: ["first", "second"] }),
      { headers: { "content-type": "application/json" }, status: 400 },
    );

    await expect(readDriveApiError(response)).resolves.toEqual({
      code: "TEST_CODE",
      message: "first; second",
    });
  });

  it("preserves a finite non-negative retry delay from structured API errors", async () => {
    const response = new Response(
      JSON.stringify({
        code: "SHARE_RATE_LIMITED",
        message: "Share access rate limit exceeded",
        retryAfter: 42,
      }),
      { headers: { "content-type": "application/json" }, status: 429 },
    );

    const apiError = await readDriveApiError(response);
    const error = createDriveApiResponseError(response, apiError);

    expect(apiError).toEqual({
      code: "SHARE_RATE_LIMITED",
      message: "Share access rate limit exceeded",
      retryAfter: 42,
    });
    expect(error).toMatchObject({
      code: "SHARE_RATE_LIMITED",
      message: "Share access rate limit exceeded",
      retryAfter: 42,
      status: 429,
    });
  });

  it("preserves the current transfer status from a state conflict", async () => {
    const response = new Response(
      JSON.stringify({
        code: "TRANSFER_STATE_CONFLICT",
        currentStatus: "paused",
        message: "Transfer status changed before the update was applied",
      }),
      { headers: { "content-type": "application/json" }, status: 409 },
    );

    const apiError = await readDriveApiError(response);
    const error = createDriveApiResponseError(response, apiError);

    expect(apiError.currentStatus).toBe("paused");
    expect(error).toMatchObject({
      code: "TRANSFER_STATE_CONFLICT",
      currentStatus: "paused",
      status: 409,
    });
  });

  it.each([
    ["negative", "-1"],
    ["non-finite", "1e400"],
    ["non-number", '"42"'],
  ])("ignores a %s retry delay", async (_label, retryAfter) => {
    const response = new Response(
      `{"message":"Too many requests","retryAfter":${retryAfter}}`,
      { headers: { "content-type": "application/json" }, status: 429 },
    );

    const apiError = await readDriveApiError(response);
    const error = createDriveApiResponseError(response, apiError);

    expect(apiError).not.toHaveProperty("retryAfter");
    expect(error.retryAfter).toBeUndefined();
  });

  it("detects HTML responses", async () => {
    const response = new Response("<html></html>", {
      headers: { "content-type": "text/html; charset=utf-8" },
      status: 200,
    });

    await expect(readDriveApiError(response)).resolves.toEqual({
      code: "DRIVE_API_HTML_RESPONSE",
      message: "Drive API returned an HTML response",
    });
  });

  it("uses share-specific messages for anonymous share access", () => {
    expect(
      getDriveApiErrorMessage(
        new DriveApiError("不参与判断的后端文案", 410, "SHARE_EXPIRED"),
        t,
        { scope: "share" },
      ),
    ).toBe("errors.shareExpired");
    expect(
      getDriveApiErrorMessage(
        new DriveApiError("Share access rate limit exceeded", 429),
        t,
        { scope: "share" },
      ),
    ).toBe("errors.shareRateLimited");
  });

  it.each([
    ["SHARE_REVOKED", 410, "errors.shareRevoked"],
    ["SHARE_VIEW_LIMIT_REACHED", 410, "errors.shareViewLimitReached"],
    ["SHARE_DOWNLOAD_LIMIT_REACHED", 410, "errors.shareDownloadLimitReached"],
    ["SHARE_ACCESS_SESSION_REQUIRED", 403, "errors.shareAccessSessionRequired"],
    ["SHARE_ACCESS_SESSION_INVALID", 403, "errors.shareAccessSessionInvalid"],
    ["SHARE_ACCESS_WAITING", 403, "errors.shareAccessWaiting"],
    ["SHARE_DOWNLOAD_DISABLED", 403, "share.downloadBlocked"],
    ["SHARE_PREVIEW_DISABLED", 403, "share.previewBlocked"],
  ])("maps structured anonymous share error %s", (code, status, messageKey) => {
    expect(
      getDriveApiErrorMessage(
        new DriveApiError("Opaque backend message", status, code),
        t,
        { scope: "share" },
      ),
    ).toBe(messageKey);
  });

  it("prefers structured transfer failure messages in workspace and share scopes", () => {
    const error = new DriveApiError(
      "Download preparation failed",
      409,
      "DOWNLOAD_FAILED",
    );

    expect(getDriveApiErrorMessage(error, t)).toBe(
      "transfers.failureReason.DOWNLOAD_FAILED",
    );
    expect(getDriveApiErrorMessage(error, t, { scope: "share" })).toBe(
      "transfers.failureReason.DOWNLOAD_FAILED",
    );
  });

  it("uses a safe fallback instead of exposing an unmapped backend reason", () => {
    expect(
      getDriveApiErrorMessage(
        new DriveApiError("Custom backend reason", 418),
        t,
        { fallbackKey: "fallback" },
      ),
    ).toBe("fallback");
  });

  it("recognizes only the structured upload-conflict skip error", () => {
    expect(
      isUploadConflictSkippedApiError(
        new DriveApiError(
          "Upload skipped because the target already exists",
          409,
          "UPLOAD_CONFLICT_SKIPPED",
        ),
      ),
    ).toBe(true);
    expect(
      isUploadConflictSkippedApiError(
        new DriveApiError("Upload conflict", 409, "UPLOAD_CONFLICT"),
      ),
    ).toBe(false);
    expect(
      isUploadConflictSkippedApiError(
        new DriveApiError(
          "Unexpected server failure",
          500,
          "UPLOAD_CONFLICT_SKIPPED",
        ),
      ),
    ).toBe(false);
    expect(
      isUploadConflictSkippedApiError(
        Object.assign(new Error("Upload skipped"), {
          code: "UPLOAD_CONFLICT_SKIPPED",
        }),
      ),
    ).toBe(false);
  });

  it("classifies HTTP 507 as quota error and resolves scope-specific STORAGE_QUOTA_EXCEEDED messages", async () => {
    expect(new DriveApiError("Insufficient storage", 507).kind).toBe("quota");

    for (const [scope, expectedKey] of [
      ["user", "errors.storageQuotaExceededUser"],
      ["workspace", "errors.storageQuotaExceededWorkspace"],
      ["policy", "errors.storageQuotaExceededPolicy"],
      ["global", "errors.storageQuotaExceededGlobal"],
    ] as const) {
      const response = new Response(
        JSON.stringify({
          code: "STORAGE_QUOTA_EXCEEDED",
          message: "Quota exceeded",
          scope,
        }),
        { headers: { "content-type": "application/json" }, status: 507 },
      );
      const parsed = await readDriveApiError(response);
      const apiError = createDriveApiResponseError(response, parsed);
      expect(apiError.kind).toBe("quota");
      expect(getDriveApiErrorMessage(apiError, t)).toBe(expectedKey);
    }
  });

  it("maps RBAC protection error codes cleanly", () => {
    expect(
      getDriveApiErrorMessage(
        new DriveApiError("Denied", 403, "WORKSPACE_PERMISSION_DENIED"),
        t,
      ),
    ).toBe("errors.workspacePermissionDenied");
    expect(
      getDriveApiErrorMessage(
        new DriveApiError("Protected", 400, "WORKSPACE_LAST_MANAGER_PROTECTED"),
        t,
      ),
    ).toBe("errors.workspaceLastManagerProtected");
    expect(
      getDriveApiErrorMessage(
        new DriveApiError("Protected", 400, "PLATFORM_LAST_OWNER_PROTECTED"),
        t,
      ),
    ).toBe("errors.platformLastOwnerProtected");
  });

  it("maps structured SMTP RFC diagnostic error codes cleanly", () => {
    for (const [code, expectedKey] of [
      ["MAIL_DNS_FAILED", "errors.mailDnsFailed"],
      ["MAIL_CONNECTION_TIMEOUT", "errors.mailConnectionTimeout"],
      ["MAIL_TLS_HANDSHAKE_FAILED", "errors.mailTlsHandshakeFailed"],
      ["MAIL_TLS_CERT_INVALID", "errors.mailTlsCertInvalid"],
      ["MAIL_AUTH_FAILED", "errors.mailAuthFailed"],
      ["MAIL_SENDER_REJECTED", "errors.mailSenderRejected"],
      ["MAIL_PLAINTEXT_AUTH_FORBIDDEN", "errors.mailPlaintextAuthForbidden"],
      ["MAIL_PLAINTEXT_PUBLIC_FORBIDDEN", "errors.mailPlaintextPublicForbidden"],
    ] as const) {
      expect(
        getDriveApiErrorMessage(new DriveApiError("SMTP error", 503, code), t, {
          scope: "form",
        }),
      ).toBe(expectedKey);
    }
  });
});
