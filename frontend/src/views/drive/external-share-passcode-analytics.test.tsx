import { type InputHTMLAttributes, type ReactNode, useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ShareAnalyticsPanel } from "@/components/share/share-analytics-panel";
import { palettes, type DriveItem } from "@/features/file/model";
import type { RegisteredShare } from "@/features/share/registry";
import type { ShareAccessSession, ShareAnalyticsResponse } from "@/lib/drive-api";
import { ShareAuthDialog } from "./external-share-auth-dialog";
import { VisitorShareBrowser } from "./external-share-browser";
import {
  clearStoredShareAccessSession,
  readStoredShareAccessSession,
  writeStoredShareAccessSession,
} from "./external-share/share-session-store";

const { fetchAnalyticsMock } = vi.hoisted(() => ({
  fetchAnalyticsMock: vi.fn(),
}));

vi.mock("@heroui/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heroui/react")>();
  const Part = ({ children }: { children: ReactNode }) => <div>{children}</div>;
  return {
    ...actual,
    Modal: {
      Backdrop: ({ children, isOpen }: { children: ReactNode; isOpen: boolean }) =>
        isOpen ? <div>{children}</div> : null,
      Body: Part,
      Container: Part,
      Dialog: Part,
      Header: Part,
      Heading: Part,
    },
  };
});

vi.mock("@/components/ui/motion", () => ({
  MotionPresence: ({ children, show }: { children: ReactNode; show: boolean }) =>
    show ? <>{children}</> : null,
}));

vi.mock("@/features/share/registry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/share/registry")>();
  return {
    ...actual,
    fetchRegisteredShareAnalytics: fetchAnalyticsMock,
  };
});

vi.mock("@/i18n/react", () => ({
  useLocale: () => "en",
  useTimeZone: () => "UTC",
  useTranslations: () =>
    (key: string, values?: Record<string, string | number>) => {
      if (!values) return key;
      const formatted = Object.entries(values)
        .map(([k, v]) => `${k}=${v}`)
        .join(",");
      return `${key}(${formatted})`;
    },
}));

vi.mock("./auth-form-primitives", () => ({
  AuthField: ({ children, label }: { children: ReactNode; label: string }) => (
    <label>
      {label}
      {children}
    </label>
  ),
  AuthInput: ({
    palette: _palette,
    ...props
  }: InputHTMLAttributes<HTMLInputElement> & { palette: unknown }) => <input {...props} />,
  AuthPrimaryButton: ({
    busy,
    children,
    disabled,
    onClick,
    type = "button",
  }: {
    busy?: boolean;
    children: ReactNode;
    disabled?: boolean;
    onClick?: () => void;
    type?: "button" | "submit";
  }) => (
    <button disabled={disabled || busy} onClick={onClick} type={type}>
      {children}
    </button>
  ),
  AuthStatusNotice: ({ status }: { status: { message: string; tone?: string } }) => (
    <div role={status.tone === "error" ? "alert" : "status"}>{status.message}</div>
  ),
}));

vi.mock("./drive-primitives", () => ({
  ItemIcon: () => null,
  LocalIcon: () => null,
  StatusPill: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  Surface: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ToolButton: ({
    children,
    disabled,
    label,
    onClick,
  }: {
    children?: ReactNode;
    disabled?: boolean;
    label: string;
    onClick?: () => void;
  }) => (
    <button aria-label={label} disabled={disabled} onClick={onClick} type="button">
      {children ?? label}
    </button>
  ),
}));

beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("Share access session persistence (share-session-store)", () => {
  it("persists active sessions per share token and prunes expired sessions automatically", () => {
    const basePolicyDecision: ShareAccessSession["policyDecision"] = {
      bypassSpeedLimit: false,
      bypassWait: false,
      downloadLimit: "",
      identityType: "passcode",
      maxDownloads: 0,
      remainingDownloads: null,
      requiresAccessSession: true,
      requiresAuthenticatedAccount: false,
      requiresEmailVerification: false,
      requiresPasscode: true,
      speedLimit: null,
      waitSeconds: 0,
    };
    const futureIso = new Date(Date.now() + 60_000).toISOString();
    writeStoredShareAccessSession("tok_live", {
      availableAt: new Date().toISOString(),
      downloadLimit: "",
      expiresAt: futureIso,
      identityType: "passcode",
      policyDecision: basePolicyDecision,
      sessionId: "sess_1",
      shareToken: "tok_live",
      speedLimit: null,
      waitSeconds: 0,
    });

    expect(readStoredShareAccessSession("tok_live")).toMatchObject({
      identityType: "passcode",
      sessionId: "sess_1",
    });

    const pastIso = new Date(Date.now() - 5_000).toISOString();
    writeStoredShareAccessSession("tok_expired", {
      availableAt: pastIso,
      downloadLimit: "",
      expiresAt: pastIso,
      identityType: "email",
      policyDecision: { ...basePolicyDecision, identityType: "email" },
      sessionId: "sess_old",
      shareToken: "tok_expired",
      speedLimit: null,
      waitSeconds: 0,
    });
    expect(readStoredShareAccessSession("tok_expired")).toBeNull();

    clearStoredShareAccessSession("tok_live");
    expect(readStoredShareAccessSession("tok_live")).toBeNull();
  });
});

describe("ShareAuthDialog passcode verification flow", () => {
  const sampleItem: DriveItem = {
    colorKey: "primary",
    id: "item-1",
    kind: "doc",
    modifiedAt: "2026-12-24T00:00:00.000Z",
    name: "Contract.docx",
    owner: "Mina",
    parentId: null,
    shared: true,
    sizeBytes: 2048,
    starred: false,
  };

  function PasscodeDialogHarness({
    onVerifyPasscode,
  }: {
    onVerifyPasscode: () => void;
  }) {
    const [passcode, setPasscode] = useState("");
    return (
      <ShareAuthDialog
        accessExperience={{
          hasSpeedLimit: true,
          label: "Passcode verified",
          sessionLabel: "No limit",
          speedLabel: "512 KB/s",
          waitSeconds: 15,
        }}
        accessItem={sampleItem}
        accountConfigured={false}
        action="preview"
        authMethod="passcode"
        busy={false}
        code=""
        email=""
        emailStatus={null}
        locale="en"
        onAccountAuth={vi.fn()}
        onChangeEmail={vi.fn()}
        onClose={vi.fn()}
        onCodeChange={vi.fn()}
        onComplete={vi.fn()}
        onContinue={vi.fn()}
        onEmailChange={vi.fn()}
        onMethodChange={vi.fn()}
        onPasscodeChange={setPasscode}
        onResendCode={vi.fn()}
        onSendCode={vi.fn()}
        onVerifyCode={vi.fn()}
        onVerifyPasscode={onVerifyPasscode}
        open
        palette={palettes.light}
        passcode={passcode}
        remaining={15}
        requiresPasscode
        sendCooldownSeconds={0}
        sourceItems={[sampleItem]}
        stage="passcode"
        verifyCooldownSeconds={0}
      />
    );
  }

  it("renders step progress tracker, toggles passcode visibility with aria-pressed, and submits passcode", () => {
    const onVerifyPasscode = vi.fn();
    render(<PasscodeDialogHarness onVerifyPasscode={onVerifyPasscode} />);

    const currentStep = document.querySelector('[aria-current="step"]');
    expect(currentStep).not.toBeNull();
    expect(currentStep?.textContent).toContain("share.authStepVerify");

    const input = screen.getByPlaceholderText(
      "share.passcodePlaceholder",
    ) as HTMLInputElement;
    expect(input.type).toBe("password");

    const toggleBtn = screen.getByRole("button", {
      name: "auth.showPassword",
    });
    expect(toggleBtn).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute("aria-pressed", "true");
    expect(input.type).toBe("text");

    fireEvent.change(input, { target: { value: "Ice2026!" } });
    fireEvent.click(
      screen.getByRole("button", { name: "share.unlockWithPasscode" }),
    );
    expect(onVerifyPasscode).toHaveBeenCalledOnce();
  });
});

describe("VisitorShareBrowser folder search and sorting", () => {
  const items: DriveItem[] = [
    {
      colorKey: "primary",
      id: "b",
      kind: "doc",
      modifiedAt: "2026-12-20T00:00:00.000Z",
      name: "Beta.docx",
      owner: "Mina",
      parentId: null,
      shared: true,
      sizeBytes: 300,
      starred: false,
    },
    {
      colorKey: "primary",
      id: "a",
      kind: "doc",
      modifiedAt: "2026-12-23T00:00:00.000Z",
      name: "Alpha.docx",
      owner: "Mina",
      parentId: null,
      shared: true,
      sizeBytes: 900,
      starred: false,
    },
    {
      colorKey: "primary",
      id: "d",
      kind: "image",
      modifiedAt: "2026-12-21T00:00:00.000Z",
      name: "Delta.png",
      owner: "Mina",
      parentId: null,
      shared: true,
      sizeBytes: 1200,
      starred: false,
    },
    {
      colorKey: "primary",
      id: "g",
      kind: "other",
      modifiedAt: "2026-12-22T00:00:00.000Z",
      name: "Gamma.ts",
      owner: "Mina",
      parentId: null,
      shared: true,
      sizeBytes: 100,
      starred: false,
    },
  ];

  const sampleRegisteredShare = {
    allowDownload: true,
    allowPreview: true,
    allowedItemIds: items.map((item) => item.id),
    createdAt: "2026-12-20T00:00:00.000Z",
    dynamicRootId: null,
    expiresDays: 7,
    mode: "multi-file",
    owner: "Mina",
    policy: {
      allowedDomain: "",
      downloadLimit: "",
      expiresUnit: "days",
      expiresValue: 7,
      speedUnit: "KB/s",
      speedValue: 0,
      waitUnit: "seconds",
      waitValue: 0,
    },
    remark: "",
    rootItemIds: items.map((item) => item.id),
    title: "Bundle",
    token: "tok_bundle",
  } as unknown as RegisteredShare;

  it("filters visible collection items via semantic <search> input when >= 4 items exist", () => {
    render(
      <VisitorShareBrowser
        activeItemId={null}
        allowDownload
        allowPreview
        collectionTitle="Bundle"
        folderId={null}
        goUp={vi.fn()}
        locale="en"
        locked={false}
        onDownloadItem={vi.fn()}
        onOpenFolder={vi.fn()}
        onPreviewItem={vi.fn()}
        onUnlock={vi.fn()}
        palette={palettes.light}
        registeredShare={sampleRegisteredShare}
        sourceItems={items}
        totalItems={items.length}
        visibleItems={items}
        visibleListRef={{ current: null }}
      />,
    );

    const searchInput = screen.getByPlaceholderText(
      "share.filterPlaceholder",
    );
    expect(searchInput.closest("search")).not.toBeNull();

    fireEvent.change(searchInput, { target: { value: "Gamma" } });
    expect(screen.getByText("Gamma.ts")).toBeInTheDocument();
    expect(screen.queryByText("Alpha.docx")).not.toBeInTheDocument();
  });
});

describe("ShareAnalyticsPanel dashboard", () => {
  it("renders conversion funnel, quota meters, identity breakdown, 7-day trend, and blocked attempts", async () => {
    const analyticsPayload: ShareAnalyticsResponse = {
      dailyActivity: [
        { date: "2026-12-18", downloads: 0, previews: 1, views: 2 },
        { date: "2026-12-19", downloads: 1, previews: 2, views: 4 },
        { date: "2026-12-20", downloads: 0, previews: 0, views: 1 },
        { date: "2026-12-21", downloads: 2, previews: 3, views: 5 },
        { date: "2026-12-22", downloads: 1, previews: 1, views: 3 },
        { date: "2026-12-23", downloads: 2, previews: 4, views: 6 },
        { date: "2026-12-24", downloads: 3, previews: 2, views: 4 },
      ],
      funnel: {
        conversionRatePercent: 36,
        downloads: 9,
        previews: 13,
        sessionsCreated: 11,
        views: 25,
      },
      generatedAt: "2026-12-24T01:00:00.000Z",
      identityBreakdown: {
        anonymous: 1,
        email: 2,
        ica: 3,
        passcode: 5,
      },
      protections: {
        allowedDomains: [],
        hasSpeedLimit: true,
        requiresAuthenticatedAccount: false,
        requiresEmailVerification: false,
        requiresPasscode: true,
        waitSeconds: 10,
      },
      quotas: {
        maxDownloads: 20,
        maxViews: 100,
        remainingDownloads: 11,
        remainingViews: 75,
        usedDownloads: 9,
        usedViews: 25,
      },
      security: {
        codeFailedCount: 2,
        deniedCount: 1,
        rateLimitedCount: 0,
        riskLevel: "attention",
      },
      token: "tok_analytics",
    };
    fetchAnalyticsMock.mockResolvedValue(analyticsPayload);

    const shareSummary = {
      allowDownload: true,
      allowPreview: true,
      allowedItemIds: ["a"],
      createdAt: "2026-12-18T00:00:00.000Z",
      downloadCount: 9,
      dynamicRootId: null,
      expiresDays: 7,
      mode: "single-file",
      owner: "Mina",
      policy: {
        allowedDomain: "",
        downloadLimit: "",
        expiresUnit: "days",
        expiresValue: 7,
        maxDownloads: 20,
        maxViews: 100,
        requirePasscode: true,
        speedUnit: "KB/s",
        speedValue: 512,
        waitUnit: "seconds",
        waitValue: 10,
      },
      remark: "",
      riskLevel: "attention",
      rootItemIds: ["a"],
      title: "Architecture Spec.docx",
      token: "tok_analytics",
      visitCount: 25,
    } as unknown as RegisteredShare;

    render(
      <ShareAnalyticsPanel
        palette={palettes.light}
        share={shareSummary}
      />,
    );

    await waitFor(() => {
      expect(fetchAnalyticsMock).toHaveBeenCalledWith("tok_analytics");
    });

    expect(await screen.findByText("36%")).toBeInTheDocument();
    expect(screen.getByText("25 / 100")).toBeInTheDocument();
    expect(screen.getByText("9 / 20")).toBeInTheDocument();
    expect(
      screen.getByText("share.analyticsBlockedEvents(count=3)"),
    ).toBeInTheDocument();
  });
});
