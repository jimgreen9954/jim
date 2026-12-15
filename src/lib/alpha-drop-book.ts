import { createServerFn } from "@tanstack/react-start";
import type { Hex } from "viem";

export const readAlphaDrops = createServerFn({ method: "GET" }).handler(async () => {
  const { readBook } = await import("./alpha-drop-book.server");
  return readBook();
});

export const rememberAlphaDrop = createServerFn({ method: "POST" })
  .validator((input: { chain?: number; hash?: string }) => {
    const chain = input?.chain;
    const hash = input?.hash ?? "";
    if (chain !== 56 && chain !== 196) throw new Error("chain");
    if (!/^0x[a-fA-F0-9]{64}$/.test(hash)) throw new Error("hash");
    return { chain: chain as 56 | 196, hash: hash as Hex };
  })
  .handler(async ({ data }) => {
    const { rememberDrop } = await import("./alpha-drop-book.server");
    const address = await rememberDrop(data.chain, data.hash);
    return { address };
  });
