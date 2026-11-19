import { useState, type CSSProperties, type ReactNode } from "react";
import { useTranslations } from "@/i18n/react";
import { LocalIcon } from "./app-icon";
import "./password-field.css";

export function PasswordField({
  children,
  disabled,
  invalid,
  style,
}: {
  children: (visible: boolean) => ReactNode;
  disabled?: boolean;
  invalid?: boolean;
  style?: CSSProperties;
}) {
  const [visible, setVisible] = useState(false);
  const t = useTranslations();
  return (
    <span
      className="icedr-password-field"
      data-disabled={disabled ? "true" : undefined}
      data-invalid={invalid ? "true" : undefined}
      style={style}
    >
      {children(visible)}
      <button
        aria-label={t(visible ? "auth.hidePassword" : "auth.showPassword")}
        aria-pressed={visible}
        className="icedr-password-toggle"
        disabled={disabled}
        onClick={() => setVisible((value) => !value)}
        type="button"
      >
        <LocalIcon name={visible ? "eye_off" : "visible"} size={17} />
      </button>
    </span>
  );
}
