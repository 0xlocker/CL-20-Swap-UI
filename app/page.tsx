"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ChevronDown,
  ArrowDown,
  Lock,
  LockOpen,
  Repeat2,
  Layers,
  Timer,
  CheckCircle2,
  SlidersHorizontal,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Slider } from "@/components/ui/slider";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { LineChart, Line, ResponsiveContainer } from "recharts";
import Image from "next/image";
import Link from "next/link";

const ETH_LOGO = "/eth-logo.svg";
const NATIVE_ETH_ADDRESS = "0x0000000000000000000000000000000000000000";
const SEPOLIA_2027_TOKEN = "0x368a8b834464D1B28bdeB4d2437D016de4F5EA67";
const MAINNET_2027_TOKEN = "0x3483FE3baC9Ca981f53E92f05603E1B32cd1b3cC";
const EXPLORER_ADDRESS_BASE: Record<NetworkId, string> = {
  sepolia: "https://sepolia.etherscan.io/address/",
  mainnet: "https://etherscan.io/address/",
};

type NetworkId = "sepolia" | "mainnet";
type UnlockBasis = "weth" | "usd";

interface Token {
  address: string;
  symbol: string | null;
}

type TabId = "swap" | "lockers";
type LockerSubTab = "lockers" | "history";
type LockerSort = "date_newest" | "date_oldest" | "position_largest" | "position_smallest";

interface QuoteState {
  networkId: NetworkId;
  owner: string;
  ethBalanceText: string;
  tokenBalanceText: string;
  expectedTokenOut: string;
  expectedTokenOutText: string;
  rateText: string;
  pairAddress: string;
  pairLockedReserveText: string;
  pairQuoteReserveText: string;
  poolLiquidityText: string;
  tokenPriceText: string;
  tokenPriceUsdText: string;
  usdBasisSupported: boolean;
  tokenSymbol: string;
}

interface SetupStatus {
  networkId: NetworkId;
  networkLabel: string;
  canQuote: boolean;
  canSendTransactions: boolean;
  privateKeyPresent: boolean;
  ownerAddressConfigured: boolean;
  localSigningAllowed: boolean;
  mainnetAllowed: boolean;
  artifactReady: boolean;
  artifactPath: string;
  missing: string[];
}

interface LockerItem {
  lockerAddress: string;
  lockerExplorerUrl: string;
  lockId: string;
  txHash?: string;
  explorerUrl?: string;
  createdAt?: string;
  unlockDateText: string;
  tokenAddress: string;
  tokenSymbol: string;
  lockedAmountText: string;
  currentValueQuote: string;
  currentValueText: string;
  baselineQuoteText: string;
  currentQuoteText: string;
  targetQuoteText: string;
  currentMultiple: number;
  targetMultiple: number;
  distanceToTargetPercent: number;
  withinFivePercent: boolean;
  canWithdraw: boolean;
  priceUnlocked: boolean;
  withdrawn: boolean;
  status: "locked" | "unlocked" | "withdrawn";
  sparklineData: { v: number }[];
  sparklineSource: "geckoterminal" | "onchain";
}

interface LockerHistoryItem {
  id: string;
  type: "lock" | "price_verify" | "withdraw";
  symbol: string;
  amountText: string;
  timestamp?: string;
  txHash?: string;
  explorerUrl?: string;
  note?: string;
}

function defaultUnlockDate() {
  return {
    hour: "0",
    day: "13",
    month: "5",
    year: "2027",
  };
}

export default function SwapPage() {
  const [activeTab, setActiveTab] = useState<TabId>("swap");
  const [networkId, setNetworkId] = useState<NetworkId>("sepolia");
  const [unlockBasis, setUnlockBasis] = useState<UnlockBasis>("weth");
  const [fromToken, setFromToken] = useState<Token | null>({ address: NATIVE_ETH_ADDRESS, symbol: "ETH" });
  const [toToken, setToToken] = useState<Token | null>({ address: SEPOLIA_2027_TOKEN, symbol: "2027" });
  const [fromAmount, setFromAmount] = useState("");
  const [lockPercentage, setLockPercentage] = useState(100);
  const [buySlippagePercent, setBuySlippagePercent] = useState("5");
  const [probeSlippagePercent, setProbeSlippagePercent] = useState("5");
  const [verifySlippagePercent, setVerifySlippagePercent] = useState("5");
  const [priceMultiple, setPriceMultiple] = useState("2");
  const [customMultiple, setCustomMultiple] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [unlockDate, setUnlockDate] = useState(defaultUnlockDate);
  const [quote, setQuote] = useState<QuoteState | null>(null);
  const [quoteError, setQuoteError] = useState("");
  const [setupStatus, setSetupStatus] = useState<SetupStatus | null>(null);
  const [setupError, setSetupError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [hasMounted, setHasMounted] = useState(false);
  const [lockerItems, setLockerItems] = useState<LockerItem[]>([]);
  const [lockerHistory, setLockerHistory] = useState<LockerHistoryItem[]>([]);
  const [lockerSubTab, setLockerSubTab] = useState<LockerSubTab>("lockers");
  const [lockerSort, setLockerSort] = useState<LockerSort>("date_newest");
  const [lockersLoading, setLockersLoading] = useState(false);
  const [lockersError, setLockersError] = useState("");
  const [unlockingKey, setUnlockingKey] = useState("");
  const [unlockConfirmLocker, setUnlockConfirmLocker] = useState<LockerItem | null>(null);
  const active2027Token = networkId === "mainnet" ? MAINNET_2027_TOKEN : SEPOLIA_2027_TOKEN;

  const isEthTo2027 =
    fromToken?.symbol === "ETH" &&
    toToken?.address.toLowerCase() === active2027Token.toLowerCase();
  const toAmount = isEthTo2027 ? quote?.expectedTokenOutText || "" : "";
  const unlockDateObject = useMemo(() => datePartsToDate(unlockDate), [unlockDate]);
  const unlockDateLabel = unlockDateObject ? formatUnlockDateLabel(unlockDate) : "Invalid date";
  const daysInSelectedMonth = useMemo(
    () => daysInMonth(Number(unlockDate.year), Number(unlockDate.month)),
    [unlockDate.month, unlockDate.year]
  );
  const tokenPriceText = quote?.tokenPriceText || "Loading price";
  const estimatedBought = Number(quote?.expectedTokenOut || "0");
  const estimatedLockAllocation = Number.isFinite(estimatedBought) ? estimatedBought * lockPercentage / 100 : 0;
  const estimatedLocked = Math.max(0, estimatedLockAllocation - 1);
  const estimatedReturned = Math.max(0, estimatedBought - estimatedLockAllocation);
  const setupMissing = setupStatus?.missing || (setupError ? [setupError] : []);
  const txReady = setupStatus?.canSendTransactions === true;
  const walletAddress = quote?.owner || "";
  const walletExplorerUrl = walletAddress ? `${EXPLORER_ADDRESS_BASE[networkId]}${walletAddress}` : "";

  useEffect(() => {
    setHasMounted(true);
  }, []);

  useEffect(() => {
    setFromToken({ address: NATIVE_ETH_ADDRESS, symbol: "ETH" });
    setToToken({ address: active2027Token, symbol: "2027" });
    setQuote(null);
    setQuoteError("");
    if (networkId === "sepolia") setUnlockBasis("weth");
  }, [active2027Token, networkId]);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const loadSetupStatus = async () => {
      try {
        const response = await fetch(`/api/cl20/status?network=${networkId}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const data = await response.json();
        if (!response.ok || !data.ok) {
          throw new Error(data.error || "Setup check failed.");
        }
        if (!cancelled) {
          setSetupStatus(data.status);
          setSetupError("");
        }
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        if (!cancelled) {
          setSetupStatus(null);
          setSetupError(error instanceof Error ? error.message : "Setup check failed.");
        }
      }
    };

    void loadSetupStatus();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [networkId]);

  const loadLockers = useCallback(async () => {
    setLockersLoading(true);
    try {
      const response = await fetch(`/api/cl20/lockers?network=${networkId}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok || !data.ok) {
        throw new Error(data.error || "Locker lookup failed.");
      }
      setLockerItems(Array.isArray(data.lockers) ? data.lockers : []);
      setLockerHistory(Array.isArray(data.history) ? data.history : []);
      setLockersError("");
    } catch (error) {
      setLockerItems([]);
      setLockerHistory([]);
      setLockersError(error instanceof Error ? error.message : "Locker lookup failed.");
    } finally {
      setLockersLoading(false);
    }
  }, [networkId]);

  useEffect(() => {
    if (activeTab === "lockers") {
      void loadLockers();
    }
  }, [activeTab, loadLockers]);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const loadQuote = async () => {
      try {
        const quoteEthIn = isEthTo2027 ? fromAmount : "";
        const params = new URLSearchParams({ ethIn: quoteEthIn, network: networkId });
        const response = await fetch(`/api/cl20/quote?${params}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const data = await response.json();
        if (!response.ok || !data.ok) {
          throw new Error(data.error || "Quote failed.");
        }
        if (!cancelled) {
          setQuote(data.quote);
          setQuoteError(isEthTo2027 ? "" : "This CL-20 locker flow is ETH to 2027 only.");
        }
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
        if (!cancelled) {
          setQuote(null);
          setQuoteError(error instanceof Error ? error.message : "Quote failed.");
        }
      }
    };

    const timeout = window.setTimeout(loadQuote, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [fromAmount, isEthTo2027, networkId]);

  const ethBalanceText = hasMounted && quote ? quote.ethBalanceText : "...";
  const tokenBalanceText = hasMounted && quote ? quote.tokenBalanceText : "...";

  const handleTokenAddressChange = (
    address: string,
    setToken: (token: Token | null) => void
  ) => {
    if (address.startsWith("0x") && address.length === 42) {
      const normalized = address.toLowerCase();
      const symbol =
        normalized === NATIVE_ETH_ADDRESS.toLowerCase()
          ? "ETH"
          : normalized === active2027Token.toLowerCase()
          ? "2027"
          : null;
      setToken({ address, symbol });
    } else if (address === "") {
      setToken(null);
    }
  };

  const handleLockPercentageInput = (value: string) => {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return;
    setLockPercentage(Math.min(100, Math.max(1, Math.round(parsed))));
  };

  const handleSlippageInput = (value: string, setter: (next: string) => void) => {
    const cleaned = value.replace(/[^\d.]/g, "");
    const [whole, ...rest] = cleaned.split(".");
    setter(rest.length ? `${whole}.${rest.join("").slice(0, 2)}` : whole);
  };

  const setClampedUnlockDate = (patch: Partial<typeof unlockDate>) => {
    setUnlockDate((current) => {
      const next = { ...current, ...patch };
      const maxDay = daysInMonth(Number(next.year), Number(next.month));
      if (Number(next.day) > maxDay) {
        next.day = maxDay.toString();
      }
      return next;
    });
  };

  const submitSwapAndLock = async () => {
    if (!fromAmount || !isEthTo2027 || !unlockDateObject) return;
    if (!txReady) {
      toast.error("Local setup incomplete", {
        description: setupMissing[0] || "Finish the local env and contract artifact setup first.",
      });
      return;
    }

    const target = Number(priceMultiple);
    if (!Number.isFinite(target) || target <= 1) {
      toast.error("Invalid target multiple", {
        description: "Use a number above 1.00x.",
      });
      return;
    }

    if (unlockDateObject.getTime() <= Date.now()) {
      toast.error("Invalid unlock date", {
        description: "Choose a fallback date in the future.",
      });
      return;
    }

    setConfirmOpen(false);
    setIsSubmitting(true);
    toast("Preparing swap", {
      description: `${fromAmount} ETH -> ${toAmount || "0"} 2027`,
      icon: <Timer className="h-4 w-4 text-muted-foreground" />,
    });

    try {
      const response = await fetch("/api/cl20/deploy-lock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          network: networkId,
          unlockBasis,
          ethIn: fromAmount,
          targetMultiple: priceMultiple,
          unlockUnixTime: Math.floor(unlockDateObject.getTime() / 1000),
          lockBps: percentToBps(lockPercentage),
          buySlippageBps: slippagePercentToBps(buySlippagePercent),
          probeSlippageBps: slippagePercentToBps(probeSlippagePercent),
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) {
        throw new Error(data.error || "Swap and lock failed.");
      }

      toast("Swap successful", {
        description: (
          <a
            href={data.explorerUrl}
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-2"
          >
            successful
          </a>
        ),
        icon: <CheckCircle2 className="h-4 w-4 text-primary" />,
      });
      setFromAmount("");
      const refreshed = await fetch(`/api/cl20/quote?network=${networkId}`, { cache: "no-store" });
      const refreshedData = await refreshed.json();
      if (refreshed.ok && refreshedData.ok) {
        setQuote(refreshedData.quote);
      }
      void loadLockers();
    } catch (error) {
      toast.error("Swap failed", {
        description: error instanceof Error ? error.message : "Swap and lock failed.",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUnlock = async (locker: LockerItem) => {
    if (!txReady) {
      toast.error("Local setup incomplete", {
        description: setupMissing[0] || "Finish the local env and contract artifact setup first.",
      });
      return;
    }

    const key = `${locker.lockerAddress}:${locker.lockId}`;
    setUnlockConfirmLocker(null);
    setUnlockingKey(key);
    toast("Verifying price", {
      description: `${locker.tokenSymbol} locker #${locker.lockId}`,
      icon: <Timer className="h-4 w-4 text-muted-foreground" />,
    });

    try {
      const response = await fetch("/api/cl20/lockers/unlock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          network: networkId,
          lockerAddress: locker.lockerAddress,
          lockId: locker.lockId,
          verifySlippageBps: slippagePercentToBps(verifySlippagePercent),
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) {
        throw new Error(data.error || "Verification failed.");
      }

      if (data.withdrew) {
        toast("Unlocked", {
          description: (
            <a
              href={data.explorerUrl}
              target="_blank"
              rel="noreferrer"
              className="underline underline-offset-2"
            >
              successful
            </a>
          ),
          icon: <CheckCircle2 className="h-4 w-4 text-primary" />,
        });
      } else if (data.unlocked) {
        toast("Price verified", {
          description: "The lock is now eligible to withdraw.",
          icon: <CheckCircle2 className="h-4 w-4 text-primary" />,
        });
      } else {
        toast("Price not met", {
          description: "The probe ran, but the target was not reached.",
        });
      }
      await loadLockers();
    } catch (error) {
      toast.error("Unlock failed", {
        description: error instanceof Error ? error.message : "Verification failed.",
      });
    } finally {
      setUnlockingKey("");
    }
  };

  const tabs: { id: TabId; label: string; shortLabel: string; icon: React.ReactNode }[] = [
    { id: "swap", label: "CL-20 Swap", shortLabel: "Swap", icon: <Repeat2 className="h-3.5 w-3.5" /> },
    { id: "lockers", label: "Your Lockers", shortLabel: "Lockers", icon: <Layers className="h-3.5 w-3.5" /> },
  ];

  return (
    <main className="min-h-dvh bg-background flex items-center justify-center p-0 sm:p-4">
      <Card className="w-full max-w-md bg-card border-0 sm:border sm:border-border relative mx-auto min-h-dvh sm:min-h-0 rounded-none sm:rounded-2xl flex flex-col pt-3">
        <div className="mx-3 sm:mx-4 mb-2 flex items-center justify-end gap-2">
          <Button
            asChild
            variant="secondary"
            size="sm"
            className="h-7 rounded-full px-3 text-[11px] font-medium bg-secondary/80 text-muted-foreground hover:text-foreground"
          >
            <Link href="/docs">Setup & Docs</Link>
          </Button>
          {walletExplorerUrl ? (
            <a
              href={walletExplorerUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-7 items-center rounded-full border border-border bg-secondary/80 px-3 text-[11px] font-medium text-foreground transition-colors hover:bg-secondary"
              title={walletAddress}
            >
              {formatWalletAddress(walletAddress)}
            </a>
          ) : (
            <span className="inline-flex h-7 items-center rounded-full border border-border bg-secondary/50 px-3 text-[11px] font-medium text-muted-foreground">
              Wallet loading
            </span>
          )}
        </div>

        <div className="flex p-1 mx-3 sm:mx-4 mt-0 bg-secondary rounded-lg">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 px-1 rounded-md text-xs font-medium transition-colors ${
                activeTab === tab.id
                  ? "bg-card text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {tab.icon}
              <span className="hidden sm:inline">{tab.label}</span>
              <span className="sm:hidden">{tab.shortLabel}</span>
            </button>
          ))}
        </div>

        <div className="mx-3 sm:mx-4 mt-2 bg-secondary/60 rounded-lg px-3 py-2 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">Network</p>
            <p className="text-sm font-medium text-foreground">
              {networkId === "mainnet" ? "Ethereum Mainnet" : "Sepolia Testnet"}
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className={networkId === "sepolia" ? "text-foreground font-medium" : ""}>Testnet</span>
            <Switch
              checked={networkId === "mainnet"}
              onCheckedChange={(checked) => setNetworkId(checked ? "mainnet" : "sepolia")}
              aria-label="Toggle mainnet"
            />
            <span className={networkId === "mainnet" ? "text-foreground font-medium" : ""}>Mainnet</span>
          </div>
        </div>

        {setupMissing.length > 0 && (
          <div className="mx-3 sm:mx-4 mt-2 rounded-lg border border-border bg-secondary/70 px-3 py-2">
            <div className="flex items-start gap-2">
              <Timer className="h-3.5 w-3.5 text-muted-foreground mt-0.5 shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-medium text-foreground">Local setup needed</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {setupMissing[0]}
                </p>
                {setupMissing.length > 1 && (
                  <p className="text-[11px] text-muted-foreground mt-1">
                    {setupMissing.length - 1} more setup {setupMissing.length - 1 === 1 ? "step" : "steps"} left.
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        <div className="px-3 pt-3 pb-3 sm:px-4 sm:pb-4 flex-1">
          {activeTab === "swap" && (
            <div>
              <div className="bg-secondary rounded-xl p-3 sm:p-4">
                <span className="text-xs font-medium text-muted-foreground">Sell</span>
                <div className="flex items-center gap-2 mt-1">
                  <input
                    type="number"
                    placeholder="0.00"
                    value={fromAmount}
                    onChange={(e) => setFromAmount(e.target.value)}
                    step="any"
                    min="0"
                    className="flex-1 min-w-0 text-2xl sm:text-3xl font-medium bg-transparent border-none outline-none text-foreground placeholder:text-muted-foreground [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                  />
                  <TokenSelector
                    token={fromToken}
                    onChange={(address) => handleTokenAddressChange(address, setFromToken)}
                  />
                </div>
                <div className="flex justify-end text-xs text-muted-foreground mt-1">
                  <span>Balance: {ethBalanceText}</span>
                </div>
              </div>

              <div className="flex justify-center -my-4 relative z-10">
                <button
                  onClick={() => {
                    setFromToken(toToken);
                    setToToken(fromToken);
                    setFromAmount(toAmount);
                  }}
                  className="p-2 bg-card border-4 border-card rounded-xl hover:bg-secondary transition-colors"
                >
                  <ArrowDown className="h-4 w-4 text-muted-foreground" />
                </button>
              </div>

              <div className="bg-secondary rounded-xl p-3 sm:p-4">
                <span className="text-xs font-medium text-muted-foreground">Buy</span>
                <div className="flex items-center gap-2 mt-1">
                  <input
                    type="number"
                    placeholder="0.00"
                    value={toAmount}
                    readOnly
                    step="any"
                    className="flex-1 min-w-0 text-2xl sm:text-3xl font-medium bg-transparent border-none outline-none text-foreground placeholder:text-muted-foreground [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                  />
                  <TokenSelector
                    token={toToken}
                    onChange={(address) => handleTokenAddressChange(address, setToToken)}
                  />
                </div>
                <div className="flex justify-end text-xs text-muted-foreground mt-1">
                  <span>Balance: {tokenBalanceText}</span>
                </div>
              </div>

              <div className="bg-secondary/50 rounded-xl p-3 sm:p-4 space-y-3 border border-border mt-5">
                <div className="flex items-center gap-2">
                  <Lock className="h-4 w-4 text-primary" />
                  <span className="text-sm font-medium text-primary">Lock Settings</span>
                </div>

                <div className="space-y-2">
                  <div className="flex justify-between items-center text-sm">
                    <span className="text-muted-foreground">Amount to lock</span>
                    <div className="flex items-center">
                      <input
                        type="number"
                        value={lockPercentage}
                        onChange={(e) => handleLockPercentageInput(e.target.value)}
                        min="1"
                        max="100"
                        className="w-10 text-right font-medium bg-transparent border-none outline-none text-foreground [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                      />
                      <span className="text-foreground font-medium">%</span>
                    </div>
                  </div>
                  <Slider
                    value={[lockPercentage]}
                    onValueChange={([value]) => setLockPercentage(Math.min(100, Math.max(1, Math.round(value))))}
                    min={1}
                    max={100}
                    step={1}
                    className="[&_[role=slider]]:bg-primary"
                  />
                  <div className="flex justify-between text-xs text-muted-foreground">
                    <span>1%</span>
                    <span>100%</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="bg-secondary rounded-lg px-2.5 py-2 min-w-0">
                      <p className="text-muted-foreground mb-0.5">Est. locked</p>
                      <p className="text-foreground font-medium truncate">
                        {formatTokenPreview(estimatedLocked)} 2027
                      </p>
                    </div>
                    <div className="bg-secondary rounded-lg px-2.5 py-2 min-w-0">
                      <p className="text-muted-foreground mb-0.5">Est. returned</p>
                      <p className="text-foreground font-medium truncate">
                        {formatTokenPreview(estimatedReturned)} 2027
                      </p>
                    </div>
                  </div>
                </div>

                <div className="space-y-2">
                  <span className="text-sm text-muted-foreground">Lock until price reaches</span>
                  <div className="flex gap-1.5">
                    {["2", "5", "10"].map((value) => (
                      <Button
                        key={value}
                        variant={priceMultiple === value && !customMultiple ? "default" : "secondary"}
                        size="sm"
                        onClick={() => {
                          setPriceMultiple(value);
                          setCustomMultiple("");
                        }}
                        className="flex-1 h-8 text-xs sm:text-sm"
                      >
                        {value}x
                      </Button>
                    ))}
                    <div className="relative w-14 shrink-0">
                      <input
                        type="number"
                        placeholder="..."
                        value={customMultiple}
                        onChange={(e) => {
                          setCustomMultiple(e.target.value);
                          if (e.target.value) setPriceMultiple(e.target.value);
                        }}
                        step="any"
                        min="0"
                        className="w-full h-8 px-1.5 pr-4 text-xs bg-secondary hover:bg-secondary/80 border border-border rounded-md outline-none text-foreground placeholder:text-muted-foreground [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none focus:ring-1 focus:ring-primary"
                      />
                      {customMultiple && (
                        <span className="absolute right-1.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground pointer-events-none">
                          x
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="bg-secondary rounded-lg px-2.5 py-2 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm text-muted-foreground">Price basis</p>
                      <p className="text-xs text-foreground truncate">
                        {unlockBasis === "usd" && quote?.tokenPriceUsdText ? quote.tokenPriceUsdText : tokenPriceText}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 text-xs text-muted-foreground shrink-0">
                      <span className={unlockBasis === "weth" ? "text-foreground font-medium" : ""}>WETH</span>
                      <Switch
                        checked={unlockBasis === "usd"}
                        disabled={!quote?.usdBasisSupported}
                        onCheckedChange={(checked) => setUnlockBasis(checked ? "usd" : "weth")}
                        aria-label="Toggle USD price basis"
                      />
                      <span className={unlockBasis === "usd" ? "text-foreground font-medium" : ""}>USD</span>
                    </div>
                  </div>
                </div>
              </div>

              <Button
                className="w-full h-12 sm:h-14 text-base sm:text-lg font-semibold bg-primary hover:bg-primary/90 text-primary-foreground disabled:opacity-50 mt-5"
                disabled={!fromAmount || !fromToken || !toToken || !isEthTo2027 || isSubmitting || !txReady}
                onClick={() => setConfirmOpen(true)}
              >
                {!fromToken || !toToken
                  ? "Select tokens"
                  : !fromAmount
                  ? "Enter an amount"
                  : !isEthTo2027
                  ? "Use ETH to 2027"
                  : !setupStatus && !setupError
                  ? "Checking setup..."
                  : !txReady
                  ? "Complete local setup"
                  : isSubmitting
                  ? "Submitting..."
                  : "CL-20 Swap"}
              </Button>

              <div className={`flex justify-between text-xs text-muted-foreground px-1 mt-2 ${!(fromAmount && fromToken && toToken) ? "invisible" : ""}`}>
                <span>Rate</span>
                <span className="truncate ml-2">
                  {quoteError || quote?.rateText || "Loading..."}
                </span>
              </div>

              <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
                <DialogContent className="bg-card border-border max-w-[calc(100vw-2rem)] sm:max-w-sm">
                  <DialogHeader>
                    <DialogTitle className="text-foreground">Confirm Swap</DialogTitle>
                    <DialogDescription className="sr-only">
                      Review the swap, lock, date, and slippage settings before submitting.
                    </DialogDescription>
                  </DialogHeader>
                    <div className="space-y-4 pt-2">
                    {!txReady && (
                      <div className="rounded-lg border border-border bg-secondary px-2.5 py-2 text-xs text-muted-foreground">
                        <span className="font-medium text-foreground">Setup is incomplete.</span>{" "}
                        {setupMissing[0] || "Finish local env setup before sending a transaction."}
                      </div>
                    )}

                    <p className="text-sm text-muted-foreground">
                      Are you sure you want to swap{" "}
                      <span className="text-foreground font-medium">{fromAmount}</span>{" "}
                      {fromToken?.symbol || (fromToken && truncateAddress(fromToken.address))} for{" "}
                      <span className="text-foreground font-medium">{toAmount}</span>{" "}
                      {toToken?.symbol || (toToken && truncateAddress(toToken.address))}?
                    </p>
                    <p className="text-sm text-muted-foreground">
                      <span className="text-foreground font-medium">{lockPercentage}%</span> will be locked until{" "}
                      <span className="text-accent font-medium">{priceMultiple}x</span>{" "}
                      <span className="text-foreground font-medium">{unlockBasis.toUpperCase()}</span> price target, with fallback unlock on{" "}
                      <span className="text-foreground font-medium">{unlockDateLabel}</span>.
                    </p>

                    <div className="space-y-2">
                      <Label className="text-muted-foreground text-sm">Unlock date (optional)</Label>
                      <div className="grid grid-cols-4 gap-1.5">
                        <Select
                          value={unlockDate.hour}
                          onValueChange={(v) => setClampedUnlockDate({ hour: v })}
                        >
                          <SelectTrigger className="bg-input border-border text-foreground text-xs px-2">
                            <SelectValue placeholder="Hr" />
                          </SelectTrigger>
                          <SelectContent className="bg-card border-border">
                            {Array.from({ length: 24 }, (_, i) => (
                              <SelectItem key={i} value={i.toString()}>
                                {i.toString().padStart(2, "0")}:00
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>

                        <Select
                          value={unlockDate.day}
                          onValueChange={(v) => setClampedUnlockDate({ day: v })}
                        >
                          <SelectTrigger className="bg-input border-border text-foreground text-xs px-2">
                            <SelectValue placeholder="Day" />
                          </SelectTrigger>
                          <SelectContent className="bg-card border-border">
                            {Array.from({ length: daysInSelectedMonth }, (_, i) => (
                              <SelectItem key={i + 1} value={(i + 1).toString()}>
                                {i + 1}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>

                        <Select
                          value={unlockDate.month}
                          onValueChange={(v) => setClampedUnlockDate({ month: v })}
                        >
                          <SelectTrigger className="bg-input border-border text-foreground text-xs px-2">
                            <SelectValue placeholder="Mo" />
                          </SelectTrigger>
                          <SelectContent className="bg-card border-border">
                            {["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"].map((m, i) => (
                              <SelectItem key={i + 1} value={(i + 1).toString()}>{m}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>

                        <Select
                          value={unlockDate.year}
                          onValueChange={(v) => setClampedUnlockDate({ year: v })}
                        >
                          <SelectTrigger className="bg-input border-border text-foreground text-xs px-2">
                            <SelectValue placeholder="Yr" />
                          </SelectTrigger>
                          <SelectContent className="bg-card border-border">
                            {Array.from({ length: 10 }, (_, i) => {
                              const year = new Date().getFullYear() + i;
                              return (
                                <SelectItem key={year} value={year.toString()}>{year}</SelectItem>
                              );
                            })}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>

                    <div className="bg-secondary rounded-lg px-2.5 py-2 space-y-2">
                      <div className="flex items-center gap-2">
                        <SlidersHorizontal className="h-3.5 w-3.5 text-muted-foreground" />
                        <span className="text-sm text-muted-foreground">Execution slippage</span>
                      </div>
                      <div className="grid grid-cols-3 gap-2 text-xs">
                        <PercentInput
                          label="Buy"
                          value={buySlippagePercent}
                          onChange={(value) => handleSlippageInput(value, setBuySlippagePercent)}
                        />
                        <PercentInput
                          label="Probe"
                          value={probeSlippagePercent}
                          onChange={(value) => handleSlippageInput(value, setProbeSlippagePercent)}
                        />
                        <PercentInput
                          label="Verify"
                          value={verifySlippagePercent}
                          onChange={(value) => handleSlippageInput(value, setVerifySlippagePercent)}
                        />
                      </div>
                    </div>

                    <div className="flex gap-2 pt-1">
                      <Button variant="secondary" className="flex-1" onClick={() => setConfirmOpen(false)}>
                        Cancel
                      </Button>
                      <Button
                        className="flex-1 bg-primary hover:bg-primary/90 text-primary-foreground"
                        disabled={isSubmitting || !txReady}
                        onClick={submitSwapAndLock}
                      >
                        {isSubmitting ? "Submitting..." : "Confirm"}
                      </Button>
                    </div>
                  </div>
                </DialogContent>
              </Dialog>

            </div>
          )}

          {activeTab === "lockers" && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex bg-secondary rounded-lg p-0.5 gap-0.5">
                  {(["lockers", "history"] as LockerSubTab[]).map((sub) => (
                    <button
                      key={sub}
                      onClick={() => setLockerSubTab(sub)}
                      className={`px-3 py-1 rounded-md text-xs font-medium transition-colors capitalize ${
                        lockerSubTab === sub
                          ? "bg-card text-foreground shadow-sm"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {sub === "lockers" ? "Your Lockers" : "History"}
                    </button>
                  ))}
                </div>
                {lockerSubTab === "lockers" ? (
                  <select
                    value={lockerSort}
                    onChange={(e) => setLockerSort(e.target.value as LockerSort)}
                    className="text-xs bg-secondary border border-border text-muted-foreground rounded-lg px-2 py-1.5 outline-none focus:ring-1 focus:ring-primary cursor-pointer"
                  >
                    <option value="date_newest">Newest first</option>
                    <option value="date_oldest">Oldest first</option>
                    <option value="position_largest">Largest position</option>
                    <option value="position_smallest">Smallest position</option>
                  </select>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    {lockersLoading ? "Loading" : `${lockerHistory.length} txns`}
                  </span>
                )}
              </div>

              {lockersError && (
                <div className="bg-secondary rounded-xl p-3 text-xs text-muted-foreground">
                  {lockersError}
                </div>
              )}

              {lockerSubTab === "lockers" && sortLockerItems(lockerItems, lockerSort).map((locker) => {
                const key = `${locker.lockerAddress}:${locker.lockId}`;
                const isUnlocking = unlockingKey === key;
                const progress = locker.targetMultiple > 0 ? (locker.currentMultiple / locker.targetMultiple) * 100 : 0;
                const isUnlockable = locker.priceUnlocked || locker.canWithdraw || locker.currentMultiple >= locker.targetMultiple;
                const isWithin5Percent = locker.withinFivePercent || isUnlockable;
                const unlockEnabled = !locker.withdrawn && isWithin5Percent;

                return (
                  <div key={key} className="bg-secondary rounded-xl p-3 sm:p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <a
                        href={locker.lockerExplorerUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs text-muted-foreground hover:text-foreground hover:underline underline-offset-2"
                      >
                        Locker {formatLockerDateTime(locker.createdAt)}
                      </a>
                      <div className="w-16 sm:w-20 h-6 shrink-0">
                        <ResponsiveContainer width="100%" height="100%">
                          <LineChart data={locker.sparklineData}>
                            <Line type="monotone" dataKey="v" stroke="var(--color-chart-1)" strokeWidth={1.5} dot={false} />
                          </LineChart>
                        </ResponsiveContainer>
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
                      <TokenLogo symbol={locker.tokenSymbol} size={40} />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-foreground">{locker.tokenSymbol}</span>
                          <span className="text-sm font-medium text-foreground">{locker.lockedAmountText}</span>
                        </div>
                        <div className="flex items-center justify-between text-xs text-muted-foreground mt-0.5">
                          <span>Value</span>
                          <span className="text-foreground truncate ml-2">{locker.currentValueText}</span>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div className="bg-card/60 rounded-lg px-2.5 py-2 min-w-0">
                        <p className="text-muted-foreground mb-0.5">Current price</p>
                        <p className="text-foreground font-medium truncate">{locker.currentQuoteText}</p>
                      </div>
                      <div className="bg-card/60 rounded-lg px-2.5 py-2 min-w-0">
                        <p className="text-muted-foreground mb-0.5">Target price</p>
                        <p className={`font-medium truncate ${isUnlockable ? "text-primary" : "text-foreground"}`}>
                          {locker.targetQuoteText}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between text-xs mb-1">
                          <span className="text-muted-foreground">
                            {locker.withdrawn
                              ? "Withdrawn"
                              : isWithin5Percent
                              ? "Within 5%"
                              : `${formatPercent(locker.distanceToTargetPercent)} to target`}
                          </span>
                          <span className={`font-medium ${isUnlockable ? "text-primary" : "text-foreground"}`}>
                            {formatMultiple(locker.currentMultiple)}x / {formatMultiple(locker.targetMultiple)}x
                          </span>
                        </div>
                        <div className="h-1.5 bg-muted rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${isUnlockable ? "bg-primary" : "bg-foreground/30"}`}
                            style={{ width: `${Math.min(100, Math.max(0, progress))}%` }}
                          />
                        </div>
                      </div>
                      <Button
                        size="sm"
                        disabled={locker.withdrawn || isUnlocking || !txReady}
                        onClick={() => setUnlockConfirmLocker(locker)}
                        className={`shrink-0 text-xs h-8 px-3 rounded-md ${
                          unlockEnabled
                            ? "bg-primary hover:bg-primary/90 text-primary-foreground"
                            : "bg-primary/20 text-primary/60 hover:bg-primary/20"
                        }`}
                      >
                        <LockOpen className="h-3 w-3 mr-1" />
                        {isUnlocking ? "Checking" : locker.withdrawn ? "Done" : !txReady ? "Setup" : unlockEnabled ? "Unlock" : "Test"}
                      </Button>
                    </div>
                  </div>
                );
              })}

              <Dialog open={!!unlockConfirmLocker} onOpenChange={(open) => !open && setUnlockConfirmLocker(null)}>
                <DialogContent className="bg-card border-border max-w-[calc(100vw-2rem)] sm:max-w-sm">
                  <DialogHeader>
                    <DialogTitle className="text-foreground">Confirm Verify</DialogTitle>
                    <DialogDescription className="sr-only">
                      Review the live price verification and unlock settings before submitting.
                    </DialogDescription>
                  </DialogHeader>
                  {unlockConfirmLocker && (
                    <div className="space-y-4 pt-2">
                      <p className="text-sm text-muted-foreground">
                        This will run the live verify transaction for{" "}
                        <span className="text-foreground font-medium">{unlockConfirmLocker.tokenSymbol}</span> locker{" "}
                        <span className="text-foreground font-medium">#{unlockConfirmLocker.lockId}</span>.
                      </p>
                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <div className="bg-secondary rounded-lg px-2.5 py-2 min-w-0">
                          <p className="text-muted-foreground mb-0.5">Current</p>
                          <p className="text-foreground font-medium truncate">
                            {formatMultiple(unlockConfirmLocker.currentMultiple)}x
                          </p>
                        </div>
                        <div className="bg-secondary rounded-lg px-2.5 py-2 min-w-0">
                          <p className="text-muted-foreground mb-0.5">Target</p>
                          <p className="text-foreground font-medium truncate">
                            {formatMultiple(unlockConfirmLocker.targetMultiple)}x
                          </p>
                        </div>
                      </div>
                      <div className="bg-secondary rounded-lg px-2.5 py-2 space-y-2">
                        <div className="flex items-center gap-2">
                          <SlidersHorizontal className="h-3.5 w-3.5 text-muted-foreground" />
                          <span className="text-sm text-muted-foreground">Verify slippage</span>
                        </div>
                        <PercentInput
                          label="Probe sell"
                          value={verifySlippagePercent}
                          onChange={(value) => handleSlippageInput(value, setVerifySlippagePercent)}
                        />
                        <p className="text-[11px] text-muted-foreground">
                          Current contract verify uses a sell probe. This can spend gas and sell the probe token even if price is not met.
                        </p>
                      </div>
                      <div className="flex gap-2 pt-1">
                        <Button variant="secondary" className="flex-1" onClick={() => setUnlockConfirmLocker(null)}>
                          Cancel
                        </Button>
                        <Button
                          className="flex-1 bg-primary hover:bg-primary/90 text-primary-foreground"
                          disabled={!!unlockingKey}
                          onClick={() => void handleUnlock(unlockConfirmLocker)}
                        >
                          {unlockingKey ? "Checking..." : "Verify"}
                        </Button>
                      </div>
                    </div>
                  )}
                </DialogContent>
              </Dialog>

              {lockerSubTab === "history" && (
                <div className="space-y-2">
                  {lockerHistory.map((tx) => {
                    const TypeIcon = tx.type === "withdraw" ? CheckCircle2 : tx.type === "price_verify" ? Timer : Lock;
                    const typeColor =
                      tx.type === "withdraw"
                        ? "text-primary"
                        : tx.type === "price_verify"
                        ? "text-muted-foreground"
                        : "text-foreground";
                    const typeLabel =
                      tx.type === "lock" ? "Lock" : tx.type === "price_verify" ? "Price Verify" : "Withdraw";

                    return (
                      <a
                        key={tx.id}
                        href={tx.explorerUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="bg-secondary rounded-xl px-3 py-2.5 flex items-center gap-3 hover:bg-secondary/80 transition-colors"
                      >
                        <div className="w-7 h-7 rounded-full bg-card/60 flex items-center justify-center shrink-0">
                          <TypeIcon className={`h-3.5 w-3.5 ${typeColor}`} />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <span className={`text-xs font-medium ${typeColor}`}>{typeLabel}</span>
                            <span className="text-xs text-muted-foreground shrink-0">{formatLockerDateTime(tx.timestamp)}</span>
                          </div>
                          <div className="flex items-center justify-between gap-2 mt-0.5">
                            <span className="text-xs text-muted-foreground truncate">
                              {tx.amountText} {tx.symbol}
                            </span>
                            {tx.note && <span className="text-xs text-muted-foreground truncate">{tx.note}</span>}
                          </div>
                        </div>
                      </a>
                    );
                  })}

                  {!lockersLoading && lockerHistory.length === 0 && !lockersError && (
                    <div className="text-center py-12 text-muted-foreground text-sm">No transactions yet</div>
                  )}
                </div>
              )}

              {lockerSubTab === "lockers" && !lockersLoading && lockerItems.length === 0 && !lockersError && (
                <div className="text-center py-12 text-muted-foreground">
                  <Lock className="h-12 w-12 mx-auto mb-3 opacity-50" />
                  <p>No lockers yet</p>
                  <p className="text-sm mt-1">Swap and lock to create one</p>
                </div>
              )}
            </div>
          )}

        </div>


      </Card>
    </main>
  );
}

function truncateAddress(address: string) {
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

function formatWalletAddress(address: string) {
  if (!address || address.length < 12) return address;
  return `${address.slice(0, 5)} ... ${address.slice(-6)}`;
}

function daysInMonth(year: number, month: number) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return 31;
  }
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function datePartsToDate(parts: { hour: string; day: string; month: string; year: string }) {
  const hour = Number(parts.hour);
  const day = Number(parts.day);
  const month = Number(parts.month);
  const year = Number(parts.year);
  if (
    !Number.isInteger(hour) ||
    !Number.isInteger(day) ||
    !Number.isInteger(month) ||
    !Number.isInteger(year)
  ) {
    return null;
  }
  const date = new Date(Date.UTC(year, month - 1, day, hour, 0, 0, 0));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day ||
    date.getUTCHours() !== hour
  ) {
    return null;
  }
  return date;
}

function formatUnlockDateLabel(parts: { hour: string; day: string; month: string; year: string }) {
  const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const monthIndex = Number(parts.month) - 1;
  const month = monthNames[monthIndex] || "May";
  return `${Number(parts.day)} ${month} ${parts.year}, ${parts.hour.padStart(2, "0")}:00`;
}

function formatLockerDateTime(value?: string) {
  if (!value) return "Recorded";
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return "Recorded";
  const date = new Date(timestamp);
  const dateText = date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
  const timeText = date.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  });
  return `${dateText} at ${timeText}`;
}

function sortLockerItems(lockers: LockerItem[], sort: LockerSort) {
  return [...lockers].sort((a, b) => {
    if (sort === "date_newest") {
      return Number(b.createdAt ? Date.parse(b.createdAt) : 0) - Number(a.createdAt ? Date.parse(a.createdAt) : 0);
    }
    if (sort === "date_oldest") {
      return Number(a.createdAt ? Date.parse(a.createdAt) : 0) - Number(b.createdAt ? Date.parse(b.createdAt) : 0);
    }
    const valueA = Number.parseFloat(a.currentValueQuote || "0");
    const valueB = Number.parseFloat(b.currentValueQuote || "0");
    if (sort === "position_largest") {
      return valueB - valueA;
    }
    return valueA - valueB;
  });
}

function formatMultiple(value: number) {
  if (!Number.isFinite(value)) return "0";
  return value.toLocaleString(undefined, {
    minimumFractionDigits: value < 10 ? 2 : 0,
    maximumFractionDigits: value < 10 ? 2 : 1,
  });
}

function formatPercent(value: number) {
  if (!Number.isFinite(value)) return "0%";
  return `${value.toLocaleString(undefined, { maximumFractionDigits: 1 })}%`;
}

function percentToBps(value: number) {
  return Math.min(10_000, Math.max(1, Math.round(value * 100)));
}

function slippagePercentToBps(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return 500;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return 500;
  return Math.min(10_000, Math.max(0, Math.round(parsed * 100)));
}

function formatTokenPreview(value: number) {
  if (!Number.isFinite(value) || value <= 0) return "0";
  return value.toLocaleString(undefined, {
    maximumFractionDigits: value >= 100 ? 2 : 4,
  });
}

function PercentInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="block">
      {label && <span className="block text-[11px] text-muted-foreground mb-0.5">{label}</span>}
      <div className="flex items-center rounded-md bg-card/70 px-2 py-1.5">
        <input
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onBlur={() => {
            if (value === "") onChange("5");
          }}
          inputMode="decimal"
          className="w-full bg-transparent border-none outline-none text-xs font-medium text-foreground [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
        />
        <span className="text-xs text-muted-foreground">%</span>
      </div>
    </label>
  );
}

function TokenLogo({ symbol, size = 22 }: { symbol: string | null; size?: number }) {
  if (symbol === "ETH" || symbol === "WETH") {
    return (
      <Image
        src={ETH_LOGO}
        alt={symbol}
        width={size}
        height={size}
        className="rounded-full shrink-0"
      />
    );
  }
  if (symbol === "2027") {
    return (
      <Image
        src="/logo-2027.png"
        alt="2027"
        width={size}
        height={size}
        className="rounded-full shrink-0 object-cover"
      />
    );
  }
  return (
    <div
      style={{ width: size, height: size }}
      className="rounded-full bg-muted flex items-center justify-center text-xs font-medium text-foreground shrink-0"
    >
      {symbol ? symbol.slice(0, 2) : "??"}
    </div>
  );
}

function TokenSelector({
  token,
  onChange,
}: {
  token: Token | null;
  onChange: (address: string) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [inputValue, setInputValue] = useState("");

  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      <DialogTrigger asChild>
        <button
          className="flex items-center gap-1.5 pl-1.5 pr-2 py-1 rounded-full bg-card hover:bg-card/80 border border-border shrink-0 transition-colors"
        >
          {token ? (
            <>
              <TokenLogo symbol={token.symbol} size={24} />
              <span className="font-semibold text-foreground text-sm">
                {token.symbol || truncateAddress(token.address)}
              </span>
            </>
          ) : (
            <span className="font-semibold text-foreground text-sm px-1">Select</span>
          )}
          <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
        </button>
      </DialogTrigger>
      <DialogContent className="bg-card border-border max-w-[calc(100vw-2rem)] sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="text-foreground">Select Token</DialogTitle>
          <DialogDescription className="sr-only">
            Paste the token contract address for this CL-20 flow.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 pt-2">
          <div className="space-y-2">
            <Label className="text-muted-foreground text-sm">Paste contract address</Label>
            <Input
              placeholder="0x..."
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              className="bg-input border-border text-foreground font-mono text-sm"
            />
            <p className="text-xs text-muted-foreground">
              This flow only supports ETH and the configured 2027 token.
            </p>
          </div>
          <Button
            className="w-full"
            disabled={!inputValue.startsWith("0x") || inputValue.length !== 42}
            onClick={() => {
              onChange(inputValue);
              setIsOpen(false);
              setInputValue("");
            }}
          >
            Confirm
          </Button>
          {token && (
            <Button
              variant="ghost"
              className="w-full text-muted-foreground"
              onClick={() => {
                onChange("");
                setIsOpen(false);
                setInputValue("");
              }}
            >
              Clear selection
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
