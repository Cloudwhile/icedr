import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createShareAccountAccessSession } from "./drive-api-files";
import {
  clearCachedAdminStepUpToken,
  clearStoredAuthToken,
  getCachedAdminStepUpToken,
  getStoredAuthToken,
  registerDriveApiStepUpHandler,
  requestDriveApi,
  resetDriveApiAuthExpiredNotification,
  setStoredAuthToken,
  subscribeDriveApiAuthExpired,
} from "./drive-api-client";

function unauthorizedResponse(code = "AUTH_SESSION_INVALID") {
  return Response.json(
    {
      code,
      message: "Authentication is required",
      statusCode: 401,
    },
    { status: 401 },
  );
}

describe("drive api authentication policy", () => {
  beforeEach(() => {
    window.localStorage.clear();
    clearStoredAuthToken();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("lets the share page handle expiry after clearing the stale token", async () => {
    setStoredAuthToken("expired-share-token");
    const listener = vi.fn();
    const unsubscribe = subscribeDriveApiAuthExpired(listener);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(unauthorizedResponse()));
    await expect(createShareAccountAccessSession("share-token")).rejects.toMatchObject({ status: 401 });
    expect(getStoredAuthToken()).toBeNull();
    expect(listener).not.toHaveBeenCalled();
    unsubscribe();
  });

  it("keeps a newer login when share verification returns an old 401", async () => {
    setStoredAuthToken("old-share-token");
    let finish!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; })));
    const request = createShareAccountAccessSession("share-token");
    setStoredAuthToken("new-login");
    finish(unauthorizedResponse());
    await expect(request).rejects.toMatchObject({ status: 401 });
    expect(getStoredAuthToken()).toBe("new-login");
  });

  it("invalidates one protected session for concurrent 401 responses", async () => {
    setStoredAuthToken("token-a");
    const listener = vi.fn();
    const unsubscribe = subscribeDriveApiAuthExpired(listener);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(() => Promise.resolve(unauthorizedResponse())),
    );

    const results = await Promise.allSettled([
      requestDriveApi("/workspaces"),
      requestDriveApi("/file-nodes"),
    ]);

    expect(results.every((result) => result.status === "rejected")).toBe(true);
    expect(getStoredAuthToken()).toBeNull();
    expect(listener).toHaveBeenCalledOnce();
    expect(listener).toHaveBeenCalledWith({ hadToken: true });
    unsubscribe();
  });

  it("can notify again after an authentication entry route ignores the event", async () => {
    const listener = vi.fn(() => resetDriveApiAuthExpiredNotification());
    const unsubscribe = subscribeDriveApiAuthExpired(listener);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(unauthorizedResponse()));

    await expect(requestDriveApi("/workspaces")).rejects.toMatchObject({
      status: 401,
    });
    await expect(requestDriveApi("/workspaces")).rejects.toMatchObject({
      status: 401,
    });

    expect(listener).toHaveBeenCalledTimes(2);
    expect(listener).toHaveBeenNthCalledWith(1, { hadToken: false });
    expect(listener).toHaveBeenNthCalledWith(2, { hadToken: false });
    unsubscribe();
  });

  it("does not let an old request clear a newly stored session", async () => {
    setStoredAuthToken("token-a");
    const listener = vi.fn();
    const unsubscribe = subscribeDriveApiAuthExpired(listener);
    let resolveRequest!: (response: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(
        () =>
          new Promise<Response>((resolve) => {
            resolveRequest = resolve;
          }),
      ),
    );

    const request = requestDriveApi("/workspaces");
    setStoredAuthToken("token-b");
    resolveRequest(unauthorizedResponse());
    await expect(request).rejects.toMatchObject({ status: 401 });

    expect(getStoredAuthToken()).toBe("token-b");
    expect(listener).not.toHaveBeenCalled();
    unsubscribe();
  });

  it("clears an optional session probe without publishing a redirect event", async () => {
    setStoredAuthToken("token-a");
    const listener = vi.fn();
    const unsubscribe = subscribeDriveApiAuthExpired(listener);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(unauthorizedResponse()));

    await expect(
      requestDriveApi("/auth/me", undefined, {
        auth: "optional",
        unauthorized: "session",
      }),
    ).rejects.toMatchObject({ status: 401 });

    expect(getStoredAuthToken()).toBeNull();
    expect(listener).not.toHaveBeenCalled();
    unsubscribe();
  });

  it("keeps reauthentication failures inside their request flow", async () => {
    setStoredAuthToken("token-a");
    const listener = vi.fn();
    const unsubscribe = subscribeDriveApiAuthExpired(listener);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(unauthorizedResponse("AUTH_REAUTH_FAILED")),
    );

    await expect(
      requestDriveApi(
        "/auth/security/reauth/password",
        { method: "POST" },
        { unauthorized: "reauth" },
      ),
    ).rejects.toMatchObject({ code: "AUTH_REAUTH_FAILED", status: 401 });

    expect(getStoredAuthToken()).toBe("token-a");
    expect(listener).not.toHaveBeenCalled();
    unsubscribe();
  });

  it("invalidates the main session during a reauthentication request", async () => {
    setStoredAuthToken("token-a");
    const listener = vi.fn();
    const unsubscribe = subscribeDriveApiAuthExpired(listener);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(unauthorizedResponse("AUTH_SESSION_EXPIRED")),
    );

    await expect(
      requestDriveApi(
        "/auth/security/reauth/password",
        { method: "POST" },
        { unauthorized: "reauth" },
      ),
    ).rejects.toMatchObject({ code: "AUTH_SESSION_EXPIRED", status: 401 });

    expect(getStoredAuthToken()).toBeNull();
    expect(listener).toHaveBeenCalledOnce();
    expect(listener).toHaveBeenCalledWith({ hadToken: true });
    unsubscribe();
  });

  it("does not attach the stored session to public requests", async () => {
    setStoredAuthToken("token-a");
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);

    await requestDriveApi("/auth/login", { method: "POST" }, { auth: "none" });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(new Headers(init.headers).has("Authorization")).toBe(false);
    expect(getStoredAuthToken()).toBe("token-a");
  });

  it("prompts for Sudo Mode on 403 AUTH_REAUTH_REQUIRED, caches token for 5 minutes, and retries once", async () => {
    setStoredAuthToken("admin-session-token");
    clearCachedAdminStepUpToken();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json(
          {
            code: "AUTH_REAUTH_REQUIRED",
            message: "Recent security re-authentication is required",
            purpose: "admin-security",
          },
          { status: 403 },
        ),
      )
      .mockResolvedValueOnce(Response.json({ ok: true }))
      .mockResolvedValueOnce(Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);

    const stepUpHandler = vi.fn().mockResolvedValue({
      expiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
      method: "password",
      purpose: "admin-security",
      token: "sudo-token-123",
    });
    const unregister = registerDriveApiStepUpHandler(stepUpHandler);

    try {
      await expect(
        requestDriveApi("/auth/settings", {
          body: JSON.stringify({ localEnabled: true }),
          method: "PATCH",
        }),
      ).resolves.toEqual({ ok: true });

      expect(stepUpHandler).toHaveBeenCalledTimes(1);
      expect(stepUpHandler).toHaveBeenCalledWith("admin-security");
      expect(getCachedAdminStepUpToken()).toBe("sudo-token-123");

      const [, retryInit] = fetchMock.mock.calls[1] as [string, RequestInit];
      expect(new Headers(retryInit.headers).get("X-Step-Up-Token")).toBe(
        "sudo-token-123",
      );

      // Subsequent mutating request reuses cached Sudo token without re-prompting.
      await expect(
        requestDriveApi("/mail/settings", {
          body: JSON.stringify({ enabled: true }),
          method: "PATCH",
        }),
      ).resolves.toEqual({ ok: true });
      expect(stepUpHandler).toHaveBeenCalledTimes(1);
      const [, thirdInit] = fetchMock.mock.calls[2] as [string, RequestInit];
      expect(new Headers(thirdInit.headers).get("X-Step-Up-Token")).toBe(
        "sudo-token-123",
      );

      // Clearing auth session revokes the cached Sudo token immediately.
      clearStoredAuthToken();
      expect(getCachedAdminStepUpToken()).toBeNull();
    } finally {
      unregister();
    }
  });
});
