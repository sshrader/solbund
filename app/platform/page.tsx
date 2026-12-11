"use client";

import { useEffect, useState } from "react";
import { CL, LL_CLUSTER, explorerSig, makeConn } from "@/lib/cluster";

// Create your own LaunchLab platform with your connected wallet as admin and fee wallet. Then set
// NEXT_PUBLIC_PLATFORM_ID to the id it shows and redeploy, and launches use your platform.

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
const pctToRaw = (pct: number) => Math.round(pct * 10_000); // 1% = 10,000 of 1,000,000

export default function PlatformPage() {
  const mainnet = LL_CLUSTER === "mainnet";
  const [provider, setProvider] = useState<any>(null);
  const [user, setUser] = useState("");
  const [accessCode, setAccessCode] = useState("");
  const [name, setName] = useState("solbund");
  const [web, setWeb] = useState("");
  const [img, setImg] = useState("");
  const [feePct, setFeePct] = useState("0.5");
  const [creatorPct, setCreatorFeePct] = useState("0");
  const [platformShare, setPlatformShare] = useState(40);
  const [creatorShare, setCreatorShare] = useState(50);
  const [burnShare, setBurnShare] = useState(10);
  const [cpConfigId, setCpConfigId] = useState("");
  const [configs, setConfigs] = useState<{ id: string; rate: number }[]>([]);
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const [newId, setNewId] = useState("");
  const note = (m: string) => setLog((l) => [...l.slice(-20), m]);

  useEffect(() => {
    (async () => {
      try {
        const { fetchCpmmConfigs } = await import("@/lib/launchlab/platform");
        const list: { id: string; rate: number }[] = await fetchCpmmConfigs();
        setConfigs(list);
        setCpConfigId((list.find((c: { id: string; rate: number }) => Math.abs(c.rate - 0.0025) < 1e-9) ?? list[0]).id);
      } catch {
        note("Could not load the pool fee tiers; paste a CPMM config id below.");
      }
    })();
  }, []);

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

  const feeRaw = pctToRaw(Number(feePct) || 0);
  const creatorRaw = pctToRaw(Number(creatorPct) || 0);
  const sum = platformShare + creatorShare + burnShare;

  async function create() {
    if (mainnet && !window.confirm(`Create a platform on MAINNET with your wallet ${short(user)} as admin and fee wallet? It costs a small amount of SOL and the platform fee will be charged on every trade of coins launched through it.`)) return;
    setBusy(true);
    setNewId("");
    note("Creating the platform (approve in your wallet)…");
    try {
      const { createMyPlatform } = await import("@/lib/launchlab/platform");
      const r = await createMyPlatform(
        makeConn(accessCode),
        provider,
        user,
        { name, web, img, feeRate: feeRaw, creatorFeeRate: creatorRaw, platformPct: platformShare, creatorPct: creatorShare, burnPct: burnShare, cpConfigId },
        note
      );
      setNewId(r.platformId);
      note(r.existed ? "This wallet already has a platform: " + r.platformId : "✓ Created: " + r.platformId + " " + explorerSig(r.signature));
    } catch (e) {
      note("✗ " + (e as Error).message);
    }
    setBusy(false);
  }

  const num = (v: string, set: (n: number) => void) => (e: React.ChangeEvent<HTMLInputElement>) => set(Math.max(0, Math.min(100, Number(e.target.value) || 0)));
  const ready = !!provider && ack && sum === 100 && !!cpConfigId && !!name.trim() && feeRaw <= 50_000 && creatorRaw <= 5_000 && !busy;

  return (
    <div className="deploy-wrap" style={{ maxWidth: 700 }}>
      <div className="deploy">
        <div className="top">
          <h2 className="title">Create your platform</h2>
          <button className="chip" onClick={connect} style={{ cursor: "pointer" }}>{user ? short(user) : "Connect Phantom"}</button>
        </div>
        <p className="note" style={{ marginTop: 0 }}>
          {CL.label} · Your connected wallet becomes the platform's admin and fee wallet. One platform per wallet. After it is created, set
          <code> NEXT_PUBLIC_PLATFORM_ID</code> to the id below and redeploy; launches then use your platform.
        </p>

        <div className="grid2">
          <div><div className="lbl"><span>Platform name</span></div><input value={name} onChange={(e) => setName(e.target.value)} /></div>
          <div><div className="lbl"><span>Website</span></div><input value={web} placeholder="https://" onChange={(e) => setWeb(e.target.value)} /></div>
        </div>
        <div className="lbl"><span>Image URL</span></div>
        <input value={img} placeholder="https://… (square image)" onChange={(e) => setImg(e.target.value)} />

        <div className="grid2" style={{ gridTemplateColumns: "1fr 1fr" }}>
          <div>
            <div className="lbl"><span>Platform fee on every trade (%)</span><span>max 5</span></div>
            <input type="text" inputMode="decimal" value={feePct} onChange={(e) => setFeePct(e.target.value)} />
          </div>
          <div>
            <div className="lbl"><span>Creator fee on every trade (%)</span><span>max 0.5</span></div>
            <input type="text" inputMode="decimal" value={creatorPct} onChange={(e) => setCreatorFeePct(e.target.value)} />
          </div>
        </div>
        <p className="note">The platform fee goes to your wallet; the creator fee goes to each coin's creator. Both are paid by traders on top of Raydium's own fee, so keep them modest and visible.</p>

        <div className="lbl"><span>When a coin graduates to a Raydium pool, its pool-fee share is split</span><span>{sum}% of 100</span></div>
        <div className="grid2" style={{ gridTemplateColumns: "1fr 1fr 1fr" }}>
          <label className="ack" style={{ display: "block" }}>Platform (you) %<input type="text" inputMode="numeric" value={platformShare} onChange={num("", setPlatformShare)} /></label>
          <label className="ack" style={{ display: "block" }}>Creator %<input type="text" inputMode="numeric" value={creatorShare} onChange={num("", setCreatorShare)} /></label>
          <label className="ack" style={{ display: "block" }}>Burned %<input type="text" inputMode="numeric" value={burnShare} onChange={num("", setBurnShare)} /></label>
        </div>
        {sum !== 100 && <p className="note" style={{ color: "var(--warn)" }}>⚠ The three shares must add up to 100.</p>}

        <div className="lbl"><span>Pool fee tier for graduated coins</span></div>
        <select value={cpConfigId} onChange={(e) => setCpConfigId(e.target.value)} style={{ width: "100%", padding: 10, background: "#0e0e0e", color: "var(--text)" }}>
          {configs.map((c) => <option key={c.id} value={c.id}>{(c.rate * 100).toFixed(2)}% · {short(c.id)}</option>)}
          {!configs.length && <option value="">none loaded</option>}
        </select>

        {mainnet && (
          <>
            <div className="lbl"><span>Access code (required on mainnet)</span></div>
            <input type="password" value={accessCode} onChange={(e) => setAccessCode(e.target.value)} />
          </>
        )}
        <label className="ack">
          <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
          <span>I understand the fees above are charged to everyone who trades coins launched through my platform, that they are shown on the Fees page, and that I am responsible for following the laws and platform rules that apply to me.</span>
        </label>
        <button className="go" onClick={create} disabled={!ready}>{busy ? "Working…" : mainnet ? "Create platform on MAINNET" : "Create platform"}</button>

        {newId && (
          <p className="note">
            Platform id: <code style={{ wordBreak: "break-all" }}>{newId}</code>
            <br />Set <code>NEXT_PUBLIC_PLATFORM_ID={newId}</code> in Railway and redeploy.
          </p>
        )}
        {log.length > 0 && <ol className="log" style={{ marginTop: 12, listStyle: "none", paddingLeft: 0 }}>{log.map((l, i) => <li key={i} style={{ wordBreak: "break-all" }}>{l}</li>)}</ol>}
      </div>
    </div>
  );
}
