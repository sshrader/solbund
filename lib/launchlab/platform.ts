// @ts-nocheck
// Create your own LaunchLab platform (a config account owned by your wallet) and claim its fees.
// Written from Raydium's demo (createPlatformConfig) and SDK source; not run against a real cluster, so try
// it on devnet first. A platform id is derived from the program and the admin wallet, so one wallet can
// have one platform per program. The wallet signs; nothing is held by this site.
import { ComputeBudgetProgram, PublicKey, SystemProgram } from "@solana/web3.js";
import { API_URLS, DEV_API_URLS, Raydium, TxVersion } from "@raydium-io/raydium-sdk-v2";
import BN from "bn.js";
import { CL, LL_CLUSTER } from "../cluster";
import { sendAndPoll, signInTime } from "./send";

export const MAX_FEE_RATE = 50_000; // platform trade fee: out of 1,000,000, Raydium caps it at 500 bps (5%)
export const MAX_CREATOR_FEE_RATE = 5_000; // 50 bps

const load = (conn, owner) =>
  Raydium.load({
    connection: conn,
    owner,
    cluster: LL_CLUSTER,
    disableFeatureCheck: true,
    disableLoadToken: true,
    blockhashCommitment: "confirmed",
    ...(LL_CLUSTER === "devnet" ? { urlConfigs: DEV_API_URLS } : {}),
  });

// The CPMM fee tiers a graduated coin's pool can use. Picks the 0.25% tier when it is there.
export async function fetchCpmmConfigs() {
  const host = LL_CLUSTER === "devnet" ? DEV_API_URLS.BASE_HOST : API_URLS.BASE_HOST;
  const res = await fetch(host + "/main/cpmm-config");
  const json = await res.json();
  const list = (json.data || []).map((c) => ({ id: c.id, rate: Number(c.tradeFeeRate) / 1_000_000 }));
  if (!list.length) throw new Error("No CPMM configs were returned.");
  return list;
}

// p: { name, web, img, feeRate, creatorFeeRate, platformPct, creatorPct, burnPct, cpConfigId }. Rates are raw (out of 1,000,000).
export async function createMyPlatform(conn, wallet, user, p, note) {
  const admin = new PublicKey(user);
  const program = new PublicKey(CL.program);
  if (p.feeRate < 0 || p.feeRate > MAX_FEE_RATE) throw new Error("The platform fee can be at most 5%.");
  if (p.creatorFeeRate < 0 || p.creatorFeeRate > MAX_CREATOR_FEE_RATE) throw new Error("The creator fee can be at most 0.5%.");
  const scales = [p.platformPct, p.creatorPct, p.burnPct];
  if (p.creatorPct !== 0) throw new Error("Raydium requires the creator graduation share to be 0.");
  if (scales.reduce((a, b) => a + b, 0) !== 100) throw new Error("The three graduation shares must add up to 100%.");
  if (!p.name.trim()) throw new Error("Give the platform a name.");

  const raydium = await load(conn, admin);
  const fn = raydium.launchpad.createPlatformConfig || raydium.launchpad.createPlatform;
  if (!fn) throw new Error("This version of the Raydium SDK has no create-platform call.");
  const out = await fn.call(raydium.launchpad, {
    programId: program,
    platformAdmin: admin,
    platformClaimFeeWallet: admin,
    platformLockNftWallet: admin,
    platformVestingWallet: PublicKey.default,
    cpConfigId: new PublicKey(p.cpConfigId),
    transferFeeExtensionAuth: admin,
    creatorFeeRate: new BN(p.creatorFeeRate),
    migrateCpLockNftScale: {
      platformScale: new BN(p.platformPct * 10_000),
      creatorScale: new BN(p.creatorPct * 10_000),
      burnScale: new BN(p.burnPct * 10_000),
    },
    feeRate: new BN(p.feeRate),
    name: p.name.trim(),
    web: p.web.trim(),
    img: p.img.trim(),
    txVersion: TxVersion.V0,
  });
  const platformId = out.extInfo && out.extInfo.platformId;
  if (!platformId) throw new Error("The SDK did not return the platform id.");
  if (await conn.getAccountInfo(platformId))
    return { platformId: platformId.toBase58(), existed: true, signature: "" };

  const tx = out.transaction || (out.transactions && out.transactions[0]);
  if (!tx) throw new Error("The SDK did not return a transaction.");
  // Only this program, the system program and compute budget may be called, and only this wallet signs.
  const keys = tx.message.staticAccountKeys;
  const signers = keys.slice(0, tx.message.header.numRequiredSignatures);
  if (signers.length !== 1 || !signers[0].equals(admin)) throw new Error("Refusing to sign: unexpected signers.");
  for (const ix of tx.message.compiledInstructions) {
    const id = keys[ix.programIdIndex];
    if (!id) throw new Error("Refusing to sign: a program was loaded from a lookup table.");
    if (!(id.equals(program) || id.equals(SystemProgram.programId) || id.equals(ComputeBudgetProgram.programId)))
      throw new Error("Refusing to sign: an unexpected program (" + id.toBase58() + ").");
  }
  const sim = await conn.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true });
  if (sim.value.err) throw new Error("The network rejected it: " + JSON.stringify(sim.value.err) + " " + (sim.value.logs || []).slice(-3).join(" | "));

  const { signed, latest } = await signInTime(
    conn,
    (blockhash) => {
      tx.message.recentBlockhash = blockhash;
      tx.signatures = tx.signatures.map(() => new Uint8Array(64));
      return wallet.signAllTransactions([tx]);
    },
    note
  );
  const signature = await sendAndPoll(conn, signed[0].serialize(), latest.lastValidBlockHeight);
  return { platformId: platformId.toBase58(), existed: false, signature };
}

// Claims this wallet's platform fees from every coin on its platform. The wallet must be the platform's claim wallet.
export async function claimPlatformFees(conn, wallet, user, platformId, note) {
  const owner = new PublicKey(user);
  const raydium = await load(conn, owner);
  const out = await raydium.launchpad.claimAllPlatformFee({
    programId: new PublicKey(CL.program),
    platformId: new PublicKey(platformId),
    platformClaimFeeWallet: owner,
    txVersion: TxVersion.V0,
  });
  const txs = out.transactions || (out.transaction ? [out.transaction] : []);
  if (!txs.length) throw new Error("There is nothing to claim.");
  for (const tx of txs) {
    const sim = await conn.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true });
    if (sim.value.err) throw new Error("The network rejected the claim: " + JSON.stringify(sim.value.err));
  }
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
