# CL-20 Swap UI Docs

This is the real local UI for the CL-20 conviction locker example.

It is not a simulator and not a hosted app. It reads your local env, signs from your local wallet, deploys a locker, and sends real transactions on the selected network.

## What CL-20 Does

CL-20 turns a token buy into an on-chain commitment.

The basic flow:

1. Buy the target token from a Uniswap V2 pool.
2. Sell a small probe amount into the same pool.
3. Record that probe output as the entry price.
4. Lock the bought tokens in an owner-only locker.
5. Later, run another probe against the same pool.
6. Unlock when the probe reaches the target multiple, or when the fallback date has passed.

The important part is that the locker records and verifies against the pool directly. No hosted price service has to decide whether the target was met.

## Local App Flow

### Quote

The app reads the configured wallet address and selected network, then:

- checks the router and pair are the expected V2 pool
- reads wallet ETH and `2027` balances
- quotes ETH -> `2027`
- shows WETH price, and USD price where a WETH/USD pool is configured

### CL-20 Swap

When you confirm:

1. The API checks the local signing gate.
2. It checks the selected network chain ID.
3. It validates the V2 router, WETH token, factory pair, pair tokens, and reserves.
4. It loads the compiled `MinimalConvictionLocker` artifact.
5. It simulates the deployment call.
6. It checks gas and max total cost.
7. It deploys the locker with ETH attached.
8. The constructor buys `2027`, runs the baseline probe, and creates lock `0`.
9. The UI saves the locker locally in `data/lockers.json`.

The app now shows setup warnings before this flow can start. If `.env.local` or the artifact is missing, the button stays blocked instead of showing a misleading submitted state.

### Your Lockers

The locker page uses local records first, then refreshes each known locker from chain.

It shows:

- locker date
- token locked
- current value
- current price
- target price
- distance to target
- recent history

The verify button is available for testing even near the target, but the transaction can still fail if the live probe does not reach the target.

### Verify And Unlock

The current deployed contract verifies with a sell probe.

That means the owner wallet must hold at least the probe amount, usually `1` token, before verification. The route can approve the locker for that probe, then call `verifyAndWithdraw`.

If the target is met, the contract unlocks and withdraws to the owner. If the target is not met, the probe can still be sold and gas is still spent.

## Included Contract

The locker contract source is included in this repo:

```text
contracts/MinimalConvictionLocker.sol
```

Compile it locally to create the artifact the UI deploys:

```text
artifacts/contracts/MinimalConvictionLocker.sol/MinimalConvictionLocker.json
```

```bash
npm install
npm run compile
```

Then start the UI:

```bash
cp .env.example .env.local
npm run dev
```

Open the localhost URL printed by Next. It is usually:

```text
http://localhost:3000
```

If another dev server is already running, Next may use another free port. Use the localhost URL it prints.


## Env Checklist

For Sepolia:

```text
ALLOW_SERVER_TX=I_UNDERSTAND_LOCAL_SIGNING
SEPOLIA_PRIVATE_KEY=
SEPOLIA_OWNER_ADDRESS=
SEPOLIA_RPC_URL=
SEPOLIA_PRIVATE_RPC_URL=
SEPOLIA_MAX_TOTAL_COST_ETH=
```

For mainnet:

```text
ALLOW_MAINNET_TX=I_UNDERSTAND_MAINNET
MAINNET_PRIVATE_KEY=
MAINNET_OWNER_ADDRESS=
MAINNET_RPC_URL=
MAINNET_PRIVATE_RPC_URL=
MAINNET_MAX_TOTAL_COST_ETH=
```

Optional:

```text
ETHERSCAN_API_KEY=
LOCKER_SCAN_BLOCKS=
LOCKER_SCAN_CHUNK_BLOCKS=
```

The app never needs real secrets committed to source. Keep them in `.env.local`.

Private keys in env are not best practice. This is acceptable while testing on Sepolia, but mainnet signer handling needs a separate review before real use.

Reads use public RPC defaults. Sends use Flashbots Protect defaults:

```text
SEPOLIA_RPC_URL=https://ethereum-sepolia-rpc.publicnode.com
SEPOLIA_PRIVATE_RPC_URL=https://rpc-sepolia.flashbots.net/
MAINNET_RPC_URL=https://ethereum-rpc.publicnode.com
MAINNET_PRIVATE_RPC_URL=https://rpc.flashbots.net/fast
```

## Troubleshooting

### Missing Locker Artifact

Error:

```text
Missing Mainnet locker artifact
```

or:

```text
Missing Sepolia locker artifact
```

Fix:

```bash
npm run compile
```

If Hardhat rejects your Node version, use Node `22.13` or newer.

### Server-Side Signing Disabled

Error:

```text
Server-side signing is disabled
```

Fix `.env.local`:

```text
ALLOW_SERVER_TX=I_UNDERSTAND_LOCAL_SIGNING
```

Then restart `npm run dev`.

### Mainnet Disabled

Mainnet has a second gate:

```text
ALLOW_MAINNET_TX=I_UNDERSTAND_MAINNET
```

Leave it unset until Sepolia is working end to end.

### Wrong Chain

If the selected network is Sepolia but the RPC returns mainnet, the API stops before signing.

Check:

```text
SEPOLIA_RPC_URL=
MAINNET_RPC_URL=
```

### Quote Fails

Quote needs either an owner address or a private key so it knows which wallet balance to show.

Set one of:

```text
SEPOLIA_OWNER_ADDRESS=
SEPOLIA_PRIVATE_KEY=
```

For mainnet, use the `MAINNET_` versions.

## Why It Is Local Only

This app has API routes that sign transactions. That is fine on your own machine. It is not fine as a public website.

Do not deploy this app to GitHub Pages, Vercel, Netlify Functions, or a public server with a funded key. If someone can reach the signer, they can try to spend gas and trigger allowed wallet actions.

Use the CL-20 Swap Sim unless you are confident with this local signer flow.

## Main Risks

### Key Risk

The private key sits in local env. If your machine, shell, `.env.local`, or repo upload leaks it, the wallet can be drained.

Use a fresh wallet. Env keys are a testnet convenience, not a mainnet custody design.

### Spot Price Risk

The contract checks live pool price with a probe. It does not use a TWAP.

That is simple and reproducible, but it means a temporary pool move can affect verification.

### MEV Risk

Write transactions default to Flashbots Protect. Public mempool risk returns if you override the private RPC with a public endpoint.

Keep slippage deliberate, use the Flashbots private RPC defaults where available, and test with small values.

### Flash-Loan Risk

In the CL-20 locker, flash loans are possible but only you can action one through verification and withdrawal.

The worst case is an owner-triggered unlock of your own tokens at a temporarily higher probe price than you locked at, and doing that would usually require a meaningful loss to slippage and fees. No one else can take one for you except when you verify. If you want stricter behavior later, add TWAP, minimum liquidity, or sustained-target checks.

### Mainnet Risk

Mainnet code is included for analysis, but this UI is not safe to use on mainnet yet.

### Exit Price Risk

The unlock trigger is a marginal probe price. Selling the whole position can move the pool and realize less than the displayed multiple.

### Config Risk

Wrong token, pair, router, RPC, slippage, or network settings can create loss. The app validates the V2 pool, but it cannot make a bad strategy good.

## What To Upload Publicly

Safe:

```text
app/
components/
hooks/
lib/
public/
styles/
contracts/
.env.example
.gitignore
README.md
SWAP-UI-DOCS.md
hardhat.config.js
package.json
package-lock.json
next.config.mjs
postcss.config.mjs
tsconfig.json
components.json
```

Do not upload:

```text
.env
.env.local
node_modules/
.next/
data/lockers.json
data/*.tmp
cache/
artifacts/
tsconfig.tsbuildinfo
*.log
```
