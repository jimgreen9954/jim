import { createPublicClient, formatUnits, http, parseAbiItem, type Hex, type PublicClient } from "viem";
import { bemPrice, bscClient, BSC } from "@/lib/bsc";
import { OPEN_POOL, previewPool } from "@/lib/tape-open-swap";
import { TAPE_BEM, TAPE_TOKEN } from "@/lib/tape-pool";
import { xClient } from "@/lib/xlayer";
import { punk as punkOf } from "@/lib/circuit-punk";
import { readHeldPunks } from "@/lib/cpunk-held";
import { myCircuits, transistorHeld } from "@/lib/xlayer";
import {
  ALPHA_HOLD_HOURS,
  countedBuy,
  dayTotal,
  lastDays,
  punkBonus,
  utcDay,
  type AlphaDay,
} from "@/lib/alpha";

const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
const PUNK = "0xB5ac1dddc158a639D4499aad2d8F393989D4bD34" as Hex;
const HALF_HOUR = 30 * 60 * 1000;

const bsc = bscClient;
const xlayer = xClient;
const bscLogs = createPublicClient({ transport: http("https://bsc.publicnode.com", { timeout: 20_000 }) });
const X_SPAN = 43_200n;
const B_SPAN = 20_000n;
const X_CHUNK = 99n;
const B_CHUNK = 2_500n;

type Move = { id: string; ts: number; usd: number; kind: "tape" | "bem" | "pair"; side: "buy" | "sell" };

type Book = { moves: Move[]; xBlock: bigint; bBlock: bigint };

const books = new Map<string, Book>();

export type AlphaRead = {
  holdUsd: number;
  tapeUsd: number;
  bemUsd: number;
  tapeBal: number;
  bemBal: number;
  tapePx: number;
  bemPx: number;
  punk: number;
  punkPts: number;
  hashPts: number;
  heldLongEnough: boolean;
  lastIn: number | null;
  window: string;
  days: AlphaDay[];
  note: string;
  checkedAt: number;
};

function bucket(ts: number): number {
  return Math.floor(ts / HALF_HOUR);
}

function applyHedge(moves: Move[], kind: "tape" | "bem" | "pair"): Map<string, number> {
  const buys = new Map<number, number>();
  const sells = new Map<number, number>();
  for (const row of moves) {
    if (row.kind !== kind) continue;
    const bag = row.side === "buy" ? buys : sells;
    bag.set(bucket(row.ts), (bag.get(bucket(row.ts)) ?? 0) + row.usd);
  }
  const byDay = new Map<string, number>();
  for (const [key, buy] of buys) {
    const sell = sells.get(key) ?? 0;
    const day = utcDay(key * HALF_HOUR);
    byDay.set(day, (byDay.get(day) ?? 0) + countedBuy(buy, sell));
  }
  return byDay;
}

async function priceTape(bemPx: number): Promise<number> {
  if (!(bemPx > 0)) return 0;
  try {
    const out = await previewPool(0, true, 10n ** 8n);
    return Number(formatUnits(out, 8)) * bemPx;
  } catch {
    return 0;
  }
}

async function pullLogs(client: PublicClient, token: Hex, who: Hex, side: "to" | "from", from: bigint, to: bigint, chunk: bigint) {
  const width = chunk < 1n ? 1n : chunk;
  const spans: Array<[bigint, bigint]> = [];
  for (let start = from; start <= to; start += width) {
    const end = start + width - 1n > to ? to : start + width - 1n;
    spans.push([start, end]);
  }
  const rows = [];
  for (let i = 0; i < spans.length; i += 4) {
    const wave = spans.slice(i, i + 4);
    const got = await Promise.all(
      wave.map(async ([start, end]) => {
        try {
          return await client.getLogs({
            address: token,
            event: TRANSFER,
            args: side === "to" ? { to: who } : { from: who },
            fromBlock: start,
            toBlock: end,
          });
        } catch {
          return [];
        }
      }),
    );
    for (const list of got) rows.push(...list);
  }
  return rows;
}

async function newestIn(token: Hex, who: Hex, client: PublicClient, blocks: bigint, chunk: bigint): Promise<number | null> {
  const latest = await client.getBlockNumber();
  const from = latest > blocks ? latest - blocks : 0n;
  const logs = await pullLogs(client, token, who, "to", from, latest, chunk);
  if (logs.length === 0) return null;
  const last = logs[logs.length - 1];
  if (!last) return null;
  const block = await client.getBlock({ blockNumber: last.blockNumber });
  return Number(block.timestamp) * 1000;
}

async function movesOf(
  token: Hex,
  who: Hex,
  client: PublicClient,
  kind: "tape" | "bem" | "pair",
  decimals: number,
  px: number,
  pool: Hex | null,
  span: bigint,
  fromBlock?: bigint,
  chunk = X_CHUNK,
): Promise<{ moves: Move[]; toBlock: bigint }> {
  if (!(px > 0)) return { moves: [], toBlock: await client.getBlockNumber() };
  const latest = await client.getBlockNumber();
  const from = fromBlock != null ? (fromBlock > latest ? latest : fromBlock) : latest > span ? latest - span : 0n;
  const [inn, out] = await Promise.all([
    pullLogs(client, token, who, "to", from, latest, chunk),
    pullLogs(client, token, who, "from", from, latest, chunk),
  ]);
  const blocks = new Map<bigint, number>();
  const need = [...inn, ...out].map((row) => row.blockNumber);
  await Promise.all(
    [...new Set(need.map((n) => n.toString()))].map(async (id) => {
      const block = await client.getBlock({ blockNumber: BigInt(id) });
      blocks.set(BigInt(id), Number(block.timestamp) * 1000);
    }),
  );
  const rows: Move[] = [];
  for (const row of inn) {
    const value = row.args.value ?? 0n;
    const from = (row.args.from ?? "").toLowerCase();
    const usd = Number(formatUnits(value, decimals)) * px;
    const ts = blocks.get(row.blockNumber) ?? 0;
    const id = `${row.transactionHash}:${row.logIndex}`;
    rows.push({ id, ts, usd, kind: pool && from === pool.toLowerCase() ? "pair" : kind, side: "buy" });
  }
  for (const row of out) {
    const value = row.args.value ?? 0n;
    const usd = Number(formatUnits(value, decimals)) * px;
    const ts = blocks.get(row.blockNumber) ?? 0;
    rows.push({ id: `${row.transactionHash}:${row.logIndex}`, ts, usd, kind, side: "sell" });
  }
  return { moves: rows, toBlock: latest };
}

export async function readAlpha(account: string): Promise<AlphaRead> {
  const who = account as Hex;
  const bemText = await bemPrice().catch(() => "0");
  const bemPx = Number(bemText) || 0;
  const tapePx = await priceTape(bemPx);
  const erc = [{ type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] }] as const;
  const [tapeBal, xBem, bscBem, punk] = await Promise.all([
    xlayer.readContract({ address: TAPE_TOKEN, abi: erc, functionName: "balanceOf", args: [who] }).catch(() => 0n),
    xlayer.readContract({ address: TAPE_BEM, abi: erc, functionName: "balanceOf", args: [who] }).catch(() => 0n),
    bsc.readContract({ address: BSC.bem, abi: erc, functionName: "balanceOf", args: [who] }).catch(() => 0n),
    xlayer.readContract({ address: PUNK, abi: erc, functionName: "balanceOf", args: [who] }).catch(() => 0n),
  ]);
  const tapeN = Number(formatUnits(tapeBal, 8));
  const bemN = Number(formatUnits(xBem, 8)) + Number(formatUnits(bscBem, 8));
  const tapeUsd = tapeN * tapePx;
  const bemUsd = bemN * bemPx;
  const holdUsd = tapeUsd + bemUsd;
  const notes: string[] = [];
  let moves: Move[] = [];
  let spanNote = "买入只扫到节点允许的最近区块";
  try {
    const parts = await Promise.all([
      movesOf(TAPE_TOKEN, who, xlayer, "tape", 8, tapePx, OPEN_POOL, X_SPAN, undefined, X_CHUNK),
      movesOf(TAPE_BEM, who, xlayer, "bem", 8, bemPx, null, X_SPAN, undefined, X_CHUNK),
      movesOf(BSC.bem, who, bscLogs, "bem", 8, bemPx, null, B_SPAN, undefined, B_CHUNK),
    ]);
    moves = parts.flatMap((part) => part.moves);
    const seen = new Set<string>();
    moves = moves.filter((row) => (seen.has(row.id) ? false : (seen.add(row.id), true)));
    books.set(who.toLowerCase(), {
      moves,
      xBlock: parts[0].toBlock > parts[1].toBlock ? parts[0].toBlock : parts[1].toBlock,
      bBlock: parts[2].toBlock,
    });
    spanNote = "X Layer 的买入读最近约 12 小时，BSC 读最近约 2 万个区块。更早的不算。";
  } catch {
    notes.push("买入记录这次没读全，交易量先按 0。");
  }
  let lastIn: number | null = null;
  try {
    const marks = await Promise.all([
      newestIn(TAPE_TOKEN, who, xlayer, X_SPAN, X_CHUNK),
      newestIn(TAPE_BEM, who, xlayer, X_SPAN, X_CHUNK),
      newestIn(BSC.bem, who, bscLogs, B_SPAN, B_CHUNK),
    ]);
    lastIn = marks.reduce<number | null>((best, ts) => (ts != null && (best == null || ts > best) ? ts : best), null);
  } catch {
    notes.push("最近转入时间没读到，持仓按现在的余额计。");
  }
  const now = Date.now();
  const heldLongEnough = lastIn == null || now - lastIn >= ALPHA_HOLD_HOURS * 60 * 60 * 1000;
  const tapeBy = applyHedge(moves, "tape");
  const bemBy = applyHedge(moves, "bem");
  const pairBy = applyHedge(moves, "pair");
  const tradesBy = new Map<string, number>();
  for (const row of moves) {
    if (row.side !== "buy" || !row.ts) continue;
    const day = utcDay(row.ts);
    tradesBy.set(day, (tradesBy.get(day) ?? 0) + 1);
  }
  let punkPts = 0;
  if (punk > 0n) {
    try {
      const ids = await readHeldPunks(who);
      for (const id of ids) punkPts = Math.max(punkPts, punkBonus(punkOf(id).tier));
      if (ids.length === 0) punkPts = 0.5;
    } catch {
      punkPts = 0.5;
      notes.push("Circuit Punk 稀有度没读全，先按铜级 0.5。");
    }
  }
  let hashPts = 0;
  try {
    const [chips, circuits] = await Promise.all([transistorHeld(account), myCircuits(account)]);
    if (chips.nand > 0n || chips.latch > 0n || circuits.length > 0) hashPts = 0.5;
  } catch {
    notes.push("算力和电路这次没读到，这项加分记 0。");
  }
  const extra = Math.round((punkPts + hashPts) * 10) / 10;
  const days = lastDays(now).map((day) => {
    const today = day === utcDay(now);
    const tape = tapeBy.get(day) ?? 0;
    const bem = bemBy.get(day) ?? 0;
    const pair = pairBy.get(day) ?? 0;
    const trades = tradesBy.get(day) ?? 0;
    const scored = dayTotal(holdUsd, tape, bem, pair, extra, !today || heldLongEnough, trades);
    return { day, holdUsd, tapeUsd: tape, bemUsd: bem, pairUsd: pair, extra, trades, ...scored };
  });
  if (holdUsd < 5 && moves.some((row) => row.side === "buy" && row.usd > 0)) {
    notes.push("持仓不到 5 美元，买入金额能看到，但当天交易量积分记 0。");
  }
  if (!heldLongEnough) notes.push("最近 2 小时内有转入，今天不计持仓分。持仓金额仍够 5 美元时，交易量分还计。");
  if (punkPts > 0) notes.push(`Circuit Punk 每天 +${punkPts}。`);
  if (hashPts > 0) notes.push("有算力或已开工电路，每天 +0.5。");
  notes.push("红包任务每天最多 +3，这次没有逐份去对，先记 0。");
  notes.push("关联钱包没有合并，只算这一个地址。");
  notes.push("过去几天的持仓用的是现在的余额，不是每天 23:59:59 的快照。");
  notes.push(spanNote);
  return {
    holdUsd,
    tapeUsd,
    bemUsd,
    tapeBal: tapeN,
    bemBal: bemN,
    tapePx,
    bemPx,
    punk: Number(punk),
    punkPts,
    hashPts,
    heldLongEnough,
    lastIn,
    window: `${days[0]?.day ?? ""} → ${days[days.length - 1]?.day ?? ""}`,
    days,
    note: notes.join(""),
    checkedAt: now,
  };
}

/** Re-reads this wallet's balances, prices, and any buys since the last check, then rebuilds the score. */
export async function refreshHold(account: string, prev: AlphaRead): Promise<AlphaRead> {
  const who = account as Hex;
  const key = who.toLowerCase();
  const bemText = await bemPrice().catch(() => "0");
  const bemPx = Number(bemText) || 0;
  const tapePx = await priceTape(bemPx);
  const erc = [{ type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] }] as const;
  const [tapeBal, xBem, bscBem] = await Promise.all([
    xlayer.readContract({ address: TAPE_TOKEN, abi: erc, functionName: "balanceOf", args: [who] }).catch(() => 0n),
    xlayer.readContract({ address: TAPE_BEM, abi: erc, functionName: "balanceOf", args: [who] }).catch(() => 0n),
    bsc.readContract({ address: BSC.bem, abi: erc, functionName: "balanceOf", args: [who] }).catch(() => 0n),
  ]);
  const tapeN = Number(formatUnits(tapeBal, 8));
  const bemN = Number(formatUnits(xBem, 8)) + Number(formatUnits(bscBem, 8));
  const tapeUsd = tapeN * tapePx;
  const bemUsd = bemN * bemPx;
  const holdUsd = tapeUsd + bemUsd;
  const book = books.get(key) ?? { moves: [], xBlock: 0n, bBlock: 0n };
  if (book.xBlock > 0n) {
    try {
      const parts = await Promise.all([
        movesOf(TAPE_TOKEN, who, xlayer, "tape", 8, tapePx, OPEN_POOL, 0n, book.xBlock + 1n, X_CHUNK),
        movesOf(TAPE_BEM, who, xlayer, "bem", 8, bemPx, null, 0n, book.xBlock + 1n, X_CHUNK),
        movesOf(BSC.bem, who, bscLogs, "bem", 8, bemPx, null, 0n, book.bBlock > 0n ? book.bBlock + 1n : undefined, B_CHUNK),
      ]);
      const seen = new Set(book.moves.map((row) => row.id));
      for (const part of parts) {
        for (const row of part.moves) {
          if (seen.has(row.id)) continue;
          seen.add(row.id);
          book.moves.push(row);
        }
      }
      book.xBlock = parts[0].toBlock > parts[1].toBlock ? parts[0].toBlock : parts[1].toBlock;
      book.bBlock = parts[2].toBlock;
      books.set(key, book);
    } catch {
      /* keep the buys from the last verify */
    }
  }
  let lastIn = prev.lastIn;
  try {
    const marks = await Promise.all([
      newestIn(TAPE_TOKEN, who, xlayer, X_SPAN, X_CHUNK),
      newestIn(TAPE_BEM, who, xlayer, X_SPAN, X_CHUNK),
      newestIn(BSC.bem, who, bscLogs, B_SPAN, B_CHUNK),
    ]);
    lastIn = marks.reduce<number | null>((best, ts) => (ts != null && (best == null || ts > best) ? ts : best), null);
  } catch {
    /* keep the last mark */
  }
  const now = Date.now();
  const heldLongEnough = lastIn == null || now - lastIn >= ALPHA_HOLD_HOURS * 60 * 60 * 1000;
  const tapeBy = applyHedge(book.moves, "tape");
  const bemBy = applyHedge(book.moves, "bem");
  const pairBy = applyHedge(book.moves, "pair");
  const tradesBy = new Map<string, number>();
  for (const row of book.moves) {
    if (row.side !== "buy" || !row.ts) continue;
    const day = utcDay(row.ts);
    tradesBy.set(day, (tradesBy.get(day) ?? 0) + 1);
  }
  const days = lastDays(now).map((day) => {
    const today = day === utcDay(now);
    const prevDay = prev.days.find((item) => item.day === day);
    const tape = book.moves.length ? (tapeBy.get(day) ?? 0) : (prevDay?.tapeUsd ?? 0);
    const bem = book.moves.length ? (bemBy.get(day) ?? 0) : (prevDay?.bemUsd ?? 0);
    const pair = book.moves.length ? (pairBy.get(day) ?? 0) : (prevDay?.pairUsd ?? 0);
    const trades = book.moves.length ? (tradesBy.get(day) ?? 0) : (prevDay?.trades ?? 0);
    const extra = prevDay?.extra ?? prev.days[0]?.extra ?? 0;
    const scored = dayTotal(holdUsd, tape, bem, pair, extra, !today || heldLongEnough, trades);
    return { day, holdUsd, tapeUsd: tape, bemUsd: bem, pairUsd: pair, extra, trades, ...scored };
  });
  return {
    ...prev,
    holdUsd,
    tapeUsd,
    bemUsd,
    tapeBal: tapeN,
    bemBal: bemN,
    tapePx,
    bemPx,
    heldLongEnough,
    lastIn,
    days,
    window: `${days[0]?.day ?? ""} → ${days[days.length - 1]?.day ?? ""}`,
    checkedAt: now,
  };
}
