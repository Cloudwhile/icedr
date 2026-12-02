import { readdirSync, readFileSync } from "node:fs";
import { extname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseTslnLocale } from "./messages";

function flattenMessages(
  input: Record<string, unknown>,
  prefix = "",
  target: Record<string, string> = {},
): Record<string, string> {
  for (const [key, value] of Object.entries(input)) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") {
      target[fullKey] = value;
    } else if (value && typeof value === "object") {
      flattenMessages(value as Record<string, unknown>, fullKey, target);
    }
  }
  return target;
}

function loadLocale(fileName: string) {
  const filePath = resolve(__dirname, "locales", fileName);
  return flattenMessages(parseTslnLocale(readFileSync(filePath, "utf8")).messages);
}

function loadBackendAuditActions() {
  const auditEventsPath = resolve(
    __dirname,
    "../../../backend/src/modules/logs/audit-events.ts",
  );
  const source = readFileSync(auditEventsPath, "utf8");
  const match = source.match(
    /export const auditedActivityActions = \[([\s\S]*?)\] as const;/,
  );
  if (!match) {
    throw new Error("Could not locate auditedActivityActions in audit-events.ts");
  }
  return [...match[1].matchAll(/'([a-z][a-z0-9_.]*)'/g)].map((item) => item[1]);
}

describe("i18n locale completeness and IEC/RFC compliance", () => {
  const zh = loadLocale("zh_CN.tsln");
  const en = loadLocale("en_US.tsln");

  it("keeps zh_CN and en_US translation keys in 100% parity", () => {
    const zhKeys = Object.keys(zh).sort();
    const enKeys = Object.keys(en).sort();
    const missingInEn = zhKeys.filter((key) => !(key in en));
    const missingInZh = enKeys.filter((key) => !(key in zh));

    expect(missingInEn).toEqual([]);
    expect(missingInZh).toEqual([]);
  });

  it("translates every backend auditedActivityActions entry in both locales", () => {
    const actions = loadBackendAuditActions();
    expect(actions.length).toBeGreaterThan(50);

    const missingZh = actions.filter((action) => !zh[`audit.actions.${action}`]);
    const missingEn = actions.filter((action) => !en[`audit.actions.${action}`]);

    expect(missingZh).toEqual([]);
    expect(missingEn).toEqual([]);
  });

  it("uses IEC 80000-13 binary unit labels for quota units", () => {
    expect(zh["settings.quotaUnitKilobytes"]).toBe("KiB");
    expect(zh["settings.quotaUnitMegabytes"]).toBe("MiB");
    expect(zh["settings.quotaUnitGigabytes"]).toBe("GiB");
    expect(zh["settings.quotaUnitTerabytes"]).toBe("TiB");
    expect(en["settings.quotaUnitKilobytes"]).toBe("KiB");
    expect(en["settings.quotaUnitMegabytes"]).toBe("MiB");
    expect(en["settings.quotaUnitGigabytes"]).toBe("GiB");
    expect(en["settings.quotaUnitTerabytes"]).toBe("TiB");
  });

  it("includes actions.confirm and localized health reason codes", () => {
    expect(zh["actions.confirm"]).toBeTruthy();
    expect(en["actions.confirm"]).toBeTruthy();
    expect(zh["admin.healthReason.MAIL_DISABLED"]).toBeTruthy();
    expect(en["admin.healthReason.MAIL_DISABLED"]).toBeTruthy();
    expect(zh["admin.healthReason.RECONCILE_NEVER_RUN"]).toBeTruthy();
    expect(en["admin.healthReason.RECONCILE_NEVER_RUN"]).toBeTruthy();
  });

  it("defines every static t(...) translation key referenced in frontend source", () => {
    const srcRoot = resolve(__dirname, "..");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const fullPath = join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(fullPath);
          continue;
        }
        const ext = extname(entry.name);
        if (ext !== ".ts" && ext !== ".tsx") continue;
        if (/\.(test|spec)\.(ts|tsx)$/.test(entry.name)) continue;
        files.push(fullPath);
      }
    };
    walk(srcRoot);

    const missing: Array<{ file: string; key: string }> = [];
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      if (/useTranslations\(\s*["'`][^"'`]+["'`]\s*\)/.test(source)) {
        // Scoped namespaces are checked separately; skip bare relative keys here.
        continue;
      }
      const matches = source.matchAll(/(?<![\w$.])t\(\s*(?:"([a-zA-Z0-9_.-]+)"|'([a-zA-Z0-9_.-]+)')\s*(?:,|\))/g);
      for (const match of matches) {
        const key = match[1] ?? match[2];
        if (!key || !key.includes(".")) continue;
        if (!(key in en) || !(key in zh)) {
          missing.push({ file: relative(srcRoot, file).replaceAll("\\", "/"), key });
        }
      }
    }

    expect(missing).toEqual([]);
  });
});
