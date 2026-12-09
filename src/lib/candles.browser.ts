export type { Ohlc, PaperFrame } from "@/lib/candle-book";
export { PAPER_FRAMES, paperLabel } from "@/lib/candle-book";
export type { Candle, CandleFrame } from "@/lib/bem-ohlcv";
import { pullPaper, type PaperFrame } from "@/lib/candle-book";
import { pullBem, pullTape, pullXBem, type CandleFrame } from "@/lib/bem-ohlcv";
import { pullTaiCandles } from "@/lib/tai-candles";
import { pullSpot, type SpotFrame, type SpotPair } from "@/lib/spot-ohlcv";

export async function getPaperCandles(input: { data: PaperFrame } | PaperFrame) {
  const frame = typeof input === "string" ? input : input.data;
  return pullPaper(frame);
}

export async function getTapeCandles(input: { data: CandleFrame } | CandleFrame) {
  const frame = typeof input === "string" ? input : input.data;
  return pullTape(frame);
}

export async function getTaiCandles(input: { data: { pair?: "usdt" | "bem"; frame?: CandleFrame } } | { pair?: "usdt" | "bem"; frame?: CandleFrame }) {
  const body = "data" in input ? input.data : input;
  return pullTaiCandles(body.pair === "bem" ? "bem" : "usdt", body.frame ?? "1h");
}

export async function getXCandles(input: { data: CandleFrame } | CandleFrame) {
  const frame = typeof input === "string" ? input : input.data;
  return pullXBem(frame);
}

export async function getCandles(input: { data: CandleFrame } | CandleFrame) {
  const frame = typeof input === "string" ? input : input.data;
  return pullBem(frame);
}

export async function getSpotCandles(input: { data: { pair?: SpotPair; frame?: SpotFrame } } | { pair?: SpotPair; frame?: SpotFrame }) {
  const body = "data" in input ? input.data : input;
  return pullSpot(body.pair ?? "bem", body.frame ?? "1m");
}
