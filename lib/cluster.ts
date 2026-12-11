// Which cluster the LaunchLab pages talk to, with its program addresses and spending caps.
// Devnet is the default. Mainnet needs BOTH NEXT_PUBLIC_MAINNET_ENABLED=true and
// NEXT_PUBLIC_LAUNCH_CLUSTER=mainnet at build time, and on the server ALLOW_MAINNET=true,
// MAINNET_RPC_URL and an ACCESS_CODE (see app/api/rpc/route.ts). The caps below are part of the
// product: the disclosure, the caps and the public coin page are not switchable.
import { Connection } from "@solana/web3.js";
import { MAINNET_ENABLED } from "./config";

export type LLCluster = "devnet" | "mainnet";

export const LL_CLUSTER: LLCluster =
  MAINNET_ENABLED && (process.env.NEXT_PUBLIC_LAUNCH_CLUSTER ?? "").toLowerCase() === "mainnet" ? "mainnet" : "devnet";

export type ClusterInfo = {
  label: string;
  program: string;
  platform: string; // Raydium's own platform config on that cluster
  explorer: string; // value of the Explorer ?cluster= parameter ("" = mainnet default)
  maxFirstBuySol: number; // creator's first buy, in the launch transaction
  maxBundleSol: number; // total the main wallet may send to bundle wallets
  maxWallets: number;
  maxCreatorSidePct: number; // stop buying once creator-side wallets hold this share of supply
  persistKeys: boolean; // keep generated keys in sessionStorage (devnet only)
  jito: boolean; // a Jito block engine exists for this cluster (not devnet)
  maxAtomicSol: number; // same-slot launch: your first buy plus every bundle wallet's buy, in total
  tipLamports: number; // Jito tip for the same-slot bundle
  real: boolean; // real money
};

export const CLUSTERS: Record<LLCluster, ClusterInfo> = {
  devnet: {
    label: "devnet",
    program: "DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6",
    platform: "2Jx4KTDrVSdWNazuGpcA8n3ZLTRGGBDxAWhuKe2Xcj2a",
    explorer: "devnet",
    maxFirstBuySol: 5,
    maxBundleSol: 2,
    maxWallets: 5,
    maxCreatorSidePct: 100,
    persistKeys: true,
    jito: false,
    maxAtomicSol: 0,
    tipLamports: 0,
    real: false,
  },
  mainnet: {
    label: "MAINNET (real SOL)",
    program: "LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj",
    platform: "4Bu96XjU84XjPDSpveTVf6LYGCkfW5FK7SNkREWcEfV4",
    explorer: "",
    maxFirstBuySol: 1,
    maxBundleSol: 0.9,
    maxWallets: 3,
    maxCreatorSidePct: 5,
    persistKeys: false,
    jito: true,
    maxAtomicSol: 3,
    tipLamports: 50_000,
    real: true,
  },
};

// NEXT_PUBLIC_PLATFORM_ID points the launcher at your own LaunchLab platform (made on the Platform page)
// instead of Raydium's default one. It applies to whichever cluster this deployment runs on.
export const CL: ClusterInfo = {
  ...CLUSTERS[LL_CLUSTER],
  platform: (process.env.NEXT_PUBLIC_PLATFORM_ID ?? "").trim() || CLUSTERS[LL_CLUSTER].platform,
};

// GMGN only lists mainnet coins.
export const gmgnUrl = (mint: string) => "https://gmgn.ai/sol/token/" + mint;

export const explorerAddr = (a: string, c: LLCluster = LL_CLUSTER) =>
  "https://explorer.solana.com/address/" + a + (CLUSTERS[c].explorer ? "?cluster=" + CLUSTERS[c].explorer : "");
export const explorerSig = (s: string, c: LLCluster = LL_CLUSTER) =>
  "https://explorer.solana.com/tx/" + s + (CLUSTERS[c].explorer ? "?cluster=" + CLUSTERS[c].explorer : "");

// Browser-side connection. On mainnet every call goes through this site's /api/rpc proxy, so the
// provider key never reaches the browser; the access code rides along as a header.
export function makeConn(accessCode = "", cluster: LLCluster = LL_CLUSTER): Connection {
  if (cluster === "mainnet")
    return new Connection(window.location.origin + "/api/rpc", {
      commitment: "confirmed",
      httpHeaders: accessCode ? { "x-access-code": accessCode } : {},
    });
  return new Connection(process.env.NEXT_PUBLIC_RPC_URL || "https://api.devnet.solana.com", "confirmed");
}
