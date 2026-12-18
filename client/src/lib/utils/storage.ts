/**
 * Safe browser storage helpers for non-sensitive UI preferences only.
 * Never store authentication tokens or secrets here.
 */
export function readStorageItem(key: string): string | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return null;
    }

    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStorageItem(key: string, value: string): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return;
    }

    window.localStorage.setItem(key, value);
  } catch {
    // Gracefully ignore private mode / disabled storage exceptions.
  }
}

export function removeStorageItem(key: string): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return;
    }

    window.localStorage.removeItem(key);
  } catch {
    // Gracefully ignore unavailable storage.
  }
}
