"use client";

import { useState } from "react";
import { Connection, clusterApiUrl } from "@solana/web3.js";
import { analyzeMint, type Analysis } from "@/lib/analyze";
import { makeConn } from "@/lib/cluster";
import { MAINNET_ENABLED } from "@/lib/config";

type Cluster = "devnet" | "testnet" | "mainnet-beta";
const short = (a?: string) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : "—");

export default function AnalyzePage() {
  const [mint, setMint] = useState("");
  const [cluster, setCluster] = useState<Cluster>("testnet");
  const [rpc, setRpc] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState<Analysis | null>(null);

  async function run() {
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const conn =
        cluster === "mainnet-beta" && MAINNET_ENABLED && !rpc.trim()
          ? makeConn("", "mainnet")
          : new Connection(
        rpc.trim() ||
          (cluster === "devnet" ? process.env.NEXT_PUBLIC_RPC_URL : undefined) ||
          clusterApiUrl(cluster),
        "confirmed"
          );
      setResult(await analyzeMint(conn, mint, { onProgress: setProgress }));
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
    setProgress("");
  }

  return (
    <>
      <header>
        <h1>solbund · analyze</h1>
        <a href="/" style={{ color: "var(--accent)" }}>← back to launcher</a>
      </header>
      <main>
        <section className="panel wide">
          <h2>Mint to analyze</h2>
          <div className="row">
            <label>Mint address
              <input value={mint} onChange={(e) => setMint(e.target.value)} placeholder="Token mint address" />
            </label>
            <label>Cluster
              <select
                value={cluster}
                onChange={(e) => setCluster(e.target.value as Cluster)}
                style={{ width: "100%", marginTop: 4, padding: 8, background: "var(--bg)", color: "var(--text)", border: "1px solid var(--line)", borderRadius: 8 }}
              >
                <option value="testnet">testnet</option>
                <option value="devnet">devnet</option>
                <option value="mainnet-beta">mainnet-beta (read-only)</option>
              </select>
            </label>
          </div>
          <label>Custom RPC URL (optional; the public endpoints rate-limit hard)
            <input value={rpc} onChange={(e) => setRpc(e.target.value)} placeholder="https://…" />
          </label>
          <button onClick={run} disabled={busy || !mint.trim()}>{busy ? "Analyzing…" : "Analyze"}</button>
          {busy && <p className="note">{progress}</p>}
          {error && <p className="note" style={{ color: "var(--warn)" }}>⚠ {error}</p>}
          <p className="note">
            Read-only. Looks at the top holders and flags wallets that first touched the token in the
            same slot or were first funded by the same wallet. This is a heuristic, not proof.
          </p>
        </section>

        {result && (
          <>
            <section className="panel wide">
              <h2>Result</h2>
              <div className="stats">
                <div className="stat"><b>{result.level}</b><span>coordination signal</span></div>
                <div className="stat"><b>{result.flaggedPct.toFixed(1)}%</b><span>of supply in flagged wallets</span></div>
                <div className="stat"><b>{result.holders.length}</b><span>top holders checked</span></div>
              </div>
              <table>
                <thead>
                  <tr><th>Owner</th><th>% of supply</th><th>First slot</th><th>Funded by</th></tr>
                </thead>
                <tbody>
                  {result.holders.map((h) => (
                    <tr key={h.tokenAccount}>
                      <td><code>{short(h.owner)}</code>{h.note ? ` · ${h.note}` : ""}</td>
                      <td>{h.pct.toFixed(2)}%</td>
                      <td>{h.firstSlot ?? "—"}</td>
                      <td><code>{short(h.funder)}</code></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            <section className="panel">
              <h2>Same first slot</h2>
              {result.slotGroups.length === 0 ? (
                <p className="note">No holders share a first slot.</p>
              ) : (
                result.slotGroups.map((g) => (
                  <p key={g.key}>
                    Slot <code>{g.key}</code>: {g.holders.length} wallets, {g.pct.toFixed(1)}% of supply
                  </p>
                ))
              )}
            </section>

            <section className="panel">
              <h2>Same funder</h2>
              {result.funderGroups.length === 0 ? (
                <p className="note">No holders share a funding source.</p>
              ) : (
                result.funderGroups.map((g) => (
                  <p key={g.key}>
                    Funded by <code>{short(g.key)}</code>: {g.holders.length} wallets, {g.pct.toFixed(1)}% of supply
                  </p>
                ))
              )}
            </section>
          </>
        )}
      </main>
    </>
  );
}
