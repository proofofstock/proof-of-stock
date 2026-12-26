// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Fixture} from "./utils/Fixture.sol";
import {IPosGuard} from "../src/IPosGuard.sol";
import {PosGuardHook, PoolKey, SwapParams, ModifyLiquidityParams} from "../src/examples/PosGuardHook.sol";
import {GuardedVault} from "../src/examples/GuardedVault.sol";
import {MockERC20, MockPausableToken} from "./mocks/Mocks.sol";

/// The direction rule: acquiring is refused when the guard says no; disposing never is.
abstract contract BadStates is Fixture {
    /// Puts the stock in one not-ok state: 0 halted, 1 stale, 2 paused.
    function _spoil(address stock, uint256 kind) internal {
        if (kind == 0) {
            vm.prank(HALTER_A);
            guard.halt(_one(stock), 1, 1 hours);
        } else if (kind == 1) {
            vm.warp(block.timestamp + guard.MAX_STALENESS() + 1);
        } else {
            MockPausableToken(stock).setPaused(true);
        }
        assertFalse(_ok(stock), "spoiled");
    }
}

contract HookDirectionTest is BadStates {
    address internal constant POOL_MANAGER = address(0x9000);
    MockERC20 internal usdc;
    PosGuardHook internal hook;

    function setUp() public override {
        super.setUp();
        usdc = new MockERC20();
        hook = _deployHook(false);
    }

    function _deployHook(bool gateExits) internal returns (PosGuardHook h) {
        bytes memory init = abi.encodePacked(
            type(PosGuardHook).creationCode,
            abi.encode(guard, POOL_MANAGER, address(usdc), address(0), gateExits)
        );
        bytes32 codeHash = keccak256(init);
        uint160 mask = (1 << 14) - 1;
        uint160 flags = (1 << 13) | (1 << 11) | (1 << 7);
        for (uint256 s;; ++s) {
            address a = address(
                uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), bytes32(s), codeHash))))
            );
            if (uint160(a) & mask == flags) {
                h = new PosGuardHook{salt: bytes32(s)}(guard, POOL_MANAGER, address(usdc), address(0), gateExits);
                assertEq(address(h), a, "mined address");
                return h;
            }
        }
    }

    function _key(address stock) internal view returns (PoolKey memory k) {
        (address c0, address c1) = stock < address(usdc) ? (stock, address(usdc)) : (address(usdc), stock);
        k = PoolKey(c0, c1, 3000, 60, address(hook));
    }

    function _buy(PoolKey memory k, address stock) internal view returns (SwapParams memory) {
        // zeroForOne pays out currency1.
        return SwapParams(k.currency1 == stock, -1e18, 0);
    }

    function _sell(PoolKey memory k, address stock) internal view returns (SwapParams memory) {
        return SwapParams(k.currency0 == stock, -1e18, 0);
    }

    function test_hookAddressMustCarryItsFlags() public {
        vm.expectRevert(PosGuardHook.WrongHookAddress.selector);
        new PosGuardHook(guard, POOL_MANAGER, address(usdc), address(0), false);
    }

    function test_onlyPoolManager() public {
        PoolKey memory k = _key(address(rhToken));
        vm.expectRevert(PosGuardHook.NotPoolManager.selector);
        hook.beforeSwap(address(this), k, _buy(k, address(rhToken)), "");
    }

    function test_poolMustPairOneStockWithOneQuote() public {
        PoolKey memory k = PoolKey(address(rhToken), address(cbToken), 3000, 60, address(hook));
        vm.prank(POOL_MANAGER);
        vm.expectRevert(abi.encodeWithSelector(PosGuardHook.NoQuoteSide.selector, address(rhToken), address(cbToken)));
        hook.beforeInitialize(address(this), k, 1);
        k = _key(address(rhToken));
        vm.prank(POOL_MANAGER);
        assertEq(hook.beforeInitialize(address(this), k, 1), PosGuardHook.beforeInitialize.selector, "init ok");
    }

    function test_okStock_buyAndAddPass() public {
        PoolKey memory k = _key(address(rhToken));
        vm.startPrank(POOL_MANAGER);
        (bytes4 sel,,) = hook.beforeSwap(address(this), k, _buy(k, address(rhToken)), "");
        assertEq(sel, PosGuardHook.beforeSwap.selector, "buy passes");
        ModifyLiquidityParams memory p;
        assertEq(hook.beforeAddLiquidity(address(this), k, p, ""), PosGuardHook.beforeAddLiquidity.selector, "add");
        vm.stopPrank();
    }

    function test_badStock_buyAndAddRefused_sellPasses() public {
        for (uint256 kind; kind < 3; ++kind) {
            setUp();
            _spoil(address(rhToken), kind);
            PoolKey memory k = _key(address(rhToken));
            vm.startPrank(POOL_MANAGER);
            vm.expectPartialRevert(IPosGuard.NotAcquirable.selector);
            hook.beforeSwap(address(this), k, _buy(k, address(rhToken)), "");
            ModifyLiquidityParams memory p;
            p.liquidityDelta = 1e18; // adding: a removal (delta <= 0) is never gated
            vm.expectPartialRevert(IPosGuard.NotAcquirable.selector);
            hook.beforeAddLiquidity(address(this), k, p, "");
            (bytes4 sel,,) = hook.beforeSwap(address(this), k, _sell(k, address(rhToken)), "");
            assertEq(sel, PosGuardHook.beforeSwap.selector, "sell passes");
            vm.stopPrank();
        }
    }

    function test_impostorPool_buyRefused() public {
        PoolKey memory k = _key(address(copycat));
        uint256 notListed = guard.NOT_LISTED();
        vm.prank(POOL_MANAGER);
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.NotAcquirable.selector, address(copycat), notListed, 0, 0));
        hook.beforeSwap(address(this), k, _buy(k, address(copycat)), "");
    }

    function test_gateExitsIsAnOptIn() public {
        hook = _deployHook(true);
        _spoil(address(rhToken), 0);
        PoolKey memory k = _key(address(rhToken));
        vm.prank(POOL_MANAGER);
        vm.expectPartialRevert(IPosGuard.NotAcquirable.selector);
        hook.beforeSwap(address(this), k, _sell(k, address(rhToken)), "");
    }

    function test_hookHasNoRemoveLiquidityGate() public view {
        // BEFORE_REMOVE_LIQUIDITY (1 << 9) is not among the hook's flags: v4 never calls it on removal.
        assertEq(uint256(hook.FLAGS() & (1 << 9)), 0, "no remove gate");
        assertEq(uint256(uint160(address(hook)) & (1 << 9)), 0, "address bit");
    }
}

contract VaultDirectionTest is BadStates {
    GuardedVault internal vault;
    MockERC20 internal stock;
    address internal constant ALICE = address(0xA11CE);

    function setUp() public override {
        super.setUp();
        stock = new MockERC20();
        dshares.set(address(stock), true); // listed through the Dinari path; MockERC20 answers paused()
        guard.anchorDinari(address(stock));
        _mature();
        vault = new GuardedVault(guard, address(stock), "Guarded", "gSTK");
        stock.mint(ALICE, 100e18);
        vm.prank(ALICE);
        stock.approve(address(vault), type(uint256).max);
        vm.prank(ALICE);
        vault.deposit(10e18, ALICE);
    }

    function test_okStock_depositAndMintPass() public {
        assertEq(vault.maxDeposit(ALICE), type(uint256).max, "max deposit");
        vm.prank(ALICE);
        uint256 a = vault.mint(1e18, ALICE);
        assertTrue(a > 0, "minted");
    }

    function test_badStock_moneyInRefused_moneyOutWorks() public {
        for (uint256 kind; kind < 3; ++kind) {
            setUp();
            if (kind == 2) stock.setPaused(true);
            else _spoil(address(stock), kind);
            assertFalse(_ok(address(stock)), "not ok");
            assertEq(vault.maxDeposit(ALICE), 0, "maxDeposit 0");
            assertEq(vault.maxMint(ALICE), 0, "maxMint 0");
            assertTrue(vault.previewDeposit(1e18) > 0, "previews still quote");
            assertTrue(vault.previewMint(1e18) > 0, "previews still quote");
            vm.prank(ALICE);
            vm.expectPartialRevert(IPosGuard.NotAcquirable.selector);
            vault.deposit(1e18, ALICE);
            vm.prank(ALICE);
            vm.expectPartialRevert(IPosGuard.NotAcquirable.selector);
            vault.mint(1e18, ALICE);

            uint256 before = stock.balanceOf(ALICE);
            vm.prank(ALICE);
            vault.withdraw(2e18, ALICE, ALICE);
            uint256 shares = vault.balanceOf(ALICE);
            vm.prank(ALICE);
            vault.redeem(shares, ALICE, ALICE);
            assertEq(vault.balanceOf(ALICE), 0, "all redeemed");
            assertTrue(stock.balanceOf(ALICE) > before + 9e18, "money out");
        }
    }
}
