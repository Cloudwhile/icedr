"use client";

import {
  ProviderGroupCard,
  ProviderKpiStrip,
} from "@/components/admin/provider-admin-kit";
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

const OAUTH_TABLE_COLUMNS =
  "minmax(124px, 0.95fr) minmax(112px, 0.85fr) minmax(176px, 1.35fr) minmax(118px, 0.85fr) minmax(88px, 0.65fr) minmax(210px, auto)";

export function OAuthSummary({
  summary,
}: {
  summary: { active: number; configuredProviders: number; draft: number };
}) {
  const t = useTranslations();

  return (
    <ProviderKpiStrip
      items={[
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
          tone: "warning",
          value: summary.draft,
        },
      ]}
    />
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
    <ProviderGroupCard
      accent={template.accent}
      collapsed={collapsed}
      columns={[
        t("admin.oauthConfigName"),
        t("admin.oauthClientId"),
        t("admin.oauthRedirectUri"),
        t("admin.oauthCreatedAt"),
        t("admin.oauthStatus"),
        t("admin.oauthActions"),
      ]}
      countLabel={t("admin.oauthProviderConfigCount", { count: providers.length })}
      emptyContent={
        <>
          <span>{t("admin.oauthProviderEmpty")}</span>
          <ToolButton
            showLabel
            disabled={savingKey !== null}
            label={t(
              onResetFilters ? "audit.resetFilters" : "admin.oauthAddProvider",
            )}
            onClick={onResetFilters ?? onCreate}
            palette={palette}
            size="sm"
            tone={onResetFilters ? "neutral" : "accent"}
            visual="surface"
          >
            <LocalIcon name={onResetFilters ? "undo" : "plus"} size={15} />
          </ToolButton>
        </>
      }
      gridTemplateColumns={OAUTH_TABLE_COLUMNS}
      isEmpty={providers.length === 0}
      mark={<OAuthProviderMark provider={template.key} />}
      onToggle={onToggle}
      palette={palette}
      title={template.displayName}
    >
      {providers.map((provider) => (
        <OAuthProviderRow
          key={provider.id}
          locale={locale}
          onActivate={() => onActivate(provider)}
          onCopy={onCopy}
          onDeactivate={() => onDeactivate(provider)}
          onDelete={() => onDelete(provider)}
          onDuplicate={() => onDuplicate(provider)}
          onEdit={() => onEdit(provider)}
          palette={palette}
          protectedActive={protectedActiveProviderId === provider.id}
          provider={provider}
          savingKey={savingKey}
          timeZone={timeZone}
        />
      ))}
    </ProviderGroupCard>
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
    <div className="icedr-provider-table-grid icedr-provider-table-row" role="row">
      <div
        className="icedr-provider-table-cell drive-oauth-config-name"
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
        className="icedr-provider-table-cell drive-oauth-muted"
        data-label={t("admin.oauthCreatedAt")}
        role="cell"
      >
        {formatOAuthDate(provider.createdAt, locale, timeZone)}
      </span>
      <span
        className="icedr-provider-table-cell"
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
                : "warning"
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
        className="icedr-provider-table-cell icedr-provider-table-actions"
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
          <LocalIcon name="pencil" size={14} />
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
            <LocalIcon name="ban" size={14} />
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
            <LocalIcon name="power" size={14} />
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
            <LocalIcon name="menu7" size={15} />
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
      className="icedr-provider-table-cell drive-oauth-copy-cell"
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
