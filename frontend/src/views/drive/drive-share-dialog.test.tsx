import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { palettes, type DriveItem } from "@/features/file/model";
import { DriveShareDialog } from "./drive-share-dialog";

const pushMock = vi.fn();

vi.mock("@/compat/navigation", () => ({
  useRouter: () => ({ push: pushMock }),
}));

vi.mock("@/i18n/react", () => ({
  useLocale: () => "en_US",
  useTranslations: () => (key: string) => key,
}));

vi.mock("@/components/ui/app-dialog-shell", () => ({
  AppDialogHeaderBadge: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  AppDialogShell: ({ children, className }: { children: ReactNode; className?: string }) => (
    <div className={className} role="dialog">
      {children}
    </div>
  ),
}));

vi.mock("@/features/share/registry", async () => {
  const actual = await vi.importActual<typeof import("@/features/share/registry")>("@/features/share/registry");
  return {
    ...actual,
    createRegisteredShare: vi.fn().mockResolvedValue({
      allowDownload: true,
      allowPreview: true,
      allowedItemIds: ["file-1"],
      createdAt: "2026-07-30T00:00:00.000Z",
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
      rootItemIds: ["file-1"],
      title: "Report.pdf",
      token: "created-share-token",
      url: "https://example.com/share/s/created-share-token",
    }),
  };
});

afterEach(() => {
  cleanup();
  pushMock.mockReset();
});

const item: DriveItem = {
  colorKey: "primary",
  hasContent: true,
  id: "file-1",
  kind: "doc",
  mimeType: "application/pdf",
  modifiedAt: new Date(0).toISOString(),
  name: "Report.pdf",
  owner: "Mina",
  parentId: null,
  shared: false,
  sizeBytes: 1024,
  starred: false,
};

describe("DriveShareDialog created state", () => {
  it("makes copy link the single primary CTA and avoids duplicating open link", async () => {
    render(
      <DriveShareDialog
        currentDirectoryItems={[item]}
        onClose={vi.fn()}
        open
        palette={palettes.light}
        rootTitle="Workspace"
        selectedItems={[item]}
        sourceItems={[item]}
        themeMode="light"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "share.createLink" }));

    await waitFor(() => {
      expect(screen.getAllByText("share.createdTitle").length).toBeGreaterThan(0);
    });

    const copyButtons = screen.getAllByRole("button", { name: "actions.copyLink" });
    const openButtons = screen.getAllByRole("button", { name: "share.openLink" });
    expect(copyButtons).toHaveLength(1);
    expect(copyButtons[0]).toHaveAttribute("data-tone", "primary");
    expect(openButtons).toHaveLength(1);
    expect(openButtons[0]).toHaveAttribute("data-tone", "surface");
  });
});
