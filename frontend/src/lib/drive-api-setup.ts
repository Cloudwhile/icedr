import { requestDriveApi } from "./drive-api-client";
import { DriveApiError } from "./drive-api-errors";
import {
  safeGetSessionStorage,
  safeRemoveSessionStorage,
  safeSetSessionStorage,
} from "./safe-storage";
import { toOAuthSettingsInput } from "./drive-api-auth-settings";
import type {
  CompleteSetupInput,
  CompleteSetupResponse,
  DatabaseProfile,
  MailSettings,
  MailSettingsInput,
  MailTestDeliveryResult,
  MailVerifyResult,
  SetupAuthorizedStatus,
  SetupStatus,
  VerifyDatabaseInput,
} from "./drive-api-types";

const setupTokenHeader = "X-Setup-Token";
const setupTokenStorageKey = "icedr.setup.token";

export function getStoredSetupToken() {
  return safeGetSessionStorage(setupTokenStorageKey);
}

export function setStoredSetupToken(token: string) {
  const normalizedToken = token.trim();
  if (!normalizedToken) {
    clearStoredSetupToken();
    return;
  }
  safeSetSessionStorage(setupTokenStorageKey, normalizedToken);
}

export function clearStoredSetupToken() {
  safeRemoveSessionStorage(setupTokenStorageKey);
}

export function isSetupAccessInvalidatingError(error: unknown) {
  return Boolean(
    error instanceof DriveApiError &&
      (error.status === 401 ||
        error.status === 403 ||
        error.code === "SETUP_BOOTSTRAP_UNAVAILABLE"),
  );
}

export function isAuthorizedSetupStatus(
  status: SetupStatus,
): status is SetupAuthorizedStatus {
  return status.needsSetup && status.setupAccess.authorized;
}

export async function requestSetupApi<T>(
  path: string,
  setupToken: string | undefined,
  init?: RequestInit,
) {
  const headers = new Headers(init?.headers);
  const normalizedToken = setupToken?.trim();
  if (normalizedToken) headers.set(setupTokenHeader, normalizedToken);

  try {
    return await requestDriveApi<T>(path, {
      ...init,
      headers,
    }, {
      auth: "none",
      unauthorized: "local",
    });
  } catch (error) {
    if (isSetupAccessInvalidatingError(error)) clearStoredSetupToken();
    throw error;
  }
}

export async function fetchSetupStatus(setupToken?: string) {
  const status = await requestSetupApi<SetupStatus>(
    "/setup/status",
    setupToken,
  );
  const suppliedToken = Boolean(setupToken?.trim());
  if (
    !status.needsSetup ||
    (suppliedToken && !isAuthorizedSetupStatus(status))
  ) {
    clearStoredSetupToken();
  }
  return status;
}

export function verifySetupDatabase(
  setupToken: string,
  input: VerifyDatabaseInput = {},
) {
  return requestSetupApi<DatabaseProfile>(
    "/setup/verify-database",
    setupToken,
    {
      method: "POST",
      body: JSON.stringify({ ...input, confirm: true }),
    },
  );
}

export function completeSetup(setupToken: string, input: CompleteSetupInput) {
  const body = {
    ...input,
    ...(input.oauth ? { oauth: toOAuthSettingsInput(input.oauth) } : {}),
  };
  return requestSetupApi<CompleteSetupResponse>(
    "/setup/complete",
    setupToken,
    {
      method: "POST",
      body: JSON.stringify(body),
    },
  );
}

export function updateSetupMailSettings(
  setupToken: string,
  settings: MailSettingsInput,
) {
  return requestSetupApi<MailSettings>("/setup/mail", setupToken, {
    method: "PATCH",
    body: JSON.stringify(settings),
  });
}

export function verifySetupMailSettings(
  setupToken: string,
  draft?: MailSettingsInput,
) {
  return requestSetupApi<MailVerifyResult>("/setup/mail/verify", setupToken, {
    method: "POST",
    body: JSON.stringify(draft ? { draft } : {}),
  });
}

export function testSetupMailSettings(
  setupToken: string,
  input:
    | string
    | {
        recipientEmail: string;
        locale?: "en" | "zh";
        draft?: MailSettingsInput;
      },
) {
  const payload =
    typeof input === "string" ? { recipientEmail: input } : input;
  return requestSetupApi<MailTestDeliveryResult>("/setup/mail/test", setupToken, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}
