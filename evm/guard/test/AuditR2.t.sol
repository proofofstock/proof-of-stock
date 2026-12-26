// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Fixture} from "./utils/Fixture.sol";
import {VmLog} from "./utils/Base.sol";
import {PosGuard} from "../src/PosGuard.sol";
import {IPosGuard} from "../src/IPosGuard.sol";
import {GuardedVault} from "../src/examples/GuardedVault.sol";

/// Answers policyExists but not isAuthorized: a registry the guard could probe for one function and not the other.
contract ExistsOnlyRegistry {
    function policyExists(uint64) external pure returns (bool) {
        return true;
    }
}

/// Answers isAuthorized but not policyExists: the converse.
contract AuthorizedOnlyRegistry {
    function isAuthorized(uint64, address) external pure returns (bool) {
        return true;
    }
}

/// Deploys a vault from a fresh contract, so its address is known before it exists (CREATE, nonce 1).
contract VaultMakerR2 {
    function make(IPosGuard g, address stock) external returns (GuardedVault) {
        return new GuardedVault(g, stock, "V", "v");
    }

    function predicted() external view returns (address) {
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes2(0xd694), address(this), bytes1(0x01))))));
    }
}

/// The second outside review of #649 (r2, 18.12): the pre-redeploy items.
contract AuditR2Test is Fixture {
    bytes32 internal constant SENDER_SCOPE = 0xb81736c875ab819dd97f59f2a6542cfb731ad52b4ae15a6f24df2fb02b0327f5;
    bytes32 internal constant EXECUTOR_SCOPE = 0x10be5173aff2a44e748bd9acd8b19fe34689581398a9db7ba2fb671e786ff7d8;

    bytes32 internal constant ROLE_CANCELLED = keccak256("RoleProposalCancelled(bytes32,address)");
    bytes32 internal constant GUARDIAN_CANCELLED = keccak256("GuardianProposalCancelled(address)");
    bytes32 internal constant GUARDIAN_CLEARED = keccak256("GuardianProposalCleared(address)");
    bytes32 internal constant GUARDIAN_PROPOSED = keccak256("GuardianProposed(address,uint64)");

    address internal constant N1 = address(0x6B);
    address internal constant N2 = address(0x6C);
    address internal constant A = address(0xC1);
    address internal constant B = address(0xC2);
    address internal constant C = address(0xC3);

    // ------------------------------------------------------------ 1. the registry must answer isAuthorized
    function test_r2_1_registryWithoutIsAuthorizedIsRefused() public {
        PosGuard.Pins memory p = PosGuard.Pins({
            rhFactory: address(rhFactory),
            rhBeacon: address(rhBeacon),
            b20Factory: address(b20),
            b20PolicyRegistry: address(new ExistsOnlyRegistry()),
            cbFactory: cbFactory,
            dshareFactory: address(dshares),
            dshareBeacon: address(dsBeacon)
        });
        vm.expectRevert(IPosGuard.BadPins.selector);
        new PosGuard(p, GUARDIAN);
    }

    function test_r2_1_registryWithoutPolicyExistsIsRefused() public {
        PosGuard.Pins memory p = PosGuard.Pins({
            rhFactory: address(rhFactory),
            rhBeacon: address(rhBeacon),
            b20Factory: address(b20),
            b20PolicyRegistry: address(new AuthorizedOnlyRegistry()),
            cbFactory: cbFactory,
            dshareFactory: address(dshares),
            dshareBeacon: address(dsBeacon)
        });
        vm.expectRevert(IPosGuard.BadPins.selector);
        new PosGuard(p, GUARDIAN);
    }

    // ------------------------------------------------------------ 4. deposits only while the vault can exit
    function _blockExit(bytes32 scope, address vault, bool exists, bool authorized) internal {
        cbToken.setPolicy(scope, 9);
        policies.set(9, exists);
        policies.setAuthorized(9, vault, authorized);
    }

    function _exitClosedAndReopens(bytes32 scope) internal {
        GuardedVault v = new GuardedVault(guard, address(cbToken), "V", "v");
        address r = address(0xD1);
        assertTrue(v.maxDeposit(r) > 0, "open while the vault may send");
        _blockExit(scope, address(v), true, false);
        assertEq(v.maxDeposit(r), 0, "maxDeposit closed when the vault cannot send");
        assertEq(v.maxMint(r), 0, "maxMint closed when the vault cannot send");
        vm.expectRevert(abi.encodeWithSelector(GuardedVault.VaultCannotExit.selector, address(v)));
        v.deposit(1, r);
        vm.expectRevert(abi.encodeWithSelector(GuardedVault.VaultCannotExit.selector, address(v)));
        v.mint(1, r);
        // Unknown is closed too: a policy the registry does not know.
        _blockExit(scope, address(v), false, true);
        assertEq(v.maxDeposit(r), 0, "unknown policy is closed");
        // Control: the issuer authorizes the vault again.
        _blockExit(scope, address(v), true, true);
        assertTrue(v.maxDeposit(r) > 0, "open again");
    }

    function test_r2_4_noDepositWhileTheSenderPolicyStopsTheVault() public {
        _exitClosedAndReopens(SENDER_SCOPE);
    }

    function test_r2_4_noDepositWhileTheExecutorPolicyStopsTheVault() public {
        _exitClosedAndReopens(EXECUTOR_SCOPE);
    }

    function test_r2_4_noVaultBuiltThatCouldNotExit() public {
        VaultMakerR2 maker = new VaultMakerR2();
        address at = maker.predicted();
        _blockExit(SENDER_SCOPE, at, true, false);
        vm.expectRevert(abi.encodeWithSelector(GuardedVault.VaultCannotExit.selector, at));
        maker.make(guard, address(cbToken));
        _blockExit(SENDER_SCOPE, at, true, true);
        assertEq(address(maker.make(guard, address(cbToken))), at, "built once the issuer lets it send");
    }

    // ------------------------------------------------------------ 5. displaced proposals say so
    function _count(VmLog[] memory logs, bytes32 topic0, address who) internal pure returns (uint256 n) {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics.length == 0 || logs[i].topics[0] != topic0) continue;
            address a = address(uint160(uint256(logs[i].topics[logs[i].topics.length - 1])));
            if (who == address(0) || a == who) ++n;
        }
    }

    function test_r2_5_aGuardianProposalDisplacedEmits() public {
        vm.prank(GUARDIAN);
        guard.proposeGuardian(N1);
        vm.recordLogs();
        vm.prank(GUARDIAN);
        guard.proposeGuardian(N2);
        assertEq(_count(vm.getRecordedLogs(), GUARDIAN_CANCELLED, N1), 1, "N1 cancelled when N2 is proposed");
    }

    function test_r2_5_aLapsedGuardianProposalDisplacedIsSilent() public {
        vm.prank(GUARDIAN);
        guard.proposeGuardian(N1);
        vm.warp(block.timestamp + guard.GRANT_DELAY() + guard.GRANT_GRACE() + 1);
        vm.recordLogs();
        vm.prank(GUARDIAN);
        guard.proposeGuardian(N2);
        assertEq(_count(vm.getRecordedLogs(), GUARDIAN_CANCELLED, address(0)), 0, "a lapsed proposal is not cancelled");
    }

    function test_r2_5_cancellingALapsedGuardianClearsSilently() public {
        vm.prank(GUARDIAN);
        guard.proposeGuardian(N1);
        vm.warp(block.timestamp + guard.GRANT_DELAY() + guard.GRANT_GRACE() + 1);
        vm.recordLogs();
        vm.prank(GUARDIAN);
        guard.cancelGuardian();
        assertEq(_count(vm.getRecordedLogs(), GUARDIAN_CANCELLED, address(0)), 0, "a dead proposal is not reported cancelled");
        assertEq(guard.pendingGuardian(), address(0), "but the seat is cleared, so N1 can hold a role again");
        bytes32 halter = guard.HALTER();
        vm.prank(GUARDIAN);
        guard.proposeRole(halter, N1);
    }

    function test_r2_5_aNewRoundCancelsTheLiveProposalsItDisplaces() public {
        bytes32 halter = guard.HALTER();
        address[] memory ab = new address[](2);
        (ab[0], ab[1]) = (A, B);
        vm.prank(GUARDIAN);
        guard.proposeRoles(halter, ab);
        vm.recordLogs();
        vm.prank(GUARDIAN);
        guard.proposeRole(halter, C);
        VmLog[] memory logs = vm.getRecordedLogs();
        assertEq(_count(logs, ROLE_CANCELLED, A), 1, "A displaced");
        assertEq(_count(logs, ROLE_CANCELLED, B), 1, "B displaced");
        assertEq(_count(logs, ROLE_CANCELLED, C), 0, "C is the new round");
    }

    function test_r2_5_aNewRoundIsSilentAboutDeadProposals() public {
        bytes32 halter = guard.HALTER();
        address[] memory ab = new address[](2);
        (ab[0], ab[1]) = (A, B);
        vm.prank(GUARDIAN);
        guard.proposeRoles(halter, ab);
        vm.warp(block.timestamp + guard.GRANT_DELAY());
        guard.executeRole(halter, A); // granted: no longer a proposal
        vm.warp(block.timestamp + guard.GRANT_GRACE() + 1); // B lapsed
        vm.recordLogs();
        vm.prank(GUARDIAN);
        guard.proposeRole(halter, C);
        assertEq(_count(vm.getRecordedLogs(), ROLE_CANCELLED, address(0)), 0, "nothing live was displaced");
    }

    function test_r2_5_aNewGuardianReportsTheProposalsItEnds() public {
        bytes32 halter = guard.HALTER();
        bytes32 beater = guard.BEATER();
        vm.startPrank(GUARDIAN);
        guard.proposeRole(halter, A);
        guard.proposeRole(beater, B);
        guard.proposeGuardian(N1);
        vm.stopPrank();
        vm.warp(block.timestamp + guard.GRANT_DELAY()); // A executable, B executable, N1 may accept
        guard.executeRole(beater, B); // granted, so not ended by the new guardian
        vm.recordLogs();
        vm.prank(N1);
        guard.acceptGuardian();
        VmLog[] memory logs = vm.getRecordedLogs();
        assertEq(_count(logs, ROLE_CANCELLED, A), 1, "A's proposal ends with the old guardian");
        assertEq(_count(logs, ROLE_CANCELLED, B), 0, "B was granted, nothing to cancel");
        assertFalse(guard.isPending(halter, A), "and is dead");
    }

    // ------------------------------------------------------------ review of #660, S3 and N1, N2
    function _lapsedN1() internal {
        vm.prank(GUARDIAN);
        guard.proposeGuardian(N1);
        vm.warp(block.timestamp + guard.GRANT_DELAY() + guard.GRANT_GRACE() + 1);
    }

    function test_s3_clearingALapsedSuccessorHasItsOwnEvent() public {
        _lapsedN1();
        vm.recordLogs();
        vm.prank(GUARDIAN);
        guard.cancelGuardian();
        VmLog[] memory logs = vm.getRecordedLogs();
        assertEq(_count(logs, GUARDIAN_CLEARED, N1), 1, "cleared, said so");
        assertEq(_count(logs, GUARDIAN_CANCELLED, address(0)), 0, "not reported as a cancelled live proposal");
    }

    function test_s3_replacingALapsedSuccessorClearsIt() public {
        _lapsedN1();
        vm.recordLogs();
        vm.prank(GUARDIAN);
        guard.proposeGuardian(N2);
        assertEq(_count(vm.getRecordedLogs(), GUARDIAN_CLEARED, N1), 1, "the lapsed seat is reported cleared");
    }

    function test_s3_aLapsedSuccessorIsNotTreatedAsPending() public {
        _lapsedN1();
        bytes32 halter = guard.HALTER();
        vm.prank(GUARDIAN);
        guard.proposeRole(halter, N1); // a dead proposal does not block the account
        assertTrue(guard.isPending(halter, N1), "proposed");
    }

    function test_s3_aLiveSuccessorStillBlocksARole() public {
        vm.prank(GUARDIAN);
        guard.proposeGuardian(N1);
        bytes32 halter = guard.HALTER();
        vm.prank(GUARDIAN);
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.BadAccount.selector, N1));
        guard.proposeRole(halter, N1);
    }

    function test_n1_reproposingTheSameSuccessorIsNotADisplacement() public {
        vm.prank(GUARDIAN);
        guard.proposeGuardian(N1);
        vm.recordLogs();
        vm.prank(GUARDIAN);
        guard.proposeGuardian(N1);
        VmLog[] memory logs = vm.getRecordedLogs();
        assertEq(_count(logs, GUARDIAN_CANCELLED, address(0)), 0, "N1 was not displaced");
        assertEq(_count(logs, GUARDIAN_PROPOSED, address(0)), 1, "a new eta for N1");
    }

    function test_n2_anAccountTwiceInOneRoundIsRefused() public {
        bytes32 halter = guard.HALTER();
        address[] memory aa = new address[](2);
        (aa[0], aa[1]) = (A, A);
        vm.prank(GUARDIAN);
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.BadAccount.selector, A));
        guard.proposeRoles(halter, aa);
    }

    function test_r2_5_anotherRolesRoundDisplacesNothing() public {
        bytes32 halter = guard.HALTER();
        vm.prank(GUARDIAN);
        guard.proposeRole(halter, A);
        bytes32 beater = guard.BEATER();
        vm.recordLogs();
        vm.prank(GUARDIAN);
        guard.proposeRole(beater, C);
        assertEq(_count(vm.getRecordedLogs(), ROLE_CANCELLED, address(0)), 0, "rounds are per role");
        assertTrue(guard.isPending(halter, A), "A still pending");
    }
}
