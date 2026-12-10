// The UI talks only to this interface. Swap implementations later:
//   MockSubmitter  -> Phase 1 (no chain)
//   LocalSubmitter -> Phase 3 (solana-test-validator / devnet)
//   JitoSubmitter  -> optional, testnet/mainnet only

export type TokenParams = {
  name: string;
  symbol: string;
  description: string;
  supply: number;
};

export type BundleWallet = {
  id: string;
  address: string;
  role: "creator" | "bundle";
  solAllocation: number;
  status: "idle" | "funded" | "bought" | "failed";
  slot?: number;
  tokens?: number;
};

export type RunEvent =
  | { type: "step"; label: string }
  | { type: "wallet"; wallet: BundleWallet }
  | { type: "error"; message: string }
  | { type: "done"; mint: string };

export interface Submitter {
  createWallets(count: number, solEach: number): Promise<BundleWallet[]>;
  launch(
    token: TokenParams,
    wallets: BundleWallet[],
    onEvent: (e: RunEvent) => void
  ): Promise<void>;
}
