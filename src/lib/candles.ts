import { createServerFn } from "@tanstack/react-start";
import { pullPaper, type PaperFrame } from "@/lib/candle-book";
import { pullBem, pullCoin, pullTape, pullXBem, type Candle, type CandleFrame } from "@/lib/bem-ohlcv";
import { pullTaiCandles } from "@/lib/tai-candles";
import { pullSpot, type SpotFrame, type SpotPair } from "@/lib/spot-ohlcv";
import { STOCK_KEYS } from "@/lib/stocks";

export type { Ohlc, PaperFrame } from "@/lib/candle-book";
export { PAPER_FRAMES, paperLabel } from "@/lib/candle-book";
export type { Candle, CandleFrame } from "@/lib/bem-ohlcv";

const frames: CandleFrame[] = ["15s", "1m", "5m", "15m", "1h", "4h", "1d", "1w", "1M", "3M", "1y"];

export const getCandles = createServerFn({ method: "GET" })
  .validator((frame: CandleFrame) => (frames.includes(frame) ? frame : "1m"))
  .handler(async ({ data }) => pullBem(data));

export const getTapeCandles = createServerFn({ method: "GET" })
  .validator((frame: CandleFrame) => (frames.includes(frame) ? frame : "1m"))
  .handler(async ({ data }) => pullTape(data));

export const getXCandles = createServerFn({ method: "GET" })
  .validator((frame: CandleFrame) => (frames.includes(frame) ? frame : "1m"))
  .handler(async ({ data }) => pullXBem(data));

export const getCoinCandles = createServerFn({ method: "GET" })
  .validator((input: { coin?: string; frame?: string }) => ({
    coin: (input?.coin === "eth" || input?.coin === "zec" || input?.coin === "up" || input?.coin === "fab" ? input.coin : "btc") as
      | "btc"
      | "eth"
      | "zec"
      | "up"
      | "fab",
    frame: (frames.includes(input?.frame as CandleFrame) ? input?.frame : "1m") as CandleFrame,
  }))
  .handler(async ({ data }) => pullCoin(data.coin, data.frame));

export const getTaiCandles = createServerFn({ method: "GET" })
  .validator((input: { pair?: string; frame?: string }) => ({
    pair: (input?.pair === "bem" ? "bem" : "usdt") as "usdt" | "bem",
    frame: (frames.includes(input?.frame as CandleFrame) ? input?.frame : "1h") as CandleFrame,
  }))
  .handler(async ({ data }) => pullTaiCandles(data.pair, data.frame));

const spotFrames: SpotFrame[] = ["1m", "5m", "15m", "1h", "1d"];

export const getSpotCandles = createServerFn({ method: "GET" })
  .validator((input: { pair?: string; frame?: string }) => ({
    pair: (input?.pair === "bnb" || input?.pair === "okb" || input?.pair === "btc" || input?.pair === "xau" || STOCK_KEYS.includes(input?.pair as (typeof STOCK_KEYS)[number]) ? input.pair : "bem") as SpotPair,
    frame: (spotFrames.includes(input?.frame as SpotFrame) ? input?.frame : "1m") as SpotFrame,
  }))
  .handler(async ({ data }): Promise<Candle[]> => pullSpot(data.pair, data.frame));

export const getPaperCandles = createServerFn({ method: "GET" })
  .validator((frame: PaperFrame) => (frame === "5m" || frame === "10m" || frame === "1h" || frame === "4h" || frame === "1d" || frame === "1w" ? frame : "1m"))
  .handler(async ({ data }) => pullPaper(data));
