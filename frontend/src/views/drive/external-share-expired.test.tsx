import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DriveApiError, type PublicSiteSettings } from "@/lib/drive-api";
import { ExternalShareStandalone } from "./external-share";

const { fetchRegisteredShareMock, pushMock, requestDriveApiMock } = vi.hoisted(
  () => ({
    fetchRegisteredShareMock: vi.fn(),
    pushMock: vi.fn(),
    requestDriveApiMock: vi.fn(),
  }),
);

vi.mock("@/compat/navigation", () => ({
  useRouter: () => ({
    push: pushMock,
    replace: vi.fn(),
  }),
}));

vi.mock("@/i18n/react", () => ({
  useLocale: () => "en-US",
  useTimeZone: () => "UTC",
  useTranslations: (namespace?: string) => (key: string) =>
    namespace ? `${namespace}.${key}` : key,
}));

vi.mock("@/features/share/registry", async () => {
  const actual = await vi.importActual<
    typeof import("@/features/share/registry")
  >("@/features/share/registry");
  return {
    ...actual,
    fetchRegisteredShare: fetchRegisteredShareMock,
  };
});

vi.mock("@/lib/drive-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/drive-api")>(
    "@/lib/drive-api",
  );
  return {
    ...actual,
    requestDriveApi: requestDriveApiMock,
  };
});

const siteSettings: PublicSiteSettings = {
  authLogoDataUrl: null,
  siteName: "ICEDR",
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("ExternalShareStandalone expired & revoked states", () => {
  it("renders a dedicated expired page without retry CTA or file list when SHARE_EXPIRED is returned", async () => {
    fetchRegisteredShareMock.mockRejectedValueOnce(
      new DriveApiError("Share link has expired", 410, "SHARE_EXPIRED"),
    );

    render(
      <ExternalShareStandalone
        locale="en"
        setThemeMode={vi.fn()}
        siteSettings={siteSettings}
        themeMode="light"
        token="s_expired_token"
      />,
    );

    expect(
      await screen.findByRole("heading", { name: "share.expiredTitle" }),
    ).toBeInTheDocument();
    expect(screen.getByText("share.expiredDescription")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "notFound.reload" }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "notFound.openHome" }));
    expect(pushMock).toHaveBeenCalledWith("/");
  });

  it("renders a dedicated revoked page without retry CTA when SHARE_REVOKED is returned", async () => {
    fetchRegisteredShareMock.mockRejectedValueOnce(
      new DriveApiError("Share link has been revoked", 410, "SHARE_REVOKED"),
    );

    render(
      <ExternalShareStandalone
        locale="en"
        setThemeMode={vi.fn()}
        siteSettings={siteSettings}
        themeMode="light"
        token="s_revoked_token"
      />,
    );

    expect(
      await screen.findByRole("heading", { name: "errors.shareRevoked" }),
    ).toBeInTheDocument();
    expect(screen.getByText("share.revokedDescription")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "notFound.reload" }),
    ).not.toBeInTheDocument();
  });

  it("chunks batchRevokeRegisteredShares payloads into batches of <= 100 tokens", async () => {
    const { batchRevokeRegisteredShares } = await vi.importActual<
      typeof import("@/features/share/registry")
    >("@/features/share/registry");

    const tokens = Array.from({ length: 205 }, (_, i) => `s_tok_${i}`);
    requestDriveApiMock.mockImplementation(
      (_path: string, init?: RequestInit) => {
        const parsed = JSON.parse(String(init?.body ?? "{}")) as {
          tokens: string[];
        };
        const failed = parsed.tokens.filter((item) => item === "s_tok_204");
        const ok = parsed.tokens.filter((item) => item !== "s_tok_204");
        return Promise.resolve({
          failed,
          failedCount: failed.length,
          revoked: ok.map((token) => ({
            allowDownload: true,
            allowPreview: true,
            allowedItemIds: [],
            createdAt: "2026-07-01T00:00:00.000Z",
            dynamicRootId: null,
            expiresDays: 7,
            mode: "single-file",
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
            revokedAt: "2026-07-02T00:00:00.000Z",
            rootItemIds: [],
            title: token,
            token,
            url: `http://localhost:13000/share/s/${token}`,
          })),
          revokedCount: ok.length,
        });
      },
    );

    const result = await batchRevokeRegisteredShares(tokens);
    expect(requestDriveApiMock).toHaveBeenCalledTimes(3);
    expect(result.revokedCount).toBe(204);
    expect(result.failedCount).toBe(1);
    expect(result.failed).toEqual(["s_tok_204"]);
  });

  it("preserves prior batch revocation results and marks failed and remaining chunks for retry", async () => {
    const { batchRevokeRegisteredShares } = await vi.importActual<
      typeof import("@/features/share/registry")
    >("@/features/share/registry");

    const tokens = Array.from({ length: 205 }, (_, i) => `s_tok_${i}`);
    let callCount = 0;
    requestDriveApiMock.mockImplementation(
      (_path: string, init?: RequestInit) => {
        callCount += 1;
        if (callCount === 2) {
          return Promise.reject(new Error("second chunk failed"));
        }
        const parsed = JSON.parse(String(init?.body ?? "{}")) as {
          tokens: string[];
        };
        return Promise.resolve({
          failed: [],
          failedCount: 0,
          revoked: parsed.tokens.map((token) => ({
            allowDownload: true,
            allowPreview: true,
            allowedItemIds: [],
            createdAt: "2026-07-01T00:00:00.000Z",
            dynamicRootId: null,
            expiresDays: 7,
            mode: "single-file",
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
            revokedAt: "2026-07-02T00:00:00.000Z",
            rootItemIds: [],
            title: token,
            token,
            url: `http://localhost:13000/share/s/${token}`,
          })),
          revokedCount: parsed.tokens.length,
        });
      },
    );

    const result = await batchRevokeRegisteredShares(tokens);
    expect(callCount).toBe(2);
    expect(result.revokedCount).toBe(100);
    expect(result.failedCount).toBe(105);
    expect(result.failed).toEqual(tokens.slice(100));
  });
});
