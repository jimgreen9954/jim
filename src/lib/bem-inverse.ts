import {
  createPublicClient,
  encodeFunctionData,
  formatUnits,
  http,
  parseAbi,
  parseUnits,
  type Hex,
} from "viem";
import { BSC, BSC_SAFE, connectBsc } from "@/lib/bsc";
import { XLAYER, XLAYER_SAFE } from "@/lib/chain-marks";
import { OKB } from "@/lib/okb";
import { TAPE_BEM } from "@/lib/tape-pool";
import { connectXLayer } from "@/lib/xlayer";
import { getProvider } from "@/lib/wallet";

export type CoinChain = "bsc" | "xlayer";

const PINNED = {
  bsc: "0x9B3398EFE2Ed7EaFE584f2cca54Eb338028FA6BB",
  xlayer: "0xF79b3DF60542C7e61bdfF5fEEE6B061075DeAcc9",
} as const;

const abi = parseAbi([
  "function coinBook() view returns (bool)",
  "function mark() view returns (uint256)",
  "function markedAt() view returns (uint256)",
  "function nextQuote() view returns (uint256)",
  "function nextDeal() view returns (uint256)",
  "function insurance() view returns (uint256)",
  "function liveQuote(address) view returns (uint256)",
  "function liveDeal(address) view returns (uint256)",
  "function quotes(uint256) view returns (address user, bool long, uint96 margin, uint16 lev, uint128 price, bool open)",
  "function deals(uint256) view returns (address long, address short, uint96 marginL, uint96 marginS, uint16 levL, uint16 levS, uint128 entry, bool open)",
  "function pnlOf(uint256) view returns (int256 pnl, uint256 longOut, uint256 shortOut, bool longBad, bool shortBad)",
  "function push(uint256)",
  "function open(bool,uint256,uint16,uint256) returns (uint256)",
  "function cancel(uint256)",
  "function take(uint256,uint256,uint16)",
  "function close(uint256)",
  "function liquidate(uint256)",
]);

const erc20 = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address,address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
]);

export type CoinQuote = {
  id: string;
  user: string;
  long: boolean;
  margin: bigint;
  lev: number;
  price: bigint;
};

export type CoinDeal = {
  id: string;
  long: string;
  short: string;
  marginL: bigint;
  marginS: bigint;
  levL: number;
  levS: number;
  entry: bigint;
  pnl: bigint;
  longOut: bigint;
  shortOut: bigint;
  longBad: boolean;
  shortBad: boolean;
};

export type CoinSnap = {
  book: string;
  mark: bigint;
  markedAt: number;
  insurance: bigint;
  balance: bigint;
  mine: CoinQuote | null;
  deal: CoinDeal | null;
  quotes: CoinQuote[];
  risky: CoinDeal[];
};

const BOOK = {
  bsc: {
    chainId: 56,
    hex: BSC.hex,
    rpc: BSC.rpc,
    token: BSC.bem,
    safe: BSC_SAFE,
    reserve: 0n,
  },
  xlayer: {
    chainId: 196,
    hex: XLAYER.hex,
    rpc: XLAYER.rpc,
    token: TAPE_BEM,
    safe: XLAYER_SAFE,
    reserve: OKB.gasReserve,
  },
} as const;

export function inverseSafe(chain: CoinChain): string {
  return BOOK[chain].safe;
}

export function inverseAddress(chain: CoinChain): string {
  return PINNED[chain];
}

function clientOf(chain: CoinChain) {
  return createPublicClient({ transport: http(BOOK[chain].rpc, { timeout: 12_000 }) });
}

async function send(chain: CoinChain, from: string, to: Hex | undefined, data: Hex, gasLimit: bigint): Promise<Hex> {
  if (chain === "bsc") await connectBsc();
  else await connectXLayer();
  const eth = getProvider();
  if (!eth) throw new Error("nowallet");
  const tx: Record<string, string> = {
    from,
    data,
    value: "0x0",
    chainId: BOOK[chain].hex,
    gas: `0x${gasLimit.toString(16)}`,
  };
  if (to) tx.to = to;
  const hash = (await eth.request({ method: "eth_sendTransaction", params: [tx] })) as Hex;
  const receipt = await clientOf(chain).waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (receipt.status !== "success") throw new Error("revert");
  return hash;
}

function pxOf(text: string): bigint {
  if (!/^\d+(\.\d+)?$/.test(text.trim())) throw new Error("price");
  const px = parseUnits(text.trim(), 18);
  if (px <= 0n) throw new Error("price");
  return px;
}

function marginOf(text: string): bigint {
  if (!/^\d+(\.\d+)?$/.test(text.trim())) throw new Error("amount");
  const margin = parseUnits(text.trim(), 8);
  if (margin <= 0n) throw new Error("amount");
  return margin;
}

async function approve(chain: CoinChain, from: string, book: string, amount: bigint) {
  const token = BOOK[chain].token;
  const allowance = await clientOf(chain).readContract({
    address: token,
    abi: erc20,
    functionName: "allowance",
    args: [from as Hex, book as Hex],
  });
  if (allowance >= amount) return;
  if (allowance > 0n) throw new Error("more");
  const data = encodeFunctionData({ abi: erc20, functionName: "approve", args: [book as Hex, amount] });
  await send(chain, from, token, data, 80_000n);
}

function needBook(chain: CoinChain): Hex {
  const book = inverseAddress(chain);
  if (!book) throw new Error("live");
  return book as Hex;
}

export async function pushInverse(chain: CoinChain, from: string, price: string) {
  const book = needBook(chain);
  const data = encodeFunctionData({ abi, functionName: "push", args: [pxOf(price)] });
  await send(chain, from, book, data, 120_000n);
}

export async function openInverse(chain: CoinChain, from: string, long: boolean, margin: string, lev: number, price: string) {
  const book = needBook(chain);
  const amount = marginOf(margin);
  if (!Number.isInteger(lev) || lev < 1 || lev > 20) throw new Error("lev");
  await approve(chain, from, book, amount);
  const data = encodeFunctionData({
    abi,
    functionName: "open",
    args: [long, amount, lev, pxOf(price)],
  });
  await send(chain, from, book, data, 280_000n);
}

export async function cancelInverse(chain: CoinChain, from: string, id: bigint) {
  const data = encodeFunctionData({ abi, functionName: "cancel", args: [id] });
  await send(chain, from, needBook(chain), data, 160_000n);
}

export async function takeInverse(chain: CoinChain, from: string, id: bigint, margin: string, lev: number) {
  const book = needBook(chain);
  const amount = marginOf(margin);
  if (!Number.isInteger(lev) || lev < 1 || lev > 20) throw new Error("lev");
  await approve(chain, from, book, amount);
  const data = encodeFunctionData({ abi, functionName: "take", args: [id, amount, lev] });
  await send(chain, from, book, data, 320_000n);
}

export async function closeInverse(chain: CoinChain, from: string, id: bigint) {
  const data = encodeFunctionData({ abi, functionName: "close", args: [id] });
  await send(chain, from, needBook(chain), data, 220_000n);
}

export async function liquidateInverse(chain: CoinChain, from: string, id: bigint) {
  const data = encodeFunctionData({ abi, functionName: "liquidate", args: [id] });
  await send(chain, from, needBook(chain), data, 240_000n);
}

function asQuote(id: bigint, row: readonly [string, boolean, bigint, number, bigint, boolean]): CoinQuote | null {
  if (!row[5] || row[0] === "0x0000000000000000000000000000000000000000") return null;
  return { id: id.toString(), user: row[0], long: row[1], margin: row[2], lev: Number(row[3]), price: row[4] };
}

export async function readInverse(chain: CoinChain, account: string | null): Promise<CoinSnap | null> {
  const book = inverseAddress(chain);
  if (!book) return null;
  const c = clientOf(chain);
  const who = (account ?? "0x0000000000000000000000000000000000000000") as Hex;
  const [mark, markedAt, nextQuote, nextDeal, insurance, balance, mineId, dealId] = await Promise.all([
    c.readContract({ address: book as Hex, abi, functionName: "mark" }),
    c.readContract({ address: book as Hex, abi, functionName: "markedAt" }),
    c.readContract({ address: book as Hex, abi, functionName: "nextQuote" }),
    c.readContract({ address: book as Hex, abi, functionName: "nextDeal" }),
    c.readContract({ address: book as Hex, abi, functionName: "insurance" }),
    account
      ? c.readContract({ address: BOOK[chain].token, abi: erc20, functionName: "balanceOf", args: [who] })
      : Promise.resolve(0n),
    account ? c.readContract({ address: book as Hex, abi, functionName: "liveQuote", args: [who] }) : Promise.resolve(0n),
    account ? c.readContract({ address: book as Hex, abi, functionName: "liveDeal", args: [who] }) : Promise.resolve(0n),
  ]);
  const qFrom = nextQuote > 20n ? nextQuote - 20n : 1n;
  const dFrom = nextDeal > 20n ? nextDeal - 20n : 1n;
  const quoteIds = nextQuote > 1n ? Array.from({ length: Number(nextQuote - qFrom) }, (_, i) => qFrom + BigInt(i)) : [];
  const dealIds = nextDeal > 1n ? Array.from({ length: Number(nextDeal - dFrom) }, (_, i) => dFrom + BigInt(i)) : [];
  const [quoteRows, dealRows] = await Promise.all([
    Promise.all(quoteIds.map((id) => c.readContract({ address: book as Hex, abi, functionName: "quotes", args: [id] }))),
    Promise.all(dealIds.map((id) => c.readContract({ address: book as Hex, abi, functionName: "deals", args: [id] }))),
  ]);
  const quotes = quoteRows
    .map((row, i) => asQuote(quoteIds[i], row))
    .filter((row): row is CoinQuote => row != null);
  const openDeals = dealIds
    .map((id, i) => ({ id, row: dealRows[i] }))
    .filter((item) => item.row[7]);
  const scores = await Promise.all(
    openDeals.map((item) => c.readContract({ address: book as Hex, abi, functionName: "pnlOf", args: [item.id] })),
  );
  const deals: CoinDeal[] = openDeals.map((item, i) => ({
    id: item.id.toString(),
    long: item.row[0],
    short: item.row[1],
    marginL: item.row[2],
    marginS: item.row[3],
    levL: Number(item.row[4]),
    levS: Number(item.row[5]),
    entry: item.row[6],
    pnl: scores[i][0],
    longOut: scores[i][1],
    shortOut: scores[i][2],
    longBad: scores[i][3],
    shortBad: scores[i][4],
  }));
  let mine = mineId > 0n ? quotes.find((row) => row.id === mineId.toString()) ?? null : null;
  if (mineId > 0n && !mine) {
    const row = await c.readContract({ address: book as Hex, abi, functionName: "quotes", args: [mineId] });
    mine = asQuote(mineId, row);
  }
  let deal = dealId > 0n ? deals.find((row) => row.id === dealId.toString()) ?? null : null;
  if (dealId > 0n && !deal) {
    const row = await c.readContract({ address: book as Hex, abi, functionName: "deals", args: [dealId] });
    const score = await c.readContract({ address: book as Hex, abi, functionName: "pnlOf", args: [dealId] });
    if (row[7]) {
      deal = {
        id: dealId.toString(),
        long: row[0],
        short: row[1],
        marginL: row[2],
        marginS: row[3],
        levL: Number(row[4]),
        levS: Number(row[5]),
        entry: row[6],
        pnl: score[0],
        longOut: score[1],
        shortOut: score[2],
        longBad: score[3],
        shortBad: score[4],
      };
    }
  }
  return {
    book,
    mark,
    markedAt: Number(markedAt),
    insurance,
    balance,
    mine,
    deal,
    quotes,
    risky: deals.filter((row) => row.longBad || row.shortBad),
  };
}

export function bemText(amount: bigint, digits = 4): string {
  const raw = formatUnits(amount, 8);
  const [whole, frac = ""] = raw.split(".");
  const cut = frac.slice(0, digits).replace(/0+$/, "");
  const head = Number(whole).toLocaleString("en-US");
  return cut ? `${head}.${cut}` : head;
}

export function usdText(price: bigint): string {
  const n = Number(formatUnits(price, 18));
  if (!Number.isFinite(n) || n <= 0) return "—";
  return n >= 1 ? n.toFixed(4) : n.toPrecision(4);
}
