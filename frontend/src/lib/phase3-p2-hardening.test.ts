import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { validateDriveFileName } from "@/features/file/file-name-policy";
import { getFolderPath, type DriveItem } from "@/features/file/model";
import { getLocaleDocument, translateLocaleMessage } from "@/i18n/messages";
import { buildApiUrl, requestDriveApi } from "./drive-api-client";
import {
  safeGetLocalStorage,
  safeRemoveLocalStorage,
  safeSetLocalStorage,
} from "./safe-storage";

function flattenKeys(record: Record<string, unknown>, prefix = ""): string[] {
  const keys: string[] = [];
  for (const [key, value] of Object.entries(record)) {
    const next = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      keys.push(...flattenKeys(value as Record<string, unknown>, next));
    } else {
      keys.push(next);
    }
  }
  return keys.sort();
}

describe("Phase 3 P2 frontend hardening", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("rejects Unicode BiDi/RTLO control characters in file names", () => {
    expect(validateDriveFileName("invoice\u202Egpj.exe")).toMatchObject({
      code: "invalid-characters",
      ok: false,
    });
    expect(validateDriveFileName("notes\u2066.txt")).toMatchObject({
      code: "invalid-characters",
      ok: false,
    });
  });

  it("guards getFolderPath against cyclic folder references", () => {
    const folderA = { id: "a", name: "A", parentId: "b" } as DriveItem;
    const folderB = { id: "b", name: "B", parentId: "a" } as DriveItem;
    const path = getFolderPath("a", [folderA, folderB]);
    expect(path.map((item) => item.id)).toEqual(["b", "a"]);
  });

  it("matches /api prefix strictly, omits Content-Type on GET, and handles empty responses", async () => {
    expect(buildApiUrl("/api/health")).toBe("/api/health");
    expect(buildApiUrl("/apiv2/items")).toBe("/api/apiv2/items");

    const fetchMock = vi.fn().mockResolvedValue(new Response("", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(requestDriveApi("/health", { method: "GET" }, { auth: "none" })).resolves.toBeUndefined();
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(new Headers(init.headers).has("Content-Type")).toBe(false);
  });

  it("handles browser storage exceptions gracefully via safeStorage", () => {
    const getSpy = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Blocked", "SecurityError");
    });
    const setSpy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("QuotaExceeded", "QuotaExceededError");
    });
    const removeSpy = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new DOMException("Blocked", "SecurityError");
    });

    expect(safeGetLocalStorage("k")).toBeNull();
    expect(safeSetLocalStorage("k", "v")).toBe(false);
    expect(safeRemoveLocalStorage("k")).toBe(false);

    getSpy.mockRestore();
    setSpy.mockRestore();
    removeSpy.mockRestore();
  });

  it("maintains full i18n key parity between en_US and zh_CN including auth.oauthCompleted and unified legal keys", () => {
    const enKeys = flattenKeys(getLocaleDocument("en").messages);
    const zhKeys = flattenKeys(getLocaleDocument("zh").messages);

    expect(enKeys).toEqual(zhKeys);
    expect(enKeys).toContain("auth.oauthCompleted");
    expect(enKeys).toContain("legal.documents.terms.title");
    expect(enKeys).toContain("legal.documents.privacy.title");
    expect(translateLocaleMessage("fr" as never, "legal.documents.terms.title")).toBe("Terms of Service");
    expect(translateLocaleMessage("zh", "legal.documents.terms.title")).toBe("用户协议");
  });
});
