import { NextResponse } from "next/server";
import { clientIp, codeOk, limited } from "@/lib/serverStore";

// Relay for Jito block-engine JSON-RPC. The browser sends already-signed transactions; no private
// keys ever reach this server. Browsers usually can't call the block engine directly (CORS).
//
// Two networks:
//   testnet (default) - always allowed, only to testnet block engines.
//   mainnet           - only when ALLOW_MAINNET=true, only with the access code, only to mainnet block
//                       engines, and sendBundle is rate limited. Without those it is refused.

export const dynamic = "force-dynamic";

const ALLOWED = new Set(["sendBundle", "getBundleStatuses", "getInflightBundleStatuses", "getTipAccounts"]);
const HOSTS = {
  testnet: /(^|\.)testnet\.block-engine\.jito\.wtf$/,
  mainnet: /(^|\.)mainnet\.block-engine\.jito\.wtf$/,
};
const BASES = {
  testnet: process.env.JITO_BLOCK_ENGINE_URL ?? "https://testnet.block-engine.jito.wtf",
  mainnet: process.env.JITO_MAINNET_URL ?? "https://mainnet.block-engine.jito.wtf",
};

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as
    | { method?: string; params?: unknown; network?: string }
    | null;
  if (!body || !body.method || !ALLOWED.has(body.method) || !Array.isArray(body.params)) {
    return NextResponse.json({ error: "Unsupported method or params" }, { status: 400 });
  }
  const network = body.network === "mainnet" ? "mainnet" : "testnet";

  if (network === "mainnet") {
    if (process.env.ALLOW_MAINNET !== "true") return NextResponse.json({ error: "Mainnet is not enabled on this server." }, { status: 503 });
    if (!codeOk(req)) return NextResponse.json({ error: "Access code required." }, { status: 401 });
    if (body.method === "sendBundle" && limited("jito:" + clientIp(req), 20))
      return NextResponse.json({ error: "Too many bundles. Try again later." }, { status: 429 });
  }

  let host: string;
  try {
    host = new URL(BASES[network]).hostname;
  } catch {
    return NextResponse.json({ error: "Bad Jito URL setting." }, { status: 500 });
  }
  if (!HOSTS[network].test(host))
    return NextResponse.json({ error: `This relay only forwards to Jito ${network} block engines.` }, { status: 403 });

  const upstream = await fetch(`${BASES[network].replace(/\/$/, "")}/api/v1/bundles`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: body.method, params: body.params }),
    signal: AbortSignal.timeout(15_000),
  });
  return new NextResponse(await upstream.text(), { status: upstream.status, headers: { "content-type": "application/json" } });
}
