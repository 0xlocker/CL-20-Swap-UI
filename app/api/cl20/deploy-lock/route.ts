import { NextResponse } from "next/server";
import { ethers } from "ethers";
import { upsertLockerRecord } from "@/lib/cl20-locker-store";
import {
  applySlippage,
  assertConfiguredChain,
  assertTxExecutionAllowed,
  lockerArtifact,
  networkConfig,
  ownerWallet,
  parseEthAmount,
  parseSlippageBps,
  parseTargetMultipleX100,
  parseUnlockTime,
  readProvider,
  routerContract,
  tokenMeta,
  unlockBasisFromValue,
  validateV2WethPool,
  writeProvider,
} from "@/lib/cl20-sepolia";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type DeployRequest = {
  ethIn?: string;
  targetMultiple?: string;
  unlockUnixTime?: number;
  network?: string;
  unlockBasis?: string;
  lockBps?: number;
  buySlippageBps?: number;
  probeSlippageBps?: number;
};

function parseRequestBps(value: unknown, label: string, fallback: number) {
  if (value === undefined || value === null || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 10_000) {
    throw new Error(`${label} must be an integer from 0 to 10000 bps.`);
  }
  return parsed;
}

function parseLockBps(value: unknown, fallback: number) {
  const parsed = parseRequestBps(value, "Lock percent", fallback);
  if (parsed === 0) throw new Error("Lock percent must be greater than zero.");
  return parsed;
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as DeployRequest;
    const config = networkConfig(body.network);
    assertTxExecutionAllowed(request, config);
    const unlockBasis = unlockBasisFromValue(body.unlockBasis, config);
    const ethIn = parseEthAmount(String(body.ethIn || ""));
    const targetMultipleX100 = parseTargetMultipleX100(body.targetMultiple);
    const unlockTime = parseUnlockTime(body.unlockUnixTime);
    const lockBps = parseLockBps(body.lockBps, config.lockBps);

    const publicProvider = readProvider(config);
    const privateProvider = writeProvider(config);
    await Promise.all([assertConfiguredChain(publicProvider, config), assertConfiguredChain(privateProvider, config)]);
    await validateV2WethPool(publicProvider, config);

    const readWallet = ownerWallet(publicProvider, config);
    const writeWallet = ownerWallet(privateProvider, config);
    const router = routerContract(publicProvider, config);
    const weth = await router.WETH();
    const lockedMeta = await tokenMeta(config.lockedToken, publicProvider);
    const quoteMeta = await tokenMeta(config.quoteToken, publicProvider);
    const probeAmount = ethers.parseUnits(config.probeAmount, lockedMeta.decimals);
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 180);
    const buyPath = [weth, config.lockedToken];

    const [buyQuote, probeQuote] = await Promise.all([
      router.getAmountsOut(ethIn, buyPath),
      router.getAmountsOut(probeAmount, [config.lockedToken, config.quoteToken]),
    ]);
    const expectedOutput = buyQuote[buyQuote.length - 1];
    const expectedProbeOut = probeQuote[probeQuote.length - 1];
    const slippageBps =
      body.buySlippageBps === undefined
        ? parseSlippageBps(process.env.BUY_SLIPPAGE_BPS, 500)
        : parseRequestBps(body.buySlippageBps, "Buy slippage", 500);
    const probeSlippageBps =
      body.probeSlippageBps === undefined
        ? parseSlippageBps(process.env.PROBE_SLIPPAGE_BPS, 500)
        : parseRequestBps(body.probeSlippageBps, "Probe slippage", 500);

    const initialConfig = {
      lockedToken: config.lockedToken,
      quoteToken: config.quoteToken,
      pair: config.pair,
      buyPath,
      unlockTime,
      targetMultipleX100,
      lockBps,
      unlockBasis: unlockBasis === "usd" ? 1 : 0,
      probeAmount,
      minBuyOut: applySlippage(expectedOutput, slippageBps),
      minProbeQuoteOut: applySlippage(expectedProbeOut, probeSlippageBps),
      deadline,
    };

    const artifact = await lockerArtifact(config);
    const readFactory = new ethers.ContractFactory(artifact.abi, artifact.bytecode, readWallet);
    const deploymentTx = await readFactory.getDeployTransaction(
      readWallet.address,
      config.router,
      config.wethUsdtV3Pool,
      initialConfig,
      { value: ethIn }
    );

    await publicProvider.call({ ...deploymentTx, from: readWallet.address });
    const gasEstimate = await readWallet.estimateGas(deploymentTx);
    const gasLimit = (gasEstimate * BigInt(process.env.GAS_LIMIT_BPS || "12000")) / 10_000n;
    const feeData = await publicProvider.getFeeData();
    const maxFee = feeData.maxFeePerGas ?? feeData.gasPrice;
    if (!maxFee) {
      throw new Error("Sepolia RPC did not return gas fee data.");
    }

    const worstCost = ethIn + gasLimit * maxFee;
    const maxTotalCost = ethers.parseEther(
      process.env[`${config.envPrefix}_MAX_TOTAL_COST_ETH`] || process.env.MAX_TOTAL_COST_ETH || "0.05"
    );
    const balance = await publicProvider.getBalance(readWallet.address);
    if (balance < worstCost) {
      throw new Error(`Insufficient ETH. Balance ${ethers.formatEther(balance)}, worst-case ${ethers.formatEther(worstCost)}.`);
    }
    if (worstCost > maxTotalCost) {
      throw new Error(`Cost cap exceeded. Worst-case ${ethers.formatEther(worstCost)} ETH > cap ${ethers.formatEther(maxTotalCost)} ETH.`);
    }

    const writeFactory = new ethers.ContractFactory(artifact.abi, artifact.bytecode, writeWallet);
    const contract = await writeFactory.deploy(
      writeWallet.address,
      config.router,
      config.wethUsdtV3Pool,
      initialConfig,
      { value: ethIn, gasLimit }
    );
    const tx = contract.deploymentTransaction();
    if (!tx) {
      throw new Error("Deployment transaction was not created.");
    }
    await contract.waitForDeployment();
    const receipt = await tx.wait();
    if (!receipt) {
      throw new Error("Deployment transaction did not return a receipt.");
    }

    let lockId = "0";
    let boughtAmount = expectedOutput;
    let lockedAmount = 0n;
    let baselineQuoteAmount = 0n;
    for (const log of receipt.logs) {
      try {
        const parsed = contract.interface.parseLog(log);
        if (parsed?.name === "EthBoughtAndLocked") {
          lockId = parsed.args.lockId.toString();
          boughtAmount = parsed.args.outputAmount;
          lockedAmount = parsed.args.lockedAmount;
          baselineQuoteAmount = parsed.args.baselineQuoteAmount;
        }
      } catch {
        // The deployment transaction also includes router and pair logs.
      }
    }

    const lockerAddress = await contract.getAddress();
    const block = receipt.blockNumber ? await publicProvider.getBlock(receipt.blockNumber) : null;
    await upsertLockerRecord({
      owner: writeWallet.address,
      networkId: config.id,
      lockerAddress,
      lockId,
      txHash: tx.hash,
      explorerUrl: `${config.explorerTxBase}${tx.hash}`,
      createdAt: block ? new Date(Number(block.timestamp) * 1000).toISOString() : new Date().toISOString(),
      createdAtBlock: receipt.blockNumber,
      unlockUnixTime: unlockTime.toString(),
      targetMultipleX100,
      ethIn: ethIn.toString(),
      boughtAmount: boughtAmount.toString(),
      lockedAmount: lockedAmount.toString(),
      baselineQuoteAmount: baselineQuoteAmount.toString(),
      tokenAddress: config.lockedToken,
      tokenSymbol: lockedMeta.symbol,
      tokenDecimals: lockedMeta.decimals,
      quoteToken: config.quoteToken,
      pairAddress: config.pair,
      status: "locked",
    });

    return NextResponse.json({
      ok: true,
      txHash: tx.hash,
      explorerUrl: `${config.explorerTxBase}${tx.hash}`,
      lockerAddress,
      lockId,
      boughtAmount: ethers.formatUnits(boughtAmount, lockedMeta.decimals),
      lockedAmount: ethers.formatUnits(lockedAmount, lockedMeta.decimals),
      baselineQuoteAmount: ethers.formatUnits(baselineQuoteAmount, quoteMeta.decimals),
      targetMultipleX100,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Deploy and lock failed.";
    return NextResponse.json({ ok: false, error: message }, { status: 400 });
  }
}
