"use client";

import type { StorageProviderPreset } from "@/lib/drive-api-types";
import "./storage-provider-mark.css";

export type StoragePolicyMarkProvider = "local" | StorageProviderPreset;

export type StorageProviderMarkProps = {
  className?: string;
  provider: StoragePolicyMarkProvider;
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

function renderStorageProviderIcon(provider: StoragePolicyMarkProvider) {
  if (provider === "local") {
    return (
      <svg
        aria-hidden="true"
        className="drive-storage-svg"
        focusable="false"
        viewBox="0 0 24 24"
      >
        <rect
          x="3"
          y="4.5"
          width="18"
          height="6.5"
          rx="2"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
        />
        <rect
          x="3"
          y="13"
          width="18"
          height="6.5"
          rx="2"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
        />
        <circle cx="7" cy="7.75" r="1.1" fill="currentColor" />
        <circle cx="7" cy="16.25" r="1.1" fill="currentColor" />
        <path
          d="M11 7.75h6M11 16.25h6"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="1.6"
        />
      </svg>
    );
  }

  if (provider === "aws") {
    return (
      <svg
        aria-hidden="true"
        className="drive-storage-svg"
        focusable="false"
        viewBox="0 0 24 24"
      >
        <path
          d="M12 3.2 19.6 7.4v9.2L12 20.8 4.4 16.6V7.4L12 3.2Z"
          fill="#FF9900"
          fillOpacity="0.18"
          stroke="#E07700"
          strokeLinejoin="round"
          strokeWidth="1.7"
        />
        <path
          d="M4.6 7.5 12 11.7l7.4-4.2M12 11.7v9"
          stroke="#E07700"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.7"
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
          d="M17.6 18.2H7.2a4.2 4.2 0 0 1-.78-8.32A5.5 5.5 0 0 1 17.35 8.8a4.35 4.35 0 0 1 .25 9.4Z"
          fill="#0052D9"
        />
        <path
          d="M17.1 16H9.8a2.2 2.2 0 0 1-.38-4.37 3.25 3.25 0 0 1 6.18-.58A2.58 2.58 0 0 1 17.1 16Z"
          fill="#36B2FF"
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
          d="M7.5 6.5H6.2A3.2 3.2 0 0 0 3 9.7v4.6a3.2 3.2 0 0 0 3.2 3.2h1.3M16.5 6.5h1.3A3.2 3.2 0 0 1 21 9.7v4.6a3.2 3.2 0 0 1-3.2 3.2h-1.3"
          fill="none"
          stroke="#FF6A00"
          strokeLinecap="round"
          strokeWidth="2"
        />
        <rect x="8.2" y="10.8" width="7.6" height="2.4" rx="1.2" fill="#FF6A00" />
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
          d="M16.4 17.2H6.3a3.35 3.35 0 0 1-.5-6.66 4.65 4.65 0 0 1 8.95-1.4 3.55 3.55 0 0 1 2.82 1.58l.22.36-.56 6.12h-.83Z"
          fill="#F38020"
        />
        <path
          d="M18.2 11.85a2.8 2.8 0 0 0-1.12.23l-.92 5.12h3.8a2.68 2.68 0 0 0-.12-5.35H18.2Z"
          fill="#FAAE40"
        />
      </svg>
    );
  }

  return (
    <svg
      aria-hidden="true"
      className="drive-storage-svg"
      focusable="false"
      viewBox="0 0 24 24"
    >
      <ellipse
        cx="12"
        cy="6.5"
        rx="7"
        ry="2.8"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
      />
      <path
        d="M5 6.5v5.5c0 1.55 3.13 2.8 7 2.8s7-1.25 7-2.8V6.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
      />
      <path
        d="M5 12v5.5c0 1.55 3.13 2.8 7 2.8s7-1.25 7-2.8V12"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
      />
    </svg>
  );
}
