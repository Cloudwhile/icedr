import { cleanup, render, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { palettes } from "@/features/file/model";
import { Sidebar, WorkspaceBar, type WorkspaceBarProps } from "./drive-layout";

vi.mock("@/i18n/react", () => ({
  useLocale: () => "en_US",
  useTranslations: () => (key: string) => key,
}));

afterEach(cleanup);

const noop = () => undefined;

function renderWorkspaceBar(overrides: Partial<WorkspaceBarProps> = {}) {
  return render(
    <WorkspaceBar
      activeNav="drive"
      createMenuItems={[]}
      filtersActive={false}
      folderPath={[]}
      hasActionTarget={false}
      onClearSelection={noop}
      onDownloadSelection={noop}
      onNavigateFolder={noop}
      onNavigateRoot={noop}
      onRefresh={noop}
      onShareSelection={noop}
      onToggleFilters={noop}
      onTriggerUpload={noop}
      palette={palettes.light}
      refreshing={false}
      rootLabel="Drive"
      selectionCount={0}
      selectionMenuItems={[]}
      setViewMode={noop}
      sortMenuItems={[]}
      viewMode="grid"
      {...overrides}
    />,
  );
}

describe("WorkspaceBar", () => {
  it("distinguishes the page heading from the workspace path", () => {
    const { getAllByRole, getByRole, rerender } = renderWorkspaceBar();
    expect(getByRole("heading", { level: 1, name: "nav.drive" })).toBeVisible();
    expect(getAllByRole("navigation", { name: "app.directoryStructure" })[0]).toHaveTextContent("Drive");
    rerender(<div />);
    const nested = renderWorkspaceBar({ folderPath: [{ id: "folder", name: "Project", kind: "folder", parentId: null, owner: "Mina", modifiedAt: null, sizeBytes: 0, shared: false, starred: false, colorKey: "primary" }] });
    expect(nested.getByRole("heading", { level: 1, name: "Project" })).toBeVisible();
  });

  it("does not render the three file actions without an action target", () => {
    const { container } = renderWorkspaceBar();

    expect(
      container.querySelector(".drive-toolbar-action-group"),
    ).not.toBeInTheDocument();
  });

  it("keeps the mobile refresh action available and disables it while refreshing", () => {
    const { container } = renderWorkspaceBar({ refreshing: true });
    const mobileToolbar = container.querySelector(
      ".drive-mobile-workspace-tools",
    );

    expect(mobileToolbar).not.toBeNull();
    expect(
      within(mobileToolbar as HTMLElement).getByRole("button", {
        name: "app.refresh",
      }),
    ).toBeDisabled();
  });

  it("exposes aria-expanded on the filter toggle and hides sort/view clutter when collection is empty", () => {
    const { container, rerender } = renderWorkspaceBar({
      collectionEmpty: true,
      filterPanelOpen: false,
    });
    const desktopToolbar = container.querySelector(".drive-workspace-tools-desktop") as HTMLElement;
    expect(within(desktopToolbar).getByRole("button", { name: "app.filter" })).toHaveAttribute("aria-expanded", "false");
    expect(within(desktopToolbar).queryByRole("button", { name: "filters.sort" })).not.toBeInTheDocument();
    expect(container.querySelector(".drive-toolbar-view-group")).not.toBeInTheDocument();

    rerender(
      <WorkspaceBar
        activeNav="drive"
        collectionEmpty={false}
        createMenuItems={[]}
        filterPanelOpen
        filtersActive
        folderPath={[]}
        hasActionTarget={false}
        onClearSelection={noop}
        onDownloadSelection={noop}
        onNavigateFolder={noop}
        onNavigateRoot={noop}
        onRefresh={noop}
        onShareSelection={noop}
        onToggleFilters={noop}
        onTriggerUpload={noop}
        palette={palettes.light}
        refreshing={false}
        rootLabel="Drive"
        selectionCount={0}
        selectionMenuItems={[]}
        setViewMode={noop}
        sortMenuItems={[]}
        viewMode="grid"
      />,
    );
    expect(within(desktopToolbar).getByRole("button", { name: "app.filter" })).toHaveAttribute("aria-expanded", "true");
    expect(within(desktopToolbar).getByRole("button", { name: "filters.sort" })).toBeInTheDocument();
  });

  it("uses restore actions for a selected trash item", () => {
    const { container } = renderWorkspaceBar({
      activeNav: "trash",
      hasActionTarget: true,
      selectionCount: 1,
      selectionMenuItems: [
        { label: "actions.restore", onClick: noop, value: "restore" },
        {
          label: "actions.deletePermanently",
          onClick: noop,
          value: "delete",
        },
      ],
    });
    const desktopActions = container.querySelector(
      ".drive-workspace-tools-desktop .drive-toolbar-action-group",
    );

    expect(desktopActions).not.toBeNull();
    expect(
      within(desktopActions as HTMLElement).getByRole("button", {
        name: "actions.restore",
      }),
    ).toBeInTheDocument();
    expect(
      within(desktopActions as HTMLElement).getByRole("button", {
        name: "actions.deletePermanently",
      }),
    ).toBeInTheDocument();
    expect(
      within(desktopActions as HTMLElement).queryByRole("button", {
        name: "actions.share",
      }),
    ).not.toBeInTheDocument();
  });
});

describe("Sidebar", () => {
  it("renders primary navigation inside a semantic nav landmark", () => {
    const { getByRole } = render(
      <Sidebar
        activeNav="drive"
        closeSidebar={noop}
        currentFolderId={null}
        directoryItems={[]}
        folderPath={[]}
        onNavigateFolder={noop}
        onNavigateRoot={noop}
        onSelectPersonalSpace={noop}
        onSelectWorkspaceSpace={noop}
        palette={palettes.light}
        rootLabel="Workspace"
        setActiveNav={noop}
        sidebarOpen={false}
        spaceScope="workspace"
        storageUsage={null}
        workspaceLabel="Workspace"
      />,
    );

    expect(getByRole("navigation", { name: "app.name" })).toBeInTheDocument();
  });
});
