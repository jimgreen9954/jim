import { formatUnits } from "viem";
import {
  BSC,
  ERC_BOOKS,
  isErcKey,
  quoteBemBnb,
  quoteExact,
  quoteTaiBem,
  quoteTaiUsdt,
  quoteUpBem,
  quoteUpBnb,
  quoteUpUsdt,
} from "@/lib/bsc";
import { quoteBemOkb, quoteOkb, OKB } from "@/lib/okb";
import { quoteFab } from "@/lib/fab";

export type DepthRow = { px: number; size: number; quote: number };

type Spec = {
  baseDec: number;
  quoteDec: number;
  sell: (baseIn: bigint) => Promise<bigint>;
  buy: (quoteIn: bigint) => Promise<bigint>;
};

const LEVELS = [1, 2, 3, 5, 8, 12, 18, 28, 42, 64, 96, 144];
const cache = new Map<string, { at: number; bids: DepthRow[]; asks: DepthRow[] }>();

function n(value: bigint, decimals: number): number {
  const next = Number(formatUnits(value, decimals));
  return Number.isFinite(next) ? next : 0;
}

function ladder(
  rows: { inn: bigint; out: bigint }[],
  inDec: number,
  outDec: number,
  side: "buy" | "sell",
): DepthRow[] {
  const out: DepthRow[] = [];
  let pin = 0;
  let pout = 0;
  for (const row of rows) {
    const inn = n(row.inn, inDec);
    const got = n(row.out, outDec);
    if (!(inn > pin) || !(got > pout)) break;
    const dIn = inn - pin;
    const dOut = got - pout;
    const base = side === "sell" ? dIn : dOut;
    const quote = side === "sell" ? dOut : dIn;
    if (!(base > 0) || !(quote > 0)) break;
    out.push({ px: quote / base, size: base, quote });
    pin = inn;
    pout = got;
  }
  return out;
}

function specOf(pair: string): Spec | null {
  if (pair === "bem") {
    return {
      baseDec: BSC.bemDecimals,
      quoteDec: 18,
      sell: (amount) => quoteExact(BSC.bem, BSC.usdt, amount, BSC.fee),
      buy: (amount) => quoteExact(BSC.usdt, BSC.bem, amount, BSC.fee),
    };
  }
  if (pair === "bembnb") {
    return {
      baseDec: BSC.bemDecimals,
      quoteDec: 18,
      sell: async (amount) => (await quoteBemBnb("sell", amount)).out,
      buy: async (amount) => (await quoteBemBnb("buy", amount)).out,
    };
  }
  if (pair === "bemokb") {
    return {
      baseDec: BSC.bemDecimals,
      quoteDec: 18,
      sell: (amount) => quoteBemOkb("sell", amount),
      buy: (amount) => quoteBemOkb("buy", amount),
    };
  }
  if (pair === "fab") {
    return {
      baseDec: 8,
      quoteDec: 8,
      sell: (amount) => quoteFab("sell", amount),
      buy: (amount) => quoteFab("buy", amount),
    };
  }
  if (pair === "upusdt") {
    return { baseDec: 18, quoteDec: 18, sell: (amount) => quoteUpUsdt("sell", amount), buy: (amount) => quoteUpUsdt("buy", amount) };
  }
  if (pair === "upbem") {
    return { baseDec: 18, quoteDec: BSC.bemDecimals, sell: (amount) => quoteUpBem("sell", amount), buy: (amount) => quoteUpBem("buy", amount) };
  }
  if (pair === "upbnb") {
    return { baseDec: 18, quoteDec: 18, sell: (amount) => quoteUpBnb("sell", amount), buy: (amount) => quoteUpBnb("buy", amount) };
  }
  if (pair === "taiusdt") {
    return { baseDec: 18, quoteDec: 18, sell: (amount) => quoteTaiUsdt("sell", amount), buy: (amount) => quoteTaiUsdt("buy", amount) };
  }
  if (pair === "taibem") {
    return { baseDec: 18, quoteDec: BSC.bemDecimals, sell: (amount) => quoteTaiBem("sell", amount), buy: (amount) => quoteTaiBem("buy", amount) };
  }
  if (pair === "bnb") {
    return {
      baseDec: 18,
      quoteDec: 18,
      sell: (amount) => quoteExact(BSC.wbnb, BSC.usdt, amount, BSC.bnbFee),
      buy: (amount) => quoteExact(BSC.usdt, BSC.wbnb, amount, BSC.bnbFee),
    };
  }
  if (pair === "okb") {
    return {
      baseDec: 18,
      quoteDec: OKB.usdtDecimals,
      sell: (amount) => quoteOkb("sell", amount),
      buy: (amount) => quoteOkb("buy", amount),
    };
  }
  if (isErcKey(pair)) {
    const book = ERC_BOOKS[pair];
    return {
      baseDec: book.decimals,
      quoteDec: 18,
      sell: (amount) => quoteExact(book.token, BSC.usdt, amount, book.fee),
      buy: (amount) => quoteExact(BSC.usdt, book.token, amount, book.fee),
    };
  }
  return null;
}

/** Sizes that still trade near the touch. Stops before the pool price falls off a cliff. */
async function band(spec: Spec, probe: bigint, touch: number): Promise<bigint[]> {
  let size = probe;
  let good = probe;
  for (let i = 0; i < 8; i++) {
    const next = size * 3n;
    let out = 0n;
    try {
      out = await spec.sell(next);
    } catch {
      out = 0n;
    }
    if (out <= 0n) break;
    const px = n(out, spec.quoteDec) / n(next, spec.baseDec);
    const notion = n(out, spec.quoteDec);
    if (!(px > 0) || px < touch * 0.96 || notion > 50_000) break;
    good = next;
    size = next;
  }
  const top = LEVELS[LEVELS.length - 1];
  const rows: bigint[] = [];
  let prev = 0n;
  for (const weight of LEVELS) {
    let amount = (good * BigInt(weight)) / BigInt(top);
    if (amount < probe) amount = probe;
    if (amount <= prev) continue;
    rows.push(amount);
    prev = amount;
  }
  return rows.length ? rows : [probe];
}

/** Prices the pool itself quotes for larger and larger size. Not resting orders. */
export async function pullPoolDepth(pair: string): Promise<{ bids: DepthRow[]; asks: DepthRow[] }> {
  const hit = cache.get(pair);
  if (hit && Date.now() - hit.at < 20_000 && (hit.bids.length || hit.asks.length)) return hit;
  const spec = specOf(pair);
  if (!spec) return { bids: [], asks: [] };
  const whole = 10n ** BigInt(spec.baseDec);
  let probe = spec.baseDec >= 18 ? whole / 1000n : whole;
  if (probe <= 0n) probe = whole;
  let sold = 0n;
  try {
    sold = await spec.sell(probe);
  } catch {
    sold = 0n;
  }
  const px = n(sold, spec.quoteDec) / n(probe, spec.baseDec);
  if (px > 0 && px < 1 && spec.baseDec >= 18) {
    probe = whole;
    try {
      sold = await spec.sell(probe);
    } catch {
      return hit ?? { bids: [], asks: [] };
    }
  }
  if (sold <= 0n) return hit ?? { bids: [], asks: [] };
  const touch = n(sold, spec.quoteDec) / n(probe, spec.baseDec);
  const bases = await band(spec, probe, touch);
  let topSold = sold;
  let topBase = probe;
  const last = bases[bases.length - 1] ?? probe;
  if (last !== probe) {
    try {
      const got = await spec.sell(last);
      if (got > 0n) {
        topSold = got;
        topBase = last;
      }
    } catch {
      topSold = sold;
      topBase = probe;
    }
  }
  const quotes = bases.map((base) => (topSold * base) / topBase);
  const [sells, buys] = await Promise.all([
    Promise.all(bases.map((amount) => spec.sell(amount).catch(() => 0n))),
    Promise.all(quotes.map((amount) => (amount > 0n ? spec.buy(amount).catch(() => 0n) : Promise.resolve(0n)))),
  ]);
  const bids = ladder(
    bases.map((inn, i) => ({ inn, out: sells[i] ?? 0n })),
    spec.baseDec,
    spec.quoteDec,
    "sell",
  );
  const asks = ladder(
    quotes.map((inn, i) => ({ inn, out: buys[i] ?? 0n })),
    spec.quoteDec,
    spec.baseDec,
    "buy",
  ).reverse();
  const next = { bids, asks };
  if (bids.length || asks.length) cache.set(pair, { at: Date.now(), ...next });
  return next;
}
