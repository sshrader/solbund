import { NextResponse } from "next/server";
import { adminOk, clientIp, limited } from "@/lib/serverStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Tells the /admin page whether the token it was given is right. Rate limited so it cannot be guessed at.
export async function POST(req: Request) {
  if (limited("admin:" + clientIp(req), 10)) return NextResponse.json({ error: "Too many tries." }, { status: 429 });
  if (!(process.env.ADMIN_TOKEN ?? "").trim())
    return NextResponse.json({ error: "ADMIN_TOKEN is not set on this server (set it in Railway and redeploy)." }, { status: 503 });
  return adminOk(req) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Wrong token." }, { status: 401 });
}
