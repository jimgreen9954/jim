import {
  concat,
  createPublicClient,
  decodeEventLog,
  encodeAbiParameters,
  encodeFunctionData,
  fallback,
  formatUnits,
  getAddress,
  http,
  keccak256,
  parseAbi,
  parseAbiItem,
  parseUnits,
  stringToHex,
  type Hex,
} from "viem";
import { BSC, connectBsc, quoteExact, quoteUpBnb, quoteWithBnb, splitDeskFee } from "@/lib/bsc";
import { BSC_SAFE, TxPending, XLAYER_SAFE } from "@/lib/chain-marks";
import { FAB, FAB_BEM, quoteFab, swapFab } from "@/lib/fab";
import { OKB, quoteBemOkb } from "@/lib/okb";
import { CIRCUIT_SPLIT, placeShare, readShareBook, readShareOrders } from "@/lib/circuit-split";
import { RED_DESK_BYTECODE } from "@/lib/red-desk-artifact";
import { RED_PERP_BYTECODE } from "@/lib/red-perp-artifact";
import { RED_PACKET_ABI, RED_PACKET_BYTECODE } from "@/lib/red-packet-artifact";
import { RED_OPEN_ABI, RED_OPEN_BYTECODE } from "@/lib/red-packet-open-artifact";
import { RED_NEXT_ABI, RED_NEXT_BYTECODE } from "@/lib/red-packet-next-artifact";
import { RED_TAI_NEXT_BYTECODE } from "@/lib/red-next-tai-artifact";
import { RED_TAI_PERP_BYTECODE } from "@/lib/red-perp-tai-artifact";
import { RED_BOOTH_ABI, RED_BOOTH_BYTECODE } from "@/lib/red-booth-artifact";
import { RED_STAMP_BYTECODE } from "@/lib/red-stamp-artifact";
import { STOCKS } from "@/lib/stocks";
import { TAPE_BEM, TAPE_TOKEN, TAPE_USDT } from "@/lib/tape-pool";
import { OPEN_POOL } from "@/lib/tape-open-swap";
import { BSC_REBATE, FAB_COIN_BOOK, KNOWN_XPERP, TAPE_COIN_BOOK, UP_COIN_BOOK } from "@/lib/perp";
import { TAI_TOKEN, quoteTaiPoolSell, quoteTaiPoolUsdt } from "@/lib/tai-official";
import { TAI_BOOK } from "@/lib/tai-ship";
import { connectXLayer } from "@/lib/xlayer";
import { ensureProvider, parseChainId, switchDeskChain } from "@/lib/wallet";

export type GiftChain = "xlayer" | "bsc";
export type GiftLane = "official" | "volunteer";

const ZERO = "0x0000000000000000000000000000000000000000" as Hex;
const FACTORY = "0x4e59b44847b379578588920cA78FbF26c0B4956C" as Hex;
const SALT_TEXT = new TextEncoder().encode("TAPELIQUID-red-v8");
const saltHex = keccak256(`0x${[...SALT_TEXT].map((b) => b.toString(16).padStart(2, "0")).join("")}`);

function saltFor(lane: GiftLane): Hex {
  if (lane === "official") return saltHex;
  const text = new TextEncoder().encode("TAPELIQUID-red-volunteer-v8");
  return keccak256(`0x${[...text].map((b) => b.toString(16).padStart(2, "0")).join("")}`);
}

const DESK = {
  bsc: { router: BSC.router, quote: BSC.usdt, wrapped: BSC.wbnb, tapePool: ZERO, tapeQuote: ZERO, tapeToken: ZERO, tapeBem: ZERO, scale: 10n ** 12n, kind: 0 },
  xlayer: { router: OKB.router, quote: OKB.usdt, wrapped: OKB.wokb, tapePool: OPEN_POOL, tapeQuote: TAPE_USDT, tapeToken: TAPE_TOKEN, tapeBem: TAPE_BEM, scale: 1n, kind: 1 },
} as const;

const X_BEM_BOOK = KNOWN_XPERP as Hex;
const BSC_BEM_BOOK = BSC_REBATE as Hex;
const X_FAB_BOOK = FAB_COIN_BOOK;
const X_TAPE_BOOK = TAPE_COIN_BOOK;
const BSC_UP_BOOK = UP_COIN_BOOK;
const USDT0 = "0x779Ded0c9e1022225f8E0630b35a9b54bE713736" as Hex;
const TAPE = "0x8f2d517D3d62019CD8D7F08ae178Be05BBb6EBE3" as Hex;
const X_BEM = "0x60e62Efa9405d6873C5deaBD4E6CC91c25363952" as Hex;

export type GiftAsset = { id: string; zh: string; en: string; token: Hex; decimals: number };

export const GIFT_ASSETS: Record<GiftChain, GiftAsset[]> = {
  xlayer: [
    { id: "okb", zh: "OKB", en: "OKB", token: ZERO, decimals: 18 },
    { id: "tape", zh: "TAPE", en: "TAPE", token: TAPE, decimals: 8 },
    { id: "bem", zh: "BEM", en: "BEM", token: X_BEM, decimals: 8 },
    { id: "fab", zh: "FAB现货", en: "FAB spot", token: FAB, decimals: 8 },
    { id: "hash", zh: "TAPE算力", en: "TAPE hash", token: CIRCUIT_SPLIT, decimals: 0 },
    { id: "usdt", zh: "USDT0", en: "USDT0", token: USDT0, decimals: 6 },
  ],
  bsc: [
    { id: "bnb", zh: "BNB", en: "BNB", token: ZERO, decimals: 18 },
    { id: "bem", zh: "BEM", en: "BEM", token: BSC.bem, decimals: 8 },
    { id: "up", zh: "UP现货", en: "UP spot", token: BSC.up, decimals: 18 },
    { id: "tai", zh: "TAI现货", en: "TAI spot", token: TAI_TOKEN, decimals: 18 },
    { id: "usdt", zh: "USDT", en: "USDT", token: BSC.usdt, decimals: 18 },
    { id: "btc", zh: "比特币", en: "BTC", token: BSC.btcb, decimals: 18 },
    { id: "xau", zh: "黄金", en: "Gold", token: BSC.xaut, decimals: 6 },
    { id: "spy", zh: "标普500", en: "S&P 500", token: STOCKS.spy.token as Hex, decimals: 18 },
    { id: "eth", zh: "ETH", en: "ETH", token: BSC.eth, decimals: 18 },
  ],
};

export function giftTasks(chain: GiftChain): GiftAsset[] {
  const spot = GIFT_ASSETS[chain].filter((row) => row.id !== "usdt" && row.id !== "okb" && row.id !== "bnb");
  if (chain === "xlayer") {
    return [
      ...spot,
      { id: "bemperp", zh: "BEM合约", en: "BEM perp", token: X_BEM_BOOK, decimals: 6 },
      { id: "fabperp", zh: "FAB合约", en: "FAB perp", token: X_FAB_BOOK, decimals: 6 },
      { id: "tapeperp", zh: "TAPE合约", en: "TAPE perp", token: X_TAPE_BOOK, decimals: 6 },
    ];
  }
  return [
    ...spot,
    { id: "bemperp", zh: "BEM合约", en: "BEM perp", token: BSC_BEM_BOOK, decimals: 18 },
    { id: "upperp", zh: "UP合约", en: "UP perp", token: BSC_UP_BOOK, decimals: 18 },
    { id: "taiperp", zh: "TAI合约", en: "TAI perp", token: TAI_BOOK, decimals: 18 },
  ];
}

const xClient = createPublicClient({
  transport: fallback([
    http("https://rpc.xlayer.tech", { timeout: 12_000 }),
    http("https://xlayerrpc.okx.com", { timeout: 12_000 }),
  ]),
});
const bscClient = createPublicClient({
  transport: fallback([
    http("https://bsc-dataseed.binance.org", { timeout: 12_000 }),
    http("https://bsc.publicnode.com", { timeout: 12_000 }),
  ]),
});
const erc20 = parseAbi([
  "function allowance(address,address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
  "function balanceOf(address) view returns (uint256)",
]);

export function giftDeployer(chain: GiftChain): Hex {
  return chain === "xlayer" ? XLAYER_SAFE : BSC_SAFE;
}

function initOf(chain: GiftChain, lane: GiftLane = "official"): Hex {
  const cfg = DESK[chain];
  if (lane === "volunteer") {
    const args = encodeAbiParameters(
      [{ type: "address" }, { type: "address" }, { type: "address" }, { type: "address" }, { type: "address" }, { type: "address" }, { type: "address" }, { type: "uint256" }, { type: "uint8" }],
      [cfg.router, cfg.quote, cfg.wrapped, cfg.tapePool, cfg.tapeQuote, cfg.tapeToken, cfg.tapeBem, cfg.scale, cfg.kind],
    );
    return `${RED_OPEN_BYTECODE}${args.slice(2)}`;
  }
  const args = encodeAbiParameters(
    [{ type: "address" }, { type: "address" }, { type: "address" }, { type: "address" }, { type: "address" }, { type: "address" }, { type: "address" }, { type: "address" }, { type: "uint256" }, { type: "uint8" }],
    [giftDeployer(chain), cfg.router, cfg.quote, cfg.wrapped, cfg.tapePool, cfg.tapeQuote, cfg.tapeToken, cfg.tapeBem, cfg.scale, cfg.kind],
  );
  return `${RED_PACKET_BYTECODE}${args.slice(2)}`;
}

function predict(chain: GiftChain, lane: GiftLane = "official"): Hex {
  const hash = keccak256(concat(["0xff", FACTORY, saltFor(lane), keccak256(initOf(chain, lane))]));
  return getAddress(`0x${hash.slice(-40)}`);
}

export function packetOf(chain: GiftChain, lane: GiftLane = "official"): Hex {
  return predict(chain, lane);
}

export const RED_PACKET: Record<GiftChain, Hex> = {
  xlayer: predict("xlayer", "official"),
  bsc: predict("bsc", "official"),
};

function client(chain: GiftChain) {
  return chain === "xlayer" ? xClient : bscClient;
}

export function sgDay(ts = Math.floor(Date.now() / 1000)): number {
  return Math.floor((ts + 8 * 3600) / 86400);
}

export function sgLeft(now = Date.now()): number {
  const next = (Math.floor((now + 8 * 3600_000) / 86_400_000) + 1) * 86_400_000 - 8 * 3600_000;
  return Math.max(0, next - now);
}

export function sgClock(ms: number): string {
  const s = Math.ceil(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return [h, m, sec].map((n) => String(n).padStart(2, "0")).join(":");
}

export function markDeskFill(chain: GiftChain, account?: string, leg?: "spot" | "perp", usd?: number, assetId?: string) {
  try {
    localStorage.setItem(`tl-red-fill:${chain}:${sgDay()}`, "1");
    if (account && leg && usd && usd > 0 && assetId) addAssetVolume(chain, account, assetId, leg, usd);
  } catch {
    /* ignore */
  }
}

export function addAssetVolume(chain: GiftChain, account: string, assetId: string, leg: "spot" | "perp", usd: number) {
  if (!account || !assetId || !(usd > 0)) return;
  const book = readAssetBook(chain, account);
  const row = book[assetId] ?? { spot: 0, perp: 0 };
  row[leg] = Math.round((row[leg] + usd) * 100) / 100;
  book[assetId] = row;
  localStorage.setItem(assetKey(chain, account), JSON.stringify(book));
}

export function readAssetVolume(chain: GiftChain, account: string | null, assetId: string): { spot: number; perp: number } {
  if (!account || !assetId) return { spot: 0, perp: 0 };
  const row = readAssetBook(chain, account)[assetId];
  return { spot: Number(row?.spot) || 0, perp: Number(row?.perp) || 0 };
}

function readAssetBook(chain: GiftChain, account: string): Record<string, { spot: number; perp: number }> {
  try {
    const raw = localStorage.getItem(assetKey(chain, account));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, { spot?: number; perp?: number }>;
    const book: Record<string, { spot: number; perp: number }> = {};
    for (const [id, row] of Object.entries(parsed)) book[id] = { spot: Number(row?.spot) || 0, perp: Number(row?.perp) || 0 };
    return book;
  } catch {
    return {};
  }
}

function assetKey(chain: GiftChain, account: string) {
  return `tl-red-asset:${chain}:${sgDay()}:${account.toLowerCase()}`;
}

export function taskAsset(chain: GiftChain, hi: bigint): GiftAsset | null {
  if (hi === 1n) return GIFT_ASSETS[chain].find((row) => row.token === ZERO) ?? null;
  if (hi <= 1n) return null;
  try {
    const addr = getAddress(`0x${hi.toString(16).padStart(40, "0")}`);
    return giftTasks(chain).find((row) => row.token.toLowerCase() === addr.toLowerCase()) ?? null;
  } catch {
    return null;
  }
}

export function taskStake(chain: GiftChain, hi: bigint): { token: Hex; decimals: number; symbol: string; perp: boolean } {
  const task = taskAsset(chain, hi);
  if (task?.id.endsWith("perp")) {
    return {
      token: chain === "bsc" ? BSC.usdt : USDT0,
      decimals: task.decimals,
      symbol: chain === "bsc" ? "USDT" : "USDT0",
      perp: true,
    };
  }
  return { token: ZERO, decimals: 18, symbol: chain === "bsc" ? "BNB" : "OKB", perp: false };
}

export function taskLine(
  chain: GiftChain,
  hi: bigint,
  spotNeed: bigint,
  perpNeed: bigint,
  gate: number,
  zh: boolean,
  received = "",
): string {
  const task = taskAsset(chain, hi);
  const raw = spotNeed > perpNeed ? spotNeed : perpNeed;
  const buy = Number(formatUnits(raw, 18));
  const name = task ? (zh ? task.zh : task.en) : "";
  const verbBuy = gate !== 1;
  const unit = chain === "bsc" ? "BNB" : "OKB";
  if (task?.id.endsWith("perp")) {
    const margin = Number(formatUnits(raw, task.decimals));
    if (!(margin > 0)) return zh ? "还没写下保证金" : "No margin yet";
    const shown = margin.toLocaleString("en-US", { maximumFractionDigits: 6 });
    const cash = chain === "bsc" ? "USDT" : "USDT0";
    const side = verbBuy ? (zh ? "做多" : "long") : zh ? "做空" : "short";
    return zh
      ? `在${name}成交一笔${side}，保证金至少 ${shown} ${cash}。必须是这份红包发出之后的新成交，完成之后才能领取。`
      : `Fill one ${side} on ${name}, margin at least ${shown} ${cash}, opened after this packet. Then it can be claimed.`;
  }
  if (!name || !(buy > 0)) return zh ? "还没选要兑换的币" : "No coin yet";
  const shown = buy.toLocaleString("en-US", { maximumFractionDigits: 6 });
  const got = received ? (zh ? `约 ${received} ${name}` : `about ${received} ${name}`) : name;
  const tail = zh
    ? "完成这笔兑换之后，才能领取红包。"
    : "Finish this swap before the packet can be claimed.";
  if (task?.id === "fab")
    return zh
      ? verbBuy
        ? `在 FAB/BEM 现货用 BEM 买入 FAB，规模约 ${shown} OKB，约得 ${got}。${tail}`
        : `在 FAB/BEM 现货把 FAB 卖成 BEM，换回约 ${shown} OKB。${tail}`
      : verbBuy
        ? `Buy FAB with BEM on FAB/BEM spot, about ${shown} OKB, for ${got}. ${tail}`
        : `Sell FAB for BEM on FAB/BEM spot, back to about ${shown} OKB. ${tail}`;
  if (task?.id === "hash")
    return zh
      ? `在 TAPE 算力现货按盘口挂 1 份${verbBuy ? "买单" : "卖单"}。${tail}`
      : `Place one ${verbBuy ? "bid" : "ask"} on TAPE hash spot. ${tail}`;
  if (task?.id === "up")
    return zh
      ? verbBuy
        ? `在 UP 现货用 ${shown} BNB 买入 ${got}。${tail}`
        : `在 UP 现货卖出 ${got}，换回 ${shown} BNB。${tail}`
      : verbBuy
        ? `Buy ${got} with ${shown} BNB on UP spot. ${tail}`
        : `Sell ${got} for ${shown} BNB on UP spot. ${tail}`;
  if (task?.id === "tai")
    return zh
      ? verbBuy
        ? `在 TAI 现货用 ${shown} BNB 买入。马上到账的是一半，另一半按 14 天留在红包合约上。${tail}`
        : `在 TAI 现货卖出，换回 ${shown} BNB。${tail}`
      : verbBuy
        ? `Buy TAI with ${shown} BNB. Half arrives now. The other half vests on the packet for 14 days. ${tail}`
        : `Sell TAI for ${shown} BNB. ${tail}`;
  if (!verbBuy)
    return zh
      ? `卖出 ${got}，换回 ${shown} ${unit}。${tail}`
      : `Sell ${got} for ${shown} ${unit}. ${tail}`;
  return zh
    ? `用 ${shown} ${unit} 兑换 ${got}。${tail}`
    : `Swap ${shown} ${unit} for ${got}. ${tail}`;
}

export function addDeskVolume(chain: GiftChain, account: string, leg: "spot" | "perp", usd: number) {
  if (!account || !(usd > 0)) return;
  const prev = readDeskVolume(chain, account);
  prev[leg] = Math.round((prev[leg] + usd) * 100) / 100;
  localStorage.setItem(volKey(chain, account), JSON.stringify(prev));
}

export function readDeskVolume(chain: GiftChain, account: string | null): { spot: number; perp: number } {
  if (!account) return { spot: 0, perp: 0 };
  try {
    const raw = localStorage.getItem(volKey(chain, account));
    if (!raw) return { spot: 0, perp: 0 };
    const parsed = JSON.parse(raw) as { spot?: number; perp?: number };
    return { spot: Number(parsed.spot) || 0, perp: Number(parsed.perp) || 0 };
  } catch {
    return { spot: 0, perp: 0 };
  }
}

function volKey(chain: GiftChain, account: string) {
  return `tl-red-vol:${chain}:${sgDay()}:${account.toLowerCase()}`;
}

export function needUsd(raw: bigint): number {
  return Number(raw) / 1e6;
}

export function meetsVolume(gate: number, spotNeed: bigint, perpNeed: bigint, vol: { spot: number; perp: number }): boolean {
  const spot = needUsd(spotNeed);
  const perp = needUsd(perpNeed);
  if (spot <= 0 && perp <= 0) return false;
  const spotOk = spot <= 0 || vol.spot + 1e-9 >= spot;
  const perpOk = perp <= 0 || vol.perp + 1e-9 >= perp;
  if (gate === 1) return spotOk && perpOk;
  return (spot > 0 && vol.spot + 1e-9 >= spot) || (perp > 0 && vol.perp + 1e-9 >= perp);
}

export function filledToday(chain: GiftChain): boolean {
  try {
    return localStorage.getItem(`tl-red-fill:${chain}:${sgDay()}`) === "1";
  } catch {
    return false;
  }
}

export function rememberClaim(lane: GiftLane = "official") {
  try {
    localStorage.setItem(lane === "official" ? "tl-red-claimed" : "tl-red-claimed:volunteer", String(sgDay()));
  } catch {
    /* ignore */
  }
}

export function claimedHere(lane: GiftLane = "official"): boolean {
  try {
    const key = lane === "official" ? "tl-red-claimed" : "tl-red-claimed:volunteer";
    return localStorage.getItem(key) === String(sgDay());
  } catch {
    return false;
  }
}

function namedRevert(text: string, known: string[]): string | null {
  const marked = text.match(/reason:\s*([A-Za-z][A-Za-z0-9_]*)/);
  if (marked && known.includes(marked[1])) return marked[1];
  const line = text.match(/following reason:\s*[\r\n]+\s*([A-Za-z][A-Za-z0-9_]*)/);
  if (line && known.includes(line[1])) return line[1];
  return known.find((item) => text === item || text.includes(`: ${item}`)) ?? null;
}

async function send(chain: GiftChain, from: string, to: Hex, data: Hex, value = 0n): Promise<Hex> {
  const eth = await ensureProvider();
  const want = chain === "bsc" ? 56 : 196;
  let id: number | null = null;
  try {
    id = parseChainId(await eth.request({ method: "eth_chainId" }));
  } catch {
    id = null;
  }
  if (id !== want) {
    try {
      await switchDeskChain(want);
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      if (message === "nowallet") throw err;
      const again = parseChainId(await eth.request({ method: "eth_chainId" }).catch(() => null));
      if (again !== want) throw new Error(want === 196 ? "xlayer" : "bsc");
    }
    throw new Error("switched");
  }
  let gas: Hex;
  try {
    const est = await client(chain).estimateGas({ account: from as Hex, to, data, value });
    gas = `0x${((est * 12n) / 10n).toString(16)}`;
  } catch (err) {
    const text = err instanceof Error ? err.message : "";
    if (/exceeds the balance|insufficient funds|OutOfFunds/i.test(text)) throw new Error("funds");
    if (/rival/i.test(text)) throw new Error("rival");
    const known = ["deployer", "creator", "amount", "life", "mode", "range", "packets", "dust", "rule", "late", "empty", "day", "cap", "early", "credit", "token", "native", "bot", "pace", "task", "buy", "fee", "pull", "prize", "closed", "begun", "desk", "placed", "rival", "hold", "open", "used", "code", "begin"];
    const hit = namedRevert(text, known);
    if (hit) throw new Error(hit);
    throw new Error("net");
  }
  return (await eth.request({
    method: "eth_sendTransaction",
    params: [{ from, to, data, value: `0x${value.toString(16)}`, gas }],
  })) as Hex;
}

async function preflight(chain: GiftChain, from: string, to: Hex, data: Hex, value = 0n) {
  let timer = 0;
  const slow = new Promise<"slow">((resolve) => {
    timer = window.setTimeout(() => resolve("slow"), 250);
  });
  const call = client(chain).call({ to, data, account: from as Hex, value }).then(() => "ok" as const).catch((err: unknown) => err);
  try {
    const which = await Promise.race([call, slow]);
    if (which === "ok" || which === "slow") return;
    const text = which instanceof Error ? which.message : "";
    if (/exceeds the balance|insufficient funds|OutOfFunds/i.test(text)) throw new Error("funds");
    const known = ["deployer", "creator", "amount", "life", "mode", "range", "packets", "dust", "rule", "late", "empty", "day", "cap", "early", "credit", "token", "native", "bot", "pace", "task", "buy", "fee", "pull", "prize", "closed", "desk", "placed", "owed", "used", "code", "safe", "rival", "hold", "open", "begin"];
    const hit = namedRevert(text, known);
    throw new Error(hit ?? "revert");
  } finally {
    window.clearTimeout(timer);
  }
}
async function wait(chain: GiftChain, hash: Hex) {
  try {
    const receipt = await client(chain).waitForTransactionReceipt({ hash, timeout: 120_000 });
    if (receipt.status !== "success") throw new Error("revert");
  } catch (err) {
    if (err instanceof Error && err.message === "revert") throw err;
    throw new TxPending(hash);
  }
}

export async function redCode(chain: GiftChain, lane: GiftLane = "official"): Promise<boolean> {
  const code = await client(chain).getBytecode({ address: packetOf(chain, lane) });
  return Boolean(code && code !== "0x");
}

export async function deployRed(chain: GiftChain, lane: GiftLane = "official"): Promise<Hex> {
  if (await redCode(chain, lane)) return packetOf(chain, lane);
  const from = chain === "xlayer" ? await connectXLayer() : await connectBsc();
  if (lane === "official" && from.toLowerCase() !== giftDeployer(chain).toLowerCase()) throw new Error("safe");
  if (lane === "volunteer" && from.toLowerCase() !== giftDeployer(chain).toLowerCase()) throw new Error("safe");
  const hash = await send(chain, from, FACTORY, concat([saltFor(lane), initOf(chain, lane)]));
  await wait(chain, hash);
  if (!(await redCode(chain, lane))) throw new Error("deploy");
  return packetOf(chain, lane);
}

const BOOTH_SALT = keccak256(`0x${[...new TextEncoder().encode("TAPELIQUID-booth-v1")].map((b) => b.toString(16).padStart(2, "0")).join("")}`);

export function boothOf(chain: GiftChain): Hex {
  const hash = keccak256(concat(["0xff", FACTORY, BOOTH_SALT, keccak256(RED_BOOTH_BYTECODE)]));
  return getAddress(`0x${hash.slice(-40)}`);
}

export const RED_STAMP = "0x30E48e1FA7B8FF93E213814d7EA3BbF35B28731A" as Hex;
const STAMP_SALT = keccak256(stringToHex("TAPELIQUID-red-stamp-v1"));
const stampAbi = parseAbi([
  "function ok(bytes32) view returns (bool)",
  "function allow(bytes32)",
  "function revoke(bytes32)",
]);
const RETIRED_PERP: Record<GiftChain, Hex[]> = {
  bsc: [
    "0xf3e39c896ea131c4ef93fa17f4d289f01cb2ca709e455d6ab545e5cf4a9de638",
    "0x9b2eefca769b0112c3820bb18ff61002d4e71dc5ff014bf78d16f3a1fd650cfb",
    "0xbcf49f6ed15431bc60316cfd16381371ff651eb23d27e3244a69a40d12bd857a",
  ],
  xlayer: [
    "0xfd5cdb793998f74254bef092e420d5aedface9f11d84827670faf8ed9954b88a",
    "0x4569d669767795846444bd7fac928d111a18f59e69dea573631e97f780edbe6a",
    "0x02f01c1b0db05a210053e4c1d8bb7b7509753a44ce09f0b95741becedb0d561d",
  ],
};

/** True once this chain's multisig has allowed the current perp-packet code. */
export async function stampReady(chain: GiftChain): Promise<boolean> {
  return (await stampStep(chain)) === "allowed";
}

/** True after the BSC multisig allows the TAI-only perp packet. BEM and UP do not use this hash. */
export async function taiStampReady(): Promise<boolean> {
  try {
    const code = await client("bsc").getBytecode({ address: RED_STAMP });
    if (!code || code === "0x") return false;
    return await client("bsc").readContract({ address: RED_STAMP, abi: stampAbi, functionName: "ok", args: [TAI_PERP_CODE] });
  } catch {
    return false;
  }
}

/** One allow, only from the BSC multisig, only for the TAI perp packet code. */
export async function allowTaiPerpCode(from: string): Promise<void> {
  if (from.toLowerCase() !== giftDeployer("bsc").toLowerCase()) throw new Error("safe");
  const data = encodeFunctionData({ abi: stampAbi, functionName: "allow", args: [TAI_PERP_CODE] });
  await preflight("bsc", from, RED_STAMP, data);
  await wait("bsc", await send("bsc", from, RED_STAMP, data));
}

/** none: not deployed. placed: code is there, this version is not allowed yet. */
export async function stampStep(chain: GiftChain): Promise<"none" | "placed" | "allowed"> {
  const code = await client(chain).getBytecode({ address: RED_STAMP });
  if (!code || code === "0x") return "none";
  try {
    const ok = await client(chain).readContract({ address: RED_STAMP, abi: stampAbi, functionName: "ok", args: [RED_PERP_CODE[chain]] });
    return ok ? "allowed" : "placed";
  } catch {
    return "placed";
  }
}

/** Deploy the fill record, or allow this version. The second step is a separate signature. */
export async function placeStamp(chain: GiftChain, from: string): Promise<"deployed" | "allowed"> {
  if (from.toLowerCase() !== giftDeployer(chain).toLowerCase()) throw new Error("safe");
  const code = await client(chain).getBytecode({ address: RED_STAMP });
  if (!code || code === "0x") {
    const hash = await send(chain, from, FACTORY, concat([STAMP_SALT, RED_STAMP_BYTECODE]));
    await wait(chain, hash);
    return "deployed";
  }
  const data = encodeFunctionData({ abi: stampAbi, functionName: "allow", args: [RED_PERP_CODE[chain]] });
  await preflight(chain, from, RED_STAMP, data);
  const hash = await send(chain, from, RED_STAMP, data);
  await wait(chain, hash);
  return "allowed";
}

/** Allow this version if it is not already, then stop any older one that is still allowed. */
export async function shipPerpCode(chain: GiftChain, from: string): Promise<void> {
  if (from.toLowerCase() !== giftDeployer(chain).toLowerCase()) throw new Error("safe");
  const live = client(chain);
  const allowed = await live.readContract({ address: RED_STAMP, abi: stampAbi, functionName: "ok", args: [RED_PERP_CODE[chain]] });
  if (!allowed) {
    const allowData = encodeFunctionData({ abi: stampAbi, functionName: "allow", args: [RED_PERP_CODE[chain]] });
    await preflight(chain, from, RED_STAMP, allowData);
    await wait(chain, await send(chain, from, RED_STAMP, allowData));
  }
  for (const code of RETIRED_PERP[chain]) {
    const on = await live.readContract({ address: RED_STAMP, abi: stampAbi, functionName: "ok", args: [code] });
    if (!on) continue;
    const data = encodeFunctionData({ abi: stampAbi, functionName: "revoke", args: [code] });
    await preflight(chain, from, RED_STAMP, data);
    await wait(chain, await send(chain, from, RED_STAMP, data));
  }
}

const notedAbi = parseAbi(["function noted(uint256) view returns (uint256)"]);

/** Unix time this wallet's newest qualifying fill was noted. 0 if it is not waiting. */
export async function perpNoted(
  chain: GiftChain,
  pool: Hex,
  from: string,
  hi: bigint,
  gate: number,
  need: bigint,
  cursor: bigint,
): Promise<number> {
  if (hi === 0n || need <= 0n) return 0;
  const book = getAddress(`0x${hi.toString(16).padStart(40, "0")}`);
  const found = await scanPerpDeal(chain, book, from, gate, need, cursor);
  if (typeof found !== "bigint") return 0;
  try {
    const at = await client(chain).readContract({ address: pool, abi: notedAbi, functionName: "noted", args: [found] });
    return Number(at);
  } catch {
    return 0;
  }
}

export type PerpRedPhase = "note" | "wait" | "claim";

/** The live perp packet on this book, if this wallet can register or claim it. */
export async function perpRedState(
  chain: GiftChain,
  book: Hex,
  from: string,
): Promise<{ pool: Hex; lane: GiftLane; phase: PerpRedPhase; readyAt: number } | null> {
  const rows = await readSpawned(chain, from);
  const now = Math.floor(Date.now() / 1000);
  const day = BigInt(sgDay());
  for (const row of rows) {
    if (!taskStake(chain, row.hi).perp) continue;
    let bookAddr: Hex;
    try {
      bookAddr = getAddress(`0x${row.hi.toString(16).padStart(40, "0")}`);
    } catch {
      continue;
    }
    if (bookAddr.toLowerCase() !== book.toLowerCase()) continue;
    if (row.endsAt > 0n && Number(row.endsAt) <= now) continue;
    if (row.lastDay === day || row.tradedDay === day) continue;
    if (row.packetsLeft <= 0n) continue;
    if ((await perpCode(chain, row.address)) !== "new") continue;
    const need = row.spotNeed > row.perpNeed ? row.spotNeed : row.perpNeed;
    const found = await scanPerpDeal(chain, bookAddr, from, row.gate, need, row.lo);
    if (typeof found !== "bigint") continue;
    const noted = await perpNoted(chain, row.address, from, row.hi, row.gate, need, row.lo);
    if (noted <= 0) return { pool: row.address, lane: row.lane, phase: "note", readyAt: 0 };
    const readyAt = noted + 300;
    if (now < readyAt) return { pool: row.address, lane: row.lane, phase: "wait", readyAt };
    return { pool: row.address, lane: row.lane, phase: "claim", readyAt };
  }
  return null;
}

async function perpCode(chain: GiftChain, pool: Hex): Promise<"new" | "old" | "other"> {
  try {
    const on = await client(chain).readContract({
      address: pool,
      abi: parseAbi(["function perp() view returns (bool)"]),
      functionName: "perp",
    });
    if (!on) return "other";
  } catch {
    return "other";
  }
  const code = await client(chain).getBytecode({ address: pool });
  if (!code || code === "0x") return "old";
  const hash = keccak256(code);
  if (hash === RED_PERP_CODE[chain] || hash === TAI_PERP_CODE) return "new";
  return "old";
}

function nextInit(chain: GiftChain): Hex {
  const cfg = DESK[chain];
  const args = encodeAbiParameters(
    [{ type: "address" }, { type: "address" }, { type: "address" }, { type: "address" }, { type: "address" }, { type: "address" }, { type: "address" }, { type: "uint256" }, { type: "uint8" }],
    [cfg.router, cfg.quote, cfg.wrapped, cfg.tapePool, cfg.tapeQuote, cfg.tapeToken, cfg.tapeBem, cfg.scale, cfg.kind],
  );
  return `${RED_NEXT_BYTECODE}${args.slice(2)}`;
}

function predictSpawn(chain: GiftChain, index: bigint, init: Hex = nextInit(chain)): Hex {
  const salt = keccak256(encodeAbiParameters([{ type: "uint256" }], [index]));
  const hash = keccak256(concat(["0xff", boothOf(chain), salt, keccak256(init)]));
  return getAddress(`0x${hash.slice(-40)}`);
}

const DESK_SALT = keccak256(stringToHex("TAPELIQUID-red-desk-v1"));
const deskAbi = parseAbi([
  "function desk() view returns (bool)",
  "function used(uint64) view returns (bool)",
]);
const orderAbi = parseAbi([
  "function orders(uint64 id) view returns (address user, uint256 tokenId, bool bid, uint128 price, uint128 size, uint128 left, uint256 prev, uint256 next)",
]);

export function deskInit(): Hex {
  const args = encodeAbiParameters([{ type: "address" }], [XLAYER_SAFE]);
  return `${RED_DESK_BYTECODE}${args.slice(2)}` as Hex;
}

function perpInit(chain: GiftChain): Hex {
  const args = encodeAbiParameters([{ type: "address" }], [giftDeployer(chain)]);
  return `${RED_PERP_BYTECODE}${args.slice(2)}` as Hex;
}

function taiPerpInit(): Hex {
  const args = encodeAbiParameters([{ type: "address" }], [giftDeployer("bsc")]);
  return `${RED_TAI_PERP_BYTECODE}${args.slice(2)}` as Hex;
}

function taiSpotInit(): Hex {
  return `${RED_TAI_NEXT_BYTECODE}${nextInit("bsc").slice(RED_NEXT_BYTECODE.length)}` as Hex;
}

const RED_DESK_LIVE = "0xB49E7788C29E03BEF071D2d70b9f4Bd7f8379271" as Hex;

export function redDeskAddress(): Hex {
  const init = deskInit();
  const hash = keccak256(concat(["0xff", FACTORY, DESK_SALT, keccak256(init)]));
  return getAddress(`0x${hash.slice(-40)}`);
}

export async function deskLive(): Promise<boolean> {
  for (const addr of [RED_DESK_LIVE, redDeskAddress()]) {
    const code = await xClient.getBytecode({ address: addr });
    if (code && code !== "0x") return true;
  }
  return false;
}

export async function deployDesk(from: string): Promise<Hex> {
  const addr = redDeskAddress();
  if (await deskLive()) return addr;
  if (from.toLowerCase() !== XLAYER_SAFE.toLowerCase()) throw new Error("fee");
  const hash = await send("xlayer", from, FACTORY, concat([DESK_SALT, deskInit()]));
  await wait("xlayer", hash);
  if (!(await deskLive())) throw new Error("deploy");
  return addr;
}

async function isDeskPacket(chain: GiftChain, pool: Hex): Promise<boolean> {
  try {
    return await client(chain).readContract({ address: pool, abi: deskAbi, functionName: "desk" });
  } catch {
    return false;
  }
}

export async function boothReady(chain: GiftChain): Promise<boolean> {
  const code = await client(chain).getBytecode({ address: boothOf(chain) });
  return Boolean(code && code !== "0x");
}

export async function readSpawned(chain: GiftChain, account: string | null): Promise<RedRule[]> {
  const booth = boothOf(chain);
  const live = client(chain);
  const code = await live.getBytecode({ address: booth });
  if (!code || code === "0x") return [];
  const count = await live.readContract({ address: booth, abi: RED_BOOTH_ABI, functionName: "count" });
  if (count === 0n) return [];
  const ids: bigint[] = [];
  const newest = count > 16n ? 16n : count;
  for (let i = 0n; i < newest; i++) ids.push(count - 1n - i);
  const listed = await live.multicall({
    allowFailure: true,
    multicallAddress: "0xcA11bde05977b3631167028862bE2a173976CA11",
    contracts: ids.map((i) => ({ address: booth, abi: RED_BOOTH_ABI, functionName: "packets" as const, args: [i] })),
  });
  const pools = listed.flatMap((row) => (row.status === "success" && row.result ? [row.result as Hex] : []));
  let failed = 0;
  const loaded = await mapLimited(pools, 4, async (pool) => {
    try {
      if (!(await trustedRed(chain, pool))) return null;
      const row = await readLive(chain, account, pool, "volunteer");
      return row.ready ? row : null;
    } catch {
      failed += 1;
      return null;
    }
  });
  if (loaded.every((row) => row == null) && failed > 0) throw new Error("net");
  return loaded.filter((row): row is RedRule => row != null);
}

async function mapLimited<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next;
      next += 1;
      out[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return out;
}

function taskNeed(chain: GiftChain, hi: bigint, text: string): bigint {
  const task = taskAsset(chain, hi);
  const decimals = task?.id.endsWith("perp") ? task.decimals : 18;
  return parseUnits(text.trim() || "0", decimals);
}

export async function openAnother(
  chain: GiftChain,
  from: string,
  asset: GiftAsset,
  eachText: string,
  totalText: string,
  spotText: string,
  gate: number,
  life: number,
  taskHi: bigint,
): Promise<Hex> {
  const booth = boothOf(chain);
  const deskTask = chain === "xlayer" && (taskHi === BigInt(FAB) || taskHi === BigInt(CIRCUIT_SPLIT));
  const chosen = taskAsset(chain, taskHi);
  const perp = chosen?.id.endsWith("perp") === true;
  const taiPerp = chosen?.id === "taiperp";
  const taiSpot = chosen?.id === "tai";
  if (taiPerp) {
    if (!(await taiStampReady())) throw new Error("tai-stamp");
  } else if (perp && !(await stampReady(chain))) throw new Error("stamp");
  if (deskTask && !(await deskLive())) throw new Error("desk");
  const init = taiPerp ? taiPerpInit() : taiSpot ? taiSpotInit() : perp ? perpInit(chain) : deskTask ? deskInit() : nextInit(chain);
  const code = await client(chain).getBytecode({ address: booth });
  if (!code || code === "0x") {
    if (from.toLowerCase() !== giftDeployer(chain).toLowerCase()) throw new Error("safe");
    const hash = await send(chain, from, FACTORY, concat([BOOTH_SALT, RED_BOOTH_BYTECODE]));
    await wait(chain, hash);
    throw new Error("booth");
  }
  const count = await client(chain).readContract({ address: booth, abi: RED_BOOTH_ABI, functionName: "count" });
  const packet = predictSpawn(chain, count, init);
  const known = init.toLowerCase() === nextInit(chain).toLowerCase()
    || init.toLowerCase() === deskInit().toLowerCase()
    || init.toLowerCase() === perpInit(chain).toLowerCase()
    || init.toLowerCase() === taiPerpInit().toLowerCase()
    || init.toLowerCase() === taiSpotInit().toLowerCase();
  if (!known) throw new Error("template");
  const fixedAmt = parseUnits(eachText.trim() || "0", asset.decimals);
  const fundAmt = parseUnits(totalText.trim() || "0", asset.decimals);
  if (fixedAmt <= 0n || fundAmt <= 0n) throw new Error("amount");
  if (asset.token !== ZERO) await approveSpend(chain, from, asset.token, packet, fundAmt);
  const beginData = encodeFunctionData({
    abi: RED_NEXT_ABI,
    functionName: "begin",
    args: [asset.token, fixedAmt, taskHi, taskNeed(chain, taskHi, spotText), gate, BigInt(life), swapFeeOf(chain, taskHi), fundAmt],
  });
  const data = encodeFunctionData({ abi: RED_BOOTH_ABI, functionName: "open", args: [init, beginData] });
  const value = asset.token === ZERO ? fundAmt : 0n;
  await preflight(chain, from, booth, data, value);
  const hash = await send(chain, from, booth, data, value);
  await wait(chain, hash);
  return packet;
}

export type RedRule = {
  chain: GiftChain;
  lane: GiftLane;
  address: Hex;
  deployed: boolean;
  token: Hex;
  mode: number;
  fixedAmt: bigint;
  lo: bigint;
  hi: bigint;
  packetsLeft: bigint;
  dayCap: bigint;
  spotNeed: bigint;
  perpNeed: bigint;
  gate: number;
  endsAt: bigint;
  credit: bigint;
  maker: Hex;
  claimedToday: bigint;
  balance: bigint;
  lastDay: bigint;
  tradedDay: bigint;
  prizeOf: bigint;
  ready: boolean;
  asset: GiftAsset | null;
  legacy?: boolean;
};

const emptyAsset = (chain: GiftChain, lane: GiftLane = "official"): RedRule => ({
  chain,
  lane,
  address: packetOf(chain, lane),
  deployed: false,
  token: ZERO,
  mode: 0,
  fixedAmt: 0n,
  lo: 0n,
  hi: 0n,
  packetsLeft: 0n,
  dayCap: 0n,
  spotNeed: 0n,
  perpNeed: 0n,
  gate: 0,
  endsAt: 0n,
  credit: 0n,
  maker: ZERO,
  claimedToday: 0n,
  balance: 0n,
  lastDay: 0n,
  tradedDay: 0n,
  prizeOf: 0n,
  ready: false,
  asset: null,
});

export const OLD_PACKETS: { chain: GiftChain; lane: GiftLane; address: Hex }[] = [
  { chain: "xlayer", lane: "official", address: "0x4E7D233227764041b18664E30cf349a322A8504E" },
  { chain: "xlayer", lane: "volunteer", address: "0x1A0567219e796Df983Fe584d44E7245B69E72836" },
  { chain: "bsc", lane: "official", address: "0x4F1e48B248c261fdbA6B802CdB7150b48e106A22" },
  { chain: "bsc", lane: "volunteer", address: "0x2F0E6F04E7ABeF8140f98c5d8cCDbdc47BA94cD2" },
];

export async function readLegacy(account: string | null): Promise<RedRule[]> {
  const rows = await Promise.all(OLD_PACKETS.map(async (slot) => {
    const code = await client(slot.chain).getBytecode({ address: slot.address });
    if (!code || code === "0x") return null;
    try {
      const row = await readLive(slot.chain, account, slot.address, slot.lane);
      if (!row.ready || row.balance <= 0n) return null;
      return { ...row, legacy: true };
    } catch {
      return null;
    }
  }));
  return rows.filter((row) => row != null);
}

export async function readRed(chain: GiftChain, account: string | null, lane: GiftLane = "official"): Promise<RedRule> {
  const pool = packetOf(chain, lane);
  try {
    return await readLive(chain, account, pool, lane);
  } catch {
    return emptyAsset(chain, lane);
  }
}

async function readLive(chain: GiftChain, account: string | null, pool: Hex, lane: GiftLane): Promise<RedRule> {
  const c = client(chain);
  const now = BigInt(Math.floor(Date.now() / 1000));
  const who = (account ?? ZERO) as Hex;
  const makerAbi = lane === "volunteer" ? RED_OPEN_ABI : RED_PACKET_ABI;
  const makerName = lane === "volunteer" ? "creator" : "deployer";
  let token: Hex = ZERO;
  let mode = 0;
  let fixedAmt = 0n;
  let lo = 0n;
  let hi = 0n;
  let packetsLeft = 0n;
  let dayCap = 0n;
  let claimedToday = 0n;
  let lastDay = 0n;
  let tradedDay = 0n;
  let ready = false;
  let spotNeed = 0n;
  let perpNeed = 0n;
  let gate = 0;
  let endsAt = 0n;
  let credit = 0n;
  let maker: Hex = ZERO;
  try {
    const packed = await c.multicall({
      allowFailure: false,
      contracts: [
        { address: pool, abi: RED_PACKET_ABI, functionName: "token" },
        { address: pool, abi: RED_PACKET_ABI, functionName: "mode" },
        { address: pool, abi: RED_PACKET_ABI, functionName: "fixedAmt" },
        { address: pool, abi: RED_PACKET_ABI, functionName: "lo" },
        { address: pool, abi: RED_PACKET_ABI, functionName: "hi" },
        { address: pool, abi: RED_PACKET_ABI, functionName: "packetsLeft" },
        { address: pool, abi: RED_PACKET_ABI, functionName: "dayCap" },
        { address: pool, abi: RED_PACKET_ABI, functionName: "claimsToday", args: [now] },
        { address: pool, abi: RED_PACKET_ABI, functionName: "lastDay", args: [who] },
        { address: pool, abi: RED_PACKET_ABI, functionName: "tradedDay", args: [who] },
        { address: pool, abi: RED_PACKET_ABI, functionName: "ready" },
        { address: pool, abi: RED_PACKET_ABI, functionName: "spotNeed" },
        { address: pool, abi: RED_PACKET_ABI, functionName: "perpNeed" },
        { address: pool, abi: RED_PACKET_ABI, functionName: "gate" },
        { address: pool, abi: RED_PACKET_ABI, functionName: "endsAt" },
        { address: pool, abi: RED_PACKET_ABI, functionName: "credit", args: [who] },
        { address: pool, abi: makerAbi, functionName: makerName },
      ],
    });
    [token, mode, fixedAmt, lo, hi, packetsLeft, dayCap, claimedToday, lastDay, tradedDay, ready, spotNeed, perpNeed, gate, endsAt, credit, maker] = packed as unknown as [Hex, number, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, boolean, bigint, bigint, number, bigint, bigint, Hex];
  } catch {
    const [a, b, c1, d, e, f, g, h, i, traded, j, k, l, m, n, o, p] = await Promise.all([
      c.readContract({ address: pool, abi: RED_PACKET_ABI, functionName: "token" }),
      c.readContract({ address: pool, abi: RED_PACKET_ABI, functionName: "mode" }),
      c.readContract({ address: pool, abi: RED_PACKET_ABI, functionName: "fixedAmt" }),
      c.readContract({ address: pool, abi: RED_PACKET_ABI, functionName: "lo" }),
      c.readContract({ address: pool, abi: RED_PACKET_ABI, functionName: "hi" }),
      c.readContract({ address: pool, abi: RED_PACKET_ABI, functionName: "packetsLeft" }),
      c.readContract({ address: pool, abi: RED_PACKET_ABI, functionName: "dayCap" }),
      c.readContract({ address: pool, abi: RED_PACKET_ABI, functionName: "claimsToday", args: [now] }),
      c.readContract({ address: pool, abi: RED_PACKET_ABI, functionName: "lastDay", args: [who] }),
      c.readContract({ address: pool, abi: RED_PACKET_ABI, functionName: "tradedDay", args: [who] }),
      c.readContract({ address: pool, abi: RED_PACKET_ABI, functionName: "ready" }),
      c.readContract({ address: pool, abi: RED_PACKET_ABI, functionName: "spotNeed" }),
      c.readContract({ address: pool, abi: RED_PACKET_ABI, functionName: "perpNeed" }),
      c.readContract({ address: pool, abi: RED_PACKET_ABI, functionName: "gate" }),
      c.readContract({ address: pool, abi: RED_PACKET_ABI, functionName: "endsAt" }),
      c.readContract({ address: pool, abi: RED_PACKET_ABI, functionName: "credit", args: [who] }),
      lane === "volunteer"
        ? c.readContract({ address: pool, abi: RED_OPEN_ABI, functionName: "creator" })
        : c.readContract({ address: pool, abi: RED_PACKET_ABI, functionName: "deployer" }),
    ]);
    token = a; mode = Number(b); fixedAmt = c1; lo = d; hi = e; packetsLeft = f; dayCap = g; claimedToday = h; lastDay = i; tradedDay = traded; ready = j; spotNeed = k; perpNeed = l; gate = Number(m); endsAt = n; credit = o; maker = p;
  }
  const asset = ready ? GIFT_ASSETS[chain].find((row) => row.token.toLowerCase() === token.toLowerCase()) ?? null : null;
  const balance = !ready ? 0n : token === ZERO
    ? await c.getBalance({ address: pool })
    : await c.readContract({ address: token, abi: erc20, functionName: "balanceOf", args: [pool] });
  let prizeOf = 0n;
  if (ready && account) {
    try {
      prizeOf = await c.readContract({
        address: pool,
        abi: parseAbi(["function prizeOf(address) view returns (uint256)"]),
        functionName: "prizeOf",
        args: [who],
      });
    } catch {
      prizeOf = 0n;
    }
  }
  return {
    chain,
    lane,
    address: pool,
    deployed: true,
    token,
    mode: Number(mode),
    fixedAmt,
    lo,
    hi,
    packetsLeft,
    dayCap,
    spotNeed,
    perpNeed,
    gate: Number(gate),
    endsAt,
    credit,
    maker,
    claimedToday,
    balance,
    lastDay,
    tradedDay,
    prizeOf,
    ready,
    asset,
  };
}

async function approve(chain: GiftChain, from: string, token: Hex, need: bigint, lane: GiftLane) {
  const pool = packetOf(chain, lane);
  const current = await client(chain).readContract({ address: token, abi: erc20, functionName: "allowance", args: [from as Hex, pool] });
  if (current >= need) return;
  if (current > 0n) throw new Error("more");
  const hash = await send(chain, from, token, encodeFunctionData({ abi: erc20, functionName: "approve", args: [pool, need] }));
  await wait(chain, hash);
}

export async function fundRed(chain: GiftChain, from: string, text: string, asset: GiftAsset, lane: GiftLane = "official"): Promise<Hex> {
  const amount = parseUnits(text.trim(), asset.decimals);
  if (amount <= 0n) throw new Error("amount");
  const pool = packetOf(chain, lane);
  await assertTrustedRed(chain, pool, "move");
  if (asset.token === ZERO) {
    const hash = await send(chain, from, pool, encodeFunctionData({ abi: RED_PACKET_ABI, functionName: "depositNative" }), amount);
    await wait(chain, hash);
    return hash;
  }
  await approve(chain, from, asset.token, amount, lane);
  const hash = await send(chain, from, pool, encodeFunctionData({ abi: RED_PACKET_ABI, functionName: "deposit", args: [amount] }));
  await wait(chain, hash);
  return hash;
}

export async function withdrawRed(chain: GiftChain, from: string, text: string, asset: GiftAsset, lane: GiftLane = "official", pool: Hex = packetOf(chain, lane)): Promise<Hex> {
  const amount = parseUnits(text.trim(), asset.decimals);
  if (amount <= 0n) throw new Error("amount");
  await assertTrustedRed(chain, pool, "claim");
  const hash = await send(chain, from, pool, encodeFunctionData({ abi: RED_PACKET_ABI, functionName: "withdraw", args: [amount] }));
  await wait(chain, hash);
  return hash;
}

export function swapFeeOf(chain: GiftChain, hi: bigint): number {
  const task = taskAsset(chain, hi);
  if (chain !== "bsc" || !task) return 0;
  if (task.id === "bem") return 10000;
  if (task.id === "up") return 10000;
  if (task.id === "eth" || task.id === "xau") return 500;
  return 100;
}

const previewAbi = parseAbi(["function previewSwap(uint8 quote, bool tapeIn, uint256 amountIn) view returns (uint256 fee, uint256 out)"]);
const v2QuoteAbi = parseAbi(["function getAmountsOut(uint256 amountIn, address[] path) view returns (uint256[] amounts)"]);

async function quoteBuy(chain: GiftChain, hi: bigint, amountIn: bigint): Promise<bigint> {
  const task = taskAsset(chain, hi);
  if (!task || amountIn <= 0n || task.id.endsWith("perp")) return 0n;
  if (chain === "xlayer" && task.id === "bem") return quoteBemOkb("buy", amountIn);
  if (chain === "xlayer" && task.id === "fab") {
    const bem = await quoteBemOkb("buy", amountIn);
    return bem > 0n ? quoteFab("buy", bem) : 0n;
  }
  if (chain === "xlayer" && task.id === "hash") return 1n;
  if (chain === "xlayer" && task.id === "tape") {
    const first = await xClient.readContract({ address: OPEN_POOL, abi: previewAbi, functionName: "previewSwap", args: [1, false, amountIn] });
    return first[1];
  }
  if (chain === "bsc") {
    if (task.id === "up") return quoteUpBnb("buy", amountIn);
    if (task.id === "tai") {
      const usdt = await quoteExact(BSC.wbnb, BSC.usdt, amountIn, 100);
      if (usdt <= 0n) return 0n;
      const row = await quoteTaiPoolUsdt(usdt);
      return row.net;
    }
    const out = task.token === ZERO ? BSC.wbnb : task.token;
    return out.toLowerCase() === BSC.usdt.toLowerCase()
      ? quoteExact(BSC.wbnb, BSC.usdt, amountIn, 100)
      : quoteWithBnb(out, swapFeeOf(chain, hi), "buy", amountIn);
  }
  const out = task.token === ZERO ? OKB.wokb : task.token;
  const amounts = await xClient.readContract({ address: OKB.router, abi: v2QuoteAbi, functionName: "getAmountsOut", args: [amountIn, [OKB.wokb, out]] });
  return amounts[amounts.length - 1] ?? 0n;
}

async function buyMin(chain: GiftChain, hi: bigint, amountIn: bigint): Promise<bigint> {
  const quoted = await quoteBuy(chain, hi, amountIn);
  if (quoted <= 0n) throw new Error("buy");
  return (quoted * 95n) / 100n;
}

export async function buyPreview(chain: GiftChain, hi: bigint, amountIn: bigint): Promise<string> {
  const task = taskAsset(chain, hi);
  if (!task || amountIn <= 0n) return "";
  try {
    const quoted = await quoteBuy(chain, hi, amountIn);
    return shownAmount(quoted, task.decimals);
  } catch {
    return "";
  }
}

async function approveSpend(chain: GiftChain, from: string, token: Hex, spender: Hex, amount: bigint) {
  const allowance = await client(chain).readContract({ address: token, abi: erc20, functionName: "allowance", args: [from as Hex, spender] });
  if (allowance >= amount) return;
  if (allowance > 0n) throw new Error("more");
  const hash = await send(chain, from, token, encodeFunctionData({ abi: erc20, functionName: "approve", args: [spender, amount] }));
  await wait(chain, hash);
}

export async function openBlock(chain: GiftChain, from: string, lane: GiftLane = "official", pool: Hex = packetOf(chain, lane)): Promise<"day" | "funds" | null> {
  const here = pool.toLowerCase() === packetOf(chain, lane).toLowerCase() ? await readRed(chain, from, lane) : await readLive(chain, from, pool, lane);
  if (here.lastDay === BigInt(sgDay())) return "day";
  const need = here.spotNeed > here.perpNeed ? here.spotNeed : here.perpNeed;
  if (need <= 0n) return null;
  if (here.gate === 1) return null;
  const bal = await client(chain).getBalance({ address: from as Hex });
  if (bal < need) return "funds";
  return null;
}

export async function walletHold(chain: GiftChain, from: string, token: Hex): Promise<bigint> {
  if (token === ZERO) return client(chain).getBalance({ address: from as Hex });
  return client(chain).readContract({ address: token, abi: erc20, functionName: "balanceOf", args: [from as Hex] });
}

export async function tradedNow(chain: GiftChain, from: string, lane: GiftLane = "volunteer", pool: Hex = packetOf(chain, lane)): Promise<boolean> {
  const day = await client(chain).readContract({ address: pool, abi: RED_PACKET_ABI, functionName: "tradedDay", args: [from as Hex] });
  return day === BigInt(sgDay()) || deskTaskNoted(chain, from, pool);
}

function deskTaskKey(chain: GiftChain, from: string, pool: Hex) {
  return `tl-red-desk:${chain}:${sgDay()}:${from.toLowerCase()}:${pool.toLowerCase()}`;
}

export function noteDeskTask(chain: GiftChain, from: string, pool: Hex) {
  try {
    localStorage.setItem(deskTaskKey(chain, from, pool), "1");
  } catch {
    /* ignore */
  }
}

export function deskTaskNoted(chain: GiftChain, from: string, pool: Hex): boolean {
  try {
    return localStorage.getItem(deskTaskKey(chain, from, pool)) === "1";
  } catch {
    return false;
  }
}

async function fillDeskTask(from: string, gate: number, need: bigint, id: "fab" | "hash"): Promise<Hex> {
  if (id === "hash") {
    const book = await readShareBook(80n);
    const px = (gate === 1 ? book.asks[0]?.price : book.bids[0]?.price) ?? book.bids[0]?.price ?? book.asks[0]?.price ?? 0n;
    if (px <= 0n) throw new Error("price");
    return placeShare(from, 80n, gate !== 1, px, 1n);
  }
  if (gate === 1) {
    const amountIn = await sellAmount("xlayer", BigInt(FAB), need);
    return swapFab(from, "sell", formatUnits(amountIn, 8));
  }
  const bem = await quoteBemOkb("buy", need);
  if (bem <= 0n) throw new Error("buy");
  return swapFab(from, "buy", formatUnits(bem, 8));
}

const outQuoteAbi = parseAbi([
  "function quoteExactOutputSingle((address tokenIn, address tokenOut, uint256 amount, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountIn, uint160, uint32, uint256)",
]);
const v2InAbi = parseAbi(["function getAmountsIn(uint256 amountOut, address[] path) view returns (uint256[] amounts)"]);

async function sellSearch(need: bigint, quote: (amount: bigint) => Promise<bigint>, probe = 10n ** 15n): Promise<bigint> {
  let size = probe > 0n ? probe : 1n;
  let probed = 0n;
  for (let i = 0; i < 8; i++) {
    try { probed = await quote(size); } catch { probed = 0n; }
    if (probed > 0n) break;
    size /= 10n;
    if (size <= 0n) throw new Error("buy");
  }
  if (probed <= 0n) throw new Error("buy");
  const guess = need * size / probed;
  let lo = guess > 2n ? guess / 2n : 1n;
  let hiAmt = guess > 0n ? guess * 3n : size;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hiAmt) / 2n;
    const out = await quote(mid);
    if (out >= need) hiAmt = mid;
    else lo = mid + 1n;
  }
  if (hiAmt <= 1n) throw new Error("buy");
  return hiAmt * 103n / 100n;
}

async function sellAmount(chain: GiftChain, hi: bigint, need: bigint): Promise<bigint> {
  const task = taskAsset(chain, hi);
  if (!task || task.token === ZERO) throw new Error("task");
  if (chain === "bsc") {
    if (task.id === "up") return sellSearch(need, (amount) => quoteUpBnb("sell", amount), 10n ** 18n / 100n);
    if (task.id === "tai") {
      return sellSearch(need, async (amount) => {
        const bem = await quoteTaiPoolSell(amount);
        return bem > 0n ? quoteExact(BSC.bem, BSC.wbnb, bem, 10000) : 0n;
      }, 10n ** 18n / 100n);
    }
    if (task.token.toLowerCase() === BSC.usdt.toLowerCase()) {
      const quoted = await bscClient.readContract({
        address: "0xB048Bbc1Ee6b733FFfCFb9e9CeF7375518e25997",
        abi: outQuoteAbi,
        functionName: "quoteExactOutputSingle",
        args: [{ tokenIn: BSC.usdt, tokenOut: BSC.wbnb, amount: need, fee: 100, sqrtPriceLimitX96: 0n }],
      });
      const amountIn = quoted[0];
      if (amountIn <= 0n) throw new Error("buy");
      return amountIn * 103n / 100n;
    }
    return sellSearch(need, (amount) => quoteWithBnb(task.token, swapFeeOf(chain, hi), "sell", amount), 10n ** BigInt(task.decimals) / 100n);
  }
  if (chain === "xlayer" && task.id === "bem") return sellSearch(need, (amount) => quoteBemOkb("sell", amount), 10n ** 6n);
  if (task.id === "fab") {
    return sellSearch(need, async (amount) => {
      const bem = await quoteFab("sell", amount);
      return bem > 0n ? quoteBemOkb("sell", bem) : 0n;
    }, 10n ** 8n);
  }
  if (task.id === "tape") {
    return sellSearch(need, async (amount) => {
      const row = await xClient.readContract({ address: OPEN_POOL, abi: previewAbi, functionName: "previewSwap", args: [1, true, amount] });
      return row[1];
    }, 10n ** 8n);
  }
  const amounts = await xClient.readContract({ address: OKB.router, abi: v2InAbi, functionName: "getAmountsIn", args: [need, [task.token, OKB.wokb]] });
  const amountIn = amounts[0];
  if (amountIn <= 0n) throw new Error("buy");
  return amountIn * 103n / 100n;
}

function shownAmount(raw: bigint, decimals: number): string {
  const n = Number(formatUnits(raw, decimals));
  if (!(n > 0)) return "";
  return n.toLocaleString("en-US", { maximumFractionDigits: 6 });
}

export async function sellPreview(chain: GiftChain, hi: bigint, need: bigint): Promise<{ sold: string; back: string }> {
  const task = taskAsset(chain, hi);
  if (!task || task.token === ZERO || need <= 0n || task.id.endsWith("perp")) return { sold: "", back: "" };
  const amountIn = await sellAmount(chain, hi, need);
  let native = 0n;
  try {
    if (chain === "bsc") native = task.id === "tai"
      ? await (async () => {
          const bem = await quoteTaiPoolSell(amountIn);
          return bem > 0n ? quoteExact(BSC.bem, BSC.wbnb, bem, 10000) : 0n;
        })()
      : task.token.toLowerCase() === BSC.usdt.toLowerCase()
      ? await quoteExact(BSC.usdt, BSC.wbnb, amountIn, 100)
      : await quoteWithBnb(task.token, swapFeeOf(chain, hi), "sell", amountIn);
    else if (task.id === "bem") native = await quoteBemOkb("sell", amountIn);
    else if (task.id === "fab") {
      const bem = await quoteFab("sell", amountIn);
      native = bem > 0n ? await quoteBemOkb("sell", bem) : 0n;
    }
    else if (task.id === "tape") {
      const row = await xClient.readContract({ address: OPEN_POOL, abi: previewAbi, functionName: "previewSwap", args: [1, true, amountIn] });
      native = row[1];
    } else {
      const amounts = await xClient.readContract({ address: OKB.router, abi: v2QuoteAbi, functionName: "getAmountsOut", args: [amountIn, [task.token, OKB.wokb]] });
      native = amounts[amounts.length - 1];
    }
  } catch {
    native = 0n;
  }
  return { sold: shownAmount(amountIn, task.decimals), back: native > 0n ? shownAmount(native, 18) : "" };
}

async function freshHashOrder(from: string, gate: number, pool: Hex): Promise<bigint> {
  const mine = await readShareOrders(from);
  for (const id of mine) {
    const row = await xClient.readContract({ address: CIRCUIT_SPLIT, abi: orderAbi, functionName: "orders", args: [id] });
    const [user, tokenId, bid, price, size] = row;
    if (user.toLowerCase() !== from.toLowerCase() || tokenId !== 80n || price <= 0n || size < 1n) continue;
    if (gate === 1 ? bid : !bid) continue;
    const spent = await xClient.readContract({ address: pool, abi: deskAbi, functionName: "used", args: [id] }).catch(() => true);
    if (spent) continue;
    return id;
  }
  const book = await readShareBook(80n);
  const px = (gate === 1 ? book.asks[0]?.price : book.bids[0]?.price) ?? book.bids[0]?.price ?? book.asks[0]?.price ?? 0n;
  if (px <= 0n) throw new Error("price");
  const tx = await placeShare(from, 80n, gate !== 1, px, 1n);
  await xClient.waitForTransactionReceipt({ hash: tx, timeout: 90_000 });
  throw new Error("placed");
}

async function tradeDesk(chain: GiftChain, from: string, gate: number, need: bigint, id: "fab" | "hash", pool: Hex): Promise<Hex> {
  let raw = 0n;
  let min = 0n;
  if (id === "hash") {
    raw = await freshHashOrder(from, gate, pool);
  } else {
    const buy = gate !== 1;
    if (buy) {
      raw = await quoteBemOkb("buy", need);
      if (raw <= 0n) throw new Error("buy");
      const quoted = await quoteFab("buy", splitDeskFee(raw).swapIn);
      min = (quoted * 99n) / 100n;
      await approveSpend(chain, from, FAB_BEM, pool, raw);
    } else {
      raw = await sellAmount(chain, BigInt(FAB), need);
      const quoted = await quoteFab("sell", splitDeskFee(raw).swapIn);
      min = (quoted * 99n) / 100n;
      await approveSpend(chain, from, FAB, pool, raw);
    }
    if (min <= 0n) throw new Error("buy");
  }
  const data = encodeFunctionData({ abi: RED_PACKET_ABI, functionName: "trade", args: [raw, min] });
  await preflight(chain, from, pool, data);
  const hash = await send(chain, from, pool, data);
  await wait(chain, hash);
  return hash;
}

const perpDealAbi = parseAbi([
  "function nextDeal() view returns (uint256)",
  "function deals(uint256) view returns (address long, address short, uint96 marginL, uint96 marginS, uint128 base, uint128 entry, bool open, uint16 levL, uint16 levS)",
]);

async function scanPerpDeal(chain: GiftChain, book: Hex, from: string, gate: number, need: bigint, cursor: bigint): Promise<bigint | "side" | "margin" | "closed" | null> {
  const live = client(chain);
  const next = await live.readContract({ address: book, abi: perpDealAbi, functionName: "nextDeal" });
  if (next === 0n || next < cursor) return null;
  let wrongSide = false;
  let shortMargin = false;
  let closed = false;
  let end = next;
  for (let hop = 0; hop < 4 && end >= cursor && end > 0n; hop++) {
    const start = end - 49n > cursor ? end - 49n : cursor;
    const floor = start < 1n ? 1n : start;
    if (floor > end) break;
    const ids: bigint[] = [];
    for (let id = end; id >= floor; id--) ids.push(id);
    const rows = await live.multicall({
      allowFailure: true,
      multicallAddress: "0xcA11bde05977b3631167028862bE2a173976CA11",
      contracts: ids.map((id) => ({ address: book, abi: perpDealAbi, functionName: "deals" as const, args: [id] })),
    });
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (row.status !== "success") continue;
      const raw = row.result as {
        long?: string;
        short?: string;
        marginL?: bigint;
        marginS?: bigint;
        open?: boolean;
        0?: string;
        1?: string;
        2?: bigint;
        3?: bigint;
        6?: boolean;
      };
      const long = raw.long ?? raw[0] ?? "";
      const short = raw.short ?? raw[1] ?? "";
      const marginL = raw.marginL ?? raw[2] ?? 0n;
      const marginS = raw.marginS ?? raw[3] ?? 0n;
      const open = Boolean(raw.open ?? raw[6]);
      const mineLong = long.toLowerCase() === from.toLowerCase();
      const mineShort = short.toLowerCase() === from.toLowerCase();
      if (!mineLong && !mineShort) continue;
      if (!open) {
        closed = true;
        continue;
      }
      const onSide = gate === 1 ? mineShort : mineLong;
      const margin = onSide ? (gate === 1 ? marginS : marginL) : (mineShort ? marginS : marginL);
      if (!onSide) {
        wrongSide = true;
        continue;
      }
      if (BigInt(margin) * 100n < need * 99n) {
        shortMargin = true;
        continue;
      }
      return ids[i];
    }
    if (start === cursor) break;
    end = start;
  }
  if (wrongSide) return "side";
  if (shortMargin) return "margin";
  if (closed) return "closed";
  return null;
}

/** Why this wallet cannot stamp yet. null means the fill can be stamped. */
export async function perpStampFault(
  chain: GiftChain,
  pool: Hex,
  from: string,
  hi: bigint,
  gate: number,
  need: bigint,
  cursor: bigint,
): Promise<"rest" | "side" | "margin" | "closed" | "rival" | null> {
  if (hi === 0n || need <= 0n) return "rest";
  const book = getAddress(`0x${hi.toString(16).padStart(40, "0")}`);
  const found = await scanPerpDeal(chain, book, from, gate, need, cursor);
  if (found == null) return "rest";
  if (found === "side" || found === "margin" || found === "closed") return found;
  const deal = await client(chain).readContract({ address: book, abi: perpDealAbi, functionName: "deals", args: [found] });
  const row = deal as { long?: string; short?: string; 0?: string; 1?: string };
  const long = String(row.long ?? row[0] ?? "");
  const short = String(row.short ?? row[1] ?? "");
  const other = gate === 1 ? long : short;
  if (!/^0x[0-9a-fA-F]{40}$/.test(other)) return "rest";
  try {
    const used = await client(chain).readContract({
      address: pool,
      abi: parseAbi(["function rivalUsed(address) view returns (bool)"]),
      functionName: "rivalUsed",
      args: [getAddress(other)],
    });
    return used ? "rival" : null;
  } catch {
    return null;
  }
}

export async function prizeOfRed(chain: GiftChain, pool: Hex, from: string): Promise<bigint> {
  return client(chain).readContract({
    address: pool,
    abi: parseAbi(["function prizeOf(address) view returns (uint256)"]),
    functionName: "prizeOf",
    args: [getAddress(from)],
  });
}

async function tradePerp(chain: GiftChain, from: string, gate: number, need: bigint, hi: bigint, cursor: bigint, pool: Hex): Promise<Hex> {
  const fault = await perpStampFault(chain, pool, from, hi, gate, need, cursor);
  if (fault === "side") throw new Error("perp-side");
  if (fault === "margin") throw new Error("perp-margin");
  if (fault) throw new Error(fault);
  const book = getAddress(`0x${hi.toString(16).padStart(40, "0")}`);
  const found = await scanPerpDeal(chain, book, from, gate, need, cursor);
  if (typeof found !== "bigint") throw new Error("rest");
  const data = encodeFunctionData({ abi: RED_PACKET_ABI, functionName: "trade", args: [found, 0n] });
  await preflight(chain, from, pool, data);
  const hash = await send(chain, from, pool, data);
  let receipt;
  try {
    receipt = await client(chain).waitForTransactionReceipt({ hash, timeout: 120_000 });
  } catch {
    throw new TxPending(hash);
  }
  if (receipt.status !== "success") throw new Error("revert");
  let paid = false;
  for (const log of receipt.logs) {
    try {
      const parsed = decodeEventLog({ abi: RED_PACKET_ABI, data: log.data, topics: log.topics });
      if (parsed.eventName === "Claimed") paid = true;
    } catch {
      /* not this event */
    }
  }
  if (paid) return hash;
  const prize = await client(chain).readContract({
    address: pool,
    abi: parseAbi(["function prizeOf(address) view returns (uint256)"]),
    functionName: "prizeOf",
    args: [getAddress(from)],
  });
  if (prize === 0n) throw new Error("hold");
  return hash;
}

const CHECKED_RED = "0x7761ac208268aaeb74761267dec2e23504676028dd92264c2e07663cad7520c9" as Hex;
const RED_PERP_CODE: Record<GiftChain, Hex> = {
  bsc: "0x872cc51f82908fab675ce8fd15a4ba50076beffe02f29274ac93299cd4c8b54f",
  xlayer: "0x46cf07e14b7413a445d853044a6fe0548c192a74791adfed042932bb470318ba",
};
/** TAI-only packet. BEM and UP keep the hash above. The multisig must allow this one before a TAI perp packet can open. */
export const TAI_PERP_CODE = "0x13134be391424cb4c0ff69b5d10616154b00850c9b590f2484bd7e711f07b7aa" as Hex;
const TAI_NEXT_CODE = "0xcf8996ccaec2281dbefb702105b84b4367cacc99da5b633b63047dac83712f39" as Hex;
const RED_RUNTIME: Record<GiftChain, Hex> = {
  xlayer: "0x9f6a07ce7e33186652a2ace00d89929db9efa8eb5d2a0de7e70c67b981e2e186",
  bsc: "0x50b8507ab02ffeefe66e153e71ee4d63b861a37d34e72a91f9e9667b4d9d51b5",
};
/** X Layer BEM uses the 1% V3 pool. Older spot runtimes stay trusted, but that task cannot fill. */
const RED_V3_RUNTIME: Record<GiftChain, Hex> = {
  xlayer: "0xa3d2344912248bb86f637d3a16c18c5d9b793d88df13d482a1494d80e4d9339b",
  bsc: "0xf97e2b8f7786be062ccc40a1f5ea713014021cfdfdf05cb5a742233763b27bfb",
};
/** Runtimes this app ships or has already checked. A factory row with any other code is not a red packet. */
const TRUSTED_RED = new Set<string>([
  CHECKED_RED,
  RED_PERP_CODE.bsc,
  RED_PERP_CODE.xlayer,
  TAI_PERP_CODE,
  TAI_NEXT_CODE,
  "0xf3e39c896ea131c4ef93fa17f4d289f01cb2ca709e455d6ab545e5cf4a9de638",
  "0xfd5cdb793998f74254bef092e420d5aedface9f11d84827670faf8ed9954b88a",
  "0x9b2eefca769b0112c3820bb18ff61002d4e71dc5ff014bf78d16f3a1fd650cfb",
  "0x4569d669767795846444bd7fac928d111a18f59e69dea573631e97f780edbe6a",
  RED_RUNTIME.xlayer,
  RED_RUNTIME.bsc,
  RED_V3_RUNTIME.xlayer,
  RED_V3_RUNTIME.bsc,
  "0x0ec34e5d71fe7e47355e2510d9f5bc10fa058d96c78695b3eecb136f82f04872",
  "0xbbb52e1c7fcefd16904831f2f57fa1a041f8d8aca5bdba3ffc537cbaa49e8947",
  "0x44b4d3286ad28656d02bbc21f573ed24dbbc53cab9f1cf7cfb0c39f3ed9b8f6b",
  "0x937c3dc258fac789fb53c31338060a86411995071e8f7d40aa7c07150f5c8755",
  "0x0cbd679e775082f1d5ffdc969bc67bd3b1dc8fbd0419ee775cfc9dfc80a2a312",
  "0xff29fa0f0d662b1bc36779c45859dfc7318a6c23e5f969ebb26939382ad85e38",
  "0xc017edf7955cdccacf9c89202e5e85a92dd1d3f35fb686f398413db9b9fe325c",
  "0xd9569da7f2800f0ce20e6cd1cb40b92e131e776d9e919edb0656585cecbaf240",
  "0xa6a257e753f6a9ada5c1883e54f0e01cf6ba10065d58e604438995c05369d148",
  "0x6f7c535a6116e6484a88deaab88b24b7105b2626e64ebfda92a075db890b4327",
  "0xea2da5a35d4f3c5a921d49821400e5ae76ed013d7ce61db86c8e86b8c0b9d62c",
  "0x2aa0c26c4c2483662453728e0da76cb11ed1c11851f1b19a327dae8db4506e9c",
  "0xae505fff9946e2e2b8917b1bdbd7aea156cfaf89d0f65962f7aef8ac8398d4d5",
  "0x2b6e4ef934740d318cca2ab8a97fb6c1c269988f5e5e5fb0bbbddca91d8ad30e",
  "0xbfb7b1f1048225af742122c6a80049cbccd33c2d846871847dcd0bef50bdbd24",
  "0x91bd8e2c9d02f1ee243c7bd4a51b61a18ba035c1d63063d15c1f02987254e6e3",
  "0x324ccc0de559a93abe13af9113a70c00b1d481264e15a4e65f6c58b3ae42fa7d",
  "0x69528468913297cddd2184f4340461dfaf347559ae6d888e83709ef7226ff519",
  "0x4ea48166fe4e5f4fbf51ad345353cd26920aefdf5c6508a1c699d82fc7a945e1",
  "0x7b1b86a26664c4ce3d0e8f399aed7320bcb36987c14a6bbc83e03049bbb6a511",
  "0xa7eb3de793cf53536a8fdb62e7ac2f7dcd7db0658b19f799597c5d7fc3316075",
  "0xb582c5814c1413706c84348269bc9b3f9d8a260dc93cf16fd7cf4149db2a4952",
  "0x7610dcfc1c4cf5c12f168af74d8980a34806b655728a1b01229ce741f401f190",
]);

function legacyPacket(pool: Hex): boolean {
  return OLD_PACKETS.some((row) => row.address.toLowerCase() === pool.toLowerCase());
}

async function trustedRed(chain: GiftChain, pool: Hex): Promise<boolean> {
  const code = await client(chain).getBytecode({ address: pool });
  if (!code || code === "0x") return false;
  return TRUSTED_RED.has(keccak256(code));
}

async function assertTrustedRed(chain: GiftChain, pool: Hex, kind: "move" | "claim" = "move") {
  if (kind === "claim" && legacyPacket(pool)) return;
  if (!(await trustedRed(chain, pool))) throw new Error("template");
}

export async function tradeRed(chain: GiftChain, from: string, lane: GiftLane = "volunteer", pool: Hex = packetOf(chain, lane)): Promise<Hex> {
  const here = pool.toLowerCase() === packetOf(chain, lane).toLowerCase() ? await readRed(chain, from, lane) : await readLive(chain, from, pool, lane);
  if (here.prizeOf > 0n) throw new Error("owed");
  if (here.lastDay === BigInt(sgDay())) throw new Error("day");
  if (here.packetsLeft <= 0n || (here.fixedAmt > 0n && here.balance < here.fixedAmt)) throw new Error("empty");
  if (here.dayCap > 0n && here.claimedToday >= here.dayCap) throw new Error("cap");
  await assertTrustedRed(chain, pool, "move");
  if (here.endsAt > 0n && here.endsAt <= BigInt(Math.floor(Date.now() / 1000))) throw new Error("late");
  if (await tradedNow(chain, from, lane, pool)) throw new Error("traded");
  const need = here.spotNeed > here.perpNeed ? here.spotNeed : here.perpNeed;
  if (need <= 0n || here.hi === 0n) throw new Error("task");
  const deskTask = taskAsset(chain, here.hi);
  if (deskTask?.id.endsWith("perp")) {
    if ((await perpCode(chain, pool)) !== "new") throw new Error("oldperp");
    const hash = await tradePerp(chain, from, here.gate, need, here.hi, here.lo, pool);
    markDeskFill(chain, from, "perp", Number(formatUnits(need, deskTask.decimals)) || 0, deskTask.id);
    return hash;
  }
  if (deskTask?.id === "fab" || deskTask?.id === "hash") {
    if (await isDeskPacket(chain, pool)) {
      const hash = await tradeDesk(chain, from, here.gate, need, deskTask.id, pool);
      markDeskFill(chain, from, "spot", Number(formatUnits(need, 18)) || 0, deskTask.id);
      return hash;
    }
    const hash = await fillDeskTask(from, here.gate, need, deskTask.id);
    noteDeskTask(chain, from, pool);
    markDeskFill(chain, from, "spot", Number(formatUnits(need, 18)) || 0, deskTask.id);
    return hash;
  }
  if (deskTask?.id === "bem" && chain === "xlayer") {
    const code = (await client(chain).getBytecode({ address: pool }))?.toLowerCase() ?? "";
    if (!code.includes("4f0c28f5926afda16bf2506d5d9e57ea190f9bca")) throw new Error("old-bem");
  }
  if (here.gate === 0) {
    const bal = await client(chain).getBalance({ address: from as Hex });
    if (bal < need) throw new Error("funds");
    const minOut = await buyMin(chain, here.hi, need);
    const data = encodeFunctionData({ abi: RED_PACKET_ABI, functionName: "trade", args: [0n, minOut] });
    try {
      await preflight(chain, from, pool, data, need);
    } catch (err) {
      if (deskTask?.id === "up" && err instanceof Error && (err.message === "buy" || err.message === "revert")) throw new Error("up-pool");
      throw err;
    }
    const hash = await send(chain, from, pool, data, need);
    await wait(chain, hash);
    return hash;
  }
  const amountIn = await sellAmount(chain, here.hi, need);
  const task = taskAsset(chain, here.hi);
  if (!task || task.token === ZERO) throw new Error("task");
  await approveSpend(chain, from, task.token, pool, amountIn);
  const data = encodeFunctionData({ abi: RED_PACKET_ABI, functionName: "trade", args: [amountIn, need] });
  try {
    await preflight(chain, from, pool, data);
  } catch (err) {
    if (task.id === "up" && err instanceof Error && (err.message === "buy" || err.message === "revert")) throw new Error("up-pool");
    throw err;
  }
  const hash = await send(chain, from, pool, data);
  await wait(chain, hash);
  return hash;
}

export async function claimRed(chain: GiftChain, from: string, lane: GiftLane = "volunteer", pool: Hex = packetOf(chain, lane)): Promise<{ hash: Hex; amount: bigint }> {
  const day = sgDay();
  const here = pool.toLowerCase() === packetOf(chain, lane).toLowerCase() ? await readRed(chain, from, lane) : await readLive(chain, from, pool, lane);
  if (here.mode !== 0) throw new Error("range");
  if (here.prizeOf <= 0n && here.lastDay === BigInt(day)) throw new Error("day");
  await assertTrustedRed(chain, pool, "claim");
  if (here.prizeOf <= 0n) {
    const need = here.spotNeed > here.perpNeed ? here.spotNeed : here.perpNeed;
    if (need <= 0n || here.hi === 0n) throw new Error("task");
    if (!(await tradedNow(chain, from, lane, pool))) throw new Error("task");
  }
  const data = encodeFunctionData({ abi: RED_PACKET_ABI, functionName: "claim" });
  try {
    await preflight(chain, from, pool, data);
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (deskTaskNoted(chain, from, pool) && (message === "task" || message === "buy" || message === "fee" || message === "revert"))
      throw new Error("desk-stamp");
    throw err;
  }
  const hash = await send(chain, from, pool, data);
  let receipt;
  try {
    receipt = await client(chain).waitForTransactionReceipt({ hash, timeout: 120_000 });
  } catch {
    throw new TxPending(hash);
  }
  if (receipt.status !== "success") throw new Error("revert");
  rememberClaim(lane);
  let amount = 0n;
  for (const log of receipt.logs) {
    try {
      const parsed = decodeEventLog({ abi: RED_PACKET_ABI, data: log.data, topics: log.topics });
      if (parsed.eventName === "Claimed") amount = parsed.args.amount;
    } catch {
      /* not this event */
    }
  }
  return { hash, amount };
}

export async function setRedRule(
  chain: GiftChain,
  from: string,
  asset: GiftAsset,
  mode: number,
  fixedText: string,
  loText: string,
  hiText: string,
  packets: string,
  dayCap: string,
  spotText: string,
  perpText: string,
  gate: number,
  life: number,
  lane: GiftLane = "official",
  taskHi?: bigint,
): Promise<Hex> {
  const fixedAmt = parseUnits(fixedText.trim() || "0", asset.decimals);
  if (mode !== 0) throw new Error("range");
  const lo = parseUnits(loText.trim() || "0", asset.decimals);
  const hi = taskHi ?? parseUnits(hiText.trim() || "0", asset.decimals);
  const data = encodeFunctionData({
    abi: RED_PACKET_ABI,
    functionName: "setRule",
    args: [
      asset.token,
      mode,
      fixedAmt,
      lo,
      hi,
      BigInt(packets.trim() || "0"),
      BigInt(dayCap.trim() || "0"),
      parseUnits(spotText.trim() || "0", 18),
      0n,
      gate,
      BigInt(life),
      swapFeeOf(chain, hi),
    ],
  });
  const pool = packetOf(chain, lane);
  await assertTrustedRed(chain, pool, "move");
  await preflight(chain, from, pool, data);
  const hash = await send(chain, from, pool, data);
  await wait(chain, hash);
  return hash;
}

export function giftText(amount: bigint, asset: GiftAsset | null): string {
  if (!asset) return "—";
  const n = Number(formatUnits(amount, asset.decimals));
  if (!Number.isFinite(n)) return "—";
  return n.toLocaleString("en-US", { maximumFractionDigits: 4 });
}

export type ClaimRow = { chain: GiftChain; lane: GiftLane; amount: string; name: string; at: number; tx: string };

function claimKey(account: string) {
  return `tl-red-log:${account.toLowerCase()}`;
}

export function noteClaim(account: string, row: ClaimRow) {
  try {
    const prev = readSavedClaims(account).filter((item) => item.tx.toLowerCase() !== row.tx.toLowerCase());
    prev.unshift(row);
    localStorage.setItem(claimKey(account), JSON.stringify(prev.slice(0, 40)));
  } catch {
    /* ignore */
  }
}

function readSavedClaims(account: string): ClaimRow[] {
  try {
    const raw = localStorage.getItem(claimKey(account));
    if (!raw) return [];
    const rows = JSON.parse(raw) as ClaimRow[];
    return Array.isArray(rows) ? rows.filter((row) => row && row.tx) : [];
  } catch {
    return [];
  }
}

const claimedEvent = parseAbiItem("event Claimed(address indexed who, uint256 indexed day, uint256 amount)");
const fundedEvent = parseAbiItem("event Funded(address indexed from, uint256 amount)");
const ruleEvent = parseAbiItem("event RuleSet(address token, uint8 mode, uint256 fixedAmt, uint256 lo, uint256 hi, uint256 packets, uint256 dayCap, uint256 spotNeed, uint256 perpNeed, uint8 gate, uint256 life)");

const bscLogs = createPublicClient({ transport: http("https://bsc.publicnode.com", { timeout: 20_000 }) });

const claimedCache = new Map<string, { at: number; value: bigint }>();

export async function readClaimed(chain: GiftChain, pool: Hex, balance: bigint): Promise<bigint> {
  const key = `${chain}:${pool.toLowerCase()}:${balance.toString()}`;
  const hit = claimedCache.get(key);
  if (hit && Date.now() - hit.at < 20_000) return hit.value;
  const live = chain === "bsc" ? bscLogs : client(chain);
  const tip = await live.getBlockNumber();
  const span = chain === "bsc" ? 8_000n : 20_000n;
  let cursor = tip;
  let claimed = 0n;
  let funded = 0n;
  let sawFund = false;
  for (let i = 0; i < 8 && cursor > 0n; i++) {
    const from = cursor > span ? cursor - span + 1n : 0n;
    const [claims, funds] = await Promise.all([
      live.getLogs({ address: pool, event: claimedEvent, fromBlock: from, toBlock: cursor }).catch(() => []),
      live.getLogs({ address: pool, event: fundedEvent, fromBlock: from, toBlock: cursor }).catch(() => []),
    ]);
    for (const log of claims) claimed += log.args.amount ?? 0n;
    for (const log of funds) {
      funded += log.args.amount ?? 0n;
      sawFund = true;
    }
    if (sawFund || from === 0n) break;
    cursor = from - 1n;
  }
  const value = sawFund && funded >= balance ? funded - balance : claimed;
  claimedCache.set(key, { at: Date.now(), value });
  return value;
}

export async function readPaid(chain: GiftChain, lane: GiftLane = "official"): Promise<bigint | null> {
  try {
    if (!(await redCode(chain, lane))) return 0n;
    const pool = packetOf(chain, lane);
    const live = chain === "bsc" ? bscLogs : client(chain);
    const ready = await live.readContract({ address: pool, abi: RED_PACKET_ABI, functionName: "ready" });
    if (!ready) return 0n;
    const c = live;
    const tip = await c.getBlockNumber();
    const span = chain === "bsc" ? 12_000n : 100n;
    const steps = chain === "bsc" ? 24 : 30;
    let cursor = tip;
    let ruleAt: bigint | null = null;
    let paid = 0n;
    for (let i = 0; i < steps && cursor > 0n; i++) {
      const from = cursor > span ? cursor - span + 1n : 0n;
      const [rules, logs] = await Promise.all([
        c.getLogs({ address: pool, event: ruleEvent, fromBlock: from, toBlock: cursor }),
        c.getLogs({ address: pool, event: claimedEvent, fromBlock: from, toBlock: cursor }),
      ]);
      if (rules.length) {
        ruleAt = rules[rules.length - 1]?.blockNumber ?? from;
        for (const log of logs) {
          if (log.blockNumber != null && log.blockNumber >= ruleAt) paid += log.args.amount ?? 0n;
        }
        break;
      }
      for (const log of logs) paid += log.args.amount ?? 0n;
      if (from === 0n) break;
      cursor = from - 1n;
    }
    return ruleAt == null ? null : paid;
  } catch {
    return null;
  }
}

export async function readMyClaims(account: string): Promise<ClaimRow[]> {
  const saved = readSavedClaims(account);
  const found: ClaimRow[] = [];
  const jobs: Promise<void>[] = [];
  for (const chain of ["xlayer", "bsc"] as const) {
    for (const lane of ["official", "volunteer"] as const) {
      jobs.push((async () => {
        if (!(await redCode(chain, lane))) return;
        const pool = packetOf(chain, lane);
        const c = client(chain);
        const tip = await c.getBlockNumber();
        const from = tip > 80_000n ? tip - 80_000n : 0n;
        const logs = await c.getLogs({ address: pool, event: claimedEvent, args: { who: getAddress(account) }, fromBlock: from, toBlock: tip });
        if (!logs.length) return;
        const book = await readRed(chain, null, lane);
        const name = book.asset?.zh ?? "";
        const blocks = new Map<bigint, number>();
        await Promise.all([...new Set(logs.map((log) => log.blockNumber).filter((n): n is bigint => n != null))].map(async (block) => {
          const row = await c.getBlock({ blockNumber: block });
          blocks.set(block, Number(row.timestamp) * 1000);
        }));
        for (const log of logs) {
          if (!log.transactionHash || log.blockNumber == null) continue;
          found.push({
            chain,
            lane,
            amount: giftText(log.args.amount ?? 0n, book.asset),
            name,
            at: blocks.get(log.blockNumber) ?? 0,
            tx: log.transactionHash,
          });
        }
      })().catch(() => undefined));
    }
  }
  await Promise.all(jobs);
  const map = new Map<string, ClaimRow>();
  for (const row of found) map.set(row.tx.toLowerCase(), row);
  for (const row of saved) {
    const key = row.tx.toLowerCase();
    const prev = map.get(key);
    map.set(key, prev ? { ...prev, amount: row.amount || prev.amount, name: row.name || prev.name, at: row.at || prev.at } : row);
  }
  return [...map.values()].sort((a, b) => b.at - a.at);
}
