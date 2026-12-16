import { useEffect, useState } from "react";
import { parseUnits } from "viem";
import { connectBsc } from "@/lib/bsc";
import { connectXLayer } from "@/lib/xlayer";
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
  type InverseSnap,
} from "@/lib/bem-inverse";

const LEVS = [1, 2, 5, 10, 20];

function failText(err: unknown, zh: boolean): string {
  const code = err instanceof Error ? err.message : "";
  if (code === "amount") return zh ? "保证金要在 1 到 5000 BEM，杠杆 1 到 20。" : "Margin is 1 to 5000 BEM. Leverage is 1 to 20.";
  if (code === "price") return zh ? "价格要大于 0，而且不能超过合约上限。" : "The price has to be above zero, and inside the contract cap.";
  if (code === "nowallet") return zh ? "先连接钱包。" : "Connect a wallet first.";
  if (code === "revert") return zh ? "链上没有成交。看标记是否超过 30 分钟，价格是否在 1% 以内，以及是不是自己的单。" : "The chain did not fill it. Check the 30-minute mark, the 1% band, and that it is not your own order.";
  if (code === "pending") return zh ? "还在确认。不要重复提交。" : "Still confirming. Do not send it again.";
  if (code === "book") return zh ? "链上这份不是币本位账本。" : "This contract is not the coin book.";
  if (/rejected|denied|cancel/i.test(code)) return zh ? "已取消。" : "Cancelled.";
  return zh ? "没有完成。请等待钱包弹出再确认。" : "It did not finish. Wait for the wallet, then confirm.";
}

function age(at: number, now: number, zh: boolean): string {
  if (at <= 0) return zh ? "还没有标记" : "No mark yet";
  const sec = Math.max(0, now - at);
  if (sec < 60) return zh ? `${sec} 秒前` : `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return zh ? `${min} 分钟前` : `${min}m ago`;
  return zh ? "已超过 30 分钟" : "Older than 30 minutes";
}

export function BemCoinDesk({
  zh,
  chain,
  account,
  onUsdt,
  onChain,
}: {
  zh: boolean;
  chain: CoinChain;
  account: string | null;
  onUsdt: () => void;
  onChain: (next: CoinChain) => void;
}) {
  const [snap, setSnap] = useState<InverseSnap | null>(null);
  const [miss, setMiss] = useState(false);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [bad, setBad] = useState(false);
  const [side, setSide] = useState<"long" | "short">("long");
  const [margin, setMargin] = useState("");
  const [price, setPrice] = useState("");
  const [lev, setLev] = useState(5);
  const [markText, setMarkText] = useState("");
  const [takeMargin, setTakeMargin] = useState("");
  const [takeLev, setTakeLev] = useState(5);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    let dead = false;
    const pull = () => {
      readInverse(chain, account)
        .then((row) => {
          if (dead) return;
          setSnap(row);
          setMiss(false);
        })
        .catch(() => {
          if (!dead) setMiss(true);
        });
    };
    pull();
    const id = window.setInterval(pull, 12_000);
    return () => {
      dead = true;
      window.clearInterval(id);
    };
  }, [chain, account, busy]);

  const run = (work: () => Promise<void>, done: string) => {
    if (busy) return;
    setBusy(true);
    setBad(false);
    setNote(zh ? "请等待钱包弹出再确认。" : "Wait for the wallet, then confirm.");
    void (async () => {
      try {
        await work();
        setNote(done);
        setBad(false);
      } catch (err) {
        setNote(failText(err, zh));
        setBad(true);
      } finally {
        setBusy(false);
      }
    })();
  };

  const connect = () => {
    const go = chain === "xlayer" ? connectXLayer() : connectBsc();
    void go.catch(() => setNote(zh ? "没有连上钱包。" : "The wallet did not connect."));
  };

  const book = inverseAddress(chain);
  const safe = inverseSafe(chain);
  const isSafe = Boolean(account && account.toLowerCase() === safe.toLowerCase());
  const fresh = Boolean(snap && snap.mark > 0n && now >= snap.markedAt && now - snap.markedAt <= 30 * 60);
  const mine = account?.toLowerCase() ?? "";
  const myQuote = snap?.quotes.find((row) => row.user.toLowerCase() === mine);

  const qty = (text: string) => {
    try {
      return parseUnits(text.trim() || "0", 8);
    } catch {
      return 0n;
    }
  };
  const px = (text: string) => {
    try {
      return parseUnits(text.trim() || "0", 18);
    } catch {
      return 0n;
    }
  };

  return (
    <section className="coin-book overflow-hidden border border-gold bg-card text-ink">
      <div className="flex flex-wrap items-start justify-between gap-3 px-3 py-3 sm:px-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="coin-chip rounded px-1.5 py-0.5 text-[10px] tracking-[0.16em]">{zh ? "币本位" : "COIN"}</span>
            <h2 className="font-display text-2xl italic tracking-tight sm:text-3xl">BEM-USD</h2>
          </div>
          <p className="mt-1 max-w-xl text-xs leading-5 text-ink/70">
            {zh
              ? "保证金和盈亏都是 BEM。手续费是保证金的 0.20%，进这条链的多签。杠杆最高 20。合约只从正在签名的钱包划走保证金，保险金没有提取入口。"
              : "Margin and PnL are both BEM. The fee is 0.20% of margin and goes to this chain's multisig. Leverage stops at 20. The contract pulls only the signing wallet. Insurance cannot be withdrawn."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {(["bsc", "xlayer"] as const).map((id) => (
            <button key={id} type="button" className={`min-h-9 px-2 text-xs ${chain === id ? "coin-on" : "text-ink/70"}`} onClick={() => onChain(id)}>
              {id === "xlayer" ? "X Layer" : "BSC"}
            </button>
          ))}
          <button type="button" className="min-h-9 px-2 text-xs text-ink/70" onClick={onUsdt}>
            {zh ? "回到 USDT 本位" : "Back to USDT margin"}
          </button>
        </div>
      </div>

      <div className="grid gap-3 px-3 pb-3 sm:px-4 sm:pb-4">
        <div className="coin-line border-t pt-3">
          <p className="font-mono text-2xl tracking-tight">{snap && snap.mark > 0n ? usdText(snap.mark) : "—"}</p>
          <p className="mt-1 text-xs text-ink/60">
            {age(snap?.markedAt ?? 0, now, zh)}
            {fresh ? (zh ? " · 可开仓" : " · opens allowed") : snap && snap.mark > 0n ? (zh ? " · 先更新标记才能新开" : " · refresh the mark before a new open") : ""}
            {snap ? ` · ${zh ? "保险" : "insurance"} ${bemText(snap.insurance)} BEM` : ""}
          </p>
          <p className="mt-1 break-all font-mono text-[11px] text-ink/55">{book}</p>
          {miss && !snap ? <p className="mt-1 text-xs text-sell">{zh ? "链上没读到。不写成 0。" : "The chain did not answer. This is not shown as zero."}</p> : null}
        </div>

        {!account ? (
          <button type="button" className="min-h-11 border border-gold/50 text-sm" onClick={connect}>
            {zh ? "连接钱包" : "Connect"}
          </button>
        ) : (
          <p className="text-xs text-ink/60">
            {zh ? "可用" : "Available"} {snap ? bemText(snap.balance) : "—"} BEM
          </p>
        )}

        {snap ? (
          <div className="coin-line grid gap-2 border p-3">
            <p className="text-[11px] tracking-[0.14em] text-ink/55">{zh ? "标记" : "Mark"}</p>
            <p className="text-xs leading-5 text-ink/65">
              {snap.mark === 0n
                ? zh
                  ? "第一次记价只有这条链的多签能写。"
                  : "Only this chain's multisig can post the first mark."
                : zh
                  ? "之后任何人都能记。每次最多动 0.50%，并且至少隔 30 秒。"
                  : "After that, anyone can post. Each move is at most 0.50%, and at least 30 seconds apart."}
            </p>
            <label className="text-xs text-ink/55">
              {zh ? "价格，1 BEM 等于多少美元" : "Price, dollars for 1 BEM"}
              <input value={markText} inputMode="decimal" className="coin-line mt-1 min-h-11 w-full border bg-transparent px-2 text-sm text-ink" onChange={(event) => setMarkText(event.target.value)} />
            </label>
            <button
              type="button"
              disabled={busy || (snap.mark === 0n && !isSafe)}
              className="min-h-11 bg-ink text-sm text-paper disabled:opacity-40"
              onClick={() => run(() => pushInverse(chain, px(markText)).then(() => setMarkText("")), zh ? "标记已记下。" : "Mark posted.")}
            >
              {zh ? "记标记" : "Post mark"}
            </button>
          </div>
        ) : null}

        <div className="coin-line grid gap-2 border p-3">
          <p className="text-[11px] tracking-[0.14em] text-ink/55">{zh ? "挂一张" : "Rest a quote"}</p>
          <div className="flex gap-1">
            <button type="button" className={`min-h-9 flex-1 text-sm ${side === "long" ? "coin-on" : "text-ink/70"}`} onClick={() => setSide("long")}>
              {zh ? "多" : "Long"}
            </button>
            <button type="button" className={`min-h-9 flex-1 text-sm ${side === "short" ? "coin-on" : "text-ink/70"}`} onClick={() => setSide("short")}>
              {zh ? "空" : "Short"}
            </button>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="text-xs text-ink/55">
              {zh ? "保证金 BEM" : "Margin BEM"}
              <input value={margin} inputMode="decimal" className="coin-line mt-1 min-h-11 w-full border bg-transparent px-2 text-sm text-ink" onChange={(event) => setMargin(event.target.value)} />
            </label>
            <label className="text-xs text-ink/55">
              {zh ? "价格" : "Price"}
              <input value={price} inputMode="decimal" className="coin-line mt-1 min-h-11 w-full border bg-transparent px-2 text-sm text-ink" onChange={(event) => setPrice(event.target.value)} />
            </label>
          </div>
          <div className="flex flex-wrap gap-1">
            {LEVS.map((item) => (
              <button key={item} type="button" className={`min-h-9 px-2 text-xs ${lev === item ? "coin-on" : "text-ink/70"}`} onClick={() => setLev(item)}>
                {item}×
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={busy || !fresh}
            className="min-h-11 bg-ink text-sm text-paper disabled:opacity-40"
            onClick={() =>
              run(
                () => openInverse(chain, side === "long", qty(margin), lev, px(price)).then(() => {
                  setMargin("");
                  setPrice("");
                }),
                zh ? "已挂出。" : "Quoted.",
              )
            }
          >
            {fresh ? (zh ? "挂出" : "Quote") : zh ? "标记不可用" : "Mark is not fresh"}
          </button>
          {myQuote ? (
            <button type="button" disabled={busy} className="min-h-11 border border-ink text-sm" onClick={() => run(() => cancelInverse(chain, myQuote.id), zh ? "已撤单。" : "Cancelled.")}>
              {zh ? "撤我的挂单" : "Cancel my quote"} · {bemText(myQuote.margin)} BEM
            </button>
          ) : null}
        </div>

        <div className="coin-line border p-3">
          <p className="text-[11px] tracking-[0.14em] text-ink/55">{zh ? "别人的挂单" : "Resting quotes"}</p>
          {snap && snap.quotes.length === 0 ? <p className="mt-2 text-xs text-ink/55">{zh ? "现在没有挂单。" : "Nothing is resting."}</p> : null}
          <ul className="mt-2">
            {snap?.quotes.map((row) => {
              const own = row.user.toLowerCase() === mine;
              return (
                <li key={String(row.id)} className="border-t border-gold/20 py-2 text-xs first:border-t-0">
                  <p>
                    #{row.id.toString()} · {row.long ? (zh ? "多" : "Long") : zh ? "空" : "Short"} · {row.lev}× · {bemText(row.margin)} BEM · {usdText(row.price)}
                  </p>
                  {own ? <p className="mt-1 text-ink/55">{zh ? "这是你的单。" : "This is yours."}</p> : null}
                  {!own ? (
                    <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_auto_auto]">
                      <input value={takeMargin} inputMode="decimal" placeholder={zh ? "吃单保证金" : "Take margin"} className="coin-line min-h-11 border bg-transparent px-2 text-sm text-ink" onChange={(event) => setTakeMargin(event.target.value)} />
                      <div className="flex gap-1">
                        {LEVS.map((item) => (
                          <button key={item} type="button" className={`min-h-11 px-2 text-xs ${takeLev === item ? "coin-on" : "text-ink/60"}`} onClick={() => setTakeLev(item)}>
                            {item}×
                          </button>
                        ))}
                      </div>
                      <button type="button" disabled={busy || !fresh} className="min-h-11 bg-ink px-3 text-sm text-paper disabled:opacity-40" onClick={() => run(() => takeInverse(chain, row.id, qty(takeMargin), takeLev), zh ? "已成交。" : "Filled.")}>
                        {zh ? "吃" : "Take"}
                      </button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>

        <div className="coin-line border p-3">
          <p className="text-[11px] tracking-[0.14em] text-ink/55">{zh ? "持仓" : "Positions"}</p>
          {snap && snap.deals.length === 0 ? <p className="mt-2 text-xs text-ink/55">{zh ? "没有未平的仓。" : "No open position."}</p> : null}
          <ul className="mt-2">
            {snap?.deals.map((row) => {
              const own = row.long.toLowerCase() === mine || row.short.toLowerCase() === mine;
              const hot = row.longBad || row.shortBad;
              return (
                <li key={String(row.id)} className="border-t border-gold/20 py-2 text-xs first:border-t-0">
                  <p>
                    #{row.id.toString()} · {zh ? "多" : "Long"} {bemText(row.marginL)} / {row.levL}× · {zh ? "空" : "Short"} {bemText(row.marginS)} / {row.levS}×
                  </p>
                  <p className="mt-1 text-ink/60">
                    {zh ? "开仓价" : "Entry"} {usdText(row.entry)}
                    {row.unit > 0n ? ` · ${zh ? "名义" : "unit"} ${bemText(row.unit)}` : ""}
                  </p>
                  <p className="mt-1 text-ink/60">
                    {zh ? "多" : "Long"} {row.longScore < 0n ? "−" : row.longScore > 0n ? "+" : ""}
                    {bemText(row.longScore < 0n ? -row.longScore : row.longScore)}
                    {" · "}
                    {zh ? "空" : "Short"} {row.shortScore < 0n ? "−" : row.shortScore > 0n ? "+" : ""}
                    {bemText(row.shortScore < 0n ? -row.shortScore : row.shortScore)}
                  </p>
                  {own ? (
                    <button type="button" disabled={busy} className="mt-2 min-h-9 border border-ink px-2" onClick={() => run(() => closeInverse(chain, row.id), zh ? "已平仓。" : "Closed.")}>
                      {zh ? "平仓" : "Close"}
                    </button>
                  ) : null}
                  {!own && hot ? (
                    <button type="button" disabled={busy || !fresh} className="mt-2 min-h-9 border border-sell px-2 text-sell disabled:opacity-40" onClick={() => run(() => liquidateInverse(chain, row.id), zh ? "已强平。" : "Liquidated.")}>
                      {fresh ? (zh ? "强平" : "Liquidate") : zh ? "标记超过 30 分钟" : "Mark is older than 30 minutes"}
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>

        <p className="text-[11px] leading-5 text-ink/50">
          {zh
            ? "涨则多头赚 BEM，跌则空头赚。盈亏按两边名义的较小者结算，并且不会超过双方保证金。强平时亏损达到该侧保证金一半，剩余一半给调用的人，一半留在合约里。一个人同时只能有一张挂单和一笔仓。"
            : "A long earns BEM when the mark rises. Settlement uses the smaller notional and cannot exceed either margin. Liquidation starts at half of that side's margin. Half of what is left goes to the caller. Half stays in the contract. One live quote and one live position per address."}
        </p>
        {note ? <p className={`text-xs ${bad ? "text-sell" : "text-ink/70"}`}>{note}</p> : null}
      </div>
    </section>
  );
}
