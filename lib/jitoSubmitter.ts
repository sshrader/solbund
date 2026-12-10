import {
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";
import {
  AuthorityType,
  MINT_SIZE,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createInitializeMint2Instruction,
  createMintToInstruction,
  createSetAuthorityInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
  getMinimumBalanceForRentExemptMint,
} from "@solana/spl-token";
import { DECIMALS, DevnetSubmitter, SOLD_FRACTION, raw } from "./devnetSubmitter";
import type { BundleWallet, RunEvent, TokenParams } from "./submitter";

const TIP_LAMPORTS = 10_000; // Jito minimum is 1,000; testnet needs little
const MAX_TXS = 5; // Jito bundle limit
const MAX_BUYERS = MAX_TXS - 1; // tx 0 = mint; the tip rides on the last buy tx

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const b64 = (tx: Transaction) => btoa(String.fromCharCode(...tx.serialize()));

// Calls go through our own /api/jito relay (testnet-only, forwards signed txs).
async function relay(method: string, params: unknown[]) {
  const res = await fetch("/api/jito", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ method, params }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error) {
    const e = json.error;
    throw new Error(typeof e === "string" ? e : e?.message ?? `Relay error ${res.status}`);
  }
  return json.result;
}

/**
 * Jito TESTNET submitter. Same flow as DevnetSubmitter, but the mint and the
 * buys are sent as one atomic Jito bundle: [mint+supply, buy 1..4], with the
 * tip added to the last buy. Keys stay in this tab; only signed transactions
 * are sent to the relay.
 */
export class JitoSubmitter extends DevnetSubmitter {
  constructor(rpcUrl?: string) {
    super(rpcUrl, "testnet");
  }

  async launch(
    token: TokenParams,
    wallets: BundleWallet[],
    onEvent: (e: RunEvent) => void
  ): Promise<void> {
    const fail = (message: string) => onEvent({ type: "error", message });

    const creatorW = wallets.find((w) => w.role === "creator");
    const creator = creatorW && this.keys.get(creatorW.id);
    if (!creatorW || !creator) return fail("Generate wallets first.");
    const buyers = wallets.filter((w) => w.role === "bundle");

    const funded = await this.fundWallets(creatorW, creator, buyers, onEvent);
    if (!funded) return;

    const included = buyers.filter((w) => funded.has(w.id)).slice(0, MAX_BUYERS);
    if (!included.length) return fail("No funded bundle wallets to buy with.");
    if (buyers.length > included.length) {
      fail(`A Jito bundle holds ${MAX_TXS} transactions, so only ${included.length} buyers are included.`);
    }

    onEvent({ type: "step", label: "Fetching Jito tip account" });
    let tipTo: PublicKey;
    try {
      const accounts: string[] = await relay("getTipAccounts", []);
      tipTo = new PublicKey(accounts[Math.floor(Math.random() * accounts.length)]);
    } catch (err) {
      return fail(`Jito relay error: ${(err as Error).message}`);
    }

    onEvent({ type: "step", label: `Building bundle (${included.length + 1} transactions)` });
    const mintKp = Keypair.generate();
    const mint = mintKp.publicKey;
    const creatorAta = getAssociatedTokenAddressSync(mint, creator.publicKey);
    const { blockhash } = await this.connection.getLatestBlockhash("confirmed");

    const rent = await getMinimumBalanceForRentExemptMint(this.connection);
    const mintTx = new Transaction().add(
      SystemProgram.createAccount({
        fromPubkey: creator.publicKey,
        newAccountPubkey: mint,
        space: MINT_SIZE,
        lamports: rent,
        programId: TOKEN_PROGRAM_ID,
      }),
      createInitializeMint2Instruction(mint, DECIMALS, creator.publicKey, null),
      createAssociatedTokenAccountIdempotentInstruction(
        creator.publicKey, creatorAta, creator.publicKey, mint
      ),
      createMintToInstruction(mint, creatorAta, creator.publicKey, raw(token.supply))
    );
    mintTx.feePayer = creator.publicKey;
    mintTx.recentBlockhash = blockhash;
    mintTx.sign(creator, mintKp);

    const totalSol = included.reduce((a, w) => a + w.solAllocation, 0) || 1;
    const soldBudget = token.supply * SOLD_FRACTION;
    const prepared = included.map((w, i) => {
      const kp = this.keys.get(w.id)!;
      const tokens = Math.floor((w.solAllocation / totalSol) * soldBudget);
      const ata = getAssociatedTokenAddressSync(mint, kp.publicKey);
      const tx = new Transaction().add(
        SystemProgram.transfer({
          fromPubkey: kp.publicKey,
          toPubkey: creator.publicKey,
          lamports: Math.round(w.solAllocation * LAMPORTS_PER_SOL),
        }),
        createAssociatedTokenAccountIdempotentInstruction(kp.publicKey, ata, kp.publicKey, mint),
        createTransferCheckedInstruction(creatorAta, mint, ata, creator.publicKey, raw(tokens), DECIMALS)
      );
      if (i === included.length - 1) {
        tx.add(SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: tipTo, lamports: TIP_LAMPORTS }));
      }
      tx.feePayer = kp.publicKey;
      tx.recentBlockhash = blockhash;
      tx.sign(kp, creator);
      return { w, tokens, tx };
    });

    onEvent({ type: "step", label: `Submitting Jito bundle (tip ${TIP_LAMPORTS} lamports)` });
    let bundleId: string;
    try {
      bundleId = await relay("sendBundle", [
        [b64(mintTx), ...prepared.map((p) => b64(p.tx))],
        { encoding: "base64" },
      ]);
    } catch (err) {
      return fail(`sendBundle failed: ${(err as Error).message}`);
    }

    onEvent({ type: "step", label: `Waiting for bundle ${bundleId.slice(0, 8)}… to land` });
    let landed = false;
    let lastStatus = "unknown";
    const deadline = Date.now() + 45_000;
    while (Date.now() < deadline && !landed) {
      await sleep(1500);
      try {
        const r = await relay("getInflightBundleStatuses", [[bundleId]]);
        lastStatus = r?.value?.[0]?.status ?? lastStatus;
        if (lastStatus === "Landed") landed = true;
        else if (lastStatus === "Failed") break;
      } catch {
        /* transient or rate-limited; keep polling */
      }
    }
    if (!landed) {
      for (const { w } of prepared) onEvent({ type: "wallet", wallet: { ...w, status: "failed" } });
      return fail(
        `Bundle did not land (last status: ${lastStatus}). On testnet the current leader may not run the Jito client; try again.`
      );
    }

    // Read back the landing slot and per-transaction slots.
    let bundleSlot: number | undefined;
    let sigs: string[] = [];
    for (let i = 0; i < 5 && bundleSlot === undefined; i++) {
      try {
        const r = await relay("getBundleStatuses", [[bundleId]]);
        const v = r?.value?.[0];
        if (v) {
          bundleSlot = v.slot;
          sigs = v.transactions ?? [];
        }
      } catch {
        /* ignore */
      }
      if (bundleSlot === undefined) await sleep(1500);
    }
    let slots: (number | undefined)[] = [];
    if (sigs.length) {
      const { value } = await this.connection.getSignatureStatuses(sigs, {
        searchTransactionHistory: true,
      });
      slots = value.map((v) => v?.slot);
    }

    let sold = 0;
    prepared.forEach(({ w, tokens }, i) => {
      sold += tokens;
      onEvent({
        type: "wallet",
        wallet: { ...w, status: "bought", slot: slots[i + 1] ?? bundleSlot, tokens },
      });
    });

    onEvent({ type: "step", label: "Revoking mint authority" });
    try {
      await this.sendOne(
        new Transaction().add(
          createSetAuthorityInstruction(mint, creator.publicKey, AuthorityType.MintTokens, null)
        ),
        [creator]
      );
    } catch (err) {
      fail(`Could not revoke mint authority: ${(err as Error).message}`);
    }
    onEvent({
      type: "wallet",
      wallet: { ...creatorW, status: "bought", slot: slots[0] ?? bundleSlot, tokens: token.supply - sold },
    });
    onEvent({ type: "done", mint: mint.toBase58() });
  }
}
