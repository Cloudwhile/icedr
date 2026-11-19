"use client";

import { LocalIcon } from "./app-icon";
import type { OAuthProviderKey } from "@/lib/drive-api";
import "./oauth-provider-mark.css";

type OAuthProviderMarkProps = {
  className?: string;
  provider: OAuthProviderKey;
  size?: "sm" | "md" | "lg";
};

export function OAuthProviderMark({ className, provider, size = "md" }: OAuthProviderMarkProps) {
  const content = renderProviderIcon(provider);
  return (
    <span className={["drive-oauth-provider-mark", `drive-oauth-provider-mark-${size}`, className].filter(Boolean).join(" ")} data-provider={provider}>
      {content}
    </span>
  );
}

function renderProviderIcon(provider: OAuthProviderKey) {
  if (provider === "google") {
    return (
      <svg aria-hidden="true" className="drive-oauth-svg" focusable="false" viewBox="0 0 24 24">
        <path
          d="M21.8 12.23c0-.72-.06-1.4-.19-2.05H12v3.88h5.5a4.7 4.7 0 0 1-2.04 3.09v2.56h3.3c1.93-1.78 3.04-4.4 3.04-7.48Z"
          fill="#4285F4"
        />
        <path
          d="M12 22.2c2.76 0 5.07-.91 6.76-2.49l-3.3-2.56c-.91.61-2.08.98-3.46.98-2.66 0-4.92-1.8-5.73-4.22H2.86v2.64A10.2 10.2 0 0 0 12 22.2Z"
          fill="#34A853"
        />
        <path
          d="M6.27 13.91a6.12 6.12 0 0 1 0-3.82V7.45H2.86a10.2 10.2 0 0 0 0 9.1l3.41-2.64Z"
          fill="#FBBC05"
        />
        <path
          d="M12 5.87c1.5 0 2.84.52 3.9 1.53l2.93-2.93A10.15 10.15 0 0 0 12 1.8 10.2 10.2 0 0 0 2.86 7.45l3.41 2.64c.81-2.42 3.07-4.22 5.73-4.22Z"
          fill="#EA4335"
        />
      </svg>
    );
  }
  if (provider === "github") {
    return (
      <svg aria-hidden="true" className="drive-oauth-svg drive-oauth-github-svg" focusable="false" viewBox="0 0 24 24">
        <path
          clipRule="evenodd"
          d="M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.7c-2.78.6-3.37-1.34-3.37-1.34-.45-1.15-1.11-1.46-1.11-1.46-.91-.62.07-.61.07-.61 1 .07 1.53 1.03 1.53 1.03.89 1.52 2.34 1.08 2.91.83.09-.65.35-1.09.63-1.34-2.22-.25-4.56-1.11-4.56-4.94 0-1.09.39-1.98 1.03-2.68-.1-.25-.45-1.27.1-2.64 0 0 .84-.27 2.75 1.02a9.58 9.58 0 0 1 5 0c1.91-1.29 2.75-1.02 2.75-1.02.55 1.37.2 2.39.1 2.64.64.7 1.03 1.59 1.03 2.68 0 3.84-2.34 4.68-4.57 4.93.36.31.68.92.68 1.85v2.75c0 .27.18.58.69.48A10 10 0 0 0 12 2Z"
          fill="currentColor"
          fillRule="evenodd"
        />
      </svg>
    );
  }
  if (provider === "microsoft") {
    return (
      <svg aria-hidden="true" className="drive-oauth-svg" focusable="false" viewBox="0 0 24 24">
        <rect fill="#F25022" height="9" rx="1" width="9" x="2" y="2" />
        <rect fill="#7FBA00" height="9" rx="1" width="9" x="13" y="2" />
        <rect fill="#00A4EF" height="9" rx="1" width="9" x="2" y="13" />
        <rect fill="#FFB900" height="9" rx="1" width="9" x="13" y="13" />
      </svg>
    );
  }
  if (provider === "gitlab") {
    return (
      <svg aria-hidden="true" className="drive-oauth-svg" focusable="false" viewBox="0 0 24 24">
        <path d="M12 21.3 15.8 9.7H8.2L12 21.3Z" fill="#E24329" />
        <path d="M12 21.3 8.2 9.7H2.9L12 21.3Z" fill="#FC6D26" />
        <path d="M2.9 9.7 1.7 13.3a.8.8 0 0 0 .3.9L12 21.3 2.9 9.7Z" fill="#FCA326" />
        <path d="M2.9 9.7h5.3L5.9 2.7a.4.4 0 0 0-.8 0L2.9 9.7Z" fill="#E24329" />
        <path d="M12 21.3 15.8 9.7h5.3L12 21.3Z" fill="#FC6D26" />
        <path d="M21.1 9.7l1.2 3.6a.8.8 0 0 1-.3.9L12 21.3l9.1-11.6Z" fill="#FCA326" />
        <path d="M21.1 9.7h-5.3l2.3-7a.4.4 0 0 1 .8 0l2.2 7Z" fill="#E24329" />
      </svg>
    );
  }
  if (provider === "icetowne-blog") {
    return <LocalIcon name="key" size={18} />;
  }
  return <LocalIcon name="earth" size={18} />;
}
