// @ts-nocheck
// Fee info for the connected wallet's LaunchLab platform and creator vault, plus a creator-fee
// claim. Written from Raydium's docs (claimCreatorFee({ mintB, txVersion })) and not run against a
// real cluster, so the first claim should be tried with a small balance.
import { PublicKey } from "@solana/web3.js";
import { NATIVE_MINT } from "@solana/spl-token";
import { DEV_API_URLS, PlatformConfig, Raydium, TxVersion } from "@raydium-io/raydium-sdk-v2";
import { CL, LL_CLUSTER } from "../cluster";
import { vaultPair } from "./vaults";
import { sendAndPoll, signInTime } from "./send";

const rate = (raw) => (raw === undefined || raw === null ? null : Number(raw.toString()) / 1_000_000);
const pct = (r) => (r === null ? "not found in the decoded config" : (r * 100).toFixed(2) + "%");

// Reads the platform account this deployment launches on and the user's pending creator fees.
export async function readFees(conn, user) {
  const program = new PublicKey(CL.program);
  const platformKey = new PublicKey(CL.platform);
  const info = await conn.getAccountInfo(platformKey);
  if (!info || !info.owner.equals(program)) throw new Error("The platform account was not found on " + CL.label + ".");
  const p = PlatformConfig.decode(info.data);
  const tradeFee = rate(p.feeRate);
  const creatorFee = rate(p.creatorFeeRate);
  const feeWallet = (p.platformClaimFeeWallet || p.platformFeeWallet || "").toString();

  // Pending creator fees sit in the creator's vault (a wrapped-SOL token account).
  const pair = vaultPair.creator(program, new PublicKey(user), NATIVE_MINT);
  const candidates = [pair.sdk, pair.upgraded];
  let pending = 0;
  let vault = "";
  for (const v of candidates) {
    try {
      const b = await conn.getTokenAccountBalance(v);
      pending += Number(b.value.amount);
      vault = vault || v.toBase58();
    } catch (e) {
      /* vault does not exist yet */
    }
  }
  // Platform fees pile up in the platform's own vault (a wrapped-SOL token account). Both address forms are read.
  const ppair = vaultPair.platform(program, platformKey, NATIVE_MINT);
  let platformPending = 0;
  let platformVault = "";
  for (const v of [ppair.sdk, ppair.upgraded]) {
    try {
      const b = await conn.getTokenAccountBalance(v);
      platformPending += Number(b.value.amount);
      platformVault = platformVault || v.toBase58();
    } catch (e) {
      /* vault does not exist yet */
    }
  }
  return {
    platformPendingLamports: platformPending,
    platformVault,
    platform: CL.platform,
    tradeFee: pct(tradeFee),
    creatorFee: pct(creatorFee),
    creatorFeeOn: creatorFee !== null && creatorFee > 0,
    feeWallet,
    pendingLamports: pending,
    vault,
    fields: Object.keys(p).filter((k) => /fee|wallet/i.test(k)),
  };
}

// Claims the connected wallet's bonding-curve creator fees (SOL). The wallet approves; nothing is held here.
export async function claimCreatorFees(conn, wallet, user, note) {
  const raydium = await Raydium.load({
    connection: conn,
    owner: new PublicKey(user),
    cluster: LL_CLUSTER,
    disableFeatureCheck: true,
    disableLoadToken: true,
    blockhashCommitment: "confirmed",
    ...(LL_CLUSTER === "devnet" ? { urlConfigs: DEV_API_URLS } : {}),
  });
  const out = await raydium.launchpad.claimCreatorFee({ programId: new PublicKey(CL.program), mintB: NATIVE_MINT, txVersion: TxVersion.V0 });
  const txs = out.transactions ?? (out.transaction ? [out.transaction] : []);
  if (!txs.length) throw new Error("The SDK did not return a claim transaction. There may be nothing to claim.");
  for (const tx of txs) {
    const sim = await conn.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true });
    if (sim.value.err)
      throw new Error("The network rejected the claim: " + JSON.stringify(sim.value.err) + " " + (sim.value.logs || []).slice(-3).join(" | "));
  }
  if (typeof wallet.signAllTransactions !== "function") throw new Error("This wallet cannot approve transactions here.");
  const { signed, latest } = await signInTime(
    conn,
    (blockhash) => {
      for (const t of txs) {
        t.message.recentBlockhash = blockhash;
        t.signatures = t.signatures.map(() => new Uint8Array(64));
      }
      return wallet.signAllTransactions(txs);
    },
    note
  );
  const sigs = [];
  for (const t of signed) sigs.push(await sendAndPoll(conn, t.serialize(), latest.lastValidBlockHeight));
  return sigs;
}
