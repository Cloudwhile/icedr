const localNavigationOrigin = "https://icedr.local";
const postLoginRedirectStorageKey = "icedr_post_login_redirect";

export function resolveAuthNextTarget(next: string) {
  if (
    !next ||
    !next.startsWith("/") ||
    next.startsWith("//") ||
    next.includes("\\")
  ) {
    return "/";
  }

  try {
    const target = new URL(next, localNavigationOrigin);
    if (target.origin !== localNavigationOrigin) return "/";
    if (isAuthRoutePath(target.pathname)) return "/";
    return `${target.pathname}${target.search}${target.hash}`;
  } catch {
    return "/";
  }
}

export function storeAuthPostLoginRedirect(target: string) {
  if (typeof window === "undefined") return;
  const resolved = resolveAuthNextTarget(target);
  try {
    if (resolved === "/") {
      window.sessionStorage.removeItem(postLoginRedirectStorageKey);
    } else {
      window.sessionStorage.setItem(postLoginRedirectStorageKey, resolved);
    }
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}

export function readAuthPostLoginRedirect(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const stored = window.sessionStorage.getItem(postLoginRedirectStorageKey);
    if (!stored) return null;
    const resolved = resolveAuthNextTarget(stored);
    return resolved === "/" ? null : resolved;
  } catch {
    return null;
  }
}

export function clearAuthPostLoginRedirect() {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(postLoginRedirectStorageKey);
  } catch {
    // Ignore storage errors.
  }
}

function isAuthRoutePath(pathname: string) {
  const normalized = (pathname || "/").replace(/\/+$/, "") || "/";
  return (
    normalized === "/login" ||
    normalized === "/register" ||
    normalized === "/forgot-password" ||
    normalized === "/reset-password" ||
    normalized === "/setup" ||
    normalized === "/callback"
  );
}
