// @ts-nocheck
// Ported from sshrader/gamepad src/common.js (sending and approval timing only).
// Transactions are good for about 30 seconds, public RPCs rate-limit sends, and wallets can be slow
// to approve, so this re-asks for a fresh blockhash if approval was late and sends at a gentle pace.

export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export function message(e) {
  if (e && e.code === 4001) return "You declined the request.";
  let m = (e && e.message) || String(e);
  const logs = e && e.logs;
  if (Array.isArray(logs) && logs.length) m += " Logs: " + logs.slice(-3).join(" | ");
  return m;
}

// Runs one named step. fn(done) calls done('ok', detail, href) itself; a throw marks the step as failed.
export async function phase(step, label, fn) {
  const done = step(label);
  try {
    return await fn(done);
  } catch (e) {
    done("err", message(e));
    throw e;
  }
}

export const explorerTx = (sig) => "https://explorer.solana.com/tx/" + sig + "?cluster=devnet";

const isRateLimit = (e) => /\b429\b|too many requests/i.test(String((e && e.message) || e));
export const SEND_GAP = 1200;
let turn = Promise.resolve();
function spacedSend(conn, raw, opts) {
  const mine = turn;
  turn = mine.then(() => wait(SEND_GAP));
  return mine.then(() => conn.sendRawTransaction(raw, opts));
}

// Waits for a transaction by polling, re-sending the same signed bytes now and then (it can only land once).
export async function sendAndPoll(conn, raw, lastValidBlockHeight) {
  let sig = null,
    stale = 0,
    refused = 0;
  while (!sig) {
    try {
      sig = await spacedSend(conn, raw, { skipPreflight: stale >= 4, preflightCommitment: "processed" });
    } catch (e) {
      if (isRateLimit(e)) {
        if (++refused > 4)
          throw new Error("The RPC server refused to send it (too many requests), so nothing was sent. Wait a minute and try again.");
        await wait(2000 * refused);
      } else if (/blockhash not found/i.test(String((e && e.message) || e)) && ++stale < 6) await wait(1200);
      else throw e;
    }
  }
  for (let i = 0; i < 80; i++) {
    let st = null;
    try {
      st = (await conn.getSignatureStatuses([sig])).value[0];
    } catch (e) {
      /* ask again */
    }
    if (st && st.err)
      throw Object.assign(new Error("Transaction failed: " + JSON.stringify(st.err)), { signature: sig, failed: true });
    if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) return sig;
    if (i > 0 && i % 4 === 0) {
      try {
        await spacedSend(conn, raw, { skipPreflight: true, maxRetries: 0 });
      } catch (e) {
        /* the first send may have landed */
      }
      let height = 0;
      try {
        height = await conn.getBlockHeight("confirmed");
      } catch (e) {
        /* ask again */
      }
      if (height > lastValidBlockHeight) {
        const last = (await conn.getSignatureStatuses([sig], { searchTransactionHistory: true })).value[0];
        if (last && !last.err) return sig;
        throw Object.assign(
          new Error("The transaction expired before it was confirmed, so nothing happened. Try again and approve it promptly."),
          { signature: sig, failed: true, expired: true, stale }
        );
      }
    }
    await wait(1200);
  }
  throw Object.assign(
    new Error("Still waiting after about 90 seconds. Check the signature on Solana Explorer before launching this coin again."),
    { signature: sig }
  );
}

const SPARE_BLOCKS = 15; // blocks left over for sending
export async function signInTime(conn, sign, note) {
  for (let n = 1; ; n++) {
    const latest = await conn.getLatestBlockhash("confirmed"),
      asked = Date.now();
    const signed = await sign(latest.blockhash);
    const seconds = Math.round((Date.now() - asked) / 1000);
    let height = 0;
    try {
      height = await conn.getBlockHeight("confirmed");
    } catch (e) {
      /* send and see */
    }
    if (height <= latest.lastValidBlockHeight - SPARE_BLOCKS) return { signed, latest, seconds };
    if (n >= 3)
      throw new Error(
        "Approval took " + seconds + " s, longer than the network allows (about 30 s), so nothing was sent. Try again and approve as soon as the button is ready."
      );
    note("That approval took " + seconds + " s, which is too late, so nothing was sent. Approve the new request in your wallet");
  }
}
