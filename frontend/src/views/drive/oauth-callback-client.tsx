"use client";

import { useRouter } from "@/compat/navigation";
import { useTranslations } from "@/i18n/react";
import { Suspense, useEffect, useRef, useState } from "react";
import {
  completeOAuthCallback,
  setStoredAuthToken,
  type OAuthFrontendCallbackResponse,
} from "@/lib/drive-api";
import type { Palette } from "@/features/file/model";
import {
  AuthPrimaryButton,
  AuthStatusNotice,
  type AuthNoticeStatus,
} from "./auth-form-primitives";
import { LocalizedDriveShell } from "./drive-shell";
import { LocalIcon, Surface } from "./drive-primitives";
import {
  clearOAuthBrowserFlow,
  getOAuthLoginReturnTo,
  storeOAuthStepUpCode,
} from "@/features/auth/oauth-browser-flow";
import { clearAuthPostLoginRedirect } from "@/features/auth/auth-navigation";

export function OAuthCallbackRoute() {
  return (
    <Suspense
      fallback={
        <main
          aria-busy="true"
          style={{
            alignItems: "center",
            background: "var(--background)",
            color: "var(--muted)",
            display: "flex",
            fontSize: "var(--text-ui-xs)",
            justifyContent: "center",
            minHeight: "100dvh",
          }}
        />
      }
    >
      <LocalizedDriveShell>
        {({ palette }) => <OAuthCallbackPage palette={palette} />}
      </LocalizedDriveShell>
    </Suspense>
  );
}

function OAuthCallbackPage({ palette }: { palette: Palette }) {
  const router = useRouter();
  const t = useTranslations();
  const [callbackUrl] = useState(() => window.location.href);
  const completion = useRef<Promise<OAuthFrontendCallbackResponse> | null>(
    null,
  );
  const completed = useRef(false);
  const [status, setStatus] = useState<AuthNoticeStatus>({
    tone: "info",
    message: t("auth.oauthCompleting"),
  });

  useEffect(() => {
    if (typeof window === "undefined") return;
    let cancelled = false;
    const returnTo = getOAuthLoginReturnTo();
    window.history.replaceState(
      window.history.state,
      "",
      window.location.pathname,
    );
    completion.current ??= completeOAuthCallback({
      callbackUrl,
    });
    void completion.current
      .then(result => {
        if (cancelled || completed.current) return;
        completed.current = true;
        if ("flow" in result) {
          if (result.code) {
            storeOAuthStepUpCode(result.code);
          }
          const search = new URLSearchParams({
            oauthStepUp: "1",
            tab: "security",
          });
          router.replace(`/settings?${search.toString()}`);
          return;
        }
        const session = result;
        setStoredAuthToken(session.token);
        clearOAuthBrowserFlow();
        clearAuthPostLoginRedirect();
        setStatus({
          tone: "success",
          message: t("auth.oauthCompleted"),
        });
        router.replace(returnTo);
      })
      .catch(() => {
        if (cancelled || completed.current) return;
        completed.current = true;
        clearOAuthBrowserFlow();
        setStatus({
          tone: "error",
          message: t("auth.oauthExchangeFailed"),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [callbackUrl, router, t]);

  return (
    <>
      <a className="icedr-skip-link" href="#main-content">
        {t("app.skipToMain")}
      </a>
      <main
        id="main-content"
        tabIndex={-1}
        style={{
          display: "flex",
          minHeight: "100dvh",
          alignItems: "center",
          justifyContent: "center",
          background: "transparent",
          color: palette.ink,
          paddingInline: "var(--space-4)",
          paddingBlock: "var(--space-6)",
        }}
      >
      <div
        style={{
          width: "min(420px, 100%)",
        }}
      >
        <Surface
          palette={palette}
          style={{
            padding: "var(--space-5)",
          }}
        >
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "var(--space-4)",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: palette.primaryText ?? palette.primaryHover,
              }}
            >
              <LocalIcon name="key" size={24} />
            </div>
            <h1
              style={{
                margin: 0,
                textAlign: "center",
                fontSize: "var(--text-ui-lg)",
                fontWeight: "var(--font-weight-bold)",
                lineHeight: "var(--text-ui-lg-line-height)",
              }}
            >
              {t("auth.oauthCallbackTitle")}
            </h1>
            <AuthStatusNotice palette={palette} status={status} />
            {status.tone === "error" ? (
              <AuthPrimaryButton
                icon="arrow_left"
                palette={palette}
                onClick={() => router.replace("/login")}
              >
                {t("auth.backToLogin")}
              </AuthPrimaryButton>
            ) : null}
          </div>
        </Surface>
      </div>
    </main>
    </>
  );
}
