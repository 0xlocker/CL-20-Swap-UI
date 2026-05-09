import { NextResponse } from "next/server";
import { ethers } from "ethers";
import { listLockerRecordsForNetwork, upsertLockerRecord, type LockerRecord } from "@/lib/cl20-locker-store";
import {
  assertConfiguredChain,
  assertLockerRuntimeCode,
  formatTokenAmount,
  lockerArtifact,
  networkConfig,
  ownerAddressFromEnvOrKey,
  quoteTokenToUsd,
  readProvider,
  routerContract,
  tokenMeta,
  validateV2WethPool,
} from "@/lib/cl20-sepolia";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LOCK_CREATED_TOPIC = ethers.id(
  "LockCreated(uint256,address,address,address,address,uint256,uint256,uint256,uint8,uint256,uint256,uint64,uint16)"
);
const LOCK_VERIFIED_TOPIC = ethers.id(
  "LockVerified(uint256,uint256,uint8,uint256,uint256,bool)"
);
const WITHDRAWN_TOPIC = ethers.id("Withdrawn(uint256,address,uint256)");

type LockTuple = {
  lockedToken: string;
  quoteToken: string;
  pair: string;
  lockedAmount: bigint;
  probeAmount: bigint;
  baselineQuoteAmount: bigint;
  lastQuoteAmount: bigint;
  baselineUnlockValue: bigint;
  lastUnlockValue: bigint;
  unlockTime: bigint;
  lastVerifiedAt: bigint;
  targetMultipleX100: number;
  unlockBasis: number;
  priceUnlocked: boolean;
  withdrawn: boolean;
};

function normalizeLock(lock: ethers.Result): LockTuple {
  return {
    lockedToken: ethers.getAddress(String(lock.lockedToken ?? lock[0])),
    quoteToken: ethers.getAddress(String(lock.quoteToken ?? lock[1])),
    pair: ethers.getAddress(String(lock.pair ?? lock[2])),
    lockedAmount: BigInt(lock.lockedAmount ?? lock[3]),
    probeAmount: BigInt(lock.probeAmount ?? lock[4]),
    baselineQuoteAmount: BigInt(lock.baselineQuoteAmount ?? lock[5]),
    lastQuoteAmount: BigInt(lock.lastQuoteAmount ?? lock[6]),
    baselineUnlockValue: BigInt(lock.baselineUnlockValue ?? lock[7]),
    lastUnlockValue: BigInt(lock.lastUnlockValue ?? lock[8]),
    unlockTime: BigInt(lock.unlockTime ?? lock[9]),
    lastVerifiedAt: BigInt(lock.lastVerifiedAt ?? lock[10]),
    targetMultipleX100: Number(lock.targetMultipleX100 ?? lock[11]),
    unlockBasis: Number(lock.unlockBasis ?? lock[12]),
    priceUnlocked: Boolean(lock.priceUnlocked ?? lock[13]),
    withdrawn: Boolean(lock.withdrawn ?? lock[14]),
  };
}

function recordKey(record: Pick<LockerRecord, "owner" | "lockerAddress" | "lockId">) {
  return `${ethers.getAddress(record.owner).toLowerCase()}:${ethers.getAddress(record.lockerAddress).toLowerCase()}:${record.lockId}`;
}

async function blockIso(provider: ethers.Provider, blockNumber?: number) {
  if (!blockNumber) return undefined;
  const block = await provider.getBlock(blockNumber);
  return block ? new Date(Number(block.timestamp) * 1000).toISOString() : undefined;
}

async function scanOwnerLocks(
  provider: ethers.JsonRpcProvider,
  owner: string,
  iface: ethers.Interface,
  config: ReturnType<typeof networkConfig>
) {
  const latest = await provider.getBlockNumber();
  const configuredFrom = process.env.LOCKER_SCAN_FROM_BLOCK ? Number(process.env.LOCKER_SCAN_FROM_BLOCK) : undefined;
  const scanBlocks = Number(process.env.LOCKER_SCAN_BLOCKS || "75000");
  const chunkSize = Number(process.env.LOCKER_SCAN_CHUNK_BLOCKS || "5000");
  const fromBlock = Number.isSafeInteger(configuredFrom)
    ? Math.max(0, configuredFrom as number)
    : Math.max(0, latest - scanBlocks);
  const ownerTopic = ethers.zeroPadValue(ethers.getAddress(owner), 32);
  const tokenTopic = ethers.zeroPadValue(ethers.getAddress(config.lockedToken), 32);
  const records: LockerRecord[] = [];

  for (let start = fromBlock; start <= latest; start += chunkSize + 1) {
    const end = Math.min(latest, start + chunkSize);
    const logs = await provider
      .getLogs({
        fromBlock: start,
        toBlock: end,
        topics: [LOCK_CREATED_TOPIC, null, ownerTopic, tokenTopic],
      })
      .catch(() => []);

    for (const log of logs) {
      const parsed = iface.parseLog(log);
      if (!parsed || parsed.name !== "LockCreated") continue;
      const args = parsed.args;
      const createdAt = await blockIso(provider, log.blockNumber);
      const record: LockerRecord = {
        owner: ethers.getAddress(String(args.owner ?? args[1])),
        lockerAddress: ethers.getAddress(log.address),
        lockId: (args.lockId ?? args[0]).toString(),
        txHash: log.transactionHash,
        explorerUrl: `${config.explorerTxBase}${log.transactionHash}`,
        createdAt,
        createdAtBlock: log.blockNumber,
        networkId: config.id,
        unlockUnixTime: (args.unlockTime ?? args[11]).toString(),
        targetMultipleX100: Number(args.targetMultipleX100 ?? args[12]),
        lockedAmount: (args.lockedAmount ?? args[5]).toString(),
        baselineQuoteAmount: (args.baselineQuoteAmount ?? args[7]).toString(),
        tokenAddress: ethers.getAddress(String(args.lockedToken ?? args[2])),
        tokenSymbol: "2027",
        tokenDecimals: 18,
        quoteToken: ethers.getAddress(String(args.quoteToken ?? args[3])),
        pairAddress: ethers.getAddress(String(args.pair ?? args[4])),
        status: "locked",
      };
      records.push(record);
      await upsertLockerRecord(record).catch(() => undefined);
    }
  }

  if (records.length > 0) return records;
  return etherscanOwnerLocks(owner, iface, latest, config);
}

async function etherscanOwnerLocks(
  owner: string,
  iface: ethers.Interface,
  latestBlock: number,
  config: ReturnType<typeof networkConfig>
) {
  const apiKey = process.env.ETHERSCAN_API_KEY;
  if (!apiKey) return [];

  const fromBlock = process.env.LOCKER_SCAN_FROM_BLOCK || "0";
  const ownerTopic = ethers.zeroPadValue(ethers.getAddress(owner), 32);
  const tokenTopic = ethers.zeroPadValue(ethers.getAddress(config.lockedToken), 32);
  const params = new URLSearchParams({
    chainid: config.chainId.toString(),
    module: "logs",
    action: "getLogs",
    fromBlock,
    toBlock: latestBlock.toString(),
    topic0: LOCK_CREATED_TOPIC,
    topic2: ownerTopic,
    topic3: tokenTopic,
    topic0_2_opr: "and",
    topic0_3_opr: "and",
    topic2_3_opr: "and",
    page: "1",
    offset: "1000",
    apikey: apiKey,
  });
  const response = await fetch(`https://api.etherscan.io/v2/api?${params}`, { cache: "no-store" });
  if (!response.ok) return [];

  const json = await response.json();
  if (!Array.isArray(json.result)) return [];

  const records: LockerRecord[] = [];
  for (const item of json.result) {
    const parsed = iface.parseLog({
      topics: item.topics,
      data: item.data,
    });
    if (!parsed || parsed.name !== "LockCreated") continue;
    const args = parsed.args;
    const blockNumber = Number.parseInt(String(item.blockNumber), 16);
    const timestamp = Number.parseInt(String(item.timeStamp || "0x0"), 16);
    const record: LockerRecord = {
      owner: ethers.getAddress(String(args.owner ?? args[1])),
      lockerAddress: ethers.getAddress(String(item.address)),
      lockId: (args.lockId ?? args[0]).toString(),
      txHash: item.transactionHash,
      explorerUrl: `${config.explorerTxBase}${item.transactionHash}`,
      createdAt: timestamp > 0 ? new Date(timestamp * 1000).toISOString() : undefined,
      createdAtBlock: Number.isFinite(blockNumber) ? blockNumber : undefined,
      networkId: config.id,
      unlockUnixTime: (args.unlockTime ?? args[11]).toString(),
      targetMultipleX100: Number(args.targetMultipleX100 ?? args[12]),
      lockedAmount: (args.lockedAmount ?? args[5]).toString(),
      baselineQuoteAmount: (args.baselineQuoteAmount ?? args[7]).toString(),
      tokenAddress: ethers.getAddress(String(args.lockedToken ?? args[2])),
      tokenSymbol: "2027",
      tokenDecimals: 18,
      quoteToken: ethers.getAddress(String(args.quoteToken ?? args[3])),
      pairAddress: ethers.getAddress(String(args.pair ?? args[4])),
      status: "locked",
    };
    records.push(record);
    await upsertLockerRecord(record).catch(() => undefined);
  }

  return records;
}

async function geckoSparkline(pairAddress: string, config: ReturnType<typeof networkConfig>) {
  const params = new URLSearchParams({
    aggregate: "1",
    limit: "48",
    currency: "usd",
    token: "base",
  });
  const response = await fetch(
    `https://api.geckoterminal.com/api/v2/networks/${config.geckoNetwork}/pools/${pairAddress}/ohlcv/hour?${params}`,
    { cache: "no-store" }
  );
  if (!response.ok) return null;

  const json = await response.json();
  const rows = json?.data?.attributes?.ohlcv_list;
  if (!Array.isArray(rows) || rows.length === 0) return null;
  return rows
    .slice()
    .reverse()
    .map((row) => ({ v: Number(row[4]) }))
    .filter((point) => Number.isFinite(point.v));
}

function fallbackSparkline(lock: LockTuple, currentQuoteAmount: bigint, quoteDecimals: number) {
  const values = [lock.baselineQuoteAmount, lock.lastQuoteAmount, currentQuoteAmount]
    .filter((value) => value > 0n)
    .map((value) => Number(ethers.formatUnits(value, quoteDecimals)));
  if (values.length === 0) return [{ v: 0 }, { v: 0 }];
  if (values.length === 1) return [{ v: values[0] }, { v: values[0] }];
  return values.map((v) => ({ v }));
}

function ratioNumber(numerator: bigint, denominator: bigint, scale = 10000n) {
  if (denominator === 0n) return 0;
  return Number((numerator * scale) / denominator) / Number(scale);
}

type EnrichedLocker = Awaited<ReturnType<typeof enrichRecord>>;

function enrichedKey(locker: Pick<EnrichedLocker, "owner" | "lockerAddress" | "lockId">) {
  return `${locker.owner.toLowerCase()}:${locker.lockerAddress.toLowerCase()}:${locker.lockId}`;
}

async function lockerHistory(
  provider: ethers.JsonRpcProvider,
  iface: ethers.Interface,
  records: LockerRecord[],
  lockers: EnrichedLocker[],
  config: ReturnType<typeof networkConfig>
) {
  const latest = await provider.getBlockNumber();
  const scanBlocks = Number(process.env.LOCKER_SCAN_BLOCKS || "75000");
  const lockerByKey = new Map(lockers.map((locker) => [enrichedKey(locker), locker]));
  const blockTimeCache = new Map<number, Promise<string | undefined>>();
  const blockTime = (blockNumber?: number) => {
    if (!blockNumber) return Promise.resolve(undefined);
    if (!blockTimeCache.has(blockNumber)) {
      blockTimeCache.set(blockNumber, blockIso(provider, blockNumber));
    }
    return blockTimeCache.get(blockNumber)!;
  };

  const history = await Promise.all(
    records.map(async (record) => {
      const locker = lockerByKey.get(recordKey(record));
      const baseItems = [
        {
          id: `${record.lockerAddress}:${record.lockId}:lock`,
          type: "lock",
          symbol: locker?.tokenSymbol || record.tokenSymbol,
          amountText: locker?.lockedAmountText || formatTokenAmount(BigInt(record.lockedAmount), record.tokenDecimals, 4),
          timestamp: record.createdAt,
          txHash: record.txHash,
          explorerUrl: record.explorerUrl || (record.txHash ? `${config.explorerTxBase}${record.txHash}` : undefined),
          note: locker ? `Locked until ${locker.targetMultiple}x` : `${record.targetMultipleX100 / 100}x target`,
        },
      ];

      const logs = await provider
        .getLogs({
          address: ethers.getAddress(record.lockerAddress),
          fromBlock: record.createdAtBlock || Math.max(0, latest - scanBlocks),
          toBlock: latest,
          topics: [[LOCK_VERIFIED_TOPIC, WITHDRAWN_TOPIC]],
        })
        .catch(() => []);

      const eventItems = await Promise.all(
        logs.map(async (log) => {
          const parsed = iface.parseLog(log);
          if (!parsed) return null;
          const lockId = (parsed.args.lockId ?? parsed.args[0]).toString();
          if (lockId !== record.lockId) return null;
          const timestamp = await blockTime(log.blockNumber);

          if (parsed.name === "LockVerified") {
            const unlocked = Boolean(parsed.args.unlocked ?? parsed.args[5]);
            return {
              id: `${log.transactionHash}:${log.index}`,
              type: "price_verify",
              symbol: locker?.tokenSymbol || record.tokenSymbol,
              amountText: locker?.lockedAmountText || formatTokenAmount(BigInt(record.lockedAmount), record.tokenDecimals, 4),
              timestamp,
              txHash: log.transactionHash,
              explorerUrl: `${config.explorerTxBase}${log.transactionHash}`,
              note: unlocked ? "Price met" : "Price not reached",
            };
          }

          if (parsed.name === "Withdrawn") {
            return {
              id: `${log.transactionHash}:${log.index}`,
              type: "withdraw",
              symbol: locker?.tokenSymbol || record.tokenSymbol,
              amountText: locker?.lockedAmountText || formatTokenAmount(BigInt(record.lockedAmount), record.tokenDecimals, 4),
              timestamp,
              txHash: log.transactionHash,
              explorerUrl: `${config.explorerTxBase}${log.transactionHash}`,
              note: "Tokens withdrawn",
            };
          }

          return null;
        })
      );

      return [...baseItems, ...eventItems.filter((item) => item !== null)];
    })
  );

  return history
    .flat()
    .sort((a, b) => Number(b.timestamp ? Date.parse(b.timestamp) : 0) - Number(a.timestamp ? Date.parse(a.timestamp) : 0));
}

async function enrichRecord(
  provider: ethers.JsonRpcProvider,
  artifact: Awaited<ReturnType<typeof lockerArtifact>>,
  record: LockerRecord,
  config: ReturnType<typeof networkConfig>
) {
  const locker = new ethers.Contract(record.lockerAddress, artifact.abi, provider);
  await assertLockerRuntimeCode(provider, record.lockerAddress, artifact);
  const lock = normalizeLock(await locker.locks(record.lockId));
  const [lockedMeta, quoteMeta, targetQuoteAmount, targetUnlockValue, canWithdraw] = await Promise.all([
    tokenMeta(lock.lockedToken, provider),
    tokenMeta(lock.quoteToken, provider),
    locker.targetQuoteAmount(record.lockId).catch(() => (lock.baselineQuoteAmount * BigInt(lock.targetMultipleX100)) / 100n),
    locker
      .targetUnlockValueAmount(record.lockId)
      .catch(() => (lock.baselineUnlockValue * BigInt(lock.targetMultipleX100)) / 100n),
    locker.canWithdraw(record.lockId).catch(() => false),
  ]);

  const router = routerContract(provider, config);
  const targetQuoteAmountRaw = BigInt(targetQuoteAmount.toString());
  const targetUnlockValueRaw = BigInt(targetUnlockValue.toString());
  const currentQuoteAmount = await router
    .getAmountsOut(lock.probeAmount, [lock.lockedToken, lock.quoteToken])
    .then((amounts: bigint[]) => amounts[amounts.length - 1])
    .catch(() => lock.lastQuoteAmount);
  const currentValueAmount = await router
    .getAmountsOut(lock.lockedAmount, [lock.lockedToken, lock.quoteToken])
    .then((amounts: bigint[]) => amounts[amounts.length - 1])
    .catch(() => (currentQuoteAmount * lock.lockedAmount) / lock.probeAmount);

  const usdMeta = config.usdToken === ethers.ZeroAddress ? null : await tokenMeta(config.usdToken, provider).catch(() => null);
  const currentUnlockValue =
    lock.unlockBasis === 0
      ? currentQuoteAmount
      : (await quoteTokenToUsd(config, provider, currentQuoteAmount).catch(() => null)) ?? lock.lastUnlockValue;
  const currentValueUnlockAmount =
    lock.unlockBasis === 0
      ? currentValueAmount
      : (await quoteTokenToUsd(config, provider, currentValueAmount).catch(() => null)) ?? lock.lastUnlockValue;
  const basisMeta = lock.unlockBasis === 0 || !usdMeta ? quoteMeta : usdMeta;
  const currentMultiple = ratioNumber(currentUnlockValue, lock.baselineUnlockValue);
  const targetMultiple = lock.targetMultipleX100 / 100;
  const distanceToTargetPercent =
    targetMultiple > 0 ? Math.max(0, ((targetMultiple - currentMultiple) / targetMultiple) * 100) : 0;
  const withinFivePercent = currentUnlockValue * 10000n >= targetUnlockValueRaw * 9500n;
  const status = lock.withdrawn ? "withdrawn" : lock.priceUnlocked || canWithdraw ? "unlocked" : "locked";
  const geckoData = await geckoSparkline(lock.pair, config).catch(() => null);

  return {
    owner: ethers.getAddress(record.owner),
    networkId: config.id,
    lockerAddress: ethers.getAddress(record.lockerAddress),
    lockerExplorerUrl: `${config.explorerAddressBase}${record.lockerAddress}`,
    lockId: record.lockId,
    txHash: record.txHash,
    explorerUrl: record.explorerUrl || (record.txHash ? `${config.explorerTxBase}${record.txHash}` : undefined),
    createdAt: record.createdAt,
    unlockUnixTime: lock.unlockTime.toString(),
    unlockDateText: new Date(Number(lock.unlockTime) * 1000).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    }),
    tokenAddress: lock.lockedToken,
    tokenSymbol: lockedMeta.symbol || record.tokenSymbol,
    lockedAmount: ethers.formatUnits(lock.lockedAmount, lockedMeta.decimals),
    lockedAmountText: formatTokenAmount(lock.lockedAmount, lockedMeta.decimals, 4),
    currentValueQuote: ethers.formatUnits(currentValueUnlockAmount, basisMeta.decimals),
    currentValueText: `${formatTokenAmount(currentValueUnlockAmount, basisMeta.decimals, 6)} ${basisMeta.symbol}`,
    baselineQuoteText: `${formatTokenAmount(lock.baselineUnlockValue, basisMeta.decimals, 10)} ${basisMeta.symbol}`,
    currentQuoteText: `${formatTokenAmount(currentUnlockValue, basisMeta.decimals, 10)} ${basisMeta.symbol}`,
    targetQuoteText: `${formatTokenAmount(targetUnlockValueRaw || targetQuoteAmountRaw, basisMeta.decimals, 10)} ${basisMeta.symbol}`,
    currentMultiple,
    targetMultiple,
    distanceToTargetPercent,
    withinFivePercent,
    canWithdraw: Boolean(canWithdraw),
    priceUnlocked: lock.priceUnlocked,
    withdrawn: lock.withdrawn,
    status,
    sparklineData: geckoData || fallbackSparkline(lock, currentUnlockValue, basisMeta.decimals),
    sparklineSource: geckoData ? "geckoterminal" : "onchain",
  };
}

export async function GET(request: Request) {
  try {
    const config = networkConfig(new URL(request.url).searchParams.get("network"));
    const provider = readProvider(config);
    await assertConfiguredChain(provider, config);
    await validateV2WethPool(provider, config);
    const owner = ownerAddressFromEnvOrKey(config);
    const artifact = await lockerArtifact(config);
    const iface = new ethers.Interface(artifact.abi);

    const [localRecords, chainRecords] = await Promise.all([
      listLockerRecordsForNetwork(owner, config.id),
      scanOwnerLocks(provider, owner, iface, config).catch(() => []),
    ]);
    const byKey = new Map<string, LockerRecord>();
    for (const record of chainRecords) byKey.set(recordKey(record), record);
    for (const record of localRecords) {
      const key = recordKey(record);
      const existing = byKey.get(key);
      byKey.set(key, existing ? { ...existing, ...record } : record);
    }

    const lockerRecords = Array.from(byKey.values());
    const lockers = (
      await Promise.all(
        lockerRecords.map((record) => enrichRecord(provider, artifact, record, config).catch(() => null))
      )
    )
      .filter((locker) => locker !== null)
      .sort((a, b) => Number(b?.createdAt ? Date.parse(b.createdAt) : 0) - Number(a?.createdAt ? Date.parse(a.createdAt) : 0));
    const history = await lockerHistory(provider, iface, lockerRecords, lockers, config).catch(() => []);

    return NextResponse.json({ ok: true, owner, lockers, history });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Locker lookup failed.";
    return NextResponse.json({ ok: false, error: message }, { status: 400 });
  }
}
