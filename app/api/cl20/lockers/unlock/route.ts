import { NextResponse } from "next/server";
import { ethers } from "ethers";
import { updateLockerRecord } from "@/lib/cl20-locker-store";
import {
  ERC20_ABI,
  assertLockerRuntimeCode,
  applySlippage,
  assertConfiguredChain,
  assertTxExecutionAllowed,
  formatTokenAmount,
  lockerArtifact,
  networkConfig,
  ownerWallet,
  parseSlippageBps,
  readProvider,
  routerContract,
  tokenMeta,
  validateV2WethPool,
  writeProvider,
} from "@/lib/cl20-sepolia";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type UnlockRequest = {
  lockerAddress?: string;
  lockId?: string;
  network?: string;
  verifySlippageBps?: number;
};

type LockTuple = {
  lockedToken: string;
  quoteToken: string;
  pair: string;
  probeAmount: bigint;
  lastQuoteAmount: bigint;
  priceUnlocked: boolean;
  withdrawn: boolean;
};

function normalizeLock(lock: ethers.Result): LockTuple {
  return {
    lockedToken: ethers.getAddress(String(lock.lockedToken ?? lock[0])),
    quoteToken: ethers.getAddress(String(lock.quoteToken ?? lock[1])),
    pair: ethers.getAddress(String(lock.pair ?? lock[2])),
    probeAmount: BigInt(lock.probeAmount ?? lock[4]),
    lastQuoteAmount: BigInt(lock.lastQuoteAmount ?? lock[6]),
    priceUnlocked: Boolean(lock.priceUnlocked ?? lock[13]),
    withdrawn: Boolean(lock.withdrawn ?? lock[14]),
  };
}

function parseLockId(value: unknown) {
  const parsed = BigInt(String(value ?? ""));
  if (parsed < 0n) throw new Error("Invalid lock id.");
  return parsed;
}

function parseRequestBps(value: unknown, label: string, fallback: number) {
  if (value === undefined || value === null || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 10_000) {
    throw new Error(`${label} must be an integer from 0 to 10000 bps.`);
  }
  return parsed;
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as UnlockRequest;
    const config = networkConfig(body.network);
    assertTxExecutionAllowed(request, config);
    const lockerAddress = ethers.getAddress(String(body.lockerAddress || ""));
    const lockId = parseLockId(body.lockId);

    const publicProvider = readProvider(config);
    const privateProvider = writeProvider(config);
    await Promise.all([assertConfiguredChain(publicProvider, config), assertConfiguredChain(privateProvider, config)]);
    await validateV2WethPool(publicProvider, config);

    const readWallet = ownerWallet(publicProvider, config);
    const writeWallet = ownerWallet(privateProvider, config);
    const artifact = await lockerArtifact(config);
    await assertLockerRuntimeCode(publicProvider, lockerAddress, artifact);
    const readLocker = new ethers.Contract(lockerAddress, artifact.abi, publicProvider);
    const writeLocker = new ethers.Contract(lockerAddress, artifact.abi, writeWallet);
    const contractOwner = ethers.getAddress(await readLocker.owner());
    if (contractOwner.toLowerCase() !== readWallet.address.toLowerCase()) {
      throw new Error("This locker is not owned by the configured wallet.");
    }

    const lock = normalizeLock(await readLocker.locks(lockId));
    if (lock.withdrawn) {
      throw new Error("This lock has already been withdrawn.");
    }
    if (lock.lockedToken.toLowerCase() !== config.lockedToken.toLowerCase()) {
      throw new Error("Locker token does not match this CL-20 network.");
    }
    if (lock.quoteToken.toLowerCase() !== config.quoteToken.toLowerCase()) {
      throw new Error("Locker quote token must be router WETH.");
    }
    if (lock.pair.toLowerCase() !== config.pair.toLowerCase()) {
      throw new Error("Locker pair does not match this CL-20 network.");
    }
    const [lockerRouter, lockerV3Pool] = await Promise.all([
      readLocker.router().catch(() => ethers.ZeroAddress),
      readLocker.wethUsdtV3Pool().catch(() => ethers.ZeroAddress),
    ]);
    if (ethers.getAddress(String(lockerRouter)).toLowerCase() !== config.router.toLowerCase()) {
      throw new Error("Locker router does not match this CL-20 network.");
    }
    if (
      ethers.getAddress(String(lockerV3Pool)).toLowerCase() !== config.wethUsdtV3Pool.toLowerCase()
    ) {
      throw new Error("Locker USD price pool does not match this CL-20 network.");
    }

    const canWithdraw = Boolean(await readLocker.canWithdraw(lockId).catch(() => false));
    const lockedMeta = await tokenMeta(lock.lockedToken, publicProvider);
    const needsProbe = !lock.priceUnlocked && !canWithdraw;

    let approvalTxHash: string | undefined;
    if (needsProbe) {
      const token = new ethers.Contract(lock.lockedToken, ERC20_ABI, writeWallet);
      const [tokenBalance, allowance] = await Promise.all([
        token.balanceOf(writeWallet.address) as Promise<bigint>,
        token.allowance(writeWallet.address, lockerAddress) as Promise<bigint>,
      ]);
      if (tokenBalance < lock.probeAmount) {
        throw new Error(
          `Owner wallet needs ${formatTokenAmount(lock.probeAmount, lockedMeta.decimals, 4)} ${lockedMeta.symbol} for the verification probe.`
        );
      }
      if (allowance < lock.probeAmount) {
        const approvalTx = await token.approve(lockerAddress, lock.probeAmount);
        approvalTxHash = approvalTx.hash;
        await approvalTx.wait();
      }
    }

    let quote = lock.lastQuoteAmount;
    if (needsProbe) {
      const router = routerContract(publicProvider, config);
      quote = await router
        .getAmountsOut(lock.probeAmount, [lock.lockedToken, lock.quoteToken])
        .then((amounts: bigint[]) => amounts[amounts.length - 1])
        .catch(() => lock.lastQuoteAmount);
    }
    const slippageBps =
      body.verifySlippageBps === undefined
        ? parseSlippageBps(process.env.VERIFY_SLIPPAGE_BPS, 500)
        : parseRequestBps(body.verifySlippageBps, "Verify slippage", 500);
    const minQuoteOut = lock.priceUnlocked ? 0n : applySlippage(quote, slippageBps);
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 180);

    const tx = canWithdraw && !lock.priceUnlocked
      ? await writeLocker.withdraw(lockId)
      : await writeLocker.verifyAndWithdraw(lockId, minQuoteOut, deadline);
    const receipt = await tx.wait();
    if (!receipt) {
      throw new Error("Verification transaction did not return a receipt.");
    }

    let unlocked = lock.priceUnlocked;
    let withdrew = false;
    let currentQuoteAmount = quote;
    for (const log of receipt.logs) {
      try {
        const parsed = writeLocker.interface.parseLog(log);
        if (parsed?.name === "LockVerified") {
          currentQuoteAmount = BigInt(parsed.args.currentQuoteAmount.toString());
          unlocked = Boolean(parsed.args.unlocked);
        }
        if (parsed?.name === "Withdrawn") {
          withdrew = true;
        }
      } catch {
        // The transaction includes logs from the router, token, and pair.
      }
    }

    await updateLockerRecord(readWallet.address, lockerAddress, lockId.toString(), {
      status: withdrew ? "withdrawn" : unlocked ? "unlocked" : "locked",
      lastUnlockTxHash: tx.hash,
      lastVerifiedAt: new Date().toISOString(),
    });

    return NextResponse.json({
      ok: true,
      txHash: tx.hash,
      approvalTxHash,
      explorerUrl: `${config.explorerTxBase}${tx.hash}`,
      approvalExplorerUrl: approvalTxHash ? `${config.explorerTxBase}${approvalTxHash}` : undefined,
      unlocked,
      withdrew,
      currentQuoteAmount: currentQuoteAmount.toString(),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unlock failed.";
    return NextResponse.json({ ok: false, error: message }, { status: 400 });
  }
}
