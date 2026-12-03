"use client";

import { LocalIcon } from "./app-icon";
import type { StorageProviderPreset } from "@/lib/drive-api-types";
import "./storage-provider-mark.css";

export type StorageProviderMarkProps = {
  className?: string;
  provider: StorageProviderPreset;
  size?: "sm" | "md" | "lg";
};

export function StorageProviderMark({
  className,
  provider,
  size = "md",
}: StorageProviderMarkProps) {
  return (
    <span
      className={[
        "drive-storage-provider-mark",
        `drive-storage-provider-mark-${size}`,
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      data-provider={provider}
    >
      {renderStorageProviderIcon(provider)}
    </span>
  );
}

function renderStorageProviderIcon(provider: StorageProviderPreset) {
  if (provider === "aws") {
    return (
      <svg
        aria-hidden="true"
        className="drive-storage-svg drive-storage-aws-svg"
        focusable="false"
        viewBox="0 0 24 24"
      >
        <path
          d="M7.2 12.9c0 .45.05.82.14 1.1.1.27.24.57.42.88.06.1.1.2.1.29 0 .12-.08.25-.23.37l-.76.5c-.1.08-.21.11-.31.11-.12 0-.25-.06-.37-.17a3.9 3.9 0 0 1-.45-.58 9.2 9.2 0 0 1-.37-.72c-.93 1.1-2.1 1.65-3.5 1.65-1 0-1.8-.29-2.4-.86-.6-.57-.9-1.33-.9-2.29 0-1.02.36-1.84 1.09-2.47.72-.63 1.69-.95 2.91-.95.4 0 .82.03 1.25.1.44.06.89.15 1.36.26v-.86c0-.9-.19-1.53-.56-1.89-.37-.36-1.01-.54-1.91-.54-.41 0-.84.05-1.27.15-.43.1-.86.23-1.27.39-.19.08-.34.13-.43.16-.09.02-.16.04-.21.04-.19 0-.28-.14-.28-.41v-.65c0-.22.03-.38.1-.47.07-.1.2-.19.4-.28.41-.21.91-.38 1.48-.53a7.2 7.2 0 0 1 1.83-.23c1.39 0 2.41.32 3.06.95.64.63.96 1.59.96 2.88v3.78Zm-4.29.93c.39 0 .8-.07 1.22-.21.43-.14.8-.4 1.12-.77.19-.22.33-.47.4-.75.08-.28.12-.62.12-1.03v-.49c-.35-.09-.71-.16-1.1-.2-.38-.05-.75-.07-1.12-.07-.79 0-1.38.16-1.76.47-.38.32-.57.76-.57 1.35 0 .54.14.96.42 1.25.29.3.71.45 1.27.45Zm7.62 1.02c-.21 0-.36-.04-.45-.12-.1-.08-.18-.24-.25-.47L7.02 5.02a1.7 1.7 0 0 1-.1-.44c0-.18.09-.27.27-.27h1.18c.22 0 .37.04.46.12.1.08.17.24.24.47l1.99 7.83 1.85-7.83c.06-.24.13-.4.23-.47.1-.08.26-.12.48-.12h.96c.22 0 .38.04.48.12.1.08.18.24.23.47l1.87 7.93 2.05-7.93c.07-.24.15-.4.24-.47.1-.08.25-.12.46-.12h1.12c.18 0 .28.09.28.27 0 .06-.01.12-.03.19-.02.07-.04.16-.08.26l-2.88 9.24c-.07.24-.15.4-.25.47-.1.08-.25.12-.45.12h-1.03c-.22 0-.38-.04-.48-.12-.1-.09-.18-.25-.23-.49l-1.84-7.64-1.82 7.63c-.06.24-.13.4-.23.49-.1.09-.26.13-.48.13h-1.03Z"
          fill="currentColor"
          transform="translate(0 -0.8) scale(0.95 0.9)"
        />
        <path
          d="M21.45 17.56c-2.56 1.89-6.28 2.9-9.48 2.9-4.48 0-8.52-1.66-11.57-4.42-.24-.22-.03-.52.26-.35 3.3 1.92 7.38 3.07 11.59 3.07 2.84 0 5.96-.59 8.84-1.81.43-.18.79.29.36.61Z"
          fill="#FF9900"
        />
        <path
          d="M22.52 16.34c-.33-.42-2.16-.2-2.99-.1-.25.03-.29-.19-.06-.35 1.46-1.03 3.86-.73 4.14-.39.28.35-.07 2.75-1.44 3.9-.21.18-.41.08-.32-.15.31-.78 1-2.5.67-2.91Z"
          fill="#FF9900"
        />
      </svg>
    );
  }

  if (provider === "tencent-cos") {
    return (
      <svg
        aria-hidden="true"
        className="drive-storage-svg"
        focusable="false"
        viewBox="0 0 24 24"
      >
        <path
          d="M17.8 18.8H7.2a4.4 4.4 0 0 1-.82-8.72A5.8 5.8 0 0 1 17.55 8.9a4.6 4.6 0 0 1 .25 9.9Z"
          fill="#0052D9"
        />
        <path
          d="M17.35 16.2H9.65a2.35 2.35 0 0 1-.4-4.67 3.45 3.45 0 0 1 6.53-.63 2.75 2.75 0 0 1 1.57 5.3Z"
          fill="#00A4FF"
        />
      </svg>
    );
  }

  if (provider === "aliyun-oss") {
    return (
      <svg
        aria-hidden="true"
        className="drive-storage-svg"
        focusable="false"
        viewBox="0 0 24 24"
      >
        <path
          d="M6.8 6.4H4.6A2.6 2.6 0 0 0 2 9v6a2.6 2.6 0 0 0 2.6 2.6h2.2a1.1 1.1 0 1 0 0-2.2H4.9a.7.7 0 0 1-.7-.7V9.3a.7.7 0 0 1 .7-.7h1.9a1.1 1.1 0 1 0 0-2.2Zm12.6 0h-2.2a1.1 1.1 0 1 0 0 2.2h1.9a.7.7 0 0 1 .7.7v5.4a.7.7 0 0 1-.7.7h-1.9a1.1 1.1 0 1 0 0 2.2h2.2A2.6 2.6 0 0 0 22 15V9a2.6 2.6 0 0 0-2.6-2.6ZM8.8 10.9a1.1 1.1 0 0 0 0 2.2h6.4a1.1 1.1 0 1 0 0-2.2H8.8Z"
          fill="#FF6A00"
        />
      </svg>
    );
  }

  if (provider === "cloudflare-r2") {
    return (
      <svg
        aria-hidden="true"
        className="drive-storage-svg"
        focusable="false"
        viewBox="0 0 24 24"
      >
        <path
          d="M16.55 16.95H6.1a3.45 3.45 0 0 1-.52-6.86 4.78 4.78 0 0 1 9.18-1.45 3.65 3.65 0 0 1 2.9 1.62l.24.38-.58 6.31h-.77Z"
          fill="#F38020"
        />
        <path
          d="M18.38 11.44a2.88 2.88 0 0 0-1.15.24l-.95 5.27h3.9a2.76 2.76 0 0 0-.12-5.51h-1.68Z"
          fill="#FAAE40"
        />
      </svg>
    );
  }

  return <LocalIcon name="storage" size={18} />;
}
