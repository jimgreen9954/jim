import { useEffect, useRef, useState, type ReactNode } from "react";
import { ALPHA_CLAIM_COST, ALPHA_CLAIM_HOURS, ALPHA_CLAIM_MIN, ALPHA_VOLUME_CAP, sumPoints } from "@/lib/alpha";
import { readAlpha, refreshHold, type AlphaRead } from "@/lib/alpha-read";
import { useExchange } from "@/lib/exchange-store";
import { currentAccount, onAccount } from "@/lib/wallet";

function n(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const text = value.toFixed(1);
  return text.endsWith(".0") ? text.slice(0, -2) : text;
}

function money(value: number): string {
  if (!(value > 0)) return "$0";
  if (value >= 100) return `$${value.toFixed(0)}`;
  if (value >= 1) return `$${value.toFixed(2)}`;
  return `$${value.toFixed(4)}`;
}

function Fold({
  title,
  open,
  onToggle,
  children,
}: {
  title: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div className="border-t border-gold/50">
      <button type="button" className="flex min-h-11 w-full items-center justify-between gap-3 text-left text-sm" onClick={onToggle} aria-expanded={open}>
        <span>{title}</span>
        <span className="font-mono text-xs text-ink/45">{open ? "–" : "+"}</span>
      </button>
      {open ? <div className="pb-4">{children}</div> : null}
    </div>
  );
}

export function AlphaDesk() {
  const zh = useExchange((s) => s.lang) === "zh";
  const [account, setAccount] = useState<string | null>(currentAccount());
  const [row, setRow] = useState<AlphaRead | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [fold, setFold] = useState<"days" | "note" | "rules" | null>(null);
  const rowRef = useRef<AlphaRead | null>(null);
  useEffect(() => onAccount(setAccount), []);
  useEffect(() => {
    setRow(null);
    rowRef.current = null;
    setErr("");
    setFold(null);
  }, [account]);
  useEffect(() => {
    if (!account) return;
    const id = window.setInterval(() => {
      const prev = rowRef.current;
      if (!prev) return;
      void refreshHold(account, prev)
        .then((next) => {
          rowRef.current = next;
          setRow(next);
        })
        .catch(() => {});
    }, 8_000);
    return () => window.clearInterval(id);
  }, [account]);
  const total = row ? sumPoints(row.days) : 0;
  const run = () => {
    if (!account || busy) return;
    setBusy(true);
    setErr("");
    void readAlpha(account)
      .then((next) => {
        rowRef.current = next;
        setRow(next);
      })
      .catch(() => setErr(zh ? "链上没核对上。再点一次。" : "The chain did not answer. Tap again."))
      .finally(() => setBusy(false));
  };
  const clock = row ? new Date(row.checkedAt).toLocaleTimeString("en-GB", { hour12: false }) : "";
  const who = account ? `${account.slice(0, 6)}…${account.slice(-4)}` : "";
  const toggle = (key: "days" | "note" | "rules") => setFold((cur) => (cur === key ? null : key));
  return (
    <section className="mx-auto w-full max-w-3xl shadow-plate">
      <div className="border border-gold bg-card px-4 py-5 text-ink sm:px-6">
        <p className="font-mono text-xs tracking-widest text-ink/45">TAPE ALPHA</p>
        <div className="mt-5 flex items-end justify-between gap-4">
          <p className="font-mono text-5xl leading-none tracking-tight">{row ? n(total) : "—"}</p>
          <p className="pb-1 text-right text-xs text-ink/50">
            {row ? (
              <>
                {who}
                <br />
                {clock}
              </>
            ) : account ? (
              zh ? "点下面核对这个钱包" : "Verify this wallet"
            ) : (
              zh ? "先登录" : "Log in first"
            )}
          </p>
        </div>
        <button type="button" className="mt-6 h-11 w-full border border-gold bg-foil text-sm transition-colors duration-200 disabled:opacity-40" disabled={!account || busy} onClick={run}>
          {busy ? (zh ? "正在核对链上资产" : "Checking the chain") : zh ? "验证资产" : "Verify assets"}
        </button>
        {err ? <p className="mt-2 text-xs text-sell">{err}</p> : null}
        {row ? (
          <div className="mt-5 grid grid-cols-2 gap-px border border-gold/60 bg-gold/50">
            <div className="bg-card px-3 py-3">
              <p className="text-xs text-ink/45">TAPE</p>
              <p className="mt-1 font-mono text-sm">{row.tapeBal.toLocaleString("en-US", { maximumFractionDigits: 4 })}</p>
              <p className="text-xs text-ink/50">{money(row.tapeUsd)}</p>
            </div>
            <div className="bg-card px-3 py-3">
              <p className="text-xs text-ink/45">BEM</p>
              <p className="mt-1 font-mono text-sm">{row.bemBal.toLocaleString("en-US", { maximumFractionDigits: 4 })}</p>
              <p className="text-xs text-ink/50">{money(row.bemUsd)}</p>
            </div>
          </div>
        ) : null}
        {row ? (
          <p className="mt-4 text-sm text-ink/80">
            {total >= ALPHA_CLAIM_MIN
              ? zh
                ? `够 ${ALPHA_CLAIM_MIN} 分`
                : `At least ${ALPHA_CLAIM_MIN}`
              : zh
                ? `还差 ${n(ALPHA_CLAIM_MIN - total)} 分`
                : `${n(ALPHA_CLAIM_MIN - total)} short`}
          </p>
        ) : null}
        <div className="mt-4">
          {row ? (
            <Fold title={zh ? "十四天" : "Fourteen days"} open={fold === "days"} onToggle={() => toggle("days")}>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-ink/45">
                    <tr>
                      <th className="py-1 pr-3 font-normal">{zh ? "日期" : "Day"}</th>
                      <th className="py-1 pr-3 font-normal">{zh ? "持仓" : "Hold"}</th>
                      <th className="py-1 pr-3 font-normal">{zh ? "买入" : "Buys"}</th>
                      <th className="py-1 pr-3 font-normal">{zh ? "生态" : "Extra"}</th>
                      <th className="py-1 font-normal">{zh ? "合计" : "Total"}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {row.days.map((day) => (
                      <tr key={day.day} className="border-t border-gold/30">
                        <td className="py-1.5 pr-3 font-mono">{day.day.slice(5)}</td>
                        <td className="py-1.5 pr-3 font-mono">{n(day.holdPts)}</td>
                        <td className="py-1.5 pr-3 font-mono">
                          {n(day.volPts)}
                          {day.trades > 80 ? (zh ? " 降权" : " cut") : ""}
                        </td>
                        <td className="py-1.5 pr-3 font-mono">{n(day.extra)}</td>
                        <td className="py-1.5 font-mono">{n(day.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Fold>
          ) : null}
          {row ? (
            <Fold title={zh ? "这次怎么算的" : "How this was counted"} open={fold === "note"} onToggle={() => toggle("note")}>
              <p className="text-xs leading-5 text-ink/70">{row.note}</p>
            </Fold>
          ) : null}
          <Fold title={zh ? "规则" : "Rules"} open={fold === "rules"} onToggle={() => toggle("rules")}>
            <div className="grid gap-3 text-xs leading-5 text-ink/70">
              <p>{zh ? "14 天滚动。每天是持仓分、买入分、生态加分相加。满 14 天的那一天会掉。快照时间是 UTC 23:59:59。这页用的是现在的余额，不是每天收盘的快照。" : "A 14-day roll. Each day adds holding, buys, and extras. A day drops off after 14 days. The snapshot is UTC 23:59:59. This page uses the balance now, not a close."}</p>
              <p>{zh ? "持仓不到 5 美元是 0，5 是 1，20 是 2，100 是 3，500 是 4。连续拿满 2 小时才计持仓分。持仓分是 0 的那天，买入分也是 0。生态加分照加。" : "Holdings under $5 score 0, $5 is 1, $20 is 2, $100 is 3, $500 is 4. Coins must sit for 2 hours. A day with no holding points also has no buy points. Extras still count."}</p>
              <p>
                {zh
                  ? `买入只算 TAPE 和 BEM 现货。0.5 美元起 1 分，金额翻倍加 1 分。TAPE ×1.5，BEM ×1，TAPE/BEM 对再 ×1.2。一天买入分最多 ${ALPHA_VOLUME_CAP}。当天买入超过 80 笔，买入分打五折。30 分钟里，卖出超过买入一半的那一段不计。`
                  : `Buys count TAPE and BEM spot only. $0.5 is 1, and each doubling adds 1. TAPE ×1.5, BEM ×1, the TAPE/BEM pair ×1.2 more. Buy points stop at ${ALPHA_VOLUME_CAP}. More than 80 buys in a day halves them. Inside 30 minutes, the part hedged past half is dropped.`}
              </p>
              <p>{zh ? "算力或已开工电路每天 +0.5。Punk 铜级 +0.5，银级 +1，金级及以上 +1.5。红包任务 +3，一天一次。" : "Hashrate or a started circuit is +0.5 a day. Punk copper +0.5, silver +1, gold and above +1.5. A task is +3, once a day."}</p>
              <p>
                {zh
                  ? `兑换门槛 ${ALPHA_CLAIM_MIN} 分，每次花 ${ALPHA_CLAIM_COST} 分，要在 ${ALPHA_CLAIM_HOURS} 小时内确认，过期不退分。奖池还没充入，这页不扣分，也不打币。验证之后，余额和新的买入会接着刷新。再点「验证资产」会整段重算。`
                  : `Redeem needs ${ALPHA_CLAIM_MIN}, spends ${ALPHA_CLAIM_COST}, and must confirm within ${ALPHA_CLAIM_HOURS} hours. A missed confirm does not return the points. The pool is empty, so this page does not spend points or send coins. After a verify, balances and new buys keep updating. Verify again to recount the whole window.`}
              </p>
              <p>{zh ? "连续 14 天每天 9.5，合计 133。从第 15 天起若只剩持仓 2 分，每天掉 7.5，到第 28 天剩 28。" : "Fourteen days at 9.5 is 133. From day 15, if only 2 holding points remain, the total falls 7.5 a day and is 28 on day 28."}</p>
            </div>
          </Fold>
        </div>
      </div>
    </section>
  );
}
