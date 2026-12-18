import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";

configure({ asyncUtilTimeout: 3000 });
import { afterEach, beforeEach, vi } from "vitest";
import { advanceSessionEpoch, setUnauthorizedHandler } from "@/lib/api/client.ts";

class MockResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

if (typeof window !== "undefined") {
  if (!window.ResizeObserver) {
    window.ResizeObserver = MockResizeObserver;
  }

  if (!window.matchMedia) {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes("prefers-color-scheme: dark"),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
  }
}

beforeEach(() => {
  localStorage.clear();
  document.documentElement.classList.remove("dark", "light");
  document.documentElement.style.colorScheme = "";
  document.title = "";
  advanceSessionEpoch();
  setUnauthorizedHandler(null);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
