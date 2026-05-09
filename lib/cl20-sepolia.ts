import { constants } from "node:fs";
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { config as loadDotenv } from "dotenv";
import { ethers } from "ethers";

export type Cl20NetworkId = "sepolia" | "mainnet";
export type UnlockBasis = "weth" | "usd";

type Cl20NetworkConfig = {
  id: Cl20NetworkId;
  label: string;
  envPrefix: "SEPOLIA" | "MAINNET";
  chainId: bigint;
  rpcUrl: string;
  privateRpcUrl?: string;
  explorerTxBase: string;
  explorerAddressBase: string;
  geckoNetwork: string;
  lockedToken: string;
  quoteToken: string;
  pair: string;
  router: string;
  wethUsdtV3Pool: string;
  usdToken: string;
  artifactPath: string;
  probeAmount: string;
  lockBps: number;
};

const ZERO_ADDRESS = ethers.ZeroAddress;
const MAINNET_USDT = "0xdAC17F958D2ee523a2206206994597C13D831ec7";

export const CL20_NETWORKS: Record<Cl20NetworkId, Cl20NetworkConfig> = {
  sepolia: {
    id: "sepolia",
    label: "Sepolia",
    envPrefix: "SEPOLIA",
    chainId: 11155111n,
    rpcUrl: "https://ethereum-sepolia-rpc.publicnode.com",
    privateRpcUrl: "https://rpc-sepolia.flashbots.net/",
    explorerTxBase: "https://sepolia.etherscan.io/tx/",
    explorerAddressBase: "https://sepolia.etherscan.io/address/",
    geckoNetwork: "sepolia-testnet",
    lockedToken: "0x368a8b834464D1B28bdeB4d2437D016de4F5EA67",
    quoteToken: "0x7b79995e5f793A07Bc00c21412e50Ecae098E7f9",
    pair: "0xD7850331ad7090C7c9bD2883e9b42945C13Dfa4f",
    router: "0xC532a74256D3Db42D0Bf7a0400fEFDbad7694008",
    wethUsdtV3Pool: ZERO_ADDRESS,
    usdToken: ZERO_ADDRESS,
    artifactPath: "artifacts/contracts/MinimalConvictionLocker.sol/MinimalConvictionLocker.json",
    probeAmount: "1",
    lockBps: 10_000,
  },
  mainnet: {
    id: "mainnet",
    label: "Mainnet",
    envPrefix: "MAINNET",
    chainId: 1n,
    rpcUrl: "https://ethereum-rpc.publicnode.com",
    privateRpcUrl: "https://rpc.flashbots.net/fast",
    explorerTxBase: "https://etherscan.io/tx/",
    explorerAddressBase: "https://etherscan.io/address/",
    geckoNetwork: "eth",
    lockedToken: "0x3483FE3baC9Ca981f53E92f05603E1B32cd1b3cC",
    quoteToken: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
    pair: "0x7C3ef649FbfDb54c9bB31Dbc1229DC772C000EC8",
    router: "0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D",
    wethUsdtV3Pool: "0x11b815efB8f581194ae79006d24E0d814B7697F6",
    usdToken: MAINNET_USDT,
    artifactPath: "artifacts/contracts/MinimalConvictionLocker.sol/MinimalConvictionLocker.json",
    probeAmount: "1",
    lockBps: 10_000,
  },
};

export const CL20 = CL20_NETWORKS.sepolia;

export const ERC20_ABI = [
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
  "function balanceOf(address account) view returns (uint256)",
  "function allowance(address owner,address spender) view returns (uint256)",
  "function approve(address spender,uint256 value) returns (bool)",
];

export const ROUTER_ABI = [
  "function factory() view returns (address)",
  "function WETH() view returns (address)",
  "function getAmountsOut(uint256 amountIn,address[] calldata path) view returns (uint256[] memory amounts)",
];

const FACTORY_ABI = [
  "function getPair(address tokenA,address tokenB) view returns (address)",
];

const PAIR_ABI = [
  "function factory() view returns (address)",
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function getReserves() view returns (uint112 reserve0,uint112 reserve1,uint32 blockTimestampLast)",
];

const V3_POOL_ABI = [
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function slot0() view returns (uint160 sqrtPriceX96,int24 tick,uint16 observationIndex,uint16 observationCardinality,uint16 observationCardinalityNext,uint8 feeProtocol,bool unlocked)",
];

type ContractArtifact = {
  abi: ethers.InterfaceAbi;
  bytecode: string;
  deployedBytecode?: string;
  immutableReferences?: Record<string, { start: number; length: number }[]>;
};

type PoolState = {
  token0: string;
  token1: string;
  reserve0: bigint;
  reserve1: bigint;
  lockedReserve: bigint;
  quoteReserve: bigint;
};

let envLoaded = false;

export function loadServerEnv() {
  if (envLoaded) return;
  loadDotenv({ path: path.resolve(/* turbopackIgnore: true */ process.cwd(), ".env.local"), quiet: true });
  loadDotenv({ path: path.resolve(/* turbopackIgnore: true */ process.cwd(), ".env"), quiet: true });
  envLoaded = true;
}

export function networkConfig(value: unknown): Cl20NetworkConfig {
  const id = String(value || "sepolia").toLowerCase();
  if (id === "mainnet") return CL20_NETWORKS.mainnet;
  return CL20_NETWORKS.sepolia;
}

export function networkIdFromUrl(request: Request) {
  return networkConfig(new URL(request.url).searchParams.get("network")).id;
}

export function unlockBasisFromValue(value: unknown, config: Cl20NetworkConfig): UnlockBasis {
  const basis = String(value || "weth").toLowerCase();
  if (basis === "usd" && config.wethUsdtV3Pool !== ZERO_ADDRESS) return "usd";
  return "weth";
}

export function readProvider(config: Cl20NetworkConfig = CL20_NETWORKS.sepolia) {
  loadServerEnv();
  const rpc =
    process.env[`${config.envPrefix}_RPC_URL`] ||
    (config.id === "mainnet" ? process.env.ETHEREUM_RPC_URL : undefined) ||
    process.env.RPC_URL ||
    config.rpcUrl;
  return new ethers.JsonRpcProvider(rpc);
}

export function writeProvider(config: Cl20NetworkConfig = CL20_NETWORKS.sepolia) {
  loadServerEnv();
  const rpc =
    process.env[`${config.envPrefix}_PRIVATE_RPC_URL`] ||
    process.env.PRIVATE_RPC_URL ||
    config.privateRpcUrl ||
    process.env[`${config.envPrefix}_RPC_URL`] ||
    (config.id === "mainnet" ? process.env.ETHEREUM_RPC_URL : undefined) ||
    process.env.RPC_URL ||
    config.rpcUrl;
  return new ethers.JsonRpcProvider(rpc);
}

export function ownerPrivateKey(config: Cl20NetworkConfig = CL20_NETWORKS.sepolia) {
  loadServerEnv();
  return (
    process.env[`${config.envPrefix}_PRIVATE_KEY`] ||
    process.env.PRIVATE_KEY ||
    process.env.OWNER_PRIVATE_KEY ||
    ""
  );
}

function configuredOwnerAddress(config: Cl20NetworkConfig) {
  loadServerEnv();
  return (
    process.env[`${config.envPrefix}_OWNER_ADDRESS`] ||
    process.env.OWNER_ADDRESS ||
    ""
  );
}

export function ownerAddressFromEnvOrKey(config: Cl20NetworkConfig = CL20_NETWORKS.sepolia) {
  loadServerEnv();
  const configured = configuredOwnerAddress(config);
  if (configured) return ethers.getAddress(configured);

  const privateKey = ownerPrivateKey(config);
  if (!privateKey) {
    throw new Error(`Missing ${config.envPrefix}_OWNER_ADDRESS or ${config.envPrefix}_PRIVATE_KEY.`);
  }
  return new ethers.Wallet(privateKey).address;
}

export function ownerWallet(provider: ethers.Provider, config: Cl20NetworkConfig = CL20_NETWORKS.sepolia) {
  const privateKey = ownerPrivateKey(config);
  if (!privateKey) {
    throw new Error(`Missing ${config.envPrefix}_PRIVATE_KEY.`);
  }

  const wallet = new ethers.Wallet(privateKey, provider);
  const configured = configuredOwnerAddress(config);
  if (configured && ethers.getAddress(configured).toLowerCase() !== wallet.address.toLowerCase()) {
    throw new Error("Configured owner address does not match the wallet private key.");
  }

  return wallet;
}

export function assertTxExecutionAllowed(request: Request, config: Cl20NetworkConfig) {
  loadServerEnv();
  if (process.env.ALLOW_SERVER_TX !== "I_UNDERSTAND_LOCAL_SIGNING") {
    throw new Error("Server-side signing is disabled. Set ALLOW_SERVER_TX=I_UNDERSTAND_LOCAL_SIGNING in your local env.");
  }

  const host = request.headers.get("host") || "";
  const localHost =
    host.startsWith("localhost:") ||
    host.startsWith("127.0.0.1:") ||
    host.startsWith("[::1]:") ||
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "[::1]";
  if (!localHost && process.env.ALLOW_REMOTE_SERVER_TX !== "I_UNDERSTAND_REMOTE_SIGNING_RISK") {
    throw new Error("Transaction routes only run on localhost unless ALLOW_REMOTE_SERVER_TX is explicitly set.");
  }

  if (config.id === "mainnet" && process.env.ALLOW_MAINNET_TX !== "I_UNDERSTAND_MAINNET") {
    throw new Error("Mainnet transactions are disabled. Set ALLOW_MAINNET_TX=I_UNDERSTAND_MAINNET to enable.");
  }
}

export async function assertConfiguredChain(provider: ethers.Provider, config: Cl20NetworkConfig) {
  const network = await provider.getNetwork();
  if (network.chainId !== config.chainId) {
    throw new Error(`Expected ${config.label} chain ${config.chainId}, got ${network.chainId}.`);
  }
}

export async function assertSepolia(provider: ethers.Provider) {
  return assertConfiguredChain(provider, CL20_NETWORKS.sepolia);
}

export async function tokenMeta(address: string, provider: ethers.Provider) {
  const token = new ethers.Contract(address, ERC20_ABI, provider);
  const [symbol, decimals] = await Promise.all([
    token.symbol().catch(() => "UNKNOWN"),
    token.decimals(),
  ]);
  return { token, symbol: String(symbol), decimals: Number(decimals) };
}

export function routerContract(provider: ethers.Provider, config: Cl20NetworkConfig = CL20_NETWORKS.sepolia) {
  return new ethers.Contract(config.router, ROUTER_ABI, provider);
}

export async function lockerArtifact(config: Cl20NetworkConfig = CL20_NETWORKS.sepolia): Promise<ContractArtifact> {
  const artifactPath = lockerArtifactPath(config);
  try {
    const artifact = JSON.parse(await readFile(artifactPath, "utf8")) as ContractArtifact;
    if (!artifact.abi || !artifact.bytecode) throw new Error("Artifact is missing abi or bytecode.");
    return artifact;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Missing ${config.label} locker artifact. ${detail}`);
  }
}

export function lockerArtifactPath(config: Cl20NetworkConfig = CL20_NETWORKS.sepolia) {
  return path.resolve(/* turbopackIgnore: true */ process.cwd(), config.artifactPath);
}

export async function hasLockerArtifact(config: Cl20NetworkConfig = CL20_NETWORKS.sepolia) {
  try {
    await access(lockerArtifactPath(config), constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

export async function localSetupStatus(config: Cl20NetworkConfig = CL20_NETWORKS.sepolia) {
  loadServerEnv();
  const missing: string[] = [];
  const ownerAddress = configuredOwnerAddress(config);
  const ownerAddressConfigured =
    ownerAddress !== "" && ethers.isAddress(ownerAddress) && ethers.getAddress(ownerAddress) !== ZERO_ADDRESS;
  const privateKeyPresent = ownerPrivateKey(config) !== "";
  const artifactReady = await hasLockerArtifact(config);
  const localSigningAllowed = process.env.ALLOW_SERVER_TX === "I_UNDERSTAND_LOCAL_SIGNING";
  const mainnetAllowed = config.id !== "mainnet" || process.env.ALLOW_MAINNET_TX === "I_UNDERSTAND_MAINNET";

  if (!ownerAddressConfigured && !privateKeyPresent) {
    missing.push(`Set ${config.envPrefix}_OWNER_ADDRESS or ${config.envPrefix}_PRIVATE_KEY in .env.local.`);
  }
  if (!privateKeyPresent) {
    missing.push(`Set ${config.envPrefix}_PRIVATE_KEY before sending transactions.`);
  }
  if (!localSigningAllowed) {
    missing.push("Set ALLOW_SERVER_TX=I_UNDERSTAND_LOCAL_SIGNING in .env.local.");
  }
  if (!mainnetAllowed) {
    missing.push("Set ALLOW_MAINNET_TX=I_UNDERSTAND_MAINNET before sending mainnet transactions.");
  }
  if (!artifactReady) {
    missing.push("Compile the included contract: npm run compile.");
  }

  return {
    networkId: config.id,
    networkLabel: config.label,
    canQuote: ownerAddressConfigured || privateKeyPresent,
    canSendTransactions: privateKeyPresent && localSigningAllowed && mainnetAllowed && artifactReady,
    privateKeyPresent,
    ownerAddressConfigured,
    localSigningAllowed,
    mainnetAllowed,
    artifactReady,
    artifactPath: config.artifactPath,
    missing,
  };
}

function runtimeTemplate(bytecode: string, artifact: ContractArtifact) {
  let hex = bytecode.replace(/^0x/, "").toLowerCase();
  const references = Object.values(artifact.immutableReferences || {}).flat();
  for (const reference of references) {
    const start = reference.start * 2;
    const end = start + reference.length * 2;
    hex = `${hex.slice(0, start)}${"0".repeat(end - start)}${hex.slice(end)}`;
  }
  return hex;
}

export async function assertLockerRuntimeCode(
  provider: ethers.Provider,
  lockerAddress: string,
  artifact: ContractArtifact
) {
  if (!artifact.deployedBytecode) return;
  const code = await provider.getCode(lockerAddress);
  if (code === "0x") {
    throw new Error("Locker address has no contract code.");
  }
  if (runtimeTemplate(code, artifact) !== runtimeTemplate(artifact.deployedBytecode, artifact)) {
    throw new Error("Locker bytecode does not match the configured CL-20 contract.");
  }
}

export function parseSlippageBps(value: string | undefined, fallback: number) {
  const parsed = Number(value ?? fallback);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 10_000) return fallback;
  return parsed;
}

export function applySlippage(amount: bigint, slippageBps: number) {
  return (amount * BigInt(10_000 - slippageBps)) / 10_000n;
}

export function parseEthAmount(value: string) {
  if (!/^\d+(\.\d{1,18})?$/.test(value)) throw new Error("Enter a valid ETH amount.");
  const parsed = ethers.parseEther(value);
  if (parsed <= 0n) throw new Error("ETH amount must be greater than zero.");
  return parsed;
}

export function parseTargetMultipleX100(value: unknown) {
  const raw = String(value ?? "").trim();
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) {
    throw new Error("Target multiple must be like 2, 5, 10, or 2.50.");
  }
  const [whole, fraction = ""] = raw.split(".");
  const parsed = BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2));
  if (parsed <= 100n || parsed > 65_535n) {
    throw new Error("Target multiple must be greater than 1.00x and fit uint16 x100.");
  }
  return Number(parsed);
}

export function parseUnlockTime(value: unknown) {
  const raw = Number(value);
  if (!Number.isSafeInteger(raw) || raw <= 0) throw new Error("Unlock date is invalid.");
  const now = Math.floor(Date.now() / 1000);
  if (raw <= now) throw new Error("Unlock date must be in the future.");
  return BigInt(raw);
}

export function formatTokenAmount(value: bigint, decimals: number, maxFractionDigits = 6) {
  const formatted = ethers.formatUnits(value, decimals);
  const [whole, fraction = ""] = formatted.split(".");
  const trimmed = fraction.slice(0, maxFractionDigits).replace(/0+$/, "");
  return trimmed ? `${whole}.${trimmed}` : whole;
}

export function formatTinyTokenAmount(value: bigint, decimals: number, significantDigits = 3) {
  const formatted = ethers.formatUnits(value, decimals);
  const [whole, fraction = ""] = formatted.split(".");
  if (whole !== "0") {
    const trimmed = fraction.slice(0, significantDigits).replace(/0+$/, "");
    return trimmed ? `${whole}.${trimmed}` : whole;
  }
  const firstDigit = fraction.search(/[1-9]/);
  if (firstDigit === -1) return "0";
  return `${whole}.${fraction.slice(0, firstDigit + significantDigits)}`;
}

export async function validateV2WethPool(provider: ethers.Provider, config: Cl20NetworkConfig): Promise<PoolState> {
  const router = routerContract(provider, config);
  const [routerFactory, routerWeth] = await Promise.all([router.factory(), router.WETH()]);
  if (ethers.getAddress(String(routerWeth)).toLowerCase() !== config.quoteToken.toLowerCase()) {
    throw new Error(`${config.label} config must use the router WETH as quote token.`);
  }

  const factory = new ethers.Contract(routerFactory, FACTORY_ABI, provider);
  const expectedPair = await factory.getPair(config.lockedToken, config.quoteToken);
  if (ethers.getAddress(String(expectedPair)).toLowerCase() !== config.pair.toLowerCase()) {
    throw new Error(`${config.label} 2027/WETH pair does not match the router factory.`);
  }

  const pair = new ethers.Contract(config.pair, PAIR_ABI, provider);
  const [pairFactory, token0Raw, token1Raw, reserves] = await Promise.all([
    pair.factory(),
    pair.token0(),
    pair.token1(),
    pair.getReserves(),
  ]);
  const token0 = ethers.getAddress(String(token0Raw));
  const token1 = ethers.getAddress(String(token1Raw));
  const hasExpectedFactory = ethers.getAddress(String(pairFactory)).toLowerCase() === ethers.getAddress(String(routerFactory)).toLowerCase();
  const hasExpectedTokens =
    (token0.toLowerCase() === config.lockedToken.toLowerCase() && token1.toLowerCase() === config.quoteToken.toLowerCase()) ||
    (token1.toLowerCase() === config.lockedToken.toLowerCase() && token0.toLowerCase() === config.quoteToken.toLowerCase());
  if (!hasExpectedFactory || !hasExpectedTokens) {
    throw new Error(`${config.label} pair failed token/factory validation.`);
  }

  const reserve0 = BigInt(reserves.reserve0 ?? reserves[0]);
  const reserve1 = BigInt(reserves.reserve1 ?? reserves[1]);
  const lockedReserve = token0.toLowerCase() === config.lockedToken.toLowerCase() ? reserve0 : reserve1;
  const quoteReserve = token0.toLowerCase() === config.quoteToken.toLowerCase() ? reserve0 : reserve1;
  if (lockedReserve === 0n || quoteReserve === 0n) throw new Error(`${config.label} 2027/WETH pool has no reserves.`);

  return { token0, token1, reserve0, reserve1, lockedReserve, quoteReserve };
}

export async function quoteTokenToUsd(
  config: Cl20NetworkConfig,
  provider: ethers.Provider,
  quoteAmount: bigint
) {
  if (config.wethUsdtV3Pool === ZERO_ADDRESS || config.usdToken === ZERO_ADDRESS) return null;

  const pool = new ethers.Contract(config.wethUsdtV3Pool, V3_POOL_ABI, provider);
  const [token0Raw, token1Raw, slot0] = await Promise.all([pool.token0(), pool.token1(), pool.slot0()]);
  const token0 = ethers.getAddress(String(token0Raw));
  const token1 = ethers.getAddress(String(token1Raw));
  const quoteIs0 = token0.toLowerCase() === config.quoteToken.toLowerCase();
  const quoteIs1 = token1.toLowerCase() === config.quoteToken.toLowerCase();
  const usdIs0 = token0.toLowerCase() === config.usdToken.toLowerCase();
  const usdIs1 = token1.toLowerCase() === config.usdToken.toLowerCase();
  if (!(quoteIs0 || quoteIs1) || !(usdIs0 || usdIs1) || quoteIs0 === usdIs0) {
    throw new Error(`${config.label} WETH/USD V3 pool failed token validation.`);
  }

  const sqrtPriceX96 = BigInt(slot0.sqrtPriceX96 ?? slot0[0]);
  const ratioX192 = sqrtPriceX96 * sqrtPriceX96;
  const q192 = 1n << 192n;
  return quoteIs0 ? (quoteAmount * ratioX192) / q192 : (quoteAmount * q192) / ratioX192;
}

export async function cl20Quote(ethInText: string, networkId: Cl20NetworkId) {
  const config = networkConfig(networkId);
  const provider = readProvider(config);
  await assertConfiguredChain(provider, config);

  const owner = ownerAddressFromEnvOrKey(config);
  const router = routerContract(provider, config);
  const [lockedMeta, quoteMeta, pool] = await Promise.all([
    tokenMeta(config.lockedToken, provider),
    tokenMeta(config.quoteToken, provider),
    validateV2WethPool(provider, config),
  ]);

  const [ethBalance, tokenBalance, rateAmounts] = await Promise.all([
    provider.getBalance(owner),
    lockedMeta.token.balanceOf(owner),
    router.getAmountsOut(ethers.parseEther("1"), [config.quoteToken, config.lockedToken]),
  ]);

  let expectedTokenOut = 0n;
  const trimmedEthIn = ethInText.trim();
  if (trimmedEthIn && Number(trimmedEthIn) > 0) {
    const ethIn = parseEthAmount(trimmedEthIn);
    const amounts = await router.getAmountsOut(ethIn, [config.quoteToken, config.lockedToken]);
    expectedTokenOut = amounts[amounts.length - 1];
  }

  const oneEthOut = rateAmounts[rateAmounts.length - 1];
  const priceQuotePerToken = (pool.quoteReserve * 10n ** BigInt(lockedMeta.decimals)) / pool.lockedReserve;
  const usdMeta = config.usdToken === ZERO_ADDRESS ? null : await tokenMeta(config.usdToken, provider).catch(() => null);
  const priceUsdPerToken =
    usdMeta && config.wethUsdtV3Pool !== ZERO_ADDRESS
      ? await quoteTokenToUsd(config, provider, priceQuotePerToken).catch(() => null)
      : null;

  return {
    networkId: config.id,
    chainId: config.chainId.toString(),
    owner,
    tokenAddress: config.lockedToken,
    quoteTokenAddress: config.quoteToken,
    pairAddress: config.pair,
    routerAddress: config.router,
    usdBasisSupported: config.wethUsdtV3Pool !== ZERO_ADDRESS && config.usdToken !== ZERO_ADDRESS,
    ethBalance: ethers.formatEther(ethBalance),
    ethBalanceText: `${formatTokenAmount(ethBalance, 18, 5)} ETH`,
    tokenBalance: ethers.formatUnits(tokenBalance, lockedMeta.decimals),
    tokenBalanceText: `${formatTokenAmount(tokenBalance, lockedMeta.decimals, 4)} ${lockedMeta.symbol}`,
    expectedTokenOut: ethers.formatUnits(expectedTokenOut, lockedMeta.decimals),
    expectedTokenOutText: expectedTokenOut > 0n ? formatTokenAmount(expectedTokenOut, lockedMeta.decimals, 6) : "",
    rateText: `1 ETH = ${formatTokenAmount(oneEthOut, lockedMeta.decimals, 4)} ${lockedMeta.symbol}`,
    pairToken0: pool.token0,
    pairToken1: pool.token1,
    pairLockedReserve: ethers.formatUnits(pool.lockedReserve, lockedMeta.decimals),
    pairQuoteReserve: ethers.formatUnits(pool.quoteReserve, quoteMeta.decimals),
    pairLockedReserveText: `${formatTokenAmount(pool.lockedReserve, lockedMeta.decimals, 2)} ${lockedMeta.symbol}`,
    pairQuoteReserveText: `${formatTokenAmount(pool.quoteReserve, quoteMeta.decimals, 6)} ${quoteMeta.symbol}`,
    poolLiquidityText: `${formatTokenAmount(pool.quoteReserve, quoteMeta.decimals, 6)} ${quoteMeta.symbol} reserve`,
    tokenPriceQuote: ethers.formatUnits(priceQuotePerToken, quoteMeta.decimals),
    tokenPriceText: `${formatTinyTokenAmount(priceQuotePerToken, quoteMeta.decimals, 3)} ${quoteMeta.symbol} / ${lockedMeta.symbol}`,
    tokenPriceUsdText:
      priceUsdPerToken && usdMeta
        ? `${formatTinyTokenAmount(priceUsdPerToken, usdMeta.decimals, 3)} ${usdMeta.symbol} / ${lockedMeta.symbol}`
        : "",
    tokenSymbol: lockedMeta.symbol,
    tokenDecimals: lockedMeta.decimals,
  };
}

export async function sepoliaQuote(ethInText: string) {
  return cl20Quote(ethInText, "sepolia");
}
