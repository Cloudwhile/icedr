"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "@/compat/navigation";
import { showAppToast } from "@/components/ui/app-toast-store";
import {
  createDownloadPreparationKey,
  prepareDownload,
} from "@/components/ui/download-preparation-store";
import { isValidEmailAddress } from "@/features/auth/auth-input-validation";
import { storeAuthPostLoginRedirect } from "@/features/auth/auth-navigation";
import {
  createSharedPreviewIntent,
  downloadSharedDriveItem,
  type PreviewIntentResponse,
} from "@/features/file/actions";
import type { DriveItem } from "@/features/file/model";
import { canOpenFilePreview } from "@/features/file/open-with";
import {
  formatShareEmailCooldownMessage,
  resolveShareEmailAccessError,
  type ShareEmailAccessAction,
  type ShareEmailAccessCooldown,
} from "@/features/share/email-access-errors";
import type { RegisteredShare } from "@/features/share/registry";
import {
  clearStoredAuthToken,
  createShareAccountAccessSession,
  createShareAnonymousAccessSession,
  DriveApiError,
  fetchCurrentUser,
  getDriveApiErrorMessage,
  getStoredAuthToken,
  isAuthExpiredApiError,
  sendShareEmailCode,
  verifyShareEmailCode,
  verifySharePasscode,
  type AuthUser,
  type ShareAccessSession,
} from "@/lib/drive-api";
import {
  getSharePolicyExperience,
  isShareContentLocked,
  resolveShareAuthRequirements,
  type DriveTranslator,
  type ShareAuthMethod,
  type VisitorAccessAction,
  type VisitorLevel,
  type VisitorStage,
} from "./external-share-policy-utils";
import {
  clearStoredShareAccessSession,
  readStoredShareAccessSession,
  writeStoredShareAccessSession,
} from "./share-session-store";

export type ExternalShareFeedback = {
  message: string;
  tone: "error" | "info" | "success";
};

export type ShareAuthNotice = {
  message: string;
  tone: "error" | "info" | "success";
};

function computeRemainingSeconds(session: ShareAccessSession) {
  const availableAtMs = Date.parse(session.availableAt);
  if (Number.isFinite(availableAtMs)) {
    return {
      seconds: Math.max(0, Math.ceil((availableAtMs - Date.now()) / 1000)),
      targetMs: availableAtMs,
    };
  }
  const seconds = Math.max(0, Math.ceil(session.waitSeconds));
  return {
    seconds,
    targetMs: Date.now() + seconds * 1000,
  };
}

function mapSessionIdentityToVisitorLevel(
  identityType: ShareAccessSession["identityType"],
): VisitorLevel {
  if (identityType === "ica" || identityType === "workspace") return "ica";
  if (identityType === "email") return "email";
  if (identityType === "passcode") return "passcode";
  return "anonymous";
}

export function useExternalShareAuth({
  onOpenPreview,
  onRefreshShare,
  onTerminalShareError,
  registeredShare,
  t,
}: {
  onOpenPreview: (payload: {
    intent: PreviewIntentResponse | null;
    item: DriveItem;
  }) => void;
  onRefreshShare: (accessSessionId: string) => Promise<RegisteredShare | undefined>;
  onTerminalShareError: (error: unknown) => boolean;
  registeredShare: RegisteredShare;
  t: DriveTranslator;
}) {
  const router = useRouter();
  const requirements = useMemo(
    () => resolveShareAuthRequirements(registeredShare),
    [registeredShare],
  );

  const initialStoredSession = useMemo(
    () => readStoredShareAccessSession(registeredShare.token),
    [registeredShare.token],
  );
  const initialWait = useMemo(
    () => (initialStoredSession ? computeRemainingSeconds(initialStoredSession) : null),
    [initialStoredSession],
  );

  const [stage, setStage] = useState<VisitorStage>(() => {
    if (initialStoredSession) {
      return initialWait && initialWait.seconds > 0 ? "waiting" : "download";
    }
    if (requirements.requiresPasscode) return "passcode";
    return "choose";
  });
  const [visitorLevel, setVisitorLevel] = useState<VisitorLevel>(() =>
    initialStoredSession
      ? mapSessionIdentityToVisitorLevel(initialStoredSession.identityType)
      : "anonymous",
  );
  const [email, setEmail] = useState(() => initialStoredSession?.email ?? "");
  const [code, setCode] = useState("");
  const [passcode, setPasscode] = useState("");
  const [passcodeStatus, setPasscodeStatus] = useState<ShareAuthNotice | null>(null);
  const [authMethod, setAuthMethod] = useState<ShareAuthMethod>(() =>
    requirements.requiresPasscode ? "passcode" : "email",
  );
  const [emailStatus, setEmailStatus] = useState<ShareAuthNotice | null>(null);
  const [emailCooldowns, setEmailCooldowns] = useState<
    Partial<Record<ShareEmailAccessAction, ShareEmailAccessCooldown>>
  >({});
  const [remaining, setRemaining] = useState(() => initialWait?.seconds ?? 0);
  const [waitUntilMs, setWaitUntilMs] = useState<number | null>(() =>
    initialWait && initialWait.seconds > 0 ? initialWait.targetMs : null,
  );
  const [accessItem, setAccessItem] = useState<DriveItem | null>(null);
  const [accessAction, setAccessAction] = useState<VisitorAccessAction>("download");
  const [authOpen, setAuthOpen] = useState(false);
  const [feedback, setFeedback] = useState<ExternalShareFeedback | null>(null);
  const [accessSessionId, setAccessSessionId] = useState<string | null>(
    () => initialStoredSession?.sessionId ?? null,
  );
  const [accessSession, setAccessSession] = useState<ShareAccessSession | null>(
    () => initialStoredSession,
  );
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const actionBusyRef = useRef(false);
  const verificationPendingRef = useRef(false);
  const refreshingAccessSessionId = useRef<string | null>(null);

  const identityVerified =
    Boolean(accessSessionId) ||
    stage === "verified" ||
    stage === "waiting" ||
    stage === "download";
  const accessReady = identityVerified && remaining <= 0;
  const sendCooldownSeconds = emailCooldowns.send?.remainingSeconds ?? 0;
  const verifyCooldownSeconds = emailCooldowns.verify?.remainingSeconds ?? 0;
  const activeEmailCooldown =
    stage === "code"
      ? (emailCooldowns.verify ?? emailCooldowns.send)
      : emailCooldowns.send;
  const visibleEmailStatus: ShareAuthNotice | null = activeEmailCooldown
    ? {
        message: formatShareEmailCooldownMessage(activeEmailCooldown, t),
        tone: "error",
      }
    : emailStatus;

  const effectiveVisitorLevel: VisitorLevel = identityVerified
    ? visitorLevel
    : requirements.requiresAuthenticatedAccount
      ? "ica"
      : requirements.requiresPasscode
        ? "passcode"
        : requirements.requiresEmailVerification
          ? "email"
          : "anonymous";

  const experience = useMemo(
    () =>
      getSharePolicyExperience(
        registeredShare,
        effectiveVisitorLevel,
        accessSession,
        t,
      ),
    [accessSession, effectiveVisitorLevel, registeredShare, t],
  );
  const contentLocked = isShareContentLocked(registeredShare);

  const showVisitorFeedback = useCallback(
    (nextFeedback: ExternalShareFeedback) => {
      setFeedback(nextFeedback);
      if (nextFeedback.tone === "error") {
        showAppToast({
          dedupeKey: `external-share-error:${nextFeedback.message}`,
          duration: 6000,
          title: nextFeedback.message,
          tone: "error",
        });
      }
    },
    [],
  );

  const persistSession = useCallback(
    (session: ShareAccessSession) => {
      writeStoredShareAccessSession(registeredShare.token, session);
    },
    [registeredShare.token],
  );

  const clearSessionState = useCallback(() => {
    clearStoredShareAccessSession(registeredShare.token);
    refreshingAccessSessionId.current = null;
    setAccessSessionId(null);
    setAccessSession(null);
    setVisitorLevel("anonymous");
    setRemaining(0);
    setWaitUntilMs(null);
  }, [registeredShare.token]);

  useEffect(() => {
    if (stage !== "waiting") return;
    const targetMs = waitUntilMs ?? Date.now();
    const syncRemaining = () => {
      const nextSeconds = Math.max(0, Math.ceil((targetMs - Date.now()) / 1000));
      setRemaining(nextSeconds);
      if (nextSeconds <= 0) {
        setWaitUntilMs(null);
        setStage("download");
      }
    };
    syncRemaining();
    const id = window.setInterval(syncRemaining, 500);
    return () => window.clearInterval(id);
  }, [stage, waitUntilMs]);

  useEffect(() => {
    if (!feedback) return;
    const delayMs = feedback.tone === "error" ? 6500 : 3500;
    const timer = window.setTimeout(() => setFeedback(null), delayMs);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  const hasEmailCooldown = Boolean(emailCooldowns.send || emailCooldowns.verify);
  useEffect(() => {
    if (!hasEmailCooldown) return;
    const timer = window.setInterval(() => {
      setEmailCooldowns((current) => {
        const next: Partial<
          Record<ShareEmailAccessAction, ShareEmailAccessCooldown>
        > = {};
        for (const action of ["send", "verify"] as const) {
          const cooldown = current[action];
          if (!cooldown || cooldown.remainingSeconds <= 1) continue;
          next[action] = {
            ...cooldown,
            remainingSeconds: cooldown.remainingSeconds - 1,
          };
        }
        return next;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [hasEmailCooldown]);

  useEffect(() => {
    let cancelled = false;
    void fetchCurrentUser({ auth: "optional" })
      .then((user) => {
        if (!cancelled) setCurrentUser(user);
      })
      .catch(() => {
        if (!cancelled) setCurrentUser(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const openDefaultAuthPrompt = useCallback(() => {
    setCode("");
    setEmailStatus(null);
    setPasscodeStatus(null);
    if (requirements.requiresPasscode) {
      if (requirements.requiresAuthenticatedAccount && !currentUser) {
        setAuthMethod("account");
        setStage("choose");
      } else {
        setAuthMethod("passcode");
        setStage("passcode");
      }
      setAuthOpen(true);
      return;
    }
    const nextAuthMethod: ShareAuthMethod =
      requirements.requiresAuthenticatedAccount || currentUser
        ? "account"
        : "email";
    setAuthMethod(nextAuthMethod);
    setStage(nextAuthMethod === "account" ? "choose" : "email");
    setAuthOpen(true);
  }, [
    currentUser,
    requirements.requiresAuthenticatedAccount,
    requirements.requiresPasscode,
  ]);

  const resetExpiredAccessSession = useCallback(
    (error: unknown) => {
      if (
        !(error instanceof DriveApiError) ||
        (error.status !== 403 &&
          error.code !== "SHARE_ACCESS_SESSION_INVALID" &&
          error.code !== "SHARE_ACCESS_SESSION_REQUIRED" &&
          error.code !== "SHARE_PASSCODE_REQUIRED" &&
          error.code !== "SHARE_ACCOUNT_REQUIRED")
      ) {
        return false;
      }
      clearSessionState();
      openDefaultAuthPrompt();
      return true;
    },
    [clearSessionState, openDefaultAuthPrompt],
  );

  const refreshShareContent = useCallback(async () => {
    if (
      !accessSessionId ||
      remaining > 0 ||
      refreshingAccessSessionId.current === accessSessionId
    ) {
      return;
    }
    refreshingAccessSessionId.current = accessSessionId;
    try {
      const refreshedShare = await onRefreshShare(accessSessionId);
      if (!refreshedShare || isShareContentLocked(refreshedShare)) {
        clearSessionState();
        showVisitorFeedback({ message: t("share.unavailable"), tone: "error" });
      }
    } catch (error) {
      refreshingAccessSessionId.current = null;
      resetExpiredAccessSession(error);
      showVisitorFeedback({
        message: getDriveApiErrorMessage(error, t, {
          fallbackKey: "share.unavailable",
          scope: "share",
        }),
        tone: "error",
      });
    }
  }, [
    accessSessionId,
    clearSessionState,
    onRefreshShare,
    remaining,
    resetExpiredAccessSession,
    showVisitorFeedback,
    t,
  ]);

  useEffect(() => {
    if (!contentLocked || !accessSessionId || remaining > 0) return;
    const timer = window.setTimeout(() => {
      void refreshShareContent();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [accessSessionId, contentLocked, refreshShareContent, remaining]);

  const redirectToLogin = useCallback(() => {
    storeAuthPostLoginRedirect(
      `${window.location.pathname}${window.location.search}${window.location.hash}`,
    );
    router.replace("/login");
  }, [router]);

  const executeVisitorAction = useCallback(
    (
      targetItem: DriveItem | null,
      targetAction: VisitorAccessAction,
      sessionIdOverride: string | null = accessSessionId,
    ) => {
      if (actionBusyRef.current) return;
      if (!targetItem) {
        setAuthOpen(false);
        void refreshShareContent();
        return;
      }
      if (targetAction === "preview" && !canOpenFilePreview(targetItem)) {
        onOpenPreview({ intent: null, item: targetItem });
        setAuthOpen(false);
        return;
      }
      const actionPromise =
        targetAction === "download"
          ? prepareDownload(
              {
                key: createDownloadPreparationKey(
                  JSON.stringify([
                    "share",
                    registeredShare.token,
                    sessionIdOverride ?? null,
                  ]),
                  [targetItem.id],
                ),
                label: t("app.preparingDownload", { name: targetItem.name }),
              },
              () =>
                downloadSharedDriveItem(
                  registeredShare.token,
                  targetItem,
                  sessionIdOverride ?? undefined,
                ),
            )?.then(() => {
              showVisitorFeedback({ message: t("app.downloaded"), tone: "success" });
            })
          : createSharedPreviewIntent(
              registeredShare.token,
              targetItem.id,
              sessionIdOverride ?? undefined,
            ).then((intent) => {
              onOpenPreview({ intent, item: targetItem });
            });

      if (!actionPromise) return;
      actionBusyRef.current = true;
      setActionBusy(true);
      void actionPromise
        .then(() => setAuthOpen(false))
        .catch((error) => {
          if (onTerminalShareError(error)) return;
          resetExpiredAccessSession(error);
          showVisitorFeedback({
            message: getDriveApiErrorMessage(error, t, {
              fallbackKey:
                targetAction === "download"
                  ? "share.downloadFailed"
                  : "preview.loadFailedTitle",
              scope: "share",
            }),
            tone: "error",
          });
        })
        .finally(() => {
          actionBusyRef.current = false;
          setActionBusy(false);
        });
    },
    [
      accessSessionId,
      onOpenPreview,
      onTerminalShareError,
      refreshShareContent,
      registeredShare.token,
      resetExpiredAccessSession,
      showVisitorFeedback,
      t,
    ],
  );

  const requestVisitorAction = useCallback(
    (item: DriveItem | null, action: VisitorAccessAction) => {
      if (item && action === "download" && !registeredShare.allowDownload) {
        showVisitorFeedback({ message: t("share.downloadBlocked"), tone: "error" });
        return;
      }
      if (item && action === "preview" && !registeredShare.allowPreview) {
        showAppToast({
          dedupeKey: `share-preview-blocked-${registeredShare.token}-${item.id}`,
          title: t("share.previewBlocked"),
          tone: "info",
        });
        return;
      }
      setAccessItem(item);
      setAccessAction(action);

      if (!requirements.accessSessionRequired) {
        setVisitorLevel("anonymous");
        setRemaining(0);
        setWaitUntilMs(null);
        setStage("download");
        executeVisitorAction(item, action, null);
        return;
      }
      if (Boolean(accessSessionId) && remaining <= 0) {
        setStage("download");
        executeVisitorAction(item, action, accessSessionId);
        return;
      }
      if (Boolean(accessSessionId) && remaining > 0) {
        setStage("waiting");
        setAuthOpen(true);
        return;
      }
      if (requirements.requiresPasscode) {
        openDefaultAuthPrompt();
        return;
      }
      if (requirements.requiresAuthenticatedAccount) {
        if (!currentUser) {
          setCode("");
          setEmailStatus(null);
          setAuthMethod("account");
          setStage("choose");
          setAuthOpen(true);
          return;
        }
        if (authBusy) return;
        setAuthBusy(true);
        void createShareAccountAccessSession(registeredShare.token)
          .then((session) => {
            const waitInfo = computeRemainingSeconds(session);
            persistSession(session);
            setAccessSessionId(session.sessionId);
            setAccessSession(session);
            setVisitorLevel("ica");
            setRemaining(waitInfo.seconds);
            setWaitUntilMs(waitInfo.seconds > 0 ? waitInfo.targetMs : null);
            if (waitInfo.seconds > 0) {
              setStage("waiting");
              setAuthOpen(true);
            } else {
              setStage("download");
              executeVisitorAction(item, action, session.sessionId);
            }
          })
          .catch((error) => {
            showVisitorFeedback({
              message: getDriveApiErrorMessage(error, t, {
                fallbackKey: "share.icaUnavailable",
                scope: "share",
              }),
              tone: "error",
            });
            setAuthMethod("account");
            setStage("choose");
            setAuthOpen(true);
          })
          .finally(() => setAuthBusy(false));
        return;
      }
      if (!requirements.requiresEmailVerification) {
        if (authBusy) return;
        setAuthBusy(true);
        const startSession = currentUser
          ? createShareAccountAccessSession(registeredShare.token)
              .then((session) => ({
                level: "ica" as VisitorLevel,
                session,
              }))
              .catch(() =>
                createShareAnonymousAccessSession(registeredShare.token).then(
                  (session) => ({
                    level: "anonymous" as VisitorLevel,
                    session,
                  }),
                ),
              )
          : createShareAnonymousAccessSession(registeredShare.token).then(
              (session) => ({
                level: "anonymous" as VisitorLevel,
                session,
              }),
            );
        void startSession
          .then(({ level, session }) => {
            const waitInfo = computeRemainingSeconds(session);
            persistSession(session);
            setAccessSessionId(session.sessionId);
            setAccessSession(session);
            setVisitorLevel(level);
            setRemaining(waitInfo.seconds);
            setWaitUntilMs(waitInfo.seconds > 0 ? waitInfo.targetMs : null);
            if (waitInfo.seconds > 0) {
              setStage("waiting");
              setAuthOpen(true);
            } else {
              setStage("download");
              executeVisitorAction(item, action, session.sessionId);
            }
          })
          .catch((error) => {
            showVisitorFeedback({
              message: getDriveApiErrorMessage(error, t, {
                fallbackKey: "share.unavailable",
                scope: "share",
              }),
              tone: "error",
            });
          })
          .finally(() => setAuthBusy(false));
        return;
      }

      setAuthOpen(true);
      setCode("");
      setEmailStatus(null);
      if (!accessSessionId) setAccessSession(null);
      setRemaining(experience.waitSeconds);
      setWaitUntilMs(null);
      const nextAuthMethod: ShareAuthMethod = currentUser ? "account" : "email";
      setAuthMethod(nextAuthMethod);
      setStage(nextAuthMethod === "account" ? "choose" : "email");
    },
    [
      accessSessionId,
      authBusy,
      currentUser,
      executeVisitorAction,
      experience.waitSeconds,
      openDefaultAuthPrompt,
      persistSession,
      registeredShare.allowDownload,
      registeredShare.allowPreview,
      registeredShare.token,
      remaining,
      requirements.accessSessionRequired,
      requirements.requiresAuthenticatedAccount,
      requirements.requiresEmailVerification,
      requirements.requiresPasscode,
      showVisitorFeedback,
      t,
    ],
  );

  const sendCode = useCallback(() => {
    const normalizedEmail = email.trim().toLowerCase();
    if (!isValidEmailAddress(normalizedEmail) || sendCooldownSeconds > 0) return;
    setAuthBusy(true);
    setEmail(normalizedEmail);
    setCode("");
    setEmailStatus(null);
    void sendShareEmailCode(registeredShare.token, normalizedEmail)
      .then(() => {
        setStage("code");
        setEmailStatus({ message: t("share.codeSent"), tone: "success" });
      })
      .catch((error) => {
        const result = resolveShareEmailAccessError(error, "send", t);
        if (result.cooldown) {
          setEmailCooldowns((current) => ({ ...current, send: result.cooldown }));
          setEmailStatus(null);
        } else {
          setEmailStatus({ message: result.message, tone: result.tone });
        }
      })
      .finally(() => setAuthBusy(false));
  }, [email, registeredShare.token, sendCooldownSeconds, t]);

  const verifyCode = useCallback(
    (value = code) => {
      const normalizedEmail = email.trim().toLowerCase();
      if (
        verificationPendingRef.current ||
        authBusy ||
        !isValidEmailAddress(normalizedEmail) ||
        !/^\d{6}$/.test(value) ||
        verifyCooldownSeconds > 0
      ) {
        return;
      }
      verificationPendingRef.current = true;
      setAuthBusy(true);
      setEmailStatus(null);
      void verifyShareEmailCode(registeredShare.token, normalizedEmail, value)
        .then((session) => {
          const waitInfo = computeRemainingSeconds(session);
          persistSession(session);
          setAccessSessionId(session.sessionId);
          setAccessSession(session);
          setVisitorLevel("email");
          setEmailCooldowns({});
          setRemaining(waitInfo.seconds);
          setWaitUntilMs(waitInfo.seconds > 0 ? waitInfo.targetMs : null);
          setStage("verified");
        })
        .catch((error) => {
          const result = resolveShareEmailAccessError(error, "verify", t);
          if (result.cooldown) {
            setEmailCooldowns((current) => ({
              ...current,
              verify: result.cooldown,
            }));
            setEmailStatus(null);
          } else {
            setEmailStatus({ message: result.message, tone: result.tone });
          }
        })
        .finally(() => {
          verificationPendingRef.current = false;
          setAuthBusy(false);
        });
    },
    [
      authBusy,
      code,
      email,
      persistSession,
      registeredShare.token,
      t,
      verifyCooldownSeconds,
    ],
  );

  const submitPasscode = useCallback(() => {
    const trimmed = passcode.trim();
    if (!trimmed || authBusy) return;
    setAuthBusy(true);
    setPasscodeStatus(null);
    void verifySharePasscode(registeredShare.token, trimmed)
      .then((session) => {
        const waitInfo = computeRemainingSeconds(session);
        persistSession(session);
        setAccessSessionId(session.sessionId);
        setAccessSession(session);
        setVisitorLevel(mapSessionIdentityToVisitorLevel(session.identityType));
        setPasscode("");
        setPasscodeStatus(null);
        setRemaining(waitInfo.seconds);
        setWaitUntilMs(waitInfo.seconds > 0 ? waitInfo.targetMs : null);
        if (waitInfo.seconds > 0) {
          setStage("waiting");
        } else {
          setStage("download");
          executeVisitorAction(accessItem, accessAction, session.sessionId);
        }
      })
      .catch((error) => {
        setPasscodeStatus({
          message: getDriveApiErrorMessage(error, t, {
            fallbackKey: "share.passcodeInvalid",
            scope: "share",
          }),
          tone: "error",
        });
      })
      .finally(() => setAuthBusy(false));
  }, [
    accessAction,
    accessItem,
    authBusy,
    executeVisitorAction,
    passcode,
    persistSession,
    registeredShare.token,
    t,
  ]);

  const authenticateAccount = useCallback(() => {
    if (!currentUser) {
      redirectToLogin();
      return;
    }
    if (requirements.requiresPasscode) {
      setAuthMethod("passcode");
      setStage("passcode");
      return;
    }
    setAuthBusy(true);
    const requestToken = getStoredAuthToken();
    void createShareAccountAccessSession(registeredShare.token)
      .then((session) => {
        if (getStoredAuthToken() !== requestToken) return;
        const waitInfo = computeRemainingSeconds(session);
        persistSession(session);
        setAccessSessionId(session.sessionId);
        setAccessSession(session);
        setVisitorLevel("ica");
        setEmail(currentUser.email);
        setEmailStatus(null);
        setEmailCooldowns({});
        setRemaining(waitInfo.seconds);
        setWaitUntilMs(waitInfo.seconds > 0 ? waitInfo.targetMs : null);
        setStage(waitInfo.seconds > 0 ? "verified" : "download");
      })
      .catch((error) => {
        if (isAuthExpiredApiError(error)) {
          const currentToken = getStoredAuthToken();
          if (currentToken && currentToken !== requestToken) return;
          clearStoredAuthToken();
          showAppToast({
            dedupeKey: "auth-session-expired",
            title: t("share.sessionExpiredRelogin"),
            tone: "warning",
          });
          redirectToLogin();
          return;
        }
        showVisitorFeedback({
          message: getDriveApiErrorMessage(error, t, {
            fallbackKey: "share.icaUnavailable",
            scope: "share",
          }),
          tone: "error",
        });
      })
      .finally(() => setAuthBusy(false));
  }, [
    currentUser,
    persistSession,
    redirectToLogin,
    registeredShare.token,
    requirements.requiresPasscode,
    showVisitorFeedback,
    t,
  ]);

  const selectAuthMethod = useCallback(
    (method: ShareAuthMethod) => {
      setAuthMethod(method);
      setCode("");
      setEmailStatus(null);
      setPasscodeStatus(null);
      clearSessionState();
      setStage(
        method === "passcode"
          ? "passcode"
          : method === "email"
            ? "email"
            : "choose",
      );
    },
    [clearSessionState],
  );

  const changeEmail = useCallback(() => {
    setCode("");
    setEmailStatus(null);
    setStage("email");
  }, []);

  const updateEmail = useCallback((value: string) => {
    setEmail(value);
    setCode("");
    setEmailStatus(null);
  }, []);

  const continueToDownload = useCallback(() => {
    const currentWait = remaining;
    setRemaining(currentWait);
    if (currentWait > 0) {
      setWaitUntilMs((current) => current ?? Date.now() + currentWait * 1000);
      setStage("waiting");
    } else {
      setWaitUntilMs(null);
      setStage("download");
    }
  }, [remaining]);

  const completeVisitorAction = useCallback(() => {
    executeVisitorAction(accessItem, accessAction, accessSessionId);
  }, [accessAction, accessItem, accessSessionId, executeVisitorAction]);

  return {
    accessAction,
    accessItem,
    accessReady,
    accessSession,
    accessSessionId,
    actionBusy,
    authBusy,
    authMethod,
    authOpen,
    authenticateAccount,
    changeEmail,
    clearSessionState,
    code,
    completeVisitorAction,
    contentLocked,
    continueToDownload,
    currentUser,
    effectiveVisitorLevel,
    email,
    experience,
    feedback,
    identityVerified,
    passcode,
    passcodeStatus,
    remaining,
    requirements,
    requestVisitorAction,
    selectAuthMethod,
    sendCode,
    sendCooldownSeconds,
    setAuthOpen,
    setCode,
    setEmailStatus,
    setPasscode: (val: string) => {
      setPasscode(val);
      setPasscodeStatus(null);
    },
    stage,
    submitPasscode,
    updateEmail,
    verifyCode,
    verifyCooldownSeconds,
    visibleEmailStatus,
  };
}
