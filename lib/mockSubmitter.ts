import type {
  BundleWallet,
  RunEvent,
  Submitter,
  TokenParams,
} from "./submitter";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function fakeAddress(): string {
  let s = "";
  for (let i = 0; i < 44; i++) s += B58[Math.floor(Math.random() * B58.length)];
  return s;
}

export class MockSubmitter implements Submitter {
  async createWallets(count: number, solEach: number): Promise<BundleWallet[]> {
    return Array.from({ length: count }, (_, i) => ({
      id: `w${i}`,
      address: fakeAddress(),
      role: i === 0 ? "creator" : "bundle",
      solAllocation: solEach,
      status: "idle",
    }));
  }

  async launch(
    token: TokenParams,
    wallets: BundleWallet[],
    onEvent: (e: RunEvent) => void
  ): Promise<void> {
    onEvent({ type: "step", label: `Creating mint for ${token.symbol}` });
    await sleep(600);

    onEvent({ type: "step", label: "Funding wallets" });
    for (const w of wallets) {
      await sleep(120);
      onEvent({ type: "wallet", wallet: { ...w, status: "funded" } });
    }

    onEvent({ type: "step", label: "Submitting buys" });
    const slot = 300_000_000 + Math.floor(Math.random() * 1_000);
    const totalSol = wallets.reduce((a, w) => a + w.solAllocation, 0) || 1;
    for (const w of wallets) {
      await sleep(150);
      onEvent({
        type: "wallet",
        wallet: {
          ...w,
          status: "bought",
          slot,
          tokens: Math.round((w.solAllocation / totalSol) * token.supply * (token.buyCapPct / 100)),
        },
      });
    }

    await sleep(300);
    onEvent({ type: "done", mint: fakeAddress() });
  }
}
