// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Base} from "../utils/Base.sol";
import {PosGuard} from "../../src/PosGuard.sol";
import {IPosGuard} from "../../src/IPosGuard.sol";
import {TestnetDShare, TestnetDShareFactory} from "../../src/testnet/TestnetIssuers.sol";

/// The LIVE testnet deployment, read-only against Base Sepolia: run with POS_FORK=1 once deployments/base-sepolia.json
/// exists (optionally POS_FORK_RPC_BASE_SEPOLIA). The address comes from the record, never from this file.
///
/// The B20 path (the Coinbase stand-in) reads Base's precompile, which a local fork cannot run: it is checked by
/// `node scripts/deploy-testnet.mjs check`, read-only against the live node. Everything else runs here.
contract BaseSepoliaLiveTest is Base {
    PosGuard internal guard;
    address internal dshare;
    address internal guardian;
    bool internal live;
    /// True only for a record of the guard before the fixes of 18.12 (pre_audit: true); the kept record is the redeploy of 26.12.
    bool internal preAudit;
    string internal record;

    function setUp() public {
        if (!vm.envOr("POS_FORK", false)) return;
        string memory rec;
        // POS_DEPLOYMENT_RECORD: a rehearsal record on a local anvil fork (deployments/rehearsal-*.json).
        string memory file = vm.envOr("POS_DEPLOYMENT_RECORD", string("deployments/base-sepolia.json"));
        try vm.readFile(file) returns (string memory s) {
            rec = s;
        } catch {
            return; // not deployed yet
        }
        live = true;
        vm.createSelectFork(vm.envOr("POS_FORK_RPC_BASE_SEPOLIA", string("https://sepolia.base.org")));
        guard = PosGuard(vm.parseJsonAddress(rec, ".contracts.PosGuard.address"));
        dshare = vm.parseJsonAddress(rec, ".test_tokens.dinari_standin.address");
        guardian = vm.parseJsonAddress(rec, ".roles.guardian");
        preAudit = vm.keyExistsJson(rec, ".pre_audit") && vm.parseJsonBool(rec, ".pre_audit");
        record = rec;
    }

    modifier onlyLive() {
        if (!live) {
            vm.skip(true);
            return;
        }
        _;
    }

    function test_live_pinsAreTheTestnetOnes() public onlyLive {
        assertTrue(address(guard).code.length > 0, "deployed");
        assertEq(guard.guardian(), guardian, "guardian from the record");
        assertEq(guard.RH_FACTORY(), address(0), "no robinhood pins on base sepolia");
        assertEq(guard.B20_FACTORY(), 0xB20f000000000000000000000000000000000000, "the real b20 precompile");
        assertEq(guard.MAX_LEASE(), 6 hours, "max lease");
        assertEq(guard.MAX_STALENESS(), 30 minutes, "max staleness");
        assertEq(guard.GRANT_DELAY(), 48 hours, "grant delay");
    }

    /// The deployed guard is the code under audit: the getters only the fixed code has. Skipped only for a record that says
    /// it is the previous version (pre_audit); mandatory for the kept record, written by the redeploy.
    function test_live_theAuditFixesAreWhatIsDeployed() public onlyLive {
        if (preAudit) {
            vm.skip(true);
            return;
        }
        assertEq(guard.BEATER_GRANT_DELAY(), 6 hours, "beater grant delay");
        assertEq(guard.GRANT_GRACE(), 7 days, "grant grace");
        guard.roleRound(guard.HALTER()); // the proposal rounds exist (reverts on the earlier code)
        assertFalse(guard.isPending(guard.HALTER(), address(0xdead)), "isPending exists and says no");
        // The fixes of 25.12: new identities wait, and the dShare beacon (the stand-in's) is pinned and watched.
        assertEq(guard.IDENTITY_COOLDOWN(), 24 hours, "identity cooldown");
        assertEq(guard.DSHARE_BEACON(), vm.parseJsonAddress(record, ".pins.dshare_beacon"), "dShare beacon from the record");
        (address accepted,,) = guard.codeWatch(3);
        assertTrue(accepted != address(0), "dShare code accepted at deploy");
    }

    function test_live_dinariStandInListed_strangersNot() public onlyLive {
        (bool listed, uint8 issuer) = guard.isIssuerToken(dshare);
        assertTrue(listed && issuer == 3, "listed through the dinari stand-in");
        (, uint256 flags,,) = guard.check(dshare, 30 minutes);
        assertEq(flags & (guard.NOT_LISTED() | guard.ZERO_ADDRESS() | guard.IDENTITY_UNREADABLE()), 0, "identity holds");
        // A dShare-shaped token nobody's factory made, deployed on the fork now.
        TestnetDShare stranger = new TestnetDShare(address(this), "PosGuard testnet dShare (TESTNET ONLY)", "TESTDS");
        (listed,) = guard.isIssuerToken(address(stranger));
        assertFalse(listed, "same name and symbol, not the factory's");
        (bool ok,,,) = guard.check(address(0), 30 minutes);
        assertFalse(ok, "zero address");
    }

    function test_live_keysCanOnlyRestrict() public onlyLive {
        // A stranger holds no role: every writer refuses it. (Getters first: a getter after expectRevert takes it.)
        bytes32 halter = guard.HALTER();
        bytes32 beater = guard.BEATER();
        address[] memory ts = new address[](1);
        ts[0] = dshare;
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.MissingRole.selector, halter));
        guard.halt(ts, 5, 1 hours);
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.MissingRole.selector, beater));
        guard.beat();
        vm.expectRevert(IPosGuard.NotGuardian.selector);
        guard.proposeRole(halter, address(this));
        // On the fork, the guardian's proposal waits the delay, and a granted halter's halt holds only MAX_LEASE.
        vm.prank(guardian);
        guard.proposeRole(halter, address(0xA11CE));
        vm.expectRevert();
        guard.executeRole(halter, address(0xA11CE));
        vm.warp(block.timestamp + 48 hours);
        guard.executeRole(halter, address(0xA11CE));
        vm.prank(address(0xA11CE));
        guard.halt(ts, 5, 1 hours);
        (, uint256 flags, uint16 reason,) = guard.check(dshare, 30 minutes);
        assertTrue(flags & guard.HALTED() != 0 && reason == 5, "halted by the new key");
        vm.warp(block.timestamp + 1 hours + 1);
        (, flags,,) = guard.check(dshare, 30 minutes);
        assertEq(flags & guard.HALTED(), 0, "time lifted it");
    }
}
