import { NextResponse } from "next/server";

// Relay for Jito block-engine JSON-RPC. The browser sends already-signed
// transactions; no private keys ever reach this server. Browsers usually
// can't call the block engine directly (CORS), hence the relay.
//
// Hard guard: only Jito TESTNET block engines are allowed. There is no switch
// to relax this from the environment.

export const dynamic = "force-dynamic";

const ALLOWED = new Set([
  "sendBundle",
  "getBundleStatuses",
  "getInflightBundleStatuses",
  "getTipAccounts",
]);
const TESTNET_HOST = /(^|\.)testnet\.block-engine\.jito\.wtf$/;
const BASE = process.env.JITO_BLOCK_ENGINE_URL ?? "https://testnet.block-engine.jito.wtf";

export async function POST(req: Request) {
  let host: string;
  try {
    host = new URL(BASE).hostname;
  } catch {
    return NextResponse.json({ error: "Bad JITO_BLOCK_ENGINE_URL" }, { status: 500 });
  }
  if (!TESTNET_HOST.test(host)) {
    return NextResponse.json(
      { error: "This relay only forwards to Jito testnet block engines." },
      { status: 403 }
    );
  }

  const body = (await req.json().catch(() => null)) as
    | { method?: string; params?: unknown }
    | null;
  if (!body || !body.method || !ALLOWED.has(body.method) || !Array.isArray(body.params)) {
    return NextResponse.json({ error: "Unsupported method or params" }, { status: 400 });
  }

  const upstream = await fetch(`${BASE.replace(/\/$/, "")}/api/v1/bundles`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: body.method, params: body.params }),
  });
  return new NextResponse(await upstream.text(), {
    status: upstream.status,
    headers: { "content-type": "application/json" },
  });
}
