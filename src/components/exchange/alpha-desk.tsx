import { useEffect, useRef, useState, type ReactNode } from "react";
import { formatUnits } from "viem";
import {
  ALPHA_CLAIM_COST,
  ALPHA_CLAIM_HOURS,
  ALPHA_CLAIM_MIN,
  ALPHA_VOLUME_CAP,
  claimBlock,
  netPoints,
  spentAfterClaim,
  sumPoints,
  type ClaimBlock,
} from "@/lib/alpha";
import { readAlpha, refreshHold, type AlphaRead } from "@/lib/alpha-read";
import {
  DROP_ASSETS,
  approveData,
  claimData,
  deployDropData,
  deployScoreData,
  deployedAddress,
  dropAddress,
  fundData,
  noteDrop,
  noteScore,
  pointsToChain,
  readDrop,
  readPoints,
  scoreAddress,
  sendDeploy,
  sendDrop,
  touchData,
  waitDrop,
  type DropAsset,
  type DropView,
} from "@/lib/alpha-drop-chain";
import { readAlphaDrops, rememberAlphaDrop } from "@/lib/alpha-drop-book";
import { units, BSC_SAFE, XLAYER_SAFE } from "@/lib/bsc";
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

function why(block: ClaimBlock, zh: boolean): string {
  if (block === "low") return zh ? "积分不够。" : "Not enough points.";
  if (block === "taken") return zh ? "这个地址领过了。" : "This address already claimed.";
  if (block === "full") return zh ? "名额满了。" : "No seats left.";
  if (block === "empty") return zh ? "奖池不够这一份。" : "The pool cannot cover one claim.";
  return zh ? "奖池还没充入。积分没动。" : "The pool is empty. Points were not changed.";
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
  const [drop, setDrop] = useState<DropView | null>(null);
  const [busy, setBusy] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [funding, setFunding] = useState(false);
  const [err, setErr] = useState("");
  const [chainPts, setChainPts] = useState<number | null>(null);
  const [fold, setFold] = useState<"days" | "note" | null>(null);
  const [openRules, setOpenRules] = useState(false);
  const [assetId, setAssetId] = useState(0);
  const [eachText, setEachText] = useState("");
  const [slotsText, setSlotsText] = useState("50");
  const [minText, setMinText] = useState(String(ALPHA_CLAIM_MIN));
  const [costText, setCostText] = useState(String(ALPHA_CLAIM_COST));
  const rowRef = useRef<AlphaRead | null>(null);
  const asset = DROP_ASSETS[assetId] ?? DROP_ASSETS[0];
  useEffect(() => onAccount(setAccount), []);
  useEffect(() => {
    void readAlphaDrops()
      .then((book) => {
        noteDrop(56, book["56"].drop);
        noteDrop(196, book["196"].drop);
        noteScore(56, book["56"].score);
        noteScore(196, book["196"].score);
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    setRow(null);
    rowRef.current = null;
    setErr("");
    setFold(null);
  }, [account]);
  useEffect(() => {
    const chain = asset?.chain ?? 196;
    void readDrop(chain, account)
      .then(setDrop)
      .catch(() => setDrop(null));
  }, [account, asset?.chain]);
  useEffect(() => {
    if (!account) return;
    const id = window.setInterval(() => {
      const prev = rowRef.current;
      if (prev) {
        void refreshHold(account, prev)
          .then((next) => {
            rowRef.current = next;
            setRow(next);
          })
          .catch(() => {});
      }
      const chain = asset?.chain ?? 196;
      void readDrop(chain, account)
        .then(setDrop)
        .catch(() => {});
    }, 8_000);
    return () => window.clearInterval(id);
  }, [account, asset?.chain]);
  const gross = row ? sumPoints(row.days) : 0;
  const spent = drop?.spent ?? 0;
  const total = netPoints(gross, spent);
  const holdSum = row ? row.days.reduce((sum, day) => sum + day.holdPts, 0) : 0;
  const buySum = row ? row.days.reduce((sum, day) => sum + day.volPts, 0) : 0;
  const boughtUsd = row ? row.days.reduce((sum, day) => sum + day.tapeUsd + day.bemUsd + day.pairUsd, 0) : 0;
  const safe =
    !!account &&
    (account.toLowerCase() === BSC_SAFE.toLowerCase() || account.toLowerCase() === XLAYER_SAFE.toLowerCase());
  const gate = claimBlock({
    points: chainPts ?? 0,
    min: drop?.min ?? ALPHA_CLAIM_MIN,
    cost: drop?.cost ?? ALPHA_CLAIM_COST,
    taken: drop?.taken ?? false,
    filled: drop?.filled ?? 0,
    slots: drop?.slots ?? 0,
    remaining: drop?.remaining ?? 0n,
    each: drop?.each ?? 0n,
    live: drop?.live ?? false,
  });
  const run = () => {
    if (!account || busy) return;
    setBusy(true);
    setErr("");
    const chain = asset?.chain ?? 196;
    void (async () => {
      const score = scoreAddress(chain);
      if (score !== "0x0000000000000000000000000000000000000000") {
        const hash = await sendDrop(account, chain, score, touchData());
        await waitDrop(chain, hash);
        setChainPts(await readPoints(chain, account));
      } else {
        setChainPts(null);
      }
      const next = await readAlpha(account);
      rowRef.current = next;
      setRow(next);
    })()
      .catch(() => setErr(zh ? "链上没核对上。再点一次。" : "The chain did not answer. Tap again."))
      .finally(() => setBusy(false));
  };
  const claim = () => {
    if (!account || !drop || claiming) return;
    if (gate !== "ok") {
      setErr(why(gate, zh));
      return;
    }
    setClaiming(true);
    setErr("");
    const chain = drop.chain;
    void sendDrop(account, chain, dropAddress(chain), claimData())
      .then((hash) => waitDrop(chain, hash))
      .then(async () => {
        setDrop((prev) =>
          prev
            ? {
                ...prev,
                taken: true,
                spent: spentAfterClaim(prev.spent, prev.cost),
                filled: prev.filled + 1,
                remaining: prev.remaining > prev.each ? prev.remaining - prev.each : 0n,
              }
            : prev,
        );
        const next = await readDrop(chain, account).catch(() => null);
        if (next) setDrop(next);
      })
      .catch(() => setErr(zh ? "没领到。积分没动。" : "The claim did not land. Points were not changed."))
      .finally(() => setClaiming(false));
  };
  const fund = () => {
    if (!account || !asset || funding) return;
    try {
      const seats = Number(slotsText);
      if (!Number.isInteger(seats) || seats <= 0) throw new Error("seats");
      if (units(eachText, asset.decimals) * BigInt(seats) <= 0n) throw new Error("amount");
    } catch {
      setErr(zh ? "数量不对。" : "That amount is not valid.");
      return;
    }
    setFunding(true);
    setErr("");
    const chain = asset.chain;
    const seats = Number(slotsText);
    const min = Number(minText);
    const cost = Number(costText);
    void (async () => {
      let pool = dropAddress(chain);
      if (!drop?.live) {
        if (!Number.isFinite(min) || !Number.isFinite(cost) || min < cost || cost <= 0) throw new Error("points");
        let score = scoreAddress(chain);
        if (score === "0x0000000000000000000000000000000000000000") {
          const born = await sendDeploy(account, chain, deployScoreData(chain));
          score = await deployedAddress(chain, born);
          noteScore(chain, score);
          await rememberAlphaDrop({ data: { chain, hash: born } });
        }
        const each = units(eachText, asset.decimals);
        const hash = await sendDeploy(
          account,
          chain,
          deployDropData(asset.token, each, seats, pointsToChain(min), pointsToChain(cost), score),
        );
        pool = await deployedAddress(chain, hash);
        noteDrop(chain, pool);
        await rememberAlphaDrop({ data: { chain, hash } });
      }
      const amount = units(eachText, asset.decimals) * BigInt(seats);
      const approve = await sendDrop(account, chain, asset.token, approveData(pool, amount));
      await waitDrop(chain, approve);
      const paid = await sendDrop(account, chain, pool, fundData(amount));
      await waitDrop(chain, paid);
      setDrop(await readDrop(chain, account));
    })()
      .catch(() => setErr(zh ? "没充进去。" : "The deposit did not land."))
      .finally(() => setFunding(false));
  };
  const who = account ? `${account.slice(0, 6)}…${account.slice(-4)}` : "";
  const toggle = (key: "days" | "note") => setFold((cur) => (cur === key ? null : key));
  const prize = drop?.live ? formatUnits(drop.each, drop.decimals) : "—";
  const seats = Number(slotsText);
  const seatOk = Number.isInteger(seats) && seats > 0;
  let fundTotal = "";
  if (asset && seatOk && eachText.trim()) {
    try {
      fundTotal = formatUnits(units(eachText, asset.decimals) * BigInt(seats), asset.decimals);
    } catch {
      fundTotal = "";
    }
  }
  const status = !account
    ? zh ? "先登录" : "Log in"
    : !row
      ? zh ? "先验证资产" : "Verify first"
      : gate === "ok"
        ? zh ? `可领取，到账后扣 ${n(drop?.cost ?? ALPHA_CLAIM_COST)} 分` : `Eligible. A claim spends ${n(drop?.cost ?? ALPHA_CLAIM_COST)}`
        : gate === "taken"
          ? zh ? `已领取，已扣 ${n(spent)} 分` : `Claimed. ${n(spent)} points spent`
          : why(gate, zh);
  const progress = drop?.live && drop.slots > 0 ? Math.min(100, Math.round((drop.filled / drop.slots) * 100)) : 0;
  return (
    <section className="mx-auto grid w-full min-w-0 max-w-3xl gap-3 pb-24 lg:pb-0">
      <div className="rounded-xl border border-gold bg-card px-4 text-ink sm:px-5">
        <Fold title={zh ? "规则" : "Rules"} open={openRules} onToggle={() => setOpenRules((open) => !open)}>
          <RuleBoard zh={zh} />
        </Fold>
      </div>
      <div className="rounded-xl border border-gold bg-card px-4 py-5 text-ink sm:px-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm">ALPHA</p>
            <p className="text-xs text-ink/45">{zh ? "可用积分" : "Available points"}</p>
          </div>
          <button type="button" className="h-11 w-full rounded-md bg-ink px-4 text-sm text-paper disabled:opacity-40 sm:h-10 sm:w-auto" disabled={!account || busy} onClick={run}>
            {busy ? (zh ? "核对中" : "Checking") : zh ? "验证资产" : "Verify"}
          </button>
        </div>
        <p className="mt-4 font-mono text-4xl leading-none tracking-tight sm:text-5xl">{chainPts != null ? n(chainPts) : "—"}</p>
        <p className="mt-2 text-xs text-ink/45">
          {chainPts != null
            ? zh
              ? `${who} · 合约积分。页面估算 ${row ? n(total) : "—"}，领取只认合约。持仓要满 2 小时。`
              : `${who} · Contract score. Page estimate ${row ? n(total) : "—"}. A claim uses the contract. Holdings wait 2 hours.`
            : account
              ? zh ? "验证后，合约自己算这个钱包的积分" : "Verify to let the contract score this wallet"
              : zh ? "登录后验证" : "Log in, then verify"}
        </p>
        <div className="mt-4 grid grid-cols-3 gap-2">
          <Stat label={zh ? "持仓" : "Balance"} value={row ? n(holdSum) : "—"} />
          <Stat label={zh ? "买入" : "Volume"} value={row ? `${n(buySum)} · ${money(boughtUsd)}` : "—"} />
          <Stat label={zh ? "已消耗" : "Spent"} value={row ? n(spent) : "—"} />
        </div>
        {row ? (
          <div className="mt-3 grid gap-1 text-xs text-ink/55 sm:grid-cols-2">
            <p className="break-all">TAPE {row.tapeBal.toLocaleString("en-US", { maximumFractionDigits: 4 })} · {money(row.tapeUsd)}</p>
            <p className="break-all sm:text-right">BEM {row.bemBal.toLocaleString("en-US", { maximumFractionDigits: 4 })} · {money(row.bemUsd)}</p>
          </div>
        ) : null}
        {err ? <p className="mt-3 text-xs text-sell">{err}</p> : null}
      </div>

      <div className="rounded-xl border border-gold bg-card px-4 py-4 text-ink sm:px-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="flex min-w-0 items-center gap-3">
            <div className="grid size-10 shrink-0 place-items-center rounded-full bg-foil font-mono text-sm">
              {(drop?.symbol ?? "A").slice(0, 1)}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm">{zh ? "领取空投" : "Claim airdrop"}</p>
              <p className="text-xs leading-5 text-ink/50">{status}</p>
            </div>
          </div>
          <button
            type="button"
            className="h-11 w-full shrink-0 rounded-md bg-ink px-4 text-sm text-paper disabled:opacity-40 sm:h-10 sm:w-auto"
            disabled={!account || !row || claiming || gate !== "ok"}
            onClick={claim}
          >
            {claiming ? (zh ? "领取中" : "Claiming") : zh ? "领取" : "Claim"}
          </button>
        </div>
        <div className="mt-3 h-1 overflow-hidden rounded-full bg-foil">
          <div className="h-full bg-up" style={{ width: `${progress}%` }} />
        </div>
        <p className="mt-2 text-xs text-ink/45">
          {drop?.live
            ? zh
              ? `${drop.symbol} · 每人 ${prize} · 门槛 ${n(drop.min)} · 消耗 ${n(drop.cost)} · ${drop.filled}/${drop.slots}`
              : `${drop.symbol} · ${prize} each · min ${n(drop.min)} · cost ${n(drop.cost)} · ${drop.filled}/${drop.slots}`
            : zh
              ? `门槛 ${ALPHA_CLAIM_MIN} · 消耗 ${ALPHA_CLAIM_COST} · 奖池未充入，领取不会扣分`
              : `Min ${ALPHA_CLAIM_MIN} · cost ${ALPHA_CLAIM_COST} · pool is empty, a claim does not spend points`}
        </p>
      </div>

      {safe && asset ? (
      <div className="rounded-xl border border-gold bg-card px-4 py-4 text-ink sm:px-5">
        <p className="text-sm">{zh ? "项目方充值" : "Project deposit"}</p>
          <div className="mt-3 grid gap-2">
            <div className="flex flex-wrap gap-2">
              {DROP_ASSETS.map((item, index) => (
                <AssetChip key={`${item.chain}-${item.symbol}`} item={item} on={index === assetId} onPick={() => setAssetId(index)} />
              ))}
            </div>
            <label className="grid gap-1 text-xs text-ink/55">
              {zh ? "每人可得" : "Each wallet"}
              <input className="h-11 rounded-md border border-gold bg-paper px-3 text-sm text-ink" inputMode="decimal" value={eachText} onChange={(event) => setEachText(event.target.value)} />
            </label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <Field label={zh ? "名额" : "Seats"} value={slotsText} onChange={setSlotsText} />
              <Field label={zh ? "门槛" : "Min"} value={minText} onChange={setMinText} />
              <Field label={zh ? "消耗积分" : "Points"} value={costText} onChange={setCostText} />
            </div>
            <p className="text-xs text-ink/45">
              {fundTotal
                ? zh ? `共充入 ${fundTotal} ${asset.symbol}` : `Deposit ${fundTotal} ${asset.symbol}`
                : zh ? "填写每人数量和名额" : "Enter the amount and the seats"}
            </p>
            <button type="button" className="h-11 rounded-md bg-ink text-sm text-paper disabled:opacity-40" disabled={funding || !fundTotal} onClick={fund}>
              {funding
                ? zh ? "充值中" : "Depositing"
                : drop?.live
                  ? zh ? "充入奖池" : "Deposit"
                  : zh ? "部署并充入" : "Deploy and deposit"}
            </button>
          </div>
      </div>
      ) : null}

      <div className="rounded-xl border border-gold bg-card px-4 text-ink sm:px-5">
        {row ? (
          <Fold title={zh ? "十四天" : "Fourteen days"} open={fold === "days"} onToggle={() => toggle("days")}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[18rem] text-left text-xs">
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
                      <td className="py-1.5 pr-3 font-mono">{n(day.volPts)} · {money(day.tapeUsd + day.bemUsd + day.pairUsd)}</td>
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
      </div>
    </section>
  );
}

function RuleBoard({ zh }: { zh: boolean }) {
  const ladder = [
    ["0.5", "1", "1.5", "1", "1.8"],
    ["1", "2", "3", "2", "3.6"],
    ["2", "3", "4.5", "3", "5.4"],
    ["4", "4", "6", "4", "7.2"],
    ["8", "5", "7.5", "5", "9"],
    ["16", "6", "9", "6", "10.8"],
    ["32", "7", "10.5", "7", "12.6"],
    ["64", "8", "12", "8", "14.4"],
    ["128", "9", "13.5", "9", "16.2"],
    ["256", "10", "15", "10", "18"],
    ["512", "11", "16.5", "11", "19.8"],
    ["1024", "12", "18", "12", "20"],
    ["2048", "13", "19.5", "13", "20"],
  ];
  return (
    <div>
      <p className="mt-1 text-xs leading-5 text-ink/55">
        {zh
          ? "每天 = 持仓 + 买入 + 生态。总分是最近 14 个 UTC 日相加，最早的一天会掉出去。页面用的是现在的余额，不是每天 23:59 的快照。"
          : "A day is holding + buys + extras. The total is the last 14 UTC days. The page uses the balance now, not a 23:59 snapshot."}
      </p>

      <p className="mb-2 mt-4 text-xs text-up">{zh ? "持仓" : "Holdings"}</p>
      <div className="overflow-x-auto rounded-lg border border-gold/40">
        <table className="w-full text-left text-xs">
          <thead className="bg-foil text-ink/55">
            <tr>
              <th className="px-2 py-2 font-normal">{zh ? "美元" : "USD"}</th>
              <th className="px-2 py-2 font-normal">{zh ? "每日分" : "Points"}</th>
              <th className="px-2 py-2 font-normal">{zh ? "说明" : "Note"}</th>
            </tr>
          </thead>
          <tbody>
            {[
              ["< 5", "0", zh ? "当天买入分也是 0" : "That day's buys are 0", "text-sell"],
              ["≥ 5", "1", zh ? "要连续拿满 2 小时" : "Must sit for 2 hours", "text-ink"],
              ["≥ 20", "2", "—", "text-up"],
              ["≥ 100", "3", "—", "text-up"],
              ["≥ 500", "4", zh ? "封顶" : "Cap", "text-up"],
            ].map((row) => (
              <tr key={row[0]} className={`border-t border-gold/30 ${row[3]}`}>
                <td className="px-2 py-1.5 font-mono">{row[0]}</td>
                <td className="px-2 py-1.5 font-mono">{row[1]}</td>
                <td className="px-2 py-1.5 font-sans">{row[2]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="mb-2 mt-4 text-xs text-ink">{zh ? "买入" : "Buys"}</p>
      <p className="mb-2 text-xs leading-5 text-ink/50">
        {zh
          ? `只算买 TAPE、买 BEM。卖出不加分。0.5 美元起 1 分，金额每翻一倍加 1 分。当天买入分最多 ${ALPHA_VOLUME_CAP}。超过 80 笔，买入分打五折。30 分钟里，卖出超过该段买入一半的部分去掉。`
          : `Buys of TAPE and BEM only. A sale adds nothing. $0.5 is 1, and each doubling adds 1. Buy points stop at ${ALPHA_VOLUME_CAP}. More than 80 buys halves them. Inside 30 minutes, the part hedged past half is dropped.`}
      </p>
      <ul className="grid gap-2 sm:hidden">
        {ladder.map((row) => (
          <li key={row[0]} className="rounded-lg border border-gold/40 px-3 py-2">
            <p className="font-mono text-sm">${row[0]}</p>
            <p className="mt-1 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
              <span className="text-ink/55">{zh ? "基础" : "Base"} {row[1]}</span>
              <span className="text-up">TAPE {row[2]}</span>
              <span>BEM {row[3]}</span>
              <span className="text-sell">{zh ? "对" : "Pair"} {row[4]}</span>
            </p>
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto rounded-lg border border-gold/40 sm:block">
        <table className="w-full text-left text-xs">
          <thead>
            <tr>
              <th className="bg-foil px-2 py-2 font-normal text-ink/55">{zh ? "买入 $" : "Buy $"}</th>
              <th className="bg-foil px-2 py-2 font-normal text-ink/55">{zh ? "基础" : "Base"}</th>
              <th className="bg-up/15 px-2 py-2 font-normal text-up">TAPE ×1.5</th>
              <th className="bg-foil px-2 py-2 font-normal text-ink">BEM ×1</th>
              <th className="bg-sell/15 px-2 py-2 font-normal text-sell">{zh ? "对 ×1.8" : "Pair ×1.8"}</th>
            </tr>
          </thead>
          <tbody>
            {ladder.map((row) => (
              <tr key={row[0]} className="border-t border-gold/30">
                <td className="px-2 py-1.5 font-mono text-ink/70">{row[0]}</td>
                <td className="px-2 py-1.5 font-mono text-ink/55">{row[1]}</td>
                <td className="bg-up/10 px-2 py-1.5 font-mono text-up">{row[2]}</td>
                <td className="px-2 py-1.5 font-mono">{row[3]}</td>
                <td className="bg-sell/10 px-2 py-1.5 font-mono text-sell">{row[4]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-1 text-xs text-ink/45">
        {zh
          ? "对是从官方 TAPE 池转来的 TAPE。1024 美元以上，乘完如果超过 20，就记 20。X Layer 只读最近约 1 小时，BSC 约 2 万个区块。"
          : "Pair means TAPE received from the official pool. Above $1024, a product over 20 is stored as 20. X Layer covers about the last hour. BSC covers about 20,000 blocks."}
      </p>

      <p className="mb-2 mt-4 text-xs text-up">{zh ? "生态" : "Extras"}</p>
      <div className="overflow-x-auto rounded-lg border border-gold/40">
        <table className="w-full text-left text-xs">
          <thead className="bg-foil text-ink/55">
            <tr>
              <th className="px-2 py-2 font-normal">{zh ? "条件" : "If"}</th>
              <th className="px-2 py-2 font-normal">{zh ? "每天" : "A day"}</th>
            </tr>
          </thead>
          <tbody>
            {[
              [zh ? "NAND、LATCH，或已开工电路" : "NAND, LATCH, or a started circuit", "+0.5"],
              [zh ? "Punk 普通" : "Punk, common", "+0.5"],
              [zh ? "Punk 少见" : "Punk, uncommon", "+1"],
              [zh ? "Punk 稀有、史诗、传说" : "Punk, rare and above", "+1.5"],
              [zh ? "红包任务" : "A red-packet task", zh ? "规则是 +3，这页记 0" : "The rule is +3. This page scores 0"],
            ].map((row) => (
              <tr key={row[0]} className="border-t border-gold/30">
                <td className="px-2 py-1.5">{row[0]}</td>
                <td className="px-2 py-1.5 font-mono text-up">{row[1]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-1 text-xs text-ink/45">{zh ? "持仓是 0 也加生态分。只取最高的那张 Punk。关联钱包没有合并。" : "Extras still count at zero holdings. Only the highest Punk counts. Linked wallets are not merged."}</p>

      <p className="mb-2 mt-4 text-xs text-ink">{zh ? "十四天例子" : "Fourteen-day examples"}</p>
      <ul className="grid gap-2 sm:hidden">
        {[
          [zh ? "轻度" : "Light", "$10", "$2 TAPE", "1", "4.5", "0", "5.5", "77"],
          [zh ? "普通" : "Regular", "$30", "$8 TAPE", "2", "7.5", "0", "9.5", "133"],
          [zh ? "活跃" : "Active", "$80", "$32 TAPE", "2", "10.5", "0.5", "13", "182"],
          [zh ? "大户" : "Large", "$200", "$128 TAPE", "3", "13.5", "1.5", "18", "252"],
          [zh ? "矿工" : "Miner", "$50", "$16 TAPE", "2", "9", "0.5", "11.5", "161"],
          [zh ? "只拿着" : "Hold only", "$50", "$0", "2", "0", "0", "2", "28"],
          [zh ? "不拿够" : "Under $5", "$0", "$50", "0", "0", "0", "0", "0"],
        ].map((row) => (
          <li key={row[0]} className="rounded-lg border border-gold/40 px-3 py-2 text-xs">
            <p className="text-sm">{row[0]}</p>
            <p className="mt-1 text-ink/55">{zh ? "持仓" : "Hold"} <span className="font-mono text-up">{row[1]}</span> · {zh ? "每天买" : "Buys"} <span className="font-mono">{row[2]}</span></p>
            <p className="mt-1 font-mono">
              <span className="text-up">{row[3]}</span>
              <span className="text-ink/40"> / </span>
              {row[4]}
              <span className="text-ink/40"> / </span>
              <span className="text-sell">{row[5]}</span>
              <span className="text-ink/40"> → </span>
              {row[6]}
              <span className="text-ink/40"> · 14d </span>
              {row[7]}
            </p>
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto rounded-lg border border-gold/40 sm:block">
        <table className="w-full min-w-[36rem] text-left text-xs">
          <thead className="bg-foil text-ink/55">
            <tr>
              {(zh ? ["类型", "持仓", "每天买入", "持仓", "买入", "生态", "每天", "14 天"] : ["Who", "Hold", "Daily buy", "Hold", "Buy", "Extra", "Day", "14 days"]).map((head) => (
                <th key={head} className="px-2 py-2 font-normal">{head}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[
              [zh ? "轻度" : "Light", "$10", "$2 TAPE", "1", "4.5", "0", "5.5", "77"],
              [zh ? "普通" : "Regular", "$30", "$8 TAPE", "2", "7.5", "0", "9.5", "133"],
              [zh ? "活跃" : "Active", "$80", "$32 TAPE", "2", "10.5", "0.5", "13", "182"],
              [zh ? "大户" : "Large", "$200", "$128 TAPE", "3", "13.5", "1.5", "18", "252"],
              [zh ? "矿工" : "Miner", "$50", "$16 TAPE", "2", "9", "0.5", "11.5", "161"],
              [zh ? "只拿着" : "Hold only", "$50", "$0", "2", "0", "0", "2", "28"],
              [zh ? "不拿够" : "Under $5", "$0", "$50", "0", "0", "0", "0", "0"],
            ].map((row) => (
              <tr key={row[0]} className="border-t border-gold/30">
                <td className="px-2 py-1.5">{row[0]}</td>
                <td className="px-2 py-1.5 font-mono text-up">{row[1]}</td>
                <td className="px-2 py-1.5 font-mono">{row[2]}</td>
                <td className="bg-up/10 px-2 py-1.5 font-mono text-up">{row[3]}</td>
                <td className="px-2 py-1.5 font-mono">{row[4]}</td>
                <td className="bg-sell/10 px-2 py-1.5 font-mono text-sell">{row[5]}</td>
                <td className="px-2 py-1.5 font-mono">{row[6]}</td>
                <td className="px-2 py-1.5 font-mono">{row[7]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-1 text-xs text-ink/45">
        {zh
          ? "普通用户连续 14 天每天 9.5，合计 133。第 15 天起如果只剩持仓 2 分，总分变 125.5，之后每天少 7.5，第 28 天剩 28。"
          : "Fourteen days at 9.5 is 133. From day 15, if only 2 holding points remain, the total is 125.5, then falls 7.5 a day, and is 28 on day 28."}
      </p>

      <p className="mb-2 mt-4 text-xs text-sell">{zh ? "兑换" : "Claim"}</p>
      <div className="overflow-x-auto rounded-lg border border-gold/40">
        <table className="w-full text-left text-xs">
          <tbody>
            {[
              [zh ? "门槛" : "Minimum", String(ALPHA_CLAIM_MIN)],
              [zh ? "每次消耗" : "Each claim", String(ALPHA_CLAIM_COST)],
              [zh ? "确认" : "Confirm", zh ? `${ALPHA_CLAIM_HOURS} 小时。过了不退分` : `${ALPHA_CLAIM_HOURS} hours. No refund`],
              [zh ? "没成功" : "If it fails", zh ? "不扣分，也不打币" : "No points spent, no coins sent"],
              [zh ? "充值" : "Deposit", zh ? "只有多签。奖池还没放上时，按钮不会打币" : "Multisig only. Until the pool is on chain, the button sends nothing"],
            ].map((row) => (
              <tr key={row[0]} className="border-t border-gold/30 first:border-t-0">
                <td className="px-2 py-1.5 text-ink/55">{row[0]}</td>
                <td className="px-2 py-1.5 font-mono text-sell">{row[1]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-foil px-3 py-2">
      <p className="text-xs text-ink/45">{label}</p>
      <p className="mt-1 font-mono text-lg">{value}</p>
    </div>
  );
}

function AssetChip({ item, on, onPick }: { item: DropAsset; on: boolean; onPick: () => void }) {
  return (
    <button type="button" className={`h-11 rounded-md px-3 text-xs ${on ? "bg-foil text-ink" : "text-ink/60"}`} onClick={onPick}>
      {item.chain === 56 ? "BSC" : "X"} {item.symbol}
    </button>
  );
}

function Field({ label, value, onChange }: { label: string; value: string; onChange: (next: string) => void }) {
  return (
    <label className="grid gap-1 text-xs text-ink/55">
      {label}
      <input className="h-11 border border-gold bg-card px-2 text-sm text-ink" inputMode="decimal" value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}
