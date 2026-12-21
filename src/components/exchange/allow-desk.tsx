import { useEffect, useState } from "react";
import { formatUnits, parseUnits, encodeFunctionData, parseAbi, type Hex } from "viem";
import { BSC, bscClient } from "@/lib/bsc";
import { FEE_ONCE } from "@/lib/fee-pack";
import { FAB, FAB_BEM } from "@/lib/fab";
import { OKB } from "@/lib/okb";
import {
  BSC_REBATE,
  BTC_COIN_BOOK,
  ETH_COIN_BOOK,
  FAB_COIN_BOOK,
  KNOWN_XPERP,
  TAPE_COIN_BOOK,
  UP_COIN_BOOK,
  ZEC_COIN_BOOK,
} from "@/lib/perp";
import { OPEN_POOL } from "@/lib/tape-open-swap";
import { TAPE_TOKEN } from "@/lib/tape-pool";
import { UP_POOL } from "@/lib/up-official";
import { TAI_POOL } from "@/lib/tai-official";
import { TAI_BOOK } from "@/lib/tai-ship";
import { inverseAddress, OLD_INVERSE } from "@/lib/bem-inverse";
import { TAPE_BEM } from "@/lib/tape-pool";
import { useExchange } from "@/lib/exchange-store";
import { xClient } from "@/lib/xlayer";
import { currentAccount, ensureProvider, onAccount, switchDeskChain } from "@/lib/wallet";

const MAX = (1n << 256n) - 1n;
const PERMIT_MAX = (1n << 160n) - 1n;
const PERMIT2 = "0x000000000022D473030F116dDEE9F6B43aC78BA3" as Hex;
const FAB_ROUTER = "0xda00ae15d3a71466517129255255db7c0c0956d3" as Hex;
const X_V3 = "0x4f0c28f5926afda16bf2506d5d9e57ea190f9bca" as Hex;
const DAY = 30 * 24 * 60 * 60;

const erc20 = parseAbi([
  "function allowance(address,address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
  "function decimals() view returns (uint8)",
]);
const permitAbi = parseAbi([
  "function allowance(address,address,address) view returns (uint160 amount, uint48 expiration, uint48 nonce)",
  "function approve(address,address,uint160,uint48)",
]);

type Row = {
  id: string;
  chain: 56 | 196;
  what: string;
  token: Hex;
  symbol: string;
  spender: Hex;
  who: string;
  permit?: Hex;
  /** Coin-margin books take a typed amount. They are not an unlimited approval. */
  amount?: boolean;
};

const ROWS: Row[] = [
  { id: "bsc-bem-coin", chain: 56, what: "币本位", token: BSC.bem, symbol: "BEM", spender: "0x2653F1a63B6257994Ad2aEBcAd790A227707804f", who: "BEM 币本位", amount: true },
  { id: "bsc-bem-coin-old", chain: 56, what: "币本位", token: BSC.bem, symbol: "BEM", spender: OLD_INVERSE.bsc, who: "旧 BEM 币本位", amount: true },
  { id: "x-bem-coin", chain: 196, what: "币本位", token: TAPE_BEM, symbol: "BEM", spender: inverseAddress("xlayer") as Hex, who: "BEM 币本位", amount: true },
  { id: "x-bem-coin-dead", chain: 196, what: "币本位", token: TAPE_BEM, symbol: "BEM", spender: OLD_INVERSE.xlayer, who: "作废的 X Layer 币本位", amount: true },
  { id: "x-bem-coin-dead-2", chain: 196, what: "币本位", token: TAPE_BEM, symbol: "BEM", spender: "0xd0580192E98eA6CEB9c7b6191Ed2E27560911697", who: "作废的 X Layer 币本位", amount: true },
  { id: "x-bem-coin-dead-3", chain: 196, what: "币本位", token: TAPE_BEM, symbol: "BEM", spender: "0x521e98Ba48e58D34293d9628E76C1b6E366906fF", who: "作废的 X Layer 币本位", amount: true },
  { id: "bsc-usdt-spot", chain: 56, what: "现货", token: BSC.usdt, symbol: "USDT", spender: BSC.router, who: "现货路由" },
  { id: "bsc-bem-spot", chain: 56, what: "现货", token: BSC.bem, symbol: "BEM", spender: BSC.router, who: "现货路由" },
  { id: "bsc-bem-bnb", chain: 56, what: "现货", token: BSC.bem, symbol: "BEM", spender: BSC.router, who: "BEM/BNB" },
  { id: "bsc-bnb-bem", chain: 56, what: "现货", token: BSC.wbnb, symbol: "BNB", spender: BSC.router, who: "BEM/BNB" },
  { id: "bsc-up-pool", chain: 56, what: "现货", token: BSC.up, symbol: "UP", spender: UP_POOL, who: "UP 池" },
  { id: "bsc-bem-up", chain: 56, what: "现货", token: BSC.bem, symbol: "BEM", spender: UP_POOL, who: "UP 池" },
  { id: "bsc-usdt-up", chain: 56, what: "现货", token: BSC.usdt, symbol: "USDT", spender: UP_POOL, who: "UP 池" },
  { id: "bsc-tai-pool", chain: 56, what: "现货", token: BSC.tai, symbol: "TAI", spender: TAI_POOL, who: "TAI 池" },
  { id: "bsc-bem-tai", chain: 56, what: "现货", token: BSC.bem, symbol: "BEM", spender: TAI_POOL, who: "TAI 池" },
  { id: "bsc-usdt-tai", chain: 56, what: "现货", token: BSC.usdt, symbol: "USDT", spender: TAI_POOL, who: "TAI 池" },
  { id: "bsc-usdt-fee", chain: 56, what: "台费", token: BSC.usdt, symbol: "USDT", spender: FEE_ONCE[56], who: "台费" },
  { id: "bsc-bem-fee", chain: 56, what: "台费", token: BSC.bem, symbol: "BEM", spender: FEE_ONCE[56], who: "台费" },
  { id: "bsc-up-fee", chain: 56, what: "台费", token: BSC.up, symbol: "UP", spender: FEE_ONCE[56], who: "台费" },
  { id: "bsc-tai-fee", chain: 56, what: "台费", token: BSC.tai, symbol: "TAI", spender: FEE_ONCE[56], who: "台费" },
  { id: "bsc-bem-perp", chain: 56, what: "合约", token: BSC.usdt, symbol: "USDT", spender: BSC_REBATE, who: "BEM 合约" },
  { id: "bsc-btc-perp", chain: 56, what: "合约", token: BSC.usdt, symbol: "USDT", spender: BTC_COIN_BOOK, who: "BTC 合约" },
  { id: "bsc-eth-perp", chain: 56, what: "合约", token: BSC.usdt, symbol: "USDT", spender: ETH_COIN_BOOK, who: "ETH 合约" },
  { id: "bsc-zec-perp", chain: 56, what: "合约", token: BSC.usdt, symbol: "USDT", spender: ZEC_COIN_BOOK, who: "ZEC 合约" },
  { id: "bsc-up-perp", chain: 56, what: "合约", token: BSC.usdt, symbol: "USDT", spender: UP_COIN_BOOK, who: "UP 合约" },
  { id: "bsc-tai-perp", chain: 56, what: "合约", token: BSC.usdt, symbol: "USDT", spender: TAI_BOOK, who: "TAI 合约" },
  { id: "x-usdt-spot", chain: 196, what: "现货", token: OKB.usdt, symbol: "USDT0", spender: OKB.router, who: "现货路由" },
  { id: "x-bem-v3", chain: 196, what: "现货", token: FAB_BEM, symbol: "BEM", spender: X_V3, who: "BEM/OKB" },
  { id: "x-okb-bem", chain: 196, what: "现货", token: OKB.wokb, symbol: "OKB", spender: X_V3, who: "BEM/OKB" },
  { id: "x-tape-pool", chain: 196, what: "现货", token: TAPE_TOKEN, symbol: "TAPE", spender: OPEN_POOL, who: "TAPE 池" },
  { id: "x-bem-pool", chain: 196, what: "现货", token: FAB_BEM, symbol: "BEM", spender: OPEN_POOL, who: "TAPE 池" },
  { id: "x-bem-permit", chain: 196, what: "现货", token: FAB_BEM, symbol: "BEM", spender: PERMIT2, who: "Permit2" },
  { id: "x-fab-permit", chain: 196, what: "现货", token: FAB, symbol: "FAB", spender: PERMIT2, who: "Permit2" },
  { id: "x-bem-fab", chain: 196, what: "现货", token: FAB_BEM, symbol: "BEM", spender: PERMIT2, who: "FAB 路由", permit: FAB_ROUTER },
  { id: "x-fab-router", chain: 196, what: "现货", token: FAB, symbol: "FAB", spender: PERMIT2, who: "FAB 路由", permit: FAB_ROUTER },
  { id: "x-usdt-fee", chain: 196, what: "台费", token: OKB.usdt, symbol: "USDT0", spender: FEE_ONCE[196], who: "台费" },
  { id: "x-bem-fee", chain: 196, what: "台费", token: FAB_BEM, symbol: "BEM", spender: FEE_ONCE[196], who: "台费" },
  { id: "x-tape-fee", chain: 196, what: "台费", token: TAPE_TOKEN, symbol: "TAPE", spender: FEE_ONCE[196], who: "台费" },
  { id: "x-fab-fee", chain: 196, what: "台费", token: FAB, symbol: "FAB", spender: FEE_ONCE[196], who: "台费" },
  { id: "x-bem-perp", chain: 196, what: "合约", token: OKB.usdt, symbol: "USDT0", spender: KNOWN_XPERP, who: "BEM 合约" },
  { id: "x-tape-perp", chain: 196, what: "合约", token: OKB.usdt, symbol: "USDT0", spender: TAPE_COIN_BOOK, who: "TAPE 合约" },
  { id: "x-fab-perp", chain: 196, what: "合约", token: OKB.usdt, symbol: "USDT0", spender: FAB_COIN_BOOK, who: "FAB 合约" },
];

function clientOf(chain: 56 | 196) {
  return chain === 56 ? bscClient : xClient;
}

function short(addr: string) {
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

export function AllowDesk() {
  const zh = useExchange((s) => s.lang) === "zh";
  const [account, setAccount] = useState<string | null>(currentAccount());
  const [left, setLeft] = useState<Record<string, bigint>>({});
  const [until, setUntil] = useState<Record<string, bigint>>({});
  const [digits, setDigits] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [qty, setQty] = useState<Record<string, string>>({});
  useEffect(() => onAccount(setAccount), []);
  useEffect(() => {
    if (!account) {
      setLeft({});
      return;
    }
    let dead = false;
    const pull = async () => {
      const next: Record<string, bigint> = {};
      const exp: Record<string, bigint> = {};
      const dec: Record<string, number> = {};
      await Promise.all(
        ROWS.map(async (row) => {
          const c = clientOf(row.chain);
          try {
            if (dec[row.token] == null) {
              dec[row.token] = Number(await c.readContract({ address: row.token, abi: erc20, functionName: "decimals" }));
            }
            if (row.permit) {
              const got = await c.readContract({
                address: PERMIT2,
                abi: permitAbi,
                functionName: "allowance",
                args: [account as Hex, row.token, row.permit],
              });
              next[row.id] = BigInt(got[0]);
              exp[row.id] = BigInt(got[1]);
              return;
            }
            next[row.id] = await c.readContract({
              address: row.token,
              abi: erc20,
              functionName: "allowance",
              args: [account as Hex, row.spender],
            });
          } catch {
            next[row.id] = 0n;
          }
        }),
      );
      if (!dead) {
        setLeft(next);
        setUntil(exp);
        setDigits(dec);
      }
    };
    void pull();
    return () => {
      dead = true;
    };
  }, [account, busy]);
  const send = async (row: Row, grant: boolean) => {
    const from = currentAccount();
    if (!from) throw new Error("nowallet");
    const eth = await ensureProvider();
    await switchDeskChain(row.chain);
    const now = Math.floor(Date.now() / 1000);
    let value = grant ? MAX : 0n;
    if (row.amount) {
      if (!grant) value = 0n;
      else {
        const text = (qty[row.id] ?? "").trim();
        const dec = digits[row.token];
        if (dec == null) throw new Error("digits");
        if (!/^\d+(\.\d+)?$/.test(text)) throw new Error("amount");
        try {
          value = parseUnits(text, dec);
        } catch {
          throw new Error("amount");
        }
        if (value <= 0n) throw new Error("amount");
      }
    }
    const data = row.permit
      ? encodeFunctionData({
          abi: permitAbi,
          functionName: "approve",
          args: [row.token, row.permit, grant ? PERMIT_MAX : 0n, grant ? now + DAY : 0],
        })
      : encodeFunctionData({
          abi: erc20,
          functionName: "approve",
          args: [row.spender, row.amount ? value : grant ? MAX : 0n],
        });
    const to = row.permit ? PERMIT2 : row.token;
    const hash = (await eth.request({
      method: "eth_sendTransaction",
      params: [{ from, to, data, chainId: row.chain === 56 ? "0x38" : "0xc4" }],
    })) as Hex;
    await clientOf(row.chain).waitForTransactionReceipt({ hash, timeout: 90_000 });
  };
  const run = (row: Row, grant: boolean) => {
    setBusy(row.id);
    setNote(null);
    void send(row, grant)
      .then(() => setNote(zh ? (grant ? "授权已写上。" : "这笔授权已改成 0。") : grant ? "Approved." : "That allowance is now zero."))
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : "";
        if ((err as { code?: number }).code === 4001) setNote(zh ? "你在钱包里取消了。" : "Cancelled in the wallet.");
        else if (message === "amount") setNote(zh ? "先填要授的 BEM 数量。" : "Enter the BEM amount first.");
        else if (message === "digits") setNote(zh ? "额度还在读。等一下再点。" : "The allowance is still loading. Wait, then tap again.");
        else if (/non-zero|approve/i.test(message))
          setNote(zh ? "授权额度还不够。再点一次「授权」，授更多。" : "The allowance is still not enough. Tap Allow again to authorize more.");
        else setNote(message ? message.slice(0, 140) : zh ? "没有写上。" : "It was not written.");
      })
      .finally(() => setBusy(null));
  };
  const shown = (row: Row) => {
    const raw = left[row.id];
    if (raw == null) return "…";
    const now = BigInt(Math.floor(Date.now() / 1000));
    if (row.permit && (until[row.id] ?? 0n) < now) return zh ? "没有" : "Off";
    const dec = digits[row.token] ?? 18;
    if (raw === 0n) return zh ? "没有" : "Off";
    if (raw > 10n ** BigInt(dec + 4)) return zh ? "已开" : "On";
    const text = formatUnits(raw, dec);
    return text.length > 12 ? `${text.slice(0, 12)}…` : text;
  };
  return (
    <section className="mx-auto w-full max-w-3xl border border-gold bg-card px-3 py-3 text-ink">
      <h1 className="text-base">{zh ? "授权" : "Allowances"}</h1>
      <p className="mt-1 text-xs text-ink/70">
        {zh
          ? "没有额度时，下单会弹出授权。额度不够这一笔时，来这里点「授权」再授更多。取消才是把额度改成 0。币本位填 BEM 数量再授权，不会授成无限。旧额度不是 0 又不够下一笔时，先取消再授。"
          : "A first order opens an approval. If that allowance is not enough, tap Allow here to authorize more. Cancel is what sets it to zero. Coin margin takes a BEM amount. It is not unlimited. A leftover that is not zero and is too small must be cancelled first."}
      </p>
      {!account ? <p className="mt-3 text-sm text-ink/70">{zh ? "先登录。" : "Log in first."}</p> : null}
      <ul className="mt-3 divide-y divide-gold/30 border border-gold/40">
        {ROWS.map((row) => (
          <li key={row.id} className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:gap-3">
            <div className="flex min-w-0 flex-1 items-start gap-3">
              <span className="w-14 shrink-0 pt-0.5 text-[11px] text-ink/45">{row.chain === 56 ? "BSC" : "X Layer"}</span>
              <span className="min-w-0">
                <span className="block truncate text-sm">
                  <span className="text-ink/55">{row.what}</span> {row.symbol}
                  <span className="text-ink/55"> → {row.who}</span>
                </span>
                <span className="mt-0.5 block font-mono text-[11px] text-ink/40">{short(row.permit ?? row.spender)}</span>
              </span>
            </div>
            <div className="flex items-center justify-end gap-2 pl-[4.25rem] sm:pl-0">
              <span className="mr-auto text-xs tabular-nums text-ink/70 sm:mr-0 sm:w-14 sm:text-right">{shown(row)}</span>
              {row.amount ? (
                <input
                  inputMode="decimal"
                  value={qty[row.id] ?? ""}
                  onChange={(event) =>
                    setQty((prev) => ({ ...prev, [row.id]: event.target.value.replace(/[^\d.]/g, "") }))
                  }
                  placeholder={zh ? "数量" : "Amount"}
                  className="h-8 w-[5.5rem] border border-gold/50 bg-transparent px-2 font-mono text-xs outline-none"
                />
              ) : null}
              <button
                type="button"
                className="h-8 shrink-0 border border-gold px-2 text-xs disabled:opacity-40"
                disabled={!account || busy !== null}
                onClick={() => run(row, true)}
              >
                {busy === row.id ? "…" : zh ? "授权" : "Allow"}
              </button>
              <button
                type="button"
                className="h-8 shrink-0 border border-sell px-2 text-xs text-sell disabled:opacity-40"
                disabled={!account || busy !== null}
                onClick={() => run(row, false)}
              >
                {zh ? "取消" : "Cancel"}
              </button>
            </div>
          </li>
        ))}
      </ul>
      {note ? <p className="mt-2 text-xs">{note}</p> : null}
    </section>
  );
}
