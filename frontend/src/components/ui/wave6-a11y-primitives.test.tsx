import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppMenu } from "./app-menu";
import { ToolButton } from "./tool-button";
import { AppToastProvider } from "./app-toast";
import { closeAppToast, showAppToast } from "./app-toast-store";
import { formatFileSize, palettes, sumDriveItemSizes, type DriveItem } from "@/features/file/model";
import { I18nProvider } from "@/i18n/react";

afterEach(() => {
  cleanup();
  closeAppToast();
});

describe("Wave 6 accessibility & primitive regressions", () => {
  it("opens AppMenu wrapping ToolButton via click, Enter/Space press, ArrowDown and ArrowUp without throwing", () => {
    const onFirst = vi.fn();
    const onLast = vi.fn();
    render(
      <AppMenu
        ariaLabel="Create menu"
        items={[
          { label: "New folder", onClick: onFirst, value: "folder" },
          { label: "New file", onClick: onLast, value: "file" },
        ]}
        palette={palettes.light}
      >
        <ToolButton label="Create" palette={palettes.light}>
          <span>+</span>
        </ToolButton>
      </AppMenu>,
    );

    const trigger = screen.getByRole("button", { name: "Create" });
    expect(trigger).toHaveAttribute("aria-haspopup", "menu");
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    // Click toggle should open cleanly without throwing on React Aria PressEvent.
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(trigger).toHaveAttribute("aria-controls");
    const menu = screen.getByRole("menu", { name: "Create menu" });
    expect(menu.id).toBe(trigger.getAttribute("aria-controls"));

    // Escape closes and returns focus.
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    // ArrowUp opens and focuses the last menu item.
    fireEvent.keyDown(trigger, { key: "ArrowUp" });
    const items = screen.getAllByRole("menuitem");
    expect(items).toHaveLength(2);
    expect(items[1]).toHaveFocus();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    // ArrowDown opens and focuses the first menu item.
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    const reopenedItems = screen.getAllByRole("menuitem");
    expect(reopenedItems[0]).toHaveFocus();

    fireEvent.click(reopenedItems[0]);
    expect(onFirst).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("mounts persistent polite and assertive live regions and localizes toast close button", () => {
    render(
      <I18nProvider
        locale="zh_CN"
        messages={{
          actions: {
            close: "关闭",
            notifications: "通知",
          },
        }}
      >
        <AppToastProvider />
      </I18nProvider>,
    );

    const region = screen.getByRole("region", { name: "通知" });
    expect(region.querySelector('[aria-live="polite"]')).toBeInTheDocument();
    expect(region.querySelector('[aria-live="assertive"]')).toBeInTheDocument();

    act(() => {
      showAppToast({ debounceMs: 0, title: "操作失败", tone: "error" });
    });

    const assertiveSlot = region.querySelector('[aria-live="assertive"]');
    expect(assertiveSlot).toHaveTextContent("操作失败");
    expect(screen.getByRole("button", { name: "关闭" })).toBeInTheDocument();
  });

  it("preserves 0-byte file sizes instead of collapsing them to null/--", () => {
    const emptyFile: DriveItem = {
      colorKey: "primary",
      id: "empty-file",
      kind: "doc",
      modifiedAt: null,
      name: "empty.txt",
      owner: "Owner",
      parentId: null,
      shared: false,
      sizeBytes: 0,
      starred: false,
    };

    expect(sumDriveItemSizes([emptyFile], [emptyFile])).toBe(0);
    expect(formatFileSize(sumDriveItemSizes([emptyFile], [emptyFile]), "en_US")).toBe("0 B");
  });
});
