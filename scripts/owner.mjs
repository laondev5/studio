import { createRequire } from "node:module";
import { randomBytes, scrypt } from "node:crypto";
import mongoose from "mongoose";
const require = createRequire(import.meta.url);
require("@next/env").loadEnvConfig(process.cwd());
const [emailInput, ...nameParts] = process.argv.slice(2);
const email = (emailInput || "").trim().toLowerCase();
const name = nameParts.join(" ").trim();
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || !name || name.length > 200) {
  console.error('Usage: npm run owner -- "email@example.com" "Owner name"'); process.exit(1);
}
if (!process.stdin.isTTY || !process.stdin.setRawMode) { console.error("Run in an interactive terminal; passwords are never accepted through arguments or environment variables."); process.exit(1); }
function secret(prompt) {
  process.stdout.write(prompt);
  return new Promise((resolve, reject) => {
    let value = "";
    process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.setEncoding("utf8");
    function finish(error) { process.stdin.off("data", onData); process.stdin.setRawMode(false); process.stdin.pause(); process.stdout.write("\n"); error ? reject(error) : resolve(value); }
    function onData(chunk) {
      for (const character of chunk) {
        if (character === "\u0003") { finish(new Error("Cancelled")); return; }
        if (character === "\r" || character === "\n") { finish(); return; }
        if (character === "\u007f" || character === "\b") value = value.slice(0, -1);
        else if (character >= " " && value.length < 129) value += character;
      }
    }
    process.stdin.on("data", onData);
  });
}
try {
  const password = await secret("Password (12–128 characters; hidden): ");
  if (password.length < 12 || password.length > 128) throw new Error("Password must have 12–128 characters");
  if (password !== await secret("Confirm password (hidden): ")) throw new Error("Passwords do not match");
  if (!process.env.MONGODB_URI) throw new Error("Configure MONGODB_URI in .env.local first");
  const salt = randomBytes(16).toString("hex");
  const key = await new Promise((resolve, reject) => scrypt(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (error, key) => error ? reject(error) : resolve(key)));
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 8000 });
  const users = mongoose.connection.collection("users");
  await users.createIndex({ email: 1 }, { unique: true });
  if (await users.findOne({ email })) throw new Error("Account exists; manage it through Settings. This command never resets existing accounts.");
  const at = new Date();
  const { insertedId } = await users.insertOne({ email, name, role: "owner", brands: [], active: true, authVersion: 0, passwordHash: `scrypt:${salt}:${key.toString("hex")}`, createdAt: at, updatedAt: at });
  await mongoose.connection.collection("activities").insertOne({ user: insertedId, who: email, userName: name, userRole: "owner", action: "owner bootstrapped locally", target: String(insertedId), createdAt: at });
  console.log("Owner created. Sign in with the credentials you entered; no content records were changed.");
} catch (error) {
  console.error(error?.name === "MongoServerError" || error?.name === "MongooseServerSelectionError" ? "Database operation failed; check connectivity and account uniqueness." : error.message); process.exitCode = 1;
} finally { await mongoose.disconnect(); }
