import { usePathname, useRouter } from "@/compat/navigation";
import type { DriveUserNav } from "@/features/file/model";
import { useLocale, useTranslations } from "@/i18n/react";
import { Suspense, lazy, useEffect, useMemo, type ReactNode } from "react";

const AuthRoute = lazy(() => import("@/views/drive/auth-client").then((m) => ({ default: m.AuthRoute })));
const AdminApp = lazy(() => import("@/views/drive/admin-app").then((m) => ({ default: m.AdminApp })));
const DriveApp = lazy(() => import("@/views/drive/drive-app").then((m) => ({ default: m.DriveApp })));
const ExternalShareRoute = lazy(() => import("@/views/drive/external-share-route").then((m) => ({ default: m.ExternalShareRoute })));
const LegalPageRoute = lazy(() => import("@/views/drive/legal-page").then((m) => ({ default: m.LegalPageRoute })));
const NotFoundRoute = lazy(() => import("@/views/drive/not-found-route").then((m) => ({ default: m.NotFoundRoute })));
const OAuthCallbackRoute = lazy(() => import("@/views/drive/oauth-callback-client").then((m) => ({ default: m.OAuthCallbackRoute })));
const SetupRoute = lazy(() => import("@/views/drive/setup-client").then((m) => ({ default: m.SetupRoute })));

type DocumentTitleParts = {
  title: string;
  subtitle?: string;
};

const driveRouteNavs: Record<string, DriveUserNav> = {
  "/": "drive",
  "/links": "links",
  "/recent": "recent",
  "/settings": "settings",
  "/shared": "shared",
  "/starred": "starred",
  "/tags": "tags",
  "/transfers": "transfers",
  "/trash": "trash",
};

export function App() {
  const pathname = normalizePathname(usePathname());
  const locale = useLocale();
  const t = useTranslations();
  const previewItemId = matchDynamicSegment(pathname, /^\/preview\/([^/]+)$/);
  const shareToken = matchDynamicSegment(pathname, /^\/share\/s\/([^/]+)$/);
  const documentTitle = useMemo(
    () => getDocumentTitleParts(pathname, locale, t),
    [locale, pathname, t],
  );
  useDocumentTitle(documentTitle);

  const driveNav = driveRouteNavs[pathname];
  let content: ReactNode;
  if (driveNav) content = <DriveApp initialActiveNav={driveNav} />;
  else if (pathname === "/dashboard" || pathname === "/files") content = <RedirectTo target="/" />;
  else if (pathname === "/login") content = <AuthRoute mode="login" />;
  else if (pathname === "/register") content = <AuthRoute mode="register" />;
  else if (pathname === "/forgot-password") content = <AuthRoute mode="forgot" />;
  else if (pathname === "/reset-password") content = <AuthRoute mode="reset" />;
  else if (pathname === "/setup") content = <SetupRoute />;
  else if (pathname === "/callback") content = <OAuthCallbackRoute />;
  else if (pathname === "/admin" || pathname.startsWith("/admin/")) content = <AdminApp />;
  else if (pathname === "/settings/external-share") content = <RedirectTo target="/admin/external-share" />;
  else if (pathname === "/privacy") content = <LegalPageRoute documentKey="privacy" />;
  else if (pathname === "/terms") content = <LegalPageRoute documentKey="terms" />;
  else if (previewItemId) content = <DriveApp initialPreviewItemId={previewItemId} />;
  else if (shareToken) content = <ExternalShareRoute token={shareToken} />;
  else content = <NotFoundRoute />;

  return <Suspense fallback={<RouteSuspenseFallback label={t("app.loading")} />}>{content}</Suspense>;
}

function RouteSuspenseFallback({ label }: { label: string }) {
  return (
    <div
      aria-busy="true"
      style={{
        alignItems: "center",
        background: "var(--ui-canvas)",
        color: "var(--ui-text-secondary)",
        display: "flex",
        fontSize: "var(--text-ui-sm)",
        fontWeight: "var(--font-weight-medium)",
        justifyContent: "center",
        minHeight: "100dvh",
        padding: "24px",
        width: "100%",
      }}
    >
      <span>{label}</span>
    </div>
  );
}

function RedirectTo({ target = "/admin" }: { target?: string }) {
  const router = useRouter();
  useEffect(() => {
    const hasQueryOrHash = target.includes("?") || target.includes("#");
    const suffix = hasQueryOrHash
      ? ""
      : `${window.location.search}${window.location.hash}`;
    router.replace(`${target}${suffix}`);
  }, [router, target]);
  return null;
}

function useDocumentTitle({ title, subtitle }: DocumentTitleParts) {
  useEffect(() => {
    const parts = [title, subtitle].filter((part): part is string => Boolean(part?.trim()));
    document.title = parts.length ? `${parts.join(" · ")} · ICEDR` : "ICEDR";
  }, [subtitle, title]);
}

function getDocumentTitleParts(
  pathname: string,
  locale: string,
  t: ReturnType<typeof useTranslations>,
): DocumentTitleParts {
  const driveTitle = getDriveDocumentTitleParts(pathname, t);
  if (driveTitle) return driveTitle;
  const authTitle = getAuthDocumentTitleParts(pathname, t);
  if (authTitle) return authTitle;

  if (pathname === "/setup") return { title: t("setup.title"), subtitle: t("app.workspace") };
  if (pathname === "/callback") return { title: t("auth.oauthCallbackTitle"), subtitle: t("app.workspace") };
  if (pathname === "/privacy") return getLegalDocumentTitleParts("privacy", locale, t);
  if (pathname === "/terms") return getLegalDocumentTitleParts("terms", locale, t);
  if (pathname === "/admin" || pathname.startsWith("/admin/")) return getAdminDocumentTitleParts(pathname, t);
  if (matchDynamicSegment(pathname, /^\/preview\/([^/]+)$/)) return { title: t("preview.title"), subtitle: t("nav.drive") };
  if (matchDynamicSegment(pathname, /^\/share\/s\/([^/]+)$/)) return { title: t("share.title"), subtitle: t("share.secureShare") };

  return { title: t("notFound.title") };
}

function getDriveDocumentTitleParts(
  pathname: string,
  t: ReturnType<typeof useTranslations>,
): DocumentTitleParts | null {
  const nav = driveRouteNavs[pathname];
  if (!nav) return null;
  if (nav === "links") return { title: t("links.pageTitle"), subtitle: t("nav.links") };
  if (nav === "transfers") return { title: t("transfers.title"), subtitle: t("transfers.subtitle") };
  if (nav === "settings") return { title: t("settings.profile"), subtitle: t("settings.profileSubtitle") };
  return { title: t(`nav.${nav}`), subtitle: t("app.workspace") };
}

function getAuthDocumentTitleParts(
  pathname: string,
  t: ReturnType<typeof useTranslations>,
): DocumentTitleParts | null {
  if (pathname === "/login") return { title: t("auth.loginTitle"), subtitle: t("auth.loginDescription") };
  if (pathname === "/register") return { title: t("auth.registerTitle"), subtitle: t("auth.registerDescription") };
  if (pathname === "/forgot-password") return { title: t("auth.forgotTitle"), subtitle: t("auth.forgotDescription") };
  if (pathname === "/reset-password") return { title: t("auth.resetTitle"), subtitle: t("auth.resetDescription") };
  return null;
}

function getAdminDocumentTitleParts(
  pathname: string,
  t: ReturnType<typeof useTranslations>,
): DocumentTitleParts {
  if (pathname === "/admin/members") {
    return {
      title: t("admin.members.title"),
      subtitle: t("admin.members.subtitle"),
    };
  }
  if (pathname === "/admin/audit") return { title: t("audit.title"), subtitle: t("audit.subtitle") };
  if (pathname === "/admin/status") {
    return {
      title: t("settings.systemStatus"),
      subtitle: t("settings.systemStatusSubtitle"),
    };
  }
  if (
    pathname === "/admin/external-share" ||
    pathname === "/admin/system/external-share"
  ) {
    return { title: t("admin.externalLinkPolicy"), subtitle: t("admin.externalLinkPolicySubtitle") };
  }
  if (pathname === "/admin/system/integrity") {
    return { title: t("storageIntegrity.title"), subtitle: t("storageIntegrity.subtitle") };
  }
  if (pathname === "/admin/system/storage") {
    return { title: t("settings.storagePolicy"), subtitle: t("settings.storagePolicySubtitle") };
  }
  if (pathname === "/admin/system/oauth") {
    return { title: t("admin.oauthSettings"), subtitle: t("settings.oauthSettingsSubtitle") };
  }
  if (pathname === "/admin/system/lifecycle") {
    return { title: t("settings.lifecyclePolicy"), subtitle: t("settings.lifecyclePolicySubtitle") };
  }
  if (pathname === "/admin/system" || pathname === "/admin/system/platform") {
    return { title: t("settings.systemPlatform"), subtitle: t("settings.systemPlatformSubtitle") };
  }
  return { title: t("admin.overview"), subtitle: t("admin.overviewSubtitle") };
}

function getLegalDocumentTitleParts(
  documentKey: "privacy" | "terms",
  _locale: string,
  t: ReturnType<typeof useTranslations>,
): DocumentTitleParts {
  void _locale;
  return {
    subtitle: t(`legal.documents.${documentKey}.subtitle`),
    title: t(`legal.documents.${documentKey}.title`),
  };
}

function normalizePathname(pathname: string) {
  if (!pathname || pathname === "/") return "/";
  return pathname.replace(/\/+$/, "") || "/";
}

function matchDynamicSegment(pathname: string, pattern: RegExp) {
  const match = pathname.match(pattern);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}
