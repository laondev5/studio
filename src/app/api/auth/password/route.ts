import { NextResponse } from "next/server";
import { withAuth, who, bad } from "@/lib/api";
import { User, Session, logActivity, LoginAttempt } from "@/lib/models";
import { currentAuth, HttpError } from "@/lib/auth-context";
import { COOKIE, cookieOptions } from "@/lib/auth";
import { readJson } from "@/lib/validation";
import { hashPassword, validatePassword, verifyPassword } from "@/lib/password";
export async function POST(req: Request) {
  return withAuth(req, async () => {
    const body = await readJson(req, ["currentPassword", "password"], 4000);
    validatePassword(body.password);
    if (typeof body.currentPassword !== "string" || body.currentPassword.length > 128) return bad("invalid current password");
    const { user } = currentAuth();
    const window = Math.floor(Date.now() / 900_000);
    const attempt = await LoginAttempt.findOneAndUpdate({ _id: `password:${user.id}:${window}` }, { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((window + 2) * 900_000) } }, { upsert: true, new: true });
    if (attempt!.count > 15) throw new HttpError("too many password attempts; try later", 429);
    const prior = await User.findById(user.id).select("+passwordHash").lean();
    if (!prior || !await verifyPassword(body.currentPassword, prior.passwordHash)) return bad("invalid current password");
    const saved = await User.findOneAndUpdate({ _id: prior._id, authVersion: user.authVersion }, { $set: { passwordHash: await hashPassword(body.password) }, $inc: { authVersion: 1 } });
    if (!saved) return bad("account changed; sign in again", 409);
    await Session.deleteMany({ user: prior._id, authVersion: { $lte: prior.authVersion } });
    await logActivity(undefined, who(req), "password changed", user.id);
    const response = NextResponse.json({ ok: true });
    response.cookies.set(COOKIE, "", { ...cookieOptions(), maxAge: 0 });
    return response;
  }, { account: true });
}
