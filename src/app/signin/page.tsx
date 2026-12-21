"use client";

import { useEffect, useState, type FormEvent } from "react";
import { safeNextPath } from "@/lib/client";
import { useSession } from "@/lib/session-client";
import { ThemeToggle } from "@/lib/theme";

export default function SigninPage() {
  const { user, loading, login } = useSession();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [passwordChanged, setPasswordChanged] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setPasswordChanged(params.get("reason") === "password-changed");
    if (user && !loading) window.location.replace(safeNextPath(params.get("next")));
  }, [user, loading]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || loading) return;
    setBusy(true); setError("");
    try { await login(email.trim(), password); }
    catch { setError("Unable to sign in. Check your email and password and try again."); }
    finally { setPassword(""); setBusy(false); }
  }

  return (
    <main className="mx-auto flex min-h-full max-w-md flex-col px-6 py-12">
      <header className="mb-8 flex items-center justify-between gap-3">
        <span className="text-[19px] font-semibold tracking-tight">Studio</span>
        <ThemeToggle />
      </header>
      <div className="card"><div className="bd">
        <h1 className="text-[22px] font-semibold tracking-tight">Sign in</h1>
        <p className="mt-2 text-[13.5px] leading-relaxed text-ink2">Access your brands, production plans and storyboards.</p>
        {passwordChanged && <p role="status" className="mt-4 rounded-lg bg-success-soft p-3 text-[13px] text-success">Password changed. All sessions were signed out. Sign in with your new password.</p>}
        <form onSubmit={submit} className="mt-6 grid gap-4" aria-busy={busy}>
          <label className="block">
            <span className="mb-1 block text-[12px] font-semibold text-ink2">Email</span>
            <input className="field" name="email" type="email" autoComplete="username" required
              value={email} onChange={(event) => setEmail(event.target.value)} disabled={busy} />
          </label>
          <label className="block">
            <span className="mb-1 block text-[12px] font-semibold text-ink2">Password</span>
            <input className="field" name="password" type="password" autoComplete="current-password" required minLength={12} maxLength={128}
              value={password} onChange={(event) => setPassword(event.target.value)} disabled={busy} />
          </label>
          {error && <p role="alert" className="text-[13px] text-danger">{error}</p>}
          <button type="submit" className="btn btn-p" disabled={busy || loading || !!user}>
            {loading ? "Checking session…" : busy || user ? "Signing in…" : "Sign in"}
          </button>
        </form>
      </div></div>
      <p className="mt-5 text-[12.5px] leading-relaxed text-ink2">Accounts are created by the Studio owner. There is no public sign-up. Contact your owner if you need access or a password reset.</p>
    </main>
  );
}
