/**
 * Stable per-browser anonymous identity for the prelaunch period and as a
 * fallback when Replit Auth headers are not present.
 *
 * Order of resolution
 * -------------------
 * 1. ``window.REPLIT_USER_ID``      — set when deployed behind Replit Auth.
 * 2. ``localStorage["mindbloom.uid"]`` — generated UUID, persistent per device.
 * 3. In-memory UUID (session-only) — used when ``localStorage`` access throws,
 *    which happens inside cross-origin iframes with third-party storage
 *    blocked. The same value is reused for the lifetime of the page so the
 *    backend's per-user quota / history / invite buckets remain stable.
 *
 * The same value is sent to the backend in the ``X-MindBloom-User-Id`` header.
 */

const STORAGE_KEY = "mindbloom.uid";

declare global {
  interface Window {
    REPLIT_USER_ID?: string;
    __mindbloom_uid?: string;
  }
}

function makeId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return `anon-${crypto.randomUUID().slice(0, 18)}`;
  }
  return `anon-${Math.random().toString(36).slice(2, 12)}${Date.now().toString(36)}`;
}

function safeGet(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function safeSet(value: string): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, value);
  } catch {
    /* third-party storage blocked — fall back to in-memory id */
  }
}

let cached: string | null = null;

export function getStableUserId(): string {
  if (cached) return cached;
  try {
    if (typeof window === "undefined") {
      cached = "anon-ssr";
      return cached;
    }
    if (window.REPLIT_USER_ID) {
      cached = window.REPLIT_USER_ID;
      return cached;
    }

    // 1. Try localStorage (persistent across page reloads)
    let id = safeGet();
    if (id) {
      cached = id;
      window.__mindbloom_uid = id;
      return id;
    }

    // 2. Try window.__mindbloom_uid (survives HMR module reloads,
    //    lost on page reload — acts as session-level stable ID)
    if (window.__mindbloom_uid) {
      cached = window.__mindbloom_uid;
      safeSet(cached);
      return cached;
    }

    // 3. Generate new ID and save everywhere possible
    id = makeId();
    safeSet(id);
    window.__mindbloom_uid = id;
    cached = id;
    return id;
  } catch {
    // Absolute last-resort fallback so callers never see an empty id.
    cached = `anon-fallback-${Date.now().toString(36)}`;
    window.__mindbloom_uid = cached;
    return cached;
  }
}
