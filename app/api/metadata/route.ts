import crypto from "crypto";
import fs from "fs";
import path from "path";
import { NextResponse } from "next/server";
import { accessOk, badWords, baseUrl, clientIp, dirs, limited, text } from "@/lib/serverStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const err = (error: string, status: number) => NextResponse.json({ error }, { status });

// Saves a coin's image and metadata JSON and returns the public metadata URI
// (what a token's on-chain `uri` field points at).
export async function POST(req: Request) {
  if (!accessOk(req)) return err("Admin token required.", 401);
  if (limited("md:" + clientIp(req), 20)) return err("Too many tries. Try again later.", 429);

  const input = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!input) return err("Bad request.", 400);

  const logoStr = String(input.logo ?? "");
  if (logoStr.length > 1.8 * 1024 * 1024) return err("The coin image is too large.", 400);
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(logoStr);
  if (!m) return err("Add a coin image first.", 400);
  const logo = Buffer.from(m[1], "base64");
  if (logo.length < 100 || logo.length > 1.3 * 1024 * 1024 || logo.subarray(0, 4).toString("hex") !== "89504e47")
    return err("The coin image must be a PNG under 1 MB.", 400);
  const w = logo.readUInt32BE(16);
  const h = logo.readUInt32BE(20);
  if (w < 64 || h < 64 || w > 1024 || h > 1024)
    return err("The coin image must be between 64 and 1024 px.", 400);

  const name = text(input.name, 32);
  const symbol = text(input.symbol, 10);
  const description = text(input.description, 500);
  // Optional links. Only plain http(s) URLs are kept.
  const link = (v: unknown) => {
    const t = text(v, 200);
    return /^https?:\/\/[^\s"<>]+$/i.test(t) ? t : "";
  };
  const website = link(input.website);
  const twitter = link(input.twitter);
  if (!name) return err("Name is required.", 400);
  if (!/^[A-Za-z0-9$._-]{1,10}$/.test(symbol)) return err("Ticker must be 1 to 10 letters or digits.", 400);
  if (badWords(name) || badWords(symbol) || badWords(description))
    return err("That name, ticker or description is not allowed here.", 400);

  const { meta, img } = dirs();
  const id = crypto.randomBytes(8).toString("hex");
  const base = baseUrl(req);
  fs.writeFileSync(path.join(img, id + ".png"), logo);
  const image = `${base}/images/${id}.png`;
  fs.writeFileSync(
    path.join(meta, id + ".json"),
    JSON.stringify({ name, symbol, description, image, external_url: website || base, ...(website ? { website } : {}), ...(twitter ? { twitter } : {}) }, null, 2)
  );
  return NextResponse.json({ id, uri: `${base}/metadata/${id}.json`, image }, { status: 201 });
}
