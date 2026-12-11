"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { Keypair } from "@solana/web3.js";
import { CL } from "@/lib/cluster";

// Anyone can open this page and see how the bundler works. Actions that fund, buy, sell or send are
// locked until the access code is verified by the server (/api/bundler/check). Bundle wallets are
// still listed on every coin's public coin page. Styled like the launcher (the .deploy card).

const BundlePanel = dynamic(() => import("../launchlab/BundlePanel"), { ssr: false });
const BundlerLaunch = dynamic(() => import("../launchlab/BundlerLaunch"), { ssr: false });
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

export default function BundlerPage() {
  const [code, setCode] = useState("");
  const [unlocked, setUnlocked] = useState(false);
  const [error, setError] = useState("");
  const [provider, setProvider] = useState<any>(null);
  const [user, setUser] = useState("");
  const [kps, setKps] = useState<Keypair[]>([]);
  const [mint, setMint] = useState("");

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
    <div className="deploy-wrap" style={{ maxWidth: 760 }}>
      <div className="deploy">
        <div className="top">
          <h2 className="title">Bundler</h2>
          <button className="chip" onClick={connect} style={{ cursor: "pointer" }}>
            {user ? short(user) : "Connect Phantom"}
          </button>
        </div>
        <p className="note" style={{ marginTop: 0 }}>
          {CL.label} · Everyone can see this page. Funding, buying, selling and sending need the access code. Every wallet
          funded here is listed on the coin's public page.
        </p>

        <div className="lbl"><span>Access code</span><span>{unlocked ? "unlocked" : "locked"}</span></div>
        <div style={{ display: "flex", gap: 8 }}>
          <input
            type="password"
            value={code}
            onChange={(e) => { setCode(e.target.value); setUnlocked(false); }}
            onKeyDown={(e) => e.key === "Enter" && verify()}
            placeholder="Access code"
          />
          <button className="preset" onClick={verify} disabled={!code} style={{ padding: "0 18px" }}>
            {unlocked ? "✓" : "Unlock"}
          </button>
        </div>
        {error && <p className="note" style={{ color: "var(--warn)" }}>⚠ {error}</p>}

        <BundlePanel provider={provider} user={user} mint={mint} accessCode={code} locked={!unlocked} bare kps={kps} setKps={setKps} />
        <BundlerLaunch provider={provider} user={user} kps={kps} accessCode={code} locked={!unlocked} onLaunched={setMint} />
      </div>
    </div>
  );
}
