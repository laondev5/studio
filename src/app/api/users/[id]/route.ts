import { NextResponse } from "next/server";
import { User, Session, logActivity } from "@/lib/models";
import { withAuth, who, bad } from "@/lib/api";
import { requireOwner } from "@/lib/auth";
import { currentAuth } from "@/lib/auth-context";
import { readJson, objectId } from "@/lib/validation";
import { hashPassword, validatePassword } from "@/lib/password";
import { userFields, publicAccounts } from "@/lib/users";
type Ctx = { params: Promise<{ id: string }> };
export async function PATCH(req: Request, { params }: Ctx) {
  return withAuth(req, async () => {
    requireOwner();
    const { id } = await params;
    const prior = await User.findById(objectId(id)).lean();
    if (!prior) return bad("no such account", 404);
    const body = await readJson(req, ["name", "role", "brands", "active", "password"], 16000);
    if (!Object.keys(body).length) return bad("at least one field is required");
    if (String(prior._id) === currentAuth().user.id && (("role" in body && body.role !== prior.role) || body.active === false || "password" in body)) return bad("use account settings for your own password; you cannot demote or disable yourself", 403);
    // Active owners are immutable through another account, preventing concurrent last-owner removal.
    if (prior.active && prior.role === "owner" && (body.active === false || ("role" in body && body.role !== "owner"))) return bad("an active owner cannot be disabled or demoted", 403);
    const patch = await userFields(body);
    if ("password" in body) { validatePassword(body.password); patch.passwordHash = await hashPassword(body.password); }
    const security = ["role", "brands", "active", "password"].some(key => key in body);
    const saved = await User.findOneAndUpdate({ _id: prior._id, authVersion: prior.authVersion }, { $set: patch, ...(security ? { $inc: { authVersion: 1 } } : {}) }, { new: true, runValidators: true }).lean();
    if (!saved) return bad("account changed; reload before saving", 409);
    if (security) await Session.deleteMany({ user: prior._id, authVersion: { $lte: prior.authVersion } });
    await logActivity(undefined, who(req), "account updated", id, JSON.stringify({ fields: Object.keys(body), before: { role: prior.role, active: prior.active, brands: prior.brands.map(String) }, after: { role: saved.role, active: saved.active, brands: saved.brands.map(String) } }));
    return NextResponse.json((await publicAccounts([saved]))[0]);
  });
}
