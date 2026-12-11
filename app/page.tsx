"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import bs58 from "bs58";
import { NETWORK } from "@/lib/config";
import { MockSubmitter } from "@/lib/mockSubmitter";
import type { BundleWallet, Submitter, TokenParams } from "@/lib/submitter";

type Mode = "mock" | "devnet" | "jito-testnet";
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

export default function Home() {
  const [token, setToken] = useState<TokenParams>({
    name: "Test Coin",
    symbol: "TEST",
    description: "",
    supply: 1_000_000_000,
    buyCapPct: 10,
  });
  const [walletCount, setWalletCount] = useState(5);
  const [solEach, setSolEach] = useState(0.5);
  const [wallets, setWallets] = useState<BundleWallet[]>([]);
  const [log, setLog] = useState<string[]>([]);
  const [mint, setMint] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [mode, setMode] = useState<Mode>("mock");
  const [ack, setAck] = useState(false);
  const [logo, setLogo] = useState<string | null>(null);
  const [accessCode, setAccessCode] = useState("");
  const [metaUri, setMetaUri] = useState("");
  const [metaMsg, setMetaMsg] = useState("");
  const submitterRef = useRef<Submitter | null>(null);

  const totalSol = useMemo(() => walletCount * solEach, [walletCount, solEach]);

  // Wallet keys stay inside the submitter object in this tab (never sent to the server).
  async function getSubmitter(): Promise<Submitter> {
    if (submitterRef.current) return submitterRef.current;
    if (mode === "devnet") {
      const { DevnetSubmitter } = await import("@/lib/devnetSubmitter");
      submitterRef.current = new DevnetSubmitter(process.env.NEXT_PUBLIC_RPC_URL);
    } else if (mode === "jito-testnet") {
      const { JitoSubmitter } = await import("@/lib/jitoSubmitter");
      submitterRef.current = new JitoSubmitter(process.env.NEXT_PUBLIC_TESTNET_RPC_URL);
    } else {
      submitterRef.current = new MockSubmitter();
    }
    return submitterRef.current;
  }

  function changeMode(m: Mode) {
    submitterRef.current = null;
    setMode(m);
    setWallets([]);
    setLog([]);
    setMint(null);
  }

  // Crops the picked image to a 512 px square PNG in the browser (the server only accepts PNG).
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
      setMetaUri("");
      URL.revokeObjectURL(url);
    };
    img.src = url;
  }

  async function saveMetadata() {
    setMetaMsg("Saving…");
    try {
      const res = await fetch("/api/metadata", {
        method: "POST",
        headers: { "content-type": "application/json", "x-access-code": accessCode },
        body: JSON.stringify({ name: token.name, symbol: token.symbol, description: token.description, logo }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? `Error ${res.status}`);
      setMetaUri(json.uri);
      setMetaMsg("Saved.");
    } catch (e) {
      setMetaMsg(`⚠ ${(e as Error).message}`);
    }
  }

  // Saves the throwaway wallets' private keys to a file so leftover SOL can be recovered
  // (import the base58 key into Phantom, or the array into the Solana CLI).
  function downloadKeys() {
    const keys = submitterRef.current?.exportKeys?.();
    if (!keys) return;
    const out = {
      note: "Throwaway test wallets. Anyone holding these keys controls their funds. Do not commit or share this file.",
      mode,
      exportedAt: new Date().toISOString(),
      wallets: wallets.map((w) => ({
        id: w.id,
        role: w.role,
        address: w.address,
        secretKeyBase58: keys[w.id] ? bs58.encode(Uint8Array.from(keys[w.id])) : null,
        secretKeyArray: keys[w.id] ?? null,
      })),
    };
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(out, null, 2)], { type: "application/json" }));
    a.download = `solbund-wallets-${mode}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  async function generate() {
    setMint(null);
    setLog([]);
    const s = await getSubmitter();
    const ws = await s.createWallets(walletCount, solEach);
    setWallets(ws);
    // Throwaway test keys only: keep them across refreshes in this tab so funded
    // wallets aren't lost. Cleared when the tab closes. Never used in mock mode.
    if (mode !== "mock") {
      try {
        sessionStorage.setItem(
          "solbund:wallets",
          JSON.stringify({ wallets: ws, keys: s.exportKeys?.() })
        );
      } catch {
        /* storage unavailable */
      }
    }
  }

  // Restore wallets (and their keys) after a refresh or when switching modes.
  useEffect(() => {
    if (mode === "mock") return;
    try {
      const saved = sessionStorage.getItem("solbund:wallets");
      if (!saved) return;
      const { wallets: ws, keys } = JSON.parse(saved);
      (async () => {
        const s = await getSubmitter();
        s.importKeys?.(keys);
        setWallets(ws);
      })();
    } catch {
      /* ignore corrupt or missing storage */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  async function launch() {
    if (!wallets.length) return;
    setRunning(true);
    setMint(null);
    setLog([]);
    const s = await getSubmitter();
    await s.launch(token, wallets, (e) => {
      if (e.type === "step") setLog((l) => [...l, e.label]);
      if (e.type === "error") setLog((l) => [...l, `⚠ ${e.message}`]);
      if (e.type === "wallet")
        setWallets((ws) => ws.map((w) => (w.id === e.wallet.id ? e.wallet : w)));
      if (e.type === "done") {
        setMint(e.mint);
        setLog((l) => [...l, "Done"]);
      }
    });
    setRunning(false);
  }

  const bought = wallets.filter((w) => w.tokens);
  const heldTotal = bought.reduce((a, w) => a + (w.tokens ?? 0), 0);

  return (
    <>
      <header>
        <h1>solbund</h1>
        <span style={{ display: "flex", gap: 16 }}>
          <a href="/launchlab" style={{ color: "var(--accent)" }}>LaunchLab (devnet) →</a>
          <a href="/analyze" style={{ color: "var(--accent)" }}>Analyze a mint →</a>
        </span>
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <select
            value={mode}
            disabled={running}
            onChange={(e) => changeMode(e.target.value as Mode)}
            style={{ background: "var(--panel)", color: "var(--text)", border: "1px solid var(--line)", borderRadius: 8, padding: "4px 8px" }}
          >
            <option value="mock">Mock (no chain)</option>
            <option value="devnet">Devnet (real test txs)</option>
            <option value="jito-testnet">Jito bundle (testnet)</option>
          </select>
          <span className="badge">
            {mode === "mock" ? `${NETWORK} · simulated` : mode === "devnet" ? "live on devnet" : "live on testnet · Jito"}
          </span>
        </div>
      </header>
      <main>
        <section className="panel">
          <h2>1 · Token</h2>
          <div className="row">
            <label>Name
              <input value={token.name} onChange={(e) => setToken({ ...token, name: e.target.value })} />
            </label>
            <label>Symbol
              <input value={token.symbol} onChange={(e) => setToken({ ...token, symbol: e.target.value.toUpperCase() })} />
            </label>
          </div>
          <label>Description
            <textarea rows={3} value={token.description} onChange={(e) => setToken({ ...token, description: e.target.value })} />
          </label>
          <label>Total supply
            <input type="number" value={token.supply} onChange={(e) => setToken({ ...token, supply: Number(e.target.value) })} />
          </label>
          <label>Creator-side buy cap (% of supply, max 20)
            <input
              type="number"
              min={0}
              max={20}
              value={token.buyCapPct}
              onChange={(e) => setToken({ ...token, buyCapPct: Math.max(0, Math.min(20, Number(e.target.value))) })}
            />
          </label>
          <p className="note">
            The most the bundle wallets may buy at launch. It is shown on the public coin page, which
            lists the creator and launch bundle wallets and what share of supply they hold.
          </p>
          <label>Coin image (cropped to a 512 px square)
            <input type="file" accept="image/*" onChange={(e) => onLogo(e.target.files?.[0])} />
          </label>
          {logo && <img src={logo} alt="Coin preview" width={64} height={64} style={{ borderRadius: 8, marginBottom: 10 }} />}
          <label>Access code (only if the server requires one)
            <input type="password" value={accessCode} onChange={(e) => setAccessCode(e.target.value)} />
          </label>
          <button className="secondary" onClick={saveMetadata} disabled={!logo || !token.name || !token.symbol}>
            Save metadata
          </button>
          {metaMsg && <p className="note">{metaMsg}</p>}
          {metaUri && (
            <p className="note">
              Metadata URI: <code style={{ wordBreak: "break-all" }}>{metaUri}</code>
            </p>
          )}
        </section>

        <section className="panel">
          <h2>2 · Wallets</h2>
          <div className="row">
            <label>Number of wallets
              <input type="number" min={1} max={20} value={walletCount} onChange={(e) => setWalletCount(Math.max(1, Math.min(20, Number(e.target.value))))} />
            </label>
            <label>SOL per wallet
              <input type="number" step={0.1} min={0} value={solEach} onChange={(e) => setSolEach(Number(e.target.value))} />
            </label>
          </div>
          <div className="stats">
            <div className="stat"><b>{walletCount}</b><span>wallets</span></div>
            <div className="stat"><b>{totalSol.toFixed(2)}</b><span>total test SOL</span></div>
            <div className="stat"><b>{(walletCount * 0.000005).toFixed(6)}</b><span>est. fees (SOL)</span></div>
          </div>
          <button className="secondary" onClick={generate} disabled={running}>Generate wallets</button>
          {mode !== "mock" && wallets.length > 0 && (
            <button className="secondary" style={{ marginLeft: 8 }} onClick={downloadKeys}>
              Export keys
            </button>
          )}
          <p className="note">
            {mode === "mock"
              ? "Mock wallets only. Nothing is signed or sent."
              : "Throwaway keypairs are held in this tab only and are lost on refresh. Devnet SOL has no value."}
          </p>
          {mode !== "mock" && wallets.length > 0 && (
            <p className="note">
              The public faucet API is closed, so fund the <b>creator</b> wallet by hand:{" "}
              <code style={{ wordBreak: "break-all" }}>{wallets[0].address}</code> needs about{" "}
              <b>{(Math.ceil(((walletCount - 1) * (solEach + 0.01) + 0.05) * 100) / 100).toFixed(2)} devnet SOL</b>{" "}
              from{" "}
              <a href="https://faucet.solana.com" target="_blank" rel="noreferrer" style={{ color: "var(--accent)" }}>
                faucet.solana.com
              </a>
              . The tool sends the rest to the other wallets. Don't refresh the page, or these keys are lost.
            </p>
          )}
        </section>

        <section className="panel wide">
          <h2>3 · Run</h2>
          {mode !== "mock" && (
            <label style={{ display: "flex", gap: 8, alignItems: "center", color: "var(--text)" }}>
              <input
                type="checkbox"
                style={{ width: "auto", margin: 0 }}
                checked={ack}
                onChange={(e) => setAck(e.target.checked)}
              />
              I understand the creator and bundle wallets are disclosed on this token's public coin page.
            </label>
          )}
          <button onClick={launch} disabled={running || !wallets.length || (mode !== "mock" && !ack)}>
            {running ? "Running…" : mode === "mock" ? "Launch (simulated)" : mode === "devnet" ? "Launch on devnet" : "Launch Jito bundle (testnet)"}
          </button>
          {log.length > 0 && (
            <ol className="log" style={{ marginTop: 12 }}>
              {log.map((l, i) => <li key={i}>{l}</li>)}
            </ol>
          )}
          {mint && (
            <p className="note">
              {mode === "mock" ? "Mock mint" : "Mint"}: <code style={{ wordBreak: "break-all" }}>{mint}</code>
              {mode !== "mock" && (
                <>
                  {" · "}
                  <a href={`https://explorer.solana.com/address/${mint}?cluster=${mode === "devnet" ? "devnet" : "testnet"}`} target="_blank" rel="noreferrer" style={{ color: "var(--accent)" }}>
                    view on Explorer
                  </a>
                  {" · "}
                  <a href={`/coin?mint=${mint}&cluster=${mode === "devnet" ? "devnet" : "testnet"}`} style={{ color: "var(--accent)" }}>
                    coin page
                  </a>
                </>
              )}
            </p>
          )}
          {wallets.length > 0 && (
            <table style={{ marginTop: 12 }}>
              <thead>
                <tr><th>Wallet</th><th>Role</th><th>SOL</th><th>Status</th><th>Slot</th></tr>
              </thead>
              <tbody>
                {wallets.map((w) => (
                  <tr key={w.id}>
                    <td><code>{short(w.address)}</code></td>
                    <td><span className={`tag ${w.role}`}>{w.role}</span></td>
                    <td>{w.solAllocation}</td>
                    <td className={`st-${w.status}`}>{w.status}</td>
                    <td>{w.slot ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className="panel wide">
          <h2>4 · Holders</h2>
          {bought.length === 0 ? (
            <p className="note">Run a launch to see the distribution. Creator and bundle wallets are always labelled.</p>
          ) : (
            <table>
              <thead><tr><th>Wallet</th><th>Role</th><th>Tokens</th><th>% of supply</th><th /></tr></thead>
              <tbody>
                {bought.map((w) => {
                  const pct = ((w.tokens ?? 0) / token.supply) * 100;
                  return (
                    <tr key={w.id}>
                      <td><code>{short(w.address)}</code></td>
                      <td><span className={`tag ${w.role}`}>{w.role}</span></td>
                      <td>{(w.tokens ?? 0).toLocaleString()}</td>
                      <td>{pct.toFixed(2)}%</td>
                      <td style={{ width: "30%" }}><div className="bar"><div style={{ width: `${Math.min(100, pct * 5)}%` }} /></div></td>
                    </tr>
                  );
                })}
                <tr>
                  <td colSpan={3}><b>Held by tool wallets</b></td>
                  <td colSpan={2}><b>{((heldTotal / token.supply) * 100).toFixed(2)}%</b></td>
                </tr>
              </tbody>
            </table>
          )}
        </section>
      </main>
    </>
  );
}
