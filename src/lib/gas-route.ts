import type { Hex } from "viem";
import { BSC, BSC_SAFE, XLAYER_SAFE } from "@/lib/bsc";
import { sendFeeAndSwap } from "@/lib/fee-pack";
import { fetchGasQuote } from "@/lib/gas-quote-fn";
import { deskParts } from "@/lib/invite-cut";
import { TxPending } from "@/lib/chain-marks";
import { switchDeskChain } from "@/lib/wallet";
import { XLAYER } from "@/lib/xlayer";

const RPC = {
  xlayer: ["https://rpc.xlayer.tech", "https://xlayerrpc.okx.com", XLAYER.rpc],
  bsc: ["https://bsc.publicnode.com", "https://bsc-dataseed.bnbchain.org", BSC.rpc],
} as const;

export type GasQuote = {
  toBnb: boolean;
  amountIn: bigint;
  amountOut: bigint;
  amountOutMin: bigint;
  to: Hex;
  data: Hex;
  value: bigint;
  chainId: 56 | 196;
};

async function nativeBalance(chain: "xlayer" | "bsc", who: Hex): Promise<bigint | null> {
  for (const url of RPC[chain]) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getBalance", params: [who, "latest"] }),
      });
      const json = (await res.json()) as { result?: string };
      if (json.result) return BigInt(json.result);
    } catch {
      /* next */
    }
  }
  return null;
}

export async function payBalance(toBnb: boolean, account: string | null): Promise<bigint | null> {
  if (!account) return null;
  return nativeBalance(toBnb ? "xlayer" : "bsc", account as Hex);
}

export async function quoteGasRoute(toBnb: boolean, from: string, amount: bigint): Promise<GasQuote> {
  if (amount <= 0n) throw new Error("amount");
  try {
    const row = await fetchGasQuote({ data: { toBnb, from, amount: amount.toString() } });
    return {
      toBnb: row.toBnb,
      amountIn: BigInt(row.amountIn),
      amountOut: BigInt(row.amountOut),
      amountOutMin: BigInt(row.amountOutMin),
      to: row.to,
      data: row.data,
      value: BigInt(row.value),
      chainId: row.chainId,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err ?? "");
    if (message.includes("small")) throw new Error("small");
    if (message.includes("busy")) throw new Error("busy");
    throw new Error("quote");
  }
}

async function rehearsal(chain: 56 | 196, from: string, to: Hex, data: Hex, value: bigint): Promise<void> {
  const urls = chain === 56 ? RPC.bsc : RPC.xlayer;
  const tx = { from, to, data, value: `0x${value.toString(16)}` };
  let sawRevert = false;
  for (const url of urls) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_estimateGas", params: [tx, "latest"] }),
      });
      const json = (await res.json()) as { result?: string; error?: { message?: string } };
      if (json.result) return;
      const message = json.error?.message ?? "";
      if (/insufficient funds/i.test(message)) throw new Error("balance");
      if (/revert|execution/i.test(message)) sawRevert = true;
    } catch (err) {
      if (err instanceof Error && (err.message === "balance" || err.message === "revert")) throw err;
    }
  }
  if (sawRevert) throw new Error("revert");
}

async function mined(chain: "xlayer" | "bsc", hash: Hex): Promise<"ok" | "bad" | "wait"> {
  for (let i = 0; i < 15; i++) {
    for (const url of RPC[chain]) {
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getTransactionReceipt", params: [hash] }),
        });
        const json = (await res.json()) as { result?: { status?: string } | null };
        const status = json.result?.status;
        if (status === "0x1") return "ok";
        if (status === "0x0") return "bad";
      } catch {
        /* next rpc */
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  return "wait";
}

function gasKey(from: string, amount: bigint) {
  return `tl-gas:${from.toLowerCase()}:${amount}`;
}

export async function sendGasRoute(toBnb: boolean, from: string, amount: bigint, ready?: GasQuote | null): Promise<Hex> {
  const chain = toBnb ? "xlayer" : "bsc";
  const parts = await deskParts(chain, from, amount);
  if (parts.swapIn <= 0n) throw new Error("amount");
  const reserve = toBnb ? 2_000_000_000_000_000n : 3_000_000_000_000_000n;
  const bal = await nativeBalance(chain, from as Hex);
  if (bal != null && bal < amount + reserve) throw new Error("balance");
  const same =
    ready &&
    ready.toBnb === toBnb &&
    ready.chainId === (toBnb ? 196 : 56) &&
    ready.amountIn === parts.swapIn &&
    ready.value === parts.swapIn;
  const quote = same ? ready : await quoteGasRoute(toBnb, from, parts.swapIn);
  if (quote.value !== parts.swapIn) throw new Error("quote");
  await rehearsal(quote.chainId, from, quote.to, quote.data, quote.value);
  await switchDeskChain(quote.chainId);
  const safe = (toBnb ? XLAYER_SAFE : BSC_SAFE) as Hex;
  const key = gasKey(from, amount);
  let prior = "";
  try {
    prior = sessionStorage.getItem(key) ?? "";
  } catch {
    prior = "";
  }
  if (/^0x[0-9a-fA-F]{64}$/.test(prior)) {
    const state = await mined(chain, prior as Hex);
    if (state === "ok") return prior as Hex;
    if (state === "wait") throw new Error("pending");
    try {
      sessionStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  }
  let hash: Hex;
  try {
    hash = await sendFeeAndSwap({
      from,
      chainId: quote.chainId,
      token: null,
      safe,
      parts,
      swapTo: quote.to,
      data: quote.data,
      value: quote.value,
      pull: 0n,
      spender: quote.to,
      lock: false,
      mark: key,
    });
  } catch (err) {
    if (err instanceof TxPending) throw new Error("pending");
    throw err;
  }
  try {
    sessionStorage.setItem(key, hash);
  } catch {
    /* ignore */
  }
  const state = await mined(chain, hash);
  if (state === "wait") throw new Error("pending");
  if (state === "bad") {
    try {
      sessionStorage.removeItem(key);
    } catch {
      /* ignore */
    }
    throw new Error("reverted");
  }
  try {
    sessionStorage.removeItem(key);
  } catch {
    /* ignore */
  }
  return hash;
}
