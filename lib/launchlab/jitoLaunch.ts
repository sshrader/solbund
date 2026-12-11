// @ts-nocheck
// MAINNET same-slot launch: the coin's launch (with the dev wallet's first buy) and the bundle wallets'
// buys go out together as ONE Jito bundle, so they land in the same slot. All-or-nothing: if any
// transaction fails, none of it lands and the coin does not exist.
//
// This is transparent by design. Every wallet that buys here is funded from the dev wallet and shows
// up on the public coin page as a launch bundle wallet with its share of supply. Caps (lib/cluster.ts)
// are enforced before anything is signed. It could not be run anywhere before it was written: LaunchLab
// exists only on devnet and mainnet, and Jito only on testnet and mainnet. Try it with tiny amounts.
//
// How it works: createLaunchpad builds the launch locally, including the pool details. Those details are
// handed to buyToken for each bundle wallet, so the buys are built before the pool exists on chain.
import { Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { NATIVE_MINT, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { LaunchpadConfig, PlatformConfig, Raydium, TxVersion, getPdaLaunchpadConfigId } from "@raydium-io/raydium-sdk-v2";
import BN from "bn.js";
import bs58 from "bs58";
import { CL, LL_CLUSTER } from "../cluster";
import { checkBuyTx, checkLaunchTx } from "./guard";
import { creatorSidePct, loadRaydium } from "./bundle";
import { explorerTx, message, phase, signInTime, wait } from "./send";

const MAINNET_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const WALLET_SPARE = 0.006; // SOL per bundle wallet for fees and the token account's rent
const BUY_SLIPPAGE = new BN(1500); // 15%: earlier buys in the bundle move the price a little

const b64 = (bytes) => {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
};

async function relay(method, params, accessCode) {
  const res = await fetch("/api/jito", {
    method: "POST",
    headers: { "content-type": "application/json", "x-access-code": accessCode || "" },
    body: JSON.stringify({ method, params, network: "mainnet" }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error) {
    const e = json.error;
    throw new Error(typeof e === "string" ? e : (e && e.message) || "Relay error " + res.status);
  }
  return json.result;
}

// step(label) returns done(status, detail, href). Returns { mint, bundleId, signature, slot, sharePct }.
export async function launchBundled({ conn, wallet, user, kps, name, symbol, uri, devBuySol, buyEachSol, mintKey, accessCode }, step) {
  if (LL_CLUSTER !== "mainnet" || !CL.jito) throw new Error("A same-slot launch needs a Jito block engine, which only exists on mainnet.");
  const n = kps.length;
  if (n < 1) throw new Error("Generate and fund at least one bundle wallet first.");
  if (n > CL.maxWallets) throw new Error("At most " + CL.maxWallets + " bundle wallets.");
  if (devBuySol > CL.maxFirstBuySol) throw new Error("Your first buy is capped at " + CL.maxFirstBuySol + " SOL.");
  if (buyEachSol * n > CL.maxBundleSol + 1e-9) throw new Error("Bundle wallets are capped at " + CL.maxBundleSol + " SOL in total.");
  const total = devBuySol + buyEachSol * n;
  if (total > CL.maxAtomicSol + 1e-9)
    throw new Error("A same-slot launch is capped at " + CL.maxAtomicSol + " SOL in total (your first buy plus every wallet's buy). This one is " + total.toFixed(3) + " SOL.");
  if (buyEachSol < 0.01) throw new Error("Each wallet needs to buy at least 0.01 SOL.");

  const userKey = new PublicKey(user);
  const program = new PublicKey(CL.program);
  const platformKey = new PublicKey(CL.platform);
  const buyLamports = new BN(Math.round(buyEachSol * LAMPORTS_PER_SOL));
  const devLamports = new BN(Math.round(devBuySol * LAMPORTS_PER_SOL));

  const ctx = await phase(step, "Check network, balances and caps", async (done) => {
    if ((await conn.getGenesisHash()) !== MAINNET_GENESIS) throw new Error("This RPC is not mainnet.");
    const configId = getPdaLaunchpadConfigId(program, NATIVE_MINT, 0, 0).publicKey;
    const [conf, plat, devBal] = await Promise.all([conn.getAccountInfo(configId), conn.getAccountInfo(platformKey), conn.getBalance(userKey)]);
    if (!conf) throw new Error("The LaunchLab curve settings were not found.");
    if (!plat || !plat.owner.equals(program)) throw new Error("The platform account was not found.");
    const devNeed = devBuySol * 1.03 + 0.03;
    if (devBal / LAMPORTS_PER_SOL < devNeed) throw new Error("Your wallet has " + (devBal / LAMPORTS_PER_SOL).toFixed(3) + " SOL; this launch needs about " + devNeed.toFixed(3) + " SOL.");
    for (const [i, kp] of kps.entries()) {
      const bal = (await conn.getBalance(kp.publicKey)) / LAMPORTS_PER_SOL;
      const need = buyEachSol + WALLET_SPARE + (i === 0 ? CL.tipLamports / LAMPORTS_PER_SOL : 0);
      if (bal < need) throw new Error("Bundle wallet " + (i + 1) + " has " + bal.toFixed(4) + " SOL and needs about " + need.toFixed(4) + " SOL. Fund the wallets first.");
    }
    done("ok", "Mainnet, " + n + " wallet(s), " + total.toFixed(3) + " SOL in total");
    return { configId, configInfo: LaunchpadConfig.decode(conf.data), platform: PlatformConfig.decode(plat.data) };
  });

  const mint = mintKey || Keypair.generate();
  let launchTx, poolInfo, raydium;
  await phase(step, "Build the launch for $" + symbol, async (done) => {
    if (mintKey && (await conn.getAccountInfo(mint.publicKey))) throw new Error("That mint address is already in use.");
    raydium = await Raydium.load({ connection: conn, owner: userKey, cluster: "mainnet", disableFeatureCheck: true, disableLoadToken: true, blockhashCommitment: "confirmed" });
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
      buyAmount: devLamports,
      createOnly: devLamports.isZero(),
      extraSigners: [mint],
    });
    if (!out.transactions || out.transactions.length !== 1)
      throw new Error("The launch did not fit in one transaction (the metadata link may be too long), so it cannot go in a same-slot bundle. Use the 'launch, then buy right away' mode instead.");
    launchTx = out.transactions[0];
    poolInfo = (out.extInfo && out.extInfo.address) || out.address;
    if (!poolInfo) throw new Error("The SDK did not return the new pool's details, so the wallets' buys cannot be built before the pool exists. Use the 'launch, then buy right away' mode instead.");
    await checkLaunchTx(conn, launchTx, { user: userKey, mint: mint.publicKey, program, platform: platformKey, lamports: devLamports, first: true });
    const sim = await conn.simulateTransaction(launchTx, { sigVerify: false, replaceRecentBlockhash: true });
    if (sim.value.err) throw new Error("The launch was rejected: " + JSON.stringify(sim.value.err) + " " + (sim.value.logs || []).slice(-3).join(" | "));
    done("ok", "one transaction, checked and accepted by the network");
  });

  const buyTxs = [];
  const buySigners = [];
  await phase(step, "Build each wallet's buy", async (done) => {
    for (const [i, kp] of kps.entries()) {
      const r = await loadRaydium(conn, kp);
      const b = await r.launchpad.buyToken({
        programId: program,
        mintA: mint.publicKey,
        mintAProgram: TOKEN_PROGRAM_ID,
        poolInfo,
        configInfo: ctx.configInfo,
        platformFeeRate: ctx.platform.feeRate,
        buyAmount: buyLamports,
        slippage: BUY_SLIPPAGE,
        txVersion: TxVersion.V0,
        skipCheckMintA: true,
        skipCheckMintB: true,
      });
      const tx = b.transaction || (b.transactions && b.transactions[0]);
      if (!tx) throw new Error("The SDK did not return a buy transaction for wallet " + (i + 1) + ".");
      // Same check as the launch: only this wallet signs, and it only buys this coin on this platform.
      await checkBuyTx(conn, tx, { wallet: kp.publicKey, mint: mint.publicKey, program, platform: platformKey, lamports: buyLamports });
      buyTxs.push(tx);
      buySigners.push(b.signers || []);
    }
    done("ok", n + " buy transaction(s), checked");
  });

  let tipTx;
  await phase(step, "Get a Jito tip account", async (done) => {
    const accounts = await relay("getTipAccounts", [], accessCode);
    const tipTo = new PublicKey(accounts[Math.floor(Math.random() * accounts.length)]);
    tipTx = new Transaction().add(SystemProgram.transfer({ fromPubkey: kps[0].publicKey, toPubkey: tipTo, lamports: CL.tipLamports }));
    tipTx.feePayer = kps[0].publicKey;
    done("ok", "tip " + CL.tipLamports + " lamports, paid from bundle wallet 1");
  });

  let latest, launchSigned;
  await phase(step, "Approve in your wallet", async (done) => {
    if (typeof wallet.signAllTransactions !== "function") throw new Error("This wallet cannot approve transactions here.");
    const approved = await signInTime(
      conn,
      (blockhash) => {
        for (const t of [launchTx, ...buyTxs]) {
          t.message.recentBlockhash = blockhash;
          t.signatures = t.signatures.map(() => new Uint8Array(64));
        }
        tipTx.recentBlockhash = blockhash;
        return wallet.signAllTransactions([launchTx]);
      },
      (text) => done("run", text)
    );
    latest = approved.latest;
    launchSigned = approved.signed[0];
    const signers = launchSigned.message.staticAccountKeys.slice(0, launchSigned.message.header.numRequiredSignatures);
    if (signers.some((k) => k.equals(mint.publicKey))) launchSigned.sign([mint]);
    buyTxs.forEach((t, i) => t.sign([kps[i], ...buySigners[i]]));
    tipTx.sign(kps[0]);
    done("ok", "approved and signed");
  });

  const done = step("Send one Jito bundle");
  const raw = [launchSigned.serialize(), ...buyTxs.map((t) => t.serialize()), tipTx.serialize()];
  let bundleId;
  try {
    bundleId = await relay("sendBundle", [raw.map(b64), { encoding: "base64" }], accessCode);
  } catch (e) {
    done("err", message(e));
    throw e;
  }
  done("run", "bundle " + String(bundleId).slice(0, 8) + "… sent, waiting for it to land");

  const launchSig = bs58.encode(launchSigned.signatures[0]);
  let landed = false;
  let status = "unknown";
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline && !landed) {
    await wait(2000);
    try {
      const r = await relay("getInflightBundleStatuses", [[bundleId]], accessCode);
      status = (r && r.value && r.value[0] && r.value[0].status) || status;
      if (status === "Landed") landed = true;
      else if (status === "Failed") break;
    } catch (e) {
      /* rate limited or transient; keep polling */
    }
    // The status service can lag, so also look for the coin itself.
    if (!landed && (await conn.getAccountInfo(mint.publicKey).catch(() => null))) landed = true;
  }
  if (!landed) {
    done("err", "Did not land (last status: " + status + "). A bundle is all-or-nothing, so no part of it ran and the coin does not exist. You can try again.");
    throw new Error("The bundle did not land.");
  }

  let slot;
  try {
    const r = await relay("getBundleStatuses", [[bundleId]], accessCode);
    slot = r && r.value && r.value[0] && r.value[0].slot;
  } catch (e) {
    /* optional */
  }
  done("ok", "Landed" + (slot ? " in slot " + slot : ""), explorerTx(launchSig));

  let sharePct;
  const chk = step("Check creator-side share of supply");
  for (let i = 0; i < 4 && sharePct === undefined; i++) {
    try {
      sharePct = await creatorSidePct(conn, kps, mint.publicKey.toBase58(), user);
    } catch (e) {
      await wait(2000);
    }
  }
  if (sharePct === undefined) chk("warn", "Could not read it yet; the coin page will show it.");
  else chk(sharePct > CL.maxCreatorSidePct ? "warn" : "ok", sharePct.toFixed(2) + "% of supply is held by your wallet and the bundle wallets (limit " + CL.maxCreatorSidePct + "%)");
  return { mint: mint.publicKey.toBase58(), bundleId, signature: launchSig, slot, sharePct };
}
