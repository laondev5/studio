import { AsyncLocalStorage } from "node:async_hooks";

export type AuthUser = { id: string; email: string; name: string; role: "owner" | "editor" | "client-review"; brands: string[]; authVersion: number };
export type AuthContext = { user: AuthUser; sessionId: string; csrfToken: string };
export const authContext = new AsyncLocalStorage<AuthContext>();
export class HttpError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}
export function currentAuth() {
  const context = authContext.getStore();
  if (!context) throw new HttpError("sign in required", 401);
  return context;
}
