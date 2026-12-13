// @ts-nocheck
// Create your own LaunchLab platform (a config account owned by your wallet) and claim its fees.
// Written from Raydium's demo (createPlatformConfig) and SDK source; not run against a real cluster, so try
// it on devnet first. A platform id is derived from the program and the admin wallet, so one wallet can
// have one platform per program. The wallet signs; nothing is held by this site.
import { ComputeBudgetProgram, PublicKey, SystemProgram } from "@solana/web3.js";
import { API_URLS, DEV_API_URLS, Raydium, TxVersion } from "@raydium-io/raydium-sdk-v2";
import BN from "bn.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, NATIVE_MINT, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { CL, LL_CLUSTER } from "../cluster";
import { vaultPair, withUpgradedVaults } from "./vaults";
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

// Claims this wallet's platform fees. Fees now collect in the platform's own vault (one per quote token), which has
// its own claim instruction (the SDK's claimVaultPlatformFee). The older "claim all" only finds fees still stored on
// individual coins, so it is run afterwards for any that are left. The wallet must be the platform's claim wallet.
export async function claimPlatformFees(conn, wallet, user, platformId, note) {
  const owner = new PublicKey(user);
  const program = new PublicKey(CL.program);
  const platform = new PublicKey(platformId);
  const raydium = await load(conn, owner);
  const txs = [];

  // 1. The platform vault. Look at both address forms and claim from whichever one holds the SOL.
  const pair = vaultPair.platform(program, platform, NATIVE_MINT);
  const bal = async (k) => {
    try {
      return Number((await conn.getTokenAccountBalance(k)).value.amount);
    } catch (e) {
      return 0;
    }
  };
  const [sdkBal, upBal] = [await bal(pair.sdk), await bal(pair.upgraded)];
  if (sdkBal + upBal > 0) {
    const fn = raydium.launchpad.claimVaultPlatformFee;
    if (!fn) throw new Error("This version of the Raydium SDK cannot claim from the platform vault.");
    note("Found " + ((sdkBal + upBal) / 1e9).toFixed(6) + " SOL in the platform vault.");
    const out = await fn.call(raydium.launchpad, {
      programId: program,
      platformId: platform,
      mintB: NATIVE_MINT,
      claimFeeWallet: owner,
      txVersion: TxVersion.V0,
    });
    let list = out.transactions ?? (out.transaction ? [out.transaction] : []);
    // If the SOL sits at the newer address, point the claim at it (the SDK builds the older one).
    if (sdkBal === 0 && upBal > 0) list = await Promise.all(list.map((t) => withUpgradedVaults(conn, t, program, [pair])));
    txs.push(...list);
  }

  // 2. Fees still stored on individual coins.
  try {
    const out = await raydium.launchpad.claimAllPlatformFee({
      programId: program,
      platformId: platform,
      platformClaimFeeWallet: owner,
      txVersion: TxVersion.V0,
    });
    txs.push(...(out.transactions ?? (out.transaction ? [out.transaction] : [])));
  } catch (e) {
    note("(Per-coin fee check skipped: " + (e.message || e) + ")");
  }
  if (!txs.length) throw new Error("There is nothing to claim.");

  // Only this program, the system, token and compute-budget programs may be called, and only this wallet signs.
  const allowed = [program, SystemProgram.programId, ComputeBudgetProgram.programId, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID];
  for (const tx of txs) {
    const keys = tx.message.staticAccountKeys;
    const signers = keys.slice(0, tx.message.header.numRequiredSignatures);
    if (signers.length !== 1 || !signers[0].equals(owner)) throw new Error("Refusing to sign: unexpected signers.");
    for (const ix of tx.message.compiledInstructions) {
      const id = keys[ix.programIdIndex];
      if (!id || !allowed.some((a) => a.equals(id))) throw new Error("Refusing to sign: an unexpected program" + (id ? " (" + id.toBase58() + ")" : "") + ".");
    }
    const sim = await conn.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true });
    if (sim.value.err) throw new Error("The network rejected the claim: " + JSON.stringify(sim.value.err) + " " + (sim.value.logs || []).slice(-3).join(" | "));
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
