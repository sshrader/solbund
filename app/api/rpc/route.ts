import { NextResponse } from "next/server";
import { codeOk, clientIp, limited } from "@/lib/serverStore";

// Server-side JSON-RPC proxy for MAINNET. The browser never sees the provider URL or key, and it
// can only call a short list of methods. No private key ever reaches this server: the browser sends
// already-signed transactions.
//
// Two tiers:
//   read   - what the public coin page needs (account/holder/history lookups). Open, tightly rate
//            limited per IP.
//   write  - sendTransaction and simulateTransaction. Needs the access code (x-access-code), and the
//            server refuses everything if ALLOW_MAINNET is not "true", MAINNET_RPC_URL is unset, or
//            ACCESS_CODE is unset.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const READ = new Set([
  "getAccountInfo",
  "getMultipleAccounts",
  "getBalance",
  "getTokenAccountBalance",
  "getTokenAccountsByOwner",
  "getTokenSupply",
  "getTokenLargestAccounts",
  "getSignaturesForAddress",
  "getTransaction",
  "getSignatureStatuses",
  "getSlot",
  "getBlockHeight",
  "getGenesisHash",
  "getLatestBlockhash",
  "isBlockhashValid",
  "getMinimumBalanceForRentExemption",
  "getFeeForMessage",
  "getRecentPrioritizationFees",
  "getEpochInfo",
  "getVersion",
]);
const WRITE = new Set(["sendTransaction", "simulateTransaction"]);
// getProgramAccounts is heavy, so it needs the access code, may only target the LaunchLab program, and must carry
// filters. Claiming platform fees needs it to find every coin on the platform.
const LAUNCHLAB_MAINNET = "LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj";

type Call = { jsonrpc?: string; id?: unknown; method?: string; params?: unknown };

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function POST(req: Request) {
  const upstream = (process.env.MAINNET_RPC_URL ?? "").trim();
  if (process.env.ALLOW_MAINNET !== "true" || !upstream) return fail("Mainnet RPC is not enabled on this server.", 503);
  if (!(process.env.ACCESS_CODE ?? "").trim()) return fail("The server has no ACCESS_CODE set.", 503);

  const raw = await req.text();
  if (raw.length > 8000) return fail("Request too large.", 413);
  let body: Call | Call[];
  try {
    body = JSON.parse(raw);
  } catch {
    return fail("Bad request.", 400);
  }
  const calls = Array.isArray(body) ? body : [body];
  if (!calls.length || calls.length > 10) return fail("Bad request.", 400);

  const authed = codeOk(req);
  const ip = clientIp(req);
  let writes = 0;
  for (const c of calls) {
    if (!c || typeof c.method !== "string" || !Array.isArray(c.params ?? [])) return fail("Bad request.", 400);
    if (WRITE.has(c.method)) {
      if (!authed) return fail("Access code required.", 401);
      writes++;
    } else if (c.method === "getProgramAccounts") {
      if (!authed) return fail("Access code required.", 401);
      const p = (c.params ?? []) as unknown[];
      const opts = (p[1] ?? {}) as { filters?: unknown[] };
      if (p[0] !== LAUNCHLAB_MAINNET || !Array.isArray(opts.filters) || !opts.filters.length)
        return fail("getProgramAccounts is only allowed for the LaunchLab program, with filters.", 403);
      writes++;
    } else if (!READ.has(c.method)) {
      return fail("Method not allowed: " + c.method, 403);
    }
    // History lookups are capped so one call cannot pull a huge result.
    if (c.method === "getSignaturesForAddress") {
      const p = (c.params ?? []) as unknown[];
      const opts = { ...((p[1] as Record<string, unknown>) ?? {}) };
      const lim = Number(opts.limit);
      opts.limit = Number.isFinite(lim) && lim > 0 ? Math.min(lim, 100) : 100;
      c.params = [p[0], opts];
    }
  }

  if (writes && limited("rpcw:" + ip, 60)) return fail("Too many requests. Try again later.", 429);
  if (limited(authed ? "rpca:" + ip : "rpcr:" + ip, authed ? 1500 : 300)) return fail("Too many requests. Try again later.", 429);

  let res: Response;
  try {
    res = await fetch(upstream, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(Array.isArray(body) ? calls : calls[0]),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return fail("The RPC provider did not answer.", 502);
  }
  return new NextResponse(await res.text(), { status: res.status, headers: { "content-type": "application/json" } });
}
