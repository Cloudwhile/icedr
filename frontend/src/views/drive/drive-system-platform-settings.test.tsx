import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { palettes } from "@/features/file/model";
import type {
  AuthSettings,
  MailSettings,
  PasskeySettings,
  StorageSettings,
} from "@/lib/drive-api";
import { DriveSystemPlatformSettings } from "./drive-system-platform-settings";

const apiMocks = vi.hoisted(() => ({
  diagnoseMailSettings: vi.fn(),
  fetchAuthSettings: vi.fn(),
  fetchMailSettings: vi.fn(),
  fetchSiteSettings: vi.fn(),
  fetchTranslationSettings: vi.fn(),
  testMailSettings: vi.fn(),
  testStorageSettings: vi.fn(),
  updateAdminAuthPolicy: vi.fn(),
  updateMailSettings: vi.fn(),
  updateSiteSettings: vi.fn(),
  updateStorageSettings: vi.fn(),
  upsertTranslationBundle: vi.fn(),
  verifyMailSettings: vi.fn(),
}));

const toastMocks = vi.hoisted(() => ({ showAppToast: vi.fn() }));
const translationMocks = vi.hoisted(() => ({
  t: (key: string) => key,
}));

type UnsavedRegistration = {
  id: string;
  isDirty: boolean;
  onDiscard: () => void | Promise<void>;
  onSave: () => void | Promise<void>;
};

const unsavedMocks = vi.hoisted(() => ({
  registrations: new Map<string, UnsavedRegistration>(),
}));

vi.mock("@/lib/drive-api", () => ({
  defaultPublicSiteSettings: { authLogoDataUrl: null, siteName: "ICEDR" },
  diagnoseMailSettings: apiMocks.diagnoseMailSettings,
  fetchAuthSettings: apiMocks.fetchAuthSettings,
  fetchMailSettings: apiMocks.fetchMailSettings,
  fetchSiteSettings: apiMocks.fetchSiteSettings,
  fetchTranslationSettings: apiMocks.fetchTranslationSettings,
  getDriveApiErrorMessage: () => "admin.saveFailed",
  testMailSettings: apiMocks.testMailSettings,
  testStorageSettings: apiMocks.testStorageSettings,
  updateAdminAuthPolicy: apiMocks.updateAdminAuthPolicy,
  updateMailSettings: apiMocks.updateMailSettings,
  updateSiteSettings: apiMocks.updateSiteSettings,
  updateStorageSettings: apiMocks.updateStorageSettings,
  upsertTranslationBundle: apiMocks.upsertTranslationBundle,
  verifyMailSettings: apiMocks.verifyMailSettings,
}));

vi.mock("@/i18n/react", () => ({
  useLocale: () => "en",
  useTimeZone: () => "UTC",
  useTranslations: () => translationMocks.t,
}));

vi.mock("@/components/ui/app-toast-store", () => ({
  showAppToast: toastMocks.showAppToast,
}));

vi.mock("@/components/admin/use-unsaved-changes-section", () => ({
  useUnsavedChangesSection: (registration: UnsavedRegistration) => {
    unsavedMocks.registrations.set(registration.id, registration);
  },
}));

vi.mock("@/components/ui/app-image", () => ({
  AppImage: () => null,
}));

vi.mock("@/components/admin/system-config-block", () => ({
  SettingsFact: () => null,
  SettingsField: ({
    children,
    htmlFor,
    label,
  }: {
    children: ReactNode;
    htmlFor?: string;
    label: string;
  }) => (
    <label htmlFor={htmlFor}>
      {label}
      {children}
    </label>
  ),
  SystemBlockActions: ({ children }: { children: ReactNode }) => <>{children}</>,
  SystemConfigBlock: ({
    actions,
    children,
    title,
  }: {
    actions?: ReactNode;
    children: ReactNode;
    title: string;
  }) => (
    <section aria-label={title}>
      {actions}
      {children}
    </section>
  ),
}));

vi.mock("@/components/ui/app-input", () => ({
  AppInput: ({ palette: _palette, ...props }: React.InputHTMLAttributes<HTMLInputElement> & { palette: unknown }) => (
    <input {...props} />
  ),
}));

vi.mock("@/components/ui/app-select", () => ({
  AppSelect: ({
    options,
    palette: _palette,
    ...props
  }: React.SelectHTMLAttributes<HTMLSelectElement> & {
    options: Array<{ label: string; value: string }>;
    palette: unknown;
  }) => (
    <select {...props}>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  ),
}));

vi.mock("./auth-form-primitives", () => ({
  AuthField: ({
    children,
    errorText,
    invalid,
    label,
  }: {
    children: ReactNode;
    errorText?: string;
    invalid?: boolean;
    label: string;
  }) => (
    <div>
      <label>
        {label}
        {children}
      </label>
      {invalid && errorText ? <span role="alert">{errorText}</span> : null}
    </div>
  ),
  AuthInput: ({
    invalid,
    palette: _palette,
    ...props
  }: React.InputHTMLAttributes<HTMLInputElement> & {
    invalid?: boolean;
    palette: unknown;
  }) => <input aria-invalid={invalid || undefined} {...props} />,
}));

vi.mock("./drive-primitives", () => ({
  LocalIcon: () => null,
  ToolButton: ({
    children,
    disabled,
    label,
    onClick,
  }: {
    children: ReactNode;
    disabled?: boolean;
    label: string;
    onClick?: () => void;
  }) => (
    <button aria-label={label} disabled={disabled} onClick={onClick} type="button">
      {children}
    </button>
  ),
}));

vi.mock("./external-share-admin-primitives", () => ({
  PolicyCheck: ({
    checked,
    label,
    onToggle,
  }: {
    checked: boolean;
    label: string;
    onToggle: () => void;
  }) => (
    <button aria-pressed={checked} onClick={onToggle} type="button">
      {label}
    </button>
  ),
  SettingStatusLine: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock("./drive-system-platform-sections", () => ({
  PlatformDeliverySection: ({
    mail,
    onDiagnose,
    onMailChange,
    onSave,
    onTest,
    onVerify,
  }: {
    mail: MailSettings;
    onDiagnose?: () => void;
    onMailChange: (patch: Partial<MailSettings>) => void;
    onSave: () => void;
    onTest: () => void;
    onVerify?: () => void;
  }) => (
    <section>
      <output data-testid="mail-host">{mail.host}</output>
      <button
        onClick={() =>
          onMailChange({
            host: "smtp.mx.cloudflare.net",
            port: 465,
            providerPreset: "cloudflare-email",
            secure: true,
            securityMode: "tls",
          })
        }
        type="button"
      >
        edit-mail
      </button>
      <button onClick={onVerify} type="button">
        verify-mail
      </button>
      <button onClick={onSave} type="button">
        save-mail
      </button>
      <button onClick={onTest} type="button">
        test-mail
      </button>
      <button onClick={onDiagnose} type="button">
        diagnose-mail
      </button>
    </section>
  ),
  PlatformStorageSection: () => null,
}));

const initialAuth: AuthSettings = {
  localEnabled: true,
  minimumAuthenticationMethods: 1,
  oauthConfigured: false,
  oauthEnabled: false,
  passkeyConfigured: true,
  passkeyEnabled: true,
  updatedAt: "2026-08-12T00:00:00.000Z",
};

const initialPasskey: PasskeySettings = {
  origin: "https://files.example.com",
  rpId: "files.example.com",
  rpName: "ICEDR",
};

const initialMail: MailSettings = {
  configured: true,
  enabled: true,
  fromEmail: "noreply@example.com",
  fromName: "ICEDR",
  host: "smtp.example.com",
  passwordConfigured: true,
  port: 587,
  replyTo: "",
  secure: false,
  username: "mailer",
  verifiedAt: null,
};

const storageSettings: StorageSettings = {
  accessKeyId: "",
  bucket: "",
  distributedStorageEnabled: false,
  endpoint: "",
  forcePathStyle: true,
  localRoot: "data/local-files",
  objectStorageConfigured: false,
  physicalAvailableBytes: 1_000,
  physicalCapacityBytes: 2_000,
  physicalCapacityCheckedAt: "2026-08-12T00:00:00.000Z",
  physicalCapacityKnown: true,
  physicalCapacityReason: null,
  physicalQuotaLimitBytes: 1_000,
  quotaBytes: null,
  region: "",
  secretAccessKeyConfigured: false,
  storageProvider: "local",
  updatedAt: "2026-08-12T00:00:00.000Z",
};

function renderSettings() {
  return render(
    <DriveSystemPlatformSettings
      onStorageSettingsUpdated={vi.fn()}
      palette={palettes.light}
      storageSettings={storageSettings}
    />,
  );
}

async function waitForInitialSettings() {
  await waitFor(() => expect(apiMocks.fetchAuthSettings).toHaveBeenCalledOnce());
  await waitFor(() => expect(apiMocks.fetchSiteSettings).toHaveBeenCalledOnce());
}

beforeEach(() => {
  vi.clearAllMocks();
  unsavedMocks.registrations.clear();
  apiMocks.fetchAuthSettings.mockResolvedValue(initialAuth);
  apiMocks.fetchSiteSettings.mockResolvedValue({
    passkey: initialPasskey,
    site: { authLogoDataUrl: null, siteName: "ICEDR" },
  });
  apiMocks.fetchMailSettings.mockResolvedValue(initialMail);
  apiMocks.fetchTranslationSettings.mockResolvedValue({ bundles: [] });
});

afterEach(cleanup);

describe("DriveSystemPlatformSettings", () => {
  it("saves auth and a changed Passkey through one atomic policy request", async () => {
    const nextPasskey = { ...initialPasskey, rpName: "ICEDR Cloud" };
    apiMocks.updateAdminAuthPolicy.mockResolvedValue({
      auth: { ...initialAuth, updatedAt: "2026-08-12T00:01:00.000Z" },
      passkey: nextPasskey,
    });
    renderSettings();
    await waitForInitialSettings();

    fireEvent.click(screen.getByRole("button", { name: "admin.platformAccess" }));
    fireEvent.change(screen.getByLabelText("admin.rpName"), {
      target: { value: nextPasskey.rpName },
    });
    const saveButton = screen
      .getAllByRole("button", { name: "admin.save" })
      .find((button) => !button.hasAttribute("disabled"));
    expect(saveButton).toBeDefined();
    fireEvent.click(saveButton!);

    await waitFor(() =>
      expect(apiMocks.updateAdminAuthPolicy).toHaveBeenCalledWith({
        auth: {
          localEnabled: true,
          localSignupEnabled: false,
          minimumAuthenticationMethods: 1,
          oauthEnabled: false,
          passkeyEnabled: true,
        },
        passkey: nextPasskey,
      }),
    );
    await waitFor(() =>
      expect(screen.getByLabelText("admin.rpName")).toHaveValue("ICEDR Cloud"),
    );
  });

  it("refreshes authoritative auth baseline while preserving user drafts after an atomic save failure", async () => {
    const authoritativeAuth = {
      ...initialAuth,
      passkeyEnabled: false,
      updatedAt: "2026-08-12T00:02:00.000Z",
    };
    const authoritativePasskey = { ...initialPasskey, rpName: "Server value" };
    apiMocks.fetchAuthSettings
      .mockResolvedValueOnce(initialAuth)
      .mockResolvedValueOnce(authoritativeAuth);
    apiMocks.fetchSiteSettings
      .mockResolvedValueOnce({
        passkey: initialPasskey,
        site: { authLogoDataUrl: null, siteName: "ICEDR" },
      })
      .mockResolvedValueOnce({
        passkey: authoritativePasskey,
        site: { authLogoDataUrl: null, siteName: "ICEDR" },
      });
    apiMocks.updateAdminAuthPolicy.mockRejectedValue(new Error("conflict"));
    renderSettings();
    await waitForInitialSettings();

    fireEvent.click(screen.getByRole("button", { name: "admin.platformAccess" }));
    fireEvent.change(screen.getByLabelText("admin.rpName"), {
      target: { value: "Unsaved value" },
    });
    const saveButton = screen
      .getAllByRole("button", { name: "admin.save" })
      .find((button) => !button.hasAttribute("disabled"));
    fireEvent.click(saveButton!);

    await waitFor(() =>
      expect(toastMocks.showAppToast).toHaveBeenCalledWith(
        expect.objectContaining({ tone: "error" }),
      ),
    );
    expect(screen.getByLabelText("admin.rpName")).toHaveValue("Unsaved value");
    expect(apiMocks.fetchAuthSettings).toHaveBeenCalledTimes(2);
    expect(apiMocks.fetchSiteSettings).toHaveBeenCalledTimes(2);
  });

  it("does not submit an unconfigured disabled Passkey draft with unrelated auth changes", async () => {
    const authWithoutPasskey: AuthSettings = {
      ...initialAuth,
      oauthConfigured: true,
      oauthEnabled: true,
      passkeyConfigured: false,
      passkeyEnabled: false,
    };
    const emptyPasskey: PasskeySettings = { origin: "", rpId: "", rpName: "" };
    apiMocks.fetchAuthSettings.mockResolvedValue(authWithoutPasskey);
    apiMocks.fetchSiteSettings.mockResolvedValue({
      passkey: emptyPasskey,
      site: { authLogoDataUrl: null, siteName: "ICEDR" },
    });
    apiMocks.updateAdminAuthPolicy.mockResolvedValue({
      auth: { ...authWithoutPasskey, localEnabled: false },
      passkey: emptyPasskey,
    });
    renderSettings();
    await waitForInitialSettings();

    fireEvent.click(screen.getByRole("button", { name: "admin.platformAccess" }));
    fireEvent.click(screen.getByRole("button", { name: "admin.localAuth" }));
    const saveButton = screen
      .getAllByRole("button", { name: "admin.save" })
      .find((button) => !button.hasAttribute("disabled"));
    fireEvent.click(saveButton!);

    await waitFor(() => expect(apiMocks.updateAdminAuthPolicy).toHaveBeenCalledOnce());
    expect(apiMocks.updateAdminAuthPolicy).toHaveBeenCalledWith({
      auth: {
        localEnabled: false,
        localSignupEnabled: false,
        minimumAuthenticationMethods: 1,
        oauthEnabled: true,
        passkeyEnabled: false,
      },
    });
  });

  it("defers Passkey RP validation errors until blur or submit and clears when valid", async () => {
    renderSettings();
    await waitForInitialSettings();
    fireEvent.click(screen.getByRole("button", { name: "admin.platformAccess" }));

    const originInput = screen.getByLabelText("admin.origin");
    fireEvent.change(originInput, { target: { value: "h" } });
    expect(originInput).not.toHaveAttribute("aria-invalid");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    fireEvent.blur(originInput);
    expect(originInput).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toBeInTheDocument();

    fireEvent.change(originInput, {
      target: { value: "https://cloud.example.com" },
    });
    expect(originInput).not.toHaveAttribute("aria-invalid");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("allows verifying, testing, and diagnosing an unsaved mail draft without overwriting saved settings", async () => {
    apiMocks.verifyMailSettings.mockResolvedValue({
      authenticated: true,
      ehloDomain: "example.com",
      host: "smtp.mx.cloudflare.net",
      isDraft: true,
      latencyMs: 42,
      ok: true,
      port: 465,
      securityMode: "tls",
      verifiedAt: null,
    });
    apiMocks.testMailSettings.mockResolvedValue({
      ...initialMail,
      testResult: {
        isDraft: true,
        latencyMs: 85,
        messageId: "<abc@example.com>",
        testedAt: new Date(0).toISOString(),
      },
    });
    apiMocks.diagnoseMailSettings.mockResolvedValue({
      checkedAt: new Date(0).toISOString(),
      checks: [],
      effectiveEhloDomain: "example.com",
      envelopeDomain: "example.com",
      fromDomain: "example.com",
    });

    renderSettings();
    await waitForInitialSettings();
    fireEvent.click(screen.getByRole("button", { name: "admin.platformDelivery" }));
    fireEvent.click(screen.getByRole("button", { name: "edit-mail" }));
    fireEvent.click(screen.getByRole("button", { name: "verify-mail" }));

    await waitFor(() => expect(apiMocks.verifyMailSettings).toHaveBeenCalledOnce());
    expect(apiMocks.verifyMailSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        host: "smtp.mx.cloudflare.net",
        port: 465,
        providerPreset: "cloudflare-email",
        securityMode: "tls",
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "test-mail" }));
    await waitFor(() => expect(apiMocks.testMailSettings).toHaveBeenCalledOnce());
    expect(apiMocks.testMailSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        draft: expect.objectContaining({
          host: "smtp.mx.cloudflare.net",
          port: 465,
          securityMode: "tls",
        }),
        locale: "en",
        recipientEmail: "noreply@example.com",
      }),
    );
    expect(apiMocks.updateMailSettings).not.toHaveBeenCalled();
    expect(screen.getByTestId("mail-host")).toHaveTextContent(
      "smtp.mx.cloudflare.net",
    );

    fireEvent.click(screen.getByRole("button", { name: "diagnose-mail" }));
    await waitFor(() => expect(apiMocks.diagnoseMailSettings).toHaveBeenCalledOnce());
  });

  it("registers all platform drafts with a rejecting save and server-value discard", async () => {
    apiMocks.updateMailSettings.mockRejectedValue(new Error("mail unavailable"));
    renderSettings();
    await waitForInitialSettings();
    fireEvent.click(screen.getByRole("button", { name: "admin.platformDelivery" }));
    fireEvent.click(screen.getByRole("button", { name: "edit-mail" }));

    await waitFor(() =>
      expect(unsavedMocks.registrations.get("system-platform")?.isDirty).toBe(true),
    );
    const registration = unsavedMocks.registrations.get("system-platform");
    expect(registration).toBeDefined();
    await expect(registration!.onSave()).rejects.toThrow(
      "mail unavailable",
    );
    expect(apiMocks.updateMailSettings).toHaveBeenCalledOnce();

    act(() => registration!.onDiscard());
    expect(screen.getByTestId("mail-host")).toHaveTextContent("smtp.example.com");
  });
});

describe("platform unsaved banner", () => {
  it("discards drafts from the banner and clears the navigation marker", async () => {
    renderSettings();
    await waitForInitialSettings();
    const name = screen.getByLabelText("admin.siteName");
    fireEvent.change(name, { target: { value: "Draft name" } });
    expect(screen.getByRole("status")).toHaveTextContent("admin.unsavedChangesHint");
    expect(screen.getByRole("button", { name: "admin.platformGeneral" })).toHaveAttribute("data-dirty", "true");
    fireEvent.click(screen.getByRole("button", { name: "admin.discardAllChanges" }));
    await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument());
    expect(name).toHaveValue("ICEDR");
    expect(apiMocks.updateSiteSettings).not.toHaveBeenCalled();
  });

  it("saves through the existing operation and removes the banner on success", async () => {
    apiMocks.updateSiteSettings.mockResolvedValue({ authLogoDataUrl: null, siteName: "Saved name" });
    renderSettings();
    await waitForInitialSettings();
    fireEvent.change(screen.getByLabelText("admin.siteName"), { target: { value: "Saved name" } });
    fireEvent.click(screen.getByRole("button", { name: "admin.saveAllChanges" }));
    await waitFor(() => expect(apiMocks.updateSiteSettings).toHaveBeenCalledOnce());
    expect(apiMocks.updateSiteSettings).toHaveBeenCalledWith({ authLogoDataUrl: null, siteName: "Saved name" });
    await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument());
  });

  it("keeps failed drafts visible for retry", async () => {
    apiMocks.updateSiteSettings.mockRejectedValue(new Error("offline"));
    renderSettings();
    await waitForInitialSettings();
    fireEvent.change(screen.getByLabelText("admin.siteName"), { target: { value: "Unsaved name" } });
    fireEvent.click(screen.getByRole("button", { name: "admin.saveAllChanges" }));
    await waitFor(() => expect(toastMocks.showAppToast).toHaveBeenCalledWith(expect.objectContaining({ tone: "error" })));
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.getByLabelText("admin.siteName")).toHaveValue("Unsaved name");
  });
});
