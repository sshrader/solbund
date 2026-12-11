"use client";

import { useState } from "react";
import { Keypair } from "@solana/web3.js";
import bs58 from "bs58";
import { CL, LL_CLUSTER, explorerAddr, gmgnUrl, makeConn } from "@/lib/cluster";

// Launch a coin from the Bundler page: your wallet is the creator (and makes the first buy), and the bundle
// wallets below buy too. Two modes:
//   "then"  - launch first, then every bundle wallet buys right after (a few slots later). Works anywhere.
//   "jito"  - the launch and all the buys go out as ONE Jito bundle, in the same slot (mainnet only).
// Either way the creator and every wallet funded from it are listed on the coin's public page.

type Step = { id: number; label: string; status: "run" | "ok" | "warn" | "err"; detail?: string; href?: string };
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

export default function BundlerLaunch({
  provider, user, kps, accessCode, locked, onLaunched,
}: { provider: any; user: string; kps: Keypair[]; accessCode: string; locked: boolean; onLaunched: (mint: string) => void }) {
  const mainnet = LL_CLUSTER === "mainnet";
  const [name, setName] = useState("Test Coin");
  const [symbol, setSymbol] = useState("TEST");
  const [description, setDescription] = useState("");
  const [website, setWebsite] = useState("");
  const [twitter, setTwitter] = useState("");
  const [logo, setLogo] = useState<string | null>(null);
  const [devBuy, setDevBuy] = useState(mainnet ? 0.05 : 0.1);
  const [buyEach, setBuyEach] = useState(mainnet ? 0.05 : 0.1);
  const [mode, setMode] = useState<"then" | "jito">("then");
  const [mintSecret, setMintSecret] = useState("");
  const [ack, setAck] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [steps, setSteps] = useState<Step[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [mint, setMint] = useState("");
  const [openGmgn, setOpenGmgn] = useState(false);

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

  const n = kps.length;
  const total = devBuy + buyEach * n;
  const capErr =
    devBuy > CL.maxFirstBuySol ? `Your first buy is capped at ${CL.maxFirstBuySol} SOL.`
    : n > CL.maxWallets ? `At most ${CL.maxWallets} bundle wallets.`
    : buyEach * n > CL.maxBundleSol + 1e-9 ? `Bundle wallets are capped at ${CL.maxBundleSol} SOL in total.`
    : mode === "jito" && total > CL.maxAtomicSol + 1e-9 ? `A same-slot launch is capped at ${CL.maxAtomicSol} SOL in total (this one is ${total.toFixed(3)}).`
    : "";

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

  async function run() {
    // Open the GMGN tab now (a tab opened after the awaits would be blocked as a popup).
    let tab: Window | null = null;
    if (mainnet && openGmgn) {
      tab = window.open("about:blank", "_blank");
      if (tab) tab.opener = null;
    }
    setBusy(true);
    setError("");
    setSteps([]);
    let c = 0;
    const step = (label: string) => {
      const id = ++c;
      setSteps((s) => [...s, { id, label, status: "run" }]);
      return (status: Step["status"], detail?: string, href?: string) =>
        setSteps((s) => s.map((x) => (x.id === id ? { ...x, status, detail, href } : x)));
    };
    try {
      if (capErr) throw new Error(capErr);
      const conn = makeConn(accessCode);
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

      let launchedMint = "";
      if (mode === "jito") {
        const { launchBundled } = await import("@/lib/launchlab/jitoLaunch");
        const out = await launchBundled(
          { conn, wallet: provider, user, kps, name, symbol, uri: md.uri, devBuySol: devBuy, buyEachSol: buyEach, mintKey, accessCode },
          step
        );
        launchedMint = out.mint;
      } else {
        const bundle = await import("@/lib/launchlab/bundle");
        // Check the bundle wallets can pay before anything is launched.
        const bal = await bundle.readBalances(conn, kps, "");
        bal.forEach((b: any, i: number) => {
          if (b.sol / 1e9 < buyEach + 0.01) throw new Error(`Bundle wallet ${i + 1} has ${(b.sol / 1e9).toFixed(4)} SOL and needs about ${(buyEach + 0.01).toFixed(3)}. Fund the wallets first.`);
        });
        const { launchCoin } = await import("@/lib/launchlab/launch");
        const out = await launchCoin({ conn, wallet: provider, user, name, symbol, uri: md.uri, buySol: devBuy, mintKey }, step);
        if (!out.signature) throw new Error(out.error || "The launch did not go through.");
        launchedMint = out.mint;
        if (n) {
          const done = step(`Buy with ${n} bundle wallet(s)`);
          const results = await Promise.allSettled(kps.map((kp) => bundle.buy(conn, kp, out.mint, buyEach, user)));
          const bad = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
          done(bad.length ? "warn" : "ok", bad.length ? `${results.length - bad.length} bought, ${bad.length} failed: ${(bad[0].reason as Error).message}` : "all bought");
        }
      }
      setMint(launchedMint);
      onLaunched(launchedMint);
      if (tab) tab.location.href = gmgnUrl(launchedMint);
    } catch (e) {
      tab?.close();
      setError((e as Error).message);
    }
    setBusy(false);
  }

  const confirmed = !mainnet || confirmText.trim() === symbol;
  const ready = !locked && !!provider && !!logo && !!name && !!symbol && n > 0 && ack && confirmed && !busy && !mintErr && !capErr;

  return (
    <div style={{ marginTop: 22 }}>
      <div className="lbl"><span>Launch from the bundler</span><span>{CL.label}</span></div>
      <p className="note" style={{ marginTop: 0 }}>
        Your connected wallet is the creator and makes the first buy. The bundle wallets below buy too. All of them are listed on
        the coin's public page{n ? "" : " (generate and fund the bundle wallets first)"}.
      </p>

      <div className="grid2">
        <div>
          <div className="lbl"><span>Name</span><span>{name.length}/32</span></div>
          <input value={name} maxLength={32} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <div className="lbl"><span>Symbol</span><span>{symbol.length}/10</span></div>
          <input value={symbol} maxLength={10} onChange={(e) => setSymbol(e.target.value.toUpperCase())} />
        </div>
      </div>
      <div className="grid2">
        <div>
          <div className="lbl"><span>Website</span></div>
          <input value={website} placeholder="https://example.com" onChange={(e) => setWebsite(e.target.value)} />
        </div>
        <div>
          <div className="lbl"><span>Post</span></div>
          <input value={twitter} placeholder="https://x.com/…" onChange={(e) => setTwitter(e.target.value)} />
        </div>
      </div>
      <div className="lbl"><span>Description</span></div>
      <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />

      <div className="lbl"><span>Image</span></div>
      <div style={{ display: "flex", gap: 14, alignItems: "center" }}>
        <label className="imgbox" style={{ margin: 0 }}>
          {logo ? <img src={logo} alt="Coin preview" /> : "+"}
          <input type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => onLogo(e.target.files?.[0])} />
        </label>
        <span className="note">{logo ? "Cropped to a 512 px square" : "No image selected"}</span>
      </div>

      <div className="grid2" style={{ gridTemplateColumns: "1fr 1fr" }}>
        <div>
          <div className="lbl"><span>Your first buy (SOL, max {CL.maxFirstBuySol})</span></div>
          <input type="text" inputMode="decimal" defaultValue={String(devBuy)} onChange={(e) => setDevBuy(Math.max(0, Number(e.target.value) || 0))} />
        </div>
        <div>
          <div className="lbl"><span>Each bundle wallet buys (SOL)</span><span>{n} wallet{n === 1 ? "" : "s"}</span></div>
          <input type="text" inputMode="decimal" defaultValue={String(buyEach)} onChange={(e) => setBuyEach(Math.max(0, Number(e.target.value) || 0))} />
        </div>
      </div>
      <p className="note">Total buying: {total.toFixed(3)} SOL. Fund each bundle wallet with at least {(buyEach + 0.01).toFixed(3)} SOL first (above).</p>

      <div className="lbl"><span>How the buys happen</span></div>
      <div style={{ display: "grid", gap: 8 }}>
        <label className="ack">
          <input type="radio" name="mode" checked={mode === "then"} onChange={() => setMode("then")} />
          <span><b>Launch, then buy right away.</b> The launch goes first, then every wallet buys a few slots later. Works on devnet and mainnet.</span>
        </label>
        <label className="ack" style={{ opacity: CL.jito ? 1 : 0.5 }}>
          <input type="radio" name="mode" disabled={!CL.jito} checked={mode === "jito"} onChange={() => setMode("jito")} />
          <span>
            <b>One Jito bundle (same slot).</b> The launch and all buys land together, all-or-nothing. Mainnet only
            {CL.jito ? `, capped at ${CL.maxAtomicSol} SOL in total, tip ${CL.tipLamports} lamports` : " (Jito has no devnet)"}. Untested: start tiny.
          </span>
        </label>
      </div>

      <details>
        <summary>Advanced</summary>
        <div className="lbl"><span>Custom mint keypair (vanity address)</span></div>
        <input type="password" value={mintSecret} onChange={(e) => setMintSecret(e.target.value)} placeholder="base58 secret key or [12,34,…]" />
        {mintKey && <p className="note">Launches at <code style={{ wordBreak: "break-all" }}>{mintKey.publicKey.toBase58()}</code></p>}
        {mintErr && <p className="note" style={{ color: "var(--warn)" }}>⚠ {mintErr}</p>}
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
          I understand my wallet ({user ? short(user) : "not connected"}) and every bundle wallet I fund are shown on this coin's public coin page as
          creator and launch bundle wallets, with their share of supply, and that buying in the first slots is visible on chain
          {mainnet ? ". This uses real money and I am responsible for following the laws and platform rules that apply to me" : ""}.
        </span>
      </label>
      {mainnet && (
        <>
          <div className="lbl"><span>Type the ticker ({symbol || "…"}) to confirm a real-money launch</span></div>
          <input value={confirmText} onChange={(e) => setConfirmText(e.target.value)} placeholder={symbol} />
        </>
      )}
      {capErr && <p className="note" style={{ color: "var(--warn)" }}>⚠ {capErr}</p>}
      {locked && <p className="note" style={{ color: "var(--warn)" }}>Locked: enter the access code above to launch.</p>}
      {!provider && <p className="note">Connect Phantom (top right) to launch.</p>}
      <button className="go" onClick={run} disabled={!ready}>
        {busy ? "Working…" : mode === "jito" ? `Launch + buy in one bundle · ${total.toFixed(2)} SOL` : `Launch, then buy · ${total.toFixed(2)} SOL`}
      </button>
      {error && <p className="note" style={{ color: "var(--warn)" }}>⚠ {error}</p>}

      {steps.length > 0 && (
        <ol className="log" style={{ marginTop: 12 }}>
          {steps.map((s) => (
            <li key={s.id}>
              {s.status === "ok" ? "✓" : s.status === "err" ? "✗" : s.status === "warn" ? "⚠" : "…"} {s.label}
              {s.detail ? ` — ${s.detail}` : ""}
              {s.href && <> <a href={s.href} target="_blank" rel="noreferrer">link</a></>}
            </li>
          ))}
        </ol>
      )}
      {mint && (
        <p className="note">
          Mint <code style={{ wordBreak: "break-all" }}>{mint}</code> ·{" "}
          <a href={`/coin?mint=${mint}&cluster=${mainnet ? "mainnet" : "devnet"}`}>coin page</a> ·{" "}
          <a href={explorerAddr(mint)} target="_blank" rel="noreferrer">Explorer</a>
          {mainnet && <> · <a href={gmgnUrl(mint)} target="_blank" rel="noreferrer">Open on GMGN</a></>}
        </p>
      )}
    </div>
  );
}
