import {
  createDriveApiResponseError,
  createDriveApiUnavailableError,
  DriveApiError,
  readDriveApiError,
} from "./drive-api-errors";
import {
  safeGetLocalStorage,
  safeRemoveLocalStorage,
  safeSetLocalStorage,
} from "./safe-storage";
import type {
  AuthenticationStepUp,
  AuthenticationStepUpPurpose,
} from "./drive-api-types";

export type DriveApiAuthMode = "required" | "optional" | "none";
export type DriveApiUnauthorizedPolicy = "local" | "reauth" | "session";

export type DriveApiRequestOptions = {
  auth?: DriveApiAuthMode;
  fallbackMessage?: string;
  stepUpRetry?: boolean;
  timeoutMs?: number;
  unauthorized?: DriveApiUnauthorizedPolicy;
};

export type DriveApiStepUpHandler = (
  purpose: AuthenticationStepUpPurpose,
) => Promise<AuthenticationStepUp | null>;

const defaultDriveApiTimeoutMs = 30_000;
const stepUpTokenHeaderName = "X-Step-Up-Token";
const stepUpSafetyMarginMs = 2_000;

export type DriveApiAuthExpiredEvent = {
  hadToken: boolean;
};

type DriveApiAuthExpiredListener = (event: DriveApiAuthExpiredEvent) => void;

const authExpiredListeners = new Set<DriveApiAuthExpiredListener>();
let authExpirationNotified = false;
let cachedAdminStepUp: { expiresAtMs: number; token: string } | null = null;
let activeStepUpHandler: DriveApiStepUpHandler | null = null;
let inFlightStepUpPrompt: Promise<AuthenticationStepUp | null> | null = null;

export function getApiBaseUrl() {
  const configuredBaseUrl = readConfiguredApiBaseUrl();
  const baseUrl =
    import.meta.env.PROD && isLoopbackApiBaseUrl(configuredBaseUrl)
      ? "/api"
      : configuredBaseUrl;
  return normalizeApiBaseUrl(baseUrl);
}

function readConfiguredApiBaseUrl() {
  return (
    import.meta.env.VITE_API_BASE_URL?.trim() ||
    import.meta.env.NEXT_PUBLIC_API_BASE_URL?.trim() ||
    "/api"
  );
}

function normalizeApiBaseUrl(value: string) {
  const trimmed = value.trim();
  if (!trimmed || trimmed === "/") return "/api";
  return trimmed.replace(/\/$/, "");
}

function isLoopbackApiBaseUrl(value: string) {
  try {
    const hostname = new URL(value).hostname.toLowerCase();
    return ["localhost", "127.0.0.1", "::1", "[::1]"].includes(hostname);
  } catch {
    return false;
  }
}

export function buildApiUrl(path: string) {
  if (/^https?:\/\//.test(path)) return path;
  const apiPath = /^\/api(?:\/|$)/.test(path) ? path.slice(4) : path;
  return `${getApiBaseUrl()}${apiPath.startsWith("/") ? apiPath : `/${apiPath}`}`;
}

const authTokenStorageKey = "icedr.auth.token";

export function getStoredAuthToken() {
  return safeGetLocalStorage(authTokenStorageKey);
}

export function setStoredAuthToken(token: string) {
  safeSetLocalStorage(authTokenStorageKey, token);
  cachedAdminStepUp = null;
  authExpirationNotified = false;
}

export function clearStoredAuthToken() {
  safeRemoveLocalStorage(authTokenStorageKey);
  cachedAdminStepUp = null;
  authExpirationNotified = false;
}

export function getCachedAdminStepUpToken(): string | null {
  if (!cachedAdminStepUp) return null;
  if (cachedAdminStepUp.expiresAtMs <= Date.now() + stepUpSafetyMarginMs) {
    cachedAdminStepUp = null;
    return null;
  }
  return cachedAdminStepUp.token;
}

export function setCachedAdminStepUpToken(token: string, expiresAt: string) {
  const parsed = Date.parse(expiresAt);
  if (!token.trim() || !Number.isFinite(parsed)) {
    cachedAdminStepUp = null;
    return;
  }
  cachedAdminStepUp = { expiresAtMs: parsed, token: token.trim() };
}

export function clearCachedAdminStepUpToken() {
  cachedAdminStepUp = null;
}

export function registerDriveApiStepUpHandler(handler: DriveApiStepUpHandler) {
  activeStepUpHandler = handler;
  return () => {
    if (activeStepUpHandler === handler) {
      activeStepUpHandler = null;
    }
  };
}

export function getAuthHeaders(): Record<string, string> {
  const token = getStoredAuthToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export function subscribeDriveApiAuthExpired(listener: DriveApiAuthExpiredListener) {
  authExpiredListeners.add(listener);
  return () => {
    authExpiredListeners.delete(listener);
  };
}

export function resetDriveApiAuthExpiredNotification() {
  authExpirationNotified = false;
}

export async function fetchDriveApiResponse(
  path: string,
  init?: RequestInit,
  options: DriveApiRequestOptions = {},
) {
  const authMode = options.auth ?? "required";
  const unauthorizedPolicy =
    options.unauthorized ?? (authMode === "required" ? "session" : "local");
  const headers = new Headers(init?.headers);
  const requestToken = authMode === "none" ? null : getStoredAuthToken();
  if (requestToken && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${requestToken}`);
  }
  const method = (init?.method ?? "GET").toUpperCase();
  if (
    authMode !== "none" &&
    method !== "GET" &&
    method !== "HEAD" &&
    !headers.has(stepUpTokenHeaderName)
  ) {
    const cachedStepUp = getCachedAdminStepUpToken();
    if (cachedStepUp) {
      headers.set(stepUpTokenHeaderName, cachedStepUp);
    }
  }

  let response: Response;
  const shouldAttachTimeout = !init?.signal && (options.timeoutMs ?? defaultDriveApiTimeoutMs) > 0;
  const timeoutController = shouldAttachTimeout ? new AbortController() : null;
  let timedOut = false;
  const timeoutId = timeoutController
    ? setTimeout(() => {
        timedOut = true;
        timeoutController.abort();
      }, options.timeoutMs ?? defaultDriveApiTimeoutMs)
    : null;
  try {
    response = await fetch(buildApiUrl(path), {
      ...init,
      headers,
      ...(timeoutController ? { signal: timeoutController.signal } : {}),
    });
  } catch (error) {
    if (timedOut) {
      throw createDriveApiUnavailableError();
    }
    if (isAbortError(error)) throw error;
    throw createDriveApiUnavailableError();
  } finally {
    if (timeoutId !== null) clearTimeout(timeoutId);
  }

  if (!response.ok) {
    const apiError = createDriveApiResponseError(
      response,
      await readDriveApiError(response, options.fallbackMessage),
    );
    if (
      apiError.status === 403 &&
      apiError.code === "AUTH_REAUTH_REQUIRED" &&
      options.stepUpRetry !== false &&
      activeStepUpHandler
    ) {
      const requestedPurpose: AuthenticationStepUpPurpose =
        apiError.details?.purpose === "manage-authenticators"
          ? "manage-authenticators"
          : "admin-security";
      if (requestedPurpose === "admin-security") {
        clearCachedAdminStepUpToken();
      }
      const prompt =
        inFlightStepUpPrompt ??
        (inFlightStepUpPrompt = activeStepUpHandler(requestedPurpose).finally(
          () => {
            inFlightStepUpPrompt = null;
          },
        ));
      const stepUp = await prompt;
      if (stepUp?.token) {
        if (requestedPurpose === "admin-security") {
          setCachedAdminStepUpToken(stepUp.token, stepUp.expiresAt);
        }
        const retryHeaders = new Headers(init?.headers);
        retryHeaders.set(stepUpTokenHeaderName, stepUp.token);
        return fetchDriveApiResponse(
          path,
          { ...init, headers: retryHeaders },
          { ...options, stepUpRetry: false },
        );
      }
    }
    handleDriveApiUnauthorized(apiError, {
      auth: authMode,
      requestToken,
      unauthorized: unauthorizedPolicy,
    });
    throw apiError;
  }

  return response;
}

export async function requestDriveApi<T>(
  path: string,
  init?: RequestInit,
  options: DriveApiRequestOptions = {},
) {
  const headers = new Headers(init?.headers);
  if (!headers.has("Accept")) {
    headers.set("Accept", "application/json");
  }
  const hasJsonBody =
    init?.body !== undefined &&
    init?.body !== null &&
    !(typeof FormData !== "undefined" && init.body instanceof FormData) &&
    !(typeof Blob !== "undefined" && init.body instanceof Blob) &&
    !(init.body instanceof ArrayBuffer) &&
    !(typeof URLSearchParams !== "undefined" && init.body instanceof URLSearchParams);
  if (hasJsonBody && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const response = await fetchDriveApiResponse(
    path,
    {
      ...init,
      headers,
    },
    options,
  );

  if (response.status === 204 || response.status === 205) return undefined as T;
  if (isHtmlResponse(response)) {
    throw new DriveApiError(
      "Drive API returned an HTML response",
      response.status,
      "DRIVE_API_HTML_RESPONSE",
    );
  }
  const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
  if (typeof response.text === "function") {
    const rawText = await response.text();
    if (!rawText.trim()) return undefined as T;
    try {
      return JSON.parse(rawText) as T;
    } catch {
      throw new DriveApiError(
        options.fallbackMessage ??
          (contentType.includes("json")
            ? "Drive API returned malformed JSON"
            : "Drive API returned an unexpected response"),
        response.status,
        "DRIVE_API_INVALID_RESPONSE",
      );
    }
  }
  return (await response.json()) as T;
}

function isHtmlResponse(response: Response) {
  return (response.headers.get("content-type") ?? "").includes("text/html");
}

export function handleDriveApiUnauthorized(
  error: unknown,
  {
    auth = "required",
    requestToken = auth === "none" ? null : getStoredAuthToken(),
    unauthorized = auth === "required" ? "session" : "local",
  }: DriveApiRequestOptions & { requestToken?: string | null } = {},
) {
  if (
    !(error instanceof DriveApiError)
    || error.status !== 401
    || unauthorized === "local"
    || (unauthorized === "reauth" && localReauthenticationCodes.has(error.code ?? ""))
  ) {
    return;
  }
  handleSessionUnauthorized(auth, requestToken);
}

function handleSessionUnauthorized(
  authMode: DriveApiAuthMode,
  requestToken: string | null,
) {
  if (typeof window === "undefined") return;
  const currentToken = getStoredAuthToken();
  if (currentToken !== requestToken) return;

  if (requestToken) {
    safeRemoveLocalStorage(authTokenStorageKey);
  }
  cachedAdminStepUp = null;
  if (authMode !== "required" || authExpirationNotified) return;

  authExpirationNotified = true;
  const event = { hadToken: Boolean(requestToken) };
  authExpiredListeners.forEach((listener) => listener(event));
}

function isAbortError(error: unknown) {
  return error instanceof Error && error.name === "AbortError";
}

const localReauthenticationCodes = new Set([
  "AUTH_RECOVERY_CODE_INVALID",
  "AUTH_REAUTH_FAILED",
  "AUTH_REAUTH_REQUIRED",
  "PASSKEY_CEREMONY_UNAVAILABLE",
]);
