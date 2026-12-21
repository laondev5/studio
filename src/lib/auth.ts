import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { Types } from "mongoose";
import { User, Session } from "./models";
import { currentAuth, HttpError, type AuthContext } from "./auth-context";

export const COOKIE = "studio_session";
export const digest = (value: string) => createHash("sha256").update(value).digest("hex");
export function cookieToken(req: Request) {
  const matches = (req.headers.get("cookie") || "").split(";").map(v => v.trim()).filter(v => v.startsWith(`${COOKIE}=`));
  const token = matches.length === 1 ? matches[0].slice(COOKIE.length + 1) : "";
  return /^[a-f\d]{64}$/.test(token) ? token : null;
}
export async function authenticate(req: Request): Promise<AuthContext> {
  const token = cookieToken(req);
  if (!token) throw new HttpError("sign in required", 401);
  const session = await Session.findOne({ tokenHash: digest(token), expiresAt: { $gt: new Date() } }).lean();
  if (!session) throw new HttpError("sign in required", 401);
  const user = await User.findOne({ _id: session.user, active: true, authVersion: session.authVersion }).lean();
  if (!user) throw new HttpError("sign in required", 401);
  return { user: { id: String(user._id), email: user.email, name: user.name, role: user.role, brands: user.brands.map(String), authVersion: user.authVersion }, sessionId: String(session._id), csrfToken: session.csrfToken };
}
export function checkOrigin(req: Request) {
  const origin = req.headers.get("origin");
  const configured = process.env.STUDIO_ORIGIN;
  if (process.env.NODE_ENV === "production" && !configured) throw new HttpError("STUDIO_ORIGIN must be configured", 503);
  const expected = configured ? new URL(configured).origin : new URL(req.url).origin;
  if (!origin || origin !== expected || req.headers.get("sec-fetch-site") === "cross-site") throw new HttpError("request origin refused", 403);
}
export function checkCsrf(req: Request, csrfToken: string) {
  checkOrigin(req);
  const token = req.headers.get("x-csrf-token") || "";
  if (!/^[a-f\d]{64}$/.test(token) || !timingSafeEqual(Buffer.from(token), Buffer.from(csrfToken))) throw new HttpError("CSRF verification failed", 403);
}
export function brandFilter(field = "_id") {
  const { user } = currentAuth();
  return user.role === "owner" ? {} : { [field]: { $in: user.brands.map(id => new Types.ObjectId(id)) } };
}
export function requireBrandAccess(brandId: string) {
  const { user } = currentAuth();
  if (user.role !== "owner" && !user.brands.includes(brandId)) throw new HttpError("no such brand", 404);
}
export function requireOwner() { if (currentAuth().user.role !== "owner") throw new HttpError("owner permission required", 403); }
export function requireWrite() { if (currentAuth().user.role === "client-review") throw new HttpError("content is read-only for client reviewers", 403); }
export function sessionView(context = currentAuth()) {
  const { authVersion: _version, ...user } = context.user;
  return { user, csrfToken: context.csrfToken };
}
export async function createSession(user: { _id: Types.ObjectId; authVersion: number }) {
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + 7 * 86400_000);
  const session = await Session.create({ user: user._id, authVersion: user.authVersion, tokenHash: digest(token), csrfToken: randomBytes(32).toString("hex"), expiresAt });
  return { token, session, expiresAt };
}
export function cookieOptions(expires?: Date) {
  return { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict" as const, path: "/", ...(expires ? { expires } : {}) };
}
