import { createPublicClient, encodeFunctionData, encodePacked, http, keccak256, parseAbi, type Hex } from "viem";
import { TxPending } from "@/lib/chain-marks";
import type { DeskParts } from "@/lib/invite-cut";
import { rejected, grantCalls, type SignedCall } from "@/lib/one-sign";
import { sayTradeStep } from "@/lib/trade-step";
import { parseFeeLock, type FeeLockRow } from "@/lib/open-fee-lock";
import { ensureProvider, armChain, remoteWallet, switchDeskChain } from "@/lib/wallet";

/** Old desk contract. Kept only so a wallet can cancel its leftover approval. Nobody deploys it again. */
export const DESK_LOCK = "0xC5A63E4c37c23F97558673731196abC30FBFa659" as Hex;

const erc20 = parseAbi([
  "function allowance(address,address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
  "function transfer(address,uint256) returns (bool)",
]);

const feeOnceAbi = parseAbi([
  "function paid(bytes32) view returns (bool)",
  "function pay(bytes32 id, address token, address referrer, uint256 reward, address desk, uint256 deskAmt) payable",
]);

export const FEE_ONCE: Record<56 | 196, Hex> = {
  56: "0x6E7B7145c10AA01C63918F201Fb4d73f8aeCfF9a",
  196: "0x5a76855251Fa311001319D5f59D7dA9A4c6e87c5",
};

const ZERO = "0x0000000000000000000000000000000000000000" as Hex;

const RPC: Record<number, string[]> = {
  56: ["https://bsc-dataseed.binance.org", "https://bsc.publicnode.com"],
  196: ["https://rpc.xlayer.tech", "https://xlayerrpc.okx.com"],
};

function pub(chainId: number) {
  return createPublicClient({ transport: http(RPC[chainId][0], { timeout: 12_000 }) });
}

async function sendTx(from: string, chainId: 56 | 196, to: Hex, data: Hex, value = 0n): Promise<Hex> {
  const eth = await ensureProvider();
  if (remoteWallet()) await armChain(chainId);
  else await switchDeskChain(chainId);
  const tx: { from: string; to: Hex; data: Hex; chainId: Hex; value?: Hex } = {
    from,
    to,
    data,
    chainId: chainId === 56 ? "0x38" : "0xc4",
  };
  if (value > 0n) tx.value = `0x${value.toString(16)}`;
  return (await eth.request({ method: "eth_sendTransaction", params: [tx] })) as Hex;
}

async function mined(chainId: number, hash: Hex): Promise<void> {
  for (let i = 0; i < 40; i++) {
    for (const url of RPC[chainId]) {
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getTransactionReceipt", params: [hash] }),
        });
        const json = (await res.json()) as { result?: { status?: string } | null };
        const status = json.result?.status;
        if (status === "0x1") return;
        if (status === "0x0") throw new Error("reverted");
      } catch (err) {
        if (err instanceof Error && err.message === "reverted") throw err;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  throw new TxPending(hash);
}

async function feeCalls(chainId: 56 | 196, from: string, id: Hex, token: Hex | null, safe: Hex, parts: DeskParts): Promise<SignedCall[]> {
  const reward = parts.reward;
  const deskAmt = parts.desk;
  if (reward === 0n && deskAmt === 0n) return [];
  const once = FEE_ONCE[chainId];
  try {
    const paid = await pub(chainId).readContract({ address: once, abi: feeOnceAbi, functionName: "paid", args: [id] });
    if (paid) return [];
  } catch {
    throw new Error("fee");
  }
  const calls: SignedCall[] = [];
  const referrer = parts.referrer ?? ZERO;
  if (token) {
    const need = reward + deskAmt;
    const allowance = await pub(chainId).readContract({
      address: token,
      abi: erc20,
      functionName: "allowance",
      args: [from as Hex, once],
    });
    if (allowance < need) {
      if (allowance > 0n) {
        calls.push({
          to: token,
          data: encodeFunctionData({ abi: erc20, functionName: "approve", args: [once, 0n] }),
        });
      }
      calls.push({
        to: token,
        data: encodeFunctionData({ abi: erc20, functionName: "approve", args: [once, (1n << 256n) - 1n] }),
      });
    }
  }
  calls.push({
    to: once,
    data: encodeFunctionData({
      abi: feeOnceAbi,
      functionName: "pay",
      args: [id, token ?? ZERO, referrer, reward, safe, deskAmt],
    }),
    value: token ? 0n : reward + deskAmt,
  });
  return calls;
}

export type FeeSwap = {
  from: string;
  chainId: 56 | 196;
  token: Hex | null;
  safe: Hex;
  parts: DeskParts;
  swapTo: Hex;
  data: Hex;
  value: bigint;
  pull: bigint;
  spender: Hex;
  /** False for a bridge call that might pay msg.sender. Those stay on the wallet batch or Multicall3. */
  lock?: boolean;
  /** Stable id for this fill. Kept so an older page can still find a fill that was saved before the fee record moved to the account. */
  mark?: string;
};

/** The fill is one normal wallet confirmation. The 0.20% is asked only after that fill is on chain. */
export async function sendFeeAndSwap(args: FeeSwap): Promise<Hex> {
  const { from, chainId, token, safe, parts, swapTo, data, value } = args;
  let routerGrants: SignedCall[] = [];
  if (token && args.pull > 0n && args.spender) {
    const have = await pub(chainId).readContract({
      address: token,
      abi: erc20,
      functionName: "allowance",
      args: [from as Hex, args.spender],
    });
    routerGrants = grantCalls(token, args.spender, have, args.pull);
  }
  await blockIfOpen(args, []);
  if (routerGrants.length) {
    for (const call of routerGrants) {
      const grantHash = await sendTx(from, chainId, call.to, call.data, call.value ?? 0n);
      const granted = await settle(chainId, grantHash);
      if (granted === "wait") throw new TxPending(grantHash);
      if (granted === "bad") throw new Error("reverted");
    }
  }
  sayTradeStep("fill");
  const hash = await sendTx(from, chainId, swapTo, data, value);
  const filled = await settle(chainId, hash);
  if (filled === "wait") throw new TxPending(hash);
  if (filled === "bad") throw new Error("reverted");
  let owed: SignedCall[] = [];
  try {
    owed = await feeCalls(chainId, from, hash, token, safe, parts);
  } catch {
    owed = [];
  }
  if (owed.length === 0) return hash;
  const saved: OpenFill = { hash, from, chainId, calls: pack(owed), paid: [] };
  writeStore(feeKey(chainId, from), saved);
  try {
    await payFees(from, chainId, saved, false);
    clearStore(feeKey(chainId, from));
  } catch {
    /* the fill is already on chain */
  }
  return hash;
}

export class FeeSilent extends Error {
  constructor() {
    super("fee-silent");
    this.name = "FeeSilent";
  }
}

export class FeeOpen extends Error {
  hash: Hex;
  chainId: 56 | 196;
  constructor(hash: Hex, chainId: 56 | 196) {
    super("fee-open");
    this.name = "FeeOpen";
    this.hash = hash;
    this.chainId = chainId;
  }
}

export type OpenFeeView = { hash: Hex; chainId: 56 | 196; from: string };

type SavedCall = { to: Hex; data: Hex; value: string };
type OpenFill = { hash: Hex; from: string; chainId: 56 | 196; calls: SavedCall[]; paid: Hex[] };
type LegacyFill = { hash: Hex; fees?: Hex[] };

const memory = new Map<string, OpenFill>();
const memoryOnly = new Set<string>();
const paying = new Set<string>();
const heldNonce = new Map<string, string>();
const listeners = new Set<() => void>();
const pageId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
let feeChannel: BroadcastChannel | null = null;

function feeKey(chainId: number, from: string): string {
  return `tl-open-fee:${chainId}:${from.toLowerCase()}`;
}

function lockKey(key: string): string {
  return `tl-open-fee-lock:${key.slice("tl-open-fee:".length)}`;
}

function pack(calls: SignedCall[]): SavedCall[] {
  return calls.map((call) => ({ to: call.to, data: call.data, value: (call.value ?? 0n).toString() }));
}

function unpack(calls: SavedCall[]): SignedCall[] {
  return calls.map((call) => ({ to: call.to, data: call.data, value: BigInt(call.value || "0") }));
}

export function subscribeOpenFees(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function notify() {
  for (const cb of listeners) cb();
}

function storageReady(): boolean {
  const key = "tl-open-probe";
  try {
    localStorage.setItem(key, "1");
    const ok = localStorage.getItem(key) === "1";
    localStorage.removeItem(key);
    return ok;
  } catch {
    return false;
  }
}

function parseOpen(raw: string | null): OpenFill | null {
  if (!raw) return null;
  try {
    const row = JSON.parse(raw) as OpenFill;
    if (!row || !/^0x[0-9a-fA-F]{64}$/.test(row.hash)) return null;
    if (row.chainId !== 56 && row.chainId !== 196) return null;
    if (!row.from || !Array.isArray(row.calls) || !Array.isArray(row.paid)) return null;
    return row;
  } catch {
    return null;
  }
}

function readStore(key: string): OpenFill | null {
  try {
    const row = parseOpen(localStorage.getItem(key));
    if (row) {
      memoryOnly.delete(key);
      memory.set(key, row);
      return row;
    }
    if (memoryOnly.has(key)) return memory.get(key) ?? null;
    memory.delete(key);
    return null;
  } catch {
    return memory.get(key) ?? null;
  }
}

function publish(key: string, raw: string | null) {
  try {
    feeBus()?.postMessage({ key, raw });
  } catch {
    /* another tab simply re-reads storage */
  }
}

function writeStore(key: string, row: OpenFill) {
  memory.set(key, row);
  let raw: string | null = null;
  try {
    raw = JSON.stringify(row);
    localStorage.setItem(key, raw);
    memoryOnly.delete(key);
  } catch {
    memoryOnly.add(key);
    raw = null;
  }
  if (raw) publish(key, raw);
  notify();
}

function clearStore(key: string) {
  memory.delete(key);
  memoryOnly.delete(key);
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
  publish(key, null);
  notify();
}

function applyRemote(key: string, raw: string | null) {
  const row = parseOpen(raw);
  if (!row) memory.delete(key);
  else memory.set(key, row);
  notify();
}

function feeBus(): BroadcastChannel | null {
  if (feeChannel) return feeChannel;
  if (typeof BroadcastChannel === "undefined") return null;
  try {
    feeChannel = new BroadcastChannel("tl-open-fee");
    feeChannel.onmessage = (event: MessageEvent<{ type?: string; key?: string; raw?: string | null; nonce?: string }>) => {
      const data = event.data;
      if (!data?.key) return;
      if (data.type === "fee-lock-ping") {
        answerLockPing(data.key, data.nonce || "");
        return;
      }
      if (data.type === "fee-lock-pong") return;
      if (!data.key.startsWith("tl-open-fee:")) return;
      applyRemote(data.key, data.raw ?? null);
    };
  } catch {
    feeChannel = null;
  }
  return feeChannel;
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (!event.key?.startsWith("tl-open-fee:")) return;
    applyRemote(event.key, event.newValue);
  });
  feeBus();
}

export function openFees(from: string | null): OpenFeeView[] {
  if (!from) return [];
  const rows: OpenFeeView[] = [];
  for (const chainId of [56, 196] as const) {
    const row = readStore(feeKey(chainId, from));
    if (row && row.from.toLowerCase() === from.toLowerCase()) rows.push({ hash: row.hash, chainId, from: row.from });
  }
  return rows;
}

function openKey(args: FeeSwap): string {
  if (args.mark) return `tl-open-fill:${args.mark}`;
  const id = keccak256(
    encodePacked(
      ["uint256", "address", "address", "uint256", "bytes"],
      [BigInt(args.chainId), args.from as Hex, args.swapTo, args.value, args.data],
    ),
  );
  return `tl-open-fill:${id}`;
}

function readLegacy(key: string): LegacyFill | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const row = JSON.parse(raw) as LegacyFill;
    return row && /^0x[0-9a-fA-F]{64}$/.test(row.hash) ? row : null;
  } catch {
    return null;
  }
}

function dropLegacy(key: string) {
  try {
    sessionStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

async function blockIfOpen(args: FeeSwap, calls: SignedCall[]) {
  const key = feeKey(args.chainId, args.from);
  let open = readStore(key);
  if (!open) {
    const legacy = readLegacy(openKey(args));
    if (legacy) {
      open = { hash: legacy.hash, from: args.from, chainId: args.chainId, calls: pack(calls), paid: legacy.fees ?? [] };
      writeStore(key, open);
      dropLegacy(openKey(args));
    }
  }
  if (!open) return;
  try {
    const status = await quickStatus(args.chainId, open.hash);
    if (status === "bad") clearStore(key);
  } catch {
    /* a stuck fee record must not stop the next trade */
  }
}

async function quickStatus(chainId: number, hash: Hex): Promise<"ok" | "bad" | "wait"> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3000);
  try {
    for (const url of RPC[chainId] ?? []) {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getTransactionReceipt", params: [hash] }),
        signal: ctrl.signal,
      });
      const json = (await res.json()) as { result?: { status?: string } | null };
      if (json.result?.status === "0x1") return "ok";
      if (json.result?.status === "0x0") return "bad";
    }
  } catch {
    return "wait";
  } finally {
    clearTimeout(timer);
  }
  return "wait";
}

async function settle(chainId: number, hash: Hex): Promise<"ok" | "bad" | "wait"> {
  try {
    await mined(chainId, hash);
    return "ok";
  } catch (err) {
    if (err instanceof Error && err.message === "reverted") return "bad";
    return "wait";
  }
}

async function holderStillHere(key: string, row: FeeLockRow): Promise<boolean> {
  if (!row.nonce) return false;
  const channel = feeBus();
  if (!channel) return false;
  return new Promise((resolve) => {
    const onMessage = (event: MessageEvent<{ type?: string; key?: string; nonce?: string }>) => {
      const data = event.data;
      if (data?.type === "fee-lock-pong" && data.key === key && data.nonce === row.nonce) finish(true);
    };
    const finish = (alive: boolean) => {
      channel.removeEventListener("message", onMessage);
      window.clearTimeout(timer);
      resolve(alive);
    };
    const timer = window.setTimeout(() => finish(false), 1500);
    channel.addEventListener("message", onMessage);
    try {
      channel.postMessage({ type: "fee-lock-ping", key, nonce: row.nonce });
    } catch {
      finish(true);
    }
  });
}

function answerLockPing(key: string, nonce: string) {
  if (!nonce || heldNonce.get(key) !== nonce) return;
  try {
    feeBus()?.postMessage({ type: "fee-lock-pong", key, nonce });
  } catch {
    /* the other page keeps the lock if it cannot hear us */
  }
}

function readLock(key: string): FeeLockRow | null {
  try {
    return parseFeeLock(localStorage.getItem(lockKey(key)), Date.now());
  } catch {
    return null;
  }
}

function writeLock(key: string, row: FeeLockRow) {
  localStorage.setItem(lockKey(key), JSON.stringify(row));
}

async function takeLock(key: string, hash: Hex, takeOver: boolean): Promise<"ok" | "busy" | "silent"> {
  if (paying.has(key)) return "busy";
  paying.add(key);
  const nonce = `${pageId}:${Date.now().toString(36)}:${Math.random().toString(36).slice(2)}`;
  try {
    const cur = readLock(key);
    if (cur && cur.holder !== pageId) {
      const alive = await holderStillHere(key, cur);
      if (alive && !takeOver) {
        paying.delete(key);
        return "busy";
      }
    }
    writeLock(key, { holder: pageId, hash, nonce });
    await new Promise((resolve) => setTimeout(resolve, 80));
    const again = readLock(key);
    if (!again || again.holder !== pageId || again.nonce !== nonce) {
      paying.delete(key);
      return "busy";
    }
    heldNonce.set(key, nonce);
    return "ok";
  } catch {
    heldNonce.set(key, nonce);
    return "ok";
  }
}

function dropLock(key: string) {
  paying.delete(key);
  heldNonce.delete(key);
  const slot = lockKey(key);
  try {
    const cur = parseFeeLock(localStorage.getItem(slot), Date.now());
    if (!cur || cur.holder === pageId) localStorage.removeItem(slot);
  } catch {
    /* ignore */
  }
}

function ownLock(key: string): boolean {
  const nonce = heldNonce.get(key);
  if (!nonce) return false;
  try {
    const cur = readLock(key);
    return Boolean(cur && cur.holder === pageId && cur.nonce === nonce);
  } catch {
    return true;
  }
}

async function payFees(from: string, chainId: 56 | 196, saved: OpenFill, takeOver: boolean) {
  const key = feeKey(chainId, from);
  const held = await takeLock(key, saved.hash, takeOver);
  if (held === "silent") throw new FeeSilent();
  if (held !== "ok") throw new FeeOpen(saved.hash, chainId);
  try {
    let current = readStore(key);
    if (!current || current.hash !== saved.hash) return;
    const calls = unpack(current.calls);
    for (let i = 0; i < calls.length; i += 1) {
      current = readStore(key);
      if (!current || current.hash !== saved.hash) return;
      const prior = current.paid[i];
      if (prior) {
        const state = await settle(chainId, prior);
        if (state === "ok") continue;
        if (state === "wait") throw new TxPending(prior);
      }
      if (!ownLock(key)) throw new FeeOpen(saved.hash, chainId);
      const call = calls[i];
      let hash: Hex;
      try {
        sayTradeStep("fee");
        hash = await sendTx(from, chainId, call.to, call.data, call.value ?? 0n);
      } catch (err) {
        if (rejected(err)) throw new Error("fee-rejected");
        throw err;
      }
      const fresh = readStore(key) ?? current;
      fresh.paid[i] = hash;
      writeStore(key, fresh);
      const state = await settle(chainId, hash);
      if (state === "wait") throw new TxPending(hash);
      if (state === "bad") throw new FeeOpen(saved.hash, chainId);
    }
  } finally {
    dropLock(key);
  }
}

/** Pay the fee that was left behind by a fill. Does not send the swap again. */
export async function payOpenFee(from: string, chainId: 56 | 196, takeOver = false): Promise<Hex> {
  const key = feeKey(chainId, from);
  const open = readStore(key);
  if (!open || open.from.toLowerCase() !== from.toLowerCase()) throw new Error("no-fee");
  const state = await settle(chainId, open.hash);
  if (state === "wait") throw new TxPending(open.hash);
  if (state === "bad") {
    clearStore(key);
    throw new Error("reverted");
  }
  try {
    const paid = await pub(chainId).readContract({
      address: FEE_ONCE[chainId],
      abi: feeOnceAbi,
      functionName: "paid",
      args: [open.hash],
    });
    if (paid) {
      clearStore(key);
      return open.hash;
    }
  } catch {
    /* an older saved fee is not this record */
  }
  await payFees(from, chainId, open, takeOver);
  clearStore(key);
  return open.hash;
}

export const LOCK_TOKENS: { chainId: 56 | 196; name: string; token: Hex }[] = [
  { chainId: 56, name: "BEM", token: "0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a" },
  { chainId: 56, name: "USDT", token: "0x55d398326f99059fF775485246999027B3197955" },
  { chainId: 56, name: "WBNB", token: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c" },
  { chainId: 56, name: "BTCB", token: "0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c" },
  { chainId: 56, name: "ETH", token: "0x2170Ed0880ac9A755fd29B2688956BD959F933F8" },
  { chainId: 56, name: "ZEC", token: "0x1Ba42e5193dfA8B03D15dd1B86a3113bbBEF8Eeb" },
  { chainId: 56, name: "XAU", token: "0x21cAef8A43163Eea865baeE23b9C2E327696A3bf" },
  { chainId: 56, name: "UP", token: "0xEd99445d72787Adb627cD8588586984DF548CD2F" },
  { chainId: 56, name: "SPY", token: "0x7138b48df7D98D7e3cc221BfE7192D0a178182D8" },
  { chainId: 56, name: "QQQ", token: "0x205812CdBed920aFf76C6580abD681a46D11efc7" },
  { chainId: 56, name: "AAPL", token: "0x431a3BEE82E2ca41e49895CbECE5bB0F76A89b7A" },
  { chainId: 56, name: "NVDA", token: "0x02Fca66C1D1aFB4E2A7884261eB00F63598a7436" },
  { chainId: 56, name: "INTC", token: "0xe614E2fc6C787035FF51f452e8E826Bfd32D5283" },
  { chainId: 56, name: "MSFT", token: "0x80106cb3EAD06659A5ad19DF39D9b4733863B9b0" },
  { chainId: 56, name: "TSLA", token: "0x5b1910eAaD6450E50f816082Aa078C41F10C292f" },
  { chainId: 56, name: "SPCX", token: "0xbe9D156892E55e7154BcD3cB0FEA677F9D3103E1" },
  { chainId: 56, name: "GOOGL", token: "0x3F53De71c126BdaBAe20f9cD64848d317f6C3238" },
  { chainId: 196, name: "USDT", token: "0x779Ded0c9e1022225f8E0630b35a9b54bE713736" },
  { chainId: 196, name: "WOKB", token: "0xe538905cf8410324e03A5A23C1c177a474D59b2b" },
  { chainId: 196, name: "BEM", token: "0x60e62Efa9405d6873C5deaBD4E6CC91c25363952" },
  { chainId: 196, name: "TAPE", token: "0x8f2d517D3d62019CD8D7F08ae178Be05BBb6EBE3" },
  { chainId: 196, name: "FAB", token: "0x72f349b1eee7833b26f8c81a8410775a4e231ed2" },
];

export async function lockLeft(chainId: 56 | 196, owner: string, token: Hex): Promise<bigint> {
  return pub(chainId).readContract({
    address: token,
    abi: erc20,
    functionName: "allowance",
    args: [owner as Hex, DESK_LOCK],
  });
}

export async function revokeLock(from: string, chainId: 56 | 196, token: Hex): Promise<Hex> {
  const data = encodeFunctionData({ abi: erc20, functionName: "approve", args: [DESK_LOCK, 0n] });
  const hash = await sendTx(from, chainId, token, data);
  await mined(chainId, hash);
  return hash;
}
