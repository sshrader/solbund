export type Network = "mock" | "localnet" | "devnet" | "testnet";

const raw = (process.env.NEXT_PUBLIC_NETWORK ?? "devnet").toLowerCase();

if (raw === "mainnet" || raw === "mainnet-beta") {
  if (process.env.ALLOW_MAINNET !== "true") {
    throw new Error(
      "Mainnet is disabled. This is a test tool; set ALLOW_MAINNET=true only if you really mean it."
    );
  }
}

export const NETWORK: Network =
  raw === "localnet" || raw === "mock" || raw === "testnet" ? (raw as Network) : "devnet";
