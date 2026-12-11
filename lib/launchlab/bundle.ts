// @ts-nocheck
// Bundle-wallet helpers for the devnet LaunchLab page: fund throwaway wallets from the main wallet,
// buy and sell on the bonding curve from them, and move tokens and SOL back to the main wallet.
// Keys never leave the browser. Type checking is off because this could not be compiled when it
// was written, and the buy/sell calls follow Raydium's documented buyToken/sellToken shape.
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import {
  NATIVE_MINT,
  createAssociatedTokenAccountIdempotentInstruction,
  createCloseAccountInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
  getMint,
} from "@solana/spl-token";
import { DEV_API_URLS, Raydium, TxVersion } from "@raydium-io/raydium-sdk-v2";
import BN from "bn.js";
import { CL, LL_CLUSTER } from "../cluster";
const DEVNET_PROGRAM = CL.program;
const DEVNET_PLATFORM = CL.platform;
import { vaultPair, withUpgradedVaults } from "./vaults";
import { sendAndPoll, signInTime } from "./send";

export const MAX_BUNDLE_SOL = CL.maxBundleSol; // total the main wallet may send to bundle wallets in one go
const FEE = 5000; // lamports, one signature

async function tokenProgramOf(conn, mint) {
  const info = await conn.getAccountInfo(new PublicKey(mint));
  if (!info) throw new Error("That mint was not found on this network.");
  return info.owner;
}

export async function readBalances(conn, wallets, mint) {
  // Before a coin exists, only SOL balances can be read.
  if (!mint)
    return Promise.all(
      wallets.map(async (kp) => ({ address: kp.publicKey.toBase58(), sol: await conn.getBalance(kp.publicKey), raw: "0", decimals: 6 }))
    );
  const mintKey = new PublicKey(mint);
  const tp = await tokenProgramOf(conn, mint);
  const decimals = (await getMint(conn, mintKey, "confirmed", tp)).decimals;
  return Promise.all(
    wallets.map(async (kp) => {
      const sol = await conn.getBalance(kp.publicKey);
      let raw = "0";
      try {
        const b = await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(mintKey, kp.publicKey, false, tp));
        raw = b.value.amount;
      } catch (e) {
        /* no token account yet */
      }
      return { address: kp.publicKey.toBase58(), sol, raw, decimals };
    })
  );
}

// One approval in the main wallet sends SOL to every bundle wallet.
export async function fundWallets(conn, wallet, user, targets, note) {
  const total = targets.reduce((a, t) => a + t.sol, 0);
  if (total > MAX_BUNDLE_SOL) throw new Error("That is more than the " + MAX_BUNDLE_SOL + " SOL limit for bundle wallets.");
  if (typeof wallet.signAllTransactions !== "function") throw new Error("This wallet cannot approve several transactions at once.");
  const userKey = new PublicKey(user);
  const chunks = [];
  for (let i = 0; i < targets.length; i += 8) chunks.push(targets.slice(i, i + 8));
  const { signed, latest } = await signInTime(
    conn,
    (blockhash) => {
      const txs = chunks.map((ch) => {
        const tx = new Transaction();
        for (const t of ch)
          tx.add(SystemProgram.transfer({ fromPubkey: userKey, toPubkey: new PublicKey(t.address), lamports: Math.round(t.sol * LAMPORTS_PER_SOL) }));
        tx.feePayer = userKey;
        tx.recentBlockhash = blockhash;
        return tx;
      });
      return wallet.signAllTransactions(txs);
    },
    note
  );
  const sigs = [];
  for (const tx of signed) sigs.push(await sendAndPoll(conn, tx.serialize(), latest.lastValidBlockHeight));
  return sigs;
}

async function sendLegacy(conn, tx, kp) {
  const latest = await conn.getLatestBlockhash("confirmed");
  tx.feePayer = kp.publicKey;
  tx.recentBlockhash = latest.blockhash;
  tx.sign(kp);
  return sendAndPoll(conn, tx.serialize(), latest.lastValidBlockHeight);
}

export const loadRaydium = (conn, kp) =>
  Raydium.load({
    connection: conn,
    owner: kp,
    cluster: LL_CLUSTER,
    disableFeatureCheck: true,
    disableLoadToken: true,
    blockhashCommitment: "confirmed",
    ...(LL_CLUSTER === "devnet" ? { urlConfigs: DEV_API_URLS } : {}),
  });

// Sends whatever the SDK built for a buy or a sell, with the same dry run and the same devnet
// fee-vault fix the launch uses. `creator` is the coin's creator wallet (the main wallet).
async function sendSdk(conn, kp, out, creator) {
  const program = new PublicKey(DEVNET_PROGRAM);
  const platform = new PublicKey(DEVNET_PLATFORM);
  let tx = out.transaction ?? (out.transactions && out.transactions[0]);
  if (!tx) {
    // The SDK shape did not hand back a transaction: let it sign and send with the owner key.
    const r = await out.execute({ sendAndConfirm: true });
    return (r && (r.txId || r.signature)) || "";
  }
  const simulate = (t) => conn.simulateTransaction(t, { sigVerify: false, replaceRecentBlockhash: true });
  let sim = await simulate(tx);
  if (LL_CLUSTER === "devnet" && sim.value.err && /"Custom":6002/.test(JSON.stringify(sim.value.err))) {
    const pairs = [vaultPair.platform(program, platform, NATIVE_MINT), vaultPair.creator(program, new PublicKey(creator), NATIVE_MINT)];
    tx = await withUpgradedVaults(conn, tx, program, pairs);
    sim = await simulate(tx);
  }
  if (sim.value.err)
    throw new Error("The network rejected it: " + JSON.stringify(sim.value.err) + " " + (sim.value.logs || []).slice(-3).join(" | "));
  const latest = await conn.getLatestBlockhash("confirmed");
  tx.message.recentBlockhash = latest.blockhash;
  tx.sign([kp, ...(out.signers || [])]);
  return sendAndPoll(conn, tx.serialize(), latest.lastValidBlockHeight);
}

export async function buy(conn, kp, mint, sol, creator) {
  const raydium = await loadRaydium(conn, kp);
  const out = await raydium.launchpad.buyToken({
    programId: new PublicKey(DEVNET_PROGRAM),
    mintA: new PublicKey(mint),
    buyAmount: new BN(Math.round(sol * LAMPORTS_PER_SOL)),
    slippage: new BN(100),
    txVersion: TxVersion.V0,
  });
  return sendSdk(conn, kp, out, creator);
}

export async function sell(conn, kp, mint, rawAmount, creator) {
  const raydium = await loadRaydium(conn, kp);
  const out = await raydium.launchpad.sellToken({
    programId: new PublicKey(DEVNET_PROGRAM),
    mintA: new PublicKey(mint),
    sellAmount: new BN(rawAmount.toString()),
    txVersion: TxVersion.V0,
  });
  return sendSdk(conn, kp, out, creator);
}

// Moves a wallet's whole token balance to the main wallet.
export async function sendTokens(conn, kp, mint, to) {
  const mintKey = new PublicKey(mint);
  const toKey = new PublicKey(to);
  const tp = await tokenProgramOf(conn, mint);
  const decimals = (await getMint(conn, mintKey, "confirmed", tp)).decimals;
  const from = getAssociatedTokenAddressSync(mintKey, kp.publicKey, false, tp);
  const dest = getAssociatedTokenAddressSync(mintKey, toKey, false, tp);
  let amount = 0n;
  try {
    amount = BigInt((await conn.getTokenAccountBalance(from)).value.amount);
  } catch (e) {
    /* nothing to send */
  }
  if (amount === 0n) return "";
  const tx = new Transaction().add(
    createAssociatedTokenAccountIdempotentInstruction(kp.publicKey, dest, toKey, mintKey, tp),
    createTransferCheckedInstruction(from, mintKey, dest, kp.publicKey, amount, decimals, [], tp)
  );
  return sendLegacy(conn, tx, kp);
}

// Sends the wallet's SOL to the main wallet. If its token account is empty it is closed first so
// the rent comes back too. The fee is taken from the amount sent, leaving the wallet at zero.
export async function returnSol(conn, kp, to, mint) {
  const toKey = new PublicKey(to);
  if (mint) {
    try {
      const mintKey = new PublicKey(mint);
      const tp = await tokenProgramOf(conn, mint);
      const ata = getAssociatedTokenAddressSync(mintKey, kp.publicKey, false, tp);
      const bal = await conn.getTokenAccountBalance(ata);
      if (BigInt(bal.value.amount) === 0n)
        await sendLegacy(conn, new Transaction().add(createCloseAccountInstruction(ata, toKey, kp.publicKey, [], tp)), kp);
    } catch (e) {
      /* no token account, or it still holds tokens */
    }
  }
  const lamports = (await conn.getBalance(kp.publicKey)) - FEE;
  if (lamports <= 0) return "";
  return sendLegacy(conn, new Transaction().add(SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: toKey, lamports })), kp);
}

// Share of the coin's total supply held by the creator side: the given bundle wallets plus the main wallet.
export async function creatorSidePct(conn, wallets, mint, mainWallet) {
  const mintKey = new PublicKey(mint);
  const tp = await tokenProgramOf(conn, mint);
  const supply = Number((await conn.getTokenSupply(mintKey)).value.amount);
  if (!supply) return 0;
  const owners = [...wallets.map((k) => k.publicKey), new PublicKey(mainWallet)];
  let held = 0;
  for (const o of owners) {
    try {
      held += Number((await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(mintKey, o, false, tp))).value.amount);
    } catch (e) {
      /* no token account */
    }
  }
  return (held / supply) * 100;
}
