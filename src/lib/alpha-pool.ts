/** Same rules as the prize contract. Used by the page and by the flow test. Balances are token units. */

export type Pool = {
  safe: string;
  token: string;
  each: bigint;
  slots: number;
  filled: number;
  min: number;
  cost: number;
  unlock: number;
  remaining: bigint;
  live: boolean;
  spent: Record<string, number>;
  took: Record<string, boolean>;
  bag: Record<string, bigint>;
};

export function emptyPool(safe: string): Pool {
  return {
    safe: safe.toLowerCase(),
    token: "",
    each: 0n,
    slots: 0,
    filled: 0,
    min: 0,
    cost: 0,
    unlock: 0,
    remaining: 0n,
    live: false,
    spent: {},
    took: {},
    bag: {},
  };
}

export function credit(pool: Pool, who: string, amount: bigint): void {
  const key = who.toLowerCase();
  pool.bag[key] = (pool.bag[key] ?? 0n) + amount;
}

function take(pool: Pool, from: string, to: string, amount: bigint): void {
  const src = from.toLowerCase();
  const dst = to.toLowerCase();
  const have = pool.bag[src] ?? 0n;
  if (amount <= 0n || have < amount) throw new Error("bag");
  pool.bag[src] = have - amount;
  pool.bag[dst] = (pool.bag[dst] ?? 0n) + amount;
}

export function openPool(
  pool: Pool,
  from: string,
  token: string,
  each: bigint,
  slots: number,
  min: number,
  cost: number,
  now: number,
  lockMs: number,
): void {
  if (from.toLowerCase() !== pool.safe) throw new Error("safe");
  if (!token || each <= 0n || slots <= 0 || cost <= 0 || lockMs < 30 * 86_400_000) throw new Error("bad");
  if (pool.live && pool.remaining > 0n && now < pool.unlock) throw new Error("live");
  pool.token = token.toLowerCase();
  pool.each = each;
  pool.slots = slots;
  pool.filled = 0;
  pool.min = min;
  pool.cost = cost;
  pool.unlock = now + lockMs;
  pool.remaining = 0n;
  pool.live = true;
  pool.took = {};
}

export function fundPool(pool: Pool, from: string, amount: bigint): void {
  if (from.toLowerCase() !== pool.safe) throw new Error("safe");
  if (!pool.live || amount <= 0n) throw new Error("bad");
  take(pool, from, "pool", amount);
  pool.remaining += amount;
}

export function claimPool(pool: Pool, from: string, points: number): void {
  if (!pool.live) throw new Error("closed");
  const who = from.toLowerCase();
  if (pool.took[who]) throw new Error("taken");
  if (pool.filled >= pool.slots) throw new Error("full");
  if (!(points >= pool.min) || points + 1e-9 < pool.cost) throw new Error("points");
  if (pool.remaining < pool.each) throw new Error("empty");
  pool.took[who] = true;
  pool.filled += 1;
  pool.remaining -= pool.each;
  pool.spent[who] = Math.round(((pool.spent[who] ?? 0) + pool.cost) * 10) / 10;
  take(pool, "pool", who, pool.each);
}

export function withdrawPool(pool: Pool, from: string, now: number): bigint {
  if (from.toLowerCase() !== pool.safe) throw new Error("safe");
  if (now < pool.unlock) throw new Error("early");
  const amount = pool.remaining;
  if (amount <= 0n) throw new Error("empty");
  pool.remaining = 0n;
  pool.live = false;
  take(pool, "pool", from, amount);
  return amount;
}
