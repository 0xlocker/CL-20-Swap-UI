// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IERC20 {
    function approve(address spender, uint256 value) external returns (bool);
    function transfer(address to, uint256 value) external returns (bool);
    function transferFrom(address from, address to, uint256 value) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}

interface IUniswapV2Factory {
    function getPair(address tokenA, address tokenB) external view returns (address pair);
}

interface IUniswapV2Pair {
    function factory() external view returns (address);
    function token0() external view returns (address);
    function token1() external view returns (address);
}

interface IUniswapV2Router02 {
    function factory() external view returns (address);
    function WETH() external pure returns (address);
    function swapExactETHForTokens(
        uint256 amountOutMin,
        address[] calldata path,
        address to,
        uint256 deadline
    ) external payable returns (uint256[] memory amounts);
    function swapExactTokensForTokens(
        uint256 amountIn,
        uint256 amountOutMin,
        address[] calldata path,
        address to,
        uint256 deadline
    ) external returns (uint256[] memory amounts);
}

interface IUniswapV3Pool {
    function token0() external view returns (address);
    function token1() external view returns (address);
    function slot0()
        external
        view
        returns (
            uint160 sqrtPriceX96,
            int24 tick,
            uint16 observationIndex,
            uint16 observationCardinality,
            uint16 observationCardinalityNext,
            uint8 feeProtocol,
            bool unlocked
        );
}

library SafeTransfer {
    error TransferFailed();
    error TransferFromFailed();

    function safeTransfer(address token, address to, uint256 amount) internal {
        (bool success, bytes memory data) =
            token.call(abi.encodeWithSelector(IERC20.transfer.selector, to, amount));
        if (!success || (data.length != 0 && !abi.decode(data, (bool)))) {
            revert TransferFailed();
        }
    }

    function safeTransferFrom(address token, address from, address to, uint256 amount) internal {
        (bool success, bytes memory data) =
            token.call(abi.encodeWithSelector(IERC20.transferFrom.selector, from, to, amount));
        if (!success || (data.length != 0 && !abi.decode(data, (bool)))) {
            revert TransferFromFailed();
        }
    }
}

abstract contract ReentrancyGuard {
    error Reentrancy();

    uint256 private constant NOT_ENTERED = 1;
    uint256 private constant ENTERED = 2;
    uint256 private status = NOT_ENTERED;

    modifier nonReentrant() {
        if (status == ENTERED) {
            revert Reentrancy();
        }
        status = ENTERED;
        _;
        status = NOT_ENTERED;
    }
}

library FullMath {
    function mulDiv(uint256 a, uint256 b, uint256 denominator) internal pure returns (uint256 result) {
        unchecked {
            uint256 prod0;
            uint256 prod1;
            assembly {
                let mm := mulmod(a, b, not(0))
                prod0 := mul(a, b)
                prod1 := sub(sub(mm, prod0), lt(mm, prod0))
            }

            if (prod1 == 0) {
                return prod0 / denominator;
            }

            require(denominator > prod1, "mulDiv overflow");

            uint256 remainder;
            assembly {
                remainder := mulmod(a, b, denominator)
                prod1 := sub(prod1, gt(remainder, prod0))
                prod0 := sub(prod0, remainder)
            }

            uint256 twos = denominator & (~denominator + 1);
            assembly {
                denominator := div(denominator, twos)
                prod0 := div(prod0, twos)
                twos := add(div(sub(0, twos), twos), 1)
            }
            prod0 |= prod1 * twos;

            uint256 inverse = (3 * denominator) ^ 2;
            inverse *= 2 - denominator * inverse;
            inverse *= 2 - denominator * inverse;
            inverse *= 2 - denominator * inverse;
            inverse *= 2 - denominator * inverse;
            inverse *= 2 - denominator * inverse;
            inverse *= 2 - denominator * inverse;

            result = prod0 * inverse;
        }
    }

    function mulDivRoundingUp(uint256 a, uint256 b, uint256 denominator) internal pure returns (uint256 result) {
        result = mulDiv(a, b, denominator);
        if (mulmod(a, b, denominator) > 0) {
            result++;
        }
    }
}

/// @title MinimalConvictionLocker
/// @notice Minimal one-owner Uniswap V2 ETH-buy-and-lock vault with real swap-based price checks.
/// @dev ETH buy, baseline price check, and first lock can all happen inside the deployment transaction.
contract MinimalConvictionLocker is ReentrancyGuard {
    using SafeTransfer for address;

    uint16 public constant MULTIPLE_SCALE = 100;
    uint16 public constant ONE_X = 100;
    uint16 public constant BPS_SCALE = 10_000;
    uint8 public constant UNLOCK_BASIS_QUOTE_TOKEN = 0;
    uint8 public constant UNLOCK_BASIS_USDT = 1;
    uint256 private constant Q96 = 2 ** 96;
    uint256 private constant Q192 = 2 ** 192;

    enum UnlockBasis {
        QUOTE_TOKEN,
        USDT
    }

    struct Lock {
        address lockedToken;
        address quoteToken;
        address pair;
        uint256 lockedAmount;
        uint256 probeAmount;
        uint256 baselineQuoteAmount;
        uint256 lastQuoteAmount;
        uint256 baselineUnlockValue;
        uint256 lastUnlockValue;
        uint64 unlockTime;
        uint64 lastVerifiedAt;
        uint16 targetMultipleX100;
        UnlockBasis unlockBasis;
        bool priceUnlocked;
        bool withdrawn;
    }

    struct EthBuyLockConfig {
        address lockedToken;
        address quoteToken;
        address pair;
        address[] buyPath;
        uint64 unlockTime;
        uint16 targetMultipleX100;
        uint16 lockBps;
        uint8 unlockBasis;
        uint256 probeAmount;
        uint256 minBuyOut;
        uint256 minProbeQuoteOut;
        uint256 deadline;
    }

    error ZeroAddress();
    error ZeroAmount();
    error ZeroEth();
    error InvalidUnlockTime();
    error InvalidTargetMultiple(uint16 targetMultipleX100);
    error InvalidUnlockBasis(uint8 unlockBasis);
    error UnsupportedUnlockBasis(address quoteToken, address wethUsdtV3Pool);
    error InvalidPair(address lockedToken, address quoteToken, address pair);
    error InvalidRouter(address router);
    error InvalidPath();
    error InvalidLockBps(uint16 lockBps);
    error OutputTooSmall(uint256 outputAmount, uint256 probeAmount, uint16 lockBps);
    error ZeroBaselineQuoteAmount();
    error ZeroBaselineUnlockValue();
    error LockNotFound(uint256 lockId);
    error NotOwner(address caller);
    error AlreadyWithdrawn(uint256 lockId);
    error WithdrawalStillLocked(uint256 lockId);
    error UnsupportedTokenBehavior(address token);
    error ApproveFailed(address token, address spender, uint256 amount);
    error BalanceReadFailed(address token);
    error UnexpectedProbeResult(uint256 expected, uint256 actual);
    error SweepExceedsUnlockedBalance(address token, uint256 requested, uint256 available);
    error EthTransferFailed();

    event LockCreated(
        uint256 indexed lockId,
        address indexed owner,
        address indexed lockedToken,
        address quoteToken,
        address pair,
        uint256 lockedAmount,
        uint256 probeAmount,
        uint256 baselineQuoteAmount,
        uint8 unlockBasis,
        uint256 baselineUnlockValue,
        uint256 targetUnlockValue,
        uint64 unlockTime,
        uint16 targetMultipleX100
    );
    event EthBoughtAndLocked(
        uint256 indexed lockId,
        address indexed lockedToken,
        address indexed quoteToken,
        uint256 ethSpent,
        uint256 outputAmount,
        uint256 lockedAmount,
        uint16 lockBps,
        uint256 baselineQuoteAmount
    );
    event LockVerified(
        uint256 indexed lockId,
        uint256 currentQuoteAmount,
        uint8 unlockBasis,
        uint256 currentUnlockValue,
        uint256 targetUnlockValue,
        bool unlocked
    );
    event Withdrawn(uint256 indexed lockId, address indexed owner, uint256 amount);
    event TokenSwept(address indexed token, uint256 amount);
    event EthSwept(uint256 amount);

    address public immutable owner;
    address public immutable router;
    address public immutable pairFactory;
    address public immutable weth;
    address public immutable wethUsdtV3Pool;
    uint256 public nextLockId;

    mapping(uint256 => Lock) public locks;
    mapping(address => uint256) public totalLockedByToken;

    modifier onlyOwner() {
        if (msg.sender != owner) {
            revert NotOwner(msg.sender);
        }
        _;
    }

    constructor(address owner_, address router_, address wethUsdtV3Pool_, EthBuyLockConfig memory initialConfig)
        payable
    {
        if (owner_ == address(0) || router_ == address(0)) {
            revert ZeroAddress();
        }

        address factory_ = IUniswapV2Router02(router_).factory();
        address weth_ = IUniswapV2Router02(router_).WETH();
        if (factory_ == address(0) || weth_ == address(0)) {
            revert InvalidRouter(router_);
        }

        owner = owner_;
        router = router_;
        pairFactory = factory_;
        weth = weth_;
        wethUsdtV3Pool = wethUsdtV3Pool_;

        if (msg.value > 0) {
            _buyExactEthAndLock(initialConfig, msg.value);
        }
    }

    receive() external payable {}

    function buyExactEthAndLock(EthBuyLockConfig calldata config)
        external
        payable
        onlyOwner
        nonReentrant
        returns (uint256 lockId, uint256 outputAmount, uint256 lockedAmount, uint256 baselineQuoteAmount)
    {
        return _buyExactEthAndLock(config, msg.value);
    }

    function verify(uint256 lockId, uint256 minQuoteOut, uint256 deadline)
        external
        onlyOwner
        nonReentrant
        returns (bool unlockedNow, uint256 currentQuoteAmount)
    {
        Lock storage userLock = _getLock(lockId);
        if (userLock.withdrawn) {
            revert AlreadyWithdrawn(lockId);
        }
        if (userLock.priceUnlocked) {
            return (true, userLock.lastQuoteAmount);
        }

        currentQuoteAmount = _executeOwnerFundedSellProbe(userLock, minQuoteOut, deadline);
        uint256 currentUnlockValue =
            _unlockValueForBasis(userLock.quoteToken, currentQuoteAmount, userLock.unlockBasis);
        userLock.lastQuoteAmount = currentQuoteAmount;
        userLock.lastUnlockValue = currentUnlockValue;
        userLock.lastVerifiedAt = uint64(block.timestamp);

        unlockedNow = _meetsThreshold(userLock, currentUnlockValue);
        if (unlockedNow) {
            userLock.priceUnlocked = true;
        }

        _emitVerified(lockId, userLock, currentQuoteAmount, currentUnlockValue, unlockedNow);
    }

    function verifyAndWithdraw(uint256 lockId, uint256 minQuoteOut, uint256 deadline)
        external
        onlyOwner
        nonReentrant
        returns (bool withdrew, uint256 currentQuoteAmount)
    {
        Lock storage userLock = _getLock(lockId);
        if (userLock.withdrawn) {
            revert AlreadyWithdrawn(lockId);
        }

        if (!userLock.priceUnlocked) {
            currentQuoteAmount = _executeOwnerFundedSellProbe(userLock, minQuoteOut, deadline);
            uint256 currentUnlockValue =
                _unlockValueForBasis(userLock.quoteToken, currentQuoteAmount, userLock.unlockBasis);
            userLock.lastQuoteAmount = currentQuoteAmount;
            userLock.lastUnlockValue = currentUnlockValue;
            userLock.lastVerifiedAt = uint64(block.timestamp);
            if (_meetsThreshold(userLock, currentUnlockValue)) {
                userLock.priceUnlocked = true;
            }
            _emitVerified(lockId, userLock, currentQuoteAmount, currentUnlockValue, userLock.priceUnlocked);
        } else {
            currentQuoteAmount = userLock.lastQuoteAmount;
        }

        if (!userLock.priceUnlocked) {
            return (false, currentQuoteAmount);
        }

        _withdraw(lockId, userLock);
        return (true, currentQuoteAmount);
    }

    function withdraw(uint256 lockId) external onlyOwner nonReentrant {
        Lock storage userLock = _getLock(lockId);
        _withdraw(lockId, userLock);
    }

    function canWithdraw(uint256 lockId) external view returns (bool) {
        Lock storage userLock = _getLock(lockId);
        return !userLock.withdrawn && (userLock.priceUnlocked || block.timestamp >= userLock.unlockTime);
    }

    function targetQuoteAmount(uint256 lockId) external view returns (uint256) {
        Lock storage userLock = _getLock(lockId);
        return _targetAmount(userLock.baselineQuoteAmount, userLock.targetMultipleX100);
    }

    function targetUnlockValueAmount(uint256 lockId) external view returns (uint256) {
        return _targetUnlockValue(_getLock(lockId));
    }

    function usdtReferenceForQuoteAmount(address quoteToken, uint256 quoteAmount) public view returns (uint256) {
        if (wethUsdtV3Pool == address(0) || quoteAmount == 0) {
            return 0;
        }

        IUniswapV3Pool pool = IUniswapV3Pool(wethUsdtV3Pool);
        address token0 = pool.token0();
        address token1 = pool.token1();
        if (token0 != weth && token1 != weth) {
            return 0;
        }
        address usdt = token0 == weth ? token1 : token0;
        if (quoteToken == usdt) {
            return quoteAmount;
        }
        if (quoteToken != weth) {
            return 0;
        }

        (uint160 sqrtPriceX96,,,,,,) = pool.slot0();
        if (token0 == weth) {
            return _quoteToken0ToToken1(quoteAmount, sqrtPriceX96);
        }
        return _quoteToken1ToToken0(quoteAmount, sqrtPriceX96);
    }

    function unlockedTokenBalance(address token) public view returns (uint256) {
        uint256 balance = _balanceOf(token, address(this));
        uint256 locked = totalLockedByToken[token];
        if (balance <= locked) {
            return 0;
        }
        return balance - locked;
    }

    function sweepToken(address token, uint256 amount) external onlyOwner nonReentrant {
        if (token == address(0)) {
            revert ZeroAddress();
        }
        uint256 available = unlockedTokenBalance(token);
        if (amount > available) {
            revert SweepExceedsUnlockedBalance(token, amount, available);
        }
        _transferExact(token, owner, amount);
        emit TokenSwept(token, amount);
    }

    function sweepETH(uint256 amount) external onlyOwner nonReentrant {
        (bool success,) = owner.call{value: amount}("");
        if (!success) {
            revert EthTransferFailed();
        }
        emit EthSwept(amount);
    }

    function _buyExactEthAndLock(EthBuyLockConfig memory config, uint256 ethAmount)
        internal
        returns (uint256 lockId, uint256 outputAmount, uint256 lockedAmount, uint256 baselineQuoteAmount)
    {
        if (ethAmount == 0) {
            revert ZeroEth();
        }
        _validateSwapPath(config.buyPath, weth, config.lockedToken);

        outputAmount = _swapExactEthForTokens(config.buyPath, config.minBuyOut, config.deadline, ethAmount);
        (lockId, lockedAmount, baselineQuoteAmount) = _createSellProbeLockFromBalance(config, outputAmount);

        emit EthBoughtAndLocked(
            lockId,
            config.lockedToken,
            config.quoteToken,
            ethAmount,
            outputAmount,
            lockedAmount,
            config.lockBps,
            baselineQuoteAmount
        );
    }

    function _createSellProbeLockFromBalance(EthBuyLockConfig memory config, uint256 outputAmount)
        internal
        returns (uint256 lockId, uint256 lockedAmount, uint256 baselineQuoteAmount)
    {
        _validateLockInput(
            config.lockedToken,
            config.quoteToken,
            config.pair,
            1,
            config.unlockTime,
            config.targetMultipleX100,
            config.unlockBasis,
            config.probeAmount
        );
        _validateLockBps(config.lockBps);

        uint256 lockAllocation = outputAmount * config.lockBps / BPS_SCALE;
        if (lockAllocation <= config.probeAmount) {
            revert OutputTooSmall(outputAmount, config.probeAmount, config.lockBps);
        }

        uint256 refund = outputAmount - lockAllocation;
        if (refund > 0) {
            _transferExact(config.lockedToken, owner, refund);
        }

        lockedAmount = lockAllocation - config.probeAmount;
        uint256 trackedBefore = totalLockedByToken[config.lockedToken];
        lockId = nextLockId++;

        Lock storage userLock = locks[lockId];
        userLock.lockedToken = config.lockedToken;
        userLock.quoteToken = config.quoteToken;
        userLock.pair = config.pair;
        userLock.lockedAmount = lockedAmount;
        userLock.probeAmount = config.probeAmount;
        userLock.unlockTime = config.unlockTime;
        userLock.targetMultipleX100 = config.targetMultipleX100;
        userLock.unlockBasis = UnlockBasis(config.unlockBasis);

        baselineQuoteAmount = _executeContractFundedSellProbe(userLock, config.minProbeQuoteOut, config.deadline);
        if (_balanceOf(config.lockedToken, address(this)) < trackedBefore + lockedAmount) {
            revert UnsupportedTokenBehavior(config.lockedToken);
        }

        _finalizeBaseline(lockId, userLock, baselineQuoteAmount);
    }

    function _validateLockInput(
        address lockedToken,
        address quoteToken,
        address pair,
        uint256 lockedAmount,
        uint64 unlockTime,
        uint16 targetMultipleX100,
        uint8 unlockBasis,
        uint256 probeAmount
    ) internal view {
        if (lockedToken == address(0) || quoteToken == address(0) || pair == address(0)) {
            revert ZeroAddress();
        }
        if (lockedToken == quoteToken) {
            revert InvalidPair(lockedToken, quoteToken, pair);
        }
        if (lockedAmount == 0 || probeAmount == 0) {
            revert ZeroAmount();
        }
        if (unlockTime <= block.timestamp) {
            revert InvalidUnlockTime();
        }
        if (targetMultipleX100 <= ONE_X) {
            revert InvalidTargetMultiple(targetMultipleX100);
        }
        if (unlockBasis > UNLOCK_BASIS_USDT) {
            revert InvalidUnlockBasis(unlockBasis);
        }
        if (unlockBasis == UNLOCK_BASIS_USDT && !_supportsUnlockBasis(quoteToken, UnlockBasis.USDT)) {
            revert UnsupportedUnlockBasis(quoteToken, wethUsdtV3Pool);
        }

        address expectedPair = IUniswapV2Factory(pairFactory).getPair(lockedToken, quoteToken);
        if (expectedPair == address(0) || expectedPair != pair) {
            revert InvalidPair(lockedToken, quoteToken, pair);
        }
        if (IUniswapV2Pair(pair).factory() != pairFactory) {
            revert InvalidPair(lockedToken, quoteToken, pair);
        }
        address token0 = IUniswapV2Pair(pair).token0();
        address token1 = IUniswapV2Pair(pair).token1();
        if (!((token0 == lockedToken && token1 == quoteToken) || (token0 == quoteToken && token1 == lockedToken))) {
            revert InvalidPair(lockedToken, quoteToken, pair);
        }
    }

    function _validateLockBps(uint16 lockBps) internal pure {
        if (lockBps == 0 || lockBps > BPS_SCALE) {
            revert InvalidLockBps(lockBps);
        }
    }

    function _validateSwapPath(address[] memory path, address expectedInput, address expectedOutput) internal pure {
        if (
            path.length < 2 || expectedInput == address(0) || expectedOutput == address(0)
                || path[0] != expectedInput || path[path.length - 1] != expectedOutput
        ) {
            revert InvalidPath();
        }
        for (uint256 i = 0; i < path.length; i++) {
            if (path[i] == address(0)) {
                revert InvalidPath();
            }
        }
    }

    function _finalizeBaseline(uint256 lockId, Lock storage userLock, uint256 baselineQuoteAmount) internal {
        if (baselineQuoteAmount == 0) {
            revert ZeroBaselineQuoteAmount();
        }
        uint256 baselineUnlockValue =
            _unlockValueForBasis(userLock.quoteToken, baselineQuoteAmount, userLock.unlockBasis);
        if (baselineUnlockValue == 0) {
            revert ZeroBaselineUnlockValue();
        }

        totalLockedByToken[userLock.lockedToken] += userLock.lockedAmount;
        userLock.baselineQuoteAmount = baselineQuoteAmount;
        userLock.lastQuoteAmount = baselineQuoteAmount;
        userLock.baselineUnlockValue = baselineUnlockValue;
        userLock.lastUnlockValue = baselineUnlockValue;
        userLock.lastVerifiedAt = uint64(block.timestamp);

        emit LockCreated(
            lockId,
            owner,
            userLock.lockedToken,
            userLock.quoteToken,
            userLock.pair,
            userLock.lockedAmount,
            userLock.probeAmount,
            baselineQuoteAmount,
            uint8(userLock.unlockBasis),
            baselineUnlockValue,
            _targetUnlockValue(userLock),
            userLock.unlockTime,
            userLock.targetMultipleX100
        );
    }

    function _withdraw(uint256 lockId, Lock storage userLock) internal {
        if (userLock.withdrawn) {
            revert AlreadyWithdrawn(lockId);
        }
        if (!userLock.priceUnlocked && block.timestamp < userLock.unlockTime) {
            revert WithdrawalStillLocked(lockId);
        }

        userLock.withdrawn = true;
        totalLockedByToken[userLock.lockedToken] -= userLock.lockedAmount;
        _transferExact(userLock.lockedToken, owner, userLock.lockedAmount);
        emit Withdrawn(lockId, owner, userLock.lockedAmount);
    }

    function _executeOwnerFundedSellProbe(Lock storage userLock, uint256 minQuoteOut, uint256 deadline)
        internal
        returns (uint256 quoteOut)
    {
        _pullExactToken(userLock.lockedToken, owner, userLock.probeAmount);
        quoteOut = _swapLockedForQuote(userLock, minQuoteOut, deadline);
        _transferExact(userLock.quoteToken, owner, quoteOut);
    }

    function _executeContractFundedSellProbe(Lock storage userLock, uint256 minQuoteOut, uint256 deadline)
        internal
        returns (uint256 quoteOut)
    {
        quoteOut = _swapLockedForQuote(userLock, minQuoteOut, deadline);
        _transferExact(userLock.quoteToken, owner, quoteOut);
    }

    function _swapExactEthForTokens(address[] memory path, uint256 amountOutMin, uint256 deadline, uint256 ethAmount)
        internal
        returns (uint256 outputAmount)
    {
        address outputToken = path[path.length - 1];
        uint256 beforeBalance = _balanceOf(outputToken, address(this));
        uint256[] memory amounts =
            IUniswapV2Router02(router).swapExactETHForTokens{value: ethAmount}(amountOutMin, path, address(this), deadline);
        uint256 afterBalance = _balanceOf(outputToken, address(this));

        outputAmount = afterBalance - beforeBalance;
        if (outputAmount != amounts[amounts.length - 1]) {
            revert UnsupportedTokenBehavior(outputToken);
        }
    }

    function _swapLockedForQuote(Lock storage userLock, uint256 minQuoteOut, uint256 deadline)
        internal
        returns (uint256 quoteOut)
    {
        address lockedToken = userLock.lockedToken;
        address quoteToken = userLock.quoteToken;

        uint256 lockedBefore = _balanceOf(lockedToken, address(this));
        uint256 quoteBefore = _balanceOf(quoteToken, address(this));

        _forceApprove(lockedToken, router, userLock.probeAmount);
        address[] memory path = new address[](2);
        path[0] = lockedToken;
        path[1] = quoteToken;

        IUniswapV2Router02(router).swapExactTokensForTokens(userLock.probeAmount, minQuoteOut, path, address(this), deadline);
        _forceApprove(lockedToken, router, 0);

        uint256 lockedAfterSwap = _balanceOf(lockedToken, address(this));
        uint256 quoteAfter = _balanceOf(quoteToken, address(this));
        if (lockedBefore - lockedAfterSwap != userLock.probeAmount) {
            revert UnexpectedProbeResult(userLock.probeAmount, lockedBefore - lockedAfterSwap);
        }

        quoteOut = quoteAfter - quoteBefore;
        if (quoteOut == 0) {
            revert ZeroBaselineQuoteAmount();
        }
    }

    function _emitVerified(
        uint256 lockId,
        Lock storage userLock,
        uint256 currentQuoteAmount,
        uint256 currentUnlockValue,
        bool unlocked
    ) internal {
        emit LockVerified(
            lockId,
            currentQuoteAmount,
            uint8(userLock.unlockBasis),
            currentUnlockValue,
            _targetUnlockValue(userLock),
            unlocked
        );
    }

    function _meetsThreshold(Lock storage userLock, uint256 currentUnlockValue) internal view returns (bool) {
        return currentUnlockValue >= _targetUnlockValue(userLock);
    }

    function _targetUnlockValue(Lock storage userLock) internal view returns (uint256) {
        return _targetAmount(userLock.baselineUnlockValue, userLock.targetMultipleX100);
    }

    function _targetAmount(uint256 baselineAmount, uint16 targetMultipleX100) internal pure returns (uint256) {
        return FullMath.mulDivRoundingUp(baselineAmount, targetMultipleX100, MULTIPLE_SCALE);
    }

    function _unlockValueForBasis(address quoteToken, uint256 quoteAmount, UnlockBasis basis)
        internal
        view
        returns (uint256)
    {
        if (basis == UnlockBasis.QUOTE_TOKEN) {
            return quoteAmount;
        }
        if (basis == UnlockBasis.USDT) {
            uint256 usdtValue = usdtReferenceForQuoteAmount(quoteToken, quoteAmount);
            if (usdtValue == 0) {
                revert UnsupportedUnlockBasis(quoteToken, wethUsdtV3Pool);
            }
            return usdtValue;
        }
        revert InvalidUnlockBasis(uint8(basis));
    }

    function _supportsUnlockBasis(address quoteToken, UnlockBasis basis) internal view returns (bool) {
        if (basis == UnlockBasis.QUOTE_TOKEN) {
            return true;
        }
        if (basis != UnlockBasis.USDT || wethUsdtV3Pool == address(0)) {
            return false;
        }

        IUniswapV3Pool pool = IUniswapV3Pool(wethUsdtV3Pool);
        address token0 = pool.token0();
        address token1 = pool.token1();
        if (token0 != weth && token1 != weth) {
            return false;
        }
        address usdt = token0 == weth ? token1 : token0;
        return quoteToken == weth || quoteToken == usdt;
    }

    function _quoteToken0ToToken1(uint256 amount, uint160 sqrtPriceX96) internal pure returns (uint256) {
        if (sqrtPriceX96 <= type(uint128).max) {
            uint256 ratioX192 = uint256(sqrtPriceX96) * uint256(sqrtPriceX96);
            return FullMath.mulDiv(amount, ratioX192, Q192);
        }
        return FullMath.mulDiv(FullMath.mulDiv(amount, uint256(sqrtPriceX96), Q96), uint256(sqrtPriceX96), Q96);
    }

    function _quoteToken1ToToken0(uint256 amount, uint160 sqrtPriceX96) internal pure returns (uint256) {
        if (sqrtPriceX96 <= type(uint128).max) {
            uint256 ratioX192 = uint256(sqrtPriceX96) * uint256(sqrtPriceX96);
            return FullMath.mulDiv(amount, Q192, ratioX192);
        }
        return FullMath.mulDiv(FullMath.mulDiv(amount, Q96, uint256(sqrtPriceX96)), Q96, uint256(sqrtPriceX96));
    }

    function _pullExactToken(address token, address from, uint256 amount) internal {
        uint256 beforeBalance = _balanceOf(token, address(this));
        token.safeTransferFrom(from, address(this), amount);
        uint256 afterBalance = _balanceOf(token, address(this));
        if (afterBalance - beforeBalance != amount) {
            revert UnsupportedTokenBehavior(token);
        }
    }

    function _transferExact(address token, address to, uint256 amount) internal {
        if (amount == 0) {
            return;
        }
        uint256 beforeRecipient = _balanceOf(token, to);
        token.safeTransfer(to, amount);
        uint256 afterRecipient = _balanceOf(token, to);
        if (afterRecipient - beforeRecipient != amount) {
            revert UnsupportedTokenBehavior(token);
        }
    }

    function _forceApprove(address token, address spender, uint256 amount) internal {
        if (_tryApprove(token, spender, amount)) {
            return;
        }
        if (!_tryApprove(token, spender, 0) || !_tryApprove(token, spender, amount)) {
            revert ApproveFailed(token, spender, amount);
        }
    }

    function _tryApprove(address token, address spender, uint256 amount) internal returns (bool) {
        (bool success, bytes memory data) = token.call(abi.encodeWithSelector(IERC20.approve.selector, spender, amount));
        return success && (data.length == 0 || abi.decode(data, (bool)));
    }

    function _balanceOf(address token, address account) internal view returns (uint256 balance) {
        (bool success, bytes memory data) = token.staticcall(abi.encodeWithSelector(IERC20.balanceOf.selector, account));
        if (!success || data.length < 32) {
            revert BalanceReadFailed(token);
        }
        balance = abi.decode(data, (uint256));
    }

    function _getLock(uint256 lockId) internal view returns (Lock storage userLock) {
        userLock = locks[lockId];
        if (userLock.lockedToken == address(0)) {
            revert LockNotFound(lockId);
        }
    }
}
