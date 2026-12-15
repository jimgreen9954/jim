import { encodeDeployData, encodeFunctionData, parseAbi, type Hex } from "viem";
import { bscClient, BSC } from "@/lib/bsc";
import { ALPHA_CLAIM_COST, ALPHA_CLAIM_MIN } from "@/lib/alpha";
import { ALPHA_DROP_BYTECODE, ALPHA_SCORE_BYTECODE } from "@/lib/alpha-drop-bytecode";
import { TAPE_BEM, TAPE_TOKEN } from "@/lib/tape-pool";
import { xClient } from "@/lib/xlayer";
import { OKB } from "@/lib/okb";
import { armChain, ensureProvider } from "@/lib/wallet";

/** Filled in after the multisig deploys. A remembered address from that deploy overrides a zero. */
export const ALPHA_DROP: Record<56 | 196, Hex> = {
  56: "0x0000000000000000000000000000000000000000",
  196: "0x0000000000000000000000000000000000000000",
};

const ZERO = "0x0000000000000000000000000000000000000000" as Hex;
const remembered: Record<56 | 196, Hex> = { 56: ZERO, 196: ZERO };
const scores: Record<56 | 196, Hex> = { 56: ZERO, 196: ZERO };
const OPEN_POOL = "0x58eaD5b41Cfd3627791D439402dd65571c286484" as Hex;

export const SCORE_ABI = parseAbi([
  "function kind() view returns (uint8)",
  "function pointsOf(address) view returns (uint256)",
  "function spotAt(address) view returns (uint256)",
  "function touch()",
  "function trade(uint8,bool,uint256,uint256) payable",
  "function buyBem(uint256,uint256)",
]);

export const DROP_ABI = parseAbi([
  "function safe() view returns (address)",
  "function token() view returns (address)",
  "function each() view returns (uint256)",
  "function slots() view returns (uint256)",
  "function filled() view returns (uint256)",
  "function minPoints() view returns (uint256)",
  "function cost() view returns (uint256)",
  "function remaining() view returns (uint256)",
  "function live() view returns (bool)",
  "function spent(address) view returns (uint256)",
  "function took(address) view returns (bool)",
  "function fund(uint256)",
  "function claim()",
  "function score() view returns (address)",
  "function kind() view returns (uint8)",
]);

const deployAbi = [
  {
    type: "constructor",
    stateMutability: "nonpayable",
    inputs: [
      { name: "token_", type: "address" },
      { name: "each_", type: "uint256" },
      { name: "slots_", type: "uint256" },
      { name: "minPoints_", type: "uint256" },
      { name: "cost_", type: "uint256" },
      { name: "score_", type: "address" },
    ],
  },
] as const;

const scoreAbi = [
  {
    type: "constructor",
    stateMutability: "nonpayable",
    inputs: [
      { name: "tape_", type: "address" },
      { name: "bem_", type: "address" },
      { name: "usdt_", type: "address" },
      { name: "wokb_", type: "address" },
      { name: "pool_", type: "address" },
      { name: "router_", type: "address" },
      { name: "bemV3_", type: "address" },
      { name: "usdtDec_", type: "uint8" },
    ],
  },
] as const;

const erc = parseAbi([
  "function allowance(address,address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
  "function decimals() view returns (uint8)",
]);

export type DropView = {
  live: boolean;
  chain: 56 | 196;
  token: Hex;
  symbol: string;
  decimals: number;
  each: bigint;
  slots: number;
  filled: number;
  min: number;
  cost: number;
  remaining: bigint;
  spent: number;
  taken: boolean;
};

export type DropAsset = { chain: 56 | 196; token: Hex; symbol: string; decimals: number };

export const DROP_ASSETS: DropAsset[] = [
  { chain: 196, token: TAPE_TOKEN, symbol: "TAPE", decimals: 8 },
  { chain: 196, token: TAPE_BEM, symbol: "BEM", decimals: 8 },
  { chain: 196, token: OKB.usdt, symbol: "USDT0", decimals: OKB.usdtDecimals },
  { chain: 56, token: BSC.bem, symbol: "BEM", decimals: BSC.bemDecimals },
  { chain: 56, token: BSC.usdt, symbol: "USDT", decimals: BSC.usdtDecimals },
];

function clientOf(chain: 56 | 196) {
  return chain === 56 ? bscClient : xClient;
}

export function noteDrop(chain: 56 | 196, address: Hex) {
  if (/^0x[a-fA-F0-9]{40}$/.test(address) && address.toLowerCase() !== ZERO) remembered[chain] = address;
}

export function noteScore(chain: 56 | 196, address: Hex) {
  if (/^0x[a-fA-F0-9]{40}$/.test(address) && address.toLowerCase() !== ZERO) scores[chain] = address;
}

export function scoreAddress(chain: 56 | 196): Hex {
  return scores[chain];
}

export function dropAddress(chain: 56 | 196): Hex {
  const known = remembered[chain];
  if (known && known.toLowerCase() !== ZERO) return known;
  return ALPHA_DROP[chain];
}

export function pointsToChain(points: number): bigint {
  return BigInt(Math.round(points * 10));
}

export function pointsFromChain(raw: bigint): number {
  return Number(raw) / 10;
}

export async function readDrop(chain: 56 | 196, account: string | null): Promise<DropView> {
  const blank = (symbol: string): DropView => ({
    live: false,
    chain,
    token: "0x0000000000000000000000000000000000000000",
    symbol,
    decimals: 18,
    each: 0n,
    slots: 0,
    filled: 0,
    min: ALPHA_CLAIM_MIN,
    cost: ALPHA_CLAIM_COST,
    remaining: 0n,
    spent: 0,
    taken: false,
  });
  const drop = dropAddress(chain);
  if (drop === ZERO) return blank(chain === 56 ? "BSC" : "X Layer");
  const code = await clientOf(chain).getCode({ address: drop });
  if (!code || code === "0x") return blank(chain === 56 ? "BSC" : "X Layer");
  const c = clientOf(chain);
  const [token, each, slots, filled, minPoints, cost, remaining, live, spent, took] = await Promise.all([
    c.readContract({ address: drop, abi: DROP_ABI, functionName: "token" }),
    c.readContract({ address: drop, abi: DROP_ABI, functionName: "each" }),
    c.readContract({ address: drop, abi: DROP_ABI, functionName: "slots" }),
    c.readContract({ address: drop, abi: DROP_ABI, functionName: "filled" }),
    c.readContract({ address: drop, abi: DROP_ABI, functionName: "minPoints" }),
    c.readContract({ address: drop, abi: DROP_ABI, functionName: "cost" }),
    c.readContract({ address: drop, abi: DROP_ABI, functionName: "remaining" }),
    c.readContract({ address: drop, abi: DROP_ABI, functionName: "live" }),
    account
      ? c.readContract({ address: drop, abi: DROP_ABI, functionName: "spent", args: [account as Hex] })
      : Promise.resolve(0n),
    account
      ? c.readContract({ address: drop, abi: DROP_ABI, functionName: "took", args: [account as Hex] })
      : Promise.resolve(false),
  ]);
  const known = DROP_ASSETS.find((row) => row.chain === chain && row.token.toLowerCase() === token.toLowerCase());
  let decimals = known?.decimals ?? 18;
  if (!known) {
    try {
      decimals = Number(await c.readContract({ address: token, abi: erc, functionName: "decimals" }));
    } catch {
      decimals = 18;
    }
  }
  return {
    live: Boolean(live),
    chain,
    token,
    symbol: known?.symbol ?? "TOKEN",
    decimals,
    each,
    slots: Number(slots),
    filled: Number(filled),
    min: pointsFromChain(minPoints),
    cost: pointsFromChain(cost),
    remaining,
    spent: pointsFromChain(spent),
    taken: Boolean(took),
  };
}

export async function sendDrop(from: string, chain: 56 | 196, to: Hex, data: Hex): Promise<Hex> {
  const eth = await ensureProvider();
  await armChain(chain);
  const hash = (await eth.request({
    method: "eth_sendTransaction",
    params: [{ from, to, data, chainId: chain === 56 ? "0x38" : "0xc4" }],
  })) as Hex;
  return hash;
}

export async function waitDrop(chain: 56 | 196, hash: Hex): Promise<void> {
  const c = clientOf(chain);
  for (let i = 0; i < 40; i += 1) {
    const rec = await c.getTransactionReceipt({ hash }).catch(() => null);
    if (rec) {
      if (rec.status !== "success") throw new Error("fail");
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  throw new Error("pending");
}

export function deployScoreData(chain: 56 | 196): Hex {
  const args =
    chain === 196
      ? [TAPE_TOKEN, TAPE_BEM, OKB.usdt, OKB.wokb, OPEN_POOL, OKB.router, ZERO, 6]
      : [ZERO, BSC.bem, BSC.usdt, ZERO, ZERO, BSC.router, BSC.pool, 18];
  return encodeDeployData({
    abi: scoreAbi,
    bytecode: ALPHA_SCORE_BYTECODE,
    args: args as [Hex, Hex, Hex, Hex, Hex, Hex, Hex, number],
  });
}

export function deployDropData(token: Hex, each: bigint, slots: number, minPoints: bigint, cost: bigint, score: Hex): Hex {
  return encodeDeployData({
    abi: deployAbi,
    bytecode: ALPHA_DROP_BYTECODE,
    args: [token, each, BigInt(slots), minPoints, cost, score],
  });
}

export async function sendDeploy(from: string, chain: 56 | 196, data: Hex): Promise<Hex> {
  const eth = await ensureProvider();
  await armChain(chain);
  return (await eth.request({
    method: "eth_sendTransaction",
    params: [{ from, data, chainId: chain === 56 ? "0x38" : "0xc4" }],
  })) as Hex;
}

export async function deployedAddress(chain: 56 | 196, hash: Hex): Promise<Hex> {
  const c = clientOf(chain);
  for (let i = 0; i < 40; i += 1) {
    const rec = await c.getTransactionReceipt({ hash }).catch(() => null);
    if (rec) {
      if (rec.status !== "success" || !rec.contractAddress) throw new Error("fail");
      return rec.contractAddress;
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  throw new Error("pending");
}

export function fundData(amount: bigint): Hex {
  return encodeFunctionData({ abi: DROP_ABI, functionName: "fund", args: [amount] });
}

export function claimData(): Hex {
  return encodeFunctionData({ abi: DROP_ABI, functionName: "claim" });
}

export function touchData(): Hex {
  return encodeFunctionData({ abi: SCORE_ABI, functionName: "touch" });
}

export function tradeData(quote: 0 | 1, tapeIn: boolean, amountIn: bigint, minOut: bigint): Hex {
  return encodeFunctionData({ abi: SCORE_ABI, functionName: "trade", args: [quote, tapeIn, amountIn, minOut] });
}

export function approveData(spender: Hex, amount: bigint): Hex {
  return encodeFunctionData({ abi: erc, functionName: "approve", args: [spender, amount] });
}

export async function readPoints(chain: 56 | 196, account: string): Promise<number | null> {
  const score = scoreAddress(chain);
  if (!score || score.toLowerCase() === ZERO) return null;
  try {
    const raw = await clientOf(chain).readContract({
      address: score,
      abi: SCORE_ABI,
      functionName: "pointsOf",
      args: [account as Hex],
    });
    return pointsFromChain(raw);
  } catch {
    return null;
  }
}
