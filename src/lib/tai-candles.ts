import { createPublicClient, fallback, formatUnits, http, type Hex } from "viem";
import type { Candle, CandleFrame } from "@/lib/bem-ohlcv";
import { geckoFetch } from "@/lib/gecko-pace";

/** TapeAI inner pool. Candles are its own buys and sells, not a Gecko or Pancake book. */
const POOL = "0x0B68BF3a5af7538F0013F79a3fe0427D3e231B08" as Hex;
const BEM = "0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a" as Hex;
const USDT = "0x55d398326f99059fF775485246999027B3197955" as Hex;
const QUOTER = "0xB048Bbc1Ee6b733FFfCFb9e9CeF7375518e25997" as Hex;
const BEM_FEE = 10000;
const RPC = "https://bsc.publicnode.com";
const BOUGHT = "0x15053609d51f61ee8a7b1c2250290b901d8ef6cb2afec5d8987f3d8cafa06c4f";
const RELEASED = "0x48b2d5a37966fd12dfee96612ff926cc4579cb3f6322b81cd7970b1bc537a0d8";
const SOLD = "0x490fdc1c23c0f3a84bf80a0384eaadcb9188c9ef71b9430da391a0e4c4c39bf6";
/** Pool trades start here. Scanning the whole chain just delays the chart. */
const FLOOR = 138180000n;
const STEP = 9_000n;
const SPAN: Record<CandleFrame, number> = {
  "15s": 15,
  "1m": 60,
  "5m": 300,
  "15m": 900,
  "1h": 3600,
  "4h": 14400,
  "1d": 86400,
  "1w": 604800,
  "1M": 2592000,
  "3M": 7776000,
  "1y": 31536000,
};

type Print = { block: number; bem: number; vol: number; buy: boolean };
type LogRow = { topics: string[]; data: string; blockNumber: string; transactionHash: string; logIndex: string };

const poolAbi = [
  {
    type: "function",
    name: "quoteSell",
    stateMutability: "view",
    inputs: [{ type: "uint256" }],
    outputs: [{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "uint256" }],
  },
  {
    type: "function",
    name: "quoteBuy",
    stateMutability: "view",
    inputs: [{ type: "uint256" }],
    outputs: [
      { type: "uint256" },
      { type: "uint256" },
      { type: "uint256" },
      { type: "uint256" },
      { type: "uint256" },
      { type: "uint256" },
    ],
  },
] as const;

const quoterAbi = [
  {
    type: "function",
    name: "quoteExactInputSingle",
    stateMutability: "nonpayable",
    inputs: [
      {
        type: "tuple",
        components: [
          { name: "tokenIn", type: "address" },
          { name: "tokenOut", type: "address" },
          { name: "amountIn", type: "uint256" },
          { name: "fee", type: "uint24" },
          { name: "sqrtPriceLimitX96", type: "uint160" },
        ],
      },
    ],
    outputs: [
      { type: "uint256" },
      { type: "uint160" },
      { type: "uint32" },
      { type: "uint256" },
    ],
  },
] as const;

const client = createPublicClient({
  transport: fallback(
    [
      http("https://bsc-dataseed.binance.org", { timeout: 8_000, retryCount: 0 }),
      http(RPC, { timeout: 12_000, retryCount: 0 }),
    ],
    { rank: false },
  ),
});

let prints: Print[] = [];
let cursor = 0n;
let flight: Promise<void> | null = null;
const seen = new Set<string>();

function words(data: string): bigint[] {
  const body = data.startsWith("0x") ? data.slice(2) : data;
  const out: bigint[] = [];
  for (let i = 0; i + 64 <= body.length; i += 64) out.push(BigInt("0x" + body.slice(i, i + 64)));
  return out;
}

/** BEM per 1 TAI. Integer division stays exact enough for a candle. */
function perTai(bem: bigint, tai: bigint): number {
  if (bem <= 0n || tai <= 0n) return 0;
  const num = (bem * 10n ** 18n) / tai;
  const px = Number(num) / 1e8;
  return px > 0 && Number.isFinite(px) ? px : 0;
}

function take(log: LogRow) {
  const id = `${log.transactionHash}:${log.logIndex}`;
  if (seen.has(id)) return;
  const topic = (log.topics?.[0] || "").toLowerCase();
  const w = words(log.data || "0x");
  const block = Number.parseInt(log.blockNumber, 16);
  if (!block) return;
  if (topic === SOLD && w.length >= 2) {
    const px = perTai(w[1], w[0]);
    const vol = Number(w[1]) / 1e8;
    if (!(px > 0) || !(vol > 0)) return;
    seen.add(id);
    prints.push({ block, bem: px, vol, buy: false });
    return;
  }
  if (topic === BOUGHT && w.length >= 4 && w[0] < 10n ** 15n) {
    const px = perTai(w[0], w[3]);
    const vol = Number(w[0]) / 1e8;
    if (!(px > 0) || !(vol > 0)) return;
    seen.add(id);
    prints.push({ block, bem: px, vol, buy: true });
    return;
  }
  // buyWithReleased: bem in, TAI gross, fee, tax.
  if (topic === RELEASED && w.length >= 2 && w[0] < 10n ** 15n) {
    const px = perTai(w[0], w[1]);
    const vol = Number(w[0]) / 1e8;
    if (!(px > 0) || !(vol > 0)) return;
    seen.add(id);
    prints.push({ block, bem: px, vol, buy: true });
  }
}

async function rpcLogs(from: bigint, to: bigint): Promise<LogRow[]> {
  const res = await fetch(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "eth_getLogs",
      params: [
        {
          address: POOL,
          topics: [[BOUGHT, RELEASED, SOLD]],
          fromBlock: "0x" + from.toString(16),
          toBlock: "0x" + to.toString(16),
        },
      ],
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const json = (await res.json()) as { result?: LogRow[]; error?: { message?: string } };
  if (json.error) throw new Error(json.error.message || "logs");
  return Array.isArray(json.result) ? json.result : [];
}

async function windowLogs(from: bigint, to: bigint): Promise<LogRow[]> {
  try {
    return await rpcLogs(from, to);
  } catch {
    if (to - from < 2_000n) return [];
    const mid = (from + to) / 2n;
    const [a, b] = await Promise.all([windowLogs(from, mid), windowLogs(mid + 1n, to)]);
    return [...a, ...b];
  }
}

async function sync() {
  if (flight) return flight;
  flight = (async () => {
    const tip = await client.getBlockNumber();
    const from = cursor === 0n ? FLOOR : cursor + 1n;
    if (tip < from) {
      cursor = tip;
      return;
    }
    for (let start = from; start <= tip; start += STEP) {
      const end = start + STEP - 1n > tip ? tip : start + STEP - 1n;
      for (const log of await windowLogs(start, end)) take(log);
    }
    cursor = tip;
    prints.sort((a, b) => a.block - b.block);
    if (prints.length > 4000) prints = prints.slice(-4000);
  })().finally(() => {
    flight = null;
  });
  return flight;
}

async function clock(): Promise<{ tip: number; time: number; sec: number }> {
  const tip = await client.getBlockNumber();
  const head = await client.getBlock({ blockNumber: tip });
  const back = tip > 80_000n ? tip - 80_000n : tip > 1n ? 1n : tip;
  let sec = 0.45;
  if (back < tip) {
    try {
      const old = await client.getBlock({ blockNumber: back });
      const span = Number(head.timestamp - old.timestamp);
      const blocks = Number(tip - back);
      if (span > 0 && blocks > 0) sec = span / blocks;
    } catch {
      /* A 0.45s block is close enough for the bucket. */
    }
  }
  return { tip: Number(tip), time: Number(head.timestamp), sec };
}

async function bemUsdNow(): Promise<number> {
  try {
    const out = await client.readContract({
      address: QUOTER,
      abi: quoterAbi,
      functionName: "quoteExactInputSingle",
      args: [{ tokenIn: BEM, tokenOut: USDT, amountIn: 10n ** 8n, fee: BEM_FEE, sqrtPriceLimitX96: 0n }],
    });
    const n = Number(formatUnits(out[0], 18));
    return n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

let bemBook: { t: number; c: number }[] = [];
let bemAt = 0;

async function bemSeries(): Promise<{ t: number; c: number }[]> {
  if (bemBook.length && Date.now() - bemAt < 60_000) return bemBook;
  try {
    const res = await geckoFetch(
      "https://api.geckoterminal.com/api/v2/networks/bsc/pools/0x3098d7a051045000d68ec0360753a40c8cabea31/ohlcv/minute?aggregate=5&limit=1000&currency=usd",
    );
    if (res.ok) {
      const body = (await res.json()) as { data?: { attributes?: { ohlcv_list?: number[][] } } };
      const rows = body.data?.attributes?.ohlcv_list;
      if (Array.isArray(rows) && rows.length) {
        bemBook = rows
          .map((row) => ({ t: Number(row[0]), c: Number(row[4]) }))
          .filter((row) => row.t > 0 && row.c > 0)
          .sort((a, b) => a.t - b.t);
        bemAt = Date.now();
      }
    }
  } catch {
    /* The quoter still prices the latest bar. */
  }
  return bemBook;
}

function bemAtTime(series: { t: number; c: number }[], t: number, spot: number): number {
  let px = 0;
  for (const row of series) {
    if (row.t > t + 150) break;
    px = row.c;
  }
  return px > 0 ? px : spot;
}

async function liveMark(pair: "usdt" | "bem"): Promise<number> {
  const sold = await client.readContract({ address: POOL, abi: poolAbi, functionName: "quoteSell", args: [10n ** 18n] });
  const bem = Number(sold[4]) / 1e8;
  if (!(bem > 0)) return 0;
  if (pair === "bem") return bem;
  const out = await client.readContract({
    address: QUOTER,
    abi: quoterAbi,
    functionName: "quoteExactInputSingle",
    args: [{ tokenIn: BEM, tokenOut: USDT, amountIn: sold[4], fee: BEM_FEE, sqrtPriceLimitX96: 0n }],
  });
  const n = Number(formatUnits(out[0], 18));
  return n > 0 ? n : 0;
}

function fold(rows: { t: number; px: number; v: number }[], frame: CandleFrame, mark: number): Candle[] {
  const span = SPAN[frame] || 3600;
  const now = Math.floor(Date.now() / 1000);
  const timed = rows.filter((row) => row.t > 0 && row.px > 0).sort((a, b) => a.t - b.t);
  const end = Math.floor(now / span) * span;
  const first = timed[0]?.t ?? end;
  const start = Math.max(Math.floor(first / span) * span, end - span * 299);
  let seed = mark;
  const groups = new Map<number, Candle>();
  for (const row of timed) {
    if (row.t < start) {
      seed = row.px;
      continue;
    }
    const bucket = Math.floor(row.t / span) * span;
    const prev = groups.get(bucket);
    if (!prev) groups.set(bucket, { t: bucket, o: row.px, h: row.px, l: row.px, c: row.px, v: row.v });
    else groups.set(bucket, { t: bucket, o: prev.o, c: row.px, h: Math.max(prev.h, row.px), l: Math.min(prev.l, row.px), v: (prev.v ?? 0) + row.v });
  }
  if (!(seed > 0)) {
    const firstBar = [...groups.keys()].sort((a, b) => a - b)[0];
    seed = firstBar != null ? groups.get(firstBar)!.o : mark;
  }
  if (!(seed > 0)) return [];
  const out: Candle[] = [];
  let prev = seed;
  for (let t = start; t <= end; t += span) {
    const bar = groups.get(t);
    if (bar) {
      out.push(bar);
      prev = bar.c;
    } else out.push({ t, o: prev, h: prev, l: prev, c: prev, v: 0 });
  }
  if (mark > 0 && out.length) {
    const last = out[out.length - 1]!;
    last.h = Math.max(last.h, mark);
    last.l = Math.min(last.l, mark);
    last.c = mark;
  }
  return out.slice(-300);
}

const shaped = new Map<string, { at: number; rows: Candle[] }>();

/** Sell-side TAI price, in BEM or USDT. Buys are scaled onto that same quote. */
export async function pullTaiCandles(pair: "usdt" | "bem", frame: CandleFrame): Promise<Candle[]> {
  const safe = frame in SPAN ? frame : "1h";
  const key = `${pair}:${safe}`;
  const hit = shaped.get(key);
  if (hit && Date.now() - hit.at < 20_000 && hit.rows.length > 1) return hit.rows;
  try {
    await sync();
    const [clocked, spot, series] = await Promise.all([clock(), bemUsdNow(), bemSeries()]);
    let mark = 0;
    try {
      mark = await liveMark(pair);
    } catch {
      mark = 0;
    }
    const points = prints.flatMap((row) => {
      // Buys pay the pool tax, so their BEM-per-TAI is about double the sell.
      // The chart follows the sell quote, the same price the mark uses.
      if (row.buy) return [];
      const t = Math.round(clocked.time - (clocked.tip - row.block) * clocked.sec);
      const usd = bemAtTime(series, t, spot);
      const px = pair === "bem" ? row.bem : usd > 0 ? row.bem * usd : 0;
      const v = pair === "bem" ? row.vol : usd > 0 ? row.vol * usd : 0;
      return px > 0 ? [{ t, px, v }] : [];
    });
    const rows = fold(points, safe, mark);
    if (rows.length > 1) shaped.set(key, { at: Date.now(), rows });
    return rows;
  } catch {
    return hit?.rows ?? [];
  }
}
