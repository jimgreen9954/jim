import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createPublicClient, http, parseAbi, type Hex } from "viem";
import { BSC_SAFE, XLAYER_SAFE } from "@/lib/chain-marks";

const file = "/workspace/data/alpha-drop.json";
const zero = "0x0000000000000000000000000000000000000000";
const abi = parseAbi([
  "function kind() view returns (uint8)",
  "function safe() view returns (address)",
]);

export type DropSide = { drop: Hex; score: Hex };
export type DropBook = { "56": DropSide; "196": DropSide };

function side(): DropSide {
  return { drop: zero, score: zero };
}

function blank(): DropBook {
  return { "56": side(), "196": side() };
}

export function readBook(): DropBook {
  try {
    const row = JSON.parse(readFileSync(file, "utf8")) as DropBook;
    if (!row?.["56"]?.drop || !row?.["196"]?.drop) return blank();
    return row;
  } catch {
    return blank();
  }
}

export async function rememberDrop(chain: 56 | 196, hash: Hex): Promise<DropSide> {
  const client = createPublicClient({
    transport: http(chain === 56 ? "https://bsc.publicnode.com" : "https://rpc.xlayer.tech", { timeout: 20_000 }),
  });
  const [receipt, tx] = await Promise.all([
    client.getTransactionReceipt({ hash }),
    client.getTransaction({ hash }),
  ]);
  if (receipt.status !== "success" || !receipt.contractAddress) throw new Error("deploy");
  const expect = chain === 56 ? BSC_SAFE : XLAYER_SAFE;
  if (tx.from.toLowerCase() !== expect.toLowerCase()) throw new Error("safe");
  const born = receipt.contractAddress;
  const which = await client.readContract({ address: born, abi, functionName: "kind" });
  const book = readBook();
  const key = String(chain) as "56" | "196";
  if (which === 1) book[key].score = born;
  else if (which === 2) {
    const safe = await client.readContract({ address: born, abi, functionName: "safe" });
    if (safe.toLowerCase() !== expect.toLowerCase()) throw new Error("safe");
    book[key].drop = born;
  } else {
    throw new Error("kind");
  }
  mkdirSync("/workspace/data", { recursive: true });
  writeFileSync(file, JSON.stringify(book));
  return book[key];
}
