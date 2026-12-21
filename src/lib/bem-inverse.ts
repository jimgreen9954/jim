import {
  createPublicClient,
  encodeAbiParameters,
  encodeFunctionData,
  formatUnits,
  hashTypedData,
  http,
  parseAbi,
  parseUnits,
  type Hex,
} from "viem";
import { BSC, BSC_SAFE, connectBsc } from "@/lib/bsc";
import { XLAYER, XLAYER_SAFE } from "@/lib/chain-marks";
import { CREATE_CALL, createCallData, createdAddress } from "@/lib/create-call";
import { INVERSE_BYTECODE } from "@/lib/inverse-bytecode";
import { OKB } from "@/lib/okb";
import { TAPE_BEM } from "@/lib/tape-pool";
import { connectXLayer } from "@/lib/xlayer";
import { ensureProvider, getProvider } from "@/lib/wallet";

export type CoinChain = "bsc" | "xlayer";

const PINNED = {
  bsc: "0x2653F1a63B6257994Ad2aEBcAd790A227707804f",
  xlayer: "0xF79b3DF60542C7e61bdfF5fEEE6B061075DeAcc9",
} as const;

export const OLD_INVERSE = {
  bsc: "0x9B3398EFE2Ed7EaFE584f2cca54Eb338028FA6BB",
  xlayer: "0xb1d133fE29255EB4Ac9B05d647d49cd7F05ff631",
} as const;

const DEAD_X = new Set([
  "0xb1d133fe29255eb4ac9b05d647d49cd7f05ff631",
  "0xd0580192e98ea6ceb9c7b6191ed2e27560911697",
  "0x521e98ba48e58d34293d9628e76c1b6e366906ff",
]);

const abi = parseAbi([
  "function coinBook() view returns (bool)",
  "function edition() view returns (uint8)",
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
  follows: boolean;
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
  if (typeof localStorage !== "undefined") {
    const saved = localStorage.getItem(`tapeliquid-inverse-${chain}`);
    if (saved && /^0x[0-9a-fA-F]{40}$/.test(saved) && !DEAD_X.has(saved.toLowerCase())) return saved;
  }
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
  await send(chain, from, book, data, 220_000n);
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
  await send(chain, from, book, data, 500_000n);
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
  await send(chain, from, book, data, 560_000n);
}

export async function closeInverse(chain: CoinChain, from: string, id: bigint) {
  const data = encodeFunctionData({ abi, functionName: "close", args: [id] });
  await send(chain, from, needBook(chain), data, 400_000n);
}

export async function liquidateInverse(chain: CoinChain, from: string, id: bigint) {
  const data = encodeFunctionData({ abi, functionName: "liquidate", args: [id] });
  await send(chain, from, needBook(chain), data, 420_000n);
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
    follows: await c
      .readContract({ address: book as Hex, abi, functionName: "edition" })
      .then((edition) => Number(edition) >= 2)
      .catch(() => false),
  };
}

const ZERO = "0x0000000000000000000000000000000000000000" as Hex;
const safeAbi = parseAbi([
  "function getOwners() view returns (address[])",
  "function nonce() view returns (uint256)",
  "function getTransactionHash(address to,uint256 value,bytes data,uint8 operation,uint256 safeTxGas,uint256 baseGas,uint256 gasPrice,address gasToken,address refundReceiver,uint256 _nonce) view returns (bytes32)",
  "function execTransaction(address to,uint256 value,bytes data,uint8 operation,uint256 safeTxGas,uint256 baseGas,uint256 gasPrice,address gasToken,address refundReceiver,bytes signatures) payable returns (bool)",
]);

function safeOf(chain: CoinChain) {
  return chain === "bsc"
    ? { chainId: 56, safe: BSC_SAFE, token: BSC.bem, pool: "0x3098D7A051045000d68eC0360753A40C8cABEa31" as Hex, bridge: ZERO }
    : {
        chainId: 196,
        safe: XLAYER_SAFE,
        token: TAPE_BEM,
        pool: "0x2CcF8aa17F5DF9Fb5D51C9de12135a913fF29f7A" as Hex,
        bridge: "0xe3BE6A0137f1b0602Fc1a4841686f43B340a5082" as Hex,
      };
}

export async function deployInverse(chain: CoinChain): Promise<string> {
  const spec = safeOf(chain);
  if (chain === "bsc") await connectBsc();
  else await connectXLayer();
  const eth = await ensureProvider();
  const from = (await eth.request({ method: "eth_accounts" })) as string[];
  const who = from[0];
  if (!who) throw new Error("nowallet");
  const args = encodeAbiParameters(
    [{ type: "address" }, { type: "address" }, { type: "uint8" }, { type: "address" }, { type: "address" }],
    [spec.token, spec.safe, 8, spec.pool, spec.bridge],
  );
  const init = `${INVERSE_BYTECODE}${args.slice(2)}` as Hex;
  const inner = createCallData(init);
  const owners = (await clientOf(chain).readContract({ address: spec.safe, abi: safeAbi, functionName: "getOwners" })).map((row) => row.toLowerCase());
  let hash: Hex;
  if (who.toLowerCase() === spec.safe.toLowerCase()) {
    hash = await send(chain, who, CREATE_CALL, inner, 3_000_000n);
  } else {
    if (!owners.includes(who.toLowerCase())) throw new Error("leader");
    const nonce = await clientOf(chain).readContract({ address: spec.safe, abi: safeAbi, functionName: "nonce" });
    const typed = hashTypedData({
      domain: { chainId: spec.chainId, verifyingContract: spec.safe },
      types: {
        SafeTx: [
          { name: "to", type: "address" },
          { name: "value", type: "uint256" },
          { name: "data", type: "bytes" },
          { name: "operation", type: "uint8" },
          { name: "safeTxGas", type: "uint256" },
          { name: "baseGas", type: "uint256" },
          { name: "gasPrice", type: "uint256" },
          { name: "gasToken", type: "address" },
          { name: "refundReceiver", type: "address" },
          { name: "nonce", type: "uint256" },
        ],
      },
      primaryType: "SafeTx",
      message: { to: CREATE_CALL, value: 0n, data: inner, operation: 0, safeTxGas: 0n, baseGas: 0n, gasPrice: 0n, gasToken: ZERO, refundReceiver: ZERO, nonce },
    });
    const onchain = await clientOf(chain).readContract({
      address: spec.safe,
      abi: safeAbi,
      functionName: "getTransactionHash",
      args: [CREATE_CALL, 0n, inner, 0, 0n, 0n, 0n, ZERO, ZERO, nonce],
    });
    if (onchain.toLowerCase() !== typed.toLowerCase()) throw new Error("revert");
    const storeKey = `tapeliquid-inverse-safe-${chain}-${nonce}-${typed}`;
    const bag = JSON.parse(localStorage.getItem(storeKey) || "{}") as Record<string, string>;
    if (!bag[who.toLowerCase()]) {
      const signed = (await eth.request({
        method: "eth_signTypedData_v4",
        params: [who, JSON.stringify({
          types: {
            EIP712Domain: [
              { name: "chainId", type: "uint256" },
              { name: "verifyingContract", type: "address" },
            ],
            SafeTx: [
              { name: "to", type: "address" },
              { name: "value", type: "uint256" },
              { name: "data", type: "bytes" },
              { name: "operation", type: "uint8" },
              { name: "safeTxGas", type: "uint256" },
              { name: "baseGas", type: "uint256" },
              { name: "gasPrice", type: "uint256" },
              { name: "gasToken", type: "address" },
              { name: "refundReceiver", type: "address" },
              { name: "nonce", type: "uint256" },
            ],
          },
          domain: { chainId: spec.chainId, verifyingContract: spec.safe },
          primaryType: "SafeTx",
          message: { to: CREATE_CALL, value: "0", data: inner, operation: 0, safeTxGas: "0", baseGas: "0", gasPrice: "0", gasToken: ZERO, refundReceiver: ZERO, nonce: nonce.toString() },
        })],
      })) as string;
      const hex = (signed.startsWith("0x") ? signed : `0x${signed}`).toLowerCase();
      const v = Number.parseInt(hex.slice(-2), 16);
      bag[who.toLowerCase()] = `${hex.slice(0, 130)}${(v < 27 ? v + 27 : v).toString(16).padStart(2, "0")}`;
      localStorage.setItem(storeKey, JSON.stringify(bag));
    }
    const ready = owners.filter((owner) => bag[owner]);
    if (ready.length < 2) throw new Error("second");
    const signatures = `0x${owners.filter((owner) => bag[owner]).sort().map((owner) => bag[owner].slice(2)).join("")}` as Hex;
    const exec = encodeFunctionData({
      abi: safeAbi,
      functionName: "execTransaction",
      args: [CREATE_CALL, 0n, inner, 0, 0n, 0n, 0n, ZERO, ZERO, signatures],
    });
    hash = await send(chain, who, spec.safe, exec, 3_000_000n);
  }
  const receipt = await clientOf(chain).waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (receipt.status !== "success") throw new Error("revert");
  const landed = createdAddress(receipt.logs);
  localStorage.setItem(`tapeliquid-inverse-${chain}`, landed);
  return landed;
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
