"use client";

import { cloneElement, isValidElement, useCallback, useId, useRef, useState } from "react";
import type { KeyboardEvent, MutableRefObject, ReactNode } from "react";
import { AppContextMenu, type AppContextMenuPosition } from "./app-context-menu";
import type { Palette } from "@/features/file/model";

export type AppMenuItem = {
  checked?: boolean;
  disabled?: boolean;
  icon?: ReactNode;
  label: ReactNode;
  onClick?: () => void;
  separatorBefore?: boolean;
  tone?: "default" | "danger";
  value: string;
};

export type AppMenuProps = {
  ariaLabel?: string;
  children: ReactNode;
  className?: string;
  items: AppMenuItem[];
  palette: Palette;
};

type TriggerClickLikeEvent = {
  defaultPrevented?: boolean;
  stopPropagation?: () => void;
};

export function AppMenu({ ariaLabel = "Actions", children, className, items, palette }: AppMenuProps) {
  const menuId = useId();
  const triggerRef = useRef<HTMLElement | null>(null);
  const [position, setPosition] = useState<AppContextMenuPosition | null>(null);
  const [initialFocus, setInitialFocus] = useState<"first" | "last">("first");
  const open = Boolean(position);
  const closeMenu = useCallback(() => {
    setPosition(null);
  }, []);
  const openAtTrigger = useCallback((focusTarget: "first" | "last" = "first") => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    setInitialFocus(focusTarget);
    setPosition({
      x: rect.left,
      y: rect.bottom + 6,
    });
  }, []);
  const toggleMenu = useCallback(() => {
    if (open) closeMenu();
    else openAtTrigger("first");
  }, [closeMenu, open, openAtTrigger]);

  return (
    <>
      <AppMenuTrigger
        ariaLabel={ariaLabel}
        menuId={menuId}
        open={open}
        onPress={(event) => {
          event?.stopPropagation?.();
          toggleMenu();
        }}
        onTriggerKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          event.stopPropagation();
          if (!open) {
            openAtTrigger(event.key === "ArrowUp" ? "last" : "first");
          }
        }}
        triggerRef={triggerRef}
      >
        {children}
      </AppMenuTrigger>
      <AppContextMenu
        ariaLabel={ariaLabel}
        anchorRef={triggerRef}
        className={className}
        closeOnScroll={false}
        id={menuId}
        initialFocus={initialFocus}
        items={items}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) closeMenu();
          else openAtTrigger("first");
        }}
        open={open}
        palette={palette}
        position={position}
      />
    </>
  );
}

function AppMenuTrigger({ ariaLabel, children, menuId, onPress, onTriggerKeyDown, open, triggerRef }: {
  ariaLabel: string;
  children: ReactNode;
  menuId: string;
  onPress: (event?: TriggerClickLikeEvent) => void;
  onTriggerKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  open: boolean;
  triggerRef: MutableRefObject<HTMLElement | null>;
}) {
  const triggerProps = {
    "aria-controls": open ? menuId : undefined,
    "aria-expanded": open,
    "aria-haspopup": "menu" as const,
    "aria-label": ariaLabel,
    onClick: (event?: TriggerClickLikeEvent) => onPress(event),
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => onTriggerKeyDown(event),
  };

  if (isValidElement<MenuTriggerChildProps>(children)) {
    const childHasLabel = typeof (children.props as { label?: unknown }).label === "string";
    return (
      <span
        className="icedr-menu-trigger-anchor"
        ref={(node) => {
          triggerRef.current = node;
        }}
      >
        {cloneElement(children, {
          ...triggerProps,
          "aria-label": children.props["aria-label"] ?? (childHasLabel ? undefined : ariaLabel),
          onClick: (event?: TriggerClickLikeEvent) => {
            children.props.onClick?.(event);
            if (!event?.defaultPrevented) triggerProps.onClick(event);
          },
          onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
            children.props.onKeyDown?.(event);
            if (!event.defaultPrevented) triggerProps.onKeyDown(event);
          },
        })}
      </span>
    );
  }

  return (
    <span
      className="icedr-menu-trigger-anchor"
      ref={(node) => {
        triggerRef.current = node;
      }}
    >
      <button {...triggerProps} type="button">
        {children}
      </button>
    </span>
  );
}

type MenuTriggerChildProps = {
  "aria-controls"?: string;
  "aria-expanded"?: boolean;
  "aria-haspopup"?: "menu";
  "aria-label"?: string;
  onClick?: (event?: TriggerClickLikeEvent) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
};
