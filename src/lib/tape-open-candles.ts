import { createPublicClient, formatUnits, http, parseAbiItem, type Hex } from "viem";
import type { Candle, CandleFrame } from "@/lib/bem-ohlcv";
import { quoteOkb } from "@/lib/okb";
import { geckoDayVolume } from "@/lib/spot-ohlcv";

const POOL = "0x58eaD5b41Cfd3627791D439402dd65571c286484" as const;
const OPEN_BLOCK = 73721116n;
const swapped = parseAbiItem("event Swapped(address indexed sender, uint8 quote, bool tapeIn, uint256 amountIn, uint256 amountOut)");
const poolAbi = [
  { type: "function", name: "bemPool", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }] },
  { type: "function", name: "okbPool", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }] },
] as const;

const SPAN: Record<CandleFrame, number> = {
  "15s": 15, "1m": 60, "5m": 300, "15m": 900, "1h": 3600, "4h": 14400, "1d": 86400, "1w": 604800, "1M": 2592000, "3M": 7776000, "1y": 31536000,
};

const LOG_KEY = "tapeliquid-open-pool-log-v2";

type Print = { t: number; quote: 0 | 1; tapeIn: boolean; amountIn: string; amountOut: string; tx: Hex; sender?: string };

const drpc = createPublicClient({ transport: http("https://xlayer.drpc.org", { timeout: 12_000 }) });
const official = createPublicClient({ transport: http("https://rpc.xlayer.tech", { timeout: 12_000 }) });

let prints: Print[] = [];
let cursor = 0n;
let back = 0n;
let openAt = 0;
let loaded = false;
let scanning = false;

function store() {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(LOG_KEY, JSON.stringify({
      to: cursor.toString(),
      back: back.toString(),
      openAt,
      rows: prints.slice(-400),
    }));
  } catch {
    /* The in-memory book still draws this session. */
  }
}

function restore() {
  if (loaded) return;
  loaded = true;
  if (typeof localStorage === "undefined") return;
  try {
    const raw = JSON.parse(localStorage.getItem(LOG_KEY) || "null") as { to?: string; back?: string; openAt?: number; rows?: Print[] } | null;
    if (!raw) return;
    if (raw.to && /^\d+$/.test(raw.to)) cursor = BigInt(raw.to);
    if (raw.back && /^\d+$/.test(raw.back)) back = BigInt(raw.back);
    if (raw.openAt && raw.openAt > 1e9) openAt = raw.openAt;
    if (Array.isArray(raw.rows)) prints = raw.rows.filter((row) => row && row.t > 0 && (row.quote === 0 || row.quote === 1));
  } catch {
    prints = [];
  }
}

export function rememberOpenPrint(row: Print) {
  restore();
  if (!row.tx || !row.sender || !(row.t > 0)) return;
  const id = `${row.tx}:${row.amountIn}`;
  if (prints.some((item) => `${item.tx}:${item.amountIn}` === id)) return;
  prints.push(row);
  prints.sort((a, b) => a.t - b.t);
  store();
}

async function stamp(block: bigint): Promise<number> {
  try {
    const row = await official.getBlock({ blockNumber: block });
    return Number(row.timestamp);
  } catch {
    return 0;
  }
}

async function readWindow(from: bigint, to: bigint): Promise<{ logs: Awaited<ReturnType<typeof official.getLogs>>; to: bigint }> {
  if (to - from < 8000n) {
    try {
      const logs = await drpc.getLogs({ address: POOL, event: swapped, fromBlock: from, toBlock: to });
      return { logs, to };
    } catch {
      /* Free dRPC often refuses a wide window. The public RPC takes 90 blocks. */
    }
  }
  const end = from + 89n > to ? to : from + 89n;
  const logs = await official.getLogs({ address: POOL, event: swapped, fromBlock: from, toBlock: end });
  return { logs, to: end };
}

function kick() {
  if (scanning) return;
  scanning = true;
  setTimeout(() => { void scanLogs(); }, 0);
}

async function scanLogs() {
  restore();
  if (!openAt) {
    openAt = await stamp(OPEN_BLOCK);
    if (openAt) store();
  }
  while (true) {
    try {
      const tip = await official.getBlockNumber();
      const recentFrom = tip > 89n ? tip - 89n : 0n;
      const recent = await readWindow(recentFrom, tip);
      await ingest(recent.logs);
      cursor = tip;
      if (back === 0n || back > tip) back = tip > 90n ? tip - 90n : 0n;
      for (let step = 0; step < 8 && back > OPEN_BLOCK; step += 1) {
        const to = back;
        const from = to - 89n > OPEN_BLOCK ? to - 89n : OPEN_BLOCK;
        const older = await readWindow(from, to);
        await ingest(older.logs);
        back = from > 0n ? from - 1n : 0n;
      }
      store();
      await new Promise((resolve) => setTimeout(resolve, 8_000));
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 6_000));
    }
  }
}

async function ingest(logs: Awaited<ReturnType<typeof official.getLogs>>) {
  const seen = new Map<string, number>();
  const nowSec = Math.floor(Date.now() / 1000);
  for (const log of logs) {
    if (!("args" in log) || log.blockNumber == null || log.transactionHash == null) continue;
    const args = log.args as { sender?: string; quote?: number | bigint; tapeIn?: boolean; amountIn?: bigint; amountOut?: bigint };
    const topic = log.topics?.[1];
    const sender = args.sender || (typeof topic === "string" ? `0x${topic.slice(-40)}` : "");
    if (!sender || args.amountIn == null || args.amountOut == null || args.quote == null) continue;
    const key = log.blockNumber.toString();
    if (!seen.has(key)) {
      seen.set(key, seen.size < 3 ? await stamp(log.blockNumber) : nowSec);
    }
    const t = seen.get(key) ?? nowSec;
    if (!t) continue;
    rememberOpenPrint({
      t,
      quote: Number(args.quote) === 1 ? 1 : 0,
      tapeIn: Boolean(args.tapeIn),
      amountIn: args.amountIn.toString(),
      amountOut: args.amountOut.toString(),
      tx: log.transactionHash,
      sender,
    });
  }
}

function quotePx(row: Print): number {
  const quoteDec = row.quote === 0 ? 8 : 18;
  const quoteAmt = Number(formatUnits(BigInt(row.tapeIn ? row.amountOut : row.amountIn), quoteDec));
  const tapeAmt = Number(formatUnits(BigInt(row.tapeIn ? row.amountIn : row.amountOut), 8));
  return tapeAmt > 0 && quoteAmt > 0 ? quoteAmt / tapeAmt : 0;
}

function dollarMark(bem: readonly bigint[], okb: readonly bigint[], bemUsd: number, okbUsd: number): number {
  let tape = 0;
  let usd = 0;
  if (bemUsd > 0 && bem[0] > 0n && bem[1] > 0n) {
    tape += Number(formatUnits(bem[0], 8));
    usd += Number(formatUnits(bem[1], 8)) * bemUsd;
  }
  if (okbUsd > 0 && okb[0] > 0n && okb[1] > 0n) {
    tape += Number(formatUnits(okb[0], 8));
    usd += Number(formatUnits(okb[1], 18)) * okbUsd;
  }
  return tape > 0 && usd > 0 ? usd / tape : 0;
}

export type TapeSpot = "usdt" | "bem" | "okb";

function usdOf(row: Print, bemUsd: number, okbUsd: number): number {
  return pairPx(row, "usdt", bemUsd, okbUsd);
}

function pairPx(row: Print, pair: TapeSpot, bemUsd: number, okbUsd: number): number {
  const px = quotePx(row);
  if (!(px > 0)) return 0;
  if (pair === "bem") return row.quote === 0 ? px : 0;
  if (pair === "okb") return row.quote === 1 ? px : 0;
  const unit = row.quote === 0 ? bemUsd : okbUsd;
  return unit > 0 ? px * unit : 0;
}

function fold(frame: CandleFrame, price: number, pair: TapeSpot, bemUsd: number, okbUsd: number): Candle[] {
  const span = SPAN[frame] || 3600;
  const now = Math.floor(Date.now() / 1000);
  const groups = new Map<number, Candle>();
  for (const row of prints) {
    const px = pairPx(row, pair, bemUsd, okbUsd);
    if (!(px > 0) || !(row.t > 0)) continue;
    const bucket = Math.floor(row.t / span) * span;
    const quoteDec = row.quote === 0 ? 8 : 18;
    const quoteUsd = row.quote === 0 ? bemUsd : okbUsd;
    const quoteAmt = Number(formatUnits(BigInt(row.tapeIn ? row.amountOut : row.amountIn), quoteDec));
    const vol = Number.isFinite(quoteAmt * quoteUsd) ? quoteAmt * quoteUsd : 0;
    const prev = groups.get(bucket);
    if (!prev) groups.set(bucket, { t: bucket, o: px, h: px, l: px, c: px, v: vol });
    else groups.set(bucket, { t: bucket, o: prev.o, c: px, h: Math.max(prev.h, px), l: Math.min(prev.l, px), v: (prev.v ?? 0) + vol });
  }
  if (price > 0) {
    const bucket = Math.floor(now / span) * span;
    const prev = groups.get(bucket);
    if (!prev) groups.set(bucket, { t: bucket, o: price, h: price, l: price, c: price, v: 0 });
    else groups.set(bucket, { t: bucket, o: prev.o, c: price, h: Math.max(prev.h, price), l: Math.min(prev.l, price), v: prev.v ?? 0 });
  }
  return [...groups.values()].sort((a, b) => (a.t ?? 0) - (b.t ?? 0));
}

export type OpenPrint = {
  t: number;
  quote: 0 | 1;
  tapeIn: boolean;
  tape: number;
  usd: number;
  tx: string;
  sender: string;
};

export type OpenBook = {
  price: number;
  change: number;
  volume: number;
  bemUsd: number;
  okbUsd: number;
  bemTape: bigint;
  bemQuote: bigint;
  okbTape: bigint;
  okbQuote: bigint;
  prints: OpenPrint[];
};

type Snap = { bem: readonly [bigint, bigint, bigint]; okb: readonly [bigint, bigint, bigint]; bemPx: number; okbPx: number; at: number };
let snap: Snap | null = null;
let snapFlight: Promise<Snap> | null = null;

async function poolSnap(): Promise<Snap> {
  if (snap && Date.now() - snap.at < 8_000) return snap;
  if (snapFlight) return snapFlight;
  snapFlight = (async () => {
    const bemUsdSoon = Promise.race([
      bemUsd(),
      new Promise<number>((resolve) => setTimeout(() => resolve(snap?.bemPx ?? 0), 450)),
    ]);
    const [bem, okb, okbRaw, bemPx] = await Promise.all([
      official.readContract({ address: POOL, abi: poolAbi, functionName: "bemPool" }),
      official.readContract({ address: POOL, abi: poolAbi, functionName: "okbPool" }),
      quoteOkb("sell", 10n ** 18n).catch(() => 0n),
      bemUsdSoon,
    ]);
    const next: Snap = { bem, okb, bemPx: bemPx > 0 ? bemPx : snap?.bemPx ?? 0, okbPx: Number(formatUnits(okbRaw, 6)), at: Date.now() };
    snap = next;
    if (!(bemPx > 0)) {
      void bemUsd().then((n) => {
        if (n > 0 && snap) snap = { ...snap, bemPx: n, at: Date.now() };
      });
    }
    return next;
  })().finally(() => {
    snapFlight = null;
  });
  return snapFlight;
}

/** Reserves, dollar mid, and the swaps already read. The book is this pool, not the workshop. */
export async function readOpenBook(): Promise<OpenBook> {
  kick();
  restore();
  const { bem, okb, bemPx, okbPx } = await poolSnap();
  const bemQuote = bemPx > 0 ? bemPx : 0;
  const price = dollarMark(bem, okb, bemQuote, okbPx);
  const now = Math.floor(Date.now() / 1000);
  let volume = 0;
  let open = 0;
  const shown: OpenPrint[] = [];
  for (const row of prints) {
    const px = usdOf(row, bemQuote, okbPx);
    const shownPx = px > 0 ? px : quotePx(row);
    const tapeAmt = Number(formatUnits(BigInt(row.tapeIn ? row.amountIn : row.amountOut), 8));
    const quoteDec = row.quote === 0 ? 8 : 18;
    const quoteUsd = row.quote === 0 ? bemQuote : okbPx;
    const quoteAmt = Number(formatUnits(BigInt(row.tapeIn ? row.amountOut : row.amountIn), quoteDec));
    if (row.t >= now - 86_400 && px > 0) {
      volume += quoteAmt * quoteUsd;
      if (!(open > 0)) open = px;
    }
    if (shownPx > 0 && tapeAmt > 0) shown.push({ t: row.t, quote: row.quote, tapeIn: row.tapeIn, tape: tapeAmt, usd: shownPx, tx: row.tx, sender: row.sender ?? "" });
  }
  const listed = await geckoDayVolume("x-layer", POOL).catch(() => null);
  if (listed != null && listed > 0) volume = listed;
  return {
    price,
    change: open > 0 && price > 0 ? (price - open) / open : 0,
    volume,
    bemUsd: bemQuote,
    okbUsd: okbPx,
    bemTape: bem[0],
    bemQuote: bem[1],
    okbTape: okb[0],
    okbQuote: okb[1],
    prints: shown.slice(-40).reverse(),
  };
}

async function bemUsd(): Promise<number> {
  try {
    const { geckoFetch } = await import("@/lib/gecko-pace");
    const res = await geckoFetch("https://api.geckoterminal.com/api/v2/networks/x-layer/tokens/0x60e62Efa9405d6873C5deaBD4E6CC91c25363952");
    if (!res.ok) return 0;
    const body = (await res.json()) as { data?: { attributes?: { price_usd?: string } } };
    const n = Number(body.data?.attributes?.price_usd);
    return n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

/** Candles from the open TAPE pool, not a Gecko listing of the old lock. */
export async function tapePoolCandles(frame: CandleFrame, pair: TapeSpot = "usdt"): Promise<Candle[]> {
  kick();
  const { bem, okb, bemPx, okbPx } = await poolSnap();
  const bemQuote = bemPx > 0 ? bemPx : 0;
  const price = dollarMark(bem, okb, bemQuote, okbPx);
  const bemMid = bem[0] > 0n && bem[1] > 0n ? Number(formatUnits(bem[1], 8)) / Number(formatUnits(bem[0], 8)) : 0;
  const okbMid = okb[0] > 0n && okb[1] > 0n ? Number(formatUnits(okb[1], 18)) / Number(formatUnits(okb[0], 8)) : 0;
  const mark = pair === "bem" ? bemMid : pair === "okb" ? okbMid : price;
  return fold(frame, mark, pair, bemQuote, okbPx);
}
