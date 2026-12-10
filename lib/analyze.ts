import { Connection, ParsedInstruction, PublicKey } from "@solana/web3.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type Holder = {
  tokenAccount: string;
  owner: string;
  amount: number;
  pct: number;
  firstSlot?: number; // slot of the oldest transaction touching the token account
  funder?: string; // source of the first SOL transfer into the owner wallet
  note?: string;
};

export type Group = { key: string; holders: Holder[]; pct: number };

export type Analysis = {
  mint: string;
  supply: number;
  holders: Holder[];
  slotGroups: Group[];
  funderGroups: Group[];
  flaggedPct: number; // % of supply held by wallets that fall into any group
  level: "low" | "moderate" | "high";
};

function groupBy(holders: Holder[], pick: (h: Holder) => string | undefined): Group[] {
  const m = new Map<string, Holder[]>();
  for (const h of holders) {
    const k = pick(h);
    if (k) m.set(k, [...(m.get(k) ?? []), h]);
  }
  return [...m.entries()]
    .filter(([, hs]) => hs.length >= 2)
    .map(([key, hs]) => ({ key, holders: hs, pct: hs.reduce((a, h) => a + h.pct, 0) }))
    .sort((a, b) => b.pct - a.pct);
}

/**
 * Read-only heuristic: looks at the top holders of a mint and flags wallets that
 * (a) first touched the token in the same slot, or (b) were first funded by the
 * same source wallet. It is evidence of coordination, not proof.
 *
 * Limits: the oldest-transaction lookups use the newest 1,000 signatures, so very
 * busy accounts may not show their true first transaction; liquidity-pool and
 * bonding-curve accounts show up as holders and are not filtered out.
 */
export async function analyzeMint(
  conn: Connection,
  mintStr: string,
  opts: { topN?: number; onProgress?: (msg: string) => void } = {}
): Promise<Analysis> {
  const say = opts.onProgress ?? (() => {});
  const mint = new PublicKey(mintStr.trim());
  const topN = opts.topN ?? 10;

  say("Reading supply and top holders");
  const supply = (await conn.getTokenSupply(mint)).value.uiAmount ?? 0;
  const largest = (await conn.getTokenLargestAccounts(mint)).value.slice(0, topN);
  const infos = await conn.getMultipleParsedAccounts(largest.map((l) => l.address));

  const holders: Holder[] = largest.map((l, i) => {
    const data = infos.value[i]?.data;
    const owner = data && "parsed" in data ? data.parsed?.info?.owner : undefined;
    const amount = l.uiAmount ?? 0;
    return {
      tokenAccount: l.address.toBase58(),
      owner: owner ?? "unknown",
      amount,
      pct: supply ? (amount / supply) * 100 : 0,
    };
  });

  for (const [i, h] of holders.entries()) {
    say(`Tracing holder ${i + 1} of ${holders.length}`);
    try {
      const tSigs = await conn.getSignaturesForAddress(new PublicKey(h.tokenAccount), { limit: 1000 });
      if (tSigs.length) h.firstSlot = tSigs[tSigs.length - 1].slot;
      await sleep(250);

      if (h.owner !== "unknown") {
        const oSigs = await conn.getSignaturesForAddress(new PublicKey(h.owner), { limit: 1000 });
        const oldest = oSigs[oSigs.length - 1];
        if (oldest) {
          const tx = await conn.getParsedTransaction(oldest.signature, {
            maxSupportedTransactionVersion: 0,
            commitment: "confirmed",
          });
          for (const ix of tx?.transaction.message.instructions ?? []) {
            const p = (ix as ParsedInstruction).parsed;
            if (p?.type === "transfer" && p.info?.destination === h.owner) {
              h.funder = p.info.source;
              break;
            }
          }
        }
      }
    } catch {
      h.note = "lookup failed (RPC rate limit?)";
    }
    await sleep(250);
  }

  const slotGroups = groupBy(holders, (h) => (h.firstSlot ? String(h.firstSlot) : undefined));
  const funderGroups = groupBy(holders, (h) => h.funder);
  const flagged = new Set<string>();
  for (const g of [...slotGroups, ...funderGroups]) g.holders.forEach((h) => flagged.add(h.tokenAccount));
  const flaggedPct = holders.filter((h) => flagged.has(h.tokenAccount)).reduce((a, h) => a + h.pct, 0);
  const level = flaggedPct >= 40 ? "high" : flaggedPct >= 10 ? "moderate" : "low";

  return { mint: mint.toBase58(), supply, holders, slotGroups, funderGroups, flaggedPct, level };
}
