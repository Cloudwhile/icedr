"use client";

import { useId, type CSSProperties, type ReactNode } from "react";
import { AppAlert } from "@/components/ui/app-alert";
import {
  AppDialogBody,
  AppDialogFooter,
  AppDialogHeader,
  AppDialogShell,
  AppDialogTitle,
} from "@/components/ui/app-dialog-shell";
import { LocalIcon } from "@/components/ui/app-icon";
import { AppInput } from "@/components/ui/app-input";
import { AppSelect } from "@/components/ui/app-select";
import { StatusPill } from "@/components/ui/status-pill";
import { ToolButton } from "@/components/ui/tool-button";
import type { LocalIconName, Palette } from "@/features/file/model";
import "./provider-admin-kit.css";

export type ProviderKpiItem = {
  label: string;
  tone?: "neutral" | "secure" | "accent" | "warning" | "risk";
  value: number | string;
};

export function ProviderKpiStrip({ items }: { items: ReadonlyArray<ProviderKpiItem> }) {
  return (
    <dl className="icedr-provider-kpi-strip">
      {items.map((item) => (
        <div
          className="icedr-provider-kpi-item"
          data-tone={item.tone ?? "neutral"}
          key={item.label}
        >
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export type ProviderFilterOption = {
  label: string;
  value: string;
};

export function ProviderAdminHeaderCard({
  actions,
  disabled = false,
  hideFilters = false,
  kpis,
  onProviderFilterChange,
  onQueryChange,
  onRefresh,
  onStatusFilterChange,
  palette,
  providerFilter,
  providerFilterLabel,
  providerOptions,
  query,
  refreshLabel,
  refreshPending = false,
  searchLabel,
  searchPlaceholder,
  statusFilter,
  statusFilterLabel,
  statusOptions,
}: {
  actions: ReactNode;
  disabled?: boolean;
  hideFilters?: boolean;
  kpis: ReactNode;
  onProviderFilterChange: (value: string) => void;
  onQueryChange: (value: string) => void;
  onRefresh: () => void;
  onStatusFilterChange: (value: string) => void;
  palette: Palette;
  providerFilter: string;
  providerFilterLabel: string;
  providerOptions: ReadonlyArray<ProviderFilterOption>;
  query: string;
  refreshLabel: string;
  refreshPending?: boolean;
  searchLabel: string;
  searchPlaceholder: string;
  statusFilter: string;
  statusFilterLabel: string;
  statusOptions: ReadonlyArray<ProviderFilterOption>;
}) {
  return (
    <div className="icedr-provider-toolbar-card">
      <div className="icedr-provider-overview">
        <div className="icedr-provider-overview-actions">{actions}</div>
        {kpis}
      </div>

      {!hideFilters ? (
        <div className="icedr-provider-filterbar">
          <AppSelect
            aria-label={providerFilterLabel}
            disabled={disabled}
            onChange={(event) => onProviderFilterChange(event.target.value)}
            options={[...providerOptions]}
            palette={palette}
            value={providerFilter}
          />
          <AppSelect
            aria-label={statusFilterLabel}
            disabled={disabled}
            onChange={(event) => onStatusFilterChange(event.target.value)}
            options={[...statusOptions]}
            palette={palette}
            value={statusFilter}
          />
          <div className="icedr-provider-search-field">
            <LocalIcon name="search" size={15} />
            <AppInput
              aria-label={searchLabel}
              disabled={disabled}
              onChange={(event) => onQueryChange(event.target.value)}
              palette={palette}
              placeholder={searchPlaceholder}
              value={query}
            />
          </div>
          <ToolButton
            isPending={refreshPending}
            label={refreshLabel}
            onClick={onRefresh}
            palette={palette}
            size="md"
            visual="surface"
          >
            <LocalIcon name="refresh" size={15} />
          </ToolButton>
        </div>
      ) : null}
    </div>
  );
}

export function ProviderAdminEmptyState({
  action,
  className,
  description,
  icon,
  title,
}: {
  action?: ReactNode;
  className?: string;
  description?: string;
  icon: LocalIconName;
  title: string;
}) {
  return (
    <div className={className ? `icedr-provider-empty-card ${className}` : "icedr-provider-empty-card"}>
      <span className="icedr-provider-empty-icon" aria-hidden="true">
        <LocalIcon name={icon} size={20} />
      </span>
      <p className="icedr-provider-empty-title">{title}</p>
      {description ? <p className="icedr-provider-empty-desc">{description}</p> : null}
      {action ? <div className="icedr-provider-empty-actions">{action}</div> : null}
    </div>
  );
}

export function ProviderGroupCard({
  accent,
  children,
  collapsed,
  columns,
  countLabel,
  emptyContent,
  gridTemplateColumns,
  isEmpty,
  mark,
  onToggle,
  palette,
  subtitle,
  title,
}: {
  accent?: string;
  children: ReactNode;
  collapsed: boolean;
  columns: ReadonlyArray<string>;
  countLabel: string;
  emptyContent?: ReactNode;
  gridTemplateColumns: string;
  isEmpty: boolean;
  mark: ReactNode;
  onToggle: () => void;
  palette: Palette;
  subtitle?: string;
  title: string;
}) {
  return (
    <section
      className="icedr-provider-group-card"
      style={
        {
          "--provider-accent": accent,
          "--provider-grid-columns": gridTemplateColumns,
        } as CSSProperties
      }
    >
      <button
        aria-expanded={!collapsed}
        className="icedr-provider-group-header"
        onClick={onToggle}
        type="button"
      >
        {mark}
        <span className="icedr-provider-group-copy">
          <strong>{title}</strong>
          {subtitle ? <small>{subtitle}</small> : null}
        </span>
        <StatusPill indicator={false} palette={palette} tone="neutral">
          {countLabel}
        </StatusPill>
        <span className="icedr-provider-group-chevron" aria-hidden="true">
          <LocalIcon name={collapsed ? "arrow_right" : "arrow_down"} size={15} />
        </span>
      </button>

      {!collapsed ? (
        <div
          aria-label={title}
          className="icedr-provider-table-shell"
          role="table"
        >
          <div role="rowgroup">
            <div className="icedr-provider-table-grid icedr-provider-table-head" role="row">
              {columns.map((column) => (
                <span key={column} role="columnheader">
                  {column}
                </span>
              ))}
            </div>
          </div>
          <div role="rowgroup">
            {isEmpty ? (
              <div className="icedr-provider-table-empty" role="row">
                <div
                  role="cell"
                  style={{
                    alignItems: "center",
                    display: "flex",
                    flexWrap: "wrap",
                    gap: "10px",
                    justifyContent: "space-between",
                    width: "100%",
                  }}
                >
                  {emptyContent}
                </div>
              </div>
            ) : (
              children
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}

export type ProviderTemplateOption = {
  caption: string;
  disabled?: boolean;
  id: string;
  label: string;
  mark: ReactNode;
};

export function ProviderConfigDialog({
  activeMeta,
  activeMark,
  activeName,
  busy,
  children,
  closeLabel,
  docsLink,
  errorText,
  footerLeft,
  footerRight,
  onClose,
  onSelectTemplate,
  open,
  palette,
  sectionTitle,
  selectedTemplateId,
  templateHeading,
  templates,
  testFeedback,
  title,
}: {
  activeMark: ReactNode;
  activeMeta?: string;
  activeName: string;
  busy: boolean;
  children: ReactNode;
  closeLabel: string;
  docsLink?: { href: string; label: string } | null;
  errorText?: string | null;
  footerLeft: ReactNode;
  footerRight: ReactNode;
  onClose: () => void;
  onSelectTemplate?: (templateId: string) => void;
  open: boolean;
  palette: Palette;
  sectionTitle: string;
  selectedTemplateId?: string;
  templateHeading?: string;
  templates?: ReadonlyArray<ProviderTemplateOption>;
  testFeedback?: ReactNode;
  title: string;
}) {
  const titleId = useId();
  const templateHeadingId = useId();
  const sectionHeadingId = useId();

  return (
    <AppDialogShell
      aria-labelledby={titleId}
      className="icedr-provider-config-dialog"
      isDismissable={!busy}
      isKeyboardDismissDisabled={busy}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !busy) onClose();
      }}
      open={open}
      palette={palette}
      scroll="inside"
      size="lg"
    >
      <AppDialogHeader>
        <div className="icedr-provider-dialog-heading">
          <AppDialogTitle id={titleId}>{title}</AppDialogTitle>
          <span className="icedr-provider-dialog-context">
            {activeMark}
            <span className="icedr-provider-dialog-context-text">
              <strong>{activeName}</strong>
              {activeMeta ? <small>{activeMeta}</small> : null}
            </span>
          </span>
        </div>
        <ToolButton
          disabled={busy}
          label={closeLabel}
          onClick={onClose}
          palette={palette}
          size="sm"
          visual="quiet"
        >
          <LocalIcon name="cross" size={16} />
        </ToolButton>
      </AppDialogHeader>

      <AppDialogBody aria-busy={busy ? true : undefined}>
        <div className="icedr-provider-dialog-stack">
          {templates && templates.length > 0 && onSelectTemplate ? (
            <section
              aria-labelledby={templateHeadingId}
              className="icedr-provider-section"
            >
              {templateHeading ? (
                <h3 className="icedr-provider-section-title" id={templateHeadingId}>
                  {templateHeading}
                </h3>
              ) : null}
              <div className="icedr-provider-template-grid" role="radiogroup" aria-label={templateHeading}>
                {templates.map((item) => {
                  const active = selectedTemplateId === item.id;
                  return (
                    <button
                      aria-checked={active}
                      className="icedr-provider-template-card"
                      data-active={active ? "true" : undefined}
                      disabled={busy || item.disabled}
                      key={item.id}
                      onClick={() => onSelectTemplate(item.id)}
                      role="radio"
                      type="button"
                    >
                      {item.mark}
                      <span className="icedr-provider-template-copy">
                        <strong>{item.label}</strong>
                        <small>{item.caption}</small>
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          ) : null}

          <section
            aria-labelledby={sectionHeadingId}
            className="icedr-provider-section"
          >
            <div className="icedr-provider-section-head">
              <h3 className="icedr-provider-section-title" id={sectionHeadingId}>
                {sectionTitle}
              </h3>
              {docsLink ? (
                <a
                  className="icedr-provider-doc-link"
                  href={docsLink.href}
                  rel="noreferrer"
                  target="_blank"
                >
                  <span>{docsLink.label}</span>
                  <LocalIcon name="arrow_right" size={13} />
                </a>
              ) : null}
            </div>

            {errorText ? (
              <AppAlert compact tone="danger">
                {errorText}
              </AppAlert>
            ) : null}

            {children}

            {testFeedback}
          </section>
        </div>
      </AppDialogBody>

      <AppDialogFooter className="icedr-dialog-footer-split">
        <div className="icedr-dialog-footer-group">{footerLeft}</div>
        <div className="icedr-dialog-footer-group">{footerRight}</div>
      </AppDialogFooter>
    </AppDialogShell>
  );
}
