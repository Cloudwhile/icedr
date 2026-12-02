"use client";

import { AppTextarea } from "@/components/ui/app-input";
import { useRouter } from "@/compat/navigation";
import { useTranslations } from "@/i18n/react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { MotionPresence } from "@/components/ui/motion";
import { useUnsavedChangesSection } from "@/components/admin/use-unsaved-changes-section";
import {
  showAppToast,
  type AppToastTone,
} from "@/components/ui/app-toast-store";
import { palettes, type Palette, type ThemeMode } from "@/features/file/model";
import {
  defaultExternalSharePolicy,
  policyFromWorkspaceSettings,
} from "@/features/share/policy";
import {
  fetchAuthSettings,
  fetchWorkspaceShareSettings,
  updateWorkspaceShareSettings,
  type AuthSettings,
  type WorkspaceShareSettings,
} from "@/lib/drive-api";
import { getDriveApiErrorMessage } from "@/lib/drive-api-errors";
import { ThemeActions } from "./drive-shell";
import { LocalIcon, ToolButton } from "./drive-primitives";
import {
  AdminSection,
  IdentityPolicyRow,
  InlineConfigPanel,
  PolicyCheck,
  PolicyInput,
  RadioRow,
  SettingActionBar,
  SettingItem,
  SettingStatusLine,
} from "./external-share-admin-primitives";
import {
  buildAnonymousPolicyExperience,
  buildOAuthPolicyExperience,
  type AnonymousAccessPolicy,
} from "./external-share-admin-policy";

type WorkspaceShareForm = Omit<
  WorkspaceShareSettings,
  "workspaceId" | "updatedAt"
>;
type UndoActions = Record<string, () => void>;

function workspaceSettingsToForm(
  settings: WorkspaceShareSettings,
): WorkspaceShareForm {
  return {
    anonymousAccess: settings.anonymousAccess,
    emailRule: settings.emailRule,
    allowedDomains: settings.allowedDomains,
    defaultExpiresDays: settings.defaultExpiresDays,
    maxExpiresDays: settings.maxExpiresDays,
    allowPermanent: settings.allowPermanent,
    audit: settings.audit,
  };
}

function settingChanged<T>(left: T, right: T) {
  return JSON.stringify(left) !== JSON.stringify(right);
}

export function ExternalShareAdminSettingsPage({
  embedded = false,
  setThemeMode,
  themeMode,
  workspaceId = null,
}: {
  embedded?: boolean;
  setThemeMode: React.Dispatch<React.SetStateAction<ThemeMode>>;
  themeMode: ThemeMode;
  workspaceId?: string | null;
}) {
  const t = useTranslations();
  const router = useRouter();
  const palette = palettes[themeMode];

  if (embedded) {
    return (
      <div
        className="external-share-admin-embedded"
        style={{
          background: "transparent",
          color: palette.ink,
          fontSize: "var(--text-ui-base)",
          letterSpacing: "0px",
        }}
      >
        <div className="external-share-admin-embedded-inner">
          {workspaceId ? (
            <GuardedExternalShareAdminSettingsPanel
              compact
              key={workspaceId}
              palette={palette}
              workspaceId={workspaceId}
            />
          ) : (
            <WorkspaceScopeRequired />
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      style={{
        background: "transparent",
        color: palette.ink,
        fontSize: "var(--text-ui-base)",
        height: "100dvh",
        letterSpacing: "0px",
        minHeight: "100dvh",
        overflow: "hidden",
      }}
    >
      <div
        className="icedr-r-padding-inline"
        style={
          {
            "--r-padding-inline-base": "12px",
            "--r-padding-inline-md": "24px",
            alignItems: "center",
            borderBottomWidth: "1px",
            borderColor: palette.hairline,
            display: "flex",
            height: "56px",
            justifyContent: "space-between",
          } as React.CSSProperties
        }
      >
        <div
          style={{
            alignItems: "center",
            display: "flex",
            gap: "12px",
            minWidth: "0px",
          }}
        >
          <ToolButton
            showLabel
            label={t("app.backToWorkspace")}
            palette={palette}
            size="sm"
            visual="surface"
            onClick={() => router.push("/")}
          >
            <LocalIcon name="arrow_left" size={17} />
          </ToolButton>
          <LocalIcon name="link" size={18} color={palette.successText ?? palette.secure} />
          <div style={{ minWidth: "0px" }}>
            <span
              className="icedr-truncate"
              style={{ color: palette.ink, fontWeight: "var(--font-weight-semibold)" }}
            >
              {t("admin.externalLinkPolicy")}
            </span>
            <span
              className="icedr-truncate"
              style={{ color: palette.muted, fontSize: "var(--text-ui-xs)" }}
            >
              {t("admin.externalLinkPolicySubtitle")}
            </span>
          </div>
        </div>
        <ThemeActions
          palette={palette}
          setThemeMode={setThemeMode}
          themeMode={themeMode}
        />
      </div>

      <div
        className="icedr-r-padding-inline"
        style={
          {
            "--r-padding-inline-base": "12px",
            "--r-padding-inline-md": "24px",
            WebkitOverflowScrolling: "touch",
            height: "calc(100dvh - 56px)",
            minHeight: "0px",
            overflowY: "auto",
            overscrollBehaviorY: "contain",
            paddingBlock: "20px",
          } as React.CSSProperties
        }
      >
        <div style={{ maxWidth: "1180px" }}>
          {workspaceId ? (
            <ExternalShareAdminSettingsPanel
              key={workspaceId}
              palette={palette}
              workspaceId={workspaceId}
            />
          ) : (
            <WorkspaceScopeRequired />
          )}
        </div>
      </div>
    </div>
  );
}

export function ExternalShareAdminSettingsPanel({
  compact = false,
  guardUnsavedChanges = false,
  palette,
  workspaceId,
}: {
  compact?: boolean;
  guardUnsavedChanges?: boolean;
  palette: Palette;
  workspaceId: string;
}) {
  const t = useTranslations();
  const defaultExpiryId = useId();
  const defaultExpiryUnitId = useId();
  const maxExpiryId = useId();
  const maxExpiryUnitId = useId();
  const [confirmPublic, setConfirmPublic] = useState(false);
  const [anonymousPolicy, setAnonymousPolicy] =
    useState<AnonymousAccessPolicy>("email-required");
  const [emailRule, setEmailRule] = useState<"any" | "domains">("any");
  const [allowPermanent, setAllowPermanent] = useState(false);
  const [audit, setAudit] = useState({
    anomaly: true,
    alerts: true,
    downloads: true,
    ip: true,
    userAgent: true,
  });
  const [defaultExpiresDays, setDefaultExpiresDays] = useState("7");
  const [maxExpiresDays, setMaxExpiresDays] = useState("30");
  const [domains, setDomains] = useState("");
  const [authSettings, setAuthSettings] = useState<AuthSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [undoActions, setUndoActions] = useState<UndoActions>({});
  const [savedWorkspaceSnapshot, setSavedWorkspaceSnapshot] =
    useState<WorkspaceShareForm | null>(null);
  const savedWorkspaceRef = useRef<WorkspaceShareForm | null>(null);

  const showToast = useCallback(
    (message: string, tone: AppToastTone) => {
      showAppToast({ title: message, tone });
    },
    [],
  );

  const applyWorkspaceShareSettings = useCallback(
    (settings: WorkspaceShareSettings) => {
      const saved = workspaceSettingsToForm(settings);
      savedWorkspaceRef.current = saved;
      setSavedWorkspaceSnapshot(saved);
      setAnonymousPolicy(settings.anonymousAccess);
      setEmailRule(settings.emailRule);
      setAllowPermanent(settings.allowPermanent);
      setAudit(settings.audit);
      setDefaultExpiresDays(String(settings.defaultExpiresDays));
      setMaxExpiresDays(String(settings.maxExpiresDays));
      setDomains(settings.allowedDomains.join("\n"));
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      fetchWorkspaceShareSettings(workspaceId),
      fetchAuthSettings(),
    ])
      .then(([shareSettings, auth]) => {
        if (cancelled) return;
        applyWorkspaceShareSettings(shareSettings);
        setAuthSettings(auth);
      })
      .catch(() => {
        if (!cancelled) showToast(t("admin.loadFailed"), "error");
      });
    return () => {
      cancelled = true;
    };
  }, [applyWorkspaceShareSettings, showToast, t, workspaceId]);

  const parseDomainsValue = (value: string) =>
    value
      .split(/[\n,]/)
      .map((item) => item.trim())
      .filter(Boolean)
      .map((item) => item.replace(/^@/, ""));
  const parseDomains = () => parseDomainsValue(domains);

  const clearUndoAction = (key: string) =>
    setUndoActions((current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });
  const setUndoAction = (key: string, action: () => void) => {
    setUndoActions((current) => ({ ...current, [key]: action }));
  };

  const applyWorkspaceForm = (
    settings: WorkspaceShareForm,
    preserveDomainDraft = false,
  ) => {
    setAnonymousPolicy(settings.anonymousAccess);
    setAllowPermanent(settings.allowPermanent);
    setAudit(settings.audit);
    setDefaultExpiresDays(String(settings.defaultExpiresDays));
    setMaxExpiresDays(String(settings.maxExpiresDays));
    if (!preserveDomainDraft) {
      setEmailRule(settings.emailRule);
      setDomains(settings.allowedDomains.join("\n"));
    }
  };

  const currentWorkspaceForm = (
    overrides: Partial<WorkspaceShareForm> = {},
  ): WorkspaceShareForm => ({
    anonymousAccess: anonymousPolicy,
    audit,
    allowPermanent,
    allowedDomains: parseDomains(),
    defaultExpiresDays: Math.max(1, Number(defaultExpiresDays) || 1),
    emailRule,
    maxExpiresDays: Math.max(1, Number(maxExpiresDays) || 1),
    ...overrides,
  });

  const saveWorkspaceForm = (
    key: string,
    next: WorkspaceShareForm,
    previous: WorkspaceShareForm,
    recordUndo = true,
  ) => {
    const preserveDomainDraft = key !== "emailRule";
    if (saving || !workspaceId || !settingChanged(previous, next)) return;
    applyWorkspaceForm(next, preserveDomainDraft);
    setSaving(true);
    void updateWorkspaceShareSettings(workspaceId, next)
      .then((settings) => {
        const saved = workspaceSettingsToForm(settings);
        savedWorkspaceRef.current = saved;
        setSavedWorkspaceSnapshot(saved);
        applyWorkspaceForm(saved, preserveDomainDraft);
        if (recordUndo)
          setUndoAction(key, () =>
            saveWorkspaceForm(key, previous, saved, false),
          );
        else clearUndoAction(key);
        showToast(t("admin.saved"), "success");
      })
      .catch((error) => {
        applyWorkspaceForm(previous, preserveDomainDraft);
        showToast(
          getDriveApiErrorMessage(error, t, {
            fallbackKey: "admin.saveFailed",
            scope: "form",
          }),
          "error",
        );
      })
      .finally(() => setSaving(false));
  };

  const commitWorkspaceForm = (
    key: string,
    overrides: Partial<WorkspaceShareForm> = {},
  ) => {
    const previous = savedWorkspaceRef.current ?? currentWorkspaceForm();
    const next: WorkspaceShareForm = {
      ...previous,
      ...overrides,
    };
    saveWorkspaceForm(key, next, previous);
  };

  const savedWorkspace = savedWorkspaceSnapshot;
  const domainDirty = Boolean(
    savedWorkspace &&
    (savedWorkspace.emailRule !== emailRule ||
      settingChanged(savedWorkspace.allowedDomains, parseDomains())),
  );
  const expiryDirty = Boolean(
    savedWorkspace &&
    (String(savedWorkspace.defaultExpiresDays) !== defaultExpiresDays.trim() ||
      String(savedWorkspace.maxExpiresDays) !== maxExpiresDays.trim()),
  );
  const resetDrafts = () => {
    if (!savedWorkspaceSnapshot) return;
    setEmailRule(savedWorkspaceSnapshot.emailRule);
    setDomains(savedWorkspaceSnapshot.allowedDomains.join("\n"));
    setDefaultExpiresDays(String(savedWorkspaceSnapshot.defaultExpiresDays));
    setMaxExpiresDays(String(savedWorkspaceSnapshot.maxExpiresDays));
  };
  const resetDomainDraft = () => {
    if (!savedWorkspaceSnapshot) return;
    setEmailRule(savedWorkspaceSnapshot.emailRule);
    setDomains(savedWorkspaceSnapshot.allowedDomains.join("\n"));
  };
  const validateExpiryRange = (nextDefault: number, nextMax: number) => {
    if (
      !Number.isSafeInteger(nextDefault) ||
      !Number.isSafeInteger(nextMax) ||
      nextDefault < 1 ||
      nextDefault > 365 ||
      nextMax < 1 ||
      nextMax > 365
    ) {
      showToast(t("admin.expiryRangeInvalid"), "error");
      return false;
    }
    if (nextDefault > nextMax) {
      showToast(t("admin.defaultExpiryExceedsMax"), "error");
      return false;
    }
    return true;
  };
  const savePendingDrafts = async () => {
    const previous = savedWorkspaceRef.current;
    if (saving || savingRef.current)
      throw new Error("Workspace share settings are already saving");
    if (!previous || (!domainDirty && !expiryDirty)) return;
    const parsedDefault = Number(defaultExpiresDays);
    const parsedMax = Number(maxExpiresDays);
    if (expiryDirty && !validateExpiryRange(parsedDefault, parsedMax)) {
      throw new Error("Invalid expiry range");
    }
    const next = currentWorkspaceForm({
      ...(domainDirty ? { allowedDomains: parseDomains(), emailRule } : {}),
      ...(expiryDirty
        ? { defaultExpiresDays: parsedDefault, maxExpiresDays: parsedMax }
        : {}),
    });
    savingRef.current = true;
    setSaving(true);
    try {
      const settings = await updateWorkspaceShareSettings(workspaceId, next);
      applyWorkspaceShareSettings(settings);
      if (domainDirty) {
        setUndoAction("emailRule", () =>
          saveWorkspaceForm("emailRule", previous, next, false),
        );
      }
      showToast(t("admin.saved"), "success");
    } catch (error) {
      showToast(
        getDriveApiErrorMessage(error, t, {
          fallbackKey: "admin.saveFailed",
          scope: "form",
        }),
        "error",
      );
      throw error;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };
  const saveDomainDraft = async () => {
    const previous = savedWorkspaceRef.current;
    if (saving || savingRef.current)
      throw new Error("Workspace share settings are already saving");
    if (!previous || !domainDirty) return;
    const next = currentWorkspaceForm({
      allowedDomains: parseDomains(),
      emailRule: "domains",
    });
    savingRef.current = true;
    setSaving(true);
    try {
      const settings = await updateWorkspaceShareSettings(workspaceId, next);
      applyWorkspaceShareSettings(settings);
      setUndoAction("emailRule", () =>
        saveWorkspaceForm("emailRule", previous, next, false),
      );
      showToast(t("admin.saved"), "success");
    } catch (error) {
      showToast(
        getDriveApiErrorMessage(error, t, {
          fallbackKey: "admin.saveFailed",
          scope: "form",
        }),
        "error",
      );
      throw error;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <div
      className="external-share-admin-settings-panel"
      style={{ display: "flex", flexDirection: "column", gap: "16px" }}
    >
      <ConfirmationDialog open={confirmPublic} palette={palette} tone="danger" icon="earth"
        title={t("admin.publicAccessConfirmTitle")} description={t("admin.publicAccessConfirmDescription")}
        confirmLabel={t("admin.publicAccessConfirmAction")} isPending={saving}
        onClose={() => setConfirmPublic(false)}
        onConfirm={() => { setConfirmPublic(false); commitWorkspaceForm("anonymousPolicy", { anonymousAccess: "public" }); }} />
      {guardUnsavedChanges ? (
        <ExternalShareDomainGuard
          id={`external-share-domains:${workspaceId}`}
          isDirty={domainDirty || expiryDirty}
          onDiscard={resetDrafts}
          onSave={savePendingDrafts}
        />
      ) : null}
      {!compact ? (
        <>
          <div
            className="external-share-admin-kicker"
            style={{
              alignItems: "center",
              color: palette.muted,
              display: "flex",
              fontSize: "var(--text-ui-xs)",
              gap: "8px",
            }}
          >
            <LocalIcon name="link" size={14} color={palette.successText ?? palette.secure} />
            <span>{t("admin.externalShareBreadcrumb")}</span>
          </div>

          <div className="external-share-admin-summary">
            <SettingStatusLine icon="info" palette={palette} tone="neutral">
              {t("admin.externalSharePolicySummary")}
            </SettingStatusLine>
          </div>
        </>
      ) : null}

      <AdminSection
        className="external-share-section-anonymous"
        description={t("admin.anonymousPolicyDescription")}
        icon={<LocalIcon name="earth" size={16} />}
        palette={palette}
        title={t("admin.anonymousPolicy")}
      >
        <div
          aria-label={t("admin.anonymousPolicy")}
          role="radiogroup"
          style={{ display: "flex", flexDirection: "column", gap: "12px" }}
        >
          <SettingItem
            palette={palette}
            undoAction={
              anonymousPolicy === "blocked"
                ? undoActions.anonymousPolicy
                : undefined
            }
          >
            <RadioRow
              active={anonymousPolicy === "blocked"}
              label={t("admin.blockAnonymous")}
              onClick={() =>
                commitWorkspaceForm("anonymousPolicy", {
                  anonymousAccess: "blocked",
                })
              }
              palette={palette}
            />
          </SettingItem>
          <SettingItem
            palette={palette}
            undoAction={
              anonymousPolicy === "email-required"
                ? undoActions.anonymousPolicy
                : undefined
            }
          >
            <RadioRow
              active={anonymousPolicy === "email-required"}
              label={t("admin.emailRequiredAnonymous")}
              onClick={() =>
                commitWorkspaceForm("anonymousPolicy", {
                  anonymousAccess: "email-required",
                })
              }
              palette={palette}
            />
          </SettingItem>
          <div className="external-share-public-risk" style={{ borderTop: `1px solid ${palette.hairlineStrong}`, paddingTop: "12px", marginTop: "4px" }}>
          <SettingItem
            palette={palette}
            undoAction={
              anonymousPolicy === "public"
                ? undoActions.anonymousPolicy
                : undefined
            }
          >
            <RadioRow
              active={anonymousPolicy === "public"}
              label={t("admin.publicAnonymous")}
              onClick={() => { if (!saving && savedWorkspaceSnapshot && anonymousPolicy !== "public") setConfirmPublic(true); }}
              palette={palette}
              tone="risk"
            />
          </SettingItem>
          </div>
        </div>
      </AdminSection>

      <AdminSection
        className="external-share-section-identity"
        description={t("admin.identityPolicyDescription")}
        icon={<LocalIcon name="user_check" size={16} />}
        palette={palette}
        title={t("admin.identityPolicy")}
      >
        <IdentityPolicyRow
          experience={buildAnonymousPolicyExperience(
            anonymousPolicy,
            policyFromWorkspaceSettings({
              workspaceId: workspaceId ?? "",
              anonymousAccess: anonymousPolicy,
              emailRule,
              allowedDomains: parseDomains(),
              defaultExpiresDays:
                Number(defaultExpiresDays) ||
                defaultExternalSharePolicy.expiresValue,
              maxExpiresDays: Number(maxExpiresDays) || 30,
              allowPermanent,
              audit,
              updatedAt: "",
            }),
            t,
          )}
          palette={palette}
        />
        <IdentityPolicyRow
          experience={buildOAuthPolicyExperience(authSettings, t)}
          palette={palette}
        />
      </AdminSection>

      <AdminSection
        className="external-share-section-email"
        description={t("admin.emailRulesDescription")}
        icon={<LocalIcon name="mention" size={16} />}
        palette={palette}
        title={t("admin.emailRules")}
      >
        <div
          aria-label={t("admin.emailRules")}
          role="radiogroup"
          style={{ display: "flex", flexDirection: "column", gap: "12px" }}
        >
          <SettingItem
            palette={palette}
            undoAction={emailRule === "any" ? undoActions.emailRule : undefined}
          >
            <RadioRow
              active={emailRule === "any"}
              label={t("admin.anyEmail")}
              onClick={() =>
                commitWorkspaceForm("emailRule", {
                  allowedDomains: [],
                  emailRule: "any",
                })
              }
              palette={palette}
            />
          </SettingItem>
          <SettingItem
            palette={palette}
            undoAction={
              emailRule === "domains" && !domainDirty
                ? undoActions.emailRule
                : undefined
            }
          >
            <RadioRow
              active={emailRule === "domains"}
              label={t("admin.specifiedDomains")}
              onClick={() => setEmailRule("domains")}
              palette={palette}
            />
          </SettingItem>
        </div>
        <MotionPresence show={emailRule === "domains"} preset="surface">
          <InlineConfigPanel palette={palette}>
            <form
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                void saveDomainDraft().catch(() => undefined);
              }}
              style={{ display: "flex", flexDirection: "column", gap: "12px" }}
            >
              <AppTextarea
                palette={palette}
                aria-label={t("admin.specifiedDomains")}
                autoCapitalize="none"
                autoCorrect="off"
                className="icedr-has-focus"
                spellCheck={false}
                value={domains}
                onChange={(event) => setDomains(event.target.value)}
                style={
                  {
                    "--focus-border-color":
                      palette.focusOutline ?? palette.primary,
                    "--focus-box-shadow": `0 0 0 2px ${palette.focusOutline ?? palette.focusRing}`,
                    background: palette.controlSurface,
                    borderColor: palette.controlBorder,
                    color: palette.ink,
                    minHeight: "84px",
                  } as React.CSSProperties
                }
              />
              <SettingActionBar
                canReset={
                  domainDirty ||
                  Boolean(undoActions.emailRule || undoActions.allowedDomains)
                }
                canSave={domainDirty}
                onReset={
                  domainDirty
                    ? resetDomainDraft
                    : (undoActions.emailRule ?? undoActions.allowedDomains)
                }
                onSave={() => {
                  void saveDomainDraft().catch(() => undefined);
                }}
                palette={palette}
                resetLabel={
                  domainDirty ? t("admin.revertChanges") : t("admin.undo")
                }
                saveLabel={t("admin.save")}
                saving={saving}
              />
            </form>
          </InlineConfigPanel>
        </MotionPresence>
      </AdminSection>

      <AdminSection
        className="external-share-section-lifecycle"
        description={t("admin.lifecycleDescription")}
        icon={<LocalIcon name="calendar" size={16} />}
        palette={palette}
        title={t("admin.lifecycle")}
      >
        <div
          className="icedr-r-grid-template-columns"
          style={
            {
              "--r-grid-template-columns-base": "1fr",
              "--r-grid-template-columns-md": "160px 1fr",
              alignItems: "center",
              display: "grid",
              gap: "12px",
            } as React.CSSProperties
          }
        >
          <label
            htmlFor={defaultExpiryId}
            style={{
              color: palette.muted,
              fontSize: "var(--text-ui-sm)",
              fontWeight: "var(--font-weight-semibold)",
            }}
          >
            {t("admin.defaultExpiry")}
          </label>
          <SettingItem
            palette={palette}
            undoAction={undoActions.defaultExpiresDays}
          >
            <div style={{ alignItems: "center", display: "flex", gap: "8px" }}>
              <PolicyInput
                aria-describedby={defaultExpiryUnitId}
                id={defaultExpiryId}
                inputMode="numeric"
                palette={palette}
                value={defaultExpiresDays}
                onBlur={() => {
                  const parsed = Number(defaultExpiresDays);
                  const currentMax = Number(maxExpiresDays) || savedWorkspaceRef.current?.maxExpiresDays || 30;
                  if (
                    !defaultExpiresDays.trim() ||
                    !Number.isSafeInteger(parsed) ||
                    parsed < 1 ||
                    parsed > 365
                  ) {
                    showToast(t("admin.expiryRangeInvalid"), "error");
                    setDefaultExpiresDays(
                      String(savedWorkspaceRef.current?.defaultExpiresDays ?? 7),
                    );
                    return;
                  }
                  if (parsed > currentMax) {
                    showToast(t("admin.defaultExpiryExceedsMax"), "error");
                    setDefaultExpiresDays(
                      String(savedWorkspaceRef.current?.defaultExpiresDays ?? 7),
                    );
                    return;
                  }
                  commitWorkspaceForm("defaultExpiresDays", {
                    defaultExpiresDays: parsed,
                  });
                }}
                onChange={(event) =>
                  setDefaultExpiresDays(event.target.value.replace(/\D/g, ""))
                }
              />
              <span id={defaultExpiryUnitId} style={{ color: palette.muted }}>
                {t("share.units.days")}
              </span>
            </div>
          </SettingItem>
          <label
            htmlFor={maxExpiryId}
            style={{
              color: palette.muted,
              fontSize: "var(--text-ui-sm)",
              fontWeight: "var(--font-weight-semibold)",
            }}
          >
            {t("admin.maximumExpiry")}
          </label>
          <SettingItem
            palette={palette}
            undoAction={undoActions.maxExpiresDays}
          >
            <div style={{ alignItems: "center", display: "flex", gap: "8px" }}>
              <PolicyInput
                aria-describedby={maxExpiryUnitId}
                id={maxExpiryId}
                inputMode="numeric"
                palette={palette}
                value={maxExpiresDays}
                onBlur={() => {
                  const parsed = Number(maxExpiresDays);
                  const currentDefault = Number(defaultExpiresDays) || savedWorkspaceRef.current?.defaultExpiresDays || 7;
                  if (
                    !maxExpiresDays.trim() ||
                    !Number.isSafeInteger(parsed) ||
                    parsed < 1 ||
                    parsed > 365
                  ) {
                    showToast(t("admin.expiryRangeInvalid"), "error");
                    setMaxExpiresDays(
                      String(savedWorkspaceRef.current?.maxExpiresDays ?? 30),
                    );
                    return;
                  }
                  if (currentDefault > parsed) {
                    showToast(t("admin.defaultExpiryExceedsMax"), "error");
                    setMaxExpiresDays(
                      String(savedWorkspaceRef.current?.maxExpiresDays ?? 30),
                    );
                    return;
                  }
                  commitWorkspaceForm("maxExpiresDays", {
                    maxExpiresDays: parsed,
                  });
                }}
                onChange={(event) =>
                  setMaxExpiresDays(event.target.value.replace(/\D/g, ""))
                }
              />
              <span id={maxExpiryUnitId} style={{ color: palette.muted }}>
                {t("share.units.days")}
              </span>
            </div>
          </SettingItem>
        </div>
        <SettingItem palette={palette} undoAction={undoActions.allowPermanent}>
          <PolicyCheck
            checked={allowPermanent}
            label={t("admin.allowPermanent")}
            onToggle={() =>
              commitWorkspaceForm("allowPermanent", {
                allowPermanent: !allowPermanent,
              })
            }
            palette={palette}
          />
        </SettingItem>
      </AdminSection>

      <AdminSection
        className="external-share-section-audit"
        description={t("admin.securityAuditDescription")}
        icon={<LocalIcon name="audit" size={16} />}
        palette={palette}
        title={t("admin.securityAudit")}
      >
        <SettingItem palette={palette} undoAction={undoActions.auditIp}>
          <PolicyCheck
            checked={audit.ip}
            label={t("admin.recordIp")}
            onToggle={() =>
              commitWorkspaceForm("auditIp", {
                audit: { ...audit, ip: !audit.ip },
              })
            }
            palette={palette}
          />
        </SettingItem>
        <SettingItem palette={palette} undoAction={undoActions.auditUserAgent}>
          <PolicyCheck
            checked={audit.userAgent}
            label={t("admin.recordUserAgent")}
            onToggle={() =>
              commitWorkspaceForm("auditUserAgent", {
                audit: { ...audit, userAgent: !audit.userAgent },
              })
            }
            palette={palette}
          />
        </SettingItem>
        <SettingItem palette={palette} undoAction={undoActions.auditDownloads}>
          <PolicyCheck
            checked={audit.downloads}
            label={t("admin.recordDownloads")}
            onToggle={() =>
              commitWorkspaceForm("auditDownloads", {
                audit: { ...audit, downloads: !audit.downloads },
              })
            }
            palette={palette}
          />
        </SettingItem>
      </AdminSection>
    </div>
  );
}

function GuardedExternalShareAdminSettingsPanel({
  compact,
  palette,
  workspaceId,
}: {
  compact?: boolean;
  palette: Palette;
  workspaceId: string;
}) {
  return (
    <ExternalShareAdminSettingsPanel
      compact={compact}
      guardUnsavedChanges
      palette={palette}
      workspaceId={workspaceId}
    />
  );
}

function ExternalShareDomainGuard({
  id,
  isDirty,
  onDiscard,
  onSave,
}: {
  id: string;
  isDirty: boolean;
  onDiscard: () => void;
  onSave: () => Promise<void>;
}) {
  useUnsavedChangesSection({ id, isDirty, onDiscard, onSave });
  return null;
}

function WorkspaceScopeRequired() {
  const t = useTranslations();
  return (
    <div className="admin-inline-alert" role="alert">
      <span>
        <LocalIcon name="info" size={16} />
        {t("admin.externalShareWorkspaceScopeRequired")}
      </span>
    </div>
  );
}
