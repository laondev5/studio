import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";
import { currentAuth } from "./auth-context";

export const STATUSES = [
  "planned", "briefed", "assets-ready", "building",
  "rendered", "approved", "posted", "blocked",
] as const;
export type Status = (typeof STATUSES)[number];

export const PLATFORMS = ["Instagram", "TikTok", "Facebook", "YouTube", "X", "WhatsApp"] as const;

/* ------------------------------------------------------------------ brand */
const Pillar = new Schema({
  id: { type: String, required: true },
  name: String,
  share: String,
  color: String,
  why: String,
}, { _id: false });

const Format = new Schema({
  id: { type: String, required: true },
  name: String,
  min: Number,
  max: Number,
  hook_shape: String,
  inputs: String,
  effort: String,
  platforms: [String],
  loop: Boolean,
  note: String,
}, { _id: false });

const Slot = new Schema({
  n: Number,
  dow: String,
  time: String,
  pillar: String,
  format: String,
  dur: Number,
  series: String,
}, { _id: false });

const Channel = new Schema({
  platform: String,
  handle: String,
  url: String,
  exists: { type: Boolean, default: false },
  followers: Number,
  note: String,
}, { _id: false });

const Month = new Schema({
  id: String,
  label: String,
  theme: String,
  goal: String,
}, { _id: false });

const Series = new Schema({
  id: String,
  name: String,
  slot: String,
  pillar: String,
  why: String,
}, { _id: false });

const SetupItem = new Schema({
  id: String,
  label: String,
  due: String,
  done: { type: Boolean, default: false },
}, { _id: false });

const BrandSchema = new Schema({
  slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
  name: { type: String, required: true },
  kind: { type: String, enum: ["client", "prospect", "internal"], default: "prospect" },
  status: { type: String, enum: ["active", "paused", "closed"], default: "active" },
  due: String,
  contact: {
    address: String,
    phone: String,
    whatsapp: String,
    email: String,
    maps: String,
    tagline: String,
  },
  channels: [Channel],
  pillars: [Pillar],
  formats: [Format],
  slots: [Slot],
  series: [Series],
  setup: [SetupItem],
  months: [Month],
  cadence: {
    videos_per_month: { type: Number, default: 8 },
    per_week: Number,
    days: String,
    rule: String,
    buffer: String,
    reactive: String,
  },
  constraint: String,
  filmed_from: String,
  palette: {
    canvas: { type: String, default: "#F5F5F7" },
    ink: { type: String, default: "#1D1D1F" },
    accent: { type: String, default: "#F47B20" },
  },
  rules: [String],
  research: [{ title: String, source: String, body: String, _id: false }],
  notes: String,
}, { timestamps: true });

/* ------------------------------------------------------------------ video */
const Beat = new Schema({
  t: String,
  screen: String,
  motion: String,
  audio: String,
}, { _id: false });

const PlatformPlan = new Schema({
  name: String,
  cut: String,
  caption: String,
}, { _id: false });

const VideoSchema = new Schema({
  brand: { type: Schema.Types.ObjectId, ref: "Brand", required: true, index: true },
  code: { type: String, required: true },
  month: String,
  date: String,
  day: String,
  time: String,
  title: { type: String, required: true },
  hook: String,
  pillar: String,
  format: String,
  series: String,
  reactive: { type: Boolean, default: false },
  duration: Number,
  goal: String,
  script: [Beat],
  assets: [String],
  assets_note: String,
  spoken: String,
  caption: String,
  cta: String,
  platforms: [PlatformPlan],
  composition: String,
  status: { type: String, enum: STATUSES, default: "planned" },
  notes: String,
  output: String,
  rendered_at: String,
  board: { type: Schema.Types.ObjectId, ref: "Board", default: null },
  updatedBy: String,
}, { timestamps: true });
VideoSchema.index({ brand: 1, code: 1 }, { unique: true });

/* ------------------------------------------------------------------ board */
/** An Excalidraw scene, stored verbatim so it reloads exactly. */
const BoardSchema = new Schema({
  brand: { type: Schema.Types.ObjectId, ref: "Brand", required: true, index: true },
  video: { type: Schema.Types.ObjectId, ref: "Video", default: null },
  name: { type: String, required: true, default: "Untitled board" },
  kind: { type: String, enum: ["storyboard", "planning", "campaign", "moodboard"], default: "planning" },
  elements: { type: Schema.Types.Mixed, default: [] },
  appState: { type: Schema.Types.Mixed, default: {} },
  files: { type: Schema.Types.Mixed, default: {} },
  updatedBy: String,
}, { timestamps: true });

/* --------------------------------------------------------------- activity */
const ActivitySchema = new Schema({
  brand: { type: Schema.Types.ObjectId, ref: "Brand", index: true },
  user: { type: Schema.Types.ObjectId, ref: "User", index: true },
  userName: String,
  userRole: String,
  who: String,
  action: String,
  target: String,
  detail: String,
}, { timestamps: { createdAt: true, updatedAt: false } });

export type BrandDoc = InferSchemaType<typeof BrandSchema>;
export type VideoDoc = InferSchemaType<typeof VideoSchema>;
export type BoardDoc = InferSchemaType<typeof BoardSchema>;

export const Brand: Model<InferSchemaType<typeof BrandSchema>> =
  mongoose.models.Brand || mongoose.model("Brand", BrandSchema);
export const Video: Model<InferSchemaType<typeof VideoSchema>> =
  mongoose.models.Video || mongoose.model("Video", VideoSchema);
export const Board: Model<InferSchemaType<typeof BoardSchema>> =
  mongoose.models.Board || mongoose.model("Board", BoardSchema);
export const Activity: Model<InferSchemaType<typeof ActivitySchema>> =
  mongoose.models.Activity || mongoose.model("Activity", ActivitySchema);

export async function logActivity(brand: mongoose.Types.ObjectId | undefined, _who: string, action: string, target: string, detail?: string) {
  const { user } = currentAuth();
  await Activity.create({ brand, user: user.id, who: user.email, userName: user.name, userRole: user.role, action, target, detail });
}

const MediaSchema = new Schema({
  brand: { type: Schema.Types.ObjectId, ref: "Brand", required: true, index: true },
  name: { type: String, required: true },
  mime: { type: String, enum: ["image/png", "image/jpeg", "image/gif", "image/webp"], required: true },
  data: { type: Buffer, required: true, select: false },
  size: { type: Number, required: true },
  rights: { type: String, required: true },
  createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
}, { timestamps: true });
export const Media: Model<InferSchemaType<typeof MediaSchema>> = mongoose.models.Media || mongoose.model("Media", MediaSchema);

export const ROLES = ["owner", "editor", "client-review"] as const;
const UserSchema = new Schema({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  name: { type: String, required: true },
  role: { type: String, enum: ROLES, required: true },
  brands: [{ type: Schema.Types.ObjectId, ref: "Brand" }],
  active: { type: Boolean, default: true },
  passwordHash: { type: String, required: true, select: false },
  authVersion: { type: Number, default: 0 },
}, { timestamps: true });
const SessionSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  tokenHash: { type: String, required: true, unique: true },
  csrfToken: { type: String, required: true },
  authVersion: { type: Number, required: true },
  expiresAt: { type: Date, required: true, expires: 0 },
}, { timestamps: true });
const LoginAttemptSchema = new Schema({
  _id: String,
  count: { type: Number, default: 0 },
  expiresAt: { type: Date, required: true, expires: 0 },
});
export const User: Model<InferSchemaType<typeof UserSchema>> = mongoose.models.User || mongoose.model("User", UserSchema);
export const Session: Model<InferSchemaType<typeof SessionSchema>> = mongoose.models.Session || mongoose.model("Session", SessionSchema);
export const LoginAttempt: Model<InferSchemaType<typeof LoginAttemptSchema>> = mongoose.models.LoginAttempt || mongoose.model("LoginAttempt", LoginAttemptSchema);
