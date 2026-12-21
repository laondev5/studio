import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api";
import { sessionView } from "@/lib/auth";
export const dynamic = "force-dynamic";
export async function GET(req: Request) { return withAuth(req, async () => NextResponse.json(sessionView())); }
