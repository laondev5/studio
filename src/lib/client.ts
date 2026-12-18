"use client";
import { useCallback, useEffect, useRef, useState } from "react";

export const ACTOR_KEY = "studio:actor";

export function getActor(): string {
  if (typeof window === "undefined") return "abraham";
  return localStorage.getItem(ACTOR_KEY) || "abraham";
}
export function setActor(v: string) {
  if (typeof window !== "undefined") localStorage.setItem(ACTOR_KEY, v);
}

export async function api<T = any>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "content-type": "application/json", "x-actor": getActor(), ...(init?.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `${res.status} ${res.statusText}`);
  return data as T;
}

/** Polls so the human's browser and any agent edits converge without a websocket layer. */
export function useApi<T>(path: string | null, pollMs = 0) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!!path);
  const alive = useRef(true);

  const reload = useCallback(async () => {
    if (!path) return;
    try {
      const d = await api<T>(path);
      if (alive.current) { setData(d); setError(null) }
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    alive.current = true; setLoading(!!path);
    reload();
    const t = pollMs && path ? setInterval(reload, pollMs) : null;
    return () => { alive.current = false; if (t) clearInterval(t) };
  }, [reload, pollMs, path]);

  return { data, error, loading, reload };
}

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

export function debounce<A extends unknown[]>(fn: (...a: A) => void, ms: number) {
  let t: ReturnType<typeof setTimeout> | null = null;
  return (...a: A) => { if (t) clearTimeout(t); t = setTimeout(() => fn(...a), ms) };
}
