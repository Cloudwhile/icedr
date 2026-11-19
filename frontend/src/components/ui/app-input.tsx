"use client";

import { PasswordField } from "./password-field";

import { Input, TextArea } from "@heroui/react";
import type { ComponentProps, CSSProperties } from "react";
import { cn } from "./cn";
import type { Palette } from "@/features/file/model";

export type AppInputProps = ComponentProps<typeof Input> & {
  invalid?: boolean;
  palette: Palette;
};

export type AppTextareaProps = ComponentProps<typeof TextArea> & {
  invalid?: boolean;
  palette: Palette;
};

function fieldStyle(palette: Palette, invalid?: boolean): CSSProperties {
  const inputBg = palette.controlSurface;
  const inputHoverBg = palette.surface1;

  return {
    "--app-field-bg": inputBg,
    "--app-field-border": invalid ? palette.danger : palette.controlBorder,
    "--app-field-color": palette.ink,
    "--app-field-focus": invalid ? palette.danger : (palette.focusOutline ?? palette.primary),
    "--app-field-focus-ring": invalid ? palette.dangerRing : palette.focusRing,
    "--app-field-hover-bg": inputHoverBg,
    "--app-field-hover-border": invalid ? palette.danger : palette.ink,
    "--app-field-caret": palette.primaryText ?? palette.primaryHover,
  } as CSSProperties;
}

export function AppInput(props: AppInputProps) {
  if (props.type === "password") {
    return (
      <PasswordField
        disabled={props.disabled}
        invalid={props.invalid || Boolean(props["aria-invalid"])}
        style={{ ...fieldStyle(props.palette, props.invalid), ...props.style }}
      >
        {(visible) => <InputField {...props} type={visible ? "text" : "password"} />}
      </PasswordField>
    );
  }
  return <InputField {...props} />;
}

function InputField({ className, invalid, palette, style, ...props }: AppInputProps) {
  return (
    <Input
      aria-invalid={invalid ? true : props["aria-invalid"]}
      data-invalid={invalid ? "true" : undefined}
      className={cn("icedr-app-input", className)}
      fullWidth
      style={{ ...fieldStyle(palette, invalid), ...style }}
      variant="secondary"
      {...props}
    />
  );
}

export function AppTextarea({ className, invalid, palette, style, ...props }: AppTextareaProps) {
  return (
    <TextArea
      aria-invalid={invalid ? true : props["aria-invalid"]}
      data-invalid={invalid ? "true" : undefined}
      className={cn("icedr-app-textarea", className)}
      fullWidth
      style={{ ...fieldStyle(palette, invalid), ...style }}
      variant="secondary"
      {...props}
    />
  );
}
