"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Connection, clusterApiUrl } from "@solana/web3.js";
import { buildCoinReport, type CoinReport } from "@/lib/coin";
import { makeConn } from "@/lib/cluster";
import { MAINNET_ENABLED } from "@/lib/config";

type Cluster = "devnet" | "testnet" | "mainnet-beta";
const short = (a?: string) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : "—");

function Coin() {
  const params = useSearchParams();
  const mint = params.get("mint") ?? "";
  const raw = params.get("cluster") ?? "testnet";
  const cluster = (raw === "mainnet" ? "mainnet-beta" : raw) as Cluster;
  const [report, setReport] = useState<CoinReport | null>(null);
  const [progress, setProgress] = useState("Loading…");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!mint) return;
    (async () => {
      try {
        // Mainnet reads go through this site's read-only proxy so no provider key is in the browser.
        const conn =
          cluster === "mainnet-beta" && MAINNET_ENABLED
            ? makeConn("", "mainnet")
            : new Connection(
          process.env.NEXT_PUBLIC_ANALYSIS_RPC_URL ||
            (cluster === "devnet" ? process.env.NEXT_PUBLIC_RPC_URL : undefined) ||
            clusterApiUrl(cluster),
          "confirmed"
            );
        setReport(await buildCoinReport(conn, mint, setProgress));
      } catch (e) {
        setError((e as Error).message);
      }
    })();
  }, [mint, cluster]);

  if (!mint) return <main><section className="panel wide">Add ?mint=… to the URL.</section></main>;

  return (
    <>
      <header>
        <h1>solbund · coin</h1>
        <a href="/" style={{ color: "var(--accent)" }}>← LaunchLab</a>
      </header>
      <main>
        <section className="panel wide">
          <h2>Token</h2>
          <p style={{ margin: 0 }}>
            <code style={{ wordBreak: "break-all" }}>{mint}</code> · {cluster} ·{" "}
            <a
              href={`https://explorer.solana.com/address/${mint}${cluster === "mainnet-beta" ? "" : "?cluster=" + cluster}`}
              target="_blank"
              rel="noreferrer"
              style={{ color: "var(--accent)" }}
            >
              view on Explorer
            </a>
          </p>
          {!report && !error && <p className="note">{progress}</p>}
          {error && <p className="note" style={{ color: "var(--warn)" }}>⚠ {error}</p>}
        </section>

        {report && (
          <>
            <section className="panel wide" style={{ borderColor: "#3d2f66" }}>
              <h2>Launch disclosure</h2>
              <p style={{ marginTop: 0 }}>
                Created by <code>{short(report.creator)}</code>. At launch, the creator and wallets
                funded by the creator or bought in the same launch slot hold{" "}
                <b>{(report.creatorPct + report.bundlePct).toFixed(1)}%</b> of supply
                (creator <b>{report.creatorPct.toFixed(1)}%</b>, launch bundle{" "}
                <b>{report.bundlePct.toFixed(1)}%</b>).
              </p>
              <p>
                <b>In plain terms:</b> the creator and launch bundle wallets above belong to the
                creator. They are not independent buyers, so their purchases are not outside demand
                for this token.
              </p>
              <div className="stats" style={{ gridTemplateColumns: "repeat(4, 1fr)" }}>
                <div className="stat"><b>{report.creatorPct.toFixed(1)}%</b><span>creator</span></div>
                <div className="stat"><b>{report.bundlePct.toFixed(1)}%</b><span>launch bundle wallets</span></div>
                <div className="stat"><b>{report.programPct.toFixed(1)}%</b><span>held by a program (curve or pool)</span></div>
                <div className="stat"><b>{(report.otherTopPct + report.outsideTopPct).toFixed(1)}%</b><span>everyone else</span></div>
              </div>
              <p className="note">
                Derived from on-chain data for the top {report.holders.length} holders. Launch slot:{" "}
                {report.launchSlot ?? "unknown"}. Wallets the creator controls through other funding
                routes may not be detected.
              </p>
            </section>

            <section className="panel wide">
              <h2>Top holders</h2>
              <table>
                <thead>
                  <tr><th>Owner</th><th>Label</th><th>% of supply</th><th>First slot</th><th>Funded by</th></tr>
                </thead>
                <tbody>
                  {report.holders.map((h) => (
                    <tr key={h.tokenAccount}>
                      <td><code>{short(h.owner)}</code></td>
                      <td>
                        <span className={`tag ${h.label === "creator" ? "creator" : h.label === "launch bundle" ? "bundle" : ""}`}>
                          {h.label}
                        </span>
                      </td>
                      <td>{h.pct.toFixed(2)}%</td>
                      <td>{h.firstSlot ?? "—"}</td>
                      <td><code>{short(h.funder)}</code></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </>
        )}
      </main>
    </>
  );
}

export default function CoinPage() {
  return (
    <Suspense fallback={null}>
      <Coin />
    </Suspense>
  );
}
