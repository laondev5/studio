import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { User, LoginAttempt, Activity } from "@/lib/models";
import { checkOrigin, createSession, cookieOptions, COOKIE, digest } from "@/lib/auth";
import { authenticate } from "@/lib/auth";
import { failure } from "@/lib/api";
import { HttpError } from "@/lib/auth-context";
import { readJson, stringField } from "@/lib/validation";
import { verifyPassword, dummyHash } from "@/lib/password";
export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  try {
    checkOrigin(req);
    const body = await readJson(req, ["email", "password"], 4000);
    const email = stringField(body.email, "email", 254, true)!.toLowerCase();
    if (typeof body.password !== "string" || body.password.length > 128) throw new HttpError("invalid credentials", 401);
    await db();
    const window = Math.floor(Date.now() / 900_000);
    for (const [key, max] of [[`account:${digest(email)}:${window}`, 15]] as const) {
      const attempt = await LoginAttempt.findOneAndUpdate({ _id: key }, { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((window + 2) * 900_000) } }, { upsert: true, new: true });
      if (attempt!.count > max) throw new HttpError("too many sign-in attempts; try later", 429);
    }
    const user = await User.findOne({ email }).select("+passwordHash").lean();
    const valid = await verifyPassword(body.password, user?.passwordHash || dummyHash);
    if (!valid || !user?.active) {
      await Activity.create({ who: "unauthenticated", action: "sign-in failed", target: `account:${digest(email)}` });
      throw new HttpError("invalid credentials", 401);
    }
    const { token, expiresAt } = await createSession(user);
    const context = await authenticate(new Request(req.url, { headers: { cookie: `${COOKIE}=${token}` } }));
    await Activity.create({ user: user._id, who: user.email, userName: user.name, userRole: user.role, action: "signed in", target: "account" });
    const { authVersion: _version, ...publicUser } = context.user;
    const response = NextResponse.json({ user: publicUser, csrfToken: context.csrfToken });
    response.cookies.set(COOKIE, token, cookieOptions(expiresAt));
    response.headers.set("cache-control", "no-store");
    return response;
  } catch (error) { const response = failure(error); response.headers.set("cache-control", "no-store"); return response; }
}
