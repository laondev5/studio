import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { HttpError } from "./auth-context";

const options = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
function derive(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => scrypt(password, salt, 64, options, (error, key) => error ? reject(error) : resolve(key)));
}
export function validatePassword(password: unknown): asserts password is string {
  if (typeof password !== "string" || password.length < 12 || password.length > 128) throw new HttpError("password must have 12–128 characters");
}
export async function hashPassword(password: string) {
  validatePassword(password);
  const salt = randomBytes(16).toString("hex");
  return `scrypt:${salt}:${(await derive(password, salt)).toString("hex")}`;
}
export async function verifyPassword(password: string, encoded: string) {
  if (typeof password !== "string" || password.length > 128) return false;
  const [scheme, salt, key] = encoded.split(":");
  if (scheme !== "scrypt" || !/^[a-f\d]{32}$/.test(salt || "") || !/^[a-f\d]{128}$/.test(key || "")) return false;
  return timingSafeEqual(await derive(password, salt), Buffer.from(key, "hex"));
}
export const dummyHash = `scrypt:${"0".repeat(32)}:${"0".repeat(128)}`;
