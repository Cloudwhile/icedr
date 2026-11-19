import { formatFileSize, type Locale } from "@/features/file/model";
import { useTranslations } from "@/i18n/react";

export function UsageBreakdownList({
  items,
  locale,
  title,
}: {
  items: Array<{ bytes: number; count: number; id: string; label: string }>;
  locale: Locale;
  title: string;
}) {
  const t = useTranslations();
  const visibleItems = items.filter(
    (item) =>
      !(
        (!item.label.trim() || item.label.trim() === "--") &&
        item.bytes <= 0 &&
        item.count <= 0
      ),
  );

  return (
    <section
      aria-label={title}
      className="drive-system-breakdown-panel drive-system-breakdown-list"
    >
      <span>{title}</span>
      {visibleItems.length > 0 ? (
        visibleItems.map((item) => (
          <div key={item.id}>
            <span className="icedr-truncate" title={item.label}>
              {item.label}
            </span>
            <span className="drive-system-breakdown-bytes">
              {formatFileSize(item.bytes, locale)}
            </span>
          </div>
        ))
      ) : (
        <p className="drive-system-breakdown-empty">{t("settings.usageEmpty")}</p>
      )}
    </section>
  );
}
