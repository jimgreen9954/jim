import { useEffect, useState } from "react";

const KEY = "tapeliquid-trade-log";

export type FillRow = {
  t: number;
  text: string;
  href?: string;
  coin?: string;
  market?: "spot" | "perp";
  side?: "buy" | "sell" | "long" | "short" | "flat";
  size?: number;
};

export function rememberFill(
  text: string,
  href?: string,
  meta?: Pick<FillRow, "coin" | "market" | "side" | "size">,
) {
  if (typeof window === "undefined" || !text.trim()) return;
  try {
    const prev = JSON.parse(localStorage.getItem(KEY) || "[]") as FillRow[];
    const rows = Array.isArray(prev) ? prev : [];
    const next = [{ t: Date.now(), text: text.slice(0, 160), href, ...meta }, ...rows].slice(0, 40);
    localStorage.setItem(KEY, JSON.stringify(next));
    window.dispatchEvent(new Event("tape-fills"));
  } catch {
    /* a full store does not block the trade */
  }
}

function coinQty(n: number): string {
  if (!(n > 0)) return "";
  if (n >= 1000) return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  const digits = n >= 1 ? 4 : 6;
  return n.toFixed(digits).replace(/0+$/, "").replace(/\.$/, "");
}

export function fillWords(row: FillRow, zh: boolean): string {
  const qty = row.size && row.size > 0 ? coinQty(row.size) : "";
  const coin = row.coin || "";
  if (row.market === "perp" && qty && coin) {
    const verb =
      row.side === "short"
        ? zh
          ? "做空"
          : "Short"
        : row.side === "flat"
          ? zh
            ? "平仓"
            : "Close"
          : zh
            ? "做多"
            : "Long";
    return `${verb} ${qty} ${coin}`;
  }
  if (row.market === "spot" && qty && coin) {
    const verb = row.side === "sell" ? (zh ? "卖出" : "Sell") : zh ? "买入" : "Buy";
    return `${verb} ${qty} ${coin}`;
  }
  return row.text;
}

export function TradeQuota({ zh, buy, sell }: { zh: boolean; buy: string; sell: string }) {
  return (
    <div className="mt-2 grid grid-cols-2 border border-gold/40">
      <p className="min-w-0 px-2 py-2">
        <span className="block text-[10px] tracking-wide text-ink/45">
          {zh ? "可买入" : "Can buy"}
        </span>
        <span className="block truncate font-mono text-sm">{buy}</span>
      </p>
      <p className="min-w-0 border-l border-gold/40 px-2 py-2">
        <span className="block text-[10px] tracking-wide text-ink/45">
          {zh ? "可卖出" : "Can sell"}
        </span>
        <span className="block truncate font-mono text-sm">{sell}</span>
      </p>
    </div>
  );
}

export function TradeLog({ zh, coin, market }: { zh: boolean; coin?: string; market?: "spot" | "perp" }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<FillRow[]>([]);
  useEffect(() => {
    const read = () => {
      try {
        const parsed = JSON.parse(localStorage.getItem(KEY) || "[]") as FillRow[];
        const all = Array.isArray(parsed) ? parsed : [];
        const want = coin?.toUpperCase();
        setRows(
          all.filter((row) => {
            if (market && row.market && row.market !== market) return false;
            if (!want || !row.coin) return !want;
            return row.coin.toUpperCase() === want;
          }),
        );
      } catch {
        setRows([]);
      }
    };
    read();
    window.addEventListener("tape-fills", read);
    window.addEventListener("storage", read);
    return () => {
      window.removeEventListener("tape-fills", read);
      window.removeEventListener("storage", read);
    };
  }, [coin, market]);
  return (
    <div className="desk-extra mt-2 border border-gold/40">
      <button
        type="button"
        className="flex h-8 w-full items-center justify-between px-2 text-xs"
        onClick={() => setOpen((on) => !on)}
      >
        <span>{zh ? "交易记录" : "Trades"}</span>
        <span className="text-ink/45">{open ? (zh ? "收起" : "Hide") : rows.length}</span>
      </button>
      {open ? (
        <div className="max-h-36 overflow-auto border-t border-gold/30 px-2 py-1 font-mono text-[11px]">
          {rows.length === 0 ? (
            <p className="py-2 text-ink/45">{zh ? "还没有" : "None yet"}</p>
          ) : (
            rows.map((row) => (
              <p key={row.t} className="flex justify-between gap-2 py-1">
                <span className="shrink-0 text-ink/45">{new Date(row.t).toLocaleString()}</span>
                {row.href ? (
                  <a
                    className="min-w-0 truncate underline"
                    href={row.href}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {fillWords(row, zh)}
                  </a>
                ) : (
                  <span className="min-w-0 truncate">{fillWords(row, zh)}</span>
                )}
              </p>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}
