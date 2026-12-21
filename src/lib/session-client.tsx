"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api, ApiError, getSession, redirectToSignin, SESSION_EXPIRED, type Session, type SessionUser } from "./client";

export const roleLabel = (role: SessionUser["role"]) => role === "client-review" ? "Client review" : role === "owner" ? "Owner" : "Editor";

type SessionState = {
  user: SessionUser | null;
  loading: boolean;
  canEdit: boolean;
  isOwner: boolean;
  reload: () => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  changePassword: (currentPassword: string, password: string) => Promise<void>;
};

const SessionContext = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [checkedPath, setCheckedPath] = useState<string | null>(null);
  const [error, setError] = useState("");
  const version = useRef(0);
  const publicPage = /^\/signin\/?$/.test(pathname);

  const clear = useCallback(() => {
    version.current += 1;
    setUser(null); setError(""); setLoading(false); setCheckedPath(null);
  }, []);

  const reload = useCallback(async () => {
    const request = ++version.current;
    try {
      const session = await getSession();
      if (request !== version.current) return;
      setUser(session.user); setError("");
    } catch (e) {
      if (request !== version.current) return;
      setUser(null);
      setError(e instanceof ApiError && e.status === 401 ? "" : "Unable to verify your session. Please try again.");
    } finally {
      if (request === version.current) { setLoading(false); setCheckedPath(pathname); }
    }
  }, [pathname]);

  useEffect(() => {
    const expired = () => { clear(); setCheckedPath(pathname); };
    window.addEventListener(SESSION_EXPIRED, expired);
    void reload();
    const onFocus = () => { void reload(); };
    window.addEventListener("focus", onFocus);
    return () => {
      version.current += 1;
      window.removeEventListener(SESSION_EXPIRED, expired);
      window.removeEventListener("focus", onFocus);
    };
  }, [reload, clear]);

  const login = useCallback(async (email: string, password: string) => {
    const request = ++version.current;
    const session = await api<Session>("/api/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
    if (request !== version.current) return;
    setUser(session.user); setError(""); setLoading(false); setCheckedPath(pathname);
  }, [pathname]);

  const logout = useCallback(async () => {
    await api("/api/auth/logout", { method: "POST", body: "{}" });
    clear();
    window.location.replace("/signin");
  }, [clear]);

  const changePassword = useCallback(async (currentPassword: string, password: string) => {
    if (password.length < 12 || password.length > 128) throw new Error("Use a password between 12 and 128 characters.");
    await api("/api/auth/password", { method: "POST", body: JSON.stringify({ currentPassword, password }) });
    clear();
    window.location.replace("/signin?reason=password-changed");
  }, [clear]);

  const ready = !loading && checkedPath === pathname;
  const value: SessionState = {
    user, loading: loading || !ready,
    canEdit: !!user && ready && (user.role === "owner" || user.role === "editor"),
    isOwner: user?.role === "owner" && ready,
    reload, login, logout, changePassword,
  };

  return (
    <SessionContext.Provider value={value}>
      {publicPage || (ready && user) ? children : error ? (
        <main className="mx-auto max-w-lg px-6 py-16">
          <div className="card studio-alert-danger"><div className="bd">
            <h1 className="text-[16px] font-semibold">Session unavailable</h1>
            <p role="alert" className="mt-2 text-[13.5px] text-ink2">{error}</p>
            <button type="button" className="btn mt-4" onClick={() => { void reload(); }}>Try again</button>
          </div></div>
        </main>
      ) : (
        <main className="mx-auto max-w-lg px-6 py-16">
          <p role="status" className="text-[13.5px] text-ink2">{loading || !ready ? "Checking your session…" : "Redirecting to sign in…"}</p>
          {!loading && !user && <button type="button" className="btn mt-4" onClick={redirectToSignin}>Sign in</button>}
        </main>
      )}
    </SessionContext.Provider>
  );
}

export function useSession(): SessionState {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useSession must be used within SessionProvider");
  return session;
}

export function SessionMenu() {
  const { user, isOwner, logout } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!user) return null;

  async function signOut() {
    setBusy(true); setError("");
    try { await logout(); }
    catch { setError("Unable to sign out. Please try again."); setBusy(false); }
  }

  return (
    <div className="flex flex-wrap items-center justify-end gap-2 text-[12px]">
      <div className="text-right">
        <div className="font-semibold text-ink">{user.name || user.email}</div>
        <div className="text-ink2">{roleLabel(user.role)}</div>
      </div>
      <Link href="/settings" className="btn">{isOwner ? "Settings" : "Account"}</Link>
      <button type="button" className="btn" disabled={busy} onClick={signOut}>{busy ? "Signing out…" : "Sign out"}</button>
      {error && <p role="alert" className="w-full text-danger">{error}</p>}
    </div>
  );
}
