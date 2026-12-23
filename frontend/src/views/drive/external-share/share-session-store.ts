import type { ShareAccessSession } from "@/lib/drive-api";

const SHARE_SESSION_KEY_PREFIX = "icedr.share.session:";
const EXPIRY_SAFETY_MARGIN_MS = 5_000;

function getStorageKey(token: string): string {
  return `${SHARE_SESSION_KEY_PREFIX}${token}`;
}

export function readStoredShareAccessSession(
  token: string,
): ShareAccessSession | null {
  if (!token || typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(getStorageKey(token));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ShareAccessSession | null;
    if (
      !parsed ||
      typeof parsed.sessionId !== "string" ||
      parsed.shareToken !== token ||
      typeof parsed.expiresAt !== "string"
    ) {
      window.sessionStorage.removeItem(getStorageKey(token));
      return null;
    }
    const expiresAtMs = Date.parse(parsed.expiresAt);
    if (!Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now() + EXPIRY_SAFETY_MARGIN_MS) {
      window.sessionStorage.removeItem(getStorageKey(token));
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function writeStoredShareAccessSession(
  token: string,
  session: ShareAccessSession,
): void {
  if (!token || typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(getStorageKey(token), JSON.stringify(session));
  } catch {
    // Ignore private-browsing / quota storage errors.
  }
}

export function clearStoredShareAccessSession(token: string): void {
  if (!token || typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(getStorageKey(token));
  } catch {
    // Ignore storage removal errors.
  }
}
