import { createPublicClient, encodeFunctionData, fallback, http, parseAbi, type Hex } from "viem";
import { ensureProvider } from "@/lib/wallet";

/** TapeAI inner pool. Not graduated, so spot trades here, not on Pancake. */
export const TAI_POOL = "0x0B68BF3a5af7538F0013F79a3fe0427D3e231B08" as Hex;
export const TAI_TOKEN = "0x60A764cc6d9242f272C5605BCF036Fc6A3F2EFbe" as Hex;
export const TAI_INSTANT_BPS = 5000;
export const TAI_UNLOCK_DAYS = 14;

const abi = parseAbi([
  "function quoteBuy(uint256 amountIn) view returns (uint256 instantIn, uint256 reservoir, uint256 fee, uint256 gross, uint256 tax, uint256 net)",
  "function quoteSell(uint256 amountIn) view returns (uint256 wad, uint256 rest, uint256 gross, uint256 fee, uint256 net)",
  "function quoteBuyWithUSDT(uint256 amountIn) view returns (uint256 bemIn)",
  "function releasable(address account) view returns (uint256)",
  "function pendingRelease(address account) view returns (uint256)",
  "function position(address account) view returns (uint256 budget, uint256 spent, uint256 opened, uint256 updated)",
  "function buy(uint256 amountIn, uint256 minOut)",
  "function sell(uint256 amountIn, uint256 minOut)",
  "function deposit(uint256 amount)",
  "function assetOf(address account) view returns (uint256)",
  "function buyWithUSDT(uint256 amountIn, uint256 minBem, uint256 minOut)",
  "function buyWithReleased(uint256 amount, uint256 minOut)",
  "function redeem(uint256 amount)",
  "function transferAsset(address to, uint256 amount)",
  "function graduated() view returns (bool)",
]);

const client = createPublicClient({
  transport: fallback(
    [
      http("https://bsc-dataseed.binance.org", { timeout: 8_000, retryCount: 0 }),
      http("https://bsc.publicnode.com", { timeout: 8_000, retryCount: 0 }),
    ],
    { rank: false },
  ),
});

export async function quoteTaiPoolBuy(bemIn: bigint) {
  const row = await client.readContract({ address: TAI_POOL, abi, functionName: "quoteBuy", args: [bemIn] });
  return { instantIn: row[0], reservoir: row[1], fee: row[2], gross: row[3], tax: row[4], net: row[5] };
}

export async function quoteTaiPoolSell(taiIn: bigint): Promise<bigint> {
  const row = await client.readContract({ address: TAI_POOL, abi, functionName: "quoteSell", args: [taiIn] });
  return row[4];
}

export async function quoteTaiPoolUsdt(usdtIn: bigint) {
  const bemIn = await client.readContract({ address: TAI_POOL, abi, functionName: "quoteBuyWithUSDT", args: [usdtIn] });
  const bought = await quoteTaiPoolBuy(bemIn);
  return { bemIn, ...bought };
}

export async function readTaiRelease(account: string) {
  const who = account as Hex;
  const [released, pending, asset, live] = await Promise.all([
    client.readContract({ address: TAI_POOL, abi, functionName: "releasable", args: [who] }),
    client.readContract({ address: TAI_POOL, abi, functionName: "pendingRelease", args: [who] }),
    client.readContract({ address: TAI_POOL, abi, functionName: "assetOf", args: [who] }),
    client.readContract({ address: TAI_POOL, abi, functionName: "graduated" }),
  ]);
  return { released, pending, tai: asset, graduated: Boolean(live) };
}

let graduatedAt = 0;
let graduatedOn = false;

export async function taiGraduated(): Promise<boolean> {
  if (Date.now() - graduatedAt < 20_000) return graduatedOn;
  const live = await client.readContract({ address: TAI_POOL, abi, functionName: "graduated" });
  graduatedOn = Boolean(live);
  graduatedAt = Date.now();
  return graduatedOn;
}

async function sendPool(from: string, data: Hex): Promise<Hex> {
  const eth = await ensureProvider();
  try {
    await client.call({ account: from as Hex, to: TAI_POOL, data });
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    throw new Error(message || "revert");
  }
  const hash = (await eth.request({
    method: "eth_sendTransaction",
    params: [{ from, to: TAI_POOL, data, value: "0x0" }],
  })) as Hex;
  const receipt = await client.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (receipt.status !== "success") throw new Error("revert");
  return hash;
}

export async function buyReleasedTai(from: string, amount: bigint): Promise<Hex> {
  if (amount <= 0n) throw new Error("empty");
  const quoted = await quoteTaiPoolBuy(amount);
  const minOut = (quoted.net * 99n) / 100n;
  const data = encodeFunctionData({ abi, functionName: "buyWithReleased", args: [amount, minOut] });
  return sendPool(from, data);
}

export function taiBuyData(amountIn: bigint, minOut: bigint): Hex {
  return encodeFunctionData({ abi, functionName: "buy", args: [amountIn, minOut] });
}

export function taiSellData(amountIn: bigint, minOut: bigint): Hex {
  return encodeFunctionData({ abi, functionName: "sell", args: [amountIn, minOut] });
}

export function taiDepositData(amountIn: bigint): Hex {
  return encodeFunctionData({ abi, functionName: "deposit", args: [amountIn] });
}

export function taiUsdtBuyData(amountIn: bigint, minOut: bigint, minBem: bigint): Hex {
  return encodeFunctionData({ abi, functionName: "buyWithUSDT", args: [amountIn, minBem, minOut] });
}

export async function redeemTai(from: string, amount: bigint): Promise<Hex> {
  if (amount <= 0n) throw new Error("empty");
  const data = encodeFunctionData({ abi, functionName: "redeem", args: [amount] });
  return sendPool(from, data);
}

/** Moves TAI credited inside the official pool. This is the transfer tapeup.io uses before graduation. */
export async function transferTaiAsset(from: string, to: string, amount: bigint): Promise<Hex> {
  if (amount <= 0n) throw new Error("empty");
  if (!/^0x[a-fA-F0-9]{40}$/.test(to)) throw new Error("address");
  const data = encodeFunctionData({ abi, functionName: "transferAsset", args: [to as Hex, amount] });
  return sendPool(from, data);
}

export async function taiAssetOf(account: Hex): Promise<bigint> {
  return client.readContract({ address: TAI_POOL, abi, functionName: "assetOf", args: [account] });
}
