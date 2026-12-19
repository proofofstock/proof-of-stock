// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IPosGuard} from "../IPosGuard.sol";

// Uniswap v4 types, as the PoolManager passes them (Currency is an address; BeforeSwapDelta an int256).
struct PoolKey {
    address currency0;
    address currency1;
    uint24 fee;
    int24 tickSpacing;
    address hooks;
}

struct SwapParams {
    bool zeroForOne;
    int256 amountSpecified;
    uint160 sqrtPriceLimitX96;
}

struct ModifyLiquidityParams {
    int24 tickLower;
    int24 tickUpper;
    int256 liquidityDelta;
    bytes32 salt;
}

/// @title PosGuardHook (example)
/// @notice A Uniswap v4 hook for pools of one tokenized stock against a quote asset (USDC, WETH). It refuses what
///         ACQUIRES the stock when PosGuard says no: a swap that pays the stock out, and adding liquidity. It never
///         refuses a sale or removing liquidity, so a stolen key or an outage cannot freeze anyone's money.
///         GATE_EXITS = true also refuses sales: then LPs carry the price risk of a frozen exit, for as long as a
///         halt is renewed (each lease at most the guard's MAX_LEASE past its last write) and without limit while the
///         recorder is silent. Off by default.
///         The hook gates only pools that name it: anyone may open another pool of the same pair without it.
///         BEARER CLAIMS ARE NOT GATED. Removing liquidity is never refused, and an LP position is a transferable
///         claim on the stock (v4-periphery's position NFT), as is an ERC-6909 balance in the PoolManager (anyone may
///         mint one against stock they settle). During a halt a buyer can take such a claim over the counter and
///         redeem it for stock with no hook consulted. The hook keeps a halted stock from being bought through the
///         pool; it does not keep claims on stock already in the pool from changing hands, as GuardedVault does not
///         for its shares. Gating removals (not done here) would close the first and freeze every LP's exit.
///         EXITS STILL NEED THE ISSUER: the PoolManager holds and sends the stock, so an issuer rule that stops the
///         PoolManager (a B20 sender or executor policy) stops sales and removals too; PosGuard cannot lift that.
///         The hook sees the router, not who finally receives the stock (v4 settles to a recipient the hook never
///         sees), so it cannot apply the issuer's recipient rule (PosGuard.recipientAllowed); the issuer's own token
///         transfer still does.
/// @dev Deploy at an address whose low 14 bits are exactly FLAGS (CREATE2 salt mining), as v4 requires.
contract PosGuardHook {
    /// BEFORE_INITIALIZE (1 << 13) | BEFORE_ADD_LIQUIDITY (1 << 11) | BEFORE_SWAP (1 << 7). Not BEFORE_REMOVE_LIQUIDITY.
    uint160 public constant FLAGS = (1 << 13) | (1 << 11) | (1 << 7);
    uint160 internal constant ALL_HOOK_MASK = (1 << 14) - 1;

    IPosGuard public immutable GUARD;
    address public immutable POOL_MANAGER;
    address public immutable QUOTE_A;
    address public immutable QUOTE_B;
    bool public immutable GATE_EXITS;

    error NotPoolManager();
    error NoQuoteSide(address currency0, address currency1);
    error WrongHookAddress();

    constructor(IPosGuard guard, address poolManager, address quoteA, address quoteB, bool gateExits) {
        if (uint160(address(this)) & ALL_HOOK_MASK != FLAGS) revert WrongHookAddress();
        if (address(guard) == address(0) || poolManager == address(0) || quoteA == address(0) || quoteA == quoteB) {
            revert NoQuoteSide(quoteA, quoteB);
        }
        GUARD = guard;
        POOL_MANAGER = poolManager;
        QUOTE_A = quoteA;
        QUOTE_B = quoteB;
        GATE_EXITS = gateExits;
    }

    modifier onlyPoolManager() {
        if (msg.sender != POOL_MANAGER) revert NotPoolManager();
        _;
    }

    /// Native ETH (address 0) is never a quote side here: wrap it. QUOTE_B = 0 means one quote asset only.
    function _isQuote(address c) internal view returns (bool) {
        return c != address(0) && (c == QUOTE_A || c == QUOTE_B);
    }

    /// The stock side of a pool: exactly one side is a quote asset.
    function _stock(PoolKey calldata key) internal view returns (address) {
        bool q0 = _isQuote(key.currency0);
        bool q1 = _isQuote(key.currency1);
        if (q0 == q1) revert NoQuoteSide(key.currency0, key.currency1);
        address stock = q0 ? key.currency1 : key.currency0;
        if (stock == address(0)) revert NoQuoteSide(key.currency0, key.currency1); // native currency is never a stock
        return stock;
    }

    function beforeInitialize(address, PoolKey calldata key, uint160) external view onlyPoolManager returns (bytes4) {
        _stock(key); // a pool must pair one stock with one quote asset
        return this.beforeInitialize.selector;
    }

    /// v4 calls this only for liquidityDelta > 0 (Hooks.sol, v4.0.0 and main); the explicit check keeps a removal
    /// ungated even if a pool manager ever calls it for one.
    function beforeAddLiquidity(address, PoolKey calldata key, ModifyLiquidityParams calldata params, bytes calldata)
        external
        view
        onlyPoolManager
        returns (bytes4)
    {
        if (params.liquidityDelta <= 0) return this.beforeAddLiquidity.selector;
        GUARD.requireAcquirable(_stock(key));
        return this.beforeAddLiquidity.selector;
    }

    function beforeSwap(address, PoolKey calldata key, SwapParams calldata params, bytes calldata)
        external
        view
        onlyPoolManager
        returns (bytes4, int256, uint24)
    {
        address stock = _stock(key);
        address paidOut = params.zeroForOne ? key.currency1 : key.currency0;
        if (paidOut == stock || GATE_EXITS) GUARD.requireAcquirable(stock);
        return (this.beforeSwap.selector, 0, 0);
    }
}
