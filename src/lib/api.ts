import { NextResponse } from "next/server";
import { db } from "./db";
import { authenticate, checkCsrf, cookieToken, requireWrite } from "./auth";
import { authContext, currentAuth, HttpError } from "./auth-context";

export const bad = (message: string, status = 400) => NextResponse.json({ error: message }, { status });
export const ok = (data: unknown) => NextResponse.json(data);
export function who(_req: Request): string { return currentAuth().user.email; }
export function failure(error: unknown) {
  if (error instanceof HttpError) return bad(error.message, error.status);
  if (error && typeof error === "object" && "code" in error && error.code === 11000) return bad("a record with that identifier already exists", 409);
  if (error instanceof Error && error.name === "ValidationError") return bad("invalid record fields");
  return bad("Studio is unavailable. Check the database connection and server configuration.", 503);
}
export async function withAuth<T>(req: Request, fn: () => Promise<T>, options: { review?: boolean; account?: boolean } = {}): Promise<T | NextResponse> {
  try {
    if (!cookieToken(req)) throw new HttpError("sign in required", 401);
    await db();
    const context = await authenticate(req);
    return await authContext.run(context, async () => {
      if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
        checkCsrf(req, context.csrfToken);
        if (!options.review && !options.account) requireWrite();
      }
      const result = await fn();
      if (result instanceof Response) { result.headers.set("cache-control", "private, no-store"); result.headers.set("vary", "Cookie"); result.headers.set("x-content-type-options", "nosniff"); }
      return result;
    });
  } catch (error) { const response = failure(error); response.headers.set("cache-control", "no-store"); return response; }
}
