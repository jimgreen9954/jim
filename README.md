# TAPELIQUID

Spot and perpetuals. TAPE is the only platform coin, and only on X Layer. Cap 21,000,000. Emission 7,200 a day.

The rulebook is the live page: [app.tapeliquid.net/whitepaper](https://app.tapeliquid.net/whitepaper). If this file and the page disagree, the page and the chain win.

Spot depth, other than TAPE, is that pool's own quote at each size. It is reread from the pool. It is not a resting order. TAPE depth walks that pool's reserves with constant product, at most 12 levels. That is not a resting order either.

Contracts cannot be upgraded. A new contract can be deployed only by that chain's multisig. Do not send a key to this repository.

X: https://x.com/TAPELIQUID
Telegram: https://t.me/+JN0c8XGQpIkxNTRh

## Run

```bash
npm install
npm run dev
```
