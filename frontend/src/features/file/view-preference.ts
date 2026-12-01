import { safeGetLocalStorage, safeSetLocalStorage } from "@/lib/safe-storage";

export type DriveViewPreference = "list" | "grid";

const storageKey = "icedr.ui.viewMode";

export function readViewPreference(): DriveViewPreference {
  return safeGetLocalStorage(storageKey) === "grid" ? "grid" : "list";
}

export function persistViewPreference(mode: DriveViewPreference) {
  safeSetLocalStorage(storageKey, mode);
}
