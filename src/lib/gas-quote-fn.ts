import { createServerFn } from "@tanstack/react-start";
import type { LoadedGasQuote } from "@/lib/gas-quote-load";

export const fetchGasQuote = createServerFn({ method: "POST" })
  .validator((input: { toBnb?: boolean; from?: string; amount?: string }) => {
    const from = input?.from ?? "";
    const amount = input?.amount ?? "";
    if (!/^0x[a-fA-F0-9]{40}$/.test(from)) throw new Error("from");
    if (!/^[1-9]\d*$/.test(amount)) throw new Error("amount");
    return { toBnb: input?.toBnb === true, from, amount };
  })
  .handler(async ({ data }): Promise<LoadedGasQuote> => {
    const { loadGasQuote } = await import("./gas-quote-load");
    return loadGasQuote(data.toBnb, data.from, BigInt(data.amount));
  });
