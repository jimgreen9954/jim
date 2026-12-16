import { decodeFunctionResult, encodeFunctionData, parseAbi, type Hex } from "viem";
import { BSC, pretty } from "@/lib/bsc";
import { BSC_SAFE, XLAYER_SAFE } from "@/lib/chain-marks";
import { ensureProvider, switchDeskChain } from "@/lib/wallet";

export type CoinChain = "bsc" | "xlayer";

const PINNED = {
  bsc: "0x9B3398EFE2Ed7EaFE584f2cca54Eb338028FA6BB",
  xlayer: "0xF79b3DF60542C7e61bdfF5fEEE6B061075DeAcc9",
} as const;

const BEM = {
  bsc: BSC.bem,
  xlayer: "0x60e62Efa9405d6873C5deaBD4E6CC91c25363952" as Hex,
};

const RPC: Record<CoinChain, string[]> = {
  bsc: [BSC.rpc, "https://bsc.publicnode.com"],
  xlayer: ["https://rpc.xlayer.tech"],
};

const CHAIN_ID = { bsc: 56 as const, xlayer: 196 as const };

const abi = parseAbi([
  "function coinBook() view returns (bool)",
  "function bem() view returns (address)",
  "function feeTo() view returns (address)",
  "function dec() view returns (uint8)",
  "function mark() view returns (uint256)",
  "function markedAt() view returns (uint256)",
  "function minMargin() view returns (uint256)",
  "function maxMargin() view returns (uint256)",
  "function insurance() view returns (uint256)",
  "function nextQuote() view returns (uint256)",
  "function nextDeal() view returns (uint256)",
  "function liveQuote(address) view returns (uint256)",
  "function liveDeal(address) view returns (uint256)",
  "function quotes(uint256) view returns (address,bool,uint96,uint16,uint128,bool)",
  "function deals(uint256) view returns (address,address,uint96,uint96,uint16,uint16,uint128,bool)",
  "function pnlOf(uint256) view returns (int256,int256,uint256,bool,bool)",
  "function push(uint256)",
  "function open(bool,uint256,uint16,uint256)",
  "function take(uint256,uint256,uint16)",
  "function cancel(uint256)",
  "function close(uint256)",
  "function liquidate(uint256)",
]);

const erc20 = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address,address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
]);

export function inverseSafe(chain: CoinChain): Hex {
  return chain === "bsc" ? BSC_SAFE : XLAYER_SAFE;
}

export function inverseAddress(chain: CoinChain): Hex {
  return PINNED[chain];
}

export function bemText(amount: bigint): string {
  return pretty(amount, 8, 4);
}

export function usdText(amount: bigint): string {
  return pretty(amount, 18, 4);
}

export type InverseQuote = {
  id: bigint;
  user: string;
  long: boolean;
  margin: bigint;
  lev: number;
  price: bigint;
  open: boolean;
};

export type InverseDeal = {
  id: bigint;
  long: string;
  short: string;
  marginL: bigint;
  marginS: bigint;
  levL: number;
  levS: number;
  entry: bigint;
  open: boolean;
  longScore: bigint;
  shortScore: bigint;
  unit: bigint;
  longBad: boolean;
  shortBad: boolean;
};

export type InverseSnap = {
  address: Hex;
  bem: Hex;
  feeTo: string;
  dec: number;
  mark: bigint;
  markedAt: number;
  min: bigint;
  max: bigint;
  insurance: bigint;
  quotes: InverseQuote[];
  deals: InverseDeal[];
  liveQuote: bigint;
  liveDeal: bigint;
  balance: bigint;
  coin: boolean;
};

async function rpc(chain: CoinChain, method: string, params: unknown[]): Promise<unknown> {
  let last = "rpc";
  for (const url of RPC[chain]) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      const json = (await res.json()) as { result?: unknown; error?: { message?: string } };
      if (json.error) {
        last = json.error.message || "rpc";
        continue;
      }
      return json.result;
    } catch (err) {
      last = err instanceof Error ? err.message : "rpc";
    }
  }
  throw new Error(last);
}

async function ethCall(chain: CoinChain, to: Hex, data: Hex): Promise<Hex> {
  const out = await rpc(chain, "eth_call", [{ to, data }, "latest"]);
  if (typeof out !== "string" || !out.startsWith("0x")) throw new Error("rpc");
  return out as Hex;
}

async function read<T>(chain: CoinChain, to: Hex, name: string, args: readonly unknown[] = [], book: typeof abi | typeof erc20 = abi): Promise<T> {
  const data = encodeFunctionData({ abi: book, functionName: name as never, args: args as never });
  const out = await ethCall(chain, to, data);
  return decodeFunctionResult({ abi: book, functionName: name as never, data: out }) as T;
}

function n(value: bigint | number): number {
  return typeof value === "bigint" ? Number(value) : value;
}

async function signer(chain: CoinChain): Promise<string> {
  await switchDeskChain(CHAIN_ID[chain]);
  const eth = await ensureProvider();
  const rows = (await eth.request({ method: "eth_accounts" })) as string[];
  const from = rows?.[0];
  if (!from) throw new Error("nowallet");
  return from;
}

async function send(chain: CoinChain, from: string, to: Hex, data: Hex, gas: number): Promise<Hex> {
  await switchDeskChain(CHAIN_ID[chain]);
  const eth = await ensureProvider();
  return (await eth.request({
    method: "eth_sendTransaction",
    params: [{ from, to, data, gas: `0x${gas.toString(16)}` }],
  })) as Hex;
}

async function wait(chain: CoinChain, hash: Hex): Promise<void> {
  for (let i = 0; i < 24; i += 1) {
    await new Promise((resolve) => window.setTimeout(resolve, 1500));
    try {
      const result = (await rpc(chain, "eth_getTransactionReceipt", [hash])) as { status?: string } | null;
      if (!result) continue;
      if (result.status === "0x0") throw new Error("revert");
      return;
    } catch (err) {
      if (err instanceof Error && err.message === "revert") throw err;
    }
  }
  throw new Error("pending");
}

async function allow(chain: CoinChain, from: string, amount: bigint) {
  const book = inverseAddress(chain);
  const token = BEM[chain];
  const allowance = await read<bigint>(chain, token, "allowance", [from as Hex, book], erc20);
  if (allowance >= amount) return;
  if (allowance > 0n) {
    await wait(chain, await send(chain, from, token, encodeFunctionData({ abi: erc20, functionName: "approve", args: [book, 0n] }), 80_000));
  }
  await wait(chain, await send(chain, from, token, encodeFunctionData({ abi: erc20, functionName: "approve", args: [book, amount] }), 80_000));
}

export async function readInverse(chain: CoinChain, account: string | null): Promise<InverseSnap> {
  const book = inverseAddress(chain);
  const who = (account || "0x0000000000000000000000000000000000000000") as Hex;
  const [coin, bem, feeTo, dec, mark, markedAt, min, max, insurance, nextQuote, nextDeal, liveQuote, liveDeal, balance] = await Promise.all([
    read<boolean>(chain, book, "coinBook"),
    read<Hex>(chain, book, "bem"),
    read<Hex>(chain, book, "feeTo"),
    read<number>(chain, book, "dec"),
    read<bigint>(chain, book, "mark"),
    read<bigint>(chain, book, "markedAt"),
    read<bigint>(chain, book, "minMargin"),
    read<bigint>(chain, book, "maxMargin"),
    read<bigint>(chain, book, "insurance"),
    read<bigint>(chain, book, "nextQuote"),
    read<bigint>(chain, book, "nextDeal"),
    read<bigint>(chain, book, "liveQuote", [who]),
    read<bigint>(chain, book, "liveDeal", [who]),
    account ? read<bigint>(chain, BEM[chain], "balanceOf", [account as Hex], erc20) : Promise.resolve(0n),
  ]);
  if (!coin) throw new Error("book");
  const quoteTo = nextQuote > 1n ? nextQuote - 1n : 0n;
  const dealTo = nextDeal > 1n ? nextDeal - 1n : 0n;
  const quoteFrom = quoteTo > 40n ? quoteTo - 39n : 1n;
  const dealFrom = dealTo > 40n ? dealTo - 39n : 1n;
  const quoteIds = quoteTo >= quoteFrom ? Array.from({ length: Number(quoteTo - quoteFrom + 1n) }, (_, i) => quoteFrom + BigInt(i)) : [];
  const dealIds = dealTo >= dealFrom ? Array.from({ length: Number(dealTo - dealFrom + 1n) }, (_, i) => dealFrom + BigInt(i)) : [];
  const [quotes, deals] = await Promise.all([
    Promise.all(
      quoteIds.map(async (id) => {
        const row = await read<readonly [string, boolean, bigint, number | bigint, bigint, boolean]>(chain, book, "quotes", [id]);
        return {
          id,
          user: row[0],
          long: row[1],
          margin: row[2],
          lev: n(row[3]),
          price: row[4],
          open: row[5],
        } satisfies InverseQuote;
      }),
    ),
    Promise.all(
      dealIds.map(async (id) => {
        const row = await read<readonly [string, string, bigint, bigint, number | bigint, number | bigint, bigint, boolean]>(chain, book, "deals", [id]);
        let longScore = 0n;
        let shortScore = 0n;
        let unit = 0n;
        let longBad = false;
        let shortBad = false;
        if (row[7]) {
          try {
            const pnl = await read<readonly [bigint, bigint, bigint, boolean, boolean]>(chain, book, "pnlOf", [id]);
            longScore = pnl[0];
            shortScore = pnl[1];
            unit = pnl[2];
            longBad = pnl[3];
            shortBad = pnl[4];
          } catch {
            longBad = false;
          }
        }
        return {
          id,
          long: row[0],
          short: row[1],
          marginL: row[2],
          marginS: row[3],
          levL: n(row[4]),
          levS: n(row[5]),
          entry: row[6],
          open: row[7],
          longScore,
          shortScore,
          unit,
          longBad,
          shortBad,
        } satisfies InverseDeal;
      }),
    ),
  ]);
  return {
    address: book,
    bem,
    feeTo,
    dec: n(dec),
    mark,
    markedAt: Number(markedAt),
    min,
    max,
    insurance,
    quotes: quotes.filter((row) => row.open && row.user !== "0x0000000000000000000000000000000000000000"),
    deals: deals.filter((row) => row.open),
    liveQuote: account ? liveQuote : 0n,
    liveDeal: account ? liveDeal : 0n,
    balance,
    coin,
  };
}

export async function pushInverse(chain: CoinChain, price: bigint) {
  if (price <= 0n || price > 10n ** 24n) throw new Error("price");
  const from = await signer(chain);
  const data = encodeFunctionData({ abi, functionName: "push", args: [price] });
  await wait(chain, await send(chain, from, inverseAddress(chain), data, 120_000));
}

export async function openInverse(chain: CoinChain, long: boolean, margin: bigint, lev: number, price: bigint) {
  if (margin <= 0n || lev < 1 || lev > 20 || price <= 0n) throw new Error("amount");
  const from = await signer(chain);
  await allow(chain, from, margin);
  const data = encodeFunctionData({ abi, functionName: "open", args: [long, margin, lev, price] });
  await wait(chain, await send(chain, from, inverseAddress(chain), data, 280_000));
}

export async function cancelInverse(chain: CoinChain, id: bigint) {
  const from = await signer(chain);
  const data = encodeFunctionData({ abi, functionName: "cancel", args: [id] });
  await wait(chain, await send(chain, from, inverseAddress(chain), data, 180_000));
}

export async function takeInverse(chain: CoinChain, id: bigint, margin: bigint, lev: number) {
  if (margin <= 0n || lev < 1 || lev > 20) throw new Error("amount");
  const from = await signer(chain);
  await allow(chain, from, margin);
  const data = encodeFunctionData({ abi, functionName: "take", args: [id, margin, lev] });
  await wait(chain, await send(chain, from, inverseAddress(chain), data, 320_000));
}

export async function closeInverse(chain: CoinChain, id: bigint) {
  const from = await signer(chain);
  const data = encodeFunctionData({ abi, functionName: "close", args: [id] });
  await wait(chain, await send(chain, from, inverseAddress(chain), data, 220_000));
}

export async function liquidateInverse(chain: CoinChain, id: bigint) {
  const from = await signer(chain);
  const data = encodeFunctionData({ abi, functionName: "liquidate", args: [id] });
  await wait(chain, await send(chain, from, inverseAddress(chain), data, 240_000));
}
