"use client";
import { useCallback, useEffect, useRef, useState } from "react";

export type UserRole = "owner" | "editor" | "client-review";
export type SessionUser = { id: string; email: string; name: string; role: UserRole; brands: string[] };
export type Session = { user: SessionUser; csrfToken: string };
export const SESSION_EXPIRED = "studio:session-expired";

export class ApiError extends Error {
  constructor(message: string, public status: number) { super(message); this.name = "ApiError"; }
}

export function safeNextPath(value: string | null | undefined): string {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return "/";
  try {
    const decoded = decodeURIComponent(value);
    if (decoded.startsWith("//") || /[\\\u0000-\u0020\u007f]/.test(decoded)) return "/";
    const url = new URL(value, "https://studio.local");
    if (url.origin !== "https://studio.local" || url.pathname.startsWith("//") || /^\/signin\/?$/.test(decodeURIComponent(url.pathname))) return "/";
    return url.pathname + url.search + url.hash;
  } catch { return "/"; }
}

export function redirectToSignin() {
  if (typeof window === "undefined" || /^\/signin\/?$/.test(window.location.pathname)) return;
  const next = safeNextPath(window.location.pathname + window.location.search + window.location.hash);
  window.location.replace(`/signin?next=${encodeURIComponent(next)}`);
}

async function responseData<T>(res: Response, login = false): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !login && typeof window !== "undefined") {
      window.dispatchEvent(new Event(SESSION_EXPIRED));
      redirectToSignin();
    }
    const message = login ? "Unable to sign in. Check your email and password and try again." :
      typeof data?.error === "string" ? data.error : `${res.status} ${res.statusText}`;
    throw new ApiError(message, res.status);
  }
  return data as T;
}

export async function getSession(signal?: AbortSignal): Promise<Session> {
  const res = await fetch("/api/auth/session", {
    credentials: "same-origin", cache: "no-store", signal, headers: { accept: "application/json" },
  });
  return responseData<Session>(res);
}

export async function api<T = any>(path: string, init?: RequestInit): Promise<T> {
  if (!path.startsWith("/api/") || path.startsWith("//") || /[\\\u0000-\u0020\u007f]/.test(path)) {
    throw new Error("API requests must use a local /api/ path.");
  }
  const method = (init?.method || "GET").toUpperCase();
  const login = method === "POST" && path.split("?")[0] === "/api/auth/login";
  const headers = new Headers(init?.headers);
  headers.delete("x-actor");
  headers.delete("x-csrf-token");
  headers.set("accept", "application/json");
  if (init?.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  if (!["GET", "HEAD", "OPTIONS"].includes(method) && !login) {
    const session = await getSession(init?.signal ?? undefined);
    if (!session.csrfToken) throw new Error("Session verification failed. Please sign in again.");
    headers.set("x-csrf-token", session.csrfToken);
  }
  const res = await fetch(path, { ...init, method, headers, credentials: "same-origin", cache: "no-store" });
  return responseData<T>(res, login);
}

export function useApi<T>(path: string | null, pollMs = 0) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!!path);
  const generation = useRef(0);

  const reload = useCallback(async () => {
    if (!path) return;
    const current = generation.current;
    try {
      const d = await api<T>(path);
      if (current === generation.current) { setData(d); setError(null); }
    } catch (e) {
      if (current === generation.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (current === generation.current) setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    generation.current += 1;
    setData(null); setError(null); setLoading(!!path);
    void reload();
    const t = pollMs && path ? setInterval(reload, pollMs) : null;
    return () => { generation.current += 1; if (t) clearInterval(t); };
  }, [reload, pollMs, path]);

  return { data, error, loading, reload };
}

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

export function debounce<A extends unknown[]>(fn: (...a: A) => void, ms: number) {
  let t: ReturnType<typeof setTimeout> | null = null;
  return (...a: A) => { if (t) clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}
