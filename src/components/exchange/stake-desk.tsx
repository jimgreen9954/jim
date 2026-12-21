import { useEffect, useState } from "react";
import { useExchange } from "@/lib/exchange-store";
import {
  circuitLockReady,
  claimFreshCircuit,
  claimFreshTape,
  deployCircuitLock,
  LOCK_TERMS,
  lockFreshCircuit,
  lockWafer,
  readCircuitLocks,
  readLocks,
  releaseLock,
  TAPE_LOCK,
  type CircuitSeat,
  type LockSeat,
} from "@/lib/tape-lock";
import { FEE_TO, units, pretty, XLAYER_SAFE } from "@/lib/bsc";
import { tapeText, readTapeMine, type TapeSeat } from "@/lib/tape-mine";
import {
  readTapePool,
  removeTapePool,
  showQuote,
  TAPE_POOL,
  TAPE_TERMS,
  type TapePosition,
} from "@/lib/tape-pool";
import {
  addOpenLp,
  addOpenOkb,
  matchBem,
  OKB_GAS,
  openLpDays,
  OPEN_LP_TERMS,
  openPlain,
  openText,
  openUnits,
  readOpenLp,
  removeOpenLp,
  type OpenLpPosition,
  type OpenSide,
} from "@/lib/tape-open-lp";
import { OPEN_POOL } from "@/lib/tape-open-swap";
import { connectXLayer, transistorHeld, XLAYER } from "@/lib/xlayer";
import { currentAccount, onAccount } from "@/lib/wallet";
import {
  asTerm,
  claimTermBem,
  claimTermTape,
  fundTermBem,
  fundTermTape,
  readTerm,
  stakeTermBem,
  stakeTermTape,
  unstakeTermBem,
  unstakeTermTape,
  withdrawTermBem,
  withdrawTermTape,
  type TermState,
} from "@/lib/tape-term";
import { formatUnits } from "viem";

const BEM_TERMS = [
  { id: 0, zh: "三个月", en: "3 mo" },
  { id: 1, zh: "六个月", en: "6 mo" },
  { id: 2, zh: "九个月", en: "9 mo" },
  { id: 3, zh: "一年", en: "1 yr" },
  { id: 4, zh: "两年", en: "2 yr" },
  { id: 5, zh: "三年", en: "3 yr" },
] as const;

function sgt(ts: number): string {
  if (!Number.isFinite(ts) || ts < 1_000_000_000 || ts > 10_000_000_000) return "—";
  try {
    return new Date(ts * 1000).toLocaleString("zh-CN", {
      timeZone: "Asia/Singapore",
      hour12: false,
    });
  } catch {
    return "—";
  }
}

function amt(value: bigint): string {
  const n = Number(tapeText(value));
  return Number.isFinite(n)
    ? n.toLocaleString("en-US", { maximumFractionDigits: n >= 100 ? 2 : 4 })
    : tapeText(value);
}

export function StakeDesk() {
  const lang = useExchange((s) => s.lang);
  const zh = lang === "zh";
  const [account, setAccount] = useState<string | null>(currentAccount());
  const [kind, setKind] = useState<0 | 1>(0);
  const [waferAmt, setWaferAmt] = useState("");
  const [waferTerm, setWaferTerm] = useState(0);
  const [nand, setNand] = useState(0n);
  const [latch, setLatch] = useState(0n);
  const [owned, setOwned] = useState<TapeSeat[]>([]);
  const [weight, setWeight] = useState(0n);
  const [seats, setSeats] = useState<LockSeat[]>([]);
  const [fresh, setFresh] = useState<CircuitSeat[]>([]);
  const [circuitId, setCircuitId] = useState("");
  const [circuitTerm, setCircuitTerm] = useState(0);
  const [ackCircuit, setAckCircuit] = useState(false);
  const [lp, setLp] = useState<TapePosition[]>([]);
  const [openSide, setOpenSide] = useState<OpenSide>({ tape: 0n, quote: 0n, shares: 0n });
  const [openOkb, setOpenOkb] = useState<OpenSide>({ tape: 0n, quote: 0n, shares: 0n });
  const [openRows, setOpenRows] = useState<OpenLpPosition[]>([]);
  const [feeRows, setFeeRows] = useState<OpenLpPosition[]>([]);
  const [openTapeBal, setOpenTapeBal] = useState(0n);
  const [openBemBal, setOpenBemBal] = useState(0n);
  const [openOkbBal, setOpenOkbBal] = useState(0n);
  const [openTapeAmt, setOpenTapeAmt] = useState("");
  const [openBemAmt, setOpenBemAmt] = useState("");
  const [openTerm, setOpenTerm] = useState(0);
  const [ackOpen, setAckOpen] = useState(false);
  const [ratioNote, setRatioNote] = useState<string | null>(null);
  const [okbTapeAmt, setOkbTapeAmt] = useState("");
  const [okbAmt, setOkbAmt] = useState("");
  const [okbTerm, setOkbTerm] = useState(0);
  const [ackOkb, setAckOkb] = useState(false);
  const [okbNote, setOkbNote] = useState<string | null>(null);
  const [reserves, setReserves] = useState({
    usdtTape: 0n,
    usdtQuote: 0n,
    usdtShares: 0n,
    bemTape: 0n,
    bemQuote: 0n,
    bemShares: 0n,
  });
  const [note, setNote] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ackWafer, setAckWafer] = useState(false);
  const [tapeAmt, setTapeAmt] = useState("");
  const [tapeTerm, setTapeTerm] = useState(0);
  const [ackTape, setAckTape] = useState(false);
  const [bemAmt, setBemAmt] = useState("");
  const [bemTerm, setBemTerm] = useState(0);
  const [ackBem, setAckBem] = useState(false);
  const [fundTape, setFundTape] = useState("");
  const [fundBem, setFundBem] = useState("");
  const [bemBook, setBemBook] = useState<TermState | null>(null);
  const [rev, setRev] = useState(0);

  useEffect(() => onAccount(setAccount), []);

  useEffect(() => {
    let dead = false;
    const pull = () => {
      readLocks(account)
        .then((row) => {
          if (!dead) {
            setWeight(row.weight);
            setSeats(row.seats);
          }
        })
        .catch(() => undefined);
      readCircuitLocks(account)
        .then((row) => {
          if (!dead) setFresh(row);
        })
        .catch(() => undefined);
      readTapePool(account)
        .then((row) => {
          if (dead) return;
          setLp(row.positions);
          setReserves({
            usdtTape: row.usdt.tape,
            usdtQuote: row.usdt.quote,
            usdtShares: row.usdt.shares,
            bemTape: row.bem.tape,
            bemQuote: row.bem.quote,
            bemShares: row.bem.shares,
          });
        })
        .catch(() => undefined);
      readOpenLp(account)
        .then((row) => {
          if (dead) return;
          setOpenSide(row.bem);
          setOpenOkb(row.okb);
          setOpenRows(row.positions);
          setOpenTapeBal(row.tapeBal);
          setOpenBemBal(row.bemBal);
          setOpenOkbBal(row.okbBal);
        })
        .catch(() => undefined);
      readOpenLp(FEE_TO)
        .then((row) => {
          if (!dead) setFeeRows(row.positions);
        })
        .catch(() => undefined);
      readTapeMine(account)
        .then((row) => {
          if (!dead) setOwned(row.seats.filter((seat) => seat.held));
        })
        .catch(() => undefined);
      readTerm(account)
        .then((row) => {
          if (!dead) setBemBook(row);
        })
        .catch(() => undefined);
      if (account)
        transistorHeld(account)
          .then((row) => {
            if (!dead) {
              setNand(row.nand);
              setLatch(row.latch);
            }
          })
          .catch(() => undefined);
    };
    pull();
    const id = window.setInterval(pull, 60000);
    return () => {
      dead = true;
      window.clearInterval(id);
    };
  }, [account, rev]);

  const say = (text: string, failed = false) => {
    setBad(failed);
    setNote(text);
  };
  const fail = (error: unknown) => {
    const message = error instanceof Error ? error.message : "";
    say(
      /rejected|denied/i.test(message)
        ? zh
          ? "你取消了。"
          : "You cancelled."
        : zh
          ? "没有完成。资产还在原处。"
          : "It did not finish. The assets stayed put.",
      true,
    );
  };
  const slice = (shares: bigint, total: bigint, reserve: bigint) =>
    typeof shares === "bigint" && total > 0n ? (shares * reserve) / total : 0n;
  const nextUnlock = [
    ...lp.map((row) => row.unlock),
    ...openRows.map((row) => row.unlock),
    ...seats.map((row) => row.unlock),
  ]
    .filter((ts) => ts * 1000 > Date.now())
    .sort((a, b) => a - b)[0];
  const now = Math.floor(Date.now() / 1000);
  const waferUntil = sgt(now + (LOCK_TERMS[waferTerm]?.sec ?? 0));
  const circuitUntil = sgt(now + (LOCK_TERMS[circuitTerm]?.sec ?? 0));
  const ready = circuitLockReady();
  const feeHere = account?.toLowerCase() === FEE_TO.toLowerCase();
  const bemList = [
    ...openRows.filter((row) => row.quote === 0).map((row) => ({ ...row, fee: false })),
    ...(feeHere ? [] : feeRows.filter((row) => row.quote === 0).map((row) => ({ ...row, fee: true }))),
  ];
  const okbList = [
    ...openRows.filter((row) => row.quote === 1).map((row) => ({ ...row, fee: false })),
    ...(feeHere ? [] : feeRows.filter((row) => row.quote === 1).map((row) => ({ ...row, fee: true }))),
  ];

  return (
    <section className="flex flex-col gap-4">
      <div>
        <p className="text-xs tracking-widest text-gold">X Layer · TAPELIQUID</p>
        <h2 className="font-display text-3xl italic">{zh ? "质押" : "Stake"}</h2>
      </div>
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 border border-gold/50 bg-card px-3 py-2 text-xs text-ink/70">
        <span>
          {zh ? "下一笔解锁" : "Next unlock"}{" "}
          <span className="font-mono text-ink">{nextUnlock ? sgt(nextUnlock) : zh ? "没有未到期的仓" : "Nothing is still locked"}</span>
        </span>
        <span className="text-ink/30">/</span>
        <span>
          NAND <span className="font-mono text-ink">{nand.toLocaleString("en-US")}</span>
        </span>
        <span>
          LATCH <span className="font-mono text-ink">{latch.toLocaleString("en-US")}</span>
        </span>
      </p>

      <details className="stake-bem border p-3">
        <summary className="flex min-h-11 cursor-pointer items-center gap-2 font-display text-2xl italic">
          <span className="stake-pip" style={{ background: "#8fbfb4" }} />
          {zh ? "BEM / TAPE 官方池" : "Official BEM / TAPE"}
        </summary>
        <p className="mt-1 break-all font-mono text-xs text-ink/60">
          <a className="underline" href={`${XLAYER.explorer}/address/${OPEN_POOL}`} target="_blank" rel="noreferrer">
            {OPEN_POOL}
          </a>
        </p>
        <dl className="mt-2 grid grid-cols-2 gap-2 text-sm">
          <Cell k={zh ? "池中 BEM" : "BEM in pool"} v={openText(openSide.quote)} />
          <Cell k={zh ? "池中 TAPE" : "TAPE in pool"} v={openText(openSide.tape)} />
        </dl>
        <details className="mt-2 text-xs text-ink/60">
          <summary className="min-h-11 cursor-pointer">{zh ? "说明" : "Note"}</summary>
          <p className="mt-1 leading-5">
            {zh
              ? "只加这一口官方池的 BEM 和 TAPE。按现在的池子比例两边一起加。加进去先扣千分之二。四个期限：三个月、六个月、一年、两年。合约里还有三年，这一页不开放。到期前不能取。旧池只撤回。"
              : "This adds only BEM and TAPE to the official pool, on both sides at the current ratio. A 0.20 percent fee is taken first. The four terms are 3 months, 6 months, 1 year and 2 years. The contract also has 3 years, and this page does not offer it. Nothing comes out early. The earlier pool only withdraws."}
          </p>
        </details>
        <ul className="mt-2 max-h-64 overflow-auto border border-gold/40">
          {bemList.map((row) => {
            const due = row.unlock * 1000 <= Date.now();
            const term = OPEN_LP_TERMS[row.term];
            const tape =
              openSide.shares > 0n ? (row.shares * openSide.tape) / openSide.shares : 0n;
            const bem =
              openSide.shares > 0n ? (row.shares * openSide.quote) / openSide.shares : 0n;
            const days = openLpDays(row.term);
            return (
              <li
                key={row.id}
                className="grid gap-2 border-t border-gold/30 px-2 py-2 text-xs sm:grid-cols-[1fr_auto] sm:items-center"
              >
                <span className="min-w-0 break-all">
                  <span className="block">
                    #{row.id} BEM/TAPE{row.fee ? (zh ? " · 收费地址" : " · fee address") : ""} · {term ? (zh ? term.zh : term.en) : zh ? `${days} 天` : `${days} days`}
                  </span>
                  <span className="mt-1 block font-mono">
                    {openText(bem)} BEM · {openText(tape)} TAPE
                  </span>
                  <span className="mt-1 block font-mono text-ink/50">
                    {sgt(row.unlock - days * 86400)} → {sgt(row.unlock)}
                  </span>
                </span>
                <button
                  type="button"
                  disabled={busy || !due || !account || row.fee}
                  className="min-h-8 border border-gold px-2 disabled:opacity-40"
                  onClick={() => {
                    if (!account || row.fee) return;
                    setBusy(true);
                    removeOpenLp(account, BigInt(row.id))
                      .then(() => say(zh ? "官方池仓位已撤回。" : "The official position is out."))
                      .catch(fail)
                      .finally(() => setBusy(false));
                  }}
                >
                  {row.fee ? (zh ? "收费地址" : "Fee address") : due ? (zh ? "撤回" : "Remove") : zh ? "未到期" : "Locked"}
                </button>
              </li>
            );
          })}
          {account && bemList.every((row) => row.fee) ? (
            <li className="px-2 py-3 text-sm text-ink/60">
              {zh ? "这个地址还没有官方池的 BEM/TAPE。" : "This address has no official BEM/TAPE position."}
            </li>
          ) : null}
        </ul>
        <form
          className="mt-3 grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!account) return;
            setBusy(true);
            addOpenLp(account, openTerm, openUnits(openTapeAmt), openUnits(openBemAmt))
              .then(() => {
                setOpenTapeAmt("");
                setOpenBemAmt("");
                setAckOpen(false);
                say(zh ? "已加进官方池。到期才能撤回。" : "Added to the official pool. It stays until the date.");
              })
              .catch((error) => {
                const message = error instanceof Error ? error.message : "";
                if (message === "amount") {
                  say(zh ? "两边都要填大于 0 的数量。" : "Both amounts have to be above zero.", true);
                  return;
                }
                fail(error);
              })
              .finally(() => setBusy(false));
          }}
        >
          <label className="text-xs text-ink/55">
            TAPE · {zh ? "可用" : "Available"} {openText(openTapeBal)}
            <input
              value={openTapeAmt}
              onChange={(event) => {
                setOpenTapeAmt(event.target.value.replace(/[^\d.]/g, ""));
                setAckOpen(false);
              }}
              inputMode="decimal"
              className="mt-1 min-h-11 w-full border border-gold bg-transparent px-2 font-mono text-sm text-ink outline-none"
            />
          </label>
          <label className="text-xs text-ink/55">
            BEM · {zh ? "可用" : "Available"} {openText(openBemBal)}
            <input
              value={openBemAmt}
              onChange={(event) => {
                setOpenBemAmt(event.target.value.replace(/[^\d.]/g, ""));
                setAckOpen(false);
              }}
              inputMode="decimal"
              className="mt-1 min-h-11 w-full border border-gold bg-transparent px-2 font-mono text-sm text-ink outline-none"
            />
          </label>
          <button
            type="button"
            className="min-h-11 justify-self-start text-left text-xs underline"
            onClick={(event) => {
              event.preventDefault();
              const tell = (text: string) => setRatioNote(text);
              if (openSide.tape <= 0n || openSide.quote <= 0n) {
                tell(zh ? "池子比例还没读到。稍等再点。" : "The pool ratio has not loaded. Wait and tap again.");
                return;
              }
              try {
                let tape = openUnits(openTapeAmt);
                let bem = openUnits(openBemAmt);
                if (tape <= 0n && bem <= 0n) {
                  tape = openTapeBal;
                  bem = matchBem(tape, openSide.tape, openSide.quote);
                  if (openBemBal > 0n && bem > openBemBal) {
                    bem = openBemBal;
                    tape = (bem * openSide.tape) / openSide.quote;
                  }
                } else if (tape > 0n) {
                  bem = matchBem(tape, openSide.tape, openSide.quote);
                } else {
                  tape = (bem * openSide.tape) / openSide.quote;
                }
                if (tape <= 0n || bem <= 0n) {
                  tell(
                    zh
                      ? "按比例算出来是 0。先填一边的数量，或钱包里要有 TAPE 和 BEM。"
                      : "The ratio rounds to zero. Enter one side, or hold TAPE and BEM.",
                  );
                  return;
                }
                setOpenTapeAmt(openPlain(tape));
                setOpenBemAmt(openPlain(bem));
                setAckOpen(false);
                tell(
                  zh
                    ? `已填 ${openPlain(bem)} BEM 对 ${openPlain(tape)} TAPE。`
                    : `Filled ${openPlain(bem)} BEM against ${openPlain(tape)} TAPE.`,
                );
              } catch {
                tell(zh ? "数量不对。" : "That amount is not valid.");
              }
            }}
          >
            {zh ? "按池子比例填" : "Fill at the pool ratio"}
          </button>
          {ratioNote ? <p className="text-xs leading-5 text-ink/70">{ratioNote}</p> : null}
          <div className="grid grid-cols-2 gap-1 sm:grid-cols-4">
            {OPEN_LP_TERMS.map((row) => (
              <button
                key={row.id}
                type="button"
                onClick={() => {
                  setOpenTerm(row.id);
                  setAckOpen(false);
                }}
                className={`min-h-10 border px-1 text-xs ${openTerm === row.id ? "border-ink bg-ink text-paper" : "border-gold"}`}
              >
                {zh ? row.zh : row.en}
              </button>
            ))}
          </div>
          <p className="border border-sell/40 px-2 py-2 text-xs leading-5">
            {zh
              ? `锁到 ${sgt(now + (OPEN_LP_TERMS[openTerm]?.days ?? 0) * 86400)}（新加坡）。到期前不能取。`
              : `Locked until ${sgt(now + (OPEN_LP_TERMS[openTerm]?.days ?? 0) * 86400)} Singapore time. Nothing comes out early.`}
          </p>
          <label className="flex gap-2 text-xs">
            <input type="checkbox" checked={ackOpen} onChange={(event) => setAckOpen(event.target.checked)} />
            {zh ? "我知道到期前不能取" : "I know this cannot come out early"}
          </label>
          <button
            type="submit"
            disabled={busy || !account || !ackOpen}
            className="min-h-11 bg-ink text-paper disabled:opacity-40"
          >
            {zh ? "签名并加入官方池" : "Sign and add to the official pool"}
          </button>
        </form>
      </details>

      <details className="stake-okb border p-3">
        <summary className="flex min-h-11 cursor-pointer items-center gap-2 font-display text-2xl italic">
          <span className="stake-pip" style={{ background: "#9eb0d4" }} />
          {zh ? "OKB / TAPE 官方池" : "Official OKB / TAPE"}
        </summary>
        <p className="mt-1 break-all font-mono text-xs text-ink/60">
          <a className="underline" href={`${XLAYER.explorer}/address/${OPEN_POOL}`} target="_blank" rel="noreferrer">
            {OPEN_POOL}
          </a>
        </p>
        <dl className="mt-2 grid grid-cols-2 gap-2 text-sm">
          <Cell k={zh ? "池中 OKB" : "OKB in pool"} v={openText(openOkb.quote, 4, 18)} />
          <Cell k={zh ? "池中 TAPE" : "TAPE in pool"} v={openText(openOkb.tape)} />
        </dl>
        <ul className="mt-2 max-h-64 overflow-auto border border-gold/40">
          {okbList.map((row) => {
            const due = row.unlock * 1000 <= Date.now();
            const term = OPEN_LP_TERMS[row.term];
            const tape = openOkb.shares > 0n ? (row.shares * openOkb.tape) / openOkb.shares : 0n;
            const okb = openOkb.shares > 0n ? (row.shares * openOkb.quote) / openOkb.shares : 0n;
            const days = openLpDays(row.term);
            return (
              <li
                key={row.id}
                className="grid gap-2 border-t border-gold/30 px-2 py-2 text-xs sm:grid-cols-[1fr_auto] sm:items-center"
              >
                <span className="min-w-0 break-all">
                  <span className="block">
                    #{row.id} OKB/TAPE{row.fee ? (zh ? " · 收费地址" : " · fee address") : ""} · {term ? (zh ? term.zh : term.en) : zh ? `${days} 天` : `${days} days`}
                  </span>
                  <span className="mt-1 block font-mono">
                    {openText(okb, 4, 18)} OKB · {openText(tape)} TAPE
                  </span>
                  <span className="mt-1 block font-mono text-ink/50">
                    {sgt(row.unlock - days * 86400)} → {sgt(row.unlock)}
                  </span>
                </span>
                <button
                  type="button"
                  disabled={busy || !due || !account || row.fee}
                  className="min-h-8 border border-gold px-2 disabled:opacity-40"
                  onClick={() => {
                    if (!account || row.fee) return;
                    setBusy(true);
                    removeOpenLp(account, BigInt(row.id))
                      .then(() => say(zh ? "官方池仓位已撤回。" : "The official position is out."))
                      .catch(fail)
                      .finally(() => setBusy(false));
                  }}
                >
                  {row.fee ? (zh ? "收费地址" : "Fee address") : due ? (zh ? "撤回" : "Remove") : zh ? "未到期" : "Locked"}
                </button>
              </li>
            );
          })}
          {account && okbList.every((row) => row.fee) ? (
            <li className="px-2 py-3 text-sm text-ink/60">
              {zh ? "这个地址还没有官方池的 OKB/TAPE。" : "This address has no official OKB/TAPE position."}
            </li>
          ) : null}
        </ul>
        <form
          className="mt-3 grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!account) return;
            setBusy(true);
            addOpenOkb(account, okbTerm, openUnits(okbTapeAmt), openUnits(okbAmt, 18))
              .then(() => {
                setOkbTapeAmt("");
                setOkbAmt("");
                setAckOkb(false);
                say(zh ? "已加进官方池。到期才能撤回。" : "Added to the official pool. It stays until the date.");
              })
              .catch((error) => {
                const message = error instanceof Error ? error.message : "";
                if (message === "amount") {
                  say(zh ? "两边都要填大于 0 的数量。" : "Both amounts have to be above zero.", true);
                  return;
                }
                if (message === "gas") {
                  say(zh ? "OKB 要留下手续费。" : "Keep some OKB for gas.", true);
                  return;
                }
                fail(error);
              })
              .finally(() => setBusy(false));
          }}
        >
          <label className="text-xs text-ink/55">
            TAPE · {zh ? "可用" : "Available"} {openText(openTapeBal)}
            <input
              value={okbTapeAmt}
              onChange={(event) => {
                setOkbTapeAmt(event.target.value.replace(/[^\d.]/g, ""));
                setAckOkb(false);
              }}
              inputMode="decimal"
              className="mt-1 min-h-11 w-full border border-gold bg-transparent px-2 font-mono text-sm text-ink outline-none"
            />
          </label>
          <label className="text-xs text-ink/55">
            OKB · {zh ? "可用" : "Available"} {openText(openOkbBal > OKB_GAS ? openOkbBal - OKB_GAS : 0n, 4, 18)}
            <input
              value={okbAmt}
              onChange={(event) => {
                setOkbAmt(event.target.value.replace(/[^\d.]/g, ""));
                setAckOkb(false);
              }}
              inputMode="decimal"
              className="mt-1 min-h-11 w-full border border-gold bg-transparent px-2 font-mono text-sm text-ink outline-none"
            />
          </label>
          <button
            type="button"
            className="min-h-11 justify-self-start text-left text-xs underline"
            onClick={(event) => {
              event.preventDefault();
              const tell = (text: string) => setOkbNote(text);
              const spend = openOkbBal > OKB_GAS ? openOkbBal - OKB_GAS : 0n;
              if (openOkb.tape <= 0n || openOkb.quote <= 0n) {
                tell(zh ? "池子比例还没读到。稍等再点。" : "The pool ratio has not loaded. Wait and tap again.");
                return;
              }
              try {
                let tape = openUnits(okbTapeAmt);
                let okb = openUnits(okbAmt, 18);
                if (tape <= 0n && okb <= 0n) {
                  tape = openTapeBal;
                  okb = matchBem(tape, openOkb.tape, openOkb.quote);
                  if (spend > 0n && okb > spend) {
                    okb = spend;
                    tape = (okb * openOkb.tape) / openOkb.quote;
                  }
                } else if (tape > 0n) {
                  okb = matchBem(tape, openOkb.tape, openOkb.quote);
                } else {
                  tape = (okb * openOkb.tape) / openOkb.quote;
                }
                if (tape <= 0n || okb <= 0n) {
                  tell(
                    zh
                      ? "按比例算出来是 0。先填一边的数量，或钱包里要有 TAPE 和 OKB。"
                      : "The ratio rounds to zero. Enter one side, or hold TAPE and OKB.",
                  );
                  return;
                }
                setOkbTapeAmt(openPlain(tape));
                setOkbAmt(openPlain(okb, 18));
                setAckOkb(false);
                tell(
                  zh
                    ? `已填 ${openPlain(okb, 18)} OKB 对 ${openPlain(tape)} TAPE。`
                    : `Filled ${openPlain(okb, 18)} OKB against ${openPlain(tape)} TAPE.`,
                );
              } catch {
                tell(zh ? "数量不对。" : "That amount is not valid.");
              }
            }}
          >
            {zh ? "按池子比例填" : "Fill at the pool ratio"}
          </button>
          {okbNote ? <p className="text-xs leading-5 text-ink/70">{okbNote}</p> : null}
          <div className="grid grid-cols-2 gap-1 sm:grid-cols-4">
            {OPEN_LP_TERMS.map((row) => (
              <button
                key={row.id}
                type="button"
                onClick={() => {
                  setOkbTerm(row.id);
                  setAckOkb(false);
                }}
                className={`min-h-10 border px-1 text-xs ${okbTerm === row.id ? "border-ink bg-ink text-paper" : "border-gold"}`}
              >
                {zh ? row.zh : row.en}
              </button>
            ))}
          </div>
          <p className="border border-sell/40 px-2 py-2 text-xs leading-5">
            {zh
              ? `锁到 ${sgt(now + (OPEN_LP_TERMS[okbTerm]?.days ?? 0) * 86400)}（新加坡）。到期前不能取。OKB 直接付进池子。`
              : `Locked until ${sgt(now + (OPEN_LP_TERMS[okbTerm]?.days ?? 0) * 86400)} Singapore time. Nothing comes out early. OKB is paid straight into the pool.`}
          </p>
          <label className="flex gap-2 text-xs">
            <input type="checkbox" checked={ackOkb} onChange={(event) => setAckOkb(event.target.checked)} />
            {zh ? "我知道到期前不能取" : "I know this cannot come out early"}
          </label>
          <button
            type="submit"
            disabled={busy || !account || !ackOkb}
            className="min-h-11 bg-ink text-paper disabled:opacity-40"
          >
            {zh ? "签名并加入官方池" : "Sign and add to the official pool"}
          </button>
        </form>
      </details>

      <details className="stake-old border p-3">
        <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
          <span className="stake-pip bg-ink/35" />
          {zh ? "以前的池子质押" : "Earlier pool stake"}
        </summary>
        <ul className="mt-2 max-h-64 overflow-auto border border-gold/40">
          {lp.map((row) => {
            const poolShares = row.quote === 0 ? reserves.usdtShares : reserves.bemShares;
            const tape = slice(
              row.shares,
              poolShares,
              row.quote === 0 ? reserves.usdtTape : reserves.bemTape,
            );
            const other = slice(
              row.shares,
              poolShares,
              row.quote === 0 ? reserves.usdtQuote : reserves.bemQuote,
            );
            const due = row.unlock * 1000 <= Date.now();
            const term = TAPE_TERMS[row.term];
            return (
              <li
                key={row.id}
                className="grid gap-2 border-t border-gold/30 px-2 py-2 text-xs sm:grid-cols-[1fr_auto] sm:items-center"
              >
                <span className="min-w-0 break-all">
                  <span className="block">
                    #{row.id} TAPE/{row.quote === 0 ? "USDT0" : "BEM"}
                  </span>
                  <span className="mt-1 block font-mono">
                    {amt(tape)} TAPE · {showQuote(row.quote === 0 ? 0 : 1, other)}{" "}
                    {row.quote === 0 ? "USDT0" : "BEM"} · {zh ? term?.zh : term?.en}
                  </span>
                  <span className="mt-1 block font-mono text-ink/50">
                    {sgt(row.unlock - (term?.days ?? 0) * 86400)} → {sgt(row.unlock)}
                  </span>
                </span>
                <button
                  type="button"
                  disabled={busy || !due || !account}
                  className="min-h-8 border border-gold px-2 disabled:opacity-40"
                  onClick={() => {
                    if (!account) return;
                    setBusy(true);
                    removeTapePool(account, BigInt(row.id))
                      .then(() => say(zh ? "流动性已撤回。" : "Liquidity removed."))
                      .catch(fail)
                      .finally(() => setBusy(false));
                  }}
                >
                  {due ? (zh ? "撤回" : "Remove") : zh ? "未到期" : "Locked"}
                </button>
              </li>
            );
          })}
          {account && lp.length === 0 ? (
            <li className="px-2 py-3 text-sm text-ink/60">
              {zh
                ? "这个地址没有还锁着的 TAPE 池仓位。新的加池已经关掉。"
                : "This address has no TAPE pool position still locked. New deposits are closed."}
            </li>
          ) : null}
        </ul>
      </details>

      <article className="stake-wafer border p-3">
        <h3 className="flex items-center gap-2 font-display text-2xl italic">
          <span className="stake-pip" style={{ background: "#cbb892" }} />
          {zh ? "晶圆" : "Wafers"}
        </h3>
        <p className="mt-1 text-xs text-ink/60">
          {zh
            ? "只锁 TAPELIQUID 的 NAND 和 LATCH。锁着不能流片，也不算算力。NAND 和 LATCH 分开记账。"
            : "Only TAPELIQUID NAND and LATCH. Locked wafers cannot be taped and do not count as weight. NAND and LATCH are separate."}
        </p>
        <ul className="mt-2 max-h-56 overflow-auto border border-gold/40">
          {seats
            .filter((row) => row.kind < 2)
            .map((row) => {
              const due = row.unlock * 1000 <= Date.now();
              return (
                <li
                  key={row.id}
                  className="grid gap-1 border-t border-gold/30 px-2 py-2 text-xs sm:grid-cols-[6rem_1fr_auto] sm:items-center"
                >
                  <span>
                    {row.kind === 0 ? "NAND" : "LATCH"} #{row.id}
                  </span>
                  <span className="font-mono">
                    {row.amount.toLocaleString("en-US")} ·{" "}
                    {zh ? LOCK_TERMS[row.term]?.zh : LOCK_TERMS[row.term]?.en}
                    <span className="mt-1 block text-ink/50">
                      {sgt(row.start)} → {sgt(row.unlock)}
                    </span>
                  </span>
                  <button
                    type="button"
                    disabled={busy || !due}
                    className="min-h-8 border border-gold px-2 disabled:opacity-40"
                    onClick={() => {
                      if (!account) return;
                      setBusy(true);
                      releaseLock(account, BigInt(row.id))
                        .then(() =>
                          say(zh ? "晶圆已退回这个钱包。" : "The wafers are back in this wallet."),
                        )
                        .catch(fail)
                        .finally(() => setBusy(false));
                    }}
                  >
                    {due ? (zh ? "取回" : "Release") : zh ? "未到期" : "Locked"}
                  </button>
                </li>
              );
            })}
          {account && seats.every((row) => row.kind === 2) ? (
            <li className="px-2 py-3 text-sm text-ink/60">
              {zh ? "没有锁着的晶圆。" : "No wafers are locked."}
            </li>
          ) : null}
        </ul>
        <form
          className="mt-3 grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!account) return;
            setBusy(true);
            lockWafer(account, kind, BigInt(waferAmt || "0"), waferTerm)
              .then(() =>
                say(zh ? "晶圆已锁上。到期才能取回。" : "Wafers are locked until the date."),
              )
              .catch(fail)
              .finally(() => setBusy(false));
          }}
        >
          <div className="grid grid-cols-2 border border-gold">
            {([0, 1] as const).map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => setKind(id)}
                className={`min-h-10 text-sm ${kind === id ? "bg-ink text-paper" : ""}`}
              >
                {id === 0 ? "NAND" : "LATCH"}
              </button>
            ))}
          </div>
          <input
            value={waferAmt}
            onChange={(event) => setWaferAmt(event.target.value.replace(/[^\d]/g, ""))}
            inputMode="numeric"
            placeholder={zh ? "数量" : "Amount"}
            className="min-h-11 border border-gold bg-transparent px-2 font-mono outline-none"
          />
          <p className="text-xs text-ink/60">
            {zh
              ? `链上可质押：NAND ${nand.toLocaleString("en-US")} · LATCH ${latch.toLocaleString("en-US")}。锁着的不算在里面。`
              : `Stakeable on chain: NAND ${nand.toLocaleString("en-US")} · LATCH ${latch.toLocaleString("en-US")}. Locked ones are not included.`}
          </p>
          <button
            type="button"
            className="min-h-8 justify-self-start text-xs underline"
            onClick={() => setWaferAmt((kind === 0 ? nand : latch).toString())}
          >
            {zh ? "填入当前这种的全部" : "Fill all of this kind"}
          </button>
          <div className="grid grid-cols-3 gap-1 sm:grid-cols-5">
            {LOCK_TERMS.map((row) => (
              <button
                key={row.id}
                type="button"
                onClick={() => {
                  setWaferTerm(row.id);
                  setAckWafer(false);
                }}
                className={`min-h-10 border px-1 text-xs ${waferTerm === row.id ? "border-ink bg-ink text-paper" : "border-gold"}`}
              >
                {zh ? row.zh : row.en}
              </button>
            ))}
          </div>
          <p className="border border-sell/40 px-2 py-2 text-xs leading-5">
            {zh
              ? `NAND 或 LATCH 锁到 ${waferUntil}（新加坡）。这段时间不能流片，也不算算力。`
              : `These wafers stay locked until ${waferUntil} Singapore time. They cannot be taped and do not count as weight.`}
          </p>
          <label className="flex gap-2 text-xs">
            <input
              type="checkbox"
              checked={ackWafer}
              onChange={(event) => setAckWafer(event.target.checked)}
            />
            {zh ? "我知道锁着不能流片" : "I know these cannot be taped while locked"}
          </label>
          <button
            type="submit"
            disabled={busy || !account || !ackWafer}
            className="min-h-11 bg-ink text-paper disabled:opacity-40"
          >
            {zh ? "签名并质押晶圆" : "Sign and stake wafers"}
          </button>
        </form>
      </article>

      <article className="stake-circuit border p-3">
        <h3 className="flex items-center gap-2 font-display text-2xl italic">
          <span className="stake-pip" style={{ background: "#b7a8c9" }} />
          {zh ? "电路" : "Circuits"}
        </h3>
        <p className="mt-1 text-xs leading-5 text-ink/60">
          {zh
            ? "到期后，电路和还没领的 TAPE 都可以领出来。到期前两样都不能领。到期后可以只点「领 TAPE」，电路继续锁着，算力还在。点「领电路」时，电路回到这个钱包，没领走的 TAPE 在同一笔里一起进来，矿池席位也在这一笔里关掉。锁着的时候算力记在电路锁仓上，继续占全网权重，继续挖。"
            : "After the date, both the circuit and any unclaimed TAPE can be taken out. Neither can leave before then. Claim TAPE alone and the circuit stays locked, still mining. Claim the circuit and it returns to this wallet; unclaimed TAPE comes in that same transaction, and the mine seat closes. While locked, the weight sits on the circuit lock and keeps its share."}
        </p>
        {!ready ? (
          <div className="mt-2 border border-gold/40 px-2 py-2 text-xs leading-5">
            <p>
              {zh
                ? "电路锁仓还没部署。X Layer 多签签一笔之后，这一页才能锁电路。"
                : "The circuit lock is not deployed. This page can lock a circuit after the X Layer multisig signs once."}
            </p>
            <button
              type="button"
              className="mt-2 min-h-11 border border-gold px-3"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void (async () => {
                  try {
                    const from = account ?? (await connectXLayer());
                    setAccount(from);
                    if (from.toLowerCase() !== XLAYER_SAFE.toLowerCase()) {
                      say(
                        zh
                          ? `只有多签能部署。当前是 ${from}`
                          : `Only the multisig can deploy. This wallet is ${from}`,
                        true,
                      );
                      return;
                    }
                    const addr = await deployCircuitLock(from);
                    say(
                      zh
                        ? `已部署 ${addr}。还没写进网页。把这串地址发我，我写上之后大家才能锁。`
                        : `Deployed ${addr}. It is not written into the site yet. Send me this address and I will pin it.`,
                    );
                  } catch {
                    say(
                      zh
                        ? "没有部署成。签名时把 Gas Limit 改成 3000000。"
                        : "It did not deploy. Set Gas Limit to 3000000.",
                      true,
                    );
                  } finally {
                    setBusy(false);
                  }
                })();
              }}
            >
              {zh
                ? "收费地址部署电路锁仓（Gas Limit 填 3000000）"
                : "Fee address deploys the circuit lock (Gas Limit 3000000)"}
            </button>
          </div>
        ) : (
          <ul className="mt-2 max-h-64 overflow-auto border border-gold/40">
            {fresh.map((row) => {
              const due = row.unlock * 1000 <= Date.now();
              const pct = weight > 0n ? Number((row.gates * 10000n) / weight) / 100 : 0;
              return (
                <li
                  key={row.id}
                  className="grid gap-1 border-t border-gold/30 px-2 py-2 text-xs sm:grid-cols-[1fr_auto] sm:items-center"
                >
                  <span>
                    #{row.circuitId} · {row.gates.toLocaleString("en-US")} {zh ? "门" : "gates"} ·{" "}
                    {pct.toLocaleString("en-US", { maximumFractionDigits: 2 })}%
                    <span className="mt-1 block font-mono text-ink/50">
                      {zh ? LOCK_TERMS[row.term]?.zh : LOCK_TERMS[row.term]?.en} · {sgt(row.start)}{" "}
                      → {sgt(row.unlock)} · {zh ? "可领" : "Claimable"} {amt(row.pending)}
                    </span>
                  </span>
                  <span className="flex gap-1">
                    <button
                      type="button"
                      disabled={busy || !due || row.pending === 0n}
                      className="min-h-8 border border-gold px-2 disabled:opacity-40"
                      onClick={() => {
                        if (!account) return;
                        setBusy(true);
                        claimFreshTape(account, BigInt(row.id))
                          .then(() =>
                            say(
                              zh
                                ? "TAPE 已进这个钱包。电路还锁着，算力还在。"
                                : "TAPE is in this wallet. The circuit stays locked and keeps its weight.",
                            ),
                          )
                          .catch(fail)
                          .finally(() => setBusy(false));
                      }}
                    >
                      {due ? (zh ? "领 TAPE" : "Claim TAPE") : zh ? "未到期" : "Locked"}
                    </button>
                    <button
                      type="button"
                      disabled={busy || !due}
                      className="min-h-8 border border-gold px-2 disabled:opacity-40"
                      onClick={() => {
                        if (!account) return;
                        setBusy(true);
                        claimFreshCircuit(account, BigInt(row.id))
                          .then(() =>
                            say(
                              zh
                                ? "电路已退回。没领的 TAPE 在同一笔里进了钱包。算力已停，要再挖就去挖矿页开工。"
                                : "The circuit is back. Unclaimed TAPE came with it. Weight has stopped. Open it on the mine page to mine again.",
                            ),
                          )
                          .catch(fail)
                          .finally(() => setBusy(false));
                      }}
                    >
                      {due ? (zh ? "领电路" : "Claim circuit") : zh ? "未到期" : "Locked"}
                    </button>
                  </span>
                </li>
              );
            })}
            {account && fresh.length === 0 ? (
              <li className="px-2 py-3 text-sm text-ink/60">
                {zh ? "还没有锁着的电路。" : "No circuit is locked."}
              </li>
            ) : null}
          </ul>
        )}
        <form
          className="mt-3 grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!account || !ready || !circuitId) return;
            setBusy(true);
            lockFreshCircuit(account, BigInt(circuitId), circuitTerm)
              .then(() =>
                say(
                  zh
                    ? "电路已锁上。算力记在锁仓合约上。到期才能领。"
                    : "The circuit is locked. Its weight sits on the lock. Claims wait until the date.",
                ),
              )
              .catch(fail)
              .finally(() => setBusy(false));
          }}
        >
          <ul className="max-h-48 overflow-auto border border-gold/40">
            {owned.map((row) => (
              <li key={row.id}>
                <button
                  type="button"
                  disabled={!ready}
                  onClick={() => {
                    setCircuitId(row.id);
                    setAckCircuit(false);
                  }}
                  className={`flex w-full items-center justify-between gap-2 px-2 py-2 text-left text-xs ${circuitId === row.id ? "bg-ink text-paper" : ""}`}
                >
                  <span>
                    #{row.id} · {Number(row.gates).toLocaleString("en-US")} {zh ? "门" : "gates"} ·{" "}
                    {row.yours ? (zh ? "挖矿中" : "Mining") : zh ? "未开工" : "Not open"}
                  </span>
                </button>
              </li>
            ))}
            {account && owned.length === 0 ? (
              <li className="px-2 py-3 text-sm text-ink/60">
                {zh ? "这个地址没有可锁的电路。" : "This address has no circuit it can lock."}
              </li>
            ) : null}
          </ul>
          <div className="grid grid-cols-3 gap-1 sm:grid-cols-5">
            {LOCK_TERMS.map((row) => (
              <button
                key={row.id}
                type="button"
                onClick={() => {
                  setCircuitTerm(row.id);
                  setAckCircuit(false);
                }}
                className={`min-h-10 border px-1 text-xs ${circuitTerm === row.id ? "border-ink bg-ink text-paper" : "border-gold"}`}
              >
                {zh ? row.zh : row.en}
              </button>
            ))}
          </div>
          <p className="border border-sell/40 px-2 py-2 text-xs leading-5">
            {zh
              ? `锁到 ${circuitUntil}（新加坡）。到期前电路和 TAPE 都不能领。到期后两样都能领：可以只领 TAPE，电路继续留着挖；也可以领电路，没领的 TAPE 同一笔进钱包。锁上这一下，这张电路上已经记给你的 TAPE 会先打进钱包。`
              : `Locked until ${circuitUntil} Singapore time. Before that date neither the circuit nor the TAPE can leave. After it, both can: claim TAPE alone and the circuit keeps mining, or claim the circuit and any unclaimed TAPE comes with it. TAPE already booked to this wallet is paid out when you lock.`}
          </p>
          <label className="flex gap-2 text-xs">
            <input
              type="checkbox"
              checked={ackCircuit}
              onChange={(event) => setAckCircuit(event.target.checked)}
            />
            {zh
              ? "我知道到期前电路和 TAPE 都领不了。到期后两样都能领。"
              : "I know neither the circuit nor the TAPE can leave early. After the date, both can."}
          </label>
          <button
            type="submit"
            disabled={busy || !account || !ready || !ackCircuit || !circuitId}
            className="min-h-11 bg-ink text-paper disabled:opacity-40"
          >
            {zh ? "签名并质押电路" : "Sign and stake the circuit"}
          </button>
        </form>
      </article>

      <article className="stake-tape border p-3">
        <h3 className="flex items-center gap-2 font-display text-2xl italic">
          <span className="stake-pip" style={{ background: "#8f2d51" }} />
          TAPE
        </h3>
        <p className="mt-1 text-xs leading-5 text-ink/60">
          {zh
            ? "锁的是这个钱包里的 X Layer TAPE。到期才能取回本金。锁着的时候，池子里的 BEM 奖励可以领，本金不动。"
            : "This locks the X Layer TAPE in this wallet. Principal waits until the date. BEM rewards can be claimed while it stays locked."}
        </p>
        <ul className="mt-2 max-h-56 overflow-auto border border-gold/40">
          {(bemBook?.tapeLocks ?? [])
            .filter((row) => row.open)
            .map((row) => {
              const due = Number(row.unlock) * 1000 <= Date.now();
              const label = BEM_TERMS.find((item) => item.id === row.term);
              return (
                <li
                  key={row.index}
                  className="grid gap-1 border-t border-gold/30 px-2 py-2 text-xs sm:grid-cols-[1fr_auto] sm:items-center"
                >
                  <span className="font-mono">
                    {pretty(row.amount, 8)} TAPE · {zh ? label?.zh : label?.en}
                    <span className="mt-1 block text-ink/50">{sgt(Number(row.unlock))}</span>
                  </span>
                  <button
                    type="button"
                    disabled={busy || !due}
                    className="min-h-8 border border-gold px-2 disabled:opacity-40"
                    onClick={() => {
                      if (!account) return;
                      setBusy(true);
                      unstakeTermTape(account, row.index)
                        .then(() => {
                          setRev((n) => n + 1);
                          say(zh ? "到期的 TAPE 已退回这个钱包。" : "The expired TAPE is back in this wallet.");
                        })
                        .catch(fail)
                        .finally(() => setBusy(false));
                    }}
                  >
                    {due ? (zh ? "取回本金" : "Principal") : zh ? "未到期" : "Locked"}
                  </button>
                </li>
              );
            })}
          {account && (bemBook?.tapeLocks ?? []).every((row) => !row.open) ? (
            <li className="px-2 py-3 text-sm text-ink/60">
              {zh ? "没有锁着的 TAPE。" : "No TAPE is locked."}
            </li>
          ) : null}
        </ul>
        <form
          className="mt-3 grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!account) return;
            let amount = 0n;
            try {
              amount = units(tapeAmt, 8);
            } catch {
              say(zh ? "数量不对。" : "That amount is not valid.", true);
              return;
            }
            if (amount <= 0n) {
              say(zh ? "数量不对。" : "That amount is not valid.", true);
              return;
            }
            setBusy(true);
            stakeTermTape(account, amount, asTerm(tapeTerm))
              .then(() => {
                setTapeAmt("");
                setAckTape(false);
                setRev((n) => n + 1);
                say(zh ? "TAPE 已锁上。到期才能取回本金。" : "TAPE is locked. Principal waits until the date.");
              })
              .catch(fail)
              .finally(() => setBusy(false));
          }}
        >
          <p className="text-xs text-ink/60">
            {zh
              ? `钱包里可锁 ${bemBook ? pretty(bemBook.tapeBal, 8) : "—"} TAPE。已锁 ${bemBook ? pretty(bemBook.tapeStaked, 8) : "—"} TAPE。待领 ${bemBook ? pretty(bemBook.bemOwed, 8) : "—"} BEM。`
              : `Unlocked ${bemBook ? pretty(bemBook.tapeBal, 8) : "—"} TAPE. Locked ${bemBook ? pretty(bemBook.tapeStaked, 8) : "—"} TAPE. Claimable ${bemBook ? pretty(bemBook.bemOwed, 8) : "—"} BEM.`}
          </p>
          <button
            type="button"
            disabled={busy || !account || !bemBook || bemBook.bemOwed === 0n}
            className="min-h-10 border border-gold text-sm disabled:opacity-40"
            onClick={() => {
              if (!account) return;
              setBusy(true);
              claimTermBem(account)
                .then(() => {
                  setRev((n) => n + 1);
                  say(zh ? "BEM 已进这个钱包。TAPE 还锁着。" : "BEM is in this wallet. The TAPE stays locked.");
                })
                .catch(fail)
                .finally(() => setBusy(false));
            }}
          >
            {zh ? "领取 BEM" : "Claim BEM"}
          </button>
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <input
              value={tapeAmt}
              onChange={(event) => setTapeAmt(event.target.value)}
              inputMode="decimal"
              placeholder={zh ? "TAPE 数量" : "TAPE amount"}
              className="min-h-11 border border-gold bg-transparent px-2 font-mono outline-none"
            />
            <button
              type="button"
              className="min-h-11 border border-gold px-3 text-xs"
              onClick={() => bemBook && setTapeAmt(formatUnits(bemBook.tapeBal, 8))}
            >
              {zh ? "全部" : "All"}
            </button>
          </div>
          <div className="grid grid-cols-3 gap-1">
            {BEM_TERMS.map((row) => (
              <button
                key={row.id}
                type="button"
                onClick={() => {
                  setTapeTerm(row.id);
                  setAckTape(false);
                }}
                className={`min-h-10 border px-1 text-xs ${tapeTerm === row.id ? "border-ink bg-ink text-paper" : "border-gold"}`}
              >
                {zh ? row.zh : row.en}
              </button>
            ))}
          </div>
          <p className="border border-sell/40 px-2 py-2 text-xs leading-5">
            {zh
              ? `这笔 TAPE 锁 ${BEM_TERMS[tapeTerm]?.zh}。到期前不能取回本金。要签两笔：先授权，再锁上。`
              : `This TAPE locks for ${BEM_TERMS[tapeTerm]?.en}. Principal cannot leave early. Two signatures: approve, then lock.`}
          </p>
          <label className="flex gap-2 text-xs">
            <input type="checkbox" checked={ackTape} onChange={(event) => setAckTape(event.target.checked)} />
            {zh ? "我知道到期前本金取不回" : "I know the principal cannot leave early"}
          </label>
          <button
            type="submit"
            disabled={busy || !account || !ackTape || !tapeAmt.trim()}
            className="min-h-11 bg-ink text-paper disabled:opacity-40"
          >
            {zh ? "签名并锁仓 TAPE" : "Sign and lock TAPE"}
          </button>
        </form>
      </article>

      <article className="stake-bem border p-3">
        <h3 className="flex items-center gap-2 font-display text-2xl italic">
          <span className="stake-pip" style={{ background: "#d6b25e" }} />
          BEM
        </h3>
        <p className="mt-1 text-xs leading-5 text-ink/60">
          {zh
            ? "锁的是这个钱包里的 X Layer BEM。到期才能取回本金。锁着的时候，池子里的 TAPE 奖励可以领，本金不动。"
            : "This locks the X Layer BEM in this wallet. Principal waits until the date. TAPE rewards can be claimed while it stays locked."}
        </p>
        <ul className="mt-2 max-h-56 overflow-auto border border-gold/40">
          {(bemBook?.bemLocks ?? [])
            .filter((row) => row.open)
            .map((row) => {
              const due = Number(row.unlock) * 1000 <= Date.now();
              const label = BEM_TERMS.find((item) => item.id === row.term);
              return (
                <li
                  key={row.index}
                  className="grid gap-1 border-t border-gold/30 px-2 py-2 text-xs sm:grid-cols-[1fr_auto] sm:items-center"
                >
                  <span className="font-mono">
                    {pretty(row.amount, 8)} BEM · {zh ? label?.zh : label?.en}
                    <span className="mt-1 block text-ink/50">{sgt(Number(row.unlock))}</span>
                  </span>
                  <button
                    type="button"
                    disabled={busy || !due}
                    className="min-h-8 border border-gold px-2 disabled:opacity-40"
                    onClick={() => {
                      if (!account) return;
                      setBusy(true);
                      unstakeTermBem(account, row.index)
                        .then(() => {
                          setRev((n) => n + 1);
                          say(zh ? "到期的 BEM 已退回这个钱包。" : "The expired BEM is back in this wallet.");
                        })
                        .catch(fail)
                        .finally(() => setBusy(false));
                    }}
                  >
                    {due ? (zh ? "取回本金" : "Principal") : zh ? "未到期" : "Locked"}
                  </button>
                </li>
              );
            })}
          {account && (bemBook?.bemLocks ?? []).every((row) => !row.open) ? (
            <li className="px-2 py-3 text-sm text-ink/60">
              {zh ? "没有锁着的 BEM。" : "No BEM is locked."}
            </li>
          ) : null}
        </ul>
        <form
          className="mt-3 grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!account) return;
            let amount = 0n;
            try {
              amount = units(bemAmt, 8);
            } catch {
              say(zh ? "数量不对。" : "That amount is not valid.", true);
              return;
            }
            if (amount <= 0n) {
              say(zh ? "数量不对。" : "That amount is not valid.", true);
              return;
            }
            setBusy(true);
            stakeTermBem(account, amount, asTerm(bemTerm))
              .then(() => {
                setBemAmt("");
                setAckBem(false);
                setRev((n) => n + 1);
                say(zh ? "BEM 已锁上。到期才能取回本金。" : "BEM is locked. Principal waits until the date.");
              })
              .catch(fail)
              .finally(() => setBusy(false));
          }}
        >
          <p className="text-xs text-ink/60">
            {zh
              ? `钱包里可锁 ${bemBook ? pretty(bemBook.bemBal, 8) : "—"} BEM。已锁 ${bemBook ? pretty(bemBook.bemStaked, 8) : "—"} BEM。待领 ${bemBook ? pretty(bemBook.tapeOwed, 8) : "—"} TAPE。`
              : `Unlocked ${bemBook ? pretty(bemBook.bemBal, 8) : "—"} BEM. Locked ${bemBook ? pretty(bemBook.bemStaked, 8) : "—"} BEM. Claimable ${bemBook ? pretty(bemBook.tapeOwed, 8) : "—"} TAPE.`}
          </p>
          <button
            type="button"
            disabled={busy || !account || !bemBook || bemBook.tapeOwed === 0n}
            className="min-h-10 border border-gold text-sm disabled:opacity-40"
            onClick={() => {
              if (!account) return;
              setBusy(true);
              claimTermTape(account)
                .then(() => {
                  setRev((n) => n + 1);
                  say(zh ? "TAPE 已进这个钱包。BEM 还锁着。" : "TAPE is in this wallet. The BEM stays locked.");
                })
                .catch(fail)
                .finally(() => setBusy(false));
            }}
          >
            {zh ? "领取 TAPE" : "Claim TAPE"}
          </button>
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <input
              value={bemAmt}
              onChange={(event) => setBemAmt(event.target.value)}
              inputMode="decimal"
              placeholder={zh ? "BEM 数量" : "BEM amount"}
              className="min-h-11 border border-gold bg-transparent px-2 font-mono outline-none"
            />
            <button
              type="button"
              className="min-h-11 border border-gold px-3 text-xs"
              onClick={() => bemBook && setBemAmt(formatUnits(bemBook.bemBal, 8))}
            >
              {zh ? "全部" : "All"}
            </button>
          </div>
          <div className="grid grid-cols-3 gap-1">
            {BEM_TERMS.map((row) => (
              <button
                key={row.id}
                type="button"
                onClick={() => {
                  setBemTerm(row.id);
                  setAckBem(false);
                }}
                className={`min-h-10 border px-1 text-xs ${bemTerm === row.id ? "border-ink bg-ink text-paper" : "border-gold"}`}
              >
                {zh ? row.zh : row.en}
              </button>
            ))}
          </div>
          <p className="border border-sell/40 px-2 py-2 text-xs leading-5">
            {zh
              ? `这笔 BEM 锁 ${BEM_TERMS[bemTerm]?.zh}。到期前不能取回本金。要签两笔：先授权，再锁上。`
              : `This BEM locks for ${BEM_TERMS[bemTerm]?.en}. Principal cannot leave early. Two signatures: approve, then lock.`}
          </p>
          <label className="flex gap-2 text-xs">
            <input type="checkbox" checked={ackBem} onChange={(event) => setAckBem(event.target.checked)} />
            {zh ? "我知道到期前本金取不回" : "I know the principal cannot leave early"}
          </label>
          <button
            type="submit"
            disabled={busy || !account || !ackBem || !bemAmt.trim()}
            className="min-h-11 bg-ink text-paper disabled:opacity-40"
          >
            {zh ? "签名并锁仓 BEM" : "Sign and lock BEM"}
          </button>
        </form>
      </article>

      <article className="border p-3">
        <h3 className="font-display text-2xl italic">{zh ? "充奖励" : "Add rewards"}</h3>
        <p className="mt-1 text-xs leading-5 text-ink/60">
          {zh
            ? "没有最低额。充进多少，就按 365 天分给正在锁的人，按各自锁的数量占比。给锁 TAPE 的人充 BEM，给锁 BEM 的人充 TAPE。已经记到某个人头上的，只有这个人能领，领的就是页面上「待领」那一笔。还没开始分的，只有充进去的那个钱包能退。"
            : "There is no minimum. What you add is shared over 365 days by the people locked then, in proportion to what they locked. BEM pays people who locked TAPE. TAPE pays people who locked BEM. Once an amount is booked to a wallet, only that wallet can claim it, and the claim is the pending figure. Only the wallet that added a reward can take back the part that has not started."}
        </p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <div className="border border-gold/40 px-2 py-2 text-xs leading-5">
            <p>{zh ? "给锁 TAPE 的人" : "For locked TAPE"}</p>
            <p className="mt-1 font-mono">
              {zh ? "待分" : "Left"} {bemBook ? pretty(bemBook.bemPot, 8) : "—"} BEM
            </p>
            <p className="font-mono">
              {zh ? "大约每天一共" : "About a day, all of them"} {bemBook ? pretty(bemBook.bemPot / 365n, 8) : "—"} BEM
            </p>
            <p className="font-mono text-ink/50">
              {zh ? "你还可退" : "Yours to take back"} {bemBook ? pretty(bemBook.bemSponsor, 8) : "—"} BEM
            </p>
          </div>
          <div className="border border-gold/40 px-2 py-2 text-xs leading-5">
            <p>{zh ? "给锁 BEM 的人" : "For locked BEM"}</p>
            <p className="mt-1 font-mono">
              {zh ? "待分" : "Left"} {bemBook ? pretty(bemBook.tapePot, 8) : "—"} TAPE
            </p>
            <p className="font-mono">
              {zh ? "大约每天一共" : "About a day, all of them"} {bemBook ? pretty(bemBook.tapePot / 365n, 8) : "—"} TAPE
            </p>
            <p className="font-mono text-ink/50">
              {zh ? "你还可退" : "Yours to take back"} {bemBook ? pretty(bemBook.tapeSponsor, 8) : "—"} TAPE
            </p>
          </div>
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <form
            className="grid gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (!account) return;
              let amount = 0n;
              try {
                amount = units(fundBem, 8);
              } catch {
                say(zh ? "数量不对。" : "That amount is not valid.", true);
                return;
              }
              if (amount <= 0n) {
                say(zh ? "数量不对。" : "That amount is not valid.", true);
                return;
              }
              setBusy(true);
              fundTermBem(account, amount)
                .then(() => {
                  setFundBem("");
                  setRev((n) => n + 1);
                  say(zh ? "BEM 奖励已充入。锁着 TAPE 的人按占比领取。" : "BEM reward is in. People who locked TAPE claim their share.");
                })
                .catch(fail)
                .finally(() => setBusy(false));
            }}
          >
            <input
              value={fundBem}
              onChange={(event) => setFundBem(event.target.value)}
              inputMode="decimal"
              placeholder={zh ? "充入 BEM" : "BEM to add"}
              className="min-h-11 border border-gold bg-transparent px-2 font-mono outline-none"
            />
            <button type="submit" disabled={busy || !account || !fundBem.trim()} className="min-h-11 bg-ink text-paper disabled:opacity-40">
              {zh ? "充 BEM，给锁 TAPE 的人" : "Add BEM for locked TAPE"}
            </button>
            <button
              type="button"
              disabled={busy || !account || !bemBook || bemBook.bemSponsor === 0n}
              className="min-h-10 border border-gold text-sm disabled:opacity-40"
              onClick={() => {
                if (!account) return;
                setBusy(true);
                withdrawTermBem(account, 0n)
                  .then(() => {
                    setRev((n) => n + 1);
                    say(zh ? "还没分出的 BEM 已退回。已经记给用户的退不回。" : "Unstarted BEM is back. Amounts already booked to users stay theirs.");
                  })
                  .catch(fail)
                  .finally(() => setBusy(false));
              }}
            >
              {zh ? "退还没分出的 BEM" : "Take back unstarted BEM"}
            </button>
          </form>
          <form
            className="grid gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (!account) return;
              let amount = 0n;
              try {
                amount = units(fundTape, 8);
              } catch {
                say(zh ? "数量不对。" : "That amount is not valid.", true);
                return;
              }
              if (amount <= 0n) {
                say(zh ? "数量不对。" : "That amount is not valid.", true);
                return;
              }
              setBusy(true);
              fundTermTape(account, amount)
                .then(() => {
                  setFundTape("");
                  setRev((n) => n + 1);
                  say(zh ? "TAPE 奖励已充入。锁着 BEM 的人按占比领取。" : "TAPE reward is in. People who locked BEM claim their share.");
                })
                .catch(fail)
                .finally(() => setBusy(false));
            }}
          >
            <input
              value={fundTape}
              onChange={(event) => setFundTape(event.target.value)}
              inputMode="decimal"
              placeholder={zh ? "充入 TAPE" : "TAPE to add"}
              className="min-h-11 border border-gold bg-transparent px-2 font-mono outline-none"
            />
            <button type="submit" disabled={busy || !account || !fundTape.trim()} className="min-h-11 bg-ink text-paper disabled:opacity-40">
              {zh ? "充 TAPE，给锁 BEM 的人" : "Add TAPE for locked BEM"}
            </button>
            <button
              type="button"
              disabled={busy || !account || !bemBook || bemBook.tapeSponsor === 0n}
              className="min-h-10 border border-gold text-sm disabled:opacity-40"
              onClick={() => {
                if (!account) return;
                setBusy(true);
                withdrawTermTape(account, 0n)
                  .then(() => {
                    setRev((n) => n + 1);
                    say(zh ? "还没分出的 TAPE 已退回。已经记给用户的退不回。" : "Unstarted TAPE is back. Amounts already booked to users stay theirs.");
                  })
                  .catch(fail)
                  .finally(() => setBusy(false));
              }}
            >
              {zh ? "退还没分出的 TAPE" : "Take back unstarted TAPE"}
            </button>
          </form>
        </div>
      </article>

      {!account ? (
        <button
          type="button"
          className="min-h-12 bg-ink text-paper"
          onClick={() => {
            setBusy(true);
            connectXLayer()
              .then(setAccount)
              .catch(() => say(zh ? "钱包没有连上。" : "The wallet did not connect.", true))
              .finally(() => setBusy(false));
          }}
        >
          {zh ? "连接钱包" : "Connect"}
        </button>
      ) : null}
      {note ? <p className={`text-sm ${bad ? "text-sell" : ""}`}>{note}</p> : null}
      <p className="break-all text-xs text-ink/50">
        <a
          className="underline"
          href={`${XLAYER.explorer}/address/${TAPE_LOCK}`}
          target="_blank"
          rel="noreferrer"
        >
          {zh ? "锁仓" : "Lock"} {TAPE_LOCK}
        </a>
        {" · "}
        <a
          className="underline"
          href={`${XLAYER.explorer}/address/${TAPE_POOL}`}
          target="_blank"
          rel="noreferrer"
        >
          {zh ? "旧 TAPE 池 · 只撤回" : "Old TAPE pool · withdraw only"} {TAPE_POOL}
        </a>
        {" · "}
        <a
          className="underline"
          href={`${XLAYER.explorer}/address/${OPEN_POOL}`}
          target="_blank"
          rel="noreferrer"
        >
          {zh ? "官方池 BEM/TAPE" : "Official BEM/TAPE"} {OPEN_POOL}
        </a>
      </p>
    </section>
  );
}

function Cell({ k, v }: { k: string; v: string }) {
  return (
    <div className="border border-gold/40 bg-paper/40 px-2 py-2">
      <dt className="text-xs text-ink/50">{k}</dt>
      <dd className="mt-1 font-mono text-sm">{v}</dd>
    </div>
  );
}
