"use client";

import { useState } from "react";
import { Keypair } from "@solana/web3.js";
import bs58 from "bs58";
import { CL, LL_CLUSTER, explorerAddr, gmgnUrl, makeConn } from "@/lib/cluster";
import Hero from "./Hero";

// LaunchLab launcher (devnet unless this deployment is explicitly set to mainnet, see lib/cluster.ts). Your own Phantom wallet is the creator and signs everything;
// the app never holds a key. Metadata is hosted by this site (/api/metadata).

type Step = { id: number; label: string; status: "run" | "ok" | "warn" | "err"; detail?: string; href?: string };
type Result = { mint: string; signature: string; atomic: boolean; error: string; buyError: string };

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

export default function LaunchLabPage() {
  const [provider, setProvider] = useState<any>(null);
  const [user, setUser] = useState("");
  const [name, setName] = useState("Test Coin");
  const [symbol, setSymbol] = useState("TEST");
  const [description, setDescription] = useState("");
  const [website, setWebsite] = useState("");
  const [twitter, setTwitter] = useState("");
  const [logo, setLogo] = useState<string | null>(null);
  const [buySol, setBuySol] = useState(LL_CLUSTER === "mainnet" ? 0.05 : 0.1);
  const [confirmText, setConfirmText] = useState("");
  const [mintSecret, setMintSecret] = useState("");
  const [openGmgn, setOpenGmgn] = useState(false);

  // Optional vanity mint: a base58 secret key or a JSON byte array, as written by solana-keygen grind.
  let mintKey: Keypair | undefined;
  let mintErr = "";
  if (mintSecret.trim()) {
    try {
      const t = mintSecret.trim();
      mintKey = Keypair.fromSecretKey(t.startsWith("[") ? Uint8Array.from(JSON.parse(t)) : bs58.decode(t));
    } catch {
      mintErr = "That is not a valid keypair.";
    }
  }
  const [accessCode, setAccessCode] = useState("");
  const [ack, setAck] = useState(false);
  const [steps, setSteps] = useState<Step[]>([]);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function connect() {
    const w = window as any;
    const p = w.phantom?.solana ?? w.solana;
    if (!p?.isPhantom) {
      setError("Phantom was not found. Install it first.");
      return;
    }
    try {
      const r = await p.connect();
      setProvider(p);
      setUser(r.publicKey.toString());
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }

  function onLogo(file?: File) {
    if (!file) return;
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const size = 512;
      const c = document.createElement("canvas");
      c.width = size;
      c.height = size;
      const s = Math.min(img.width, img.height);
      c.getContext("2d")!.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
      setLogo(c.toDataURL("image/png"));
      URL.revokeObjectURL(url);
    };
    img.src = url;
  }

  async function launch() {
    // A tab opened later (after the awaits) would be blocked as a popup, so open a blank one now.
    let tab: Window | null = null;
    if (LL_CLUSTER === "mainnet" && openGmgn) {
      tab = window.open("about:blank", "_blank");
      if (tab) tab.opener = null;
    }
    setBusy(true);
    setError("");
    setResult(null);
    setSteps([]);
    let n = 0;
    // Each step logs itself, then reports back through done(status, detail, href).
    const step = (label: string) => {
      const id = ++n;
      setSteps((s) => [...s, { id, label, status: "run" }]);
      return (status: Step["status"], detail?: string, href?: string) =>
        setSteps((s) => s.map((x) => (x.id === id ? { ...x, status, detail, href } : x)));
    };
    try {
      // 1. Host the coin's image and metadata.
      const mdDone = step("Save coin metadata");
      const res = await fetch("/api/metadata", {
        method: "POST",
        headers: { "content-type": "application/json", "x-access-code": accessCode },
        body: JSON.stringify({ name, symbol, description, logo, website, twitter }),
      });
      const md = await res.json().catch(() => ({}));
      if (!res.ok) {
        mdDone("err", md.error ?? `Error ${res.status}`);
        throw new Error(md.error ?? `Metadata failed (${res.status})`);
      }
      mdDone("ok", md.uri, md.uri);

      // 2. Launch through LaunchLab. Loaded on demand because the Raydium SDK is large.
      const { launchCoin } = await import("@/lib/launchlab/launch");
      const out = await launchCoin(
        {
          conn: makeConn(accessCode),
          wallet: provider,
          user,
          name,
          symbol,
          uri: md.uri,
          buySol,
          mintKey,
        },
        step
      );
      setResult(out);
      if (tab) {
        if (out.signature) tab.location.href = gmgnUrl(out.mint);
        else tab.close();
      }
    } catch (e) {
      tab?.close();
      setError((e as Error).message);
    }
    setBusy(false);
  }

  const mainnet = LL_CLUSTER === "mainnet";
  // On mainnet the ticker has to be typed back before the launch button unlocks.
  const confirmed = !mainnet || confirmText.trim() === symbol;
  const ready = !!provider && !!logo && !!name && !!symbol && ack && confirmed && !busy && !mintErr;
  const presets = (mainnet ? [0.05, 0.1, 0.5, 1] : [0.1, 0.5, 1, 2, 5]).filter((v) => v <= CL.maxFirstBuySol);
  const rpcHost = (() => {
    if (mainnet) return "server proxy";
    try { return new URL(process.env.NEXT_PUBLIC_RPC_URL || "https://api.devnet.solana.com").host; } catch { return "invalid URL"; }
  })();

  return (
    <>
      <Hero />
      <div className="deploy-wrap" id="launch">
        <div className="deploy">
          <div className="top">
            <h2 className="title">Token Deploy</h2>
            <button className="chip" onClick={connect} disabled={busy} style={{ cursor: "pointer" }}>
              {user ? `${short(user)}` : "Connect Phantom"}
            </button>
          </div>
          <p className="note" style={{ marginTop: 0 }}>
            {CL.label} · RPC: <code>{rpcHost}</code>
            {mainnet ? " · real SOL. Use a fresh wallet." : ""}
          </p>

          <div className="grid2">
            <div>
              <div className="lbl"><span>Name</span><span>{name.length}/32</span></div>
              <input value={name} maxLength={32} placeholder="Token name" onChange={(e) => setName(e.target.value)} />
            </div>
            <div>
              <div className="lbl"><span>Symbol</span><span>{symbol.length}/10</span></div>
              <input value={symbol} maxLength={10} placeholder="Symbol" onChange={(e) => setSymbol(e.target.value.toUpperCase())} />
            </div>
          </div>

          <div className="lbl"><span>Website</span></div>
          <input value={website} placeholder="https://example.com" onChange={(e) => setWebsite(e.target.value)} />
          <div className="lbl"><span>Post</span></div>
          <input value={twitter} placeholder="https://x.com/…" onChange={(e) => setTwitter(e.target.value)} />
          <div className="lbl"><span>Description</span></div>
          <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />

          <div className="lbl"><span>Select image</span></div>
          <div style={{ display: "flex", gap: 14, alignItems: "center" }}>
            <label className="imgbox" style={{ margin: 0 }}>
              {logo ? <img src={logo} alt="Coin preview" /> : "+"}
              <input type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => onLogo(e.target.files?.[0])} />
            </label>
            <span className="note">{logo ? "Cropped to a 512 px square" : "No image selected"}</span>
          </div>

          <div className="presets">
            {presets.map((v) => (
              <button key={v} className={"preset" + (buySol === v ? " on" : "")} onClick={() => setBuySol(v)}>{v}</button>
            ))}
            <input
              type="number"
              step={0.05}
              min={0}
              max={CL.maxFirstBuySol}
              value={buySol}
              onChange={(e) => setBuySol(Math.max(0, Math.min(CL.maxFirstBuySol, Number(e.target.value))))}
              style={{ textAlign: "center" }}
              aria-label="First buy in SOL"
            />
          </div>
          <p className="note">First buy in SOL (max {CL.maxFirstBuySol}).</p>

          <details>
            <summary>Advanced</summary>
            <div className="lbl"><span>Custom mint keypair (vanity address)</span></div>
            <input type="password" value={mintSecret} onChange={(e) => setMintSecret(e.target.value)} placeholder="base58 secret key or [12,34,…] from solana-keygen grind" />
            {mintKey && <p className="note">Launches at <code style={{ wordBreak: "break-all" }}>{mintKey.publicKey.toBase58()}</code></p>}
            {mintErr && <p className="note" style={{ color: "var(--warn)" }}>⚠ {mintErr}</p>}
            {mainnet && (
              <>
                <div className="lbl"><span>Access code (required on mainnet)</span></div>
                <input type="password" value={accessCode} onChange={(e) => setAccessCode(e.target.value)} />
              </>
            )}
          </details>

          {mainnet && (
            <label className="ack">
              <input type="checkbox" checked={openGmgn} onChange={(e) => setOpenGmgn(e.target.checked)} />
              <span>Open the coin on GMGN in a new tab after it launches</span>
            </label>
          )}
          <label className="ack">
            <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
            <span>
              I understand my wallet is the creator and that its holdings, and those of every bundle wallet I fund, are
              shown on this coin's public coin page
              {mainnet ? ", that this uses real money, and that I am responsible for following the laws and platform rules that apply to me" : ""}.
            </span>
          </label>
          {mainnet && (
            <>
              <div className="lbl"><span>Type the ticker ({symbol || "…"}) to confirm a real-money launch</span></div>
              <input value={confirmText} onChange={(e) => setConfirmText(e.target.value)} placeholder={symbol} />
            </>
          )}
          <button className="go" onClick={launch} disabled={!ready}>
            {busy ? "Working…" : `Deploy ◎ ${buySol}${mainnet ? " on MAINNET" : ""}`}
          </button>
          {error && <p className="note" style={{ color: "var(--warn)" }}>⚠ {error}</p>}

          {steps.length > 0 && (
            <ol className="log" style={{ marginTop: 12 }}>
              {steps.map((s) => (
                <li key={s.id}>
                  {s.status === "ok" ? "✓" : s.status === "err" ? "✗" : s.status === "warn" ? "⚠" : "…"} {s.label}
                  {s.detail ? ` — ${s.detail}` : ""}
                  {s.href && (
                    <>
                      {" "}
                      <a href={s.href} target="_blank" rel="noreferrer" style={{ color: "var(--accent)" }}>link</a>
                    </>
                  )}
                </li>
              ))}
            </ol>
          )}
          {result?.signature && (
            <p className="note">
              Mint <code style={{ wordBreak: "break-all" }}>{result.mint}</code> ·{" "}
              <a href={`/coin?mint=${result.mint}&cluster=${mainnet ? "mainnet" : "devnet"}`} style={{ color: "var(--accent)" }}>coin page</a>
              {" · "}
              <a href={explorerAddr(result.mint)} target="_blank" rel="noreferrer" style={{ color: "var(--accent)" }}>Explorer</a>
              {mainnet && (
                <>
                  {" · "}
                  <a href={gmgnUrl(result.mint)} target="_blank" rel="noreferrer" style={{ color: "var(--accent)" }}>Open on GMGN</a>
                </>
              )}
            </p>
          )}
        </div>
      </div>
    </>
  );
}
