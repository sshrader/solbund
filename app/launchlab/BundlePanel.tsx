"use client";

import { useEffect, useState } from "react";
import { Keypair } from "@solana/web3.js";
import bs58 from "bs58";
import { CL, LL_CLUSTER, makeConn } from "@/lib/cluster";

// Throwaway "bundle" wallets for a coin launched from the main wallet on devnet. They are funded
// from the main wallet, can buy from the curve, and can sell or send everything back. Keys stay in
// this browser tab (sessionStorage) and can be exported. These wallets are the creator's own: the
// public coin page lists them as launch bundle wallets.

const STORE = "solbund:ll-wallets";
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
type Row = { address: string; sol: number; raw: string; decimals: number };

export default function BundlePanel({ provider, user, mint: launched, accessCode = "", locked = false, bare = false, kps: kpsIn, setKps: setKpsIn }: { provider: any; user: string; mint: string; accessCode?: string; locked?: boolean; bare?: boolean; kps?: Keypair[]; setKps?: (k: Keypair[]) => void }) {
  const [mintIn, setMintIn] = useState("");
  const [count, setCount] = useState(3);
  const [solEach, setSolEach] = useState(0.05);
  // The boxes hold what you type; limits are applied to the numbers, and the text is tidied when you leave the box.
  const [countText, setCountText] = useState("3");
  const [solText, setSolText] = useState("0.05");
  const clampCount = (n: number) => Math.max(1, Math.min(CL.maxWallets, Math.floor(n) || 1));
  const clampSol = (n: number, c = count) => Math.max(0.03, Math.min(CL.maxBundleSol / c, n || 0.03));
  const [exported, setExported] = useState(false);
  const mainnet = LL_CLUSTER === "mainnet";
  // The wallets can be owned by the page (so the Launch section can use them) or by this panel.
  const [ownKps, setOwnKps] = useState<Keypair[]>([]);
  const kps = kpsIn ?? ownKps;
  const setKps = setKpsIn ?? setOwnKps;
  const [rows, setRows] = useState<Row[]>([]);
  const [log, setLog] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [auto, setAuto] = useState(false);

  const mint = (mintIn || launched).trim();
  const conn = () => makeConn(accessCode);
  const lib = () => import("@/lib/launchlab/bundle");
  const note = (m: string) => setLog((l) => [...l.slice(-40), m]);

  useEffect(() => {
    // On mainnet keys live in memory only (never written to browser storage).
    if (!CL.persistKeys) return;
    try {
      const saved = sessionStorage.getItem(STORE);
      if (saved) setKps((JSON.parse(saved) as number[][]).map((a) => Keypair.fromSecretKey(Uint8Array.from(a))));
    } catch {
      /* ignore */
    }
  }, []);

  function generate() {
    const ks = Array.from({ length: count }, () => Keypair.generate());
    setKps(ks);
    setRows([]);
    setExported(false);
    if (!CL.persistKeys) return;
    try {
      sessionStorage.setItem(STORE, JSON.stringify(ks.map((k) => Array.from(k.secretKey))));
    } catch {
      /* storage unavailable */
    }
  }

  // Mainnet keys exist only in this tab: warn before the tab closes while they may hold funds.
  useEffect(() => {
    if (!mainnet || !kps.length) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [mainnet, kps.length]);

  function exportKeys() {
    const out = {
      note: "Throwaway " + CL.label + " wallets. Anyone holding these keys controls their funds. Do not commit or share this file.",
      exportedAt: new Date().toISOString(),
      mainWallet: user,
      wallets: kps.map((k, i) => ({
        id: `w${i}`,
        address: k.publicKey.toBase58(),
        secretKeyBase58: bs58.encode(k.secretKey),
        secretKeyArray: Array.from(k.secretKey),
      })),
    };
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(out, null, 2)], { type: "application/json" }));
    a.download = `solbund-wallets-launchlab-${LL_CLUSTER}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    setExported(true);
  }

  async function refresh() {
    if (!kps.length) return;
    try {
      setRows(await (await lib()).readBalances(conn(), kps, mint));
    } catch (e) {
      note("✗ Could not read balances: " + (e as Error).message);
    }
  }

  // Runs one action, logs it, and refreshes the balances afterwards.
  async function act(label: string, fn: () => Promise<unknown>) {
    if (locked) {
      note("✗ Enter the access code first.");
      return;
    }
    setBusy(true);
    note(label + "…");
    try {
      await fn();
      note("✓ " + label);
    } catch (e) {
      note("✗ " + label + ": " + (e as Error).message);
    }
    await refresh();
    setBusy(false);
  }

  const fund = () =>
    act("Fund wallets from your wallet (approve in Phantom)", async () => {
      if (mainnet && !window.confirm(`Send ${(solEach * kps.length).toFixed(3)} REAL SOL from your wallet to ${kps.length} bundle wallet(s)? These wallets are listed publicly on the coin page.`))
        throw new Error("Cancelled.");
      const b = await lib();
      await b.fundWallets(conn(), provider, user, kps.map((k) => ({ address: k.publicKey.toBase58(), sol: solEach })), note);
    });

  // All wallets buy at the same moment (in parallel) so their buys land within a slot or two of each other.
  const buyAll = (m: string = mint) =>
    act("Buy from the curve with each wallet", async () => {
      const b = await lib();
      // Stop once the creator side (main wallet plus these wallets) holds its share of the supply.
      if (mainnet) {
        const pct = await b.creatorSidePct(conn(), kps, m, user);
        if (pct >= CL.maxCreatorSidePct)
          throw new Error(`Creator-side wallets already hold ${pct.toFixed(2)}% of the supply (limit ${CL.maxCreatorSidePct}%).`);
        if (!window.confirm(`Buy with ${kps.length} wallet(s), about ${(Math.max(0.01, solEach - 0.02) * kps.length).toFixed(3)} REAL SOL in total?`))
          throw new Error("Cancelled.");
      }
      const results = await Promise.allSettled(
        kps.map((kp) => b.buy(conn(), kp, m, Math.max(0.01, solEach - 0.02), user))
      );
      results.forEach((r, i) =>
        note(r.status === "fulfilled" ? `  ✓ wallet ${i + 1} bought` : `  ✗ wallet ${i + 1}: ${(r.reason as Error).message}`)
      );
    });

  // Optional: buy automatically as soon as a launch on this page finishes.
  useEffect(() => {
    if (!mainnet && auto && launched && kps.length && !busy) void buyAll(launched);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [launched]);

  const sellOne = (i: number, pct: number) =>
    act(`Sell ${pct}% from wallet ${i + 1}`, async () => {
      const raw = BigInt(rows[i]?.raw ?? "0");
      if (raw === 0n) throw new Error("This wallet holds no tokens.");
      await (await lib()).sell(conn(), kps[i], mint, (raw * BigInt(pct)) / 100n, user);
    });

  const sendTok = (i: number) =>
    act(`Send tokens from wallet ${i + 1} to your wallet`, async () => {
      await (await lib()).sendTokens(conn(), kps[i], mint, user);
    });

  const retSol = (i: number) =>
    act(`Return SOL from wallet ${i + 1} to your wallet`, async () => {
      await (await lib()).returnSol(conn(), kps[i], user, mint);
    });

  // Sell everything on the curve, then return all SOL, for every wallet.
  const sweep = (mode: "sell" | "tokens") =>
    act(mode === "sell" ? "Sell all and return all SOL" : "Send all tokens and SOL to your wallet", async () => {
      const b = await lib();
      const fresh = await b.readBalances(conn(), kps, mint);
      for (const [i, kp] of kps.entries()) {
        try {
          const raw = BigInt(fresh[i].raw);
          if (raw > 0n) {
            if (mode === "sell") await b.sell(conn(), kp, mint, raw, user);
            else await b.sendTokens(conn(), kp, mint, user);
          }
          await b.returnSol(conn(), kp, user, mint);
          note(`  ✓ wallet ${i + 1} done`);
        } catch (e) {
          note(`  ✗ wallet ${i + 1}: ${(e as Error).message}`);
        }
      }
    });

  const btn = { disabled: locked || busy || !kps.length || !mint || !provider };
  // Funding only moves SOL, so it works before the coin exists.
  const fundBtn = { disabled: locked || busy || !kps.length || !provider || (mainnet && !exported) };

  return (
    <section className={bare ? "bp" : "panel wide"}>
      <h2>{bare ? "" : "4 · "}Bundle wallets (your own, disclosed on the coin page){mainnet ? " · MAINNET" : ""}</h2>
      <div className="row">
        <label>Coin mint (defaults to the coin you just launched; not needed to fund)
          <input value={mintIn} onChange={(e) => setMintIn(e.target.value)} placeholder={launched || "mint address"} />
        </label>
        <div className="row">
          <label>Wallets (1 to {CL.maxWallets})
            <input
              type="text"
              inputMode="numeric"
              value={countText}
              onChange={(e) => {
                setCountText(e.target.value);
                const n = Number(e.target.value);
                if (e.target.value.trim() && Number.isFinite(n)) {
                  const c = clampCount(n);
                  setCount(c);
                  setSolEach((v) => Math.min(v, clampSol(v, c)));
                }
              }}
              onBlur={() => {
                const c = clampCount(Number(countText));
                setCount(c);
                setCountText(String(c));
                const v = clampSol(solEach, c);
                setSolEach(v);
                setSolText(String(+v.toFixed(4)));
              }}
            />
          </label>
          <label>SOL each (max {CL.maxBundleSol} total)
            <input
              type="text"
              inputMode="decimal"
              value={solText}
              onChange={(e) => {
                setSolText(e.target.value);
                const n = Number(e.target.value);
                if (e.target.value.trim() && Number.isFinite(n)) setSolEach(clampSol(n));
              }}
              onBlur={() => {
                const v = clampSol(Number(solText));
                setSolEach(v);
                setSolText(String(+v.toFixed(4)));
              }}
            />
          </label>
        </div>
      </div>
      {locked && <p className="note" style={{ color: "var(--warn)" }}>Locked: enter the access code above to fund, buy, sell or send. You can still generate and export wallets.</p>}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "8px 0" }}>
        <button className="secondary" onClick={generate} disabled={busy}>Generate wallets</button>
        <button className="secondary" onClick={exportKeys} disabled={!kps.length}>Export keys</button>
        <button className="secondary" onClick={fund} {...fundBtn}>Fund from my wallet</button>
        <button className="secondary" onClick={() => buyAll()} {...btn}>Buy with each wallet</button>
        <button className="secondary" onClick={refresh} disabled={busy || !kps.length}>Refresh balances</button>
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
        <button onClick={() => sweep("sell")} {...btn}>Sell all and send SOL home</button>
        <button className="secondary" onClick={() => sweep("tokens")} {...btn}>Send all tokens and SOL home</button>
      </div>
      {mainnet ? (
        <p className="note">
          Mainnet: keys are kept in this tab only. Export them first (funding stays locked until you do), and do not close the
          tab while the wallets hold funds. Buys are manual, and stop once creator-side wallets hold {CL.maxCreatorSidePct}% of the supply.
        </p>
      ) : (
        <label style={{ display: "flex", gap: 8, alignItems: "center", color: "var(--text)" }}>
          <input type="checkbox" style={{ width: "auto", margin: 0 }} checked={auto} onChange={(e) => setAuto(e.target.checked)} />
          Buy with all wallets automatically as soon as my launch finishes (fund them first)
        </label>
      )}
      <p className="note">
        "Home" is the wallet you connected ({user ? short(user) : "not connected"}). Selling uses the bonding curve, so the
        price moves. All of this is public on the coin page.
      </p>

      {kps.length > 0 && (
        <table style={{ marginTop: 8 }}>
          <thead>
            <tr><th>Wallet</th><th>SOL</th><th>Tokens</th><th>Actions</th></tr>
          </thead>
          <tbody>
            {kps.map((k, i) => {
              const r = rows[i];
              const tokens = r ? Number(r.raw) / 10 ** r.decimals : 0;
              return (
                <tr key={k.publicKey.toBase58()}>
                  <td><code>{short(k.publicKey.toBase58())}</code></td>
                  <td>{r ? (r.sol / 1e9).toFixed(4) : "—"}</td>
                  <td>{r ? tokens.toLocaleString() : "—"}</td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <button className="secondary" disabled={locked || busy || !r || tokens === 0} onClick={() => sellOne(i, 50)}>Sell 50%</button>{" "}
                    <button className="secondary" disabled={locked || busy || !r || tokens === 0} onClick={() => sellOne(i, 100)}>Sell all</button>{" "}
                    <button className="secondary" disabled={locked || busy || !r || tokens === 0} onClick={() => sendTok(i)}>Send tokens home</button>{" "}
                    <button className="secondary" disabled={locked || busy || !r} onClick={() => retSol(i)}>Return SOL</button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {log.length > 0 && (
        <ol className="log" style={{ marginTop: 12, listStyle: "none", paddingLeft: 0 }}>
          {log.map((l, i) => <li key={i}>{l}</li>)}
        </ol>
      )}
    </section>
  );
}
