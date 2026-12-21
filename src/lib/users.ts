import { Brand, ROLES } from "./models";
import { HttpError } from "./auth-context";
import { stringField } from "./validation";

export async function userFields(body: Record<string, unknown>) {
  const patch: Record<string, unknown> = {};
  if ("name" in body) patch.name = stringField(body.name, "name", 200, true);
  if ("role" in body) {
    if (typeof body.role !== "string" || !(ROLES as readonly string[]).includes(body.role)) throw new HttpError("invalid role");
    patch.role = body.role;
  }
  if ("active" in body) {
    if (typeof body.active !== "boolean") throw new HttpError("active must be boolean");
    patch.active = body.active;
  }
  if ("brands" in body) {
    if (!Array.isArray(body.brands) || body.brands.length > 200 || !body.brands.every(v => typeof v === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(v) && v.length <= 48) || new Set(body.brands).size !== body.brands.length) throw new HttpError("brands must contain unique brand slugs");
    const brands = await Brand.find({ slug: { $in: body.brands } }).select("_id").lean();
    if (brands.length !== body.brands.length) throw new HttpError("unknown brand");
    patch.brands = brands.map(v => v._id);
  }
  return patch;
}
export async function publicAccounts(users: { _id: unknown; name: string; email: string; role: string; active: boolean; brands: unknown[] }[]) {
  const brands = await Brand.find().select("_id slug").lean();
  const slugs = new Map(brands.map(b => [String(b._id), b.slug]));
  return users.map(u => ({ id: String(u._id), name: u.name, email: u.email, role: u.role, active: u.active, brands: u.brands.map(id => slugs.get(String(id))).filter(Boolean) }));
}
