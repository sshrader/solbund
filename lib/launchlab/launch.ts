// @ts-nocheck
// LaunchLab launch (devnet by default; mainnet only when lib/cluster.ts says so), ported from sshrader/gamepad src/launch.js (single coin, no fee
// claiming or platform setup). The creator's own wallet signs; nothing here holds a key.
// It builds one Raydium LaunchLab launch with an optional first buy, checks the transaction
// (guard.ts), dry-runs it, has the wallet approve it, and sends it.
import { Keypair, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { NATIVE_MINT } from "@solana/spl-token";
import {
  DEV_API_URLS,
  LaunchpadConfig,
  PlatformConfig,
  Raydium,
  TxVersion,
  getPdaLaunchpadConfigId,
} from "@raydium-io/raydium-sdk-v2";
import BN from "bn.js";
import { CL, LL_CLUSTER } from "../cluster";
import { checkLaunchTx } from "./guard";
import { vaultPair, withUpgradedVaults } from "./vaults";
import { explorerTx, message, phase, sendAndPoll, signInTime } from "./send";

// Program and platform for the configured cluster (lib/cluster.ts). The platform is Raydium's own
// config, used when you have no platform account of your own.
export const LL_PROGRAM = CL.program;
export const LL_PLATFORM = CL.platform;
const MAINNET_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const COST_PER_COIN = 0.03; // rough rent and network fees for one launch, in SOL

// step(label) returns done(status, detail, href). Returns { mint, signature, atomic, error, buyError }.
export async function launchCoin({ conn, wallet, user, name, symbol, uri, buySol, mintKey }, step) {
  const userKey = new PublicKey(user);
  const program = new PublicKey(LL_PROGRAM);
  const platformKey = new PublicKey(LL_PLATFORM);
  if (buySol > CL.maxFirstBuySol) throw new Error("The first buy is capped at " + CL.maxFirstBuySol + " SOL on " + CL.label + ".");

  const ctx = await phase(step, "Network and wallet check", async (done) => {
    // The RPC must be answering as the cluster this build is set to, and no other.
    const isMain = (await conn.getGenesisHash()) === MAINNET_GENESIS;
    if (LL_CLUSTER === "devnet" && isMain) throw new Error("This RPC is mainnet. This deployment launches on devnet only.");
    if (LL_CLUSTER === "mainnet" && !isMain) throw new Error("This RPC is not mainnet.");
    const configId = getPdaLaunchpadConfigId(program, NATIVE_MINT, 0, 0).publicKey; // SOL pairs, constant product curve
    const [conf, plat, bal] = await Promise.all([
      conn.getAccountInfo(configId),
      conn.getAccountInfo(platformKey),
      conn.getBalance(userKey),
    ]);
    if (!conf) throw new Error("The LaunchLab curve settings were not found on " + CL.label + ".");
    if (!plat || !plat.owner.equals(program)) throw new Error("The platform account was not found on " + CL.label + ".");
    const need = buySol * 1.03 + COST_PER_COIN;
    if (bal / LAMPORTS_PER_SOL < need)
      throw new Error(
        "This wallet has " + (bal / LAMPORTS_PER_SOL).toFixed(3) + " SOL and the launch needs about " + need.toFixed(3) + " SOL."
      );
    done("ok", CL.label + ", " + (bal / LAMPORTS_PER_SOL).toFixed(3) + " SOL available");
    return { configId, configInfo: LaunchpadConfig.decode(conf.data), platform: PlatformConfig.decode(plat.data) };
  });

  const raydium = await Raydium.load({
    connection: conn,
    owner: userKey,
    cluster: LL_CLUSTER,
    disableFeatureCheck: true,
    disableLoadToken: true,
    blockhashCommitment: "confirmed",
    ...(LL_CLUSTER === "devnet" ? { urlConfigs: DEV_API_URLS } : {}),
  });

  // A vanity keypair can be supplied; otherwise the coin gets a random address.
  const mint = mintKey || Keypair.generate();
  if (mintKey && (await conn.getAccountInfo(mint.publicKey))) throw new Error("That mint address is already in use. Pick another keypair.");
  const lamports = new BN(Math.round(buySol * LAMPORTS_PER_SOL));
  let txs;
  await phase(step, "Build $" + symbol, async (done) => {
    const out = await raydium.launchpad.createLaunchpad({
      programId: program,
      platformId: platformKey,
      mintA: mint.publicKey,
      decimals: 6,
      name,
      symbol,
      uri,
      migrateType: "cpmm",
      configId: ctx.configId,
      configInfo: ctx.configInfo,
      platformAllowConfig: !!ctx.platform.restrictGlobalConfig,
      txVersion: TxVersion.V0,
      slippage: new BN(100),
      buyAmount: lamports,
      createOnly: lamports.isZero(),
      extraSigners: [mint],
    });
    txs = out.transactions;
    for (let i = 0; i < txs.length; i++)
      await checkLaunchTx(conn, txs[i], { user: userKey, mint: mint.publicKey, program, platform: platformKey, lamports, first: i === 0 });
    done(
      "ok",
      txs.length === 1
        ? "one transaction, checked"
        : txs.length + " transactions: the first buy is NOT in the same transaction as the launch (checked)"
    );
  });

  await phase(step, "Dry run", async (done) => {
    const simulate = (tx) => conn.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true });
    const pairs = [vaultPair.platform(program, platformKey, NATIVE_MINT), vaultPair.creator(program, userKey, NATIVE_MINT)];
    let sim = await simulate(txs[0]);
    // InvalidInput (6002) on the first buy: this program version wants the newer fee vault addresses.
    if (LL_CLUSTER === "devnet" && sim.value.err && /"Custom":6002/.test(JSON.stringify(sim.value.err)) && (sim.value.logs || []).some((l) => /buy_exact_in/.test(l))) {
      const next = [];
      for (let i = 0; i < txs.length; i++) {
        const tx = await withUpgradedVaults(conn, txs[i], program, pairs);
        await checkLaunchTx(conn, tx, { user: userKey, mint: mint.publicKey, program, platform: platformKey, lamports, first: i === 0 });
        next.push(tx);
      }
      txs = next;
      sim = await simulate(txs[0]);
    }
    if (sim.value.err)
      throw new Error("The launch was rejected: " + JSON.stringify(sim.value.err) + ". " + (sim.value.logs || []).slice(-4).join(" | "));
    done("ok", "The network accepts the launch");
  });

  let latest;
  await phase(step, "Approve in your wallet", async (done) => {
    if (typeof wallet.signAllTransactions !== "function") throw new Error("This wallet cannot approve several transactions at once.");
    const approved = await signInTime(
      conn,
      (blockhash) => {
        for (const t of txs) {
          t.message.recentBlockhash = blockhash;
          t.signatures = t.signatures.map(() => new Uint8Array(64));
        }
        return wallet.signAllTransactions(txs);
      },
      (text) => done("run", text)
    );
    latest = approved.latest;
    txs = approved.signed;
    // The wallet signs first, then the new coin signs its own transaction.
    for (const t of txs) {
      const signers = t.message.staticAccountKeys.slice(0, t.message.header.numRequiredSignatures);
      if (signers.some((k) => k.equals(mint.publicKey))) t.sign([mint]);
    }
    done("ok", txs.length + " transaction" + (txs.length === 1 ? "" : "s") + " approved");
  });

  const done = step("Launch $" + symbol);
  const res = { mint: mint.publicKey.toBase58(), signature: "", atomic: txs.length === 1, error: "", buyError: "" };
  for (let i = 0; i < txs.length; i++) {
    try {
      const sig = await sendAndPoll(conn, txs[i].serialize(), latest.lastValidBlockHeight);
      if (i === 0) res.signature = sig;
    } catch (e) {
      if (i === 0) res.error = message(e);
      else res.buyError = message(e);
      break;
    }
  }
  if (res.signature) done(res.buyError ? "warn" : "ok", res.buyError ? "Created, but the first buy did not go through: " + res.buyError : "Created", explorerTx(res.signature));
  else done("err", res.error);
  return res;
}
