import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { palettes } from "@/features/file/model";
import type { RegisteredShare } from "@/features/share/registry";
import {
  filterLinksByCriteria,
  LinksModule,
  type LinksModuleProps,
} from "./drive-modules";

vi.mock("@/components/ui/motion", () => ({
  MotionList: ({
    children,
    className,
    ...rest
  }: {
    children: ReactNode;
    className?: string;
    role?: string;
  }) => <div className={className} {...rest}>{children}</div>,
}));

vi.mock("@/components/ui/share-details-panel", () => ({
  ShareDetailsPanel: ({
    refreshKey = 0,
    token,
  }: {
    refreshKey?: number;
    token: string;
  }) => (
    <div data-refresh-key={String(refreshKey)} data-testid="share-details-panel">
      {token}
    </div>
  ),
}));

vi.mock("@/i18n/react", () => ({
  useLocale: () => "en-US",
  useTimeZone: () => "UTC",
  useTranslations: () => (
    key: string,
    values?: Record<string, string | number>,
  ) => values?.count === undefined ? key : `${key}:${values.count}`,
}));

vi.mock("@/components/ui/confirmation-dialog", () => ({
  ConfirmationDialog: ({
    confirmLabel,
    description,
    onClose,
    onConfirm,
    open,
    supportingContent,
    title,
  }: {
    confirmLabel: string;
    description: string;
    onClose: () => void;
    onConfirm: () => void;
    open: boolean;
    supportingContent?: ReactNode;
    title: string;
  }) =>
    open ? (
      <div aria-label={title} role="dialog">
        <p>{description}</p>
        {supportingContent}
        <button onClick={onClose} type="button">
          actions.cancel
        </button>
        <button onClick={onConfirm} type="button">
          {confirmLabel}
        </button>
      </div>
    ) : null,
}));

vi.mock("./drive-primitives", () => ({
  ItemIcon: () => null,
  LocalIcon: () => null,
  StatusPill: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  ToolButton: ({
    children,
    disabled,
    label,
    onClick,
  }: {
    children: ReactNode;
    disabled?: boolean;
    label: string;
    onClick: () => void;
  }) => (
    <button aria-label={label} disabled={disabled} onClick={onClick} type="button">
      {children}
    </button>
  ),
}));

const policy = {
  waitValue: 0,
  waitUnit: "seconds" as const,
  speedValue: 0,
  speedUnit: "KB/s" as const,
  expiresValue: 7,
  expiresUnit: "days" as const,
  downloadLimit: "",
  allowedDomain: "",
};

function createShare(
  token: string,
  input: Partial<RegisteredShare> = {},
): RegisteredShare {
  return {
    allowDownload: true,
    allowPreview: true,
    allowedItemIds: [],
    createdAt: "2026-07-25T00:00:00.000Z",
    dynamicRootId: null,
    expiresDays: 7,
    mode: "single-file",
    owner: "Mina",
    policy,
    remark: "",
    rootItemIds: [],
    title: token,
    token,
    ...input,
  };
}

function createProps(links: RegisteredShare[]): LinksModuleProps {
  return {
    error: null,
    links,
    onCloseLink: vi.fn(),
    onCopyLink: vi.fn(),
    palette: palettes.light,
    sourceItems: [],
  };
}

afterEach(() => {
  cleanup();
});

describe("LinksModule focused share", () => {
  it("clears a focused token when its link disappears", async () => {
    const focusedShare = createShare("share-a");
    const riskShare = createShare("share-risk", {
      riskLevel: "high",
      title: "Risk share",
    });
    const { rerender } = render(
      <LinksModule {...createProps([focusedShare, riskShare])} />,
    );

    fireEvent.click(
      screen.getAllByRole("button", { name: "links.viewDetails" })[0],
    );
    expect(screen.getByTestId("share-details-panel")).toHaveTextContent(
      focusedShare.token,
    );

    rerender(<LinksModule {...createProps([riskShare])} />);

    await waitFor(() => {
      expect(screen.queryByTestId("share-details-panel")).not.toBeInTheDocument();
      expect(screen.getByText("links.riskSignal")).toBeInTheDocument();
    });

    rerender(<LinksModule {...createProps([focusedShare, riskShare])} />);
    expect(screen.queryByTestId("share-details-panel")).not.toBeInTheDocument();
  });

  it("reports download permissions honestly, counts active expiring-soon links, and confirms before closing", () => {
    const nowIso = new Date().toISOString();
    const activeDownloadShare = createShare("share-download", {
      allowDownload: true,
      createdAt: nowIso,
      expiresDays: 5,
      status: "active",
      title: "Budget.xlsx",
    });
    const previewOnlyShare = createShare("share-preview", {
      allowDownload: false,
      createdAt: nowIso,
      expiresDays: 30,
      status: "active",
      title: "Draft.pdf",
    });
    const expiredShare = createShare("share-expired", {
      allowDownload: false,
      expiresDays: 3,
      status: "expired",
      title: "Old.zip",
    });
    const props = createProps([activeDownloadShare, previewOnlyShare, expiredShare]);

    render(<LinksModule {...props} />);

    expect(screen.getByRole("table", { name: "links.title" })).toBeInTheDocument();
    expect(screen.getByText("links.allowDownload")).toBeInTheDocument();
    expect(screen.getAllByText("links.previewOnly")).toHaveLength(2);
    expect(screen.queryByText("links.anyone")).not.toBeInTheDocument();
    expect(screen.queryByText("links.teamOnly")).not.toBeInTheDocument();

    const summaryItems = screen.getAllByRole("listitem");
    expect(summaryItems[4]).toHaveTextContent("1");
    expect(summaryItems[4]).toHaveTextContent("links.expiringSoon");

    const closeButtons = screen.getAllByRole("button", { name: "links.closeLink" });
    expect(closeButtons[0]).not.toBeDisabled();
    expect(closeButtons[2]).toBeDisabled();

    fireEvent.click(closeButtons[0]);
    expect(props.onCloseLink).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog", { name: "links.closeConfirmTitle" });
    expect(dialog).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: "links.closeLink" }).at(-1)!);
    expect(props.onCloseLink).toHaveBeenCalledWith("share-download");
  });

  it("filters by status and creator, batch revokes selected links, and renews links", () => {
    const nowIso = new Date().toISOString();
    const linkA = createShare("share-1", {
      createdAt: nowIso,
      expiresDays: 3,
      owner: "Mina",
      status: "active",
      title: "SpecA.pdf",
    });
    const linkB = createShare("share-2", {
      createdAt: nowIso,
      expiresDays: 20,
      owner: "Alex",
      status: "active",
      title: "SpecB.pdf",
    });
    const linkExpired = createShare("share-3", {
      expiresDays: 2,
      owner: "Alex",
      status: "expired",
      title: "Expired.pdf",
    });
    const onBatchCloseLinks = vi.fn();
    const onRenewLink = vi.fn();

    render(
      <LinksModule
        {...createProps([linkA, linkB, linkExpired])}
        isAdmin
        maxExpiresDays={30}
        onBatchCloseLinks={onBatchCloseLinks}
        onRenewLink={onRenewLink}
      />,
    );

    expect(screen.getByText("links.adminScope")).toBeInTheDocument();
    expect(screen.getByText("links.expiringBanner:1")).toBeInTheDocument();

    // Filter by creator = Alex
    fireEvent.change(screen.getByLabelText("links.creator"), {
      target: { value: "Alex" },
    });
    expect(screen.queryByText("SpecA.pdf")).not.toBeInTheDocument();
    expect(screen.getByText("SpecB.pdf")).toBeInTheDocument();
    expect(screen.getByText("Expired.pdf")).toBeInTheDocument();

    // Reset filter and select all active links for batch revoke
    fireEvent.click(screen.getByRole("button", { name: "links.filterReset" }));
    fireEvent.click(screen.getByLabelText("links.selectAll"));
    fireEvent.click(screen.getByRole("button", { name: "links.batchClose" }));

    const batchDialog = screen.getByRole("dialog", {
      name: "links.batchCloseConfirmTitle",
    });
    expect(batchDialog).toBeInTheDocument();
    fireEvent.click(
      screen.getAllByRole("button", { name: "links.batchClose" }).at(-1)!,
    );
    expect(onBatchCloseLinks).toHaveBeenCalledWith(["share-1", "share-2"]);

    // Renew the expired link for +30 days
    const renewButtons = screen.getAllByRole("button", { name: "links.renew" });
    fireEvent.click(renewButtons[2]);
    const renewDialog = screen.getByRole("dialog", {
      name: "links.renewTitle",
    });
    expect(renewDialog).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "links.renewPresetDays:30" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "links.renewConfirm" }),
    );
    expect(onRenewLink).toHaveBeenCalledWith("share-3", 30);
  });

  it("shows revoked links under the revoked filter, filters by creatorName, retains failed batch tokens, and refreshes details after async renew", async () => {
    const nowIso = new Date().toISOString();
    const activeByCreator = createShare("share-creator", {
      createdAt: nowIso,
      creatorName: "Alex Collaborator",
      expiresDays: 10,
      owner: "Mina",
      status: "active",
      title: "SharedDoc.pdf",
    });
    const activeSecond = createShare("share-second", {
      createdAt: nowIso,
      creatorName: "Mina",
      expiresDays: 10,
      owner: "Mina",
      status: "active",
      title: "SecondDoc.pdf",
    });
    const revokedLink = createShare("share-revoked", {
      creatorName: "Alex Collaborator",
      owner: "Mina",
      revokedAt: nowIso,
      status: "revoked",
      title: "ClosedDoc.pdf",
    });

    let resolveRenew!: (value: boolean) => void;
    const onRenewLink = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          resolveRenew = resolve;
        }),
    );
    const onBatchCloseLinks = vi.fn(() => Promise.resolve(["share-second"]));

    render(
      <LinksModule
        {...createProps([activeByCreator, activeSecond, revokedLink])}
        onBatchCloseLinks={onBatchCloseLinks}
        onRenewLink={onRenewLink}
      />,
    );

    // Filter by status = revoked shows the revoked row
    fireEvent.change(screen.getByLabelText("links.filterStatus"), {
      target: { value: "revoked" },
    });
    expect(screen.getByText("ClosedDoc.pdf")).toBeInTheDocument();
    expect(screen.queryByText("SharedDoc.pdf")).not.toBeInTheDocument();

    // Filter by creatorName ("Alex Collaborator") rather than file owner ("Mina")
    fireEvent.click(screen.getByRole("button", { name: "links.filterReset" }));
    fireEvent.change(screen.getByLabelText("links.creator"), {
      target: { value: "Alex Collaborator" },
    });
    expect(screen.getByText("SharedDoc.pdf")).toBeInTheDocument();
    expect(screen.getByText("ClosedDoc.pdf")).toBeInTheDocument();
    expect(screen.queryByText("SecondDoc.pdf")).not.toBeInTheDocument();

    // Batch close retains failed token in selection
    fireEvent.click(screen.getByRole("button", { name: "links.filterReset" }));
    fireEvent.click(screen.getByLabelText("links.selectAll"));
    fireEvent.click(screen.getByRole("button", { name: "links.batchClose" }));
    fireEvent.click(
      screen.getAllByRole("button", { name: "links.batchClose" }).at(-1)!,
    );

    await waitFor(() => {
      expect(onBatchCloseLinks).toHaveBeenCalledWith([
        "share-creator",
        "share-second",
      ]);
      expect(screen.getByText("links.selectedCount:1")).toBeInTheDocument();
    });

    // Open details panel, trigger async renew, verify refreshKey bumps only AFTER promise resolves
    fireEvent.click(
      screen.getAllByRole("button", { name: "links.viewDetails" })[0],
    );
    expect(screen.getByTestId("share-details-panel")).toHaveAttribute(
      "data-refresh-key",
      "1",
    );

    fireEvent.click(screen.getAllByRole("button", { name: "links.renew" })[0]);
    fireEvent.click(
      screen.getByRole("button", { name: "links.renewConfirm" }),
    );
    expect(screen.getByTestId("share-details-panel")).toHaveAttribute(
      "data-refresh-key",
      "1",
    );

    resolveRenew(true);
    await waitFor(() => {
      expect(screen.getByTestId("share-details-panel")).toHaveAttribute(
        "data-refresh-key",
        "2",
      );
    });
  });

  it("evaluates 'today' time filter by calendar day in the active timeZone rather than rolling 24 hours", () => {
    // 2026-08-10T02:00:00Z is 2026-08-10 10:00 in Asia/Shanghai
    const nowMs = Date.parse("2026-08-10T02:00:00.000Z");
    // 2026-08-09T17:00:00Z (9h ago): in UTC it is Aug 9 (yesterday), in Asia/Shanghai it is Aug 10 01:00 (today!)
    const crossMidnightLink = createShare("share-cross", {
      createdAt: "2026-08-09T17:00:00.000Z",
      status: "active",
    });

    const inUtc = filterLinksByCriteria(
      [crossMidnightLink],
      {
        creatorFilter: "all",
        expiringTokenSet: new Set(),
        statusFilter: "all",
        timeFilter: "today",
        timeZone: "UTC",
      },
      nowMs,
    );
    expect(inUtc).toHaveLength(0);

    const inShanghai = filterLinksByCriteria(
      [crossMidnightLink],
      {
        creatorFilter: "all",
        expiringTokenSet: new Set(),
        statusFilter: "all",
        timeFilter: "today",
        timeZone: "Asia/Shanghai",
      },
      nowMs,
    );
    expect(inShanghai).toHaveLength(1);
  });

  it("preserves newly checked selections added while an async batch close request is in flight", async () => {
    const nowIso = new Date().toISOString();
    const linkA = createShare("share-a", {
      createdAt: nowIso,
      status: "active",
      title: "Alpha.pdf",
    });
    const linkB = createShare("share-b", {
      createdAt: nowIso,
      status: "active",
      title: "Beta.pdf",
    });

    let resolveBatch!: (failed: string[]) => void;
    const onBatchCloseLinks = vi.fn(
      () =>
        new Promise<string[]>((resolve) => {
          resolveBatch = resolve;
        }),
    );

    render(
      <LinksModule
        {...createProps([linkA, linkB])}
        onBatchCloseLinks={onBatchCloseLinks}
      />,
    );

    const checkboxes = screen.getAllByRole("checkbox");
    // checkboxes[0] is selectAll, checkboxes[1] is linkA, checkboxes[2] is linkB
    fireEvent.click(checkboxes[1]);
    fireEvent.click(screen.getByRole("button", { name: "links.batchClose" }));
    fireEvent.click(
      screen.getAllByRole("button", { name: "links.batchClose" }).at(-1)!,
    );
    expect(onBatchCloseLinks).toHaveBeenCalledWith(["share-a"]);

    // User selects linkB while batch close for linkA is still pending
    fireEvent.click(checkboxes[2]);
    expect(screen.getByText("links.selectedCount:2")).toBeInTheDocument();

    resolveBatch([]);
    await waitFor(() => {
      expect(screen.getByText("links.selectedCount:1")).toBeInTheDocument();
    });
    expect(checkboxes[1]).not.toBeChecked();
    expect(checkboxes[2]).toBeChecked();
  });
});
