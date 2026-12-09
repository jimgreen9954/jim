import { useEffect, useState } from "react";
import { formatUnits } from "viem";
import { BSC, connectBsc } from "@/lib/bsc";
import { readTaiRelease, redeemTai, buyReleasedTai, TAI_INSTANT_BPS, TAI_POOL, TAI_TOKEN, TAI_UNLOCK_DAYS } from "@/lib/tai-official";

export function TaiSpotNotice({
  zh,
  open,
  onClose,
}: {
  zh: boolean;
  open: boolean;
  onClose: () => void;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/55 p-3 sm:items-center" onMouseDown={onClose}>
      <div
        className="w-full max-w-md border border-gold bg-card p-5"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <p className="text-[11px] tracking-[0.22em] text-gold">TAI · TapeAI</p>
        <h2 className="mt-2 font-display text-3xl italic">{zh ? "这笔现货按内盘成交" : "This spot uses the inner pool"}</h2>
        <p className="mt-3 text-sm leading-6 text-ink/80">
          {zh
            ? `现货走内盘池 ${TAI_POOL.slice(0, 6)}…${TAI_POOL.slice(-4)}，代币是 ${TAI_TOKEN.slice(0, 6)}…${TAI_TOKEN.slice(-4)}。买入资金的 ${TAI_INSTANT_BPS / 100}% 马上买成 TAI。其余 ${100 - TAI_INSTANT_BPS / 100}% 留在池里，按 ${TAI_UNLOCK_DAYS} 天释放。释放不会过期，在本页领取后才会再买成 TAI。卖出不受这条例限制。永续账本已在链上，开仓、平仓只扣你自己的 USDT，别人转不走。`
            : `Spot uses the inner pool ${TAI_POOL.slice(0, 6)}…${TAI_POOL.slice(-4)}. The token is ${TAI_TOKEN.slice(0, 6)}…${TAI_TOKEN.slice(-4)}. ${TAI_INSTANT_BPS / 100}% of a buy is filled now. The other ${100 - TAI_INSTANT_BPS / 100}% vests over ${TAI_UNLOCK_DAYS} days and does not expire. Claiming it here buys the released budget into TAI. A sell is not on this schedule. The perpetual book is on chain. Opens and closes pull only your own USDT.`}
        </p>
        <button type="button" className="mt-4 h-11 w-full bg-ink text-sm text-paper" onClick={onClose}>
          {zh ? "我已知悉，进入交易" : "I understand"}
        </button>
      </div>
    </div>
  );
}

export function TaiRelease({
  zh,
  account,
}: {
  zh: boolean;
  account: string | null;
}) {
  const [released, setReleased] = useState<bigint | null>(null);
  const [pending, setPending] = useState<bigint | null>(null);
  const [tai, setTai] = useState<bigint | null>(null);
  const [live, setLive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!account) {
      setReleased(null);
      setPending(null);
      setTai(null);
      setLive(false);
      return;
    }
    let dead = false;
    readTaiRelease(account)
      .then((row) => {
        if (dead) return;
        setReleased(row.released);
        setPending(row.pending);
        setTai(row.tai);
        setLive(row.graduated);
      })
      .catch(() => {
        if (!dead) {
          setReleased(null);
          setPending(null);
          setTai(null);
          setLive(false);
        }
      });
    return () => {
      dead = true;
    };
  }, [account, note]);

  const claim = async () => {
    if (!account) {
      setNote(zh ? "先连接钱包。这一步不会弹出交易。" : "Connect a wallet first. Nothing was sent.");
      return;
    }
    if (released == null || pending == null || tai == null) {
      setNote(zh ? "数量还在读取。读完再点。" : "Still reading the amounts. Tap again when they load.");
      return;
    }
    setBusy(true);
    setNote(zh ? "正在切到 BSC。" : "Switching to BSC.");
    try {
      const from = await connectBsc();
      const row = await readTaiRelease(from);
      setReleased(row.released);
      setPending(row.pending);
      setTai(row.tai);
      setLive(row.graduated);
      const dust = 10_000n;
      if (!row.graduated) {
        if (row.released < dust) {
          setNote(
            zh
              ? "没有发出交易。池子还没毕业，TAI 领不进钱包。买入用上面的买入，付 USDT。池子里的 TAI 用上面的卖出。"
              : "Nothing was sent. The pool has not graduated, so TAI stays in the pool. Buy with USDT above. Sell the held TAI from the ticket.",
          );
          return;
        }
        setNote(zh ? "用已释放的 BEM 再买 TAI。请在钱包里确认。这一步不会领进钱包。" : "Buying TAI with the released BEM. Confirm in the wallet. It does not move TAI into the wallet.");
        await buyReleasedTai(from, row.released);
        const after = await readTaiRelease(from);
        setReleased(after.released);
        setPending(after.pending);
        setTai(after.tai);
        setLive(after.graduated);
        setNote(
          zh
            ? "已释放的 BEM 已经买成 TAI，还在池子里。池子没毕业，领不进钱包。卖出用上面的卖出。"
            : "The released BEM bought TAI inside the pool. It cannot move to the wallet until graduation. Sell it from the ticket.",
        );
        return;
      }
      if (row.released <= 0n && row.tai <= 0n) {
        setNote(zh ? "没有已释放的 BEM，也没有可领的 TAI。" : "No released BEM, and no TAI to claim.");
        return;
      }
      if (row.released >= dust) {
        setNote(zh ? "用已释放的 BEM 买入 TAI。请在钱包里确认。" : "Buying TAI with the released BEM. Confirm it in the wallet.");
        await buyReleasedTai(from, row.released);
      }
      const after = await readTaiRelease(from);
      setReleased(after.released);
      setPending(after.pending);
      setTai(after.tai);
      setLive(after.graduated);
      if (after.tai > 0n) {
        setNote(zh ? "把 TAI 领进钱包余额。请再确认一次。" : "Moving the TAI into the wallet. Confirm once more.");
        await redeemTai(from, after.tai);
        const done = await readTaiRelease(from);
        setReleased(done.released);
        setPending(done.pending);
        setTai(done.tai);
        setLive(done.graduated);
        setNote(zh ? "TAI 已进入钱包余额，可以卖出。" : "The TAI is in the wallet balance. It can be sold.");
        return;
      }
      setNote(zh ? "没有新的可领。" : "Nothing new to claim.");
    } catch (err) {
      const message = err instanceof Error ? `${err.message} ${"cause" in err ? String((err as { cause?: unknown }).cause ?? "") : ""}` : "";
      if (/0xd66173a5|NotGraduated/i.test(message)) {
        setNote(zh ? "池子还没毕业，领不进钱包。币没有动。买入付 USDT，卖出用上面的卖出。" : "The pool has not graduated, so this cannot move into the wallet. Nothing moved.");
      } else if (/0xb3aa8d3c|InsufficientRelease/i.test(message)) {
        setNote(zh ? "已释放的 BEM 不够再买。未释放的要等时间到。没有发出去。" : "Not enough released BEM to buy. The rest is still vesting. Nothing was sent.");
      } else if (message === "empty") {
        setNote(zh ? "数量是 0，没有发出去。" : "The amount is zero. Nothing was sent.");
      } else {
        setNote(zh ? "没有发出去。钱包里的币没有动。" : "Nothing was sent. The funds stayed in the wallet.");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-2 border border-gold/40 px-2 py-2 text-[12px] leading-5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-ink/50">{zh ? "已释放" : "Released"}</span>
        <span className="font-mono">{released == null ? "—" : `${formatUnits(released, BSC.bemDecimals)} BEM`}</span>
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="text-ink/50">{zh ? "未释放" : "Vesting"}</span>
        <span className="font-mono">{pending == null ? "—" : `${formatUnits(pending, BSC.bemDecimals)} BEM`}</span>
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="text-ink/50">{zh ? "可卖" : "Can sell"}</span>
        <span className="font-mono">{tai == null ? "—" : `${formatUnits(tai, 18)} TAI`}</span>
      </div>
      <button
        type="button"
        disabled={busy}
        onClick={claim}
        className="mt-2 h-9 w-full bg-ink text-sm text-paper disabled:opacity-40"
      >
        {zh ? (live ? "领取并买入 TAI" : "用已释放的 BEM 再买") : live ? "Claim and buy TAI" : "Buy with released BEM"}
      </button>
      {released === 0n && tai === 0n ? (
        <p className="mt-1 text-ink/70">
          {zh
            ? "已释放是现在就能再买 TAI 的 BEM。未释放还没到期。可卖是已经买好、还在池子里、可以直接卖的 TAI。"
            : "Released BEM can buy more TAI now. Vesting has not unlocked. Can sell is TAI already in the pool."}
        </p>
      ) : null}
      {!live && tai != null && tai > 0n ? (
        <p className="mt-1 text-ink/70">
          {zh
            ? "池子还没毕业，可卖的 TAI 领不进钱包。点上面的卖出就能卖。买入付 USDT。"
            : "The pool has not graduated, so this TAI cannot be claimed. Sell it with the button above. Buys pay USDT. Do not use the button below to claim."}
        </p>
      ) : null}
      {note ? <p className="mt-1 text-ink/70">{note}</p> : null}
    </div>
  );
}
