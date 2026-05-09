import Link from "next/link";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

const setupSteps = [
  {
    title: "Compile the locker contract",
    body: "The Solidity source is included in this repo. Compile it once so the UI can read the local artifact.",
    code: "npm install\nnpm run compile",
  },
  {
    title: "Create local env",
    body: "Keep real keys in .env.local only. Restart the dev server after changing it.",
    code: "cp .env.example .env.local",
  },
  {
    title: "Run the local UI",
    body: "Use the localhost URL printed by Next. It is usually port 3000, but it may choose another free port if a server is already running.",
    code: "npm install\nnpm run dev\n\n# Open the localhost URL Next prints.",
  },
];

const envItems = [
  "ALLOW_SERVER_TX=I_UNDERSTAND_LOCAL_SIGNING",
  "SEPOLIA_PRIVATE_KEY=",
  "SEPOLIA_OWNER_ADDRESS=0xYourWallet",
  "SEPOLIA_RPC_URL=https://ethereum-sepolia-rpc.publicnode.com",
  "SEPOLIA_PRIVATE_RPC_URL=https://rpc-sepolia.flashbots.net/",
  "SEPOLIA_MAX_TOTAL_COST_ETH=0.05",
];

const risks = [
  "This is a local signer. Do not host it with a funded private key.",
  "Private keys in env are not best practice. This is acceptable for testnet work, but mainnet signer handling needs review.",
  "The contract checks a live spot-price probe, not a TWAP.",
  "Write transactions use Flashbots Protect defaults; public mempool risk returns if you override the private RPC with a public endpoint.",
  "Flash loans are possible, but only the owner can action verification and withdrawal. The worst case is an owner-triggered unlock at a temporarily higher probe price, usually with slippage and fees.",
  "Mainnet code is included for analysis, but this UI is not safe to use on mainnet yet.",
  "Use the CL-20 Swap Sim unless you are confident with the local signer flow.",
  "A 5x unlock trigger is a marginal pool price, not a guarantee that a full exit realizes 5x.",
  "Use a fresh wallet, test on Sepolia first, and keep .env.local out of git.",
];

export default function DocsPage() {
  return (
    <main className="min-h-dvh bg-background px-4 py-5 sm:py-8">
      <div className="mx-auto w-full max-w-3xl space-y-4">
        <div className="flex items-center justify-between gap-3">
          <Button
            asChild
            variant="secondary"
            size="sm"
            className="h-8 rounded-full px-3 text-xs text-muted-foreground hover:text-foreground"
          >
            <Link href="/">
              <ArrowLeft className="h-3.5 w-3.5" />
              CL-20 Swap
            </Link>
          </Button>
          <a
            href="https://github.com/0xlocker/CL-20-Swap-UI"
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-secondary px-3 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            CL-20 Swap UI
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>

        <Card className="gap-0 rounded-2xl border-border bg-card p-5 sm:p-6">
          <p className="text-xs font-medium uppercase tracking-[0.18em] text-muted-foreground">
            Local signer
          </p>
          <h1 className="mt-2 text-2xl font-semibold text-foreground sm:text-3xl">
            Setup & Docs
          </h1>
          <p className="mt-3 text-sm leading-6 text-muted-foreground">
            CL-20 Swap UI buys through the configured 2027/WETH pool, records an entry probe,
            and locks the bought tokens until the target multiple or fallback date is reached.
            The contract path uses the pool directly. No hosted oracle or price API decides the unlock.
          </p>
        </Card>

        <section className="grid gap-3">
          {setupSteps.map((step) => (
            <Card key={step.title} className="gap-3 rounded-2xl border-border bg-card p-4">
              <div>
                <h2 className="text-base font-semibold text-foreground">{step.title}</h2>
                <p className="mt-1 text-sm leading-5 text-muted-foreground">{step.body}</p>
              </div>
              <pre className="overflow-x-auto rounded-xl bg-secondary p-3 text-xs leading-5 text-foreground">
                <code>{step.code}</code>
              </pre>
            </Card>
          ))}
        </section>

        <Card className="gap-3 rounded-2xl border-border bg-card p-4">
          <h2 className="text-base font-semibold text-foreground">Minimum Sepolia env</h2>
          <pre className="overflow-x-auto rounded-xl bg-secondary p-3 text-xs leading-5 text-foreground">
            <code>{envItems.join("\n")}</code>
          </pre>
          <p className="text-sm leading-5 text-muted-foreground">
            Mainnet has a separate confirmation gate:{" "}
            <span className="font-mono text-foreground">ALLOW_MAINNET_TX=I_UNDERSTAND_MAINNET</span>.
            Leave it unset until the Sepolia flow works end to end.
          </p>
          <p className="text-sm leading-5 text-muted-foreground">
            Reads use public RPC defaults. Sends use Flashbots Protect defaults:
            <span className="font-mono text-foreground"> https://rpc-sepolia.flashbots.net/</span> on Sepolia and
            <span className="font-mono text-foreground"> https://rpc.flashbots.net/fast</span> on mainnet.
          </p>
        </Card>

        <Card className="gap-3 rounded-2xl border-border bg-card p-4">
          <h2 className="text-base font-semibold text-foreground">What the UI checks</h2>
          <div className="grid gap-2 text-sm leading-5 text-muted-foreground">
            <p>It validates the selected chain, router WETH, factory pair, pair tokens, pair reserves, and locker bytecode before unlock calls.</p>
            <p>It blocks transaction buttons when the local signing gate, wallet env, or compiled artifact is missing.</p>
            <p>It stores your created lockers locally in <span className="font-mono text-foreground">data/lockers.json</span>.</p>
          </div>
        </Card>

        <Card className="gap-3 rounded-2xl border-border bg-card p-4">
          <h2 className="text-base font-semibold text-foreground">Risks</h2>
          <ul className="grid gap-2 text-sm leading-5 text-muted-foreground">
            {risks.map((risk) => (
              <li key={risk} className="flex gap-2">
                <span className="mt-2 h-1 w-1 rounded-full bg-muted-foreground" />
                <span>{risk}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </main>
  );
}
