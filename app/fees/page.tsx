"use client";

import { useState } from "react";
import { CL, explorerSig, makeConn } from "@/lib/cluster";

// Shows what the launch platform charges and what the connected wallet could claim as creator.
// Read-only until you press Claim; the wallet approves any claim.

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

export default function FeesPage() {
  const [provider, setProvider] = useState<any>(null);
  const [user, setUser] = useState("");
  const [accessCode, setAccessCode] = useState("");
  const [info, setInfo] = useState<any>(null);
  const [log, setLog] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const note = (m: string) => setLog((l) => [...l.slice(-20), m]);

  async function connect() {
    const w = window as any;
    const p = w.phantom?.solana ?? w.solana;
    if (!p?.isPhantom) return note("✗ Phantom was not found.");
    try {
      const r = await p.connect();
      setProvider(p);
      setUser(r.publicKey.toString());
    } catch (e) {
      note("✗ " + (e as Error).message);
    }
  }

  async function check() {
    setBusy(true);
    try {
      const { readFees } = await import("@/lib/launchlab/fees");
      setInfo(await readFees(makeConn(accessCode), user));
    } catch (e) {
      note("✗ " + (e as Error).message);
    }
    setBusy(false);
  }

  async function claim() {
    setBusy(true);
    note("Claiming creator fees (approve in your wallet)…");
    try {
      const { claimCreatorFees } = await import("@/lib/launchlab/fees");
      const sigs = await claimCreatorFees(makeConn(accessCode), provider, user, note);
      note("✓ Claimed: " + sigs.map((s) => explorerSig(s)).join(" "));
      await check();
    } catch (e) {
      note("✗ " + (e as Error).message);
    }
    setBusy(false);
  }

  async function claimPlatform() {
    setBusy(true);
    note("Claiming platform fees (approve in your wallet)…");
    try {
      const { claimPlatformFees } = await import("@/lib/launchlab/platform");
      const sigs = await claimPlatformFees(makeConn(accessCode), provider, user, info.platform, note);
      note("✓ Claimed: " + sigs.map((s) => explorerSig(s)).join(" "));
      await check();
    } catch (e) {
      note("✗ " + (e as Error).message);
    }
    setBusy(false);
  }

  return (
    <>
      <header>
        <h1>solbund · fees ({CL.label})</h1>
        <a href="/" style={{ color: "var(--accent)" }}>← LaunchLab</a>
      </header>
      <main>
        <section className="panel wide">
          <h2>Platform and creator fees</h2>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "end" }}>
            <button className="secondary" onClick={connect} disabled={busy}>{user ? `Connected ${short(user)}` : "Connect Phantom"}</button>
            {CL.real && (
              <label>Access code (required on mainnet)
                <input type="password" value={accessCode} onChange={(e) => setAccessCode(e.target.value)} />
              </label>
            )}
            <button onClick={check} disabled={busy || !user}>Check fees</button>
          </div>
          {info && (
            <table style={{ marginTop: 12 }}>
              <tbody>
                <tr><td>Platform</td><td><code>{short(info.platform)}</code></td></tr>
                <tr><td>Platform trade fee</td><td>{info.tradeFee}</td></tr>
                <tr><td>Creator fee on the curve</td><td>{info.creatorFee}{info.creatorFeeOn ? "" : " (nothing to claim unless this is above 0)"}</td></tr>
                <tr><td>Platform fee wallet (who claims the platform fee)</td><td>{info.feeWallet ? <code>{short(info.feeWallet)}</code> : "not found"}</td></tr>
                <tr><td>Platform fees waiting in the platform vault</td><td>{(info.platformPendingLamports / 1e9).toFixed(6)} SOL</td></tr>
                <tr><td>Your pending creator fees</td><td>{(info.pendingLamports / 1e9).toFixed(6)} SOL</td></tr>
              </tbody>
            </table>
          )}
          {info && (
            <div style={{ marginTop: 8 }}>
              <button onClick={claim} disabled={busy || !user || info.pendingLamports <= 0}>Claim creator fees</button>
              {info.feeWallet && info.feeWallet === user && (
                <button className="secondary" style={{ marginLeft: 8 }} onClick={claimPlatform} disabled={busy}>Claim platform fees (your platform)</button>
              )}
              <p className="note">
                Only the creator-fee vault of the connected wallet is claimed. The platform fee can only be claimed by the platform's
                fee wallet above. Fee fields found in the platform account: {info.fields.join(", ") || "none"}.
              </p>
            </div>
          )}
          {log.length > 0 && <ol className="log" style={{ marginTop: 12, listStyle: "none", paddingLeft: 0 }}>{log.map((l, i) => <li key={i} style={{ wordBreak: "break-all" }}>{l}</li>)}</ol>}
        </section>
      </main>
    </>
  );
}
