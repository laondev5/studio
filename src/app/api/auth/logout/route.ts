import { NextResponse } from "next/server";
import { withAuth, who } from "@/lib/api";
import { Session, logActivity } from "@/lib/models";
import { currentAuth } from "@/lib/auth-context";
import { COOKIE, cookieOptions } from "@/lib/auth";
import { readJson } from "@/lib/validation";
export async function POST(req: Request) {
  return withAuth(req, async () => {
    await readJson(req, [], 1000);
    await logActivity(undefined, who(req), "signed out", "account");
    await Session.deleteOne({ _id: currentAuth().sessionId });
    const response = NextResponse.json({ ok: true });
    response.cookies.set(COOKIE, "", { ...cookieOptions(), maxAge: 0 });
    return response;
  }, { account: true });
}
