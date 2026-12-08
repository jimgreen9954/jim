import { createPublicClient, fallback, http, parseAbi, type Hex } from "viem";

/** TapeAI inner pool. Not graduated, so spot trades here, not on Pancake. */
export const TAI_POOL = "0x0B68BF3a5af7538F0013F79a3fe0427D3e231B08" as Hex;
export const TAI_TOKEN = "0x60A764cc6d9242f272C5605BCF036Fc6A3F2EFbe" as Hex;
export const TAI_INSTANT_BPS = 5000;
export const TAI_UNLOCK_DAYS = 14;

const abi = parseAbi([
  "function quoteBuy(uint256 amountIn) view returns (uint256 instantIn, uint256 reservoir, uint256 fee, uint256 gross, uint256 tax, uint256 net)",
  "function quoteSell(uint256 amountIn) view returns (uint256 wad, uint256 rest, uint256 gross, uint256 fee, uint256 net)",
  "function quoteBuyWithUSDT(uint256 amountIn) view returns (uint256 bemIn)",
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

export async function quoteTaiPoolSell(taiIn: bigint): Promise<bigint> {
  const row = await client.readContract({ address: TAI_POOL, abi, functionName: "quoteSell", args: [taiIn] });
  return row[4];
}

export async function quoteTaiPoolUsdt(usdtIn: bigint) {
  const bemIn = await client.readContract({ address: TAI_POOL, abi, functionName: "quoteBuyWithUSDT", args: [usdtIn] });
  const bought = await client.readContract({ address: TAI_POOL, abi, functionName: "quoteBuy", args: [bemIn] });
  return { bemIn, net: bought[5] };
}
