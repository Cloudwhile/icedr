import { ItemIcon, LocalIcon } from "@/components/ui/app-icon";
import type { DriveItem, Palette } from "@/features/file/model";
import { useTranslations } from "@/i18n/react";
import "./share-summary.css";

export function ShareSummary({ collection, expiresLabel, locked = false, palette, totalItems, totalSize }: {
  collection: { rootItems: DriveItem[]; owner: string; title: string };
  expiresLabel: string;
  locked?: boolean;
  palette: Palette;
  totalItems: number;
  totalSize: string;
}) {
  const t = useTranslations();
  return (
    <header className="external-share-summary">
      {collection.rootItems.length > 1 ? (
        <span
          aria-hidden="true"
          style={{
            alignItems: "center",
            background: palette.surface2,
            border: `1px solid ${palette.hairline}`,
            borderRadius: "var(--radius-md)",
            display: "inline-flex",
            flexShrink: 0,
            height: 44,
            justifyContent: "center",
            width: 44,
          }}
        >
          <LocalIcon name="files" size={24} color={palette.primaryHover} />
        </span>
      ) : collection.rootItems[0] ? <ItemIcon item={collection.rootItems[0]} palette={palette} size={32} /> : null}
      <div>
        <h1>{collection.title || t("share.title")}</h1>
        <p>
          {locked
            ? t("share.lockedContentSummary")
            : `${t("share.sharedBy", { owner: collection.owner, count: totalItems })} · ${totalSize}`}
        </p>
        <span>{t("share.expires")}: {expiresLabel}</span>
      </div>
    </header>
  );
}
