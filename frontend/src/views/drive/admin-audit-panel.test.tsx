import type {
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
} from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_ADMIN_AUDIT_FILTERS } from "@/features/admin/admin-scope";
import { palettes } from "@/features/file/model";
import type {
  AdminAuditEventsResponse,
  AdminAuditFilters,
} from "@/lib/drive-api";
import { AdminAuditPanel } from "./admin-audit-panel";

const i18nMock = vi.hoisted(() => ({ timeZone: "UTC" }));

vi.mock("@/i18n/react", () => ({
  useLocale: () => "en",
  useTimeZone: () => i18nMock.timeZone,
  useTranslations: () => (
    key: string,
    values?: Record<string, string | number>,
  ) =>
    Object.entries(values ?? {}).reduce(
      (message, [name, value]) => `${message}:${name}=${value}`,
      key,
    ),
}));

vi.mock("@/components/common/ui/loading-state", () => ({
  LdrsLoadingState: ({ label }: { label: string }) => <div>{label}</div>,
}));

vi.mock("@/components/ui/app-input", () => ({
  AppInput: ({ palette: _palette, ...props }: InputHTMLAttributes<HTMLInputElement> & { palette: unknown }) => (
    <input {...props} />
  ),
}));

vi.mock("@/components/ui/app-select", () => ({
  AppSelect: ({ options, palette: _palette, ...props }: SelectHTMLAttributes<HTMLSelectElement> & {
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

vi.mock("@/components/ui/app-icon", () => ({
  LocalIcon: () => null,
}));

vi.mock("@/components/ui/status-pill", () => ({
  StatusPill: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));

vi.mock("@/components/ui/tool-button", () => ({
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

vi.mock("@/components/ui/app-pagination", () => ({
  AppPagination: () => null,
}));

vi.mock("@/components/ui/app-dialog-shell", () => ({
  AppDialogBody: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  AppDialogFooter: ({ children }: { children: ReactNode }) => <footer>{children}</footer>,
  AppDialogHeader: ({ children }: { children: ReactNode }) => <header>{children}</header>,
  AppDialogHeaderBadge: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  AppDialogShell: ({
    children,
    open,
  }: {
    children: ReactNode;
    open: boolean;
  }) => (open ? <div role="dialog">{children}</div> : null),
  AppDialogTitle: ({
    children,
    id,
  }: {
    children: ReactNode;
    id?: string;
  }) => <h2 id={id}>{children}</h2>,
}));

const data: AdminAuditEventsResponse = {
  facets: {
    actions: ["file.moved", "share.viewed"],
    actors: ["account", "system"],
  },
  generatedAt: "2026-08-12T04:00:00.000Z",
  items: [
    {
      action: "file.moved",
      actor: "account",
      actorDisplayName: "Mina",
      actorEmail: "mina@example.com",
      actorUserId: "user-1",
      createdAt: "2026-08-12T03:00:00.000Z",
      id: "event-1",
      ipAddress: "203.0.113.8",
      metadata: {},
      nodeId: "node-1",
      resourceType: "file",
      result: "success",
      shareToken: null,
      target: "Quarterly report.pdf",
      workspaceId: "workspace-1",
    },
  ],
  limit: 50,
  offset: 0,
  scope: { kind: "all" },
  summary: { failed: 0, success: 1 },
  total: 1,
};

afterEach(() => {
  cleanup();
  i18nMock.timeZone = "UTC";
  vi.useRealTimers();
});

function renderPanel(
  filters: AdminAuditFilters = DEFAULT_ADMIN_AUDIT_FILTERS,
  onFiltersChange = vi.fn(),
  panelData: AdminAuditEventsResponse = data,
  onRefresh = vi.fn(),
) {
  render(
    <AdminAuditPanel
      data={panelData}
      filters={filters}
      onFiltersChange={onFiltersChange}
      onRefresh={onRefresh}
      palette={palettes.light}
      scope={{ kind: "all" }}
    />,
  );
  return onFiltersChange;
}

describe("AdminAuditPanel server-driven filtering", () => {
  it("clears unmatched filters from the empty state and keeps the page size", () => {
    const onFiltersChange = renderPanel(
      { ...DEFAULT_ADMIN_AUDIT_FILTERS, limit: 100, query: "missing" },
      vi.fn(),
      { ...data, items: [], total: 0 },
    );
    const emptyState = screen.getByText("audit.noMatchesTitle").closest(".drive-module-empty");

    fireEvent.click(within(emptyState as HTMLElement).getByRole("button", { name: "audit.resetFilters" }));

    expect(onFiltersChange).toHaveBeenCalledWith({ ...DEFAULT_ADMIN_AUDIT_FILTERS, limit: 100 });
  });

  it("returns an empty page to the first page without changing the filters", () => {
    const filters = { ...DEFAULT_ADMIN_AUDIT_FILTERS, actor: "system" as const, offset: 150 };
    const onFiltersChange = renderPanel(filters, vi.fn(), { ...data, items: [], offset: 150, total: 120 });

    fireEvent.click(screen.getByRole("button", { name: "pagination.first" }));

    expect(onFiltersChange).toHaveBeenCalledWith({ ...filters, offset: 0 });
  });

  it("refreshes genuinely empty audit history without resetting filters", () => {
    const onRefresh = vi.fn();
    const onFiltersChange = renderPanel(DEFAULT_ADMIN_AUDIT_FILTERS, vi.fn(), { ...data, items: [], total: 0 }, onRefresh);
    const emptyState = screen.getByText("audit.emptyTitle").closest(".drive-module-empty");

    fireEvent.click(within(emptyState as HTMLElement).getByRole("button", { name: "actions.refresh" }));

    expect(onRefresh).toHaveBeenCalledOnce();
    expect(onFiltersChange).not.toHaveBeenCalled();
  });

  it("uses server facets and resets offset when a select filter changes", () => {
    const onFiltersChange = renderPanel(
      { ...DEFAULT_ADMIN_AUDIT_FILTERS, offset: 150 },
      vi.fn(),
    );
    const actorSelect = screen.getByRole("combobox", { name: "audit.actor" });

    expect(actorSelect).toHaveTextContent("audit.actors.system");
    fireEvent.change(actorSelect, { target: { value: "system" } });

    expect(onFiltersChange).toHaveBeenLastCalledWith({
      ...DEFAULT_ADMIN_AUDIT_FILTERS,
      actor: "system",
      offset: 0,
    });
  });

  it("debounces keyword and IP changes together for 300ms", () => {
    vi.useFakeTimers();
    const onFiltersChange = renderPanel(
      { ...DEFAULT_ADMIN_AUDIT_FILTERS, offset: 100 },
      vi.fn(),
    );

    fireEvent.change(screen.getByRole("textbox", { name: "audit.keyword" }), {
      target: { value: "quarterly" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "audit.ipAddress" }), {
      target: { value: "203.0.113" },
    });
    act(() => vi.advanceTimersByTime(299));
    expect(onFiltersChange).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(1));
    expect(onFiltersChange).toHaveBeenCalledOnce();
    expect(onFiltersChange).toHaveBeenCalledWith({
      ...DEFAULT_ADMIN_AUDIT_FILTERS,
      ipAddress: "203.0.113",
      offset: 0,
      query: "quarterly",
    });
  });

  it("renders server items even when the controlled query does not match locally", () => {
    renderPanel({
      ...DEFAULT_ADMIN_AUDIT_FILTERS,
      query: "does-not-match-mina",
    });

    expect(screen.getByText("Mina")).toBeInTheDocument();
    expect(screen.getAllByText("Quarterly report.pdf").length).toBeGreaterThan(0);
  });

  it("uses the configured display time zone for date filter boundaries", () => {
    i18nMock.timeZone = "Asia/Singapore";
    const onFiltersChange = renderPanel({
      ...DEFAULT_ADMIN_AUDIT_FILTERS,
      createdFrom: "2026-08-12T03:00:00.000Z",
    });
    const input = screen.getByLabelText("audit.createdFrom");

    expect(input).toHaveValue("2026-08-12T11:00");
    fireEvent.change(input, { target: { value: "2026-08-12T11:30" } });

    expect(onFiltersChange).toHaveBeenLastCalledWith({
      ...DEFAULT_ADMIN_AUDIT_FILTERS,
      createdFrom: "2026-08-12T03:30:00.000Z",
      offset: 0,
    });
  });

  it("does not render share tokens or node identifiers in audit rows", () => {
    const secret = "share-secret-token";
    renderPanel(DEFAULT_ADMIN_AUDIT_FILTERS, vi.fn(), {
      ...data,
      facets: {
        actions: ["future.legitimate_historical_event"],
        actors: ["account"],
      },
      items: [
        {
          ...data.items[0],
          action: "future.legitimate_historical_event",
          actorDisplayName: "Smoke Admin",
          actorEmail: "admin@example.com",
          metadata: { filename: secret, identityType: "ica" },
          nodeId: "node-secret-id",
          resourceType: "file",
          shareToken: secret,
          target: secret,
        },
      ],
    });

    expect(
      screen.getAllByText("future.legitimate_historical_event").length,
    ).toBeGreaterThan(0);
    expect(document.body.innerHTML).not.toContain(secret);
    expect(document.body.innerHTML).not.toContain("node-secret-id");
  });

  it("marks high-risk events and filters by riskLevel", () => {
    const onFiltersChange = renderPanel(
      { ...DEFAULT_ADMIN_AUDIT_FILTERS, offset: 50 },
      vi.fn(),
      {
        ...data,
        items: [
          {
            ...data.items[0],
            action: "system.auth_policy_updated",
            id: "risk-1",
            resourceType: "system",
            riskLevel: "high",
          },
        ],
      },
    );

    expect(screen.getByText("audit.highRisk")).toBeInTheDocument();
    expect(
      screen.getByText("audit.highRiskRecordsValue:count=1"),
    ).toBeInTheDocument();

    fireEvent.change(
      screen.getByRole("combobox", { name: "audit.riskLevel" }),
      { target: { value: "high" } },
    );
    expect(onFiltersChange).toHaveBeenLastCalledWith({
      ...DEFAULT_ADMIN_AUDIT_FILTERS,
      offset: 0,
      riskLevel: "high",
    });
  });

  it("opens single-event detail dialog with masked share reference and UA summary", () => {
    const rawSecret = "shr_sensitive_token_9988";
    renderPanel(DEFAULT_ADMIN_AUDIT_FILTERS, vi.fn(), {
      ...data,
      items: [
        {
          ...data.items[0],
          action: "share.access_code_failed",
          actor: "visitor",
          actorDisplayName: null,
          actorEmail: "guest@example.com",
          id: "detail-1",
          ipAddress: "198.51.100.22",
          metadata: {
            reason: "invalid_verification_code",
            userAgent:
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/134.0.0.0",
          },
          resourceType: "share",
          result: "failed",
          riskLevel: "high",
          shareToken: rawSecret,
          target: rawSecret,
        },
      ],
    });

    fireEvent.click(
      screen.getByRole("button", {
        name: "audit.viewRowDetails:action=share.access_code_failed",
      }),
    );

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("detail-1")).toBeInTheDocument();
    expect(
      within(dialog).getAllByText(/invalid_verification_code/).length,
    ).toBeGreaterThan(0);
    expect(within(dialog).getByText(/Chrome \/ Windows/)).toBeInTheDocument();
    expect(within(dialog).getByText("shr_••••9988")).toBeInTheDocument();
    expect(dialog.innerHTML).not.toContain(rawSecret);
  });

  it("invokes onExport for CSV and JSON buttons", async () => {
    const onExport = vi.fn();
    render(
      <AdminAuditPanel
        data={data}
        filters={DEFAULT_ADMIN_AUDIT_FILTERS}
        onExport={onExport}
        onFiltersChange={vi.fn()}
        onRefresh={vi.fn()}
        palette={palettes.light}
        scope={{ kind: "all" }}
      />,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "audit.exportCsv" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "audit.exportJson" }));
    });

    expect(onExport).toHaveBeenNthCalledWith(1, "csv");
    expect(onExport).toHaveBeenNthCalledWith(2, "json");
  });
});
