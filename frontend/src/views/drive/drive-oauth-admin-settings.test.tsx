import type {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
} from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminUnsavedChangesProvider } from "@/components/admin/unsaved-changes-provider";
import { useRouter } from "@/compat/navigation";
import { palettes } from "@/features/file/model";
import type { OAuthSettings } from "@/lib/drive-api";
import { OAuthAdminSettingsPage } from "./drive-oauth-admin-settings";

const driveApi = vi.hoisted(() => ({
  activateOAuthProvider: vi.fn(),
  createOAuthProvider: vi.fn(),
  deleteOAuthProvider: vi.fn(),
  fetchAuthSettings: vi.fn(),
  fetchOAuthProviders: vi.fn(),
  getDriveApiErrorMessage: vi.fn(() => "api-error"),
  testOAuthProvider: vi.fn(),
  updateAuthSettings: vi.fn(),
  updateOAuthProvider: vi.fn(),
}));

vi.mock("@/lib/drive-api", () => driveApi);

vi.mock("@/components/common/ui/loading-state", () => ({
  LdrsLoadingState: ({ label }: { label: string }) => <div>{label}</div>,
}));

vi.mock("@/components/oauth/oauth-admin-parts", () => ({
  OAuthProviderGroup: ({
    onActivate,
    onCreate,
    onEdit,
    onResetFilters,
    providers,
  }: {
    onActivate: (provider: OAuthSettings) => void;
    onCreate: () => void;
    onEdit: (provider: OAuthSettings) => void;
    onResetFilters?: () => void;
    providers: OAuthSettings[];
  }) =>
    providers[0] ? (
      <>
        <button onClick={() => onEdit(providers[0])}>edit-provider</button>
        <button onClick={() => onActivate(providers[0])}>
          activate-provider
        </button>
      </>
    ) : <button onClick={onResetFilters ?? onCreate}>empty-provider-action</button>,
  OAuthSummary: () => null,
}));

vi.mock("@/components/oauth/oauth-provider-dialog", () => ({
  OAuthProviderDialog: ({
    draft,
    onClose,
    onDraftChange,
    onSecretChange,
    onSave,
    onTest,
    onClearSecret,
    errorMessage,
    secret,
  }: {
    draft: OAuthSettings;
    onClose: () => void;
    onDraftChange: (draft: OAuthSettings) => void;
    onSecretChange: (secret: string) => void;
    onSave: (enabled: boolean) => void;
    onTest: () => void;
    onClearSecret: () => void;
    errorMessage?: string | null;
    secret: string;
  }) => (
    <div aria-label="oauth-editor" data-provider={draft.providerKey} role="dialog">
      <button onClick={onClose}>close-editor</button>
      <button onClick={() => onSave(false)}>save-provider</button>
      <button onClick={() => { onSave(false); onSave(false); }}>save-provider-twice</button>
      <button onClick={onTest}>test-provider</button>
      <button onClick={onClearSecret}>clear-secret</button>
      {errorMessage ? <p role="alert">{errorMessage}</p> : null}
      <input
        aria-label="oauth-draft"
        onChange={(event) =>
          onDraftChange({ ...draft, displayName: event.target.value })
        }
        value={draft.displayName}
      />
      <input
        aria-label="oauth-secret"
        onChange={(event) => onSecretChange(event.target.value)}
        value={secret}
      />
    </div>
  ),
}));

vi.mock("@/components/ui/app-dialog-shell", () => ({
  AppDialogBody: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  AppDialogFooter: ({ children }: { children: ReactNode }) => <footer>{children}</footer>,
  AppDialogHeader: ({ children }: { children: ReactNode }) => <header>{children}</header>,
  AppDialogHeaderBadge: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  AppDialogShell: ({ children, open }: { children: ReactNode; open: boolean }) =>
    open ? <div role="dialog">{children}</div> : null,
  AppDialogTitle: ({ children }: { children: ReactNode }) => <h2>{children}</h2>,
}));

vi.mock("@/components/ui/app-icon", () => ({ LocalIcon: () => null }));
vi.mock("@/components/ui/tool-button", () => ({
  ToolButton: ({
    children,
    disabled,
    isPending,
    label,
    onClick,
  }: ButtonHTMLAttributes<HTMLButtonElement> & {
    isPending?: boolean;
    label: string;
  }) => (
    <button
      aria-label={label}
      disabled={disabled || isPending}
      onClick={onClick}
      type="button"
    >
      {children}
    </button>
  ),
}));

vi.mock("@/components/ui/app-input", () => ({
  AppInput: ({ palette: _palette, ...props }: InputHTMLAttributes<HTMLInputElement> & { palette: unknown }) => (
    <input {...props} />
  ),
}));

vi.mock("@/components/ui/app-select", () => ({
  AppSelect: ({
    options,
    palette: _palette,
    ...props
  }: SelectHTMLAttributes<HTMLSelectElement> & {
    options: Array<{ label: string; value: string }>;
    palette: unknown;
  }) => (
    <select {...props}>
      {options.map((option) => (
        <option key={option.value} value={option.value}>{option.label}</option>
      ))}
    </select>
  ),
}));

vi.mock("@/components/ui/confirmation-dialog", () => ({
  ConfirmationDialog: ({ open, onConfirm }: { open: boolean; onConfirm: () => void }) => open ? <button onClick={onConfirm}>confirm-sensitive</button> : null,
}));

vi.mock("@/components/ui/app-toast-store", () => ({
  showAppToast: vi.fn(),
}));

vi.mock("@/i18n/react", () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock("./drive-primitives", () => ({
  LocalIcon: () => null,
  StatusPill: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  ToolButton: ({
    children,
    label,
    onClick,
  }: {
    children: ReactNode;
    label: string;
    onClick?: () => void;
  }) => (
    <button aria-label={label} onClick={onClick} type="button">
      {children}
    </button>
  ),
}));

const labels = {
  cancel: "Cancel navigation",
  description: "Unsaved settings",
  discard: "Discard navigation",
  save: "Save navigation",
  saveFailed: "Save failed",
  title: "Unsaved changes",
};

const provider: OAuthSettings = {
  allowedEmailDomains: [],
  allowSignup: true,
  audience: "",
  authorizationUrl: "",
  clientId: "client-1",
  clientSecretConfigured: true,
  configured: true,
  createdAt: "2026-08-12T00:00:00.000Z",
  displayName: "Server Provider",
  enabled: false,
  id: "oauth-1",
  issuerUrl: "https://issuer.example",
  linkByVerifiedEmail: true,
  providerKey: "oidc",
  providerMode: "standard",
  providerProfile: "oidc",
  redirectUri: "https://app.example/callback",
  requireVerifiedEmail: true,
  scopes: "openid email",
  tokenUrl: "",
  updatedAt: "2026-08-12T00:00:00.000Z",
  userinfoUrl: "",
};

function NavigateButton() {
  const router = useRouter();
  return <button onClick={() => router.push("/admin/audit")}>navigate</button>;
}

function renderPage() {
  return render(
    <AdminUnsavedChangesProvider labels={labels} palette={palettes.light}>
      <OAuthAdminSettingsPage palette={palettes.light} />
      <NavigateButton />
    </AdminUnsavedChangesProvider>,
  );
}

async function openEditor() {
  fireEvent.click(await screen.findByText("edit-provider"));
  return {
    draft: screen.getByRole("textbox", { name: "oauth-draft" }),
    secret: screen.getByRole("textbox", { name: "oauth-secret" }),
  };
}

beforeEach(() => {
  window.history.replaceState(null, "", "/admin/system/oauth?scope=system");
  driveApi.fetchAuthSettings.mockResolvedValue({
    localEnabled: true,
    minimumAuthenticationMethods: 1,
    oauthConfigured: true,
    oauthEnabled: true,
    passkeyConfigured: false,
    passkeyEnabled: false,
    updatedAt: provider.updatedAt,
  });
  driveApi.fetchOAuthProviders.mockResolvedValue({
    activeProvider: null,
    configured: true,
    providers: [provider],
  });
  driveApi.updateOAuthProvider.mockImplementation(
    async (_id: string, input: Partial<OAuthSettings>) => ({
      ...provider,
      ...input,
      updatedAt: "2026-08-12T01:00:00.000Z",
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("OAuthAdminSettingsPage unsaved editor", () => {
  it("opens the create editor from a genuinely empty provider list", async () => {
    driveApi.fetchOAuthProviders.mockResolvedValue({ activeProvider: null, configured: false, providers: [] });
    renderPage();
    const emptyState = (await screen.findByText("admin.oauthProviderEmpty")).closest(".drive-oauth-empty");

    fireEvent.click(within(emptyState as HTMLElement).getByRole("button", { name: "admin.oauthAddProvider" }));

    expect(screen.getByRole("dialog", { name: "oauth-editor" })).toBeInTheDocument();
    expect(driveApi.createOAuthProvider).not.toHaveBeenCalled();
  });

  it("clears unmatched query and status filters instead of opening a create editor", async () => {
    renderPage();
    await screen.findByText("edit-provider");
    fireEvent.change(screen.getByRole("textbox", { name: "admin.oauthSearch" }), { target: { value: "missing" } });
    fireEvent.change(screen.getByRole("combobox", { name: "admin.oauthStatus" }), { target: { value: "active" } });
    const emptyState = screen.getByText("admin.oauthProviderEmpty").closest(".drive-oauth-empty");

    fireEvent.click(within(emptyState as HTMLElement).getByRole("button", { name: "audit.resetFilters" }));

    expect(screen.getByRole("textbox", { name: "admin.oauthSearch" })).toHaveValue("");
    expect(screen.getByRole("combobox", { name: "admin.oauthStatus" })).toHaveValue("all");
    expect(screen.getByText("edit-provider")).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "oauth-editor" })).not.toBeInTheDocument();
  });

  it("creates a configuration for the selected empty provider group", async () => {
    renderPage();
    await screen.findByText("edit-provider");
    fireEvent.change(screen.getByRole("combobox", { name: "admin.oauthProvider" }), { target: { value: "google" } });

    fireEvent.click(screen.getByRole("button", { name: "empty-provider-action" }));

    expect(screen.getByRole("dialog", { name: "oauth-editor" })).toHaveAttribute("data-provider", "google");
    expect(driveApi.createOAuthProvider).not.toHaveBeenCalled();
  });

  it("keeps provider data visible when the auth-settings request fails", async () => {
    driveApi.fetchAuthSettings.mockRejectedValue(new Error("auth unavailable"));

    renderPage();

    expect(await screen.findByText("edit-provider")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("api-error");
  });

  it("registers secret-only changes and keeps them when navigation is cancelled", async () => {
    renderPage();
    const { secret } = await openEditor();
    fireEvent.change(secret, { target: { value: "draft-secret" } });
    fireEvent.click(screen.getByText("navigate"));
    fireEvent.click(screen.getByRole("button", { name: labels.cancel }));

    expect(window.location.pathname).toBe("/admin/system/oauth");
    expect(secret).toHaveValue("draft-secret");
    expect(driveApi.updateOAuthProvider).not.toHaveBeenCalled();
  });

  it("restores the latest server editor value when navigation discards", async () => {
    renderPage();
    const { draft, secret } = await openEditor();
    fireEvent.change(draft, { target: { value: "Draft Provider" } });
    fireEvent.change(secret, { target: { value: "draft-secret" } });
    fireEvent.click(screen.getByText("navigate"));
    fireEvent.click(screen.getByRole("button", { name: labels.discard }));

    await waitFor(() => expect(window.location.pathname).toBe("/admin/audit"));
    expect(draft).toHaveValue("Server Provider");
    expect(secret).toHaveValue("");
    expect(driveApi.updateOAuthProvider).not.toHaveBeenCalled();
  });

  it("persists draft and secret before navigation continues", async () => {
    renderPage();
    const { draft, secret } = await openEditor();
    fireEvent.change(draft, { target: { value: "Saved Provider" } });
    fireEvent.change(secret, { target: { value: "saved-secret" } });
    fireEvent.click(screen.getByText("navigate"));
    fireEvent.click(screen.getByRole("button", { name: labels.save }));

    await waitFor(() => expect(window.location.pathname).toBe("/admin/audit"));
    expect(driveApi.updateOAuthProvider).toHaveBeenCalledWith(
      "oauth-1",
      expect.objectContaining({
        clientSecret: "saved-secret",
        displayName: "Saved Provider",
      }),
    );
  });

  it("asks before closing a dirty provider editor", async () => {
    renderPage();
    const { draft } = await openEditor();
    fireEvent.change(draft, { target: { value: "Draft Provider" } });
    fireEvent.click(screen.getByText("close-editor"));

    expect(screen.getByText("admin.unsavedTitle")).toBeInTheDocument();
    expect(screen.getByLabelText("oauth-editor")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "admin.unsavedDiscard" }),
    );
    await waitFor(() =>
      expect(screen.queryByLabelText("oauth-editor")).not.toBeInTheDocument(),
    );
  });

  it("submits a new provider only once while saving is pending", async () => {
    driveApi.fetchOAuthProviders.mockResolvedValue({ activeProvider: null, configured: false, providers: [] });
    let finish!: (value: OAuthSettings) => void;
    driveApi.createOAuthProvider.mockImplementation(() => new Promise<OAuthSettings>((resolve) => { finish = resolve; }));
    renderPage();
    const emptyState = (await screen.findByText("admin.oauthProviderEmpty")).closest(".drive-oauth-empty");
    fireEvent.click(within(emptyState as HTMLElement).getByRole("button", { name: "admin.oauthAddProvider" }));
    fireEvent.click(screen.getByText("save-provider-twice"));
    expect(driveApi.createOAuthProvider).toHaveBeenCalledTimes(1);
    finish(provider);
    await waitFor(() => expect(screen.queryByLabelText("oauth-editor")).not.toBeInTheDocument());
  });

  it("keeps a failed save visible and allows retry without losing the secret", async () => {
    driveApi.updateOAuthProvider.mockRejectedValueOnce(new Error("offline"));
    renderPage();
    const { draft, secret } = await openEditor();
    fireEvent.change(draft, { target: { value: "Retry Provider" } });
    fireEvent.change(secret, { target: { value: "replacement-secret" } });
    fireEvent.click(screen.getByText("save-provider"));
    expect(await screen.findByRole("alert")).toHaveTextContent("api-error");
    expect(draft).toHaveValue("Retry Provider");
    expect(secret).toHaveValue("replacement-secret");
    fireEvent.click(screen.getByText("save-provider"));
    await waitFor(() => expect(screen.queryByLabelText("oauth-editor")).not.toBeInTheDocument());
    expect(driveApi.updateOAuthProvider).toHaveBeenCalledTimes(2);
  });

  it.each(["", "replacement"])("preserves an explicit secret clear or replacement (%s)", async (replacement) => {
    renderPage();
    const { secret } = await openEditor();
    fireEvent.click(screen.getByText("clear-secret"));
    fireEvent.click(screen.getByText("confirm-sensitive"));
    fireEvent.change(secret, { target: { value: "replacement" } });
    fireEvent.change(secret, { target: { value: replacement } });
    fireEvent.click(screen.getByText("save-provider"));
    await waitFor(() => expect(driveApi.updateOAuthProvider).toHaveBeenCalledWith("oauth-1", expect.objectContaining({ clientSecret: replacement })));
  });

  it("does not open the editor after activating a provider", async () => {
    driveApi.activateOAuthProvider.mockResolvedValue({
      ...provider,
      enabled: true,
    });
    renderPage();

    fireEvent.click(await screen.findByText("activate-provider"));

    await waitFor(() =>
      expect(driveApi.activateOAuthProvider).toHaveBeenCalledWith("oauth-1"),
    );
    expect(screen.queryByLabelText("oauth-editor")).not.toBeInTheDocument();
  });
});
