// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Fixture} from "./utils/Fixture.sol";
import {VmLog} from "./utils/Base.sol";
import {PosGuard} from "../src/PosGuard.sol";
import {IPosGuard} from "../src/IPosGuard.sol";
import {PosGuardHook, PoolKey, ModifyLiquidityParams} from "../src/examples/PosGuardHook.sol";
import {GuardedVault} from "../src/examples/GuardedVault.sol";
import {MockERC20, MockRHBeacon} from "./mocks/Mocks.sol";

/// A beacon that answers implementation() and nothing else: a plain ERC-1967 beacon.
contract ImplOnlyBeacon {
    function implementation() external pure returns (address) {
        return address(0x1111);
    }
}

/// A B20 factory that derives addresses but has no isB20Initialized.
contract B20WithoutInitialized {
    function getB20Address(uint8, address, bytes32) external pure returns (address) {
        return address(0xB2);
    }
}

/// A B20 factory that answers isB20Initialized but derives the zero address.
contract B20DerivingZero {
    function isB20Initialized(address) external pure returns (bool) {
        return false;
    }

    function getB20Address(uint8, address, bytes32) external pure returns (address) {
        return address(0);
    }
}

/// A beacon that answers the pause but has no blocklist.
contract PauseOnlyBeacon is ImplOnlyBeacon {
    function paused() external pure returns (bool) {
        return false;
    }
}

/// A beacon that answers the blocklist but has no pause.
contract BlocklistOnlyBeacon is ImplOnlyBeacon {
    function isBlocked(address) external pure returns (bool) {
        return false;
    }
}

/// Deploys a vault from a fresh contract, so its address is known before it exists (CREATE, nonce 1).
contract VaultMaker {
    function make(IPosGuard g, address stock) external returns (GuardedVault) {
        return new GuardedVault(g, stock, "V", "v");
    }
}

/// Regressions for the full attack audit of 18.12 (review in the owner's report folder). Each test failed on the code
/// before its fix; the numbers are the audit's.
contract Audit1218Test is Fixture {
    address internal constant B20_PRECOMPILE = 0xB20f000000000000000000000000000000000000;

    function _pins() internal view returns (PosGuard.Pins memory) {
        return PosGuard.Pins({
            rhFactory: address(rhFactory),
            rhBeacon: address(rhBeacon),
            b20Factory: address(b20),
            b20PolicyRegistry: address(policies),
            cbFactory: cbFactory,
            dshareFactory: address(dshares),
            dshareBeacon: address(dsBeacon)
        });
    }

    function _deployExpectingBadPins(PosGuard.Pins memory p) internal {
        vm.expectRevert(IPosGuard.BadPins.selector);
        new PosGuard(p, GUARDIAN);
    }

    // ------------------------------------------------------------ 1. every non-zero pin is probed at deployment
    function test_1_dshareFactoryThatDoesNotAnswerIsRefused() public {
        PosGuard.Pins memory p = _pins();
        p.dshareFactory = address(rhFactory); // code, but no isTokenDShare
        _deployExpectingBadPins(p);
        // A factory that names the pinned beacon but does not answer isTokenDShare is refused for that alone.
        p = _pins();
        dshares.setBroken(true);
        _deployExpectingBadPins(p);
        dshares.setBroken(false);
    }

    function test_1_rhFactoryThatDoesNotAnswerIsRefused() public {
        PosGuard.Pins memory p = _pins();
        p.rhFactory = address(dshares); // code, but no tokenAddress
        _deployExpectingBadPins(p);
    }

    function test_1_rhBeaconWithoutPauseOrBlocklistIsRefused() public {
        PosGuard.Pins memory p = _pins();
        p.rhBeacon = address(new ImplOnlyBeacon());
        _deployExpectingBadPins(p);
        p.rhBeacon = address(new PauseOnlyBeacon());
        _deployExpectingBadPins(p);
        p.rhBeacon = address(new BlocklistOnlyBeacon());
        _deployExpectingBadPins(p);
    }

    function test_1_b20FactoryAbsentIsRefused() public {
        PosGuard.Pins memory p = _pins();
        p.b20Factory = B20_PRECOMPILE; // no precompile here: an empty account answers every call with nothing
        _deployExpectingBadPins(p);
        p.b20Factory = address(new B20WithoutInitialized());
        _deployExpectingBadPins(p);
        p.b20Factory = address(new B20DerivingZero());
        _deployExpectingBadPins(p);
    }

    function test_1_policyRegistryThatDoesNotAnswerIsRefused() public {
        PosGuard.Pins memory p = _pins();
        p.b20PolicyRegistry = address(rhFactory);
        _deployExpectingBadPins(p);
    }

    // ------------------------------------------------------------ 3. the policy registry is required with Coinbase
    function test_3_coinbaseWithoutPolicyRegistryIsRefused() public {
        PosGuard.Pins memory p = _pins();
        p.b20PolicyRegistry = address(0);
        _deployExpectingBadPins(p);
        // ...and a registry without Coinbase is a pin that means nothing: refused too.
        p = _pins();
        p.cbFactory = address(0);
        p.b20Factory = address(0);
        _deployExpectingBadPins(p);
    }

    // ------------------------------------------------------------ 2. proposals lapse, and a new one supersedes
    function test_2_proposalLapsesAfterTheGrace() public {
        bytes32 halter = guard.HALTER();
        vm.prank(GUARDIAN);
        guard.proposeRole(halter, address(0xC1));
        vm.warp(block.timestamp + 48 hours + 7 days + 1);
        vm.expectRevert();
        guard.executeRole(halter, address(0xC1));
    }

    function test_2_proposalInsideTheGraceStillExecutes() public {
        bytes32 halter = guard.HALTER();
        vm.prank(GUARDIAN);
        guard.proposeRole(halter, address(0xC1));
        vm.warp(block.timestamp + 48 hours + 7 days);
        guard.executeRole(halter, address(0xC1));
        assertTrue(guard.hasRole(halter, address(0xC1)), "granted at the last second of the grace");
    }

    function test_2_aNewProposalSupersedesTheOld() public {
        bytes32 halter = guard.HALTER();
        vm.startPrank(GUARDIAN);
        guard.proposeRole(halter, address(0xC1));
        guard.proposeRole(halter, address(0xC2));
        vm.stopPrank();
        vm.warp(block.timestamp + 48 hours);
        vm.expectRevert(IPosGuard.NoProposal.selector);
        guard.executeRole(halter, address(0xC1));
        guard.executeRole(halter, address(0xC2));
        assertTrue(guard.hasRole(halter, address(0xC2)), "the latest proposal holds");
    }

    // ------------------------------------------------------------ 7. a beater is granted sooner than a halter
    function test_7_beaterGrantDelayIsShorter() public {
        bytes32 beater = guard.BEATER();
        bytes32 halter = guard.HALTER();
        vm.startPrank(GUARDIAN);
        guard.proposeRole(beater, address(0xC3));
        guard.proposeRole(halter, address(0xC4));
        vm.stopPrank();
        vm.warp(block.timestamp + 6 hours);
        guard.executeRole(beater, address(0xC3));
        assertTrue(guard.hasRole(beater, address(0xC3)), "a beater after 6 h");
        vm.expectPartialRevert(IPosGuard.NotYet.selector);
        guard.executeRole(halter, address(0xC4));
    }

    // ------------------------------------------------------------ NIT 10, 11: guardian handover edge cases
    function test_10_proposingTheSittingGuardianIsRefused() public {
        vm.prank(GUARDIAN);
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.BadAccount.selector, GUARDIAN));
        guard.proposeGuardian(GUARDIAN);
    }

    function test_11_aDeadProposalDoesNotBlockAnotherRole() public {
        bytes32 halter = guard.HALTER();
        bytes32 beater = guard.BEATER();
        address x = address(0xC5);
        address g2 = address(0x6B);
        vm.startPrank(GUARDIAN);
        guard.proposeRole(halter, x);
        guard.proposeGuardian(g2);
        vm.stopPrank();
        vm.warp(block.timestamp + 48 hours);
        vm.prank(g2);
        guard.acceptGuardian(); // the HALTER proposal for x dies with the old guardian's epoch
        vm.prank(g2);
        guard.proposeRole(beater, x); // not a RoleConflict any more
        vm.warp(block.timestamp + 48 hours);
        guard.executeRole(beater, x);
        assertTrue(guard.hasRole(beater, x), "granted");
    }

    // ------------------------------------------------------------ NIT 12: events that match state
    function _has(VmLog[] memory logs, bytes32 topic) internal pure returns (bool) {
        for (uint256 i; i < logs.length; ++i) if (logs[i].topics.length > 0 && logs[i].topics[0] == topic) return true;
        return false;
    }

    function test_12_revokingAPendingProposalSaysSo() public {
        bytes32 halter = guard.HALTER();
        vm.prank(GUARDIAN);
        guard.proposeRole(halter, address(0xC6));
        vm.recordLogs();
        vm.prank(GUARDIAN);
        guard.revokeRole(halter, address(0xC6));
        assertTrue(_has(vm.getRecordedLogs(), keccak256("RoleProposalCancelled(bytes32,address)")), "cancel event");
    }

    // ------------------------------------------------------------ audit of #649: S4, N6
    /// A dead proposal (lapsed, or superseded by a later round) is not "cancelled": revoking says nothing about it.
    function test_s4_revokingADeadProposalIsSilent() public {
        bytes32 halter = guard.HALTER();
        vm.prank(GUARDIAN);
        guard.proposeRole(halter, address(0xC7));
        vm.warp(block.timestamp + 48 hours + 7 days + 1); // lapsed
        vm.recordLogs();
        vm.prank(GUARDIAN);
        guard.revokeRole(halter, address(0xC7));
        assertFalse(_has(vm.getRecordedLogs(), keccak256("RoleProposalCancelled(bytes32,address)")), "lapsed: no cancel event");
        // Superseded by a later round of the same role.
        vm.prank(GUARDIAN);
        guard.proposeRole(halter, address(0xC8));
        vm.prank(GUARDIAN);
        guard.proposeRole(halter, address(0xC9));
        vm.recordLogs();
        vm.prank(GUARDIAN);
        guard.revokeRole(halter, address(0xC8));
        assertFalse(_has(vm.getRecordedLogs(), keccak256("RoleProposalCancelled(bytes32,address)")), "superseded: no cancel event");
    }

    function test_s4_cancellingADeadProposalIsRefused() public {
        bytes32 halter = guard.HALTER();
        vm.prank(GUARDIAN);
        guard.proposeRole(halter, address(0xCA));
        vm.warp(block.timestamp + 48 hours + 7 days + 1);
        vm.prank(GUARDIAN);
        vm.expectRevert(IPosGuard.NoProposal.selector);
        guard.cancelRole(halter, address(0xCA));
    }

    /// N6: a guardian proposal lapses like a role proposal: a successor key unused for 7 days past its eta is dead.
    function test_n6_guardianProposalLapses() public {
        vm.prank(GUARDIAN);
        guard.proposeGuardian(address(0x6C));
        vm.warp(block.timestamp + 48 hours + 7 days + 1);
        vm.prank(address(0x6C));
        vm.expectRevert();
        guard.acceptGuardian();
    }

    function test_n6_guardianAcceptedInsideTheGrace() public {
        vm.prank(GUARDIAN);
        guard.proposeGuardian(address(0x6D));
        vm.warp(block.timestamp + 48 hours + 7 days);
        vm.prank(address(0x6D));
        guard.acceptGuardian();
        assertEq(guard.guardian(), address(0x6D), "accepted on the last second");
    }

    function test_12_cancellingTheGuardianProposalHasItsOwnEvent() public {
        vm.prank(GUARDIAN);
        guard.proposeGuardian(address(0x6B));
        vm.recordLogs();
        vm.prank(GUARDIAN);
        guard.cancelGuardian();
        assertTrue(_has(vm.getRecordedLogs(), keccak256("GuardianProposalCancelled(address)")), "cancel event");
    }

    function test_12_codeChangeClearedIsAnEvent() public {
        rhBeacon.upgradeTo(address(0x2222));
        guard.noteImplementation(1);
        rhBeacon.upgradeTo(implV1);
        vm.recordLogs();
        guard.noteImplementation(1);
        assertTrue(_has(vm.getRecordedLogs(), keccak256("CodeChangeCleared(uint8,address)")), "cleared event");
    }

    function test_12_haltEventsSayWhetherTheLeaseMoved() public {
        vm.prank(HALTER_A);
        guard.halt(_one(address(rhToken)), 1, 2 hours);
        vm.recordLogs();
        vm.prank(HALTER_B);
        guard.halt(_one(address(rhToken)), 1, 1 hours); // shorter: the lease does not move
        VmLog[] memory logs = vm.getRecordedLogs();
        bytes32 topic = keccak256("TokenHalted(address,uint16,uint64,address,bool)");
        bool seen;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] != topic) continue;
            (,, bool extended) = abi.decode(logs[i].data, (uint16, uint64, bool));
            assertFalse(extended, "not extended");
            seen = true;
        }
        assertTrue(seen, "the event carries extended");
    }

    // ------------------------------------------------------------ NIT 13: a Coinbase anchor needs a created token
    function test_13_anUncreatedDerivedAddressIsNotAnchored() public {
        bytes32 salt = bytes32(uint256(0x99));
        address t = b20.derive(0, cbFactory, salt);
        // The real isB20 is a prefix check, true here too; only isB20Initialized says nobody created it.
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.NotFromIssuerFactory.selector, t));
        guard.anchorCoinbase(t, salt);
    }

    // ------------------------------------------------------------ 3, 5, 17: the vault
    function test_3_vaultRefusesAnUnknownReceiverRule() public {
        GuardedVault v = new GuardedVault(guard, address(cbToken), "V", "v");
        assertTrue(v.maxDeposit(address(0xD1)) > 0, "open while the rule reads");
        cbToken.setPolicy(0x8a4b3fa2d8b921852bc0089c6ef0958aa6961897be36fd731330fe2cd23f8363, 7); // a policy the registry does not know
        assertEq(v.maxDeposit(address(0xD1)), 0, "unknown is closed");
    }

    function test_5_vaultIsNotBuiltWhereTheIssuerBlocksIt() public {
        VaultMaker maker = new VaultMaker();
        address predicted = address(uint160(uint256(keccak256(abi.encodePacked(bytes2(0xd694), address(maker), bytes1(0x01))))));
        rhBeacon.setBlocked(predicted, true);
        vm.expectRevert(abi.encodeWithSelector(GuardedVault.VaultNotAuthorized.selector, predicted));
        maker.make(guard, address(rhToken));
        // Control: the same vault, once the issuer lets it receive, is built at that address.
        rhBeacon.setBlocked(predicted, false);
        assertEq(address(maker.make(guard, address(rhToken))), predicted, "built where predicted");
    }

    /// Audit of #649, N4: no GuardedVault over a stock no issuer's factory vouches for.
    function test_n4_noVaultOverAnUnlistedStock() public {
        MockERC20 impostor = new MockERC20();
        vm.expectRevert(abi.encodeWithSelector(GuardedVault.NotAListedStock.selector, address(impostor)));
        new GuardedVault(guard, address(impostor), "V", "v");
    }

    function test_17_vaultDecimalsAreTheAssets() public {
        MockERC20 six = new MockERC20();
        six.setDecimals(6);
        dshares.set(address(six), true);
        GuardedVault v = new GuardedVault(guard, address(six), "V", "v");
        assertEq(uint256(v.decimals()), 6 + 18, "the asset's decimals plus the 18 of the share offset");
    }

    // ------------------------------------------------------------ NIT 15, 16: the hook
    address internal constant POOL_MANAGER = address(0x9000);

    function _hook(address quoteA, address quoteB) internal returns (PosGuardHook h) {
        bytes memory init =
            abi.encodePacked(type(PosGuardHook).creationCode, abi.encode(guard, POOL_MANAGER, quoteA, quoteB, false));
        bytes32 codeHash = keccak256(init);
        for (uint256 s;; ++s) {
            address a = address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), bytes32(s), codeHash)))));
            if (uint160(a) & ((1 << 14) - 1) == (1 << 13) | (1 << 11) | (1 << 7)) {
                return new PosGuardHook{salt: bytes32(s)}(guard, POOL_MANAGER, quoteA, quoteB, false);
            }
        }
    }

    function test_15_removingLiquidityWhileHaltedIsNeverRefused() public {
        MockERC20 usdc = new MockERC20();
        PosGuardHook h = _hook(address(usdc), address(0));
        address stock = address(rhToken);
        (address c0, address c1) = stock < address(usdc) ? (stock, address(usdc)) : (address(usdc), stock);
        PoolKey memory k = PoolKey(c0, c1, 3000, 60, address(h));
        vm.prank(HALTER_A);
        guard.halt(_one(stock), 1, 1 hours);
        vm.prank(POOL_MANAGER);
        bytes4 r = h.beforeAddLiquidity(address(this), k, ModifyLiquidityParams(-60, 60, -1e18, bytes32(0)), "");
        assertEq(bytes32(r), bytes32(h.beforeAddLiquidity.selector), "a removal passes");
        vm.prank(POOL_MANAGER);
        vm.expectPartialRevert(IPosGuard.NotAcquirable.selector);
        h.beforeAddLiquidity(address(this), k, ModifyLiquidityParams(-60, 60, 1e18, bytes32(0)), "");
    }

    function test_16_hookRefusesTheSameQuoteTwice() public {
        MockERC20 usdc = new MockERC20();
        vm.expectRevert();
        this.hookFor(address(usdc), address(usdc));
    }

    function hookFor(address a, address b) external returns (PosGuardHook) {
        return _hook(a, b);
    }
}
