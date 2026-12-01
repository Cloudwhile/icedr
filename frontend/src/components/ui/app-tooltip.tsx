"use client";

import {
  cloneElement,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import type { CSSProperties, MutableRefObject, ReactNode } from "react";
import { cn } from "./cn";
import type { Palette } from "@/features/file/model";

export type AppTooltipPlacement = "top" | "bottom" | "left" | "right" | "top start" | "top end" | "bottom start" | "bottom end";

export type AppTooltipProps = {
  children: ReactNode;
  className?: string;
  closeDelay?: number;
  content: ReactNode;
  delay?: number;
  isDisabled?: boolean;
  palette: Palette;
  placement?: AppTooltipPlacement;
  showArrow?: boolean;
};

const tooltipOffset = 8;
const viewportPadding = 8;

type TooltipChildProps = {
  children: ReactNode;
  describedBy?: string;
  onClose: () => void;
  onOpen: () => void;
  triggerRef: MutableRefObject<HTMLSpanElement | null>;
};

export function AppTooltip({
  children,
  className,
  closeDelay = 120,
  content,
  delay = 450,
  isDisabled,
  palette,
  placement,
  showArrow = true,
}: AppTooltipProps) {
  const tooltipId = useId();
  const triggerRef = useRef<HTMLSpanElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  const effectivePlacement = placement ?? "top";

  const clearTimer = (timerRef: React.MutableRefObject<number | null>) => {
    if (timerRef.current === null) return;
    window.clearTimeout(timerRef.current);
    timerRef.current = null;
  };

  const cancelClose = useCallback(() => {
    clearTimer(closeTimerRef);
  }, []);

  const close = useCallback(() => {
    clearTimer(openTimerRef);
    clearTimer(closeTimerRef);
    closeTimerRef.current = window.setTimeout(() => {
      setOpen(false);
      setPosition(null);
    }, closeDelay);
  }, [closeDelay]);

  const openTooltip = useCallback(() => {
    clearTimer(openTimerRef);
    clearTimer(closeTimerRef);
    openTimerRef.current = window.setTimeout(() => {
      setOpen(true);
    }, delay);
  }, [delay]);

  const resolvePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;

    const rect = trigger.getBoundingClientRect();
    const tooltipRect = contentRef.current?.getBoundingClientRect();
    const halfWidth = tooltipRect ? tooltipRect.width / 2 : 0;
    const tooltipHeight = tooltipRect ? tooltipRect.height : 0;
    const xCenter = rect.left + rect.width / 2;
    const yCenter = rect.top + rect.height / 2;
    let nextX = xCenter;
    let nextY = rect.top - tooltipOffset;

    if (effectivePlacement.startsWith("bottom")) {
      nextY = rect.bottom + tooltipOffset;
    } else if (effectivePlacement.startsWith("left")) {
      nextX = rect.left - tooltipOffset;
      nextY = yCenter;
    } else if (effectivePlacement.startsWith("right")) {
      nextX = rect.right + tooltipOffset;
      nextY = yCenter;
    }

    if (effectivePlacement.endsWith("start")) nextX = rect.left;
    if (effectivePlacement.endsWith("end")) nextX = rect.right;

    const minX = effectivePlacement.startsWith("top") || effectivePlacement.startsWith("bottom")
      ? effectivePlacement.endsWith("start")
        ? viewportPadding
        : effectivePlacement.endsWith("end")
          ? viewportPadding + (tooltipRect?.width ?? 0)
          : viewportPadding + halfWidth
      : viewportPadding;
    const maxX = effectivePlacement.startsWith("top") || effectivePlacement.startsWith("bottom")
      ? effectivePlacement.endsWith("start")
        ? window.innerWidth - viewportPadding - (tooltipRect?.width ?? 0)
        : effectivePlacement.endsWith("end")
          ? window.innerWidth - viewportPadding
          : window.innerWidth - viewportPadding - halfWidth
      : window.innerWidth - viewportPadding;
    const minY = effectivePlacement.startsWith("top")
      ? viewportPadding + tooltipHeight
      : viewportPadding;
    const maxY = effectivePlacement.startsWith("bottom")
      ? window.innerHeight - viewportPadding - tooltipHeight
      : window.innerHeight - viewportPadding;

    setPosition({
      x: Math.max(minX, Math.min(nextX, Math.max(minX, maxX))),
      y: Math.max(minY, Math.min(nextY, Math.max(minY, maxY))),
    });
  }, [effectivePlacement]);

  useLayoutEffect(() => {
    if (!open) return;
    resolvePosition();
    const frame = window.requestAnimationFrame(resolvePosition);
    return () => window.cancelAnimationFrame(frame);
  }, [open, resolvePosition]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        clearTimer(openTimerRef);
        clearTimer(closeTimerRef);
        setOpen(false);
        setPosition(null);
      }
    };
    window.addEventListener("resize", resolvePosition);
    window.addEventListener("scroll", resolvePosition, true);
    window.addEventListener("keydown", handleKeyDown, true);

    return () => {
      window.removeEventListener("resize", resolvePosition);
      window.removeEventListener("scroll", resolvePosition, true);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [open, resolvePosition]);

  useEffect(() => {
    return () => {
      clearTimer(openTimerRef);
      clearTimer(closeTimerRef);
    };
  }, []);

  if (isDisabled || !content) return <>{children}</>;

  const [basePlacement, alignment] = effectivePlacement.split(" ") as [string, string | undefined];

  return (
    <>
      <TooltipTrigger
        describedBy={open ? tooltipId : undefined}
        onClose={close}
        onOpen={openTooltip}
        triggerRef={triggerRef}
      >
        {children}
      </TooltipTrigger>
      {open && position ? createPortal(
        <div
          className={cn("icedr-tooltip-content", className)}
          data-align={alignment}
          data-arrow={showArrow ? "true" : undefined}
          data-placement={basePlacement}
          id={tooltipId}
          onPointerEnter={cancelClose}
          onPointerLeave={close}
          ref={contentRef}
          role="tooltip"
          style={{
            "--tooltip-border": palette.hairlineStrong,
            "--tooltip-bg": palette.overlay,
            "--tooltip-color": palette.ink,
            "--tooltip-shadow": palette.shadowPopover,
            left: position.x,
            top: position.y,
          } as CSSProperties}
        >
          {content}
        </div>,
        document.body,
      ) : null}
    </>
  );
}

function TooltipTrigger({ children, describedBy, onClose, onOpen, triggerRef }: TooltipChildProps) {
  const child =
    describedBy && isValidElement<{ "aria-describedby"?: string }>(children)
      ? cloneElement(children, {
          "aria-describedby": children.props["aria-describedby"]
            ? `${children.props["aria-describedby"]} ${describedBy}`
            : describedBy,
        })
      : children;

  return (
    <span
      className="icedr-tooltip-trigger"
      onBlurCapture={onClose}
      onFocusCapture={(event) => {
        if (
          event.target instanceof HTMLElement &&
          event.target.matches(":focus-visible")
        ) {
          onOpen();
        }
      }}
      onPointerEnter={onOpen}
      onPointerLeave={onClose}
      ref={triggerRef}
    >
      {child}
    </span>
  );
}
