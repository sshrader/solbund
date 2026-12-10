export type Network = "mock" | "localnet" | "devnet" | "testnet";

const raw = (process.env.NEXT_PUBLIC_NETWORK ?? "devnet").toLowerCase();

if (raw === "mainnet" || raw === "mainnet-beta") {
  if (process.env.ALLOW_MAINNET !== "true") {
    throw new Error(
      "Mainnet is disabled. This is a test tool; set ALLOW_MAINNET=true only if you really mean it."
    );
  }
}

// Off by default. Nothing in the app launches on mainnet yet; a future LaunchLab
// launcher must check this flag and keep the creator-side buy cap, the disclosure
// acknowledgement and the public coin page switched on.
export const MAINNET_ENABLED = process.env.NEXT_PUBLIC_MAINNET_ENABLED === "true";

export const NETWORK: Network =
  raw === "localnet" || raw === "mock" || raw === "testnet" ? (raw as Network) : "devnet";
