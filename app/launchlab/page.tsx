"use client";

import { useState } from "react";
import { Keypair } from "@solana/web3.js";
import bs58 from "bs58";
import BundlePanel from "./BundlePanel";
import { CL, LL_CLUSTER, explorerAddr, makeConn } from "@/lib/cluster";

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
  const [logo, setLogo] = useState<string | null>(null);
  const [buySol, setBuySol] = useState(LL_CLUSTER === "mainnet" ? 0.05 : 0.1);
  const [confirmText, setConfirmText] = useState("");
  const [mintSecret, setMintSecret] = useState("");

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
        body: JSON.stringify({ name, symbol, description, logo }),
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
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }

  const mainnet = LL_CLUSTER === "mainnet";
  // On mainnet the ticker has to be typed back before the launch button unlocks.
  const confirmed = !mainnet || confirmText.trim() === symbol;
  const ready = !!provider && !!logo && !!name && !!symbol && ack && confirmed && !busy && !mintErr;

  return (
    <>
      <header>
        <h1>solbund · LaunchLab ({CL.label})</h1>
        <span><a href="/fees" style={{ color: "var(--accent)", marginRight: 12 }}>Fees</a><a href="/" style={{ color: "var(--accent)" }}>← launcher</a></span>
      </header>
      <main>
        <section className="panel">
          <h2>1 · Wallet</h2>
          <button className="secondary" onClick={connect} disabled={busy}>
            {user ? `Connected ${short(user)}` : "Connect Phantom"}
          </button>
          <p className="note">
            {mainnet ? (
              <>RPC in use: this site's server-side proxy (the provider key never reaches your browser).</>
            ) : (
              <>
                RPC in use: <code>{(() => { try { return new URL(process.env.NEXT_PUBLIC_RPC_URL || "https://api.devnet.solana.com").host; } catch { return "invalid URL"; } })()}</code>
                {process.env.NEXT_PUBLIC_RPC_URL ? "" : " (the public default; NEXT_PUBLIC_RPC_URL is not set)"}
              </>
            )}
          </p>
          {mainnet ? (
            <p className="note" style={{ color: "var(--warn)" }}>
              ⚠ MAINNET: this spends real SOL and cannot be undone. Use a fresh wallet that holds only what you are willing
              to lose. Caps: first buy up to {CL.maxFirstBuySol} SOL, bundle wallets up to {CL.maxBundleSol} SOL in total,
              at most {CL.maxWallets} wallets. Every wallet involved is listed publicly on the coin page.
            </p>
          ) : (
            <p className="note">
              Set Phantom to a devnet network first (Settings → Developer Settings → Testnet Mode → Solana
              Devnet). Your wallet is the coin's creator and signs the launch; nothing is held by this site.
            </p>
          )}
        </section>

        <section className="panel">
          <h2>2 · Coin</h2>
          <div className="row">
            <label>Name
              <input value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label>Symbol
              <input value={symbol} onChange={(e) => setSymbol(e.target.value.toUpperCase())} />
            </label>
          </div>
          <label>Description
            <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
          <label>Coin image (cropped to a 512 px square)
            <input type="file" accept="image/*" onChange={(e) => onLogo(e.target.files?.[0])} />
          </label>
          {logo && <img src={logo} alt="Coin preview" width={64} height={64} style={{ borderRadius: 8 }} />}
          <label>Your first buy ({mainnet ? "real" : "devnet"} SOL, 0 to {CL.maxFirstBuySol})
            <input
              type="number"
              step={0.05}
              min={0}
              max={CL.maxFirstBuySol}
              value={buySol}
              onChange={(e) => setBuySol(Math.max(0, Math.min(CL.maxFirstBuySol, Number(e.target.value))))}
            />
          </label>
          <label>Custom mint keypair (optional, for a vanity address; leave blank for a random one)
            <input type="password" value={mintSecret} onChange={(e) => setMintSecret(e.target.value)} placeholder="base58 secret key or [12,34,…] from solana-keygen grind" />
          </label>
          {mintKey && <p className="note">The coin will launch at <code style={{ wordBreak: "break-all" }}>{mintKey.publicKey.toBase58()}</code></p>}
          {mintErr && <p className="note" style={{ color: "var(--warn)" }}>⚠ {mintErr}</p>}
          <label>Access code {mainnet ? "(required on mainnet)" : "(only if the server requires one)"}
            <input type="password" value={accessCode} onChange={(e) => setAccessCode(e.target.value)} />
          </label>
        </section>

        <section className="panel wide">
          <h2>3 · Launch</h2>
          <label style={{ display: "flex", gap: 8, alignItems: "center", color: "var(--text)" }}>
            <input type="checkbox" style={{ width: "auto", margin: 0 }} checked={ack} onChange={(e) => setAck(e.target.checked)} />
            I understand my wallet is the creator and that its holdings, and those of every bundle wallet I fund, are
            shown on this coin's public coin page{mainnet ? ", that this uses real money, and that I am responsible for following the laws and platform rules that apply to me" : ""}.
          </label>
          {mainnet && (
            <label>Type the ticker ({symbol || "…"}) to confirm a real-money launch
              <input value={confirmText} onChange={(e) => setConfirmText(e.target.value)} placeholder={symbol} />
            </label>
          )}
          <button onClick={launch} disabled={!ready}>{busy ? "Working…" : mainnet ? "Launch on MAINNET" : "Launch on devnet"}</button>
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
              <a href={explorerAddr(result.mint)} target="_blank" rel="noreferrer" style={{ color: "var(--accent)" }}>
                Explorer
              </a>
            </p>
          )}
        </section>

        <BundlePanel provider={provider} user={user} mint={result?.mint ?? ""} accessCode={accessCode} />
      </main>
    </>
  );
}
