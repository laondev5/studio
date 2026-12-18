import { NextResponse } from "next/server";
import { db } from "./db";

/** Every route goes through this so a dead database returns a readable error, not a 500 wall. */
export async function withDb<T>(fn: () => Promise<T>): Promise<T | NextResponse> {
  try {
    await db();
    return await fn();
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const hint = /ECONNREFUSED|serverSelection|timeout/i.test(message)
      ? " — is the SSH tunnel up? run: ssh -N -L 27017:127.0.0.1:27017 <user>@<vps>"
      : "";
    return NextResponse.json({ error: message + hint }, { status: 503 });
  }
}

export const bad = (msg: string, status = 400) => NextResponse.json({ error: msg }, { status });
export const ok = (data: unknown) => NextResponse.json(data);

export function who(req: Request): string {
  return req.headers.get("x-actor")?.slice(0, 40) || "abraham";
}
