import { createServerFn } from "@tanstack/react-start";
import { createPublicClient, defineChain, encodeFunctionData, fallback, formatUnits, http, parseAbi, type Hex } from "viem";
import { connectXLayer, DEPLOYED, XLAYER } from "@/lib/xlayer";
import { getProvider } from "@/lib/wallet";

export const TAPE_MINE = "0x60b1b7cae1bbd0e84ac3e1e43f933712f3ab67e8" as const;
export const TAPE = "0x8f2d517D3d62019CD8D7F08ae178Be05BBb6EBE3" as const;

const mineAbi = parseAbi([
  "function token() view returns (address)",
  "function totalWeight() view returns (uint256)",
  "function start() view returns (uint256)",
  "function pendingOf(uint256) view returns (uint256)",
  "function seat(uint256) view returns (address owner, uint256 weight, uint256 paid, bool on)",
  "function open(uint256)",
  "function claimMany(uint256[])",
]);

const tokenAbi = parseAbi([
  "function totalSupply() view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
  "function CAP() view returns (uint256)",
]);

const circuitAbi = parseAbi([
  "function nextId() view returns (uint256)",
  "function ownerOf(uint256) view returns (address)",
  "function circuitInfo(uint256) view returns (uint256,uint256,uint256,uint256)",
]);

const xlayer = defineChain({
  id: 196,
  name: "X Layer",
  nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
  rpcUrls: { default: { http: [XLAYER.rpc] } },
  contracts: { multicall3: { address: "0xcA11bde05977b3631167028862bE2a173976CA11" } },
});

const RPCS = [XLAYER.rpc, "https://xlayerrpc.okx.com", "https://xlayer.drpc.org"];

const client = createPublicClient({
  chain: xlayer,
  transport: fallback(RPCS.map((url) => http(url, { timeout: 8_000, retryCount: 0 })), { rank: false }),
});

export function tapeText(amount: bigint): string {
  return formatUnits(amount, 8);
}

export type TapeSeat = {
  id: string;
  gates: string;
  on: boolean;
  pending: bigint;
  share: string;
  /** This wallet holds the circuit NFT. */
  held: boolean;
  /** This wallet is the seat that is actually mining. */
  yours: boolean;
};

export type TapeBoard = {
  supply: bigint;
  cap: bigint;
  weight: bigint;
  balance: bigint;
  start: bigint;
  daily: bigint;
  circuits: number;
  open: number;
  burned: bigint;
  pooled: bigint;
  locked: bigint;
  circuitHeld: bigint;
  waferHeld: bigint;
  termPrincipal: bigint;
  termReward: bigint;
  termHeld: bigint;
  spotHeld: bigint;
  buybackHeld: bigint;
  lendHeld: bigint;
  pendingNet: bigint;
  pendingStaked: bigint;
  staked: number;
  stakedLive: number;
  stakedWeight: bigint;
  seats: TapeSeat[];
  scanOk: boolean;
  scanning: boolean;
};

const LOCKS = [
  "0x06c877cc158d9ca3547220f9fc156f39bce7013c",
  "0xA28390924607F08aaD8d03F512B41b6a1c012Ace",
] as const;
const POOL = "0x96dA5acDf8Fb8d3A6Ab742871CEA6167694a8641";
const OPEN_POOL = "0x58eaD5b41Cfd3627791D439402dd65571c286484";
const SPOT = "0x68F66fAf7b29E30D0740934F81EB266F6ff17428";
const OLD_SPOT = "0x154E82c6a2ac121906D29af0EE81131E93B57860";
const BUYBACK = "0x53fa6A76ce9A3fE08698E04a4E9A674bd77a9DfF";
const TAPE_LEND = "0x425285da21ed3eabe64550d1be7dcabcf6f9e851";
const ASH = "0x000000000000000000000000000000000000dEaD";
const CIRCUIT_LOCK = LOCKS[0].toLowerCase();
const HALVING = 210_000n * 600n;
const CAP = 21_000_000n * 10n ** 8n;
const DAY = 7200n * 10n ** 8n;
export const TAPE_BOOK = {
  ash: ASH,
  pool: OPEN_POOL,
  oldPool: POOL,
  circuit: LOCKS[0],
  wafer: LOCKS[1],
} as const;

export function tapeEra(start: bigint): { era: bigint; next: bigint } {
  const now = BigInt(Math.floor(Date.now() / 1000));
  const era = now <= start ? 0n : (now - start) / HALVING;
  return { era, next: start + (era + 1n) * HALVING };
}

function dailyAt(start: bigint): bigint {
  const era = (BigInt(Math.floor(Date.now() / 1000)) - start) / HALVING;
  if (era < 0n || era >= 64n) return 0n;
  return DAY >> era;
}

export async function readTapePace(): Promise<{ daily: bigint; weight: bigint } | null> {
  try {
    const [weight, start] = await client.multicall({
      contracts: [
        { address: TAPE_MINE, abi: mineAbi, functionName: "totalWeight" },
        { address: TAPE_MINE, abi: mineAbi, functionName: "start" },
      ],
      allowFailure: false,
    });
    return { daily: dailyAt(start), weight };
  } catch {
    return null;
  }
}

export async function readSeatFlags(ids: string[]): Promise<Record<string, boolean>> {
  const unique = [...new Set(ids.filter((id) => /^\d+$/.test(id)))].slice(0, 48);
  if (!unique.length) return {};
  const rows = await client.multicall({
    contracts: unique.map((id) => ({
      address: TAPE_MINE,
      abi: mineAbi,
      functionName: "seat" as const,
      args: [BigInt(id)] as const,
    })),
    allowFailure: true,
  });
  const out: Record<string, boolean> = {};
  unique.forEach((id, index) => {
    const row = rows[index];
    if (!row || row.status !== "success") return;
    const result = row.result as readonly [string, bigint, bigint, boolean];
    out[id] = Boolean(result[3]);
  });
  return out;
}

export type TapeWire = {
  supply: string;
  cap: string;
  weight: string;
  balance: string;
  start: string;
  daily: string;
  circuits: number;
  open: number;
  burned: string;
  pooled: string;
  locked: string;
  circuitHeld: string;
  waferHeld: string;
  termPrincipal: string;
  termReward: string;
  termHeld: string;
  spotHeld: string;
  buybackHeld: string;
  lendHeld: string;
  pendingNet: string;
  pendingStaked: string;
  staked: number;
  stakedLive: number;
  stakedWeight: string;
  scanOk: boolean;
  scanning: boolean;
  seats: { id: string; gates: string; on: boolean; pending: string; share: string; held?: boolean; yours?: boolean }[];
};

function asAccount(input: { account?: string } | undefined) {
  const account = (input?.account ?? "").trim();
  if (account && !/^0x[0-9a-fA-F]{40}$/.test(account)) throw new Error("account");
  return account;
}

export const getTapeHead = createServerFn({ method: "POST" })
  .validator(asAccount)
  .handler(async ({ data }) => {
    const { loadTapeHead } = await import("./tape-mine.server");
    return loadTapeHead(data || null);
  });

export const getTapeSeats = createServerFn({ method: "POST" })
  .validator(asAccount)
  .handler(async ({ data }) => {
    const { loadTapeSeats } = await import("./tape-mine.server");
    return loadTapeSeats(data || null);
  });

function boardFrom(wire: TapeWire): TapeBoard {
  return {
    supply: BigInt(wire.supply),
    cap: BigInt(wire.cap),
    weight: BigInt(wire.weight),
    balance: BigInt(wire.balance),
    start: BigInt(wire.start),
    daily: BigInt(wire.daily),
    circuits: wire.circuits,
    open: wire.open,
    burned: BigInt(wire.burned ?? "0"),
    pooled: BigInt(wire.pooled ?? "0"),
    locked: BigInt(wire.locked ?? "0"),
    circuitHeld: BigInt(wire.circuitHeld ?? "0"),
    waferHeld: BigInt(wire.waferHeld ?? "0"),
    termPrincipal: BigInt(wire.termPrincipal ?? "0"),
    termReward: BigInt(wire.termReward ?? "0"),
    termHeld: BigInt(wire.termHeld ?? "0"),
    spotHeld: BigInt(wire.spotHeld ?? "0"),
    buybackHeld: BigInt(wire.buybackHeld ?? "0"),
    lendHeld: BigInt(wire.lendHeld ?? "0"),
    pendingNet: BigInt(wire.pendingNet ?? "0"),
    pendingStaked: BigInt(wire.pendingStaked ?? "0"),
    staked: wire.staked ?? 0,
    stakedLive: wire.stakedLive ?? 0,
    stakedWeight: BigInt(wire.stakedWeight ?? "0"),
    scanOk: wire.scanOk,
    scanning: wire.scanning,
    seats: wire.seats.map((row) => ({
      ...row,
      pending: BigInt(row.pending),
      held: row.held === true,
      yours: row.yours === true,
    })),
  };
}

let mineFlight: Promise<TapeBoard> | null = null;
let mineKey = "";

export function readTapeMine(account: string | null, onHead?: (board: TapeBoard) => void): Promise<TapeBoard> {
  const key = (account ?? "").toLowerCase();
  if (mineFlight && mineKey === key) return mineFlight;
  mineKey = key;
  mineFlight = readThroughSite(account, onHead).finally(() => {
    mineFlight = null;
  });
  return mineFlight;
}

function until<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("slow")), ms);
  });
  return Promise.race([work, slow]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

async function readThroughSite(account: string | null, onHead?: (board: TapeBoard) => void): Promise<TapeBoard> {
  if (import.meta.env.VITE_TAPE_STATIC === "1") return loadTapeMine(account, onHead, true);
  try {
    const head = boardFrom(await until(getTapeHead({ data: { account: account ?? "" } }), 8_000));
    onHead?.({ ...head, scanning: true, seats: [], scanOk: false });
    try {
      return boardFrom(await until(getTapeSeats({ data: { account: account ?? "" } }), 20_000));
    } catch {
      return { ...head, scanning: false };
    }
  } catch {
    return loadTapeMine(account, onHead, false);
  }
}

async function readChunk(contracts: readonly unknown[]) {
  const out: { status: string; result?: unknown }[] = [];
  for (let i = 0; i < contracts.length; i += 180) {
    const part = await client.multicall({
      contracts: contracts.slice(i, i + 180) as never,
      allowFailure: true,
      batchSize: 180,
    });
    out.push(...(part as { status: string; result?: unknown }[]));
  }
  return out;
}

const termAbi = parseAbi([
  "function tapeStakePot() view returns (uint256 staked, uint256 pot)",
  "function bemStakePot() view returns (uint256 staked, uint256 pot)",
]);
const lockAbi = parseAbi([
  "function nextId() view returns (uint256)",
  "function seat(uint256) view returns (address owner, uint8 term, uint64 start, uint64 unlock, uint256 circuitId, uint256 gates)",
]);
const TAPE_TERM = "0x957a7CC82D42C31E79Ee4C668898AA30EC259c0A" as const;
const TAPE_TERM_NEW = "0x9D603A45321a3aDbFcAD0E49Fd944Cc281Baa833" as const;

async function lockStakeCount(): Promise<number> {
  try {
    const next = await client.readContract({
      address: LOCKS[0],
      abi: lockAbi,
      functionName: "nextId",
    });
    const n = Number(next) - 1;
    if (!Number.isFinite(n) || n < 1) return 0;
    const rows = await client.multicall({
      contracts: Array.from({ length: n }, (_, index) => ({
        address: LOCKS[0],
        abi: lockAbi,
        functionName: "seat" as const,
        args: [BigInt(index + 1)] as const,
      })),
      allowFailure: true,
    });
    let live = 0;
    for (const row of rows) {
      if (row.status !== "success" || !Array.isArray(row.result)) continue;
      const owner = row.result[0];
      if (typeof owner === "string" && !/^0x0{40}$/i.test(owner)) live += 1;
    }
    return live;
  } catch {
    return 0;
  }
}

function pair(value: unknown): readonly [bigint, bigint] {
  if (Array.isArray(value)) return [typeof value[0] === "bigint" ? value[0] : 0n, typeof value[1] === "bigint" ? value[1] : 0n];
  const row = value as { staked?: bigint; pot?: bigint };
  return [row?.staked ?? 0n, row?.pot ?? 0n];
}

async function loadTapeMine(account: string | null, onHead?: (board: TapeBoard) => void, scan = true): Promise<TapeBoard> {
  const who = (account ?? "") as Hex;
  const headCalls = [
    { address: TAPE, abi: tokenAbi, functionName: "totalSupply" as const },
    { address: TAPE, abi: tokenAbi, functionName: "CAP" as const },
    { address: TAPE_MINE, abi: mineAbi, functionName: "totalWeight" as const },
    { address: TAPE_MINE, abi: mineAbi, functionName: "start" as const },
    { address: DEPLOYED.circuits, abi: circuitAbi, functionName: "nextId" as const },
    { address: TAPE, abi: tokenAbi, functionName: "balanceOf" as const, args: [ASH as Hex] as const },
    { address: TAPE, abi: tokenAbi, functionName: "balanceOf" as const, args: [POOL as Hex] as const },
    { address: TAPE, abi: tokenAbi, functionName: "balanceOf" as const, args: [OPEN_POOL as Hex] as const },
    { address: TAPE, abi: tokenAbi, functionName: "balanceOf" as const, args: [LOCKS[0] as Hex] as const },
    { address: TAPE, abi: tokenAbi, functionName: "balanceOf" as const, args: [LOCKS[1] as Hex] as const },
    { address: TAPE_TERM, abi: termAbi, functionName: "tapeStakePot" as const },
    { address: TAPE_TERM, abi: termAbi, functionName: "bemStakePot" as const },
    { address: TAPE, abi: tokenAbi, functionName: "balanceOf" as const, args: [TAPE_TERM] as const },
    { address: TAPE, abi: tokenAbi, functionName: "balanceOf" as const, args: [SPOT as Hex] as const },
    { address: TAPE, abi: tokenAbi, functionName: "balanceOf" as const, args: [OLD_SPOT as Hex] as const },
    { address: TAPE, abi: tokenAbi, functionName: "balanceOf" as const, args: [BUYBACK as Hex] as const },
    { address: TAPE, abi: tokenAbi, functionName: "balanceOf" as const, args: [TAPE_LEND as Hex] as const },
    ...(account ? [{ address: TAPE, abi: tokenAbi, functionName: "balanceOf" as const, args: [who] as const }] : []),
  ];
  const head = await client.multicall({ contracts: headCalls, allowFailure: false });
  const lockedSeats = await lockStakeCount();
  const supply = head[0] as bigint;
  const cap = head[1] as bigint;
  const weight = head[2] as bigint;
  const start = head[3] as bigint;
  const next = head[4] as bigint;
  const burned = head[5] as bigint;
  const pooled = (head[6] as bigint) + (head[7] as bigint);
  const circuitHeld = head[8] as bigint;
  const waferHeld = head[9] as bigint;
  let termPrincipal = pair(head[10])[0];
  let termReward = pair(head[11])[1];
  let termHeld = head[12] as bigint;
  try {
    const more = await client.multicall({
      contracts: [
        { address: TAPE_TERM_NEW, abi: termAbi, functionName: "tapeStakePot" },
        { address: TAPE_TERM_NEW, abi: termAbi, functionName: "bemStakePot" },
        { address: TAPE, abi: tokenAbi, functionName: "balanceOf", args: [TAPE_TERM_NEW] },
      ],
      allowFailure: true,
    });
    if (more[0].status === "success") termPrincipal += pair(more[0].result)[0];
    if (more[1].status === "success") termReward += pair(more[1].result)[1];
    if (more[2].status === "success" && typeof more[2].result === "bigint") termHeld += more[2].result;
  } catch { /* the new book is empty until the first lock */ }
  const balance = account ? (head[17] as bigint) : 0n;
  const spotHeld = (head[13] as bigint) + (head[14] as bigint);
  const buybackHeld = head[15] as bigint;
  const lendHeld = head[16] as bigint;
  const locked = circuitHeld + waferHeld + spotHeld + buybackHeld + lendHeld + (termHeld > 0n ? termHeld : termPrincipal + termReward);
  if (cap !== CAP) throw new Error("cap");
  const daily = dailyAt(start);
  const last = Number(next) - 1;
  const partial: TapeBoard = {
    supply, cap, weight, balance, start, daily,
    circuits: Math.max(0, last),
    open: 0,
    burned,
    pooled,
    locked,
    circuitHeld,
    waferHeld,
    termPrincipal,
    termReward,
    termHeld,
    spotHeld,
    buybackHeld,
    lendHeld,
    pendingNet: 0n,
    pendingStaked: 0n,
    staked: lockedSeats,
    stakedLive: 0,
    stakedWeight: 0n,
    seats: [],
    scanOk: false,
    scanning: true,
  };
  onHead?.(partial);
  if (!scan) return { ...partial, scanning: false };
  const ids: number[] = [];
  for (let id = 1; id <= last && ids.length < 8000; id += 1) ids.push(id);
  const ownedCalls = ids.flatMap((id) => [
    { address: DEPLOYED.circuits, abi: circuitAbi, functionName: "ownerOf" as const, args: [BigInt(id)] as const },
    { address: TAPE_MINE, abi: mineAbi, functionName: "seat" as const, args: [BigInt(id)] as const },
  ]);
  let open = 0;
  let staked = lockedSeats;
  let stakedLive = 0;
  let stakedWeight = 0n;
  let missed = 0;
  const mineIds: number[] = [];
  const heldIds = new Set<number>();
  const openIds: number[] = [];
  const stakedOn = new Set<number>();
  let scanOk = true;
  const seats: TapeSeat[] = [];
  const mine = account?.toLowerCase() ?? "";
  let pendingNet = 0n;
  let pendingStaked = 0n;
  try {
    const owned = ownedCalls.length ? await readChunk(ownedCalls) : [];
    let seen = 0;
    for (let i = 0; i < ids.length; i += 1) {
      const owner = owned[i * 2];
      const seat = owned[i * 2 + 1];
      const seatRow = seat?.status === "success" && Array.isArray(seat.result) ? seat.result : null;
      const ownerAddr = owner?.status === "success" && typeof owner.result === "string" ? owner.result : null;
      if (!ownerAddr) missed += 1;
      const seatOwner = seatRow && typeof seatRow[0] === "string" ? seatRow[0].toLowerCase() : "";
      const locked = seatOwner === CIRCUIT_LOCK || ownerAddr?.toLowerCase() === CIRCUIT_LOCK;
      if (locked) seen += 1;
      if (seatRow && seatRow[3]) {
        open += 1;
        openIds.push(ids[i]);
        if (locked) {
          stakedLive += 1;
          stakedWeight += typeof seatRow[1] === "bigint" ? seatRow[1] : 0n;
          stakedOn.add(ids[i]);
        }
      }
      if (mine && ownerAddr && ownerAddr.toLowerCase() === mine) heldIds.add(ids[i]);
      if (mine && ((ownerAddr && ownerAddr.toLowerCase() === mine) || seatOwner === mine)) mineIds.push(ids[i]);
    }
    if (missed > Math.max(8, Math.floor(ids.length / 20))) throw new Error("scan");
    staked = seen;
    const pendingCalls = openIds.map((id) => ({ address: TAPE_MINE, abi: mineAbi, functionName: "pendingOf" as const, args: [BigInt(id)] as const }));
    const pendingRows = pendingCalls.length ? await readChunk(pendingCalls) : [];
    openIds.forEach((id, index) => {
      const row = pendingRows[index];
      const amt = row?.status === "success" && typeof row.result === "bigint" ? row.result : 0n;
      pendingNet += amt;
      if (stakedOn.has(id)) pendingStaked += amt;
    });
    const detailCalls = mineIds.flatMap((id) => [
      { address: DEPLOYED.circuits, abi: circuitAbi, functionName: "circuitInfo" as const, args: [BigInt(id)] as const },
      { address: TAPE_MINE, abi: mineAbi, functionName: "pendingOf" as const, args: [BigInt(id)] as const },
      { address: TAPE_MINE, abi: mineAbi, functionName: "seat" as const, args: [BigInt(id)] as const },
    ]);
    const detail = detailCalls.length ? await readChunk(detailCalls) : [];
    for (let i = 0; i < mineIds.length; i += 1) {
      const info = detail[i * 3];
      const pending = detail[i * 3 + 1];
      const seat = detail[i * 3 + 2];
      const infoRow = info?.status === "success" && Array.isArray(info.result) ? info.result : null;
      const pendingAmt = pending?.status === "success" && typeof pending.result === "bigint" ? pending.result : null;
      const seatRow = seat?.status === "success" && Array.isArray(seat.result) ? seat.result : null;
      if (!infoRow || pendingAmt == null || !seatRow) continue;
      const gates = infoRow[3];
      if (typeof gates !== "bigint") continue;
      const on = Boolean(seatRow[3]);
      const held = heldIds.has(mineIds[i]);
      const yours = on && seatOwner === mine;
      const share = yours && weight > 0n ? (daily * gates) / weight : 0n;
      seats.push({ id: String(mineIds[i]), gates: gates.toString(), on, pending: pendingAmt, share: tapeText(share), held, yours });
    }
  } catch {
    scanOk = false;
  }
  seats.sort((a, b) => Number(a.on) - Number(b.on) || Number(b.id) - Number(a.id));
  return { supply, cap, weight, balance, start, daily, circuits: Math.max(0, last), open, burned, pooled, locked, circuitHeld, waferHeld, termPrincipal, termReward, termHeld, spotHeld, buybackHeld, lendHeld, pendingNet, pendingStaked, staked, stakedLive, stakedWeight, seats, scanOk, scanning: false };
}

async function preflight(to: Hex, from: string, data: Hex) {
  const call = client.call({ account: from as Hex, to, data });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("slow")), 6_000);
  });
  try {
    await Promise.race([call, slow]);
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (/revert|execution reverted/i.test(message)) throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function send(from: string, data: Hex): Promise<Hex> {
  await preflight(TAPE_MINE, from, data);
  await connectXLayer();
  const eth = getProvider();
  if (!eth) throw new Error("nowallet");
  const hash = (await eth.request({
    method: "eth_sendTransaction",
    params: [{ from, to: TAPE_MINE, data }],
  })) as Hex;
  try {
    const receipt = await client.waitForTransactionReceipt({ hash, timeout: 90_000 });
    if (receipt.status !== "success") throw new Error("revert");
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (/revert|execution reverted/i.test(message)) throw err;
  }
  return hash;
}

export function openTape(from: string, id: bigint): Promise<Hex> {
  return send(from, encodeFunctionData({ abi: mineAbi, functionName: "open", args: [id] }));
}

export function claimTape(from: string, ids: bigint[]): Promise<Hex> {
  if (ids.length === 0) throw new Error("empty");
  return send(from, encodeFunctionData({ abi: mineAbi, functionName: "claimMany", args: [ids] }));
}