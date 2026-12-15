import type { Hex } from "viem";
import { assertGasQuote, type RawGasQuote } from "@/lib/gas-quote-check";

const SWAP = "https://api.symbiosis.finance/crosschain/v1/swap";

export type LoadedGasQuote = {
  toBnb: boolean;
  amountIn: string;
  amountOut: string;
  amountOutMin: string;
  to: Hex;
  data: Hex;
  value: string;
  chainId: 56 | 196;
};

/** Ask the bridge from this server. The browser often cannot reach it. */
export async function loadGasQuote(toBnb: boolean, from: string, amount: bigint): Promise<LoadedGasQuote> {
  if (amount <= 0n) throw new Error("amount");
  const sourceChain = toBnb ? 196 : 56;
  const targetChain = toBnb ? 56 : 196;
  const body = {
    tokenAmountIn: { chainId: sourceChain, address: "", amount: amount.toString(), decimals: 18 },
    tokenOut: { chainId: targetChain, address: "", symbol: toBnb ? "BNB" : "OKB", decimals: 18 },
    from,
    to: from,
    slippage: 100,
  };
  let res = await fetch(SWAP, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  for (let i = 0; i < 3 && res.status === 429; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1200 * (i + 1)));
    res = await fetch(SWAP, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }
  if (res.status === 429) throw new Error("busy");
  if (!res.ok) {
    const text = await res.text();
    if (/too low|amount is too/i.test(text)) throw new Error("small");
    throw new Error("quote");
  }
  const json = (await res.json()) as RawGasQuote;
  const checked = await assertGasQuote(
    { sourceChain, targetChain, user: from, amountIn: amount, symbolOut: toBnb ? "BNB" : "OKB" },
    json,
  );
  return {
    toBnb,
    amountIn: amount.toString(),
    amountOut: checked.amountOut.toString(),
    amountOutMin: checked.amountOutMin.toString(),
    to: checked.to,
    data: checked.data,
    value: checked.value.toString(),
    chainId: checked.chainId,
  };
}
