import type { PublicSiteSettings } from "@/lib/drive-api";

export const SITE_SETTINGS_CHANGE_EVENT = "icedr:site-settings-change";
const DEFAULT_FAVICON_HREF = "/favicon.png";
const DEFAULT_SITE_NAME = "ICEDR";

function inferIconMimeType(href: string): string {
  const lower = href.trim().toLowerCase();
  if (lower.startsWith("data:image/svg+xml") || lower.endsWith(".svg")) {
    return "image/svg+xml";
  }
  if (lower.startsWith("data:image/webp") || lower.endsWith(".webp")) {
    return "image/webp";
  }
  if (
    lower.startsWith("data:image/jpeg") ||
    lower.endsWith(".jpg") ||
    lower.endsWith(".jpeg")
  ) {
    return "image/jpeg";
  }
  return "image/png";
}

export function syncSiteFavicon(siteSettings: PublicSiteSettings) {
  if (typeof document === "undefined" || !document.head) return;

  const customLogo = siteSettings.authLogoDataUrl?.trim() || "";
  const targetHref = customLogo || DEFAULT_FAVICON_HREF;
  const targetType = inferIconMimeType(targetHref);

  const iconLinks = Array.from(
    document.head.querySelectorAll<HTMLLinkElement>(
      'link[rel="icon"], link[rel="shortcut icon"]',
    ),
  );

  if (iconLinks.length === 0) {
    const link = document.createElement("link");
    link.rel = "icon";
    link.type = targetType;
    link.href = targetHref;
    document.head.appendChild(link);
  } else {
    iconLinks.forEach((link, index) => {
      if (index === 0) {
        link.href = targetHref;
        link.type = targetType;
      } else if (customLogo) {
        link.href = targetHref;
        link.type = targetType;
      } else {
        link.href = link.type === "image/svg+xml" ? "/favicon.svg" : DEFAULT_FAVICON_HREF;
      }
    });
  }

  let appleIcon = document.head.querySelector<HTMLLinkElement>(
    'link[rel="apple-touch-icon"]',
  );
  if (!appleIcon) {
    appleIcon = document.createElement("link");
    appleIcon.rel = "apple-touch-icon";
    document.head.appendChild(appleIcon);
  }
  appleIcon.href = targetHref;

  const resolvedTitle = siteSettings.siteName?.trim() || DEFAULT_SITE_NAME;
  if (resolvedTitle && document.title !== resolvedTitle) {
    document.title = resolvedTitle;
  }
}

export function notifySiteSettingsChanged(siteSettings: PublicSiteSettings) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<PublicSiteSettings>(SITE_SETTINGS_CHANGE_EVENT, {
      detail: siteSettings,
    }),
  );
}
