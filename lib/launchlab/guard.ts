// @ts-nocheck
// Ported from sshrader/gamepad src/guard.js. Checks every built launch transaction before
// the wallet is asked to approve it. It refuses anything beyond: create this one coin on this
// platform, and spend at most the first buy from this wallet.
// (Type checking is off for this file because it was ported untouched and could not be
// compiled when it was added.)
import { ComputeBudgetProgram, PublicKey, SystemProgram } from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  NATIVE_MINT,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";

export const MAX_BATCH = 1;

export async function checkLaunchTx(conn, tx, { user, mint, program, platform, lamports, first }) {
  const msg = tx.message;
  const tables = [];
  for (const l of msg.addressTableLookups || []) {
    const t = (await conn.getAddressLookupTable(l.accountKey)).value;
    if (!t) throw new Error("Could not read a lookup table used by the launch.");
    tables.push(t);
  }
  inspect(msg, msg.getAccountKeys({ addressLookupTableAccounts: tables }), { user, mint, program, platform, lamports, first });
}

export function inspect(msg, keys, { user, mint, program, platform, lamports, first }) {
  const refuse = (why) => {
    throw new Error("Refusing to sign: " + why);
  };
  const signers = msg.staticAccountKeys.slice(0, msg.header.numRequiredSignatures);
  if (!signers[0].equals(user)) refuse("your wallet is not the fee payer.");
  if (signers.some((k) => !k.equals(user) && !k.equals(mint))) refuse("an unexpected extra signer.");
  const wsol = getAssociatedTokenAddressSync(NATIVE_MINT, user);
  let launches = 0,
    spent = 0n;
  for (const ix of msg.compiledInstructions) {
    const id = keys.get(ix.programIdIndex),
      accts = ix.accountKeyIndexes.map((i) => keys.get(i)),
      data = Uint8Array.from(ix.data);
    if (id.equals(ComputeBudgetProgram.programId) || id.equals(ASSOCIATED_TOKEN_PROGRAM_ID)) continue;
    if (id.equals(SystemProgram.programId)) {
      // Only a plain transfer (instruction 2) from this wallet into its own wrapped SOL account.
      const view = new DataView(data.buffer);
      if (data.length !== 12 || view.getUint32(0, true) !== 2 || !accts[0].equals(user) || !accts[1].equals(wsol))
        refuse("an unexpected SOL transfer.");
      spent += view.getBigUint64(4, true);
    } else if (id.equals(TOKEN_PROGRAM_ID) || id.equals(TOKEN_2022_PROGRAM_ID)) {
      if (data[0] !== 17) refuse("an unexpected token instruction."); // 17 = SyncNative
    } else if (id.equals(program)) {
      if (!accts.some((k) => k.equals(platform))) refuse("the launch does not use this platform.");
      if (!accts.some((k) => k.equals(mint))) refuse("the launch is for a different coin.");
      launches++;
    } else refuse("an unknown program (" + new PublicKey(id).toBase58() + ").");
  }
  if (spent > BigInt(lamports.toString())) refuse("it moves more SOL than your first buy.");
  if (first && !launches) refuse("there is no launch instruction.");
}

// ---- Buys from a bundle wallet --------------------------------------------------------------
// A buy is built differently from a launch (the SDK may open a temporary wrapped-SOL account, close it
// again, and so on), so it gets its own check. A buy transaction may only:
//   - have the bundle wallet as fee payer and first signer,
//   - call the compute-budget, system, token, associated-token programs and this LaunchLab program,
//   - move SOL out of the wallet up to the buy amount plus a small allowance for account rent,
//   - close temporary token accounts back to the wallet itself,
//   - and its LaunchLab instruction must name this platform and this coin.
const RENT_ALLOWANCE = 3_000_000n; // lamports (0.003 SOL) for a wrapped-SOL account's rent

export async function checkBuyTx(conn, tx, { wallet, mint, program, platform, lamports }) {
  const msg = tx.message;
  const tables = [];
  for (const l of msg.addressTableLookups || []) {
    const t = (await conn.getAddressLookupTable(l.accountKey)).value;
    if (!t) throw new Error("Could not read a lookup table used by a buy.");
    tables.push(t);
  }
  inspectBuy(msg, msg.getAccountKeys({ addressLookupTableAccounts: tables }), { wallet, mint, program, platform, lamports });
}

export function inspectBuy(msg, keys, { wallet, mint, program, platform, lamports }) {
  const refuse = (why) => {
    throw new Error("Refusing to sign a buy: " + why);
  };
  const signers = msg.staticAccountKeys.slice(0, msg.header.numRequiredSignatures);
  if (!signers[0].equals(wallet)) refuse("the bundle wallet is not the fee payer.");
  let buys = 0,
    spent = 0n;
  for (const ix of msg.compiledInstructions) {
    const id = keys.get(ix.programIdIndex),
      accts = ix.accountKeyIndexes.map((i) => keys.get(i)),
      data = Uint8Array.from(ix.data);
    if (id.equals(ComputeBudgetProgram.programId) || id.equals(ASSOCIATED_TOKEN_PROGRAM_ID)) continue;
    if (id.equals(SystemProgram.programId)) {
      const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
      const kind = view.getUint32(0, true);
      if (!accts[0] || !accts[0].equals(wallet)) refuse("SOL would move from somewhere other than the wallet.");
      if (kind === 2 || kind === 0) spent += view.getBigUint64(4, true); // transfer, createAccount
      else if (kind === 3) {
        // createAccountWithSeed: base(32) + seed(u64 length + bytes) + lamports
        const seedLen = Number(view.getBigUint64(36, true));
        spent += view.getBigUint64(44 + seedLen, true);
      } else refuse("an unexpected system instruction.");
    } else if (id.equals(TOKEN_PROGRAM_ID) || id.equals(TOKEN_2022_PROGRAM_ID)) {
      // 1 InitializeAccount, 9 CloseAccount, 17 SyncNative, 18 InitializeAccount3
      if (![1, 9, 17, 18].includes(data[0])) refuse("an unexpected token instruction.");
      if (data[0] === 9 && !(accts[1] && accts[1].equals(wallet))) refuse("a token account would be closed to another address.");
    } else if (id.equals(program)) {
      if (!accts.some((k) => k.equals(platform))) refuse("the buy does not use this platform.");
      if (!accts.some((k) => k.equals(mint))) refuse("the buy is for a different coin.");
      buys++;
    } else refuse("an unknown program (" + new PublicKey(id).toBase58() + ").");
  }
  if (spent > BigInt(lamports.toString()) + RENT_ALLOWANCE) refuse("it moves more SOL than the buy amount.");
  if (!buys) refuse("there is no buy instruction.");
}
