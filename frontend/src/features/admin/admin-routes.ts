import {
  writeAdminScopeSearchParams,
  type AdminScope,
} from "./admin-scope";

export type AdminPanel = "overview" | "members" | "status" | "audit" | "system";
export type AdminSystemSection =
  | "platform"
  | "oauth"
  | "storage"
  | "integrity"
  | "lifecycle"
  | "external-share";

const panelSegments: Record<AdminPanel, string> = {
  audit: "audit",
  members: "members",
  overview: "overview",
  status: "status",
  system: "system",
};

const panelsBySegment = new Map(
  Object.entries(panelSegments).map(([panel, segment]) => [
    segment,
    panel as AdminPanel,
  ]),
);

const systemSectionSegments: Record<AdminSystemSection, string> = {
  "external-share": "external-share",
  integrity: "integrity",
  lifecycle: "lifecycle",
  oauth: "oauth",
  platform: "platform",
  storage: "storage",
};

const systemSectionsBySegment = new Map(
  Object.entries(systemSectionSegments).map(([section, segment]) => [
    segment,
    section as AdminSystemSection,
  ]),
);

export function resolveAdminPanelFromPath(pathname: string): AdminPanel {
  const normalized = normalizePath(pathname, "/admin");
  if (normalized === "/admin") return "overview";
  if (normalized === "/admin/external-share") return "system";
  const segment = normalized.match(/^\/admin\/([^/]+)$/)?.[1];
  if (segment === "system" || normalized.startsWith("/admin/system/")) {
    return "system";
  }
  return segment ? (panelsBySegment.get(segment) ?? "overview") : "overview";
}

export function getAdminPanelPath(panel: AdminPanel) {
  return panel === "overview" ? "/admin" : `/admin/${panelSegments[panel]}`;
}

export function resolveAdminSystemSectionFromPath(
  pathname: string,
): AdminSystemSection {
  const normalized = normalizePath(pathname, "/admin/system");
  if (normalized === "/admin/external-share") return "external-share";
  const segment = normalized.match(/^\/admin\/system\/([^/]+)$/)?.[1];
  return segment
    ? (systemSectionsBySegment.get(segment) ?? "platform")
    : "platform";
}

export function getAdminSystemSectionPath(section: AdminSystemSection) {
  return section === "platform"
    ? "/admin/system"
    : `/admin/system/${systemSectionSegments[section]}`;
}

export function getAdminSystemSectionScope(
  section: AdminSystemSection,
  current: AdminScope,
) {
  return section === "integrity" && current.kind === "system"
    ? ({ kind: "all" } as const)
    : current;
}

export function buildAdminUrl(path: string, scope: AdminScope) {
  const hashIndex = path.indexOf("#");
  const basePath = hashIndex >= 0 ? path.slice(0, hashIndex) : path;
  const hash = hashIndex >= 0 ? path.slice(hashIndex) : "";
  const queryIndex = basePath.indexOf("?");
  const pathname = queryIndex >= 0 ? basePath.slice(0, queryIndex) : basePath;
  const existingQuery = queryIndex >= 0 ? basePath.slice(queryIndex + 1) : "";
  const search = writeAdminScopeSearchParams(
    new URLSearchParams(existingQuery),
    scope,
  );
  return `${pathname}?${search.toString()}${hash}`;
}

export function getAdminPanelScope(panel: AdminPanel, current: AdminScope) {
  if (panel === "status") return { kind: "system" } as const;
  if (panel === "members" && current.kind === "system") {
    return { kind: "all" } as const;
  }
  return current;
}

export function shouldShowAdminGlobalRefresh(
  panel: AdminPanel,
  _systemSection: AdminSystemSection,
) {
  return panel !== "system";
}

export function serializeAdminScope(scope: AdminScope) {
  return scope.kind === "workspace"
    ? `workspace:${scope.workspaceId}`
    : scope.kind;
}

export function adminScopesEqual(left: AdminScope, right: AdminScope) {
  return serializeAdminScope(left) === serializeAdminScope(right);
}

function normalizePath(pathname: string, fallback: string) {
  return pathname.replace(/\/+$/, "") || fallback;
}
