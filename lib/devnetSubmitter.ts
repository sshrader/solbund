import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  clusterApiUrl,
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
import type {
  BundleWallet,
  RunEvent,
  Submitter,
  TokenParams,
} from "./submitter";

export const DECIMALS = 6;
export const SOLD_FRACTION = 0.2; // share of supply sold to bundle wallets
const AIRDROP_CAP_SOL = 2; // devnet faucet limit per request (approx.)
const FEE_BUFFER_SOL = 0.01; // ATA rent + fees for each bundle wallet
const CREATOR_SOL = 0.05; // mint rent + ATA rent + fees

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const raw = (tokens: number) =>
  BigInt(Math.floor(tokens)) * 10n ** BigInt(DECIMALS);

/**
 * Devnet-only submitter. Wallet keypairs live in this object's memory (the
 * browser tab) and never leave it. The "buy" is a fixed-price sale from the
 * creator wallet: each buyer sends SOL to the creator and receives tokens in
 * one atomic transaction. There is no bonding curve or DEX pool.
 */
export class DevnetSubmitter implements Submitter {
  protected connection: Connection;
  protected keys = new Map<string, Keypair>();

  constructor(rpcUrl?: string, cluster: "devnet" | "testnet" = "devnet") {
    this.connection = new Connection(rpcUrl || clusterApiUrl(cluster), "confirmed");
  }

  exportKeys(): Record<string, number[]> {
    return Object.fromEntries(
      [...this.keys].map(([id, kp]) => [id, Array.from(kp.secretKey)])
    );
  }

  importKeys(data: Record<string, number[]>) {
    this.keys.clear();
    for (const [id, arr] of Object.entries(data)) {
      this.keys.set(id, Keypair.fromSecretKey(Uint8Array.from(arr)));
    }
  }

  async createWallets(count: number, solEach: number): Promise<BundleWallet[]> {
    this.keys.clear();
    return Array.from({ length: count }, (_, i) => {
      const kp = Keypair.generate();
      const id = `w${i}`;
      this.keys.set(id, kp);
      return {
        id,
        address: kp.publicKey.toBase58(),
        role: i === 0 ? ("creator" as const) : ("bundle" as const),
        solAllocation: solEach,
        status: "idle" as const,
      };
    });
  }

  protected async confirm(sig: string, blockhash: string, lastValidBlockHeight: number) {
    const res = await this.connection.confirmTransaction(
      { signature: sig, blockhash, lastValidBlockHeight },
      "confirmed"
    );
    if (res.value.err) throw new Error(JSON.stringify(res.value.err));
  }

  protected async slotOf(sig: string): Promise<number | undefined> {
    const { value } = await this.connection.getSignatureStatuses([sig], {
      searchTransactionHistory: true,
    });
    return value[0]?.slot;
  }

  protected async sendOne(tx: Transaction, signers: Keypair[]) {
    const { blockhash, lastValidBlockHeight } =
      await this.connection.getLatestBlockhash("confirmed");
    tx.feePayer = signers[0].publicKey;
    tx.recentBlockhash = blockhash;
    tx.sign(...signers);
    const sig = await this.connection.sendRawTransaction(tx.serialize());
    await this.confirm(sig, blockhash, lastValidBlockHeight);
    return { sig, slot: await this.slotOf(sig) };
  }

  protected async airdrop(to: PublicKey, sol: number) {
    const lamports = Math.round(Math.min(sol, AIRDROP_CAP_SOL) * LAMPORTS_PER_SOL);
    const sig = await this.connection.requestAirdrop(to, lamports);
    const { blockhash, lastValidBlockHeight } =
      await this.connection.getLatestBlockhash("confirmed");
    await this.confirm(sig, blockhash, lastValidBlockHeight);
  }

  protected async fundWallets(
    creatorW: BundleWallet,
    creator: Keypair,
    buyers: BundleWallet[],
    onEvent: (e: RunEvent) => void
  ): Promise<Set<string> | null> {
    const fail = (message: string) => {
      onEvent({ type: "error", message });
      return null;
    };
    // 1. Make sure the creator wallet holds enough devnet SOL, then fan it out.
    // The public RPC faucet is often closed, so we try one airdrop and otherwise
    // ask the user to fund the creator wallet at https://faucet.solana.com.
    onEvent({ type: "step", label: "Checking creator wallet balance" });
    const needed =
      CREATOR_SOL + buyers.reduce((a, w) => a + w.solAllocation + FEE_BUFFER_SOL, 0);
    const neededLamports = Math.ceil(needed * LAMPORTS_PER_SOL);
    let balance = await this.connection.getBalance(creator.publicKey);
    if (balance < neededLamports) {
      try {
        await this.airdrop(creator.publicKey, needed);
      } catch {
        /* faucet closed or rate-limited: fall through to manual funding */
      }
      balance = await this.connection.getBalance(creator.publicKey);
    }
    if (balance < neededLamports) {
      return fail(
        `Creator wallet needs about ${needed.toFixed(3)} devnet SOL (has ${(balance / LAMPORTS_PER_SOL).toFixed(3)}). ` +
          `Send it at https://faucet.solana.com to ${creatorW.address}, then click Launch again. Don't refresh the page.`
      );
    }
    onEvent({ type: "wallet", wallet: { ...creatorW, status: "funded" } });

    onEvent({ type: "step", label: "Distributing SOL to bundle wallets" });
    const funded = new Set<string>([creatorW.id]);
    for (let i = 0; i < buyers.length; i += 8) {
      const chunk = buyers.slice(i, i + 8);
      try {
        const tx = new Transaction();
        for (const w of chunk) {
          tx.add(
            SystemProgram.transfer({
              fromPubkey: creator.publicKey,
              toPubkey: this.keys.get(w.id)!.publicKey,
              lamports: Math.round((w.solAllocation + FEE_BUFFER_SOL) * LAMPORTS_PER_SOL),
            })
          );
        }
        await this.sendOne(tx, [creator]);
        for (const w of chunk) {
          funded.add(w.id);
          onEvent({ type: "wallet", wallet: { ...w, status: "funded" } });
        }
      } catch (err) {
        for (const w of chunk) onEvent({ type: "wallet", wallet: { ...w, status: "failed" } });
        fail(`Funding transfer failed: ${(err as Error).message}`);
      }
    }
    return funded;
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

    // 2. Create the mint and mint the full supply to the creator.
    onEvent({ type: "step", label: `Creating mint for ${token.symbol}` });
    const mintKp = Keypair.generate();
    const mint = mintKp.publicKey;
    const creatorAta = getAssociatedTokenAddressSync(mint, creator.publicKey);
    let mintSlot: number | undefined;
    try {
      const rent = await getMinimumBalanceForRentExemptMint(this.connection);
      const tx = new Transaction().add(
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
      mintSlot = (await this.sendOne(tx, [creator, mintKp])).slot;
    } catch (err) {
      return fail(`Mint creation failed: ${(err as Error).message}`);
    }

    // 3. Build one atomic buy transaction per bundle wallet, then send them together.
    onEvent({ type: "step", label: "Submitting buys" });
    const totalSol = buyers.reduce((a, w) => a + w.solAllocation, 0) || 1;
    const soldBudget = token.supply * (token.buyCapPct / 100);
    const { blockhash, lastValidBlockHeight } =
      await this.connection.getLatestBlockhash("confirmed");

    const prepared = buyers
      .filter((w) => funded.has(w.id))
      .map((w) => {
        const kp = this.keys.get(w.id)!;
        const tokens = Math.floor((w.solAllocation / totalSol) * soldBudget);
        const ata = getAssociatedTokenAddressSync(mint, kp.publicKey);
        const tx = new Transaction().add(
          SystemProgram.transfer({
            fromPubkey: kp.publicKey,
            toPubkey: creator.publicKey,
            lamports: Math.round(w.solAllocation * LAMPORTS_PER_SOL),
          }),
          createAssociatedTokenAccountIdempotentInstruction(
            kp.publicKey, ata, kp.publicKey, mint
          ),
          createTransferCheckedInstruction(
            creatorAta, mint, ata, creator.publicKey, raw(tokens), DECIMALS
          )
        );
        tx.feePayer = kp.publicKey;
        tx.recentBlockhash = blockhash;
        tx.sign(kp, creator);
        return { w, tokens, tx };
      });

    const results = await Promise.all(
      prepared.map(async ({ w, tokens, tx }) => {
        try {
          const sig = await this.connection.sendRawTransaction(tx.serialize());
          await this.confirm(sig, blockhash, lastValidBlockHeight);
          const slot = await this.slotOf(sig);
          onEvent({ type: "wallet", wallet: { ...w, status: "bought", slot, tokens } });
          return tokens;
        } catch (err) {
          onEvent({ type: "wallet", wallet: { ...w, status: "failed" } });
          fail(`Buy failed for ${w.address.slice(0, 4)}…: ${(err as Error).message}`);
          return 0;
        }
      })
    );
    const sold = results.reduce((a, b) => a + b, 0);

    // 4. Revoke mint authority and report what the creator still holds.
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
      wallet: { ...creatorW, status: "bought", slot: mintSlot, tokens: token.supply - sold },
    });
    onEvent({ type: "done", mint: mint.toBase58() });
  }
}
