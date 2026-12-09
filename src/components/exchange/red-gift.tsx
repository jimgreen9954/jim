import { useEffect, useRef, useState, type ReactNode } from "react";
import { currentAccount } from "@/lib/wallet";
import { formatUnits, parseUnits } from "viem";
import {
  GIFT_ASSETS,
  buyPreview,
  claimRed,
  fundRed,
  giftDeployer,
  giftTasks,
  giftText,
  noteClaim,
  readClaimed,
  readMyClaims,
  type ClaimRow,
  meetsVolume,
  packetOf,
  readAssetVolume,
  readRed,
  readSpawned,
  openAnother,
  prizeOfRed,
  allowTaiPerpCode,
  boothReady,
  sellPreview,
  setRedRule,
  sgClock,
  sgDay,
  taskAsset,
  taskLine,
  taskStake,
  tradeRed,
  tradedNow,
  perpNoted,
  perpRedState,
  perpStampFault,
  walletHold,
  withdrawRed,
  type GiftAsset,
  type GiftChain,
  type GiftLane,
  type RedRule,
} from "@/lib/red-packet";
import { currentChain, ensureProvider, onChain, switchDeskChain } from "@/lib/wallet";
import { TxPending } from "@/lib/chain-marks";

function blockReason(
  rule: RedRule,
  used: boolean,
  vol: { spot: number; perp: number },
  zh: boolean,
): string | null {
  if (!rule.deployed) return zh ? "链上没有代码" : "No code";
  if (rule.mode !== 0) return zh ? "旧随机红包已停。页面不再领取。" : "Old random packets are stopped. This page will not claim one.";
  if (!rule.ready || !rule.asset) return zh ? "已部署，去创建活动" : "Deployed. Create the game";
  if (rule.spotNeed === 0n && rule.perpNeed === 0n)
    return zh ? "部署者还没写交易量" : "No volume rule";
  if (used) return zh ? "今天已经参加过" : "Already joined today";
  if (!meetsVolume(rule.gate, rule.spotNeed, rule.perpNeed, vol))
    return zh ? "交易量还没到" : "Volume is short";
  if (rule.dayCap > 0n && rule.claimedToday >= rule.dayCap)
    return zh ? "今天名额满了" : "Today is full";
  if (rule.balance < rule.fixedAmt)
    return zh ? "池子不够这一份" : "Pool is short";
  if (rule.balance === 0n) return zh ? "池子是空的" : "Pool is empty";
  return null;
}

function blankRule(chain: GiftChain, lane: GiftLane): RedRule {
  return {
    chain,
    lane,
    address: packetOf(chain, lane),
    deployed: false,
    token: "0x0000000000000000000000000000000000000000",
    mode: 0,
    fixedAmt: 0n,
    lo: 0n,
    hi: 0n,
    packetsLeft: 0n,
    dayCap: 0n,
    spotNeed: 0n,
    perpNeed: 0n,
    gate: chain === "bsc" ? 1 : 0,
    endsAt: 0n,
    credit: 0n,
    maker: "0x0000000000000000000000000000000000000000",
    claimedToday: 0n,
    balance: 0n,
    lastDay: 0n,
    tradedDay: 0n,
    prizeOf: 0n,
    ready: false,
    asset: null,
  };
}

const SLOTS: { chain: GiftChain; lane: GiftLane }[] = [
  { chain: "xlayer", lane: "official" },
  { chain: "bsc", lane: "official" },
  { chain: "xlayer", lane: "volunteer" },
  { chain: "bsc", lane: "volunteer" },
];

export function RedGift({
  account,
  zh,
  forceOpen = false,
  onIdle,
}: {
  account: string | null;
  zh: boolean;
  forceOpen?: boolean;
  onIdle?: () => void;
}) {
  const [open, setOpen] = useState(forceOpen);
  const [books, setBooks] = useState<RedRule[]>(
    SLOTS.map((slot) => blankRule(slot.chain, slot.lane)),
  );
  const [seen, setSeen] = useState(false);
  const [miss, setMiss] = useState({ bsc: false, xlayer: false });
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [bad, setBad] = useState(false);
  const [pop, setPop] = useState<{ name: string; amount: string } | null>(null);
  const [lane, setLane] = useState<GiftLane>("volunteer");
  const [assetId, setAssetId] = useState("usdt");
  const [fixedText, setFixedText] = useState("1");
  const [packets, setPackets] = useState("10");
  const [spotText, setSpotText] = useState("0.01");
  const [perpText, setPerpText] = useState("100");
  const [gate, setGate] = useState(0);
  const [taskId, setTaskId] = useState("bem");
  const [life, setLife] = useState(86_400);
  const [pick, setPick] = useState<GiftChain>(() => (currentChain() === 196 ? "xlayer" : "bsc"));
  const [deskOn, setDeskOn] = useState(true);
  const [tab, setTab] = useState<"send" | "claim">("claim");
  const [info, setInfo] = useState<string | null>(null);
  const [seal, setSeal] = useState<RedRule | null>(null);
  const [boom, setBoom] = useState(false);
  const [logStamp, setLogStamp] = useState(0);
  const [paid, setPaid] = useState<Record<string, bigint | null>>({});
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const [self, setSelf] = useState(account);
  useEffect(() => setSelf(account), [account]);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => window.clearInterval(id);
  }, []);
  const day = sgDay();
  useEffect(() => {
    return onChain((id) => {
      if (id === 56) setPick("bsc");
      if (id === 196) setPick("xlayer");
    });
  }, []);
  useEffect(() => {
    let dead = false;
    setDeskOn(true);
    void boothReady(pick)
      .then((on) => {
        if (!dead) setDeskOn(on);
      })
      .catch(() => {
        if (!dead) setDeskOn(false);
      });
    return () => {
      dead = true;
    };
  }, [pick, logStamp]);
  const officialHere = Boolean(self && giftDeployer(pick).toLowerCase() === self.toLowerCase());
  useEffect(() => {
    if (!officialHere && lane === "official") setLane("volunteer");
  }, [officialHere, lane]);

  const pullGen = useRef(0);
  const flying = useRef(false);
  const reload = () => {
    if (flying.current) return;
    flying.current = true;
    const gen = ++pullGen.current;
    void Promise.all([
      Promise.all(
        SLOTS.map((slot) =>
          readRed(slot.chain, account, slot.lane).catch(() => blankRule(slot.chain, slot.lane)),
        ),
      ),
      readSpawned("xlayer", account).then((rows) => ({ ok: true as const, rows })).catch(() => ({ ok: false as const, rows: [] as RedRule[] })),
      readSpawned("bsc", account).then((rows) => ({ ok: true as const, rows })).catch(() => ({ ok: false as const, rows: [] as RedRule[] })),
    ]).then(([slots, xlayer, bsc]) => {
      if (gen !== pullGen.current) return;
      setBooks((prev) => {
        const rows: RedRule[] = [];
        const seenAddr = new Set<string>();
        const take = (list: RedRule[]) => {
          for (const row of list) {
            const key = row.address.toLowerCase();
            if (seenAddr.has(key)) continue;
            seenAddr.add(key);
            if (row.maker && giftDeployer(row.chain).toLowerCase() === row.maker.toLowerCase())
              row.lane = "official";
            rows.push(row);
          }
        };
        take(xlayer.ok ? xlayer.rows : prev.filter((row) => row.chain === "xlayer"));
        take(bsc.ok ? bsc.rows : prev.filter((row) => row.chain === "bsc"));
        take(slots);
        return rows;
      });
      setMiss({ bsc: !bsc.ok, xlayer: !xlayer.ok });
      setSeen(true);
    }).finally(() => {
      flying.current = false;
    });
  };

  useEffect(() => {
    if (!open) return;
    reload();
    const id = window.setInterval(reload, 12_000);
    return () => window.clearInterval(id);
  }, [open, account]);
  useEffect(() => {
    const rows = books.filter((book) => book.ready && book.asset);
    if (!rows.length) return;
    let dead = false;
    void Promise.all(
      rows.map(async (book) => {
        const n = await readClaimed(book.chain, book.address, book.balance).catch(() => null);
        return [book.address, n] as const;
      }),
    ).then((list) => {
      if (dead) return;
      setPaid((prev) => {
        const next = { ...prev };
        for (const [addr, n] of list) if (n != null) next[addr] = n;
        return next;
      });
    });
    return () => {
      dead = true;
    };
  }, [books, open]);

  const who = async () => {
    const eth = await ensureProvider();
    let rows = (await eth.request({ method: "eth_accounts" })) as string[];
    if (!rows[0]) {
      rows = (await eth.request({ method: "eth_requestAccounts" })) as string[];
      if (!rows[0]) throw new Error("nowallet");
      setSelf(rows[0]);
      throw new Error("connected");
    }
    if (!rows[0]) throw new Error("nowallet");
    setSelf(rows[0]);
    return rows[0];
  };

  const run = async (job: () => Promise<"cheer" | "ok" | void>) => {
    setBusy(true);
    setBad(false);
    setNote("");
    try {
      const kind = await job();
      if (kind === "cheer" || kind === "ok") return;
      setNote("");
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      const detail = `${message} ${String((err as { cause?: unknown }).cause ?? "")}`;
      const calm =
        message === "connected" ||
        message === "switched" ||
        message === "approve" ||
        message === "booth" ||
        message === "stamped" ||
        message === "hold";
      setBad(!calm);
      if (calm && message === "connected")
        setNote(
          zh
            ? "钱包已连接。请再点一次刚才的按钮。这一次没有扣钱。"
            : "The wallet is connected. Tap the same button once more. Nothing was spent.",
        );
      else if (message === "switched")
        setNote(
          zh
            ? "已经换成这条链。请再点一次刚才的按钮。这一次没有扣钱。"
            : "The chain is switched. Tap the same button once more. Nothing was spent.",
        );
      else if (message === "approve")
        setNote(
          zh
            ? "授权已提交。请等它完成，再点一次。这一次还没有交易，也还没有领取。"
            : "The approval was sent. Wait for it, then tap once more. Nothing was traded or claimed.",
        );
      else if (message === "oldperp")
        setNote(
          zh
            ? "这一份合约任务红包已停。发出的时候把已经平掉的旧仓也算进去了，不能再领。创建人可以取回还没领的奖金。"
            : "This perpetual red packet is stopped. It counted a position that was already closed, so it cannot be claimed. The creator can take back what is left.",
        );
      else if (message === "begin")
        setNote(
          zh
            ? "红包没有打进奖池。请确认奖金余额够这一份，并授权给这份新红包。不会把旧授权改成 0。"
            : "The prize did not enter the packet. Check the balance and allow this new packet. An old allowance is not reset to zero.",
        );
      else if (message === "stamp")
        setNote(
          zh
            ? "成交记录还没允许这一版。合约任务红包先不能新开。"
            : "This version is not allowed on the fill record yet. A perpetual red packet cannot be opened.",
        );
      else if (message === "tai-stamp")
        setNote(
          zh
            ? "TAI 合约红包用的是单独一版。多签还没允许这一版，所以还开不了。BEM 和 UP 不受影响。连上多签后，在创建页点「允许 TAI 这一版」。"
            : "The TAI perp packet is a separate version. The multisig has not allowed it yet, so it cannot open. BEM and UP are unchanged. Connect the multisig and tap Allow this TAI version.",
        );
      else if (message === "safe")
        setNote(zh ? "只有这条链的多签可以放上。" : "Only this chain's multisig can place it.");
      else if (message === "template")
        setNote(
          zh
            ? "这口红包不是本站核对过的合约。没有授权，也没有打钱。"
            : "This red packet is not a contract this site has checked. Nothing was approved and nothing was sent.",
        );
      else if (message === "booth") {
        setDeskOn(true);
        setNote(
          zh
            ? "发布台已经放上。请再点一次「确认打入」，奖金才会进奖池。"
            : "The desk is in place. Tap Confirm once more. Only then does the prize enter the pool.",
        );
      }
      else if (message === "hold")
        setNote(
          zh
            ? "已登记，请保持仓位，5 分钟后再点领取。提前平仓，这张仓就作废。这一次还没有奖金。"
            : "Noted. Keep the position open and claim after 5 minutes. If you close it first, this fill is void. No prize moved this time.",
        );
      else if (message === "stamped")
        setNote(
          zh
            ? "做多盖章后，再点一次领取，奖金才会进入这个钱包。只开仓不算盖章。"
            : "After the long is stamped, tap Claim once more. Only then does the prize enter this wallet. Opening a position is not a stamp.",
        );
      else if ((err as { code?: number }).code === 4001 || /user rejected|denied/i.test(detail))
        setNote(
          zh
            ? "你取消了钱包确认。这笔没有发出，资产没有变动。"
            : "You cancelled the wallet. Nothing was sent.",
        );
      else if (err instanceof TxPending || detail.includes("pending"))
        setNote(
          zh
            ? "钱包窗口正在弹出。请在窗口里点确认，不要重复点击。"
            : "The wallet window is opening. Confirm it there, and do not tap again.",
        );
      else if (detail.includes("nowallet"))
        setNote(zh ? "请先连接钱包，再继续。" : "Connect a wallet first.");
      else if (detail.includes("deployer") || message === "safe")
        setNote(
          zh
            ? "官方红包只能由该链的部署地址创建。"
            : "Only this chain's deployer can create an official packet.",
        );
      else if (message.startsWith("day") || message === "traded")
        setNote(
          zh
            ? "这个红包你今天已经领过。其他新红包仍可参加。"
            : "You already claimed this packet today. A new packet is still open.",
        );
      else if (message === "empty")
        setNote(
          zh ? "奖金池不够这一份，暂时不能领取。" : "The prize pool cannot cover this packet.",
        );
      else if (message === "cap")
        setNote(
          zh
            ? "今天的名额已经用完。创建人可以重新开放领取。"
            : "Today's places are full. The creator can open them again.",
        );
      else if (message === "rule")
        setNote(zh ? "创建人还没有写好活动规则。" : "The creator has not saved the rules.");
      else if (message === "dust")
        setNote(
          zh
            ? "池里还留着上一种资产。先领完，再换成新的。"
            : "The pool still holds the previous asset. Claim it before switching.",
        );
      else if (message === "packets")
        setNote(zh ? "请填写这一轮可以领几个人。" : "Enter how many people can claim this round.");
      else if (message === "fund")
        setNote(
          zh
            ? "奖金没有进入奖池。请再点一次确认。"
            : "The prize did not enter the pool. Confirm again.",
        );
      else if (message === "amount")
        setNote(
          zh
            ? "金额或人数不正确。请检查后再确认。"
            : "The amount or the number of people is not valid.",
        );
      else if (message === "early")
        setNote(
          zh
            ? "领取期限还没结束，未领的奖金还不能取回。"
            : "The claim window is still open, so the remainder cannot be taken back yet.",
        );
      else if (message === "late")
        setNote(zh ? "领取期限已过，这个红包不能再领。" : "The claim window is over.");
      else if (message === "tape-old")
        setNote(
          zh
            ? "这是旧红包。买到的 TAPE 会留在合约里，不会进钱包。请换一份新开的。"
            : "This is an old packet. TAPE bought here stays in the contract. Use a newly opened one.",
        );
      else if (message === "life")
        setNote(
          zh
            ? "领取期限只能选 24 小时、一星期或一个月。"
            : "The window must be 24 hours, one week, or one month.",
        );
      else if (message === "bot")
        setNote(
          zh
            ? "合约地址不能领取。请用普通钱包。"
            : "A contract address cannot claim. Use an ordinary wallet.",
        );
      else if (message === "pace")
        setNote(
          zh
            ? "上一笔刚领完。请等待三分钟后再领下一个。"
            : "Wait three minutes after the last claim.",
        );
      else if (message === "desk")
        setNote(
          zh
            ? "先在主页部署 X Layer 红包盖章。这一份还没上链，FAB 现货和算力的奖金发不出来。"
            : "Deploy the X Layer packet stamp on the home page first. FAB spot and hash prizes cannot be paid yet.",
        );
      else if (message === "placed")
        setNote(
          zh
            ? "算力单已经挂上。再点一次，红包才会盖章。"
            : "The hash order is on the book. Tap once more so the packet can stamp it.",
        );
      else if (message === "desk-stamp")
        setNote(
          zh
            ? "现货已经成交。这一份红包合约只认它自己发起的兑换，FAB 和算力这两笔它盖不了章，奖金发不出来。"
            : "The spot trade filled. This packet contract only stamps its own swap, so it cannot pay out for FAB or hash.",
        );
      else if (message === "catchup")
        setNote(
          zh
            ? "标记和现价还没对齐，合约开不了，所以盖不了章。刚才钱包那一笔只更新了价格，没有开仓。等 30 秒再点一次盖章。对齐之后这一下才会开仓并盖章。"
            : "The mark has not caught the spot, so the book will not open and the stamp cannot land. That signature only updated the price. Wait 30 seconds and tap Stamp again. Once they line up, that tap opens and stamps.",
        );
      else if (message === "warm")
        setNote(
          zh
            ? "这本订单簿还没有标记价，交易台开不了仓。"
            : "This book has no mark yet, so the desk cannot open.",
        );
      else if (message === "rest")
        setNote(
          zh
            ? "单已经挂到交易台这本订单簿上。有人吃到、变成成交之后，再点一次，红包才会盖章。"
            : "The order is on the platform book. Come back after someone takes it, then the packet can stamp the fill.",
        );
      else if (message === "halt")
        setNote(
          zh
            ? "这份红包认的是旧订单簿。交易台不在旧本上新开仓，也不再部署新的。"
            : "This packet is tied to an old book. The desk does not open there, and no new book is being deployed.",
        );
      else if (message === "rival")
        setNote(
          zh
            ? "要换的是对手，不是你自己。这份红包里这个空头已经用过，你换地址开多也盖不了。请让一个还没参加过的钱包来做空，你再对他开多，然后再盖章领取。"
            : "Change the counterparty, not your own wallet. That short was already used on this packet, so a new long against them cannot stamp. Have a wallet that has not joined open the short, then open your long against them.",
        );
      else if (message === "perp" || message === "perp-side" || message === "perp-margin")
        setNote(
          message === "perp-side"
            ? zh
              ? "成交方向反了。这份红包要的是另一边，做空盖不上做多，反过来也不行。按红包上写的方向再成交一笔。"
              : "That fill is the other side. A short does not stamp a long task, or the other way around. Fill the side written on the packet."
            : message === "perp-margin"
              ? zh
                ? "方向对了，保证金不够。要达到红包上写的数量，扣过手续费之后至少还剩 99%。"
                : "Right side, but the margin is short. After the fee it still has to be at least 99% of the amount on the packet."
              : zh
                ? "还没有能盖章的合约成交。请先在这一对上开仓并成交，方向和保证金要达到任务，而且要在红包发出之后。成交后再回来点。"
                : "No perp fill can be stamped yet. Open and fill that book, on the right side, with enough margin, after this packet was created. Then come back.",
        );
      else if (message === "up-pool")
        setNote(
          zh
            ? "这份已经发出的 UP 现货，买入后 UP 还在官方池账上，没有提出来，所以交易过不了，领不了。请再重新发一份。这两份里的 UP 等倒计时结束再取回。"
            : "This published UP spot packet leaves the bought UP inside the official pool, so the trade cannot finish and the prize cannot be claimed. Publish it once more. The UP in these ones comes back when the timer ends.",
        );
      else if (message === "old-bem")
        setNote(
          zh
            ? "这张已经发出的 BEM 红包走旧的兑换，链上没有那条池子，做不了。倒计时结束由发布的人取回，再发一张新的。"
            : "This published BEM packet uses the old route. That pool is not on the chain, so the task cannot be done. The publisher takes it back when the timer ends, then sends a new one.",
        );
      else if (message === "task" || message === "buy" || message === "pull")
        setNote(
          zh
            ? "交易没有完成。请确认余额够这一笔，并在钱包里点确认。"
            : "The trade did not finish. Check the balance and confirm it in the wallet.",
        );
      else if (message === "fee")
        setNote(
          zh
            ? "这个币没有可成交的池子，暂时不能作为任务。"
            : "This coin has no pool that can fill the task.",
        );
      else if (detail.includes("creator"))
        setNote(
          zh
            ? "奖池里还有奖金。只有创建人可以修改这一份。"
            : "This round still has a prize. Only its creator can change it.",
        );
      else if (message === "owed")
        setNote(
          zh
            ? "上一笔奖金还在你名下。先领取。新的一轮不会把这笔冲掉，也不会再让你做一次任务。"
            : "The last prize is still yours. Claim it. A new round does not wipe it, and you do not take the task again.",
        );
      else if (message === "empty")
        setNote(
          zh
            ? "这一份奖金已经有人完成了。这一笔不会再成交。"
            : "That prize is already taken. This trade will not run.",
        );
      else if (message === "cap")
        setNote(
          zh
            ? "今天的名额满了。这一笔不会再成交。"
            : "Today's places are full. This trade will not run.",
        );
      else if (message === "funds")
        setNote(
          zh
            ? "钱包余额不够这一笔。请先补足，再回来交易。"
            : "The wallet does not have enough for this trade.",
        );
      else if (message === "net")
        setNote(
          zh
            ? "网络没有算出手续费，钱包没有弹出。请再点一次。"
            : "The network could not price the fee, so the wallet did not open. Tap once more.",
        );
      else if (message === "xlayer")
        setNote(
          zh
            ? "请先把钱包换到 X Layer，再点一次。"
            : "Switch the wallet to X Layer, then tap once more.",
        );
      else if (message === "bsc")
        setNote(
          zh ? "请先把钱包换到 BSC，再点一次。" : "Switch the wallet to BSC, then tap once more.",
        );
      else if (message === "revert")
        setNote(
          zh
            ? "链上拒绝了这一步，钱包没有弹出。成交方向或保证金和红包写的不一致时就会这样。"
            : "The chain rejected this step, so the wallet did not open. The side or the margin does not match the packet.",
        );
      else
        setNote(
          zh
            ? "这一步没有完成。钱包没有发出交易。请按上面的字再点一次。"
            : "This step did not finish. The wallet sent nothing. Read the note and tap once more.",
        );
    } finally {
      setBusy(false);
      reload();
    }
  };

  const whyNot = (book: RedRule, who = self): string | null => {
    if (book.prizeOf > 0n) return null;
    if (book.lastDay === BigInt(day)) return zh ? "这个已经领过。" : "Already claimed this one.";
    if (book.prizeOf <= 0n && book.endsAt > 0n && BigInt(Math.floor(Date.now() / 1000)) > book.endsAt)
      return zh ? "领取时间已经过了。" : "The claim window is over.";
    if (book.balance === 0n) return zh ? "奖金还没进池。" : "The prize is not in the pool.";
    if (book.prizeOf <= 0n && book.dayCap > 0n && book.claimedToday >= book.dayCap)
      return zh
        ? "今天的名额满了。创建者点放开领取。"
        : "Today's quota is full. The creator can reopen it.";
    const task = taskAsset(book.chain, book.hi) ?? book.asset;
    if (!task) return zh ? "活动没有指定资产。" : "This round does not name an asset.";
    if (book.spotNeed === 0n && book.perpNeed === 0n)
      return zh ? "活动没有买入金额。" : "This round has no buy amount.";
    return null;
  };

  const verify = async (book: RedRule) => {
    const from = self ?? (await who().catch(() => null));
    if (from && from !== self) setSelf(from);
    const why = whyNot(book, from);
    if (why) {
      setBad(true);
      setNote(why);
      return;
    }
    setBad(false);
    setNote("");
    setSeal(book);
  };

  const claim = (book: RedRule) => {
    if (book.prizeOf <= 0n && book.lastDay === BigInt(day)) {
      setBad(true);
      setNote(
        zh
          ? "这个红包你今天已经领过。其他新红包仍可参加。"
          : "You already claimed this packet today. A new packet is still open.",
      );
      setSeal(null);
      return;
    }
    void run(async () => {
      const from = await who();
      if (book.prizeOf <= 0n && taskStake(book.chain, book.hi).perp && !(await tradedNow(book.chain, from, book.lane, book.address))) {
        setNote(
          zh
            ? "钱包正在弹出。满 5 分钟后只签一次，奖金直接进钱包。请保持仓位。"
            : "The wallet is opening. After 5 minutes one signature pays the prize. Keep the position open.",
        );
        await tradeRed(book.chain, from, book.lane, book.address);
        const owed = await prizeOfRed(book.chain, book.address, from);
        if (owed > 0n) {
          const got = await claimRed(book.chain, from, book.lane, book.address);
          const text = book.asset
            ? `${giftText(got.amount || book.fixedAmt, book.asset)} ${zh ? book.asset.zh : book.asset.en}`
            : "";
          noteClaim(from, {
            chain: book.chain,
            lane: book.lane,
            amount: book.asset ? giftText(got.amount || book.fixedAmt, book.asset) : "",
            name: book.asset ? (zh ? book.asset.zh : book.asset.en) : "",
            at: Date.now(),
            tx: got.hash,
          });
          setLogStamp((n) => n + 1);
          setSeal(null);
          setPop({ name: book.asset ? (zh ? book.asset.zh : book.asset.en) : "", amount: text });
          return "cheer" as const;
        }
        const text = book.asset ? `${giftText(book.fixedAmt, book.asset)} ${zh ? book.asset.zh : book.asset.en}` : "";
        noteClaim(from, {
          chain: book.chain,
          lane: book.lane,
          amount: book.asset ? giftText(book.fixedAmt, book.asset) : "",
          name: book.asset ? (zh ? book.asset.zh : book.asset.en) : "",
          at: Date.now(),
          tx: "",
        });
        setLogStamp((n) => n + 1);
        setSeal(null);
        setPop({ name: book.asset ? (zh ? book.asset.zh : book.asset.en) : "", amount: text });
        return "cheer" as const;
      }
      setNote(
        zh
          ? "钱包窗口正在弹出。请在窗口里点确认，奖金才会进入当前钱包。"
          : "The wallet window is opening. Confirm it there, and the prize will enter this wallet.",
      );
      const got = await claimRed(book.chain, from, book.lane, book.address);
      const text = book.asset
        ? `${giftText(got.amount, book.asset)} ${zh ? book.asset.zh : book.asset.en}`
        : "";
      noteClaim(from, {
        chain: book.chain,
        lane: book.lane,
        amount: book.asset ? giftText(got.amount, book.asset) : "",
        name: book.asset ? (zh ? book.asset.zh : book.asset.en) : "",
        at: Date.now(),
        tx: got.hash,
      });
      setLogStamp((n) => n + 1);
      setSeal(null);
      setPop({ name: book.asset ? (zh ? book.asset.zh : book.asset.en) : "", amount: text });
      return "cheer" as const;
    });
  };

  const act = async (job: () => Promise<unknown>) => {
    let ok = false;
    await run(async () => {
      await job();
      ok = true;
      return "ok" as const;
    });
    return ok;
  };

  return (
    <div
      className={
        forceOpen
          ? "bg-card px-4 py-4 text-base text-ink"
          : "border border-[#e6c36a]/50 bg-card text-base text-ink"
      }
    >
      {forceOpen ? null : (
        <button
          type="button"
          className="flex min-h-12 w-full items-center justify-between px-4 text-left"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
        >
          <span className="text-sm text-ink">{zh ? "新手礼包" : "Gift"}</span>
          <span className="text-sm text-ink">
            {open ? (zh ? "收起" : "Hide") : zh ? "打开" : "Open"}
          </span>
        </button>
      )}
      {open ? (
        <div className={forceOpen ? "" : "border-t border-gold/30 px-4 py-4"}>
          {books.some((book) => book.asset && self && book.credit > 0n) ? (
            <MineFunds
              zh={zh}
              books={books}
              now={now}
              self={self}
              busy={busy}
              run={run}
              who={who}
              setNote={setNote}
            />
          ) : null}
          <GiftChains zh={zh} chain={pick} busy={busy} onPick={setPick} />
          <div className="gift-seg mt-3">
            <button type="button" data-on={tab === "send" ? "1" : "0"} onClick={() => setTab("send")}>
              {zh ? "发红包" : "Send"}
            </button>
            <button type="button" data-on={tab === "claim" ? "1" : "0"} onClick={() => setTab("claim")}>
              {zh ? "领红包" : "Claim"}
            </button>
          </div>
          {tab === "claim" ? (
            <>
              <MineLog zh={zh} account={self} stamp={logStamp} />
              <ClaimBoard
                zh={zh}
                chain={pick}
                books={books}
                paid={paid}
                now={now}
                seen={seen}
                miss={miss[pick]}
                onPick={setPick}
                info={info}
                setInfo={setInfo}
                busy={busy}
                self={self}
                act={act}
                who={who}
                openSeal={setSeal}
                say={(text, bad) => {
                  setBad(bad);
                  setNote(text);
                }}
                take={(book) => {
                  const asset = book.asset;
                  if (!asset) return;
                  void run(async () => {
                    await withdrawRed(
                      book.chain,
                      await who(),
                      formatUnits(book.credit, asset.decimals),
                      asset,
                      book.lane,
                      book.address,
                    );
                    setNote(zh ? "资金已经取回。" : "Funds received.");
                    return "ok" as const;
                  });
                }}
                lift={(book) => {
                  const asset = book.asset;
                  if (!asset) return;
                  void run(async () => {
                    const from = await who();
                    const each = formatUnits(
                      book.mode === 0 ? book.fixedAmt : book.lo,
                      asset.decimals,
                    );
                    await setRedRule(
                      book.chain,
                      from,
                      asset,
                      0,
                      each,
                      "0",
                      "0",
                      "0",
                      "0",
                      formatUnits(book.spotNeed, 6),
                      formatUnits(book.perpNeed, 6),
                      book.gate,
                      86_400,
                      book.lane,
                      book.hi > 0n ? book.hi : undefined,
                    );
                    setNote(zh ? "名额已经放开。" : "The quota is open.");
                    return "ok" as const;
                  });
                }}
              />
            </>
          ) : (
            <div className="mt-3">
              {officialHere ? (
                <div className="gift-seg mb-2">
                  <button type="button" data-on={lane === "volunteer" ? "1" : "0"} onClick={() => setLane("volunteer")}>
                    {zh ? "个人" : "Personal"}
                  </button>
                  <button type="button" data-on={lane === "official" ? "1" : "0"} onClick={() => setLane("official")}>
                    {zh ? "官方" : "Official"}
                  </button>
                </div>
              ) : null}
              {!deskOn ? (
                <p className="mb-2 text-center text-sm text-ink/70">
                  {pick === "bsc"
                    ? zh
                      ? "BSC 还没有发布台。第一次点确认只放上发布台，放好后再点一次，奖金才打进去。"
                      : "BSC has no desk yet. The first confirm only places it. Tap again after that to fund the prize."
                    : zh
                      ? "这条链还没有发布台。第一次点确认只放上发布台。"
                      : "This chain has no desk yet. The first confirm only places it."}
                </p>
              ) : null}
              <DeployerDesk
                zh={zh}
                chain={pick}
                busy={busy}
                assetId={assetId}
                setAssetId={setAssetId}
                eachText={fixedText}
                setEachText={setFixedText}
                countText={packets}
                setCountText={setPackets}
                spotText={spotText}
                setSpotText={setSpotText}
                perpText={perpText}
                setPerpText={setPerpText}
                gate={gate}
                setGate={setGate}
                life={life}
                setLife={setLife}
                taskId={taskId}
                setTaskId={setTaskId}
                placeDesk={!deskOn}
                onSave={() => {
                  const chain = pick;
                  const asset =
                    GIFT_ASSETS[chain].find((row) => row.id === assetId) ?? GIFT_ASSETS[chain][0];
                  const task =
                    giftTasks(chain).find((row) => row.id === taskId) ?? giftTasks(chain)[0];
                  const total = payTotal(fixedText, packets);
                  void run(async () => {
                    const from = await who();
                    if (
                      lane === "official" &&
                      giftDeployer(chain).toLowerCase() !== from.toLowerCase()
                    )
                      throw new Error("deployer");
                    if (!total || !task || !(Number(spotText) > 0)) throw new Error("amount");
                    const taskHi =
                      task.token === "0x0000000000000000000000000000000000000000"
                        ? 1n
                        : BigInt(task.token);
                    setNote(
                      zh
                        ? "钱包窗口正在弹出。确认后，奖金才会进入奖池。"
                        : "The wallet window is opening. The prize enters the pool only after you confirm.",
                    );
                    await openAnother(
                      chain,
                      from,
                      asset,
                      fixedText,
                      total,
                      spotText,
                      gate,
                      life,
                      taskHi,
                    );
                    setBoom(true);
                    window.setTimeout(() => setBoom(false), 1600);
                    setTab("claim");
                    return "ok" as const;
                  });
                }}
              />
            </div>
          )}
          {note ? (
            <p className={`mt-2 text-center text-base ${bad ? "text-sell" : "text-ink"}`}>{note}</p>
          ) : null}
        </div>
      ) : null}
      {pop ? (
        <Cheer name={pop.name} amount={pop.amount} zh={zh} onClose={() => setPop(null)} />
      ) : null}
      {seal ? (
        <WxSeal
          personal={seal.lane === "volunteer"}
          zh={zh}
          busy={busy}
          onOpen={() => claim(seal)}
          onClose={() => setSeal(null)}
        />
      ) : null}
      {boom ? <Fireworks /> : null}
    </div>
  );
}

function MineLog({ zh, account, stamp }: { zh: boolean; account: string | null; stamp: number }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<ClaimRow[] | null>(null);
  useEffect(() => {
    if (!open || !account) return;
    let dead = false;
    setRows(null);
    readMyClaims(account)
      .then((next) => {
        if (!dead) setRows(next);
      })
      .catch(() => {
        if (!dead) setRows([]);
      });
    return () => {
      dead = true;
    };
  }, [open, account, stamp]);
  return (
    <div className="mt-3">
      <button
        type="button"
        className="flex min-h-11 w-full items-center justify-between text-base text-ink"
        onClick={() => setOpen((v) => !v)}
      >
        <span>{zh ? "领取记录" : "Claims"}</span>
        <span>{open ? (zh ? "收起" : "Hide") : zh ? "打开" : "Open"}</span>
      </button>
      {open ? (
        !account ? (
          <p className="text-center text-ink">{zh ? "先连接钱包" : "Connect a wallet"}</p>
        ) : rows === null ? (
          <p className="text-center text-ink">{zh ? "正在读" : "Reading"}</p>
        ) : rows.length === 0 ? (
          <p className="text-center text-ink">{zh ? "还没有领取" : "None yet"}</p>
        ) : (
          rows.map((row) => (
            <p key={row.tx} className="mt-2 bg-paper px-3 py-2 font-mono text-base text-ink">
              {row.at
                ? new Date(row.at).toLocaleString("zh-CN", {
                    hour12: false,
                    month: "2-digit",
                    day: "2-digit",
                    hour: "2-digit",
                    minute: "2-digit",
                  })
                : ""}{" "}
              {row.chain === "bsc" ? "BSC" : "X Layer"} ·{" "}
              {row.lane === "volunteer" ? (zh ? "个人" : "Personal") : zh ? "官方" : "Official"}{" "}
              {row.amount} {row.name}
            </p>
          ))
        )
      ) : null}
    </div>
  );
}

function purse(
  book: RedRule,
  paid: bigint | null,
): { claimed: string; each: string; left: string } | null {
  if (!book.asset) return null;
  const unit = book.mode === 0 ? book.fixedAmt : book.lo;
  return {
    claimed: paid == null ? "" : giftText(paid, book.asset),
    each: giftText(unit, book.asset),
    left: giftText(book.balance, book.asset),
  };
}

function GiftChains({
  zh,
  chain,
  busy,
  onPick,
}: {
  zh: boolean;
  chain: GiftChain;
  busy: boolean;
  onPick: (next: GiftChain) => void;
}) {
  const [id, setId] = useState<number | null>(currentChain());
  const [moving, setMoving] = useState(false);
  useEffect(() => onChain(setId), []);
  const go = (next: GiftChain) => {
    const want = next === "bsc" ? 56 : 196;
    onPick(next);
    if (id === want || moving) return;
    setMoving(true);
    void switchDeskChain(want)
      .catch(() => undefined)
      .finally(() => setMoving(false));
  };
  const pill = (next: GiftChain, label: string) => (
    <button
      type="button"
      disabled={busy || moving}
      data-on={chain === next ? "1" : "0"}
      onClick={() => go(next)}
      className="disabled:opacity-40"
    >
      {label}
    </button>
  );
  return (
    <div className="gift-seg">
      {pill("xlayer", "X Layer")}
      {pill("bsc", "BSC")}
    </div>
  );
}

function ClaimBoard({
  zh,
  chain,
  books,
  paid,
  now,
  seen,
  miss,
  onPick,
  info,
  setInfo,
  busy,
  self,
  act,
  who,
  openSeal,
  say,
  take,
  lift,
}: {
  zh: boolean;
  chain: GiftChain;
  books: RedRule[];
  paid: Record<string, bigint | null>;
  now: number;
  seen: boolean;
  miss: boolean;
  onPick: (next: GiftChain) => void;
  info: string | null;
  setInfo: (v: string | null) => void;
  busy: boolean;
  self: string | null;
  act: (job: () => Promise<unknown>) => Promise<boolean>;
  who: () => Promise<string>;
  openSeal: (book: RedRule) => void;
  say: (text: string, bad: boolean) => void;
  take: (book: RedRule) => void;
  lift: (book: RedRule) => void;
}) {
  const stamp = BigInt(now);
  const [showLive, setShowLive] = useState(true);
  const [showDone, setShowDone] = useState(false);
  const mineLeft = books.some(
    (book) =>
      book.chain === chain &&
      book.balance > 0n &&
      book.endsAt > 0n &&
      BigInt(now) > book.endsAt &&
      self != null &&
      book.maker.toLowerCase() === self.toLowerCase(),
  );
  useEffect(() => {
    if (mineLeft) setShowDone(true);
  }, [mineLeft]);
  const live = books
    .filter(
      (book) =>
        book.chain === chain &&
        book.ready &&
        book.asset &&
        book.balance > 0n &&
        book.endsAt > 0n &&
        stamp <= book.endsAt,
    )
    .sort((a, b) => (a.endsAt > b.endsAt ? -1 : 1));
  const other = books.find(
    (book) =>
      book.chain !== chain &&
      book.ready &&
      book.asset &&
      book.balance > 0n &&
      book.endsAt > 0n &&
      stamp <= book.endsAt,
  );
  const done = books
    .filter(
      (book) =>
        book.chain === chain &&
        book.ready &&
        book.asset &&
        (stamp > book.endsAt || (book.balance === 0n && book.claimedToday > 0n)),
    )
    .sort((a, b) => (a.endsAt > b.endsAt ? -1 : 1));
  return (
    <div className="mt-3 flex flex-col gap-3">
      <button
        type="button"
        className="flex min-h-11 w-full items-center justify-between text-base text-ink"
        onClick={() => setShowLive((v) => !v)}
      >
        <span>{zh ? "正在进行" : "Open"}</span>
        <span>{showLive ? (zh ? "收起" : "Hide") : zh ? "打开" : "Open"}</span>
      </button>
      {showLive ? (
        live.length ? (
          live.map((book) => (
            <PacketCard
              key={book.address}
              book={book}
              paid={paid[book.address] ?? null}
              zh={zh}
              info={info}
              setInfo={setInfo}
              busy={busy}
              self={self}
              act={act}
              who={who}
              openSeal={openSeal}
              say={say}
              take={take}
              lift={lift}
              ended={false}
            />
          ))
        ) : (
          <>
          <p className="text-center text-sm text-ink/70">
            {other
              ? zh
                ? `正在进行的红包在${other.chain === "bsc" ? " BSC" : " X Layer"}。点下面切换才能看到和领取。`
                : `The open packet is on ${other.chain === "bsc" ? "BSC" : "X Layer"}. Switch to see it and claim.`
              : miss
                ? zh
                  ? "列表没读出来。再打开一次红包。"
                  : "The list did not load. Open the red packet again."
                : seen
                  ? chain === "bsc"
                    ? zh
                      ? "BSC 还没有可领的红包。"
                      : "BSC has nothing to claim yet."
                    : zh
                      ? "这条链没有进行中的红包。"
                      : "Nothing is open on this chain."
                  : ""}
          </p>
          {other ? (
            <button type="button" className="min-h-11 w-full border border-gold text-sm" onClick={() => onPick(other.chain)}>
              {zh ? `切换到${other.chain === "bsc" ? " BSC" : " X Layer"}` : `Switch to ${other.chain === "bsc" ? "BSC" : "X Layer"}`}
            </button>
          ) : null}
          </>
        )
      ) : null}
      <button
        type="button"
        className="flex min-h-11 w-full items-center justify-between text-base text-ink"
        onClick={() => setShowDone((v) => !v)}
      >
        <span>{zh ? "已经结束" : "Ended"}</span>
        <span>{showDone ? (zh ? "收起" : "Hide") : zh ? "打开" : "Open"}</span>
      </button>
      {showDone ? (
        done.length ? (
          done.map((book) => (
            <PacketCard
              key={book.address}
              book={book}
              paid={paid[book.address] ?? null}
              zh={zh}
              info={info}
              setInfo={setInfo}
              busy={busy}
              self={self}
              act={act}
              who={who}
              openSeal={openSeal}
              say={say}
              take={take}
              lift={lift}
              ended
            />
          ))
        ) : (
          <p className="text-center text-ink">{seen ? (zh ? "没有结束的" : "None ended") : ""}</p>
        )
      ) : null}
    </div>
  );
}

function stampWhy(err: unknown, zh: boolean): string {
  const message = err instanceof Error ? err.message : "";
  const code = typeof err === "object" && err ? Number((err as { code?: number }).code) : NaN;
  if (code === 4001 || /user rejected|denied|user denied/i.test(message))
    return zh ? "你在钱包里取消了。再点一次盖章。" : "You cancelled in the wallet. Tap Stamp again.";
  if (message === "far" || message === "drift")
    return zh
      ? "空单离开标记超过 1%，合约拒绝吃单，盖章也被拒。要等这张空单撤了，重新挂到标记 1% 以内。"
      : "The short is more than 1% from the mark. The contract rejects the take, so the stamp is rejected too. It has to be cancelled and posted again within 1%.";
  if (message === "shut")
    return zh
      ? "标记门关着，吃单和开仓都会被合约拒绝，所以盖不上。等标记对齐再点。"
      : "The mark gate is shut, so takes and opens are rejected and the stamp cannot land. Wait until the mark lines up, then tap again.";
  if (message === "catchup")
    return zh
      ? "标记还没跟上现价，开不了仓，所以盖不了章。刚才那一笔只更新了价格。等 30 秒再点一次盖章。"
      : "The mark has not caught the spot, so it cannot open or stamp. That signature only updated the price. Wait 30 seconds and tap Stamp again.";
  if (message === "keep" || message === "more")
    return zh
      ? "授权额度不够。请到「授权」里再授更多，然后再回来盖章。"
      : "The allowance is not enough. Authorize more on Allowances, then stamp again.";
  if (message === "nowallet" || message === "connected")
    return zh ? "请先连接右上角钱包，再点一次盖章。" : "Connect the wallet at the top right, then tap Stamp again.";
  if (message === "halt" || message === "oldperp" || message === "uphalt" || message === "tapehalt")
    return zh ? "这份红包认的是旧合约，盖不了。创建人可以取回奖金，再发一份新的。" : "This packet is tied to an old book and cannot be stamped. The creator can take the prize back and send a new one.";
  if (message === "rival" || /rival/i.test(message))
    return zh
      ? "要换的是对手，不是你自己。这份红包里这个空头已经用过，你换地址开多也盖不了。请让一个还没参加过的钱包来做空，你再对他开多，然后再盖章领取。"
      : "Change the counterparty, not your own wallet. That short was already used on this packet, so a new long against them cannot stamp. Have a wallet that has not joined open the short, then open your long against them.";
  if (message === "rest" || message === "perp")
    return zh ? "还没有找到符合条件、并且还开着的成交。先在这一对上成交，仓位不要平，再回来盖章。" : "No open fill matches this packet yet. Fill that book and leave the position open, then stamp.";
  if (message === "closed" || message === "open")
    return zh ? "这张仓已经平了，盖不了。要重新成交，并且保持开着。" : "That position is already closed, so it cannot be stamped. Fill again and leave it open.";
  if (message === "hold")
    return zh ? "已经盖过了。请保持仓位，5 分钟后再点领取。" : "It is already stamped. Keep the position open and claim after 5 minutes.";
  if (message === "code" || message === "stamp")
    return zh ? "这版红包还没被允许盖章。" : "This packet version is not allowed to stamp yet.";
  if (message === "perp-side" || message === "task")
    return zh ? "成交方向或数量和红包不一致，盖不了。按红包上写的方向和保证金再成交一笔。" : "The side or the size does not match the packet. Fill the side and margin written on it.";
  if (message === "perp-margin" || message === "lev" || message === "margin")
    return zh ? "保证金不够红包上的数量。按红包写的数量再成交。" : "The margin is short of the amount on the packet.";
  if (message === "usdt" || message === "funds")
    return zh ? "钱包里的保证金不够这一笔。" : "The wallet does not have enough margin for this.";
  if (message === "revert")
    return zh ? "链上拒绝了盖章。请确认仓位还开着，方向和保证金也和红包一致。" : "The chain rejected the stamp. The position has to stay open, on the side and margin written on the packet.";
  return zh ? "没有盖上。再点一次。如果钱包弹了出来，请在钱包里确认。" : "It did not stamp. Tap again, and confirm it in the wallet if one opens.";
}

function PacketCard({
  book,
  paid,
  zh,
  info,
  setInfo,
  busy,
  self,
  act,
  who,
  openSeal,
  say,
  take,
  lift,
  ended,
}: {
  book: RedRule;
  paid: bigint | null;
  zh: boolean;
  info: string | null;
  setInfo: (v: string | null) => void;
  busy: boolean;
  self: string | null;
  act: (job: () => Promise<unknown>) => Promise<boolean>;
  who: () => Promise<string>;
  openSeal: (book: RedRule) => void;
  say: (text: string, bad: boolean) => void;
  take: (book: RedRule) => void;
  lift: (book: RedRule) => void;
  ended: boolean;
}) {
  const reclaim = Boolean(
    self && book.maker.toLowerCase() === self.toLowerCase() && book.balance > 0n,
  );
  const personal = book.lane === "volunteer";
  const owner = Boolean(self && book.credit > 0n);
  const maker = Boolean(self && book.maker.toLowerCase() === self.toLowerCase());
  const mineToday = book.lastDay === BigInt(sgDay());
  const tradedToday = book.tradedDay === BigInt(sgDay()) && !mineToday;
  const owed = book.prizeOf > 0n;
  const stale = owed && book.tradedDay !== BigInt(sgDay());
  const stuck = book.dayCap > 0n && book.claimedToday >= book.dayCap && book.balance > 0n;
  const sum = purse(book, paid);
  const name = book.asset ? (zh ? book.asset.zh : book.asset.en) : "";
  const task = taskAsset(book.chain, book.hi);
  const stake = taskStake(book.chain, book.hi);
  const taskName = task ? (zh ? task.zh : task.en) : name;
  const unit = stake.perp ? stake.symbol : book.chain === "bsc" ? "BNB" : "OKB";
  const selling = book.gate === 1;
  const [got, setGot] = useState("");
  const line = taskLine(book.chain, book.hi, book.spotNeed, book.perpNeed, book.gate, zh, got);
  const [step, setStep] = useState<"join" | "ask" | "go" | "check" | "open">(
    tradedToday ? "check" : "join",
  );
  const [hold, setHold] = useState("");
  const [notedAt, setNotedAt] = useState(0);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const [hint, setHint] = useState<string | null>(null);
  const [hintBad, setHintBad] = useState(false);
  const [localBusy, setLocalBusy] = useState(false);
  const gate = useRef(false);
  useEffect(() => {
    const need = book.spotNeed > book.perpNeed ? book.spotNeed : book.perpNeed;
    if (need <= 0n || book.hi === 0n || stake.perp) return;
    let dead = false;
    const job =
      book.gate === 1
        ? sellPreview(book.chain, book.hi, need).then((row) => row.sold)
        : buyPreview(book.chain, book.hi, need);
    void job.then((text) => {
      if (!dead && text) setGot(text);
    });
    return () => {
      dead = true;
    };
  }, [book.chain, book.hi, book.gate, book.spotNeed, book.perpNeed, stake.perp]);
  useEffect(() => {
    if (book.tradedDay === BigInt(sgDay()) && book.lastDay !== BigInt(sgDay()))
      setStep((now) => (now === "join" || now === "ask" || now === "go" ? "check" : now));
  }, [book.tradedDay, book.lastDay]);
  useEffect(() => {
    if (!self || !stake.perp || owed) {
      setNotedAt(0);
      return;
    }
    const need = book.spotNeed > book.perpNeed ? book.spotNeed : book.perpNeed;
    let dead = false;
    void perpNoted(book.chain, book.address, self, book.hi, book.gate, need, book.lo)
      .then((at) => {
        if (!dead) setNotedAt(at);
      })
      .catch(() => {
        if (!dead) setNotedAt(0);
      });
    void perpStampFault(book.chain, book.address, self, book.hi, book.gate, need, book.lo)
      .then((fault) => {
        if (dead || !fault || fault === "rest") return;
        const text = stampWhy(new Error(fault === "side" ? "perp-side" : fault === "margin" ? "perp-margin" : fault), zh);
        setHint(text);
        setHintBad(true);
      })
      .catch(() => undefined);
    return () => {
      dead = true;
    };
  }, [self, stake.perp, owed, busy, book.chain, book.address, book.hi, book.gate, book.spotNeed, book.perpNeed, book.lo]);
  useEffect(() => {
    if (notedAt <= 0 || owed) return;
    const id = window.setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => window.clearInterval(id);
  }, [notedAt, owed]);
  const wait = notedAt > 0 && !owed;
  const left = wait ? Math.max(0, notedAt + 300 - now) : 0;
  const ask = () => {
    if (!self) {
      say(
        zh
          ? "请先连接右上角的钱包。这一步不会弹出交易，也不会扣钱。"
          : "Connect the wallet at the top right first. This does not open a transaction or spend anything.",
        true,
      );
      return;
    }
    setStep("ask");
    void walletHold(book.chain, self, (stake.perp ? stake.token : selling ? task?.token : "0x0000000000000000000000000000000000000000") ?? "0x0000000000000000000000000000000000000000")
      .then((raw) => {
        setHold(formatUnits(raw, stake.perp ? stake.decimals : selling ? (task?.decimals ?? 18) : 18));
      })
      .catch(() => setHold(""));
  };
  const tell = (text: string, bad: boolean) => {
    setHint(text);
    setHintBad(bad);
  };
  const goTrade = () => {
    if (gate.current || localBusy) {
      tell(
        zh ? "上一笔还在进行。请到钱包窗口里确认，不要重复点。" : "The last step is still open. Confirm it in the wallet, and do not tap again.",
        true,
      );
      return;
    }
    gate.current = true;
    setLocalBusy(true);
    tell(zh ? "正在打开钱包。请只确认这一笔。" : "The wallet is opening. Confirm only this one.", false);
    void (async () => {
      try {
        const from = await who();
        if (stake.perp) {
          const need = book.spotNeed > book.perpNeed ? book.spotNeed : book.perpNeed;
          const at = await perpNoted(book.chain, book.address, from, book.hi, book.gate, need, book.lo).catch(() => 0);
          if (at > 0) {
            setNotedAt(at);
            tell(
              zh ? "这笔仓已经盖过章。请保持仓位，倒计时结束再点领取。" : "This fill is already stamped. Keep it open, then claim when the timer ends.",
              false,
            );
            return;
          }
        }
        try {
          await tradeRed(book.chain, from, book.lane, book.address);
        } catch (err) {
          if (!(err instanceof Error) || err.message !== "traded") throw err;
          tell(
            zh ? "今天这份红包已经完成过。刚才没有盖章，新开的仓也不会变成已盖章。" : "This packet is already finished today. That tap did not stamp, and a new position is not marked stamped.",
            true,
          );
          return;
        }
        if (stake.perp) {
          const need = book.spotNeed > book.perpNeed ? book.spotNeed : book.perpNeed;
          const at = await perpNoted(book.chain, book.address, from, book.hi, book.gate, need, book.lo).catch(() => 0);
          if (at <= 0) {
            tell(
              zh ? "没有盖上。只开仓不算盖章，仓位还在的话再点一次盖章。" : "It did not stamp. Opening a position is not a stamp. If it is still open, tap Stamp again.",
              true,
            );
            return;
          }
          setNotedAt(at);
          tell(zh ? "盖上了。请保持仓位，5 分钟后再点领取。" : "Stamped. Keep the position open, then claim after 5 minutes.", false);
          return;
        }
        tell(zh ? "盖上了。再点验证，通过后才能领。" : "Stamped. Check it, then you can claim.", false);
        setStep("check");
      } catch (err) {
        tell(stampWhy(err, zh), true);
      } finally {
        gate.current = false;
        setLocalBusy(false);
      }
    })();
  };
  const check = async () => {
    const from = self ?? (await who().catch(() => ""));
    if (!from) return;
    const ok = await tradedNow(book.chain, from, book.lane, book.address).catch(() => false);
    if (ok) setStep("open");
    else
      say(
        zh
          ? "链上还没有这笔交易。请先完成交易，再点验证。红包还没有到账。"
          : "The trade is not on chain yet. Finish it, then check again. The prize has not arrived.",
        true,
      );
  };
  return (
    <div className="gift-card text-base text-ink">
      <div className="flex items-center gap-3">
        <span className={`gift-mark ${ended ? "is-off" : ""}`} aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="font-mono text-xl tracking-tight">{sum ? `${sum.each} ${name}` : name}</p>
          {sum ? (
            <p className="text-sm text-ink/70">
              {sum.claimed
                ? zh
                  ? `已领 ${sum.claimed} ${name}，还剩 ${sum.left} ${name}`
                  : `Claimed ${sum.claimed} ${name}, left ${sum.left} ${name}`
                : zh
                  ? `还剩 ${sum.left} ${name}`
                  : `Left ${sum.left} ${name}`}
            </p>
          ) : null}
          {!ended && book.endsAt > 0n ? <DayClock until={Number(book.endsAt)} /> : null}
        </div>
      </div>
      <Fold zh={zh}>
        <p>{personal ? (zh ? "个人创建" : "Personal") : zh ? "官方创建" : "Official"}</p>
        <p className="mt-1">{line}</p>
        {step === "join" && !hint ? (
          <p className="mt-1">
            {stake.perp
              ? zh
                ? "先到这一对合约成交。同意之后，回来点交易，红包只核对那一笔成交并盖章，不会替你开仓。"
                : "Fill that perpetual first. After you agree, the trade button only checks the fill and stamps it. It does not open a position."
              : zh
                ? "先看清楚这一笔换成多少币。同意之后才会打开钱包。兑换完成并验证通过后，才能领取红包。"
                : "Read how much this swap returns. The wallet opens only after you agree. Claim the packet only after the swap is checked."}
          </p>
        ) : null}
        {step === "go" && !hint ? (
          <p className="mt-1">
            {stake.perp
              ? zh
                ? "钱包只弹出盖章。链上已经有符合条件的成交才会通过。还没成交就先去合约页开仓。"
                : "The wallet only stamps. It passes only if a qualifying fill is already on chain. If not, open one on the perp page first."
              : zh
                ? "钱包只弹出这一笔兑换。成交后回来点验证。还没验证通过，不能领取红包。"
                : "The wallet opens once, for this swap. Then check it. You cannot claim until the swap is verified."}
          </p>
        ) : null}
        {step === "check" ? (
          <p className="mt-1">
            {zh
              ? "验证只核对这笔兑换是否成交。通过之后才能打开红包，现在还不会打款。"
              : "Checking only confirms the swap. The packet opens after that. Nothing is paid yet."}
          </p>
        ) : null}
        {step === "open" ? (
          <p className="mt-1">
            {zh
              ? "交易任务已经完成。打开后还要点领取，红包才会进入钱包。"
              : "The trade is done. After you open it, tap Claim. Only then does the prize enter your wallet."}
          </p>
        ) : null}
      </Fold>
      {hint ? <p className={`mt-2 text-sm leading-5 ${hintBad ? "text-sell" : "text-ink"}`}>{hint}</p> : null}
      {reclaim ? (
        <button
          type="button"
          className="gift-go disabled:opacity-40"
          disabled={busy || !ended}
          onClick={() => take(book)}
        >
          {ended ? (zh ? "取回" : "Take back") : zh ? "到期取回" : "Take back when it ends"}
        </button>
      ) : null}
      {ended && owner && !reclaim ? (
        <button
          type="button"
          className="gift-go disabled:opacity-40"
          disabled={busy}
          onClick={() => take(book)}
        >
          {zh ? "取回" : "Take back"}
        </button>
      ) : stuck && maker ? (
        <button
          type="button"
          className="gift-go disabled:opacity-40"
          disabled={busy}
          onClick={() => lift(book)}
        >
          {zh ? "重开" : "Reopen"}
        </button>
      ) : stale ? (
        <button
          type="button"
          className="gift-go disabled:opacity-40"
          disabled={busy}
          onClick={() => openSeal(book)}
        >
          {zh ? "领取已完成的奖金" : "Claim the prize already earned"}
        </button>
      ) : (ended || mineToday) && !owed && !reclaim ? (
        <button
          type="button"
          className="gift-go"
          disabled
        >
          {mineToday ? (zh ? "已领取" : "Claimed") : zh ? "已结束" : "Ended"}
        </button>
      ) : wait ? (
        <>
          <p className="mt-3 text-sm leading-5 text-ink">
            {left > 0
              ? zh
                ? `这笔仓已盖章。请保持仓位，5 分钟后再点领取。还剩 ${Math.floor(left / 60)}:${(left % 60).toString().padStart(2, "0")}。只开仓不会出现这里。`
                : `Noted. Keep the position open, then claim after 5 minutes. ${Math.floor(left / 60)}:${(left % 60).toString().padStart(2, "0")} left. Closing it first voids this fill.`
              : zh
                ? "5 分钟已到。点领取，钱包只确认一次，奖金直接进钱包。仓位已经平掉的话，这一张作废。"
                : "5 minutes are up. One signature pays the prize. A closed position cannot be claimed."}
          </p>
          <button
            type="button"
            className="gift-go disabled:opacity-40"
            disabled={busy || left > 0}
            onClick={() => openSeal(book)}
          >
            {left > 0
              ? zh
                ? "请保持仓位"
                : "Keep it open"
              : zh
                ? "领取"
                : "Claim"}
          </button>
        </>
      ) : step === "join" ? (
        <button
          type="button"
          className="gift-go"
          disabled={busy}
          onClick={ask}
        >
          {zh ? "参与" : "Join"}
        </button>
      ) : step === "ask" ? (
        <div className="mt-3 bg-paper px-3 py-3 text-left">
          <p className="text-base text-ink">{zh ? "确认这一笔" : "Confirm this one"}</p>
          <p className="mt-2 text-sm text-ink/60">
            {zh ? "可用余额" : "Available"}
          </p>
          <p className="font-mono text-xl text-ink">
            {hold ? Number(hold).toLocaleString("en-US", { maximumFractionDigits: 6 }) : zh ? "读取中" : "Reading"}{" "}
            {stake.perp ? stake.symbol : selling ? taskName : unit}
          </p>
          <Fold zh={zh}>
            <p>
              {stake.perp
                ? zh
                  ? `用 ${stake.symbol} 在${taskName}按所选方向成交。保证金不够就点不同意。这一步只盖章，还不能领取红包。`
                  : `Fill ${taskName} with ${stake.symbol} on the chosen side. Decline if the margin is short. This only stamps. It does not pay the packet.`
                : selling
                ? zh
                  ? `卖出 ${taskName}，按池子价格换回 ${unit}。余额不够就点不同意。这一步只完成兑换，还不能领取红包。`
                  : `Sell ${taskName} for ${unit} at the pool price. Decline if the balance is short. This swap does not pay the packet.`
                : zh
                  ? `用 ${unit} 按池子价格兑换 ${taskName}。余额不够就点不同意。这一步只完成兑换，还不能领取红包。`
                  : `Swap ${unit} for ${taskName} at the pool price. Decline if the balance is short. This swap does not pay the packet.`}
            </p>
          </Fold>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button
              type="button"
              className="min-h-12 bg-card text-base text-ink"
              onClick={() => setStep("join")}
            >
              {zh ? "不同意" : "Decline"}
            </button>
            <button
              type="button"
              className="gift-go"
              onClick={() => setStep("go")}
            >
              {zh ? "同意" : "Agree"}
            </button>
          </div>
        </div>
      ) : step === "go" ? (
        <>
          <button type="button" className="gift-go" onClick={goTrade}>
            {localBusy
              ? zh
                ? "正在打开钱包…"
                : "Opening the wallet…"
              : stake.perp
                ? zh
                  ? "盖章"
                  : "Stamp"
                : zh
                  ? "去交易"
                  : "Trade"}
          </button>
        </>
      ) : step === "check" ? (
        <button
          type="button"
          className="gift-go"
          onClick={() => void check()}
        >
          {zh ? "验证" : "Check"}
        </button>
      ) : (
        <button
          type="button"
          className="gift-go"
          onClick={() => openSeal(book)}
        >
          {zh ? "打开红包" : "Open"}
        </button>
      )}
    </div>
  );
}

function payTotal(each: string, count: string): string {
  const amount = Number(each);
  const people = Number(count);
  if (!(amount > 0) || !Number.isInteger(people) || people < 1) return "";
  return (Math.round(amount * people * 1e8) / 1e8).toString();
}

function DeployerDesk({
  zh,
  chain,
  busy,
  assetId,
  setAssetId,
  eachText,
  setEachText,
  countText,
  setCountText,
  spotText,
  setSpotText,
  perpText,
  setPerpText,
  gate,
  setGate,
  life,
  setLife,
  taskId,
  setTaskId,
  placeDesk = false,
  onSave,
}: {
  zh: boolean;
  chain: GiftChain;
  busy: boolean;
  assetId: string;
  setAssetId: (v: string) => void;
  eachText: string;
  setEachText: (v: string) => void;
  countText: string;
  setCountText: (v: string) => void;
  spotText: string;
  setSpotText: (v: string) => void;
  perpText: string;
  setPerpText: (v: string) => void;
  gate: number;
  setGate: (v: number) => void;
  life: number;
  setLife: (v: number) => void;
  taskId: string;
  setTaskId: (v: string) => void;
  placeDesk?: boolean;
  onSave: () => void;
}) {
  const assets = GIFT_ASSETS[chain];
  const tasks = giftTasks(chain);
  const spots = tasks.filter((row) => !row.id.endsWith("perp"));
  const perps = tasks.filter((row) => row.id.endsWith("perp"));
  const asset = assets.find((row) => row.id === assetId) ?? assets[0];
  const task = tasks.find((row) => row.id === taskId) ?? spots[0];
  const perp = task.id.endsWith("perp");
  const cash = chain === "bsc" ? "USDT" : "USDT0";
  const total = payTotal(eachText, countText);
  const spot = Number(spotText);
  const ready = Boolean(total) && spot > 0;
  const [allowNote, setAllowNote] = useState("");
  return (
    <div className="gift-form">
      <Wheel
        label={zh ? "红包" : "Prize"}
        value={asset.id}
        options={assets.map((row) => ({ id: row.id, text: zh ? row.zh : row.en }))}
        onPick={setAssetId}
      />
      <label className="gift-field">
        <span>{zh ? "每人" : "Each"}</span>
        <input value={eachText} onChange={(e) => setEachText(e.target.value)} inputMode="decimal" className="h-10 min-w-0 flex-1 bg-transparent text-right font-mono text-lg text-ink outline-none" />
        <span className="w-16 text-right text-sm text-ink">{zh ? asset.zh : asset.en}</span>
      </label>
      <label className="gift-field">
        <span>{zh ? "人数" : "People"}</span>
        <input value={countText} onChange={(e) => setCountText(e.target.value)} inputMode="numeric" className="h-10 min-w-0 flex-1 bg-transparent text-right font-mono text-lg text-ink outline-none" />
      </label>
      <div className="gift-field justify-between">
        <span>{zh ? "付出" : "Pay"}</span>
        <span className="font-mono text-lg">{total ? `${total} ${zh ? asset.zh : asset.en}` : "—"}</span>
      </div>
      <Wheel
        label={zh ? "期限" : "Window"}
        value={String(life)}
        options={[
          { id: "86400", text: zh ? "24小时" : "24 hours" },
          { id: "604800", text: zh ? "一星期" : "1 week" },
          { id: "2592000", text: zh ? "一个月" : "1 month" },
        ]}
        onPick={(id) => setLife(Number(id))}
      />
      <Wheel
        label={zh ? "现货" : "Spot"}
        value={perp ? "off" : task.id}
        options={[{ id: "off", text: zh ? "不选" : "None" }, ...spots.map((row) => ({ id: row.id, text: zh ? row.zh : row.en }))]}
        onPick={(id) => {
          if (id === "off") return;
          setTaskId(id);
        }}
      />
      <Wheel
        label={zh ? "合约" : "Perp"}
        value={perp ? task.id : "off"}
        options={[{ id: "off", text: zh ? "不选" : "None" }, ...perps.map((row) => ({ id: row.id, text: zh ? row.zh : row.en }))]}
        onPick={(id) => {
          if (id === "off") {
            if (perp) setTaskId(spots[0]?.id ?? "bem");
            return;
          }
          setTaskId(id);
          if (!(Number(spotText) >= 1)) setSpotText("1");
        }}
      />
      <Wheel
        label={zh ? "方向" : "Side"}
        value={String(gate)}
        options={[
          { id: "0", text: zh ? (perp ? "做多" : "买入") : perp ? "Long" : "Buy" },
          { id: "1", text: zh ? (perp ? "做空" : "卖出") : perp ? "Short" : "Sell" },
        ]}
        onPick={(id) => setGate(Number(id))}
      />
      <label className="gift-field">
        <span>{perp ? cash : chain === "bsc" ? "BNB" : "OKB"}</span>
        <input value={spotText} onChange={(e) => setSpotText(e.target.value)} inputMode="decimal" className="h-10 min-w-0 flex-1 bg-transparent text-right font-mono text-lg text-ink outline-none" />
      </label>
      <Fold zh={zh}>
        <p>{taskLine(chain, task.token === "0x0000000000000000000000000000000000000000" ? 1n : BigInt(task.token), (() => { try { return parseUnits(spotText.trim() || "0", perp ? task.decimals : 18); } catch { return 0n; } })(), 0n, gate, zh)}</p>
        <p className="mt-1">{zh ? "确认后，这些奖金划入这一份红包。没领完的，到期后可以取回。" : "After you confirm, this prize is locked in the packet. What nobody claims can be taken back after it ends."}</p>
        {task.id === "taiperp" ? (
          <p className="mt-1">
            {zh
              ? "TAI 合约红包要多签先允许这一版，才开得出来。只允许 TAI 这一版，不改 BEM 和 UP。"
              : "A TAI perp packet opens only after the multisig allows this version. That allow is only for TAI. BEM and UP stay as they are."}
          </p>
        ) : null}
      </Fold>
      {task.id === "taiperp" && currentAccount()?.toLowerCase() === giftDeployer(chain).toLowerCase() ? (
        <button
          type="button"
          className="mt-2 h-11 w-full border border-gold text-sm"
          disabled={busy}
          onClick={() => {
            const who = currentAccount();
            if (!who) return;
            setAllowNote(zh ? "钱包正在打开。" : "The wallet is opening.");
            void allowTaiPerpCode(who)
              .then(() => setAllowNote(zh ? "已允许。可以再点确认打入。" : "Allowed. You can confirm the packet."))
              .catch(() => setAllowNote(zh ? "没有允许。只有 BSC 多签能签这一下。" : "Not allowed. Only the BSC multisig can sign this."));
          }}
        >
          {zh ? "允许 TAI 这一版" : "Allow this TAI version"}
        </button>
      ) : null}
      {allowNote ? <p className="mt-2 text-xs text-ink/70">{allowNote}</p> : null}
      <button type="button" className="gift-go disabled:opacity-40" disabled={busy || !ready} onClick={onSave}>
        {placeDesk ? (zh ? "放上发布台" : "Place the desk") : (zh ? "确认打入" : "Confirm")}
      </button>
    </div>
  );
}

function Wheel({
  label,
  value,
  options,
  onPick,
}: {
  label: string;
  value: string;
  options: { id: string; text: string }[];
  onPick: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const wait = useRef(0);
  const text = options.find((row) => row.id === value)?.text ?? "";
  useEffect(() => {
    if (!open || !box.current) return;
    const index = Math.max(0, options.findIndex((row) => row.id === value));
    box.current.scrollTop = index * 44;
  }, [open]);
  const settle = () => {
    window.clearTimeout(wait.current);
    wait.current = window.setTimeout(() => {
      const el = box.current;
      if (!el) return;
      const index = Math.round(el.scrollTop / 44);
      const next = options[Math.min(options.length - 1, Math.max(0, index))];
      if (next && next.id !== value) onPick(next.id);
    }, 80);
  };
  return (
    <div>
      <button type="button" className="gift-pick" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span>{label}</span>
        <span className="gift-pick-value">{text}</span>
      </button>
      {open ? (
        <div className="gift-wheel-wrap">
          <div
            ref={box}
            className="gift-wheel"
            onScroll={settle}
            onTouchMove={(event) => event.stopPropagation()}
          >
            <div className="gift-wheel-pad" />
            {options.map((row) => (
              <button
                key={row.id}
                type="button"
                className={row.id === value ? "is-on" : ""}
                onClick={() => {
                  onPick(row.id);
                  setOpen(false);
                }}
              >
                {row.text}
              </button>
            ))}
            <div className="gift-wheel-pad" />
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Fold({ zh, children }: { zh: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-2">
      <button
        type="button"
        className="min-h-11 w-full text-base text-ink/80"
        onClick={() => setOpen((v) => !v)}
      >
        {open ? (zh ? "收起" : "Hide") : zh ? "打开" : "Open"}
      </button>
      {open ? (
        <div className="bg-paper px-3 py-3 text-left text-base text-ink">{children}</div>
      ) : null}
    </div>
  );
}

function MineFunds({
  zh,
  books,
  now,
  self,
  busy,
  run,
  who,
  setNote,
}: {
  zh: boolean;
  books: RedRule[];
  now: number;
  self: string | null;
  busy: boolean;
  run: (job: () => Promise<"cheer" | "ok" | void>) => Promise<void>;
  who: () => Promise<string>;
  setNote: (v: string) => void;
}) {
  const [open, setOpen] = useState(true);
  const rows = books
    .filter((book) => book.asset && self && book.credit > 0n)
    .sort((a, b) => (a.endsAt < b.endsAt ? -1 : 1));
  if (!rows.length) return null;
  return (
    <div className="mb-3">
      <button
        type="button"
        className="flex min-h-11 w-full items-center justify-between text-base text-ink"
        onClick={() => setOpen((v) => !v)}
      >
        <span>{zh ? "我放出的" : "Mine"}</span>
        <span>{open ? (zh ? "收起" : "Hide") : zh ? "打开" : "Open"}</span>
      </button>
      {open
        ? rows.map((book) => {
            const ended = book.endsAt > 0n && BigInt(now) > book.endsAt;
            const name = book.asset ? (zh ? book.asset.zh : book.asset.en) : "";
            return (
              <div key={book.address} className="mt-2 bg-paper px-3 py-3 text-base text-ink">
                <p>
                  {book.chain === "bsc" ? "BSC" : "X Layer"} · {giftText(book.credit, book.asset)}{" "}
                  {name}
                </p>
                {ended ? (
                  <button
                    type="button"
                    className="gift-go disabled:opacity-40"
                    disabled={busy}
                    onClick={() => {
                      const asset = book.asset;
                      if (!asset) return;
                      void run(async () => {
                        await withdrawRed(
                          book.chain,
                          await who(),
                          formatUnits(book.credit, asset.decimals),
                          asset,
                          book.lane,
                          book.address,
                        );
                        setNote(zh ? "资金已经取回。" : "Funds received.");
                        return "ok" as const;
                      });
                    }}
                  >
                    {zh ? "取回" : "Take back"}
                  </button>
                ) : book.endsAt > 0n ? (
                  <DayClock until={Number(book.endsAt)} />
                ) : null}
              </div>
            );
          })
        : null}
    </div>
  );
}

export function PerpRedBar({
  chain,
  book,
  account,
  zh,
  pulse,
}: {
  chain: GiftChain;
  book: string;
  account: string | null;
  zh: boolean;
  pulse: string;
}) {
  const [row, setRow] = useState<{ pool: `0x${string}`; lane: GiftLane; phase: "note" | "wait" | "claim"; readyAt: number } | null>(null);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!account || !book.startsWith("0x")) {
      setRow(null);
      return;
    }
    let dead = false;
    void perpRedState(chain, book as `0x${string}`, account)
      .then((next) => {
        if (!dead) setRow(next);
      })
      .catch(() => {
        if (!dead) setRow(null);
      });
    return () => {
      dead = true;
    };
  }, [chain, book, account, pulse, note]);
  useEffect(() => {
    if (!row || row.phase !== "wait") return;
    const id = window.setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => window.clearInterval(id);
  }, [row]);
  if (!row) return null;
  const left = row.phase === "wait" ? Math.max(0, row.readyAt - now) : 0;
  const phase = row.phase === "wait" && left === 0 ? "claim" : row.phase;
  const clock = `${Math.floor(left / 60)}:${(left % 60).toString().padStart(2, "0")}`;
  const go = async () => {
    if (!account || busy) return;
    setBusy(true);
    setNote(
      phase === "note"
        ? zh
          ? "钱包只确认这一次登记。登记后照常交易。"
          : "The wallet confirms the registration once. Then keep trading."
        : zh
          ? "钱包只确认一次，奖金直接进钱包。"
          : "One signature pays the prize into this wallet.",
    );
    try {
      await tradeRed(chain, account, row.lane, row.pool);
      setNote(zh ? "奖金已进钱包。" : "The prize is in the wallet.");
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      setNote(
        message === "hold"
          ? zh
            ? "已登记。请保持仓位，到点再领。提前平仓将放弃奖励。"
            : "Noted. Keep the position open. Closing it early gives up the prize."
          : zh
            ? "没有完成。可以再点一次。"
            : "Not finished. Tap again.",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gold/40 px-3 py-2 text-xs">
      <p>
        {phase === "note"
          ? zh
            ? "有红包可以登记。签一次名即可，然后照常交易。"
            : "A red packet can be registered. One signature, then keep trading."
          : phase === "wait"
            ? zh
              ? `奖励 ${clock} 后可领`
              : `Reward in ${clock}`
            : zh
              ? "可领取"
              : "Ready to claim"}
      </p>
      {phase === "wait" ? null : (
        <button type="button" className="border border-gold px-2 py-1" disabled={busy} onClick={() => void go()}>
          {phase === "note" ? (zh ? "登记红包任务" : "Register") : zh ? "可领取" : "Claim"}
        </button>
      )}
      {note ? <p className="w-full text-ink/70">{note}</p> : null}
    </div>
  );
}

function DayClock({ until }: { until: number }) {
  const [left, setLeft] = useState(() => Math.max(0, until * 1000 - Date.now()));
  useEffect(() => {
    const id = window.setInterval(() => setLeft(Math.max(0, until * 1000 - Date.now())), 1000);
    return () => window.clearInterval(id);
  }, [until]);
  return <p className="font-mono text-sm tracking-widest text-ink/55">{sgClock(left)}</p>;
}

function WxSeal({
  personal,
  zh,
  busy,
  onOpen,
  onClose,
}: {
  personal: boolean;
  zh: boolean;
  busy: boolean;
  onOpen: () => void;
  onClose: () => void;
}) {
  const fill = personal ? "#1f6b4a" : "#c83c3c";
  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 px-6"
      onClick={onClose}
    >
      <div
        className="relative h-96 w-64 overflow-hidden"
        style={{ background: fill }}
        onClick={(event) => event.stopPropagation()}
      >
        <div
          className="absolute inset-x-0 top-0 h-52 rounded-b-[50%]"
          style={{ background: personal ? "#26845c" : "#e15a4a" }}
        />
        <button
          type="button"
          className="absolute left-1/2 top-40 grid h-20 w-20 -translate-x-1/2 place-items-center rounded-full bg-[#e6c36a] text-2xl text-[#6b1d12] shadow active:scale-95 disabled:opacity-40"
          disabled={busy}
          onClick={onOpen}
        >
          {zh ? "领取" : "Claim"}
        </button>
        <p className="absolute inset-x-4 bottom-8 text-center text-base text-[#fff7ea]">
          {zh
            ? "点领取后，奖金才进入你的钱包"
            : "The prize enters your wallet only after you claim"}
        </p>
      </div>
    </div>
  );
}

function Fireworks() {
  const sparks = Array.from({ length: 28 }, (_, i) => {
    const angle = (i / 28) * Math.PI * 2;
    const dist = 90 + (i % 5) * 28;
    return {
      dx: `${Math.cos(angle) * dist}px`,
      dy: `${Math.sin(angle) * dist}px`,
      color: ["#e6c36a", "#ff6b84", "#fff7ea", "#8c1c1c"][i % 4],
    };
  });
  return (
    <div className="tl-firework" aria-hidden="true">
      {sparks.map((spark, i) => (
        <span
          key={i}
          className="tl-spark"
          style={{
            background: spark.color,
            ["--dx" as string]: spark.dx,
            ["--dy" as string]: spark.dy,
            animationDelay: `${(i % 4) * 40}ms`,
          }}
        />
      ))}
    </div>
  );
}

function Cheer({
  amount,
  zh,
  onClose,
}: {
  name: string;
  amount: string;
  zh: boolean;
  onClose: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/70 px-6"
      onClick={onClose}
    >
      <button
        type="button"
        className="w-full max-w-sm border border-gold bg-paper px-6 py-8 text-center"
        onClick={(e) => e.stopPropagation()}
      >
        <svg viewBox="0 0 120 150" className="tl-god mx-auto h-40 w-32" aria-hidden="true">
          <rect x="28" y="58" width="64" height="78" rx="4" fill="#8c1c1c" />
          <rect x="28" y="88" width="64" height="14" fill="#e6c36a" />
          <rect x="54" y="58" width="12" height="78" fill="#e6c36a" />
          <circle cx="60" cy="34" r="16" fill="#f3d2b3" />
          <path d="M44 30h32v8H44z" fill="#111" />
          <path d="M48 22h24l4 8H44z" fill="#c9a227" />
          <path d="M46 42c6 8 22 8 28 0" fill="none" stroke="#111" strokeWidth="2" />
          <circle cx="54" cy="36" r="1.5" fill="#111" />
          <circle cx="66" cy="36" r="1.5" fill="#111" />
        </svg>
        <p className="mt-3 font-display text-3xl text-[#e6c36a]">{zh ? "恭喜发财" : "Fortune"}</p>
        <p className="mt-2 font-mono text-lg text-ink">{amount}</p>
        <p className="mt-2 text-base text-ink">
          {zh ? "奖金已经进入当前钱包。" : "The prize is now in this wallet."}
        </p>
      </button>
    </div>
  );
}
