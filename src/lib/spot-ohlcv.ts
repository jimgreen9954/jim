import type { Candle } from "@/lib/bem-ohlcv";
import { geckoFetch } from "@/lib/gecko-pace";
import { STOCKS, type StockKey } from "@/lib/stocks";

export type SpotFrame = "1m" | "5m" | "15m" | "1h" | "1d";
export type SpotPair = "bem" | "bnb" | "okb" | StockKey | "btc" | "xau";

const POOLS: Record<SpotPair, { network: string; pool: string }> = {
  bem: { network: "bsc", pool: "0x3098d7a051045000d68ec0360753a40c8cabea31" },
  bnb: { network: "bsc", pool: "0x172fcd41e0913e95784454622d1c3724f546f849" },
  okb: { network: "x-layer", pool: "0xc71f9e1de80eb505c0cb3bbf90ae6593130e5d25" },
  btc: { network: "bsc", pool: "0x247f51881d1e3ae0f759afb801413a6c948ef442" },
  xau: { network: "bsc", pool: "0x83a0a8a723262651ae9c54bbba929f167443bc59" },
  spy: { network: "bsc", pool: STOCKS.spy.pool },
  qqq: { network: "bsc", pool: STOCKS.qqq.pool },
  aapl: { network: "bsc", pool: STOCKS.aapl.pool },
  nvda: { network: "bsc", pool: STOCKS.nvda.pool },
  intc: { network: "bsc", pool: STOCKS.intc.pool },
  msft: { network: "bsc", pool: STOCKS.msft.pool },
  tsla: { network: "bsc", pool: STOCKS.tsla.pool },
  spcx: { network: "bsc", pool: STOCKS.spcx.pool },
  googl: { network: "bsc", pool: STOCKS.googl.pool },
};

const SPEC: Record<SpotFrame, { path: string; aggregate: number }> = {
  "1m": { path: "minute", aggregate: 1 },
  "5m": { path: "minute", aggregate: 5 },
  "15m": { path: "minute", aggregate: 15 },
  "1h": { path: "hour", aggregate: 1 },
  "1d": { path: "day", aggregate: 1 },
};

const cache = new Map<string, { at: number; rows: Candle[] }>();
const volCache = new Map<string, { at: number; n: number }>();

const EXTRA: Record<string, { network: string; pool: string }> = {
  bembnb: { network: "bsc", pool: "0x172fcd41e0913e95784454622d1c3724f546f849" },
  bemokb: { network: "x-layer", pool: "0x2ccf8aa17f5df9fb5d51c9de12135a913ff29f7a" },
  eth: { network: "bsc", pool: "0xbe141893e4c6ad9272e8c04bab7e6a10604501a5" },
  zec: { network: "bsc", pool: "0x6701b287c8170d6c290c6f4ef426782bd61ae310" },
  upbnb: { network: "bsc", pool: "0x364d573106ff27f3e394ba2377e9b915cf56ba6a" },
  upbem: { network: "bsc", pool: "0x520e6b284e02f130edb718dd90b5b4e025d5ca26" },
  bemx: { network: "x-layer", pool: "0x2ccf8aa17f5df9fb5d51c9de12135a913ff29f7a" },
};

export function deskPool(id: string): { network: string; pool: string } | null {
  if (id in POOLS) return POOLS[id as SpotPair];
  return EXTRA[id] ?? null;
}

/** Rolling 24h dollar volume for one pool. Cached briefly so a quiet minute does not look frozen. */
export async function geckoDayVolume(network: string, pool: string): Promise<number | null> {
  const key = `${network}:${pool.toLowerCase()}`;
  const hit = volCache.get(key);
  if (hit && Date.now() - hit.at < 20_000) return hit.n;
  try {
    const res = await geckoFetch(`https://api.geckoterminal.com/api/v2/networks/${network}/pools/${pool}`);
    if (!res.ok) return hit?.n ?? null;
    const body = (await res.json()) as { data?: { attributes?: { volume_usd?: { h24?: string | number } } } };
    const n = Number(body.data?.attributes?.volume_usd?.h24);
    if (!Number.isFinite(n) || n < 0) return hit?.n ?? null;
    volCache.set(key, { at: Date.now(), n });
    return n;
  } catch {
    return hit?.n ?? null;
  }
}

export async function pullSpot(pair: SpotPair, frame: SpotFrame): Promise<Candle[]> {
  const key = `${pair}:${frame}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 45_000 && hit.rows.length > 0) return hit.rows;
  const pool = POOLS[pair];
  const spec = SPEC[frame];
  try {
    const res = await geckoFetch(
      `https://api.geckoterminal.com/api/v2/networks/${pool.network}/pools/${pool.pool}/ohlcv/${spec.path}?aggregate=${spec.aggregate}&limit=120&currency=usd`,
    );
    if (!res.ok) {
      const { fallbackCandles } = await import("@/lib/chain-candles");
      const span = spec.path === "minute" ? spec.aggregate * 60 : spec.path === "hour" ? 3600 : 86400;
      const rows = await fallbackCandles(
        `https://api.geckoterminal.com/api/v2/networks/${pool.network}/pools/${pool.pool}/ohlcv`,
        span,
        120,
      );
      if (rows.length) cache.set(key, { at: Date.now(), rows });
      return rows.length ? rows : hit?.rows ?? [];
    }
    const body = (await res.json()) as { data?: { attributes?: { ohlcv_list?: number[][] } } };
    const rows = (body.data?.attributes?.ohlcv_list ?? [])
      .slice(0, 120)
      .reverse()
      .flatMap((row) => {
        const candle = { t: Number(row[0]), o: Number(row[1]), h: Number(row[2]), l: Number(row[3]), c: Number(row[4]), v: Number(row[5] ?? 0) };
        return candle.c > 0 ? [candle] : [];
      });
    if (rows.length === 0) return hit?.rows ?? [];
    cache.set(key, { at: Date.now(), rows });
    return rows;
  } catch {
    return hit?.rows ?? [];
  }
}
