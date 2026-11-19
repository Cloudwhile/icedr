import type { ComponentProps, ReactNode } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getOAuthProviderTemplate } from "@/extensions/oauth/provider-catalog";
import { palettes } from "@/features/file/model";
import type { OAuthSettings } from "@/lib/drive-api";
import { OAuthProviderGroup } from "./oauth-admin-parts";

vi.mock("@/components/ui/oauth-provider-mark", () => ({ OAuthProviderMark: () => null }));
vi.mock("@/i18n/react", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("@/components/ui/app-menu", () => ({
  AppMenu: ({
    children,
    items,
  }: {
    children: ReactNode;
    items: Array<{
      disabled?: boolean;
      label: ReactNode;
      onClick?: () => void;
      value: string;
    }>;
  }) => (
    <div data-testid="row-overflow-menu">
      {children}
      {items.map((item) => (
        <button
          disabled={item.disabled}
          key={item.value}
          onClick={item.onClick}
          type="button"
        >
          {item.label}
        </button>
      ))}
    </div>
  ),
}));
vi.mock("@/views/drive/drive-primitives", () => ({
  LocalIcon: () => null,
  StatusPill: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  ToolButton: ({
    children,
    disabled,
    disabledReason,
    label,
    onClick,
    showLabel,
  }: {
    children: ReactNode;
    disabled?: boolean;
    disabledReason?: string;
    label: string;
    onClick?: () => void;
    showLabel?: boolean;
  }) => (
    <button
      aria-label={label}
      data-disabled-reason={disabledReason}
      data-labeled={showLabel ? "true" : undefined}
      disabled={disabled}
      onClick={onClick}
      type="button"
    >
      {children}
      {showLabel ? <span>{label}</span> : null}
    </button>
  ),
}));

afterEach(cleanup);

function renderGroup(overrides: Partial<ComponentProps<typeof OAuthProviderGroup>> = {}) {
  const props: ComponentProps<typeof OAuthProviderGroup> = {
    collapsed: false,
    onActivate: vi.fn(),
    onCopy: vi.fn(),
    onCreate: vi.fn(),
    onDeactivate: vi.fn(),
    onDelete: vi.fn(),
    onDuplicate: vi.fn(),
    onEdit: vi.fn(),
    onToggle: vi.fn(),
    palette: palettes.light,
    providers: [],
    savingKey: null,
    template: getOAuthProviderTemplate("google"),
    ...overrides,
  };
  render(<OAuthProviderGroup {...props} />);
  return props;
}

const baseProvider: OAuthSettings = {
  allowedEmailDomains: [],
  allowSignup: true,
  audience: "",
  authorizationUrl: "",
  clientId: "google-client-1234",
  clientSecretConfigured: false,
  configured: false,
  createdAt: "2026-08-12T00:00:00.000Z",
  displayName: "Google Workspace",
  enabled: false,
  id: "oauth-google-1",
  issuerUrl: "https://accounts.google.com",
  linkByVerifiedEmail: true,
  providerKey: "google",
  providerMode: "standard",
  providerProfile: "oidc",
  redirectUri: "https://files.example.com/callback",
  requireVerifiedEmail: true,
  scopes: "openid email profile",
  tokenUrl: "",
  updatedAt: "2026-08-12T00:00:00.000Z",
  userinfoUrl: "",
};

describe("OAuthProviderGroup empty actions", () => {
  it("offers creation inside the empty table cell", () => {
    const props = renderGroup();
    const cell = screen.getByRole("cell");

    fireEvent.click(within(cell).getByRole("button", { name: "admin.oauthAddProvider" }));

    expect(props.onCreate).toHaveBeenCalledOnce();
  });

  it("clears filters for an unmatched group and never creates a provider", () => {
    const onResetFilters = vi.fn();
    const props = renderGroup({ onResetFilters });

    fireEvent.click(screen.getByRole("button", { name: "audit.resetFilters" }));

    expect(onResetFilters).toHaveBeenCalledOnce();
    expect(props.onCreate).not.toHaveBeenCalled();
  });

  it("does not allow creation while another provider operation is pending", () => {
    const props = renderGroup({ savingKey: "refresh" });
    const button = screen.getByRole("button", { name: "admin.oauthAddProvider" });

    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(props.onCreate).not.toHaveBeenCalled();
  });

  it("renders labeled primary row actions with disabledReason and groups duplicate/delete into AppMenu", () => {
    const props = renderGroup({ providers: [baseProvider] });

    const editButton = screen.getByRole("button", { name: "actions.edit" });
    const activateButton = screen.getByRole("button", { name: "admin.oauthActivate" });
    expect(editButton).toHaveAttribute("data-labeled", "true");
    expect(activateButton).toHaveAttribute("data-labeled", "true");
    expect(activateButton).toBeDisabled();
    expect(activateButton).toHaveAttribute(
      "data-disabled-reason",
      "admin.oauthConfigRequired",
    );

    const overflowMenu = screen.getByTestId("row-overflow-menu");
    fireEvent.click(within(overflowMenu).getByRole("button", { name: "actions.copy" }));
    expect(props.onDuplicate).toHaveBeenCalledWith(baseProvider);
  });
});
