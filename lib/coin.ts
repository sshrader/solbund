import { Connection, PublicKey } from "@solana/web3.js";
import { analyzeMint, type Analysis, type Holder } from "./analyze";

export type Label = "creator" | "launch bundle" | "program-held" | "other";
export type LabeledHolder = Holder & { label: Label };

export type CoinReport = {
  mint: string;
  creator?: string;
  launchSlot?: number;
  supply: number;
  holders: LabeledHolder[];
  creatorPct: number;
  bundlePct: number;
  programPct: number; // held by program-owned accounts (a bonding curve or pool vault)
  otherTopPct: number;
  outsideTopPct: number; // supply held by accounts beyond the holders checked
  analysis: Analysis;
};

// The mint authority is revoked after launch, so the creator is read from the
// fee payer of the oldest transaction that touched the mint (its creation).
// Program-derived addresses are off the ed25519 curve; ordinary wallets are on it. A holder whose
// owner is off-curve is controlled by a program (for example a LaunchLab curve vault), not a person.
function isProgramHeld(owner: string): boolean {
  try {
    return !PublicKey.isOnCurve(new PublicKey(owner).toBytes());
  } catch {
    return false;
  }
}

async function getCreator(conn: Connection, mint: PublicKey): Promise<string | undefined> {
  const sigs = await conn.getSignaturesForAddress(mint, { limit: 1000 });
  const oldest = sigs[sigs.length - 1];
  if (!oldest) return undefined;
  const tx = await conn.getParsedTransaction(oldest.signature, {
    maxSupportedTransactionVersion: 0,
    commitment: "confirmed",
  });
  return tx?.transaction.message.accountKeys[0]?.pubkey.toBase58();
}

/**
 * Builds the public disclosure for a coin entirely from on-chain data: who
 * created it, how much they hold, and how much is held by wallets that were
 * funded by the creator or first touched the token in the same slot.
 */
export async function buildCoinReport(
  conn: Connection,
  mintStr: string,
  onProgress?: (msg: string) => void
): Promise<CoinReport> {
  const mint = new PublicKey(mintStr.trim());
  onProgress?.("Finding the creator");
  const creator = await getCreator(conn, mint);
  const analysis = await analyzeMint(conn, mintStr, { onProgress });

  const creatorHolder = analysis.holders.find((h) => h.owner === creator);
  const launchSlot = creatorHolder?.firstSlot;

  const holders: LabeledHolder[] = analysis.holders.map((h) => {
    let label: Label = "other";
    if (creator && h.owner === creator) label = "creator";
    else if (isProgramHeld(h.owner)) label = "program-held";
    else if (creator && (h.funder === creator || (launchSlot && h.firstSlot === launchSlot)))
      label = "launch bundle";
    return { ...h, label };
  });

  const sum = (l: Label) => holders.filter((h) => h.label === l).reduce((a, h) => a + h.pct, 0);
  const topSum = holders.reduce((a, h) => a + h.pct, 0);

  return {
    mint: analysis.mint,
    creator,
    launchSlot,
    supply: analysis.supply,
    holders,
    creatorPct: sum("creator"),
    bundlePct: sum("launch bundle"),
    programPct: sum("program-held"),
    otherTopPct: sum("other"),
    outsideTopPct: Math.max(0, 100 - topSum),
    analysis,
  };
}
