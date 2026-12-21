import { Types } from "mongoose";
import { authContext, HttpError } from "./auth-context";
import { authenticate } from "./auth";

export async function readJson(req: Request, allowedKeys?: readonly string[], maxBytes = 4_500_000): Promise<Record<string, unknown>> {
  if (req.headers.get("content-type")?.split(";")[0].trim() !== "application/json") throw new HttpError("JSON content type required", 415);
  const reader = req.body?.getReader();
  if (!reader) throw new HttpError("JSON object required");
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > maxBytes) { await reader.cancel(); throw new HttpError("request exceeds size limit", 413); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  let body: unknown;
  try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw new HttpError("invalid JSON"); }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError("JSON object required");
  const stack: { value: unknown; depth: number }[] = [{ value: body, depth: 0 }];
  while (stack.length) {
    const { value, depth } = stack.pop()!;
    if (!value || typeof value !== "object") continue;
    if (depth > 32) throw new HttpError("JSON nesting exceeds limit");
    for (const [key, child] of Object.entries(value)) {
      if (["__proto__", "constructor", "prototype"].includes(key) || key.startsWith("$") || key.includes(".")) throw new HttpError("invalid JSON field");
      stack.push({ value: child, depth: depth + 1 });
    }
  }
  if (allowedKeys && Object.keys(body).some(key => !allowedKeys.includes(key))) throw new HttpError("unknown request field");
  const context = authContext.getStore();
  if (context) {
    const fresh = await authenticate(req);
    if (fresh.sessionId !== context.sessionId || fresh.user.id !== context.user.id || fresh.user.authVersion !== context.user.authVersion || fresh.user.role !== context.user.role || JSON.stringify(fresh.user.brands) !== JSON.stringify(context.user.brands)) throw new HttpError("permissions changed; sign in again", 401);
  }
  return body as Record<string, unknown>;
}
export function objectId(value: unknown) {
  if (typeof value !== "string" || !/^[a-f\d]{24}$/i.test(value)) throw new HttpError("invalid id");
  return new Types.ObjectId(value);
}
export function stringField(value: unknown, label: string, max = 2000, required = false): string | undefined {
  if (value === undefined && !required) return undefined;
  if (typeof value !== "string" || value.length > max || value.includes("\0") || (required && !value.trim())) throw new HttpError(`${label} must be ${required ? "a non-empty" : "a"} string of at most ${max} characters`);
  return value.trim();
}
export function safeUrl(value: unknown): string {
  const text = stringField(value, "URL", 2000, true)!;
  let url: URL; try { url = new URL(text); } catch { throw new HttpError("invalid URL"); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new HttpError("URL must use HTTP or HTTPS without credentials");
  return url.href;
}
export function timestamp(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) throw new HttpError("expectedAt must be an ISO timestamp");
  return new Date(value);
}
