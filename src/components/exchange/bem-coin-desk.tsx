import { useEffect, useRef, useState } from "react";
import { formatUnits } from "viem";
import { CoinMark } from "@/components/exchange/coin-mark";
import { Kline, type Bar } from "@/components/exchange/kline";
import { PairChevron, PairFlyout } from "@/components/exchange/pair-chevron";
import { askTrade, wantedPane, type PhonePane } from "@/components/exchange/phone-desk";
import { SpotStats } from "@/components/exchange/spot-stats";
import { BSC, bemPrice, connectBsc, tokenCap } from "@/lib/bsc";
import { pullBem, pullXBem, type CandleFrame } from "@/lib/bem-ohlcv";
import {
  bemText,
  cancelInverse,
  closeInverse,
  inverseAddress,
  inverseSafe,
  liquidateInverse,
  openInverse,
  pushInverse,
  readInverse,
  takeInverse,
  usdText,
  type CoinChain,
  type CoinQuote,
  type CoinSnap,
} from "@/lib/bem-inverse";
import { clearArm, readArm, writeArm, type Arm } from "@/lib/stops";
import { connectXLayer } from "@/lib/xlayer";
import { xCap } from "@/lib/okb";
import { TAPE_BEM } from "@/lib/tape-pool";
import { deskPool, geckoDayVolume } from "@/lib/spot-ohlcv";

const LEVS = [1, 2, 5, 10, 20];
const FRAMES = [
  ["15s", "15秒", "15s"],
  ["1m", "1分", "1m"],
  ["5m", "5分", "5m"],
  ["15m", "15分", "15m"],
  ["1h", "1时", "1h"],
  ["4h", "4时", "4h"],
  ["1d", "1日", "1d"],
  ["1w", "一周", "1w"],
  ["1M", "一月", "1M"],
  ["3M", "三月", "3M"],
  ["1y", "一年", "1y"],
] as const;

function pxText(n: number) {
  if (!(n > 0) || !Number.isFinite(n)) return "—";
  return n >= 100 ? n.toFixed(2) : n.toFixed(4);
}

function pxNum(price: bigint) {
  const n = Number(formatUnits(price, 18));
  return Number.isFinite(n) ? n : 0;
}

function bemNum(amount: bigint) {
  const n = Number(formatUnits(amount, 8));
  return Number.isFinite(n) ? n : 0;
}

function liqPx(entry: number, lev: number, long: boolean) {
  if (!(entry > 0) || !(lev > 0)) return 0;
  if (long) return entry / (1 + 0.5 / lev);
  const den = 1 - 0.5 / lev;
  return den > 0 ? entry / den : 0;
}

export function BemCoinDesk({
  zh,
  chain,
  account,
  onUsdt,
  onChain,
  onMarkets,
}: {
  zh: boolean;
  chain: CoinChain;
  account: string | null;
  onUsdt: () => void;
  onChain: (next: CoinChain) => void;
  onMarkets?: () => void;
}) {
  const [snap, setSnap] = useState<CoinSnap | null>(null);
  const [margin, setMargin] = useState("");
  const [lev, setLev] = useState(5);
  const [price, setPrice] = useState("");
  const [intent, setIntent] = useState<"long" | "short">("long");
  const [style, setStyle] = useState<"market" | "limit">("market");
  const [levOpen, setLevOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const [sizePct, setSizePct] = useState(0);
  const [reduceOnly, setReduceOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [bad, setBad] = useState(false);
  const [note, setNote] = useState("");
  const [rev, setRev] = useState(0);
  const [phone, setPhone] = useState<PhonePane>(wantedPane);
  const [frame, setFrame] = useState<CandleFrame>("1h");
  const [bars, setBars] = useState<Bar[]>([]);
  const [dock, setDock] = useState<"bal" | "pos" | "ord" | "hist">("pos");
  const [armClose, setArmClose] = useState("");
  const [guard, setGuard] = useState(false);
  const [tpText, setTpText] = useState("");
  const [slText, setSlText] = useState("");
  const [arm, setArm] = useState<Arm | null>(null);
  const [hist, setHist] = useState<{ t: number; text: string }[]>([]);
  const [bookTab, setBookTab] = useState<"book" | "tape">("book");
  const firing = useRef(false);
  const [spot, setSpot] = useState(0);
  const [supply, setSupply] = useState<number | null>(null);
  const [vol24, setVol24] = useState<number | null>(null);
  const pairBtn = useRef<HTMLButtonElement>(null);
  const chainLabel = chain === "xlayer" ? "X Layer" : "BSC";
  const bookKey = `coin:${inverseAddress(chain)}`;
  const safe = inverseSafe(chain).toLowerCase();
  const isSafe = account?.toLowerCase() === safe;
  const fresh = snap != null && snap.mark > 0n && Date.now() / 1000 - snap.markedAt <= 30 * 60;
  const markN = snap ? pxNum(snap.mark) : 0;
  const balN = snap ? bemNum(snap.balance) : 0;
  const me = account?.toLowerCase() ?? "";
  const deal = snap?.deal ?? null;
  const mineLong = Boolean(deal && deal.long.toLowerCase() === me);
  const sideMargin = deal ? (mineLong ? deal.marginL : deal.marginS) : 0n;
  const sideOut = deal ? (mineLong ? deal.longOut : deal.shortOut) : 0n;
  const sideLev = deal ? (mineLong ? deal.levL : deal.levS) : 0;
  const pnl = deal ? sideOut - sideMargin : 0n;
  const roe = sideMargin > 0n ? (Number(pnl) / Number(sideMargin)) * 100 : 0;
  const entryN = deal ? pxNum(deal.entry) : 0;
  const liqN = liqPx(entryN, sideLev, mineLong);
  const day = bars.filter((bar) => {
    const t = bar.t ?? 0;
    const sec = t > 1e12 ? t / 1000 : t;
    return sec >= Date.now() / 1000 - 86400;
  });
  const dayOpen = day[0]?.o ?? 0;
  const dayLast = day.at(-1)?.c ?? bars.at(-1)?.c ?? 0;
  const drift = dayOpen > 0 && dayLast > 0 ? (dayLast - dayOpen) / dayOpen : null;
  const vol = day.reduce((sum, bar) => sum + (bar.v ?? 0), 0);
  const high = day.length ? Math.max(...day.map((bar) => bar.h)) : 0;
  const low = day.length ? Math.min(...day.map((bar) => bar.l)) : 0;
  const typedMargin = Number(margin);
  const spotN = dayLast > 0 ? dayLast : spot;
  const follows = Boolean(snap?.follows);
  const quoted = follows && spotN > 0 ? spotN : markN;
  const usePx = style === "market" ? quoted : Number(price) || quoted;
  const notional = typedMargin > 0 && lev > 0 ? typedMargin * lev : 0;
  const watchPx = quoted > 0 ? quoted : markN;
  const openInterest = (snap?.quotes ?? []).reduce((sum, row) => sum + bemNum(row.margin), 0) + (deal ? bemNum(deal.marginL + deal.marginS) : 0);
  const coinSize = deal && watchPx > 0 ? (bemNum(sideMargin) * sideLev) / watchPx : 0;
  const stopOn = arm && !arm.spent ? arm : null;

  useEffect(() => {
    let dead = false;
    const pull = chain === "xlayer" ? xCap(TAPE_BEM) : tokenCap(BSC.bem);
    pull
      .then((n) => {
        if (!dead) setSupply(n > 0 ? n : null);
      })
      .catch(() => {
        if (!dead) setSupply(null);
      });
    return () => {
      dead = true;
    };
  }, [chain]);

  useEffect(() => {
    let dead = false;
    const load = () => {
      readInverse(chain, account)
        .then((row) => {
          if (!dead) setSnap(row);
        })
        .catch(() => undefined);
    };
    load();
    const id = window.setInterval(load, 12_000);
    return () => {
      dead = true;
      window.clearInterval(id);
    };
  }, [chain, account, rev]);

  useEffect(() => {
    if (!account) {
      setArm(null);
      return;
    }
    setArm(readArm(account, bookKey));
    try {
      const rows = JSON.parse(window.localStorage.getItem("tapeliquid-coin-hist") ?? "[]") as { t: number; chain: string; text: string }[];
      setHist(rows.filter((row) => row.chain === chain).slice(0, 12));
    } catch {
      setHist([]);
    }
  }, [account, bookKey, chain, rev]);

  useEffect(() => {
    if (!account || !deal || firing.current) return;
    const row = readArm(account, bookKey);
    if (!row || row.spent || row.hold) return;
    if (row.deal && row.deal !== deal.id) return;
    if (!row.deal && row.before != null && row.before === deal.id) return;
    if (!(watchPx > 0)) return;
    const tpHit = row.tp > 0 && (mineLong ? watchPx >= row.tp : watchPx <= row.tp);
    const slHit = row.sl > 0 && (mineLong ? watchPx <= row.sl : watchPx >= row.sl);
    if (!tpHit && !slHit) return;
    firing.current = true;
    const bound = { ...row, deal: deal.id, spent: false, hold: false };
    writeArm(bound);
    setArm(bound);
    closeInverse(chain, account, BigInt(deal.id))
      .then(() => {
        const done = { ...bound, spent: true };
        writeArm(done);
        setArm(done);
        setBad(false);
        setNote(zh ? "止盈或止损已平仓。" : "The stop closed the position.");
        setRev((n) => n + 1);
      })
      .catch(() => {
        const held = { ...bound, hold: true };
        writeArm(held);
        setArm(held);
        setBad(true);
        setNote(zh ? "平仓没有完成。保护还在，点再试一次。" : "The close did not finish. The stop is still there. Tap retry.");
      })
      .finally(() => {
        firing.current = false;
      });
  }, [account, deal, watchPx, mineLong, bookKey, chain, zh]);

  useEffect(() => {
    let dead = false;
    const pull = chain === "xlayer" ? pullXBem : pullBem;
    const load = () => {
      pull(frame)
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
  }, [chain, frame]);

  useEffect(() => {
    let dead = false;
    const pool = deskPool(chain === "xlayer" ? "bemokb" : "bem");
    if (!pool) return;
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
  }, [chain]);

  useEffect(() => {
    let dead = false;
    bemPrice()
      .then((text) => {
        const n = Number(String(text).replace(/,/g, ""));
        if (!dead && n > 0) setSpot(n);
      })
      .catch(() => undefined);
    return () => {
      dead = true;
    };
  }, [chain]);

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

  const say = (text: string, failed = false) => {
    setBad(failed);
    setNote(text);
  };
  const fail = (error: unknown) => {
    const code = error instanceof Error ? error.message : "";
    if (code === "safe") say(zh ? "这一笔只有多签能记。" : "Only the multisig can post that.", true);
    else if (code === "leader") say(zh ? "这个钱包不是多签的签名地址。" : "This wallet is not a signer of the multisig.", true);
    else if (code === "second") say(zh ? "已记下这个地址的签名。换成另一个签名地址再点一次。" : "This signature is saved. Switch to the other signer and tap again.", true);
    else if (code === "oldbook") say(zh ? "这本读不了现货价，没有接上。刷新后再签一次。" : "That book cannot read the spot, so it was not connected. Refresh and sign once more.", true);
    else if (code === "more") say(zh ? "之前的授权还在。先到授权页清掉，再来。" : "An older approval is still open. Clear it, then try again.", true);
    else if (code === "amount") say(zh ? "保证金要在 1 到 5000 BEM。" : "Margin has to be from 1 to 5000 BEM.", true);
    else if (code === "lev") say(zh ? "杠杆是 1 到 20。" : "Leverage is 1 to 20.", true);
    else if (code === "price") say(zh ? "价格不对。" : "That price is not valid.", true);
    else if (code === "live") say(zh ? "这本还没部署。" : "This book is not deployed.", true);
    else if (/reject|denied|4001/i.test(code)) say(zh ? "你取消了。BEM 还在钱包。" : "You cancelled. The BEM stayed in the wallet.", true);
    else say(zh ? "没有成交。看价格和保证金。" : "It did not fill. Check the price and the margin.", true);
  };
  const run = (job: () => Promise<unknown>, done: string) => {
    if (!account) {
      (chain === "xlayer" ? connectXLayer() : connectBsc()).catch(() => say(zh ? "先连接钱包。" : "Connect a wallet first.", true));
      return;
    }
    setBusy(true);
    job()
      .then(() => {
        setRev((n) => n + 1);
        say(done);
        try {
          const prev = JSON.parse(window.localStorage.getItem("tapeliquid-coin-hist") ?? "[]") as { t: number; chain: string; text: string }[];
          prev.unshift({ t: Date.now(), chain, text: done });
          window.localStorage.setItem("tapeliquid-coin-hist", JSON.stringify(prev.slice(0, 40)));
        } catch {
          /* the blotter is only a local note */
        }
      })
      .catch(fail)
      .finally(() => setBusy(false));
  };

  const fillMargin = (pct: number) => {
    setSizePct(pct);
    if (!(balN > 0)) return;
    const next = (balN * pct) / 100;
    setMargin(next > 0 ? next.toFixed(4).replace(/0+$/, "").replace(/\.$/, "") : "");
  };

  const bestOpposite = () => {
    const rows = (snap?.quotes ?? []).filter((row) => row.long !== (intent === "long") && row.user.toLowerCase() !== me);
    if (!rows.length || !(usePx > 0)) return null;
    const ranked = rows
      .map((row) => ({ row, px: pxNum(row.price) }))
      .filter((row) => row.px > 0)
      .sort((a, b) => a.px - b.px);
    if (intent === "long") {
      const hit = ranked.find((row) => style === "market" || row.px <= usePx);
      return hit?.row ?? null;
    }
    const shorts = [...ranked].reverse();
    const hit = shorts.find((row) => style === "market" || row.px >= usePx);
    return hit?.row ?? null;
  };

  const postText = () => {
    const typed = Number(price);
    const n = typed > 0 ? typed : spotN;
    if (!(n > 0)) return "";
    if (markN > 0) {
      const cap = markN * 1.0049;
      const floor = markN * 0.9951;
      return pxText(Math.min(cap, Math.max(floor, n)));
    }
    return pxText(n);
  };

  const submit = () => {
    if (!account) {
      (chain === "xlayer" ? connectXLayer() : connectBsc()).catch(() => say(zh ? "先连接钱包。" : "Connect a wallet first.", true));
      return;
    }
    if (!snap) {
      say(zh ? `${chainLabel} 的账本还没读到。等一下再点，不要当成已经成交。` : `${chainLabel} book has not loaded. Wait and tap again. Nothing was sent.`, true);
      return;
    }
    if (!follows && snap.mark === 0n) {
      if (!isSafe) {
        say(
          zh
            ? `${chainLabel} 还没有标记价，所以开不了仓。要这条链的多签地址自己记第一笔，个人钱包记不了。`
            : `${chainLabel} has no mark yet, so a trade cannot open. Only that chain's multisig can post the first price.`,
          true,
        );
        return;
      }
      const posted = postText();
      if (!posted || posted === "—") {
        say(zh ? "还没有现价。切到限价，填 1 BEM 等于多少美元。" : "No spot price yet. Switch to limit and enter the dollar price of 1 BEM.", true);
        return;
      }
      run(() => pushInverse(chain, account, posted), zh ? `${chainLabel} 的标记已记下。现在可以开仓。` : `${chainLabel} mark is posted. Opens can start.`);
      return;
    }
    if (!follows && !fresh) {
      const posted = postText();
      if (!posted || posted === "—") {
        say(zh ? "先填一个靠近标记的美元价，再更新。" : "Enter a dollar price near the mark, then update it.", true);
        return;
      }
      run(() => pushInverse(chain, account, posted), zh ? `${chainLabel} 标记已更新。再点一次就能开仓。` : `${chainLabel} mark updated. Tap once more to open.`);
      return;
    }
    if (reduceOnly) {
      if (!deal) {
        say(zh ? "没有可平的仓。" : "There is no position to close.", true);
        return;
      }
      run(() => closeInverse(chain, account, BigInt(deal.id)), zh ? "已按标记平仓。BEM 回到两边的钱包。" : "Closed at the mark. BEM went back to both wallets.");
      return;
    }
    if (snap?.mine) {
      say(zh ? "这本一次只能挂一张。先在委托里撤掉。" : "This book allows one resting order. Cancel it first.", true);
      return;
    }
    if (deal) {
      say(zh ? "这本一次只能有一个仓。先平掉再开。" : "This book allows one position. Close it before another open.", true);
      return;
    }
    if (!(typedMargin >= 1)) {
      say(zh ? "先填写保证金。开多少就是多少，不会默认做多 1 个币。" : "Enter the margin first. The order uses that amount. It does not default to 1 coin.", true);
      return;
    }
    if (!(usePx > 0) || (!follows && markN > 0 && Math.abs(usePx - markN) / markN > 0.01)) {
      say(
        zh ? `价格要在标记 ${pxText(markN)} 的 1% 以内。` : `The price has to stay within 1% of the mark ${pxText(markN)}.`,
        true,
      );
      return;
    }
    const hit = bestOpposite();
    if (hit) {
      run(
        () => takeInverse(chain, account, BigInt(hit.id), margin, lev),
        zh ? "已吃单。你的 BEM 锁在这本里。" : "Taken. Your BEM is locked in this book.",
      );
      return;
    }
    const tp = Number(tpText);
    const sl = Number(slText);
    if (account && guard && (tp > 0 || sl > 0)) {
      const next: Arm = {
        account,
        perp: bookKey,
        long: intent === "long",
        tp: tp > 0 ? tp : 0,
        sl: sl > 0 ? sl : 0,
        spent: false,
      };
      writeArm(next);
      setArm(next);
    }
    run(
      () => openInverse(chain, account, intent === "long", margin, lev, pxText(usePx)),
      zh ? "挂单已上。对手来了才成交。0.20% 已经扣给多签。" : "Quote is up. It fills when someone takes it. The 0.20% already went to the multisig.",
    );
  };

  const action =
    !account
      ? zh
        ? "登录"
        : "Connect"
      : !follows && snap?.mark === 0n && isSafe
        ? zh
          ? "记第一笔标记"
          : "Post the first mark"
        : !follows && !fresh && (snap?.mark ?? 0n) > 0n
          ? zh
            ? "更新标记"
            : "Update the mark"
          : reduceOnly
            ? zh
              ? "平仓"
              : "Close"
            : intent === "long"
              ? zh
                ? "买入 / 做多"
                : "Buy / Long"
              : zh
                ? "卖出 / 做空"
                : "Sell / Short";

  return (
    <section className="phone-desk overflow-hidden border border-gold bg-card" data-phone={phone}>
      <div className="flex flex-col gap-3 p-0">
        <div className="desk-head flex flex-nowrap items-center gap-x-4 border-b border-gold px-3 py-2">
          <div className="relative shrink-0">
            <button
              ref={pairBtn}
              type="button"
              onClick={() => (onMarkets ? onMarkets() : setMenu((on) => !on))}
              className="flex items-center gap-2"
            >
              <CoinMark id="bem" />
              <span className="text-lg font-medium tracking-tight">BEM-USD</span>
              <span className="rounded border border-gold bg-ink px-1.5 py-0.5 text-[11px] text-paper">{chainLabel}</span>
              <span className="text-[11px] text-ink/55">{zh ? "币本位" : "Coin"}</span>
              <PairChevron up={menu} />
              <span className="lev-chip rounded px-1.5 py-0.5 font-mono text-[11px]">{lev}×</span>
            </button>
            <PairFlyout open={menu && !onMarkets} anchor={pairBtn}>
              <button type="button" className="block h-10 w-full px-3 text-left text-sm hover:bg-foil/70" onClick={() => { setMenu(false); onChain("bsc"); }}>
                BEM-USD · BSC
              </button>
              <button type="button" className="block h-10 w-full px-3 text-left text-sm hover:bg-foil/70" onClick={() => { setMenu(false); onChain("xlayer"); }}>
                BEM-USD · X Layer
              </button>
              <button type="button" className="block h-10 w-full border-t border-gold/40 px-3 text-left text-sm text-ink/60" onClick={() => { setMenu(false); onUsdt(); }}>
                {zh ? "回到 USDT 本位" : "Back to USDT margin"}
              </button>
            </PairFlyout>
          </div>
          <div className="flex shrink-0 border border-gold/50">
            <button type="button" className={`min-h-8 px-2 text-xs ${chain === "bsc" ? "bg-ink text-paper" : "text-ink/60"}`} onClick={() => onChain("bsc")}>
              BSC
            </button>
            <button type="button" className={`min-h-8 px-2 text-xs ${chain === "xlayer" ? "bg-ink text-paper" : "text-ink/60"}`} onClick={() => onChain("xlayer")}>
              X Layer
            </button>
          </div>
          <div className="hl-stats">
            {(
              [
                { k: zh ? "标记" : "Mark", v: pxText(markN), tone: "text-up" },
                { k: zh ? "现货" : "Spot", v: pxText(spotN), tone: "" },
                { k: zh ? "最新" : "Last", v: pxText(dayLast), tone: "" },
                {
                  k: zh ? "24小时变化" : "24h change",
                  v: drift != null ? `${drift >= 0 ? "+" : ""}${(drift * 100).toFixed(2)}%` : "—",
                  tone: drift == null ? "" : drift < 0 ? "text-sell" : "text-up",
                },
                { k: zh ? "24小时最高" : "24h high", v: pxText(high), tone: "" },
                { k: zh ? "24小时最低" : "24h low", v: pxText(low), tone: "" },
                {
                  k: zh ? "市值" : "Market cap",
                  v: supply != null && (markN > 0 || dayLast > 0) ? ((markN > 0 ? markN : dayLast) * supply).toLocaleString("en-US", { maximumFractionDigits: 0 }) : "—",
                  tone: "",
                },
                {
                  k: zh ? "24小时成交量" : "24h volume",
                  v: (vol24 != null ? vol24 : vol) > 0 ? (vol24 != null ? vol24 : vol).toLocaleString("en-US", { maximumFractionDigits: 0 }) : "—",
                  tone: "",
                },
                { k: zh ? "保险金" : "Insurance", v: snap ? `${bemText(snap.insurance)} BEM` : "—", tone: "" },
                { k: zh ? "持仓量" : "Open interest", v: openInterest > 0 ? `${openInterest.toFixed(2)} BEM` : "—", tone: "" },
                { k: zh ? "资金费" : "Funding", v: zh ? "不收" : "None", tone: "" },
              ] as const
            ).map((stat) => (
              <p key={stat.k} className="hl-stat">
                <span>{stat.k}</span>
                <b className={stat.tone}>{stat.v}</b>
              </p>
            ))}
          </div>
          <div className="desk-px ml-auto text-right leading-tight xl:hidden">
            <p className={`font-mono text-lg tabular-nums ${drift == null || drift >= 0 ? "text-up" : "text-sell"}`}>{pxText(markN > 0 ? markN : spotN)}</p>
            <p className="font-mono text-[11px] text-ink/55">{markN > 0 ? (zh ? "标记" : "Mark") : zh ? "现货" : "Spot"}</p>
            {markN > 0 && spotN > 0 ? (
              <p className="font-mono text-[11px] tabular-nums text-ink/70">
                {zh ? "现货" : "Spot"} {pxText(spotN)}
              </p>
            ) : null}
          </div>
          <div className="w-full xl:hidden">
            <SpotStats
              zh={zh}
              cap={supply != null && (markN > 0 || dayLast > 0 || spot > 0) ? supply * (markN > 0 ? markN : dayLast > 0 ? dayLast : spot) : null}
              vol={vol24 != null ? vol24 : bars.length ? vol : null}
              capUnit="USDT"
              volUnit="USDT"
            />
          </div>
        </div>

        <div className="desk-grid grid items-stretch xl:grid-cols-[minmax(0,1fr)_18rem_22rem]">
          <div className="ph-chart order-1 min-w-0 xl:order-1">
            <div className="flex gap-3 px-3 pt-2 text-sm">
              <span className="tab-on">{zh ? "图表" : "Chart"}</span>
            </div>
            <Kline
              bars={bars}
              entry={entryN}
              mark={markN}
              liq={liqN}
              tp={stopOn?.tp ?? 0}
              sl={stopOn?.sl ?? 0}
              lang={zh ? "zh" : "en"}
              desk="perp"
              frame={frame}
              onFrame={(id) => setFrame(id as CandleFrame)}
              frames={FRAMES.map(([id, zhLabel, enLabel]) => ({ id, label: zh ? zhLabel : enLabel }))}
              onPrice={(px) => {
                setStyle("limit");
                const band = markN > 0 ? Math.min(markN * 1.009, Math.max(markN * 0.991, px)) : px;
                setPrice(pxText(band));
                if (markN > 0 && Math.abs(px - markN) / markN > 0.01) {
                  say(
                    zh
                      ? `图上是现货 ${pxText(px)}。合约只收标记附近 1% 的价，已改成 ${pxText(band)}。`
                      : `The chart is the spot ${pxText(px)}. The contract only takes a price within 1% of the mark, so this is ${pxText(band)}.`,
                    true,
                  );
                }
                setPhone("ticket");
                askTrade();
              }}
            />
            <div className="grid grid-cols-2 gap-2 px-3 pb-3 xl:hidden">
              <button
                type="button"
                className="h-11 bg-[#1b6b45] text-sm text-white"
                onClick={() => {
                  setIntent("long");
                  setPhone("ticket");
                  askTrade();
                }}
              >
                {zh ? "开多" : "Long"}
              </button>
              <button
                type="button"
                className="h-11 bg-sell text-sm text-white"
                onClick={() => {
                  setIntent("short");
                  setPhone("ticket");
                  askTrade();
                }}
              >
                {zh ? "开空" : "Short"}
              </button>
            </div>
          </div>

          <div className="ph-book order-3 flex h-full min-h-[28rem] min-w-0 flex-col self-stretch border-t border-gold xl:order-2 xl:border-t-0 xl:border-l">
            <div className="flex h-9 items-center gap-3 border-b border-gold px-3 text-xs">
              <button type="button" onClick={() => setBookTab("book")} className={bookTab === "book" ? "tab-on" : "text-ink/45"}>
                {zh ? "订单簿" : "Book"}
              </button>
              <button type="button" onClick={() => setBookTab("tape")} className={bookTab === "tape" ? "tab-on" : "text-ink/45"}>
                {zh ? "最新成交" : "Trades"}
              </button>
            </div>
            {bookTab === "tape" ? (
              <div className="book-scroll max-h-[28rem] overflow-auto">
                {hist.length ? (
                  hist.map((row) => (
                    <p key={row.t} className="grid grid-cols-[1fr_auto] px-2 py-[3px] font-mono text-[12px]">
                      <span className="text-ink/80">{row.text}</span>
                      <span className="text-ink/45">
                        {new Date(row.t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                      </span>
                    </p>
                  ))
                ) : (
                  <p className="px-2 py-3 text-center text-[11px] text-ink/45">{zh ? "还没有成交。" : "No trades yet."}</p>
                )}
              </div>
            ) : (
            <CoinBook
              zh={zh}
              quotes={snap?.quotes ?? []}
              mark={quoted > 0 ? quoted : markN}
              account={account}
              onPrice={(px) => {
                setStyle("limit");
                const band = markN > 0 ? Math.min(markN * 1.009, Math.max(markN * 0.991, px)) : px;
                setPrice(pxText(band));
              }}
            />
            )}
          </div>

          <div className="ph-ticket perp-ticket order-2 flex min-w-0 flex-col gap-3 self-stretch border-t border-gold p-3 xl:sticky xl:top-14 xl:order-3 xl:max-h-[calc(100dvh-4.5rem)] xl:self-start xl:overflow-y-auto xl:overscroll-contain xl:border-t-0 xl:border-l">
            <div className="hl-modes grid grid-cols-3 gap-1 text-xs">
              <button type="button" className="h-8" onClick={() => setStyle((cur) => (cur === "market" ? "limit" : "market"))}>
                {style === "market" ? (zh ? "市价" : "Market") : zh ? "限价" : "Limit"}
              </button>
              <button type="button" className="h-8 border border-gold/50">
                {zh ? "逐仓" : "Isolated"}
              </button>
              <button type="button" className="lev-chip h-8 border border-up/40 font-mono" onClick={() => setLevOpen((on) => !on)}>
                {lev}×
              </button>
            </div>
            {levOpen ? (
              <div className="grid grid-cols-5 gap-1">
                {LEVS.map((item) => (
                  <button
                    key={item}
                    type="button"
                    className={`h-8 border font-mono text-xs ${lev === item ? "border-transparent bg-ink text-paper" : "border-gold/40"}`}
                    onClick={() => {
                      setLev(item);
                      setLevOpen(false);
                    }}
                  >
                    {item}×
                  </button>
                ))}
              </div>
            ) : null}
            <div className="relative hidden items-end gap-5 border-b border-gold/30 pb-2 text-sm xl:flex">
              <button type="button" onClick={() => setStyle("market")} className={style === "market" ? "tab-on" : "text-ink/45"}>
                {zh ? "市价" : "Market"}
              </button>
              <button type="button" onClick={() => setStyle("limit")} className={style === "limit" ? "tab-on" : "text-ink/45"}>
                {zh ? "限价" : "Limit"}
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setIntent("long")} className={`h-10 text-sm ${intent === "long" ? "hl-buy" : "hl-buy off"}`}>
                {zh ? "买入 / 做多" : "Buy / Long"}
              </button>
              <button type="button" onClick={() => setIntent("short")} className={`h-10 text-sm ${intent === "short" ? "hl-sell" : "hl-sell off"}`}>
                {zh ? "卖出 / 做空" : "Sell / Short"}
              </button>
            </div>
            <div className="grid grid-cols-2 gap-y-0.5 font-mono text-[12px]">
              <span className="text-ink/45">{zh ? "可用" : "Available"}</span>
              <span className="text-right">{snap ? bemText(snap.balance) : "—"} BEM</span>
              <span className="text-ink/45">{zh ? "当前仓位" : "Position"}</span>
              <span className="text-right">{deal ? bemText(sideMargin) : "0.00"} BEM</span>
            </div>
            {style === "market" ? (
              <p className="hl-field font-mono text-sm">
                <span className="shrink-0 text-[11px] text-ink/45">{zh ? "价格" : "Price"}</span>
                <span className="ml-auto text-right">
                  {pxText(follows && spotN > 0 ? spotN : markN)}
                  <span className="ml-2 text-[11px] text-ink/40">{follows ? (zh ? "现货" : "Spot") : zh ? "标记" : "Mark"}</span>
                  {spotN > 0 ? <span className="mt-0.5 block text-[11px] text-ink/55">{zh ? "现货" : "Spot"} {pxText(spotN)}</span> : null}
                </span>
              </p>
            ) : (
              <label className="relative flex items-center gap-2 border border-gold/40 px-3 py-2">
                <span className="shrink-0 text-[11px] text-ink/45">{zh ? "价格" : "Price"}</span>
                <input
                  value={price}
                  onChange={(event) => setPrice(event.target.value)}
                  inputMode="decimal"
                  className="w-full bg-transparent font-mono text-base outline-none"
                />
                {!price.trim() ? (
                  <span className="pointer-events-none absolute inset-y-0 right-2 flex max-w-[70%] items-center truncate font-mono text-[11px] text-ink/40">
                    {zh ? "输入限价" : "Limit"}
                    {markN > 0 ? ` ${pxText(markN)}` : ""}
                  </span>
                ) : null}
              </label>
            )}
            <label className="flex items-center gap-2 border border-gold/40 px-3 py-2">
              <span className="shrink-0 text-[11px] text-ink/45">{zh ? "数量" : "Size"}</span>
              <input
                value={margin}
                onChange={(event) => {
                  setSizePct(0);
                  setMargin(event.target.value);
                }}
                inputMode="decimal"
                placeholder={zh ? "保证金" : "Margin"}
                className="w-full bg-transparent font-mono text-base outline-none placeholder:text-ink/35"
              />
              <span className="shrink-0 font-mono text-xs text-ink/55">BEM</span>
            </label>
            <div className="flex items-center gap-2">
              <input type="range" min={0} max={100} value={sizePct} onChange={(event) => fillMargin(Number(event.target.value))} className="touch-range w-full" />
              <span className="w-10 shrink-0 text-right font-mono text-xs">{sizePct}%</span>
            </div>
            <div className="flex items-center gap-3 text-xs text-ink/70">
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={reduceOnly} onChange={() => setReduceOnly((on) => !on)} />
                {zh ? "只减仓" : "Reduce only"}
              </label>
              <span className="font-mono text-ink/45">GTC</span>
              <label className="ml-auto flex items-center gap-2">
                <input type="checkbox" checked={guard} onChange={() => setGuard((on) => !on)} />
                {zh ? "止盈/止损" : "TP / SL"}
              </label>
            </div>
            {guard ? (
              <div className="grid grid-cols-2 gap-2">
                <label className="border border-gold/40 px-2 py-2">
                  <span className="block text-[11px] text-ink/45">{zh ? "止盈" : "Take profit"}</span>
                  <input value={tpText} onChange={(event) => setTpText(event.target.value)} inputMode="decimal" placeholder={watchPx > 0 ? pxText(watchPx * (intent === "long" ? 1.05 : 0.95)) : ""} className="w-full bg-transparent font-mono text-sm outline-none" />
                </label>
                <label className="border border-gold/40 px-2 py-2">
                  <span className="block text-[11px] text-ink/45">{zh ? "止损" : "Stop"}</span>
                  <input value={slText} onChange={(event) => setSlText(event.target.value)} inputMode="decimal" placeholder={watchPx > 0 ? pxText(watchPx * (intent === "long" ? 0.97 : 1.03)) : ""} className="w-full bg-transparent font-mono text-sm outline-none" />
                </label>
                <p className="col-span-2 text-[11px] text-ink/45">{zh ? "记在这台浏览器。页面开着才会平仓。" : "Saved in this browser. It closes only while this page is open."}</p>
              </div>
            ) : null}
            <div className="grid grid-cols-2 gap-y-1 font-mono text-[11px]">
              <span className="text-ink/45">{zh ? "强平价格" : "Liq. price"}</span>
              <span className="text-right">{liqN > 0 ? pxText(liqN) : "—"}</span>
              <span className="text-ink/45">{zh ? "订单价值" : "Order value"}</span>
              <span className="text-right">{notional > 0 ? notional.toFixed(2) : "—"}</span>
              <span className="text-ink/45">{zh ? "所需保证金" : "Margin"}</span>
              <span className="text-right">{typedMargin > 0 ? typedMargin.toFixed(2) : "—"}</span>
              <span className="text-ink/45">{zh ? "费用" : "Fee"}</span>
              <span className="text-right">0.20% / 0.20%</span>
            </div>
            <p className="text-xs text-ink/45">
              {zh ? "开仓按池子近 10 分钟的价格，和现货贴在一起。" : "An open uses the pool's 10-minute price, next to the spot."}
            </p>
            <button type="button" className={`min-h-11 w-full text-sm ${intent === "short" && fresh && !reduceOnly ? "hl-sell" : "hl-buy"}`} disabled={busy} onClick={submit}>
              {action}
            </button>
            {note ? <p className={`text-xs ${bad ? "text-sell" : "text-ink/70"}`}>{note}</p> : null}
          </div>
        </div>

        <div className="ph-blotter border-t border-gold">
          <div className="flex gap-1 overflow-x-auto px-2 pt-1">
            {(
              [
                ["bal", zh ? "余额" : "Balances"],
                ["pos", zh ? `仓位 (${deal ? 1 : 0})` : `Positions (${deal ? 1 : 0})`],
                ["ord", zh ? `当前委托 (${snap?.mine ? 1 : 0})` : `Orders (${snap?.mine ? 1 : 0})`],
                ["hist", zh ? "历史" : "History"],
              ] as const
            ).map(([id, label]) => (
              <button key={id} type="button" onClick={() => setDock(id)} className={`h-8 shrink-0 px-2 text-xs ${dock === id ? "tab-on" : "text-ink/45"}`}>
                {label}
              </button>
            ))}
          </div>
          <div className="min-h-14 px-2 py-2 text-xs">
            {dock === "bal" ? (
              <p className="font-mono text-ink/70">
                BEM {snap ? bemText(snap.balance) : "—"}
                {snap ? ` · ${zh ? "保险" : "insurance"} ${bemText(snap.insurance)}` : ""}
              </p>
            ) : null}
            {dock === "pos" ? (
              deal ? (
                <div className="border border-gold/30 px-2 py-2">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm">
                        BEM-USD · {chainLabel} <span className={mineLong ? "text-[#1b6b45]" : "text-sell"}>{mineLong ? (zh ? "多" : "Long") : zh ? "空" : "Short"}{sideLev ? ` ${sideLev}×` : ""}</span>
                      </p>
                      <p className="mt-1 font-mono text-[11px] text-ink/50">
                        {bemText(sideMargin)} BEM · {coinSize > 0 ? `${coinSize.toFixed(4)} BEM` : ""} · {pxText(entryN)} → {pxText(watchPx)}
                        {liqN > 0 ? ` · ${zh ? "强平" : "Liq"} ${pxText(liqN)}` : ""}
                        {stopOn && stopOn.tp > 0 ? ` · ${zh ? "止盈" : "TP"} ${pxText(stopOn.tp)}` : ""}
                        {stopOn && stopOn.sl > 0 ? ` · ${zh ? "止损" : "SL"} ${pxText(stopOn.sl)}` : ""}
                      </p>
                    </div>
                    <div className={`shrink-0 text-right font-mono ${pnl >= 0n ? "text-[#1b6b45]" : "text-sell"}`}>
                      <p className="text-base leading-none">
                        {roe >= 0 ? "+" : ""}
                        {roe.toFixed(2)}%
                      </p>
                      <p className="mt-1 text-[11px]">
                        {pnl >= 0n ? "+" : "-"}
                        {bemText(pnl < 0n ? -pnl : pnl)}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="mt-2 h-8 border border-sell px-3 text-sell"
                    disabled={busy}
                    onClick={() => {
                      if (armClose !== deal.id) {
                        setArmClose(deal.id);
                        window.setTimeout(() => setArmClose((cur) => (cur === deal.id ? "" : cur)), 5000);
                        return;
                      }
                      setArmClose("");
                      if (account) clearArm(account, bookKey);
                      setArm(null);
                      run(() => closeInverse(chain, account ?? "", BigInt(deal.id)), zh ? "已按标记平仓。BEM 回到两边的钱包。" : "Closed at the mark. BEM went back to both wallets.");
                    }}
                  >
                    {armClose === deal.id ? (zh ? "再点一次" : "Tap again") : zh ? "平仓" : "Close"}
                  </button>
                  {arm?.hold ? (
                    <button
                      type="button"
                      className="ml-2 mt-2 h-8 border border-gold/50 px-3"
                      onClick={() => {
                        if (!account || !arm) return;
                        const next = { ...arm, hold: false };
                        writeArm(next);
                        setArm(next);
                      }}
                    >
                      {zh ? "再试一次" : "Retry"}
                    </button>
                  ) : null}
                </div>
              ) : (
                <p className="px-1 text-ink/45">{snap?.mine ? (zh ? "还没有成交。挂着的单在「当前委托」。" : "Nothing has filled. The resting order is under Orders.") : zh ? "尚无开放仓位" : "No open position"}</p>
              )
            ) : null}
            {dock === "ord" ? (
              snap?.mine ? (
                <OrderRow zh={zh} chainLabel={chainLabel} quote={snap.mine} busy={busy} onCancel={() => run(() => cancelInverse(chain, account ?? "", BigInt(snap.mine?.id ?? "0")), zh ? "挂单已撤。扣过的 0.20% 不退。" : "Quote cancelled. The 0.20% stays taken.")} />
              ) : (
                <p className="px-1 text-ink/45">{zh ? "没有挂着的单。" : "No resting order."}</p>
              )
            ) : null}
            {dock === "hist" ? (
              hist.length ? (
                <div className="flex flex-col gap-1">
                  {hist.map((row) => (
                    <p key={row.t} className="font-mono text-[11px] text-ink/70">
                      {new Date(row.t).toLocaleString()} · {row.text}
                    </p>
                  ))}
                </div>
              ) : (
                <p className="px-1 text-ink/45">{zh ? "还没有成交记录。" : "No fills yet."}</p>
              )
            ) : null}
            {dock === "pos" && (snap?.risky.length ?? 0) > 0 ? (
              <div className="mt-2 flex flex-col gap-1">
                {snap?.risky
                  .filter((row) => row.long.toLowerCase() !== me && row.short.toLowerCase() !== me)
                  .map((row) => (
                    <button
                      key={row.id}
                      type="button"
                      disabled={busy || !fresh}
                      className="h-8 border border-gold/40 px-2 text-left text-ink/70 disabled:opacity-40"
                      onClick={() => run(() => liquidateInverse(chain, account ?? "", BigInt(row.id)), zh ? "已强平。" : "Liquidated.")}
                    >
                      {zh ? "强平" : "Liquidate"} #{row.id}
                    </button>
                  ))}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
}

function OrderRow({
  zh,
  chainLabel,
  quote,
  busy,
  onCancel,
}: {
  zh: boolean;
  chainLabel: string;
  quote: CoinQuote;
  busy: boolean;
  onCancel: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 border border-gold/30 px-2 py-2">
      <p className="font-mono text-[11px] text-ink/70">
        BEM-USD · {chainLabel} {quote.long ? (zh ? "多" : "Long") : zh ? "空" : "Short"} {quote.lev}× · {bemText(quote.margin)} BEM · {usdText(quote.price)}
      </p>
      <button type="button" disabled={busy} className="h-8 shrink-0 border border-gold/50 px-2 disabled:opacity-40" onClick={onCancel}>
        {zh ? "撤单" : "Cancel"}
      </button>
    </div>
  );
}

function CoinBook({
  zh,
  quotes,
  mark,
  account,
  onPrice,
}: {
  zh: boolean;
  quotes: CoinQuote[];
  mark: number;
  account: string | null;
  onPrice: (px: number) => void;
}) {
  const [tick, setTick] = useState(0);
  const [showFar, setShowFar] = useState(false);
  const drawn = quotes.map((quote) => {
    const px = pxNum(quote.price);
    const margin = bemNum(quote.margin);
    const size = px > 0 ? (margin * quote.lev) / px : 0;
    return { quote, px, margin, size };
  });
  const asks = drawn.filter((row) => !row.quote.long).sort((a, b) => b.px - a.px);
  const bids = drawn.filter((row) => row.quote.long).sort((a, b) => b.px - a.px);
  const near = (px: number) => !(mark > 0) || !(px > 0) || Math.abs(px - mark) / mark <= 0.08;
  const nearAsks = asks.filter((row) => near(row.px));
  const nearBids = bids.filter((row) => near(row.px));
  const far = [...asks, ...bids].filter((row) => !near(row.px));
  const group = (list: typeof drawn) => {
    if (!tick) return list;
    const buckets = new Map<number, (typeof drawn)[number]>();
    for (const row of list) {
      const key = Math.round(row.px / tick) * tick;
      const prev = buckets.get(key);
      if (!prev) buckets.set(key, { ...row, px: key });
      else {
        prev.margin += row.margin;
        prev.size += row.size;
      }
    }
    return [...buckets.values()];
  };
  const askRows = group(showFar ? asks : nearAsks);
  const bidRows = group(showFar ? bids : nearBids);
  const bestAsk = (showFar ? asks : nearAsks).at(-1)?.px ?? 0;
  const bestBid = (showFar ? bids : nearBids).at(0)?.px ?? 0;
  const mid = bestBid > 0 && bestAsk > 0 ? (bestBid + bestAsk) / 2 : mark;
  const showAsks = askRows.slice(-12);
  const showBids = bidRows.slice(0, 12);
  const depthOf = Math.max(...[...showAsks, ...showBids].map((row) => row.margin), 1);
  const line = (row: (typeof showAsks)[number], ask: boolean) => {
    const mine = Boolean(row.quote && account && row.quote.user.toLowerCase() === account.toLowerCase());
    return (
      <button
        key={`${ask ? "a" : "b"}-${row.quote?.id ?? row.px}`}
        type="button"
        onClick={() => row.px > 0 && onPrice(row.px)}
        className={`book-row relative grid w-full grid-cols-3 overflow-hidden px-2 text-left font-mono text-[12px] hover:bg-black/5 ${mine ? "bg-[#17875a]/10" : ""}`}
      >
        {row.margin > 0 ? (
          <span
            className="pointer-events-none absolute inset-y-0 right-0"
            style={{ width: `${Math.max(6, Math.min(100, (row.margin / depthOf) * 100))}%`, background: ask ? "rgba(242,54,69,0.16)" : "rgba(8,153,129,0.16)" }}
          />
        ) : null}
        <span className={`relative ${ask ? "text-sell" : "text-up"} ${row.quote ? "" : "opacity-70"}`}>
          {pxText(row.px)}
          {mine ? <span className="ml-1 text-[10px] text-ink/55">{zh ? "我" : "Me"}</span> : null}
        </span>
        <span className="relative text-right text-ink/80">{row.size > 0 ? row.size.toFixed(4) : "—"}</span>
        <span className="book-total relative text-right text-ink/45">{row.margin > 0 ? row.margin.toFixed(2) : "—"}</span>
      </button>
    );
  };
  const spread = bestAsk > 0 && bestBid > 0 ? ((bestAsk - bestBid) / ((bestAsk + bestBid) / 2)) * 100 : 0;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 px-2 pt-1">
        <div className="grid flex-1 grid-cols-3 text-[10px] text-ink/40">
          <span>{zh ? "价格" : "Price"}</span>
          <span className="text-right">BEM</span>
          <span className="book-total text-right">{zh ? "合计" : "Total"}</span>
        </div>
        <select aria-label={zh ? "价格档" : "Tick"} value={String(tick)} onChange={(event) => setTick(Number(event.target.value))} className="h-6 border border-gold/30 bg-transparent px-1 font-mono text-[10px] text-ink/55 outline-none">
          <option value="0">{zh ? "逐笔" : "Tick"}</option>
          <option value="0.0001">0.0001</option>
          <option value="0.001">0.001</option>
          <option value="0.01">0.01</option>
        </select>
      </div>
      <div className="book-fill">
        {showAsks.map((row) => line(row, true))}
        <button type="button" className="book-row flex w-full items-center justify-between border-y border-gold/30 px-2 font-mono text-sm" onClick={() => mid > 0 && onPrice(mid)}>
          <span className={spread > 0.05 ? "text-sell" : "text-up"}>{pxText(mid)}</span>
          <span className="text-[11px] text-ink/40">{spread > 0 ? `${spread.toFixed(3)}%` : zh ? "现价" : "Price"}</span>
        </button>
        {showAsks.length === 0 && showBids.length === 0 ? (
          <p className="px-2 py-2 text-center text-[11px] text-ink/45">{zh ? "这个价没有挂单" : "No orders at this price"}</p>
        ) : null}
        {showBids.map((row) => line(row, false))}
        {far.length > 0 ? (
          <button type="button" className="px-2 py-1 text-left text-[11px] text-ink/45" onClick={() => setShowFar((on) => !on)}>
            {showFar ? (zh ? "收起远离现价的挂单" : "Hide orders away from the price") : zh ? `还有 ${far.length} 笔挂单离现价较远` : `${far.length} orders sit away from this price`}
          </button>
        ) : null}
      </div>
    </div>
  );
}
