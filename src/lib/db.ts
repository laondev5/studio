import mongoose from "mongoose";

const cache = globalThis as unknown as { _mongo?: mongoose.Mongoose };

/** Connects once per server process and reuses the handle across hot reloads. */
export async function db(): Promise<typeof mongoose> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is not set — copy .env.example to .env.local");
  if (cache._mongo?.connection.readyState === 1) return cache._mongo;
  mongoose.set("strictQuery", true);
  const conn = await mongoose.connect(uri, { serverSelectionTimeoutMS: 8000 });
  cache._mongo = conn;
  return conn;
}

const STATES: Record<number, "disconnected" | "connected" | "connecting"> = {
  0: "disconnected", 1: "connected", 2: "connecting", 99: "disconnected",
};

export function dbState(): "disconnected" | "connected" | "connecting" {
  const i = cache._mongo?.connection.readyState ?? 0;
  return STATES[i] ?? "disconnected";
}
