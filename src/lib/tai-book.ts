import { encodeFunctionData, type Hex } from "viem";
import { BSC, bscClient, connectBsc } from "@/lib/bsc";
import { grantCalls, sendUserBatch } from "@/lib/one-sign";
import { ensureProvider } from "@/lib/wallet";

/** Live TAI perpetual. Deployed by the BSC multisig. Insurance starts at 0. */
export const TAI_BOOK = "0x0a87B939F1AeE6cf1a788be92A1EF67c200DC6E4" as Hex;
export const TAI_MARK = "0xf70fAa4C82bF6F30DD5238102cE52deCeCd90562" as Hex;

const bookAbi = [
  { name: "cap", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { name: "insurance", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { name: "openNotional", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { name: "openCap", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { name: "fundInsurance", type: "function", stateMutability: "nonpayable", inputs: [{ name: "amount", type: "uint256" }], outputs: [] },
] as const;

const erc20 = [
  { name: "allowance", type: "function", stateMutability: "view", inputs: [{ type: "address" }, { type: "address" }], outputs: [{ type: "uint256" }] },
] as const;

export async function readTaiBook() {
  const [cap, insurance, openNotional, room] = await Promise.all([
    bscClient.readContract({ address: TAI_BOOK, abi: bookAbi, functionName: "cap" }),
    bscClient.readContract({ address: TAI_BOOK, abi: bookAbi, functionName: "insurance" }),
    bscClient.readContract({ address: TAI_BOOK, abi: bookAbi, functionName: "openNotional" }),
    bscClient.readContract({ address: TAI_BOOK, abi: bookAbi, functionName: "openCap" }),
  ]);
  return { cap, insurance, backed: insurance * 20n, openNotional, room, decimals: 18 };
}

/** Pulls only the signer. Does not clear a leftover allowance. */
export async function fundTaiBook(whole: number): Promise<Hex> {
  if (!Number.isFinite(whole) || whole <= 0) throw new Error("amount");
  const from = await connectBsc();
  const amount = BigInt(Math.round(whole)) * 10n ** 18n;
  const allowance = await bscClient.readContract({
    address: BSC.usdt,
    abi: erc20,
    functionName: "allowance",
    args: [from as Hex, TAI_BOOK],
  });
  const data = encodeFunctionData({ abi: bookAbi, functionName: "fundInsurance", args: [amount] });
  if (allowance < amount) {
    return sendUserBatch(from, 56, [...grantCalls(BSC.usdt, TAI_BOOK, allowance, amount), { to: TAI_BOOK, data }]);
  }
  const eth = await ensureProvider();
  return (await eth.request({
    method: "eth_sendTransaction",
    params: [{ from, to: TAI_BOOK, data, value: "0x0" }],
  })) as Hex;
}
