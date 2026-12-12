/** TapeLiquid points. Scores keep one decimal. Volume uses floor(log2(usd / 0.5)) + 1. */

export const ALPHA_WINDOW = 14;
export const ALPHA_HOLD_HOURS = 2;
export const ALPHA_VOLUME_CAP = 20;
export const ALPHA_TRADE_LIMIT = 80;
export const ALPHA_TAPE_MULT = 1.5;
export const ALPHA_PAIR_MULT = 1.2;
export const ALPHA_NEW_MULT = 2;
export const ALPHA_CLAIM_MIN = 100;
export const ALPHA_CLAIM_COST = 10;
export const ALPHA_CLAIM_HOURS = 24;

export type AlphaDay = {
  day: string;
  holdUsd: number;
  holdPts: number;
  tapeUsd: number;
  bemUsd: number;
  pairUsd: number;
  volPts: number;
  extra: number;
  trades: number;
  total: number;
};

/** $5→1, $20→2, $100→3, $500→4. The splits at 50 and 200 do not change the score. */
export function holdPoints(usd: number): number {
  if (!(usd >= 5)) return 0;
  if (usd < 20) return 1;
  if (usd < 100) return 2;
  if (usd < 500) return 3;
  return 4;
}

export function volumeBase(usd: number): number {
  if (!(usd >= 0.5)) return 0;
  return 1 + Math.floor(Math.log2(usd / 0.5));
}

export function volumePoints(tapeUsd: number, bemUsd: number, pairUsd: number, trades = 0): number {
  const raw =
    volumeBase(tapeUsd) * ALPHA_TAPE_MULT +
    volumeBase(bemUsd) +
    volumeBase(pairUsd) * ALPHA_TAPE_MULT * ALPHA_PAIR_MULT;
  const cut = trades > ALPHA_TRADE_LIMIT ? raw * 0.5 : raw;
  return Math.min(ALPHA_VOLUME_CAP, Math.round(cut * 10) / 10);
}

export function dayTotal(
  holdUsd: number,
  tapeUsd: number,
  bemUsd: number,
  pairUsd: number,
  extra = 0,
  countHold = true,
  trades = 0,
): Pick<AlphaDay, "holdPts" | "volPts" | "total"> {
  const holdPts = countHold ? holdPoints(holdUsd) : 0;
  const volPts = holdPoints(holdUsd) === 0 ? 0 : volumePoints(tapeUsd, bemUsd, pairUsd, trades);
  const total = Math.round((holdPts + volPts + extra) * 10) / 10;
  return { holdPts, volPts, total };
}

export function sumPoints(days: AlphaDay[]): number {
  return Math.round(days.reduce((sum, day) => sum + day.total, 0) * 10) / 10;
}

export function netPoints(gross: number, spent: number): number {
  return Math.max(0, Math.round((gross - spent) * 10) / 10);
}

/** A successful claim adds the campaign cost. It does not wipe the whole score. */
export function spentAfterClaim(spent: number, cost: number): number {
  return Math.round((spent + cost) * 10) / 10;
}

export type ClaimBlock = "ok" | "low" | "taken" | "full" | "empty" | "closed";

/** The page blocks a claim before any wallet popup. Points are the net score. */
export function claimBlock(input: {
  points: number;
  min: number;
  cost: number;
  taken: boolean;
  filled: number;
  slots: number;
  remaining: bigint;
  each: bigint;
  live: boolean;
}): ClaimBlock {
  if (!input.live || input.slots <= 0) return "closed";
  if (input.taken) return "taken";
  if (input.filled >= input.slots) return "full";
  if (input.each <= 0n || input.remaining < input.each) return "empty";
  if (!(input.points >= input.min) || input.points + 1e-9 < input.cost) return "low";
  return "ok";
}

export function utcDay(ts: number): string {
  return new Date(ts).toISOString().slice(0, 10);
}

export function lastDays(now = Date.now(), n = ALPHA_WINDOW): string[] {
  const end = Date.parse(`${utcDay(now)}T00:00:00.000Z`);
  return Array.from({ length: n }, (_, i) => utcDay(end - (n - 1 - i) * 86_400_000));
}

/** The part of a buy hedged by more than half, inside one 30-minute bucket, is dropped. */
export function countedBuy(buyUsd: number, sellUsd: number): number {
  if (!(buyUsd > 0)) return 0;
  return Math.max(0, buyUsd - Math.max(0, sellUsd - buyUsd * 0.5));
}

export function punkBonus(tier: string): number {
  if (tier === "稀有" || tier === "史诗" || tier === "传说") return 1.5;
  if (tier === "少见") return 1;
  return 0.5;
}
