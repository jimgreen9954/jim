type Eth = {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  on?: (event: string, cb: (accounts: string[]) => void) => void;
};

export type WalletKind = "okx" | "binance" | "scan" | "tape";
export type DeskChain = 56 | 196;

let openLink: string | null = null;
const linkListeners = new Set<(next: string | null) => void>();
let current: Eth | null = null;
let account: string | null = null;
let kind: WalletKind = "okx";
let mode: "jump" | "scan" = "jump";
let dropped = false;
const listeners = new Set<(next: string | null) => void>();

export function currentAccount(): string | null {
  return account;
}

export function onAccount(cb: (next: string | null) => void): () => void {
  listeners.add(cb);
  cb(account);
  return () => listeners.delete(cb);
}

export function onOpenLink(cb: (next: string | null) => void): () => void {
  linkListeners.add(cb);
  cb(openLink);
  return () => linkListeners.delete(cb);
}

let pairUri: string | null = null;
const pairListeners = new Set<(next: string | null) => void>();

export function onPairUri(cb: (next: string | null) => void): () => void {
  pairListeners.add(cb);
  cb(pairUri);
  return () => pairListeners.delete(cb);
}

function publishPair(next: string | null) {
  pairUri = next;
  pairListeners.forEach((cb) => cb(next));
}

function publishLink(next: string | null) {
  openLink = next;
  linkListeners.forEach((cb) => cb(next));
}

let jumpHeld = false;
let tradePrompt = false;
const promptListeners = new Set<(open: boolean) => void>();

export function onTradePrompt(cb: (open: boolean) => void): () => void {
  promptListeners.add(cb);
  cb(tradePrompt);
  return () => promptListeners.delete(cb);
}

function publishPrompt(open: boolean) {
  tradePrompt = open;
  promptListeners.forEach((cb) => cb(open));
}

export function walletMode(): "jump" | "scan" {
  return mode;
}

export function remoteWallet(): boolean {
  if (okxInjected() || binanceInjected() || tapeInjected()) return false;
  if (kind === "tape") return false;
  if (current && !remote) return false;
  if (mode === "scan" || kind === "binance") return true;
  return kind === "okx" && !okxInjected();
}

export function inWalletBrowser(): boolean {
  if (kind === "tape" || tapeInjected() || tapeBrowser()) return true;
  if (current && !remote && phoneBrowser()) return true;
  if (!phoneBrowser()) return false;
  if (okxInjected() || binanceInjected()) return true;
  return /OKApp|OKEx|BinanceWallet|BNC\//i.test(navigator.userAgent);
}

export function showWalletJump() {
  if (inWalletBrowser()) return;
  jumpHeld = true;
  if (!phoneBrowser()) return;
  publishPrompt(true);
  if (mode === "scan") {
    publishLink(null);
    publishPhone("扫码钱包");
    return;
  }
  const openApp = kind === "binance" ? "bnc://app.binance.com/cedefi/" : null;
  if (openApp && (!openLink || !/[?&](param|topic|uri)=/i.test(openLink))) publishLink(openApp);
}

export function dismissWalletPrompt() {
  publishPrompt(false);
  if (!jumpHeld) publishLink(null);
}

export function hideWalletJump() {
  jumpHeld = false;
  publishPrompt(false);
  publishPhone(null);
  publishLink(null);
}

function releaseLink() {
  if (jumpHeld) return;
  publishPhone(null);
  publishLink(null);
}

function remember(next: string | null) {
  if (dropped && next) return;
  account = next;
  listeners.forEach((cb) => cb(next));
}

export async function resumeSession(): Promise<void> {
  if (account || dropped) return;
  const eth = tapeInjected() ?? okxInjected() ?? binanceInjected() ?? host().ethereum ?? null;
  if (!eth) return;
  try {
    const accounts = await eth.request({ method: "eth_accounts" });
    const next = accountOf(accounts);
    if (!next) return;
    current = eth;
    kind = eth === binanceInjected() ? "binance" : tapeInjected() || tapeBrowser() ? "tape" : "okx";
    remember(next);
    eth.on?.("accountsChanged", ((rows: unknown) => remember(accountOf(rows))) as (accounts: string[]) => void);
    eth.on?.("chainChanged", ((hex: unknown) => rememberChain(parseChainId(hex))) as (accounts: string[]) => void);
    void refreshChain(eth);
  } catch {
    /* No stored session. The connect button stays. */
  }
}

export function rememberAccount(next: string) {
  remember(next);
}

type Host = Window & {
  okxwallet?: Eth;
  binancew3w?: { ethereum?: Eth; request?: Eth["request"] };
  BinanceChain?: Eth;
  tapetape?: Eth;
  tapeWallet?: Eth;
  dewebWallet?: { isDeWeb?: boolean };
  ethereum?: Eth & {
    isOkxWallet?: boolean;
    isBinance?: boolean;
    isBinanceWallet?: boolean;
    isDeWeb?: boolean;
    isTapeTape?: boolean;
    isTapeBrowser?: boolean;
    isTape?: boolean;
    providers?: Array<Eth & { isBinance?: boolean; isBinanceWallet?: boolean; isDeWeb?: boolean; isTapeTape?: boolean }>;
  };
};

type Announced = { info?: { rdns?: string; name?: string }; provider?: Eth };

const announced: Announced[] = [];
let watched = false;

function watchWallets() {
  if (typeof window === "undefined" || watched) return;
  watched = true;
  window.addEventListener("eip6963:announceProvider", ((event: Event) => {
    const detail = (event as CustomEvent<Announced>).detail;
    if (!detail?.provider) return;
    if (!announced.some((row) => row.provider === detail.provider)) announced.push(detail);
  }) as EventListener);
  window.dispatchEvent(new Event("eip6963:requestProvider"));
}

function host(): Host {
  return window as Host;
}

export function accountOf(value: unknown): string | null {
  if (typeof value === "string" && /^0x[a-fA-F0-9]{40}$/.test(value)) return value;
  if (!Array.isArray(value)) return null;
  for (const row of value) {
    if (typeof row === "string" && /^0x[a-fA-F0-9]{40}$/.test(row)) return row;
  }
  return null;
}

function binanceMark(eth: (Eth & { isBinance?: boolean; isBinanceWallet?: boolean }) | null | undefined): boolean {
  return Boolean(eth && (eth.isBinance || eth.isBinanceWallet));
}

export function okxInjected(): Eth | null {
  const w = host();
  if (w.okxwallet) return w.okxwallet;
  if (w.ethereum?.isOkxWallet) return w.ethereum;
  return null;
}

export function binanceInjected(): Eth | null {
  watchWallets();
  const w = host();
  if (w.binancew3w?.ethereum?.request) return w.binancew3w.ethereum;
  if (w.binancew3w && typeof w.binancew3w.request === "function") return w.binancew3w as Eth;
  if (w.BinanceChain?.request) return w.BinanceChain;
  if (binanceMark(w.ethereum)) return w.ethereum ?? null;
  const listed = w.ethereum?.providers?.find((row) => row.isBinance || row.isBinanceWallet);
  if (listed) return listed;
  const found = announced.find((row) => {
    const name = `${row.info?.rdns ?? ""} ${row.info?.name ?? ""}`.toLowerCase();
    return name.includes("binance");
  });
  return found?.provider ?? null;
}

function tapeFlags(eth: Eth | null | undefined): boolean {
  if (!eth) return false;
  const row = eth as Eth & { isDeWeb?: boolean; isTapeTape?: boolean; isTapeBrowser?: boolean; isTape?: boolean };
  return Boolean(row.isDeWeb || row.isTapeTape || row.isTapeBrowser || row.isTape);
}

export function tapeBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  return /TapeTape|DeWEB|TapeBrowser/i.test(navigator.userAgent);
}

export function tapeInjected(): Eth | null {
  watchWallets();
  const w = host();
  if (w.tapetape?.request) return w.tapetape;
  if (w.tapeWallet?.request) return w.tapeWallet;
  if (tapeFlags(w.ethereum)) return w.ethereum ?? null;
  if (tapeFlags(w.okxwallet)) return w.okxwallet ?? null;
  const listed = w.ethereum?.providers?.find((row) => tapeFlags(row));
  if (listed?.request) return listed;
  if (w.dewebWallet?.isDeWeb && w.ethereum?.request) return w.ethereum;
  const found = announced.find((row) => {
    const name = `${row.info?.rdns ?? ""} ${row.info?.name ?? ""}`.toLowerCase();
    return name.includes("tapetape") || name.includes("deweb") || name.includes("tapebrowser");
  });
  if (found?.provider) return found.provider;
  if (tapeBrowser() && w.ethereum?.request) return w.ethereum;
  return null;
}

async function waitTape(): Promise<Eth | null> {
  const ready = tapeInjected();
  if (ready) return ready;
  watchWallets();
  window.dispatchEvent(new Event("eip6963:requestProvider"));
  for (let i = 0; i < 10; i += 1) {
    await new Promise((resolve) => window.setTimeout(resolve, 100));
    const next = tapeInjected();
    if (next) return next;
  }
  return tapeBrowser() ? host().ethereum ?? null : null;
}

export async function connectTape(): Promise<string> {
  if (account && current && kind === "tape") return account;
  const eth = tapeInjected() ?? host().ethereum ?? (await waitTape());
  if (!eth?.request) throw new Error("tapetape");
  dropped = false;
  mode = "jump";
  kind = "tape";
  return useInjected(eth);
}

async function waitBinance(): Promise<Eth | null> {
  const ready = binanceInjected();
  if (ready) return ready;
  watchWallets();
  window.dispatchEvent(new Event("eip6963:requestProvider"));
  for (let i = 0; i < 8; i += 1) {
    await new Promise((resolve) => window.setTimeout(resolve, 150));
    const next = binanceInjected();
    if (next) return next;
  }
  return null;
}

function rememberWalletLink(url: string) {
  const next = url.trim();
  if (!next) return;
  const text = next.toLowerCase();
  const binance = text.startsWith("bnc:") || text.includes("binance.com") || text.startsWith("intent:");
  const okx = text.startsWith("okx") || text.includes("okx.com") || text.startsWith("intent:");
  if (kind === "binance" && !binance) return;
  if (kind === "okx" && !okx) return;
  const payload = /[?&](param|topic|uri)=/i.test(next);
  const kept = openLink ?? "";
  const keptPayload = /[?&](param|topic|uri)=/i.test(kept);
  if (!payload && keptPayload) return;
  const ios = typeof navigator !== "undefined" && /iPhone|iPad|iPod/i.test(navigator.userAgent);
  const web = /okx\.com|binance\.com/i.test(next);
  if (ios && web && payload) {
    publishLink(next);
    return;
  }
  if (ios && payload && keptPayload && /okx\.com|binance\.com/i.test(kept)) return;
  publishLink(tappableLink(next));
}

function tappableLink(url: string): string {
  const android = typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);
  if (!android || !/^(okx|okxwallet|okxweb3):/i.test(url)) return url;
  const scheme = url.slice(0, url.indexOf(":"));
  const body = url.slice(scheme.length + 3);
  return `intent://${body}#Intent;scheme=${scheme};package=com.okinc.okex.gp;end`;
}

function holdNavigation(url: string): boolean {
  const text = url.toLowerCase();
  const wallet =
    text.startsWith("okx://") ||
    text.startsWith("okxwallet://") ||
    text.startsWith("okxweb3://") ||
    text.startsWith("bnc:") ||
    text.includes("link.okx.com") ||
    text.includes("web3.okx.com") ||
    text.includes("web3link.okx.com") ||
    text.includes("okx.com/download") ||
    text.includes("/ul/connect") ||
    text.includes("app.binance.com") ||
    text.includes("dapp/url") ||
    text.includes("dappurl=");
  if (!wallet) return false;
  rememberWalletLink(url);
  return true;
}

function stayOnPage() {
  if (typeof window === "undefined" || armed) return;
  armed = true;
  const original = window.open.bind(window);
  window.open = (url?: string | URL, target?: string, features?: string) => {
    const text = url == null ? "" : String(url);
    if (holdNavigation(text)) return null;
    return original(url, target, features);
  };
  const proto = Location.prototype;
  const desc = Object.getOwnPropertyDescriptor(proto, "href");
  if (desc?.get && desc.set) {
    try {
      Object.defineProperty(proto, "href", {
        configurable: true,
        enumerable: desc.enumerable ?? true,
        get() {
          return desc.get!.call(this);
        },
        set(value: string) {
          const text = String(value);
          if (holdNavigation(text)) return;
          desc.set!.call(this, text);
        },
      });
    } catch {
      /* Some browsers refuse the setter. window.open is still held. */
    }
  }
  const assign = proto.assign;
  proto.assign = function (url: string | URL) {
    const text = String(url);
    if (holdNavigation(text)) return;
    return assign.call(this, url);
  };
  const replace = proto.replace;
  proto.replace = function (url: string | URL) {
    const text = String(url);
    if (holdNavigation(text)) return;
    return replace.call(this, url);
  };
}

let armed = false;

async function useInjected(eth: Eth): Promise<string> {
  dropped = false;
  current = eth;
  const accounts = await eth.request({ method: "eth_requestAccounts" });
  const next = accountOf(accounts);
  if (!next) throw new Error("nowallet");
  remember(next);
  eth.on?.("accountsChanged", ((rows: unknown) => remember(accountOf(rows))) as (accounts: string[]) => void);
  eth.on?.("chainChanged", ((hex: unknown) => rememberChain(parseChainId(hex))) as (accounts: string[]) => void);
  void refreshChain(eth);
  return next;
}

const quiet = { openUniversalUrl: true as const };

async function connectOkxRemote(): Promise<string> {
  publishPair(null);
  const { OKXUniversalProvider, OpenAppLinkType } = await import("@okxconnect/universal-provider");
  const okx = await OKXUniversalProvider.init({
    dappMetaData: {
      name: "TAPELIQUID",
      icon: `${window.location.origin}/mark.jpg`,
    },
    openAppLinkType: OpenAppLinkType.DeepLink,
  });
  stayOnPage();
  okx.on("display_uri", (uri: string) => {
    const text = String(uri);
    if (text.toLowerCase().startsWith("wc:")) {
      if (!account && (mode === "scan" || !phoneBrowser())) publishPair(text);
      return;
    }
    holdNavigation(text);
  });
  const signClient = (okx as { client?: { sessionConfig?: Record<string, unknown> } }).client;
  if (signClient) signClient.sessionConfig = { ...(signClient.sessionConfig ?? {}), ...quiet };
  if (!okx.connected()) {
    await new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        if (!openLink && !account) reject(new Error("nowallet"));
      }, 300000);
      okx
        .connect({
          namespaces: {
            eip155: {
              chains: ["eip155:56"],
              defaultChain: "56",
              rpcMap: {
                "56": "https://bsc.publicnode.com",
              },
            },
          },
          optionalNamespaces: {
            eip155: {
              chains: ["eip155:196"],
              rpcMap: {
                "196": "https://xlayerrpc.okx.com",
              },
            },
          },
          sessionConfig: quiet,
        })
        .then((session) => {
          window.clearTimeout(timer);
          resolve(session);
        })
        .catch((err: unknown) => {
          window.clearTimeout(timer);
          reject(err);
        });
    });
    publishLink(null);
  }
  const wrapped: Eth = {
    request: async (args) => {
      stayOnPage();
      if (signClient) signClient.sessionConfig = { ...(signClient.sessionConfig ?? {}), openUniversalUrl: true };
      const row = (args.params as { chainId?: string }[] | { chainId?: string } | undefined);
      const first = Array.isArray(row) ? row[0] : row;
      const hex = first?.chainId;
      const id = hex && hex.startsWith("0x") ? Number.parseInt(hex, 16) : 0;
      const known = id === 56 || id === 196;
      if (known) okx.setDefaultChain(String(id));
      const chain = known ? `eip155:${id}` : undefined;
      const ask = okx.request as (payload: typeof args, chainId?: string) => Promise<unknown>;
      const signing =
        args.method === "eth_sendTransaction" ||
        args.method === "wallet_switchEthereumChain" ||
        args.method === "wallet_addEthereumChain";
      try {
        if (signing) showWalletJump();
        if (args.method === "wallet_switchEthereumChain" && known) {
          try {
            await ask(args, chain);
          } catch (err) {
            const code = typeof err === "object" && err ? Number((err as { code?: number }).code) : NaN;
            const msg = err instanceof Error ? err.message : String(err);
            if (code === 4001 || /user rejected|user denied/i.test(msg)) throw err;
            await ask(
              { method: "wallet_addEthereumChain", params: [DESK_CHAINS[id as DeskChain].add] },
              chain,
            );
          }
          okx.setDefaultChain(String(id));
          return null;
        }
        if (!chain) return await ask(args);
        return await ask(args, chain);
      } finally {
        releaseLink();
      }
    },
  };
  current = wrapped;
  dropped = false;
  const accounts = (await wrapped.request({ method: "eth_requestAccounts" })) as string[];
  const next = accounts[0];
  if (!next) throw new Error("nowallet");
  remember(next);
  return next;
}

let remote: { disconnect: () => Promise<void> } | null = null;
let phoneAsk: string | null = null;
const phoneListeners = new Set<(next: string | null) => void>();

export function onPhoneAsk(cb: (next: string | null) => void): () => void {
  phoneListeners.add(cb);
  cb(phoneAsk);
  return () => phoneListeners.delete(cb);
}

function publishPhone(next: string | null) {
  phoneAsk = next;
  phoneListeners.forEach((cb) => cb(next));
}

const PHONE_METHODS = new Set([
  "eth_sendTransaction",
  "personal_sign",
  "eth_sign",
  "eth_signTypedData",
  "eth_signTypedData_v3",
  "eth_signTypedData_v4",
  "wallet_switchEthereumChain",
  "wallet_addEthereumChain",
]);

const WC_PROJECT =
  (import.meta.env.VITE_WC_PROJECT_ID as string | undefined)?.trim() ||
  "7de890813641057dcfb68236748acae2";

let remotePeerOkx = false;

function peerIsOkx(meta?: { name?: string; url?: string }): boolean {
  return /okx|okex/i.test(`${meta?.name ?? ""} ${meta?.url ?? ""}`);
}

function addressFromSession(session: {
  namespaces?: Record<string, { accounts?: string[] }>;
} | undefined): { address: string; chainId: number } | null {
  const found: { address: string; chainId: number }[] = [];
  for (const group of Object.values(session?.namespaces ?? {})) {
    for (const row of group.accounts ?? []) {
      const parts = row.split(":");
      if (parts.length < 3 || parts[0] !== "eip155") continue;
      const chainId = Number(parts[1]);
      const address = parts.slice(2).join(":");
      if (!Number.isFinite(chainId) || !address.startsWith("0x")) continue;
      found.push({ address, chainId });
    }
  }
  if (!found.length) return null;
  return found.find((row) => row.chainId === 56) ?? found.find((row) => row.chainId === 196) ?? found[0];
}

function phoneBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
}

export function binanceWcLink(uri?: string): string {
  if (!uri) return "https://app.binance.com/cedefi/wc";
  return `https://app.binance.com/cedefi/wc?uri=${encodeURIComponent(uri)}`;
}

export function binanceOpenLink(uri?: string): string {
  if (!phoneBrowser()) return binanceWcLink(uri);
  if (!uri) return "bnc://app.binance.com/cedefi/";
  return `bnc://app.binance.com/cedefi/wc?uri=${encodeURIComponent(uri)}`;
}

export function tapBlank(link: string): boolean {
  if (
    link.startsWith("intent:") ||
    link.startsWith("bnc:") ||
    link.startsWith("okx") ||
    link.includes("okx.com") ||
    link.includes("app.binance.com")
  ) {
    return false;
  }
  return true;
}

export async function connectScan(onUri?: (uri: string) => void, asKind?: WalletKind): Promise<string> {
  if (!WC_PROJECT) throw new Error("wc-project");
  const { EthereumProvider } = await import("@walletconnect/ethereum-provider");
  publishPair(null);
  if (remote) {
    const old = remote;
    remote = null;
    await Promise.race([
      old.disconnect().catch(() => undefined),
      new Promise((resolve) => window.setTimeout(resolve, 800)),
    ]);
  }
  const provider = await EthereumProvider.init({
    projectId: WC_PROJECT,
    chains: [56],
    optionalChains: [196],
    showQrModal: false,
    rpcMap: {
      56: "https://bsc.publicnode.com",
      196: "https://xlayerrpc.okx.com",
    },
    metadata: {
      name: "TAPELIQUID",
      description: "TAPELIQUID",
      url: window.location.origin,
      icons: [`${window.location.origin}/mark.jpg`],
    },
    methods: [
      "eth_sendTransaction",
      "personal_sign",
      "eth_signTypedData_v4",
      "wallet_switchEthereumChain",
      "wallet_addEthereumChain",
    ],
    events: ["chainChanged", "accountsChanged"],
  });
  const syncChain = (caip: string) => {
    const id = Number(String(caip).split(":")[1]);
    if (!Number.isFinite(id)) return;
    provider.chainId = id;
    rememberChain(id);
  };
  provider.signer.on("default_chain_changed", syncChain);
  provider.on("display_uri", (uri: string) => {
    const text = String(uri);
    if (!account && (mode === "scan" || !phoneBrowser())) publishPair(text);
    if (mode !== "scan") onUri?.(text);
  });
  if (!provider.session) await provider.connect();
  const picked = addressFromSession(provider.session);
  const next = provider.accounts[0] || picked?.address;
  if (!next) throw new Error("nowallet");
  if (!provider.accounts[0] && picked) {
    provider.chainId = picked.chainId;
    provider.accounts = [picked.address];
  }
  const wrapped: Eth = {
    request: async (args) => {
      const phone = PHONE_METHODS.has(args.method);
      const requested = parseChainId(
        (args.params as { chainId?: string }[] | undefined)?.[0]?.chainId,
      );
      if (args.method === "eth_sendTransaction") {
        const tx = (args.params as { chainId?: string }[] | undefined)?.[0];
        const wanted = requested ?? provider.chainId;
        if (tx && (wanted === 56 || wanted === 196)) {
          provider.chainId = wanted;
          tx.chainId = `0x${wanted.toString(16)}`;
        }
      }
      if (phone) {
        const meta = provider.session?.peer?.metadata;
        publishPhone(mode === "scan" ? "扫码钱包" : meta?.name || (asKind === "binance" ? "币安" : "手机钱包"));
        if (mode !== "scan") {
          const link =
            asKind === "binance"
              ? binanceOpenLink()
              : meta?.redirect?.universal || meta?.redirect?.native || null;
          if (link) publishLink(link);
        }
      }
      if (args.method === "eth_sendTransaction") showWalletJump();
      try {
        const result = await provider.request(args);
        if (
          (args.method === "wallet_switchEthereumChain" || args.method === "wallet_addEthereumChain") &&
          (requested === 56 || requested === 196)
        ) {
          provider.chainId = requested;
          rememberChain(requested);
        }
        return result;
      } finally {
        if (phone) releaseLink();
      }
    },
  };
  remote = { disconnect: () => provider.disconnect() };
  current = wrapped;
  dropped = false;
  kind = asKind ?? "scan";
  remember(next);
  provider.on("accountsChanged", (rows: string[]) => remember(rows?.[0] ?? null));
  provider.on("chainChanged", (hex: string) => rememberChain(parseChainId(hex)));
  provider.on("disconnect", () => {
    if (current !== wrapped) return;
    current = null;
    remote = null;
    publishPhone(null);
    remember(null);
    rememberChain(null);
  });
  publishPair(null);
  rememberChain(provider.chainId);
  remotePeerOkx = peerIsOkx(provider.session?.peer?.metadata);
  return next;
}

export async function connectKind(which: WalletKind): Promise<string> {
  if (which === "tape") return connectTape();
  if (account && current && kind === which) return account;
  if (which === "scan") {
    mode = "scan";
    publishLink(null);
    return connectScan();
  }
  mode = "jump";
  kind = which;
  if (which === "binance") {
    const plugged = binanceInjected() ?? (await waitBinance());
    if (plugged) return useInjected(plugged);
    return connectScan((uri) => publishLink(binanceOpenLink(uri)), "binance");
  }
  const plugged = okxInjected();
  if (plugged) return useInjected(plugged);
  const page = tapeInjected() ?? host().ethereum ?? null;
  if (page?.request) {
    if (tapeInjected() || tapeBrowser() || tapeFlags(page)) kind = "tape";
    return useInjected(page);
  }
  stayOnPage();
  return connectOkxRemote();
}

export function getProvider(): Eth | null {
  return current;
}

export async function disconnectWallet(): Promise<void> {
  const eth = current;
  dropped = true;
  try {
    await remote?.disconnect();
  } catch {
    /* The phone may already have dropped the session. */
  }
  remote = null;
  try {
    await eth?.request({ method: "wallet_revokePermissions", params: [{ eth_accounts: {} }] });
  } catch {
    /* OKX and Binance often refuse. The page still drops the session. */
  }
  current = null;
  mode = "jump";
  publishLink(null);
  publishPair(null);
  remember(null);
  rememberChain(null);
}

export async function grantedAccount(eth: Eth): Promise<string | null> {
  try {
    const rows = await eth.request({ method: "eth_accounts" });
    return accountOf(rows);
  } catch {
    return null;
  }
}

export async function ensureProvider(): Promise<Eth> {
  if (current) return current;
  if (kind === "scan") {
    await connectScan();
    if (!current) throw new Error("nowallet");
    return current;
  }
  const plugged = kind === "binance" ? await waitBinance() : kind === "tape" ? tapeInjected() ?? host().ethereum : okxInjected();
  const eth = plugged ?? (kind === "tape" ? null : host().ethereum) ?? null;
  if (eth && (kind !== "binance" || plugged)) {
    current = eth;
    return eth;
  }
  if (kind === "binance") {
    await connectScan();
    if (!current) throw new Error("nowallet");
    return current;
  }
  if (kind === "tape") throw new Error("nowallet");
  await connectOkxRemote();
  if (!current) throw new Error("nowallet");
  return current;
}

export async function connectAny(): Promise<string> {
  return connectKind(kind);
}

const DESK_CHAINS: Record<DeskChain, { hex: string; add: Record<string, unknown> }> = {
  56: {
    hex: "0x38",
    add: {
      chainId: "0x38",
      chainName: "BNB Smart Chain",
      nativeCurrency: { name: "BNB", symbol: "BNB", decimals: 18 },
      rpcUrls: ["https://bsc.publicnode.com", "https://bsc-dataseed.bnbchain.org"],
      blockExplorerUrls: ["https://bscscan.com"],
    },
  },
  196: {
    hex: "0xc4",
    add: {
      chainId: "0xc4",
      chainName: "X Layer",
      nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
      rpcUrls: ["https://xlayerrpc.okx.com", "https://rpc.xlayer.tech"],
      blockExplorerUrls: ["https://www.okx.com/web3/explorer/xlayer"],
    },
  },
};

let chainId: number | null = null;
const chainListeners = new Set<(next: number | null) => void>();

function rememberChain(next: number | null) {
  chainId = next != null && Number.isFinite(next) ? next : null;
  chainListeners.forEach((cb) => cb(chainId));
}

async function refreshChain(eth: Eth) {
  try {
    rememberChain(parseChainId(await eth.request({ method: "eth_chainId" })));
  } catch {
    rememberChain(null);
  }
}

export function currentChain(): number | null {
  return chainId;
}

export function walletLabel(): string {
  if (kind === "binance") return "币安";
  if (kind === "scan") return "手机钱包";
  if (kind === "tape") return "TapeTape";
  return "OKX";
}

export function onChain(cb: (next: number | null) => void): () => void {
  chainListeners.add(cb);
  cb(chainId);
  return () => chainListeners.delete(cb);
}

export function parseChainId(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const text = String(value ?? "").trim().toLowerCase();
  if (!text) return null;
  if (text.startsWith("0x")) {
    const parsed = Number.parseInt(text, 16);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (/^\d+$/.test(text)) return Number(text);
  const parsed = Number.parseInt(text, 16);
  return Number.isFinite(parsed) ? parsed : null;
}

export async function connectBrowser(): Promise<string> {
  const tape = tapeInjected();
  if (tape) {
    kind = "tape";
    return useInjected(tape);
  }
  const okx = okxInjected();
  if (okx) {
    kind = "okx";
    return useInjected(okx);
  }
  const binance = binanceInjected();
  if (binance) {
    kind = "binance";
    return useInjected(binance);
  }
  const eth = host().ethereum;
  if (!eth) throw new Error("nowallet");
  kind = eth.isBinance ? "binance" : tapeBrowser() || tapeFlags(eth) ? "tape" : "okx";
  return useInjected(eth);
}

export async function connectInjected(eth: Eth): Promise<string> {
  return useInjected(eth);
}

export async function resumeInjected(): Promise<string | null> {
  const okx = okxInjected();
  const binance = binanceInjected();
  const raw = okx ?? binance ?? host().ethereum ?? null;
  if (!raw) return null;
  try {
    const accounts = await raw.request({ method: "eth_accounts" });
    const next = accountOf(accounts);
    if (!next) return null;
    kind = raw === binance || host().ethereum?.isBinance ? "binance" : tapeInjected() || tapeBrowser() ? "tape" : "okx";
    current = raw;
    dropped = false;
    remember(next);
    raw.on?.("accountsChanged", ((rows: unknown) => remember(accountOf(rows))) as (accounts: string[]) => void);
    raw.on?.("chainChanged", ((hex: unknown) => rememberChain(parseChainId(hex))) as (accounts: string[]) => void);
    await refreshChain(raw);
    return next;
  } catch {
    return null;
  }
}

function chainRejected(err: unknown): boolean {
  const code = typeof err === "object" && err && "code" in err ? Number((err as { code?: number }).code) : 0;
  const message = err instanceof Error ? err.message : String(err ?? "");
  return code === 4001 || /user rejected|denied|cancel/i.test(message);
}

export async function switchDeskChain(id: DeskChain): Promise<void> {
  const eth = current ?? okxInjected() ?? binanceInjected() ?? host().ethereum ?? null;
  if (!eth) throw new Error("nowallet");
  if (!current) current = eth;
  const row = DESK_CHAINS[id];
  const read = async () => parseChainId(await eth.request({ method: "eth_chainId" }));
  if ((await read().catch(() => null)) === id) {
    rememberChain(id);
    return;
  }
  try {
    await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: row.hex }] });
  } catch (err) {
    if (chainRejected(err)) throw err;
    try {
      await eth.request({ method: "wallet_addEthereumChain", params: [row.add] });
    } catch (addErr) {
      if (chainRejected(addErr)) throw addErr;
    }
    try {
      await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: row.hex }] });
    } catch (again) {
      if (chainRejected(again)) throw again;
    }
  }
  for (let i = 0; i < 20; i += 1) {
    if ((await read().catch(() => null)) === id) {
      rememberChain(id);
      return;
    }
    await new Promise((resolve) => window.setTimeout(resolve, 300));
  }
  if (remoteWallet() && (id === 196 || id === 56)) {
    rememberChain(id);
    return;
  }
  throw new Error(id === 196 ? "xlayer" : "bsc");
}

/** OKX's scan session signs on the chain the app is showing. Switch only when that chain is wrong, then the trade is one confirmation. */
export async function armChain(id: DeskChain): Promise<void> {
  if (!remotePeerOkx) return;
  if (currentChain() === id) return;
  const eth = current;
  if (!eth) return;
  const row = DESK_CHAINS[id];
  try {
    await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: row.hex }] });
    rememberChain(id);
    return;
  } catch (err) {
    if (chainRejected(err)) throw err;
  }
  try {
    await eth.request({ method: "wallet_addEthereumChain", params: [row.add] });
    rememberChain(id);
  } catch (addErr) {
    if (chainRejected(addErr)) throw addErr;
  }
}
