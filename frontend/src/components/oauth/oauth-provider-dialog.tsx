"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { ProviderConfigDialog } from "@/components/admin/provider-admin-kit";
import { AppAlert } from "@/components/ui/app-alert";
import { AppField } from "@/components/ui/app-field";
import { AppInput } from "@/components/ui/app-input";
import { OAuthProviderMark } from "@/components/ui/oauth-provider-mark";
import {
  getOAuthProviderTemplate,
  oauthProviderTemplates,
  type OAuthProviderTemplate,
} from "@/extensions/oauth/provider-catalog";
import type { Palette } from "@/features/file/model";
import { useTranslations } from "@/i18n/react";
import type {
  OAuthConnectionCheck,
  OAuthConnectionTestResult,
  OAuthSettings,
} from "@/lib/drive-api";
import { LocalIcon, ToolButton } from "@/views/drive/drive-primitives";
import { OAuthDomainsInput } from "./oauth-domains-input";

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
        errorText={fieldError("clientId")}
        label={t("admin.oauthClientId")}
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
        errorText={fieldError("secret")}
        label={t("admin.oauthSecret")}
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
              <LocalIcon name="trash" size={15} />
            </ToolButton>
          ) : null}
        </div>
      </OAuthInputField>
    </>
  );

  const issuerField = (
    <OAuthInputField
      errorText={fieldError("issuerUrl")}
      label={t("admin.oauthIssuerDiscoveryUrl")}
      palette={palette}
    >
      <AppInput
        autoCapitalize="none"
        autoCorrect="off"
        disabled={busy}
        invalid={Boolean(fieldError("issuerUrl"))}
        onChange={(event) =>
          onDraftChange({ ...draft, issuerUrl: event.target.value })
        }
        palette={palette}
        spellCheck={false}
        value={draft.issuerUrl}
      />
    </OAuthInputField>
  );

  const displayedError = validationErrorKey
    ? t(validationErrorKey)
    : errorMessage ?? null;

  return (
    <ProviderConfigDialog
      activeMark={<OAuthProviderMark provider={template.key} />}
      activeMeta={formatOAuthProfile(template, t)}
      activeName={template.displayName}
      busy={busy}
      closeLabel={t("actions.close")}
      docsLink={
        template.docsUrl
          ? {
              href: template.docsUrl,
              label: t("admin.oauthProviderDocs", {
                provider: template.displayName,
              }),
            }
          : null
      }
      errorText={displayedError}
      footerLeft={
        <ToolButton
          showLabel
          disabled={busy}
          label={t("actions.cancel")}
          onClick={onClose}
          palette={palette}
          size="md"
          visual="surface"
        />
      }
      footerRight={
        <>
          <ToolButton
            showLabel
            disabled={busy && savingKey !== "test"}
            isPending={savingKey === "test"}
            label={t("admin.oauthTestConnection")}
            onClick={onTest}
            palette={palette}
            size="md"
            visual="surface"
          >
            <LocalIcon name="connection" size={15} />
          </ToolButton>
          <ToolButton
            showLabel
            disabled={busy && savingKey !== "save"}
            isPending={savingKey === "save"}
            label={
              mode === "edit"
                ? t("admin.oauthSaveChanges")
                : t("admin.oauthSaveDraft")
            }
            onClick={() => onSave(false)}
            palette={palette}
            size="md"
            tone={isAlreadyActive ? "accent" : "neutral"}
            visual={isAlreadyActive ? "solid" : "surface"}
          >
            <LocalIcon name="tick" size={15} />
          </ToolButton>
          {!isAlreadyActive ? (
            <ToolButton
              showLabel
              disabled={busy && savingKey !== "activate"}
              isPending={savingKey === "activate"}
              label={t("admin.oauthSaveAndActivate")}
              onClick={() => onSave(true)}
              palette={palette}
              size="md"
              tone="accent"
              visual="solid"
            >
              <LocalIcon name="power" size={15} />
            </ToolButton>
          ) : null}
        </>
      }
      onClose={onClose}
      onSelectTemplate={
        mode !== "edit"
          ? (templateKey) => {
              const found = oauthProviderTemplates.find(
                (item) => item.key === templateKey,
              );
              if (found) onSelectTemplate(found);
            }
          : undefined
      }
      open
      palette={palette}
      sectionTitle={t("admin.oauthBasicConfigFor", {
        provider: template.displayName,
      })}
      selectedTemplateId={draft.providerKey}
      templateHeading={t("admin.oauthSelectSupportedProvider")}
      templates={
        mode !== "edit"
          ? oauthProviderTemplates.map((item) => ({
              caption: formatOAuthProfile(item, t),
              id: item.key,
              label: item.displayName,
              mark: <OAuthProviderMark provider={item.key} />,
            }))
          : undefined
      }
      testFeedback={testResult ? <OAuthTestResult result={testResult} /> : null}
      title={t(titleKey)}
    >
      <form
        className="drive-oauth-form-panel"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy) onSave(false);
        }}
        ref={formRef}
      >
        <div className="icedr-provider-form-grid">
          <div className="drive-oauth-form-column">
            <OAuthInputField
              label={t("admin.oauthConfigName")}
              palette={palette}
            >
              <AppInput
                disabled={busy}
                onChange={(event) =>
                  onDraftChange({ ...draft, displayName: event.target.value })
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
                  errorText={fieldError("authorizationUrl")}
                  label={t("admin.oauthAuthorizationUrl")}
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
                  errorText={fieldError("tokenUrl")}
                  label={t("admin.oauthTokenUrl")}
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
                  errorText={fieldError("userinfoUrl")}
                  label={t("admin.oauthUserinfoUrl")}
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
          errorText={fieldError("redirectUri")}
          label={t("admin.oauthRedirectUri")}
          palette={palette}
        >
          <div className="drive-oauth-copy-field">
            <AppInput
              autoCapitalize="none"
              autoCorrect="off"
              disabled={busy}
              invalid={Boolean(fieldError("redirectUri"))}
              onChange={(event) =>
                onDraftChange({ ...draft, redirectUri: event.target.value })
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
              <LocalIcon name="copy" size={15} />
            </ToolButton>
          </div>
        </OAuthInputField>

        <details className="drive-oauth-advanced" ref={advancedRef}>
          <summary>
            <LocalIcon name="settings" size={15} />
            <span>{t("admin.oauthAdvancedSettings")}</span>
          </summary>
          <div className="drive-oauth-advanced-body">
            <div className="icedr-provider-form-grid">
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
                      onDraftChange({ ...draft, scopes: event.target.value })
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
                      onDraftChange({ ...draft, audience: event.target.value })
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
                    onDraftChange({ ...draft, linkByVerifiedEmail: checked })
                  }
                />
                <OAuthPolicyToggle
                  checked={draft.requireVerifiedEmail === true}
                  disabled={busy}
                  label={t("admin.oauthRequireVerifiedEmail")}
                  onChange={(checked) =>
                    onDraftChange({ ...draft, requireVerifiedEmail: checked })
                  }
                />
                <OAuthInputField
                  errorText={fieldError("allowedEmailDomains")}
                  label={t("admin.oauthAllowedDomains")}
                  palette={palette}
                >
                  <OAuthDomainsInput
                    disabled={busy}
                    invalid={Boolean(fieldError("allowedEmailDomains"))}
                    key={draft.id + ":" + draft.providerKey}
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
      </form>
    </ProviderConfigDialog>
  );
}

function OAuthTestResult({ result }: { result: OAuthConnectionTestResult }) {
  const t = useTranslations();
  return (
    <AppAlert
      title={
        result.ok ? t("admin.oauthTestPassed") : t("admin.oauthTestFailed")
      }
      tone={result.ok ? "success" : "danger"}
    >
      <p style={{ margin: "0 0 8px" }}>{t("admin.oauthConnectionCheckHint")}</p>
      <div className="drive-oauth-test-checks">
        {result.checks.map((check) => (
          <span
            className="drive-oauth-test-check-chip"
            data-ok={check.ok ? "true" : "false"}
            key={check.key}
          >
            <LocalIcon name={check.ok ? "tick" : "cross"} size={13} />
            <span>{t(getOAuthCheckLabelKey(check))}</span>
            {check.status ? <small>HTTP {check.status}</small> : null}
          </span>
        ))}
      </div>
    </AppAlert>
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
    <label className="icedr-provider-switch">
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

function formatOAuthProfile(
  template: OAuthProviderTemplate,
  t: ReturnType<typeof useTranslations>,
) {
  if (template.profile === "oauth2") return "OAuth2";
  if (template.profile === "icetowne-blog")
    return t("admin.oauthCompatibilityMode");
  return "OIDC";
}
