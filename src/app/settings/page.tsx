"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { api, useApi, type UserRole } from "@/lib/client";
import { SessionMenu, roleLabel, useSession } from "@/lib/session-client";
import { ThemeToggle } from "@/lib/theme";

type Account = { id: string; email: string; name: string; role: UserRole; brands: string[]; active: boolean };
type BrandChoice = { _id: string; slug: string; name: string };
const roles: UserRole[] = ["owner", "editor", "client-review"];

export default function SettingsPage() {
  const { user, isOwner } = useSession();
  const { data: users, loading, error, reload } = useApi<Account[]>(isOwner ? "/api/users" : null);
  const { data: brands, error: brandError, reload: reloadBrands } = useApi<BrandChoice[]>(isOwner ? "/api/brands" : null);
  const [editing, setEditing] = useState<Account | null>(null);
  const [message, setMessage] = useState("");
  if (!user) return null;

  function saved() {
    setMessage(editing ? "Account updated." : "Account created. Share the credentials securely; Studio does not send an invitation email.");
    setEditing(null);
    void reload();
  }

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <header className="mb-8 flex flex-wrap items-center gap-3">
        <Link href="/" className="btn">Brands</Link>
        <h1 className="text-[22px] font-semibold tracking-tight">{isOwner ? "Settings" : "Your account"}</h1>
        <div className="ml-auto flex flex-wrap items-center gap-2"><ThemeToggle /><SessionMenu /></div>
      </header>
      <ChangePassword />
      {isOwner && (
        <section className="mt-8" aria-labelledby="users-heading">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <h2 id="users-heading" className="text-[17px] font-semibold">User access</h2>
            <button type="button" className="btn" onClick={() => { void reload(); void reloadBrands(); }}>Refresh</button>
          </div>
          <p className="mb-4 text-[13px] leading-relaxed text-ink2">Only owners manage accounts. Inviting someone means creating an account here and sharing its credentials securely; no email is sent.</p>
          {message && <p role="status" className="mb-4 rounded-lg bg-success-soft p-3 text-[13px] text-success">{message}</p>}
          {(error || brandError) && <p role="alert" className="mb-4 rounded-lg bg-danger-soft p-3 text-[13px] text-danger">{error || brandError}</p>}
          {loading && !users && <p role="status" className="mb-4 text-[13px] text-ink2">Loading accounts…</p>}
          <div className="grid items-start gap-4 lg:grid-cols-[1fr_380px]">
            <div className="card overflow-x-auto">
              <table className="w-full text-left text-[13px]">
                <caption className="sr-only">Studio accounts and their access</caption>
                <thead><tr className="border-b border-line text-[11px] uppercase tracking-wider text-ink2">
                  <th scope="col" className="px-4 py-3">Account</th><th scope="col" className="px-4 py-3">Access</th><th scope="col" className="px-4 py-3">Status</th><th scope="col" className="px-4 py-3"><span className="sr-only">Actions</span></th>
                </tr></thead>
                <tbody>
                  {(users || []).map((account) => (
                    <tr key={account.id} className="border-b border-line last:border-0">
                      <td className="px-4 py-3"><div className="font-semibold">{account.name}{account.id === user.id ? " (you)" : ""}</div><div className="mt-1 break-all text-[12px] text-ink2">{account.email}</div></td>
                      <td className="px-4 py-3"><span className="chip">{roleLabel(account.role)}</span><div className="mt-1 text-[12px] text-ink2">{account.role === "owner" ? "All brands" : account.brands.map((slug) => brands?.find((brand) => brand.slug === slug)?.name || slug).join(", ") || "No assigned brands"}</div></td>
                      <td className="px-4 py-3 text-ink2">{account.active ? "Active" : "Disabled"}</td>
                      <td className="px-4 py-3"><button type="button" className="btn" aria-label={`Edit ${account.name || account.email}`} onClick={() => { setEditing(account); setMessage(""); }}>Edit</button></td>
                    </tr>
                  ))}
                  {users?.length === 0 && <tr><td colSpan={4} className="px-4 py-8 text-center text-ink2">No accounts found.</td></tr>}
                </tbody>
              </table>
            </div>
            <AccountForm key={editing?.id || "new"} account={editing} brands={brands || []} brandsReady={!!brands && !brandError} selfId={user.id} onSaved={saved} onCancel={() => setEditing(null)} />
          </div>
        </section>
      )}
    </main>
  );
}

function AccountForm({ account, brands, brandsReady, selfId, onSaved, onCancel }: {
  account: Account | null; brands: BrandChoice[]; brandsReady: boolean; selfId: string; onSaved: () => void; onCancel: () => void;
}) {
  const { isOwner, reload } = useSession();
  const [email, setEmail] = useState(account?.email || "");
  const [name, setName] = useState(account?.name || "");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<UserRole>(account?.role || "editor");
  const [assigned, setAssigned] = useState<string[]>(account?.brands || []);
  const [active, setActive] = useState(account?.active ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const self = account?.id === selfId;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isOwner || busy || !brandsReady) return;
    setError("");
    if ((!account || password) && (password.length < 12 || password.length > 128)) {
      setError("Use a password between 12 and 128 characters."); setPassword(""); return;
    }
    setBusy(true);
    try {
      if (account) {
        await api(`/api/users/${encodeURIComponent(account.id)}`, { method: "PATCH", body: JSON.stringify({
          name: name.trim(), brands: assigned,
          ...(!self ? { role, active, ...(password ? { password } : {}) } : {}),
        }) });
      } else {
        await api("/api/users", { method: "POST", body: JSON.stringify({ email: email.trim(), name: name.trim(), password, role, brands: assigned }) });
        setEmail(""); setName(""); setAssigned([]); setRole("editor");
      }
      onSaved();
      if (self) await reload();
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to save this account."); }
    finally { setPassword(""); setBusy(false); }
  }

  return (
    <div className="card">
      <div className="hd"><h3 className="text-[15px] font-semibold">{account ? "Edit account" : "Create account"}</h3>{account && <button type="button" className="btn ml-auto" onClick={onCancel} disabled={busy}>Cancel</button>}</div>
      <form onSubmit={submit} className="bd" aria-busy={busy}>
        <fieldset disabled={busy || !isOwner} className="grid min-w-0 gap-3">
          <legend className="sr-only">Account details</legend>
          <label><span className="mb-1 block text-[12px] text-ink2">Email</span><input className="field" name="email" type="email" autoComplete="off" required readOnly={!!account} value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          <label><span className="mb-1 block text-[12px] text-ink2">Name</span><input className="field" name="name" autoComplete="off" required value={name} onChange={(e) => setName(e.target.value)} /></label>
          {!self && <label><span className="mb-1 block text-[12px] text-ink2">{account ? "Reset password (optional)" : "Initial password"}</span><input className="field" name="password" type="password" autoComplete="new-password" required={!account} minLength={12} maxLength={128} aria-describedby="account-password-help" value={password} onChange={(e) => setPassword(e.target.value)} /><span id="account-password-help" className="mt-1 block text-[12px] text-ink2">12–128 characters.{account ? " Leave blank to keep the current password." : " Share it securely with the account holder."}</span></label>}
          <label><span className="mb-1 block text-[12px] text-ink2">Role</span><select className="field" value={role} disabled={self} onChange={(e) => setRole(e.target.value as UserRole)}>{roles.map((value) => <option key={value} value={value}>{roleLabel(value)}</option>)}</select></label>
          <fieldset className="grid gap-2 rounded-xl border border-line p-3" disabled={!brandsReady}>
            <legend className="px-1 text-[12px] font-semibold text-ink2">Assigned brands</legend>
            {!brandsReady && <p className="text-[12px] text-ink2">Brand access must load before saving.</p>}
            {brandsReady && brands.length === 0 && <p className="text-[12px] text-ink2">No brands available.</p>}
            {brands.map((brand) => <label key={brand._id} className="flex items-center gap-2 text-[13px]"><input type="checkbox" className="accent-orange-500" checked={assigned.includes(brand.slug)} onChange={(e) => setAssigned(e.target.checked ? [...assigned, brand.slug] : assigned.filter((slug) => slug !== brand.slug))} /><span>{brand.name}</span></label>)}
          </fieldset>
          <p className="text-[12px] leading-relaxed text-ink2">Owners can access every brand. Editors can edit assigned brands; client reviewers have read-only access. No assignments means no brand access for non-owners.</p>
          {account && <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" className="accent-orange-500" checked={active} disabled={self} onChange={(e) => setActive(e.target.checked)} />Account active</label>}
          {self && <p className="text-[12px] text-ink2">You cannot change your own role or disable your account. Use Change password above for your own password.</p>}
          {error && <p role="alert" className="text-[13px] text-danger">{error}</p>}
          <button type="submit" className="btn btn-p" disabled={!brandsReady || !name.trim() || (!account && (!email.trim() || password.length < 12))}>{busy ? "Saving…" : account ? "Save account" : "Create account"}</button>
        </fieldset>
      </form>
    </div>
  );
}

function ChangePassword() {
  const { user, changePassword } = useSession();
  const [currentPassword, setCurrentPassword] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError(""); setBusy(true);
    try {
      if (password.length < 12 || password.length > 128) throw new Error("Use a password between 12 and 128 characters.");
      if (password !== confirm) throw new Error("The new passwords do not match.");
      await changePassword(currentPassword, password);
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to change your password."); }
    finally { setCurrentPassword(""); setPassword(""); setConfirm(""); setBusy(false); }
  }

  return (
    <section className="card" aria-labelledby="password-heading">
      <div className="hd"><h2 id="password-heading" className="text-[15px] font-semibold">Change password</h2><span className="ml-auto break-all text-[12px] text-ink2">{user?.email}</span></div>
      <form onSubmit={submit} className="bd" aria-busy={busy}>
        <p id="password-help" className="mb-4 text-[13px] leading-relaxed text-ink2">Use 12–128 characters. Changing your password signs you out on every device, including this one.</p>
        <fieldset disabled={busy} className="grid min-w-0 gap-3 sm:grid-cols-3">
          <legend className="sr-only">Your password</legend>
          <input type="text" name="username" autoComplete="username" value={user?.email || ""} readOnly hidden />
          <label><span className="mb-1 block text-[12px] text-ink2">Current password</span><input className="field" name="currentPassword" type="password" autoComplete="current-password" maxLength={128} required value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} /></label>
          <label><span className="mb-1 block text-[12px] text-ink2">New password</span><input className="field" name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required aria-describedby="password-help" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
          <label><span className="mb-1 block text-[12px] text-ink2">Confirm new password</span><input className="field" name="confirm" type="password" autoComplete="new-password" minLength={12} maxLength={128} required value={confirm} onChange={(e) => setConfirm(e.target.value)} /></label>
          <button type="submit" className="btn btn-p sm:col-span-3 sm:justify-self-start">{busy ? "Changing password…" : "Change password and sign out"}</button>
        </fieldset>
        {error && <p role="alert" className="mt-3 text-[13px] text-danger">{error}</p>}
      </form>
    </section>
  );
}
