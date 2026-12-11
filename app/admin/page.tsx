"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { CL } from "@/lib/cluster";

// Operator-only tools: the bundle wallets. The token is checked by the server (ADMIN_TOKEN) before the
// panel loads. This gates who can use the tool through this site; it does not hide anything on chain.
// Bundle wallets are still listed on every coin's public coin page.

const BundlePanel = dynamic(() => import("../launchlab/BundlePanel"), { ssr: false });
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

export default function AdminPage() {
  const [token, setToken] = useState("");
  const [ok, setOk] = useState(false);
  const [error, setError] = useState("");
  const [provider, setProvider] = useState<any>(null);
  const [user, setUser] = useState("");
  const [accessCode, setAccessCode] = useState("");

  async function unlock() {
    setError("");
    const r = await fetch("/api/admin/check", { method: "POST", headers: { "x-admin-token": token } });
    if (r.ok) setOk(true);
    else {
      const j = await r.json().catch(() => ({}));
      setError(r.status === 429 ? "Too many tries. Wait a few minutes." : j.error || "Wrong token.");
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
      <header>
        <h1>solbund · admin ({CL.label})</h1>
        <a href="/launchlab" style={{ color: "var(--accent)" }}>← LaunchLab</a>
      </header>
      <main>
        {!ok ? (
          <section className="panel wide">
            <h2>Admin token</h2>
            <label>Token
              <input type="password" value={token} onChange={(e) => setToken(e.target.value)} onKeyDown={(e) => e.key === "Enter" && unlock()} />
            </label>
            <button onClick={unlock} disabled={!token}>Unlock</button>
            {error && <p className="note" style={{ color: "var(--warn)" }}>⚠ {error}</p>}
          </section>
        ) : (
          <>
            <section className="panel wide">
              <h2>Wallet</h2>
              <button className="secondary" onClick={connect}>{user ? `Connected ${short(user)}` : "Connect Phantom"}</button>
              <label>Access code {CL.real ? "(only if you want it sent too; the admin token already authorises RPC)" : "(if the server needs one)"}
                <input type="password" value={accessCode} onChange={(e) => setAccessCode(e.target.value)} />
              </label>
              {error && <p className="note" style={{ color: "var(--warn)" }}>⚠ {error}</p>}
            </section>
            <BundlePanel provider={provider} user={user} mint="" accessCode={accessCode} adminToken={token} />
          </>
        )}
      </main>
    </>
  );
}
