import { NextResponse } from "next/server";
import { User, logActivity } from "@/lib/models";
import { withAuth, who } from "@/lib/api";
import { requireOwner } from "@/lib/auth";
import { readJson, stringField } from "@/lib/validation";
import { hashPassword, validatePassword } from "@/lib/password";
import { userFields, publicAccounts } from "@/lib/users";
import { HttpError } from "@/lib/auth-context";
export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  return withAuth(req, async () => { requireOwner(); return NextResponse.json(await publicAccounts(await User.find().sort({ name: 1 }).limit(1000).lean())); });
}
export async function POST(req: Request) {
  return withAuth(req, async () => {
    requireOwner();
    const body = await readJson(req, ["email", "name", "password", "role", "brands"], 16000);
    const email = stringField(body.email, "email", 254, true)!.toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError("invalid email");
    stringField(body.name, "name", 200, true);
    if (!("role" in body) || !("brands" in body)) throw new HttpError("role and brands are required");
    validatePassword(body.password);
    const patch = await userFields(body);
    await User.init();
    const user = await User.create({ ...patch, name: body.name as string, role: patch.role as "owner" | "editor" | "client-review", email, passwordHash: await hashPassword(body.password) });
    await logActivity(undefined, who(req), "account created", String(user._id), `${user.email}; ${user.role}`);
    return NextResponse.json((await publicAccounts([user]))[0], { status: 201 });
  });
}
