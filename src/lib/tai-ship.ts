import { encodeFunctionData, keccak256, toBytes, type Hex } from "viem";
import { BSC, BSC_SAFE, bscClient, connectBsc, waitReceipt } from "@/lib/bsc";
import { grantCalls, sendUserBatch } from "@/lib/one-sign";
import { TAI_POOL } from "@/lib/tai-official";
import { CREATE_CALL, createCallData } from "@/lib/create-call";
import { TAI_SHIP_INIT, TAI_SHIP_RUNTIME } from "@/lib/tai-ship-code";
import { ensureProvider } from "@/lib/wallet";

/** Only this multisig can deploy TaiSyncShip. The constructor reverts for everyone else. */
export const TAI_SAFE = BSC_SAFE;

const CACHE = "tl-tai-ship-v1";
const TOPIC = keccak256(toBytes("TaiShipped(address,address)"));
const ZERO = "0x0000000000000000000000000000000000000000";

const shipAbi = [
  { name: "mark", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { name: "book", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
] as const;

const markAbi = [
  { name: "taiPool", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
] as const;

const bookAbi = [
  { name: "FEE_TO", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { name: "usdt", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { name: "fundInsurance", type: "function", stateMutability: "nonpayable", inputs: [{ name: "amount", type: "uint256" }], outputs: [] },
] as const;

const erc20 = [
  { name: "allowance", type: "function", stateMutability: "view", inputs: [{ type: "address" }, { type: "address" }], outputs: [{ type: "uint256" }] },
] as const;

export type TaiLive = { ship: Hex; mark: Hex; book: Hex };

/** Deployed 2026-12-08. The homepage no longer offers a deploy button. */
export const TAI_SHIP = "0xb06Af2ceA38bf5F71D111314345854315eE80016" as Hex;
export const TAI_MARK = "0xf70fAa4C82bF6F30DD5238102cE52deCeCd90562" as Hex;
export const TAI_BOOK = "0x0a87B939F1AeE6cf1a788be92A1EF67c200DC6E4" as Hex;
const KNOWN: TaiLive = { ship: TAI_SHIP, mark: TAI_MARK, book: TAI_BOOK };

function isAddr(value: string | undefined): value is Hex {
  return !!value && /^0x[a-fA-F0-9]{40}$/.test(value) && value.toLowerCase() !== ZERO;
}

function readCache(): TaiLive | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(CACHE);
    if (!raw) return null;
    const row = JSON.parse(raw) as TaiLive;
    if (!isAddr(row.ship) || !isAddr(row.mark) || !isAddr(row.book)) return null;
    return { ship: row.ship, mark: row.mark, book: row.book };
  } catch {
    return null;
  }
}

let live: TaiLive | null = readCache() ?? KNOWN;

export function taiLive(): TaiLive | null {
  return live;
}

export function taiBookAddr(): string {
  return live?.book ?? "";
}

export function taiMarkAddr(): string {
  return live?.mark ?? "";
}

function forgetTai() {
  live = KNOWN;
  try {
    localStorage.removeItem(CACHE);
  } catch {
    /* ignore */
  }
}

export function rememberTai(row: TaiLive) {
  live = row;
  try {
    localStorage.setItem(CACHE, JSON.stringify(row));
  } catch {
    /* private mode still trades in this tab */
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("tape-coin-book", { detail: { coin: "tai", book: row.book } }));
  }
}

function topicAddr(topic: Hex | undefined): Hex {
  if (!topic || topic.length < 42) return ZERO;
  return `0x${topic.slice(-40)}` as Hex;
}

async function accept(row: TaiLive): Promise<boolean> {
  try {
    const code = await bscClient.getBytecode({ address: row.ship });
    if (!code || code === "0x" || keccak256(code) !== keccak256(TAI_SHIP_RUNTIME)) return false;
    const [mark, book, pool, fee, usdt] = await Promise.all([
      bscClient.readContract({ address: row.ship, abi: shipAbi, functionName: "mark" }),
      bscClient.readContract({ address: row.ship, abi: shipAbi, functionName: "book" }),
      bscClient.readContract({ address: row.mark, abi: markAbi, functionName: "taiPool" }),
      bscClient.readContract({ address: row.book, abi: bookAbi, functionName: "FEE_TO" }),
      bscClient.readContract({ address: row.book, abi: bookAbi, functionName: "usdt" }),
    ]);
    return (
      mark.toLowerCase() === row.mark.toLowerCase() &&
      book.toLowerCase() === row.book.toLowerCase() &&
      pool.toLowerCase() === TAI_POOL.toLowerCase() &&
      fee.toLowerCase() === TAI_SAFE.toLowerCase() &&
      usdt.toLowerCase() === BSC.usdt.toLowerCase()
    );
  } catch {
    return false;
  }
}

let finding: Promise<TaiLive | null> | null = null;
let deepDone = false;

/** Newest blocks first. A matching runtime hash is required, so a copied event is ignored. */
export function findTaiShip(): Promise<TaiLive | null> {
  if (finding) return finding;
  finding = huntTai().finally(() => {
    finding = null;
  });
  return finding;
}

async function huntTai(): Promise<TaiLive | null> {
  if (live) {
    try {
      const code = await bscClient.getBytecode({ address: live.ship });
      if (code && code !== "0x" && keccak256(code) === keccak256(TAI_SHIP_RUNTIME)) return live;
      forgetTai();
    } catch {
      return live;
    }
  }
  const latest = await bscClient.getBlockNumber();
  const recentFloor = latest > 16_000n ? latest - 16_000n : 0n;
  const recent = await walkTai(latest, recentFloor);
  if (recent) return recent;
  if (deepDone) return null;
  deepDone = true;
  const deep = latest > 240_000n ? latest - 240_000n : 0n;
  if (recentFloor <= deep) return null;
  return walkTai(recentFloor - 1n, deep);
}

async function walkTai(end: bigint, floor: bigint): Promise<TaiLive | null> {
  let cursor = end;
  for (let i = 0; i < 32 && cursor > floor; i++) {
    const start = cursor - 8_000n > floor ? cursor - 8_000n : floor;
    try {
      const logs = await bscClient.getLogs({
        fromBlock: start,
        toBlock: cursor,
        topics: [TOPIC],
      } as unknown as Parameters<typeof bscClient.getLogs>[0]);
      for (let n = logs.length - 1; n >= 0; n--) {
        const log = logs[n];
        const row: TaiLive = {
          ship: log.address,
          mark: topicAddr(log.topics[1]),
          book: topicAddr(log.topics[2]),
        };
        if (!isAddr(row.mark) || !isAddr(row.book)) continue;
        if (await accept(row)) {
          rememberTai(row);
          return row;
        }
      }
    } catch {
      /* a busy node skips this window */
    }
    if (start <= floor) break;
    cursor = start - 1n;
  }
  return null;
}

/** The page only sends this from the BSC multisig. The wallet calls the deploy helper, because a multisig cannot create a contract with an empty `to`. */
export async function deployTaiShip(from: string): Promise<TaiLive> {
  if (from.toLowerCase() !== TAI_SAFE.toLowerCase()) throw new Error("safe");
  const eth = await ensureProvider();
  await connectBsc();
  const hash = (await eth.request({
    method: "eth_sendTransaction",
    params: [{ from, to: CREATE_CALL, data: createCallData(TAI_SHIP_INIT), chainId: BSC.hex }],
  })) as Hex;
  const receipt = await waitReceipt(hash);
  if (receipt.status !== "success") throw new Error("revert");
  const log = receipt.logs.find((row) => row.topics[0]?.toLowerCase() === TOPIC.toLowerCase());
  if (!log) throw new Error("revert");
  const row: TaiLive = {
    ship: log.address,
    mark: topicAddr(log.topics[1]),
    book: topicAddr(log.topics[2]),
  };
  if (!(await accept(row))) throw new Error("revert");
  rememberTai(row);
  return row;
}

/** Adds insurance on the TAI book. Pulls only the signer. A leftover allowance is not cleared. */
export async function fundTaiInsurance(from: string, whole: number): Promise<Hex> {
  const book = taiBookAddr();
  if (!isAddr(book)) throw new Error("book");
  if (!Number.isFinite(whole) || whole <= 0) throw new Error("amount");
  const amount = BigInt(Math.round(whole * 100)) * 10n ** 16n;
  if (amount <= 0n) throw new Error("amount");
  await connectBsc();
  const allowance = await bscClient.readContract({
    address: BSC.usdt,
    abi: erc20,
    functionName: "allowance",
    args: [from as Hex, book],
  });
  const data = encodeFunctionData({ abi: bookAbi, functionName: "fundInsurance", args: [amount] });
  if (allowance < amount) {
    return sendUserBatch(from, 56, [...grantCalls(BSC.usdt, book, allowance, amount), { to: book, data }]);
  }
  const eth = await ensureProvider();
  return (await eth.request({
    method: "eth_sendTransaction",
    params: [{ from, to: book, data, chainId: BSC.hex }],
  })) as Hex;
}
