# CL-20 Swap UI

A local UI for CL-20 Conviction Locker swaps and locker management. Inspired by 2027 and the D17 experiment from @xbt2027.

This example points at the `2027/WETH` pools, quotes ETH -> `2027`, deploys a personal `MinimalConvictionLocker`, records the entry probe, and shows your lockers with verify/unlock actions. The CL-20 contract in this Github can lock any token, as can the upcoming CLI. However in the first version, the UI is locked to the 2027 token only.
 
It is a local signer. Do not host it with a funded private key. You can get 0.05 Sepolia ETH for free from https://cloud.google.com/application/web3/faucet/ethereum/sepolia.

## Concept

CL-20 is a user-controlled locker pattern.

The locker buys through a Uniswap V2 pool, records its own entry price from that same pool, then unlocks only when a later on-chain price probe reaches the chosen target multiple or the fallback date passes.

There is no hosted backend, oracle service, or external price API in the contract path. The pool is the source of truth.

## Included

- Sepolia and mainnet network switch.
- Real `2027/WETH` pool quotes.
- ETH and `2027` wallet balances from the configured wallet.
- WETH or USD unlock basis where configured.
- Buy, baseline probe, and lock in one deployment transaction.
- Local locker history in `data/lockers.json`.
- Locker refresh from direct contract reads and recent events.
- Verify/unlock flow with slippage control.
- Local setup banner when env or artifacts are missing.

## Not Included

- Browser wallet connection.
- Hosted signing.
- Token-to-token lockers.
- LP lockers.
- A general-purpose token picker.
- Static GitHub Pages deployment.

For a shareable hosted demo, use the separate simulator. This folder is for real local transactions.

Use the CL-20 Swap Sim unless you are confident with local env files, local signing, and testnet transaction flow.

## Setup

Use Node.js `22.13` or newer.

Compile the included contract so the UI can read the artifact:

```bash
npm install
npm run compile
```

If Hardhat says your Node version is unsupported, switch to Node 22+ and rerun the compile:

```bash
nvm install 22
nvm use 22
npm run compile
```

Then run the UI:

```bash
cp .env.example .env.local
npm run dev
```

Open the URL printed by Next, usually:

```text
http://localhost:3000
```

If a dev server is already running, use the localhost URL and port Next prints.

Restart the dev server after changing `.env.local`.

## Env

Minimum Sepolia setup:

```text
ALLOW_SERVER_TX=I_UNDERSTAND_LOCAL_SIGNING
SEPOLIA_PRIVATE_KEY=
SEPOLIA_OWNER_ADDRESS=0xYourWallet
SEPOLIA_RPC_URL=https://ethereum-sepolia-rpc.publicnode.com
SEPOLIA_PRIVATE_RPC_URL=https://rpc-sepolia.flashbots.net/
SEPOLIA_MAX_TOTAL_COST_ETH=0.05
```

Mainnet also requires:

```text
ALLOW_MAINNET_TX=I_UNDERSTAND_MAINNET
MAINNET_PRIVATE_KEY=
MAINNET_OWNER_ADDRESS=0xYourWallet
MAINNET_RPC_URL=https://ethereum-rpc.publicnode.com
MAINNET_PRIVATE_RPC_URL=https://rpc.flashbots.net/fast
```

Reads use public RPC defaults. Sends use Flashbots Protect defaults:

```text
Sepolia: https://rpc-sepolia.flashbots.net/
Mainnet: https://rpc.flashbots.net/fast
```

Slippage values are basis points:

```text
BUY_SLIPPAGE_BPS=500
PROBE_SLIPPAGE_BPS=500
VERIFY_SLIPPAGE_BPS=500
```

`500` means `5%`.

## Local Signing Gate

Transaction routes refuse to run unless this is set:

```text
ALLOW_SERVER_TX=I_UNDERSTAND_LOCAL_SIGNING
```

Mainnet routes also refuse to run unless this is set:

```text
ALLOW_MAINNET_TX=I_UNDERSTAND_MAINNET
```

The API also rejects transaction routes from non-local hosts unless you explicitly set:

```text
ALLOW_REMOTE_SERVER_TX=I_UNDERSTAND_REMOTE_SIGNING_RISK
```

Normal use should not set that. Anyone who can reach a hosted server signer can try to drive that signer.

## Risks

- This is unaudited experimental software.
- The server signs with the private key in your local env.
- Private keys in env are not best practice. This is for testnet use; mainnet signer handling needs deeper review.
- Use a fresh wallet, especially on mainnet.
- Never commit `.env.local`.
- Write transactions use Flashbots Protect defaults. Public mempool risk returns if you override the private RPC with a public endpoint.
- The current contract uses live spot-price probes, not a TWAP.
- Shallow liquidity can make targets easier to touch and exits worse than the trigger price.
- A 5x unlock condition does not guarantee a 5x realized sale on the whole position.
- Mainnet code is included for analysis, but this UI is not safe to use on mainnet yet.
- Wrong env values, wrong chain, wrong pair, or a compromised key can create loss.

In the CL-20 locker, flash loans are left in by design. They are possible but only you can action one through verification and withdrawal. The worst case is an owner-triggered unlock of your own tokens at a temporarily higher probe price than you locked at, and doing that would usually require a meaningful loss to slippage and fees. No one else can do a flash loan for you however, you are at risk of MEV attack when you verify, so use the slippage controls and Flashbots Protect rpc.

## More Detail

See:

```text
SWAP-UI-DOCS.md
```

## Public Upload Checklist

Upload source files, package files, public assets, and `.env.example`.

Do not upload:

```text
.env
.env.local
node_modules/
.next/
data/lockers.json
cache/
artifacts/
tsconfig.tsbuildinfo
*.log
```
