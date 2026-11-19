import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DriveItem } from "@/features/file/model";
import { useDriveStar } from "./use-drive-star";

const { update } = vi.hoisted(() => ({ update: vi.fn() }));
vi.mock("@/lib/drive-api", () => ({ updateFileNodeState: update }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const file: DriveItem = {
  id: "file",
  name: "report.txt",
  kind: "doc",
  parentId: null,
  owner: "Owner",
  modifiedAt: null,
  sizeBytes: 1,
  shared: false,
  starred: false,
  colorKey: "primary",
};

function setup() {
  const feedback = vi.fn();
  return {
    feedback,
    ...renderHook(() => {
      const [items, setItems] = useState([file]);
      const toggle = useDriveStar({
        contextKey: "workspace",
        items,
        setDriveItems: setItems,
        setArchivedItems: vi.fn(),
        getApiFeedback: () => "offline",
        showFeedback: feedback,
      });
      return { items, setItems, toggle };
    }),
  };
}

describe("workspace star updates", () => {
  it("serializes requests and preserves the latest intent during rapid toggles", async () => {
    let finish!: (value: unknown) => void;
    update
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      )
      .mockResolvedValue({ starred: false });
    const { result } = setup();
    act(() => {
      result.current.toggle(file.id);
      result.current.toggle(file.id);
    });
    expect(update).toHaveBeenCalledTimes(1);
    expect(result.current.items[0].starred).toBe(false);
    await act(async () => finish({ starred: true }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    expect(update.mock.calls.map(([, input]) => input.starred)).toEqual([
      true,
      false,
    ]);
    expect(result.current.items[0].starred).toBe(false);
  });

  it("rolls back a failed update without reverting newer file metadata", async () => {
    let fail!: (error: Error) => void;
    update.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
    );
    const { result, feedback } = setup();
    act(() => result.current.toggle(file.id));
    expect(result.current.items[0].starred).toBe(true);
    act(() =>
      result.current.setItems((items) =>
        items.map((item) => ({ ...item, name: "renamed.txt", shared: true })),
      ),
    );
    await act(async () => fail(new Error("offline")));
    expect(result.current.items[0]).toMatchObject({
      name: "renamed.txt",
      shared: true,
      starred: false,
    });
    expect(feedback).toHaveBeenCalledWith("offline", "error");
  });
});
