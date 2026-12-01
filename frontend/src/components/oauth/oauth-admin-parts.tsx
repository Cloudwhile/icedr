"use client";

import type { CSSProperties } from "react";
import { AppMenu } from "@/components/ui/app-menu";
import { OAuthProviderMark } from "@/components/ui/oauth-provider-mark";
import type { OAuthProviderTemplate } from "@/extensions/oauth/provider-catalog";
import { getIntlLocale, type Palette } from "@/features/file/model";
import { useTranslations } from "@/i18n/react";
import type { OAuthSettings } from "@/lib/drive-api";
import {
  LocalIcon,
  StatusPill,
  ToolButton,
} from "@/views/drive/drive-primitives";

export function OAuthSummary({
  summary,
}: {
  summary: { active: number; configuredProviders: number; draft: number };
}) {
  const t = useTranslations();
  const items = [
    {
      label: t("admin.oauthConfiguredProviderCount"),
      tone: "neutral",
      value: summary.configuredProviders,
    },
    {
      label: t("admin.oauthActiveCount"),
      tone: "secure",
      value: summary.active,
    },
    {
      label: t("admin.oauthDraftCount"),
      tone: "risk",
      value: summary.draft,
    },
  ];

  return (
    <dl className="drive-oauth-summary">
      {items.map((item) => (
        <div data-tone={item.tone} key={item.label}>
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function OAuthProviderGroup({
  collapsed,
  locale,
  onActivate,
  onCopy,
  onCreate,
  onDeactivate,
  onDelete,
  onDuplicate,
  onEdit,
  onResetFilters,
  onToggle,
  palette,
  providers,
  protectedActiveProviderId,
  savingKey,
  template,
  timeZone,
}: {
  collapsed: boolean;
  locale?: string;
  onActivate: (provider: OAuthSettings) => void;
  onCopy: (value: string) => void;
  onCreate: () => void;
  onDeactivate: (provider: OAuthSettings) => void;
  onDelete: (provider: OAuthSettings) => void;
  onDuplicate: (provider: OAuthSettings) => void;
  onEdit: (provider: OAuthSettings) => void;
  onResetFilters?: () => void;
  onToggle: () => void;
  palette: Palette;
  providers: OAuthSettings[];
  protectedActiveProviderId?: string;
  savingKey: string | null;
  template: OAuthProviderTemplate;
  timeZone?: string;
}) {
  const t = useTranslations();

  return (
    <section
      className="drive-oauth-provider-group"
      style={
        { "--oauth-provider-accent": template.accent } as CSSProperties
      }
    >
      <button
        aria-expanded={!collapsed}
        className="drive-oauth-provider-group-header"
        onClick={onToggle}
        type="button"
      >
        <OAuthProviderMark provider={template.key} />
        <span className="drive-oauth-provider-group-copy">
          <strong>{template.displayName}</strong>
        </span>
        <span className="drive-oauth-provider-count">
          {t("admin.oauthProviderConfigCount", { count: providers.length })}
        </span>
        <LocalIcon
          name={collapsed ? "arrow_right" : "arrow_down"}
          size={16}
        />
      </button>

      {!collapsed ? (
        <div
          aria-label={template.displayName}
          className="drive-oauth-table-shell"
          role="table"
        >
          <div role="rowgroup">
            <div className="drive-oauth-table drive-oauth-table-head" role="row">
              <span role="columnheader">{t("admin.oauthConfigName")}</span>
              <span role="columnheader">{t("admin.oauthClientId")}</span>
              <span role="columnheader">{t("admin.oauthRedirectUri")}</span>
              <span role="columnheader">{t("admin.oauthCreatedAt")}</span>
              <span role="columnheader">{t("admin.oauthStatus")}</span>
              <span role="columnheader">{t("admin.oauthActions")}</span>
            </div>
          </div>
          <div role="rowgroup">
            {providers.length === 0 ? (
              <div className="drive-oauth-table-empty" role="row">
                <div
                  role="cell"
                  style={{ alignItems: "center", display: "flex", gap: "8px" }}
                >
                  <span>{t("admin.oauthProviderEmpty")}</span>
                  <ToolButton
                    showLabel
                    disabled={savingKey !== null}
                    label={t(
                      onResetFilters
                        ? "audit.resetFilters"
                        : "admin.oauthAddProvider",
                    )}
                    onClick={onResetFilters ?? onCreate}
                    palette={palette}
                    tone={onResetFilters ? "neutral" : "accent"}
                    visual="surface"
                  >
                    <LocalIcon
                      name={onResetFilters ? "undo" : "plus"}
                      size={16}
                    />
                  </ToolButton>
                </div>
              </div>
            ) : (
              providers.map((provider) => (
                <OAuthProviderRow
                  key={provider.id}
                  onActivate={() => onActivate(provider)}
                  onCopy={onCopy}
                  onDeactivate={() => onDeactivate(provider)}
                  onDelete={() => onDelete(provider)}
                  onDuplicate={() => onDuplicate(provider)}
                  onEdit={() => onEdit(provider)}
                  locale={locale}
                  palette={palette}
                  protectedActive={protectedActiveProviderId === provider.id}
                  provider={provider}
                  savingKey={savingKey}
                  timeZone={timeZone}
                />
              ))
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}

function OAuthProviderRow({
  locale,
  onActivate,
  onCopy,
  onDeactivate,
  onDelete,
  onDuplicate,
  onEdit,
  palette,
  protectedActive,
  provider,
  savingKey,
  timeZone,
}: {
  locale?: string;
  onActivate: () => void;
  onCopy: (value: string) => void;
  onDeactivate: () => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onEdit: () => void;
  palette: Palette;
  protectedActive: boolean;
  provider: OAuthSettings;
  savingKey: string | null;
  timeZone?: string;
}) {
  const t = useTranslations();
  const profileLabel =
    provider.providerProfile === "oidc"
      ? "OIDC"
      : provider.providerProfile === "oauth2"
        ? "OAuth2"
        : t("admin.oauthCompatibilityMode");
  const busy = savingKey !== null;

  return (
    <div className="drive-oauth-table drive-oauth-table-row" role="row">
      <div
        className="drive-oauth-cell drive-oauth-config-name"
        data-label={t("admin.oauthConfigName")}
        role="cell"
      >
        <strong className="icedr-truncate">{provider.displayName}</strong>
        <small>{profileLabel}</small>
      </div>
      <CopyCell
        copyLabel={`${provider.displayName}: ${t("admin.oauthClientId")}`}
        label={t("admin.oauthClientId")}
        onCopy={() => onCopy(provider.clientId)}
        value={maskClientId(provider.clientId)}
      />
      <CopyCell
        copyLabel={`${provider.displayName}: ${t("admin.oauthRedirectUri")}`}
        label={t("admin.oauthRedirectUri")}
        onCopy={() => onCopy(provider.redirectUri)}
        value={provider.redirectUri || "--"}
      />
      <span
        className="drive-oauth-cell drive-oauth-muted"
        data-label={t("admin.oauthCreatedAt")}
        role="cell"
      >
        {formatOAuthDate(provider.createdAt, locale, timeZone)}
      </span>
      <span
        className="drive-oauth-cell drive-oauth-status-cell"
        data-label={t("admin.oauthStatus")}
        role="cell"
      >
        <StatusPill
          palette={palette}
          tone={
            provider.enabled
              ? "secure"
              : provider.configured
                ? "neutral"
                : "risk"
          }
        >
          {provider.enabled
            ? t("admin.oauthActive")
            : provider.configured
              ? t("admin.oauthInactive")
              : t("admin.oauthDraft")}
        </StatusPill>
      </span>
      <span
        className="drive-oauth-cell drive-oauth-row-actions"
        data-label={t("admin.oauthActions")}
        role="cell"
      >
        <ToolButton
          showLabel
          disabled={busy}
          label={t("actions.edit")}
          onClick={onEdit}
          palette={palette}
          size="sm"
          visual="surface"
        >
          <LocalIcon name="pencil" size={16} />
        </ToolButton>
        {provider.enabled ? (
          <ToolButton
            showLabel
            disabled={protectedActive || busy}
            disabledReason={
              protectedActive ? t("admin.oauthLastActiveRequired") : undefined
            }
            isPending={savingKey === `deactivate:${provider.id}`}
            label={t("admin.oauthDeactivate")}
            onClick={onDeactivate}
            palette={palette}
            size="sm"
            tone="danger"
            visual="surface"
          >
            <LocalIcon name="ban" size={16} />
          </ToolButton>
        ) : (
          <ToolButton
            showLabel
            disabled={!provider.configured || busy}
            disabledReason={
              !provider.configured ? t("admin.oauthConfigRequired") : undefined
            }
            isPending={savingKey === `activate:${provider.id}`}
            label={t("admin.oauthActivate")}
            onClick={onActivate}
            palette={palette}
            size="sm"
            tone="success"
            visual="surface"
          >
            <LocalIcon name="power" size={16} />
          </ToolButton>
        )}
        <AppMenu
          ariaLabel={`${provider.displayName}: ${t("actions.more")}`}
          items={[
            {
              disabled: busy,
              icon: <LocalIcon name="copy" size={15} />,
              label: t("actions.copy"),
              onClick: onDuplicate,
              value: "duplicate",
            },
            {
              disabled: protectedActive || busy,
              icon: <LocalIcon name="trash" size={15} />,
              label: protectedActive
                ? t("admin.oauthLastActiveRequired")
                : t("actions.deletePermanently"),
              onClick: onDelete,
              separatorBefore: true,
              tone: "danger",
              value: "delete",
            },
          ]}
          palette={palette}
        >
          <ToolButton
            disabled={busy}
            label={t("actions.more")}
            palette={palette}
            size="sm"
            visual="surface"
          >
            <LocalIcon name="menu7" size={16} />
          </ToolButton>
        </AppMenu>
      </span>
    </div>
  );
}

function CopyCell({
  copyLabel,
  label,
  onCopy,
  value,
}: {
  copyLabel: string;
  label: string;
  onCopy: () => void;
  value: string;
}) {
  const t = useTranslations();
  return (
    <span
      className="drive-oauth-cell drive-oauth-copy-cell"
      data-label={label}
      role="cell"
    >
      <span className="icedr-truncate">{value}</span>
      <button
        aria-label={`${t("actions.copy")}: ${copyLabel}`}
        onClick={onCopy}
        type="button"
      >
        <LocalIcon name="copy" size={14} />
      </button>
    </span>
  );
}

function maskClientId(clientId: string) {
  const value = clientId.trim();
  if (!value) return "--";
  if (value.length <= 10) return value;
  return `${value.slice(0, 6)}...${value.slice(-4)}`;
}

function formatOAuthDate(value: string, locale?: string, timeZone?: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime()) || date.getTime() === 0) return "--";
  return new Intl.DateTimeFormat(locale ? getIntlLocale(locale) : undefined, {
    dateStyle: "medium",
    timeStyle: "short",
    ...(timeZone ? { timeZone } : {}),
  }).format(date);
}
