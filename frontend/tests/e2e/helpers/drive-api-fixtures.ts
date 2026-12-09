import type { Page, Route } from "@playwright/test";

export const now = "2026-07-31T08:00:00.000Z";
export const workspaceId = "workspace-responsive";
export const reportFileName = "Quarterly Report.txt";
export const budgetFileName = "Budget Forecast.csv";

export const corsHeaders = {
  "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Step-Up-Token",
  "Access-Control-Allow-Methods": "DELETE, GET, OPTIONS, PATCH, POST, PUT",
  "Access-Control-Allow-Origin": "*",
};

export type FileNode = Omit<
  ReturnType<typeof reportFile>,
  "archivedAt" | "archivedBy" | "originalPath"
> & {
  archivedAt: string | null;
  archivedBy: string | null;
  originalPath: string | null;
};
export type Transfer = ReturnType<typeof runningTransfer>;
export type RegisteredShare = ReturnType<typeof registeredShare>;

export type DriveApiState = {
  activeNodes: FileNode[];
  activeFileListRequests: number;
  archivePatchRequests: number;
  archivedNodes: FileNode[];
  delayNextActiveFileListMs: number;
  failNextActiveFileList: boolean;
  failNextShares: boolean;
  failNextSearch: boolean;
  holdNextActiveFileList: boolean;
  permanentDeleteRequests: number;
  releaseHeldActiveFileList: (() => void) | null;
  renamePatchRequests: number;
  restoreRequests: number;
  searchItems: FileNode[];
  shares: RegisteredShare[];
  transfers: Transfer[];
  theme: "light" | "dark";
};

export async function mockDriveApi(
  page: Page,
  options: Partial<
    Pick<
      DriveApiState,
      "activeNodes" | "archivedNodes" | "searchItems" | "theme" | "transfers"
    >
  > = {},
) {
  const state: DriveApiState = {
    activeNodes: options.activeNodes ?? [reportFile(), budgetFile()],
    activeFileListRequests: 0,
    archivePatchRequests: 0,
    archivedNodes: options.archivedNodes ?? [],
    delayNextActiveFileListMs: 0,
    failNextActiveFileList: false,
    failNextShares: false,
    failNextSearch: false,
    holdNextActiveFileList: false,
    permanentDeleteRequests: 0,
    releaseHeldActiveFileList: null,
    renamePatchRequests: 0,
    restoreRequests: 0,
    searchItems: options.searchItems ?? [],
    shares: [],
    transfers: options.transfers ?? [],
    theme: options.theme ?? "light",
  };

  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api/, "");
    const method = request.method();

    if (method === "OPTIONS") {
      await route.fulfill({ headers: corsHeaders, status: 204 });
      return;
    }
    if (method === "GET" && path === "/setup/status") {
      await fulfillJson(route, {
        bootstrapCompleted: true,
        databaseAvailable: true,
        needsSetup: false,
        site: publicSiteSettings(),
      });
      return;
    }
    if (method === "GET" && path === "/auth/me") {
      await fulfillJson(route, currentUser(state.theme));
      return;
    }
    if (method === "GET" && path === "/auth/settings") {
      await fulfillJson(route, {
        localEnabled: true,
        minimumAuthenticationMethods: 1,
        oauthConfigured: false,
        oauthEnabled: false,
        passkeyConfigured: true,
        passkeyEnabled: true,
        updatedAt: now,
      });
      return;
    }
    if (method === "GET" && path === "/auth/security/methods") {
      await fulfillJson(route, {
        compliant: true,
        methodCount: 2,
        methods: {
          oauth: false,
          passkey: true,
          password: true,
          recoveryCodes: 0,
        },
        minimumAuthenticationMethods: 1,
      });
      return;
    }
    if (method === "GET" && path === "/auth/passkeys") {
      await fulfillJson(route, [
        {
          aaguid: null,
          backedUp: false,
          createdAt: now,
          deviceName: "Windows Hello",
          deviceType: "singleDevice",
          id: "passkey-office",
          lastUsedAt: now,
          name: "Office security key",
          transports: ["internal"],
        },
      ]);
      return;
    }
    if (method === "GET" && path === "/site/settings/public") {
      await fulfillJson(route, publicSiteSettings());
      return;
    }
    if (method === "GET" && path === "/site/settings/public/translations") {
      await fulfillJson(route, { bundles: [] });
      return;
    }
    if (method === "GET" && path === "/workspaces") {
      await fulfillJson(route, [
        {
          createdAt: now,
          id: workspaceId,
          memberCount: 1,
          name: "Responsive Workspace",
          rootNodeId: "root",
          updatedAt: now,
        },
      ]);
      return;
    }
    if (method === "GET" && path === "/file-nodes/search") {
      if (state.failNextSearch) {
        state.failNextSearch = false;
        await fulfillJson(
          route,
          { code: "SEARCH_UNAVAILABLE", message: "Temporary search failure" },
          503,
        );
        return;
      }
      await fulfillJson(route, {
        items: state.searchItems.map((item) => ({
          ...item,
          path: `/Workspace/${item.name}`,
        })),
        limit: 100,
        offset: 0,
        total: state.searchItems.length,
      });
      return;
    }
    if (method === "GET" && path === "/file-nodes") {
      const listState = url.searchParams.get("state");
      if (listState === "active") {
        state.activeFileListRequests += 1;
      }
      if (listState === "active" && state.holdNextActiveFileList) {
        state.holdNextActiveFileList = false;
        await new Promise<void>((resolve) => {
          state.releaseHeldActiveFileList = resolve;
        });
        state.releaseHeldActiveFileList = null;
      }
      if (listState === "active" && state.delayNextActiveFileListMs > 0) {
        const delayMs = state.delayNextActiveFileListMs;
        state.delayNextActiveFileListMs = 0;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
      if (listState === "active" && state.failNextActiveFileList) {
        state.failNextActiveFileList = false;
        await fulfillJson(
          route,
          {
            code: "FILE_LIST_UNAVAILABLE",
            message: "Temporary file-list failure",
          },
          503,
        );
        return;
      }
      await fulfillJson(
        route,
        listState === "archived" ? state.archivedNodes : state.activeNodes,
      );
      return;
    }
    if (method === "GET" && /^\/file-nodes\/[^/]+\/versions$/.test(path)) {
      await fulfillJson(route, []);
      return;
    }
    if (method === "GET" && path === "/file-tags") {
      await fulfillJson(route, []);
      return;
    }
    if (method === "GET" && path === "/shares") {
      if (state.failNextShares) {
        state.failNextShares = false;
        await fulfillJson(
          route,
          { code: "SHARES_UNAVAILABLE", message: "Temporary shares failure" },
          503,
        );
        return;
      }
      await fulfillJson(route, state.shares);
      return;
    }
    if (
      method === "GET" &&
      path === `/workspaces/${workspaceId}/share-settings`
    ) {
      await fulfillJson(route, workspaceShareSettings());
      return;
    }
    if (method === "GET" && path === "/transfers") {
      await fulfillJson(route, state.transfers);
      return;
    }
    if (method === "GET" && path === "/storage/usage") {
      await fulfillJson(route, storageUsage());
      return;
    }
    if (method === "PATCH" && /^\/file-nodes\/[^/]+\/state$/.test(path)) {
      state.archivePatchRequests += 1;
      const id = decodeURIComponent(path.split("/")[2]);
      const node = state.activeNodes.find((item) => item.id === id);
      if (!node) {
        await fulfillJson(
          route,
          { code: "FILE_NOT_FOUND", message: "File not found" },
          404,
        );
        return;
      }
      const archivedNode: FileNode = {
        ...node,
        archivedAt: now,
        archivedBy: "Responsive Admin",
        originalPath: `/${node.name}`,
      };
      state.activeNodes = state.activeNodes.filter((item) => item.id !== id);
      state.archivedNodes = [
        ...state.archivedNodes.filter((item) => item.id !== id),
        archivedNode,
      ];
      await fulfillJson(route, archivedNode);
      return;
    }
    if (method === "PATCH" && /^\/file-nodes\/[^/]+$/.test(path)) {
      state.renamePatchRequests += 1;
      const id = decodeURIComponent(path.split("/")[2]);
      const input = request.postDataJSON() as { name?: string };
      const node = state.activeNodes.find((item) => item.id === id);
      if (!node || !input.name) {
        await fulfillJson(
          route,
          { code: "FILE_NOT_FOUND", message: "File not found" },
          404,
        );
        return;
      }
      const renamedNode = { ...node, name: input.name };
      state.activeNodes = state.activeNodes.map((item) =>
        item.id === id ? renamedNode : item,
      );
      await fulfillJson(route, renamedNode);
      return;
    }
    if (method === "DELETE" && /^\/file-nodes\/[^/]+$/.test(path)) {
      state.permanentDeleteRequests += 1;
      const id = decodeURIComponent(path.split("/")[2]);
      state.archivedNodes = state.archivedNodes.filter(
        (item) => item.id !== id,
      );
      await fulfillJson(route, { deleted: 1, id, ok: true });
      return;
    }
    if (method === "POST" && /^\/file-nodes\/[^/]+\/restore$/.test(path)) {
      state.restoreRequests += 1;
      const id = decodeURIComponent(path.split("/")[2]);
      const node = state.archivedNodes.find((item) => item.id === id);
      if (!node) {
        await fulfillJson(
          route,
          { code: "FILE_NOT_FOUND", message: "File not found" },
          404,
        );
        return;
      }
      const restoredNode: FileNode = {
        ...node,
        archivedAt: null,
        archivedBy: null,
        originalPath: null,
      };
      state.archivedNodes = state.archivedNodes.filter(
        (item) => item.id !== id,
      );
      state.activeNodes = [
        ...state.activeNodes.filter((item) => item.id !== id),
        restoredNode,
      ];
      await fulfillJson(route, restoredNode);
      return;
    }

    await route.fulfill({
      body: JSON.stringify({ message: `Unhandled ${method} ${path}` }),
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 404,
    });
  });

  return state;
}

export async function seedAuthenticatedDrive(
  page: Page,
  theme: "light" | "dark" = "light",
) {
  await page.addInitScript((initialTheme) => {
    window.localStorage.setItem("icedr.auth.token", "responsive-drive-token");
    window.localStorage.setItem("icedr.locale", "en_US");
    window.localStorage.setItem("icedr.ui.locale", "en");
    window.localStorage.setItem("icedr.ui.themePreference", initialTheme);
  }, theme);
}

export function reportFile() {
  return fileNode({
    id: "file-report",
    kind: "doc",
    mimeType: "text/plain",
    name: reportFileName,
    parentNodeId: null,
    sizeBytes: 2048,
  });
}

export function budgetFile() {
  return fileNode({
    id: "file-budget",
    kind: "sheet",
    mimeType: "text/csv",
    name: budgetFileName,
    parentNodeId: null,
    sizeBytes: 4096,
  });
}

export function archivedFile() {
  return {
    ...fileNode({
      id: "file-archived",
      kind: "doc",
      mimeType: "text/plain",
      name: "Archived Notes.txt",
      parentNodeId: null,
      sizeBytes: 1024,
    }),
    archivedAt: now,
    archivedBy: "Responsive Admin",
    originalPath: "/Archived Notes.txt",
  };
}

export function folderNode(
  id: string,
  name: string,
  parentNodeId: string | null,
) {
  return fileNode({
    id,
    kind: "folder",
    mimeType: "inode/directory",
    name,
    parentNodeId,
    sizeBytes: null,
  });
}

export function fileNode(input: {
  id: string;
  kind: "doc" | "folder" | "sheet";
  mimeType: string;
  name: string;
  parentNodeId: string | null;
  sizeBytes: number | null;
}) {
  const isFolder = input.kind === "folder";
  return {
    archivedAt: null,
    archivedBy: null,
    createdAt: now,
    hasContent: !isFolder,
    id: input.id,
    kind: input.kind,
    mimeType: input.mimeType,
    name: input.name,
    originalParentNodeId: null,
    originalPath: null,
    owner: "Responsive Admin",
    ownerUserId: "responsive-admin",
    parentNodeId: input.parentNodeId,
    previewCapability: {
      downloadOnly: false,
      maxPreviewBytes: 5 * 1024 * 1024,
      reason: isFolder ? "folder" : "previewable",
      renderMode: isFolder ? "metadata" : "text",
      sanitized: false,
      supported: !isFolder,
    },
    sizeBytes: input.sizeBytes,
    spaceScope: "workspace" as const,
    starred: false,
    updatedAt: now,
    workspaceId,
  };
}

export function runningTransfer() {
  return {
    createdAt: now,
    expiresAt: null,
    failureCode: null,
    hasContent: true,
    id: "transfer-running",
    lifecycle: {
      createdAt: now,
      errorCode: null,
      errorMessage: null,
      expiresAt: null,
      retryable: false,
      status: "running" as const,
      updatedAt: now,
    },
    name: "mobile-upload.bin",
    nodeId: null,
    progress: 42,
    status: "running" as const,
    type: "upload" as const,
    updatedAt: now,
    workspaceId,
  };
}

export function registeredShare() {
  return {
    allowDownload: true,
    allowPreview: true,
    allowedItemIds: ["file-report"],
    createdAt: now,
    dynamicRootId: null,
    expiresDays: 7,
    mode: "single-file",
    owner: "Responsive Admin",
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
    revokedAt: null,
    rootItemIds: ["file-report"],
    title: reportFileName,
    token: "responsive-share",
    url: "http://127.0.0.1:13000/share/s/responsive-share",
    workspaceId,
  };
}

export function currentUser(theme: "light" | "dark" = "light") {
  return {
    avatarUrl: null,
    createdAt: now,
    displayName: "Responsive Admin",
    email: "responsive@example.com",
    id: "responsive-admin",
    locale: "en",
    role: "admin",
    theme,
    timezone: "UTC",
    workspaceRoles: { [workspaceId]: "manager" },
  };
}

export function publicSiteSettings() {
  return { authLogoDataUrl: null, siteName: "ICEDR Responsive" };
}

export function workspaceShareSettings() {
  return {
    allowPermanent: false,
    allowedDomains: [],
    anonymousAccess: "public",
    audit: {
      alerts: true,
      anomaly: true,
      downloads: true,
      ip: true,
      userAgent: true,
    },
    defaultExpiresDays: 7,
    emailRule: "any",
    maxExpiresDays: 30,
    updatedAt: now,
    workspaceId,
  };
}

export function storageUsage() {
  return {
    activeBytes: 6144,
    defaultUserQuotaBytes: null,
    fileCount: 2,
    folderCount: 0,
    quotaBytes: 1024 * 1024,
    quotaSource: "workspace",
    spaceScope: "workspace",
    storagePolicyQuotaBytes: null,
    trashBytes: 0,
    trashFileCount: 0,
    updatedAt: now,
    usagePercent: 1,
    usedBytes: 6144,
    versionBytes: 0,
    versionCount: 0,
    workspaceId,
    workspacePooledUsedBytes: 6144,
    workspaceQuotaBytes: 1024 * 1024,
  };
}

export async function fulfillJson(route: Route, body: unknown, status = 200) {
  await route.fulfill({
    body: JSON.stringify(body),
    headers: { ...corsHeaders, "Content-Type": "application/json" },
    status,
  });
}
