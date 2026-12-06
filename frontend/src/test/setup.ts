import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterAll, afterEach, vi } from "vitest";

afterEach(() => {
  cleanup();
});

afterAll(async () => {
  if (!vi.isFakeTimers()) {
    // Allow short third-party post-render timers (e.g. input-otp 0/10/50ms effects)
    // to settle while jsdom's window is still alive.
    await new Promise((resolve) => setTimeout(resolve, 80));
  }
});
