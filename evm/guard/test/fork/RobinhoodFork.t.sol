// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Base} from "../utils/Base.sol";
import {PosGuard} from "../../src/PosGuard.sol";
import {IPosGuard} from "../../src/IPosGuard.sol";
import {IRHFactory, IRHBeacon, IPausable} from "../../src/IssuerInterfaces.sol";

/// Anyone can deploy this: a BeaconProxy on Robinhood's beacon. It runs Robinhood's token code on its own storage.
contract StrangerBeaconProxy {
    bytes32 internal constant BEACON_SLOT = 0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50;

    constructor(address beacon) {
        assembly {
            sstore(BEACON_SLOT, beacon)
        }
    }

    fallback() external payable {
        address impl;
        assembly {
            impl := sload(BEACON_SLOT)
        }
        impl = IRHBeacon(impl).implementation();
        assembly {
            calldatacopy(0, 0, calldatasize())
            let ok := delegatecall(gas(), impl, 0, calldatasize(), 0, 0)
            returndatacopy(0, 0, returndatasize())
            switch ok
            case 0 { revert(0, returndatasize()) }
            default { return(0, returndatasize()) }
        }
    }
}

/// Calls the guard twice in one call frame: the first access to each account and slot is cold, the second warm.
contract GasProbe {
    function measure(PosGuard g, address token) external view returns (uint256 cold, uint256 warm) {
        uint256 a = gasleft();
        g.check(token, 0);
        uint256 b = gasleft();
        g.check(token, 0);
        uint256 c = gasleft();
        return (a - b, b - c);
    }

    function measureIdentity(PosGuard g, address token) external view returns (uint256 cold) {
        uint256 a = gasleft();
        g.isIssuerToken(token);
        return a - gasleft();
    }
}

/// Read-only against Robinhood Chain mainnet state, run with POS_FORK=1 (optionally POS_FORK_RPC_ROBINHOOD). Nothing
/// is sent: the fork is local. Addresses and ids are from the recon of 12.12 (C:/GT/Report, not in git).
contract RobinhoodForkTest is Base {
    address internal constant RH_FACTORY = 0x4783C67b63dE2B358Ac5951a7D41F47A38F3C046;
    address internal constant RH_BEACON = 0xe10b6f6B275de231345c20D14Ab812db62151b00;
    address internal constant COPYCAT_FACTORY = 0x42AD319fc495e5e4E10044ebb5630b80B119C98f;
    address internal constant GUARDIAN = address(0x6A);
    address internal constant BEATER_K = address(0xB1);

    bytes32[3] internal ids = [
        bytes32(0x000000000000000000000000000000007c0032b6e6ad4c7f93fb2a5c6a5dab99),
        bytes32(0x00000000000000000000000000000000022015c295294037bfe416d3e45327b9),
        bytes32(0x000000000000000000000000000000003205327c389a4439a7f2b64b1737e5dc)
    ];
    address[3] internal tokens = [
        0xc93a8c440CEa26D7445dF01729f193b27965099f,
        0xd95B44124e475743a7589e68F3D74008A5536D44,
        0x9cEEd531991D5C04c69A2497056c4b3e984Bca4d
    ];
    /// The copycat factory's deploy-event ids and its tokens (TEST, DEMO, WILD).
    bytes32[3] internal copycatIds = [
        bytes32(0x222230a68f84758169d28b579557c2a38dcbf9f04c72bea3a3e2a36a23ba6f76),
        bytes32(0x34cee1d1139838cc11fbc9bcbb52ec781d1890f21375eac9bce3b50b4b0e6afe),
        bytes32(0xdb71de9d6734197c0ab1845a83352541027b4f8c02c982866faf05870bb11967)
    ];
    address[3] internal copycatTokens = [
        0x5561Fbf43BB311FB129536D9369408767F490a44,
        0xd1b82Fd85052dF3c47cE73cB21A43199F083c310,
        0x1903095E75bCA023a570DB57c6804b676489edc7
    ];

    PosGuard internal guard;
    bool internal live;

    function setUp() public {
        live = vm.envOr("POS_FORK", false);
        if (!live) return;
        vm.createSelectFork(vm.envOr("POS_FORK_RPC_ROBINHOOD", string("https://rpc.mainnet.chain.robinhood.com")));
        guard = new PosGuard(
            PosGuard.Pins(RH_FACTORY, RH_BEACON, address(0), address(0), address(0), address(0), address(0)), GUARDIAN
        );
        bytes32 beater = guard.BEATER();
        vm.prank(GUARDIAN);
        guard.proposeRole(beater, BEATER_K);
        vm.warp(block.timestamp + guard.GRANT_DELAY());
        guard.executeRole(beater, BEATER_K);
        vm.prank(BEATER_K);
        guard.beat();
    }

    /// IDENTITY_COOLDOWN passes on the fork, and a beat follows.
    function _mature() internal {
        vm.warp(block.timestamp + guard.IDENTITY_COOLDOWN());
        vm.prank(BEATER_K);
        guard.beat();
    }

    modifier onlyLive() {
        if (!live) {
            vm.skip(true);
            return;
        }
        _;
    }

    function test_fork_realIdsAnchorToTheRealTokens() public onlyLive {
        for (uint256 i; i < 3; ++i) {
            assertEq(IRHFactory(RH_FACTORY).tokenAddress(ids[i]), tokens[i], "the factory's own map");
            assertEq(guard.anchorRobinhood(ids[i]), tokens[i], "anchored");
            (bool listed, uint8 issuer) = guard.isIssuerToken(tokens[i]);
            assertTrue(listed && issuer == 1, "listed as Robinhood");
            (, uint256 flags,,) = guard.check(tokens[i], 0);
            assertTrue(flags & guard.NEW_IDENTITY() != 0, "a new anchor waits its cooldown");
        }
        _mature();
        for (uint256 i; i < 3; ++i) {
            (, uint256 flags,,) = guard.check(tokens[i], 0);
            // Only the issuer's live pause may stand between a real token and ok on a fresh beat.
            assertEq(flags & ~guard.PAUSED(), 0, "ok apart from an issuer pause");
        }
        (address accepted,,) = guard.codeWatch(1);
        assertEq(accepted, IRHBeacon(RH_BEACON).implementation(), "code accepted at deploy");
    }

    function test_fork_copycatFactoryIsRefused() public onlyLive {
        for (uint256 i; i < 3; ++i) {
            assertEq(IRHFactory(RH_FACTORY).tokenAddress(copycatIds[i]), address(0), "unknown to Robinhood");
            vm.expectRevert(abi.encodeWithSelector(IPosGuard.UnknownAnchor.selector, copycatIds[i]));
            guard.anchorRobinhood(copycatIds[i]);
            (, uint256 flags,,) = guard.check(copycatTokens[i], 0);
            assertEq(flags, guard.NOT_LISTED(), "copycat token not listed");
        }
        assertTrue(COPYCAT_FACTORY.code.length > 0, "the copycat exists on chain");
    }

    function test_fork_strangerProxyOnTheRealBeaconIsRefused() public onlyLive {
        StrangerBeaconProxy p = new StrangerBeaconProxy(RH_BEACON);
        // It runs Robinhood's code (paused() answers through the real implementation)...
        (bool ok, bytes memory ret) = address(p).staticcall(abi.encodeCall(IPausable.paused, ()));
        assertTrue(ok && ret.length == 32, "runs the real token code");
        // ...and is still not Robinhood's token.
        (, uint256 flags,,) = guard.check(address(p), 0);
        assertEq(flags, guard.NOT_LISTED(), "not listed");
    }

    /// Audit 18.12, item 4: the pause and the blocklist are read on the beacon itself, which answers both (it is not a
    /// plain ERC-1967 beacon). An address the beacon blocked (its own Blocked(address) event, still blocked) reads
    /// (known, not allowed); an ordinary one (known, allowed). A listed token carries PAUSED exactly when Robinhood's
    /// own reads say paused, never because a read failed. The guard in setUp was built with the constructor's probes,
    /// so these pins already answered every function the guard calls on them.
    address internal constant BLOCKED = 0x19Aa5Fe80D33a56D56c78e82eA5E50E5d80b4Dff;

    function test_fork_beaconAnswersPauseAndBlocklist() public onlyLive {
        assertTrue(IRHBeacon(RH_BEACON).isBlocked(BLOCKED), "blocked by Robinhood, read directly");
        for (uint256 i; i < 3; ++i) guard.anchorRobinhood(ids[i]);
        _mature();
        for (uint256 i; i < 3; ++i) {
            (bool known, bool allowed) = guard.recipientAllowed(tokens[i], BLOCKED);
            assertTrue(known && !allowed, "a blocked receiver: known, not allowed");
            (known, allowed) = guard.recipientAllowed(tokens[i], address(0xdEaD));
            assertTrue(known && allowed, "an ordinary receiver: known, allowed");
            bool paused = IPausable(tokens[i]).paused() || IRHBeacon(RH_BEACON).paused();
            (, uint256 flags,,) = guard.check(tokens[i], 0);
            assertEq(flags & guard.PAUSED(), paused ? guard.PAUSED() : 0, "PAUSED only from a real pause");
            assertEq(flags & ~guard.PAUSED(), 0, "nothing else on a fresh beat");
        }
    }

    /// Gas a consumer pays for one call to the guard, from a contract, in a fresh transaction (run with --isolate so
    /// every top-level call starts cold). Written to the run's log, not to git.
    function test_fork_gas() public onlyLive {
        guard.anchorRobinhood(ids[0]);
        GasProbe probe = new GasProbe();
        (uint256 cold, uint256 warm) = probe.measure(guard, tokens[0]);
        emit log_named_uint("rh check listed first call", cold);
        emit log_named_uint("rh check listed second call", warm);
        emit log_named_uint("rh isIssuerToken first call", probe.measureIdentity(guard, tokens[0]));
        (cold,) = probe.measure(guard, tokens[2]);
        emit log_named_uint("rh check unanchored first call", cold);
    }

}
