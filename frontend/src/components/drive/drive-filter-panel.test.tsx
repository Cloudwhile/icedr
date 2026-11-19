import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { palettes } from "@/features/file/model";
import { defaultDriveSearchFilters } from "@/views/drive/drive-search-model";
import { DriveFilterPanel } from "./drive-filter-panel";

vi.mock("@/i18n/react", () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock("@/views/drive/drive-primitives", () => ({
  LocalIcon: ({ name }: { name: string }) => <span data-icon={name} />,
  ToolButton: ({
    children,
    disabled,
    label,
    onClick,
    showLabel,
  }: {
    children: ReactNode;
    disabled?: boolean;
    label: string;
    onClick?: () => void;
    showLabel?: boolean;
  }) => (
    <button aria-label={label} disabled={disabled} onClick={onClick} type="button">
      {children}
      {showLabel ? <span>{label}</span> : null}
    </button>
  ),
}));

afterEach(() => {
  cleanup();
});

describe("DriveFilterPanel", () => {
  it("separates closing the panel from resetting active filters and supports Escape and outside dismissal", () => {
    const onClear = vi.fn();
    const onClose = vi.fn();
    render(
      <div>
        <button data-drive-filter-toggle="true" type="button">
          Toggle filters
        </button>
        <button data-testid="outside-button" type="button">
          Outside
        </button>
        <DriveFilterPanel
          filters={{ ...defaultDriveSearchFilters, type: "doc" }}
          onChange={vi.fn()}
          onClear={onClear}
          onClose={onClose}
          palette={palettes.light}
        />
      </div>,
    );

    const resetButton = screen.getByRole("button", { name: "audit.resetFilters" });
    const closeButton = screen.getByRole("button", { name: "app.close" });
    expect(resetButton).not.toBeDisabled();

    fireEvent.click(closeButton);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onClear).not.toHaveBeenCalled();

    fireEvent.click(resetButton);
    expect(onClear).toHaveBeenCalledTimes(1);

    fireEvent.pointerDown(screen.getByRole("button", { name: "Toggle filters" }));
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.pointerDown(screen.getByTestId("outside-button"));
    expect(onClose).toHaveBeenCalledTimes(2);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(3);
  });
});
