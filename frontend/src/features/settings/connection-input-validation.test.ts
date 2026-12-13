import { describe, expect, it } from "vitest";
import {
  getMailStaticWarnings,
  validateMailSettingsDraft,
  validateObjectStorageDraft,
} from "./connection-input-validation";

describe("connection settings validation", () => {
  it("blocks incomplete SMTP settings before save or test", () => {
    expect(
      validateMailSettingsDraft(
        {
          enabled: true,
          fromEmail: "not-an-email",
          host: "smtp.example.com",
          passwordConfigured: true,
          port: 587,
          replyTo: "",
          username: "mailer",
        },
        "",
      ).errorKey,
    ).toBe("admin.smtpSenderInvalid");
  });

  it("checks the SMTP port even while delivery is disabled", () => {
    expect(
      validateMailSettingsDraft(
        {
          enabled: false,
          fromEmail: "",
          host: "",
          passwordConfigured: false,
          port: 70000,
          replyTo: "",
          username: "",
        },
        "",
      ).errorKey,
    ).toBe("admin.smtpPortInvalid");
  });

  it("enforces RFC 8314 / 4954 securityMode, port, host, and EHLO rules", () => {
    expect(
      validateMailSettingsDraft(
        {
          enabled: true,
          fromEmail: "noreply@example.com",
          host: "smtp://smtp.example.com",
          passwordConfigured: true,
          port: 587,
          replyTo: "",
          securityMode: "starttls",
          username: "mailer",
        },
        "",
      ).errorKey,
    ).toBe("admin.smtpHostInvalid");

    expect(
      validateMailSettingsDraft(
        {
          enabled: true,
          fromEmail: "noreply@example.com",
          host: "postfix.internal",
          passwordConfigured: false,
          port: 25,
          replyTo: "",
          securityMode: "none",
          username: "mailer",
        },
        "secret",
      ).errorKey,
    ).toBe("admin.smtpPlaintextAuthForbidden");

    expect(
      validateMailSettingsDraft(
        {
          enabled: true,
          fromEmail: "noreply@example.com",
          host: "postfix.internal",
          passwordConfigured: false,
          port: 25,
          replyTo: "",
          securityMode: "none",
          username: "",
        },
        "",
      ).valid,
    ).toBe(true);

    expect(
      validateMailSettingsDraft(
        {
          ehloDomain: "127.0.0.1",
          enabled: true,
          fromEmail: "noreply@example.com",
          host: "smtp.mx.cloudflare.net",
          passwordConfigured: true,
          port: 465,
          replyTo: "",
          securityMode: "tls",
          username: "api_token",
        },
        "",
      ).errorKey,
    ).toBe("admin.smtpEhloDomainInvalid");
  });

  it("emits targeted static warnings for Cloudflare Email Service and strict sender alignment", () => {
    expect(
      getMailStaticWarnings({
        enabled: true,
        fromEmail: "noreply@example.com",
        host: "smtp.mx.cloudflare.net",
        port: 465,
        providerPreset: "cloudflare-email",
        securityMode: "tls",
        username: "api_token",
      }),
    ).toEqual([]);

    expect(
      getMailStaticWarnings({
        enabled: true,
        fromEmail: "noreply@example.com",
        host: "smtp.mx.cloudflare.net",
        port: 587,
        providerPreset: "cloudflare-email",
        securityMode: "starttls",
        username: "noreply@example.com",
      }),
    ).toEqual([
      "admin.mailWarnCloudflareTls465",
      "admin.mailWarnFixedUsername",
    ]);

    expect(
      getMailStaticWarnings({
        enabled: true,
        fromEmail: "other@example.com",
        host: "smtp.qq.com",
        port: 465,
        providerPreset: "qq-mail",
        securityMode: "tls",
        username: "owner@qq.com",
      }),
    ).toEqual(["admin.mailWarnSenderUsernameMismatch"]);
  });

  it("accepts a complete MinIO-compatible HTTP endpoint", () => {
    expect(
      validateObjectStorageDraft(
        {
          accessKeyId: "icedr",
          bucket: "icedr-drive",
          distributedStorageEnabled: true,
          endpoint: "http://127.0.0.1:9000",
          region: "us-east-1",
          secretAccessKeyConfigured: false,
        },
        "secret",
      ).valid,
    ).toBe(true);
  });

  it("rejects malformed object storage endpoints", () => {
    expect(
      validateObjectStorageDraft(
        {
          accessKeyId: "icedr",
          bucket: "icedr-drive",
          distributedStorageEnabled: true,
          endpoint: "127.0.0.1:9000",
          region: "us-east-1",
          secretAccessKeyConfigured: true,
        },
        "",
      ).errorKey,
    ).toBe("admin.storageEndpointInvalid");
  });
});
