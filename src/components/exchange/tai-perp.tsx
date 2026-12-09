import { useState } from "react";
import { fundTaiInsurance, taiBookAddr } from "@/lib/tai-ship";

function short(addr: string) {
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

/** The book is already on chain. This only adds insurance while the balance is still zero. */
export function TaiPerpGate({
  zh,
  account,
  insured,
}: {
  zh: boolean;
  account: string | null;
  insured: bigint | null;
  onBook?: (book: string) => void;
  hideWhenLive?: boolean;
}) {
  const book = taiBookAddr();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [amt, setAmt] = useState("");

  const fund = async () => {
    if (!account || busy) return;
    const n = Number(amt);
    if (!(n > 0)) {
      setNote(zh ? "先填写要打进账本的 USDT。" : "Enter the USDT to add as insurance.");
      return;
    }
    setBusy(true);
    setNote("");
    try {
      await fundTaiInsurance(account, n);
      setNote(zh ? "保险金已提交。这笔 USDT 不能再取出。开仓额度是保险金的 20 倍，上限 3000。" : "Insurance is submitted. It cannot be withdrawn. Open room is 20× insurance, capped at 3000.");
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      setNote(
        message === "more"
          ? zh
            ? "授权还差一点。到授权页把 USDT 授给这本账本。不会把授权打成 0。"
            : "The allowance is short. Grant USDT to this book on the allow page. It is not reset to 0."
          : zh
            ? "保险金没有打进去。"
            : "Insurance was not added.",
      );
    } finally {
      setBusy(false);
    }
  };

  if (!book || insured !== 0n) return null;

  return (
    <div className="border border-gold bg-card px-3 py-3 text-sm leading-6">
      <p className="text-[11px] tracking-[0.18em] text-gold">TAI · TapeAI</p>
      <p className="mt-1 text-ink/80">
        {zh
          ? `账本 ${short(book)} 已在链上。开仓、平仓、补保证金都只扣你自己的 USDT。保险金现在是 0，打进去之后才能开仓，而且不能再取出。`
          : `Book ${short(book)} is on chain. Opens, closes and added margin pull only your own USDT. Insurance is 0, so opens wait until it is funded, and it cannot be withdrawn.`}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input
          value={amt}
          onChange={(event) => setAmt(event.target.value)}
          inputMode="decimal"
          placeholder={zh ? "保险金 USDT" : "Insurance USDT"}
          className="h-11 w-36 border border-gold bg-paper px-2"
        />
        <button type="button" className="h-11 bg-ink px-4 text-sm text-paper" disabled={busy} onClick={() => void fund()}>
          {zh ? "打入保险金" : "Add insurance"}
        </button>
      </div>
      {note ? <p className="mt-2 text-xs text-ink/70">{note}</p> : null}
    </div>
  );
}