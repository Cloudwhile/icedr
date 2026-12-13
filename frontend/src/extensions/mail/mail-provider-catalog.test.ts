import { describe, expect, it } from "vitest";
import {
  applyMailPresetSelection,
  MAIL_PROVIDER_PRESET_MAP,
  resolveMailPreset,
  syncPortForSecurityModeChange,
} from "./mail-provider-catalog";

describe("mail provider catalog", () => {
  it("applies Cloudflare Email Service preset with 465 implicit TLS and api_token username", () => {
    const patch = applyMailPresetSelection(
      {
        host: "",
        port: 587,
        providerPreset: "custom",
        secure: false,
        securityMode: "starttls",
        username: "",
      },
      "cloudflare-email",
    );

    expect(patch).toEqual({
      host: "smtp.mx.cloudflare.net",
      port: 465,
      providerPreset: "cloudflare-email",
      secure: true,
      securityMode: "tls",
      username: "api_token",
    });
    expect(MAIL_PROVIDER_PRESET_MAP["cloudflare-email"].requiresImplicitTls465).toBe(
      true,
    );
  });

  it("replaces fixed preset usernames when switching between presets without clobbering custom accounts", () => {
    const cfToResend = applyMailPresetSelection(
      {
        host: "smtp.mx.cloudflare.net",
        port: 465,
        providerPreset: "cloudflare-email",
        secure: true,
        securityMode: "tls",
        username: "api_token",
      },
      "resend",
    );
    expect(cfToResend.username).toBe("resend");

    const resendToQq = applyMailPresetSelection(
      {
        host: "smtp.resend.com",
        port: 465,
        providerPreset: "resend",
        secure: true,
        securityMode: "tls",
        username: "resend",
      },
      "qq-mail",
    );
    expect(resendToQq.username).toBe("");

    const customToResend = applyMailPresetSelection(
      {
        host: "smtp.example.com",
        port: 587,
        providerPreset: "custom",
        secure: false,
        securityMode: "starttls",
        username: "custom-user",
      },
      "resend",
    );
    expect(customToResend.username).toBe("custom-user");
  });

  it("detects presets from official SMTP hostnames and syncs standard ports cleanly", () => {
    expect(resolveMailPreset({ host: "smtp.mx.cloudflare.net" })).toBe(
      "cloudflare-email",
    );
    expect(resolveMailPreset({ host: "email-smtp.ap-northeast-1.amazonaws.com" })).toBe(
      "aws-ses",
    );
    expect(syncPortForSecurityModeChange(587, "tls")).toBe(465);
    expect(syncPortForSecurityModeChange(465, "starttls")).toBe(587);
    expect(syncPortForSecurityModeChange(587, "none")).toBe(25);
    expect(syncPortForSecurityModeChange(2525, "tls")).toBe(2525);
    expect(syncPortForSecurityModeChange(1025, "none")).toBe(1025);
  });
});
