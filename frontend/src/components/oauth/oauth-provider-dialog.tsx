"use client";

import { useEffect, useId, useRef, type CSSProperties, type ReactNode } from "react";
import { OAuthDomainsInput } from "./oauth-domains-input";
import { AppField } from "@/components/ui/app-field";
import {
  AppDialogBody,
  AppDialogFooter,
  AppDialogHeader,
  AppDialogShell,
  AppDialogTitle,
} from "@/components/ui/app-dialog-shell";
import { AppInput } from "@/components/ui/app-input";
import { OAuthProviderMark } from "@/components/ui/oauth-provider-mark";
import {
  getOAuthProviderTemplate,
  oauthProviderTemplates,
  type OAuthProviderTemplate,
} from "@/extensions/oauth/provider-catalog";
import type { LocalIconName, Palette } from "@/features/file/model";
import { useTranslations } from "@/i18n/react";
import type {
  OAuthConnectionCheck,
  OAuthConnectionTestResult,
  OAuthSettings,
} from "@/lib/drive-api";
import { LocalIcon, ToolButton } from "@/views/drive/drive-primitives";

export type OAuthEditorMode = "create" | "edit" | "duplicate";

type OAuthProviderDialogProps = {
  draft: OAuthSettings;
  errorMessage?: string | null;
  mode: OAuthEditorMode;
  onClearSecret: () => void;
  onClose: () => void;
  onCopy: (value: string) => void;
  onDraftChange: (value: OAuthSettings) => void;
  onSave: (enabled: boolean) => void;
  onSecretChange: (value: string) => void;
  onSelectTemplate: (template: OAuthProviderTemplate) => void;
  onTest: () => void;
  palette: Palette;
  savingKey: string | null;
  secret: string;
  testResult: OAuthConnectionTestResult | null;
  validationErrorKey: string | null;
};

const validationFields: Record<string, readonly string[]> = {
  "admin.oauthClientIdRequired": ["clientId"],
  "admin.oauthSecretRequired": ["secret"],
  "admin.oauthRedirectInvalid": ["redirectUri"],
  "admin.oauthIssuerInvalid": ["issuerUrl"],
  "admin.oauthEndpointInvalid": ["authorizationUrl", "tokenUrl", "userinfoUrl"],
  "admin.oauthDomainInvalid": ["allowedEmailDomains"],
};

export function OAuthProviderDialog({
  draft,
  errorMessage,
  mode,
  onClearSecret,
  onClose,
  onCopy,
  onDraftChange,
  onSave,
  onSecretChange,
  onSelectTemplate,
  onTest,
  palette,
  savingKey,
  secret,
  testResult,
  validationErrorKey,
}: OAuthProviderDialogProps) {
  const t = useTranslations();
  const titleId = useId();
  const template = getOAuthProviderTemplate(draft.providerKey);
  const titleKey =
    mode === "edit" ? "admin.oauthEditProvider" : "admin.oauthAddProvider";
  const busy = savingKey !== null;
  const isAlreadyActive = mode === "edit" && draft.enabled === true;
  const advancedRef = useRef<HTMLDetailsElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const fieldError = (field: string) =>
    validationErrorKey && validationFields[validationErrorKey]?.includes(field)
      ? t(validationErrorKey)
      : undefined;

  useEffect(() => {
    if (
      advancedRef.current &&
      validationErrorKey === "admin.oauthDomainInvalid"
    ) {
      advancedRef.current.open = true;
    }
    if (validationErrorKey) {
      const input = formRef.current?.querySelector<HTMLInputElement>(
        'input[aria-invalid="true"]',
      );
      input?.focus({ preventScroll: true });
      input?.scrollIntoView?.({ block: "nearest" });
    }
  }, [validationErrorKey]);

  const credentials = (
    <>
      <OAuthInputField
        label={t("admin.oauthClientId")}
        errorText={fieldError("clientId")}
        palette={palette}
      >
        <AppInput
          autoCapitalize="none"
          autoCorrect="off"
          disabled={busy}
          invalid={Boolean(fieldError("clientId"))}
          onChange={(event) =>
            onDraftChange({ ...draft, clientId: event.target.value })
          }
          palette={palette}
          spellCheck={false}
          value={draft.clientId}
        />
      </OAuthInputField>
      <OAuthInputField
        label={t("admin.oauthSecret")}
        errorText={fieldError("secret")}
        palette={palette}
      >
        <div className="drive-oauth-copy-field drive-oauth-secret-field">
          <AppInput
            disabled={busy}
            invalid={Boolean(fieldError("secret"))}
            onChange={(event) => onSecretChange(event.target.value)}
            palette={palette}
            placeholder={
              draft.clientSecretConfigured ? t("admin.secretConfigured") : ""
            }
            type="password"
            value={secret}
          />
          {draft.clientSecretConfigured ? (
            <ToolButton
              showLabel
              disabled={busy}
              label={t("admin.oauthClearSecret")}
              onClick={onClearSecret}
              palette={palette}
              size="sm"
              tone="danger"
              visual="surface"
            >
              <LocalIcon name="trash" size={16} />
            </ToolButton>
          ) : null}
        </div>
      </OAuthInputField>
    </>
  );
  const issuerField = (
    <OAuthInputField
      label={t("admin.oauthIssuerDiscoveryUrl")}
      errorText={fieldError("issuerUrl")}
      palette={palette}
    >
      <AppInput
        autoCapitalize="none"
        autoCorrect="off"
        disabled={busy}
        invalid={Boolean(fieldError("issuerUrl"))}
        onChange={(event) =>
          onDraftChange({
            ...draft,
            issuerUrl: event.target.value,
          })
        }
        palette={palette}
        spellCheck={false}
        value={draft.issuerUrl}
      />
    </OAuthInputField>
  );

  return (
    <AppDialogShell
      aria-labelledby={titleId}
      className="drive-oauth-dialog"
      containerClassName="drive-oauth-dialog-container"
      isDismissable={!busy}
      isKeyboardDismissDisabled={busy}
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
      open
      palette={palette}
      scroll="inside"
      size="lg"
      style={{
        maxHeight: "calc(100dvh - 32px)",
        maxWidth: "1040px",
        padding: 0,
        width: "100%",
      }}
    >
      <AppDialogHeader className="drive-oauth-dialog-header">
        <div className="drive-oauth-dialog-title-row">
          <div className="drive-oauth-dialog-heading">
            <AppDialogTitle id={titleId}>{t(titleKey)}</AppDialogTitle>
            <span className="drive-oauth-dialog-context">
              <OAuthProviderMark provider={template.key} />
              <span>
                <strong>{template.displayName}</strong>
                <small>{formatOAuthProfile(template, t)}</small>
              </span>
            </span>
          </div>
          <ToolButton
            disabled={busy}
            label={t("actions.close")}
            onClick={onClose}
            palette={palette}
            size="sm"
            visual="surface"
          >
            <LocalIcon name="cross" size={16} />
          </ToolButton>
        </div>
      </AppDialogHeader>

      <AppDialogBody
        aria-busy={busy ? true : undefined}
        className="drive-oauth-dialog-body"
      >
        <div className="drive-oauth-dialog-layout">
          {mode !== "edit" ? (
            <section
              aria-labelledby="oauth-provider-template-heading"
              className="drive-oauth-template-panel"
            >
              <h3
                className="drive-oauth-dialog-section-title"
                id="oauth-provider-template-heading"
              >
                {t("admin.oauthSelectSupportedProvider")}
              </h3>
              <div className="drive-oauth-template-grid">
                {oauthProviderTemplates.map((item) => {
                  const active = draft.providerKey === item.key;
                  return (
                    <button
                      aria-pressed={active}
                      className="drive-oauth-template-option"
                      data-active={active ? "true" : undefined}
                      disabled={busy}
                      key={item.key}
                      onClick={() => onSelectTemplate(item)}
                      style={
                        {
                          "--oauth-provider-accent": item.accent,
                        } as CSSProperties
                      }
                      type="button"
                    >
                      <OAuthProviderMark provider={item.key} />
                      <span>
                        <strong>{item.displayName}</strong>
                        <small>{formatOAuthProfile(item, t)}</small>
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          ) : null}

          <form
            aria-labelledby="oauth-provider-config-heading"
            className="drive-oauth-form-panel"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              if (!busy) onSave(false);
            }}
            ref={formRef}
          >
            <div className="drive-oauth-form-heading">
              <h3
                className="drive-oauth-dialog-section-title"
                id="oauth-provider-config-heading"
              >
                {t("admin.oauthBasicConfigFor", {
                  provider: template.displayName,
                })}
              </h3>
              {template.docsUrl ? (
                <a
                  className="drive-oauth-doc-link"
                  href={template.docsUrl}
                  rel="noreferrer"
                  target="_blank"
                >
                  <span>
                    {t("admin.oauthProviderDocs", {
                      provider: template.displayName,
                    })}
                  </span>
                  <LocalIcon name="arrow_right" size={13} />
                </a>
              ) : null}
            </div>

            {validationErrorKey || errorMessage ? (
              <div className="drive-oauth-validation-message" role="alert">
                <LocalIcon name="exclamation" size={16} />
                <span>
                  {validationErrorKey ? t(validationErrorKey) : errorMessage}
                </span>
              </div>
            ) : null}

            <div className="drive-oauth-form-columns">
              <div className="drive-oauth-form-column">
                <OAuthInputField
                  label={t("admin.oauthConfigName")}
                  palette={palette}
                >
                  <AppInput
                    disabled={busy}
                    onChange={(event) =>
                      onDraftChange({
                        ...draft,
                        displayName: event.target.value,
                      })
                    }
                    palette={palette}
                    value={draft.displayName}
                  />
                </OAuthInputField>
                {draft.providerProfile === "oauth2" ? credentials : issuerField}
              </div>

              <div className="drive-oauth-form-column">
                {draft.providerProfile === "oauth2" ? (
                  <>
                    <OAuthInputField
                      label={t("admin.oauthAuthorizationUrl")}
                      errorText={fieldError("authorizationUrl")}
                      palette={palette}
                    >
                      <AppInput
                        autoCapitalize="none"
                        autoCorrect="off"
                        disabled={busy}
                        invalid={Boolean(fieldError("authorizationUrl"))}
                        onChange={(event) =>
                          onDraftChange({
                            ...draft,
                            authorizationUrl: event.target.value,
                          })
                        }
                        palette={palette}
                        spellCheck={false}
                        value={draft.authorizationUrl}
                      />
                    </OAuthInputField>
                    <OAuthInputField
                      label={t("admin.oauthTokenUrl")}
                      errorText={fieldError("tokenUrl")}
                      palette={palette}
                    >
                      <AppInput
                        autoCapitalize="none"
                        autoCorrect="off"
                        disabled={busy}
                        invalid={Boolean(fieldError("tokenUrl"))}
                        onChange={(event) =>
                          onDraftChange({
                            ...draft,
                            tokenUrl: event.target.value,
                          })
                        }
                        palette={palette}
                        spellCheck={false}
                        value={draft.tokenUrl}
                      />
                    </OAuthInputField>
                    <OAuthInputField
                      label={t("admin.oauthUserinfoUrl")}
                      errorText={fieldError("userinfoUrl")}
                      palette={palette}
                    >
                      <AppInput
                        autoCapitalize="none"
                        autoCorrect="off"
                        disabled={busy}
                        invalid={Boolean(fieldError("userinfoUrl"))}
                        onChange={(event) =>
                          onDraftChange({
                            ...draft,
                            userinfoUrl: event.target.value,
                          })
                        }
                        palette={palette}
                        spellCheck={false}
                        value={draft.userinfoUrl}
                      />
                    </OAuthInputField>
                  </>
                ) : (
                  credentials
                )}
              </div>
            </div>

            <OAuthInputField
              label={t("admin.oauthRedirectUri")}
              errorText={fieldError("redirectUri")}
              palette={palette}
            >
              <div className="drive-oauth-copy-field">
                <AppInput
                  autoCapitalize="none"
                  autoCorrect="off"
                  disabled={busy}
                  invalid={Boolean(fieldError("redirectUri"))}
                  onChange={(event) =>
                    onDraftChange({
                      ...draft,
                      redirectUri: event.target.value,
                    })
                  }
                  palette={palette}
                  spellCheck={false}
                  value={draft.redirectUri}
                />
                <ToolButton
                  showLabel
                  disabled={!draft.redirectUri}
                  label={t("admin.copyOAuthRedirectUri")}
                  onClick={() => onCopy(draft.redirectUri)}
                  palette={palette}
                  size="sm"
                  visual="surface"
                >
                  <LocalIcon name="copy" size={16} />
                </ToolButton>
              </div>
            </OAuthInputField>

            <details className="drive-oauth-advanced" ref={advancedRef}>
              <summary>
                <LocalIcon name="settings" size={15} />
                <span>{t("admin.oauthAdvancedSettings")}</span>
              </summary>
              <div className="drive-oauth-advanced-body">
                <div className="drive-oauth-form-columns">
                  <div className="drive-oauth-form-column">
                    <OAuthInputField
                      label={t("admin.oauthScopes")}
                      palette={palette}
                    >
                      <AppInput
                        autoCapitalize="none"
                        autoCorrect="off"
                        disabled={busy}
                        onChange={(event) =>
                          onDraftChange({
                            ...draft,
                            scopes: event.target.value,
                          })
                        }
                        palette={palette}
                        spellCheck={false}
                        value={draft.scopes}
                      />
                    </OAuthInputField>
                    <OAuthInputField
                      label={t("admin.oauthAudience")}
                      palette={palette}
                    >
                      <AppInput
                        autoCapitalize="none"
                        autoCorrect="off"
                        disabled={busy}
                        onChange={(event) =>
                          onDraftChange({
                            ...draft,
                            audience: event.target.value,
                          })
                        }
                        palette={palette}
                        spellCheck={false}
                        value={draft.audience}
                      />
                    </OAuthInputField>
                  </div>

                  <div className="drive-oauth-form-column">
                    <span className="drive-oauth-policy-title">
                      {t("admin.oauthSecurityPolicy")}
                    </span>
                    <OAuthPolicyToggle
                      checked={draft.allowSignup !== false}
                      disabled={busy}
                      label={t("admin.oauthAllowSignup")}
                      onChange={(checked) =>
                        onDraftChange({ ...draft, allowSignup: checked })
                      }
                    />
                    <OAuthPolicyToggle
                      checked={draft.linkByVerifiedEmail === true}
                      disabled={busy}
                      label={t("admin.oauthLinkVerifiedEmail")}
                      onChange={(checked) =>
                        onDraftChange({
                          ...draft,
                          linkByVerifiedEmail: checked,
                        })
                      }
                    />
                    <OAuthPolicyToggle
                      checked={draft.requireVerifiedEmail === true}
                      disabled={busy}
                      label={t("admin.oauthRequireVerifiedEmail")}
                      onChange={(checked) =>
                        onDraftChange({
                          ...draft,
                          requireVerifiedEmail: checked,
                        })
                      }
                    />
                    <OAuthInputField
                      label={t("admin.oauthAllowedDomains")}
                      errorText={fieldError("allowedEmailDomains")}
                      palette={palette}
                    >
                      <OAuthDomainsInput
                        key={draft.id + ":" + draft.providerKey}
                        invalid={Boolean(fieldError("allowedEmailDomains"))}
                        disabled={busy}
                        onChange={(allowedEmailDomains) =>
                          onDraftChange({ ...draft, allowedEmailDomains })
                        }
                        palette={palette}
                        placeholder={t("admin.oauthAllowedDomainsPlaceholder")}
                        value={draft.allowedEmailDomains ?? []}
                      />
                    </OAuthInputField>
                  </div>
                </div>
              </div>
            </details>

            {testResult ? <OAuthTestResult result={testResult} /> : null}
          </form>
        </div>
      </AppDialogBody>

      <AppDialogFooter className="drive-oauth-dialog-actions">
        <ToolAction
          className="drive-oauth-dialog-action-cancel"
          disabled={busy}
          label={t("actions.cancel")}
          onClick={onClose}
          palette={palette}
        />
        <div className="drive-oauth-dialog-actions-primary">
          <ToolAction
            disabled={busy}
            icon="connection"
            isPending={savingKey === "test"}
            label={t("admin.oauthTestConnection")}
            onClick={onTest}
            palette={palette}
          />
          <ToolAction
            disabled={busy}
            icon="tick"
            isPending={savingKey === "save"}
            label={
              mode === "edit"
                ? t("admin.oauthSaveChanges")
                : t("admin.oauthSaveDraft")
            }
            onClick={() => onSave(false)}
            palette={palette}
            tone={isAlreadyActive ? "success" : undefined}
          />
          {!isAlreadyActive ? (
            <ToolAction
              className="drive-oauth-dialog-action-activate"
              disabled={busy}
              icon="power"
              isPending={savingKey === "activate"}
              label={t("admin.oauthSaveAndActivate")}
              onClick={() => onSave(true)}
              palette={palette}
              tone="success"
            />
          ) : null}
        </div>
      </AppDialogFooter>
    </AppDialogShell>
  );
}

function OAuthTestResult({ result }: { result: OAuthConnectionTestResult }) {
  const t = useTranslations();
  return (
    <div
      className="drive-oauth-test-result"
      data-tone={result.ok ? "secure" : "risk"}
      role={result.ok ? "status" : "alert"}
    >
      <header>
        <LocalIcon name={result.ok ? "tick" : "exclamation"} size={16} />
        <strong>
          {result.ok ? t("admin.oauthTestPassed") : t("admin.oauthTestFailed")}
        </strong>
      </header>
      <p>{t("admin.oauthConnectionCheckHint")}</p>
      <div>
        {result.checks.map((check) => (
          <span data-ok={check.ok ? "true" : "false"} key={check.key}>
            <LocalIcon name={check.ok ? "tick" : "cross"} size={14} />
            <span>{t(getOAuthCheckLabelKey(check))}</span>
            {check.status ? <small>HTTP {check.status}</small> : null}
          </span>
        ))}
      </div>
    </div>
  );
}

function getOAuthCheckLabelKey(check: OAuthConnectionCheck) {
  if (check.key === "authorization") return "admin.oauthCheckAuthorization";
  if (check.key === "token") return "admin.oauthCheckToken";
  if (check.key === "userinfo") return "admin.oauthCheckUserinfo";
  if (check.key === "issuer") return "admin.oauthCheckIssuer";
  return "admin.oauthCheckDiscovery";
}

function OAuthInputField({
  children,
  errorText,
  label,
  palette,
}: {
  children: ReactNode;
  errorText?: string;
  label: string;
  palette: Palette;
}) {
  return (
    <AppField
      errorText={errorText}
      invalid={Boolean(errorText)}
      label={label}
      palette={palette}
    >
      {children}
    </AppField>
  );
}

function OAuthPolicyToggle({
  checked,
  disabled,
  label,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="drive-oauth-policy-toggle">
      <input
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        type="checkbox"
      />
      <span>{label}</span>
    </label>
  );
}

function ToolAction({
  className,
  disabled,
  icon,
  isPending,
  label,
  onClick,
  palette,
  tone,
}: {
  className?: string;
  disabled?: boolean;
  icon?: LocalIconName;
  isPending?: boolean;
  label: string;
  onClick: () => void;
  palette: Palette;
  tone?: "success";
}) {
  return (
    <ToolButton
      className={className}
      showLabel
      disabled={disabled && !isPending}
      isPending={isPending}
      label={label}
      onClick={onClick}
      palette={palette}
      size="sm"
      tone={tone ? "accent" : "neutral"}
      visual={tone ? "solid" : "surface"}
    >
      {icon ? <LocalIcon name={icon} size={16} /> : null}
    </ToolButton>
  );
}

function formatOAuthProfile(
  template: OAuthProviderTemplate,
  t: ReturnType<typeof useTranslations>,
) {
  if (template.profile === "oauth2") return "OAuth2";
  if (template.profile === "icetowne-blog")
    return t("admin.oauthCompatibilityMode");
  return "OIDC";
}
