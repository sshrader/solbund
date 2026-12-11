import { NextResponse } from "next/server";
import { codeOk, clientIp, limited } from "@/lib/serverStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Tells the /bundler page whether the access code it was given is right. Rate limited so it cannot be guessed at.
export async function POST(req: Request) {
  if (limited("bundler:" + clientIp(req), 10)) return NextResponse.json({ error: "Too many tries." }, { status: 429 });
  if (!(process.env.ACCESS_CODE ?? "").trim())
    return NextResponse.json({ error: "ACCESS_CODE is not set on this server (set it in Railway and redeploy)." }, { status: 503 });
  return codeOk(req) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Wrong token." }, { status: 401 });
}
