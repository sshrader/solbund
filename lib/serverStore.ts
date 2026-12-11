// Server-only helpers for hosting coin metadata and images. Ported in spirit from
// sshrader/gamepad's server.js: PNG-only logos, size and dimension limits, a word
// filter, per-client rate limiting, and files kept on the Railway volume.
import crypto from "crypto";
import fs from "fs";
import path from "path";

// Directories are created on first use, not at import, so `next build` has no side effects.
export function dirs() {
  const data =
    process.env.DATA_DIR || (fs.existsSync("/data") ? "/data" : path.join(process.cwd(), "data"));
  const meta = path.join(data, "meta");
  const img = path.join(data, "images");
  fs.mkdirSync(meta, { recursive: true });
  fs.mkdirSync(img, { recursive: true });
  return { data, meta, img };
}

// Optional shared secret. If ACCESS_CODE is set, callers must send it in x-access-code.
// When mainnet is allowed on this server (ALLOW_MAINNET=true) a code is mandatory: with none set,
// every protected route refuses instead of being open.
export function accessOk(req: Request): boolean {
  const code = (process.env.ACCESS_CODE ?? "").trim();
  if (!code) return process.env.ALLOW_MAINNET !== "true";
  const given = req.headers.get("x-access-code") ?? "";
  const a = crypto.createHash("sha256").update(given).digest();
  const b = crypto.createHash("sha256").update(code).digest();
  return crypto.timingSafeEqual(a, b);
}

// Operator-only features (the bundler). Fails closed: with no ADMIN_TOKEN set, nobody is admin.
export function adminOk(req: Request): boolean {
  const token = (process.env.ADMIN_TOKEN ?? "").trim();
  if (!token) return false;
  const given = (req.headers.get("x-admin-token") ?? "").trim();
  const a = crypto.createHash("sha256").update(given).digest();
  const b = crypto.createHash("sha256").update(token).digest();
  return crypto.timingSafeEqual(a, b);
}

const hits = new Map<string, number[]>();
export function limited(key: string, max: number, windowMs = 10 * 60_000): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) hits.delete(hits.keys().next().value as string);
  return recent.length > max;
}

export function clientIp(req: Request): string {
  return (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
}

export function baseUrl(req: Request): string {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, "");
  const proto = req.headers.get("x-forwarded-proto") ?? "https";
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "localhost:3000";
  return `${proto}://${host}`;
}

export const text = (s: unknown, max: number) =>
  String(s ?? "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, max);

const BLOCKED = ["nigg", "faggot", "hitler", "nazi"];
// These hide inside ordinary words, so they only count as words of their own.
const BLOCKED_ALONE = /(^|[^a-z0-9])(rape[sd]?|raping|rapists?|kikes?|chinks?)(?![a-z0-9])/i;
export function badWords(s: string): boolean {
  const flat = s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const extra = String(process.env.BLOCKED_WORDS ?? "")
    .toLowerCase()
    .split(",")
    .map((w) => w.replace(/[^a-z0-9]/g, ""))
    .filter(Boolean);
  return BLOCKED_ALONE.test(s) || BLOCKED.concat(extra).some((w) => flat.includes(w));
}
