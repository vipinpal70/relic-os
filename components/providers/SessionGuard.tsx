"use client";

import { useEffect } from "react";
import { logout } from "@/app/actions/auth";

/**
 * Keeps the signed-in session alive while the user is working, and ends it
 * after a period of inactivity.
 *
 * - Access tokens are short-lived and the server only refreshes them on a full
 *   page load. Without this, client-side requests start failing with 401
 *   ("Unauthorized") until the page is reloaded, and lists show "no data".
 *   This wraps window.fetch: on a 401 from our own /api it refreshes the
 *   tokens once and retries the request. If the session cannot be refreshed,
 *   it sends the user to the login page.
 * - While the user is active, a heartbeat refreshes the tokens before they
 *   expire, so requests do not hit 401 in the first place.
 * - After IDLE_TIMEOUT_MS with no user input (in any tab), it logs out.
 */

// Keep in sync with IDLE_TIMEOUT_MS in lib/auth.ts
const IDLE_TIMEOUT_MS = 2 * 60 * 60 * 1000; // 2 hours
const HEARTBEAT_MS = 10 * 60 * 1000; // refresh at most every 10 min while active
const CHECK_INTERVAL_MS = 30 * 1000;
const ACTIVITY_KEY = "relic:lastActivity";

let refreshInFlight: Promise<boolean> | null = null;

function readLastActivity(): number {
  try {
    const v = Number(localStorage.getItem(ACTIVITY_KEY));
    return Number.isFinite(v) && v > 0 ? v : Date.now();
  } catch {
    return Date.now();
  }
}

function writeLastActivity(ts: number) {
  try {
    localStorage.setItem(ACTIVITY_KEY, String(ts));
  } catch {
    // storage unavailable (private mode): idle check falls back to "active"
  }
}

function isIdle(): boolean {
  return Date.now() - readLastActivity() > IDLE_TIMEOUT_MS;
}

function goToLogin(expired: boolean) {
  const path = window.location.pathname + window.location.search;
  const params = new URLSearchParams();
  if (path && path !== "/dashboard" && !path.startsWith("/login")) params.set("redirect", path);
  if (expired) params.set("expired", "1");
  const qs = params.toString();
  window.location.assign(`/login${qs ? `?${qs}` : ""}`);
}

async function refreshTokens(originalFetch: typeof fetch): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = originalFetch("/api/auth/refresh", { method: "POST", credentials: "same-origin" })
      .then((res) => res.ok)
      .catch(() => false)
      .finally(() => {
        refreshInFlight = null;
      });
  }
  return refreshInFlight;
}

function isOwnApiRequest(input: RequestInfo | URL): boolean {
  try {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, window.location.origin);
    return (
      url.origin === window.location.origin &&
      url.pathname.startsWith("/api/") &&
      !url.pathname.startsWith("/api/auth/")
    );
  } catch {
    return false;
  }
}

export function SessionGuard() {
  useEffect(() => {
    const w = window as typeof window & { __relicFetchPatched?: boolean; __relicOriginalFetch?: typeof fetch };
    const originalFetch = w.__relicOriginalFetch ?? window.fetch.bind(window);
    w.__relicOriginalFetch = originalFetch;

    let loggingOut = false;
    const endSession = (expired: boolean) => {
      if (loggingOut) return;
      loggingOut = true;
      if (expired) {
        // Invalidates the server session and redirects to /login?expired=1
        logout("idle").catch(() => goToLogin(true));
      } else {
        goToLogin(false);
      }
    };

    if (!w.__relicFetchPatched) {
      w.__relicFetchPatched = true;
      window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
        // A Request body can only be read once: keep a copy for the retry
        const retryInput = input instanceof Request ? input.clone() : input;
        const res = await originalFetch(input, init);
        if (res.status !== 401 || !isOwnApiRequest(input)) return res;

        if (isIdle()) {
          endSession(true);
          return res;
        }
        const refreshed = await refreshTokens(originalFetch);
        if (!refreshed) {
          endSession(false);
          return res;
        }
        return originalFetch(retryInput, init);
      };
    }

    // ── Activity tracking ──────────────────────────────────────────────
    writeLastActivity(Date.now());
    let lastHeartbeat = Date.now();
    let lastWrite = 0;

    const onActivity = () => {
      const now = Date.now();
      // Throttle storage writes (mousemove fires constantly)
      if (now - lastWrite < 5000) return;
      lastWrite = now;
      // Coming back to a tab after the timeout: end the session, don't revive it
      if (isIdle()) {
        endSession(true);
        return;
      }
      writeLastActivity(now);
    };

    const events: (keyof WindowEventMap)[] = ["mousemove", "mousedown", "keydown", "scroll", "touchstart", "wheel"];
    events.forEach((e) => window.addEventListener(e, onActivity, { passive: true }));

    const check = async () => {
      if (loggingOut) return;
      if (isIdle()) {
        endSession(true);
        return;
      }
      // Heartbeat: keep the tokens fresh while the user is actually working
      const recentlyActive = Date.now() - readLastActivity() < HEARTBEAT_MS;
      if (recentlyActive && Date.now() - lastHeartbeat >= HEARTBEAT_MS) {
        lastHeartbeat = Date.now();
        const ok = await refreshTokens(originalFetch);
        if (!ok) endSession(false);
      }
    };

    const interval = window.setInterval(check, CHECK_INTERVAL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") check();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
      events.forEach((e) => window.removeEventListener(e, onActivity));
    };
  }, []);

  return null;
}
