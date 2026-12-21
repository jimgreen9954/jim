import { useEffect, useRef, useState } from "react";
import { PhoneChrome, wantedPane, type PhonePane } from "@/components/exchange/phone-desk";
import { SpotStats, dayVolume } from "@/components/exchange/spot-stats";
import { formatUnits } from "viem";
import { copy } from "@/lib/copy";
import { useExchange } from "@/lib/exchange-store";
import {
  BSC,
  BNB_GAS_RESERVE,
  bemPrice,
  bnbPrice,
  connectBsc,
  DESK_FEE_BPS,
  ERC_BOOKS,
  ercPrice,
  BSC_SAFE,
  XLAYER_SAFE,
  isErcKey,
  pretty,
  quoteExact,
  quoteBemBnb,
  quoteUpBem,
  quoteUpBnb,
  quoteUpUsdt,
  quoteTaiBem,
  quoteTaiUsdt,
  readAsset,
  readBalances,
  recentPrints,
  splitDeskFee,
  swapBem,
  swapBemBnbSpot,
  swapBnb,
  swapListed,
  swapUpBemSpot,
  swapUpBnbSpot,
  swapUpUsdtSpot,
  swapTaiBemSpot,
  swapTaiUsdtSpot,
  swapWithBnb,
  quoteWithBnb,
  tokenCap,
  txUrl,
  TxPending,
  units,
  type ErcKey,
  type Balances,
  type PoolPrint,
} from "@/lib/bsc";
import { UpRelease, UpSpotNotice } from "@/components/exchange/up-notice";
import { TaiRelease, TaiSpotNotice } from "@/components/exchange/tai-notice";
import { tradeStepText } from "@/lib/trade-step";
import { STOCK_KEYS, STOCKS, type StockKey } from "@/lib/stocks";
import { getCoinCandles, getSpotCandles, getTaiCandles } from "@/lib/candles";
import { deskPool, geckoDayVolume } from "@/lib/spot-ohlcv";
import type { Candle } from "@/lib/bem-ohlcv";
import type { SpotFrame } from "@/lib/spot-ohlcv";
import {
  connectX,
  okbAddressUrl,
  okbPrice,
  okbPrints,
  okbTxUrl,
  OKB,
  quoteOkb,
  quoteBemOkb,
  readOkbPurse,
  readXBem,
  swapOkb,
  swapBemOkb,
  xCap,
} from "@/lib/okb";
import { FAB, fabBemPrice, quoteFab, readFab, swapFab } from "@/lib/fab";
import { currentAccount, connectKind, hideWalletJump, onAccount, onOpenLink, showWalletJump, tapBlank } from "@/lib/wallet";
import { markDeskFill } from "@/lib/red-packet";
import { rememberFill, TradeLog } from "@/components/exchange/trade-foot";
import { Kline } from "@/components/exchange/kline";
import { CoinMark } from "@/components/exchange/coin-mark";
import { PairChevron, PairFlyout } from "@/components/exchange/pair-chevron";
import type { DeskView } from "@/components/exchange/desk-chrome";
import { LpPanel } from "@/components/exchange/lp-desk";
import { pullPoolDepth, type DepthRow } from "@/lib/pool-depth";
import { useFeeLock } from "@/lib/fee-lock";
import { taiAssetOf, taiGraduated } from "@/lib/tai-official";
import { SideRail } from "@/components/exchange/side-rail";

type SpotPairId = "bem" | "bembnb" | "bemokb" | "fab" | "upbnb" | "upbem" | "upusdt" | "taibem" | "taiusdt" | "bnb" | "okb" | ErcKey;

function isTai(pair: string) {
  return pair === "taibem" || pair === "taiusdt";
}

function nativeSpot(pair: string): { base: string; quote: string; baseDec: number; quoteDec: number } | null {
  if (pair === "bembnb") return { base: "BEM", quote: "BNB", baseDec: BSC.bemDecimals, quoteDec: 18 };
  if (pair === "bemokb") return { base: "BEM", quote: "OKB", baseDec: BSC.bemDecimals, quoteDec: 18 };
  if (pair === "fab") return { base: "FAB", quote: "BEM", baseDec: 8, quoteDec: 8 };
  if (pair === "upbnb") return { base: "UP", quote: "BNB", baseDec: 18, quoteDec: 18 };
  if (pair === "upbem") return { base: "UP", quote: "BEM", baseDec: 18, quoteDec: BSC.bemDecimals };
  if (pair === "upusdt") return { base: "UP", quote: "USDT", baseDec: 18, quoteDec: 18 };
  if (pair === "taibem") return { base: "TAI", quote: "BEM", baseDec: 18, quoteDec: BSC.bemDecimals };
  if (pair === "taiusdt") return { base: "TAI", quote: "USDT", baseDec: 18, quoteDec: 18 };
  return null;
}

type SpotRest = {
  id: string;
  pair: SpotPairId;
  side: "buy" | "sell";
  amount: string;
  limit: number;
  unit: "usdt" | "bnb";
};
const REST_KEY = "tape-spot-rest";

function readSpotRest(): SpotRest[] {
  try {
    const rows = JSON.parse(localStorage.getItem(REST_KEY) || "[]") as SpotRest[];
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

function writeSpotRest(rows: SpotRest[]) {
  localStorage.setItem(REST_KEY, JSON.stringify(rows));
}

function limitMin(
  nextSide: "buy" | "sell",
  qty: string,
  px: number,
  nextPair: SpotRest["pair"],
  nextUnit: "usdt" | "bnb",
): bigint | undefined {
  const n = Number(qty);
  if (!(px > 0) || !(n > 0) || (nextUnit === "bnb" && nextSide === "buy")) return undefined;
  if (nextPair === "bembnb" || nextPair === "bemokb" || nextPair === "fab" || nextPair === "upbnb" || nextPair === "upbem" || nextPair === "upusdt" || isTai(nextPair)) {
    const nat = nativeSpot(nextPair);
    const raw = nextSide === "buy" ? n / px : n * px;
    if (!nat || !(raw > 0) || !Number.isFinite(raw)) return undefined;
    try {
      return units(raw.toFixed(8), nextSide === "buy" ? nat.baseDec : nat.quoteDec);
    } catch {
      return undefined;
    }
  }
  const listed = isErcKey(nextPair) ? ERC_BOOKS[nextPair] : null;
  const baseDec = listed ? listed.decimals : nextPair === "bem" ? BSC.bemDecimals : 18;
  const usdtDec = nextPair === "okb" ? OKB.usdtDecimals : BSC.usdtDecimals;
  const raw = nextSide === "buy" ? n / px : n * px;
  if (!(raw > 0) || !Number.isFinite(raw)) return undefined;
  try {
    return units(raw.toFixed(8), nextSide === "buy" ? baseDec : usdtDec);
  } catch {
    return undefined;
  }
}

function sized(raw: bigint, decimals: number, pct: number, cap?: bigint): string {
  let cut = (raw * BigInt(pct)) / 100n;
  if (cap != null && cut > cap) cut = cap;
  const [whole, frac = ""] = formatUnits(cut, decimals).split(".");
  const trimmed = frac.slice(0, 6).replace(/0+$/, "");
  return trimmed ? `${whole}.${trimmed}` : whole;
}

export function SpotDesk({
  focus = "bem",
  onMarkets,
  onJump,
  openLp = false,
}: {
  focus?: SpotPairId;
  onMarkets?: () => void;
  onJump?: (view: DeskView) => void;
  openLp?: boolean;
}) {
  const lang = useExchange((s) => s.lang);
  const c = copy[lang];
  const [book, setBook] = useState<"crypto" | "stock">("crypto");
  const [pair, setPair] = useState<SpotPairId>("bem");
  const [pairMenu, setPairMenu] = useState(false);
  const pairBtn = useRef<HTMLButtonElement>(null);
  const [upNotice, setUpNotice] = useState(false);
  const [taiNotice, setTaiNotice] = useState(false);
  useEffect(() => {
    if (pair === "upusdt" || pair === "upbem" || pair === "upbnb") setUpNotice(true);
  }, [pair]);
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [unit, setUnit] = useState<"usdt" | "bnb">("usdt");
  const [amount, setAmount] = useState("");
  const [price, setPrice] = useState<string | null>(null);
  const live = useExchange((s) => s.chainBem);
  const shown =
    pair === "bem" && live && live > 0
      ? live.toLocaleString("en-US", { minimumFractionDigits: 4, maximumFractionDigits: 4 })
      : price;
  const [out, setOut] = useState<string | null>(null);
  const [minOut, setMinOut] = useState<string | null>(null);
  const [floor, setFloor] = useState<bigint | null>(null);
  const [quotedAt, setQuotedAt] = useState(0);
  const [account, setAccount] = useState<string | null>(currentAccount());
  const [balances, setBalances] = useState<Balances | null>(null);
  const [prints, setPrints] = useState<PoolPrint[]>([]);
  const [depth, setDepth] = useState<{ bids: DepthRow[]; asks: DepthRow[] }>({ bids: [], asks: [] });
  const [bookTab, setBookTab] = useState<"depth" | "tape">("depth");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  const [hash, setHash] = useState<string | null>(null);
  const [card, setCard] = useState(false);
  const [openLink, setOpenLink] = useState<string | null>(null);
  const [okbBal, setOkbBal] = useState<{ okb: bigint; usdt: bigint } | null>(null);
  const [xBem, setXBem] = useState<bigint | null>(null);
  const [assetBal, setAssetBal] = useState<bigint | null>(null);
  const [taiCredit, setTaiCredit] = useState(0n);
  const [taiLive, setTaiLive] = useState(false);
  const [frame, setFrame] = useState<SpotFrame>("1h");
  const [bars, setBars] = useState<Candle[]>([]);
  const [vol24, setVol24] = useState<number | null>(null);
  const [supply, setSupply] = useState<number | null>(null);
  const [lane, setLane] = useState<"trade" | "lp">(openLp ? "lp" : "trade");
  const [phone, setPhone] = useState<PhonePane>(wantedPane());
  const [mode, setMode] = useState<"market" | "limit">("market");
  const [limitPx, setLimitPx] = useState("");
  const [rests, setRests] = useState<SpotRest[]>(() => readSpotRest());
  const midRef = useRef(0);
  const busyRef = useRef(false);
  const lock = useFeeLock();

  useEffect(() => {
    const chart = () => setPhone("chart");
    const trade = () => setPhone("ticket");
    window.addEventListener("tape-chart", chart);
    window.addEventListener("tape-trade", trade);
    return () => {
      window.removeEventListener("tape-chart", chart);
      window.removeEventListener("tape-trade", trade);
    };
  }, []);

  useEffect(() => {
    if (openLp) setLane("lp");
  }, [openLp]);
  useEffect(() => onAccount(setAccount), []);
  useEffect(() => {
    setBook(focus in STOCKS ? "stock" : "crypto");
    setPair(focus);
    setAmount("");
    setOut(null);
    setMinOut(null);
  }, [focus]);
  useEffect(() => onOpenLink(setOpenLink), []);
  useEffect(() => {
    const onStep = (event: Event) => {
      const step = (event as CustomEvent<string>).detail;
      setBad(false);
      setNote(tradeStepText(step, lang === "zh"));
    };
    window.addEventListener("tl-trade-step", onStep);
    return () => window.removeEventListener("tl-trade-step", onStep);
  }, [lang]);

  useEffect(() => {
    let dead = false;
    const pull = () => {
      if (document.hidden) return;
      const priceOf =
        pair === "bembnb"
          ? async () => pretty((await quoteBemBnb("sell", 10n ** 8n)).out, 18, 6)
          : pair === "bemokb"
            ? async () => pretty(await quoteBemOkb("sell", 10n ** 8n), 18, 6)
            : pair === "fab"
              ? fabBemPrice
              : pair === "upbnb"
              ? async () => pretty(await quoteUpBnb("sell", 10n ** 18n), 18, 8)
              : pair === "upbem"
                ? async () => pretty(await quoteUpBem("sell", 10n ** 18n), BSC.bemDecimals, 6)
                : pair === "upusdt"
                  ? async () => pretty(await quoteUpUsdt("sell", 10n ** 18n), 18, 6)
                : pair === "taibem"
                  ? async () => pretty(await quoteTaiBem("sell", 10n ** 18n), BSC.bemDecimals, 6)
                : pair === "taiusdt"
                  ? async () => pretty(await quoteTaiUsdt("sell", 10n ** 18n), 18, 6)
            : pair === "bnb"
              ? bnbPrice
              : pair === "okb"
                ? okbPrice
                : pair === "bem"
                  ? bemPrice
                  : () => ercPrice(pair);
      priceOf()
        .then((text) => {
          if (!dead) setPrice(text);
        })
        .catch(() => undefined);
      if (pair === "bembnb" || pair === "bemokb" || pair === "fab" || pair === "upbnb" || pair === "upbem" || pair === "upusdt" || isTai(pair)) {
        if (!dead) setPrints([]);
      } else {
        const printsOf = pair === "okb" ? okbPrints() : recentPrints(pair);
        printsOf
          .then((rows) => {
            if (!dead) setPrints(rows);
          })
          .catch(() => undefined);
      }
      const who = account ?? currentAccount();
      if (who && (pair === "okb" || pair === "bemokb" || pair === "fab")) {
        readOkbPurse(who)
          .then((next) => {
            if (!dead) setOkbBal(next);
          })
          .catch(() => undefined);
        if (pair === "bemokb" || pair === "fab") {
          readXBem(who)
            .then((next) => {
              if (!dead) setXBem(next);
            })
            .catch(() => undefined);
        }
        if (pair === "fab") {
          readFab(who)
            .then((next) => {
              if (!dead) setAssetBal(next);
            })
            .catch(() => undefined);
        }
      } else if (who) {
        readBalances(who)
          .then((next) => {
            if (!dead) setBalances(next);
          })
          .catch(() => undefined);
        if (isErcKey(pair) || pair === "upbnb" || pair === "upbem" || pair === "upusdt" || isTai(pair)) {
          readAsset(who, pair === "upbnb" || pair === "upbem" || pair === "upusdt" ? BSC.up : isTai(pair) ? BSC.tai : ERC_BOOKS[pair].token)
            .then((next) => {
              if (!dead) setAssetBal(next);
            })
            .catch(() => undefined);
        }
        if (isTai(pair)) {
          taiAssetOf(who as `0x${string}`)
            .then((next) => {
              if (!dead) setTaiCredit(next);
            })
            .catch(() => undefined);
          taiGraduated()
            .then((next) => {
              if (!dead) setTaiLive(next);
            })
            .catch(() => undefined);
        } else if (!dead) {
          setTaiCredit(0n);
        }
      }
    };
    pull();
    const timer = window.setInterval(pull, 8000);
    return () => {
      dead = true;
      window.clearInterval(timer);
    };
  }, [account, hash, pair]);

  useEffect(() => {
    let dead = false;
    const load = () => {
      pullPoolDepth(pair)
        .then((next) => {
          if (!dead) setDepth(next);
        })
        .catch(() => {
          if (!dead) setDepth({ bids: [], asks: [] });
        });
    };
    load();
    const timer = window.setInterval(load, 15_000);
    return () => {
      dead = true;
      window.clearInterval(timer);
    };
  }, [pair]);

  useEffect(() => {
    let dead = false;
    const pool = deskPool(pair);
    if (!pool) {
      setVol24(null);
      return;
    }
    const load = () => {
      geckoDayVolume(pool.network, pool.pool)
        .then((n) => {
          if (!dead) setVol24(n);
        })
        .catch(() => undefined);
    };
    load();
    const id = window.setInterval(load, 20_000);
    return () => {
      dead = true;
      window.clearInterval(id);
    };
  }, [pair]);

  useEffect(() => {
    let dead = false;
    const load = () => {
      if (pair === "upbnb" || pair === "upbem" || pair === "upusdt") {
        getCoinCandles({ data: { coin: "up", frame } })
          .then((rows) => {
            if (!dead) setBars(rows);
          })
          .catch(() => undefined);
        return;
      }
      if (pair === "fab") {
        getCoinCandles({ data: { coin: "fab", frame } })
          .then((rows) => {
            if (!dead) setBars(rows);
          })
          .catch(() => {
            if (!dead) setBars([]);
          });
        return;
      }
      if (isTai(pair)) {
        getTaiCandles({ data: { pair: pair === "taibem" ? "bem" : "usdt", frame } })
          .then((rows) => {
            if (!dead && rows.length) setBars(rows);
          })
          .catch(() => undefined);
        return;
      }
      if (pair === "bembnb" || pair === "bemokb") {
        setBars([]);
        return;
      }
      getSpotCandles({ data: { pair, frame } })
        .then((rows) => {
          if (!dead) setBars(rows);
        })
        .catch(() => undefined);
    };
    load();
    const id = window.setInterval(load, 20_000);
    return () => {
      dead = true;
      window.clearInterval(id);
    };
  }, [pair, frame, hash]);

  useEffect(() => {
    let dead = false;
    const listed = isErcKey(pair) ? ERC_BOOKS[pair].token : null;
    const job =
      pair === "fab"
        ? xCap(FAB)
        : pair === "bemokb"
        ? xCap("0x60e62Efa9405d6873C5deaBD4E6CC91c25363952")
        : pair === "okb"
          ? xCap(OKB.wokb)
          : tokenCap(pair === "bnb" ? BSC.wbnb : pair === "upbnb" || pair === "upbem" || pair === "upusdt" ? BSC.up : isTai(pair) ? BSC.tai : pair === "bembnb" || !listed ? BSC.bem : listed);
    job
      .then((n) => {
        if (!dead) setSupply(n || null);
      })
      .catch(() => {
        if (!dead) setSupply(null);
      });
    return () => {
      dead = true;
    };
  }, [pair]);

  useEffect(() => {
    const nat = nativeSpot(pair);
    if (nat) {
      let dead = false;
      const payDecimals = side === "buy" ? nat.quoteDec : nat.baseDec;
      const outDecimals = side === "buy" ? nat.baseDec : nat.quoteDec;
      try {
        const amountIn = units(amount || "0", payDecimals);
        if (amountIn <= 0n) {
          setOut(null);
          setMinOut(null);
          setFloor(null);
          return;
        }
        const { swapIn } = splitDeskFee(amountIn);
        const quoted =
          pair === "bembnb"
            ? quoteWithBnb(BSC.bem, 10000, side, swapIn)
            : pair === "bemokb"
              ? quoteBemOkb(side, swapIn)
              : pair === "fab"
                ? quoteFab(side, swapIn)
              : pair === "upbnb"
                ? quoteUpBnb(side, swapIn)
                : pair === "upusdt"
                  ? quoteUpUsdt(side, swapIn)
                  : pair === "upbem"
                    ? quoteUpBem(side, swapIn)
                    : pair === "taiusdt"
                      ? quoteTaiUsdt(side, swapIn)
                      : pair === "taibem"
                        ? quoteTaiBem(side, swapIn)
                        : quoteUpBem(side, swapIn);
        quoted
          .then((value) => {
            if (dead) return;
            const min = (value * BigInt(10_000 - BSC.slippageBps)) / 10_000n;
            setOut(pretty(value, outDecimals, 4));
            setMinOut(pretty(min, outDecimals, 4));
            setFloor(min);
            setQuotedAt(Date.now());
          })
          .catch(() => {
            if (!dead) {
              setOut(null);
              setMinOut(null);
              setFloor(null);
            }
          });
      } catch {
        setOut(null);
        setMinOut(null);
        setFloor(null);
      }
      return () => {
        dead = true;
      };
    }
    const listed = isErcKey(pair) ? ERC_BOOKS[pair] : null;
    const payingBnb = pair !== "okb" && pair !== "bnb" && unit === "bnb";
    const baseToken =
      pair === "okb" ? OKB.wokb : pair === "bnb" ? BSC.wbnb : listed ? listed.token : BSC.bem;
    const baseDecimals = listed ? listed.decimals : pair === "bem" ? BSC.bemDecimals : 18;
    const payDecimals =
      payingBnb && side === "buy"
        ? 18
        : pair === "okb"
          ? side === "buy"
            ? OKB.usdtDecimals
            : 18
          : side === "buy"
            ? BSC.usdtDecimals
            : baseDecimals;
    const outDecimals =
      payingBnb && side === "sell"
        ? 18
        : side === "buy"
          ? baseDecimals
          : pair === "okb"
            ? OKB.usdtDecimals
            : BSC.usdtDecimals;
    const fee = listed ? listed.fee : pair === "bnb" ? BSC.bnbFee : BSC.fee;
    let dead = false;
    try {
      const amountIn = units(amount || "0", payDecimals);
      if (amountIn <= 0n) {
        setOut(null);
        setMinOut(null);
        setFloor(null);
        return;
      }
      const { swapIn } = splitDeskFee(amountIn);
      const digits = side === "buy" ? (pair === "btc" ? 6 : 4) : 4;
      const quoted = payingBnb
        ? quoteWithBnb(baseToken, fee, side, swapIn)
        : pair === "okb"
          ? quoteOkb(side, swapIn)
          : quoteExact(
              side === "buy" ? BSC.usdt : baseToken,
              side === "buy" ? baseToken : BSC.usdt,
              swapIn,
              fee,
            );
      quoted
        .then((value) => {
          if (!dead) {
            const min = (value * BigInt(10_000 - BSC.slippageBps)) / 10_000n;
            setOut(pretty(value, outDecimals, digits));
            setMinOut(pretty(min, outDecimals, digits));
            setFloor(min);
            setQuotedAt(Date.now());
          }
        })
        .catch(() => {
          if (!dead) {
            setOut(null);
            setMinOut(null);
            setFloor(null);
          }
        });
    } catch {
      setOut(null);
      setMinOut(null);
      setFloor(null);
    }
    return () => {
      dead = true;
    };
  }, [amount, side, pair, unit]);

  const fail = (err: unknown) => {
    const code = (err as { code?: number }).code;
    const message = err instanceof Error ? err.message : "";
    if (message === "allow")
      setNote(
        lang === "zh"
          ? "这一笔授权没能和成交合成一次确认。再点一次。用 OKX 就是一次确认，只授这一笔。"
          : "That approval could not be combined with the trade. Tap again. OKX confirms both at once, and only for this amount.",
      );
    else if (message === "keep" || message === "more")
      setNote(
        lang === "zh"
          ? "授权额度不够。请到「授权」里再授更多，然后再回来成交。"
          : "The allowance is not enough. Authorize more on Allowances, then trade again.",
      );
    else if (message === "nowallet") setNote(c.walletNo);
    else if (message === "fee-open")
      setNote(
        lang === "zh"
          ? "成交已经上链，手续费没扣上。不要再点成交。用「只补手续费」，这一笔不会自动再兑换。"
          : "The fill is on chain and the fee was not taken. Do not tap the trade again. Use Pay the fee only. It does not swap again.",
      );
    else if (message === "no-store")
      setNote(
        lang === "zh"
          ? "这一步没有发出。浏览器记不住这笔成交，所以没有兑换。"
          : "Nothing was sent. This browser cannot save the fill, so the swap did not start.",
      );
    else if (code === 4001) setNote(c.walletReject);
    else if (message === "pending" || err instanceof TxPending) {
      const pending = err as TxPending;
      if (pending.hash) setHash(pending.hash);
      setNote(
        lang === "zh"
          ? "交易已经提交，回执还没读到。先打开这笔哈希核对，不要再签同一笔。同一金额不会再收一次台费。"
          : "Submitted. The receipt is not back yet. Open this hash before signing again. The same amount is not charged a second desk fee.",
      );
    } else if (message === "quote-moved")
      setNote(
        lang === "zh"
          ? "价格变了，现在的最少到账低于刚才确认的数。看新报价再签。"
          : "The price moved. The new minimum is below the one you confirmed. Look again, then sign.",
      );
    else if (message === "fee-kept")
      setNote(
        lang === "zh"
          ? "台费已经打进收费地址，不退。兑换没有完成，其余的币还在钱包里。同一金额再试，不会再收一次台费。"
          : "The desk fee reached the fee address and is not returned. The swap did not. The rest is still in the wallet. Retrying the same amount does not charge the fee again.",
      );
    else if (message === "fee-kept-slip" || message === "slip")
      setNote(
        lang === "zh"
          ? "滑点超过 1%，兑换取消。若台费已划走，只少了那一笔，其余还在钱包。"
          : "Slippage was over 1% and the swap was cancelled. If the fee already moved, only that fee left the wallet.",
      );
    else if (message === "no-batch")
      setNote(
        lang === "zh"
          ? "没有成交。手续费和兑换必须在同一笔里，这一笔没有发出去。"
          : "No fill. The fee and the swap have to be one transaction, and this one was not sent.",
      );
    else if (message === "reverted")
      setNote(
        lang === "zh"
          ? "签名成功，链上失败。钱还在钱包里。"
          : "The signature was sent and the chain rejected it. The funds stayed in the wallet.",
      );
    else if (/insufficient|exceeds balance|transfer amount/i.test(message))
      setNote(
        lang === "zh"
          ? "余额不够。币还在钱包里，这一笔没有发生。"
          : "Not enough balance. Nothing left the wallet.",
      );
    else if (/RPC|publicnode|Archive|Invalid param/i.test(message)) setNote(c.rpcWait);
    else if (message === "gas")
      setNote(
        lang === "zh"
          ? pair === "bemokb" || pair === "okb" || pair === "fab"
            ? "OKB 不够付这笔，再留一点当 gas。"
            : "BNB 不够付这笔，再留一点当 gas。"
          : pair === "bemokb" || pair === "okb" || pair === "fab"
            ? "Not enough OKB for this and gas."
            : "Not enough BNB for this and gas.",
      );
    else if (message === "balance")
      setNote(
        lang === "zh"
          ? pair === "fab" && side === "buy"
            ? "这个钱包的 BEM 不够。"
            : pair === "fab"
              ? "这个钱包的 FAB 不够。"
              : pair === "upusdt" && side === "buy"
            ? "这个钱包的 USDT 不够。"
            : pair === "upbem" && side === "buy"
              ? "这个钱包的 BEM 不够。"
              : pair === "upbnb" || pair === "upbem" || pair === "upusdt"
                ? "这个钱包的 UP 不够。"
                : pair === "taibem" && side === "buy"
                  ? "这个钱包的 BEM 不够。"
                  : pair === "taiusdt" && side === "buy"
                    ? "这个钱包的 USDT 不够。"
                    : isTai(pair)
                      ? "这个钱包的 TAI 不够。"
                      : "这个钱包的 BEM 不够。"
          : pair === "upusdt" && side === "buy"
            ? "This wallet does not have enough USDT."
            : pair === "upbem" && side === "buy"
              ? "This wallet does not have enough BEM."
              : pair === "upbnb" || pair === "upbem" || pair === "upusdt"
                ? "This wallet does not have enough UP."
                : pair === "taibem" && side === "buy"
                  ? "This wallet does not have enough BEM."
                  : pair === "taiusdt" && side === "buy"
                    ? "This wallet does not have enough USDT."
                    : isTai(pair)
                      ? "This wallet does not have enough TAI."
                      : pair === "fab" && side === "buy"
                  ? "This wallet does not have enough BEM."
                  : pair === "fab"
                    ? "This wallet does not have enough FAB."
                    : "This wallet does not have enough BEM.",
      );
    else if (message === "tiny")
      setNote(lang === "zh" ? "池子报不出价，没有发出去。" : "The pool did not quote. Nothing was sent.");
    else if (message === "decimals")
      setNote(lang === "zh" ? "小数位超过这个币的精度，没有发出去。" : "Too many decimal places for this token. Nothing was sent.");
    else if (/0xd66173a5|NotGraduated/i.test(message))
      setNote(
        lang === "zh"
          ? "池子还没毕业。钱包里的 TAI 存不进去，也领不出来。能卖的是池子里已经记上的那一笔，点卖出。"
          : "The pool has not graduated. Wallet TAI cannot be deposited or claimed. Sell the amount already credited in the pool.",
      );
    else if (/0x24f21b15|InsufficientAsset/i.test(message) || message === "tai-held")
      setNote(
        lang === "zh"
          ? "池子里可卖的 TAI 不够这一笔。点 100% 再卖。钱包里的 TAI 要等池子毕业才能存进去卖。"
          : "The pool does not have that much TAI credited. Tap 100%. Wallet TAI cannot be deposited until the pool graduates.",
      );
    else if (message === "amount") setNote(c.pay);
    else setNote(message || c.walletReject);
    setBad(true);
  };

  const connectHere = async (which: "okx" | "binance") => {
    setBusy(true);
    setBad(false);
    setNote(lang === "zh" ? "正在打开钱包…" : "Opening the wallet…");
    try {
      const from = await connectKind(which);
      if (pair === "okb" || pair === "bemokb" || pair === "fab") await connectX();
      else await connectBsc();
      setAccount(from);
      setNote(null);
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      if (message === "binanceapp") return;
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  const trade = async (min?: bigint) => {
    setBusy(true);
    busyRef.current = true;
    setBad(false);
    showWalletJump();
    setNote(tradeStepText("fill", lang === "zh"));
    try {
      const tx = await place(side, amount, unit, min, pair);
      setHash(tx);
      const coinQty =
        side === "sell"
          ? Number(amount)
          : Number(String(out || "").replace(/,/g, ""));
      rememberFill(
        lang === "zh"
          ? side === "buy"
            ? `付 ${amount} ${payUnit}，买入${out ? ` ${out}` : ""} ${base}`
            : `卖出 ${amount} ${base}，收到${out ? ` ${out}` : ""} ${recvUnit}`
          : side === "buy"
            ? `Pay ${amount} ${payUnit}, buy${out ? ` ${out}` : ""} ${base}`
            : `Sell ${amount} ${base}, receive${out ? ` ${out}` : ""} ${recvUnit}`,
        pair === "okb" || pair === "bemokb" || pair === "fab" ? okbTxUrl(tx) : txUrl(tx),
        {
          coin: base,
          market: "spot",
          side,
          size: Number.isFinite(coinQty) && coinQty > 0 ? coinQty : undefined,
        },
      );
      setNote(null);
    } catch (err) {
      fail(err);
    } finally {
      busyRef.current = false;
      setBusy(false);
      hideWalletJump();
    }
  };

  const place = async (
    nextSide: "buy" | "sell",
    nextAmount: string,
    nextUnit: "usdt" | "bnb",
    min: bigint | undefined,
    nextPair: typeof pair,
  ) => {
    const from =
      nextPair === "okb" || nextPair === "bemokb" || nextPair === "fab"
        ? account ?? (await connectX())
        : account ?? (await connectBsc());
    setAccount(from);
    if (!nextAmount.trim()) throw new Error("amount");
    if (nextPair === "fab") {
      const tx = await swapFab(from, nextSide, nextAmount, min);
      markDeskFill("xlayer", from, "spot", Number(nextAmount) || 0, "fab");
      return tx;
    }
    if (nextPair === "bemokb") {
      const tx = await swapBemOkb(from, nextSide, nextAmount);
      markDeskFill("xlayer", from, "spot", Number(nextAmount) || 0, "bemokb");
      return tx;
    }
    if (nextPair === "bembnb") {
      const tx = await swapBemBnbSpot(from, nextSide, nextAmount);
      markDeskFill("bsc", from, "spot", Number(nextAmount) || 0, "bembnb");
      return tx;
    }
    if (nextPair === "upbnb") {
      const tx = await swapUpBnbSpot(from, nextSide, nextAmount);
      markDeskFill("bsc", from, "spot", Number(nextAmount) || 0, "upbnb");
      return tx;
    }
    if (nextPair === "upbem") {
      const tx = await swapUpBemSpot(from, nextSide, nextAmount);
      markDeskFill("bsc", from, "spot", Number(nextAmount) || 0, "upbem");
      return tx;
    }
    if (nextPair === "upusdt") {
      const tx = await swapUpUsdtSpot(from, nextSide, nextAmount);
      markDeskFill("bsc", from, "spot", Number(nextAmount) || 0, "upusdt");
      return tx;
    }
    if (nextPair === "taibem") {
      const tx = await swapTaiBemSpot(from, nextSide, nextAmount);
      markDeskFill("bsc", from, "spot", Number(nextAmount) || 0, "taibem");
      return tx;
    }
    if (nextPair === "taiusdt") {
      const tx = await swapTaiUsdtSpot(from, nextSide, nextAmount);
      markDeskFill("bsc", from, "spot", Number(nextAmount) || 0, "taiusdt");
      return tx;
    }
    const paying = nextPair !== "okb" && nextPair !== "bnb" && nextUnit === "bnb";
    const listed = isErcKey(nextPair) ? ERC_BOOKS[nextPair] : null;
    const tx =
      nextPair === "okb"
        ? await swapOkb(from, nextSide, nextAmount, min)
        : paying
          ? await swapWithBnb(
              from,
              listed ? listed.token : BSC.bem,
              listed ? listed.decimals : BSC.bemDecimals,
              listed ? listed.fee : BSC.fee,
              nextSide,
              nextAmount,
              min,
            )
          : nextPair === "bnb"
            ? await swapBnb(from, nextSide, nextAmount, min)
            : isErcKey(nextPair)
              ? await swapListed(from, nextPair, nextSide, nextAmount, min)
              : await swapBem(from, nextSide, nextAmount, min);
    const n = Number(nextAmount);
    const px = Number(price);
    const usd = nextUnit === "usdt" && nextSide === "buy" ? n : px > 0 ? n * px : 0;
    markDeskFill(nextPair === "okb" ? "xlayer" : "bsc", from, "spot", usd, nextPair);
    return tx;
  };

  const max = (pct: number) => {
    const nat = nativeSpot(pair);
    const taiForSale = taiLive ? (assetBal ?? 0n) + taiCredit : taiCredit;
    if (isTai(pair)) {
      if (!nat || !balances || (side === "sell" && assetBal == null && taiCredit <= 0n)) return;
      const raw = side === "buy" ? (pair === "taibem" ? balances.bem : balances.usdt) : taiForSale;
      setAmount(sized(raw, side === "buy" ? nat.quoteDec : nat.baseDec, pct));
      return;
    }
    if (pair === "upbnb" || pair === "upbem" || pair === "upusdt") {
      if (!nat || !balances || (side === "sell" && assetBal == null)) return;
      const raw =
        side === "buy"
          ? pair === "upbnb"
            ? balances.bnb > BNB_GAS_RESERVE
              ? balances.bnb - BNB_GAS_RESERVE
              : 0n
            : pair === "upbem"
              ? balances.bem
              : balances.usdt
          : (assetBal ?? 0n);
      setAmount(sized(raw, side === "buy" ? nat.quoteDec : nat.baseDec, pct));
      return;
    }
    if (pair === "fab") {
      const raw = side === "buy" ? xBem : assetBal;
      if (raw == null) return;
      setAmount(sized(raw, 8, pct));
      return;
    }
    const native = pair === "bembnb" || pair === "bemokb";
    const ready = native
      ? pair === "bemokb"
        ? side === "buy"
          ? Boolean(okbBal)
          : xBem != null
        : Boolean(balances)
      : pair === "okb"
        ? Boolean(okbBal)
        : isErcKey(pair)
          ? side === "sell"
            ? assetBal != null
            : Boolean(balances)
          : Boolean(balances);
    if (!ready) return;
    const raw = native
      ? pair === "bemokb"
        ? side === "buy"
          ? (okbBal?.okb ?? 0n)
          : (xBem ?? 0n)
        : side === "buy"
          ? (balances?.bnb ?? 0n)
          : (balances?.bem ?? 0n)
      : side === "buy"
        ? pair === "okb"
          ? (okbBal?.usdt ?? 0n)
          : (balances?.usdt ?? 0n)
        : pair === "okb"
          ? (okbBal?.okb ?? 0n)
          : pair === "bnb"
            ? (balances?.bnb ?? 0n)
            : isErcKey(pair)
              ? (assetBal ?? 0n)
              : (balances?.bem ?? 0n);
    const decimals = native
      ? side === "buy"
        ? 18
        : BSC.bemDecimals
      : side === "buy"
        ? pair === "okb"
          ? OKB.usdtDecimals
          : BSC.usdtDecimals
        : isErcKey(pair)
          ? ERC_BOOKS[pair].decimals
          : pair === "bem"
            ? BSC.bemDecimals
            : 18;
    const gas = pair === "bemokb" || pair === "okb" ? OKB.gasReserve : BNB_GAS_RESERVE;
    const cap =
      ((pair === "bnb" || pair === "okb") && side === "sell") || (native && side === "buy")
        ? raw > gas
          ? raw - gas
          : 0n
        : undefined;
    setAmount(sized(raw, decimals, pct, cap));
  };

  const nat = nativeSpot(pair);
  const taiForSale = taiLive ? (assetBal ?? 0n) + taiCredit : taiCredit;
  const sellRaw =
    pair === "upbnb" || pair === "upbem" || pair === "upusdt"
      ? (assetBal ?? 0n)
      : isTai(pair)
        ? taiForSale
      : pair === "bemokb"
      ? (xBem ?? 0n)
      : pair === "bembnb"
        ? (balances?.bem ?? 0n)
        : pair === "okb"
          ? okbBal && okbBal.okb > OKB.gasReserve
            ? okbBal.okb - OKB.gasReserve
            : 0n
          : pair === "bnb"
            ? balances && balances.bnb > BNB_GAS_RESERVE
              ? balances.bnb - BNB_GAS_RESERVE
              : 0n
            : isErcKey(pair)
              ? (assetBal ?? 0n)
              : (balances?.bem ?? 0n);
  const sellDec = nat ? nat.baseDec : pair === "bem" ? BSC.bemDecimals : isErcKey(pair) ? ERC_BOOKS[pair].decimals : 18;
  const usdtRaw =
    pair === "upbnb"
      ? (balances?.bnb ?? 0n)
      : pair === "upbem"
        ? (balances?.bem ?? 0n)
        : pair === "upusdt"
          ? (balances?.usdt ?? 0n)
        : pair === "taibem"
          ? (balances?.bem ?? 0n)
        : pair === "taiusdt"
          ? (balances?.usdt ?? 0n)
        : pair === "bemokb"
          ? (okbBal?.okb ?? 0n)
          : pair === "bembnb"
            ? (balances?.bnb ?? 0n)
            : pair === "okb"
              ? (okbBal?.usdt ?? 0n)
              : (balances?.usdt ?? 0n);
  const usdtDec = nat ? nat.quoteDec : pair === "okb" ? OKB.usdtDecimals : BSC.usdtDecimals;
  const payingBnb = !nat && pair !== "okb" && pair !== "bnb" && unit === "bnb";
  const payRaw =
    pair === "fab"
      ? side === "buy"
        ? (xBem ?? 0n)
        : (assetBal ?? 0n)
      : pair === "upbnb"
      ? side === "buy"
        ? balances && balances.bnb > BNB_GAS_RESERVE
          ? balances.bnb - BNB_GAS_RESERVE
          : 0n
        : (assetBal ?? 0n)
      : pair === "upbem"
        ? side === "buy"
          ? (balances?.bem ?? 0n)
          : (assetBal ?? 0n)
        : pair === "upusdt"
          ? side === "buy"
            ? (balances?.usdt ?? 0n)
            : (assetBal ?? 0n)
        : pair === "taibem"
          ? side === "buy"
            ? (balances?.bem ?? 0n)
            : taiForSale
        : pair === "taiusdt"
          ? side === "buy"
            ? (balances?.usdt ?? 0n)
            : taiForSale
        : pair === "bemokb"
      ? side === "buy"
        ? okbBal && okbBal.okb > OKB.gasReserve
          ? okbBal.okb - OKB.gasReserve
          : 0n
        : (xBem ?? 0n)
      : pair === "bembnb"
        ? side === "buy"
          ? balances && balances.bnb > BNB_GAS_RESERVE
            ? balances.bnb - BNB_GAS_RESERVE
            : 0n
          : (balances?.bem ?? 0n)
        : payingBnb && side === "buy"
          ? balances && balances.bnb > BNB_GAS_RESERVE
            ? balances.bnb - BNB_GAS_RESERVE
            : 0n
          : pair === "okb"
            ? side === "buy"
              ? (okbBal?.usdt ?? 0n)
              : (okbBal?.okb ?? 0n)
            : side === "buy"
              ? (balances?.usdt ?? 0n)
              : pair === "bnb"
                ? (balances?.bnb ?? 0n)
                : isErcKey(pair)
                  ? (assetBal ?? 0n)
                  : (balances?.bem ?? 0n);
  const payDecimals = nat
    ? side === "buy"
      ? nat.quoteDec
      : nat.baseDec
    : payingBnb && side === "buy"
        ? 18
        : side === "buy"
          ? pair === "okb"
            ? OKB.usdtDecimals
            : BSC.usdtDecimals
          : isErcKey(pair)
            ? ERC_BOOKS[pair].decimals
            : pair === "bem"
              ? BSC.bemDecimals
              : 18;
  const reserve = pair === "okb" || pair === "bemokb" ? OKB.gasReserve : BNB_GAS_RESERVE;
  const spendCap =
    (pair === "bnb" || pair === "okb") && side === "sell"
      ? payRaw > reserve
        ? payRaw - reserve
        : 0n
      : undefined;
  const spendable = spendCap ?? payRaw;
  const base = nat
    ? nat.base
    : pair === "bem"
      ? "BEM"
      : pair === "okb"
        ? "OKB"
        : pair === "bnb"
          ? "BNB"
          : pair === "btc"
            ? "BTC"
            : pair === "eth"
              ? "ETH"
              : pair === "zec"
                ? "ZEC"
                : pair === "xau"
                  ? "XAU"
                  : pair in STOCKS
                    ? STOCKS[pair as StockKey].en
                    : pair;
  const stock = pair in STOCKS ? STOCKS[pair as StockKey] : null;
  const quoteSym = nat ? nat.quote : pair === "okb" ? "USDT0" : "USDT";
  const payUnit = payingBnb && side === "buy" ? "BNB" : side === "buy" ? quoteSym : base;
  const recvUnit = payingBnb && side === "sell" ? "BNB" : side === "buy" ? base : quoteSym;
  let typed = 0n;
  try {
    typed = amount.trim() ? units(amount, payDecimals) : 0n;
  } catch {
    typed = 0n;
  }
  const deskFee = typed > 0n ? splitDeskFee(typed) : null;
  const over =
    (pair === "fab"
      ? side === "buy"
        ? xBem != null
        : assetBal != null
      : pair === "bemokb"
      ? side === "buy"
        ? Boolean(okbBal)
        : xBem != null
      : pair === "bembnb"
        ? Boolean(balances)
        : pair === "okb"
          ? Boolean(okbBal)
          : isErcKey(pair) || isTai(pair) || pair === "upbnb" || pair === "upbem" || pair === "upusdt"
            ? side === "sell"
              ? assetBal != null
              : Boolean(balances)
            : Boolean(balances)) && typed > spendable;
  const pcts = [25, 50, 75, 100];
  const midN = Number(String(shown ?? price ?? "").replace(/,/g, "")) || bars.at(-1)?.c || 0;
  const openC = bars[0]?.o || bars[0]?.c || 0;
  const change = openC > 0 && midN > 0 ? (midN - openC) / openC : 0;
  const tapeRows = prints.flatMap((row) => {
    const size = Number(String(row.bem).replace(/,/g, ""));
    const usd = Number(String(row.usdt).replace(/,/g, ""));
    if (!(size > 0) || !(usd > 0)) return [];
    return [{ tx: row.tx, px: usd / size, size, usd, side: row.side }];
  });
  const asks = tapeRows.filter((row) => row.side === "sell").slice(0, 12);
  const bids = tapeRows.filter((row) => row.side === "buy").slice(0, 12);
  midRef.current = midN;
  const mineRests = rests.filter((row) => row.pair === pair);

  useEffect(() => {
    const id = window.setInterval(() => {
      if (busyRef.current) return;
      const mid = midRef.current;
      if (!(mid > 0)) return;
      const hit = readSpotRest().find(
        (row) => row.pair === pair && (row.side === "buy" ? mid <= row.limit : mid >= row.limit),
      );
      if (!hit) return;
      busyRef.current = true;
      setBusy(true);
      setBad(false);
      place(
        hit.side,
        hit.amount,
        hit.unit,
        limitMin(hit.side, hit.amount, hit.limit, hit.pair, hit.unit),
        hit.pair,
      )
        .then((tx) => {
          const left = readSpotRest().filter((row) => row.id !== hit.id);
          writeSpotRest(left);
          setRests(left);
          setHash(tx);
          const paid = Number(hit.amount);
          const coinQty =
            hit.side === "sell" ? paid : hit.limit > 0 && hit.unit !== "bnb" ? paid / hit.limit : 0;
          rememberFill(
            lang === "zh"
              ? hit.side === "buy"
                ? `付 ${hit.amount} ${hit.unit === "bnb" ? "BNB" : hit.pair === "okb" ? "USDT0" : "USDT"}，买入 ${base}`
                : `卖出 ${hit.amount} ${base}，收到 ${hit.unit === "bnb" ? "BNB" : hit.pair === "okb" ? "USDT0" : "USDT"}`
              : hit.side === "buy"
                ? `Pay ${hit.amount} ${hit.unit === "bnb" ? "BNB" : hit.pair === "okb" ? "USDT0" : "USDT"}, buy ${base}`
                : `Sell ${hit.amount} ${base}, receive ${hit.unit === "bnb" ? "BNB" : hit.pair === "okb" ? "USDT0" : "USDT"}`,
            hit.pair === "okb" || hit.pair === "bemokb" || hit.pair === "fab" ? okbTxUrl(tx) : txUrl(tx),
            {
              coin: base,
              market: "spot",
              side: hit.side,
              size: Number.isFinite(coinQty) && coinQty > 0 ? coinQty : undefined,
            },
          );
          setNote(null);
        })
        .catch(fail)
        .finally(() => {
          busyRef.current = false;
          setBusy(false);
        });
    }, 4_000);
    return () => window.clearInterval(id);
  }, [pair, account]);

  return (
    <SideRail
      items={(
        [
          ["crypto", lang === "zh" ? "加密货币" : "Crypto"],
          ["stock", lang === "zh" ? "美股" : "Stocks"],
          ["lp", lang === "zh" ? "流动性" : "Liquidity"],
        ] as const
      ).map(([key, label]) => ({
        key,
        label,
        on: key === "lp" ? lane === "lp" : lane === "trade" && book === key,
        run: () => {
          if (key === "lp") {
            setLane("lp");
            return;
          }
          setLane("trade");
          setBook(key);
          const next = key === "crypto" ? "bem" : "spy";
          setPair(next);
          setAmount("");
          setOut(null);
          setMinOut(null);
          setPrice(null);
          setAssetBal(null);
          setPrints([]);
        },
      }))}
    >
      <section
        className="phone-desk spot-split min-w-0 overflow-hidden border border-gold bg-card"
        data-phone={phone}
      >
        <div className="relative flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-gold px-3 py-2">
          <button
            ref={pairBtn}
            type="button"
            onClick={() => setPairMenu((on) => !on)}
            className="flex min-w-0 items-center gap-2"
          >
            <CoinMark id={pair === "bembnb" || pair === "bemokb" ? "bem" : pair === "upbnb" || pair === "upbem" || pair === "upusdt" ? "up" : isTai(pair) ? "tai" : pair} />
            <span className="truncate text-lg font-medium tracking-tight">{base}/{quoteSym}</span>
            <PairChevron up={pairMenu} />
            <span className="lev-chip shrink-0 rounded px-1.5 py-0.5 text-[11px]">
              {lang === "zh" ? "现货" : "Spot"}
            </span>
          </button>
          <PairFlyout open={pairMenu} anchor={pairBtn}>
              <p className="px-3 pt-2 text-[10px] text-ink/40">{lang === "zh" ? "热门" : "Hot"}</p>
              {(
                [
                  ["bembnb", "BEM/BNB"],
                  ["bemokb", "BEM/OKB"],
                  ["bem", "BEM/USDT"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setPairMenu(false);
                    onJump?.({ kind: "pancake", pair: id });
                  }}
                  className={`block h-10 w-full px-3 text-left text-sm ${pair === id ? "bg-foil" : "hover:bg-foil/70"}`}
                >
                  {label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setPairMenu(false);
                  onJump?.({ kind: "tape", market: 0, pair: "usdt" });
                }}
                className="block h-10 w-full px-3 text-left text-sm hover:bg-foil/70"
              >
                TAPE/USDT0
              </button>
              <button
                type="button"
                onClick={() => {
                  setPairMenu(false);
                  onJump?.({ kind: "hash" });
                }}
                className="block h-10 w-full px-3 text-left text-sm hover:bg-foil/70"
              >
                TAPE算力/USDT0
              </button>
              {(
                [
                  ["taiusdt", "TAI/USDT"],
                  ["taibem", "TAI/BEM"],
                  ["upusdt", "UP/USDT"],
                  ["upbem", "UP/BEM"],
                  ["fab", "FAB/BEM"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setPairMenu(false);
                    onJump?.({ kind: "pancake", pair: id });
                  }}
                  className={`block h-10 w-full px-3 text-left text-sm ${pair === id ? "bg-foil" : "hover:bg-foil/70"}`}
                >
                  {label}
                </button>
              ))}
              {(
                [
                  ["btc", "BTC/USDT"],
                  ["eth", "ETH/USDT"],
                  ["bnb", "BNB/USDT"],
                  ["okb", "OKB/USDT0"],
                  ["zec", "ZEC/USDT"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setPairMenu(false);
                    onJump?.({ kind: "pancake", pair: id });
                  }}
                  className={`block h-10 w-full px-3 text-left text-sm ${pair === id ? "bg-foil" : "hover:bg-foil/70"}`}
                >
                  {label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setPairMenu(false);
                  onMarkets?.();
                }}
                className="block h-10 w-full border-t border-gold/40 px-3 text-left text-sm text-ink/60"
              >
                {lang === "zh" ? "全部市场" : "All markets"}
              </button>
          </PairFlyout>
          <div className="desk-px ml-auto text-right leading-tight xl:ml-0">
            <p className="font-mono text-sm">
              {midN > 0 ? midN.toLocaleString("en-US", { maximumFractionDigits: 4 }) : "—"}{" "}
              <span className="text-[11px] text-ink/40">{quoteSym}</span>
            </p>
            <p className={`font-mono text-[11px] ${change < 0 ? "text-sell" : "text-up"}`}>
              {midN > 0 ? `${change >= 0 ? "+" : ""}${(change * 100).toFixed(2)}%` : "—"}
            </p>
          </div>
          <SpotStats
            zh={lang === "zh"}
            cap={supply != null && midN > 0 ? supply * midN : null}
            vol={vol24 != null ? vol24 : dayVolume(bars)}
            capUnit={quoteSym}
            volUnit="USDT"
          />
        </div>
        {lane === "lp" ? (
          <LpPanel />
        ) : (
          <>
            <PhoneChrome
              zh={lang === "zh"}
              pane={phone}
              setPane={setPhone}
              sheet={false}
              onBuy={() => {
                setSide("buy");
                setPhone("ticket");
              }}
              onSell={() => {
                setSide("sell");
                setPhone("ticket");
              }}
            />
            <div
              className={`spot-grid grid min-w-0 items-start xl:grid-cols-[minmax(0,1fr)_18rem_20rem]`}
              data-phone={phone}
            >
              <div className="ph-chart order-1 min-w-0">
                <Kline
                  bars={bars}
                  mark={pair === "fab" ? bars.at(-1)?.c || midN : midN}
                  lang={lang}
                  desk="spot"
                  frame={frame}
                  frames={(
                    [
                      ["1m", "1分", "1m"],
                      ["5m", "5分", "5m"],
                      ["15m", "15分", "15m"],
                      ["1h", "1时", "1h"],
                      ["1d", "1日", "1d"],
                    ] as const
                  ).map(([id, zhLabel, enLabel]) => ({
                    id,
                    label: lang === "zh" ? zhLabel : enLabel,
                  }))}
                  onFrame={(id) => setFrame(id as SpotFrame)}
                  onPrice={(px) => {
                    setMode("limit");
                    setLimitPx(px >= 1 ? px.toFixed(4) : px.toFixed(6));
                    setPhone("ticket");
                  }}
                />
                <div className="grid grid-cols-2 gap-2 px-3 pb-3 xl:hidden">
                  <button
                    type="button"
                    className="h-11 bg-ink text-sm text-paper"
                    onClick={() => {
                      setSide("buy");
                      setPhone("ticket");
                    }}
                  >
                    {lang === "zh" ? "买入" : "Buy"}
                  </button>
                  <button
                    type="button"
                    className="h-11 bg-sell text-sm text-white"
                    onClick={() => {
                      setSide("sell");
                      setPhone("ticket");
                    }}
                  >
                    {lang === "zh" ? "卖出" : "Sell"}
                  </button>
                </div>
              </div>
              <div className="ph-book order-3 min-w-0 border-t border-gold xl:order-2 xl:border-t-0 xl:border-l">
                <div className="flex h-9 items-center gap-3 border-b border-gold px-3 text-xs">
                  <button type="button" onClick={() => setBookTab("depth")} className={bookTab === "depth" ? "tab-on" : "text-ink/45"}>
                    {lang === "zh" ? "深度" : "Depth"}
                  </button>
                  <button type="button" onClick={() => setBookTab("tape")} className={bookTab === "tape" ? "tab-on" : "text-ink/45"}>
                    {lang === "zh" ? "最新成交" : "Trades"}
                  </button>
                </div>
                {bookTab === "depth" ? (
                  <PoolBook
                    zh={lang === "zh"}
                    asks={depth.asks}
                    bids={depth.bids}
                    mid={midN}
                    onPick={(px, nextSide) => {
                      setMode("limit");
                      setSide(nextSide);
                      setLimitPx(px >= 1 ? px.toFixed(4) : px.toFixed(6));
                      setPhone("ticket");
                    }}
                  />
                ) : (
                  <>
                <div className="spot-book px-2 py-1 text-[10px] text-ink/40">
                  <span>{lang === "zh" ? "价格" : "Price"}</span>
                  <span className="text-right">{base}</span>
                  <span className="text-right">{quoteSym}</span>
                </div>
                <div className="book-scroll max-h-[28rem] overflow-auto">
                  {asks.map((level) => (
                    <button
                      key={`a-${level.tx}`}
                      type="button"
                      onClick={() => {
                        setMode("limit");
                        setSide("buy");
                        setLimitPx(level.px >= 1 ? level.px.toFixed(4) : level.px.toFixed(6));
                        setPhone("ticket");
                      }}
                      className="spot-book w-full px-2 py-[3px] text-left font-mono text-[12px]"
                    >
                      <span className="text-sell">
                        {level.px >= 1 ? level.px.toFixed(4) : level.px.toFixed(6)}
                      </span>
                      <span className="text-right text-ink/80">{level.size.toFixed(4)}</span>
                      <span className="text-right text-ink/45">{level.usd.toFixed(2)}</span>
                    </button>
                  ))}
                  <p className="border-y border-gold/30 px-2 py-1 font-mono text-sm">
                    {midN > 0 ? midN.toLocaleString("en-US", { maximumFractionDigits: 4 }) : "—"}
                  </p>
                  {bids.map((level) => (
                    <button
                      key={`b-${level.tx}`}
                      type="button"
                      onClick={() => {
                        setMode("limit");
                        setSide("sell");
                        setLimitPx(level.px >= 1 ? level.px.toFixed(4) : level.px.toFixed(6));
                        setPhone("ticket");
                      }}
                      className="spot-book w-full px-2 py-[3px] text-left font-mono text-[12px]"
                    >
                      <span className="text-up">
                        {level.px >= 1 ? level.px.toFixed(4) : level.px.toFixed(6)}
                      </span>
                      <span className="text-right text-ink/80">{level.size.toFixed(4)}</span>
                      <span className="text-right text-ink/45">{level.usd.toFixed(2)}</span>
                    </button>
                  ))}
                </div>
                  </>
                )}
              </div>
              <div className="ph-ticket relative order-2 border-t border-gold p-3 xl:order-3 xl:border-t-0 xl:border-l">
                <div className="grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    onClick={() => setMode("market")}
                    className={`h-10 text-sm ${mode === "market" ? "bg-ink" : "border border-gold/40 text-ink/70"}`}
                  >
                    {lang === "zh" ? "市价" : "Market"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode("limit")}
                    className={`h-10 text-sm ${mode === "limit" ? "bg-ink" : "border border-gold/40 text-ink/70"}`}
                  >
                    {lang === "zh" ? "限价" : "Limit"}
                  </button>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    onClick={() => setSide("buy")}
                    className={`h-10 text-sm ${side === "buy" ? "bg-ink" : "quiet-buy"}`}
                  >
                    {lang === "zh" ? "买入" : "Buy"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSide("sell")}
                    className={`h-10 text-sm ${side === "sell" ? "bg-sell text-[#fff7f8]" : "quiet-sell"}`}
                  >
                    {lang === "zh" ? "卖出" : "Sell"}
                  </button>
                </div>
                <p className="mt-3 font-mono text-lg tabular-nums">
                  {midN > 0 ? midN.toLocaleString("en-US", { maximumFractionDigits: 4 }) : "—"}{" "}
                  <span className="text-xs text-ink/45">{quoteSym}</span>
                </p>
                <div className="mt-2 grid grid-cols-2 border border-gold/40 font-mono text-sm">
                  <p className="px-2 py-2">
                    <span className="block text-[10px] text-ink/45">
                      {lang === "zh" ? "可用" : "Available"}
                    </span>
                    {pretty(spendable, payDecimals, 4)} {payUnit}
                  </p>
                  <p className="border-l border-gold/40 px-2 py-2">
                    <span className="block text-[10px] text-ink/45">
                      {lang === "zh" ? "约得" : "About"}
                    </span>
                    {out ? `${out} ${recvUnit}` : "—"}
                  </p>
                </div>
                {pair === "upusdt" || pair === "upbem" || pair === "upbnb" ? (
                  <>
                    <UpRelease zh={lang === "zh"} account={account} />
                    <button
                      type="button"
                      className="mt-2 h-8 w-full border border-gold/40 text-xs text-ink/70"
                      onClick={() => setUpNotice(true)}
                    >
                      {lang === "zh" ? "官方池：30% 到账，70% 在 25 天内领取" : "Official pool: 30% now, 70% over 25 days"}
                    </button>
                    <UpSpotNotice zh={lang === "zh"} open={upNotice} onClose={() => setUpNotice(false)} />
                  </>
                ) : isTai(pair) ? (
                  <>
                    <TaiRelease zh={lang === "zh"} account={account} />
                    <button
                      type="button"
                      className="mt-2 h-8 w-full border border-gold/40 text-xs text-ink/70"
                      onClick={() => setTaiNotice(true)}
                    >
                      {lang === "zh" ? "说明" : "Rules"}
                    </button>
                    <TaiSpotNotice zh={lang === "zh"} open={taiNotice} onClose={() => setTaiNotice(false)} />
                  </>
                ) : null}
                {pair !== "okb" && pair !== "bnb" && !nativeSpot(pair) ? (
                  <div className="mt-2 grid grid-cols-2 gap-1">
                    <button
                      type="button"
                      onClick={() => setUnit("usdt")}
                      className={`h-8 text-xs ${unit === "usdt" ? "bg-ink" : "border border-gold/40 text-ink/60"}`}
                    >
                      USDT
                    </button>
                    <button
                      type="button"
                      onClick={() => setUnit("bnb")}
                      className={`h-8 text-xs ${unit === "bnb" ? "bg-ink" : "border border-gold/40 text-ink/60"}`}
                    >
                      BNB
                    </button>
                  </div>
                ) : null}
                {mode === "limit" ? (
                  <label className="relative mt-2 block border border-gold/40 px-2 py-2">
                    <span className="text-[11px] text-ink/45">
                      {lang === "zh" ? "限价" : "Limit"}
                    </span>
                    <input
                      value={limitPx}
                      onChange={(event) => setLimitPx(event.target.value)}
                      inputMode="decimal"
                      className="w-full bg-transparent font-mono text-lg outline-none"
                    />
                    {!limitPx.trim() ? (
                      <span className="pointer-events-none absolute bottom-2 right-2 max-w-[75%] truncate font-mono text-[11px] text-ink/40">
                        {lang === "zh" ? "输入限价" : "Limit"}
                        {midN > 0 ? ` ${midN >= 1 ? midN.toFixed(4) : midN.toFixed(6)}` : ""}
                      </span>
                    ) : null}
                  </label>
                ) : (
                  <p className="mt-2 flex items-center justify-between border border-gold/40 px-2 py-2 font-mono">
                    <span className="text-[11px] text-ink/45">
                      {lang === "zh" ? "价格" : "Price"}
                    </span>
                    <span>
                      {midN > 0 ? midN.toLocaleString("en-US", { maximumFractionDigits: 4 }) : "—"}
                    </span>
                  </p>
                )}
                <label className="mt-2 block border border-gold/40 px-2 py-2">
                  <span className="text-[11px] text-ink/45">{side === "buy" ? payUnit : base}</span>
                  <input
                    value={amount}
                    onChange={(event) => setAmount(event.target.value)}
                    inputMode="decimal"
                    className="w-full bg-transparent font-mono text-lg outline-none"
                  />
                </label>
                <div className="mt-1 grid grid-cols-4 gap-1">
                  {pcts.map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => max(pct)}
                      className="h-7 border border-gold/30 font-mono text-[11px] text-ink/60"
                    >
                      {pct}%
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className={`mt-3 h-11 w-full text-sm disabled:opacity-40 ${side === "buy" ? "bg-ink" : "bg-sell text-[#fff7f8]"}`}
                  disabled={busy || !amount.trim()}
                  onClick={() => {
                    if (mode === "limit") {
                      const px = Number(limitPx);
                      if (!(px > 0)) return;
                      const crossed = midN > 0 && (side === "buy" ? midN <= px : midN >= px);
                      if (!crossed) {
                        const row: SpotRest = {
                          id: `${Date.now()}`,
                          pair,
                          side,
                          amount,
                          limit: px,
                          unit,
                        };
                        const next = [row, ...readSpotRest()].slice(0, 24);
                        writeSpotRest(next);
                        setRests(next);
                        setAmount("");
                        return;
                      }
                      void trade(limitMin(side, amount, px, pair, unit) ?? floor ?? undefined);
                      return;
                    }
                    void trade(floor ?? undefined);
                  }}
                >
                  {busy
                    ? lang === "zh"
                      ? "等待钱包"
                      : "Waiting"
                    : lang === "zh"
                      ? `${side === "buy" ? "买入" : "卖出"} ${base} · ${side === "buy" ? "付" : "收"} ${side === "buy" ? payUnit : recvUnit}`
                      : `${side === "buy" ? "Buy" : "Sell"} ${base}`}
                </button>
                {openLink ? (
                  <a
                    href={openLink}
                    {...(tapBlank(openLink) ? { target: "_blank", rel: "noreferrer" } : {})}
                    className="mt-2 flex h-10 items-center justify-center border border-gold text-sm"
                  >
                    {lang === "zh" ? (openLink.includes("binance.com") || openLink.startsWith("bnc:") ? "打开币安钱包" : "打开OKX钱包") : openLink.includes("binance.com") || openLink.startsWith("bnc:") ? "Open Binance Wallet" : "Open OKX Wallet"}
                  </a>
                ) : null}
                {note ? <p className={`mt-2 text-xs ${bad ? "text-sell" : ""}`}>{note}</p> : null}
                {mineRests.map((row) => (
                  <p
                    key={row.id}
                    className="mt-1 flex items-center justify-between font-mono text-[11px]"
                  >
                    <span>
                      {row.side === "buy"
                        ? lang === "zh"
                          ? "买"
                          : "Buy"
                        : lang === "zh"
                          ? "卖"
                          : "Sell"}{" "}
                      {row.amount}{" "}
                      {row.side === "buy"
                        ? row.unit === "bnb"
                          ? "BNB"
                          : row.pair === "okb"
                            ? "USDT0"
                            : "USDT"
                        : base}{" "}
                      @ {row.limit}{" "}
                      {quoteSym}
                    </span>
                    <button
                      type="button"
                      className="underline"
                      onClick={() => {
                        const left = readSpotRest().filter((item) => item.id !== row.id);
                        writeSpotRest(left);
                        setRests(left);
                      }}
                    >
                      {lang === "zh" ? "撤销" : "Cancel"}
                    </button>
                  </p>
                ))}
                <TradeLog zh={lang === "zh"} coin={base} market="spot" />
                {hash ? (
                  <a
                    className="mt-2 block text-xs underline"
                    href={pair === "okb" || pair === "bemokb" || pair === "fab" ? okbTxUrl(hash) : txUrl(hash)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {c.walletTx}
                  </a>
                ) : null}
              </div>
            </div>
          </>
        )}
      </section>
    </SideRail>
  );
}

function bookPx(n: number): string {
  if (!(n > 0) || !Number.isFinite(n)) return "—";
  if (n >= 1000) return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (n >= 1) return n.toLocaleString("en-US", { minimumFractionDigits: 4, maximumFractionDigits: 4 });
  return n.toPrecision(4);
}

function bookSz(n: number): string {
  if (!(n > 0)) return "—";
  if (n >= 1000) return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  return n.toLocaleString("en-US", { maximumFractionDigits: 4 });
}

function PoolBook({
  zh,
  asks,
  bids,
  mid,
  onPick,
}: {
  zh: boolean;
  asks: DepthRow[];
  bids: DepthRow[];
  mid: number;
  onPick: (px: number, side: "buy" | "sell") => void;
}) {
  const askQuote = new Array<number>(asks.length);
  let askRun = 0;
  for (let i = asks.length - 1; i >= 0; i--) {
    askRun += asks[i].quote;
    askQuote[i] = askRun;
  }
  const bidQuote = new Array<number>(bids.length);
  let bidRun = 0;
  for (let i = 0; i < bids.length; i++) {
    bidRun += bids[i].quote;
    bidQuote[i] = bidRun;
  }
  const maxAsk = Math.max(askQuote[0] ?? 0, 0.0001);
  const maxBid = Math.max(bidQuote[bids.length - 1] ?? 0, 0.0001);
  const bestAsk = asks[asks.length - 1]?.px ?? 0;
  const bestBid = bids[0]?.px ?? 0;
  const spread = bestAsk > 0 && bestBid > 0 ? bestAsk - bestBid : 0;
  return (
    <>
      <p className="px-2 pt-1 text-[10px] text-ink/40">{zh ? "按这个池子当时的报价。不是别人挂着的单。" : "Quoted from this pool. Not resting orders."}</p>
      <div className="spot-book px-2 py-1 text-[10px] text-ink/40">
        <span>{zh ? "价格" : "Price"}</span>
        <span className="text-right">{zh ? "数量" : "Size"}</span>
        <span className="text-right">{zh ? "合计" : "Total"}</span>
      </div>
      <div className="book-scroll max-h-[28rem] overflow-auto">
        {asks.length + bids.length === 0 ? (
          <p className="px-2 py-6 text-center text-xs text-ink/45">{zh ? "这个池子还没报出深度。" : "This pool has not quoted a book yet."}</p>
        ) : null}
        {asks.map((row, index) => (
          <button
            key={`da-${index}`}
            type="button"
            onClick={() => onPick(row.px, "buy")}
            className="spot-book relative w-full overflow-hidden px-2 py-[3px] text-left font-mono text-[12px]"
          >
            <span aria-hidden className="pointer-events-none absolute inset-y-0 right-0 bg-sell/15" style={{ width: `${Math.min(100, ((askQuote[index] ?? 0) / maxAsk) * 100)}%` }} />
            <span className="relative text-sell">{bookPx(row.px)}</span>
            <span className="relative text-right text-ink/80">{bookSz(row.size)}</span>
            <span className="relative text-right text-ink/45">{bookPx(askQuote[index] ?? 0)}</span>
          </button>
        ))}
        <p className="border-y border-gold/30 px-2 py-1 font-mono text-sm">
          {bookPx(mid)}
          {spread > 0 && mid > 0 ? (
            <span className="ml-2 text-[11px] text-ink/40">
              {bookPx(spread)} · {((spread / mid) * 100).toFixed(3)}%
            </span>
          ) : null}
        </p>
        {bids.map((row, index) => (
          <button
            key={`db-${index}`}
            type="button"
            onClick={() => onPick(row.px, "sell")}
            className="spot-book relative w-full overflow-hidden px-2 py-[3px] text-left font-mono text-[12px]"
          >
            <span aria-hidden className="pointer-events-none absolute inset-y-0 right-0 bg-up/15" style={{ width: `${Math.min(100, ((bidQuote[index] ?? 0) / maxBid) * 100)}%` }} />
            <span className="relative text-up">{bookPx(row.px)}</span>
            <span className="relative text-right text-ink/80">{bookSz(row.size)}</span>
            <span className="relative text-right text-ink/45">{bookPx(bidQuote[index] ?? 0)}</span>
          </button>
        ))}
      </div>
    </>
  );
}
