import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";
import {
  completeOAuthRequestOnce,
  createOAuthFlowToken,
  requireOAuthBrowserFlow,
  storeOAuthBrowserFlow,
} from '@/features/auth/oauth-browser-flow';
import {
  requestDriveApi,
  type DriveApiAuthMode,
} from "./drive-api-client";
import type {
  AdminSettings,
  AuthenticationMethodStatus,
  AuthenticationStepUp,
  AuthenticationStepUpPurpose,
  AuthSession,
  AuthSettings,
  AuthUser,
  EmailVerificationRequestResponse,
  IdentityConfigResponse,
  MailDiagnosticsReport,
  MailSettings,
  MailSettingsInput,
  MailTestDeliveryResult,
  MailVerifyResult,
  OAuthConnectionTestResult,
  OAuthFrontendCallbackResponse,
  OAuthProviderListResponse,
  OAuthSettingsInput,
  OAuthSettingsResponse,
  OAuthStartResponse,
  PasskeyCeremony,
  PasskeyRecord,
  PasskeySettings,
  PasswordResetRequestResponse,
  PasswordResetVerifyResponse,
  PublicSiteSettings,
  RecoveryCodeSet,
  TranslationBundle,
  TranslationSettings,
  UpdateCurrentUserInput,
  WorkspaceResponse,
} from "./drive-api-types";

export function fetchIdentityConfig() {
  return requestDriveApi<IdentityConfigResponse>(
    "/identity/oauth",
    undefined,
    publicRequest,
  );
}

export function fetchPublicSiteSettings() {
  return requestDriveApi<PublicSiteSettings>(
    "/site/settings/public",
    undefined,
    publicRequest,
  );
}

export function fetchSiteSettings() {
  return requestDriveApi<AdminSettings>("/site/settings");
}

export function updateSiteSettings(settings: Partial<PublicSiteSettings>) {
  return requestDriveApi<PublicSiteSettings>("/site/settings", {
    method: "PATCH",
    body: JSON.stringify(settings),
  });
}

export function fetchTranslationSettings() {
  return requestDriveApi<TranslationSettings>("/site/settings/translations");
}

export function fetchPublicTranslationSettings() {
  return requestDriveApi<TranslationSettings>(
    "/site/settings/public/translations",
    undefined,
    publicRequest,
  );
}

export function upsertTranslationBundle(input: {
  code: string;
  content: string;
}) {
  return requestDriveApi<TranslationBundle>("/site/settings/translations", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function fetchAuthSettings() {
  return requestDriveApi<AuthSettings>(
    "/auth/settings",
    undefined,
    publicRequest,
  );
}

export function fetchWorkspaces() {
  return requestDriveApi<WorkspaceResponse[]>("/workspaces");
}

export function updateAuthSettings(
  settings: Pick<
    AuthSettings,
    | "localEnabled"
    | "oauthEnabled"
    | "passkeyEnabled"
    | "minimumAuthenticationMethods"
  > & { localSignupEnabled?: boolean },
) {
  return requestDriveApi<AuthSettings>("/auth/settings", {
    method: "PATCH",
    body: JSON.stringify(settings),
  });
}

export function fetchOAuthSettings() {
  return requestDriveApi<OAuthSettingsResponse>("/identity/oauth/settings");
}

export function updateOAuthSettings(
  settings: Partial<OAuthSettingsInput> & { clientSecret?: string },
) {
  return requestDriveApi<OAuthSettingsResponse>("/identity/oauth/settings", {
    method: "PATCH",
    body: JSON.stringify(toOAuthSettingsInput(settings)),
  });
}

export function fetchOAuthProviders() {
  return requestDriveApi<OAuthProviderListResponse>(
    "/identity/oauth/settings/providers",
  );
}

export function testOAuthProvider(
  settings: Partial<OAuthSettingsInput> & {
    clientSecret?: string;
    clearClientSecret?: boolean;
  },
) {
  return requestDriveApi<OAuthConnectionTestResult>(
    "/identity/oauth/settings/providers/test",
    {
      method: "POST",
      body: JSON.stringify(toOAuthSettingsInput(settings)),
    },
  );
}
export function createOAuthProvider(
  settings: Partial<OAuthSettingsInput> & {
    clientSecret?: string;
    clearClientSecret?: boolean;
  },
) {
  return requestDriveApi<OAuthSettingsResponse>(
    "/identity/oauth/settings/providers",
    {
      method: "POST",
      body: JSON.stringify(toOAuthSettingsInput(settings)),
    },
  );
}

export function updateOAuthProvider(
  id: string,
  settings: Partial<OAuthSettingsInput> & {
    clientSecret?: string;
    clearClientSecret?: boolean;
  },
) {
  return requestDriveApi<OAuthSettingsResponse>(
    `/identity/oauth/settings/providers/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(toOAuthSettingsInput(settings)),
    },
  );
}

export function activateOAuthProvider(id: string) {
  return requestDriveApi<OAuthSettingsResponse>(
    `/identity/oauth/settings/providers/${encodeURIComponent(id)}/activate`,
    {
      method: "POST",
    },
  );
}

export function deleteOAuthProvider(id: string) {
  return requestDriveApi<{ ok: true }>(
    `/identity/oauth/settings/providers/${encodeURIComponent(id)}`,
    {
      method: "DELETE",
    },
  );
}

export function toOAuthSettingsInput(
  settings: Partial<OAuthSettingsInput> & {
    clientSecret?: string;
    clearClientSecret?: boolean;
  },
) {
  return {
    ...(settings.id !== undefined ? { id: settings.id } : {}),
    ...(settings.enabled !== undefined ? { enabled: settings.enabled } : {}),
    ...(settings.providerKey !== undefined
      ? { providerKey: settings.providerKey }
      : {}),
    ...(settings.displayName !== undefined
      ? { displayName: settings.displayName }
      : {}),
    ...(settings.providerProfile !== undefined
      ? { providerProfile: settings.providerProfile }
      : {}),
    ...(settings.issuerUrl !== undefined
      ? { issuerUrl: settings.issuerUrl }
      : {}),
    ...(settings.authorizationUrl !== undefined
      ? { authorizationUrl: settings.authorizationUrl }
      : {}),
    ...(settings.tokenUrl !== undefined ? { tokenUrl: settings.tokenUrl } : {}),
    ...(settings.userinfoUrl !== undefined
      ? { userinfoUrl: settings.userinfoUrl }
      : {}),
    ...(settings.clientId !== undefined ? { clientId: settings.clientId } : {}),
    ...(settings.audience !== undefined ? { audience: settings.audience } : {}),
    ...(settings.scopes !== undefined ? { scopes: settings.scopes } : {}),
    ...(settings.redirectUri !== undefined
      ? { redirectUri: settings.redirectUri }
      : {}),
    ...(settings.allowSignup !== undefined
      ? { allowSignup: settings.allowSignup }
      : {}),
    ...(settings.linkByVerifiedEmail !== undefined
      ? { linkByVerifiedEmail: settings.linkByVerifiedEmail }
      : {}),
    ...(settings.requireVerifiedEmail !== undefined
      ? { requireVerifiedEmail: settings.requireVerifiedEmail }
      : {}),
    ...(settings.allowedEmailDomains !== undefined
      ? { allowedEmailDomains: settings.allowedEmailDomains }
      : {}),
    ...(settings.clientSecret !== undefined
      ? { clientSecret: settings.clientSecret }
      : {}),
    ...(settings.clearClientSecret !== undefined
      ? { clearClientSecret: settings.clearClientSecret }
      : {}),
  };
}

export function fetchPasskeySettings() {
  return requestDriveApi<PasskeySettings>("/auth/passkeys/settings");
}

export function updatePasskeySettings(settings: Partial<PasskeySettings>) {
  return requestDriveApi<PasskeySettings>("/auth/passkeys/settings", {
    method: "PATCH",
    body: JSON.stringify(settings),
  });
}

export function fetchMailSettings() {
  return requestDriveApi<MailSettings>("/mail/settings");
}

export function updateMailSettings(settings: MailSettingsInput) {
  return requestDriveApi<MailSettings>("/mail/settings", {
    method: "PATCH",
    body: JSON.stringify(settings),
  });
}

export function verifyMailSettings(draft?: MailSettingsInput) {
  return requestDriveApi<MailVerifyResult>("/mail/settings/verify", {
    method: "POST",
    body: JSON.stringify(draft ? { draft } : {}),
  });
}

export function testMailSettings(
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
  return requestDriveApi<MailTestDeliveryResult>("/mail/settings/test", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function diagnoseMailSettings(draft?: MailSettingsInput) {
  return requestDriveApi<MailDiagnosticsReport>("/mail/settings/diagnostics", {
    method: "POST",
    body: JSON.stringify(draft ? { draft } : {}),
  });
}

export async function startOAuthLogin(providerId?: string, returnTo = '/') {
  const flowToken = createOAuthFlowToken();
  const query = providerId
    ? `?providerId=${encodeURIComponent(providerId)}`
    : "";
  const response = await requestDriveApi<OAuthStartResponse>(
    `/auth/oauth/start${query}`,
    {
      credentials: "include",
      headers: { "X-OAuth-Flow": flowToken },
      method: "POST",
    },
    publicRequest,
  );
  storeOAuthBrowserFlow('login', response.authorizationUrl, flowToken, returnTo);
  return response;
}

export async function exchangeOAuthCode(input: { code?: string } = {}) {
  const flow = requireOAuthBrowserFlow('login');
  const key = `login:${input.code || 'cookie'}:${flow.flowToken}`;
  return completeOAuthRequestOnce(key, () => requestDriveApi<AuthSession>("/auth/oauth/exchange", {
    credentials: "include",
    method: "POST",
    body: JSON.stringify({
      ...(input.code ? { code: input.code } : {}),
      flowToken: flow.flowToken,
    }),
  }, publicRequest));
}

export async function completeOAuthCallback(input: { callbackUrl: string }) {
  const flow = requireOAuthBrowserFlow(undefined, input.callbackUrl);
  return completeOAuthRequestOnce(`callback:${input.callbackUrl}`, () => requestDriveApi<OAuthFrontendCallbackResponse>("/auth/oauth/callback", {
    credentials: "include",
    method: "POST",
    body: JSON.stringify({ ...input, flowToken: flow.flowToken }),
  }, publicRequest));
}

export function createPasskeyRegistrationOptions(stepUpToken: string) {
  return requestDriveApi<
    PasskeyCeremony<PublicKeyCredentialCreationOptionsJSON>
  >(
    "/auth/passkeys/registration-options",
    {
      method: "POST",
      body: JSON.stringify({ stepUpToken }),
    },
    reauthenticationRequest,
  );
}

export function verifyPasskeyRegistration(input: {
  ceremonyId: string;
  name?: string;
  response: unknown;
}) {
  return requestDriveApi<PasskeyRecord>(
    "/auth/passkeys/registration-verification",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
    reauthenticationRequest,
  );
}

export function createPasskeyAuthenticationOptions() {
  return requestDriveApi<
    PasskeyCeremony<PublicKeyCredentialRequestOptionsJSON>
  >(
    "/auth/passkeys/authentication-options",
    {
      method: "POST",
    },
    publicRequest,
  );
}

export function verifyPasskeyAuthentication(input: {
  ceremonyId: string;
  response: unknown;
}) {
  return requestDriveApi<AuthSession>(
    "/auth/passkeys/authentication-verification",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
    publicRequest,
  );
}

export function fetchPasskeys() {
  return requestDriveApi<PasskeyRecord[]>("/auth/passkeys");
}

export function renamePasskey(id: string, name: string) {
  return requestDriveApi<PasskeyRecord>(
    `/auth/passkeys/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify({ name }),
    },
  );
}

export function deletePasskey(id: string, stepUpToken: string) {
  return requestDriveApi<{ ok: boolean }>(
    `/auth/passkeys/${encodeURIComponent(id)}`,
    {
      method: "DELETE",
      body: JSON.stringify({ stepUpToken }),
    },
    reauthenticationRequest,
  );
}

export function fetchAuthenticationMethodStatus() {
  return requestDriveApi<AuthenticationMethodStatus>("/auth/security/methods");
}

export function reauthenticateWithPassword(
  password: string,
  purpose?: AuthenticationStepUpPurpose,
) {
  return requestDriveApi<AuthenticationStepUp>(
    "/auth/security/reauth/password",
    {
      method: "POST",
      body: JSON.stringify({ password, ...(purpose ? { purpose } : {}) }),
    },
    reauthenticationRequest,
  );
}

export function createPasskeyStepUpOptions() {
  return requestDriveApi<
    PasskeyCeremony<PublicKeyCredentialRequestOptionsJSON>
  >(
    "/auth/security/reauth/passkey-options",
    { method: "POST" },
    reauthenticationRequest,
  );
}

export function verifyPasskeyStepUp(input: {
  ceremonyId: string;
  purpose?: AuthenticationStepUpPurpose;
  response: unknown;
}) {
  return requestDriveApi<AuthenticationStepUp>(
    "/auth/security/reauth/passkey-verification",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
    reauthenticationRequest,
  );
}

export function reauthenticateWithRecoveryCode(
  code: string,
  purpose?: AuthenticationStepUpPurpose,
) {
  return requestDriveApi<AuthenticationStepUp>(
    "/auth/security/reauth/recovery-code",
    {
      method: "POST",
      body: JSON.stringify({ code, ...(purpose ? { purpose } : {}) }),
    },
    reauthenticationRequest,
  );
}

export async function startOAuthStepUp(
  providerId?: string,
  purpose?: AuthenticationStepUpPurpose,
) {
  const flowToken = createOAuthFlowToken();
  const params = new URLSearchParams();
  if (providerId) params.set("providerId", providerId);
  if (purpose) params.set("purpose", purpose);
  const query = params.toString() ? `?${params.toString()}` : "";
  const response = await requestDriveApi<OAuthStartResponse>(
    `/auth/security/reauth/oauth-start${query}`,
    {
      credentials: "include",
      headers: { "X-OAuth-Flow": flowToken },
      method: "POST",
    },
    reauthenticationRequest,
  );
  storeOAuthBrowserFlow('step-up', response.authorizationUrl, flowToken);
  return response;
}

export async function exchangeOAuthStepUpCode(
  code?: string,
  purpose?: AuthenticationStepUpPurpose,
) {
  requireOAuthBrowserFlow('step-up');
  return requestDriveApi<AuthenticationStepUp>(
    "/auth/security/reauth/oauth-exchange",
    {
      credentials: "include",
      method: "POST",
      body: JSON.stringify({
        ...(code ? { code } : {}),
        ...(purpose ? { purpose } : {}),
      }),
    },
    reauthenticationRequest,
  );
}

export function generateRecoveryCodes(stepUpToken: string) {
  return requestDriveApi<RecoveryCodeSet>("/auth/security/recovery-codes", {
    method: "POST",
    body: JSON.stringify({ stepUpToken }),
  }, reauthenticationRequest);
}

export function registerLocalUser(input: {
  email: string;
  password: string;
  displayName: string;
  legalConsentVersion?: string;
}) {
  return requestDriveApi<AuthSession>("/auth/register", {
    method: "POST",
    body: JSON.stringify(input),
  }, publicRequest);
}

export function acceptLegalConsent(input: { version: string }) {
  return requestDriveApi<AuthUser>("/auth/legal-consent", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function requestEmailVerification(input: { locale?: "en" | "zh" } = {}) {
  return requestDriveApi<EmailVerificationRequestResponse>(
    "/auth/email-verification/request",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
}

export function confirmEmailVerification(input: { code: string }) {
  return requestDriveApi<AuthUser>("/auth/email-verification/confirm", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function loginLocalUser(input: { email: string; password: string }) {
  return requestDriveApi<AuthSession>("/auth/login", {
    method: "POST",
    body: JSON.stringify(input),
  }, publicRequest);
}

export function logoutLocalUser() {
  return requestDriveApi<{ ok: boolean }>("/auth/logout", {
    method: "POST",
  });
}

export function fetchCurrentUser(
  options: { auth?: Extract<DriveApiAuthMode, "optional" | "required"> } = {},
) {
  return requestDriveApi<AuthUser>("/auth/me", undefined, {
    auth: options.auth ?? "required",
    unauthorized: "session",
  });
}

export function updateCurrentUserProfile(input: UpdateCurrentUserInput) {
  return requestDriveApi<AuthUser>("/auth/me", {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function requestPasswordReset(input: {
  email: string;
  locale?: "en" | "zh";
}) {
  return requestDriveApi<PasswordResetRequestResponse>(
    "/auth/password-reset/request",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
    publicRequest,
  );
}

export function verifyPasswordReset(input: { email: string; code: string }) {
  return requestDriveApi<PasswordResetVerifyResponse>(
    "/auth/password-reset/verify",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
    publicRequest,
  );
}

export function confirmPasswordReset(input: {
  email: string;
  code: string;
  password: string;
}) {
  return requestDriveApi<AuthSession>("/auth/password-reset/confirm", {
    method: "POST",
    body: JSON.stringify(input),
  }, publicRequest);
}

const publicRequest = { auth: "none" } as const;
const reauthenticationRequest = { unauthorized: "reauth" } as const;

