"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { CL } from "@/lib/cluster";

// Anyone can open this page and see how the bundler works. Actions that fund, buy, sell or send are
// locked until the access code is verified by the server (/api/bundler/check). Bundle wallets are
// still listed on every coin's public coin page.

const BundlePanel = dynamic(() => import("../launchlab/BundlePanel"), { ssr: false });
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

export default function BundlerPage() {
  const [code, setCode] = useState("");
  const [unlocked, setUnlocked] = useState(false);
  const [error, setError] = useState("");
  const [provider, setProvider] = useState<any>(null);
  const [user, setUser] = useState("");

  async function verify() {
    setError("");
    const r = await fetch("/api/bundler/check", { method: "POST", headers: { "x-access-code": code } });
    if (r.ok) setUnlocked(true);
    else {
      setUnlocked(false);
      const j = await r.json().catch(() => ({}));
      setError(r.status === 429 ? "Too many tries. Wait a few minutes." : j.error || "Wrong access code.");
    }
  }

  async function connect() {
    const w = window as any;
    const p = w.phantom?.solana ?? w.solana;
    if (!p?.isPhantom) return setError("Phantom was not found.");
    try {
      const r = await p.connect();
      setProvider(p);
      setUser(r.publicKey.toString());
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <>
      <header><h1>Bundler ({CL.label})</h1></header>
      <main>
        <section className="panel wide">
          <h2>Access</h2>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "end" }}>
            <button className="secondary" onClick={connect}>{user ? `Connected ${short(user)}` : "Connect Phantom"}</button>
            <label style={{ margin: 0 }}>Access code
              <input
                type="password"
                value={code}
                onChange={(e) => { setCode(e.target.value); setUnlocked(false); }}
                onKeyDown={(e) => e.key === "Enter" && verify()}
              />
            </label>
            <button onClick={verify} disabled={!code}>{unlocked ? "Unlocked ✓" : "Unlock"}</button>
          </div>
          {error && <p className="note" style={{ color: "var(--warn)" }}>⚠ {error}</p>}
          <p className="note">
            Everyone can see this page. Funding, buying, selling and sending need the access code. Every wallet funded here is
            listed on the coin's public page.
          </p>
        </section>
        <BundlePanel provider={provider} user={user} mint="" accessCode={code} locked={!unlocked} />
      </main>
    </>
  );
}
