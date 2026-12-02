import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildAdminUrl } from "@/features/admin/admin-routes";
import { resolveAuthNextTarget } from "@/features/auth/auth-navigation";
import { validateMailSettingsDraft, validateObjectStorageDraft } from "@/features/settings/connection-input-validation";
import { createOAuthDraft, getOAuthProviderTemplate, validateOAuthDraft } from "@/extensions/oauth/provider-catalog";
import { DriveHiddenFileInput } from "@/components/ui/drive-hidden-file-input";
import { AppHeader } from "./drive-layout";
import { palettes } from "@/features/file/model";
import { I18nProvider } from "@/i18n/react";
import { createRef } from "react";

afterEach(() => {
  cleanup();
});

describe("Wave 7 frontend business flow & admin regressions", () => {
  it("preserves #hash anchors after ?scope query in buildAdminUrl (P1-30)", () => {
    expect(buildAdminUrl("/admin/system/platform#storage", { kind: "system" })).toBe(
      "/admin/system/platform?scope=system#storage",
    );
    expect(buildAdminUrl("/admin/system/platform#mail", { kind: "all" })).toBe(
      "/admin/system/platform?scope=all#mail",
    );
    expect(buildAdminUrl("/admin/system/lifecycle#reconcile", { kind: "workspace", workspaceId: "ws-1" })).toBe(
      "/admin/system/lifecycle?workspace=ws-1#reconcile",
    );
  });

  it("supports unauthenticated SMTP relay, preserves whitespace passwords, and validates TLS port matching (P1-31)", () => {
    // Unauthenticated relay (both username & password empty) is valid.
    expect(
      validateMailSettingsDraft(
        {
          enabled: true,
          fromEmail: "noreply@example.com",
          host: "relay.internal",
          passwordConfigured: false,
          port: 25,
          replyTo: "",
          secure: false,
          username: "",
        },
        "",
      ).valid,
    ).toBe(true);

    // Port 465 with secure=false is rejected.
    expect(
      validateMailSettingsDraft(
        {
          enabled: true,
          fromEmail: "noreply@example.com",
          host: "smtp.example.com",
          passwordConfigured: true,
          port: 465,
          replyTo: "",
          secure: false,
          username: "mailer",
        },
        "",
      ).errorKey,
    ).toBe("admin.smtpTlsPortMismatch");

    // Port 587 with secure=true is rejected.
    expect(
      validateMailSettingsDraft(
        {
          enabled: true,
          fromEmail: "noreply@example.com",
          host: "smtp.example.com",
          passwordConfigured: true,
          port: 587,
          replyTo: "",
          secure: true,
          username: "mailer",
        },
        "",
      ).errorKey,
    ).toBe("admin.smtpTlsPortMismatch");

    // Whitespace-only password is not trimmed away when username is supplied.
    expect(
      validateMailSettingsDraft(
        {
          enabled: true,
          fromEmail: "noreply@example.com",
          host: "smtp.example.com",
          passwordConfigured: false,
          port: 587,
          replyTo: "",
          secure: false,
          username: "mailer",
        },
        "   ",
      ).valid,
    ).toBe(true);

    // Clearing saved S3 secret while object storage is enabled fails validation until replacement secret provided.
    expect(
      validateObjectStorageDraft(
        {
          accessKeyId: "icedr",
          bucket: "drive",
          clearSecret: true,
          distributedStorageEnabled: true,
          endpoint: "https://s3.example.com",
          region: "us-east-1",
          secretAccessKeyConfigured: true,
        },
        "",
      ).errorKey,
    ).toBe("admin.storageSecretRequired");
  });

  it("aligns OAuth draft validation with backend rules (P1-34)", () => {
    const base = {
      ...createOAuthDraft(getOAuthProviderTemplate("oidc"), "https://drive.example.com"),
      clientId: "client-123",
      issuerUrl: "https://idp.example.com",
      redirectUri: "https://drive.example.com/callback",
    };

    expect(validateOAuthDraft(base, "").valid).toBe(true);
    expect(
      validateOAuthDraft(
        { ...base, issuerUrl: "https://idp.example.com/.well-known/openid-configuration" },
        "",
      ).errorKey,
    ).toBe("admin.oauthIssuerInvalid");
    expect(
      validateOAuthDraft(
        { ...base, issuerUrl: "https://login.microsoftonline.com/<tenant-id>/v2.0" },
        "",
      ).errorKey,
    ).toBe("admin.oauthIssuerInvalid");
    expect(
      validateOAuthDraft(
        { ...base, redirectUri: "https://drive.example.com/callback?foo=bar" },
        "",
      ).errorKey,
    ).toBe("admin.oauthRedirectInvalid");
    expect(
      validateOAuthDraft(
        { ...base, displayName: "A".repeat(121) },
        "",
      ).errorKey,
    ).toBe("admin.oauthDisplayNameTooLong");
  });

  it("prevents auth redirect loops to /setup and /callback (P1-23)", () => {
    expect(resolveAuthNextTarget("/setup")).toBe("/");
    expect(resolveAuthNextTarget("/setup?next=/")).toBe("/");
    expect(resolveAuthNextTarget("/callback?code=abc")).toBe("/");
    expect(resolveAuthNextTarget("/transfers")).toBe("/transfers");
  });

  it("hides top search box on non-file routes when showSearch is false (P0-14)", () => {
    const { rerender } = render(
      <I18nProvider
        locale="en_US"
        messages={{
          app: {
            account: "Account",
            accountGuest: "Guest",
            accountMenu: "Account menu",
            accountSettings: "Account settings",
            adminPanel: "Admin panel",
            menu: "Menu",
            refresh: "Refresh",
            search: "Search files",
            searchClear: "Clear",
          },
          auth: { logout: "Sign out" },
          search: { panelTitle: "Search" },
        }}
      >
        <AppHeader
          activeScopeLabel="Workspace"
          brandLogo="/logo.png"
          currentUser={null}
          onLogout={vi.fn()}
          onOpenAdmin={vi.fn()}
          onOpenSearchResult={vi.fn()}
          onOpenSettings={vi.fn()}
          onRefresh={vi.fn()}
          openSidebar={vi.fn()}
          palette={palettes.light}
          query=""
          refreshing={false}
          searchLoading={false}
          searchResultCount={0}
          searchResults={[]}
          setQuery={vi.fn()}
          showSearch={false}
          siteName="ICEDR"
        />
      </I18nProvider>,
    );

    expect(screen.queryByRole("combobox", { name: "Search files" })).not.toBeInTheDocument();

    rerender(
      <I18nProvider
        locale="en_US"
        messages={{
          app: {
            account: "Account",
            accountGuest: "Guest",
            accountMenu: "Account menu",
            accountSettings: "Account settings",
            adminPanel: "Admin panel",
            menu: "Menu",
            refresh: "Refresh",
            search: "Search files",
            searchClear: "Clear",
          },
          auth: { logout: "Sign out" },
          search: { panelTitle: "Search" },
        }}
      >
        <AppHeader
          activeScopeLabel="Workspace"
          brandLogo="/logo.png"
          currentUser={null}
          onLogout={vi.fn()}
          onOpenAdmin={vi.fn()}
          onOpenSearchResult={vi.fn()}
          onOpenSettings={vi.fn()}
          onRefresh={vi.fn()}
          openSidebar={vi.fn()}
          palette={palettes.light}
          query=""
          refreshing={false}
          searchLoading={false}
          searchResultCount={0}
          searchResults={[]}
          setQuery={vi.fn()}
          showSearch={true}
          siteName="ICEDR"
        />
      </I18nProvider>,
    );

    expect(screen.getByRole("combobox", { name: "Search files" })).toBeInTheDocument();
  });

  it("notifies onCancel when the native file input cancel event fires (P1-13)", () => {
    const inputRef = createRef<HTMLInputElement>();
    const onCancel = vi.fn();
    render(
      <I18nProvider locale="en_US" messages={{ app: { upload: "Upload" } }}>
        <DriveHiddenFileInput inputRef={inputRef} onCancel={onCancel} onChange={vi.fn()} />
      </I18nProvider>,
    );

    expect(inputRef.current).not.toBeNull();
    fireEvent(inputRef.current!, new Event("cancel"));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
