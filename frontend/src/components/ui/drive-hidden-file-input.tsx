import { useTranslations } from "@/i18n/react";
import { useEffect, type ChangeEvent, type RefObject } from "react";

export function DriveHiddenFileInput({
  inputRef,
  onCancel,
  onChange,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  onCancel?: () => void;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
}) {
  const t = useTranslations();

  useEffect(() => {
    const input = inputRef.current;
    if (!input || !onCancel) return;
    const handleCancel = () => onCancel();
    input.addEventListener("cancel", handleCancel);
    return () => {
      input.removeEventListener("cancel", handleCancel);
    };
  }, [inputRef, onCancel]);

  return (
    <input
      ref={inputRef}
      type="file"
      multiple
      title={t("app.upload")}
      aria-label={t("app.upload")}
      onChange={onChange}
      style={{ display: "none" }}
    />
  );
}
