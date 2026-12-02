import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { expectThemeSurfaces } from "./wcag-contrast";
import { now, reportFileName, budgetFileName, mockDriveApi, seedAuthenticatedDrive, reportFile, budgetFile, archivedFile, folderNode, fileNode, runningTransfer, registeredShare, fulfillJson } from "./helpers/drive-api-fixtures";

test.describe("responsive Drive workspace", () => {
  test("keeps the mobile list compact and exposes single- and multi-selection actions", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockDriveApi(page, {
      activeNodes: [reportFile(), budgetFile(), folderNode("folder-keyboard", "Keyboard Folder", null)],
    });
    await seedAuthenticatedDrive(page);

    await page.goto("/");

    const reportRow = driveItem(page, "file-report");
    await expect(reportRow).toBeVisible();
    await expect(reportRow.getByRole("button", { name: reportFileName, exact: true })).toBeVisible();
    await expect(reportRow.locator(".drive-file-meta-text")).toBeVisible();
    await expect(reportRow.locator(".drive-file-meta-text")).toContainText("Document");
    await expect(reportRow.locator(".drive-file-meta-text")).toContainText("KiB");
    await expectNoHorizontalOverflow(page);

    await reportRow.focus();
    await page.keyboard.press("Space");
    await expect(page.getByRole("checkbox", { name: `Select ${reportFileName}` })).toBeChecked();
    const mobileToolbar = page.locator(".drive-mobile-workspace-tools:visible");
    await expect(mobileToolbar.getByRole("status")).toHaveText("1 selected");
    await expectSelectionActions(mobileToolbar);
    await expectSelectionMoreMenu(page, mobileToolbar);

    await page.getByRole("checkbox", { name: `Select ${budgetFileName}` }).click();
    await expect(mobileToolbar.getByRole("status")).toHaveText("2 selected");
    await expectSelectionActions(mobileToolbar);
    await expectSelectionMoreMenu(page, mobileToolbar);

    await mobileToolbar.getByRole("button", { name: "Clear selection" }).click();
    await expect(mobileToolbar.getByRole("status")).toHaveCount(0);
    await expect(page.getByRole("checkbox", { name: `Select ${reportFileName}` })).not.toBeChecked();
    await expect(page.getByRole("checkbox", { name: `Select ${budgetFileName}` })).not.toBeChecked();

    const folderRow = driveItem(page, "folder-keyboard");
    await folderRow.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator('.drive-empty-state[data-state="folder-empty"]')).toBeVisible();
    await expect(page.locator(".drive-address-bar-compact:visible").getByRole("button", {
      name: "Keyboard Folder",
      exact: true,
    })).toBeVisible();
  });

  test("keeps the compact table and row actions reachable at the 900px boundary", async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 768 });
    await mockDriveApi(page, { activeNodes: [reportFile(), budgetFile()] });
    await seedAuthenticatedDrive(page);
    await page.goto("/");

    const reportRow = driveItem(page, "file-report");
    await expect(reportRow.getByRole("button", { name: reportFileName, exact: true })).toBeVisible();
    await expect(reportRow.locator(".drive-file-meta-text")).toBeVisible();
    await expect(reportRow.getByRole("button", { name: "More", exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test("keeps details visible through desktop-to-tablet resize and restores focus on tablet and mobile", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await mockDriveApi(page, { activeNodes: [reportFile(), budgetFile()] });
    await seedAuthenticatedDrive(page);
    await page.goto("/");

    let reportRow = await openDetails(page, "file-report", reportFileName);
    const details = page.getByRole("region", { name: reportFileName });
    await expect(details).toBeVisible();
    await expect(details.locator(".drive-details-heading")).toBeFocused();

    await page.setViewportSize({ width: 1024, height: 768 });
    await expect(details).toBeVisible();
    await expect(details.locator(".drive-details-heading")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(details).toHaveCount(0);
    await expect(reportRow).toBeFocused();

    await page.setViewportSize({ width: 390, height: 844 });
    reportRow = await openDetails(page, "file-report", reportFileName);
    await expect(page.getByRole("region", { name: reportFileName })).toBeVisible();
    await expect(page.locator(".drive-details-heading")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("region", { name: reportFileName })).toHaveCount(0);
    await expect(reportRow).toBeFocused();
  });

  test("offers creation and upload in empty folders while retaining recovery actions", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    const api = await mockDriveApi(page, { activeNodes: [] });
    await seedAuthenticatedDrive(page);

    await page.goto("/");
    let emptyState = page.locator('.drive-empty-state[data-state="root-empty"]');
    await expect(emptyState).toContainText("This space is empty");
    await expect(emptyState.locator(".drive-empty-state-icon")).toBeVisible();
    await expectEmptyStateActions(emptyState, ["Upload", "New folder"]);

    const spaceIcon = page.locator(".drive-space-trigger-icon");
    await expect(spaceIcon).toHaveCSS("height", "34px");
    await expect(spaceIcon).toHaveCSS("width", "34px");
    await expect(spaceIcon.locator("svg")).toHaveAttribute("height", "17");
    await expect(spaceIcon.locator("svg")).toHaveAttribute("width", "17");

    api.activeNodes = [folderNode("folder-empty", "Empty Folder", null)];
    await page.reload();
    await page.getByRole("button", { name: "Empty Folder", exact: true }).click();
    emptyState = page.locator('.drive-empty-state[data-state="folder-empty"]');
    await expect(emptyState).toContainText("This folder is empty");
    await expect(emptyState.locator(".drive-empty-state-icon")).toBeVisible();
    await expectEmptyStateActions(emptyState, ["Upload", "New folder"]);

    api.activeNodes = [reportFile()];
    api.searchItems = [];
    await page.goto("/");
    await page.getByRole("combobox", { name: "Search files, folders, share links..." }).fill("missing document");
    emptyState = page.locator('.drive-empty-state[data-state="search-empty"]');
    await expect(emptyState).toContainText("No matches");
    await page.keyboard.press("Escape");
    await expectEmptyStateActions(emptyState, ["Clear search", "Refresh"]);
    await emptyState.getByRole("button", { name: "Clear search" }).click();
    await expect(driveItem(page, "file-report")).toBeVisible();

    api.archivedNodes = [];
    await page.goto("/trash");
    emptyState = page.locator('.drive-empty-state[data-state="trash-empty"]');
    await expect(emptyState).toContainText("Trash is empty");
    await expectEmptyStateActions(emptyState, ["Refresh"]);
    await expect(emptyState.getByRole("button", { name: "New folder" })).toHaveCount(0);
    await expect(emptyState.getByRole("button", { name: "Upload" })).toHaveCount(0);

    api.archivedNodes = [archivedFile()];
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await page.getByRole("checkbox", { name: "Select Archived Notes.txt" }).click();
    const trashToolbar = page.locator(".drive-mobile-workspace-tools:visible");
    await expect(trashToolbar.getByRole("status")).toHaveText("1 selected");
    await trashToolbar.getByRole("button", { name: "More", exact: true }).click();
    const trashMenu = page.getByRole("menu", { name: "More" });
    await expect(trashMenu.getByRole("menuitem", { name: "Restore", exact: true })).toBeVisible();
    await expect(trashMenu.getByRole("menuitem", { name: "Delete permanently", exact: true })).toBeVisible();
  });

  test("collapses a deep mobile breadcrumb into a navigable ancestor menu", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const directoryNames = [
      "International Product Planning Archive for the 2026 Expansion Program",
      "Regional Operations Compliance Records and Supporting Documentation",
      "Quarterly Research Deliverables with References and Working Materials",
      "Current Collaboration Materials, Decisions, Follow-ups, and Meeting Notes",
    ];
    await mockDriveApi(page, {
      activeNodes: [
        folderNode("level-1", directoryNames[0], null),
        folderNode("level-2", directoryNames[1], "level-1"),
        folderNode("level-3", directoryNames[2], "level-2"),
        folderNode("level-4", directoryNames[3], "level-3"),
      ],
    });
    await seedAuthenticatedDrive(page);
    await page.goto("/");

    for (const name of directoryNames) {
      await page.getByRole("button", { name, exact: true }).click();
    }

    const compactBreadcrumb = page.locator(".drive-address-bar-compact:visible");
    await expect(compactBreadcrumb.getByRole("button", { name: "Workspace", exact: true })).toBeVisible();
    await expect(compactBreadcrumb.getByRole("button", { name: directoryNames[3], exact: true })).toBeVisible();
    await expect(compactBreadcrumb.getByRole("button", { name: "Directory: More" })).toBeVisible();
    await expect(compactBreadcrumb.getByText(directoryNames[0], { exact: true })).toHaveCount(0);
    await expectNoHorizontalOverflow(page);

    await compactBreadcrumb.getByRole("button", { name: "Directory: More" }).click();
    const ancestorMenu = page.getByRole("menu", { name: "Directory: More" });
    await expect(ancestorMenu.getByRole("menuitem", { name: directoryNames[0], exact: true })).toBeVisible();
    await expect(ancestorMenu.getByRole("menuitem", { name: directoryNames[1], exact: true })).toBeVisible();
    await expect(ancestorMenu.getByRole("menuitem", { name: directoryNames[2], exact: true })).toBeVisible();
    await ancestorMenu.getByRole("menuitem", { name: directoryNames[1], exact: true }).click();

    await expect(compactBreadcrumb.getByRole("button", { name: directoryNames[1], exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: directoryNames[2], exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test("preserves search results through a transient failure and retries the current query", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockDriveApi(page, { activeNodes: [budgetFile()], searchItems: [reportFile()] });
    await seedAuthenticatedDrive(page);
    await page.goto("/");

    const search = page.getByRole("combobox", { name: "Search files, folders, share links..." });
    await search.fill("Quarterly");
    await expect(driveItem(page, "file-report")).toBeVisible();

    api.failNextSearch = true;
    await search.fill("Quarterly Report");

    const errorBanner = page.locator(".drive-error-banner");
    await expect(errorBanner).toBeVisible();
    await expect(driveItem(page, "file-report")).toBeVisible();
    await expect(errorBanner.getByRole("button", { name: "Try again" })).toBeVisible();

    await errorBanner.getByRole("button", { name: "Try again" }).click();
    await expect(errorBanner).toHaveCount(0);
    await expect(driveItem(page, "file-report")).toBeVisible();
  });

  test("keeps the upload HUD, notification, and mobile toolbar from overlapping", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockDriveApi(page, { activeNodes: [], transfers: [runningTransfer()] });
    await seedAuthenticatedDrive(page);
    await page.goto("/");

    const emptyState = page.locator('.drive-empty-state[data-state="root-empty"]');
    const hud = page.getByRole("button", { name: "Transfers" });
    const toolbar = page.locator(".drive-mobile-workspace-tools:visible");
    await expect(emptyState).toBeVisible();
    await expect(hud).toBeVisible();
    await expect(toolbar).toBeVisible();
    await toolbar.getByRole("button", { name: "Refresh" }).click();

    const notification = page.locator(".workspace-notification:visible");
    await expect(notification).toContainText("Workspace refreshed");
    await expectElementsNotToOverlap([hud, notification, toolbar]);
    await expectNoHorizontalOverflow(page);

    await page.goto("/transfers");
    const transferRow = page.locator(".drive-transfer-row").first();
    await expect(transferRow.locator(".drive-module-row-copy")).toBeInViewport({ ratio: 1 });
    await expect(transferRow.locator(".icedr-status-pill")).toBeInViewport({ ratio: 1 });
    await expect(transferRow.locator(".drive-transfer-progress")).toBeInViewport({ ratio: 1 });
    await expectNoHorizontalOverflow(page);
  });

  test("keeps newly refreshed share flags when the file list finishes later", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const api = await mockDriveApi(page, { activeNodes: [reportFile(), budgetFile()] });
    await seedAuthenticatedDrive(page);
    await page.goto("/");
    await expect(driveItem(page, "file-report")).toBeVisible();

    api.shares = [registeredShare()];
    api.delayNextActiveFileListMs = 150;
    await page.locator(".drive-header").getByRole("button", { name: "Refresh" }).click();
    await expect(page.locator(".workspace-notification:visible")).toContainText("Workspace refreshed");

    await page.getByRole("button", { name: "Shared", exact: true }).click();
    await expect(driveItem(page, "file-report")).toBeVisible();
    await expect(driveItem(page, "file-budget")).toHaveCount(0);
  });

  test("keeps the current list interactive while a duplicate refresh joins the in-flight request", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const api = await mockDriveApi(page, { activeNodes: [reportFile(), budgetFile()] });
    await seedAuthenticatedDrive(page);
    await page.goto("/");
    await expect(driveItem(page, "file-report")).toBeVisible();

    const requestsBeforeRefresh = api.activeFileListRequests;
    const refreshButton = page.locator(".drive-header").getByRole("button", { name: "Refresh" });
    api.holdNextActiveFileList = true;
    await refreshButton.dispatchEvent("click");
    await refreshButton.dispatchEvent("click");

    await expect.poll(() => Boolean(api.releaseHeldActiveFileList)).toBe(true);
    await expect(refreshButton).toBeDisabled();
    await expect(driveItem(page, "file-report")).toBeVisible();
    await expect(driveItem(page, "file-budget")).toBeVisible();
    api.releaseHeldActiveFileList?.();
    await expect(page.locator(".workspace-notification:visible")).toContainText("Workspace refreshed");
    expect(api.activeFileListRequests).toBe(requestsBeforeRefresh + 1);
  });

  test("reports an auxiliary refresh failure without replacing it with a success message", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const api = await mockDriveApi(page, { activeNodes: [reportFile(), budgetFile()] });
    await seedAuthenticatedDrive(page);
    await page.goto("/");
    await expect(driveItem(page, "file-report")).toBeVisible();

    api.failNextShares = true;
    await page.locator(".drive-header").getByRole("button", { name: "Refresh" }).click();

    const notification = page.locator(".workspace-notification:visible");
    await expect(notification).toContainText("Some workspace content could not be refreshed");
    await expect(notification).toContainText("Share links");
    await expect(notification).not.toContainText("Workspace refreshed");
    const refreshStatus = page.locator(".drive-refresh-status");
    await expect(refreshStatus).toContainText("Some workspace content could not be refreshed");
    await expect(refreshStatus).toContainText("Share links");
    await expect(driveItem(page, "file-report")).toBeVisible();
    await expect(driveItem(page, "file-budget")).toBeVisible();
  });

  test("preserves the last successful file list when refresh fails and keeps Retry reachable", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const api = await mockDriveApi(page, { activeNodes: [reportFile(), budgetFile()] });
    await seedAuthenticatedDrive(page);
    await page.goto("/");
    await expect(driveItem(page, "file-report")).toBeVisible();

    api.failNextActiveFileList = true;
    await page.locator(".drive-header").getByRole("button", { name: "Refresh" }).click();

    const errorBanner = page.locator(".drive-error-banner");
    await expect(errorBanner).toBeVisible();
    await expect(driveItem(page, "file-report")).toBeVisible();
    await expect(driveItem(page, "file-budget")).toBeVisible();
    await expect(errorBanner.getByRole("button", { name: "Try again" })).toBeVisible();

    await errorBanner.getByRole("button", { name: "Try again" }).click();
    await expect(errorBanner).toHaveCount(0);
    await expect(driveItem(page, "file-report")).toBeVisible();
  });

  test("keeps the newest space switch loading until its own request settles", async ({ page }) => {
    await mockDriveApi(page);
    const held: Array<{ release: () => void; scope: string }> = [];
    let hold = false;
    await page.route("**/api/file-nodes?**", async (route) => {
      const query = new URL(route.request().url()).searchParams;
      if (!hold || query.get("state") !== "active") return route.fallback();
      const scope = query.get("spaceScope") ?? "workspace";
      await new Promise<void>((release) => held.push({ release, scope }));
      await fulfillJson(route, [{ ...reportFile(), id: `${scope}-file`, name: `${scope}.txt`, spaceScope: scope }]);
    });
    await seedAuthenticatedDrive(page);
    await page.goto("/");
    await expect(driveItem(page, "file-report")).toBeVisible();
    hold = true;
    const switchSpace = async (name: string, count: number) => {
      await page.locator(".drive-space-trigger").click();
      await page.getByRole("menuitemradio", { name: new RegExp(`^${name}`) }).click();
      await expect.poll(() => held.length).toBe(count);
    };
    await switchSpace("Personal space", 1);
    await switchSpace("Workspace", 2);
    await switchSpace("Personal space", 3);
    const oldResponse = page.waitForResponse((response) => response.url().includes("/file-nodes?") && response.url().includes("spaceScope=personal"));
    held[0].release();
    await oldResponse;
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(page.locator(".drive-file-skeleton")).toBeVisible();
    await expect(driveItem(page, "file-report")).toHaveCount(0);
    held[2].release();
    await expect(driveItem(page, "personal-file")).toBeVisible();
    held[1].release();
    await expect(driveItem(page, "personal-file")).toBeVisible();
    await expect(driveItem(page, "workspace-file")).toHaveCount(0);
  });

  test("keeps paste stable, prevents duplicate requests, and ignores late selection in another folder", async ({ page }) => {
    const api = await mockDriveApi(page, { activeNodes: [reportFile(), folderNode("target", "Target", null)] });
    let copyRequests = 0;
    let release!: () => void;
    await page.route("**/api/file-nodes/file-report/copy", async (route) => {
      copyRequests += 1;
      await new Promise<void>((resolve) => { release = resolve; });
      const copied = { ...reportFile(), id: "copied-report", name: "Report copy.txt" };
      api.activeNodes.push(copied);
      await fulfillJson(route, copied);
    });
    await seedAuthenticatedDrive(page);
    await page.goto("/");
    const row = driveItem(page, "file-report");
    await row.focus();
    await page.keyboard.press("Space");
    await page.keyboard.press("Control+c");
    const before = await row.boundingBox();
    await page.keyboard.press("Control+v");
    await expect.poll(() => copyRequests).toBe(1);
    await expect(page.locator(".drive-operation-status")).toHaveText("Processing files…");
    await expect(row).toBeVisible();
    await expect(row).toBeFocused();
    await expect.poll(async () => Math.abs(((await row.boundingBox())?.y ?? 0) - (before?.y ?? 0))).toBeLessThan(1);
    await page.keyboard.press("Control+v");
    expect(copyRequests).toBe(1);
    await driveItem(page, "target").getByRole("button", { name: "Target", exact: true }).click();
    release();
    await expect(page.locator(".drive-operation-status")).toHaveCount(0);
    await expect(page.locator('.drive-empty-state[data-state="folder-empty"]')).toBeVisible();
    await expect(page.locator(".drive-toolbar-action-group")).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
  });

  test("preserves the latest star intent while an earlier update is pending", async ({ page }) => {
    const api = await mockDriveApi(page);
    const requested: boolean[] = [];
    let release!: () => void;
    await page.route("**/api/file-nodes/file-report/state", async (route) => {
      const { starred } = route.request().postDataJSON() as { starred: boolean };
      requested.push(starred);
      if (requested.length === 1) await new Promise<void>((resolve) => { release = resolve; });
      const node = { ...reportFile(), starred };
      api.activeNodes = api.activeNodes.map((item) => item.id === node.id ? node : item);
      await fulfillJson(route, node);
    });
    await seedAuthenticatedDrive(page);
    await page.goto("/");
    const star = driveItem(page, "file-report").locator(".drive-row-star-action");
    await star.click();
    await expect.poll(() => requested.length).toBe(1);
    await star.click();
    release();
    await expect.poll(() => requested).toEqual([true, false]);
    await expect(star).toHaveAccessibleName("Star");
  });

  test("confirms extension changes before sending a rename request", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const api = await mockDriveApi(page, {
      activeNodes: [fileNode({
        id: "file-extension",
        kind: "doc",
        mimeType: "text/plain",
        name: "report.txt",
        parentNodeId: null,
        sizeBytes: 2048,
      })],
    });
    await seedAuthenticatedDrive(page);
    await page.goto("/");

    const row = driveItem(page, "file-extension");
    await row.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menu", { name: "More" }).getByRole("menuitem", { name: "Rename", exact: true }).click();

    const renameInput = row.getByRole("textbox", { name: "Rename" });
    await renameInput.fill("report.md");
    await renameInput.press("Enter");

    let dialog = page.getByRole("alertdialog").filter({ hasText: "Changing the extension" });
    await expect(dialog).toContainText("Rename .txt to .md?");
    expect(api.renamePatchRequests).toBe(0);
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(api.renamePatchRequests).toBe(0);

    await renameInput.press("Enter");
    dialog = page.getByRole("alertdialog").filter({ hasText: "Changing the extension" });
    await dialog.getByRole("button", { name: "Rename", exact: true }).click();

    await expect.poll(() => api.renamePatchRequests).toBe(1);
    await expect(row.getByRole("button", { name: "report.md", exact: true })).toBeVisible();
  });

  test("does not permanently delete a trash item before confirmation", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const api = await mockDriveApi(page, { archivedNodes: [archivedFile()] });
    await seedAuthenticatedDrive(page);
    await page.goto("/trash");

    const row = driveItem(page, "file-archived");
    await row.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menu", { name: "More" })
      .getByRole("menuitem", { name: "Delete permanently", exact: true })
      .click();

    const dialog = page.getByRole("alertdialog").filter({ hasText: "Delete permanently?" });
    await expect(dialog).toContainText("This action cannot be undone");
    expect(api.permanentDeleteRequests).toBe(0);
    await dialog.getByRole("button", { name: "Delete permanently", exact: true }).click();

    await expect.poll(() => api.permanentDeleteRequests).toBe(1);
    await expect(row).toHaveCount(0);
  });

  test("offers Undo after archiving and reports the restored item accurately", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const api = await mockDriveApi(page, { activeNodes: [reportFile()] });
    await seedAuthenticatedDrive(page);
    await page.goto("/");

    const row = driveItem(page, "file-report");
    await row.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menu", { name: "More" })
      .getByRole("menuitem", { name: "Move to trash", exact: true })
      .click();

    await expect.poll(() => api.archivePatchRequests).toBe(1);
    const archiveNotification = page.locator(".workspace-notification").filter({ hasText: "Moved 1 to trash" });
    await expect(archiveNotification).toBeVisible();
    await archiveNotification.getByRole("button", { name: "Undo", exact: true }).click();

    await expect.poll(() => api.restoreRequests).toBe(1);
    await expect(page.locator(".workspace-notification").filter({ hasText: "Restored items: 1" })).toBeVisible();
    await expect(driveItem(page, "file-report")).toBeVisible();
  });

  for (const theme of ["light", "dark"] as const) {
    test(`captures screenshots and validates ${theme} Drive surface contrast`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await mockDriveApi(page, { theme });
      await seedAuthenticatedDrive(page, theme);
      await page.goto("/");

      const reportRow = driveItem(page, "file-report");
      await expect(reportRow).toBeVisible();
      await expect(page.locator(".drive-shell")).toHaveAttribute("data-theme", theme);
      await expectThemeSurfaces(page, theme, [
        { surface: ".drive-sidebar", text: ".drive-space-trigger-label" },
        { surface: ".drive-table-shell", text: ".drive-file-name-text" },
      ]);
      await captureThemeShot(page, testInfo, theme, "root");

      const tableShell = page.locator(".drive-table-shell");
      const initialRowHeight = await reportRow.evaluate((element) => element.getBoundingClientRect().height);
      await expect.poll(() => tableShell.evaluate((element) => element.scrollLeft)).toBe(0);
      await reportRow.getByRole("button", { name: "More", exact: true }).click();
      await page.getByRole("menu", { name: "More" }).getByRole("menuitem", { name: "Details", exact: true }).click();
      const details = page.getByRole("region", { name: reportFileName });
      await expect(details).toBeVisible();
      await expect.poll(() => tableShell.evaluate((element) => element.scrollLeft)).toBe(0);
      await expect.poll(() => reportRow.evaluate((element) => element.getBoundingClientRect().height)).toBe(initialRowHeight);
      await expect(page.getByRole("columnheader", { name: "Owner" })).toBeVisible();
      await expect(page.getByRole("columnheader", { name: "Created" })).toBeVisible();
      await details.getByRole("button", { name: "More", exact: true }).click();
      await expectThemeSurfaces(page, theme, [
        { surface: ".drive-details-inner", text: ".drive-details-heading" },
        { surface: ".icedr-context-menu", text: ".icedr-context-menu-button" },
      ]);
      await captureThemeShot(page, testInfo, theme, "details-more");

      await page.keyboard.press("Escape");
      await reportRow.getByRole("button", { name: "More", exact: true }).click();
      await page.getByRole("menu", { name: "More" }).getByRole("menuitem", { name: "Move to trash", exact: true }).click();
      await page.goto("/trash");
      const archivedRow = driveItem(page, "file-report");
      await archivedRow.getByRole("button", { name: "More", exact: true }).click();
      await page.getByRole("menu", { name: "More" }).getByRole("menuitem", { name: "Delete permanently", exact: true }).click();
      await expect(page.getByRole("alertdialog")).toContainText("This action cannot be undone");
      await expectThemeSurfaces(page, theme, [{ surface: ".icedr-dialog", text: ".icedr-confirmation-header h2" }]);
      await captureThemeShot(page, testInfo, theme, "danger-dialog");

      await page.goto("/settings?tab=security");
      await expect(page.getByRole("region", { name: "Passkey devices" })).toContainText("Office security key");
      await expectThemeSurfaces(page, theme, [
        { surface: ".drive-passkey-manager", text: ".drive-passkey-manager .drive-security-section-header span" },
        { surface: ".drive-passkey-table-header", text: ".drive-passkey-table-header [role=\"columnheader\"]" },
      ]);
      await captureThemeShot(page, testInfo, theme, "settings-passkey");

      await page.route("**/api/auth/security/reauth/password", route => route.fulfill({
        json: { token: "review-step-up", expiresAt: "2099-01-01T00:00:00.000Z", method: "password" },
      }));
      await page.route("**/api/auth/security/recovery-codes", route => route.fulfill({
        json: { codes: ["ABCD-EFGH-IJKL-MNOP", "QRST-UVWX-2345-6789"], count: 2, generatedAt: now },
      }));
      await page.getByRole("button", { name: "Generate recovery codes", exact: true }).click();
      const reauth = page.locator(".icedr-security-reauth-dialog");
      await expect(reauth).toBeVisible();
      await expectThemeSurfaces(page, theme, [
        { surface: ".icedr-security-reauth-dialog", text: ".icedr-security-dialog-field > span:first-child" },
      ]);
      await captureThemeShot(page, testInfo, theme, "reauth-dialog");
      await reauth.getByRole("textbox", { name: /^Password/ }).fill("correct-horse-review");
      await reauth.getByRole("button", { name: "Verify and continue", exact: true }).click();
      await expect(page.locator(".icedr-recovery-codes-dialog")).toBeVisible();
      await expectThemeSurfaces(page, theme, [
        { surface: ".icedr-recovery-codes-dialog", text: ".icedr-recovery-codes-list code" },
      ]);
      await captureThemeShot(page, testInfo, theme, "recovery-dialog");
    });
  }
});

async function captureThemeShot(page: Page, testInfo: TestInfo, theme: "light" | "dark", view: string) {
  const fileName = `drive-theme-${theme}-${view}.png`;
  const path = testInfo.outputPath(fileName);
  await page.screenshot({ animations: "disabled", path });
  await testInfo.attach(fileName, { contentType: "image/png", path });
}

async function openDetails(page: Page, itemId: string, itemName: string) {
  const row = driveItem(page, itemId);
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "More" }).click();
  await page.getByRole("menu", { name: "More" }).getByRole("menuitem", { name: "Details", exact: true }).click();
  await expect(page.getByRole("region", { name: itemName })).toBeVisible();
  return row;
}

function driveItem(page: Page, itemId: string) {
  return page.locator(`[data-drive-item-id="${itemId}"]`);
}

async function expectSelectionActions(toolbar: Locator) {
  for (const name of ["Share", "Download", "More", "Clear selection"]) {
    const button = toolbar.getByRole("button", { name, exact: true });
    await expect(button).toBeVisible();
    await expect(button).toBeEnabled();
  }
}

async function expectSelectionMoreMenu(page: Page, toolbar: Locator) {
  await toolbar.getByRole("button", { name: "More", exact: true }).click();
  const menu = page.getByRole("menu", { name: "More" });
  await expect(menu.getByRole("menuitem", { name: "Cut", exact: true })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Move to trash", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
}

async function expectEmptyStateActions(emptyState: Locator, labels: string[]) {
  for (const label of labels) {
    await expect(emptyState.getByRole("button", { name: label, exact: true })).toBeVisible();
  }
}

async function expectNoHorizontalOverflow(page: Page) {
  const metrics = await page.evaluate(() => {
    const tableShell = document.querySelector<HTMLElement>(".drive-table-shell");
    return {
      documentClientWidth: document.documentElement.clientWidth,
      documentScrollWidth: document.documentElement.scrollWidth,
      tableClientWidth: tableShell?.clientWidth ?? 0,
      tableScrollWidth: tableShell?.scrollWidth ?? 0,
    };
  });
  expect(metrics.documentScrollWidth).toBeLessThanOrEqual(metrics.documentClientWidth);
  expect(metrics.tableScrollWidth).toBeLessThanOrEqual(metrics.tableClientWidth);
}

async function expectElementsNotToOverlap(elements: Locator[]) {
  const boxes = await Promise.all(elements.map((element) => element.boundingBox()));
  expect(boxes.every(Boolean)).toBe(true);
  for (let index = 0; index < boxes.length; index += 1) {
    for (let next = index + 1; next < boxes.length; next += 1) {
      const first = boxes[index];
      const second = boxes[next];
      if (!first || !second) continue;
      const overlaps =
        first.x < second.x + second.width &&
        first.x + first.width > second.x &&
        first.y < second.y + second.height &&
        first.y + first.height > second.y;
      expect(overlaps).toBe(false);
    }
  }
}

